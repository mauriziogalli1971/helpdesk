import { z } from 'zod';

import { DEFAULT_PAGE_SIZE, MAX_PAGE, PAGE_SIZES, type PageSize } from './pagination.js';
import { Category, Priority, TicketStatus } from './ticket-enums.js';
import type { TicketSummary } from './tickets.js';

export interface ListTicketsResponse {
  /** The requested page of matching tickets (empty past the last page). */
  tickets: TicketSummary[];
  /** Number of tickets matching the filters, across all pages. */
  total: number;
  page: number;
  pageSize: PageSize;
}

/** Columns `GET /api/tickets` can sort by (also the tickets table's column ids). */
export const TICKET_SORT_COLUMNS = [
  'id',
  'subject',
  'from',
  'status',
  'priority',
  'category',
  'assignee',
  'messageCount',
  'lastMessageAt',
] as const;

export type TicketSortColumn = (typeof TICKET_SORT_COLUMNS)[number];

export const SORT_ORDERS = ['asc', 'desc'] as const;

export type SortOrder = (typeof SORT_ORDERS)[number];

/** Filter value for tickets the AI hasn't classified yet (no priority / category). */
export const NOT_SET = 'none';

export const ASSIGNEE_FILTERS = ['me', 'unassigned'] as const;

export type AssigneeFilter = (typeof ASSIGNEE_FILTERS)[number];

/** Longest accepted search text (`q`). */
export const MAX_TICKET_SEARCH_LENGTH = 200;

/**
 * Query string of `GET /api/tickets`. Defaults to the most recent activity first.
 * Text sorts ignore case; tickets without a priority/category/assignee always come last.
 * Filters are optional (absent = all) and combine with AND; `q` searches subject,
 * student name and student email (case-insensitive substring; blank = no search).
 * `page` (1-based) and `pageSize` paginate; a page past the end returns no tickets.
 */
export const listTicketsQuerySchema = z.object({
  sort: z.enum(TICKET_SORT_COLUMNS).default('lastMessageAt'),
  order: z.enum(SORT_ORDERS).default('desc'),
  status: z.enum(TicketStatus).optional(),
  priority: z.union([z.enum(Priority), z.literal(NOT_SET)]).optional(),
  category: z.union([z.enum(Category), z.literal(NOT_SET)]).optional(),
  assignee: z.enum(ASSIGNEE_FILTERS).optional(),
  q: z
    .string()
    .trim()
    .max(MAX_TICKET_SEARCH_LENGTH)
    .transform((v) => v || undefined)
    .optional(),
  // Query-string values are strings, so these coerce ('' → 0 and fails min(1)).
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  pageSize: z.coerce.number().pipe(z.literal(PAGE_SIZES)).default(DEFAULT_PAGE_SIZE),
});

export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;

/** The filter fields of `ListTicketsQuery` (everything except the sort). */
export const TICKET_FILTER_KEYS = ['status', 'priority', 'category', 'assignee', 'q'] as const;

export type TicketFilterKey = (typeof TICKET_FILTER_KEYS)[number];

export const DEFAULT_TICKETS_QUERY: ListTicketsQuery = listTicketsQuerySchema.parse({});
