import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router';
import { Category, Priority, TicketStatus, type ListTicketsResponse } from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { TicketsPage } from './TicketsPage';

// In API order (last activity, newest first): #12, #9, #7.
const tickets: ListTicketsResponse['tickets'] = [
  {
    id: 12,
    subject: 'Cannot log in',
    status: TicketStatus.Open,
    category: Category.TechnicalQuestion,
    priority: Priority.Low,
    studentName: 'Stu Dent',
    studentEmail: 'stu@example.com',
    assignee: { id: 'u-agent', name: 'Agent Smith' },
    messageCount: 2,
    createdAt: '2026-11-20T09:00:00.000Z',
    lastMessageAt: '2026-11-21T10:30:00.000Z',
    resolvedByAi: false,
  },
  {
    id: 9,
    subject: 'Video stutters',
    status: TicketStatus.Closed,
    category: Category.GeneralQuestion,
    priority: Priority.High,
    studentName: 'Bob Bee',
    studentEmail: 'bob@example.com',
    assignee: { id: 'u-admin', name: 'Ada Admin' },
    messageCount: 5,
    createdAt: '2026-11-19T09:00:00.000Z',
    lastMessageAt: '2026-11-20T12:00:00.000Z',
    resolvedByAi: false,
  },
  {
    id: 7,
    // Lowercase on purpose: subject sorting ignores case.
    subject: 'refund for course',
    status: TicketStatus.Resolved,
    category: null,
    priority: null,
    studentName: 'Ann Other',
    studentEmail: 'ann@example.com',
    assignee: null,
    messageCount: 1,
    createdAt: '2026-11-18T09:00:00.000Z',
    lastMessageAt: '2026-11-19T08:00:00.000Z',
    resolvedByAi: true,
  },
];

/** A one-page list response (defaults: page 1 of 25, total = the rows given). */
const listResponse = (
  rows: ListTicketsResponse['tickets'],
  paging: Partial<Omit<ListTicketsResponse, 'tickets'>> = {},
): ListTicketsResponse => ({ tickets: rows, total: rows.length, page: 1, pageSize: 25, ...paging });

type Respond = () => Response | Promise<Response>;

/** Stubs fetch: responses are used in order, the last one repeats. */
function mockFetch(...responses: [Respond, ...Respond[]]) {
  const queue = [...responses];
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => (queue.length > 1 ? queue.shift()! : queue[0]!)());
}

const json =
  (body: unknown, status = 200) =>
  () =>
    Response.json(body, { status });

/** Renders the current query string, to assert what the page writes to the URL. */
function LocationProbe() {
  return <div aria-label="Location search">{useLocation().search}</div>;
}

const getTable = () => screen.getByRole('table', { name: 'Tickets' });
/** Data rows only (skips the header row). */
const getBodyRows = () => within(getTable()).getAllByRole('row').slice(1);
/** Ticket ids of the rendered rows, top to bottom. */
const getRowIds = () =>
  getBodyRows().map((row) => Number(within(row).getAllByRole('cell')[0]?.textContent));
const sortButton = (name: string) => screen.getByRole('button', { name });
const columnHeader = (name: string) => screen.getByRole('columnheader', { name });
const locationSearch = () => screen.getByLabelText('Location search');

/** Fixtures by id, so a test can answer a request with any order. */
const byId = new Map(tickets.map((t) => [t.id, t]));
const ticketsInOrder = (...ids: number[]) => listResponse(ids.map((id) => byId.get(id)!));

/** URLs the page has requested, in order. */
const requestedUrls = (fetchMock: ReturnType<typeof mockFetch>) =>
  fetchMock.mock.calls.map(([url]) => String(url));

/**
 * Renders the page; the server answers each request with `respond(url)` (default: the
 * fixtures in API order). Waits for the first rows.
 */
