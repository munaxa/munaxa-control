import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditAction, AuditService } from '../audit/audit.service';
import type { OperatorPrincipal, ServicePrincipal } from '../auth/principal';
import { CLOCK, type Clock } from '../core/clock';
import { conflict, notFound } from '../core/errors';
import { newId } from '../core/ids';
import { PrismaService, type Transaction } from '../core/prisma.service';
import { MAILER, type Mailer } from './mailer';
import { reminderEmail } from './reminder-email';

const DAY = 86_400_000;
/** How long a cancelled cloud customer can sign in to export (terms of use, section 3). */
export const EXPORT_DAYS = 90;
/**
 * Never sooner than this from the day the schedule is made, so every customer gets at least the
 * 30-day reminder, including those cancelled before this rule existed.
 */
export const MIN_NOTICE_DAYS = 30;
const REMINDERS = [30, 7] as const;
const PAGE = 20;

const SYSTEM = { kind: 'SYSTEM', name: 'data-deletion' } as const;

type DeletionRow = Prisma.TenantDeletionGetPayload<object>;

export interface DeletionSweep {
  readonly scheduled: number;
  readonly stopped: number;
  readonly reminded: number;
  readonly reminderFailures: number;
}

/**
 * When a cancelled cloud customer's data is deleted, and telling them first.
 *
 * A cloud tenant whose subscription is cancelled, with no new one, is scheduled for deletion
 * {@link EXPORT_DAYS} days after the cancellation. Meanwhile the product answers it as export-only
 * (`entitlements`), and the customer is emailed 30 and 7 days before. On the day, the tenant's own
 * deployment is handed the deletion (`products/:product/deletions`), deletes the data and reports
 * back. A new subscription before then stops it; one after it has been handed out is refused.
 *
 * Nothing here deletes a row of Control's own: the customer, its tenant links, subscriptions and
 * this schedule are Munaxa's own records of what was sold (kept as tax and commercial law require).
 */
