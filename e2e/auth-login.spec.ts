import { admin, expect, submitLogin, test } from './fixtures.js';

test.describe('Login page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
  });

  test('renders the sign-in form with "Remember me" unchecked', async ({ page }) => {
    await expect(page.getByText('Sign in to your account')).toBeVisible();
    await expect(page.getByLabel('Email', { exact: true })).toBeEmpty();
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password');
    await expect(page.getByRole('checkbox', { name: 'Remember me' })).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    await expect(page.getByRole('alert')).toBeHidden();
  });

  test('toggles password visibility', async ({ page }) => {
    const password = page.getByLabel('Password', { exact: true });
    await password.fill('secret');

    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(password).toHaveAttribute('type', 'password');
  });

  test.describe('client-side validation', () => {
    test('requires email and password', async ({ page }) => {
      await page.getByRole('button', { name: 'Sign in' }).click();

      await expect(page.getByText('Enter a valid email address')).toBeVisible();
      await expect(page.getByText('Password is required')).toBeVisible();
      await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute(
        'aria-invalid',
        'true',
      );
      await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
        'aria-invalid',
        'true',
      );
      await expect(page).toHaveURL('/login');
    });

    test('rejects a malformed email without calling the server', async ({ page }) => {
      let signInCalls = 0;
      page.on('request', (req) => {
        if (req.url().includes('/api/auth/sign-in')) signInCalls++;
      });

      await submitLogin(page, { email: 'not-an-email', password: 'whatever' });

      await expect(page.getByText('Enter a valid email address')).toBeVisible();
      await expect(page.getByText('Password is required')).toBeHidden();
      await expect(page.getByRole('alert')).toBeHidden();
      await expect(page).toHaveURL('/login');
      expect(signInCalls).toBe(0);
    });

    test('requires a password when the email is valid', async ({ page }) => {
      await page.getByLabel('Email', { exact: true }).fill(admin.email);
      await page.getByRole('button', { name: 'Sign in' }).click();

      await expect(page.getByText('Password is required')).toBeVisible();
      await expect(page.getByText('Enter a valid email address')).toBeHidden();
    });

    test('clears a field error once the value is corrected', async ({ page }) => {
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByText('Enter a valid email address')).toBeVisible();

      await page.getByLabel('Email', { exact: true }).fill(admin.email);
      await expect(page.getByText('Enter a valid email address')).toBeHidden();
      await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute(
        'aria-invalid',
        'false',
      );
    });
  });

  test.describe('server-side rejection', () => {
    test('shows an error for a wrong password', async ({ page }) => {
      await submitLogin(page, { email: admin.email, password: `wrong-${Date.now()}` });

      await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
      await expect(page).toHaveURL('/login');
      await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    });

    test('shows the same error for an unknown email', async ({ page }) => {
      await submitLogin(page, {
        email: `nobody-${Date.now()}@example.com`,
        password: 'password123',
      });

      await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
      await expect(page).toHaveURL('/login');
    });

    test('clears the error after a subsequent successful sign-in', async ({ page }) => {
      await submitLogin(page, { email: admin.email, password: `wrong-${Date.now()}` });
      await expect(page.getByRole('alert')).toHaveText('Invalid email or password');

      await submitLogin(page, admin);

      await expect(page).toHaveURL('/');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
      await expect(page.getByRole('alert')).toBeHidden();
    });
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

    test('disables the submit button while the request is pending', async ({ page }) => {
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/api/auth/sign-in/email', async (route) => {
        await released;
        await route.continue();
      });

      await submitLogin(page, admin);

      await expect(page.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
      release();
      await expect(page).toHaveURL('/');
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    });
  });
});

test.describe('Login page when already signed in', () => {
  test('redirects to the dashboard', async ({ adminPage }) => {
    await adminPage.goto('/login');

    await expect(adminPage).toHaveURL('/');
    await expect(adminPage.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });
});
