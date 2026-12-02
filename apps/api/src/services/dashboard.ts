import type { DashboardStats } from '@ticket/shared';
import { prisma } from '../db/prisma.js';

interface StatsRow {
  total: number;
  open: number;
  resolvedByAi: number;
  avgSeconds: number | null;
}

/**
 * All-time dashboard metrics in one query. Resolution time = `resolvedAt − createdAt`, over
 * tickets that have a `resolvedAt` (resolved, or closed after being resolved).
 */
export async function getDashboardStats(): Promise<DashboardStats> {
  const [row] = await prisma.$queryRaw<StatsRow[]>`
    SELECT
      count(*)::int AS "total",
      count(*) FILTER (WHERE "status" = 'open')::int AS "open",
      count(*) FILTER (WHERE "aiResolution" = 'resolved')::int AS "resolvedByAi",
      avg(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")))::float8 AS "avgSeconds"
    FROM "ticket"`;
  const total = row?.total ?? 0;
  const resolvedByAi = row?.resolvedByAi ?? 0;
  return {
    totalTickets: total,
    openTickets: row?.open ?? 0,
    resolvedByAi,
    resolvedByAiPercent: total > 0 ? Math.round((resolvedByAi / total) * 1000) / 10 : null,
    averageResolutionSeconds: row?.avgSeconds == null ? null : Math.round(row.avgSeconds),
  };
}
