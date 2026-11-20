import { Navigate, Outlet } from 'react-router';
import { Role } from '@ticket/shared';
import { useSession } from '../lib/auth-client';
import { PageSkeleton } from './PageSkeleton';

// Must be nested inside RequireAuth (which guarantees a session).
export function RequireRole({ role }: { role: Role }) {
  const { data: session, isPending } = useSession();

  if (isPending) return <PageSkeleton />;
  if (session?.user.role !== role) return <Navigate to="/" replace />;
  return <Outlet />;
}

export function RequireAdmin() {
  return <RequireRole role={Role.Admin} />;
}
