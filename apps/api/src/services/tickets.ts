import {
  NOT_SET,
  type Category,
  type ListTicketsQuery,
  type ListTicketsResponse,
  type MessageDirection,
  type Priority,
  type SortOrder,
  type TicketSortColumn,
  type TicketDetail,
  TicketStatus,
  type TicketSummary,
  type UpdateTicketInput,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../errors.js';
import { AI_AGENT_EMAIL } from './ai-agent.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AiResolution,
  Category as PrismaCategory,
  Priority as PrismaPriority,
  Status,
} from '../generated/prisma/enums.js';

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
 * Always in the WHERE clause: a new ticket stays hidden while the AI decides whether to
 * auto-resolve it — at most 10 minutes, so a ticket whose job died doesn't disappear for good.
 */
export const HIDE_AI_PENDING = Prisma.sql`(t."aiResolution" IS DISTINCT FROM 'pending'::"AiResolution" OR t."createdAt" < now() - interval '10 minutes')`;

/**
 * The WHERE clause: tickets pending AI auto-resolution are hidden, plus the query's filters. Every value is a bound
 * parameter — the request only chooses which fixed conditions are included.
 */
export function ticketWhereSql(query: ListTicketsQuery, userId: string): Prisma.Sql {
  const conditions: Prisma.Sql[] = [HIDE_AI_PENDING];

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

  return Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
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

/** The ticket fields of a `TicketSummary` (explicit, so no internal column leaks). */
const SUMMARY_SELECT = {
  id: true,
  subject: true,
  status: true,
  category: true,
  priority: true,
  studentName: true,
  studentEmail: true,
  createdAt: true,
  lastMessageAt: true,
  aiResolution: true,
  assignee: { select: { id: true, name: true, email: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.TicketSelect;

type SummaryRow = Prisma.TicketGetPayload<{ select: typeof SUMMARY_SELECT }>;

function toTicketSummary(t: SummaryRow): TicketSummary {
  return {
    id: t.id,
    subject: t.subject,
    status: t.status as TicketStatus,
    category: t.category as Category | null,
    priority: t.priority as Priority | null,
    studentName: t.studentName,
    studentEmail: t.studentEmail,
    assignee: t.assignee && {
      id: t.assignee.id,
      name: t.assignee.name,
      ...(t.assignee.email === AI_AGENT_EMAIL ? { isAi: true as const } : {}),
    },
    messageCount: t._count.messages,
    createdAt: t.createdAt.toISOString(),
    lastMessageAt: t.lastMessageAt.toISOString(),
    resolvedByAi: t.aiResolution === AiResolution.resolved,
  };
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
    select: SUMMARY_SELECT,
  });

  const byId = new Map(tickets.map((t) => [t.id, t]));
  // A ticket deleted between the two queries is simply skipped.
  const summaries = ids.flatMap((id) => {
    const t = byId.get(id);
    return t ? toTicketSummary(t) : [];
  });
  return { tickets: summaries, ...page };
}

/** Shown on the detail page; raw bodies and provider/email ids stay internal. */
const DETAIL_SELECT = {
  ...SUMMARY_SELECT,
  resolvedAt: true,
  updatedAt: true,
  messages: {
    select: {
      id: true,
      direction: true,
      fromName: true,
      fromEmail: true,
      body: true,
      sentAt: true,
    },
    // Oldest first; `createdAt` breaks ties between messages sent in the same second.
    orderBy: [{ sentAt: 'asc' }, { createdAt: 'asc' }],
  },
} satisfies Prisma.TicketSelect;

/** One ticket with its thread (oldest message first). Unknown id → 404. */
export async function getTicket(id: number): Promise<TicketDetail> {
  const t = await prisma.ticket.findUnique({ where: { id }, select: DETAIL_SELECT });
  if (!t) throw new HttpError(404, 'Ticket not found');

  return {
    ...toTicketSummary(t),
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    updatedAt: t.updatedAt.toISOString(),
    messages: t.messages.map((m) => ({
      id: m.id,
      direction: m.direction as MessageDirection,
      fromName: m.fromName,
      fromEmail: m.fromEmail,
      body: m.body,
      sentAt: m.sentAt.toISOString(),
    })),
  };
}

/**
 * How a status change moves `resolvedAt` (the start of the auto-close clock): now when the
 * ticket becomes resolved, null when it's reopened, unchanged (`undefined`) otherwise — a
 * resolved ticket that is resolved again or closed keeps its time.
 */
export function resolvedAtChange(current: Status, next: TicketStatus): Date | null | undefined {
  if (next === TicketStatus.Resolved && current !== Status.resolved) return new Date();
  if (next === TicketStatus.Open) return null;
  return undefined;
}

/** Prisma's "record to update not found". */
const isRecordNotFound = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2025';

/**
 * Applies a `PATCH /api/tickets/:id` body (only the fields present) and returns the ticket
 * like `getTicket`. The assignee must be an active user (agent or admin) → else 400; unknown
 * ticket → 404. Status changes maintain `resolvedAt` (the start of the auto-close clock): set
 * when the ticket becomes resolved, kept while it stays resolved or is closed, cleared when
 * it's reopened. Editing isn't message activity, so `lastMessageAt` stays.
 */
export async function updateTicket(id: number, input: UpdateTicketInput): Promise<TicketDetail> {
  const { assigneeId, status, category, priority } = input;
  const data: Prisma.TicketUncheckedUpdateInput = {};

  if (assigneeId !== undefined) {
    if (assigneeId !== null) {
      const assignee = await prisma.user.findUnique({
        where: { id: assigneeId },
        select: { deletedAt: true, email: true },
      });
      // The "AI" agent is assigned only by the auto-resolution.
      if (!assignee || assignee.deletedAt || assignee.email === AI_AGENT_EMAIL) {
        throw new HttpError(400, 'Assignee not found');
      }
    }
    data.assigneeId = assigneeId;
  }
  if (status !== undefined) data.status = status as Status;
  if (category !== undefined) data.category = category as PrismaCategory;
  if (priority !== undefined) data.priority = priority as PrismaPriority;

  try {
    await prisma.$transaction(async (tx) => {
      if (status !== undefined) {
        // Lock the row so `resolvedAt` is decided from the status this write replaces — a
        // concurrent reopen can't slip in between and leave a resolved ticket without it.
        const [current] = await tx.$queryRaw<{ status: Status }[]>`
          SELECT "status" FROM "ticket" WHERE "id" = ${id} FOR UPDATE`;
        if (!current) throw new HttpError(404, 'Ticket not found');
        const resolvedAt = resolvedAtChange(current.status, status);
        if (resolvedAt !== undefined) data.resolvedAt = resolvedAt;
      }
      await tx.ticket.update({ where: { id }, data, select: { id: true } });
      if (status === TicketStatus.Open) {
        // Reopening hands an AI-resolved ticket to humans: it's no longer "resolved by AI",
        // and no longer the AI agent's (unless this PATCH picks the assignee itself).
        if (assigneeId === undefined) {
          await tx.ticket.updateMany({
            where: {
              id,
              aiResolution: AiResolution.resolved,
              assignee: { is: { email: AI_AGENT_EMAIL } },
            },
            data: { assigneeId: null },
          });
        }
        await tx.ticket.updateMany({
          where: { id, aiResolution: AiResolution.resolved },
          data: { aiResolution: AiResolution.escalated },
        });
      }
    });
  } catch (err) {
    if (isRecordNotFound(err)) throw new HttpError(404, 'Ticket not found');
    throw err;
  }
  return getTicket(id);
}
