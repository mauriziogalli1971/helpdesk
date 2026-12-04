# check=skip=SecretsUsedInArgOrEnv
# Single image for Railway: Express serves the API and the built web app on one origin.
# Build: docker build -t helpdesk .   (see docs/railway-deployment.md)

FROM node:22-slim AS base
# OpenSSL for Prisma's schema engine (prisma migrate deploy in the pre-deploy step).
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ---- build: install everything, build shared → api → web, then drop dev dependencies ----
FROM base AS build
# prisma.config.ts reads DATABASE_URL; `prisma generate` (npm ci's postinstall and the api build)
# never connects, so a placeholder will do. Only this stage sees it.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build

# Manifests and the Prisma schema first, so the npm ci layer is cached until they change.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
RUN npm ci

COPY . .

# Railway passes service variables to a Dockerfile build only when declared with ARG.
# VITE_SENTRY_DSN is baked into the web bundle; SENTRY_AUTH_TOKEN uploads its source maps
# (and deletes them from dist) for release SENTRY_RELEASE. All optional. The token stays in this
# stage, which isn't shipped (Railway's recommended pattern), hence the check skipped above.
ARG VITE_SENTRY_DSN
ARG SENTRY_AUTH_TOKEN
ARG SENTRY_RELEASE
RUN npm run build && npm prune --omit=dev && npm cache clean --force

# ---- runtime ----
FROM base AS runtime
ENV NODE_ENV=production
ENV PRISMA_HIDE_UPDATE_MESSAGE=1
COPY --from=build /app /app
USER node
WORKDIR /app/apps/api
EXPOSE 3000
# Node directly (not npm), so Railway's SIGTERM reaches the app's graceful shutdown.
# Same as `npm start -w @ticket/api`: instrument.js (Sentry) loads before the app.
CMD ["node", "--enable-source-maps", "--import", "./dist/instrument.js", "dist/index.js"]
