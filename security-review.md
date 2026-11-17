# Security review: whole codebase

- **Review date:** 2026-11-17
- **Commit reviewed:** `ba0a797b357ed60a74212cda6061a170268c2f8e` (branch `main`, "Restrict users page to admins")
- **Scope:** `apps/api` (app, auth, env, logger, middleware, routes, Prisma schema/seed/config), `apps/web` (auth client, router/guards, layout, pages, Vite config), `packages/shared`, git history for secrets, `npm audit --omit=dev`.
- **Project stage:** Phase 3 (auth). The only application route is `GET /api/health`. Tickets, users, KB, webhooks, AI and pg-boss are not built yet, so the checks for those areas are listed under follow-ups.

## Findings

1. ✅ **Fixed 2026-11-17:** redaction added to the base logger (`apps/api/src/logger.ts`).
   **[MEDIUM] Request logger writes session cookies and auth headers to the logs**: `apps/api/src/app.ts:14`
   - **Issue:** `pinoHttp({ logger })` has no `redact` or custom `req` serializer. The default serializer (`pino-std-serializers/lib/req.js`, `_req.headers = req.headers`) logs every request header. That includes `cookie` (the Better Auth `session_token`) and `authorization`. In production these logs go as JSON to stdout or a log aggregator.
   - **Exploit:** Anyone who can read the logs can copy a `better-auth.session_token` / `__Secure-better-auth.session_token` value and replay it as a cookie. This takes over the session, including an admin session, until it expires or the user signs out. Database sessions with no cookie cache make the token fully valid for its whole lifetime.
   - **Fix:**
     ```ts
     app.use(pinoHttp({
       logger,
       redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
     }));
     ```
     You could also set the redaction on the base `pino` logger in `apps/api/src/logger.ts` so all child loggers inherit it.

2. ◐ **Partly fixed 2026-11-17:** `env.ts` now requires `https://` for `BETTER_AUTH_URL` and `WEB_ORIGIN` in production. `auth.ts` now sets `rateLimit.enabled: isProduction` explicitly (production only, by choice, so dev/E2E never hit 429s). Still open: set `NODE_ENV=production` explicitly in the Dockerfile, since rate limiting still depends on it.
   **[LOW] Production security depends on env values that default to insecure settings**: `apps/api/src/env.ts:4`, `apps/api/src/env.ts:9`
   - **Issue:**
     - `NODE_ENV` defaults to `'development'`. If a deployment leaves it unset:
       - The error handler returns raw `err.message` for 500s (`apps/api/src/middleware/error-handler.ts:25`). For Prisma or driver errors this can include table, column or constraint details.
       - Better Auth turns rate limiting off (`enabled: options.rateLimit?.enabled ?? isProduction` in `better-auth/dist/context/create-context.mjs:172`). That leaves sign-in open to unlimited password guessing.
     - Secure cookies come only from the protocol of `BETTER_AUTH_URL` (`better-auth/dist/cookies/index.mjs:23`). `env.ts` accepts an `http://` URL in production, so cookies would be sent without `Secure` and without the `__Secure-` prefix.
   - **Exploit:** One missed env var in the production container leads to brute-forcing the admin password with no throttling, or to session cookies sent over plain HTTP.
   - **Fix:** In `env.ts`, add a `superRefine` that fails at startup when `NODE_ENV === 'production'` and `BETTER_AUTH_URL` or `WEB_ORIGIN` is not `https://`. Set `NODE_ENV=production` explicitly in the Dockerfile. Set `rateLimit: { enabled: true }` explicitly in `auth.ts` instead of relying on the default (plan task 3.9).

3. **[LOW] Rate limiting may not identify clients correctly behind a proxy (needs checking at deploy time)**: `apps/api/src/auth.ts:9`
   - **Issue:** No `advanced.ipAddress` (`ipAddressHeaders` / `trustedProxies`) is set, and storage is the default in-memory store. Behind a reverse proxy or PaaS load balancer, Better Auth either falls back to one shared bucket per path (it logs a warning at `rate-limiter/index.mjs:245`) or keys on a forwarded header the client may be able to forge. The in-memory store also resets on restart and is not shared across instances.
   - **Exploit:** With a shared bucket, an attacker can use up the sign-in limit and lock out every user. With a forgeable header, the attacker can rotate IPs to get around the limit. Whether either applies depends on the hosting setup, which has not been chosen yet.
   - **Fix:** Once hosting is chosen, set `advanced.ipAddress.ipAddressHeaders` to the header the trusted proxy sets (for example `['x-forwarded-for']` only behind a proxy that overwrites it, or `cf-connecting-ip`). Use `rateLimit.storage: 'database'` if there will be more than one instance.

4. **[LOW] No security headers (`helmet`)**: `apps/api/src/app.ts:11-24`
   - **Issue:** Only `x-powered-by` is turned off. The plan has Express serving the built SPA in production, but there is no CSP, `frame-ancestors` / `X-Frame-Options`, HSTS, `Referrer-Policy` or `X-Content-Type-Options`.
   - **Exploit:** The login and admin pages can be framed (clickjacking). There is also no defence-in-depth against XSS once email and AI content are rendered. This is planned as task 3.8.
   - **Fix:** Add `app.use(helmet())` before the routes. Set a CSP with `default-src 'self'` and `frame-ancestors 'none'` once the frontend is served from Express.

