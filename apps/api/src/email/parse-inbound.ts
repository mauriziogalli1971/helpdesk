import type { EmailHeader } from './postmark-inbound.js';

/** Longest message body we store; anything beyond is truncated. */
export const MAX_BODY_LENGTH = 50_000;
const MAX_SUBJECT_LENGTH = 300;
/** Longer Message-IDs are ignored (they'd exceed the unique index's entry size). */
const MAX_MESSAGE_ID_LENGTH = 255;
/** `References` entries checked for threading (newest first), after In-Reply-To. */
const MAX_REFERENCES = 20;
/** Accepted clock skew of the sender's `Date` header. */
const MAX_DATE_PAST_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DATE_FUTURE_MS = 24 * 60 * 60 * 1000;

// Every regex below runs on attacker-controlled text: keep them linear (no nested or
// overlapping quantifiers that can restart on each position). See parse-inbound.test.ts.

/** Value of the first header named `name` (case-insensitive), or undefined. */
export function getHeader(headers: EmailHeader[], name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers.find((h) => h.Name.toLowerCase() === lower)?.Value;
}

/** `<abc@host>` → `abc@host`; empty or oversized → null. */
export function normalizeMessageId(value: string | undefined): string | null {
  const id = value?.trim().replace(/^<+/, '').replace(/>+$/, '').trim();
  return id && id.length <= MAX_MESSAGE_ID_LENGTH ? id : null;
}

/** Message-IDs this email replies to, from `In-Reply-To` and `References` (most recent first). */
export function referencedMessageIds(headers: EmailHeader[]): string[] {
  const inReplyTo = parseMessageIdList(getHeader(headers, 'In-Reply-To'));
  // References lists the thread oldest first: check the newest first.
  const references = parseMessageIdList(getHeader(headers, 'References'))
    .reverse()
    .slice(0, MAX_REFERENCES);
  return [...new Set([...inReplyTo, ...references])];
}

/** Ids are `<…>`-delimited; tolerate bare ids separated by whitespace too. */
function parseMessageIdList(value: string | undefined): string[] {
  const tokens = value?.match(/<[^<>\s]+>|[^<>\s]+/g) ?? [];
  return tokens.map(normalizeMessageId).filter((id): id is string => id !== null);
}

const AUTO_PRECEDENCE = new Set(['bulk', 'junk', 'list', 'auto_reply']);

/** Out-of-office replies, bounces and list mail (RFC 3834 and common vendor headers). */
export function isAutoReply(headers: EmailHeader[]): boolean {
  const autoSubmitted = getHeader(headers, 'Auto-Submitted')?.trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return true;
  if (getHeader(headers, 'X-Autoreply') !== undefined) return true;
  if (getHeader(headers, 'X-Autorespond') !== undefined) return true;
  const precedence = getHeader(headers, 'Precedence')?.trim().toLowerCase();
  return precedence !== undefined && AUTO_PRECEDENCE.has(precedence);
}

/** Ticket id from a `[#123]` subject token, or null. */
export function subjectTicketId(subject: string): number | null {
  const match = /\[#(\d{1,9})\]/.exec(subject);
  return match ? Number(match[1]) : null;
}

/** Drops `Re:` / `Fwd:` prefixes and the ticket token; blank → `(no subject)`. */
export function normalizeSubject(subject: string): string {
  // Cap first: the prefix loop below is O(prefixes × length).
  let s = subject
    .slice(0, MAX_SUBJECT_LENGTH * 2)
    .replace(/\[#\d+\]/g, ' ')
    .trim();
  let previous;
  do {
    previous = s;
    s = s.replace(/^(re|fwd?|aw|wg)\s*:\s*/i, '').trim();
  } while (s !== previous);
  s = s.replace(/\s+/g, ' ');
  return s ? s.slice(0, MAX_SUBJECT_LENGTH) : '(no subject)';
}

/** Removes quoted history from a plain-text reply: `>` lines and everything after `On … wrote:`. */
export function stripQuotedText(text: string): string {
  const kept: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^On\b.*\bwrote:$/i.test(trimmed)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed)) break;
    if (trimmed.startsWith('>')) continue;
    kept.push(line);
  }
  return kept.join('\n');
}

/** Removes `<script>` / `<style>` elements (linear scan; an unclosed one drops the rest). */
function stripScriptAndStyle(html: string): string {
  const lower = html.toLowerCase();
  let out = '';
  let pos = 0;
  for (;;) {
    const script = lower.indexOf('<script', pos);
    const style = lower.indexOf('<style', pos);
    const start = script < 0 ? style : style < 0 ? script : Math.min(script, style);
    if (start < 0) return out + html.slice(pos);
    out += html.slice(pos, start);
    const tag = start === script ? 'script' : 'style';
    const close = lower.indexOf(`</${tag}`, start);
    if (close < 0) return out;
    const end = lower.indexOf('>', close);
    if (end < 0) return out;
    pos = end + 1;
  }
}

/** Very rough HTML → text, only used when an email has no plain-text part. */
export function htmlToText(html: string): string {
  return stripScriptAndStyle(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^<>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

interface BodyParts {
  TextBody: string;
  HtmlBody: string;
  StrippedTextReply: string;
}

/**
 * The text to store for a message. Replies prefer Postmark's `StrippedTextReply`
 * (English only), falling back to our own quote stripping.
 */
export function cleanBody(parts: BodyParts, isReply: boolean): string {
  let body = '';
  if (isReply) {
    body = parts.StrippedTextReply.trim() || stripQuotedText(parts.TextBody).trim();
  }
  if (!body) body = parts.TextBody.trim();
  if (!body && parts.HtmlBody) {
    const text = htmlToText(parts.HtmlBody);
    body = (isReply ? stripQuotedText(text) : text).trim();
  }
  return body.slice(0, MAX_BODY_LENGTH);
}

/** `Date` header → Date; invalid, missing or implausible (> 30 days old, > 1 day ahead) → now. */
export function parseEmailDate(value: string, now = new Date()): Date {
  const time = value ? new Date(value).getTime() : NaN;
  const plausible =
    !Number.isNaN(time) &&
    time >= now.getTime() - MAX_DATE_PAST_MS &&
    time <= now.getTime() + MAX_DATE_FUTURE_MS;
  return plausible ? new Date(time) : now;
}
