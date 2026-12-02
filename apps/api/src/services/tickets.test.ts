import { describe, expect, it, vi } from 'vitest';
import {
  Category,
  listTicketsQuerySchema,
  Priority,
  TicketStatus,
  ticketIdParamSchema,
  TICKET_SORT_COLUMNS,
  updateTicketSchema,
} from '@ticket/shared';
import { HttpError } from '../errors.js';

// The service imports the Prisma client, which needs DATABASE_URL; `getTicket` and
// `updateTicket` "query" through these stubs.
const { findUnique, lockStatus, ticketUpdate, ticketUpdateMany, userFindUnique } = vi.hoisted(
  () => ({
    findUnique: vi.fn(),
    /** `tx.ticket.updateMany` — reopening clears the "resolved by AI" mark. */
    ticketUpdateMany: vi.fn(),
    /** `tx.$queryRaw` — the `SELECT status … FOR UPDATE` in `updateTicket`. */
    lockStatus: vi.fn(),
    ticketUpdate: vi.fn(),
    userFindUnique: vi.fn(),
  }),
);
vi.mock('../db/prisma.js', () => {
  const tx = {
    $queryRaw: lockStatus,
    ticket: { update: ticketUpdate, updateMany: ticketUpdateMany },
  };
  return {
    prisma: {
      ticket: { findUnique, update: ticketUpdate },
      user: { findUnique: userFindUnique },
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

const {
  DIRECTION,
  ORDER_BY,
  escapeLike,
  getTicket,
  ticketCountQuery,
  ticketIdsQuery,
  ticketWhereSql,
  HIDE_AI_PENDING,
  updateTicket,
} = await import('./tickets.js');

const USER_ID = 'user-1';
/** Parses like the route does, so tests use real (defaulted) queries. */
const q = (input: Record<string, unknown> = {}) => listTicketsQuerySchema.parse(input);

/** The Postgres SQL text (`$1` placeholders) with whitespace collapsed. */
const sqlText = (sql: { text: string }) => sql.text.replace(/\s+/g, ' ').trim();
const HIDDEN = sqlText(HIDE_AI_PENDING);

describe('ORDER_BY', () => {
  it('has a fragment for every sort column', () => {
    expect(Object.keys(ORDER_BY).sort()).toEqual([...TICKET_SORT_COLUMNS].sort());
  });

  it('uses fixed SQL only (no bound values)', () => {
    for (const fragment of [...Object.values(ORDER_BY), ...Object.values(DIRECTION)]) {
      expect(fragment.values).toEqual([]);
    }
  });

  it('sorts text case-insensitively', () => {
    expect(sqlText(ORDER_BY.subject)).toBe('lower(t."subject")');
    expect(sqlText(ORDER_BY.from)).toBe('lower(t."studentName")');
    expect(sqlText(ORDER_BY.assignee)).toBe('lower(u."name")');
  });
});

describe('ticketIdsQuery', () => {
  it('orders by the column and direction, nulls last, newest id on ties', () => {
    const query = ticketIdsQuery(q({ sort: 'priority', order: 'desc' }), USER_ID);

    expect(sqlText(query)).toBe(
      `SELECT t."id" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" WHERE ${HIDDEN} ` +
        'ORDER BY t."priority" DESC NULLS LAST, t."id" DESC LIMIT $1 OFFSET $2',
    );
    // Default page: the first 25.
    expect(query.values).toEqual([25, 0]);
  });

  it('puts the filters between the join and the order, limit last', () => {
    const query = ticketIdsQuery(q({ status: 'open', q: 'login' }), USER_ID);

    expect(sqlText(query)).toBe(
      'SELECT t."id" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" ' +
        `WHERE ${HIDDEN} AND t."status" = $1::"Status" AND (t."subject" ILIKE $2 OR t."studentName" ILIKE $3 OR t."studentEmail" ILIKE $4) ` +
        'ORDER BY t."lastMessageAt" DESC NULLS LAST, t."id" DESC LIMIT $5 OFFSET $6',
    );
    expect(query.values).toEqual(['open', '%login%', '%login%', '%login%', 25, 0]);
  });

  it('pages with bound LIMIT / OFFSET', () => {
    expect(ticketIdsQuery(q({ page: '3', pageSize: '10' }), USER_ID).values).toEqual([10, 20]);
    expect(ticketIdsQuery(q({ page: '1', pageSize: '100' }), USER_ID).values).toEqual([100, 0]);
  });
});

describe('ticketCountQuery', () => {
  it('counts with the same FROM and WHERE as the id query, without order or paging', () => {
    const input = { status: 'open', assignee: 'me', q: 'login', page: '4', sort: 'subject' };
    const count = ticketCountQuery(q(input), USER_ID);
    const where = ticketWhereSql(q(input), USER_ID);

    expect(sqlText(count)).toBe(
      'SELECT count(*)::int AS "total" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" ' +
        sqlText(where),
    );
    expect(count.values).toEqual(where.values);
    expect(sqlText(count)).not.toMatch(/ORDER BY|LIMIT|OFFSET/);
  });

  it('only hides pending tickets without filters', () => {
    expect(sqlText(ticketCountQuery(q(), USER_ID))).toBe(
      `SELECT count(*)::int AS "total" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" WHERE ${HIDDEN}`,
    );
  });

  it('uses ASC for ascending order', () => {
    expect(sqlText(ticketIdsQuery(q({ sort: 'subject', order: 'asc' }), USER_ID))).toContain(
      'ORDER BY lower(t."subject") ASC NULLS LAST',
    );
  });
});

describe('ticketWhereSql', () => {
  it('always hides tickets pending AI auto-resolution, for at most 10 minutes', () => {
    const where = ticketWhereSql(q(), USER_ID);
    expect(sqlText(where)).toBe(`WHERE ${HIDDEN}`);
    expect(HIDDEN).toBe(
      `(t."aiResolution" IS DISTINCT FROM 'pending'::"AiResolution" OR t."createdAt" < now() - interval '10 minutes')`,
    );
    expect(where.values).toEqual([]);
  });

  it.each([
    [{ status: 'resolved' }, 't."status" = $1::"Status"', ['resolved']],
    [{ priority: 'high' }, 't."priority" = $1::"Priority"', ['high']],
    [{ priority: 'none' }, 't."priority" IS NULL', []],
    [{ category: 'refund_request' }, 't."category" = $1::"Category"', ['refund_request']],
    [{ category: 'none' }, 't."category" IS NULL', []],
    [{ assignee: 'me' }, 't."assigneeId" = $1', [USER_ID]],
    [{ assignee: 'unassigned' }, 't."assigneeId" IS NULL', []],
  ])('%o → %s', (input, condition, values) => {
    const where = ticketWhereSql(q(input), USER_ID);
    expect(sqlText(where)).toBe(`WHERE ${HIDDEN} AND ${condition}`);
    expect(where.values).toEqual(values);
  });

  it('searches subject, name and email with one escaped, bound pattern', () => {
    const where = ticketWhereSql(q({ q: '50%_off' }), USER_ID);
    expect(sqlText(where)).toBe(
      `WHERE ${HIDDEN} AND (t."subject" ILIKE $1 OR t."studentName" ILIKE $2 OR t."studentEmail" ILIKE $3)`,
    );
    expect(where.values).toEqual(Array(3).fill('%50\\%\\_off%'));
  });

  it('combines filters with AND', () => {
    const where = ticketWhereSql(
      q({ status: 'open', priority: 'none', category: 'general_question', assignee: 'me' }),
      USER_ID,
    );
    expect(sqlText(where)).toBe(
      `WHERE ${HIDDEN} AND t."status" = $1::"Status" AND t."priority" IS NULL AND ` +
        't."category" = $2::"Category" AND t."assigneeId" = $3',
    );
    expect(where.values).toEqual(['open', 'general_question', USER_ID]);
  });

  it('never splices request text into the SQL', () => {
    const hostile = `x' OR 1=1; DROP TABLE ticket; --`;
    const where = ticketWhereSql(q({ q: hostile }), USER_ID);
    expect(where.text).not.toContain('DROP');
    expect(where.values).toContain(`%${hostile}%`);
  });
});

describe('escapeLike', () => {
  it('escapes %, _ and the escape character itself', () => {
    expect(escapeLike('50%_off\\now')).toBe('50\\%\\_off\\\\now');
  });

  it('leaves other text alone', () => {
    expect(escapeLike("it's [fine]")).toBe("it's [fine]");
  });
});

describe('listTicketsQuerySchema', () => {
  it('defaults to the latest activity first, first page of 25', () => {
    expect(listTicketsQuerySchema.parse({})).toEqual({
      sort: 'lastMessageAt',
      order: 'desc',
      page: 1,
      pageSize: 25,
    });
  });

  it('coerces page and pageSize from the query string', () => {
    expect(listTicketsQuerySchema.parse({ page: '3', pageSize: '50' })).toMatchObject({
      page: 3,
      pageSize: 50,
    });
  });

  it('accepts every sort column in both orders', () => {
    for (const sort of TICKET_SORT_COLUMNS) {
      expect(listTicketsQuerySchema.parse({ sort, order: 'asc' })).toMatchObject({
        sort,
        order: 'asc',
      });
    }
  });

  it('accepts the filters, including "none" for unclassified tickets', () => {
    expect(
      listTicketsQuerySchema.parse({
        status: 'open',
        priority: 'none',
        category: 'none',
        assignee: 'unassigned',
        q: '  login  ',
      }),
    ).toEqual({
      sort: 'lastMessageAt',
      order: 'desc',
      page: 1,
      pageSize: 25,
      status: 'open',
      priority: 'none',
      category: 'none',
      assignee: 'unassigned',
      q: 'login',
    });
  });

  it('treats a blank search as no search', () => {
    expect(listTicketsQuerySchema.parse({ q: '   ' }).q).toBeUndefined();
  });

  it.each([
    { status: 'pending' },
    { priority: 'urgent' },
    { category: 'billing' },
    { assignee: 'someone-else' },
    { status: 'none' },
    { q: 'x'.repeat(201) },
    { status: ['open', 'closed'] },
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: 'abc' },
    { page: '' },
    { page: '10001' },
    { page: ['1', '2'] },
    { pageSize: '30' },
    { pageSize: '0' },
    { sort: 'bogus' },
    { sort: 'subject; DROP TABLE ticket' },
    { order: 'up' },
    { sort: ['subject', 'id'] },
    { order: ['asc'] },
  ])('rejects %o', (query) => {
    expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('getTicket', () => {
  const row = {
    id: 7,
    subject: 'Cannot log in',
    status: 'open',
    category: null,
    priority: 'high',
    studentName: 'Stu Dent',
    studentEmail: 'stu@example.com',
    createdAt: new Date('2026-11-20T09:00:00Z'),
    lastMessageAt: new Date('2026-11-21T10:30:00Z'),
    resolvedAt: null,
    updatedAt: new Date('2026-11-21T10:31:00Z'),
    aiResolution: 'resolved',
    assignee: { id: 'u-1', name: 'Agent Smith' },
    _count: { messages: 1 },
    messages: [
      {
        id: 'm-1',
        direction: 'inbound',
        fromName: 'Stu Dent',
        fromEmail: 'stu@example.com',
        body: 'Help',
        sentAt: new Date('2026-11-20T09:00:00Z'),
      },
    ],
  };

  it('returns the ticket with ISO dates and its thread', async () => {
    findUnique.mockResolvedValueOnce(row);

    await expect(getTicket(7)).resolves.toEqual({
      id: 7,
      subject: 'Cannot log in',
      status: 'open',
      category: null,
      priority: 'high',
      studentName: 'Stu Dent',
      studentEmail: 'stu@example.com',
      assignee: { id: 'u-1', name: 'Agent Smith' },
      messageCount: 1,
      createdAt: '2026-11-20T09:00:00.000Z',
      lastMessageAt: '2026-11-21T10:30:00.000Z',
      resolvedByAi: true,
      resolvedAt: null,
      updatedAt: '2026-11-21T10:31:00.000Z',
      messages: [
        {
          id: 'm-1',
          direction: 'inbound',
          fromName: 'Stu Dent',
          fromEmail: 'stu@example.com',
          body: 'Help',
          sentAt: '2026-11-20T09:00:00.000Z',
        },
      ],
    });
  });

  it('loads messages oldest first and never selects raw bodies or email ids', async () => {
    findUnique.mockResolvedValueOnce(row);
    await getTicket(7);

    const args = findUnique.mock.lastCall?.[0];
    expect(args.where).toEqual({ id: 7 });
    expect(args.select.messages.orderBy).toEqual([{ sentAt: 'asc' }, { createdAt: 'asc' }]);
    for (const key of ['textBody', 'providerMessageId', 'emailMessageId']) {
      expect(args.select.messages.select).not.toHaveProperty(key);
    }
  });

  it('throws a 404 for an unknown id', async () => {
    findUnique.mockResolvedValueOnce(null);

    const error = await getTicket(99).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 404, message: 'Ticket not found' });
  });
});

describe('ticketIdParamSchema', () => {
  it('coerces a numeric path segment', () => {
    expect(ticketIdParamSchema.parse({ id: '42' })).toEqual({ id: 42 });
  });

  it.each(['abc', '0', '-1', '1.5', '', '2147483648'])('rejects %j', (id) => {
    expect(ticketIdParamSchema.safeParse({ id }).success).toBe(false);
  });
});

describe('updateTicket', () => {
  /** Enough of a ticket row for `getTicket`'s mapping. */
  const row = (assignee: { id: string; name: string } | null) => ({
    id: 7,
    subject: 'Cannot log in',
    status: 'open',
    category: null,
    priority: null,
    studentName: 'Stu Dent',
    studentEmail: 'stu@example.com',
    createdAt: new Date('2026-11-20T09:00:00Z'),
    lastMessageAt: new Date('2026-11-21T10:30:00Z'),
    resolvedAt: null,
    updatedAt: new Date('2026-11-21T10:31:00Z'),
    assignee,
    _count: { messages: 0 },
    messages: [],
  });

  it('assigns an active user and returns the updated ticket', async () => {
    userFindUnique.mockResolvedValueOnce({ deletedAt: null });
    ticketUpdate.mockResolvedValueOnce({ id: 7 });
    findUnique.mockResolvedValueOnce(row({ id: 'u-1', name: 'Agent Smith' }));

    const ticket = await updateTicket(7, { assigneeId: 'u-1' });

    expect(userFindUnique.mock.lastCall?.[0].where).toEqual({ id: 'u-1' });
    expect(ticketUpdate.mock.lastCall?.[0]).toMatchObject({
      where: { id: 7 },
      data: { assigneeId: 'u-1' },
    });
    expect(ticket.assignee).toEqual({ id: 'u-1', name: 'Agent Smith' });
  });

  it('unassigns without looking up a user', async () => {
    userFindUnique.mockClear();
    ticketUpdate.mockResolvedValueOnce({ id: 7 });
    findUnique.mockResolvedValueOnce(row(null));

    const ticket = await updateTicket(7, { assigneeId: null });

    expect(userFindUnique).not.toHaveBeenCalled();
    expect(ticketUpdate.mock.lastCall?.[0].data).toEqual({ assigneeId: null });
    expect(ticket.assignee).toBeNull();
  });

  it.each([
    ['an unknown user', null],
    ['a deleted user', { deletedAt: new Date(), email: 'x@example.com' }],
    ['the AI agent', { deletedAt: null, email: 'ai-agent@ticket-system.invalid' }],
  ])('rejects %s with 400 and changes nothing', async (_name, user) => {
    ticketUpdate.mockClear();
    userFindUnique.mockResolvedValueOnce(user);

    const error = await updateTicket(7, { assigneeId: 'u-x' }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 400, message: 'Assignee not found' });
    expect(ticketUpdate).not.toHaveBeenCalled();
  });

  it('throws a 404 when the ticket does not exist', async () => {
    ticketUpdate.mockRejectedValueOnce(Object.assign(new Error('not found'), { code: 'P2025' }));

    const error = await updateTicket(99, { assigneeId: null }).catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 404, message: 'Ticket not found' });
  });

  it('rethrows other database errors', async () => {
    ticketUpdate.mockRejectedValueOnce(new Error('connection lost'));

    await expect(updateTicket(7, { assigneeId: null })).rejects.toThrow('connection lost');
  });
});

describe('updateTicket status and category', () => {
  const NOW = new Date('2026-11-27T12:00:00Z');
  const detailRow = {
    id: 7,
    subject: 'Cannot log in',
    status: 'resolved',
    category: 'refund_request',
    priority: null,
    studentName: 'Stu Dent',
    studentEmail: 'stu@example.com',
    createdAt: new Date('2026-11-20T09:00:00Z'),
    lastMessageAt: new Date('2026-11-21T10:30:00Z'),
    resolvedAt: NOW,
    updatedAt: NOW,
    assignee: null,
    _count: { messages: 0 },
    messages: [],
  };

  /** Runs `updateTicket` with the ticket currently in `currentStatus`; returns the update `data`. */
  async function patchStatus(currentStatus: string, input: Parameters<typeof updateTicket>[1]) {
    findUnique.mockReset();
    ticketUpdate.mockReset();
    lockStatus.mockReset();
    lockStatus.mockResolvedValueOnce([{ status: currentStatus }]);
    findUnique.mockResolvedValueOnce(detailRow); // getTicket
    ticketUpdate.mockResolvedValueOnce({ id: 7 });
    await updateTicket(7, input);
    const [strings, ...values] = lockStatus.mock.lastCall as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?').replace(/\s+/g, ' ').trim()).toBe(
      'SELECT "status" FROM "ticket" WHERE "id" = ? FOR UPDATE',
    );
    expect(values).toEqual([7]);
    return ticketUpdate.mock.lastCall?.[0].data as Record<string, unknown>;
  }

  it('sets resolvedAt when an open ticket becomes resolved', async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const data = await patchStatus('open', { status: TicketStatus.Resolved });
      expect(data).toEqual({ status: 'resolved', resolvedAt: NOW });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps resolvedAt when a resolved ticket is set to resolved again', async () => {
    expect(await patchStatus('resolved', { status: TicketStatus.Resolved })).toEqual({
      status: 'resolved',
    });
  });

  it('clears resolvedAt and the "resolved by AI" mark, and unassigns the AI agent, on reopen', async () => {
    ticketUpdateMany.mockReset();
    expect(await patchStatus('resolved', { status: TicketStatus.Open })).toEqual({
      status: 'open',
      resolvedAt: null,
    });
    expect(ticketUpdateMany.mock.calls).toEqual([
      [
        {
          where: {
            id: 7,
            aiResolution: 'resolved',
            assignee: { is: { email: 'ai-agent@ticket-system.invalid' } },
          },
          data: { assigneeId: null },
        },
      ],
      [{ where: { id: 7, aiResolution: 'resolved' }, data: { aiResolution: 'escalated' } }],
    ]);
  });

  it('keeps resolvedAt when a ticket is closed', async () => {
    expect(await patchStatus('resolved', { status: TicketStatus.Closed })).toEqual({
      status: 'closed',
    });
  });

  it('changes the category without locking the status or looking up a user', async () => {
    findUnique.mockReset();
    lockStatus.mockClear();
    userFindUnique.mockClear();
    ticketUpdate.mockResolvedValueOnce({ id: 7 });
    findUnique.mockResolvedValueOnce(detailRow);

    const ticket = await updateTicket(7, { category: Category.RefundRequest });

    expect(ticketUpdate.mock.lastCall?.[0].data).toEqual({ category: 'refund_request' });
    expect(lockStatus).not.toHaveBeenCalled();
    expect(userFindUnique).not.toHaveBeenCalled();
    expect(ticket.category).toBe(Category.RefundRequest);
  });

  it('changes the priority without locking the status or looking up a user', async () => {
    findUnique.mockReset();
    lockStatus.mockClear();
    userFindUnique.mockClear();
    ticketUpdate.mockResolvedValueOnce({ id: 7 });
    findUnique.mockResolvedValueOnce({ ...detailRow, priority: 'high' });

    const ticket = await updateTicket(7, { priority: Priority.High });

    expect(ticketUpdate.mock.lastCall?.[0].data).toEqual({ priority: 'high' });
    expect(lockStatus).not.toHaveBeenCalled();
    expect(userFindUnique).not.toHaveBeenCalled();
    expect(ticket.priority).toBe(Priority.High);
  });

  it('applies several fields in one update', async () => {
    userFindUnique.mockResolvedValueOnce({ deletedAt: null });
    const data = await patchStatus('open', {
      assigneeId: 'u-1',
      status: TicketStatus.Closed,
      category: Category.GeneralQuestion,
      priority: Priority.Low,
    });
    expect(data).toEqual({
      assigneeId: 'u-1',
      status: 'closed',
      category: 'general_question',
      priority: 'low',
    });
  });

  it('resolving together with other fields also starts the auto-close clock', async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      userFindUnique.mockResolvedValueOnce({ deletedAt: null });
      const data = await patchStatus('open', {
        assigneeId: 'u-1',
        status: TicketStatus.Resolved,
        category: Category.GeneralQuestion,
      });
      expect(data).toEqual({
        assigneeId: 'u-1',
        status: 'resolved',
        category: 'general_question',
        resolvedAt: NOW,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns 404 when the ticket is missing on the status read, without updating', async () => {
    ticketUpdate.mockReset();
    lockStatus.mockResolvedValueOnce([]);

    const error = await updateTicket(7, { status: TicketStatus.Closed }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 404, message: 'Ticket not found' });
    expect(ticketUpdate).not.toHaveBeenCalled();
  });
});

