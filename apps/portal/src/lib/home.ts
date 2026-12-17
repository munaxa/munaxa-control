/**
 * Home's words: each "Needs you" item as one plain line, and the dates as a person reads them.
 * Pure, so it is tested without a browser.
 */
import type { NeedsYouItem } from './types';

const SHORT_APP: Readonly<Record<string, string>> = {
  docs: 'Docs',
  work: 'Work',
  school: 'School',
};

export const shortApp = (product: string): string => SHORT_APP[product] ?? product;

const DAY = 86_400_000;

/** "17 Dec 2026", in UTC like the rest of the console. */
export function longDate(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Days from now to a date, whole days, never below zero. */
export function daysUntil(value: string | null, now: Date): number {
  if (value === null) return 0;
  return Math.max(0, Math.ceil((new Date(value).getTime() - now.getTime()) / DAY));
}

/** One line under the customer's name, e.g. "Work · December payment not received · 17 days late". */
export function needsYouLine(item: NeedsYouItem, now: Date): string {
  const app = `${shortApp(item.product)}${item.where === 'OWN_SERVER' ? ' on their own server' : ''}`;
  switch (item.kind) {
    case 'LATE_PAYMENT':
      return `${app} · payment due ${longDate(item.date)} not received · ${plural(item.daysLate, 'day')} late`;
    case 'PAUSED':
      return `${app} · paused${item.daysLate > 0 ? ` · payment ${plural(item.daysLate, 'day')} late` : ''}`;
    case 'TRIAL_ENDING': {
      const days = daysUntil(item.date, now);
      return `${app} · free trial ends ${days === 0 ? 'today' : `in ${plural(days, 'day')}`} (${longDate(item.date)})`;
    }
    case 'TERM_ENDING': {
      const ended = item.date !== null && new Date(item.date) <= now;
      const what = item.where === 'OWN_SERVER' ? 'licence' : 'paid time';
      return `${app} · ${what} ${ended ? 'ended' : 'ends'} ${longDate(item.date)}`;
    }
    case 'SETUP_FAILED':
      return `${app} · could not be set up${item.failure === null ? '' : `: ${item.failure}`}`;
  }
}

/** "Good morning" by the hour in Amman, where Munaxa's operators work. */
export function greeting(now: Date): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Amman' })
      .format(now)
      .slice(0, 2),
  );
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}
