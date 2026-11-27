import { z } from 'zod';

import { Category, Priority, TicketStatus } from './ticket-enums.js';
import type { TicketDetail } from './tickets.js';

/**
 * Body of `PATCH /api/tickets/:id`: any non-empty subset of the fields; only the fields
 * present change. `assigneeId: null` unassigns; the assignee must be an active (not deleted)
 * user — agent or admin. `category` and `priority` can't be cleared (`null` = not classified
 * by the AI yet).
 * Unknown keys or an empty body → 400.
 */
export const updateTicketSchema = z
  .object({
    assigneeId: z.string().trim().min(1).max(255).nullable().optional(),
    status: z.enum(TicketStatus).optional(),
    category: z.enum(Category).optional(),
    priority: z.enum(Priority).optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Nothing to update',
  });

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

export interface UpdateTicketResponse {
  ticket: TicketDetail;
}
