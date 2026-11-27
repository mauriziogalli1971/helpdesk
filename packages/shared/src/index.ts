import { z } from 'zod';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  uptime: number;
  timestamp: string;
}

export const API_PREFIX = '/api';

// Values must match the Prisma `Role` enum in apps/api/prisma/schema.prisma.
export enum Role {
  Admin = 'admin',
  Agent = 'agent',
}

export const ROLES = Object.values(Role);

/** A user as listed in the admin user management page. */
export interface UserSummary {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** ISO 8601 timestamp. */
  createdAt: string;
  /** ISO 8601 timestamp of the last change. */
  updatedAt: string;
  /** ISO 8601 timestamp of the soft delete; null while the user is active. */
  deletedAt: string | null;
}

export interface ListUsersResponse {
  users: UserSummary[];
}

export const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean(),
});

export type LoginInput = z.infer<typeof loginSchema>;

// Field rules shared by the create and update user forms. Password lengths match Better Auth's limits.
const nameField = z
  .string()
  .trim()
  .min(3, 'Name must be at least 3 characters')
  .max(100, 'Name is too long');
const emailField = z.email('Enter a valid email address');
const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

/** Body of `POST /api/users` (admin creates a user). */
export const createUserSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export interface CreateUserResponse {
  user: UserSummary;
}

/**
 * Body of `PATCH /api/users/:id` (admin edits a user). `password` is optional;
 * an empty string also means "keep the current password" (blank form field).
 */
export const updateUserSchema = z.object({
  name: nameField,
  email: emailField,
  role: z.enum(Role),
  password: z.union([z.literal(''), passwordField]).optional(),
});

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export interface UpdateUserResponse {
  user: UserSummary;
}

/** Response of `DELETE /api/users/:id` (soft delete). */
export interface DeleteUserResponse {
  user: UserSummary;
}

// Ticket enums: values must match the Prisma enums in apps/api/prisma/schema.prisma.
export enum Category {
  GeneralQuestion = 'general_question',
  TechnicalQuestion = 'technical_question',
  RefundRequest = 'refund_request',
}

export const CATEGORIES = Object.values(Category);

export enum TicketStatus {
  Open = 'open',
  Resolved = 'resolved',
  Closed = 'closed',
}

export const TICKET_STATUSES = Object.values(TicketStatus);

export enum Priority {
  Low = 'low',
  Medium = 'medium',
  High = 'high',
}

export const PRIORITIES = Object.values(Priority);

/** A ticket as shown in the ticket list. */
export interface TicketSummary {
  id: number;
  subject: string;
  status: TicketStatus;
  /** Null until the AI classifies the ticket. */
  category: Category | null;
  /** Null until the AI classifies the ticket. */
  priority: Priority | null;
  studentName: string;
  studentEmail: string;
  assignee: { id: string; name: string } | null;
  messageCount: number;
  /** ISO 8601 timestamp. */
  createdAt: string;
  /** ISO 8601 timestamp of the latest message. */
  lastMessageAt: string;
}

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

/** Rows-per-page choices for the tickets list. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;

export type PageSize = (typeof PAGE_SIZES)[number];

export const DEFAULT_PAGE_SIZE: PageSize = 25;

/** Highest accepted `page` (keeps OFFSET bounded). */
export const MAX_PAGE = 10_000;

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

/** Path params of `GET /api/tickets/:id` (Postgres `int`; anything else → 400). */
export const ticketIdParamSchema = z.object({
  id: z.coerce.number().int().min(1).max(2_147_483_647),
});

// Values must match the Prisma `MessageDirection` enum.
export enum MessageDirection {
  /** From the student (email intake). */
  Inbound = 'inbound',
  /** From an agent (reply). */
  Outbound = 'outbound',
}

/** One message of a ticket's thread. */
export interface TicketMessage {
  id: string;
  direction: MessageDirection;
  fromName: string;
  fromEmail: string;
  /** Cleaned text (quoted reply text removed). */
  body: string;
  /** ISO 8601 timestamp. */
  sentAt: string;
}

/** A ticket with its thread, as shown on the ticket detail page. */
export interface TicketDetail extends TicketSummary {
  /** ISO 8601 timestamp; null unless the ticket was resolved. */
  resolvedAt: string | null;
  /** ISO 8601 timestamp. */
  updatedAt: string;
  /** Oldest first. */
  messages: TicketMessage[];
}

export interface GetTicketResponse {
  ticket: TicketDetail;
}

/**
 * Body of `PATCH /api/tickets/:id`: any non-empty subset of the fields; only the fields
 * present change. `assigneeId: null` unassigns; the assignee must be an active (not deleted)
 * user — agent or admin. `category` and `priority` can't be cleared (`null` = not classified
 * by the AI yet).
 * Unknown keys or an empty body → 400.
 */
export const updateTicketSchema = z
  .object({
    assigneeId: z.string().trim().min(1).max(255).nullable().optional(),
    status: z.enum(TicketStatus).optional(),
    category: z.enum(Category).optional(),
    priority: z.enum(Priority).optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Nothing to update',
  });

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

export interface UpdateTicketResponse {
  ticket: TicketDetail;
}

/** Longest reply an agent can send (characters, after trimming). */
export const MAX_REPLY_LENGTH = 20_000;

/**
 * Body of `POST /api/tickets/:id/replies`: the reply text (emailed to the student as plain
 * text) and, with `resolve: true`, also marks the ticket resolved. Unknown keys → 400.
 */
export const createReplySchema = z
  .object({
    body: z
      .string()
      .trim()
      .min(1, 'Write a reply first')
      .max(
        MAX_REPLY_LENGTH,
        `Keep the reply under ${MAX_REPLY_LENGTH.toLocaleString('en')} characters`,
      ),
    resolve: z.boolean().optional(),
  })
  .strict();

export type CreateReplyInput = z.infer<typeof createReplySchema>;

export interface CreateReplyResponse {
  ticket: TicketDetail;
}

/** A user a ticket can be assigned to (`GET /api/assignees`: active agents and admins). */
export interface Assignee {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface ListAssigneesResponse {
  /** Sorted by name, case-insensitively. */
  assignees: Assignee[];
}

/** Response of `POST /api/webhooks/postmark` (always 200, so Postmark doesn't retry). */
export type InboundWebhookResponse =
  | { result: 'created' | 'appended'; ticketId: number }
  | { result: 'duplicate'; ticketId: number | null }
  | { result: 'ignored'; reason: 'auto-reply' };
