import { Inject, Injectable } from '@nestjs/common';
import { LicensingAuditAction } from '@munaxa/licensing';
import type { Prisma } from '@prisma/client';

import { actorOf, type Principal } from '../auth/principal';
import { PrismaService, type Transaction } from '../core/prisma.service';

/**
 * The control plane's own actions, beside the ecosystem-wide licensing vocabulary. The licensing
 * names are reused verbatim so a question asked of this trail and of a product's has one spelling.
 */
export const AuditAction = {
  ...LicensingAuditAction,
  DEPLOYMENT_CREATED: 'control.deployment.created',
  CREDENTIAL_ISSUED: 'control.credential.issued',
  CREDENTIAL_REVOKED: 'control.credential.revoked',
  PLAN_CREATED: 'control.plan.created',
  PLAN_VERSION_DRAFTED: 'control.plan_version.drafted',
  ENTITLEMENT_SERVED: 'control.entitlement.served',
  REVOCATION_LIST_ISSUED: 'control.revocation_list.issued',
  ONBOARDING_REQUESTED: 'control.onboarding.requested',
  ONBOARDING_RETRIED: 'control.onboarding.retried',
  ONBOARDING_COMPLETED: 'control.onboarding.completed',
  ONBOARDING_FAILED: 'control.onboarding.failed',
  PAYMENT_RECORDED: 'control.subscription.payment_recorded',
  PAYMENT_SCHEDULE_SET: 'control.subscription.payment_schedule_set',
  SETUP_FILE_DOWNLOADED: 'control.licence.setup_file_downloaded',
  DATA_DELETION_SCHEDULED: 'control.data_deletion.scheduled',
  DATA_DELETION_STOPPED: 'control.data_deletion.stopped',
  DATA_DELETION_REMINDED: 'control.data_deletion.reminded',
  DATA_DELETION_REMINDER_FAILED: 'control.data_deletion.reminder_failed',
  DATA_DELETION_HELD: 'control.data_deletion.held',
  DATA_DELETION_RELEASED: 'control.data_deletion.released',
  DATA_DELETION_BROUGHT_FORWARD: 'control.data_deletion.brought_forward',
  DATA_DELETION_EARLY_UNDONE: 'control.data_deletion.early_undone',
  DATA_DELETION_TOLD: 'control.data_deletion.told',
  DATA_DELETION_HANDED_OUT: 'control.data_deletion.handed_out',
  DATA_DELETION_COMPLETED: 'control.data_deletion.completed',
  DATA_DELETION_FAILED: 'control.data_deletion.failed',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export interface AuditEntry {
  readonly action: AuditAction;
  readonly customerId?: string | null;
  readonly tenantLinkId?: string | null;
  readonly product?: string | null;
  readonly subscriptionId?: string | null;
  readonly licenceId?: string | null;
  readonly installationId?: string | null;
  /** What changed. Never a secret, a token or a licence body. */
  readonly payload?: Prisma.InputJsonObject;
}

/**
 * Appends to `audit_event`, inside the caller's transaction so a change and its record commit or
 * fail together. The runtime role cannot update or delete the table (infra/sql/grants.sql).
 */
@Injectable()
export class AuditService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async record(
    tx: Transaction,
    principal: Principal | { readonly kind: 'SYSTEM'; readonly name: string },
    entry: AuditEntry,
    requestId?: string,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        actorKind: principal.kind,
        actor: principal.kind === 'SYSTEM' ? `system:${principal.name}` : actorOf(principal),
        action: entry.action,
        customerId: entry.customerId ?? null,
        tenantLinkId: entry.tenantLinkId ?? null,
        product: entry.product ?? null,
        subscriptionId: entry.subscriptionId ?? null,
        licenceId: entry.licenceId ?? null,
        installationId: entry.installationId ?? null,
        payload: entry.payload ?? {},
        requestId: requestId ?? null,
      },
    });
  }

  list(filter: {
    customerId?: string;
    subscriptionId?: string;
    action?: string;
    before?: bigint;
    limit: number;
  }) {
    return this.prisma.auditEvent.findMany({
      where: {
        ...(filter.customerId !== undefined && { customerId: filter.customerId }),
        ...(filter.subscriptionId !== undefined && { subscriptionId: filter.subscriptionId }),
        ...(filter.action !== undefined && { action: filter.action }),
        ...(filter.before !== undefined && { id: { lt: filter.before } }),
      },
      orderBy: { id: 'desc' },
      take: filter.limit,
    });
  }
}
