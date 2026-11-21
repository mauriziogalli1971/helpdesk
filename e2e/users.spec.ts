import type {
  CreateUserResponse,
  ListUsersResponse,
  UpdateUserResponse,
  UserSummary,
} from '@ticket/shared';
import type { APIRequestContext, Page, PlaywrightWorkerArgs } from '@playwright/test';
import {
  admin,
  agent,
  apiStorageState,
  type Credentials,
  expect,
  loginAs,
  ORIGIN_HEADER,
  submitLogin,
  test,
  WEB_URL,
} from './fixtures.js';

// Seed names from apps/api/prisma/seed.ts. Better Auth stores emails lowercased.
const seededAdmin = { name: 'Admin', email: admin.email.toLowerCase(), role: 'Admin' };
const seededAgent = { name: 'Agent', email: agent.email.toLowerCase(), role: 'Agent' };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const PUBLIC_USER_KEYS: (keyof UserSummary)[] = [
  'createdAt',
  'email',
  'id',
  'name',
  'role',
  'updatedAt',
];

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

/** Creates an agent through the API (as admin) and returns it with its password. */
async function createUser(adminRequest: APIRequestContext, prefix: string) {
  const input = newUser(prefix);
  const res = await adminRequest.post('/api/users', { data: input });
  expect(res.status(), `create ${input.email}`).toBe(201);
  const { user } = (await res.json()) as CreateUserResponse;
  return { ...user, password: input.password };
}

/** Status of an API sign-in attempt from a fresh, signed-out context. */
async function signInStatus(
  playwright: PlaywrightWorkerArgs['playwright'],
  credentials: Credentials,
) {
  const request = await playwright.request.newContext({ baseURL: WEB_URL });
  const res = await request.post('/api/auth/sign-in/email', {
    data: credentials,
    headers: ORIGIN_HEADER,
  });
  const status = res.status();
  await request.dispose();
  return status;
}

/** Opens the "Edit user" dialog for the row of `name` on /users and returns it. */
async function openEditUserDialog(page: Page, name: string) {
  await page.goto('/users');
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit user' });
  await expect(dialog).toBeVisible();
  return dialog;
}

// Agent redirect away from /users (UI) is covered in auth-roles.spec.ts.

