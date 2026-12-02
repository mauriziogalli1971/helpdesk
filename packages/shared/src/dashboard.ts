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
