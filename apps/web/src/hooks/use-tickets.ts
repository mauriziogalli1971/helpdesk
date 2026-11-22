import { useQuery } from '@tanstack/react-query';
import type { ListTicketsResponse } from '@ticket/shared';
import { apiFetch } from '@/lib/api';

const ticketsKey = ['tickets'] as const;

/** Latest 100 tickets, most recent activity first (filters/pagination: task 5.2). */
export function useTickets() {
  return useQuery({
    queryKey: ticketsKey,
    queryFn: () => apiFetch<ListTicketsResponse>('/tickets'),
  });
}
