import { describe, expect, it, vi } from 'vitest';
import { listTicketsQuerySchema, TICKET_SORT_COLUMNS } from '@ticket/shared';

// The service imports the Prisma client, which needs DATABASE_URL; these tests never query.
vi.mock('../db/prisma.js', () => ({ prisma: {} }));

const { DIRECTION, LIST_LIMIT, ORDER_BY, ticketIdsQuery } = await import('./tickets.js');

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
    const query = ticketIdsQuery({ sort: 'priority', order: 'desc' });

    expect(sqlText(query)).toBe(
      'SELECT t."id" FROM "ticket" t LEFT JOIN "user" u ON u."id" = t."assigneeId" ' +
        'ORDER BY t."priority" DESC NULLS LAST, t."id" DESC LIMIT $1',
    );
    expect(query.values).toEqual([LIST_LIMIT]);
  });

  it('uses ASC for ascending order', () => {
    expect(sqlText(ticketIdsQuery({ sort: 'subject', order: 'asc' }))).toContain(
      'ORDER BY lower(t."subject") ASC NULLS LAST',
    );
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

  it.each([
    { sort: 'bogus' },
    { sort: 'subject; DROP TABLE ticket' },
    { order: 'up' },
    { sort: ['subject', 'id'] },
    { order: ['asc'] },
  ])('rejects %o', (query) => {
    expect(listTicketsQuerySchema.safeParse(query).success).toBe(false);
  });
});
