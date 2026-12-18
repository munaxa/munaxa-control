import { describe, expect, it } from 'vitest';

import { daysUntil, greeting, longDate, needsYouLine } from './home';
import type { NeedsYouItem } from './types';

const now = new Date('2026-12-17T10:00:00.000Z');
const item = (over: Partial<NeedsYouItem>): NeedsYouItem => ({
  kind: 'LATE_PAYMENT',
  customer: { id: 'c', name: 'Petra Logistics' },
  product: 'work',
  where: 'CLOUD',
  tenantLinkId: 't',
  subscriptionId: 's',
  onboardingId: null,
  version: 1,
  status: 'ACTIVE',
  plan: 'Work Professional',
  date: '2026-11-30T09:00:00.000Z',
  daysLate: 17,
  failure: null,
  ...over,
});

describe('Home lines', () => {
  it('says which payment is unpaid and how late', () => {
    expect(needsYouLine(item({ date: '2026-11-30T09:00:00.000Z' }), now)).toBe(
      'Work · payment due 30 Nov 2026 not received · 17 days late',
    );
  });

  it('counts the days to a trial end', () => {
    expect(
      needsYouLine(item({ kind: 'TRIAL_ENDING', date: '2026-12-22T10:00:00.000Z' }), now),
    ).toBe('Work · free trial ends in 5 days (22 Dec 2026)');
    expect(daysUntil('2026-12-17T08:00:00.000Z', now)).toBe(0);
  });

  it('names a licence on their own server, ended or ending', () => {
    expect(
      needsYouLine(
        item({ kind: 'TERM_ENDING', where: 'OWN_SERVER', date: '2027-01-03T00:00:00.000Z' }),
        now,
      ),
    ).toBe('Work on their own server · licence ends 3 Jan 2027');
    expect(needsYouLine(item({ kind: 'TERM_ENDING', date: '2026-12-01T00:00:00.000Z' }), now)).toBe(
      'Work · paid time ended 1 Dec 2026',
    );
  });

  it('says a paused app is paused, and a failed set-up why', () => {
    expect(needsYouLine(item({ kind: 'PAUSED', daysLate: 1 }), now)).toBe(
      'Work · paused · payment 1 day late',
    );
    expect(
      needsYouLine(item({ kind: 'SETUP_FAILED', product: 'docs', failure: 'Name taken' }), now),
    ).toBe('Docs · could not be set up: Name taken');
  });

  it('writes dates and greets by the hour in Amman', () => {
    expect(longDate('2027-01-10T00:00:00.000Z')).toBe('10 Jan 2027');
    expect(greeting(new Date('2026-12-17T05:00:00.000Z'))).toBe('Good morning');
    expect(greeting(new Date('2026-12-17T17:00:00.000Z'))).toBe('Good evening');
  });
});
