import { describe, expect, it, vi } from 'vitest';
import { listTicketsQuerySchema, TICKET_SORT_COLUMNS } from '@ticket/shared';

// The service imports the Prisma client, which needs DATABASE_URL; these tests never query.
vi.mock('../db/prisma.js', () => ({ prisma: {} }));

const { DIRECTION, LIST_LIMIT, ORDER_BY, escapeLike, ticketIdsQuery, ticketWhereSql } =
  await import('./tickets.js');

const USER_ID = 'user-1';
/** Parses like the route does, so tests use real (defaulted) queries. */
const q = (input: Record<string, unknown> = {}) => listTicketsQuerySchema.parse(input);

/** The Postgres SQL text (`$1` placeholders) with whitespace collapsed. */
const sqlText = (sql: { text: string }) => sql.text.replace(/\s+/g, ' ').trim();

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
      'SELECT t."id" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" ' +
        'ORDER BY t."priority" DESC NULLS LAST, t."id" DESC LIMIT $1',
    );
    expect(query.values).toEqual([LIST_LIMIT]);
  });

  it('puts the filters between the join and the order, limit last', () => {
    const query = ticketIdsQuery(q({ status: 'open', q: 'login' }), USER_ID);

    expect(sqlText(query)).toBe(
      'SELECT t."id" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" ' +
        'WHERE t."status" = $1::"Status" AND (t."subject" ILIKE $2 OR t."studentName" ILIKE $3 OR t."studentEmail" ILIKE $4) ' +
        'ORDER BY t."lastMessageAt" DESC NULLS LAST, t."id" DESC LIMIT $5',
    );
    expect(query.values).toEqual(['open', '%login%', '%login%', '%login%', LIST_LIMIT]);
  });

  it('uses ASC for ascending order', () => {
    expect(sqlText(ticketIdsQuery(q({ sort: 'subject', order: 'asc' }), USER_ID))).toContain(
      'ORDER BY lower(t."subject") ASC NULLS LAST',
    );
  });
});

describe('ticketWhereSql', () => {
  it('is empty without filters', () => {
    expect(sqlText(ticketWhereSql(q(), USER_ID))).toBe('');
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
    expect(sqlText(where)).toBe(`WHERE ${condition}`);
    expect(where.values).toEqual(values);
  });

  it('searches subject, name and email with one escaped, bound pattern', () => {
    const where = ticketWhereSql(q({ q: '50%_off' }), USER_ID);
    expect(sqlText(where)).toBe(
      'WHERE (t."subject" ILIKE $1 OR t."studentName" ILIKE $2 OR t."studentEmail" ILIKE $3)',
    );
    expect(where.values).toEqual(Array(3).fill('%50\\%\\_off%'));
  });

  it('combines filters with AND', () => {
    const where = ticketWhereSql(
      q({ status: 'open', priority: 'none', category: 'general_question', assignee: 'me' }),
      USER_ID,
    );
    expect(sqlText(where)).toBe(
      'WHERE t."status" = $1::"Status" AND t."priority" IS NULL AND ' +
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
  it('defaults to the latest activity first', () => {
    expect(listTicketsQuerySchema.parse({})).toEqual({ sort: 'lastMessageAt', order: 'desc' });
  });

  it('accepts every sort column in both orders', () => {
    for (const sort of TICKET_SORT_COLUMNS) {
      expect(listTicketsQuerySchema.parse({ sort, order: 'asc' })).toEqual({ sort, order: 'asc' });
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
    { sort: 'bogus' },
    { sort: 'subject; DROP TABLE ticket' },
    { order: 'up' },
    { sort: ['subject', 'id'] },
    { order: ['asc'] },
  ])('rejects %o', (query) => {
    expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
  });
});
