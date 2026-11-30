import type {
  CreateUserResponse,
  DeleteUserResponse,
  ListUsersResponse,
  UpdateUserResponse,
  UserSummary,
} from '@ticket/shared';
import type { APIRequestContext, PlaywrightWorkerArgs } from '@playwright/test';
import {
  admin,
  agent,
  apiStorageState,
  type Credentials,
  expect,
  ORIGIN_HEADER,
  test,
  WEB_URL,
} from './fixtures.js';

// The users API against the real DB and Better Auth: list order and public fields, create/edit/
// soft-delete status codes and bodies, unique emails (case-insensitive, kept after deletion),
// password changes and deletion revoking sessions, admins can't be deleted or demote themselves.
// UI happy paths: user-management.spec.ts.
// Unit/component tests cover: the Users page (order, loading, errors), the create/edit/delete
// dialogs (validation, server errors, type-the-name rule, cancel), the "Show deleted users"
// toggle and the deleted-user login error.

// Seed names from apps/api/prisma/seed.ts. Better Auth stores emails lowercased.
// Never delete these two: other specs sign in as them.
const seededAdmin = { name: 'Admin', email: admin.email.toLowerCase() };
const seededAgent = { name: 'Agent', email: agent.email.toLowerCase() };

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

/** Soft-deletes a user through the API (as admin) and returns the response body. */
async function deleteUser(adminRequest: APIRequestContext, id: string) {
  const res = await adminRequest.delete(`/api/users/${id}`);
  expect(res.status(), `delete ${id}`).toBe(200);
  return (await res.json()) as DeleteUserResponse;
}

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

  // The users router applies `requireAuth` + `requireRole(Role.Admin)` with one `router.use` for
  // every method, so the 401 and 403 are checked once, here, not per route.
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

  test('with an invalid body returns 400', async ({ adminRequest }) => {
    const res = await adminRequest.post('/api/users', {
      data: { ...newUser('api-invalid'), email: 'not-an-email' },
    });

    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error: string; details: { path: string[] }[] };
    expect(body.error).toBe('Validation failed');
    expect(body.details.map((issue) => issue.path.join('.'))).toEqual(['email']);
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

  test('with an invalid body returns 400', async ({ adminRequest }) => {
    const user = await createUser(adminRequest, 'api-edit-invalid');

    const res = await adminRequest.patch(`/api/users/${user.id}`, {
      data: { name: user.name, email: user.email, role: 'owner' },
    });

    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error: string; details: { path: string[] }[] };
    expect(body.error).toBe('Validation failed');
    expect(body.details.map((issue) => issue.path.join('.'))).toEqual(['role']);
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
