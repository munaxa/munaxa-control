import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditAction, AuditService } from '../audit/audit.service';
import type { OperatorPrincipal, ServicePrincipal } from '../auth/principal';
import { actorOf } from '../auth/principal';
import { AppError, conflict, invalid, notFound } from '../core/errors';
import { newId } from '../core/ids';
import { PrismaService, type Transaction } from '../core/prisma.service';
import type { Product } from '../core/products';
import { CustomersService, type CustomerInput } from '../customers/customers.service';
import { LICENCE_SIGNER, type LicenceSigner } from '../licensing/licence-signer';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

/**
 * "New school" in one action (School walkthrough H-1, 29 Nov 2026).
 *
 * Before: an operator ran a provisioning task with database access, created the principal's Munaxa
 * account with a script, marked the address checked with another, added a sign-in client to
 * Identity's and School's configuration, restarted both, then created the customer here, linked the
 * tenant and started the subscription. Six steps, two restarts.
 *
 * Now the operator asks once, here. The School deployment that will serve the school picks the
 * request up with the service credential it already uses for entitlements, and does the rest
 * itself: creates the school and its principal, the school's own Munaxa organisation, and the
 * principal's invitation (Munaxa Identity's account invitation, which also checks the address).
 * It then reports the tenant it made, and only then is the tenant linked to the customer and the
 * subscription started, so the tenant identifier remains the product's own.
 *
 * What it guarantees:
 *
 * - **No new trust.** Nothing is issued, stored or sent that was not before: this service never
 *   calls a product, and the product authenticates with its existing deployment credential.
 * - **A deployment sees only its own requests.** Listing and reporting are scoped to the calling
 *   credential's deployment and product.
 * - **One organisation per customer, never Munaxa's.** The organisation is the customer's own
 *   (default: the school code); a `munaxa…` key is refused here, by the database, and by Identity.
 *   When the customer already has one (it uses Docs or Work), the operator says so and the school
 *   joins it: the deployment collects, with the request, an approval this service signs for that
 *   organisation and product, without which Identity never lets it serve an existing organisation
 *   (Identity ADR-0011).
 * - **Personal data kept only as long as needed.** The principal's address is cleared when the
 *   school is made.
 * - **Idempotent.** The product's steps are each safe to repeat, and the request stays pending
 *   until it is reported, so a crash halfway is simply carried out again.
 */

export interface OnboardingRequest {
  readonly product: Product;
  readonly deploymentId: string;
  /** An existing customer, or a new one to create in the same action. */
  readonly customerId?: string | undefined;
  readonly customer?: CustomerInput | undefined;
  readonly slug: string;
  readonly name: string;
  readonly organisation?: string | undefined;
  /** The organisation is the customer's existing one (Docs or Work): Control approves School for it. */
  readonly existingOrganisation?: boolean | undefined;
  /**
   * Another request of the same customer, made in the same setup, that creates the organisation
   * this one joins: this request reaches its deployment only once that one is done.
   */
  readonly after?: string | undefined;
  readonly administrator: {
    readonly email: string;
    readonly firstName?: string | undefined;
    readonly lastName?: string | undefined;
  };
  readonly plan?:
    | {
        readonly planVersionId: string;
        readonly start: 'TRIAL' | 'ACTIVE';
        readonly paymentSchedule?: 'MONTHLY' | 'UPFRONT' | undefined;
        readonly contractMonths?: number | undefined;
      }
    | undefined;
}

export type OnboardingReport =
  | {
      readonly outcome: 'done';
      readonly tenantId: string;
      /** What Identity did with the principal's invitation, as the product heard it. */
      readonly invitation: string;
    }
  | { readonly outcome: 'failed'; readonly reason: string };

/**
 * The products whose deployments carry out a "new tenant" request: School since 29 Nov 2026, Docs
 * and Work since the Control redesign (17 Dec 2026), so no customer waits for a first sign-in.
 */
export const ONBOARDING_PRODUCTS: readonly Product[] = ['school', 'docs', 'work'];

/** Identity's grammar for an organisation it creates (3-64 characters). */
const ORGANISATION_KEY = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

/**
 * What an operator sees of a request: never the principal's name or address, which only the
 * deployment reads (and which are cleared once the school is made).
 */
const OPERATOR_VIEW = {
  id: true,
  product: true,
  tenantSlug: true,
  displayName: true,
  organisation: true,
  existingOrganisation: true,
  afterOnboardingId: true,
  paymentSchedule: true,
  contractMonths: true,
  start: true,
  status: true,
  failure: true,
  attempts: true,
  invitation: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  completedAt: true,
  customer: { select: { id: true, name: true } },
  deployment: { select: { id: true, name: true, product: true } },
  planVersion: { select: { id: true, version: true, plan: { select: { name: true } } } },
} satisfies Prisma.TenantOnboardingSelect;