@Injectable()
export class DeletionsService {
  private readonly logger = new Logger(DeletionsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /** The date a cancellation made now (or `cancelledAt`) is deleted on. */
  dueFor(cancelledAt: Date, now: Date = this.clock.now()): Date {
    return new Date(
      Math.max(cancelledAt.getTime() + EXPORT_DAYS * DAY, now.getTime() + MIN_NOTICE_DAYS * DAY),
    );
  }

  /**
   * Schedules a cloud tenant whose subscription was just cancelled, inside that transaction. An
   * own-server tenant is never scheduled. A schedule already running or done is left as it is.
   */
  async scheduleIn(
    tx: Transaction,
    tenantLinkId: string,
    cancelledAt: Date,
    actor: string,
    requestId?: string,
  ): Promise<void> {
    const tenant = await tx.tenantLink.findUnique({
      where: { id: tenantLinkId },
      include: { deletion: true },
    });
    if (tenant === null || tenant.deploymentType !== 'SAAS' || tenant.deploymentId === null) return;
    // Another live subscription on the tenant (none should exist): nothing to delete.
    const live = await tx.subscription.count({
      where: { tenantLinkId, status: { not: 'CANCELLED' } },
    });
    if (live > 0) return;
    const dueAt = this.dueFor(cancelledAt);
    const existing = tenant.deletion;
    if (existing !== null && existing.status !== 'STOPPED') return;
    if (existing === null) {
      await tx.tenantDeletion.create({
        data: {
          id: newId(),
          tenantLinkId,
          customerId: tenant.customerId,
          product: tenant.product,
          deploymentId: tenant.deploymentId,
          tenantRef: tenant.tenantRef,
          cancelledAt,
          dueAt,
          createdBy: actor,
        },
      });
    } else {
      await tx.tenantDeletion.update({
        where: { id: existing.id },
        data: {
          status: 'SCHEDULED',
          cancelledAt,
          dueAt,
          reminded30At: null,
          reminded7At: null,
          reminderFailure: null,
          earlyReason: null,
          version: { increment: 1 },
        },
      });
    }
    await this.audit.record(
      tx,
      SYSTEM,
      {
        action: AuditAction.DATA_DELETION_SCHEDULED,
        customerId: tenant.customerId,
        tenantLinkId,
        product: tenant.product,
        payload: { cancelledAt: cancelledAt.toISOString(), dueAt: dueAt.toISOString() },
      },
      requestId,
    );
  }

  /**
   * Before a tenant is sold a subscription, inside that transaction: a scheduled deletion stops; a
   * tenant whose data is being or has been deleted is refused (its product has nothing left).
   */
  async beforeNewSubscriptionIn(tx: Transaction, tenantLinkId: string, requestId?: string) {
    await this.lockTenant(tx, tenantLinkId);
    const row = await tx.tenantDeletion.findUnique({ where: { tenantLinkId } });
    if (row === null || row.status === 'STOPPED') return;
    if (row.status === 'DELETING' || row.status === 'DONE') {
      throw conflict(
        'TENANT_DATA_DELETED',
        "This customer's data in this app has been deleted. Set the app up again as new.",
      );
    }
    await tx.tenantDeletion.update({
      where: { id: row.id },
      data: { status: 'STOPPED', version: { increment: 1 } },
    });
    await this.audit.record(
      tx,
      SYSTEM,
      {
        action: AuditAction.DATA_DELETION_STOPPED,
        customerId: row.customerId,
        tenantLinkId,
        product: row.product,
        payload: { reason: 'new subscription', dueAt: row.dueAt.toISOString() },
      },
      requestId,
    );
  }

  /**
   * The scheduled part of `sweep.js`: schedules cancelled cloud tenants not yet scheduled (those
   * cancelled before this existed), stops schedules a new subscription overtook, and sends the
   * reminders that are due. Idempotent; a reminder is marked only once it was sent.
   */
  async sweep(): Promise<DeletionSweep> {
    const now = this.clock.now();
    let scheduled = 0;
    let stopped = 0;

    // Cloud tenants with a cancelled subscription, none live, and no running schedule.
    const unscheduled = await this.prisma.tenantLink.findMany({
      where: {
        deploymentType: 'SAAS',
        deploymentId: { not: null },
        subscriptions: { some: { status: 'CANCELLED' }, every: { status: 'CANCELLED' } },
        OR: [{ deletion: null }, { deletion: { status: 'STOPPED' } }],
      },
      include: {
        deletion: true,
        subscriptions: { orderBy: { cancelledAt: 'desc' }, take: 1 },
      },
    });
    for (const tenant of unscheduled) {
      const cancelledAt = tenant.subscriptions[0]?.cancelledAt;
      if (cancelledAt === null || cancelledAt === undefined) continue;
      // A STOPPED schedule is renewed only by a cancellation after the one it was stopped from.
      if (tenant.deletion !== null && cancelledAt <= tenant.deletion.cancelledAt) continue;
      await this.prisma.$transaction(async (tx) => {
        await this.lockTenant(tx, tenant.id);
        await this.scheduleIn(tx, tenant.id, cancelledAt, 'system:sweep');
      });
      scheduled += 1;
    }

    // Schedules a live subscription overtook (every sale stops them; this is the safety net).
    const overtaken = await this.prisma.tenantDeletion.findMany({
      where: {
        status: 'SCHEDULED',
        tenant: { subscriptions: { some: { status: { not: 'CANCELLED' } } } },
      },
    });
    for (const row of overtaken) {
      await this.prisma.$transaction((tx) => this.beforeNewSubscriptionIn(tx, row.tenantLinkId));
      stopped += 1;
    }

    const { reminded, failures } = await this.remind(now);
    return { scheduled, stopped, reminded, reminderFailures: failures };
  }

  private async remind(now: Date): Promise<{ reminded: number; failures: number }> {
    let reminded = 0;
    let failures = 0;
    const due = await this.prisma.tenantDeletion.findMany({
      where: {
        status: 'SCHEDULED',
        hold: false,
        dueAt: { gt: now, lte: new Date(now.getTime() + REMINDERS[0] * DAY) },
        OR: [{ reminded30At: null }, { reminded7At: null }],
      },
      include: { customer: true },
    });
    for (const row of due) {
      const msLeft = row.dueAt.getTime() - now.getTime();
      // The 7-day reminder once within 7 days; otherwise the 30-day one. A row scheduled inside 7
      // days (asked to be deleted early) gets only the 7-day one.
      const which: 30 | 7 | null =
        msLeft <= 7 * DAY
          ? row.reminded7At === null
            ? 7
            : null
          : row.reminded30At === null
            ? 30
            : null;
      if (which === null) continue;
      const to = row.customer.contactEmail;
      const failure =
        to === null || to.trim() === ''
          ? 'the customer has no contact email'
          : await this.mailer.send(
              reminderEmail({
                to,
                customerName: row.customer.legalName ?? row.customer.name,
                product: row.product,
                dueAt: row.dueAt,
                daysLeft: which,
              }),
            );
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.tenantDeletion.updateMany({
          where: { id: row.id, version: row.version, status: 'SCHEDULED' },
          data:
            failure === null
              ? {
                  ...(which === 30 ? { reminded30At: now } : { reminded7At: now }),
                  reminderFailure: null,
                  version: { increment: 1 },
                }
              : { reminderFailure: failure, version: { increment: 1 } },
        });
        if (count === 0) return;
        await this.audit.record(tx, SYSTEM, {
          action:
            failure === null
              ? AuditAction.DATA_DELETION_REMINDED
              : AuditAction.DATA_DELETION_REMINDER_FAILED,
          customerId: row.customerId,
          tenantLinkId: row.tenantLinkId,
          product: row.product,
          payload: {
            daysBefore: which,
            dueAt: row.dueAt.toISOString(),
            ...(failure !== null && { reason: failure }),
          },
        });
      });
      if (failure === null) reminded += 1;
      else {
        failures += 1;
        this.logger.warn(`deletion reminder not sent for ${row.id}: ${failure}`);
      }
    }
    return { reminded, failures };
  }

  /**
   * The deployment's side: the tenants whose deletion is due, handed out once (a tenant handed out
   * is never sold again). A held tenant, or one with a live subscription, is never handed out.
   */
  async pendingFor(service: ServicePrincipal, product: string) {
    if (product !== service.product) throw notFound('The product');
    const now = this.clock.now();
    const rows = await this.prisma.tenantDeletion.findMany({
      where: {
        deploymentId: service.deploymentId,
        product,
        status: { in: ['SCHEDULED', 'DELETING'] },
        hold: false,
        dueAt: { lte: now },
      },
      orderBy: { dueAt: 'asc' },
      take: PAGE,
    });
    const items: { id: string; tenantId: string; dueAt: string }[] = [];
    for (const row of rows) {
      const handed =
        row.status === 'DELETING' ? row : await this.handOut(service, row).catch(() => null);
      if (handed === null) continue;
      items.push({ id: row.id, tenantId: row.tenantRef, dueAt: row.dueAt.toISOString() });
    }
    return items;
  }

  private handOut(service: ServicePrincipal, row: DeletionRow) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTenant(tx, row.tenantLinkId);
      const live = await tx.subscription.count({
        where: { tenantLinkId: row.tenantLinkId, status: { not: 'CANCELLED' } },
      });
      if (live > 0) return null;
      const { count } = await tx.tenantDeletion.updateMany({
        where: { id: row.id, version: row.version, status: 'SCHEDULED', hold: false },
        data: { status: 'DELETING', handedAt: this.clock.now(), version: { increment: 1 } },
      });
      if (count === 0) return null;
      await this.audit.record(tx, service, {
        action: AuditAction.DATA_DELETION_HANDED_OUT,
        customerId: row.customerId,
        tenantLinkId: row.tenantLinkId,
        product: row.product,
        payload: { deletionId: row.id, dueAt: row.dueAt.toISOString() },
      });
      return row;
    });
  }

  /** The deployment reports a deletion done, or failed (it is handed out again next time). */
  async report(
    service: ServicePrincipal,
    product: string,
    id: string,
    report: { outcome: 'done' } | { outcome: 'failed'; reason: string },
    requestId?: string,
  ) {
    if (product !== service.product) throw notFound('The product');
    const row = await this.prisma.tenantDeletion.findFirst({
      where: { id, deploymentId: service.deploymentId, product },
    });
    if (row === null) throw notFound('The deletion');
    if (row.status === 'DONE') {
      if (report.outcome === 'done') return this.view(row);
      throw conflict('DELETION_DONE', 'This deletion was already reported done.');
    }
    if (row.status !== 'DELETING') {
      throw conflict('DELETION_NOT_HANDED_OUT', 'This deletion was not handed to the deployment.');
    }
    const now = this.clock.now();
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.tenantDeletion.update({
        where: { id },
        data:
          report.outcome === 'done'
            ? { status: 'DONE', completedAt: now, failure: null, version: { increment: 1 } }
            : {
                failure: report.reason,
                attempts: { increment: 1 },
                version: { increment: 1 },
              },
      });
      await this.audit.record(
        tx,
        service,
        {
          action:
            report.outcome === 'done'
              ? AuditAction.DATA_DELETION_COMPLETED
              : AuditAction.DATA_DELETION_FAILED,
          customerId: row.customerId,
          tenantLinkId: row.tenantLinkId,
          product: row.product,
          payload: {
            deletionId: id,
            ...(report.outcome === 'failed' && { reason: report.reason }),
          },
        },
        requestId,
      );
      return next;
    });
    return this.view(updated);
  }

  // --- Operators ----------------------------------------------------------------------------

  async list(filter: {
    status?: string | undefined;
    customerId?: string | undefined;
    limit: number;
    offset: number;
  }) {
    const where: Prisma.TenantDeletionWhereInput = {
      ...(filter.status !== undefined && { status: filter.status }),
      ...(filter.customerId !== undefined && { customerId: filter.customerId }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.tenantDeletion.findMany({
        where,
        orderBy: { dueAt: 'asc' },
        take: filter.limit,
        skip: filter.offset,
        include: {
          customer: { select: { name: true } },
          tenant: { select: { displayName: true } },
        },
      }),
      this.prisma.tenantDeletion.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...this.view(row),
        customerName: row.customer.name,
        tenantName: row.tenant.displayName,
      })),
      total,
    };
  }

  /** Keeps the data past its date while the law or a legal claim needs it. */
  hold(
    operator: OperatorPrincipal,
    id: string,
    reason: string,
    expectedVersion: number,
    requestId?: string,
  ) {
    return this.change(operator, id, expectedVersion, requestId, (row) => {
      if (row.status !== 'SCHEDULED') {
        throw conflict('DELETION_NOT_SCHEDULED', 'Only a scheduled deletion can be held.');
      }
      return {
        data: { hold: true, holdReason: reason },
        action: AuditAction.DATA_DELETION_HELD,
        payload: { reason },
      };
    });
  }

  release(operator: OperatorPrincipal, id: string, expectedVersion: number, requestId?: string) {
    return this.change(operator, id, expectedVersion, requestId, (row) => {
      if (!row.hold) throw conflict('DELETION_NOT_HELD', 'This deletion is not held.');
      return {
        data: { hold: false, holdReason: null },
        action: AuditAction.DATA_DELETION_RELEASED,
        payload: { previousReason: row.holdReason },
      };
    });
  }

  /** The customer asked in writing for its data to be deleted now (terms of use, section 3). */
  deleteNow(
    operator: OperatorPrincipal,
    id: string,
    reason: string,
    expectedVersion: number,
    requestId?: string,
  ) {
    return this.change(operator, id, expectedVersion, requestId, (row) => {
      if (row.status !== 'SCHEDULED') {
        throw conflict(
          'DELETION_NOT_SCHEDULED',
          'Only a scheduled deletion can be brought forward.',
        );
      }
      if (row.hold) {
        throw conflict('DELETION_HELD', 'Release the hold before deleting this data.');
      }
      const now = this.clock.now();
      return {
        data: { dueAt: now, earlyReason: reason },
        action: AuditAction.DATA_DELETION_BROUGHT_FORWARD,
        payload: { reason, from: row.dueAt.toISOString(), to: now.toISOString() },
      };
    });
  }

  private async change(
    operator: OperatorPrincipal,
    id: string,
    expectedVersion: number,
    requestId: string | undefined,
    decide: (row: DeletionRow) => {
      data: Prisma.TenantDeletionUpdateManyMutationInput;
      action: AuditAction;
      payload: Prisma.InputJsonObject;
    },
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.tenantDeletion.findUnique({ where: { id } });
      if (row === null) throw notFound('The deletion');
      if (row.version !== expectedVersion) {
        throw conflict('VERSION_MISMATCH', 'The deletion changed since it was read.', {
          currentVersion: row.version,
        });
      }
      const { data, action, payload } = decide(row);
      const { count } = await tx.tenantDeletion.updateMany({
        where: { id, version: expectedVersion },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) {
        throw conflict('VERSION_MISMATCH', 'The deletion changed since it was read.');
      }
      await this.audit.record(
        tx,
        operator,
        {
          action,
          customerId: row.customerId,
          tenantLinkId: row.tenantLinkId,
          product: row.product,
          payload: { deletionId: id, ...payload },
        },
        requestId,
      );
      return tx.tenantDeletion.findUniqueOrThrow({ where: { id } });
    });
    return this.view(updated);
  }

  view(row: DeletionRow) {
    return {
      id: row.id,
      tenantLinkId: row.tenantLinkId,
      customerId: row.customerId,
      product: row.product,
      status: row.status,
      cancelledAt: row.cancelledAt.toISOString(),
      dueAt: row.dueAt.toISOString(),
      hold: row.hold,
      holdReason: row.holdReason,
      reminded30At: row.reminded30At?.toISOString() ?? null,
      reminded7At: row.reminded7At?.toISOString() ?? null,
      reminderFailure: row.reminderFailure,
      earlyReason: row.earlyReason,
      handedAt: row.handedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      failure: row.failure,
      attempts: row.attempts,
      version: row.version,
    };
  }

  /** Serialises a sale and a hand-out of one tenant. */
  private async lockTenant(tx: Transaction, tenantLinkId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM tenant_link WHERE id = ${tenantLinkId}::uuid FOR UPDATE`;
  }
}
