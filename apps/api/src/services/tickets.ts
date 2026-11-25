import {
  NOT_SET,
  type Category,
  type ListTicketsQuery,
  type Priority,
  type SortOrder,
  type TicketSortColumn,
  type TicketStatus,
  type TicketSummary,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { Prisma } from '../generated/prisma/client.js';

/** Pagination comes with task 5.8. */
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

/** Escapes LIKE wildcards so search text matches literally (`\` is Postgres's default escape). */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The WHERE clause for the query's filters (`Prisma.empty` if none). Every value is a bound
 * parameter — the request only chooses which fixed conditions are included.
 */
export function ticketWhereSql(query: ListTicketsQuery, userId: string): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];

  if (query.status) conditions.push(Prisma.sql`t."status" = ${query.status}::"Status"`);

  if (query.priority === NOT_SET) conditions.push(Prisma.sql`t."priority" IS NULL`);
  else if (query.priority)
    conditions.push(Prisma.sql`t."priority" = ${query.priority}::"Priority"`);

  if (query.category === NOT_SET) conditions.push(Prisma.sql`t."category" IS NULL`);
  else if (query.category)
    conditions.push(Prisma.sql`t."category" = ${query.category}::"Category"`);

  if (query.assignee === 'me') conditions.push(Prisma.sql`t."assigneeId" = ${userId}`);
  else if (query.assignee === 'unassigned') conditions.push(Prisma.sql`t."assigneeId" IS NULL`);

  if (query.q) {
    const pattern = `%${escapeLike(query.q)}%`;
    conditions.push(
      Prisma.sql`(t."subject" ILIKE ${pattern} OR t."studentName" ILIKE ${pattern} OR t."studentEmail" ILIKE ${pattern})`,
    );
  }

  return conditions.length > 0
    ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
    : Prisma.empty;
}

/** The id query: filtered, nulls last in both directions, newest ticket first on ties. */
export function ticketIdsQuery(query: ListTicketsQuery, userId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT t."id" FROM "ticket" t
    LEFT JOIN "user" u ON u."id" = t."assigneeId"
    ${ticketWhereSql(query, userId)}
    ORDER BY ${ORDER_BY[query.sort]} ${DIRECTION[query.order]} NULLS LAST, t."id" DESC
    LIMIT ${LIST_LIMIT}`;
}

/**
 * Up to `LIST_LIMIT` tickets matching the query's filters, in the requested order.
 * `userId` (the caller) resolves `assignee=me`.
 */
export async function listTickets(
  query: ListTicketsQuery,
  { userId }: { userId: string },
): Promise<TicketSummary[]> {
  // Step 1: filter + order (raw SQL). Step 2: the data (typed Prisma query).
  const ids = (await prisma.$queryRaw<{ id: number }[]>(ticketIdsQuery(query, userId))).map(
    (r) => r.id,
  );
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
