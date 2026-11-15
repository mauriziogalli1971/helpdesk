import { createBrowserRouter } from 'react-router';
import { RootLayout } from './layouts/RootLayout';
import { DashboardPage } from './pages/DashboardPage';
import { TicketsPage } from './pages/TicketsPage';
import { TicketDetailPage } from './pages/TicketDetailPage';
import { UsersPage } from './pages/UsersPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RequireAuth } from './components/RequireAuth';
import { RequireAdmin } from './components/RequireRole';

export const router = createBrowserRouter([
  { path: '/login', Component: LoginPage },
  {
    Component: RequireAuth,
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
  { path: '*', Component: NotFoundPage },
]);
