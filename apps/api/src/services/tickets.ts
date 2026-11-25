import {
  NOT_SET,
  type Category,
  type ListTicketsQuery,
  type ListTicketsResponse,
  type Priority,
  type SortOrder,
  type TicketSortColumn,
  type TicketStatus,
  type TicketSummary,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { Prisma } from '../generated/prisma/client.js';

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

/** Shared by the id and count queries, so both always see the same rows. */
const FROM_TICKETS = Prisma.sql`FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId"`;

/**
 * The id query for one page: filtered, nulls last in both directions, newest ticket first on
 * ties (a total order, so pages never overlap or skip rows).
 */
export function ticketIdsQuery(query: ListTicketsQuery, userId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT t."id" ${FROM_TICKETS}
    ${ticketWhereSql(query, userId)}
    ORDER BY ${ORDER_BY[query.sort]} ${DIRECTION[query.order]} NULLS LAST, t."id" DESC
    LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
}

/** Number of tickets matching the filters, across all pages. */
export function ticketCountQuery(query: ListTicketsQuery, userId: string): Prisma.Sql {
  return Prisma.sql`SELECT count(*)::int AS "total" ${FROM_TICKETS} ${ticketWhereSql(query, userId)}`;
}

/**
 * One page of tickets matching the query's filters, in the requested order, plus the total.
 * `userId` (the caller) resolves `assignee=me`. A page past the end has no tickets.
 */
export async function listTickets(
  query: ListTicketsQuery,
  { userId }: { userId: string },
): Promise<ListTicketsResponse> {
  // Step 1: filter + order + page, and the total (raw SQL). Step 2: the data (typed Prisma).
  const [idRows, countRows] = await Promise.all([
    prisma.$queryRaw<{ id: number }[]>(ticketIdsQuery(query, userId)),
    prisma.$queryRaw<{ total: number }[]>(ticketCountQuery(query, userId)),
  ]);
  const ids = idRows.map((r) => r.id);
  const page = { total: countRows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize };
  if (ids.length === 0) return { tickets: [], ...page };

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
  const summaries = ids.flatMap((id) => {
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
  return { tickets: summaries, ...page };
}
