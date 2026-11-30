import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { renderWithRouter } from '@/test/render';
import { RequireAuth } from './RequireAuth';

const auth = vi.hoisted(() => ({
  session: null as null | { user: { name: string } },
  isPending: false,
}));
vi.mock('../lib/auth-client', () => ({
  useSession: () => ({ data: auth.session, isPending: auth.isPending }),
}));

beforeEach(() => {
  auth.session = null;
  auth.isPending = false;
});

function renderAt(path: string) {
  return renderWithRouter(
    <Routes>
      <Route path="/login" element={<h1>Login</h1>} />
      <Route element={<RequireAuth />}>
        <Route path="/" element={<h1>Dashboard</h1>} />
        <Route path="/tickets" element={<h1>Tickets</h1>} />
        <Route path="/tickets/:id" element={<h1>Ticket</h1>} />
        <Route path="/users" element={<h1>Users</h1>} />
      </Route>
    </Routes>,
    { initialEntries: [path] },
  );
}

describe('RequireAuth', () => {
  it.each(['/', '/tickets', '/tickets/7', '/users'])(
    'redirects %s to /login without a session',
    (path) => {
      renderAt(path);

      expect(screen.getByRole('heading', { name: 'Login' })).toBeInTheDocument();
    },
  );

  it('renders the protected route with a session', () => {
    auth.session = { user: { name: 'Admin' } };

    renderAt('/tickets');

    expect(screen.getByRole('heading', { name: 'Tickets' })).toBeInTheDocument();
  });

  it('shows the app shell skeleton while the session is checked', () => {
    auth.isPending = true;

    const { container } = renderAt('/tickets');

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
