import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { AuditAction, AuditService } from '../audit/audit.service';
import { actorOf, type Principal } from '../auth/principal';
import { mintServiceSecret } from '../auth/service-credentials';
import { ENVIRONMENT, type Environment } from '../config/environment';
import { CLOCK, type Clock } from '../core/clock';
import { AppError, conflict, notFound } from '../core/errors';
import { newId } from '../core/ids';
import { PrismaService } from '../core/prisma.service';
import type { Product } from '../core/products';
import {
  CREDENTIAL_DELIVERY,
  parseSecretArn,
  type CredentialDelivery,
  type DeliveryReceipt,
  type DeliveryTarget,
} from './credential-delivery';

export interface PlanVersionTerms {
  readonly features: readonly string[];
  readonly limits: Readonly<Record<string, number | null>>;
  readonly priceMinor?: number | null | undefined;
  readonly currency?: string | null | undefined;
  readonly billingPeriod?: 'MONTHLY' | 'YEARLY' | null | undefined;
  readonly trialDays: number;
  readonly graceDays: number;
}

/**
 * What can be sold, and to whom it is served: plans and their versions, and the product
 * deployments that ask this service about their tenants.
 *
 * A plan version is drafted, published and retired. Publishing freezes its terms — the database
 * trigger refuses any later change — so a subscriber's terms are exactly what they were sold.
 */
