import { Link, NavLink, Outlet } from 'react-router';
import { Inbox, LayoutDashboard, Users, type LucideIcon } from 'lucide-react';
import { Role } from '@ticket/shared';
import { useSession } from '../lib/auth-client';
import { BrandMark } from '@/components/BrandMark';
import { UserMenu } from '@/components/UserMenu';
import { useMyOpenTicketCount } from '@/hooks/use-tickets';
import { cn } from '@/lib/utils';

const navItems: {
  to: string;
  label: string;
  Icon: LucideIcon;
  end: boolean;
  adminOnly: boolean;
}[] = [
  { to: '/', label: 'Dashboard', Icon: LayoutDashboard, end: true, adminOnly: false },
  { to: '/tickets', label: 'Tickets', Icon: Inbox, end: false, adminOnly: false },
  { to: '/users', label: 'Users', Icon: Users, end: false, adminOnly: true },
];

/** "3" next to Tickets: open tickets assigned to me. Hidden at zero. */
function MyOpenCount() {
  const count = useMyOpenTicketCount();
  if (!count) return null;
  return (
    <>
      <span
        aria-hidden="true"
        className="ml-auto rounded-full bg-primary px-2 py-0.5 text-sm leading-none font-medium text-primary-foreground tabular-nums"
      >
        {count}
      </span>
      <span className="sr-only">, {count} open assigned to you</span>
    </>
  );
}

export function RootLayout() {
  const { data: session } = useSession();
  const isAdmin = session?.user.role === Role.Admin;

  return (
    <div className="flex min-h-screen">
      {/* Pinned to the viewport (the page scrolls the window), so nav and the account menu stay in view. */}
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col self-start overflow-y-auto border-r border-sidebar-border bg-sidebar p-3 text-sidebar-foreground">
        <Link
          to="/"
          className="mb-6 rounded-lg px-2 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <BrandMark />
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {navItems
            .filter((item) => !item.adminOnly || isAdmin)
            .map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'relative flex items-center gap-3 rounded-lg px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    isActive
                      ? 'bg-sidebar-accent font-medium text-primary before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary'
                      : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
                  )
                }
              >
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                {label}
                {to === '/tickets' && <MyOpenCount />}
              </NavLink>
            ))}
        </nav>
        {session && (
          <div className="mt-auto border-t border-sidebar-border pt-3">
            <UserMenu name={session.user.name} email={session.user.email} />
          </div>
        )}
      </aside>
      <main className="min-w-0 flex-1 px-8 py-8 2xl:px-10">
        <Outlet />
      </main>
    </div>
  );
}
