import { type Tone, statusTone, statusWord } from './format';
import { daysUntil, longDate } from './home';
import type { CustomerApp, CustomerFilter } from './types';

/** The chips above the Customers list, in the order shown (owner pick, 20 Dec 2026). */
export const CHIPS: readonly { show: CustomerFilter; label: string }[] = [
  { show: 'late', label: 'Payment late' },
  { show: 'trial', label: 'Free trial' },
  { show: 'ending', label: 'Ending in 60 days' },
  { show: 'paused', label: 'Paused' },
  { show: 'own-server', label: 'Own server' },
  { show: 'closed', label: 'Closed' },
];

export const isFilter = (value: string | undefined): value is CustomerFilter =>
  CHIPS.some((c) => c.show === value);

/** One app on a Customers row: its state in the word list, and the next date that matters. */
export function appLine(app: CustomerApp, now: Date): { word: string; tone: Tone; when: string } {
  const s = app.subscription;
  if (s === null) return { word: statusWord(null), tone: 'muted', when: '' };
  if (s.late) {
    return {
      word: 'Payment late',
      tone: 'warning',
      when: s.daysLate > 0 ? `${s.daysLate} day${s.daysLate === 1 ? '' : 's'} late` : '',
    };
  }
  const word = statusWord(s.status);
  const tone = statusTone(s.status);
  if (s.status === 'TRIAL' && s.trialEndsAt !== null) {
    return { word, tone, when: `ends ${longDate(s.trialEndsAt)}` };
  }
  if (s.status === 'SUSPENDED' || s.status === 'EXPIRED' || s.status === 'CANCELLED') {
    return { word, tone, when: '' };
  }
  if (s.paymentSchedule === 'MONTHLY' && s.paidUntil !== null) {
    return { word, tone, when: `paid to ${longDate(s.paidUntil)}` };
  }
  if (s.expiresAt !== null) {
    const days = daysUntil(s.expiresAt, now);
    return {
      word,
      tone: days <= 60 ? 'warning' : tone,
      when: `${days <= 60 ? 'ends' : 'to'} ${longDate(s.expiresAt)}`,
    };
  }
  return { word, tone, when: '' };
}
