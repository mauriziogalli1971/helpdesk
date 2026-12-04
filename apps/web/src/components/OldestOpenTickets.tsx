import { useId } from 'react';
import { LoadingStatus } from '@/components/PageSkeleton';
import { PriorityIndicator } from '@/components/PriorityIndicator';
import { TextLink } from '@/components/TextLink';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useOldestOpenTickets } from '@/hooks/use-tickets';
import { formatDateTime } from '@/lib/ticket-labels';
import { formatTimeAgo } from '@/lib/relative-time';

/** How many tickets the card lists. */
export const OLDEST_OPEN_SHOWN = 5;

/**
 * Dashboard card: the open tickets that have been quiet the longest, so nothing sits forgotten.
 * Each links to its ticket.
 */
export function OldestOpenTickets() {
  const titleId = useId();
  const { data, error, isPending } = useOldestOpenTickets();
  const tickets = data?.tickets.slice(0, OLDEST_OPEN_SHOWN) ?? [];

  return (
    <section aria-labelledby={titleId}>
      <Card>
        <CardHeader>
          <CardTitle id={titleId} className="text-lg">
            Oldest open tickets
          </CardTitle>
          <CardDescription>Longest without new activity</CardDescription>
        </CardHeader>
        <CardContent aria-busy={isPending || undefined}>
          {isPending ? (
            <>
              <LoadingStatus label="Loading oldest open tickets…" />
              <div aria-hidden="true" className="flex flex-col gap-4">
                {Array.from({ length: OLDEST_OPEN_SHOWN }, (_, i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            </>
          ) : error ? (
            <Alert variant="destructive">
              <AlertDescription>
                Could not load the oldest open tickets: {error.message}
              </AlertDescription>
            </Alert>
          ) : tickets.length === 0 ? (
            <p className="text-muted-foreground">No open tickets. Everything has an answer.</p>
          ) : (
            <ol className="flex flex-col divide-y">
              {tickets.map((ticket) => (
                <li key={ticket.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <TextLink to={`/tickets/${ticket.id}`} className="truncate font-medium">
                    <span className="text-muted-foreground tabular-nums">#{ticket.id}</span>{' '}
                    {ticket.subject}
                  </TextLink>
                  <div className="flex items-center gap-3 text-sm text-muted-foreground">
                    <time
                      dateTime={ticket.lastMessageAt}
                      title={formatDateTime(ticket.lastMessageAt)}
                    >
                      {formatTimeAgo(ticket.lastMessageAt)}
                    </time>
                    {ticket.priority && <PriorityIndicator priority={ticket.priority} />}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
