import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  Role,
  type CreateUserResponse,
  type UpdateUserResponse,
  type UserSummary,
} from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { UserDialog, type UserDialogMode } from './UserDialog';

const bob: UserSummary = {
  id: 'u2',
  name: 'Bob Agent',
  email: 'bob@example.com',
  role: Role.Agent,
  createdAt: '2026-03-02T08:30:00.000Z',
  updatedAt: '2026-03-02T08:30:00.000Z',
  deletedAt: null,
};

const created: CreateUserResponse = {
  user: {
    id: 'u3',
    name: 'Carla Agent',
    email: 'carla@example.com',
    role: Role.Agent,
    createdAt: '2026-11-21T09:00:00.000Z',
    updatedAt: '2026-11-21T09:00:00.000Z',
    deletedAt: null,
  },
};

const updated: UpdateUserResponse = {
  user: { ...bob, name: 'Bobby Agent', updatedAt: '2026-11-21T09:00:00.000Z' },
};

/** Opens the dialog the way UsersPage does: buttons that set the mode, then open it. */
function Harness() {
  const [mode, setMode] = useState<UserDialogMode>({ type: 'create' });
  const [open, setOpen] = useState(false);
  const openDialog = (next: UserDialogMode) => {
    setMode(next);
    setOpen(true);
  };
  return (
    <>
      <button onClick={() => openDialog({ type: 'create' })}>New user</button>
      <button onClick={() => openDialog({ type: 'edit', user: bob })}>Edit {bob.name}</button>
      <UserDialog open={open} mode={mode} onOpenChange={setOpen} />
    </>
  );
}

const renderDialog = () => renderWithQueryClient(<Harness />);

const mockFetch = (respond: () => Response | Promise<Response>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());

const openCreate = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'New user' }));
  return screen.findByRole('dialog', { name: 'New user' });
};

