/**
 * Sentry (errors, tracing, Session Replay). Imported first in main.tsx. Without
 * VITE_SENTRY_DSN (apps/web/.env.local) the SDK stays off: E2E, component tests, anyone
 * without a DSN.
 *
 * Privacy: the screens show student emails, so Replay masks all text and inputs and blocks
 * media (its defaults, set explicitly), and no request bodies (reply drafts), query strings
 * (the ticket search can hold an email) or IP addresses are sent.
 */
import { useEffect } from 'react';
import {
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from 'react-router';
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN || undefined,
  environment: import.meta.env.MODE,
  integrations: [
    Sentry.reactRouterBrowserTracingIntegration({
      useEffect,
      useLocation,
      useNavigationType,
      createRoutesFromChildren,
      matchRoutes,
    }),
    Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true }),
  ],
  tracesSampleRate: import.meta.env.DEV ? 1 : 0.1,
  // The API is same-origin (`/api`): its spans join the browser's trace.
  tracePropagationTargets: [/^\/api\//],
  replaysSessionSampleRate: import.meta.env.DEV ? 0 : 0.1,
  replaysOnErrorSampleRate: 1,
  dataCollection: {
    userInfo: false,
    httpBodies: [],
    urlQueryParams: false,
  },
});
