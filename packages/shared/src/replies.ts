import { z } from 'zod';

import type { TicketDetail } from './tickets.js';

/** Longest reply an agent can send (characters, after trimming). */
export const MAX_REPLY_LENGTH = 20_000;

/**
 * Body of `POST /api/tickets/:id/replies`: the reply text (emailed to the student as plain
 * text) and, with `resolve: true`, also marks the ticket resolved. Unknown keys → 400.
 */
export const createReplySchema = z
  .object({
    body: z
      .string()
      .trim()
      .min(1, 'Write a reply first')
      .max(
        MAX_REPLY_LENGTH,
        `Keep the reply under ${MAX_REPLY_LENGTH.toLocaleString('en')} characters`,
      ),
    resolve: z.boolean().optional(),
  })
  .strict();

export type CreateReplyInput = z.infer<typeof createReplySchema>;

export interface CreateReplyResponse {
  ticket: TicketDetail;
}
