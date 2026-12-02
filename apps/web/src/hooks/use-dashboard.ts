import { useQuery } from '@tanstack/react-query';
import type { DashboardStatsResponse } from '@ticket/shared';
import { apiFetch } from '@/lib/api';

/** All-time ticket metrics; refetched whenever the dashboard opens. */
export function useDashboardStats() {
  return useQuery({
    queryKey: ['dashboard', 'stats'],
    queryFn: () => apiFetch<DashboardStatsResponse>('/dashboard/stats'),
    staleTime: 0,
  });
}
