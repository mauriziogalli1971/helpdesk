import type { CreateUserResponse } from '@ticket/shared';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { admin, agent, expect, loginAs, submitLogin, test } from './fixtures.js';

// Happy paths for admin user management, driven through the UI the way an admin
// uses it. Error, validation and authorization cases live in users.spec.ts.
// Never edit or delete the seeded admin/agent: other specs sign in as them.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// The DB is reset once per run, so every created user needs a unique email.
let userCounter = 0;
function newUser(prefix: string) {
  userCounter += 1;
  const suffix = `${Date.now()}-${userCounter}`;
  return {
    name: `E2E ${prefix} ${suffix}`,
    email: `um-${prefix}-${suffix}@example.com`,
    password: 'password123',
  };
}

/** Creates an agent through the API (setup only, when creation isn't under test). */
async function createUser(adminRequest: APIRequestContext, prefix: string) {
  const input = newUser(prefix);
  const res = await adminRequest.post('/api/users', { data: input });
  expect(res.status(), `create ${input.email}`).toBe(201);
  const { user } = (await res.json()) as CreateUserResponse;
  return { ...user, password: input.password };
}

/** The /users table row that contains `email`. */
function userRow(page: Page, email: string) {
  return page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: email });
}

/** Asserts both date cells of a row hold a `<time>` with an ISO datetime and visible text. */
async function expectDates(row: Locator) {
  const times = row.locator('time');
  await expect(times).toHaveCount(2);
  for (const time of [times.nth(0), times.nth(1)]) {
    await expect(time).toHaveAttribute('datetime', ISO_DATE);
    await expect(time).toHaveText(/\S/);
  }
}

/** Creates an agent through the "New user" dialog on /users. */
async function createUserViaDialog(
  page: Page,
  { name, email, password }: { name: string; email: string; password: string },
) {
  await page.goto('/users');
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Email', { exact: true }).fill(email);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
  await dialog.getByRole('button', { name: 'Create user' }).click();

  await expect(dialog).toBeHidden();
}

