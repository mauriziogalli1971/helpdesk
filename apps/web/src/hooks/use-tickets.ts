import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ListTicketsQuery, ListTicketsResponse } from '@ticket/shared';
import { apiFetch } from '@/lib/api';
import { toRequestParams } from '@/lib/tickets-query';

const ticketsKey = ['tickets'] as const;

/**
 * Up to 100 tickets, filtered and sorted by the server (pagination: task 5.8). While a
 * new sort or filter loads, the previous rows stay visible (`isPlaceholderData`).
 */
export function useTickets(query: ListTicketsQuery) {
  return useQuery({
    queryKey: [...ticketsKey, query],
    queryFn: () => apiFetch<ListTicketsResponse>(`/tickets?${toRequestParams(query)}`),
    placeholderData: keepPreviousData,
  });
}
