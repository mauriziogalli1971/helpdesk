// Ticket enums: values must match the Prisma enums in apps/api/prisma/schema.prisma.
export enum Category {
  GeneralQuestion = 'general_question',
  TechnicalQuestion = 'technical_question',
  RefundRequest = 'refund_request',
}

export const CATEGORIES = Object.values(Category);

export enum TicketStatus {
  Open = 'open',
  Resolved = 'resolved',
  Closed = 'closed',
}

export const TICKET_STATUSES = Object.values(TicketStatus);

export enum Priority {
  Low = 'low',
  Medium = 'medium',
  High = 'high',
}

export const PRIORITIES = Object.values(Priority);

// Values must match the Prisma `MessageDirection` enum.
export enum MessageDirection {
  /** From the student (email intake). */
  Inbound = 'inbound',
  /** From an agent (reply). */
  Outbound = 'outbound',
}
