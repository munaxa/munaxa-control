import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { effectiveStatus } from '@munaxa/licensing';

import { AuditAction, AuditService } from '../audit/audit.service';
import type { Principal } from '../auth/principal';
import { actorOf } from '../auth/principal';
import { CLOCK, type Clock } from '../core/clock';
import { conflict, invalid, notFound } from '../core/errors';
import { newId } from '../core/ids';
import { PrismaService, type Transaction } from '../core/prisma.service';
import type { Product } from '../core/products';
import { paymentStateOf, termOf } from '../subscriptions/subscriptions.service';
import { TenantSightingsService } from './tenant-sightings.service';

export interface CustomerInput {
  readonly name: string;
  readonly legalName?: string | undefined;
  readonly country?: string | undefined;
  readonly contactEmail?: string | undefined;
}

export interface TenantInput {
  readonly product: Product;
  readonly tenantRef: string;
  readonly deploymentType: 'SAAS' | 'ON_PREMISES';
  readonly deploymentId?: string | undefined;
  readonly displayName: string;
}

/** Customers and the tenants they hold in each product. Nothing here is ever deleted. */
@Injectable()
export class CustomersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(TenantSightingsService) private readonly sightings: TenantSightingsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * The Customers list: each customer with its apps and how each stands (paid, trial, late,
   * paused, ending), filtered by one of the chips (20 Dec 2026), and how many match each chip.
   * Read-only.
   */
  async list(query: {
    search?: string | undefined;
    status?: string | undefined;
    show?: CustomerFilter | undefined;
    limit: number;
    offset: number;
  }) {
    const now = this.clock.now();
    const searched: Prisma.CustomerWhereInput = {
      ...(query.search !== undefined &&
        query.search.trim() !== '' && {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' as const } },
            { legalName: { contains: query.search, mode: 'insensitive' as const } },
            { contactEmail: { contains: query.search, mode: 'insensitive' as const } },
            { tenants: { some: { tenantRef: { equals: query.search } } } },
          ],
        }),
    };
    const where: Prisma.CustomerWhereInput = {
      ...searched,
      ...(query.status !== undefined && { status: query.status }),
      ...(query.show !== undefined && filterWhere(query.show, now)),
    };
    const [items, total, active, ...counts] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: query.offset,
        take: query.limit,
        include: {
          _count: { select: { tenants: true } },
          tenants: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              product: true,
              deploymentType: true,
              subscriptions: {
                where: { status: { not: 'CANCELLED' } },
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: {
                  id: true,
                  status: true,
                  startsAt: true,
                  trialEndsAt: true,
                  expiresAt: true,
                  graceUntil: true,
                  cancelledAt: true,
                  paymentSchedule: true,
                  paidUntil: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.customer.count({ where }),
      this.prisma.customer.count({ where: { ...searched, status: 'ACTIVE' } }),
      ...CUSTOMER_FILTERS.map((f) =>
        this.prisma.customer.count({ where: { ...searched, ...filterWhere(f, now) } }),
      ),
    ]);
    return {
      items: items.map(({ tenants, ...customer }) => ({
        ...customer,
        apps: tenants.map((t) => {
          const s = t.subscriptions[0];
          const payment = s === undefined ? null : paymentStateOf(s, now);
          return {
            tenantLinkId: t.id,
            product: t.product,
            where: t.deploymentType === 'ON_PREMISES' ? 'OWN_SERVER' : 'CLOUD',
            subscription:
              s === undefined
                ? null
                : {
                    id: s.id,
                    status: effectiveStatus(termOf(s), now),
                    paymentSchedule: s.paymentSchedule,
                    paidUntil: s.paidUntil?.toISOString() ?? null,
                    late: payment?.late ?? false,
                    daysLate: payment?.daysLate ?? 0,
                    trialEndsAt: s.trialEndsAt?.toISOString() ?? null,
                    expiresAt: s.expiresAt?.toISOString() ?? null,
                  },
          };
        }),
      })),
      total,
      counts: {
        active,
        ...Object.fromEntries(CUSTOMER_FILTERS.map((f, i) => [f, counts[i] ?? 0])),
      },
    };
  }

  async get(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        tenants: {
          orderBy: { createdAt: 'asc' },
          include: {
            deployment: true,
            subscriptions: {
              orderBy: { createdAt: 'desc' },
              include: { planVersion: { include: { plan: true } } },
            },
            installations: { orderBy: { registeredAt: 'desc' } },
          },
        },
      },
    });
    if (customer === null) throw notFound('The customer');
    // The name each product reported for the tenant (its organisation's key, for Docs), so the
    // portal offers it when a school joins the customer's organisation.
    const sightings = await this.prisma.tenantSighting.findMany({
      where: {
        OR: customer.tenants
          .filter((t) => t.deploymentId !== null)
          .map((t) => ({
            product: t.product,
            tenantRef: t.tenantRef,
            deploymentId: t.deploymentId!,
          })),
        label: { not: null },
      },
      select: { product: true, tenantRef: true, deploymentId: true, label: true },
    });
    return {
      ...customer,
      tenants: customer.tenants.map((t) => ({
        ...t,
        reportedLabel:
          sightings.find(
            (s) =>
              s.product === t.product &&
              s.tenantRef === t.tenantRef &&
              s.deploymentId === t.deploymentId,
          )?.label ?? null,
      })),
    };
  }

  create(principal: Principal, input: CustomerInput, requestId?: string) {
    return this.prisma.$transaction((tx) => this.createIn(tx, principal, input, requestId));
  }

  /** {@link create} inside the caller's transaction. */
  async createIn(tx: Transaction, principal: Principal, input: CustomerInput, requestId?: string) {
    const customer = await tx.customer.create({
      data: {
        id: newId(),
        name: input.name,
        legalName: input.legalName ?? null,
        country: input.country ?? null,
        contactEmail: input.contactEmail ?? null,
        createdBy: actorOf(principal),
      },
    });
    await this.audit.record(
      tx,
      principal,
      {
        action: AuditAction.CUSTOMER_CREATED,
        customerId: customer.id,
        payload: { name: customer.name },
      },
      requestId,
    );
    return customer;
  }

  update(
    principal: Principal,
    id: string,
    expectedVersion: number,
    patch: Partial<CustomerInput> & { status?: 'ACTIVE' | 'CLOSED' | undefined },
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.customer.findUnique({ where: { id } });
      if (current === null) throw notFound('The customer');
      // Optimistic: the version in the WHERE clause, so two operators editing at once cannot both win.
      const { count } = await tx.customer.updateMany({
        where: { id, version: expectedVersion },
        data: {
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.legalName !== undefined && { legalName: patch.legalName }),
          ...(patch.country !== undefined && { country: patch.country }),
          ...(patch.contactEmail !== undefined && { contactEmail: patch.contactEmail }),
          ...(patch.status !== undefined && { status: patch.status }),
          version: { increment: 1 },
        },
      });
      if (count === 0)
        throw conflict(
          'VERSION_CONFLICT',
          'Someone else changed this customer first. Reload and try again.',
        );
      await this.audit.record(
        tx,
        principal,
        {
          action: AuditAction.CUSTOMER_UPDATED,
          customerId: id,
          payload: { changed: Object.keys(patch) },
        },
        requestId,
      );
      return tx.customer.findUniqueOrThrow({ where: { id } });
    });
  }

  /**
   * Link a tenant the product reported. Its product, identifier and deployment are the sighting's —
   * what the deployment's own credential asked about — so nothing about the tenant is typed. The
   * display name defaults to the product's label for it, then to the identifier.
   */
  async linkSightedTenant(
    principal: Principal,
    customerId: string,
    sightingId: string,
    displayName: string | undefined,
    requestId?: string,
  ) {
    const sighting = await this.sightings.unlinkedById(sightingId);
    if (sighting === null) throw notFound('An unlinked tenant with that sighting');
    return this.linkTenant(
      principal,
      customerId,
      {
        product: sighting.product as Product,
        tenantRef: sighting.tenantRef,
        deploymentType: 'SAAS',
        deploymentId: sighting.deploymentId,
        displayName: displayName ?? sighting.label ?? sighting.tenantRef,
      },
      requestId,
      sighting.id,
    );
  }

  linkTenant(
    principal: Principal,
    customerId: string,
    input: TenantInput,
    requestId?: string,
    sightingId?: string,
  ) {
    return this.prisma.$transaction((tx) =>
      this.linkTenantIn(tx, principal, customerId, input, requestId, sightingId),
    );
  }

  /** {@link linkTenant} inside the caller's transaction (a guided setup does several at once). */
  async linkTenantIn(
    tx: Transaction,
    principal: Principal,
    customerId: string,
    input: TenantInput,
    requestId?: string,
    sightingId?: string,
  ) {
    const customer = await tx.customer.findUnique({ where: { id: customerId } });
    if (customer === null) throw notFound('The customer');
    if (customer.status !== 'ACTIVE')
      throw conflict('CUSTOMER_CLOSED', 'A closed customer cannot gain tenants.');
    if (input.deploymentType === 'SAAS') {
      if (input.deploymentId === undefined)
        throw invalid('A SaaS tenant names the deployment that serves it.');
      const deployment = await tx.productDeployment.findUnique({
        where: { id: input.deploymentId },
      });
      if (deployment === null) throw notFound('The deployment');
      // The tenant and the deployment must be the same product, or the deployment's credential
      // would be able to read another product's entitlements.
      if (deployment.product !== input.product) {
        throw invalid(
          `Deployment ${deployment.name} serves ${deployment.product}, not ${input.product}.`,
        );
      }
    } else if (input.deploymentId !== undefined) {
      throw invalid('An on-premises tenant is not served by a deployment.');
    }
    const tenant = await tx.tenantLink.create({
      data: {
        id: newId(),
        customerId,
        product: input.product,
        tenantRef: input.tenantRef,
        deploymentType: input.deploymentType,
        deploymentId: input.deploymentType === 'SAAS' ? (input.deploymentId ?? null) : null,
        displayName: input.displayName,
        createdBy: actorOf(principal),
      },
    });
    await this.audit.record(
      tx,
      principal,
      {
        action: AuditAction.TENANT_LINKED,
        customerId,
        tenantLinkId: tenant.id,
        product: tenant.product,
        payload: {
          tenantRef: tenant.tenantRef,
          deploymentType: tenant.deploymentType,
          source: sightingId === undefined ? 'ENTERED' : 'SIGHTING',
          ...(sightingId !== undefined && { sightingId }),
        },
      },
      requestId,
    );
    return tenant;
  }

  tenants(query: {
    product?: Product | undefined;
    search?: string | undefined;
    limit: number;
    offset: number;
  }) {
    return this.prisma.tenantLink.findMany({
      where: {
        ...(query.product !== undefined && { product: query.product }),
        ...(query.search !== undefined &&
          query.search !== '' && {
            OR: [
              { tenantRef: { contains: query.search } },
              { displayName: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }),
      },
      include: { customer: true, deployment: true },
      orderBy: { createdAt: 'desc' },
      skip: query.offset,
      take: query.limit,
    });
  }
}

/** The chips on the Customers list (20 Dec 2026). */
export const CUSTOMER_FILTERS = [
  'late',
  'trial',
  'ending',
  'paused',
  'own-server',
  'closed',
] as const;
export type CustomerFilter = (typeof CUSTOMER_FILTERS)[number];

const DAY = 86_400_000;

/** Which customers a chip keeps, read from the stored records (the sweep keeps them current). */
function filterWhere(filter: CustomerFilter, now: Date): Prisma.CustomerWhereInput {
  const live = { status: { notIn: ['CANCELLED'] } };
  // Every chip but Closed is about the customers still served.
  const anySubscription = (where: Prisma.SubscriptionWhereInput): Prisma.CustomerWhereInput => ({
    status: 'ACTIVE',
    tenants: { some: { subscriptions: { some: { ...live, ...where } } } },
  });
  switch (filter) {
    case 'late':
      // A monthly payment not recorded in time, as on Home; a trial or a paused app is not late.
      return anySubscription({
        OR: [
          {
            paymentSchedule: 'MONTHLY',
            paidUntil: { lt: now },
            status: { notIn: ['CANCELLED', 'TRIAL', 'SUSPENDED', 'EXPIRED'] },
          },
          { status: { in: ['PAST_DUE', 'GRACE_PERIOD'] } },
        ],
      });
    case 'trial':
      return anySubscription({ status: 'TRIAL' });
    case 'ending':
      return anySubscription({
        status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] },
        expiresAt: { lte: new Date(now.getTime() + 60 * DAY) },
      });
    case 'paused':
      return anySubscription({ status: 'SUSPENDED' });
    case 'own-server':
      return { status: 'ACTIVE', tenants: { some: { deploymentType: 'ON_PREMISES' } } };
    case 'closed':
      return { status: 'CLOSED' };
  }
}
