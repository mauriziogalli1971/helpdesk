import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { Role } from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { RequireAdmin } from './RequireRole';

const auth = vi.hoisted(() => ({
  role: 'agent' as string,
  isPending: false,
}));
vi.mock('../lib/auth-client', () => ({
  useSession: () => ({ data: { user: { role: auth.role } }, isPending: auth.isPending }),
}));

beforeEach(() => {
  auth.role = Role.Agent;
  auth.isPending = false;
});

function renderUsersRoute() {
  return renderWithRouter(
    <Routes>
      <Route path="/" element={<h1>Dashboard</h1>} />
      <Route element={<RequireAdmin />}>
        <Route path="/users" element={<h1>Users</h1>} />
      </Route>
    </Routes>,
    { initialEntries: ['/users'] },
  );
}

describe('RequireAdmin', () => {
  it('redirects an agent to the dashboard', () => {
    renderUsersRoute();

    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Users' })).not.toBeInTheDocument();
  });

  it('lets an admin through', () => {
    auth.role = Role.Admin;

    renderUsersRoute();

    expect(screen.getByRole('heading', { name: 'Users' })).toBeInTheDocument();
  });

  it('shows a page skeleton while the session is checked', () => {
    auth.isPending = true;

    renderUsersRoute();

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
