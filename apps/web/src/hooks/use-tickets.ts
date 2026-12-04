import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  ConversationSummaryResponse,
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
import { TicketStatus } from '@ticket/shared';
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

/** Open tickets assigned to the signed-in user (the sidebar count). */
export const MY_OPEN_TICKETS_QUERY: ListTicketsQuery = {
  sort: 'lastMessageAt',
  order: 'desc',
  status: TicketStatus.Open,
  assignee: 'me',
  page: 1,
  pageSize: 10,
};

/**
 * How many open tickets are assigned to me. Shares the list's cache keys, so any ticket change
 * (which invalidates `['tickets']`) refreshes it.
 */
export function useMyOpenTicketCount() {
  const { data } = useTickets(MY_OPEN_TICKETS_QUERY);
  return data?.total;
}

/** Open tickets whose last activity is oldest (the dashboard's "Oldest open tickets"). */
export const OLDEST_OPEN_TICKETS_QUERY: ListTicketsQuery = {
  sort: 'lastMessageAt',
  order: 'asc',
  status: TicketStatus.Open,
  page: 1,
  pageSize: 10,
};

export function useOldestOpenTickets() {
  return useTickets(OLDEST_OPEN_TICKETS_QUERY);
}

/**
 * One ticket with its message thread. Keyed under `tickets`, so invalidating the list also
 * refreshes open detail pages.
 */
const ticketKey = (id: string) => [...ticketsKey, 'detail', id] as const;

/** How often a ticket waiting for its AI classification is refetched. */
export const CLASSIFICATION_POLL_MS = 3_000;
/** How long after a ticket's last message we keep waiting for its classification. */
export const CLASSIFICATION_WAIT_MS = 2 * 60_000;

/**
 * Whether the ticket may still get its AI classification soon: category or priority is empty
 * and a message arrived recently (each inbound email queues a background classification job).
 */
export function awaitsClassification(ticket: TicketDetail, now = Date.now()): boolean {
  return (
    (ticket.category === null || ticket.priority === null) &&
    now - new Date(ticket.lastMessageAt).getTime() < CLASSIFICATION_WAIT_MS
  );
}

export function useTicket(id: string) {
  return useQuery({
    queryKey: ticketKey(id),
    queryFn: () =>
      apiFetch<GetTicketResponse>(`/tickets/${encodeURIComponent(id)}`).then((r) => r.ticket),
    // The AI classifies new tickets in the background: poll until the result is in.
    refetchInterval: (query) =>
      query.state.data && awaitsClassification(query.state.data) ? CLASSIFICATION_POLL_MS : false,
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

/**
 * An AI summary of ticket `id`'s conversation, generated by the server on every request.
 * Fetched fresh each time the detail page mounts (`gcTime: 0` drops it on leave) and on
 * `refetch()` ("Regenerate"); never on window focus or by ticket invalidations (own key),
 * and not retried — each call costs money and the server already retries once.
 */
export function useConversationSummary(id: string) {
  return useQuery({
    queryKey: ['ticket-summary', id],
    queryFn: () =>
      apiFetch<ConversationSummaryResponse>(`/tickets/${encodeURIComponent(id)}/summary`).then(
        (r) => r.summary,
      ),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
