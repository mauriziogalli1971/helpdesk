import { useQuery } from '@tanstack/react-query';
import type { DashboardStatsResponse, TicketsPerDayResponse } from '@ticket/shared';
import { apiFetch } from '@/lib/api';

/** All-time ticket metrics; refetched whenever the dashboard opens. */
export function useDashboardStats() {
  return useQuery({
    queryKey: ['dashboard', 'stats'],
    queryFn: () => apiFetch<DashboardStatsResponse>('/dashboard/stats'),
    staleTime: 0,
  });
}

/** New tickets per day (last 30 days), split into days in the browser's time zone. */
export function useTicketsPerDay() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useQuery({
    queryKey: ['dashboard', 'tickets-per-day', tz],
    queryFn: () =>
      apiFetch<TicketsPerDayResponse>(
        `/dashboard/tickets-per-day?${new URLSearchParams({ tz }).toString()}`,
      ),
    staleTime: 0,
  });
}
