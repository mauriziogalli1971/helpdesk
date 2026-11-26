import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  GetTicketResponse,
  ListTicketsQuery,
  ListTicketsResponse,
  TicketDetail,
  UpdateTicketInput,
  UpdateTicketResponse,
} from '@ticket/shared';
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

/**
 * One ticket with its message thread. Keyed under `tickets`, so invalidating the list also
 * refreshes open detail pages.
 */
const ticketKey = (id: string) => [...ticketsKey, 'detail', id] as const;

export function useTicket(id: string) {
  return useQuery({
    queryKey: ticketKey(id),
    queryFn: () =>
      apiFetch<GetTicketResponse>(`/tickets/${encodeURIComponent(id)}`).then((r) => r.ticket),
  });
}

/**
 * Changes a ticket (for now: its assignee). The response replaces the cached detail right
 * away; the lists refetch, since the change can move the ticket in or out of a filter.
 */
export function useUpdateTicket(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateTicketInput) =>
      apiFetch<UpdateTicketResponse>(`/tickets/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }).then((r) => r.ticket),
    onSuccess: (ticket: TicketDetail) => {
      queryClient.setQueryData(ticketKey(id), ticket);
      return queryClient.invalidateQueries({
        queryKey: ticketsKey,
        // The detail was just set from the response; refetch only the lists.
        predicate: (query) => query.queryKey[1] !== 'detail',
      });
    },
  });
}
