/**
 * A customer's History in plain sentences, from the audit trail. Pure, so it is tested without a
 * browser. Unknown actions fall back to their name, never to nothing.
 */
import { shortApp } from './home';
import type { AuditEvent } from './types';

const EVENT: Readonly<Record<string, string>> = {
  ACTIVATE: 'made paid',
  RENEW: 'renewed',
  SUSPEND: 'paused',
  REACTIVATE: 'resumed',
  CANCEL: 'ended for good',
  EXPIRE: 'ended',
  MARK_PAST_DUE: 'marked payment late',
  ENTER_GRACE: 'payment late, days to pay started',
};

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * Who did it, as a person reads it. The trail names operators by their Identity subject, not by
 * name, so the reader sees "You" for their own actions, "Staff" for another operator's, and "Munaxa"
 * for an app or the system.
 */
export function actorName(event: AuditEvent, me: string | undefined): string {
  if (event.actorKind !== 'OPERATOR') return 'Munaxa';
  return me !== undefined && event.actor === `operator:${me}` ? 'You' : 'Staff';
}

export function historySentence(event: AuditEvent): string {
  const app = event.product === null ? '' : `${shortApp(event.product)} `;
  const p = event.payload;
  switch (event.action) {
    case 'licensing.customer.created':
      return 'Customer created';
    case 'licensing.customer.updated':
      return 'Customer details changed';
    case 'licensing.customer.tenant_linked':
      return `${app}added`;
    case 'licensing.subscription.created':
      return `${app}subscription started`;
    case 'licensing.subscription.transitioned': {
      const what = EVENT[text(p['event']) ?? ''] ?? `changed to ${text(p['to']) ?? '?'}`;
      const why = text(p['reason']);
      return `${app}${what}${why === null ? '' : `: ${why}`}`;
    }
    case 'licensing.subscription.plan_changed':
      return `${app}plan changed`;
    case 'control.subscription.payment_recorded': {
      const months = typeof p['months'] === 'number' ? p['months'] : 1;
      const until = text(p['paidUntil'])?.slice(0, 10);
      return `${app}payment received for ${months} month${months === 1 ? '' : 's'}${until === undefined ? '' : `, paid until ${until}`}${p['resumed'] === true ? ', resumed' : ''}`;
    }
    case 'licensing.license.issued':
      return `${app}licence made`;
    case 'licensing.license.revoked':
      return `${app}licence withdrawn`;
    case 'licensing.installation.registered':
      return `${app}server registered`;
    case 'control.licence.setup_file_downloaded':
      return `${app}setup file downloaded`;
    case 'control.onboarding.requested':
      return `${app}asked to be made in the Munaxa cloud`;
    case 'control.onboarding.completed':
      return `${app}made in the Munaxa cloud, admin invited`;
    case 'control.onboarding.failed':
      return `${app}could not be made${text(p['failure']) === null ? '' : `: ${text(p['failure'])}`}`;
    case 'control.onboarding.retried':
      return `${app}asked again`;
    case 'control.subscription.payment_schedule_set':
      return `${app}now pays ${p['to'] === 'MONTHLY' ? 'every month' : 'all at once'}`;
    case 'licensing.plan.published':
      return 'Plan put on sale';
    case 'licensing.plan.retired':
      return 'Plan terms taken off sale';
    case 'control.plan.created':
      return 'Plan made';
    case 'control.plan_version.drafted':
      return 'Plan terms saved';
    case 'control.deployment.created':
      return `${app}app server added`;
    case 'control.credential.issued':
      return `${app}app server key made`;
    case 'control.credential.revoked':
      return `${app}app server key withdrawn`;
    case 'licensing.installation.reactivated':
      return `${app}server back in use`;
    default:
      return `${app}${event.action}`;
  }
}
