# AI Ticket System

Portfolio project. Read these before starting work:

- `project-scope.md` — requirements
- `tech-stack.md` — stack and architecture decisions
- `implementation-plan.md` — phased task list; tick `[x]` tasks when done

## Up-to-date documentation (required)

Always fetch current docs with the **Context7 MCP** before writing or changing code that uses a library, framework, SDK, API or CLI — even well-known ones. Do not rely on training data.

1. `resolve-library-id` with the library name and what you need.
2. Pick the official source; prefer a version-specific ID matching the installed version (check `package.json` / `npm ls <pkg>`).
3. `query-docs` — one concept per query; make several calls for several topics.
4. Follow the fetched docs; if they conflict with existing code, fix the code or flag it.

Applies to: React, React Router, Vite, Tailwind CSS, Express, Better Auth, Prisma, pgvector, pg-boss, Zod, TanStack Query/Table, React Hook Form, Claude API, Voyage AI, Postmark, Google Docs API, Vitest, Playwright, Docker.

Before adding a dependency, check its latest version and peer/engine requirements with `npm view <pkg> version peerDependencies engines`.

## Version constraints

- Node **22.14** locally → React Router pinned to **7.x** (v8 needs Node ≥ 22.22).
- TypeScript pinned to **~6.0** (typescript-eslint supports < 6.1).
- jsdom pinned to **~29.1** in `apps/web` (jsdom 30+ needs Node ≥ 22.22.2).
- Prisma pinned to **7.10.x** (npm `latest` is an 8.0 RC). Prisma 7: `prisma.config.ts` holds the DB URL, `prisma-client` generator outputs to `apps/api/src/generated/prisma` (gitignored), `PrismaPg` driver adapter required.

## Database

- Local PostgreSQL 18 (EnterpriseDB installer, `/Library/PostgreSQL/18`), database `helpdesk`; connection in `apps/api/.env` (`DATABASE_URL`).
- pgvector is **not** installed locally yet — needed before task 2.8.
- Prisma scripts (in `apps/api`): `db:generate`, `db:migrate`, `db:deploy`, `db:studio`, `db:seed` (creates the admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, plus an agent if `SEED_AGENT_EMAIL` / `SEED_AGENT_PASSWORD` are set).

## Repo layout

npm workspaces: `apps/web` (React + Vite), `apps/api` (Express), `packages/shared` (shared types/Zod schemas, built to `dist`).

## Authentication (Better Auth)

