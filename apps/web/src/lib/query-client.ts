import { QueryClient, type DefaultOptions } from '@tanstack/react-query';
import { ApiError } from './api';

/** Builds the app's QueryClient; `queryOverrides` lets tests tweak e.g. `retryDelay`. */
export function createQueryClient(queryOverrides?: DefaultOptions['queries']) {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Client errors (401, 403, 404, …) won't fix themselves: don't retry them.
        retry: (failureCount, error) =>
          !(error instanceof ApiError && error.status < 500) && failureCount < 3,
        ...queryOverrides,
      },
    },
  });
}

export const queryClient = createQueryClient();
