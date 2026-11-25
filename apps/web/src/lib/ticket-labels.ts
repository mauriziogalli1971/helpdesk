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