@Injectable()
export class CatalogueService {
  private readonly logger = new Logger(CatalogueService.name);
  private readonly targets: ReadonlyMap<string, DeliveryTarget>;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENVIRONMENT) environment: Environment,
    @Inject(CREDENTIAL_DELIVERY) private readonly delivery: CredentialDelivery,
  ) {
    this.targets = new Map(environment.credentialDelivery.map((t) => [t.deployment, t]));
  }

  /** Where a deployment's credentials are delivered, for the portal: the secret's name, or null. */
  private deliveryOf(name: string): { secretName: string } | null {
    const target = this.targets.get(name);
    const secret = target === undefined ? null : parseSecretArn(target.secretArn);
    return secret === null ? null : { secretName: secret.name };
  }

  // --- Deployments and their credentials ---------------------------------------------------

  async deployments(product?: Product) {
    const deployments = await this.prisma.productDeployment.findMany({
      where: product === undefined ? {} : { product },
      orderBy: [{ product: 'asc' }, { name: 'asc' }],
      include: {
        credentials: {
          select: { id: true, label: true, createdAt: true, lastUsedAt: true, revokedAt: true },
          orderBy: { createdAt: 'desc' },
        },
        _count: { select: { tenants: true } },
      },
    });
    return deployments.map((d) => ({ ...d, delivery: this.deliveryOf(d.name) }));
  }

  createDeployment(
    principal: Principal,
    input: { product: Product; name: string },
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const deployment = await tx.productDeployment.create({
        data: {
          id: newId(),
          product: input.product,
          name: input.name,
          createdBy: actorOf(principal),
        },
      });
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.DEPLOYMENT_CREATED,
          product: input.product,
          payload: { name: input.name, deploymentId: deployment.id },
        },
        requestId,
      );
      return deployment;
    });
  }

  /**
   * Issues a credential. For a deployment with a delivery target (`CONTROL_CREDENTIAL_DELIVERY`),
   * the token is written to that deployment's dedicated secret and never returned: the answer
   * names the secret and its new version instead. Otherwise the token is returned once; it is not
   * stored and cannot be shown again.
   *
   * Delivery happens inside the issuing transaction, last: if AWS refuses or does not answer, the
   * credential is not created, so a credential exists only once its secret holds it. (Should the
   * commit itself fail after the write, the secret holds a token Control does not know, which is
   * refused like any other; issuing again replaces it.)
   */
  issueCredential(principal: Principal, deploymentId: string, label: string, requestId?: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const deployment = await tx.productDeployment.findUnique({ where: { id: deploymentId } });
        if (deployment === null) throw notFound('The deployment');
        const target = this.targets.get(deployment.name);
        if (target !== undefined && target.product !== deployment.product) {
          throw conflict(
            'DELIVERY_PRODUCT_MISMATCH',
            `The delivery target for ${deployment.name} is configured for ${target.product}, not ${deployment.product}. Nothing was issued.`,
          );
        }
        const id = newId();
        const { token, secretHash } = mintServiceSecret(id);
        await tx.serviceCredential.create({
          data: { id, deploymentId, label, secretHash, createdBy: actorOf(principal) },
        });
        let delivered: DeliveryReceipt | null = null;
        if (target !== undefined) {
          try {
            delivered = await this.delivery.deliver(target, token, id);
          } catch (error) {
            // Never the token: only which secret, and the SDK's error name.
            this.logger.error(
              `Credential delivery to ${target.secretArn} failed: ${(error as Error).name}`,
            );
            throw new AppError(
              HttpStatus.BAD_GATEWAY,
              'CREDENTIAL_DELIVERY_FAILED',
              `The credential could not be stored in ${parseSecretArn(target.secretArn)?.name ?? 'its secret'}. Nothing was issued; try again.`,
            );
          }
        }
        await this.audit.record(
          tx,
          principal,
          {
            action: AuditAction.CREDENTIAL_ISSUED,
            product: deployment.product,
            payload: {
              credentialId: id,
              deploymentId,
              label,
              ...(delivered !== null && {
                deliveredTo: delivered.secretName,
                secretVersionId: delivered.versionId,
              }),
            },
          },
          requestId,
        );
        return delivered === null
          ? { id, deploymentId, label, token }
          : { id, deploymentId, label, delivered };
      },
      // Room for one AWS call (two attempts, 8 s each at most) inside the transaction.
      { timeout: 20_000 },
    );
  }

  revokeCredential(principal: Principal, credentialId: string, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const credential = await tx.serviceCredential.findUnique({
        where: { id: credentialId },
        include: { deployment: true },
      });
      if (credential === null) throw notFound('The credential');
      if (credential.revokedAt === null) {
        await tx.serviceCredential.update({
          where: { id: credentialId },
          data: { revokedAt: this.clock.now(), revokedBy: actorOf(principal) },
        });
        await this.audit.record(
          tx,
          principal,
          {
            action: AuditAction.CREDENTIAL_REVOKED,
            product: credential.deployment.product,
            payload: { credentialId },
          },
          requestId,
        );
      }
      return { id: credentialId, revoked: true };
    });
  }

  // --- Plans --------------------------------------------------------------------------------

  plans(product?: Product) {
    return this.prisma.plan.findMany({
      where: product === undefined ? {} : { product },
      orderBy: [{ product: 'asc' }, { code: 'asc' }],
      include: { versions: { orderBy: { version: 'desc' } } },
    });
  }

  async plan(id: string) {
    const plan = await this.prisma.plan.findUnique({
      where: { id },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          include: { _count: { select: { subscriptions: true } } },
        },
      },
    });
    if (plan === null) throw notFound('The plan');
    return plan;
  }

  createPlan(
    principal: Principal,
    input: { product: Product; code: string; name: string; description?: string | undefined },
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.create({
        data: {
          id: newId(),
          product: input.product,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          createdBy: actorOf(principal),
        },
      });
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.PLAN_CREATED,
          product: plan.product,
          payload: { planId: plan.id, code: plan.code },
        },
        requestId,
      );
      return plan;
    });
  }

  /** A new draft version, numbered after the latest. */
  draftVersion(principal: Principal, planId: string, terms: PlanVersionTerms, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({ where: { id: planId } });
      if (plan === null) throw notFound('The plan');
      const latest = await tx.planVersion.findFirst({
        where: { planId },
        orderBy: { version: 'desc' },
      });
      const version = await tx.planVersion.create({
        data: {
          id: newId(),
          planId,
          version: (latest?.version ?? 0) + 1,
          ...this.termsData(terms),
          createdBy: actorOf(principal),
        },
      });
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.PLAN_VERSION_DRAFTED,
          product: plan.product,
          payload: { planId, planVersionId: version.id, version: version.version },
        },
        requestId,
      );
      return version;
    });
  }

  /**
   * "Save and sell" (20 Dec 2026): new terms for a plan, on sale at once, in one transaction. A new
   * version is made and published, and the plan's other published versions are retired, so only the
   * new terms are sold. Customers who bought earlier terms keep them: their subscriptions still
   * point at the version they bought. Each step is audited as the separate buttons are.
   */
  sell(principal: Principal, planId: string, terms: PlanVersionTerms, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({ where: { id: planId } });
      if (plan === null) throw notFound('The plan');
      const latest = await tx.planVersion.findFirst({
        where: { planId },
        orderBy: { version: 'desc' },
      });
      const now = this.clock.now();
      const version = await tx.planVersion.create({
        data: {
          id: newId(),
          planId,
          version: (latest?.version ?? 0) + 1,
          ...this.termsData(terms),
          state: 'PUBLISHED',
          publishedAt: now,
          createdBy: actorOf(principal),
        },
      });
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.PLAN_VERSION_DRAFTED,
          product: plan.product,
          payload: { planId, planVersionId: version.id, version: version.version },
        },
        requestId,
      );
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.PLAN_PUBLISHED,
          product: plan.product,
          payload: { planVersionId: version.id, version: version.version },
        },
        requestId,
      );
      const earlier = await tx.planVersion.findMany({
        where: { planId, state: 'PUBLISHED', id: { not: version.id } },
      });
      for (const old of earlier) {
        await tx.planVersion.update({
          where: { id: old.id },
          data: { state: 'RETIRED', retiredAt: now },
        });
        await this.audit.record(
          tx,
          principal,
          {
            action: AuditAction.PLAN_RETIRED,
            product: plan.product,
            payload: { planVersionId: old.id, version: old.version, replacedBy: version.id },
          },
          requestId,
        );
      }
      // An unpublished draft left from the old way would never be sold now: it stays a draft.
      return version;
    });
  }

  /** "Stop selling": every published version of the plan retired. Subscribers keep theirs. */
  stopSelling(principal: Principal, planId: string, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({ where: { id: planId } });
      if (plan === null) throw notFound('The plan');
      const published = await tx.planVersion.findMany({ where: { planId, state: 'PUBLISHED' } });
      if (published.length === 0) {
        throw conflict('INVALID_TRANSITION', 'This plan is not on sale.');
      }
      const now = this.clock.now();
      for (const v of published) {
        await tx.planVersion.update({
          where: { id: v.id },
          data: { state: 'RETIRED', retiredAt: now },
        });
        await this.audit.record(
          tx,
          principal,
          {
            action: AuditAction.PLAN_RETIRED,
            product: plan.product,
            payload: { planVersionId: v.id, version: v.version },
          },
          requestId,
        );
      }
      return { planId, retired: published.length };
    });
  }

  updateDraft(
    principal: Principal,
    versionId: string,
    terms: PlanVersionTerms,
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.planVersion.findUnique({
        where: { id: versionId },
        include: { plan: true },
      });
      if (current === null) throw notFound('The plan version');
      if (current.state !== 'DRAFT') {
        throw conflict(
          'PLAN_VERSION_FROZEN',
          'A published or retired version cannot change. Draft a new version.',
        );
      }
      const updated = await tx.planVersion.update({
        where: { id: versionId },
        data: this.termsData(terms),
      });
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.PLAN_VERSION_DRAFTED,
          product: current.plan.product,
          payload: { planVersionId: versionId, edited: true },
        },
        requestId,
      );
      return updated;
    });
  }

  publish(principal: Principal, versionId: string, requestId?: string) {
    return this.moveVersion(
      principal,
      versionId,
      'DRAFT',
      'PUBLISHED',
      AuditAction.PLAN_PUBLISHED,
      requestId,
    );
  }

  retire(principal: Principal, versionId: string, requestId?: string) {
    return this.moveVersion(
      principal,
      versionId,
      'PUBLISHED',
      'RETIRED',
      AuditAction.PLAN_RETIRED,
      requestId,
    );
  }

  private moveVersion(
    principal: Principal,
    versionId: string,
    from: string,
    to: 'PUBLISHED' | 'RETIRED',
    action: AuditAction,
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.planVersion.findUnique({
        where: { id: versionId },
        include: { plan: true },
      });
      if (current === null) throw notFound('The plan version');
      if (current.state !== from) {
        throw conflict(
          'INVALID_TRANSITION',
          `A ${current.state.toLowerCase()} version cannot be ${to.toLowerCase()}.`,
        );
      }
      const now = this.clock.now();
      const updated = await tx.planVersion.update({
        where: { id: versionId },
        data: to === 'PUBLISHED' ? { state: to, publishedAt: now } : { state: to, retiredAt: now },
      });
      await this.audit.record(
        tx,
        principal,
        {
          action,
          product: current.plan.product,
          payload: { planVersionId: versionId, version: current.version },
        },
        requestId,
      );
      return updated;
    });
  }

  private termsData(terms: PlanVersionTerms) {
    return {
      features: [...new Set(terms.features)].sort(),
      limits: terms.limits as Prisma.InputJsonObject,
      priceMinor:
        terms.priceMinor === undefined || terms.priceMinor === null
          ? null
          : BigInt(terms.priceMinor),
      currency: terms.currency ?? null,
      billingPeriod: terms.billingPeriod ?? null,
      trialDays: terms.trialDays,
      graceDays: terms.graceDays,
    };
  }
}