describe('updateTicketSchema', () => {
  it('accepts a user id or null', () => {
    expect(updateTicketSchema.parse({ assigneeId: 'u-1' })).toEqual({ assigneeId: 'u-1' });
    expect(updateTicketSchema.parse({ assigneeId: null })).toEqual({ assigneeId: null });
  });

  it('accepts each field alone or together', () => {
    expect(updateTicketSchema.parse({ status: 'resolved' })).toEqual({ status: 'resolved' });
    expect(updateTicketSchema.parse({ category: 'technical_question' })).toEqual({
      category: 'technical_question',
    });
    expect(updateTicketSchema.parse({ priority: 'medium' })).toEqual({ priority: 'medium' });
    const all = {
      assigneeId: null,
      status: 'closed',
      category: 'general_question',
      priority: 'high',
    };
    expect(updateTicketSchema.parse(all)).toEqual(all);
  });

  it.each([
    ['an empty body', {}],
    ['only undefined fields', { status: undefined }],
    ['a blank id', { assigneeId: '  ' }],
    ['a non-string id', { assigneeId: 5 }],
    ['an unknown key', { assigneeId: null, subject: 'Hacked' }],
    ['an unknown priority', { priority: 'urgent' }],
    ['a null priority', { priority: null }],
    ['an unknown status', { status: 'pending' }],
    ['an unknown category', { category: 'billing' }],
    ['a null status', { status: null }],
    ['a null category', { category: null }],
    ['an empty id', { assigneeId: '' }],
    ['a status in the wrong case', { status: 'Resolved' }],
    ['a priority in the wrong case', { priority: 'High' }],
    ['valid fields plus an unknown key', { status: 'open', priority: 'low', subject: 'Hacked' }],
  ])('rejects %s', (_name, body) => {
    expect(updateTicketSchema.safeParse(body).success).toBe(false);
  });
});
