import {
  test as base,
  expect,
  type APIRequestContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';

export { expect };

// Same formula as playwright.config.ts (e2e/.env is loaded there, in every worker).
export const WEB_URL = `http://localhost:${process.env.E2E_WEB_PORT ?? 5174}`;

// Better Auth rejects cookie-bearing POSTs without a trusted Origin (CSRF check).
// Browsers send it automatically; API request contexts must send it explicitly.
export const ORIGIN_HEADER = { Origin: WEB_URL };

export const SESSION_COOKIE = 'better-auth.session_token';

export type Credentials = { email: string; password: string };
export type StorageState = Exclude<NonNullable<BrowserContextOptions['storageState']>, string>;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — copy e2e/.env.example to e2e/.env`);
  return value;
}

export const admin: Credentials = {
  email: requireEnv('SEED_ADMIN_EMAIL'),
  password: requireEnv('SEED_ADMIN_PASSWORD'),
};

// Agent user seeded into the test DB alongside the admin.
export const agent: Credentials = {
  email: requireEnv('SEED_AGENT_EMAIL'),
  password: requireEnv('SEED_AGENT_PASSWORD'),
};

/**
 * Fills and submits the login form through the UI. Does not wait for navigation.
 * "Remember me" is always set explicitly to `rememberMe`; the option defaults to
 * `false`, matching the form's default (a user who leaves the box alone).
 */
export async function submitLogin(
  page: Page,
  { email, password }: Credentials,
  { rememberMe = false }: { rememberMe?: boolean } = {},
) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('checkbox', { name: 'Remember me' }).setChecked(rememberMe);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Logs in through the UI and waits for the dashboard. */
export async function loginAs(
  page: Page,
  credentials: Credentials,
  options?: { rememberMe?: boolean },
) {
  await page.goto('/login');
  await submitLogin(page, credentials, options);
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

/** The sidebar's account menu trigger (avatar, name, email); proves the user is signed in. */
export function accountMenu(page: Page) {
  return page.getByRole('button', { name: /^Account menu for / });
}

/** Signs out through the account menu at the bottom of the sidebar. */
export async function signOut(page: Page) {
  await accountMenu(page).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

/** Signs in through the API and returns the resulting storage state (cookies). */
export async function apiStorageState(
  request: APIRequestContext,
  credentials: Credentials,
): Promise<StorageState> {
  const res = await request.post('/api/auth/sign-in/email', {
    data: { ...credentials, rememberMe: true },
    headers: ORIGIN_HEADER,
  });
  expect(res.status(), `API sign-in for ${credentials.email}`).toBe(200);
  return request.storageState();
}

type WorkerFixtures = {
  /** Admin session, signed in once per worker via the API. Never sign it out. */
  adminState: StorageState;
};

type TestFixtures = {
  /** A page in a fresh context that is already signed in as the seeded admin. */
  adminPage: Page;
  /** API request context carrying the admin session cookies and a trusted Origin. */
  adminRequest: APIRequestContext;
};

export const test = base.extend<TestFixtures, WorkerFixtures>({
  adminState: [
    async ({ playwright }, use) => {
      const request = await playwright.request.newContext({ baseURL: WEB_URL });
      const state = await apiStorageState(request, admin);
      await request.dispose();
      await use(state);
    },
    { scope: 'worker' },
  ],

  adminPage: async ({ browser, adminState }, use) => {
    const context = await browser.newContext({ baseURL: WEB_URL, storageState: adminState });
    const page = await context.newPage();
    await use(page);
    await context.close();
  },

  adminRequest: async ({ playwright, adminState }, use) => {
    const request = await playwright.request.newContext({
      baseURL: WEB_URL,
      storageState: adminState,
      extraHTTPHeaders: ORIGIN_HEADER,
    });
    await use(request);
    await request.dispose();
  },
});
