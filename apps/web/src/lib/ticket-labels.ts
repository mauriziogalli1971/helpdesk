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

/** Badge variant per status: open red (needs action), resolved green, closed recedes. */
export const statusVariant = {
  [TicketStatus.Open]: 'destructive',
  [TicketStatus.Resolved]: 'success',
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