async function renderLoaded(
  initialEntries = ['/tickets'],
  respond: (url: string) => unknown = () => listResponse(tickets),
) {
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) => Response.json(respond(String(url))));
  renderWithRouter(
    <>
      <TicketsPage />
      <LocationProbe />
    </>,
    { initialEntries },
  );
  await screen.findByText('Cannot log in');
  return fetchMock;
}

describe('TicketsPage', () => {
  it('shows skeletons and announces loading while the request is pending', () => {
    mockFetch(() => new Promise<Response>(() => {}));

    renderWithRouter(<TicketsPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Tickets' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading tickets…');
    expect(getTable()).toHaveAttribute('aria-busy', 'true');
    // Skeleton rows are hidden from assistive technology.
    expect(within(getTable()).getAllByRole('row')).toHaveLength(1);
  });

  it('requests the default sort and renders one row per ticket, in the order returned', async () => {
    const fetchMock = mockFetch(json(listResponse(tickets)));

    renderWithRouter(<TicketsPage />);

    await screen.findByText('Cannot log in');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=25',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(getTable()).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    const rows = getBodyRows();
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((c) => c.textContent),
      ),
    ).toEqual([
      [
        '12',
        'Cannot log in',
        'Stu Dentstu@example.com',
        'Open',
        'Low',
        'Technical question',
        'Agent Smith',
        '2',
        expect.any(String),
      ],
      [
        '9',
        'Video stutters',
        'Bob Beebob@example.com',
        'Closed',
        'High',
        'General question',
        'Ada Admin',
        '5',
        expect.any(String),
      ],
      [
        '7',
        'refund for course',
        'Ann Otherann@example.com',
        'ResolvedAI',
        '—',
        '—',
        'Unassigned',
        '1',
        expect.any(String),
      ],
    ]);
    expect(rows.map((row) => row.querySelector('time')?.getAttribute('datetime'))).toEqual([
      '2026-11-21T10:30:00.000Z',
      '2026-11-20T12:00:00.000Z',
      '2026-11-19T08:00:00.000Z',
    ]);
  });

  it('links each subject to the ticket detail page', async () => {
    mockFetch(json(listResponse(tickets)));

    renderWithRouter(<TicketsPage />);

    expect(await screen.findByRole('link', { name: 'Cannot log in' })).toHaveAttribute(
      'href',
      '/tickets/12',
    );
  });

  it('marks only tickets resolved by AI', async () => {
    mockFetch(json(listResponse(tickets)));

    renderWithRouter(<TicketsPage />);

    await screen.findByRole('link', { name: 'Cannot log in' });
    const marks = screen.getAllByLabelText('Resolved by AI');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.closest('tr')).toHaveTextContent('refund for course');
  });

  it('shows an empty state when there are no tickets', async () => {
    mockFetch(json(listResponse([])));

    renderWithRouter(<TicketsPage />);

    expect(
      await screen.findByText('No tickets yet — emails sent to the support address appear here.'),
    ).toBeInTheDocument();
  });

  it('shows the server error for a 4xx response without retrying', async () => {
    const fetchMock = mockFetch(json({ error: 'Unauthorized' }, 401));

    renderWithRouter(<TicketsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load tickets: Unauthorized',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('retries a 5xx response 3 times, then shows a generic error', async () => {
    const fetchMock = mockFetch(() => new Response('upstream down', { status: 500 }));

    renderWithRouter(<TicketsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load tickets: Request failed (500)',
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe('TicketsPage row click', () => {
  /** Stands in for the detail page: shows where the row click went and the router state. */
  function DetailProbe() {
    const { pathname, state } = useLocation();
    return <div aria-label="Detail page">{`${pathname} ${JSON.stringify(state)}`}</div>;
  }

  async function renderWithDetailRoute(initialEntry = '/tickets') {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json(listResponse(tickets)),
    );
    renderWithRouter(
      <Routes>
        <Route path="/tickets" element={<TicketsPage />} />
        <Route path="/tickets/:ticketId" element={<DetailProbe />} />
      </Routes>,
      { initialEntries: [initialEntry] },
    );
    await screen.findByText('Cannot log in');
  }

  const fromCell = (name: string) => screen.getByText(name).closest('td')!;

  it('opens the ticket when any cell of its row is clicked, passing the list query', async () => {
    await renderWithDetailRoute('/tickets?status=open&page=2');

    fireEvent.click(fromCell('Bob Bee'));

    expect(screen.getByLabelText('Detail page')).toHaveTextContent(
      '/tickets/9 {"listSearch":"?status=open&page=2"}',
    );
  });

  it('opens the ticket from the subject link too', async () => {
    await renderWithDetailRoute();

    fireEvent.click(screen.getByRole('link', { name: 'Video stutters' }));

    expect(screen.getByLabelText('Detail page')).toHaveTextContent('/tickets/9 {"listSearch":""}');
  });

  it('ignores modifier clicks and clicks that end a text selection', async () => {
    await renderWithDetailRoute();

    fireEvent.click(fromCell('Bob Bee'), { ctrlKey: true });
    fireEvent.click(fromCell('Bob Bee'), { metaKey: true });
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'Bob',
    } as Selection);
    fireEvent.click(fromCell('Bob Bee'));

    expect(screen.queryByLabelText('Detail page')).not.toBeInTheDocument();
    expect(getTable()).toBeInTheDocument();
  });

  it('does not open a ticket when a column header is clicked', async () => {
    await renderWithDetailRoute();

    fireEvent.click(sortButton('Subject'));

    expect(screen.queryByLabelText('Detail page')).not.toBeInTheDocument();
  });
});

describe('TicketsPage sorting', () => {
  it('requests the latest activity first by default and marks that column', async () => {
    const fetchMock = await renderLoaded();

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=25',
    ]);
    expect(getRowIds()).toEqual([12, 9, 7]);
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'descending');
    expect(columnHeader('Subject')).toHaveAttribute('aria-sort', 'none');
    expect(locationSearch()).toBeEmptyDOMElement();
  });

  it('asks the server for subject A→Z, then Z→A, and writes it to the URL', async () => {
    const fetchMock = await renderLoaded();

    fireEvent.click(sortButton('Subject'));
    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toContain(
        '/api/tickets?sort=subject&order=asc&page=1&pageSize=25',
      ),
    );
    expect(columnHeader('Subject')).toHaveAttribute('aria-sort', 'ascending');
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'none');
    expect(locationSearch()).toHaveTextContent('?sort=subject&order=asc');

    fireEvent.click(sortButton('Subject'));
    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toContain(
        '/api/tickets?sort=subject&order=desc&page=1&pageSize=25',
      ),
    );
    expect(columnHeader('Subject')).toHaveAttribute('aria-sort', 'descending');
    expect(locationSearch()).toHaveTextContent('?sort=subject&order=desc');
  });

  it.each([
    ['#', 'id', 'desc'],
    ['Priority', 'priority', 'desc'],
    ['Messages', 'messageCount', 'desc'],
    ['From', 'from', 'asc'],
    ['Status', 'status', 'asc'],
    ['Category', 'category', 'asc'],
    ['Assignee', 'assignee', 'asc'],
  ])('a first click on %s requests sort=%s&order=%s', async (label, sort, order) => {
    const fetchMock = await renderLoaded();

    fireEvent.click(sortButton(label));

    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toContain(
        `/api/tickets?sort=${sort}&order=${order}&page=1&pageSize=25`,
      ),
    );
  });

  it('renders rows in the order the server returns, without re-sorting them', async () => {
    // Deliberately not sorted by subject: the table must show the server's order as is.
    await renderLoaded(['/tickets'], (url) =>
      url.includes('sort=subject') ? ticketsInOrder(7, 12, 9) : listResponse(tickets),
    );

    fireEvent.click(sortButton('Subject'));

    await waitFor(() => expect(getRowIds()).toEqual([7, 12, 9]));
  });

  it('keeps the current rows, marked busy, while the next sort loads', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => Response.json(listResponse(tickets)))
      .mockImplementation(() => new Promise<Response>(() => {}));
    renderWithRouter(<TicketsPage />, { initialEntries: ['/tickets'] });
    await screen.findByText('Cannot log in');

    fireEvent.click(sortButton('Priority'));

    expect(await screen.findByRole('status')).toHaveTextContent('Updating tickets…');
    expect(getTable()).toHaveAttribute('aria-busy', 'true');
    expect(getRowIds()).toEqual([12, 9, 7]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('requests the sort from the URL on load', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=assignee&order=asc']);

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=assignee&order=asc&page=1&pageSize=25',
    ]);
    expect(columnHeader('Assignee')).toHaveAttribute('aria-sort', 'ascending');
  });

  it('falls back to the default sort for invalid URL params', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=bogus&order=sideways']);

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=25',
    ]);
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'descending');
  });

  it('drops only the invalid field: a valid order next to a bad column is kept', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=bogus&order=asc']);

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=asc&page=1&pageSize=25',
    ]);
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'ascending');
  });

  it('removes the URL params when going back to the default sort', async () => {
    await renderLoaded(['/tickets?sort=subject&order=asc']);

    fireEvent.click(sortButton('Last activity'));

    await waitFor(() => expect(locationSearch()).toBeEmptyDOMElement());
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'descending');
  });
});

