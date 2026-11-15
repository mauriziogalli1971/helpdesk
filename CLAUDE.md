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
- Prisma pinned to **7.10.x** (npm `latest` is an 8.0 RC). Prisma 7: `prisma.config.ts` holds the DB URL, `prisma-client` generator outputs to `apps/api/src/generated/prisma` (gitignored), `PrismaPg` driver adapter required.

## Database

- Local PostgreSQL 18 (EnterpriseDB installer, `/Library/PostgreSQL/18`), database `helpdesk`; connection in `apps/api/.env` (`DATABASE_URL`).
- pgvector is **not** installed locally yet — needed before task 2.8.
- Prisma scripts (in `apps/api`): `db:generate`, `db:migrate`, `db:deploy`, `db:studio`, `db:seed` (creates the admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`).

## Repo layout

npm workspaces: `apps/web` (React + Vite), `apps/api` (Express), `packages/shared` (shared types/Zod schemas, built to `dist`).

## Commands

- `npm run dev` — build shared, then run shared (watch), api (:3000) and web (:5173, proxies `/api`)
- `npm run typecheck` · `npm run lint` · `npm run format` · `npm run build`

Run typecheck and lint after changes.

## Conventions

- ESM everywhere; API imports use `.js` extensions (NodeNext).
- API errors: throw `HttpError` or let Zod errors bubble — the central error handler formats them. Express 5 forwards async errors automatically.
- Validate env vars in `apps/api/src/env.ts`; add new ones to `.env.example`.
- Auth: Better Auth (`apps/api/src/auth.ts`) with database sessions (no JWTs). Protect routes with `requireAuth`; after changing auth config/plugins, regenerate schema with `npx auth@latest generate --config src/auth.ts --output prisma/schema.prisma` then `db:migrate`.
