import { createBrowserRouter } from 'react-router';
import * as Sentry from '@sentry/react';
import { RootLayout } from './layouts/RootLayout';
import { DashboardPage } from './pages/DashboardPage';
import { TicketsPage } from './pages/TicketsPage';
import { TicketDetailPage } from './pages/TicketDetailPage';
import { UsersPage } from './pages/UsersPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RequireAuth } from './components/RequireAuth';
import { RequireAdmin } from './components/RequireRole';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';

// Sentry names navigation spans after the route patterns (`/tickets/:ticketId`); a plain
// createBrowserRouter when Sentry is off.
const sentryCreateBrowserRouter = Sentry.wrapCreateBrowserRouter(createBrowserRouter);

export const router = sentryCreateBrowserRouter([
  { path: '/login', Component: LoginPage, ErrorBoundary: RouteErrorBoundary },
  {
    Component: RequireAuth,
    ErrorBoundary: RouteErrorBoundary,
    children: [
      {
        path: '/',
        Component: RootLayout,
        children: [
          { index: true, Component: DashboardPage },
          { path: 'tickets', Component: TicketsPage },
          { path: 'tickets/:ticketId', Component: TicketDetailPage },
          {
            Component: RequireAdmin,
            children: [{ path: 'users', Component: UsersPage }],
          },
        ],
      },
    ],
  },
  { path: '*', Component: NotFoundPage, ErrorBoundary: RouteErrorBoundary },
]);
