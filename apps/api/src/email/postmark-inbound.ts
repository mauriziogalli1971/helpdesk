import { z } from 'zod';

/**
 * Size caps for attacker-controlled input (anyone can email the support address).
 * Oversized values are truncated, never rejected: a 4xx/5xx makes Postmark retry the
 * same payload for hours and then drop the email.
 */
export const INBOUND_LIMITS = {
  name: 200,
  subject: 1_000,
  /** Raw TextBody / HtmlBody / StrippedTextReply kept for parsing and storage. */
  body: 200_000,
  headers: 500,
  headerValue: 10_000,
} as const;

// Postmark may omit text fields or send them as null: normalise to '' and cap the length.
const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? '').slice(0, max));

const emailHeaderSchema = z.object({
  Name: z.string().transform((v) => v.slice(0, 200)),
  Value: z.string().transform((v) => v.slice(0, INBOUND_LIMITS.headerValue)),
});

export type EmailHeader = z.infer<typeof emailHeaderSchema>;

/**
 * The fields we use from Postmark's inbound webhook payload
 * (https://postmarkapp.com/developer/webhooks/inbound-webhook).
 * Unknown fields (Cc, Attachments, …) pass through untouched.
 */
export const postmarkInboundSchema = z
  .object({
    MessageID: z.string().min(1).max(255),
    FromFull: z
      .object({
        Email: z.email().max(254),
        Name: text(INBOUND_LIMITS.name),
      })
      .loose(),
    Subject: text(INBOUND_LIMITS.subject),
    Date: text(100),
    TextBody: text(INBOUND_LIMITS.body),
    HtmlBody: text(INBOUND_LIMITS.body),
    StrippedTextReply: text(INBOUND_LIMITS.body),
    Headers: z
      .array(z.unknown())
      .nullish()
      // Keep the first N headers before validating each one.
      .transform((v) => (v ?? []).slice(0, INBOUND_LIMITS.headers))
      .pipe(z.array(emailHeaderSchema)),
  })
  .loose();

export type PostmarkInbound = z.infer<typeof postmarkInboundSchema>;
