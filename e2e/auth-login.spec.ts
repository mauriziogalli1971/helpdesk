import { admin, expect, submitLogin, test } from './fixtures.js';

// Sign-in through the login page against the real Better Auth server: a wrong password is
// rejected, the admin lands on the dashboard, and the email is matched case-insensitively and
// without surrounding whitespace.
// Unit/component tests cover: form rendering, password visibility, client-side validation,
// unknown-email error, error clearing, pending state, already-signed-in redirect.

test.describe('Login page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
  });

  test('shows an error for a wrong password', async ({ page }) => {
    await submitLogin(page, { email: admin.email, password: `wrong-${Date.now()}` });

    await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
    await expect(page).toHaveURL('/login');
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  });

  test.describe('successful sign-in', () => {
    test('admin lands on the dashboard', async ({ page }) => {
      await submitLogin(page, admin);

      await expect(page).toHaveURL('/');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
      await expect(page.getByText(admin.email.toLowerCase())).toBeVisible();
    });

    test('email is case-insensitive', async ({ page }) => {
      await submitLogin(page, { ...admin, email: admin.email.toUpperCase() });

      await expect(page).toHaveURL('/');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    });

    test('surrounding whitespace in the email is ignored', async ({ page }) => {
      // <input type="email"> strips leading/trailing whitespace from its value.
      await submitLogin(page, { ...admin, email: `  ${admin.email}  ` });

      await expect(page).toHaveURL('/');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    });
  });
});
