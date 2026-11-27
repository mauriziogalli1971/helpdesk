/** Response of `POST /api/webhooks/postmark` (always 200, so Postmark doesn't retry). */
export type InboundWebhookResponse =
  | { result: 'created' | 'appended'; ticketId: number }
  | { result: 'duplicate'; ticketId: number | null }
  | { result: 'ignored'; reason: 'auto-reply' };
