import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Role, type UpdateUserResponse, type UserSummary } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { EditUserDialog } from './EditUserDialog';

const user: UserSummary = {
  id: 'u2',
  name: 'Bob Agent',
  email: 'bob@example.com',
  role: Role.Agent,
  createdAt: '2026-03-02T08:30:00.000Z',
  updatedAt: '2026-03-02T08:30:00.000Z',
};

const updated: UpdateUserResponse = {
  user: { ...user, name: 'Bobby Agent', updatedAt: '2026-11-21T09:00:00.000Z' },
};

const mockFetch = (respond: () => Response | Promise<Response>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());

const openDialog = async () => {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${user.name}` }));
  return screen.findByRole('dialog', { name: 'Edit user' });
};

const change = (dialog: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

const submit = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

/** The JSON body of the first fetch call. */
const sentBody = (fetchMock: ReturnType<typeof mockFetch>) =>
  JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as unknown;

describe('EditUserDialog', () => {
  it('opens a form prefilled with the user data and an empty password', async () => {
    renderWithQueryClient(<EditUserDialog user={user} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const dialog = await openDialog();

    expect(within(dialog).getByLabelText('Name')).toHaveValue(user.name);
    expect(within(dialog).getByLabelText('Email')).toHaveValue(user.email);
    expect(within(dialog).getByLabelText('Role')).toHaveTextContent('Agent');
    expect(within(dialog).getByLabelText('New password')).toHaveValue('');
    expect(within(dialog).getByLabelText('New password')).toHaveAccessibleDescription(
      'Leave blank to keep the current password.',
    );
  });

  it('shows validation errors and sends no request for invalid input', async () => {
    const fetchMock = mockFetch(() => Response.json(updated));
    renderWithQueryClient(<EditUserDialog user={user} />);
    const dialog = await openDialog();

    change(dialog, 'Name', 'Al');
    change(dialog, 'Email', 'not-an-email');
    change(dialog, 'New password', 'short');
    submit(dialog);

    expect(await within(dialog).findByText('Name must be at least 3 characters')).toBeVisible();
    expect(within(dialog).getByText('Enter a valid email address')).toBeVisible();
    expect(within(dialog).getByText('Password must be at least 8 characters')).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('patches /api/users/:id without a password when it is left blank, then closes', async () => {
    const fetchMock = mockFetch(() => Response.json(updated));
    renderWithQueryClient(<EditUserDialog user={user} />);
    const dialog = await openDialog();

    change(dialog, 'Name', 'Bobby Agent');
    submit(dialog);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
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
      email: user.email,
      role: Role.Agent,
    });
  });

  it('sends the new password when one is entered', async () => {
    const fetchMock = mockFetch(() => Response.json(updated));
    renderWithQueryClient(<EditUserDialog user={user} />);
    const dialog = await openDialog();

    change(dialog, 'New password', 'new-password-123');
    submit(dialog);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({
      name: user.name,
      email: user.email,
      role: Role.Agent,
      password: 'new-password-123',
    });
  });

  it('invalidates the users list after saving', async () => {
    mockFetch(() => Response.json(updated));
    const { queryClient } = renderWithQueryClient(<EditUserDialog user={user} />);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const dialog = await openDialog();

    submit(dialog);

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['users'] }));
  });

  it('keeps the dialog open and shows the server error when saving fails', async () => {
    mockFetch(() =>
      Response.json({ error: 'A user with this email already exists' }, { status: 409 }),
    );
    renderWithQueryClient(<EditUserDialog user={user} />);
    const dialog = await openDialog();

    change(dialog, 'Email', 'taken@example.com');
    submit(dialog);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A user with this email already exists',
    );
    expect(within(dialog).getByLabelText('Email')).toHaveValue('taken@example.com');
  });

  it('discards unsaved edits when cancelled', async () => {
    renderWithQueryClient(<EditUserDialog user={user} />);
    let dialog = await openDialog();
    change(dialog, 'Name', 'Something else');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    dialog = await openDialog();
    expect(within(dialog).getByLabelText('Name')).toHaveValue(user.name);
  });
});
