import { describe, expect, it } from 'vitest';
import { formatListTimestamp } from './ticket-labels';

// Local times, so the test doesn't depend on the machine's time zone.
const now = new Date(2026, 11, 4, 15, 0);
const local = (...parts: [number, number, number, number, number]) =>
  new Date(...parts).toISOString();
const fmt = (options: Intl.DateTimeFormatOptions, iso: string) =>
  new Intl.DateTimeFormat(undefined, options).format(new Date(iso));

describe('formatListTimestamp', () => {
  it('shows only the time for today', () => {
    const iso = local(2026, 11, 4, 9, 5);
    expect(formatListTimestamp(iso, now)).toBe(fmt({ hour: 'numeric', minute: '2-digit' }, iso));
  });

  it('shows the day without the year earlier this year, including yesterday', () => {
    const iso = local(2026, 11, 3, 23, 59);
    expect(formatListTimestamp(iso, now)).toBe(fmt({ month: 'short', day: 'numeric' }, iso));
  });

  it('adds the year for older dates', () => {
    const iso = local(2025, 11, 4, 15, 0);
    expect(formatListTimestamp(iso, now)).toBe(fmt({ dateStyle: 'medium' }, iso));
  });
});