/** Munaxa Group's own organisation keys: never a customer's. Identity reserves the same. */
export const isReservedOrganisation = (key: string): boolean =>
  key.startsWith('munaxa') ||
  [
    'root',
    'admin',
    'administrator',
    'system',
    'identity',
    'platform',
    'control',
    'support',
    'operator',
    'operators',
    'internal',
    'test',
    'default',
  ].includes(key);

const PENDING_PAGE = 10;

/**
 * How long an approval for an existing organisation lasts (Identity accepts at most 30 days). Short,
 * because it is signed again each time the deployment collects the request.
 */
export const APPROVAL_SECONDS = 24 * 60 * 60;

@Injectable()
export class OnboardingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(SubscriptionsService) private readonly subscriptions: SubscriptionsService,
    @Inject(LICENCE_SIGNER) private readonly signer: LicenceSigner,
  ) {}

  list(query: {
    status?: string | undefined;
    customerId?: string | undefined;
    limit: number;
    offset: number;
  }) {
    const where = {
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.customerId === undefined ? {} : { customerId: query.customerId }),
    };
    return this.prisma.$transaction([
      this.prisma.tenantOnboarding.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.offset,
        take: query.limit,
        select: OPERATOR_VIEW,
      }),
      this.prisma.tenantOnboarding.count({ where }),
    ]);
  }

  /** The operator's one action. Creates the customer too when asked; nothing else happens here. */
  async request(principal: OperatorPrincipal, input: OnboardingRequest, requestId?: string) {
    try {
      return await this.prisma.$transaction((tx) =>
        this.requestIn(tx, principal, input, requestId),
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw conflict(
          'ONBOARDING_EXISTS',
          'A new tenant with that code or organisation was already asked for.',
        );
      }
      throw error;
    }
  }

  /**
   * {@link request} inside the caller's transaction: the guided customer setup asks for a school in
   * the same transaction that links the customer's Docs or Work, so all of it happens or none.
   */
  async requestIn(
    tx: Transaction,
    principal: OperatorPrincipal,
    input: OnboardingRequest,
    requestId?: string,
  ) {
    if (!ONBOARDING_PRODUCTS.includes(input.product)) {
      throw invalid(`New ${input.product} tenants are not made this way yet.`);
    }
    const organisation = input.organisation ?? input.slug;
    if (!ORGANISATION_KEY.test(organisation)) {
      throw invalid('The organisation needs 3-64 lowercase letters, digits and "-".', {
        field: 'organisation',
      });
    }
    if (isReservedOrganisation(organisation)) {
      throw invalid(
        "That organisation is Munaxa's own. A customer always has its own organisation.",
        { field: 'organisation' },
      );
    }
    if ((input.customerId === undefined) === (input.customer === undefined)) {
      throw invalid('Name an existing customer or a new one, not both.');
    }
    const existingOrganisation = input.existingOrganisation === true;
    if (
      existingOrganisation &&
      (input.customerId === undefined || input.organisation === undefined)
    ) {
      throw invalid(
        "Name the existing customer and its organisation to add the app to the customer's organisation.",
        { field: 'organisation' },
      );
    }
    const deployment = await tx.productDeployment.findUnique({
      where: { id: input.deploymentId },
    });
    if (deployment === null) throw notFound('The deployment');
    if (deployment.product !== input.product) {
      throw invalid(`Deployment ${deployment.name} serves ${deployment.product}.`);
    }
    if (input.plan !== undefined) {
      const version = await tx.planVersion.findUnique({
        where: { id: input.plan.planVersionId },
        include: { plan: true },
      });
      if (version === null) throw notFound('The plan version');
      if (version.plan.product !== input.product) {
        throw invalid(`That plan is for ${version.plan.product}.`);
      }
      if (version.state !== 'PUBLISHED') {
        throw conflict('PLAN_VERSION_NOT_PUBLISHED', 'Only a published plan version can be sold.');
      }
      if (input.plan.start === 'TRIAL' && version.trialDays <= 0) {
        throw invalid('This plan version offers no trial.');
      }
      if (input.plan.start === 'ACTIVE' && version.billingPeriod === null) {
        throw invalid(
          'This plan version has no billing period; start it from the subscription page.',
        );
      }
    }

    let customerId = input.customerId;
    if (customerId === undefined) {
      const created = await tx.customer.create({
        data: {
          id: newId(),
          name: input.customer!.name,
          legalName: input.customer!.legalName ?? null,
          country: input.customer!.country ?? null,
          contactEmail: input.customer!.contactEmail ?? null,
          createdBy: actorOf(principal),
        },
      });
      customerId = created.id;
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.CUSTOMER_CREATED,
          customerId,
          payload: { name: created.name, source: 'ONBOARDING' },
        },
        requestId,
      );
    } else {
      const customer = await tx.customer.findUnique({ where: { id: customerId } });
      if (customer === null) throw notFound('The customer');
      if (customer.status !== 'ACTIVE') {
        throw conflict('CUSTOMER_CLOSED', 'A closed customer cannot gain tenants.');
      }
    }
    if (input.after !== undefined) {
      // Joining the organisation another request of this customer makes, in the same setup.
      const first = await tx.tenantOnboarding.findUnique({ where: { id: input.after } });
      if (
        first === null ||
        first.customerId !== customerId ||
        first.organisation !== organisation ||
        first.product === input.product ||
        first.status === 'FAILED' ||
        !existingOrganisation
      ) {
        throw invalid("The app can join only this customer's own organisation.", {
          field: 'organisation',
        });
      }
    }
    if (existingOrganisation) {
      // Joining an existing organisation lets this product's deployment serve everybody in it,
      // so it is approved only for a customer that already has Docs or Work (or asked for one in
      // this same setup), and never for an organisation another customer's request named
      // (security review of ADR-0011, finding 1).
      // Or one Control itself had made for this customer by an earlier finished request (a School
      // customer adding Work, 20 Dec 2026): Control's own record ties it to the customer.
      const products =
        input.after !== undefined
          ? 1
          : (await tx.tenantLink.count({
              where: { customerId, product: { in: ['docs', 'work'] } },
            })) +
            (await tx.tenantOnboarding.count({
              where: { customerId, organisation, status: 'DONE', existingOrganisation: false },
            }));
      if (products === 0) {
        throw invalid(
          'This customer has no Docs or Work tenant, so it has no organisation to join yet.',
          { field: 'existingOrganisation' },
        );
      }
    }
    // Joined or new, never one another customer's request, app or reported organisation names:
    // a new one Identity would refuse anyway, and its failed request would hold the name
    // (security review of control#35, L-2).
    await this.refuseIfElsewhere(tx, customerId, organisation);

    // Asked for already: said in words here, as the unique keys would (a race still meets them).
    const taken = await tx.tenantOnboarding.findFirst({
      where: { product: input.product, OR: [{ tenantSlug: input.slug }, { organisation }] },
      select: { id: true },
    });
    if (taken !== null) {
      throw conflict(
        'ONBOARDING_EXISTS',
        'A new tenant with that code or organisation was already asked for.',
      );
    }

    const onboarding = await tx.tenantOnboarding.create({
      data: {
        id: newId(),
        product: input.product,
        deploymentId: deployment.id,
        customerId,
        tenantSlug: input.slug,
        displayName: input.name,
        organisation,
        existingOrganisation,
        afterOnboardingId: input.after ?? null,
        paymentSchedule: input.plan?.paymentSchedule ?? null,
        contractMonths: input.plan?.contractMonths ?? null,
        adminEmail: input.administrator.email.trim().toLowerCase(),
        adminFirstName: input.administrator.firstName ?? null,
        adminLastName: input.administrator.lastName ?? null,
        planVersionId: input.plan?.planVersionId ?? null,
        start: input.plan?.start ?? null,
        createdBy: actorOf(principal),
      },
    });
    await this.audit.record(
      tx,
      principal,
      {
        action: AuditAction.ONBOARDING_REQUESTED,
        customerId,
        product: input.product,
        payload: {
          onboardingId: onboarding.id,
          deploymentId: deployment.id,
          slug: onboarding.tenantSlug,
          organisation,
          existingOrganisation,
          after: onboarding.afterOnboardingId,
          planVersionId: onboarding.planVersionId,
        },
      },
      requestId,
    );
    return onboarding;
  }

  /** A failed request, asked for again. */
  async retry(principal: OperatorPrincipal, id: string, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.tenantOnboarding.updateMany({
        where: { id, status: 'FAILED' },
        data: { status: 'PENDING', failure: null, version: { increment: 1 } },
      });
      if (count === 0) {
        const exists = await tx.tenantOnboarding.findUnique({ where: { id } });
        if (exists === null) throw notFound('The onboarding');
        throw conflict('ONBOARDING_NOT_FAILED', 'Only a failed request can be tried again.');
      }
      const row = await tx.tenantOnboarding.findUniqueOrThrow({
        where: { id },
        select: { ...OPERATOR_VIEW, customerId: true },
      });
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.ONBOARDING_RETRIED,
          customerId: row.customerId,
          product: row.product,
          payload: { onboardingId: id },
        },
        requestId,
      );
      return row;
    });
  }

  /** What this deployment has been asked to make, oldest first. Its own requests only. */
  async pendingFor(service: ServicePrincipal, product: string) {
    if (product !== service.product) throw notFound('The product');
    const rows = await this.prisma.tenantOnboarding.findMany({
      where: {
        deploymentId: service.deploymentId,
        product,
        status: 'PENDING',
        // A request that joins another's organisation waits until that one has made it.
        OR: [{ afterOnboardingId: null }, { after: { status: 'DONE' } }],
      },
      orderBy: { createdAt: 'asc' },
      take: PENDING_PAGE,
    });
    const items = await Promise.all(
      rows.map(async (row) => {
        let approval: string | undefined;
        if (row.existingOrganisation) {
          // One signing failure (a KMS throttle) holds back only this request, not the others.
          approval = await this.approve(row.organisation, row.product, row.id).catch(
            () => undefined,
          );
          if (approval === undefined) return null;
        }
        return {
          id: row.id,
          tenant: { slug: row.tenantSlug, name: row.displayName },
          organisation: row.organisation,
          ...(approval !== undefined && { approval }),
          administrator: {
            email: row.adminEmail,
            firstName: row.adminFirstName,
            lastName: row.adminLastName,
          },
        };
      }),
    );
    return items.filter((item) => item !== null);
  }

  /**
   * Munaxa Control's approval for `product` to serve the customer's existing `organisation`
   * (Identity ADR-0011): a compact JWS signed with the licence key, whose public half Identity
   * holds. Signed when the deployment collects the request, so it is fresh while the request waits;
   * it names one organisation and one product and expires.
   */
  private approve(organisation: string, product: string, onboardingId: string): Promise<string> {
    const now = Math.floor(Date.now() / 1_000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const body = encode({
      typ: 'munaxa-organisation-approval',
      iss: 'munaxa-control',
      aud: 'munaxa-identity',
      org: organisation,
      product,
      jti: onboardingId,
      iat: now,
      exp: now + APPROVAL_SECONDS,
    });
    return this.signer.sign((signer) => {
      const head = encode({ alg: signer.algorithm, typ: 'JWT', kid: this.signer.kid });
      return `${head}.${body}.${signer.sign(`${head}.${body}`).value}`;
    });
  }

  /**
   * The deployment says what happened. `done` links the tenant it made to the customer (its own
   * identifier, as with any tenant) and starts the subscription that was asked for, then forgets
   * the principal's address. `failed` keeps the request for an operator to try again.
   */
  async report(
    service: ServicePrincipal,
    product: string,
    id: string,
    report: OnboardingReport,
    requestId?: string,
  ) {
    if (product !== service.product) throw notFound('The product');
    const row = await this.prisma.tenantOnboarding.findFirst({
      where: { id, deploymentId: service.deploymentId, product },
    });
    if (row === null) throw notFound('The onboarding');
    if (row.status === 'DONE') {
      // A repeated report of the same tenant is answered as the first was; anything else conflicts.
      if (report.outcome === 'done' && (await this.sameTenant(row.tenantLinkId, report.tenantId))) {
        return this.view(row.id);
      }
      throw conflict('ONBOARDING_DONE', 'This request was already completed.');
    }
    if (row.status !== 'PENDING') {
      throw conflict('ONBOARDING_NOT_PENDING', 'This request is not waiting for the deployment.');
    }

    if (report.outcome === 'failed') {
      await this.prisma.$transaction(async (tx) => {
        await tx.tenantOnboarding.update({
          where: { id },
          data: {
            status: 'FAILED',
            failure: report.reason,
            attempts: { increment: 1 },
            version: { increment: 1 },
          },
        });
        await this.audit.record(
          tx,
          service,
          {
            action: AuditAction.ONBOARDING_FAILED,
            customerId: row.customerId,
            product: row.product,
            payload: { onboardingId: id, reason: report.reason },
          },
          requestId,
        );
      });
      return this.view(id);
    }

    // The tenant: linked once, to this customer and deployment. A tenant already linked to another
    // customer is never moved by a report.
    const tenantLinkId = await this.linkOnce(
      service,
      row,
      product as Product,
      report.tenantId,
      requestId,
    );

    let subscriptionId = row.subscriptionId;
    if (row.planVersionId !== null && row.start !== null && subscriptionId === null) {
      try {
        subscriptionId = await this.subscriptions.create(
          service,
          {
            tenantLinkId,
            planVersionId: row.planVersionId,
            start: row.start as 'TRIAL' | 'ACTIVE',
            paymentSchedule: (row.paymentSchedule as 'MONTHLY' | 'UPFRONT' | null) ?? undefined,
            contractMonths: row.contractMonths ?? undefined,
            // Sold when the request was made; Save and sell or Stop selling since keeps it.
            soldEarlier: true,
            reason: `New ${row.product} tenant ${row.tenantSlug} (${row.createdBy})`,
          },
          requestId,
        );
      } catch (error) {
        // Already started by an earlier, interrupted report: keep the one that exists.
        if (!(error instanceof AppError && error.code === 'SUBSCRIPTION_EXISTS')) throw error;
        const live = await this.prisma.subscription.findFirst({
          where: { tenantLinkId, status: { not: 'CANCELLED' } },
          select: { id: true },
        });
        subscriptionId = live?.id ?? null;
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // Two copies of the deployment reporting at once: the first one completes it.
      const { count } = await tx.tenantOnboarding.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: 'DONE',
          failure: null,
          invitation: report.invitation,
          tenantLinkId,
          subscriptionId,
          // The school holds its principal now; this service no longer needs the address.
          adminEmail: null,
          adminFirstName: null,
          adminLastName: null,
          attempts: { increment: 1 },
          version: { increment: 1 },
          completedAt: new Date(),
        },
      });
      if (count === 0) return;
      await this.audit.record(
        tx,
        service,
        {
          action: AuditAction.ONBOARDING_COMPLETED,
          customerId: row.customerId,
          tenantLinkId,
          product: row.product,
          subscriptionId,
          payload: {
            onboardingId: id,
            tenantRef: report.tenantId,
            organisation: row.organisation,
            invitation: report.invitation,
          },
        },
        requestId,
      );
    });
    return this.view(id);
  }

  /** Refuses an organisation another customer's request, app or reported label already names. */
  private async refuseIfElsewhere(
    tx: Transaction,
    customerId: string,
    organisation: string,
  ): Promise<void> {
    const asked = await tx.tenantOnboarding.findFirst({
      where: { organisation, customerId: { not: customerId } },
      select: { id: true },
    });
    const named = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM tenant_link l
      LEFT JOIN tenant_sighting s
        ON s.product = l.product AND s.tenant_ref = l.tenant_ref AND s.deployment_id = l.deployment_id
      WHERE l.customer_id <> ${customerId}::uuid
        AND (lower(l.tenant_ref) = ${organisation}
          OR lower(l.display_name) = ${organisation}
          OR (l.product IN ('docs', 'work') AND lower(s.label) = ${organisation}))`;
    if (asked !== null || Number(named[0]?.n ?? 0) > 0) {
      throw conflict(
        'ORGANISATION_OF_ANOTHER_CUSTOMER',
        "That organisation belongs to another customer's apps.",
      );
    }
  }

  /** The tenant, linked once to this request's customer and deployment, never moved. */
  private async linkOnce(
    service: ServicePrincipal,
    row: { customerId: string; deploymentId: string; displayName: string },
    product: Product,
    tenantRef: string,
    requestId?: string,
  ): Promise<string> {
    const find = () =>
      this.prisma.tenantLink.findUnique({
        where: { product_tenantRef: { product, tenantRef } },
      });
    let existing = await find();
    if (existing === null) {
      try {
        const linked = await this.customers.linkTenant(
          service,
          row.customerId,
          {
            product,
            tenantRef,
            deploymentType: 'SAAS',
            deploymentId: row.deploymentId,
            displayName: row.displayName,
          },
          requestId,
        );
        return linked.id;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
        existing = await find();
        if (existing === null) throw error;
      }
    }
    if (existing.customerId !== row.customerId || existing.deploymentId !== row.deploymentId) {
      throw conflict('TENANT_LINKED_ELSEWHERE', 'That tenant belongs to another customer.');
    }
    return existing.id;
  }

  private async sameTenant(tenantLinkId: string | null, tenantRef: string): Promise<boolean> {
    if (tenantLinkId === null) return false;
    const link = await this.prisma.tenantLink.findUnique({ where: { id: tenantLinkId } });
    return link?.tenantRef === tenantRef;
  }

  private async view(id: string) {
    const row = await this.prisma.tenantOnboarding.findUniqueOrThrow({ where: { id } });
    return {
      id: row.id,
      status: row.status,
      tenantLinkId: row.tenantLinkId,
      subscriptionId: row.subscriptionId,
    };
  }
}
