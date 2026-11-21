import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Role, type ListUsersResponse } from '@ticket/shared';
import { renderWithQueryClient } from '@/test/render';
import { UsersPage } from './UsersPage';

const users: ListUsersResponse['users'] = [
  {
    id: 'u1',
    name: 'Ada Admin',
    email: 'ada@example.com',
    role: Role.Admin,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-02-20T11:00:00.000Z',
  },
  {
    id: 'u2',
    name: 'Bob Agent',
    email: 'bob@example.com',
    role: Role.Agent,
    createdAt: '2026-03-02T08:30:00.000Z',
    updatedAt: '2026-04-10T16:45:00.000Z',
  },
];

const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

type Respond = () => Response | Promise<Response>;

/** Stubs fetch: responses are used in order, the last one repeats. */
function mockFetch(...responses: [Respond, ...Respond[]]) {
  const queue = [...responses];
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => (queue.length > 1 ? queue.shift()! : queue[0]!)());
}

const json =
  (body: unknown, status = 200) =>
  () =>
    Response.json(body, { status });

const getTable = () => screen.getByRole('table', { name: 'Users' });
/** Data rows only (skips the header row). */
const getBodyRows = () => within(getTable()).getAllByRole('row').slice(1);

describe('UsersPage', () => {
  it('shows skeletons and announces loading while the request is pending', () => {
    mockFetch(() => new Promise<Response>(() => {}));

    renderWithQueryClient(<UsersPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading users…');
    expect(getTable()).toHaveAttribute('aria-busy', 'true');
    // Skeleton rows are hidden from assistive technology.
    expect(within(getTable()).getAllByRole('row')).toHaveLength(1);
    expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument();
  });

  it('requests GET /api/users with the session cookie', async () => {
    const fetchMock = mockFetch(json({ users }));

    renderWithQueryClient(<UsersPage />);

    await screen.findByText('ada@example.com');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/users',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('renders one row per user, in the order returned', async () => {
    mockFetch(json({ users }));

    renderWithQueryClient(<UsersPage />);

    await screen.findByText('ada@example.com');
    const rowTexts = getBodyRows().map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );
    expect(rowTexts).toEqual(
      users.map((user) => [
        user.name,
        user.email,
        user.role === Role.Admin ? 'Admin' : 'Agent',
        formatDateTime(user.createdAt),
        formatDateTime(user.updatedAt),
        'Edit',
      ]),
    );

    for (const user of users) {
      expect(within(getTable()).getByText(formatDateTime(user.createdAt))).toHaveAttribute(
        'datetime',
        user.createdAt,
      );
      expect(within(getTable()).getByText(formatDateTime(user.updatedAt))).toHaveAttribute(
        'datetime',
        user.updatedAt,
      );
    }

    expect(getTable()).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('has Created, Updated and Actions columns and an Edit button per user', async () => {
    mockFetch(json({ users }));

    renderWithQueryClient(<UsersPage />);

    await screen.findByText('ada@example.com');
    expect(
      within(getTable())
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'Email', 'Role', 'Created', 'Updated', 'Actions']);
    for (const user of users) {
      expect(screen.getByRole('button', { name: `Edit ${user.name}` })).toBeInTheDocument();
    }
  });

  it('opens the user dialog in create mode from the "New user" button', async () => {
    mockFetch(json({ users }));
    renderWithQueryClient(<UsersPage />);
    await screen.findByText('ada@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'New user' }));

    const dialog = await screen.findByRole('dialog', { name: 'New user' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).queryByLabelText('Role')).not.toBeInTheDocument();
  });

  it("opens the user dialog in edit mode, prefilled with the row's user", async () => {
    mockFetch(json({ users }));
    renderWithQueryClient(<UsersPage />);
    await screen.findByText('bob@example.com');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Bob Agent' }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit user' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Bob Agent');
    expect(within(dialog).getByLabelText('Email')).toHaveValue('bob@example.com');
    expect(within(dialog).getByLabelText('Role')).toHaveTextContent('Agent');
  });

  it('shows an empty state when there are no users', async () => {
    mockFetch(json({ users: [] }));

    renderWithQueryClient(<UsersPage />);

    expect(await screen.findByRole('cell', { name: 'No users yet.' })).toBeInTheDocument();
    expect(getBodyRows()).toHaveLength(1);
  });

  it('shows the server error for a 4xx response without retrying', async () => {
    const fetchMock = mockFetch(json({ error: 'Forbidden' }, 403));

    renderWithQueryClient(<UsersPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load users: Forbidden');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 5xx response 3 times, then shows a generic error', async () => {
    const fetchMock = mockFetch(() => new Response('upstream down', { status: 500 }));

    renderWithQueryClient(<UsersPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load users: Request failed (500)',
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('recovers when a retry succeeds after a 5xx', async () => {
    const fetchMock = mockFetch(() => new Response(null, { status: 503 }), json({ users }));

    renderWithQueryClient(<UsersPage />);

    await screen.findByText('bob@example.com');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(getTable()).toHaveAttribute('aria-busy', 'false'));
  });
});
