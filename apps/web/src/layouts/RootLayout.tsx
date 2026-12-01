import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { Role } from '@ticket/shared';
import { signOut, useSession } from '../lib/auth-client';

const navItems = [
  { to: '/', label: 'Dashboard', end: true, adminOnly: false },
  { to: '/tickets', label: 'Tickets', end: false, adminOnly: false },
  { to: '/users', label: 'Users', end: false, adminOnly: true },
];

export function RootLayout() {
  const navigate = useNavigate();
  const { data: session } = useSession();
  const isAdmin = session?.user.role === Role.Admin;

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen">
      {/* Pinned to the viewport (the page scrolls the window), so nav and sign-out stay in view. */}
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col self-start overflow-y-auto border-r border-slate-200 bg-white p-4">
        <div className="mb-6 text-lg font-semibold">
          <Link to={'/'}>AI Tickets</Link>
        </div>
        <nav className="flex flex-col gap-1">
          {navItems
            .filter((item) => !item.adminOnly || isAdmin)
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `rounded-md px-3 py-2 text-base ${
                    isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
        </nav>
        {session && (
          <div className="mt-auto border-t border-slate-200 pt-4">
            <div className="truncate text-base font-medium">{session.user.name}</div>
            <div className="mb-3 truncate text-sm text-slate-500">{session.user.email}</div>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-base text-slate-700 hover:bg-slate-100"
            >
              Sign out
            </button>
          </div>
        )}
      </aside>
      <main className="min-w-0 flex-1 p-8">
        <Outlet />
      </main>
    </div>
  );
}
