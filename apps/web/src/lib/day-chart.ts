/** Helpers for the tickets-per-day chart (`components/TicketsPerDayChart.tsx`). */

/**
 * Clean y-axis ticks from 0 up to at least `max`: a step of 1, 2 or 5 × 10ⁿ (never below 1 —
 * counts are whole), about three steps. No data → `[0, 1]`.
 */
export function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough)!,
  );
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

/** A `YYYY-MM-DD` day as a local date (no UTC shift: `new Date('2026-12-02')` would be UTC). */
function localDate(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d);
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const longDate = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
});

/** "Dec 2" — axis labels and the table. */
export const dayLabel = (day: string) => shortDate.format(localDate(day));
export const dayLongLabel = (day: string) => longDate.format(localDate(day));
export const ticketCount = (count: number) => `${count} ${count === 1 ? 'ticket' : 'tickets'}`;
