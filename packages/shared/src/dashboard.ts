import { z } from 'zod';

/** All-time ticket metrics shown on the dashboard. */
export interface DashboardStats {
  totalTickets: number;
  /** Tickets with status open. */
  openTickets: number;
  /** Tickets the AI answered from the knowledge base and resolved (and nobody reopened). */
  resolvedByAi: number;
  /** `resolvedByAi` as a share of all tickets (0–100, one decimal); null without tickets. */
  resolvedByAiPercent: number | null;
  /** Mean time from creation to resolution over tickets with a resolution time; null if none. */
  averageResolutionSeconds: number | null;
}

export interface DashboardStatsResponse {
  stats: DashboardStats;
}

/** Days covered by the tickets-per-day chart (today included). */
export const TICKETS_PER_DAY_DAYS = 30;

/** Whether `zone` is an IANA time zone this runtime knows (e.g. `Europe/Rome`). */
function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Query of `GET /api/dashboard/tickets-per-day`: `tz` = the viewer's IANA time zone, which
 * decides where each day starts (default UTC). Unknown zones and keys → 400.
 */
export const ticketsPerDayQuerySchema = z
  .object({
    tz: z.string().max(64).refine(isTimeZone, 'Unknown time zone').default('UTC'),
  })
  .strict();
export type TicketsPerDayQuery = z.infer<typeof ticketsPerDayQuerySchema>;

/** New tickets on one calendar day (in the requested time zone). */
export interface TicketsPerDay {
  /** `YYYY-MM-DD`. */
  date: string;
  count: number;
}

export interface TicketsPerDayResponse {
  /** `TICKETS_PER_DAY_DAYS` entries, oldest first, ending today; days without tickets → 0. */
  days: TicketsPerDay[];
}
