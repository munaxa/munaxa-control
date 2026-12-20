import { describe, expect, it } from 'vitest';

import { appLine, isFilter } from './customer-list';
import type { CustomerApp } from './types';

const now = new Date('2026-12-20T12:00:00Z');
const app = (
  subscription: Partial<NonNullable<CustomerApp['subscription']>> | null,
): CustomerApp => ({
  tenantLinkId: 't1',
  product: 'work',
  where: 'CLOUD',
  subscription:
    subscription === null
      ? null
      : {
          id: 's1',
          status: 'ACTIVE',
          paymentSchedule: 'UPFRONT',
          paidUntil: null,
          late: false,
          daysLate: 0,
          trialEndsAt: null,
          expiresAt: '2027-12-20T00:00:00Z',
          ...subscription,
        },
});

describe('a customer app on the list', () => {
  it('reads late first, with the days', () => {
    expect(appLine(app({ late: true, daysLate: 12, paymentSchedule: 'MONTHLY' }), now)).toEqual({
      word: 'Payment late',
      tone: 'warning',
      when: '12 days late',
    });
  });

  it('gives a trial its end, a monthly payer its paid-to date, a yearly one its end', () => {
    expect(appLine(app({ status: 'TRIAL', trialEndsAt: '2027-01-03T00:00:00Z' }), now).when).toBe(
      'ends 3 Jan 2027',
    );
    expect(
      appLine(app({ paymentSchedule: 'MONTHLY', paidUntil: '2027-01-31T00:00:00Z' }), now).when,
    ).toBe('paid to 31 Jan 2027');
    expect(appLine(app({}), now)).toEqual({
      word: 'Paid',
      tone: 'success',
      when: 'to 20 Dec 2027',
    });
    expect(appLine(app({ expiresAt: '2027-01-20T00:00:00Z' }), now)).toEqual({
      word: 'Paid',
      tone: 'warning',
      when: 'ends 20 Jan 2027',
    });
  });

  it('says paused and no subscription plainly', () => {
    expect(appLine(app({ status: 'SUSPENDED' }), now)).toEqual({
      word: 'Paused',
      tone: 'danger',
      when: '',
    });
    expect(appLine(app(null), now).word).toBe('No subscription');
  });

  it('knows its chips', () => {
    expect(isFilter('late')).toBe(true);
    expect(isFilter('tenants')).toBe(false);
    expect(isFilter(undefined)).toBe(false);
  });
});
