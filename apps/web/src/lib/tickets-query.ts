import type { SortingState } from '@tanstack/react-table';
import {
  DEFAULT_TICKETS_QUERY,
  listTicketsQuerySchema,
  TICKET_FILTER_KEYS,
  TICKET_SORT_COLUMNS,
  type ListTicketsQuery,
  type TicketSortColumn,
} from '@ticket/shared';

/** Every key of the tickets query, as used in both the page URL and the API request. */
const QUERY_KEYS = ['sort', 'order', ...TICKET_FILTER_KEYS, 'page', 'pageSize'] as const;

const isSortColumn = (value: string): value is TicketSortColumn =>
  (TICKET_SORT_COLUMNS as readonly string[]).includes(value);

/**
 * URL search params → the tickets query, with the schema the API validates with.
 * Each field is parsed on its own, so one bad value (e.g. `status=bogus`) falls back to
 * its default (sort: latest activity first; filters: all; page 1 of 25) without discarding the rest.
 */
export function parseTicketsQuery(params: URLSearchParams): ListTicketsQuery {
  const query: Record<string, unknown> = {};
  for (const key of QUERY_KEYS) {
    const parsed = listTicketsQuerySchema.shape[key].safeParse(params.get(key) ?? undefined);
    query[key] = parsed.success ? parsed.data : DEFAULT_TICKETS_QUERY[key];
  }
  // Every field went through its own schema, so the object matches the inferred type.
  return query as ListTicketsQuery;
}

/**
 * Returns a copy of `params` with `query` applied. Defaults and empty filters are removed,
 * so the plain `/tickets` URL stays clean; unrelated params are kept.
 */
export function writeTicketsQuery(
  params: URLSearchParams,
  query: ListTicketsQuery,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of QUERY_KEYS) {
    const value = query[key];
    if (value === undefined || value === '' || value === DEFAULT_TICKETS_QUERY[key]) {
      next.delete(key);
    } else {
      next.set(key, String(value));
    }
  }
  // Sort and order travel together: a non-default order keeps the sort param too.
  if (next.has('order') && !next.has('sort')) next.set('sort', query.sort);
  if (next.has('sort') && !next.has('order')) next.set('order', query.order);
  return next;
}

/** The API request's query string: every defined field (sort, order and paging always). */
export function toRequestParams(query: ListTicketsQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  return params;
}

/** Whether any filter or search is applied (sort and paging don't count). */
export const hasActiveFilters = (query: ListTicketsQuery) =>
  TICKET_FILTER_KEYS.some((key) => query[key] !== undefined);

/** The query with every filter and the search removed, back on page 1; sort and page size stay. */
export const clearFilters = ({ sort, order, pageSize }: ListTicketsQuery): ListTicketsQuery => ({
  sort,
  order,
  page: 1,
  pageSize,
});

export const toSortingState = ({ sort, order }: ListTicketsQuery): SortingState => [
  { id: sort, desc: order === 'desc' },
];

/** TanStack sorting state → the sort part of the query; empty or unknown → the default. */
export function fromSortingState(sorting: SortingState): Pick<ListTicketsQuery, 'sort' | 'order'> {
  const [first] = sorting;
  if (!first || !isSortColumn(first.id)) {
    return { sort: DEFAULT_TICKETS_QUERY.sort, order: DEFAULT_TICKETS_QUERY.order };
  }
  return { sort: first.id, order: first.desc ? 'desc' : 'asc' };
}
