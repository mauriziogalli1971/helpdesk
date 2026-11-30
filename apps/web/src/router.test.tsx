import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RouterProvider } from 'react-router';

// No session: protected routes would redirect to /login, public ones render directly.
vi.mock('./lib/auth-client', () => ({
  useSession: () => ({ data: null, isPending: false }),
  signIn: { email: vi.fn() },
  signOut: vi.fn(),
}));

/** Loads the app's router (a browser router) with the URL set to `path` first. */
async function renderAppAt(path: string) {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  const { router } = await import('./router');
  render(<RouterProvider router={router} />);
}

describe('router', () => {
  it('shows the public not-found page for an unknown route, without a session', async () => {
    await renderAppAt('/does-not-exist');

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('sends a protected route to the login page without a session', async () => {
    await renderAppAt('/tickets');

    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });
});