const openEdit = async () => {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${bob.name}` }));
  return screen.findByRole('dialog', { name: 'Edit user' });
};

const change = (dialog: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

const click = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole('button', { name }));

const waitForClose = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

/** The JSON body of the first fetch call. */
const sentBody = (fetchMock: ReturnType<typeof mockFetch>) =>
  JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as unknown;

const validNew = { name: 'Carla Agent', email: 'carla@example.com', password: 'password123' };

const fillCreateForm = (dialog: HTMLElement, values: typeof validNew) => {
  change(dialog, 'Name', values.name);
  change(dialog, 'Email', values.email);
  change(dialog, 'Password', values.password);
};

describe('UserDialog', () => {
  describe('create mode', () => {
    it('opens an empty form with name, email and password fields and no role', async () => {
      renderDialog();

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const dialog = await openCreate();

      expect(within(dialog).getByLabelText('Name')).toHaveValue('');
      expect(within(dialog).getByLabelText('Email')).toHaveAttribute('type', 'email');
      expect(within(dialog).getByLabelText('Password')).toHaveAttribute('type', 'password');
      expect(within(dialog).queryByLabelText('Role')).not.toBeInTheDocument();
    });

    it('shows validation errors and sends no request for invalid input', async () => {
      const fetchMock = mockFetch(() => Response.json(created, { status: 201 }));
      renderDialog();
      const dialog = await openCreate();

      fillCreateForm(dialog, { name: 'Al', email: 'not-an-email', password: 'short' });
      click(dialog, 'Create user');

      expect(await within(dialog).findByText('Name must be at least 3 characters')).toBeVisible();
      expect(within(dialog).getByText('Enter a valid email address')).toBeVisible();
      expect(within(dialog).getByText('Password must be at least 8 characters')).toBeVisible();
      expect(within(dialog).getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('requires a password', async () => {
      const fetchMock = mockFetch(() => Response.json(created, { status: 201 }));
      renderDialog();
      const dialog = await openCreate();

      fillCreateForm(dialog, { ...validNew, password: '' });
      click(dialog, 'Create user');

      expect(
        await within(dialog).findByText('Password must be at least 8 characters'),
      ).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('posts the user to /api/users and closes the dialog on success', async () => {
      const fetchMock = mockFetch(() => Response.json(created, { status: 201 }));
      renderDialog();
      const dialog = await openCreate();

      fillCreateForm(dialog, validNew);
      click(dialog, 'Create user');

      await waitForClose();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/users',
        expect.objectContaining({
          method: 'POST',
          credentials: 'same-origin',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        }),
      );
      expect(sentBody(fetchMock)).toEqual(validNew);
    });

    it('invalidates the users list after creating a user', async () => {
      mockFetch(() => Response.json(created, { status: 201 }));
      const { queryClient } = renderDialog();
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
      const dialog = await openCreate();

      fillCreateForm(dialog, validNew);
      click(dialog, 'Create user');

      await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['users'] }));
    });

    it('keeps the dialog open and shows the server error when creation fails', async () => {
      const fetchMock = mockFetch(() =>
        Response.json({ error: 'A user with this email already exists' }, { status: 409 }),
      );
      renderDialog();
      const dialog = await openCreate();

      fillCreateForm(dialog, validNew);
      click(dialog, 'Create user');

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'A user with this email already exists',
      );
      expect(screen.getByRole('dialog', { name: 'New user' })).toBeInTheDocument();
      expect(within(dialog).getByLabelText('Email')).toHaveValue(validNew.email);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('starts with an empty form after being cancelled', async () => {
      renderDialog();
      let dialog = await openCreate();
      fillCreateForm(dialog, validNew);

      click(dialog, 'Cancel');
      await waitForClose();

      dialog = await openCreate();
      expect(within(dialog).getByLabelText('Name')).toHaveValue('');
      expect(within(dialog).getByLabelText('Email')).toHaveValue('');
    });
  });

  describe('edit mode', () => {
    it('opens a form prefilled with the user data and an empty password', async () => {
      renderDialog();
      const dialog = await openEdit();

      expect(within(dialog).getByLabelText('Name')).toHaveValue(bob.name);
      expect(within(dialog).getByLabelText('Email')).toHaveValue(bob.email);
      expect(within(dialog).getByLabelText('Role')).toHaveTextContent('Agent');
      expect(within(dialog).getByLabelText('New password')).toHaveValue('');
      expect(within(dialog).getByLabelText('New password')).toHaveAccessibleDescription(
        'Leave blank to keep the current password.',
      );
    });

    it('shows validation errors and sends no request for invalid input', async () => {
      const fetchMock = mockFetch(() => Response.json(updated));
      renderDialog();
      const dialog = await openEdit();

      change(dialog, 'Name', 'Al');
      change(dialog, 'Email', 'not-an-email');
      change(dialog, 'New password', 'short');
      click(dialog, 'Save changes');

      expect(await within(dialog).findByText('Name must be at least 3 characters')).toBeVisible();
      expect(within(dialog).getByText('Enter a valid email address')).toBeVisible();
      expect(within(dialog).getByText('Password must be at least 8 characters')).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('patches /api/users/:id without a password when it is left blank, then closes', async () => {
      const fetchMock = mockFetch(() => Response.json(updated));
      renderDialog();
      const dialog = await openEdit();

      change(dialog, 'Name', 'Bobby Agent');
      click(dialog, 'Save changes');

      await waitForClose();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/users/u2',
        expect.objectContaining({
          method: 'PATCH',
          credentials: 'same-origin',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        }),
      );
      expect(sentBody(fetchMock)).toEqual({
        name: 'Bobby Agent',
        email: bob.email,
        role: Role.Agent,
      });
    });

    it('sends the new password when one is entered', async () => {
      const fetchMock = mockFetch(() => Response.json(updated));
      renderDialog();
      const dialog = await openEdit();

      change(dialog, 'New password', 'new-password-123');
      click(dialog, 'Save changes');

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(sentBody(fetchMock)).toEqual({
        name: bob.name,
        email: bob.email,
        role: Role.Agent,
        password: 'new-password-123',
      });
    });

    it('invalidates the users list after saving', async () => {
      mockFetch(() => Response.json(updated));
      const { queryClient } = renderDialog();
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
      const dialog = await openEdit();

      click(dialog, 'Save changes');

      await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['users'] }));
    });

    it('keeps the dialog open and shows the server error when saving fails', async () => {
      mockFetch(() =>
        Response.json({ error: 'A user with this email already exists' }, { status: 409 }),
      );
      renderDialog();
      const dialog = await openEdit();

      change(dialog, 'Email', 'taken@example.com');
      click(dialog, 'Save changes');

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'A user with this email already exists',
      );
      expect(within(dialog).getByLabelText('Email')).toHaveValue('taken@example.com');
    });

    it('discards unsaved edits when cancelled', async () => {
      renderDialog();
      let dialog = await openEdit();
      change(dialog, 'Name', 'Something else');

      click(dialog, 'Cancel');
      await waitForClose();

      dialog = await openEdit();
      expect(within(dialog).getByLabelText('Name')).toHaveValue(bob.name);
    });
  });

  it("doesn't carry edit data or errors over into create mode", async () => {
    mockFetch(() =>
      Response.json({ error: 'A user with this email already exists' }, { status: 409 }),
    );
    renderDialog();
    let dialog = await openEdit();
    click(dialog, 'Save changes');
    await within(dialog).findByRole('alert');

    click(dialog, 'Cancel');
    await waitForClose();

    dialog = await openCreate();
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).getByLabelText('Email')).toHaveValue('');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });
});
