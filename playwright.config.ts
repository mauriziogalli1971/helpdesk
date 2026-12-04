import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './e2e/webhook-credentials.js';

// E2E runs against its own database and ports so it never touches dev data
// and can run alongside `npm run dev`. Values come from e2e/.env (copy
// e2e/.env.example); anything already set in the shell wins.
if (existsSync('e2e/.env')) process.loadEnvFile('e2e/.env');

const API_PORT = Number(process.env.E2E_API_PORT ?? 3001);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5174);
const API_URL = `http://localhost:${API_PORT}`;
const WEB_URL = `http://localhost:${WEB_PORT}`;

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/test-results', // traces, screenshots, failure artifacts
  fullyParallel: false, // tests share one database
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? 'github'
    : [['html', { outputFolder: './e2e/playwright-report', open: 'on-failure' }]],
  use: {
    baseURL: WEB_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      // Reset + seed the test DB first: web servers start before globalSetup,
      // and the health check below needs a migrated database.
      command:
        'npm run build -w @ticket/shared && npx tsx ../../e2e/prepare-db.ts && npx tsx src/index.ts',
      cwd: 'apps/api',
      url: `${API_URL}/api/health`,
      env: {
        NODE_ENV: 'test',
        PORT: String(API_PORT),
        LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
        DATABASE_URL: requireEnv('DATABASE_URL'),
        BETTER_AUTH_SECRET: requireEnv('BETTER_AUTH_SECRET'),
        BETTER_AUTH_URL: API_URL,
        WEB_ORIGIN: WEB_URL,
        POSTMARK_WEBHOOK_USER,
        POSTMARK_WEBHOOK_PASSWORD,
        // Never call OpenAI from E2E (even with a key in the shell): polishing answers 503.
        OPENAI_API_KEY: '',
        // Never report E2E errors to Sentry.
        SENTRY_DSN: '',
        SEED_ADMIN_EMAIL: requireEnv('SEED_ADMIN_EMAIL'),
        SEED_ADMIN_PASSWORD: requireEnv('SEED_ADMIN_PASSWORD'),
        SEED_AGENT_EMAIL: requireEnv('SEED_AGENT_EMAIL'),
        SEED_AGENT_PASSWORD: requireEnv('SEED_AGENT_PASSWORD'),
      },
      reuseExistingServer: false, // a reused server could be pointed at the dev DB
      timeout: 60_000,
    },
    {
      name: 'web',
      command: `npm run dev -w @ticket/web -- --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      // No Sentry from E2E: process env overrides apps/web/.env.local.
      env: { API_PROXY_TARGET: API_URL, VITE_SENTRY_DSN: '' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — copy e2e/.env.example to e2e/.env`);
  return value;
}
