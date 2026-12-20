import {
  formatDate,
  formatDateTime,
  formatLimit,
  formatMoney,
  statusTone,
  statusWord,
  toMinor,
} from './format';

describe('format', () => {
  it('shows dates in UTC and missing values as a dash', () => {
    expect(formatDate('2026-10-26T23:30:00-02:00')).toBe('2026-10-27');
    expect(formatDateTime('2026-10-26T10:05:00Z')).toBe('2026-10-26 10:05 UTC');
    expect(formatDate(null)).toBe('—');
    expect(formatDate('nonsense')).toBe('—');
  });

  it('shows money from minor units only with a currency', () => {
    // The dinar has 1000 fils (ISO 4217), the dollar 100 cents.
    expect(formatMoney(149_000, 'JOD')).toBe('149 JOD');
    expect(formatMoney(12_500, 'JOD')).toBe('12.5 JOD');
    expect(formatMoney(9900, 'USD')).toBe('99 USD');
    expect(formatMoney(9900, null)).toBe('—');
    expect(toMinor('149', 'JOD')).toBe(149_000);
    expect(toMinor('12.5', 'USD')).toBe(1250);
    expect(toMinor('', 'JOD')).toBeNull();
    expect(toMinor('-1', 'JOD')).toBeNaN();
  });

  it('reads null as unlimited and every status as a tone', () => {
    expect(formatLimit(null)).toBe('Unlimited');
    expect(formatLimit(1500)).toBe('1,500');
    expect(statusTone('SUSPENDED')).toBe('danger');
    expect(statusTone('CANCELLED')).toBe('muted');
  });

  it('names every status in the one word list', () => {
    expect(statusWord('ACTIVE')).toBe('Paid');
    expect(statusWord('SUSPENDED')).toBe('Paused');
    expect(statusWord('PAST_DUE')).toBe('Payment late');
    expect(statusWord('GRACE_PERIOD')).toBe('Payment late');
    expect(statusWord(null)).toBe('No subscription');
  });
});
