import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import type { DashboardStats } from '@ticket/shared';
import { LoadingStatus } from '@/components/PageSkeleton';
import { TicketsPerDayChart } from '@/components/TicketsPerDayChart';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useDashboardStats } from '@/hooks/use-dashboard';
import { formatDuration } from '@/lib/format-duration';

const numberFormat = new Intl.NumberFormat(undefined, { notation: 'compact' });
const percentFormat = new Intl.NumberFormat(undefined, {
  style: 'percent',
  maximumFractionDigits: 1,
});

interface Tile {
  label: string;
  value: string;
  hint: string;
  ai?: boolean;
}

const NONE = '—';

function tiles(stats: DashboardStats): Tile[] {
  return [
    { label: 'Total tickets', value: numberFormat.format(stats.totalTickets), hint: 'All time' },
    {
      label: 'Open tickets',
      value: numberFormat.format(stats.openTickets),
      hint: 'Waiting for an answer',
    },
    {
      label: 'Resolved by AI',
      value: numberFormat.format(stats.resolvedByAi),
      hint: 'Answered from the knowledge base',
      ai: true,
    },
    {
      label: 'Resolved by AI (share)',
      value:
        stats.resolvedByAiPercent === null
          ? NONE
          : percentFormat.format(stats.resolvedByAiPercent / 100),
      hint: 'Of all tickets',
      ai: true,
    },
    {
      label: 'Average resolution time',
      value:
        stats.averageResolutionSeconds === null
          ? NONE
          : formatDuration(stats.averageResolutionSeconds),
      hint: 'From arrival to resolved',
    },
  ];
}

const GRID = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5';

function StatTile({ tile }: { tile: Tile }) {
  return (
    <Card>
      <CardContent>
        <dl className="flex flex-col gap-1">
          <dt className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {tile.ai && <Sparkles aria-hidden="true" className="size-4 text-ai" />}
            {tile.label}
          </dt>
          <dd className="text-3xl font-semibold">{tile.value}</dd>
          <dd className="text-sm text-muted-foreground">{tile.hint}</dd>
        </dl>
      </CardContent>
    </Card>
  );
}

function Section({ children, busy }: { children: ReactNode; busy?: boolean }) {
  return (
    <section aria-label="Ticket metrics" aria-busy={busy || undefined}>
      {children}
    </section>
  );
}

export function DashboardPage() {
  const { data, error, isPending } = useDashboardStats();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      {isPending ? (
        <Section busy>
          <LoadingStatus label="Loading dashboard…" />
          <div className={GRID} aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-32 rounded-xl" />
            ))}
          </div>
        </Section>
      ) : error ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load the dashboard: {error.message}</AlertDescription>
        </Alert>
      ) : (
        <Section>
          <div className={GRID}>
            {tiles(data.stats).map((tile) => (
              <StatTile key={tile.label} tile={tile} />
            ))}
          </div>
        </Section>
      )}
      <TicketsPerDayChart />
    </div>
  );
}
