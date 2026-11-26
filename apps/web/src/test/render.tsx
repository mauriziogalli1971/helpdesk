import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, type InitialEntry } from 'react-router';
import { createQueryClient } from '@/lib/query-client';

/**
 * Renders `ui` with a fresh QueryClient that uses the app's real retry policy,
 * but retries instantly so 5xx tests don't wait on backoff.
 */
export function renderWithQueryClient(ui: ReactElement) {
  const queryClient = createQueryClient({ retryDelay: 0 });
  return {
    queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  };
}

/** Like `renderWithQueryClient`, inside a `MemoryRouter` for components that render links. */
export function renderWithRouter(
  ui: ReactElement,
  { initialEntries = ['/'] }: { initialEntries?: InitialEntry[] } = {},
) {
  return renderWithQueryClient(<MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>);
}
