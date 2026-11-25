import type { SortingState } from '@tanstack/react-table';
import {
  DEFAULT_TICKETS_QUERY,
  listTicketsQuerySchema,
  TICKET_SORT_COLUMNS,
  type ListTicketsQuery,
  type TicketSortColumn,
} from '@ticket/shared';

const isSortColumn = (value: string): value is TicketSortColumn =>
  (TICKET_SORT_COLUMNS as readonly string[]).includes(value);

/**
 * `?sort=<column>&order=asc|desc` → the API query, using the same schema the API
 * validates with (missing `order` → desc). Anything invalid → the default sort.
 */
export function parseTicketSort(params: URLSearchParams): ListTicketsQuery {
  const parsed = listTicketsQuerySchema.safeParse({
    sort: params.get('sort') ?? undefined,
    order: params.get('order') ?? undefined,
  });
  return parsed.success ? parsed.data : DEFAULT_TICKETS_QUERY;
}

export const toSortingState = ({ sort, order }: ListTicketsQuery): SortingState => [
  { id: sort, desc: order === 'desc' },
];

/** TanStack sorting state → API query; empty or unknown → the default. */
export function fromSortingState(sorting: SortingState): ListTicketsQuery {
  const [first] = sorting;
  if (!first || !isSortColumn(first.id)) return DEFAULT_TICKETS_QUERY;
  return { sort: first.id, order: first.desc ? 'desc' : 'asc' };
}

/**
 * Returns a copy of `params` with `query` applied. The default sort removes
 * `sort` / `order` so the plain `/tickets` URL stays clean; other params are kept.
 */
export function writeTicketSort(params: URLSearchParams, query: ListTicketsQuery): URLSearchParams {
  const next = new URLSearchParams(params);
  if (query.sort === DEFAULT_TICKETS_QUERY.sort && query.order === DEFAULT_TICKETS_QUERY.order) {
    next.delete('sort');
    next.delete('order');
  } else {
    next.set('sort', query.sort);
    next.set('order', query.order);
  }
  return next;
}