- **Server** `apps/api/src/auth.ts`: Prisma adapter, email/password only, **sign-up disabled** (users are created by an admin / the seed). Database sessions — no JWTs, no cookie cache. Env: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`; `trustedOrigins` = `WEB_ORIGIN`.
- **Mounting** (`app.ts`): `app.all('/api/auth/*splat', toNodeHandler(auth))` must stay **before** `express.json()` (Better Auth parses its own body).
- **Protecting API routes**: `requireAuth` middleware (`middleware/require-auth.ts`) → 401 `HttpError` if no session; session is on `res.locals.auth` (`AuthSession` type: `.user`, `.session`).
- **Roles**: `Role` enum (`admin` | `agent`) and `ROLES` in `@ticket/shared`; must match the Prisma `Role` enum. `user.role` is a Better Auth `additionalField` with `input: false` (clients can never set it), default `agent`.
- **Soft delete**: `user.deletedAt` (nullable, a Better Auth `additionalField` with `input: false`, so it's on `session.user`; null = active). `DELETE /api/users/:id` sets it via `softDeleteUser` (`services/users.ts`) and revokes the user's sessions. Deleted users can't sign in: `databaseHooks.session.create.before` in `auth.ts` throws `APIError('UNAUTHORIZED', 'Invalid email or password')` — same message as a wrong password; `requireAuth` also returns 401 for them. Rows are never removed and the email stays taken (409 on create). Admins can't be deleted.
- **Schema regeneration**: after changing auth config/plugins run `npx auth@latest generate --config src/auth.ts --output prisma/schema.prisma`, then `db:migrate`. The generator emits `role` as `String` — **re-apply the hand edit** `role Role @default(agent)` before migrating.
- **Seed** (`prisma/seed.ts`): creates the admin (and the optional `SEED_AGENT_*` agent) via `upsertUser` → `auth.$context.internalAdapter` (not the disabled sign-up endpoint) so the password hash matches sign-in. Idempotent (existing users keep their password, role is re-applied). User creation (seed and `POST /api/users`) goes through `createCredentialUser` in `apps/api/src/services/users.ts` (hashes with `ctx.password.hash`, `internalAdapter.createUser` + `linkAccount`, rolls back the user if linking fails). Admins create agents from the Users page (`UserDialog`, create mode); for scripts, call the service from inside `apps/api` (run with `npx tsx`; scripts outside the package can't resolve its deps).
- **Local test users** (dev DB only): admin `admin@example.com` and agent `agent@example.com` (role `agent`), both password `password123`.
- **Web client** `apps/web/src/lib/auth-client.ts`: `createAuthClient` with no baseURL (same origin, Vite proxies `/api`) + `inferAdditionalFields` for `role`; exports `useSession`, `signIn`, `signOut`.
- **Web routing**: protected routes are children of `RequireAuth` in `router.tsx` (redirects to `/login`); `LoginPage` redirects to `/` when already signed in. Login form uses `loginSchema` from `@ticket/shared` (`email`, `password`, `rememberMe`); "Remember me" defaults to **unchecked** (session cookie unless ticked). The sidebar title links to `/`.
- **Role guards**: web — nest routes under `RequireAdmin` / `RequireRole` (`components/RequireRole.tsx`, redirects to `/`), nav items have `adminOnly`; API — `requireRole(Role.Admin)` (`middleware/require-role.ts`, 403) after `requireAuth`. `/users` is admin-only.
- **Rate limiting**: Better Auth's built-in limiter, `rateLimit.enabled: isProduction` (off in development/test). Defaults: 100 req / 10 s per IP+path, `/sign-in/*` 3 / 10 s; in-memory store. Client IP resolution (`advanced.ipAddress`) still to configure for the host's proxy.
- **Origin/CSRF checks**: `advanced.disableOriginCheck` / `disableCSRFCheck` are set to `false` explicitly — Better Auth disables both by default under `NODE_ENV=test`, which the E2E API uses.
- Not yet implemented: a separate `active` (deactivation) flag — deleted users are already rejected. Known gaps: `RequireAuth` doesn't keep the intended URL, so a deep link goes `/login` → `/` after sign-in; our own Express routes (e.g. `POST /api/users`) have no Origin/CSRF check — only Better Auth's endpoints do — so state-changing routes rely on the cookie's SameSite + the JSON content type forcing a CORS preflight.

## Tickets & email intake

- **Models** (`schema.prisma`): `Ticket` (Int autoincrement `id` → the `[#id]` subject token; `status` `open|resolved|closed` default open; `category` / `priority` nullable until the AI runs; `studentEmail` lowercased + `studentName`; optional `assignee` → `User` (SetNull); `lastMessageAt`, `resolvedAt`) and `Message` (`direction` inbound/outbound, `body` = cleaned text, `textBody` = raw, `providerMessageId` = Postmark `MessageID` **unique**, `emailMessageId` = RFC Message-ID without `<>` **unique**, `sentAt`). Enums are mirrored in `@ticket/shared` (`Category`, `TicketStatus`, `Priority`; Prisma's ticket enum is named `Status`). After schema changes run `db:migrate` **and** `db:generate` (Prisma 7's `migrate dev` doesn't regenerate the client).
- **Webhook** `POST /api/webhooks/postmark` (`routes/webhooks.ts`): HTTP Basic auth (`requireBasicAuth`, `middleware/require-basic-auth.ts`, constant-time; env `POSTMARK_WEBHOOK_USER` / `POSTMARK_WEBHOOK_PASSWORD` ≥ 16 chars, required) runs **before** body parsing; its own `express.json({ limit: '10mb' })` (payloads embed base64 attachments) — the router is mounted in `app.ts` **before** the global 1 MB `express.json()`. `express-rate-limit` 300/min, production only. Payload schema `email/postmark-inbound.ts` (`.loose()`, null-tolerant); pure parsing helpers in `email/parse-inbound.ts` (unit-tested).
- **Intake rules** (`services/inbound-email.ts` → `ingestInboundEmail`): auto-replies (`Auto-Submitted` ≠ no, `X-Autoreply`, `X-Autorespond`, `Precedence` bulk/junk/list/auto_reply) → `ignored`; same Postmark `MessageID` → `duplicate`; same RFC `Message-ID` **from the same sender** → `duplicate` (from another sender: stored without the id) — also `duplicate` on a P2002 race; thread match = stored `emailMessageId` in `In-Reply-To`/`References`, else the `[#id]` subject token — **only if the sender equals the ticket's `studentEmail`**; matched open/resolved ticket → `appended` (status unchanged, `lastMessageAt` bumped); no match or closed ticket → `created`. Reply bodies use `StrippedTextReply`, else our quote stripper. Always 200 with `{ result, ticketId }` (Postmark retries non-200s); 401 bad credentials, 400 invalid payload. Attachments are ignored for now. Never log email content. **Hostile input**: anyone can email the support address, so the payload schema **truncates** (never rejects) oversized fields (`INBOUND_LIMITS`: name 200, subject 1k, bodies 200k, 500 headers × 10k) — a 4xx/5xx makes Postmark retry for hours; Message-IDs > 255 chars are ignored, only In-Reply-To + newest 20 References are checked, `Date` outside −30 d/+1 d falls back to now. Regexes in `parse-inbound.ts` must stay **linear** (no `<[^>]+>`-style patterns that restart per position) — the "linear-time parsing of hostile input" tests guard this. **Known gap**: `From` is spoofable and `[#id]` is guessable, so anyone knowing a student's address can append to their ticket — fix with an unguessable thread token / SPF-DKIM check when outbound threading lands (6.4). Setup / curl recipe: `docs/postmark-setup.md`. E2E credentials: `e2e/webhook-credentials.ts` (passed to the API server by `playwright.config.ts`).
- **Tickets API** `GET /api/tickets?sort=<column>&order=asc|desc` (`routes/tickets.ts` → `listTickets` in `services/tickets.ts`, `requireAuth`, admins and agents): up to 100 tickets → `ListTicketsResponse` (`TicketSummary` with `messageCount`, `assignee`). Query validated by `listTicketsQuerySchema` (`@ticket/shared`; columns `TICKET_SORT_COLUMNS`, default `lastMessageAt desc`, invalid/repeated → 400). **Sorting is server-side, in raw SQL**: `$queryRaw` picks the ordered ids (`ticketIdsQuery`: fixed `ORDER_BY` fragments per column + `DIRECTION` `Prisma.raw('ASC'|'DESC')`, `NULLS LAST`, tie-break `id DESC`), then a typed `findMany` loads them and they're re-ordered by id. Why raw: the DBs use the **"C" collation** (byte order `A, C, a, b`), so text sorts use `lower()`; and Prisma can't place nulls when sorting by a relation (assignee name). Enum columns sort in declaration order (status open → resolved → closed, priority low → high); category by its text value. Never splice request input into the SQL — only the fixed fragments. Unit tests: `services/tickets.test.ts` (mocks `db/prisma.js`). Web: `useTickets(query)` (`hooks/use-tickets.ts`, key `['tickets', query]`, always sends both params, `placeholderData: keepPreviousData`), `TicketsPage`.
- **Tickets table** (`pages/TicketsPage.tsx`): **TanStack Table v9** (`@tanstack/react-table` 9.x — new API: `tableFeatures({ rowSortingFeature })`, `useTable`, `createColumnHelper<typeof features, T>()` + `columnHelper.columns([...])`, `<table.FlexRender header|cell />`, `row.getAllCells()` — `getVisibleCells` needs the column-visibility feature). Columns: # · Subject · From · Status · Priority · Category · Assignee · Messages · Last activity. `manualSorting: true` (rows are shown in the server's order), single column, asc ↔ desc (`enableSortingRemoval: false`); `sortDescFirst` set on **every** column (without a sorted row model TanStack would guess the first direction from the data). The **URL is the source of truth**: `?sort&order` parsed with the shared schema by `lib/ticket-sort.ts` (`parseTicketSort` → `ListTicketsQuery`, invalid → `DEFAULT_TICKETS_QUERY`; `toSortingState` / `fromSortingState`; `writeTicketSort` removes the params for the default and keeps other params; `setSearchParams(..., { replace: true })`). While the next sort loads (`isPlaceholderData`) the old rows stay, dimmed, with `aria-busy` + a "Sorting tickets…" `LoadingStatus`. Headers: `aria-sort` on the `th` + a ghost `Button` named by the column label (tests: `getByRole('button', { name: 'Subject' })`, `columnheader` → `aria-sort`; component tests answer `fetch` per URL and assert the requested `sort`/`order`).

## API unit tests (Vitest)

`apps/api` has Vitest for pure modules (no DB yet — Supertest/DB tests are task 3.14a): `vitest.config.ts` (node env, `src/**/*.test.ts`), tests excluded from the build `tsconfig.json` but typechecked via `tsconfig.check.json`. Run `npm run test -w @ticket/api`. Reference: `src/email/parse-inbound.test.ts`.

## API client & data fetching

- Web: `apiFetch<T>(path)` (`apps/web/src/lib/api.ts`) prefixes `/api`, sends the session cookie, throws `ApiError(status, message)` on non-2xx. TanStack Query via `QueryClientProvider` in `main.tsx` (`lib/query-client.ts`: no retries on 4xx). Query hooks live in `src/hooks/` (e.g. `use-users.ts`).
- API: one router per resource in `apps/api/src/routes/`, mounted in `app.ts` under `API_PREFIX`; admin-only routers call `router.use(requireAuth, requireRole(Role.Admin))`. Response types live in `@ticket/shared` (e.g. `ListUsersResponse`). Always `select` explicit user fields. Mutations: `useMutation` hooks next to the queries (e.g. `useCreateUser`), `apiFetch` with `method` + JSON `Content-Type`, `invalidateQueries` on success. Request bodies are validated with a Zod schema from `@ticket/shared` (e.g. `createUserSchema`), shared with the form's `zodResolver`.
- Users API: `GET /api/users`, `POST /api/users` (creates agents), `PATCH /api/users/:id` (`updateUserSchema`: name, email, role, optional password — blank/omitted keeps it). Editing goes through `updateCredentialUser` (`services/users.ts`): a new password revokes all the user's sessions except the caller's own current one; 400 if an admin removes their own admin role, 404 unknown id, 409 duplicate email, 409 if the user is deleted. `DELETE /api/users/:id` soft-deletes: 200 `DeleteUserResponse`, 400 for admins (incl. self), 404 unknown id, 409 already deleted. `GET` lists active users first, then deleted ones. `UserSummary` carries `createdAt`, `updatedAt` and `deletedAt` (ISO or null).

## UI (shadcn/ui)

- shadcn/ui in `apps/web` (`components.json`, style **base-nova** → built on **Base UI**, not Radix; icons: lucide-react). Add components from `apps/web`: `npx shadcn@latest add <name>`. It asks to overwrite existing deps (e.g. `button.tsx`) and aborts without a TTY — run `echo n | npx shadcn@latest add <name>` to keep local files. Modals: `Dialog` (`UserDialog` is the reference: one controlled instance per page, opened by plain buttons that set `open` + a `mode` state (`{ type: 'create' } | { type: 'edit'; user }`, kept separate from `open` so content survives the close animation); the body is keyed by mode/user id and unmounts on close, so each opening gets a fresh form and mutation; per-mode copy table, per-mode Zod resolver, submit button outside the form via `form=` id; `TextField` helper for label + input + hint + error). Destructive confirmations use `AlertDialog` (`ui/alert-dialog.tsx`, `role="alertdialog"`): `DeleteUserDialog` follows the same controlled pattern (page keeps `deleteTarget` + `deleteOpen`, body keyed by user id) and enables "Delete user" (`variant="destructive"`) only when the typed text equals the user's name exactly. Deleted rows are hidden by default (client-side filter; the API always returns them) and shown via the "Show deleted users" checkbox in the page header: muted, "Deleted" badge, no actions. Admins have no Delete button. Selects: `ui/select.tsx` (Base UI) — pass `items` to `Select` so `SelectValue` shows the label, wire with `Controller` (`value` / `onValueChange`), label it via `Label htmlFor` → `SelectTrigger id`. The trigger has `role="combobox"` and its text includes a hidden `▼` (Base UI's default `Select.Icon` child) — in tests use `toContainText` / `toHaveTextContent` with a substring, not exact text.
- Dates in tables: `<time dateTime={iso}>` + `Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })` (browser locale/time zone); tests assert the `datetime` attribute.
- Generated components import `cn` from the `cn` npm package (shadcn's own); `@/lib/utils` also exists. Don't hand-edit `src/components/ui/*` unless needed (current hand edit: `alert.tsx` destructive variant — keep it if the component is re-added).
- Base UI form controls (Checkbox, Select, …) aren't native inputs → wire them to React Hook Form with `Controller` (`checked` / `onCheckedChange`), not `register`.
- Use theme tokens (`bg-background`, `text-foreground`, `bg-muted`, `text-destructive`, …) instead of raw palette colors.
- Error messages: `<Alert variant="destructive">` — the variant is customised in `ui/alert.tsx` (`border-destructive bg-destructive/10`: red tint + thin solid red border) and used for every server/load error (login, users list, dialogs). Don't restyle per call site.
- `@/*` alias → `apps/web/src/*` (tsconfig `paths`, no `baseUrl`; Vite `resolve.alias`).
- ESLint `react-refresh/only-export-components` is off for `src/components/ui/**`.
- **Loading states use skeletons, not "Loading…" text**: shadcn `Skeleton` shaped like the real content (e.g. table rows in `UsersPage`), plus helpers in `components/PageSkeleton.tsx` — `AppShellSkeleton` (session check in `RequireAuth`), `PageSkeleton` (content area, `RequireRole`), `LoadingStatus` (visually hidden `role="status"` announcement). Skeletons are `aria-hidden`; the loading region gets `aria-busy` and a `LoadingStatus`. E2E checks the status and `aria-busy`, not the skeletons.
- `index.css`: CSS that must override utilities (e.g. Chrome autofill fix) goes **outside** `@layer base` — layered rules lose to utility classes.

## Component tests (Vitest + React Testing Library)

Setup (`apps/web` only): the `test` block in `apps/web/vite.config.ts` (jsdom, `include: src/**/*.test.{ts,tsx}`, `css: false`) and `src/test/setup.ts` (jest-dom matchers, `cleanup()` and `vi.restoreAllMocks()` after each test). No Vitest globals — import `describe` / `it` / `expect` / `vi` from `vitest`. References: `src/pages/UsersPage.test.tsx` (query states), `src/pages/TicketsPage.test.tsx` (links → `renderWithRouter`), `src/components/UserDialog.test.tsx` (dialog + form + mutation, create/edit modes via a small `Harness` that opens it like the page does). `@testing-library/user-event` is not installed — use `fireEvent` (`click`, `change`); Base UI dialogs open/close fine with it.

**Running** (from the repo root; there is no root test script):

- All once: `npm run test -w @ticket/web` (`vitest run`, no DB or servers needed — safe to run anytime, no consent required).
- One file / one test: `npm run test -w @ticket/web -- src/pages/UsersPage.test.tsx` · `… -- -t "empty state"`.
- While writing tests: `npm run test:watch -w @ticket/web` (watch mode, reruns on save; `q` to quit). Don't start watch mode from Claude Code — use `npm run test -w @ticket/web`.

**Writing**:

- Put `Name.test.tsx` next to the component or page it tests.
- Render components that use queries with `renderWithQueryClient(ui)` (`src/test/render.tsx`): a fresh client per test from `createQueryClient({ retryDelay: 0 })` (`lib/query-client.ts`), so the real retry policy applies (4xx: no retry; 5xx: 3 retries) without backoff waits.
- Mock the network, not hooks: `vi.spyOn(globalThis, 'fetch')` returning `Response.json(body, { status })`, so `apiFetch` → hook → component run for real. Type fixtures with the `@ticket/shared` response types. A never-resolving promise (`new Promise<Response>(() => {})`) keeps a query in its loading state.
- Query like a user: `getByRole` with accessible names (`table` named by its caption, `status`, `alert`, `heading`), `findBy*` / `waitFor` for async results; avoid test IDs and class names. Skeletons are `aria-hidden` — assert the `LoadingStatus` text and `aria-busy` instead.
- Assert behaviour the user sees plus key wiring (request URL/options, retry count); one scenario per `it`: loading, success, empty, error.
- Components that need routing (e.g. render `Link`s): `renderWithRouter(ui, { initialEntries })` from `src/test/render.tsx` (`MemoryRouter` + query client).
- TS has `noUncheckedIndexedAccess`: compare whole arrays (`rows.map(...)` → `toEqual`) instead of indexing.
- Check a new test can fail (break the code briefly, see it go red, revert), then run `npm run test -w @ticket/web`, typecheck and lint.

## E2E (Playwright)

- `playwright.config.ts` (root) + `e2e/` (tests go here; Chromium only). `@playwright/test` is a root devDependency.
- **Separate database** `helpdesk_test`, config in `e2e/.env` (copy `e2e/.env.example`; `SEED_ADMIN_*` and `SEED_AGENT_*` are required). The DB name must end in `_test` — `e2e/prepare-db.ts` refuses otherwise.
- Each run, the API webServer builds shared, runs `prisma migrate reset --force` + `prisma db seed` on the test DB (seeds the `SEED_ADMIN_*` admin and `SEED_AGENT_*` agent), then starts the API on **:3001**; Vite runs on **:5174** with `API_PROXY_TARGET` pointing its `/api` proxy at :3001. Servers are never reused, so dev (:3000/:5173) can run alongside.
- DB prep lives in the webServer command, not `globalSetup` (web servers start before globalSetup, and `/api/health` needs a migrated DB).
- Prisma blocks `migrate reset` when invoked by Claude Code: ask the user for explicit consent before running E2E, then pass it via `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`.
- Scripts: `npm run test:e2e`, `test:e2e:ui`, `test:e2e:report`. Artifacts go to `e2e/test-results/`, the HTML report to `e2e/playwright-report/` (both gitignored).
- Specs: `auth-login`, `auth-session`, `auth-roles`, `auth-api`, `user-management` (happy-path CRUD through the UI: create + sign in, read the list, update details / password, soft delete + "Show deleted users", one full lifecycle), `email-intake` (Postmark webhook contract — auth, validation, threading, duplicates, auto-replies — and the `/tickets` list as admin/agent, incl. header sorting + URL/reload persistence and the invalid-`?sort=` fallback — plus the `GET /api/tickets?sort&order` contract (400s, 401 before validation, case-insensitive subject, message count, default order); asserts only the test's own sender's rows and assumes they're within the 100-row limit (fine while a run creates < 100 tickets); senders and ids are unique per test), `users` (edge cases, errors and the API contract: list order/loading/error states, create/edit validation and server errors, type-the-name delete rule, cancel, show/hide toggle, deleted users can't sign in and are signed out, `GET`/`POST`/`PATCH`/`DELETE /api/users` status codes and bodies). Don't duplicate a happy path in `users.spec.ts` — add it to `user-management.spec.ts`. Helpers live locally in each spec (`users.spec.ts`: `createUser`, `signInStatus`, `openEditUserDialog`, `openDeleteUserDialog`, `deleteUser`, `userRow`). Only delete users the test created, never the seeded admin/agent (other specs sign in as them). The DB is reset once per run, so tests that create data use unique emails (`newUser()` helper in `users.spec.ts`). Shared helpers in `e2e/fixtures.ts`: `admin` / `agent` credentials, `loginAs` / `submitLogin` (UI; set "Remember me" with `setChecked`, option defaults to `false` like the form), `apiStorageState` (API sign-in, always `rememberMe: true`), `adminPage` / `adminRequest` (admin session shared per worker), `ORIGIN_HEADER` (Better Auth needs a trusted `Origin` on cookie POSTs).
- Use the `e2e-test-writer` subagent (`.claude/agents/e2e-test-writer.md`) to add or update specs. It can't run the suite (the Prisma consent must come from the user directly): have it write and `--list` the specs, then run them from the main session after asking the user.

## Commands

- `npm run dev` — build shared, then run shared (watch), api (:3000) and web (:5173, proxies `/api`)
- `npm run typecheck` · `npm run lint` · `npm run test -w @ticket/web` (component tests) · `npm run test -w @ticket/api` (API unit tests) · `npm run format` · `npm run build`

Run typecheck and lint after changes, the component tests after web changes, and the API unit tests after API changes.

## Conventions

- ESM everywhere; API imports use `.js` extensions (NodeNext).
- API errors: throw `HttpError` or let Zod errors bubble — the central error handler formats them. Express 5 forwards async errors automatically.
- Validate env vars in `apps/api/src/env.ts`; add new ones to `.env.example`.
