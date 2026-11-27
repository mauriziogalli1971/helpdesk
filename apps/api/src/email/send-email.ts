import { ServerClient } from 'postmark';
import { env } from '../env.js';
import { HttpError } from '../errors.js';
import { logger } from '../logger.js';

export interface OutboundEmail {
  from: string;
  to: string;
  subject: string;
  textBody: string;
  /** Extra headers, e.g. Message-ID / In-Reply-To / References. */
  headers: Record<string, string>;
}

export interface SentEmail {
  /** Postmark's MessageID; null when sending is disabled (no server token). */
  providerMessageId: string | null;
}

const client = env.POSTMARK_SERVER_TOKEN ? new ServerClient(env.POSTMARK_SERVER_TOKEN) : null;

/**
 * Sends a plain-text email through Postmark. Without `POSTMARK_SERVER_TOKEN` (development,
 * E2E) nothing is sent and only the fact is logged. A Postmark failure → 502. Email content
 * is never logged.
 */
export async function sendEmail(email: OutboundEmail): Promise<SentEmail> {
  if (!client) {
    logger.info('Outbound email not sent: POSTMARK_SERVER_TOKEN is not set');
    return { providerMessageId: null };
  }
  try {
    const res = await client.sendEmail({
      From: email.from,
      To: email.to,
      Subject: email.subject,
      TextBody: email.textBody,
      MessageStream: env.POSTMARK_MESSAGE_STREAM,
      Headers: Object.entries(email.headers).map(([Name, Value]) => ({ Name, Value })),
    });
    return { providerMessageId: res.MessageID };
  } catch (err) {
    const { code, statusCode, name } = err as { code?: number; statusCode?: number; name?: string };
    logger.error({ postmark: { name, code, statusCode } }, 'Postmark send failed');
    throw new HttpError(502, 'Could not send the email');
  }
}
