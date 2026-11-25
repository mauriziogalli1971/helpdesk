import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ListTicketsQuery, ListTicketsResponse } from '@ticket/shared';
import { apiFetch } from '@/lib/api';

const ticketsKey = ['tickets'] as const;

/**
 * Up to 100 tickets, sorted by the server (filters/pagination: task 5.2). While a new
 * sort loads, the previous rows stay visible (`isPlaceholderData`).
 */
export function useTickets(query: ListTicketsQuery) {
  return useQuery({
    queryKey: [...ticketsKey, query],
    queryFn: () =>
      apiFetch<ListTicketsResponse>(
        `/tickets?${new URLSearchParams({ sort: query.sort, order: query.order })}`,
      ),
    placeholderData: keepPreviousData,
  });
}