/** Picks `option` in the filter select labelled `label` (keyboard: Base UI ignores a bare click). */
async function chooseFilter(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  const item = await screen.findByRole('option', { name: option });
  item.focus();
  fireEvent.keyDown(item, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}

const searchBox = () => screen.getByRole('searchbox', { name: 'Search tickets' });

describe('TicketsPage filters', () => {
  it.each([
    ['Status', 'Closed', 'status=closed'],
    ['Priority', 'High', 'priority=high'],
    ['Priority', 'Not set', 'priority=none'],
    ['Category', 'Refund request', 'category=refund_request'],
    ['Category', 'Not set', 'category=none'],
    ['Assignee', 'Assigned to me', 'assignee=me'],
    ['Assignee', 'Unassigned', 'assignee=unassigned'],
  ])('%s "%s" requests %s and writes it to the URL', async (label, option, param) => {
    const fetchMock = await renderLoaded();

    await chooseFilter(label, option);

    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toContain(
        `/api/tickets?sort=lastMessageAt&order=desc&${param}&page=1&pageSize=25`,
      ),
    );
    expect(locationSearch()).toHaveTextContent(`?${param}`);
    expect(screen.getByRole('combobox', { name: label })).toHaveTextContent(option);
  });

  it('choosing "All" removes the filter again', async () => {
    const fetchMock = await renderLoaded(['/tickets?status=open']);

    await chooseFilter('Status', 'All statuses');

    await waitFor(() => expect(locationSearch()).toBeEmptyDOMElement());
    expect(requestedUrls(fetchMock).at(-1)).toBe(
      '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=25',
    );
  });

  it('searches once typing pauses, not on every keystroke', async () => {
    const fetchMock = await renderLoaded();

    for (const text of ['l', 'lo', 'log', 'login ']) {
      fireEvent.change(searchBox(), { target: { value: text } });
    }
    // Nothing is requested while the debounce is pending.
    expect(requestedUrls(fetchMock)).toHaveLength(1);

    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toEqual([
        '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=25',
        '/api/tickets?sort=lastMessageAt&order=desc&q=login&page=1&pageSize=25',
      ]),
    );
    expect(locationSearch()).toHaveTextContent('?q=login');
    // The typed text (trailing space included) is left as the user typed it.
    expect(searchBox()).toHaveValue('login ');
  });

  it('applies filters and search from the URL on load, keeping the sort', async () => {
    const fetchMock = await renderLoaded([
      '/tickets?sort=subject&order=asc&status=resolved&assignee=me&q=refund',
    ]);

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=subject&order=asc&status=resolved&assignee=me&q=refund&page=1&pageSize=25',
    ]);
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Resolved');
    expect(screen.getByRole('combobox', { name: 'Assignee' })).toHaveTextContent('Assigned to me');
    expect(searchBox()).toHaveValue('refund');
  });

  it('ignores an invalid filter value from the URL and keeps the others', async () => {
    const fetchMock = await renderLoaded(['/tickets?status=pending&priority=low']);

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=desc&priority=low&page=1&pageSize=25',
    ]);
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('All statuses');
  });

  it('Clear filters removes filters and search but keeps the sort', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=subject&order=asc&status=open&q=log']);

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(() => expect(locationSearch()).toHaveTextContent('?sort=subject&order=asc'));
    expect(requestedUrls(fetchMock).at(-1)).toBe(
      '/api/tickets?sort=subject&order=asc&page=1&pageSize=25',
    );
    expect(searchBox()).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('All statuses');
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeDisabled();
  });

  it('shows Clear filters disabled without filters', async () => {
    await renderLoaded(['/tickets?sort=subject&order=asc']);

    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeDisabled();
  });

  it('enables Clear filters once a filter is set', async () => {
    await renderLoaded(['/tickets']);
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeDisabled();

    await chooseFilter('Status', 'Open');

    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeEnabled();
  });

  it('shows a "no match" empty state with its own Clear filters button', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      Response.json(
        String(url).includes('status=closed') ? listResponse([]) : listResponse(tickets),
      ),
    );
    renderWithRouter(
      <>
        <TicketsPage />
        <LocationProbe />
      </>,
      { initialEntries: ['/tickets?status=closed'] },
    );
    const table = getTable();
    expect(await within(table).findByText('No tickets match your filters.')).toBeInTheDocument();
    expect(
      within(table).queryByText('No tickets yet — emails sent to the support address appear here.'),
    ).not.toBeInTheDocument();

    fireEvent.click(within(table).getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByText('Cannot log in')).toBeInTheDocument();
    expect(locationSearch()).toBeEmptyDOMElement();
  });
});

