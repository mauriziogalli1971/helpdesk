import type { ListUsersResponse, UserSummary } from '@ticket/shared';
import { admin, agent, apiStorageState, expect, test, WEB_URL } from './fixtures.js';

// Seed names from apps/api/prisma/seed.ts. Better Auth stores emails lowercased.
const seededAdmin = { name: 'Admin', email: admin.email.toLowerCase(), role: 'Admin' };
const seededAgent = { name: 'Agent', email: agent.email.toLowerCase(), role: 'Agent' };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Agent redirect away from /users (UI) is covered in auth-roles.spec.ts.

test.describe('Users page (admin)', () => {
  test('lists the seeded users with name, email, role and created date', async ({ adminPage }) => {
    await adminPage.goto('/users');
    const table = adminPage.getByRole('table', { name: 'Users' });

    await expect(table.getByRole('columnheader')).toHaveText(['Name', 'Email', 'Role', 'Created']);

    for (const user of [seededAdmin, seededAgent]) {
      const row = table.getByRole('row').filter({ hasText: user.email });
      await expect(row.getByRole('cell')).toHaveText([user.name, user.email, user.role, /\S/]);
      await expect(row.locator('time')).toHaveAttribute('datetime', ISO_DATE);
    }
  });

  test('lists admins before agents', async ({ adminPage }) => {
    await adminPage.goto('/users');
    const rows = adminPage.getByRole('table', { name: 'Users' }).getByRole('row');

    await expect(rows).toContainText([seededAdmin.email, seededAgent.email]);
  });

  test('shows the same created date as the API', async ({ adminPage }) => {
    const res = await adminPage.request.get('/api/users');
    const { users } = (await res.json()) as ListUsersResponse;
    const apiAdmin = users.find((u) => u.email === seededAdmin.email);
    expect(apiAdmin, 'admin in API response').toBeDefined();

    await adminPage.goto('/users');
    const row = adminPage
      .getByRole('table', { name: 'Users' })
      .getByRole('row')
      .filter({ hasText: seededAdmin.email });

    await expect(row.locator('time')).toHaveAttribute('datetime', apiAdmin!.createdAt);
  });

  test('is reachable from the nav and shows the table', async ({ adminPage }) => {
    await adminPage.goto('/');
    await adminPage.getByRole('navigation').getByRole('link', { name: 'Users' }).click();

    await expect(adminPage).toHaveURL('/users');
    await expect(adminPage.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible();
    await expect(
      adminPage
        .getByRole('table', { name: 'Users' })
        .getByRole('cell', { name: seededAdmin.email }),
    ).toBeVisible();
  });

  test('announces loading and marks the table busy until the list arrives', async ({
    adminPage,
  }) => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await adminPage.route('**/api/users', async (route) => {
      await released;
      await route.continue();
    });

    await adminPage.goto('/users');
    const table = adminPage.getByRole('table', { name: 'Users' });
    // The status is visually hidden (sr-only), so assert presence rather than visibility.
    const loadingStatus = adminPage.getByRole('status').filter({ hasText: 'Loading users…' });

    await expect(loadingStatus).toBeAttached();
    await expect(table).toHaveAttribute('aria-busy', 'true');
    release();
    await expect(table.getByRole('cell', { name: seededAdmin.email })).toBeVisible();
    await expect(loadingStatus).toHaveCount(0);
    await expect(table).toHaveAttribute('aria-busy', 'false');
  });

  test('shows an error alert when the API fails', async ({ adminPage }) => {
    await adminPage.route('**/api/users', (route) =>
      route.fulfill({ status: 500, json: { error: 'Internal server error' } }),
    );

    await adminPage.goto('/users');

    // React Query retries 5xx errors 3 times with backoff (~7 s) before failing.
    await expect(adminPage.getByRole('alert')).toHaveText(
      'Could not load users: Internal server error',
      { timeout: 15_000 },
    );
    await expect(adminPage.getByRole('table', { name: 'Users' })).toBeHidden();
  });
});

test.describe('GET /api/users', () => {
  test('as admin returns only public fields, ordered admins first', async ({ adminRequest }) => {
    const res = await adminRequest.get('/api/users');

    expect(res.status()).toBe(200);
    const body = (await res.json()) as ListUsersResponse;
    expect(Object.keys(body)).toEqual(['users']);

    const expectedKeys: (keyof UserSummary)[] = ['createdAt', 'email', 'id', 'name', 'role'];
    for (const user of body.users) {
      expect(Object.keys(user).sort()).toEqual(expectedKeys);
      expect(user.createdAt).toMatch(ISO_DATE);
      expect(new Date(user.createdAt).toISOString()).toBe(user.createdAt);
    }

    expect(body.users).toContainEqual(
      expect.objectContaining({ name: 'Admin', email: seededAdmin.email, role: 'admin' }),
    );
    expect(body.users).toContainEqual(
      expect.objectContaining({ name: 'Agent', email: seededAgent.email, role: 'agent' }),
    );

    const roles = body.users.map((u) => String(u.role));
    expect(roles.lastIndexOf('admin')).toBeLessThan(roles.indexOf('agent'));
  });

  test('without a session returns 401', async ({ request }) => {
    const res = await request.get('/api/users');

    expect(res.status()).toBe(401);
  });

  test('as agent returns 403', async ({ playwright }) => {
    const request = await playwright.request.newContext({ baseURL: WEB_URL });
    await apiStorageState(request, agent);

    const res = await request.get('/api/users');

    expect(res.status()).toBe(403);
    await request.dispose();
  });
});
