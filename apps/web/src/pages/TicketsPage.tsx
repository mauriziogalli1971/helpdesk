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
import { ArrowDown, ArrowUp, ArrowUpDown, MessagesSquare } from 'lucide-react';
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
import { TableFrame } from '@/components/TableFrame';
import { PriorityIndicator } from '@/components/PriorityIndicator';
import { UserAvatar } from '@/components/UserAvatar';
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
  formatListTimestamp,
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
      <div className="max-w-44">
        <div className="truncate">{row.original.studentName}</div>
        <div className="truncate text-sm text-muted-foreground" title={row.original.studentEmail}>
          {row.original.studentEmail}
        </div>
      </div>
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
      return priority ? <PriorityIndicator priority={priority} /> : notSet;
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
    cell: ({ getValue }) => {
      const name = getValue();
      return name ? (
        <span className="flex items-center gap-2">
          <UserAvatar name={name} size="sm" />
          <span className="truncate">{name}</span>
        </span>
      ) : (
        <span className="text-muted-foreground">Unassigned</span>
      );
    },
  }),
  columnHelper.accessor('messageCount', {
    // An icon keeps the column narrow; "Messages" stays its accessible name.
    header: () => (
      <>
        <MessagesSquare aria-hidden="true" />
        <span className="sr-only">Messages</span>
      </>
    ),
    sortDescFirst: true,
    cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span>,
  }),
  columnHelper.accessor('lastMessageAt', {
    header: 'Last activity',
    sortDescFirst: true,
    cell: ({ getValue }) => (
      <time dateTime={getValue()} title={formatDateTime(getValue())} className="tabular-nums">
        {formatListTimestamp(getValue())}
      </time>
    ),
  }),
]);

/**
 * Per-column layout: `column` classes go on the header, body and skeleton cells, `cell` classes on
 * body cells only; `skeleton` is shown while loading.
 */
const layout: Record<TicketSortColumn, { column?: string; cell?: string; skeleton: string }> = {
  id: { skeleton: 'h-4 w-8' },
  // Takes whatever width the other columns leave, truncating (full text in the title).
  subject: { cell: 'w-full max-w-0 min-w-32 truncate', skeleton: 'h-4 w-56' },
  from: { skeleton: 'h-4 w-40' },
  status: { skeleton: 'h-5 w-14 rounded-full' },
  priority: { skeleton: 'h-4 w-14' },
  category: { skeleton: 'h-4 w-28' },
  assignee: { skeleton: 'h-4 w-24' },
  // Visually hidden below 2xl so the table fits a 1280px screen; `sr-only` (not `hidden`) keeps
  // the cells in the accessibility tree, so screen readers still get the count.
  messageCount: {
    column: 'max-2xl:sr-only',
    cell: 'text-right',
    skeleton: 'ml-auto h-4 w-6',
  },
  lastMessageAt: { cell: 'whitespace-nowrap text-muted-foreground', skeleton: 'h-4 w-28' },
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
    <TextLink
      to={`/tickets/${ticket.id}`}
      state={listState(search)}
      title={ticket.subject}
      className="font-medium"
    >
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
      <h1 className="text-3xl font-semibold tracking-tight">Tickets</h1>
      {isPending && <LoadingStatus label="Loading tickets…" />}
      {isPlaceholderData && <LoadingStatus label="Updating tickets…" />}

      <TicketFilters query={query} onChange={updateQuery} onClear={resetFilters} />

      {isError ? (
        <Alert variant="destructive">
          <AlertDescription>Could not load tickets: {error.message}</AlertDescription>
        </Alert>
      ) : (
        <TableFrame>
          <Table aria-busy={isPending || isPlaceholderData}>
            <TableCaption className="sr-only">Tickets</TableCaption>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id} className="bg-muted/60 hover:bg-muted/60">
                  {headerGroup.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    const right = header.column.id === 'messageCount';
                    return (
                      <TableHead
                        key={header.id}
                        aria-sort={sorted ? ariaSort[sorted] : 'none'}
                        className={cn(right && 'text-right', layoutOf(header.column.id).column)}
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
                      <TableCell key={column.id} className={layoutOf(column.id).column}>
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
                    className="cursor-pointer hover:bg-accent/60"
                    onClick={(event) => {
                      if (isRowOpenClick(event))
                        void navigate(`/tickets/${row.original.id}`, { state: listState(search) });
                    }}
                  >
                    {row.getAllCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          layoutOf(cell.column.id).column,
                          layoutOf(cell.column.id).cell,
                        )}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableFrame>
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
