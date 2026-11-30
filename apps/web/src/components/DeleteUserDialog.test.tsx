import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Role, type DeleteUserResponse, type UserSummary } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { DeleteUserDialog } from './DeleteUserDialog';

const bob: UserSummary = {
  id: 'u2',
  name: 'Bob Agent',
  email: 'bob@example.com',
  role: Role.Agent,
  createdAt: '2026-03-02T08:30:00.000Z',
  updatedAt: '2026-03-02T08:30:00.000Z',
  deletedAt: null,
};

const deleted: DeleteUserResponse = {
  user: { ...bob, deletedAt: '2026-11-21T09:00:00.000Z', updatedAt: '2026-11-21T09:00:00.000Z' },
};

/** Opens the dialog the way UsersPage does: a button that sets the target, then opens it. */
function Harness() {
  const [user, setUser] = useState<UserSummary | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => {
          setUser(bob);
          setOpen(true);
        }}
      >
        Delete {bob.name}
      </button>
      <DeleteUserDialog open={open} user={user} onOpenChange={setOpen} />
    </>
  );
}

const mockFetch = (respond: () => Response | Promise<Response>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());

const openDialog = async () => {
  fireEvent.click(screen.getByRole('button', { name: `Delete ${bob.name}` }));
  return screen.findByRole('alertdialog', { name: 'Delete user' });
};

const typeName = (dialog: HTMLElement, value: string) =>
  fireEvent.change(within(dialog).getByLabelText("Type the user's name to confirm"), {
    target: { value },
  });

/** The confirmation form (Enter in the name field submits it). */
const confirmForm = (dialog: HTMLElement) =>
  within(dialog).getByLabelText("Type the user's name to confirm").closest('form')!;

const deleteButton = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: 'Delete user' });

describe('DeleteUserDialog', () => {
  it('explains the consequences and asks for the name', async () => {
    renderWithQueryClient(<Harness />);

    const dialog = await openDialog();

    expect(dialog).toHaveTextContent(
      'Bob Agent will be signed out and can no longer sign in, and their tickets become unassigned. Their record is kept. Type Bob Agent to confirm.',
    );
    expect(within(dialog).getByLabelText("Type the user's name to confirm")).toHaveValue('');
  });

  it('enables the delete button only when the exact name is typed', async () => {
    renderWithQueryClient(<Harness />);
    const dialog = await openDialog();

    expect(deleteButton(dialog)).toBeDisabled();
    typeName(dialog, 'Bob');
    expect(deleteButton(dialog)).toBeDisabled();
    typeName(dialog, 'bob agent');
    expect(deleteButton(dialog)).toBeDisabled();
    typeName(dialog, 'Bob Agent');
    expect(deleteButton(dialog)).toBeEnabled();
  });

  it('sends DELETE /api/users/:id and closes on success', async () => {
    const fetchMock = mockFetch(() => Response.json(deleted));
    renderWithQueryClient(<Harness />);
    const dialog = await openDialog();

    typeName(dialog, 'Bob Agent');
    fireEvent.click(deleteButton(dialog));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/users/u2',
      expect.objectContaining({ method: 'DELETE', credentials: 'same-origin' }),
    );
  });

  it('submits with Enter once the exact name is typed', async () => {
    const fetchMock = mockFetch(() => Response.json(deleted));
    renderWithQueryClient(<Harness />);
    const dialog = await openDialog();

    typeName(dialog, 'Bob Agent');
    fireEvent.submit(confirmForm(dialog));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it('does not send a request when Enter is pressed without the right name', async () => {
    const fetchMock = mockFetch(() => Response.json(deleted));
    renderWithQueryClient(<Harness />);
    const dialog = await openDialog();

    typeName(dialog, 'Bob');
    fireEvent.submit(confirmForm(dialog));
    // The mutation would call fetch asynchronously: give it a chance to.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('invalidates the users, tickets and assignees after deleting', async () => {
    mockFetch(() => Response.json(deleted));
    const { queryClient } = renderWithQueryClient(<Harness />);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const dialog = await openDialog();

    typeName(dialog, 'Bob Agent');
    fireEvent.click(deleteButton(dialog));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['users'] }));
    // Their tickets were unassigned and they can't be picked any more.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tickets'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['assignees'] });
  });

  it('keeps the dialog open and shows the server error when deleting fails', async () => {
    mockFetch(() => Response.json({ error: 'User is already deleted' }, { status: 409 }));
    renderWithQueryClient(<Harness />);
    const dialog = await openDialog();

    typeName(dialog, 'Bob Agent');
    fireEvent.click(deleteButton(dialog));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('User is already deleted');
    expect(screen.getByRole('alertdialog', { name: 'Delete user' })).toBeInTheDocument();
  });

  it('Cancel closes the dialog without deleting the user', async () => {
    const fetchMock = mockFetch(() => Response.json(deleted));
    renderWithQueryClient(<Harness />);
    const dialog = await openDialog();
    typeName(dialog, bob.name);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts empty again after being cancelled', async () => {
    renderWithQueryClient(<Harness />);
    let dialog = await openDialog();
    typeName(dialog, 'Bob Agent');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

    dialog = await openDialog();
    expect(within(dialog).getByLabelText("Type the user's name to confirm")).toHaveValue('');
    expect(deleteButton(dialog)).toBeDisabled();
  });
});
