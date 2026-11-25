import { Link, useSearchParams } from 'react-router';
import {
  createColumnHelper,
  functionalUpdate,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type Column,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Category,
  Priority,
  TicketStatus,
  type TicketSortColumn,
  type TicketSummary,
} from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import {
  fromSortingState,
  parseTicketSort,
  toSortingState,
  writeTicketSort,
} from '@/lib/ticket-sort';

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

const priorityLabel: Record<Priority, string> = {
  [Priority.Low]: 'Low',
  [Priority.Medium]: 'Medium',
  [Priority.High]: 'High',
};

const categoryLabel: Record<Category, string> = {
  [Category.GeneralQuestion]: 'General question',
  [Category.TechnicalQuestion]: 'Technical question',
  [Category.RefundRequest]: 'Refund request',
};

const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const features = tableFeatures({ rowSortingFeature });

const columnHelper = createColumnHelper<typeof features, TicketSummary>();

/** Shown for priority / category until the AI classifies the ticket. */
const notSet = <span className="text-muted-foreground">—</span>;

// Nullable fields resolve to `undefined` so `sortUndefined: 'last'` keeps them at the
// bottom in both directions. Ranked columns sort by number, the rest by text.
// Sorting happens on the server (`manualSorting`); `sortDescFirst` is set on every column
// because without a sorted row model TanStack would guess the first direction from the data.
const columns = columnHelper.columns([
  columnHelper.accessor('id', {
    header: '#',
    sortDescFirst: true,
    cell: ({ getValue }) => (
      <span className="text-muted-foreground tabular-nums">{getValue()}</span>
    ),
  }),
  columnHelper.accessor('subject', {
    header: 'Subject',
    sortDescFirst: false,
    cell: ({ row }) => (
      <Link to={`/tickets/${row.original.id}`} className="font-medium hover:underline">
        {row.original.subject}
      </Link>
    ),
  }),
  columnHelper.accessor('studentName', {
    id: 'from',
    header: 'From',
    sortDescFirst: false,
    cell: ({ row }) => (
      <>
        <div>{row.original.studentName}</div>
        <div className="text-xs text-muted-foreground">{row.original.studentEmail}</div>
      </>
    ),
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    sortDescFirst: false,
    cell: ({ getValue }) => (
      <Badge variant={statusVariant[getValue()]}>{statusLabel[getValue()]}</Badge>
    ),
  }),
  columnHelper.accessor('priority', {
    header: 'Priority',
    sortDescFirst: true,
    cell: ({ getValue }) => {
      const priority = getValue();
      return priority ? priorityLabel[priority] : notSet;
    },
  }),
  columnHelper.accessor('category', {
    header: 'Category',
    sortDescFirst: false,
    cell: ({ getValue }) => {
      const category = getValue();
      return category ? categoryLabel[category] : notSet;
    },
  }),
  columnHelper.accessor((t) => t.assignee?.name, {
    id: 'assignee',
    header: 'Assignee',
    sortDescFirst: false,
    cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">Unassigned</span>,
  }),
  columnHelper.accessor('messageCount', {
    header: 'Messages',
    sortDescFirst: true,
    cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span>,
  }),
  columnHelper.accessor('lastMessageAt', {
    header: 'Last activity',
    sortDescFirst: true,
    cell: ({ getValue }) => (
      <time dateTime={getValue()}>{dateTimeFormat.format(new Date(getValue()))}</time>
    ),
  }),
]);

/** Per-column layout: cell classes and the skeleton shown while loading. */
const layout: Record<TicketSortColumn, { cell?: string; skeleton: string }> = {
  id: { skeleton: 'h-4 w-8' },
  subject: { cell: 'max-w-md truncate', skeleton: 'h-4 w-56' },
  from: { skeleton: 'h-4 w-40' },
  status: { skeleton: 'h-5 w-14 rounded-full' },
  priority: { skeleton: 'h-4 w-14' },
  category: { skeleton: 'h-4 w-28' },
  assignee: { skeleton: 'h-4 w-24' },
  messageCount: { cell: 'text-right', skeleton: 'ml-auto h-4 w-6' },
  lastMessageAt: { skeleton: 'h-4 w-36' },
};
const layoutOf = (columnId: string) => layout[columnId as TicketSortColumn];

const SKELETON_ROWS = 5;
const EMPTY: TicketSummary[] = [];

const ariaSort = { asc: 'ascending', desc: 'descending' } as const;

function SortIcon({ column }: { column: Column<typeof features, TicketSummary> }) {
  const sorted = column.getIsSorted();
  if (sorted === 'asc') return <ArrowUp aria-hidden="true" />;
  if (sorted === 'desc') return <ArrowDown aria-hidden="true" />;
  return <ArrowUpDown aria-hidden="true" className="text-muted-foreground" />;
}

export function TicketsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // The URL is the single source of truth for the sort, so reloads and links keep it.
  const query = parseTicketSort(searchParams);
  const { data, isPending, isPlaceholderData, isError, error } = useTickets(query);
  const sorting = toSortingState(query);

  const onSortingChange = (updater: Updater<SortingState>) =>
    setSearchParams(
      (prev) => writeTicketSort(prev, fromSortingState(functionalUpdate(updater, sorting))),
      { replace: true },
    );

  const table = useTable({
    features,
    columns,
    data: data?.tickets ?? EMPTY,
    state: { sorting },
    onSortingChange,
    manualSorting: true,
    enableMultiSort: false,
    enableSortingRemoval: false,
  });

  const leafColumns = table.getAllLeafColumns();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Tickets</h1>
      {isPending && <LoadingStatus label="Loading tickets…" />}
      {isPlaceholderData && <LoadingStatus label="Sorting tickets…" />}

      {isError ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load tickets: {error.message}</AlertDescription>
        </Alert>
      ) : (
        <Table aria-busy={isPending || isPlaceholderData}>
          <TableCaption className="sr-only">Tickets</TableCaption>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  const right = header.column.id === 'messageCount';
                  return (
                    <TableHead
                      key={header.id}
                      aria-sort={sorted ? ariaSort[sorted] : 'none'}
                      className={cn(right && 'text-right')}
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        className={cn('-mx-2.5', right && 'flex-row-reverse')}
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <table.FlexRender header={header} />
                        <SortIcon column={header.column} />
                      </Button>
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody className={cn(isPlaceholderData && 'opacity-60')}>
            {isPending ? (
              Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <TableRow key={i} aria-hidden="true">
                  {leafColumns.map((column) => (
                    <TableCell key={column.id}>
                      <Skeleton className={layoutOf(column.id).skeleton} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={leafColumns.length} className="text-muted-foreground">
                  No tickets yet — emails sent to the support address appear here.
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id} className={layoutOf(cell.column.id).cell}>
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