/** Opens the "Edit user" dialog for `name` (on the current /users page) and returns it. */
async function openEditDialog(page: Page, name: string) {
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit user' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Picks a role in the edit dialog's Role select. */
async function chooseRole(page: Page, dialog: Locator, role: 'Admin' | 'Agent') {
  const select = dialog.getByRole('combobox', { name: 'Role' });
  await select.click();
  await page.getByRole('option', { name: role, exact: true }).click();
  // toContainText: Base UI's Select.Icon adds a hidden '▼' text node to the trigger.
  await expect(select).toContainText(role);
}

/** Soft-deletes `name` through the type-the-name confirmation (on the current /users page). */
async function deleteUserViaDialog(page: Page, name: string) {
  await page.getByRole('button', { name: `Delete ${name}`, exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete user' });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Type the user's name to confirm", { exact: true }).fill(name);
  const confirm = dialog.getByRole('button', { name: 'Delete user' });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(dialog).toBeHidden();
}

test.describe('User management (admin happy paths)', () => {
  test('create: a new agent appears in the list and can sign in', async ({ adminPage, page }) => {
    const user = newUser('create');

    await createUserViaDialog(adminPage, user);

    const row = userRow(adminPage, user.email);
    await expect(row.getByRole('cell')).toHaveText([
      user.name,
      user.email,
      'Agent',
      /\S/,
      /\S/,
      'EditDelete',
    ]);
    await expectDates(row);

    // `page` is a separate, signed-out browser context.
    await loginAs(page, user);
  });

  test('read: the list shows each user with their details and actions', async ({
    adminPage,
    adminRequest,
  }) => {
    const created = await createUser(adminRequest, 'read');
    // Seed names from apps/api/prisma/seed.ts; Better Auth stores emails lowercased.
    const expected = [
      { name: 'Admin', email: admin.email.toLowerCase(), role: 'Admin', canDelete: false },
      { name: 'Agent', email: agent.email.toLowerCase(), role: 'Agent', canDelete: true },
      { name: created.name, email: created.email, role: 'Agent', canDelete: true },
    ];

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

    for (const user of expected) {
      const row = userRow(adminPage, user.email);
      await expect(row.getByRole('cell')).toHaveText([
        user.name,
        user.email,
        user.role,
        /\S/,
        /\S/,
        user.canDelete ? 'EditDelete' : 'Edit',
      ]);
      await expectDates(row);
      await expect(
        row.getByRole('button', { name: `Edit ${user.name}`, exact: true }),
      ).toBeVisible();
      await expect(
        row.getByRole('button', { name: `Delete ${user.name}`, exact: true }),
      ).toHaveCount(user.canDelete ? 1 : 0);
    }
  });

  test('update: changing name, email and role is reflected in the row', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'update');
    const changed = newUser('updated');
    await adminPage.goto('/users');
    const updatedTime = userRow(adminPage, user.email).locator('time').nth(1);
    await expect(updatedTime).toHaveAttribute('datetime', user.updatedAt);

    const dialog = await openEditDialog(adminPage, user.name);
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(user.name);
    await expect(dialog.getByLabel('Email', { exact: true })).toHaveValue(user.email);
    await expect(dialog.getByRole('combobox', { name: 'Role' })).toContainText('Agent');
    await expect(dialog.getByLabel('New password', { exact: true })).toHaveValue('');

    await dialog.getByLabel('Name', { exact: true }).fill(changed.name);
    await dialog.getByLabel('Email', { exact: true }).fill(changed.email);
    await chooseRole(adminPage, dialog, 'Admin');
    await dialog.getByRole('button', { name: 'Save changes' }).click();

    await expect(dialog).toBeHidden();
    await expect(userRow(adminPage, user.email)).toHaveCount(0);
    const row = userRow(adminPage, changed.email);
    // Now an admin: Edit only, no Delete.
    await expect(row.getByRole('cell')).toHaveText([
      changed.name,
      changed.email,
      'Admin',
      /\S/,
      /\S/,
      'Edit',
    ]);
    await expectDates(row);
    await expect(row.locator('time').nth(0)).toHaveAttribute('datetime', user.createdAt);
    await expect(row.locator('time').nth(1)).not.toHaveAttribute('datetime', user.updatedAt);
  });

  test('update: a new password replaces the old one for sign-in', async ({
    adminPage,
    adminRequest,
    page,
  }) => {
    const user = await createUser(adminRequest, 'password');
    const newPassword = `new-${Date.now()}`;
    await adminPage.goto('/users');

    const dialog = await openEditDialog(adminPage, user.name);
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

  test('delete: the agent leaves the list and shows as deleted on request', async ({
    adminPage,
    adminRequest,
  }) => {
    const user = await createUser(adminRequest, 'delete');
    await adminPage.goto('/users');
    const row = userRow(adminPage, user.email);
    await expect(row).toBeVisible();

    await deleteUserViaDialog(adminPage, user.name);

    await expect(row).toHaveCount(0);
    await adminPage.getByRole('checkbox', { name: 'Show deleted users' }).check();
    await expect(row.getByRole('cell')).toHaveText([
      `${user.name}Deleted`,
      user.email,
      'Agent',
      /\S/,
      /\S/,
      '',
    ]);
    await expect(row.getByRole('button')).toHaveCount(0);
  });

  test('lifecycle: create, edit and delete an agent', async ({ adminPage }) => {
    const user = newUser('lifecycle');
    const renamed = `${user.name} renamed`;
    const row = userRow(adminPage, user.email);

    // Create
    await createUserViaDialog(adminPage, user);
    await expect(row.getByRole('cell').first()).toHaveText(user.name);
    await expect(row.getByRole('cell').nth(2)).toHaveText('Agent');

    // Edit
    const dialog = await openEditDialog(adminPage, user.name);
    await dialog.getByLabel('Name', { exact: true }).fill(renamed);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByRole('cell').first()).toHaveText(renamed);

    // Delete
    await deleteUserViaDialog(adminPage, renamed);
    await expect(row).toHaveCount(0);

    // Shown as deleted
    await adminPage.getByRole('checkbox', { name: 'Show deleted users' }).check();
    await expect(row.getByRole('cell')).toHaveText([
      `${renamed}Deleted`,
      user.email,
      'Agent',
      /\S/,
      /\S/,
      '',
    ]);
    await expect(row.getByRole('button')).toHaveCount(0);
  });
});
