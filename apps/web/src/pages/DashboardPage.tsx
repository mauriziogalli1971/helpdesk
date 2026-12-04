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
import { cn } from '@/lib/utils';
import { OldestOpenTickets } from '@/components/OldestOpenTickets';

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
  /** The headline number (open tickets): larger and in the brand colour. */
  primary?: boolean;
}

const NONE = '—';

function tiles(stats: DashboardStats): Tile[] {
  const aiShare =
    stats.resolvedByAiPercent === null
      ? 'No tickets yet'
      : `${percentFormat.format(stats.resolvedByAiPercent / 100)} of all tickets`;
  return [
    {
      label: 'Open tickets',
      value: numberFormat.format(stats.openTickets),
      hint: 'Waiting for an answer',
      primary: true,
    },
    { label: 'Total tickets', value: numberFormat.format(stats.totalTickets), hint: 'All time' },
    {
      label: 'Resolved by AI',
      value: numberFormat.format(stats.resolvedByAi),
      hint: aiShare,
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

const GRID = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-4';

function StatTile({ tile }: { tile: Tile }) {
  return (
    <Card className={cn(tile.primary && 'bg-primary/5 ring-primary/25')}>
      <CardContent>
        <dl className="flex flex-col gap-1">
          <dt className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            {tile.ai && <Sparkles aria-hidden="true" className="size-4 text-ai" />}
            {tile.label}
          </dt>
          <dd
            className={cn(
              'font-semibold tracking-tight tabular-nums',
              tile.primary ? 'text-4xl text-primary' : 'text-3xl',
            )}
          >
            {tile.value}
          </dd>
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
      <h1 className="text-3xl font-semibold tracking-tight">Dashboard</h1>
      {isPending ? (
        <Section busy>
          <LoadingStatus label="Loading dashboard…" />
          <div className={GRID} aria-hidden="true">
            {Array.from({ length: 4 }, (_, i) => (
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
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <TicketsPerDayChart />
        <OldestOpenTickets />
      </div>
    </div>
  );
}
