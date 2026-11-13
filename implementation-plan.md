# Implementation Plan

Requirements: `project-scope.md` · Stack: `tech-stack.md`

Each task is small enough for a single focused session/commit. Each phase ends with a demoable checkpoint.

---

## Phase 1 — Project Setup

- [x] 1.1 Initialize npm workspaces monorepo (`apps/web`, `apps/api`, `packages/shared`), root `tsconfig.base.json`
- [x] 1.2 Add ESLint + Prettier with shared config and root scripts (`lint`, `format`, `typecheck`)
- [x] 1.3 Scaffold `apps/web` with Vite + React + TypeScript
- [x] 1.4 Add Tailwind CSS to `apps/web`
- [x] 1.5 Add React Router with a root layout and placeholder pages
- [x] 1.6 Scaffold `apps/api` with Express + TypeScript (`tsx` for dev, `tsc` build)
- [x] 1.7 Add env validation with Zod (`apps/api/src/env.ts`) and `.env.example`
- [x] 1.8 Add central error handler, 404 handler, request logging (`pino`), `GET /api/health`
- [x] 1.9 Configure Vite dev proxy `/api` → Express
- [x] 1.10 Create `packages/shared` and import it from both apps

**Checkpoint:** `npm run dev` runs web + api; the web app calls `/api/health` successfully.

## Phase 2 — Database & Docker

- [ ] 2.1 `docker-compose.yml` with `pgvector/pgvector` Postgres
- [x] 2.2 Initialize Prisma in `apps/api`, connect to the local DB
- [ ] 2.3 Define enums: `Role`, `Category`, `Status`, `Priority`
- [ ] 2.4 Define `User` and `AgentCategory` models
- [ ] 2.5 Define `Session` model
- [ ] 2.6 Define `Ticket` and `Message` models
- [ ] 2.7 Define `Draft`, `RoundRobinState`, `KbChunk` (`Unsupported("vector(1024)")`) models
- [ ] 2.8 Migration enabling the `vector` extension + HNSW index on `KbChunk.embedding`
- [x] 2.9 Prisma client singleton module
- [ ] 2.10 Mirror enums and core types as Zod schemas in `packages/shared`

**Checkpoint:** `docker compose up -d db && npx prisma migrate dev` creates the full schema.

## Phase 3 — Authentication (Database Sessions)

- [x] 3.1 Install Better Auth; env vars (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `WEB_ORIGIN`)
- [x] 3.2 `auth.ts`: Prisma adapter, email/password, database sessions
- [x] 3.3 Generate Better Auth Prisma schema + migration
- [x] 3.4 Mount handler at `/api/auth/*` (sign-in/email, sign-out, get-session, sign-up/email)
- [x] 3.5 `requireAuth` middleware (session in `res.locals.auth`)
- [ ] 3.6 Disable public sign-up once admin user creation exists
- [ ] 3.7 Add `role`/`active` user fields; `requireAuth` rejects inactive users; `requireRole`
- [ ] 3.8 Origin-check middleware for non-auth mutating requests (CSRF), `helmet`
- [ ] 3.9 Verify/tune Better Auth rate limiting on sign-in
- [ ] 3.10 Seed script: create initial admin from env vars (idempotent)
- [ ] 3.11 Frontend: API client (`fetch` wrapper with credentials) + TanStack Query setup
- [ ] 3.12 Frontend: login page (React Hook Form + Zod)
- [ ] 3.13 Frontend: auth context via Better Auth React client (`useSession`), protected routes, logout button
- [ ] 3.14 Tests: login/logout/me, inactive user rejected, role guard

**Checkpoint:** seeded admin can log in, refresh keeps the session, logout ends it.

## Phase 4 — User Management (Admin)

- [ ] 4.1 `GET /api/users` (admin) — list agents with categories and status
- [ ] 4.2 `POST /api/users` (admin) — create agent with password and categories
- [ ] 4.3 `PATCH /api/users/:id` (admin) — update name, categories, active flag
- [ ] 4.4 Deactivation deletes the user's sessions
- [ ] 4.5 `DELETE /api/users/:id` (admin) — delete agent + sessions (open tickets reassigned in Phase 9)
- [ ] 4.6 Frontend: users page with table
- [ ] 4.7 Frontend: create/edit agent dialog with category multi-select
- [ ] 4.8 Frontend: deactivate/delete actions with confirmation
- [ ] 4.9 Role-based navigation (users page visible to admin only)
- [ ] 4.10 Tests for user endpoints and authorization

