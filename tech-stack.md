# Tech Stack

## Frontend

- **React + TypeScript**, built with **Vite**
- **Tailwind CSS** for styling
- **React Router** for routing
- TanStack Query (server state), TanStack Table (ticket list)
- React Hook Form + Zod (forms and validation)

## Backend

- **Node.js + Express + TypeScript**
- Zod for request validation (schemas shared with the frontend)
- `helmet` for hardening; Better Auth's built-in rate limiter for auth routes, `express-rate-limit` for the inbound webhook

## Authentication — Database Sessions

- **Better Auth** (email/password) with the Prisma adapter; `user`, `session`, `account`, `verification` tables managed by Prisma
- Session token in an `httpOnly`, `sameSite=lax` cookie (`secure` in prod); session data lives only in the database (no cookie cache, no secondary storage)
- Session created on sign-in, row deleted on sign-out
- Expired sessions pruned by a scheduled job
- Deactivating/deleting a user deletes their sessions → immediate logout
- Passwords hashed by Better Auth (scrypt)
- CSRF mitigated via `sameSite` cookies + Better Auth's Origin check (`trustedOrigins`); Origin check on our own mutating routes
- No JWTs

## Database

- **PostgreSQL** with the **pgvector** extension (KB embeddings)

## ORM

- **Prisma**
- Vector column declared as `Unsupported("vector(1024)")`; similarity search via `$queryRaw` in a single isolated module

## Background Jobs

- **pg-boss** — Postgres-backed queue and cron (AI pipeline, auto-close after 3 days, session cleanup)

## AI

- **Claude API** — Haiku 5.5 for classification and summaries, Sonnet 5.5 for draft replies
- **Voyage AI** for embeddings
- **OpenAI via the Vercel AI SDK** (`ai` + `@ai-sdk/openai`) — `gpt-6-luna` (reasoning `none`) for the reply composer's "Polish" button and the on-demand conversation summary on the ticket detail page (generated on open / "Regenerate", not stored), and background ticket classification (category + priority, structured output, run as a pg-boss job)

## Integrations

- **Postmark** — inbound email webhook + outbound sending
- **Google Docs API** (service account) — knowledge base source

## Testing

- Vitest (unit), Supertest (API integration), Playwright (E2E)

## Deployment

- **Docker** — multi-stage build; Express serves the built frontend (single container, single origin)
- **Docker Compose** for local development (`pgvector/pgvector` Postgres image)
- **Cloud provider**: Railway (recommended); Fly.io or AWS as alternatives
- CI: GitHub Actions (lint, typecheck, test)

## Repository Layout

npm workspaces monorepo:

```
apps/
  web/        React + Vite frontend
  api/        Express backend (also runs the pg-boss worker)
packages/
  shared/     Zod schemas, enums, shared types
docker-compose.yml
```
