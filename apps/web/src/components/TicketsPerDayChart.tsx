import { useId, useState } from 'react';
import { TICKETS_PER_DAY_DAYS, type TicketsPerDay } from '@ticket/shared';
import { LoadingStatus } from '@/components/PageSkeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useTicketsPerDay } from '@/hooks/use-dashboard';
import { dayLabel, dayLongLabel, niceTicks, ticketCount } from '@/lib/day-chart';

/** The x-axis labels every 7th day counting back from today, so today is always labelled. */
const isLabelled = (index: number, total: number) => (total - 1 - index) % 7 === 0;

function Bars({ days }: { days: TicketsPerDay[] }) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = niceTicks(Math.max(...days.map((d) => d.count)));
  const top = ticks.at(-1)!;
  const percent = (value: number) => `${(value / top) * 100}%`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        {/* Y axis: clean ticks; values beyond them live in the tooltips and the table. */}
        <div
          className="relative h-48 w-8 shrink-0 text-sm text-muted-foreground"
          aria-hidden="true"
        >
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 translate-y-1/2 leading-none tabular-nums"
              style={{ bottom: percent(tick) }}
            >
              {tick}
            </span>
          ))}
        </div>
        <div className="relative h-48 flex-1">
          {ticks.map((tick) => (
            <div
              key={tick}
              aria-hidden="true"
              className="absolute inset-x-0 border-t border-border"
              style={{ bottom: percent(tick) }}
            />
          ))}
          <div className="absolute inset-0 flex" onPointerLeave={() => setActive(null)}>
            {days.map((day, i) => (
              <div
                key={day.date}
                role="img"
                tabIndex={0}
                aria-label={`${dayLongLabel(day.date)}: ${ticketCount(day.count)}`}
                className="group relative flex h-full flex-1 items-end justify-center px-px outline-none focus-visible:bg-muted"
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              >
                {day.count > 0 && (
                  <div
                    className="w-full max-w-6 rounded-t-[4px] bg-primary group-hover:bg-primary/70 group-focus-visible:bg-primary/70"
                    style={{ height: percent(day.count) }}
                  />
                )}
                {active === i && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 z-10 mb-1 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-sm whitespace-nowrap text-popover-foreground shadow-md"
                    style={{ bottom: percent(day.count) }}
                  >
                    <span className="font-semibold">{ticketCount(day.count)}</span>
                    <span className="block text-muted-foreground">{dayLongLabel(day.date)}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* X axis: same columns as the bars. */}
      <div className="flex gap-2 text-sm text-muted-foreground" aria-hidden="true">
        <div className="w-8 shrink-0" />
        <div className="flex flex-1">
          {days.map((day, i) => (
            <div key={day.date} className="relative h-5 flex-1">
              {isLabelled(i, days.length) && (
                <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">
                  {dayLabel(day.date)}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DaysTable({ days, caption }: { days: TicketsPerDay[]; caption: string }) {
  return (
    <div className="max-h-80 overflow-y-auto">
      <table className="w-full text-base">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-card text-left text-sm text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 font-medium">
              Date
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Tickets
            </th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date} className="border-t">
              <td className="py-1.5">
                <time dateTime={day.date}>{dayLabel(day.date)}</time>
              </td>
              <td className="py-1.5 text-right tabular-nums">{day.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TITLE = 'New tickets per day';

/** Bar chart of new tickets per day over the last 30 days, with a table view. */
export function TicketsPerDayChart() {
  const { data, error, isPending } = useTicketsPerDay();
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();

  return (
    <section aria-labelledby={titleId}>
      <Card>
        <CardHeader>
          <CardTitle id={titleId} className="text-lg">
            {TITLE}
          </CardTitle>
          <CardDescription>Last {TICKETS_PER_DAY_DAYS} days</CardDescription>
          {data && (
            <CardAction>
              <Button variant="outline" size="sm" onClick={() => setShowTable((v) => !v)}>
                {showTable ? 'Show chart' : 'Show table'}
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent aria-busy={isPending || undefined}>
          {isPending ? (
            <>
              <LoadingStatus label="Loading chart…" />
              <Skeleton aria-hidden="true" className="h-56 w-full" />
            </>
          ) : error ? (
            <Alert variant="destructive">
              <AlertDescription>Could not load the chart: {error.message}</AlertDescription>
            </Alert>
          ) : showTable ? (
            <DaysTable days={data.days} caption={TITLE} />
          ) : (
            <Bars days={data.days} />
          )}
        </CardContent>
      </Card>
    </section>
  );
}