**Checkpoint:** admin creates an agent with categories; agent logs in; deactivated agent is logged out immediately.

## Phase 5 — Tickets: Core API & UI

- [ ] 5.1 Seed script: demo tickets with message threads
- [ ] 5.2 `GET /api/tickets` — filters (status, category, priority, assignee), search, sorting, pagination
- [ ] 5.3 `GET /api/tickets/:id` — ticket with messages and assignee
- [ ] 5.4 `PATCH /api/tickets/:id` — status, priority, category, assignee (sets `resolvedAt` on Resolved)
- [ ] 5.5 Frontend: app shell (sidebar, header, user menu)
- [ ] 5.6 Frontend: ticket list with TanStack Table
- [ ] 5.7 Frontend: filter bar + sorting synced to URL query params
- [ ] 5.8 Frontend: pagination and empty/loading states
- [ ] 5.9 Frontend: ticket detail — message thread
- [ ] 5.10 Frontend: ticket detail — metadata sidebar with editable status/priority/category/assignee
- [ ] 5.11 Tests for ticket endpoints (filters, permissions)

**Checkpoint:** an agent browses, filters and opens seeded tickets and changes their status.

## Phase 6 — Email Intake & Replies

- [ ] 6.1 Postmark account, server and sender signature (document setup in README)
- [ ] 6.2 Email service module wrapping Postmark send
- [ ] 6.3 `POST /api/tickets/:id/replies` — store outbound message and send email
- [ ] 6.4 Outbound threading: `Message-ID`, `In-Reply-To`, `References`, `[#ticketId]` subject token
- [ ] 6.5 `POST /api/webhooks/postmark` with basic-auth protection
- [ ] 6.6 Parse inbound payload (sender, subject, text body, headers); strip quoted reply text
- [ ] 6.7 Thread matching: headers first, subject token fallback
- [ ] 6.8 Create new ticket or append message to the existing one
- [ ] 6.9 Ignore auto-replies (`Auto-Submitted`) and duplicate `Message-ID`s
- [ ] 6.10 Frontend: reply composer on ticket detail
- [ ] 6.11 Frontend: "Simulate inbound email" admin page (posts webhook-shaped payload)
- [ ] 6.12 Tests: threading logic, duplicate handling, webhook auth

**Checkpoint:** a simulated email creates a ticket; an agent replies; the student's follow-up lands in the same thread.

## Phase 7 — Background Jobs

- [ ] 7.1 Set up `pg-boss` (start on API boot, graceful shutdown)
- [ ] 7.2 Job registry module with typed job names/payloads
- [ ] 7.3 Webhook enqueues `ticket.process` after storing the message
- [ ] 7.4 Scheduled job: prune expired sessions
- [ ] 7.5 Scheduled job: close tickets Resolved > 3 days with no new inbound message
- [ ] 7.6 Tests for the auto-close query

**Checkpoint:** jobs run in the API process; stale resolved tickets close automatically.

## Phase 8 — AI Classification & Summaries

- [ ] 8.1 Claude client module (API key from env, retries, timeouts)
- [ ] 8.2 Classification prompt + tool schema → `{ category, priority }` (Haiku)
- [ ] 8.3 Summary prompt (Haiku), refreshed on new inbound messages
- [ ] 8.4 `ticket.process` handler: classify → summarize → save
- [ ] 8.5 Agents' manual category/priority overrides are never overwritten by later AI runs
- [ ] 8.6 Frontend: show AI summary on ticket detail and priority badge in list
- [ ] 8.7 Tests with a mocked Claude client

**Checkpoint:** a new email gets a category, priority and summary within seconds.

## Phase 9 — Round-Robin Assignment

