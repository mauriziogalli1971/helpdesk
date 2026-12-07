import { z } from 'zod';

import type { Category, MessageDirection, Priority, TicketStatus } from './ticket-enums.js';

/** A ticket as shown in the ticket list. */
export interface TicketSummary {
  id: number;
  subject: string;
  status: TicketStatus;
  /** Null until the AI classifies the ticket. */
  category: Category | null;
  /** Null until the AI classifies the ticket. */
  priority: Priority | null;
  studentName: string;
  studentEmail: string;
  /** `isAi` is set only for the system "AI" agent (never deleted, not in the assignee list). */
  assignee: { id: string; name: string; isAi?: true } | null;
  messageCount: number;
  /** ISO 8601 timestamp. */
  createdAt: string;
  /** ISO 8601 timestamp of the latest message. */
  lastMessageAt: string;
  /** The AI answered the ticket from the knowledge base and resolved it. */
  resolvedByAi: boolean;
}

/** Path params of `GET /api/tickets/:id` (Postgres `int`; anything else → 400). */
export const ticketIdParamSchema = z.object({
  id: z.coerce.number().int().min(1).max(2_147_483_647),
});

/** One message of a ticket's thread. */
export interface TicketMessage {
  id: string;
  direction: MessageDirection;
  fromName: string;
  fromEmail: string;
  /** Cleaned text (quoted reply text removed). */
  body: string;
  /** ISO 8601 timestamp. */
  sentAt: string;
}

/** A ticket with its thread, as shown on the ticket detail page. */
export interface TicketDetail extends TicketSummary {
  /** ISO 8601 timestamp; null unless the ticket was resolved. */
  resolvedAt: string | null;
  /** ISO 8601 timestamp. */
  updatedAt: string;
  /** Oldest first. */
  messages: TicketMessage[];
}

export interface GetTicketResponse {
  ticket: TicketDetail;
}
