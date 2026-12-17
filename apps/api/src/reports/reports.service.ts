import { Inject, Injectable } from '@nestjs/common';

import { effectiveStatus } from '@munaxa/licensing';

import { CLOCK, type Clock } from '../core/clock';
import { PrismaService } from '../core/prisma.service';
import { paymentStateOf, termOf } from '../subscriptions/subscriptions.service';

/** What the Home page asks the operator to look at, most urgent first. */
export type NeedsYouKind =
  | 'LATE_PAYMENT'
  | 'PAUSED'
  | 'TRIAL_ENDING'
  | 'TERM_ENDING'
  | 'SETUP_FAILED';

const ORDER: Record<NeedsYouKind, number> = {
  LATE_PAYMENT: 0,
  SETUP_FAILED: 1,
  TRIAL_ENDING: 2,
  TERM_ENDING: 3,
  PAUSED: 4,
};

const DAY = 86_400_000;

/** Read-only summaries for the portal. Nothing here changes a record. */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async dashboard() {
    const now = this.clock.now();
    const soon = new Date(now.getTime() + 30 * DAY);
    const [
      customers,
      byStatus,
      byProduct,
      expiringSoon,
      licencesExpiringSoon,
      ownServer,
      latePayments,
    ] = await this.prisma.$transaction([
      this.prisma.customer.count({ where: { status: 'ACTIVE' } }),
      this.prisma.subscription.groupBy({
        by: ['status'],
        _count: { _all: true },
        orderBy: { status: 'asc' },
      }),
      this.prisma.tenantLink.groupBy({
        by: ['product'],
        _count: { _all: true },
        orderBy: { product: 'asc' },
      }),
      this.prisma.subscription.count({
        where: {
          status: { in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
          OR: [{ expiresAt: { gte: now, lte: soon } }, { trialEndsAt: { gte: now, lte: soon } }],
        },
      }),
      this.prisma.licence.count({
        where: { revokedAt: null, expiresAt: { gte: now, lte: soon } },
      }),
      this.prisma.tenantLink.count({ where: { deploymentType: 'ON_PREMISES' } }),
      this.prisma.subscription.count({
        where: {
          paymentSchedule: 'MONTHLY',
          paidUntil: { lt: now },
          status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] },
        },
      }),
    ]);
    return {
      activeCustomers: customers,
      subscriptionsByStatus: Object.fromEntries(
        byStatus.map((r) => [r.status, (r._count as { _all: number })._all]),
      ),
      tenantsByProduct: Object.fromEntries(
        byProduct.map((r) => [r.product, (r._count as { _all: number })._all]),
      ),
      expiringWithin30Days: expiringSoon,
      licencesExpiringWithin30Days: licencesExpiringSoon,
      ownServerApps: ownServer,
      latePayments,
    };
  }

  expiring(days: number) {
    const now = this.clock.now();
    const until = new Date(now.getTime() + days * DAY);
    return this.prisma.subscription.findMany({
      where: {
        status: { in: ['TRIAL', 'ACTIVE', 'PAST_DUE'] },
        OR: [{ expiresAt: { gte: now, lte: until } }, { trialEndsAt: { gte: now, lte: until } }],
      },
      include: {
        tenant: { include: { customer: true } },
        planVersion: { include: { plan: true } },
      },
      orderBy: { expiresAt: 'asc' },
    });
  }

  /**
   * The Home page's "Needs you" list: late monthly payments, paused apps, trials ending within 14
   * days, paid terms ending within 30 days (or already ended and not renewed), and new apps whose
   * set-up failed. Each item carries what its buttons need (the subscription's version). Read-only.
   */
  async needsYou() {
    const now = this.clock.now();
    const trialsBy = new Date(now.getTime() + 14 * DAY);
    const termsBy = new Date(now.getTime() + 30 * DAY);
    const [subscriptions, failed] = await this.prisma.$transaction([
      this.prisma.subscription.findMany({
        where: {
          status: { notIn: ['CANCELLED'] },
          OR: [
            { paymentSchedule: 'MONTHLY', paidUntil: { lt: now } },
            { status: 'SUSPENDED' },
            { trialEndsAt: { lte: trialsBy } },
            { expiresAt: { lte: termsBy } },
          ],
        },
        include: {
          tenant: { include: { customer: { select: { id: true, name: true } } } },
          planVersion: { include: { plan: { select: { name: true } } } },
        },
        orderBy: { createdAt: 'asc' },
        take: 500,
      }),
      this.prisma.tenantOnboarding.findMany({
        where: { status: 'FAILED' },
        select: {
          id: true,
          product: true,
          displayName: true,
          failure: true,
          updatedAt: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
    ]);

    const items: {
      kind: NeedsYouKind;
      customer: { id: string; name: string };
      product: string;
      where: 'CLOUD' | 'OWN_SERVER';
      tenantLinkId: string | null;
      subscriptionId: string | null;
      onboardingId: string | null;
      version: number | null;
      status: string | null;
      plan: string | null;
      date: string | null;
      daysLate: number;
      failure: string | null;
    }[] = [];
    for (const s of subscriptions) {
      const status = effectiveStatus(termOf(s), now);
      const payment = paymentStateOf(s, now);
      const base = {
        customer: s.tenant.customer,
        product: s.tenant.product,
        where:
          s.tenant.deploymentType === 'ON_PREMISES' ? ('OWN_SERVER' as const) : ('CLOUD' as const),
        tenantLinkId: s.tenantLinkId,
        subscriptionId: s.id,
        onboardingId: null,
        version: s.version,
        status,
        plan: s.planVersion.plan.name,
        daysLate: 0,
        failure: null,
      };
      if (status === 'CANCELLED') continue;
      if (status === 'SUSPENDED') {
        items.push({
          ...base,
          kind: 'PAUSED',
          date: payment.paidUntil,
          daysLate: payment.daysLate,
        });
      } else if (payment.late && status !== 'TRIAL' && status !== 'EXPIRED') {
        items.push({
          ...base,
          kind: 'LATE_PAYMENT',
          date: payment.paidUntil,
          daysLate: payment.daysLate,
        });
      } else if (status === 'TRIAL' && s.trialEndsAt !== null && s.trialEndsAt <= trialsBy) {
        items.push({ ...base, kind: 'TRIAL_ENDING', date: s.trialEndsAt.toISOString() });
      } else if (status !== 'TRIAL' && s.expiresAt !== null && s.expiresAt <= termsBy) {
        items.push({ ...base, kind: 'TERM_ENDING', date: s.expiresAt.toISOString() });
      }
    }
    for (const o of failed) {
      items.push({
        kind: 'SETUP_FAILED',
        customer: o.customer,
        product: o.product,
        where: 'CLOUD',
        tenantLinkId: null,
        subscriptionId: null,
        onboardingId: o.id,
        version: null,
        status: null,
        plan: null,
        date: o.updatedAt.toISOString(),
        daysLate: 0,
        failure: o.failure,
      });
    }
    items.sort(
      (a, b) =>
        ORDER[a.kind] - ORDER[b.kind] ||
        b.daysLate - a.daysLate ||
        (a.date ?? '').localeCompare(b.date ?? ''),
    );
    return items;
  }

  /** Past due, in grace, or already expired and not yet renewed or cancelled. */
  overdue() {
    const now = this.clock.now();
    return this.prisma.subscription.findMany({
      where: {
        OR: [
          { status: { in: ['PAST_DUE', 'GRACE_PERIOD', 'EXPIRED'] } },
          {
            status: { in: ['ACTIVE', 'TRIAL'] },
            OR: [{ expiresAt: { lt: now } }, { trialEndsAt: { lt: now } }],
          },
        ],
      },
      include: {
        tenant: { include: { customer: true } },
        planVersion: { include: { plan: true } },
      },
      orderBy: { expiresAt: 'asc' },
    });
  }
}
