import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { Role } from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { RootLayout } from './RootLayout';

const auth = vi.hoisted(() => ({ role: 'agent' as string }));
vi.mock('../lib/auth-client', () => ({
  useSession: () => ({
    data: { user: { name: 'Sam User', email: 'sam@example.com', role: auth.role } },
    isPending: false,
  }),
  signOut: vi.fn(),
}));

beforeEach(() => {
  auth.role = Role.Agent;
});

function renderLayout() {
  return renderWithRouter(
    <Routes>
      <Route path="/" element={<RootLayout />}>
        <Route index element={<h1>Dashboard</h1>} />
        <Route path="tickets" element={<h1>Tickets</h1>} />
        <Route path="users" element={<h1>Users</h1>} />
      </Route>
    </Routes>,
  );
}

const navLinks = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('RootLayout', () => {
  it('shows an admin every nav item, including Users', () => {
    auth.role = Role.Admin;

    renderLayout();

    expect(navLinks()).toEqual(['Dashboard', 'Tickets', 'Users']);
  });

  it('opens the Users page from the nav as an admin', () => {
    auth.role = Role.Admin;
    renderLayout();

    fireEvent.click(within(screen.getByRole('navigation')).getByRole('link', { name: 'Users' }));

    expect(screen.getByRole('heading', { name: 'Users' })).toBeInTheDocument();
  });

  it('hides admin-only nav items from an agent', () => {
    renderLayout();

    expect(navLinks()).toEqual(['Dashboard', 'Tickets']);
  });

  it("shows the signed-in user's name and email", () => {
    renderLayout();

    expect(screen.getByText('Sam User')).toBeInTheDocument();
    expect(screen.getByText('sam@example.com')).toBeInTheDocument();
  });
});