5. ✅ **Fixed 2026-11-17:** moved to `devDependencies`; `npm audit --omit=dev` now reports 0 vulnerabilities.
   **[LOW] `shadcn` CLI is a runtime dependency and has moderate audit findings**: `apps/web/package.json:25`
   - **Issue:** `npm audit --omit=dev` reports 4 moderate issues, all through `shadcn` → `ts-morph` → `@ts-morph/common` → `minimatch` (GHSA-g3hv-75wg-m249, ReDoS). `shadcn` is a code-generation CLI and is not imported by the app bundle, so there is no realistic runtime exploit. It only shows up because it is listed under `dependencies`.
   - **Fix:** Move `shadcn` to `devDependencies`. Do not run `npm audit fix --force`, because it would downgrade to `shadcn@1.0.0`.

## Checked, no issues

- **Auth mounting:** `/api/auth/*splat` is mounted before `express.json()` (`app.ts:16-17`). The JSON body limit is set to `1mb`.
- **Sign-up:** disabled (`auth.ts:11`). An earlier commit had `emailAndPassword: { enabled: true }` without `disableSignUp`, but that is history only and not exploitable now.
- **Role field:** `role` is `input: false` with default `agent` (`auth.ts:14-19`). Prisma uses an enum `Role @default(agent)`. Clients have no path to set or escalate their role. No route updates users.
- **Sessions:** database sessions only, with no JWT plugin and no `cookieCache`. Cookies are `httpOnly`, `sameSite: "lax"`, and `secure` when `BETTER_AUTH_URL` is https (see finding 2). `trustedOrigins` is `[env.WEB_ORIGIN]` only.
- **Middleware:** `requireAuth` returns 401 with no session and `requireRole` returns 403 (`middleware/require-auth.ts`, `middleware/require-role.ts`). Express 5 forwards async throws correctly.
- **Route exposure:** the only non-auth route is the public `GET /api/health`. It uses a tagged `` $queryRaw`SELECT 1` ``, takes no user input, and returns only status and uptime. There are no routers mounted without guards, because no other routers exist yet.
- **Raw SQL:** no `$queryRawUnsafe` / `$executeRawUnsafe` or string-built SQL anywhere.
- **Error handler:** in production, 500s return a generic message with no stack (as long as `NODE_ENV` is set; see finding 2). The 404 message reflects the URL, but the response is JSON, so this is not an XSS risk.
- **Web client:**
  - No `dangerouslySetInnerHTML`, `innerHTML` or `eval`.
  - No `import.meta.env` / `VITE_*` usage, so no secrets in the bundle.
  - After login the app always navigates to `/`, so there is no open redirect.
  - The `RequireAdmin` / `adminOnly` UI guards have no API counterpart yet, but there is also no admin API yet. `requireRole(Role.Admin)` must be applied when `/api/users` is added.
- **Shared package:** `loginSchema` and the `Role` enum are fine. Server-side input validation is done by Better Auth itself.
- **Seed:** `prisma/seed.ts` reads credentials from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (Zod-validated, at least 8 characters), with nothing hard-coded. It runs only as a CLI script and is not reachable from the server. The `password123` test users exist only in the local dev DB and are documented in CLAUDE.md, not in code.
- **Secrets in git:** `.env` / `.env.*` are gitignored. `apps/api/.env` exists locally but is untracked and has never been committed: across all 14 commits, only `.env.example` was ever added. `.env.example` contains placeholders only. Scanning the full `git log -p` found no hard-coded secrets, passwords or API keys.
- **Env validation:** `BETTER_AUTH_SECRET` requires at least 32 characters. `DATABASE_URL` is restricted to the postgres protocol.

## Not yet implemented / follow-ups

- **3.7 / 4.4: inactive users.** There is no `active` field on `User`. `requireAuth` does not reject deactivated users, and deactivation does not delete sessions. This is a known gap. Better Auth's own `/api/auth/get-session` and sign-in must also refuse inactive users, for example through a `databaseHooks.session.create.before` hook that throws for inactive users.
- **3.8: CSRF and headers.** There is no Origin-check middleware for non-auth mutating routes yet, and no `helmet` (finding 4). The Origin check is needed before the first POST/PATCH/DELETE route.
- **3.9: rate limiting.** Set Better Auth rate limiting explicitly and configure IP resolution (findings 2 and 3). Add `express-rate-limit` (listed in tech-stack.md) for the AI, email and webhook endpoints when they arrive.
- **3.14: auth tests.** Not started: login/logout, inactive user rejected, role guard.
- **Phase 4 (users API):** all routes need `requireAuth` + `requireRole(Role.Admin)`. Create and update bodies should go through a strict Zod whitelist, with no spreading of `req.body` into Prisma (risk of setting `role`, `emailVerified` or `id`). Create users through `internalAdapter`.
- **Phase 6 (Postmark webhook):** add basic-auth with a constant-time comparison, payload validation with Zod, and protection against header injection in outbound mail. Make sure outbound sending cannot be pointed at arbitrary recipients.
- **Phases 7-11 (AI pipeline):** treat customer email and KB content as untrusted prompt input. AI drafts need human review before sending. Do not render model output as raw HTML; sanitize any Markdown and disallow `javascript:` URLs. Validate pg-boss job payloads. Similarity search should use only tagged `$queryRaw` with pgvector parameters.
- **Ticket object-level access:** when ticket routes land, decide whether agents are limited to assigned or category tickets, and enforce it server-side on every `:ticketId` route.
- **Google Docs integration:** use a read-only scope for the service account, keep keys server-side only, and do not fetch user-supplied URLs (SSRF).

## Relevant files

- `apps/api/src/app.ts`
- `apps/api/src/auth.ts`
- `apps/api/src/env.ts`
- `apps/api/src/logger.ts`
- `apps/api/src/middleware/error-handler.ts`
- `apps/api/src/middleware/require-auth.ts`
- `apps/api/src/middleware/require-role.ts`
- `apps/web/package.json`
