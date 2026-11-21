import type { CreateUserResponse, ListUsersResponse, UserSummary } from '@ticket/shared';
import type { Page } from '@playwright/test';
import {
  admin,
  agent,
  apiStorageState,
  expect,
  loginAs,
  ORIGIN_HEADER,
  test,
  WEB_URL,
} from './fixtures.js';

// Seed names from apps/api/prisma/seed.ts. Better Auth stores emails lowercased.
const seededAdmin = { name: 'Admin', email: admin.email.toLowerCase(), role: 'Admin' };
const seededAgent = { name: 'Agent', email: agent.email.toLowerCase(), role: 'Agent' };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const PUBLIC_USER_KEYS: (keyof UserSummary)[] = ['createdAt', 'email', 'id', 'name', 'role'];

// The DB is reset once per run, so every created user needs a unique email.
let userCounter = 0;
function newUser(prefix: string) {
  userCounter += 1;
  const suffix = `${Date.now()}-${userCounter}`;
  return {
    name: `E2E ${prefix} ${suffix}`,
    email: `${prefix}-${suffix}@example.com`,
    password: 'password123',
  };
}

/** Opens the "New user" dialog on /users and returns it. */
async function openCreateUserDialog(page: Page) {
  await page.goto('/users');
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function fillCreateUserForm(
  page: Page,
  { name, email, password }: { name: string; email: string; password: string },
) {
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Email', { exact: true }).fill(email);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
}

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

    for (const user of body.users) {
      expect(Object.keys(user).sort()).toEqual(PUBLIC_USER_KEYS);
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

test.describe('Create user (admin UI)', () => {
  test('creates an agent: the dialog closes and the new row appears', async ({ adminPage }) => {
    const user = newUser('ui-create');
    const dialog = await openCreateUserDialog(adminPage);

    await fillCreateUserForm(adminPage, user);
    await dialog.getByRole('button', { name: 'Create user' }).click();

    await expect(dialog).toBeHidden();
    const row = adminPage
      .getByRole('table', { name: 'Users' })
      .getByRole('row')
      .filter({ hasText: user.email });
    await expect(row.getByRole('cell')).toHaveText([user.name, user.email, 'Agent', /\S/]);
  });

  test('the created user can sign in and lands on the dashboard', async ({ adminPage, page }) => {
    const user = newUser('ui-signin');
    const dialog = await openCreateUserDialog(adminPage);
    await fillCreateUserForm(adminPage, user);
    await dialog.getByRole('button', { name: 'Create user' }).click();
    await expect(dialog).toBeHidden();

    // `page` is a separate, signed-out browser context.
    await loginAs(page, user);

    await expect(page).toHaveURL('/');
  });

  test('shows validation errors and sends no request for invalid input', async ({ adminPage }) => {
    const posts: string[] = [];
    adminPage.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/users') {
        posts.push(req.url());
      }
    });
    const dialog = await openCreateUserDialog(adminPage);

    await fillCreateUserForm(adminPage, {
      name: '  ab  ',
      email: 'not-an-email',
      password: 'short',
    });
    await dialog.getByRole('button', { name: 'Create user' }).click();

    await expect(dialog.getByText('Name must be at least 3 characters')).toBeVisible();
    await expect(dialog.getByText('Enter a valid email address')).toBeVisible();
    await expect(dialog.getByText('Password must be at least 8 characters')).toBeVisible();
    await expect(dialog.getByLabel('Email', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(dialog).toBeVisible();
    expect(posts).toEqual([]);
  });

  test('shows the server error for a duplicate email and keeps the dialog open', async ({
    adminPage,
  }) => {
    const dialog = await openCreateUserDialog(adminPage);

    await fillCreateUserForm(adminPage, {
      name: 'Duplicate Agent',
      email: agent.email,
      password: 'password123',
    });
    await dialog.getByRole('button', { name: 'Create user' }).click();

    await expect(dialog.getByRole('alert')).toHaveText('A user with this email already exists');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Create user' })).toBeEnabled();
  });
});

// adminRequest already sends ORIGIN_HEADER. Our own routes don't check Origin today,
// but sending it is harmless and keeps the requests browser-like.
test.describe('POST /api/users', () => {
  test('as admin creates an agent and returns only public fields', async ({ adminRequest }) => {
    const user = newUser('api-create');
    const mixedCaseEmail = `Api-Create-${user.email.slice('api-create-'.length)}`.replace(
      '@example.com',
      '@Example.COM',
    );

    const res = await adminRequest.post('/api/users', {
      data: { ...user, name: `  ${user.name}  `, email: mixedCaseEmail },
    });

    expect(res.status()).toBe(201);
    const body = (await res.json()) as CreateUserResponse;
    expect(Object.keys(body)).toEqual(['user']);
    expect(Object.keys(body.user).sort()).toEqual(PUBLIC_USER_KEYS);
    expect(body.user).toMatchObject({
      name: user.name,
      email: mixedCaseEmail.toLowerCase(),
      role: 'agent',
    });
    expect(body.user.id).toEqual(expect.any(String));
    expect(body.user.createdAt).toMatch(ISO_DATE);

    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(body.user);
  });

  test('with an invalid body returns 400 with details per field', async ({ adminRequest }) => {
    const res = await adminRequest.post('/api/users', {
      data: { name: '  ab  ', email: 'not-an-email', password: 'short' },
    });

    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error: string; details: { path: string[] }[] };
    expect(body.error).toBe('Validation failed');
    expect(body.details.map((issue) => issue.path.join('.')).sort()).toEqual([
      'email',
      'name',
      'password',
    ]);
  });

  test('with an existing email returns 409, regardless of case', async ({ adminRequest }) => {
    const user = newUser('api-dup');
    expect((await adminRequest.post('/api/users', { data: user })).status()).toBe(201);

    for (const email of [user.email, user.email.toUpperCase(), agent.email.toUpperCase()]) {
      const res = await adminRequest.post('/api/users', { data: { ...user, email } });

      expect(res.status(), email).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'A user with this email already exists' });
    }
  });

  test('without a session returns 401', async ({ request }) => {
    const res = await request.post('/api/users', {
      data: newUser('api-anon'),
      headers: ORIGIN_HEADER,
    });

    expect(res.status()).toBe(401);
  });

  test('as agent returns 403', async ({ playwright }) => {
    const request = await playwright.request.newContext({
      baseURL: WEB_URL,
      extraHTTPHeaders: ORIGIN_HEADER,
    });
    await apiStorageState(request, agent);

    const res = await request.post('/api/users', { data: newUser('api-agent') });

    expect(res.status()).toBe(403);
    await request.dispose();
  });
});
