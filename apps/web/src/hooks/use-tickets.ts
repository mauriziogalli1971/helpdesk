import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  CreateReplyInput,
  CreateReplyResponse,
  GetTicketResponse,
  ListTicketsQuery,
  ListTicketsResponse,
  PolishReplyResponse,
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
 * A mutation answered with the whole ticket: the response replaces the cached detail right
 * away; the lists refetch, since the change can move the ticket in or out of a filter or
 * change its order (last activity).
 */
function ticketSaved(queryClient: QueryClient, id: string, ticket: TicketDetail) {
  queryClient.setQueryData(ticketKey(id), ticket);
  return queryClient.invalidateQueries({
    queryKey: ticketsKey,
    // The detail was just set from the response; refetch only the lists.
    predicate: (query) => query.queryKey[1] !== 'detail',
  });
}

const jsonRequest = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Changes a ticket's assignee / status / category / priority. */
export function useUpdateTicket(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateTicketInput) =>
      apiFetch<UpdateTicketResponse>(
        `/tickets/${encodeURIComponent(id)}`,
        jsonRequest('PATCH', input),
      ).then((r) => r.ticket),
    onSuccess: (ticket: TicketDetail) => ticketSaved(queryClient, id, ticket),
  });
}

/** Emails a reply to the student (optionally resolving the ticket); answers with the ticket. */
export function useCreateReply(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateReplyInput) =>
      apiFetch<CreateReplyResponse>(
        `/tickets/${encodeURIComponent(id)}/replies`,
        jsonRequest('POST', input),
      ).then((r) => r.ticket),
    onSuccess: (ticket: TicketDetail) => ticketSaved(queryClient, id, ticket),
  });
}

/**
 * Rewrites a draft reply on ticket `id` with the AI (grammar, clarity, tone, greeting the
 * student and signing as the agent); stores and sends nothing.
 */
export function usePolishReply(id: string) {
  return useMutation({
    mutationFn: (body: string) =>
      apiFetch<PolishReplyResponse>(
        `/tickets/${encodeURIComponent(id)}/polish-reply`,
        jsonRequest('POST', { body }),
      ).then((r) => r.body),
  });
}
