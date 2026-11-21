import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Role, type CreateUserResponse } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { CreateUserDialog } from './CreateUserDialog';

const created: CreateUserResponse = {
  user: {
    id: 'u3',
    name: 'Carla Agent',
    email: 'carla@example.com',
    role: Role.Agent,
    createdAt: '2026-11-21T09:00:00.000Z',
    updatedAt: '2026-11-21T09:00:00.000Z',
  },
};

const mockFetch = (respond: () => Response | Promise<Response>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());

const openDialog = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'New user' }));
  return screen.findByRole('dialog', { name: 'New user' });
};

const fillForm = (
  dialog: HTMLElement,
  values: { name: string; email: string; password: string },
) => {
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: values.name } });
  fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: values.email } });
  fireEvent.change(within(dialog).getByLabelText('Password'), {
    target: { value: values.password },
  });
};

const submit = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create user' }));

const valid = { name: 'Carla Agent', email: 'carla@example.com', password: 'password123' };

describe('CreateUserDialog', () => {
  it('opens a modal form with name, email and password fields', async () => {
    renderWithQueryClient(<CreateUserDialog />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const dialog = await openDialog();

    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).getByLabelText('Email')).toHaveAttribute('type', 'email');
    expect(within(dialog).getByLabelText('Password')).toHaveAttribute('type', 'password');
  });

  it('shows validation errors and sends no request for invalid input', async () => {
    const fetchMock = mockFetch(() => Response.json(created, { status: 201 }));
    renderWithQueryClient(<CreateUserDialog />);
    const dialog = await openDialog();

    fillForm(dialog, { name: 'Al', email: 'not-an-email', password: 'short' });
    submit(dialog);

    expect(await within(dialog).findByText('Name must be at least 3 characters')).toBeVisible();
    expect(within(dialog).getByText('Enter a valid email address')).toBeVisible();
    expect(within(dialog).getByText('Password must be at least 8 characters')).toBeVisible();
    expect(within(dialog).getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the user to /api/users and closes the dialog on success', async () => {
    const fetchMock = mockFetch(() => Response.json(created, { status: 201 }));
    renderWithQueryClient(<CreateUserDialog />);
    const dialog = await openDialog();

    fillForm(dialog, valid);
    submit(dialog);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/users',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify(valid),
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('invalidates the users list after creating a user', async () => {
    mockFetch(() => Response.json(created, { status: 201 }));
    const { queryClient } = renderWithQueryClient(<CreateUserDialog />);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const dialog = await openDialog();

    fillForm(dialog, valid);
    submit(dialog);

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['users'] }));
  });

  it('keeps the dialog open and shows the server error when creation fails', async () => {
    const fetchMock = mockFetch(() =>
      Response.json({ error: 'A user with this email already exists' }, { status: 409 }),
    );
    renderWithQueryClient(<CreateUserDialog />);
    const dialog = await openDialog();

    fillForm(dialog, valid);
    submit(dialog);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A user with this email already exists',
    );
    expect(screen.getByRole('dialog', { name: 'New user' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Email')).toHaveValue(valid.email);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('starts with an empty form after being cancelled', async () => {
    renderWithQueryClient(<CreateUserDialog />);
    let dialog = await openDialog();
    fillForm(dialog, valid);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    dialog = await openDialog();
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).getByLabelText('Email')).toHaveValue('');
  });
});
