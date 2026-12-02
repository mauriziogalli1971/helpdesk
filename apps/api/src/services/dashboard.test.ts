import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('../db/prisma.js', () => ({ prisma: { $queryRaw: queryRaw } }));

const { getDashboardStats } = await import('./dashboard.js');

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
