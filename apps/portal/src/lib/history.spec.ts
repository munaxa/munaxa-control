import { describe, expect, it } from 'vitest';

import { actorName, historySentence } from './history';
import type { AuditEvent } from './types';

const event = (action: string, payload: Record<string, unknown> = {}): AuditEvent => ({
  id: 1,
  at: '2026-12-17T10:00:00.000Z',
  actorKind: 'OPERATOR',
  actor: 'tamer@munaxa.com',
  action,
  product: 'work',
  customerId: 'c',
  subscriptionId: 's',
  payload,
});

describe('History', () => {
  it('says what happened in plain words', () => {
    expect(historySentence(event('licensing.customer.created'))).toBe('Customer created');
    expect(
      historySentence(
        event('licensing.subscription.transitioned', { event: 'SUSPEND', reason: 'Not paid' }),
      ),
    ).toBe('Work paused: Not paid');
    expect(
      historySentence(
        event('control.subscription.payment_recorded', {
          months: 1,
          paidUntil: '2027-01-01T09:00:00.000Z',
          resumed: true,
        }),
      ),
    ).toBe('Work payment received for 1 month, paid until 2027-01-01, resumed');
    expect(historySentence(event('something.new'))).toBe('Work something.new');
    expect(
      historySentence(event('control.subscription.payment_schedule_set', { to: 'MONTHLY' })),
    ).toBe('Work now pays every month');
    expect(historySentence(event('licensing.subscription.transitioned', { event: 'CANCEL' }))).toBe(
      'Work ended for good',
    );
    expect(historySentence(event('licensing.license.revoked'))).toBe('Work licence withdrawn');
  });

  it('says You, Staff, or Munaxa for an app', () => {
    const mine = { ...event('x'), actor: 'operator:abc' };
    expect(actorName(mine, 'abc')).toBe('You');
    expect(actorName(mine, 'other')).toBe('Staff');
    expect(actorName({ ...mine, actorKind: 'SERVICE' }, 'abc')).toBe('Munaxa');
  });
});
