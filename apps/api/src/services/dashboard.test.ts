import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('../db/prisma.js', () => ({ prisma: { $queryRaw: queryRaw } }));

import { ticketsPerDayQuerySchema } from '@ticket/shared';

const { getDashboardStats, getTicketsPerDay } = await import('./dashboard.js');

beforeEach(() => queryRaw.mockReset());

describe('getDashboardStats', () => {
  it('maps the counts, rounds the AI share to one decimal and the average to seconds', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 3, open: 1, resolvedByAi: 1, avgSeconds: 5400.6 }]);

    await expect(getDashboardStats()).resolves.toEqual({
      totalTickets: 3,
      openTickets: 1,
      resolvedByAi: 1,
      resolvedByAiPercent: 33.3,
      averageResolutionSeconds: 5401,
    });
  });

  it('computes everything in one fixed query over all tickets', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 0, open: 0, resolvedByAi: 0, avgSeconds: null }]);

    await getDashboardStats();

    const [strings, ...values] = queryRaw.mock.lastCall as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?').replace(/\s+/g, ' ').trim();
    expect(values).toEqual([]);
    expect(sql).toContain(`count(*) FILTER (WHERE "status" = 'open')`);
    expect(sql).toContain(`count(*) FILTER (WHERE "aiResolution" = 'resolved')`);
    expect(sql).toContain(`avg(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")))`);
    expect(sql).toMatch(/FROM "ticket"$/);
  });

  it('has no share or average without tickets', async () => {
    queryRaw.mockResolvedValueOnce([{ total: 0, open: 0, resolvedByAi: 0, avgSeconds: null }]);

    await expect(getDashboardStats()).resolves.toEqual({
      totalTickets: 0,
      openTickets: 0,
      resolvedByAi: 0,
      resolvedByAiPercent: null,
      averageResolutionSeconds: null,
    });
  });
});

describe('getTicketsPerDay', () => {
  it('counts tickets per day of the zone over the last 30 days, zero-filled, oldest first', async () => {
    const rows = [{ date: '2026-11-03', count: 0 }];
    queryRaw.mockResolvedValueOnce(rows);

    await expect(getTicketsPerDay('Europe/Rome')).resolves.toBe(rows);

    const [strings, ...values] = queryRaw.mock.lastCall as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?').replace(/\s+/g, ' ').trim();
    // The zone is always a bound parameter, never spliced.
    expect(values).toEqual(['Europe/Rome', 29, 'Europe/Rome', 'Europe/Rome']);
    expect(sql).toContain(
      `generate_series( (now() AT TIME ZONE ?)::date - ?::int, (now() AT TIME ZONE ?)::date, interval '1 day' )`,
    );
    expect(sql).toContain(
      `LEFT JOIN "ticket" t ON (t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ?)::date = d."day"`,
    );
    expect(sql).toMatch(/GROUP BY d."day" ORDER BY d."day"$/);
  });
});

describe('ticketsPerDayQuerySchema', () => {
  it('accepts an IANA zone and defaults to UTC', () => {
    expect(ticketsPerDayQuerySchema.parse({ tz: 'Europe/Rome' })).toEqual({ tz: 'Europe/Rome' });
    expect(ticketsPerDayQuerySchema.parse({})).toEqual({ tz: 'UTC' });
  });

  it.each([
    ['an unknown zone', { tz: 'Mars/Base' }],
    ['SQL in the zone', { tz: "UTC'; DROP TABLE ticket; --" }],
    ['a repeated zone', { tz: ['UTC', 'UTC'] }],
    ['an unknown key', { tz: 'UTC', days: '90' }],
  ])('rejects %s', (_name, query) => {
    expect(ticketsPerDayQuerySchema.safeParse(query).success).toBe(false);
  });
});
