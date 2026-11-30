import { admin, agent, apiStorageState, expect, ORIGIN_HEADER, test, WEB_URL } from './fixtures.js';

// Better Auth's HTTP endpoints against the real server: get-session and protected endpoints
// without a session, sign-in (role in the response, same 401 for wrong password / unknown email,
// untrusted Origin rejected), sign-up disabled, and the role can't be changed via update-user.
// Unit/component tests cover: none of this (every case needs the real auth server).
// Note: Better Auth rate limiting is disabled outside production (auth.ts), so it
// is intentionally not covered here.

test.describe('Auth API without a session', () => {
  test('get-session returns null', async ({ request }) => {
    const res = await request.get('/api/auth/get-session');

    expect(res.status()).toBe(200);
    expect(await res.json()).toBeNull();
  });

  test('session-protected endpoints return 401', async ({ request }) => {
    const res = await request.post('/api/auth/update-user', {
      data: { name: 'Anonymous' },
      headers: ORIGIN_HEADER,
    });

    expect(res.status()).toBe(401);
  });
});

test.describe('Sign-in API', () => {
  test('accepts valid credentials and returns the user with its role', async ({ request }) => {
    const res = await request.post('/api/auth/sign-in/email', {
      data: { email: admin.email, password: admin.password },
      headers: ORIGIN_HEADER,
    });

    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.user.email).toBe(admin.email.toLowerCase());
    expect(body.user.role).toBe('admin');
    expect(body.user).not.toHaveProperty('password');
  });

  test('rejects a wrong password with 401', async ({ request }) => {
    const res = await request.post('/api/auth/sign-in/email', {
      data: { email: admin.email, password: `wrong-${Date.now()}` },
      headers: ORIGIN_HEADER,
    });

    expect(res.status()).toBe(401);
    expect((await res.json()).code).toBe('INVALID_EMAIL_OR_PASSWORD');
  });

  test('rejects an unknown email with the same 401', async ({ request }) => {
    const res = await request.post('/api/auth/sign-in/email', {
      data: { email: `nobody-${Date.now()}@example.com`, password: 'password123' },
      headers: ORIGIN_HEADER,
    });

    expect(res.status()).toBe(401);
    expect((await res.json()).code).toBe('INVALID_EMAIL_OR_PASSWORD');
  });

  // auth.ts keeps the origin/CSRF checks on explicitly (Better Auth would
  // otherwise disable them under NODE_ENV=test).
  test('rejects requests from an untrusted origin (CSRF)', async ({ request }) => {
    const res = await request.post('/api/auth/sign-in/email', {
      data: { email: admin.email, password: admin.password },
      headers: { Origin: 'http://evil.example' },
    });

    expect(res.status()).toBe(403);
  });
});

test.describe('Sign-up API', () => {
  test('is disabled and creates no user', async ({ request }) => {
    const email = `signup-${Date.now()}@example.com`;
    const password = 'password123';

    const signUp = await request.post('/api/auth/sign-up/email', {
      data: { name: 'Self Registered', email, password },
      headers: ORIGIN_HEADER,
    });
    expect(signUp.status()).toBe(400);
    expect((await signUp.json()).code).toBe('EMAIL_PASSWORD_SIGN_UP_DISABLED');

    const signIn = await request.post('/api/auth/sign-in/email', {
      data: { email, password },
      headers: ORIGIN_HEADER,
    });
    expect(signIn.status()).toBe(401);
  });
});

test.describe('Role is server-owned', () => {
  test('admin cannot change their own role via update-user', async ({ adminRequest }) => {
    const res = await adminRequest.post('/api/auth/update-user', { data: { role: 'agent' } });
    expect(res.status()).toBe(400);

    const session = await adminRequest.get('/api/auth/get-session');
    expect((await session.json()).user.role).toBe('admin');
  });

  test('agent cannot promote themselves via update-user', async ({ playwright }) => {
    const request = await playwright.request.newContext({
      baseURL: WEB_URL,
      extraHTTPHeaders: ORIGIN_HEADER,
    });
    await apiStorageState(request, agent);

    const res = await request.post('/api/auth/update-user', { data: { role: 'admin' } });
    expect(res.status()).toBe(400);

    const session = await request.get('/api/auth/get-session');
    expect((await session.json()).user.role).toBe('agent');
    await request.dispose();
  });
});
