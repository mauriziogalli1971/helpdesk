import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import * as Sentry from '@sentry/react';
import { RouteErrorBoundary } from './RouteErrorBoundary';

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

function Boom(): never {
  throw new Error('Render failed');
}

describe('RouteErrorBoundary', () => {
  it('reports a render error to Sentry and offers a way back', async () => {
    // React logs caught render errors; keep the test output clean.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const router = createMemoryRouter([
      { path: '/', Component: Boom, ErrorBoundary: RouteErrorBoundary },
    ]);

    render(<RouterProvider router={router} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/');
    expect(vi.mocked(Sentry.captureException)).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Render failed' }),
    );
  });
});
