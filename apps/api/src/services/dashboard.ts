import { TICKETS_PER_DAY_DAYS, type DashboardStats, type TicketsPerDay } from '@ticket/shared';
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

/**
 * New tickets per calendar day in time zone `tz` (validated by the caller), for the last
 * `TICKETS_PER_DAY_DAYS` days ending today, oldest first; days without tickets count 0.
 * `createdAt` is stored as a UTC `timestamp`, hence `AT TIME ZONE 'UTC'` before converting.
 */
export async function getTicketsPerDay(tz: string): Promise<TicketsPerDay[]> {
  return prisma.$queryRaw<TicketsPerDay[]>`
    WITH "days" AS (
      SELECT generate_series(
        (now() AT TIME ZONE ${tz})::date - ${TICKETS_PER_DAY_DAYS - 1}::int,
        (now() AT TIME ZONE ${tz})::date,
        interval '1 day'
      )::date AS "day"
    )
    SELECT to_char(d."day", 'YYYY-MM-DD') AS "date", count(t."id")::int AS "count"
    FROM "days" d
    LEFT JOIN "ticket" t
      ON (t."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date = d."day"
    GROUP BY d."day"
    ORDER BY d."day"`;
}