test.describe('Users page (admin)', () => {
  test('lists the seeded users with name, email, role, dates and an edit action', async ({
    adminPage,
  }) => {
    await adminPage.goto('/users');
    const table = adminPage.getByRole('table', { name: 'Users' });

    await expect(table.getByRole('columnheader')).toHaveText([
      'Name',
      'Email',
      'Role',
      'Created',
      'Updated',
      'Actions',
    ]);

    for (const user of [seededAdmin, seededAgent]) {
      const row = table.getByRole('row').filter({ hasText: user.email });
      await expect(row.getByRole('cell')).toHaveText([
        user.name,
        user.email,
        user.role,
        /\S/,
        /\S/,
        'Edit',
      ]);
      const times = row.locator('time');
      await expect(times).toHaveCount(2);
      await expect(times.nth(0)).toHaveAttribute('datetime', ISO_DATE);
      await expect(times.nth(1)).toHaveAttribute('datetime', ISO_DATE);
      await expect(row.getByRole('button', { name: `Edit ${user.name}` })).toBeVisible();
    }
  });

  test('lists admins before agents', async ({ adminPage }) => {
    await adminPage.goto('/users');
    const rows = adminPage.getByRole('table', { name: 'Users' }).getByRole('row');

    await expect(rows).toContainText([seededAdmin.email, seededAgent.email]);
  });

  test('shows the same created and updated dates as the API', async ({ adminPage }) => {
    const res = await adminPage.request.get('/api/users');
    const { users } = (await res.json()) as ListUsersResponse;
    const apiAdmin = users.find((u) => u.email === seededAdmin.email);
    expect(apiAdmin, 'admin in API response').toBeDefined();

    await adminPage.goto('/users');
    const row = adminPage
      .getByRole('table', { name: 'Users' })
      .getByRole('row')
      .filter({ hasText: seededAdmin.email });

    await expect(row.locator('time').nth(0)).toHaveAttribute('datetime', apiAdmin!.createdAt);
    await expect(row.locator('time').nth(1)).toHaveAttribute('datetime', apiAdmin!.updatedAt);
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
      expect(user.updatedAt).toMatch(ISO_DATE);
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
    await expect(row.getByRole('cell')).toHaveText([
      user.name,
      user.email,
      'Agent',
      /\S/,
      /\S/,
      'Edit',
    ]);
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
    expect(body.user.updatedAt).toMatch(ISO_DATE);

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

test.describe('Edit user (admin UI)', () => {
  test('changes name and role: the dialog closes and the row is updated', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'ui-edit');
    const newName = `${user.name} renamed`;
    const dialog = await openEditUserDialog(adminPage, user.name);

    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(user.name);
    await dialog.getByLabel('Name', { exact: true }).fill(newName);
    await dialog.getByRole('combobox', { name: 'Role' }).click();
    await adminPage.getByRole('option', { name: 'Admin' }).click();
    // toContainText: Base UI's Select.Icon adds a hidden '▼' text node to the trigger.
    await expect(dialog.getByRole('combobox', { name: 'Role' })).toContainText('Admin');
    await dialog.getByRole('button', { name: 'Save changes' }).click();

    await expect(dialog).toBeHidden();
    const row = adminPage
      .getByRole('table', { name: 'Users' })
      .getByRole('row')
      .filter({ hasText: user.email });
    await expect(row.getByRole('cell')).toHaveText([
      newName,
      user.email,
      'Admin',
      /\S/,
      /\S/,
      'Edit',
    ]);
  });

  test('a new password replaces the old one for sign-in', async ({
    adminPage,
    adminRequest,
    page,
  }) => {
    const user = await createUser(adminRequest, 'ui-password');
    const newPassword = `new-${Date.now()}`;
    const dialog = await openEditUserDialog(adminPage, user.name);

    await expect(dialog.getByText('Leave blank to keep the current password.')).toBeVisible();
    await dialog.getByLabel('New password', { exact: true }).fill(newPassword);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();

    // `page` is a separate, signed-out browser context.
    await page.goto('/login');
    await submitLogin(page, { email: user.email, password: user.password });
    await expect(page.getByRole('alert')).toHaveText('Invalid email or password');

    await loginAs(page, { email: user.email, password: newPassword });
  });

  test('shows the server error for a duplicate email and keeps the dialog open', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'ui-edit-dup');
    const dialog = await openEditUserDialog(adminPage, user.name);

    await dialog.getByLabel('Email', { exact: true }).fill(agent.email);
    await dialog.getByRole('button', { name: 'Save changes' }).click();

    await expect(dialog.getByRole('alert')).toHaveText('A user with this email already exists');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });
});

