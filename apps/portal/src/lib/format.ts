/** Display helpers. Dates are shown in UTC with the zone named, because operators span zones. */
export function formatDate(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : `${date.toISOString().slice(0, 10)}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** Minor units per main unit, as ISO 4217 has them: the Jordanian dinar has 1000 fils. */
export function currencyExponent(currency: string | null | undefined): number {
  return currency === 'JOD' || currency === 'KWD' || currency === 'BHD' || currency === 'OMR'
    ? 3
    : 2;
}

/** "149 JOD", "12.5 USD": a plan's price in its main unit, no trailing zeros. */
export function formatMoney(
  minor: number | null | undefined,
  currency: string | null | undefined,
): string {
  if (minor === null || minor === undefined || currency === null || currency === undefined)
    return '—';
  const amount = minor / 10 ** currencyExponent(currency);
  return `${amount.toLocaleString('en', { maximumFractionDigits: currencyExponent(currency) })} ${currency}`;
}

/** A price typed in its main unit ("149", "12.5") in minor units, or null when empty. */
export function toMinor(value: string | undefined, currency: string | null): number | null {
  if (value === undefined || value.trim() === '') return null;
  const amount = Number(value.replace(',', '.'));
  if (!Number.isFinite(amount) || amount < 0) return Number.NaN;
  return Math.round(amount * 10 ** currencyExponent(currency));
}

export function formatLimit(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Unlimited' : value.toLocaleString('en');
}

export type Tone = 'default' | 'success' | 'warning' | 'danger' | 'muted';

/**
 * The one word list (owner, 20 Dec 2026): every page names a subscription's state the same way,
 * in plain words, never the lifecycle's own codes.
 */
export const STATUS_WORDS: Readonly<Record<string, string>> = {
  TRIAL: 'Free trial',
  ACTIVE: 'Paid',
  PAST_DUE: 'Payment late',
  GRACE_PERIOD: 'Payment late',
  EXPIRED: 'Ended',
  SUSPENDED: 'Paused',
  CANCELLED: 'Ended for good',
};

export const statusWord = (status: string | null | undefined): string =>
  status === null || status === undefined ? 'No subscription' : (STATUS_WORDS[status] ?? status);

/** How each status reads at a glance. */
export function statusTone(status: string | null | undefined): Tone {
  switch (status) {
    case 'ACTIVE':
      return 'success';
    case 'TRIAL':
      return 'default';
    case 'PAST_DUE':
    case 'GRACE_PERIOD':
      return 'warning';
    case 'EXPIRED':
    case 'SUSPENDED':
      return 'danger';
    default:
      return 'muted';
  }
}

export const PRODUCT_NAMES: Readonly<Record<string, string>> = {
  school: 'Munaxa School',
  work: 'Munaxa Work',
  docs: 'Munaxa Docs',
};

export const productName = (product: string): string => PRODUCT_NAMES[product] ?? product;

export function formString(data: FormData, name: string): string | undefined {
  const value = data.get(name);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}