/** A server with `total` matching tickets: echoes the requested page and page size. */
const pagedServer = (total: number) => (url: string) => {
  const search = new URL(url, 'http://localhost').searchParams;
  return listResponse(tickets, {
    total,
    page: Number(search.get('page')),
    pageSize: Number(search.get('pageSize')) as ListTicketsResponse['pageSize'],
  });
};

const pager = () => screen.getByRole('navigation', { name: 'Pagination' });
const pagerButton = (name: string) => within(pager()).getByRole('button', { name });

describe('TicketsPage pagination', () => {
  it('requests the first page of 25 and shows the range and page count', async () => {
    const fetchMock = await renderLoaded(['/tickets'], pagedServer(60));

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=25',
    ]);
    expect(pager()).toHaveTextContent('Showing 1–3 of 60');
    expect(pager()).toHaveTextContent('Page 1 of 3');
    expect(pagerButton('First page')).toBeDisabled();
    expect(pagerButton('Previous page')).toBeDisabled();
    expect(pagerButton('Next page')).toBeEnabled();
    expect(pagerButton('Last page')).toBeEnabled();
  });

  it('Next requests page 2 and writes it to the URL', async () => {
    const fetchMock = await renderLoaded(['/tickets'], pagedServer(60));

    fireEvent.click(pagerButton('Next page'));

    await waitFor(() => expect(pager()).toHaveTextContent('Page 2 of 3'));
    expect(requestedUrls(fetchMock).at(-1)).toBe(
      '/api/tickets?sort=lastMessageAt&order=desc&page=2&pageSize=25',
    );
    expect(locationSearch()).toHaveTextContent('?page=2');
    expect(pager()).toHaveTextContent('Showing 26–28 of 60');
    expect(pagerButton('Previous page')).toBeEnabled();
  });

  it('Last goes to the last page, where Next and Last are disabled; First goes back', async () => {
    await renderLoaded(['/tickets'], pagedServer(60));

    fireEvent.click(pagerButton('Last page'));

    await waitFor(() => expect(pager()).toHaveTextContent('Page 3 of 3'));
    expect(locationSearch()).toHaveTextContent('?page=3');
    expect(pagerButton('Next page')).toBeDisabled();
    expect(pagerButton('Last page')).toBeDisabled();

    fireEvent.click(pagerButton('First page'));

    await waitFor(() => expect(pager()).toHaveTextContent('Page 1 of 3'));
    expect(locationSearch()).toBeEmptyDOMElement();
  });

  it('requests the page and page size from the URL on load', async () => {
    const fetchMock = await renderLoaded(['/tickets?page=2&pageSize=10'], pagedServer(60));

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=desc&page=2&pageSize=10',
    ]);
    expect(pager()).toHaveTextContent('Page 2 of 6');
    expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveTextContent('10');
  });

  it('a new page size starts again at page 1', async () => {
    // From page 3 of 25, TanStack's own rule (keep the top row) would land on page 2 of 50.
    const fetchMock = await renderLoaded(['/tickets?page=3'], pagedServer(60));

    await chooseFilter('Rows per page', '50');

    await waitFor(() => expect(pager()).toHaveTextContent('Page 1 of 2'));
    expect(requestedUrls(fetchMock).at(-1)).toBe(
      '/api/tickets?sort=lastMessageAt&order=desc&page=1&pageSize=50',
    );
    expect(locationSearch()).toHaveTextContent('?pageSize=50');
  });

  it.each([
    ['a sort change', () => fireEvent.click(sortButton('Subject'))],
    ['a filter change', () => chooseFilter('Status', 'Open')],
    ['Clear filters', () => fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))],
  ])('%s starts again at page 1', async (_name, change) => {
    const fetchMock = await renderLoaded(['/tickets?page=3&q=log'], pagedServer(60));

    await change();

    await waitFor(() => expect(requestedUrls(fetchMock)).toHaveLength(2));
    expect(requestedUrls(fetchMock).at(-1)).toMatch(/&page=1&pageSize=25$/);
    expect(locationSearch()).not.toHaveTextContent('page=');
  });

  it('shows an empty page past the end, with a link back to the first page', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const page = Number(new URL(String(url), 'http://localhost').searchParams.get('page'));
      return Response.json(listResponse(page > 3 ? [] : tickets, { total: 60, page }));
    });
    renderWithRouter(
      <>
        <TicketsPage />
        <LocationProbe />
      </>,
      { initialEntries: ['/tickets?page=9'] },
    );

    const table = getTable();
    expect(await within(table).findByText('This page is empty.')).toBeInTheDocument();
    expect(pager()).toHaveTextContent('60 tickets');
    expect(pager()).toHaveTextContent('Page 9 of 3');

    fireEvent.click(within(table).getByRole('button', { name: 'Go to first page' }));

    expect(await screen.findByText('Cannot log in')).toBeInTheDocument();
    expect(locationSearch()).toBeEmptyDOMElement();
  });

  it('disables the pager while the next page loads', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => Response.json(listResponse(tickets, { total: 60 })))
      .mockImplementation(() => new Promise<Response>(() => {}));
    renderWithRouter(<TicketsPage />, { initialEntries: ['/tickets'] });
    await screen.findByText('Cannot log in');

    fireEvent.click(pagerButton('Next page'));

    expect(await screen.findByRole('status')).toHaveTextContent('Updating tickets…');
    for (const name of ['First page', 'Previous page', 'Next page', 'Last page']) {
      expect(pagerButton(name)).toBeDisabled();
    }
    // The range still describes the rows on screen.
    expect(pager()).toHaveTextContent('Showing 1–3 of 60');
  });

  it('shows no pager while the first page loads', async () => {
    mockFetch(() => new Promise<Response>(() => {}));
    renderWithRouter(<TicketsPage />);

    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument();
  });
});