test.describe('PATCH /api/users/:id', () => {
  test('as admin updates the user and returns only public fields', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-edit');
    const renamed = newUser('api-edited');
    const mixedCaseEmail = renamed.email.toUpperCase();

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: `  ${renamed.name}  `, email: mixedCaseEmail, role: 'admin' },
    });

    expect(res.status()).toBe(200);
    const body = (await res.json()) as UpdateUserResponse;
    expect(Object.keys(body)).toEqual(['user']);
    expect(Object.keys(body.user).sort()).toEqual(PUBLIC_USER_KEYS);
    expect(body.user).toMatchObject({
      id: user.id,
      name: renamed.name,
      email: mixedCaseEmail.toLowerCase(),
      role: 'admin',
      createdAt: user.createdAt,
    });
    expect(body.user.updatedAt).toMatch(ISO_DATE);
    expect(new Date(body.user.updatedAt).toISOString()).toBe(body.user.updatedAt);

    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(body.user);
  });

  test('keeping the own unchanged email is not a conflict', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-same-email');

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: user.name, email: user.email.toUpperCase(), role: 'agent' },
    });

    expect(res.status()).toBe(200);
  });

  test('with a password, the old one stops working and the new one signs in', async ({
    adminRequest,
    playwright,
  }) => {
    const user = await createUser(adminRequest, 'api-password');
    const newPassword = `new-${Date.now()}`;

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: user.name, email: user.email, role: 'agent', password: newPassword },
    });

    expect(res.status()).toBe(200);
    expect(await signInStatus(playwright, { email: user.email, password: user.password })).toBe(
      401,
    );
    expect(await signInStatus(playwright, { email: user.email, password: newPassword })).toBe(200);
  });

  for (const [label, password] of [
    ['a blank password', ''],
    ['no password', undefined],
  ] as const) {
    test(`with ${label} keeps the current password`, async ({ adminRequest, playwright }) => {
      const user = await createUser(adminRequest, 'api-keep-password');

      const res = await adminRequest.patch(`/api/users/${user.id}`, {
        data: { name: `${user.name} kept`, email: user.email, role: 'agent', password },
      });

      expect(res.status()).toBe(200);
      expect(await signInStatus(playwright, { email: user.email, password: user.password })).toBe(
        200,
      );
    });
  }

  test("a password change revokes the user's existing sessions", async ({
    adminRequest,
    playwright,
  }) => {
    const user = await createUser(adminRequest, 'api-revoke');
    const userRequest = await playwright.request.newContext({ baseURL: WEB_URL });
    await apiStorageState(userRequest, user);
    const before = await userRequest.get('/api/auth/get-session');
    expect((await before.json())?.user.email).toBe(user.email);

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: user.name, email: user.email, role: 'agent', password: `new-${Date.now()}` },
    });
    expect(res.status()).toBe(200);

    const after = await userRequest.get('/api/auth/get-session');
    expect(after.status()).toBe(200);
    expect(await after.json()).toBeNull();
    await userRequest.dispose();
  });

  test('without a password change the user stays signed in', async ({
    adminRequest,
    playwright,
  }) => {
    const user = await createUser(adminRequest, 'api-no-revoke');
    const userRequest = await playwright.request.newContext({ baseURL: WEB_URL });
    await apiStorageState(userRequest, user);

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: `${user.name} renamed`, email: user.email, role: 'agent' },
    });
    expect(res.status()).toBe(200);

    const session = await userRequest.get('/api/auth/get-session');
    expect((await session.json())?.user.name).toBe(`${user.name} renamed`);
    await userRequest.dispose();
  });

  test('with an invalid body returns 400 with details per field', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-edit-invalid');

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: '  ab  ', email: 'not-an-email', role: 'owner', password: 'short' },
    });

    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error: string; details: { path: string[] }[] };
    expect(body.error).toBe('Validation failed');
    expect(body.details.map((issue) => issue.path.join('.')).sort()).toEqual([
      'email',
      'name',
      'password',
      'role',
    ]);
  });

  test('with an unknown id returns 404', async ({ adminRequest }) => {
    const res = await adminRequest.patch(`/api/users/does-not-exist-${Date.now()}`, {
      data: { name: 'Nobody Here', email: newUser('api-404').email, role: 'agent' },
    });

    expect(res.status()).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'User not found' });
  });

  test("with another user's email returns 409, regardless of case", async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-edit-dup');

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: user.name, email: agent.email.toUpperCase(), role: 'agent' },
    });

    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'A user with this email already exists' });
  });

  test('an admin removing their own admin role returns 400 and changes nothing', async ({
    adminRequest,
  }) => {
    const session = await (await adminRequest.get('/api/auth/get-session')).json();
    const adminId = session.user.id as string;

    const res = await adminRequest.patch(`/api/users/${adminId}`, {
      data: { name: seededAdmin.name, email: seededAdmin.email, role: 'agent' },
    });

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: "You can't remove your own admin role" });
    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(
      expect.objectContaining({ id: adminId, email: seededAdmin.email, role: 'admin' }),
    );
  });

  test('without a session returns 401', async ({ request }) => {
    const res = await request.patch('/api/users/any-id', {
      data: { name: 'Anon User', email: newUser('api-edit-anon').email, role: 'agent' },
      headers: ORIGIN_HEADER,
    });

    expect(res.status()).toBe(401);
  });

  test('as agent returns 403', async ({ adminRequest, playwright }) => {
    const user = await createUser(adminRequest, 'api-edit-agent');
    const request = await playwright.request.newContext({
      baseURL: WEB_URL,
      extraHTTPHeaders: ORIGIN_HEADER,
    });
    await apiStorageState(request, agent);

    const res = await request.patch(`/api/users/${user.id}`, {
      data: { name: 'Hijacked Name', email: user.email, role: 'admin' },
    });

    expect(res.status()).toBe(403);
    await request.dispose();
  });
});
