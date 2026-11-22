import { Router } from 'express';
import type {
  Category,
  ListTicketsResponse,
  Priority,
  TicketStatus,
  TicketSummary,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/require-auth.js';

export const ticketsRouter = Router();

// Admins and agents both work tickets.
ticketsRouter.use(requireAuth);

/** Latest activity first. Filters, sorting and pagination come with task 5.2. */
const LIST_LIMIT = 100;

ticketsRouter.get('/', async (_req, res) => {
  const tickets = await prisma.ticket.findMany({
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    take: LIST_LIMIT,
    select: {
      id: true,
      subject: true,
      status: true,
      category: true,
      priority: true,
      studentName: true,
      studentEmail: true,
      createdAt: true,
      lastMessageAt: true,
      assignee: { select: { id: true, name: true } },
      _count: { select: { messages: true } },
    },
  });

  const body: ListTicketsResponse = {
    tickets: tickets.map((t): TicketSummary => ({
      id: t.id,
      subject: t.subject,
      status: t.status as TicketStatus,
      category: t.category as Category | null,
      priority: t.priority as Priority | null,
      studentName: t.studentName,
      studentEmail: t.studentEmail,
      assignee: t.assignee,
      messageCount: t._count.messages,
      createdAt: t.createdAt.toISOString(),
      lastMessageAt: t.lastMessageAt.toISOString(),
    })),
  };
  res.json(body);
});
