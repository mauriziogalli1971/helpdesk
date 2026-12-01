/**
 * `GET /api/tickets/:id/summary`: an AI summary of the ticket's conversation, generated on
 * request (not stored).
 */
export interface ConversationSummaryResponse {
  summary: string;
}