- [ ] 9.1 Assignment service: pick next active agent for a category using `RoundRobinState`
- [ ] 9.2 Run inside a `$transaction` with `SELECT … FOR UPDATE` on the state row
- [ ] 9.3 Leave unassigned when no eligible agent exists
- [ ] 9.4 Call assignment after classification in `ticket.process`
- [ ] 9.5 Reassign open tickets when an agent is deactivated/deleted
- [ ] 9.6 Frontend: "Unassigned" filter and "Assign to me" action
- [ ] 9.7 Tests: rotation order, skipping inactive agents, concurrency

**Checkpoint:** tickets rotate evenly across agents of the matching category.

## Phase 10 — Knowledge Base (RAG)

- [ ] 10.1 Google Cloud service account; share KB doc; credentials via env (document in README)
- [ ] 10.2 Google Docs fetch module (`googleapis`) → plain text with headings
- [ ] 10.3 Chunker: split by headings, cap chunk size with overlap
- [ ] 10.4 Voyage AI embeddings module (batch requests)
- [ ] 10.5 `kb.sync` job: fetch → chunk → embed → replace `KbChunk` rows in a transaction
- [ ] 10.6 `POST /api/kb/sync` (enqueue) and `GET /api/kb/status` (last sync, chunk count, state)
- [ ] 10.7 Vector search module: `$queryRaw` cosine distance, top-k
- [ ] 10.8 Frontend: KB page with "Sync KB" button and status
- [ ] 10.9 Local fallback: sample KB file when Google credentials are absent
- [ ] 10.10 Tests: chunker, search query

**Checkpoint:** clicking "Sync KB" indexes the doc; a test query returns relevant chunks.

## Phase 11 — AI Draft Replies

- [ ] 11.1 Draft prompt (Sonnet): friendly, personalized, grounded only in provided KB chunks
- [ ] 11.2 "Not covered by KB" handling: draft flags it instead of inventing an answer
- [ ] 11.3 Generate draft in `ticket.process` after assignment; store with sources
- [ ] 11.4 `POST /api/tickets/:id/drafts` — regenerate draft
- [ ] 11.5 Frontend: draft pre-filled in the reply composer, editable before sending
- [ ] 11.6 Frontend: show cited KB chunks and the "not covered" flag
- [ ] 11.7 Frontend: "Regenerate draft" button with loading state
- [ ] 11.8 Track whether the sent reply was the unedited draft (for metrics)
- [ ] 11.9 Tests with mocked Claude/Voyage

**Checkpoint:** every new ticket has a sourced draft; an agent edits and sends it; status stays Open.

## Phase 12 — Dashboard

- [ ] 12.1 `GET /api/dashboard/stats`: open tickets by category and priority
- [ ] 12.2 New tickets per day (last 30 days)
- [ ] 12.3 Average first-response time
- [ ] 12.4 AI draft acceptance rate (sent unedited vs edited)
- [ ] 12.5 Unassigned count and per-agent workload
- [ ] 12.6 Frontend: dashboard page with stat tiles and charts
- [ ] 12.7 Make the dashboard the landing page after login

**Checkpoint:** dashboard shows live metrics.

## Phase 13 — Deployment

- [ ] 13.1 Express serves the built frontend in production (SPA fallback route)
- [ ] 13.2 Multi-stage Dockerfile (install → build web/api → slim runtime)
- [ ] 13.3 Add `api` + `web` services to `docker-compose.yml` for full local stack
- [ ] 13.4 Run `prisma migrate deploy` on container start
- [ ] 13.5 Railway project: Postgres with pgvector, app service from Dockerfile, env vars
- [ ] 13.6 Point Postmark inbound webhook to the production URL
- [ ] 13.7 GitHub Actions: lint, typecheck, test on PRs

**Checkpoint:** app is live; a real email to the support address creates a ticket in production.

## Phase 14 — Portfolio Polish

- [ ] 14.1 Realistic seed data + sample KB doc
- [ ] 14.2 Optional demo login with reset-able demo data
- [ ] 14.3 Toasts, error boundaries, consistent loading/empty states
- [ ] 14.4 Playwright E2E: login, simulate email → draft → send, admin creates agent
- [ ] 14.5 README: overview, architecture diagram, screenshots/GIF, local setup, design decisions
