import { z } from 'zod';

import { createReplySchema } from './replies.js';

/**
 * Body of `POST /api/tickets/:id/polish-reply`: the agent's draft reply, validated like a reply
 * (trimmed, 1…`MAX_REPLY_LENGTH` characters). Unknown keys → 400.
 */
export const polishReplySchema = z.object({ body: createReplySchema.shape.body }).strict();

export type PolishReplyInput = z.infer<typeof polishReplySchema>;

/** The polished draft, to review and edit before sending. */
export interface PolishReplyResponse {
  body: string;
}
