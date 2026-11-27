import { randomUUID } from 'node:crypto';

/** How many earlier Message-IDs go into `References` (the inbound side checks the newest 20). */
export const MAX_REFERENCES = 20;

const TICKET_TOKEN = (ticketId: number) => `[#${ticketId}]`;

/**
 * Subject of a reply: `Re: <subject> [#id]`. The `[#id]` token is the fallback thread match
 * for clients that drop In-Reply-To/References. Neither `Re:` nor the token is doubled.
 */
export function replySubject(subject: string, ticketId: number): string {
  const token = TICKET_TOKEN(ticketId);
  let s = subject.trim();
  if (!s.includes(token)) s = s ? `${s} ${token}` : token;
  return /^re\s*:/i.test(s) ? s : `Re: ${s}`;
}

/** A fresh RFC 5322 Message-ID, without angle brackets (the form stored in `Message`). */
export function newMessageId(fromEmail: string): string {
  const domain = fromEmail.slice(fromEmail.lastIndexOf('@') + 1) || 'localhost';
  return `${randomUUID()}@${domain}`;
}

/**
 * Threading headers for a reply, from the thread's stored Message-IDs (oldest first):
 * In-Reply-To = the newest, References = the newest `MAX_REFERENCES`, oldest first.
 */
export function threadHeaders(messageIds: readonly string[]): Record<string, string> {
  const ids = messageIds.slice(-MAX_REFERENCES);
  const last = ids.at(-1);
  if (!last) return {};
  return {
    'In-Reply-To': `<${last}>`,
    References: ids.map((id) => `<${id}>`).join(' '),
  };
}

/**
 * `"Name" <email>` for From/To. The display name loses quotes, backslashes and line breaks
 * (no header injection, no broken quoting); a blank name leaves just the address.
 */
export function formatAddress(name: string, email: string): string {
  const clean = name
    .replace(/["\\\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean ? `"${clean}" <${email}>` : email;
}
