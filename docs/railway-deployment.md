# Deploying to Railway

One Railway service runs the whole app: the `Dockerfile` builds the shared package, the API and
the web app, and in production Express serves the built SPA next to `/api` — one origin, so the
session cookie and Better Auth's trusted origin need no CORS setup. A second service is the
Postgres database. Background jobs (pg-boss) run inside the app process, on the same database.

The service is configured in the Railway dashboard (step 3 below). There is no `railway.json`:
Railway's config as code is deprecated — new services ignore the file (existing ones stop
reading it on 2027-01-01) — and its replacement, infrastructure as code (`.railway/railway.ts`,
applied with `railway config apply`), is more than one service needs.

- **Build**: the `Dockerfile` at the repo root (Railway detects it; no setting needed).
- **Pre-deploy**: `prisma migrate deploy`, then the seed (`npm run db:seed -w @ticket/api`), in the
  built image with the service's variables. A failure stops the deploy before the new version
  takes traffic. The seed is idempotent: the first deploy creates the admin from
  `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`; later deploys keep existing users' passwords and only
  re-apply their role; it also ensures the "AI" agent exists.
- **Health check**: `GET /api/health` (200 only when the database answers).
- **Restart policy**: on failure.

## 1. Project and database

1. New project → **Deploy from GitHub repo** → this repository. Railway builds the `Dockerfile`.
   The first deploy crashes until the variables (step 2) exist.
2. Add the database: **+ Create → Template → pgvector** (Postgres with the `vector` extension).
   The app doesn't use pgvector yet, but the knowledge-base RAG (task 2.8) will, and moving data to
   another database later is harder than starting on it. Name the service `Postgres` (the
   reference variable below uses that name).
3. App service → **Settings → Networking → Generate Domain**. The app listens on the `PORT`
   Railway injects; if asked for a target port, use the one in the "API listening on" log line.

## 2. Variables (app service → Variables)

Use Railway reference variables (`${{ … }}`) so nothing is hard-coded.

| Variable                                   | Value                                  |                                                                                       |
| ------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------- |
| `DATABASE_URL`                             | `${{Postgres.DATABASE_URL}}`           | required (private network)                                                            |
| `BETTER_AUTH_SECRET`                       | `openssl rand -base64 32`              | required                                                                              |
| `BETTER_AUTH_URL`                          | `https://${{RAILWAY_PUBLIC_DOMAIN}}`   | required, https                                                                       |
| `WEB_ORIGIN`                               | `https://${{RAILWAY_PUBLIC_DOMAIN}}`   | required, https (same origin) — add it, the default is localhost                      |
| `POSTMARK_WEBHOOK_USER`                    | e.g. `postmark`                        | required                                                                              |
| `POSTMARK_WEBHOOK_PASSWORD`                | `openssl rand -hex 24` (≥ 16 chars)    | required                                                                              |
| `POSTMARK_SERVER_TOKEN`                    | Postmark server API token              | required in production                                                                |
| `SUPPORT_EMAIL`                            | confirmed Postmark sender signature    | required in production                                                                |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | the first admin (password ≥ 8 chars)   | required by the pre-deploy seed                                                       |
| `OPENAI_API_KEY`                           | OpenAI key                             | optional — without it polish/summary answer 503, no classification or auto-resolution |
| `OPENAI_MODEL`                             | defaults to `gpt-6-luna`               | optional                                                                              |
| `LOG_LEVEL`                                | defaults to `info`                     | optional                                                                              |
| `SENTRY_DSN`                               | API project DSN                        | optional — unset → Sentry off                                                         |
| `SENTRY_ENVIRONMENT`                       | `production`                           | optional (defaults to `NODE_ENV`)                                                     |
| `SENTRY_RELEASE`                           | `${{RAILWAY_GIT_COMMIT_SHA}}`          | optional; also tags the web bundle's source maps                                      |
| `SENTRY_TRACES_SAMPLE_RATE`                | defaults to `0.1` in production        | optional                                                                              |
| `VITE_SENTRY_DSN`                          | frontend project DSN                   | optional, **build time** (baked into the bundle)                                      |
| `SENTRY_AUTH_TOKEN`                        | Sentry auth token (`project:releases`) | optional, **build time** (uploads web source maps)                                    |

Not needed: `PORT` (Railway injects it), `EXTRA_TRUSTED_ORIGINS` (dev ngrok only). Don't set
`SEED_AGENT_*` in production. **Don't set `NODE_ENV`**: the image sets `production`, and a service
variable overrides it — with `development` the app skips the production checks and crashes at
startup looking for `pino-pretty` (a dev dependency, pruned from the image).

Build-time variables reach the Dockerfile build only because it declares them with `ARG`; they
stay in the build stage, which isn't part of the shipped image. Changing one needs a redeploy
(a rebuild), not just a restart.

Optionally, delete `SEED_ADMIN_PASSWORD` after the first successful deploy and change the
admin's password in the app — the seed never overwrites an existing password, but it needs both
`SEED_ADMIN_*` variables to run, so then also replace the pre-deploy command with
`sh -c "npm run db:deploy -w @ticket/api && npm run db:seed:ai-agent -w @ticket/api"` (step 3).

## 3. Service settings (app service → Settings → Deploy)

| Setting            | Value                               |
| ------------------ | ----------------------------------- |
| Pre-deploy Command | `npm run db:release -w @ticket/api` |
| Healthcheck Path   | `/api/health`                       |
| Restart Policy     | On Failure                          |

`db:release` = `prisma migrate deploy && prisma db seed`, one command: Railway doesn't run the
pre-deploy command through a shell, so `a && b` typed in the field only runs `a` (the migrations
apply, the seed never starts, sign-in says "User not found"). Wrap anything with `&&` in `sh -c "…"`.

Leave **Root Directory** empty (the repo root, where the `Dockerfile` is). Without the pre-deploy
command the app still starts — pg-boss creates its own `pgboss` schema — but the app's tables and
the admin are never created, so sign-in fails.

## 4. Deploy and check

1. Deploy (a push to the connected branch, or **Deploy** in the dashboard). The deploy logs show
   the migrations and `Created admin …` (first run) before `API listening`.
2. `https://<domain>/api/health` → `{"status":"ok","database":"up",…}`.
3. Open `https://<domain>`, sign in as the seeded admin, create the agents on the Users page.

## 5. Email

Point the Postmark inbound webhook at the production URL (see `postmark-setup.md`):

```
https://<POSTMARK_WEBHOOK_USER>:<POSTMARK_WEBHOOK_PASSWORD>@<domain>/api/webhooks/postmark
```

## Notes

- **Client IPs**: Railway's edge proxy sends the client's address in `X-Real-IP`
  (`X-Forwarded-For` also arrives, but with the edge hops appended). Better Auth (`advanced.ipAddress`) and the webhook's
  `express-rate-limit` read it (`apps/api/src/lib/client-ip.ts`), so rate limits apply per client.
  The rate-limit stores are in memory: per replica and reset on deploy — keep one replica.
- **Shutdown**: the container runs `node` directly, so Railway's `SIGTERM` reaches the app: it
  stops accepting requests, lets pg-boss finish running jobs (up to 30 s), then disconnects.
- **Local image test**: `docker build -t helpdesk .`, then `docker run --env-file <file> -p 3100:3000
helpdesk` with production-shaped variables (https URLs, a Postmark token; `DATABASE_URL` with
  `host.docker.internal` for a database on your machine). The pre-deploy command can be run with
  `docker run --rm --env-file <file> helpdesk npm run db:release -w @ticket/api`.
