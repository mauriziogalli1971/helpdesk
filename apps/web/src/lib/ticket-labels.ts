import { Category, Priority, TicketStatus } from '@ticket/shared';

export const statusLabel: Record<TicketStatus, string> = {
  [TicketStatus.Open]: 'Open',
  [TicketStatus.Resolved]: 'Resolved',
  [TicketStatus.Closed]: 'Closed',
};

export const priorityLabel: Record<Priority, string> = {
  [Priority.Low]: 'Low',
  [Priority.Medium]: 'Medium',
  [Priority.High]: 'High',
};

export const categoryLabel: Record<Category, string> = {
  [Category.GeneralQuestion]: 'General question',
  [Category.TechnicalQuestion]: 'Technical question',
  [Category.RefundRequest]: 'Refund request',
};

/**
 * Badge variant per status: open in the brand teal (the normal working state, not an alarm —
 * red is kept for high priority), resolved green, closed recedes.
 */
// Open tickets need action, so they stand out (solid teal); resolved ones fade back.
export const statusVariant = {
  [TicketStatus.Open]: 'default',
  [TicketStatus.Resolved]: 'secondary',
  [TicketStatus.Closed]: 'outline',
} as const satisfies Record<TicketStatus, string>;

const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** An ISO timestamp in the browser's locale and time zone (wrap it in `<time dateTime>`). */
export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayMonth = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayMonthYear = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/**
 * A short timestamp for narrow list columns, as mail clients show it: the time for today
 * ("4:12 PM"), the day for this year ("Nov 21"), the full date before that ("Nov 21, 2025").
 * Pair it with `formatDateTime` in a `title` for the exact time.
 */
export function formatListTimestamp(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (sameDay(date, now)) return timeOnly.format(date);
  if (date.getFullYear() === now.getFullYear()) return dayMonth.format(date);
  return dayMonthYear.format(date);
}
