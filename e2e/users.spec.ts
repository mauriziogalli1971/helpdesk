import type {
  CreateUserResponse,
  DeleteUserResponse,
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
// `actions` is the Actions cell text: admins can't be deleted, so they only get Edit.
// Never delete these two: other specs sign in as them.
const seededAdmin = {
  name: 'Admin',
  email: admin.email.toLowerCase(),
  role: 'Admin',
  actions: 'Edit',
};
const seededAgent = {
  name: 'Agent',
  email: agent.email.toLowerCase(),
  role: 'Agent',
  actions: 'EditDelete',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const PUBLIC_USER_KEYS: (keyof UserSummary)[] = [
  'createdAt',
  'deletedAt',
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

/** Opens the "Delete user" confirmation for the row of `name` on /users and returns it. */
async function openDeleteUserDialog(page: Page, name: string) {
  await page.goto('/users');
  await page.getByRole('button', { name: `Delete ${name}`, exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete user' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Soft-deletes a user through the API (as admin) and returns the response body. */
async function deleteUser(adminRequest: APIRequestContext, id: string) {
  const res = await adminRequest.delete(`/api/users/${id}`);
  expect(res.status(), `delete ${id}`).toBe(200);
  return (await res.json()) as DeleteUserResponse;
}

/** The /users table row that contains `email`. */
function userRow(page: Page, email: string) {
  return page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: email });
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
        user.actions,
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
      // Other tests may have soft-deleted users: deletedAt is null or an ISO date.
      if (user.deletedAt !== null) expect(user.deletedAt).toMatch(ISO_DATE);
    }

    expect(body.users).toContainEqual(
      expect.objectContaining({
        name: 'Admin',
        email: seededAdmin.email,
        role: 'admin',
        deletedAt: null,
      }),
    );
    expect(body.users).toContainEqual(
      expect.objectContaining({
        name: 'Agent',
        email: seededAgent.email,
        role: 'agent',
        deletedAt: null,
      }),
    );

    // Deleted users come after all active ones; among active users, admins come first.
    const states = body.users.map((u) => (u.deletedAt === null ? 'active' : 'deleted'));
    const deletedFrom = states.includes('deleted') ? states.indexOf('deleted') : states.length;
    expect(states.slice(deletedFrom)).not.toContain('active');
    const roles = body.users.slice(0, deletedFrom).map((u) => String(u.role));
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
      'EditDelete',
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
      deletedAt: null,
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
      deletedAt: null,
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

test.describe('Delete user (admin UI)', () => {
  test('only active agents have a Delete button, admins do not', async ({ adminPage }) => {
    await adminPage.goto('/users');

    const adminRow = userRow(adminPage, seededAdmin.email);
    await expect(adminRow.getByRole('button', { name: `Edit ${seededAdmin.name}` })).toBeVisible();
    await expect(adminRow.getByRole('button', { name: /^Delete/ })).toHaveCount(0);

    // Only check it exists: the seeded agent must never be deleted.
    await expect(
      userRow(adminPage, seededAgent.email).getByRole('button', {
        name: `Delete ${seededAgent.name}`,
        exact: true,
      }),
    ).toBeVisible();
  });

  test('requires the exact name, then removes the row from the table', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'ui-delete');
    const dialog = await openDeleteUserDialog(adminPage, user.name);
    const input = dialog.getByLabel("Type the user's name to confirm", { exact: true });
    const confirm = dialog.getByRole('button', { name: 'Delete user' });

    await expect(dialog).toHaveAccessibleDescription(
      `${user.name} will be signed out and can no longer sign in. Their record is kept. ` +
        `Type ${user.name} to confirm.`,
    );
    await expect(input).toHaveValue('');
    await expect(confirm).toBeDisabled();
    await input.fill(user.name.slice(0, -1));
    await expect(confirm).toBeDisabled();
    await input.fill(user.name.toLowerCase());
    await expect(confirm).toBeDisabled();
    await input.fill(user.name);
    await expect(confirm).toBeEnabled();
    await confirm.click();

    await expect(dialog).toBeHidden();
    // Deleted users are hidden by default.
    await expect(userRow(adminPage, user.email)).toHaveCount(0);
  });

  test('"Show deleted users" toggles deleted rows, shown without actions', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'ui-show-deleted');
    await deleteUser(adminRequest, user.id);
    await adminPage.goto('/users');
    const showDeleted = adminPage.getByRole('checkbox', { name: 'Show deleted users' });
    const row = userRow(adminPage, user.email);

    // Wait for the list before asserting the deleted row is absent.
    await expect(userRow(adminPage, seededAdmin.email)).toBeVisible();
    await expect(showDeleted).not.toBeChecked();
    await expect(row).toHaveCount(0);

    await showDeleted.check();
    await expect(showDeleted).toBeChecked();
    await expect(row.getByRole('cell')).toHaveText([
      `${user.name}Deleted`,
      user.email,
      'Agent',
      /\S/,
      /\S/,
      '',
    ]);
    await expect(row.getByRole('button')).toHaveCount(0);

    await showDeleted.uncheck();
    await expect(showDeleted).not.toBeChecked();
    await expect(row).toHaveCount(0);
  });

  test('Cancel closes the dialog and keeps the user active', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'ui-delete-cancel');
    const dialog = await openDeleteUserDialog(adminPage, user.name);

    await dialog.getByLabel("Type the user's name to confirm", { exact: true }).fill(user.name);
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await expect(dialog).toBeHidden();
    const row = userRow(adminPage, user.email);
    await expect(row.getByRole('cell').first()).toHaveText(user.name);
    await expect(row.getByRole('button', { name: `Delete ${user.name}` })).toBeVisible();
  });

  test('shows the server error in the dialog and keeps it open', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'ui-delete-error');
    const dialog = await openDeleteUserDialog(adminPage, user.name);
    // Deleted elsewhere while the dialog is open: the API answers 409.
    await deleteUser(adminRequest, user.id);

    await dialog.getByLabel("Type the user's name to confirm", { exact: true }).fill(user.name);
    await dialog.getByRole('button', { name: 'Delete user' }).click();

    await expect(dialog.getByRole('alert')).toHaveText('User is already deleted');
    await expect(dialog).toBeVisible();
  });

  test('a deleted user sees "Invalid email or password" on the login page', async ({
    adminRequest,
    page,
  }) => {
    const user = await createUser(adminRequest, 'ui-deleted-login');
    await deleteUser(adminRequest, user.id);

    // `page` is a separate, signed-out browser context.
    await page.goto('/login');
    await submitLogin(page, user);

    await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
    await expect(page).toHaveURL('/login');
  });
});

