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
- `helmet`, `express-rate-limit` for hardening

## Authentication — Database Sessions

- `express-session` with a **PostgreSQL-backed session store** (`Session` table managed by Prisma)
- Session ID in an `httpOnly`, `secure`, `sameSite=lax` cookie; session data lives only in the database
- Session regenerated on login, destroyed on logout (row deleted)
- Expired sessions pruned by a scheduled job
- Deactivating/deleting a user deletes their sessions → immediate logout
- Passwords hashed with `argon2`
- CSRF mitigated via `sameSite` cookies + Origin header check on mutating requests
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
