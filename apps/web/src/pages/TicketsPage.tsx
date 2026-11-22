import { Link } from 'react-router';
import { TicketStatus } from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingStatus } from '@/components/PageSkeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useTickets } from '@/hooks/use-tickets';

const statusLabel: Record<TicketStatus, string> = {
  [TicketStatus.Open]: 'Open',
  [TicketStatus.Resolved]: 'Resolved',
  [TicketStatus.Closed]: 'Closed',
};

const statusVariant = {
  [TicketStatus.Open]: 'default',
  [TicketStatus.Resolved]: 'secondary',
  [TicketStatus.Closed]: 'outline',
} as const satisfies Record<TicketStatus, string>;

const SKELETON_ROWS = 5;
const COLUMN_COUNT = 6;

const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function TicketsPage() {
  const { data, isPending, isError, error } = useTickets();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Tickets</h1>
      {isPending && <LoadingStatus label="Loading tickets…" />}

      {isError ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load tickets: {error.message}</AlertDescription>
        </Alert>
      ) : (
        <Table aria-busy={isPending}>
          <TableCaption className="sr-only">Tickets</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Subject</TableHead>
              <TableHead>From</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Messages</TableHead>
              <TableHead>Last activity</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isPending ? (
              Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <TableRow key={i} aria-hidden="true">
                  <TableCell>
                    <Skeleton className="h-4 w-8" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-56" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-40" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-14 rounded-full" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="ml-auto h-4 w-6" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-36" />
                  </TableCell>
                </TableRow>
              ))
            ) : data.tickets.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLUMN_COUNT} className="text-muted-foreground">
                  No tickets yet — emails sent to the support address appear here.
                </TableCell>
              </TableRow>
            ) : (
              data.tickets.map((ticket) => (
                <TableRow key={ticket.id}>
                  <TableCell className="text-muted-foreground tabular-nums">{ticket.id}</TableCell>
                  <TableCell className="max-w-md truncate font-medium">
                    <Link to={`/tickets/${ticket.id}`} className="hover:underline">
                      {ticket.subject}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div>{ticket.studentName}</div>
                    <div className="text-xs text-muted-foreground">{ticket.studentEmail}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant[ticket.status]}>
                      {statusLabel[ticket.status]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{ticket.messageCount}</TableCell>
                  <TableCell>
                    <time dateTime={ticket.lastMessageAt}>
                      {dateTimeFormat.format(new Date(ticket.lastMessageAt))}
                    </time>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
