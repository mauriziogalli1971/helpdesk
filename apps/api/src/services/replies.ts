import { TicketStatus, type CreateReplyInput, type TicketDetail } from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { env } from '../env.js';
import { HttpError } from '../errors.js';
import { AiResolution, MessageDirection, Status } from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatAddress, newMessageId, replySubject, threadHeaders } from '../email/outbound.js';
import { sendEmail } from '../email/send-email.js';
import { getTicket, resolvedAtChange } from './tickets.js';

/** The signed-in agent or admin sending the reply (or the AI's display name). */
export interface ReplyAuthor {
  name: string;
}

export interface ReplyOptions {
  /** The AI's answer from the knowledge base: marks the ticket `aiResolution: resolved`. */
  aiResolved?: boolean;
}

/**
 * Emails an agent's reply to the ticket's student and adds it to the thread as an outbound
 * message; with `resolve`, also marks the ticket resolved. Returns the ticket like `getTicket`.
 *
 * The email goes out first: if Postmark fails (502), nothing is stored, so the thread never
 * shows a reply the student didn't get. The reply carries its own Message-ID plus
 * In-Reply-To/References and the `[#id]` subject token, so the student's answer threads back
 * into this ticket. Unknown ticket → 404; closed ticket → 409 (a student's reply to a closed
 * ticket would open a new one anyway). With `aiResolved`, the ticket is also marked as resolved
 * by the AI (same transaction).
 */
export async function sendReply(
  ticketId: number,
  input: CreateReplyInput,
  author: ReplyAuthor,
  options: ReplyOptions = {},
): Promise<TicketDetail> {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      subject: true,
      status: true,
      studentEmail: true,
      studentName: true,
      messages: {
        where: { emailMessageId: { not: null } },
        select: { emailMessageId: true },
        orderBy: [{ sentAt: 'asc' }, { createdAt: 'asc' }],
      },
    },
  });
  if (!ticket) throw new HttpError(404, 'Ticket not found');
  if (ticket.status === Status.closed) throw new HttpError(409, 'Ticket is closed');

  const fromEmail = env.SUPPORT_EMAIL;
  const emailMessageId = newMessageId(fromEmail);
  const priorIds = ticket.messages.flatMap((m) => (m.emailMessageId ? [m.emailMessageId] : []));

  const { providerMessageId } = await sendEmail({
    from: formatAddress(author.name, fromEmail),
    to: formatAddress(ticket.studentName, ticket.studentEmail),
    subject: replySubject(ticket.subject, ticketId),
    textBody: input.body,
    headers: { 'Message-ID': `<${emailMessageId}>`, ...threadHeaders(priorIds) },
  });

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const data: Prisma.TicketUncheckedUpdateInput = { lastMessageAt: now };
    if (options.aiResolved) data.aiResolution = AiResolution.resolved;
    if (input.resolve) {
      // Lock the row so `resolvedAt` follows the status this write replaces (as in `updateTicket`).
      const [current] = await tx.$queryRaw<{ status: Status }[]>`
        SELECT "status" FROM "ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      if (current) {
        data.status = Status.resolved;
        const resolvedAt = resolvedAtChange(current.status, TicketStatus.Resolved);
        if (resolvedAt !== undefined) data.resolvedAt = resolvedAt;
      }
    }
    await tx.message.create({
      data: {
        ticketId,
        direction: MessageDirection.outbound,
        fromName: author.name,
        fromEmail,
        body: input.body,
        textBody: input.body,
        providerMessageId,
        emailMessageId,
        sentAt: now,
      },
      select: { id: true },
    });
    await tx.ticket.update({ where: { id: ticketId }, data, select: { id: true } });
  });

  return getTicket(ticketId);
}
