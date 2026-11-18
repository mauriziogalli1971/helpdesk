import {
  admin,
  expect,
  loginAs,
  ORIGIN_HEADER,
  SESSION_COOKIE,
  test,
  WEB_URL,
  type StorageState,
} from './fixtures.js';

test.describe('Protected routes without a session', () => {
  for (const path of ['/', '/tickets', '/tickets/some-ticket-id', '/users']) {
    test(`${path} redirects to /login`, async ({ page }) => {
      await page.goto(path);

      await expect(page).toHaveURL('/login');
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    });
  }

  test('unknown routes show the public not-found page', async ({ page }) => {
    await page.goto(`/does-not-exist-${Date.now()}`);

    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  test('after a deep-link redirect, signing in lands on the dashboard', async ({ page }) => {
    // The app does not preserve the intended destination: login always goes to "/".
    await page.goto('/tickets');
    await expect(page).toHaveURL('/login');

    await loginAs(page, admin);
  });
});

test.describe('Session persistence', () => {
  test('survives a reload', async ({ adminPage }) => {
    await adminPage.goto('/tickets');
    await expect(adminPage.getByRole('heading', { name: 'Tickets' })).toBeVisible();

    await adminPage.reload();

    await expect(adminPage).toHaveURL('/tickets');
    await expect(adminPage.getByRole('heading', { name: 'Tickets' })).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('is shared with a new page in the same context', async ({ page }) => {
    await loginAs(page, admin);

    const second = await page.context().newPage();
    await second.goto('/tickets');

    await expect(second).toHaveURL('/tickets');
    await expect(second.getByRole('heading', { name: 'Tickets' })).toBeVisible();
  });

  test('is visible to the API through the session endpoint', async ({ adminRequest }) => {
    const res = await adminRequest.get('/api/auth/get-session');

    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.user.email).toBe(admin.email.toLowerCase());
    expect(body.user.role).toBe('admin');
  });
});

test.describe('Remember me', () => {
  /** Simulates a browser restart: session (non-persistent) cookies are dropped. */
  function afterBrowserRestart(state: StorageState): StorageState {
    return { cookies: state.cookies.filter((c) => c.expires > 0), origins: [] };
  }

  test('checked: persistent session cookie that survives a browser restart', async ({
    page,
    browser,
  }) => {
    await loginAs(page, admin, { rememberMe: true });

    const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
    expect(cookie, 'session cookie').toBeDefined();
    const sixDaysFromNow = Date.now() / 1000 + 6 * 24 * 60 * 60;
    expect(cookie!.expires).toBeGreaterThan(sixDaysFromNow);

    const restarted = await browser.newContext({
      baseURL: WEB_URL,
      storageState: afterBrowserRestart(await page.context().storageState()),
    });
    const restartedPage = await restarted.newPage();
    await restartedPage.goto('/tickets');
    await expect(restartedPage.getByRole('heading', { name: 'Tickets' })).toBeVisible();
    await restarted.close();
  });

  test('unchecked: session cookie that is gone after a browser restart', async ({
    page,
    browser,
  }) => {
    await loginAs(page, admin, { rememberMe: false });

    const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
    expect(cookie, 'session cookie').toBeDefined();
    expect(cookie!.expires).toBe(-1); // no Expires/Max-Age: dies with the browser

    // Still signed in for the current browser session.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

    const restarted = await browser.newContext({
      baseURL: WEB_URL,
      storageState: afterBrowserRestart(await page.context().storageState()),
    });
    const restartedPage = await restarted.newPage();
    await restartedPage.goto('/tickets');
    await expect(restartedPage).toHaveURL('/login');
    await restarted.close();
  });
});

// Each test signs in through the UI with its own session: signing out the
// shared worker session (adminPage / adminRequest) would break other tests.
test.describe('Sign out', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, admin);
  });

  test('redirects to the login page', async ({ page }) => {
    await page.getByRole('button', { name: 'Sign out' }).click();

    await expect(page).toHaveURL('/login');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    const cookie = (await page.context().cookies()).find((c) => c.name === SESSION_COOKIE);
    expect(cookie).toBeUndefined();
  });

  test('the back button does not restore access', async ({ page }) => {
    await page.getByRole('navigation').getByRole('link', { name: 'Tickets' }).click();
    await expect(page).toHaveURL('/tickets');

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/login');

    await page.goBack();
    await expect(page).toHaveURL('/login');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeHidden();
  });

  test('reloading or revisiting a protected route stays signed out', async ({ page }) => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/login');

    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

    await page.goto('/users');
    await expect(page).toHaveURL('/login');
  });

  test('the API no longer sees a session', async ({ page }) => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/login');

    const session = await page.request.get('/api/auth/get-session');
    expect(session.status()).toBe(200);
    expect(await session.json()).toBeNull();

    const update = await page.request.post('/api/auth/update-user', {
      data: { name: 'Should not apply' },
      headers: ORIGIN_HEADER,
    });
    expect(update.status()).toBe(401);
  });

  test('revokes the session server-side (old cookie is useless)', async ({ page, playwright }) => {
    const before = await page.context().storageState();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/login');

    const replay = await playwright.request.newContext({ baseURL: WEB_URL, storageState: before });
    const res = await replay.get('/api/auth/get-session');
    expect(res.status()).toBe(200);
    expect(await res.json()).toBeNull();
    await replay.dispose();
  });
});
