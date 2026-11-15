import { Navigate, Outlet } from 'react-router';
import { useSession } from '../lib/auth-client';

export function RequireAuth() {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return <div className="p-8 text-sm text-slate-500">Loading…</div>;
  }
  if (!session) return <Navigate to="/login" replace />;
  return <Outlet />;
}
