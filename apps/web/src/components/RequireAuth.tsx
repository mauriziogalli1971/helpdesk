import { Navigate, Outlet } from 'react-router';
import { useSession } from '../lib/auth-client';
import { AppShellSkeleton } from './PageSkeleton';

export function RequireAuth() {
  const { data: session, isPending } = useSession();

  if (isPending) return <AppShellSkeleton />;
  if (!session) return <Navigate to="/login" replace />;
  return <Outlet />;
}
