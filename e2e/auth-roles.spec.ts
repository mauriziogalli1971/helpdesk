import { agent, expect, loginAs, test } from './fixtures.js';

test.describe('Admin role', () => {
  test('sees every nav item, including Users', async ({ adminPage }) => {
    await adminPage.goto('/');
    const nav = adminPage.getByRole('navigation');

    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Tickets' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Users' })).toBeVisible();
  });

  test('can open the Users page from the nav', async ({ adminPage }) => {
    await adminPage.goto('/');
    await adminPage.getByRole('navigation').getByRole('link', { name: 'Users' }).click();

    await expect(adminPage).toHaveURL('/users');
    await expect(adminPage.getByRole('heading', { name: 'Users' })).toBeVisible();
  });

  test('can deep-link to /users', async ({ adminPage }) => {
    await adminPage.goto('/users');

    await expect(adminPage).toHaveURL('/users');
    await expect(adminPage.getByRole('heading', { name: 'Users' })).toBeVisible();
  });
});

test.describe('Agent role', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, agent);
  });

  test('does not see admin-only nav items', async ({ page }) => {
    const nav = page.getByRole('navigation');

    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Tickets' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Users' })).toHaveCount(0);
  });

  test('is redirected from /users to the dashboard', async ({ page }) => {
    await page.goto('/users');

    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Users' })).toBeHidden();
  });

  test('session reports the agent role', async ({ page }) => {
    const res = await page.request.get('/api/auth/get-session');

    expect(res.status()).toBe(200);
    expect((await res.json()).user.role).toBe('agent');
  });
});