test.describe('DELETE /api/users/:id', () => {
  test('as admin soft-deletes an agent and lists it after the active users', async ({
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'api-delete');

    const res = await adminRequest.delete(`/api/users/${user.id}`);

    expect(res.status()).toBe(200);
    const body = (await res.json()) as DeleteUserResponse;
    expect(Object.keys(body)).toEqual(['user']);
    expect(Object.keys(body.user).sort()).toEqual(PUBLIC_USER_KEYS);
    expect(body.user).toMatchObject({
      id: user.id,
      name: user.name,
      email: user.email,
      role: 'agent',
      createdAt: user.createdAt,
    });
    expect(body.user.deletedAt).toMatch(ISO_DATE);
    expect(new Date(body.user.deletedAt!).toISOString()).toBe(body.user.deletedAt);

    const { users } = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(users).toContainEqual(body.user);
    const index = users.findIndex((u) => u.id === user.id);
    const lastActive = users.map((u) => u.deletedAt).lastIndexOf(null);
    expect(index).toBeGreaterThan(lastActive);
  });

  test('the deleted user can no longer sign in', async ({ adminRequest, playwright }) => {
    const user = await createUser(adminRequest, 'api-delete-signin');
    expect(await signInStatus(playwright, user)).toBe(200);

    await deleteUser(adminRequest, user.id);

    expect(await signInStatus(playwright, user)).toBe(401);
  });

  test("revokes the user's existing sessions", async ({ adminRequest, playwright }) => {
    const user = await createUser(adminRequest, 'api-delete-revoke');
    const userRequest = await playwright.request.newContext({ baseURL: WEB_URL });
    await apiStorageState(userRequest, user);
    const before = await userRequest.get('/api/auth/get-session');
    expect((await before.json())?.user.email).toBe(user.email);
    // Signed in as an agent: authenticated, but not allowed.
    expect((await userRequest.get('/api/users')).status()).toBe(403);

    await deleteUser(adminRequest, user.id);

    const after = await userRequest.get('/api/auth/get-session');
    expect(after.status()).toBe(200);
    expect(await after.json()).toBeNull();
    // requireAuth now rejects the old cookie before the role check.
    expect((await userRequest.get('/api/users')).status()).toBe(401);
    await userRequest.dispose();
  });

  test('the own admin account returns 400', async ({ adminRequest }) => {
    const session = await (await adminRequest.get('/api/auth/get-session')).json();
    const adminId = session.user.id as string;

    const res = await adminRequest.delete(`/api/users/${adminId}`);

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: "Admins can't be deleted" });
    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(expect.objectContaining({ id: adminId, deletedAt: null }));
  });

  test('another admin returns 400', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-delete-admin');
    const promote = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: user.name, email: user.email, role: 'admin' },
    });
    expect(promote.status()).toBe(200);

    const res = await adminRequest.delete(`/api/users/${user.id}`);

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: "Admins can't be deleted" });
    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(
      expect.objectContaining({ id: user.id, role: 'admin', deletedAt: null }),
    );
  });

  test('with an unknown id returns 404', async ({ adminRequest }) => {
    const res = await adminRequest.delete(`/api/users/does-not-exist-${Date.now()}`);

    expect(res.status()).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'User not found' });
  });

  test('an already deleted user returns 409', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-delete-twice');
    const { user: deleted } = await deleteUser(adminRequest, user.id);

    const res = await adminRequest.delete(`/api/users/${user.id}`);

    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'User is already deleted' });
    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(deleted);
  });

  test('without a session returns 401', async ({ request }) => {
    const res = await request.delete('/api/users/any-id', { headers: ORIGIN_HEADER });

    expect(res.status()).toBe(401);
  });

  test('as agent returns 403 and deletes nothing', async ({ adminRequest, playwright }) => {
    const user = await createUser(adminRequest, 'api-delete-agent');
    const request = await playwright.request.newContext({
      baseURL: WEB_URL,
      extraHTTPHeaders: ORIGIN_HEADER,
    });
    await apiStorageState(request, agent);

    const res = await request.delete(`/api/users/${user.id}`);

    expect(res.status()).toBe(403);
    await request.dispose();
    const list = (await (await adminRequest.get('/api/users')).json()) as ListUsersResponse;
    expect(list.users).toContainEqual(expect.objectContaining({ id: user.id, deletedAt: null }));
  });
});

test.describe('Deleted users (API)', () => {
  test('PATCH returns 409', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-deleted-patch');
    await deleteUser(adminRequest, user.id);

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: `${user.name} renamed`, email: user.email, role: 'agent' },
    });

    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ error: "Deleted users can't be edited" });
  });

  test('POST /api/users with their email still returns 409', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-deleted-email');
    await deleteUser(adminRequest, user.id);

    for (const email of [user.email, user.email.toUpperCase()]) {
      const res = await adminRequest.post('/api/users', {
        data: { name: 'Reused Email', email, password: 'password123' },
      });

      expect(res.status(), email).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'A user with this email already exists' });
    }
  });
});
