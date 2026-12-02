import type { MouseEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  createColumnHelper,
  functionalUpdate,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type Column,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  PAGE_SIZES,
  type ListTicketsQuery,
  type TicketSortColumn,
  type TicketSummary,
} from '@ticket/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AiResolvedBadge } from '@/components/AiResolvedBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingStatus } from '@/components/PageSkeleton';
import { TablePagination } from '@/components/TablePagination';
import { TextLink } from '@/components/TextLink';
import { TicketFilters } from '@/components/TicketFilters';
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
  categoryLabel,
  formatDateTime,
  priorityLabel,
  statusLabel,
  statusVariant,
} from '@/lib/ticket-labels';
import type { TicketListLocationState } from '@/pages/TicketDetailPage';
import {
  clearFilters,
  fromSortingState,
  hasActiveFilters,
  parseTicketsQuery,
  toSortingState,
  writeTicketsQuery,
} from '@/lib/tickets-query';

/** Clicks on these (or inside them) keep their own behaviour instead of opening the row. */
const INTERACTIVE = 'a, button, input, select, textarea, [role="button"], [role="combobox"]';

/**
 * Whether a click on a row should open the ticket: a plain left click that isn't on a link or
 * button (the subject link handles itself, incl. ctrl/cmd-click for a new tab) and isn't the
 * end of a text selection.
 */
function isRowOpenClick(event: MouseEvent<HTMLTableRowElement>): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return false;
  if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return false;
  return !window.getSelection()?.toString();
}

const features = tableFeatures({ rowSortingFeature, rowPaginationFeature });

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
    cell: ({ row }) => <SubjectLink ticket={row.original} />,
  }),
  columnHelper.accessor('studentName', {
    id: 'from',
    header: 'From',
    sortDescFirst: false,
    cell: ({ row }) => (
      <>
        <div>{row.original.studentName}</div>
        <div className="text-sm text-muted-foreground">{row.original.studentEmail}</div>
      </>
    ),
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    sortDescFirst: false,
    cell: ({ getValue, row }) => (
      <span className="flex items-center gap-1">
        <Badge variant={statusVariant[getValue()]}>{statusLabel[getValue()]}</Badge>
        {row.original.resolvedByAi && <AiResolvedBadge compact />}
      </span>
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
    cell: ({ getValue }) => <time dateTime={getValue()}>{formatDateTime(getValue())}</time>,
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

/** The list's query string, handed to the detail page so "Back to tickets" restores it. */
function listState(search: string): TicketListLocationState {
  return { listSearch: search };
}

/** The row's link: the keyboard / screen-reader path (and ctrl/cmd-click for a new tab). */
function SubjectLink({ ticket }: { ticket: TicketSummary }) {
  const { search } = useLocation();
  return (
    <TextLink to={`/tickets/${ticket.id}`} state={listState(search)} className="font-medium">
      {ticket.subject}
    </TextLink>
  );
}

export function TicketsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  // The URL is the single source of truth for sort, filters and search, so reloads and
  // links keep them.
  const query = parseTicketsQuery(searchParams);
  const { data, isPending, isPlaceholderData, isError, error } = useTickets(query);
  const sorting = toSortingState(query);
  const pagination: PaginationState = { pageIndex: query.page - 1, pageSize: query.pageSize };
  const filtered = hasActiveFilters(query);

  const setQuery = (next: ListTicketsQuery) =>
    setSearchParams((prev) => writeTicketsQuery(prev, next), { replace: true });
  // Any change other than moving between pages starts again at page 1.
  const updateQuery = (changes: Partial<ListTicketsQuery>) =>
    setQuery({ ...query, page: 1, ...changes });
  const resetFilters = () => setQuery(clearFilters(query));
  const goToFirstPage = () => setQuery({ ...query, page: 1 });

  const onSortingChange = (updater: Updater<SortingState>) =>
    updateQuery(fromSortingState(functionalUpdate(updater, sorting)));

  const onPaginationChange = (updater: Updater<PaginationState>) => {
    const next = functionalUpdate(updater, pagination);
    const pageSize = PAGE_SIZES.find((size) => size === next.pageSize) ?? query.pageSize;
    // A new page size starts at page 1; otherwise keep the requested page.
    setQuery({
      ...query,
      pageSize,
      page: pageSize === query.pageSize ? next.pageIndex + 1 : 1,
    });
  };

  const table = useTable({
    features,
    columns,
    data: data?.tickets ?? EMPTY,
    state: { sorting, pagination },
    onSortingChange,
    manualSorting: true,
    enableMultiSort: false,
    enableSortingRemoval: false,
    onPaginationChange,
    manualPagination: true,
    // Unknown until the first response; the pager isn't shown before that.
    rowCount: data?.total,
    autoResetPageIndex: false,
  });

  const rows = table.getRowModel().rows;
  const total = data?.total ?? 0;

  const leafColumns = table.getAllLeafColumns();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Tickets</h1>
      {isPending && <LoadingStatus label="Loading tickets…" />}
      {isPlaceholderData && <LoadingStatus label="Updating tickets…" />}

      <TicketFilters query={query} onChange={updateQuery} onClear={resetFilters} />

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
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={leafColumns.length} className="text-muted-foreground">
                  {total > 0 ? (
                    <div className="flex items-center gap-3">
                      This page is empty.
                      <Button variant="outline" size="sm" onClick={goToFirstPage}>
                        Go to first page
                      </Button>
                    </div>
                  ) : filtered ? (
                    <div className="flex items-center gap-3">
                      No tickets match your filters.
                      <Button variant="outline" size="sm" onClick={resetFilters}>
                        Clear filters
                      </Button>
                    </div>
                  ) : (
                    'No tickets yet — emails sent to the support address appear here.'
                  )}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  // Mouse convenience only: the subject link is the accessible way in.
                  className="cursor-pointer"
                  onClick={(event) => {
                    if (isRowOpenClick(event))
                      void navigate(`/tickets/${row.original.id}`, { state: listState(search) });
                  }}
                >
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

      {data && !isError && (
        <TablePagination
          // From the response, so the range text matches the rows on screen while the next
          // page loads (the buttons are disabled meanwhile).
          page={data.page}
          pageCount={table.getPageCount()}
          pageSize={data.pageSize}
          total={total}
          rowsOnPage={rows.length}
          itemLabel="tickets"
          disabled={isPlaceholderData}
          canPreviousPage={table.getCanPreviousPage()}
          canNextPage={table.getCanNextPage()}
          onFirstPage={() => table.firstPage()}
          onPreviousPage={() => table.previousPage()}
          onNextPage={() => table.nextPage()}
          onLastPage={() => table.lastPage()}
          onPageSizeChange={(pageSize) => table.setPageSize(pageSize)}
        />
      )}
    </div>
  );
}
