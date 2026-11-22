import type { InboundWebhookResponse } from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { MessageDirection, Status } from '../generated/prisma/enums.js';
import type { PostmarkInbound } from '../email/postmark-inbound.js';
import {
  cleanBody,
  getHeader,
  isAutoReply,
  normalizeMessageId,
  normalizeSubject,
  parseEmailDate,
  referencedMessageIds,
  subjectTicketId,
} from '../email/parse-inbound.js';

/** Prisma unique-constraint violation. */
const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002';

/**
 * Turns an inbound support email into a ticket, or appends it to the thread it replies to.
 *
 * Threading: a message whose RFC Message-ID appears in In-Reply-To/References wins, then the
 * `[#id]` subject token. Either match only counts if the ticket's student sent this email, so
 * nobody can post into someone else's ticket. Replies to a closed ticket start a new ticket;
 * open and resolved tickets keep their status (reopening is manual).
 *
 * Idempotent: Postmark retries (same MessageID) and re-sent emails (same Message-ID from the
 * same sender) are reported as duplicates.
 */
export async function ingestInboundEmail(email: PostmarkInbound): Promise<InboundWebhookResponse> {
  if (isAutoReply(email.Headers)) return { result: 'ignored', reason: 'auto-reply' };

  const providerMessageId = email.MessageID;
  const fromEmail = email.FromFull.Email.trim().toLowerCase();
  const fromName = email.FromFull.Name.trim() || fromEmail;
  let emailMessageId = normalizeMessageId(getHeader(email.Headers, 'Message-ID'));

  const retry = await prisma.message.findUnique({
    where: { providerMessageId },
    select: { ticketId: true },
  });
  if (retry) return { result: 'duplicate', ticketId: retry.ticketId };

  if (emailMessageId) {
    const sameId = await prisma.message.findUnique({
      where: { emailMessageId },
      select: { ticketId: true, fromEmail: true },
    });
    // The same email delivered twice (e.g. sent to two support aliases).
    if (sameId?.fromEmail === fromEmail) return { result: 'duplicate', ticketId: sameId.ticketId };
    // Another sender reusing a known Message-ID must not suppress this email: store it
    // without the id (it just can't be threaded to by later replies).
    if (sameId) emailMessageId = null;
  }

  const referencedIds = referencedMessageIds(email.Headers);
  const tokenTicketId = subjectTicketId(email.Subject);
  const isReply =
    referencedIds.length > 0 || tokenTicketId !== null || /^\s*re\s*:/i.test(email.Subject);

  const thread = await findThread(fromEmail, referencedIds, tokenTicketId);

  const now = new Date();
  const message = {
    direction: MessageDirection.inbound,
    fromEmail,
    fromName,
    body: cleanBody(email, isReply),
    textBody: email.TextBody || null, // already capped by the payload schema
    providerMessageId,
    emailMessageId,
    sentAt: parseEmailDate(email.Date),
  };

  try {
    if (thread && thread.status !== Status.closed) {
      await prisma.ticket.update({
        where: { id: thread.id },
        data: { lastMessageAt: now, messages: { create: message } },
      });
      return { result: 'appended', ticketId: thread.id };
    }

    const ticket = await prisma.ticket.create({
      data: {
        subject: normalizeSubject(email.Subject),
        studentEmail: fromEmail,
        studentName: fromName,
        lastMessageAt: now,
        messages: { create: message },
      },
      select: { id: true },
    });
    return { result: 'created', ticketId: ticket.id };
  } catch (err) {
    // A concurrent delivery of the same email won the race.
    if (isUniqueViolation(err)) return { result: 'duplicate', ticketId: null };
    throw err;
  }
}

async function findThread(
  fromEmail: string,
  referencedIds: string[],
  tokenTicketId: number | null,
) {
  if (referencedIds.length > 0) {
    const match = await prisma.message.findFirst({
      where: { emailMessageId: { in: referencedIds }, ticket: { studentEmail: fromEmail } },
      orderBy: { createdAt: 'desc' },
      select: { ticket: { select: { id: true, status: true } } },
    });
    if (match) return match.ticket;
  }

  if (tokenTicketId !== null) {
    return prisma.ticket.findFirst({
      where: { id: tokenTicketId, studentEmail: fromEmail },
      select: { id: true, status: true },
    });
  }

  return null;
}
