import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { Role, type ListTicketsResponse } from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { RootLayout } from './RootLayout';

const auth = vi.hoisted(() => ({ role: 'agent' as string, signOut: vi.fn() }));
vi.mock('../lib/auth-client', () => ({
  useSession: () => ({
    data: { user: { name: 'Sam User', email: 'sam@example.com', role: auth.role } },
    isPending: false,
  }),
  signOut: auth.signOut,
}));

/** Answers the sidebar's "my open tickets" count request with `total`. */
function serveMyOpenCount(total: number) {
  const body: ListTicketsResponse = { tickets: [], total, page: 1, pageSize: 10 };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(body));
}

beforeEach(() => {
  auth.role = Role.Agent;
  auth.signOut.mockReset().mockResolvedValue(undefined);
  serveMyOpenCount(0);
});

function renderLayout() {
  return renderWithRouter(
    <Routes>
      <Route path="/" element={<RootLayout />}>
        <Route index element={<h1>Dashboard</h1>} />
        <Route path="tickets" element={<h1>Tickets</h1>} />
        <Route path="users" element={<h1>Users</h1>} />
      </Route>
      <Route path="/login" element={<h1>Login</h1>} />
    </Routes>,
  );
}

const nav = () => screen.getByRole('navigation', { name: 'Main' });
const navLinks = () =>
  within(nav())
    .getAllByRole('link')
    .map((link) => link.textContent);

const openAccountMenu = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Account menu for Sam User' }));

describe('RootLayout', () => {
  it('shows an admin every nav item, including Users', () => {
    auth.role = Role.Admin;

    renderLayout();

    expect(navLinks()).toEqual(['Dashboard', 'Tickets', 'Users']);
  });

  it('opens the Users page from the nav as an admin', () => {
    auth.role = Role.Admin;
    renderLayout();

    fireEvent.click(within(nav()).getByRole('link', { name: 'Users' }));

    expect(screen.getByRole('heading', { name: 'Users' })).toBeInTheDocument();
  });

  it('hides admin-only nav items from an agent', () => {
    renderLayout();

    expect(navLinks()).toEqual(['Dashboard', 'Tickets']);
  });

  it('counts my open tickets next to Tickets', async () => {
    const fetchSpy = serveMyOpenCount(3);

    renderLayout();

    expect(
      await within(nav()).findByRole('link', { name: 'Tickets, 3 open assigned to you' }),
    ).toBeInTheDocument();
    const url = new URL(String(fetchSpy.mock.calls[0]?.[0]), 'http://localhost');
    expect(url.pathname).toBe('/api/tickets');
    expect(url.searchParams.get('assignee')).toBe('me');
    expect(url.searchParams.get('status')).toBe('open');
  });

  it('shows no count when nothing is assigned to me', async () => {
    renderLayout();

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(within(nav()).getByRole('link', { name: 'Tickets' })).toBeInTheDocument();
  });

  it("shows the signed-in user's name and email", () => {
    renderLayout();

    expect(screen.getByText('Sam User')).toBeInTheDocument();
    expect(screen.getByText('sam@example.com')).toBeInTheDocument();
  });

  it('signs out from the account menu', async () => {
    renderLayout();

    openAccountMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument();
    expect(auth.signOut).toHaveBeenCalledOnce();
  });

  it('switches to the dark theme from the account menu and remembers it', async () => {
    renderLayout();

    openAccountMenu();
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Dark' }));

    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('helpdesk-theme')).toBe('dark');
  });
});
