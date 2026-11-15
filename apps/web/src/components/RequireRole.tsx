import { Navigate, Outlet } from 'react-router';
import { Role } from '@ticket/shared';
import { useSession } from '../lib/auth-client';

// Must be nested inside RequireAuth (which guarantees a session).
export function RequireRole({ role }: { role: Role }) {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  }
  if (session?.user.role !== role) return <Navigate to="/" replace />;
  return <Outlet />;
}

export function RequireAdmin() {
  return <RequireRole role={Role.Admin} />;
}
