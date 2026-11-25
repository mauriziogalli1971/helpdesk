import type {
  Category,
  ListTicketsQuery,
  Priority,
  SortOrder,
  TicketSortColumn,
  TicketStatus,
  TicketSummary,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { Prisma } from '../generated/prisma/client.js';

/** Filters and pagination come with task 5.2. */
export const LIST_LIMIT = 100;

/**
 * ORDER BY expression per sort column, for `ticket t LEFT JOIN "user" u`.
 *
 * Raw SQL because Prisma's `orderBy` can't express two of the rules: the databases use the
 * "C" collation (byte order: `A, C, a, b`), so text sorts go through `lower()`; and Prisma
 * can't place nulls when sorting by a relation field (the assignee's name). Enum columns sort
 * in declaration order (open → resolved → closed, low → medium → high); category sorts by its
 * text value, which matches the alphabetical order of its labels.
 *
 * Only these fixed fragments are spliced into the query — never request input.
 */
export const ORDER_BY: Record<TicketSortColumn, Prisma.Sql> = {
  id: Prisma.sql`t."id"`,
  subject: Prisma.sql`lower(t."subject")`,
  from: Prisma.sql`lower(t."studentName")`,
  status: Prisma.sql`t."status"`,
  priority: Prisma.sql`t."priority"`,
  category: Prisma.sql`t."category"::text`,
  assignee: Prisma.sql`lower(u."name")`,
  messageCount: Prisma.sql`(SELECT count(*) FROM "message" m WHERE m."ticketId" = t."id")`,
  lastMessageAt: Prisma.sql`t."lastMessageAt"`,
};

export const DIRECTION: Record<SortOrder, Prisma.Sql> = {
  asc: Prisma.raw('ASC'),
  desc: Prisma.raw('DESC'),
};

/** The id query: nulls last in both directions, newest ticket first on ties. */
export function ticketIdsQuery({ sort, order }: ListTicketsQuery): Prisma.Sql {
  return Prisma.sql`
    SELECT t."id" FROM "ticket" t
    LEFT JOIN "user" u ON u."id" = t."assigneeId"
    ORDER BY ${ORDER_BY[sort]} ${DIRECTION[order]} NULLS LAST, t."id" DESC
    LIMIT ${LIST_LIMIT}`;
}

/** Up to `LIST_LIMIT` tickets in the requested order. */
export async function listTickets(query: ListTicketsQuery): Promise<TicketSummary[]> {
  // Step 1: the order (raw SQL). Step 2: the data (typed Prisma query).
  const ids = (await prisma.$queryRaw<{ id: number }[]>(ticketIdsQuery(query))).map((r) => r.id);
  if (ids.length === 0) return [];

  const tickets = await prisma.ticket.findMany({
    where: { id: { in: ids } },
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

  const byId = new Map(tickets.map((t) => [t.id, t]));
  // A ticket deleted between the two queries is simply skipped.
  return ids.flatMap((id) => {
    const t = byId.get(id);
    if (!t) return [];
    return {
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
    } satisfies TicketSummary;
  });
}
