import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router';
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
  },
];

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
const ticketsInOrder = (...ids: number[]) => ({ tickets: ids.map((id) => byId.get(id)) });

/** URLs the page has requested, in order. */
const requestedUrls = (fetchMock: ReturnType<typeof mockFetch>) =>
  fetchMock.mock.calls.map(([url]) => String(url));

/**
 * Renders the page; the server answers each request with `respond(url)` (default: the
 * fixtures in API order). Waits for the first rows.
 */
async function renderLoaded(
  initialEntries = ['/tickets'],
  respond: (url: string) => unknown = () => ({ tickets }),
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
    const fetchMock = mockFetch(json({ tickets }));

    renderWithRouter(<TicketsPage />);

    await screen.findByText('Cannot log in');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tickets?sort=lastMessageAt&order=desc',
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
        'Resolved',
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
    mockFetch(json({ tickets }));

    renderWithRouter(<TicketsPage />);

    expect(await screen.findByRole('link', { name: 'Cannot log in' })).toHaveAttribute(
      'href',
      '/tickets/12',
    );
  });

  it('shows an empty state when there are no tickets', async () => {
    mockFetch(json({ tickets: [] }));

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

describe('TicketsPage sorting', () => {
  it('requests the latest activity first by default and marks that column', async () => {
    const fetchMock = await renderLoaded();

    expect(requestedUrls(fetchMock)).toEqual(['/api/tickets?sort=lastMessageAt&order=desc']);
    expect(getRowIds()).toEqual([12, 9, 7]);
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'descending');
    expect(columnHeader('Subject')).toHaveAttribute('aria-sort', 'none');
    expect(locationSearch()).toBeEmptyDOMElement();
  });

  it('asks the server for subject A→Z, then Z→A, and writes it to the URL', async () => {
    const fetchMock = await renderLoaded();

    fireEvent.click(sortButton('Subject'));
    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toContain('/api/tickets?sort=subject&order=asc'),
    );
    expect(columnHeader('Subject')).toHaveAttribute('aria-sort', 'ascending');
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'none');
    expect(locationSearch()).toHaveTextContent('?sort=subject&order=asc');

    fireEvent.click(sortButton('Subject'));
    await waitFor(() =>
      expect(requestedUrls(fetchMock)).toContain('/api/tickets?sort=subject&order=desc'),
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
      expect(requestedUrls(fetchMock)).toContain(`/api/tickets?sort=${sort}&order=${order}`),
    );
  });

  it('renders rows in the order the server returns, without re-sorting them', async () => {
    // Deliberately not sorted by subject: the table must show the server's order as is.
    await renderLoaded(['/tickets'], (url) =>
      url.includes('sort=subject') ? ticketsInOrder(7, 12, 9) : { tickets },
    );

    fireEvent.click(sortButton('Subject'));

    await waitFor(() => expect(getRowIds()).toEqual([7, 12, 9]));
  });

  it('keeps the current rows, marked busy, while the next sort loads', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => Response.json({ tickets }))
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

    expect(requestedUrls(fetchMock)).toEqual(['/api/tickets?sort=assignee&order=asc']);
    expect(columnHeader('Assignee')).toHaveAttribute('aria-sort', 'ascending');
  });

  it('falls back to the default sort for invalid URL params', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=bogus&order=sideways']);

    expect(requestedUrls(fetchMock)).toEqual(['/api/tickets?sort=lastMessageAt&order=desc']);
    expect(columnHeader('Last activity')).toHaveAttribute('aria-sort', 'descending');
  });

  it('drops only the invalid field: a valid order next to a bad column is kept', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=bogus&order=asc']);

    expect(requestedUrls(fetchMock)).toEqual(['/api/tickets?sort=lastMessageAt&order=asc']);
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
        `/api/tickets?sort=lastMessageAt&order=desc&${param}`,
      ),
    );
    expect(locationSearch()).toHaveTextContent(`?${param}`);
    expect(screen.getByRole('combobox', { name: label })).toHaveTextContent(option);
  });

  it('choosing "All" removes the filter again', async () => {
    const fetchMock = await renderLoaded(['/tickets?status=open']);

    await chooseFilter('Status', 'All statuses');

    await waitFor(() => expect(locationSearch()).toBeEmptyDOMElement());
    expect(requestedUrls(fetchMock).at(-1)).toBe('/api/tickets?sort=lastMessageAt&order=desc');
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
        '/api/tickets?sort=lastMessageAt&order=desc',
        '/api/tickets?sort=lastMessageAt&order=desc&q=login',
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
      '/api/tickets?sort=subject&order=asc&status=resolved&assignee=me&q=refund',
    ]);
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Resolved');
    expect(screen.getByRole('combobox', { name: 'Assignee' })).toHaveTextContent('Assigned to me');
    expect(searchBox()).toHaveValue('refund');
  });

  it('ignores an invalid filter value from the URL and keeps the others', async () => {
    const fetchMock = await renderLoaded(['/tickets?status=pending&priority=low']);

    expect(requestedUrls(fetchMock)).toEqual([
      '/api/tickets?sort=lastMessageAt&order=desc&priority=low',
    ]);
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('All statuses');
  });

  it('Clear filters removes filters and search but keeps the sort', async () => {
    const fetchMock = await renderLoaded(['/tickets?sort=subject&order=asc&status=open&q=log']);

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(() => expect(locationSearch()).toHaveTextContent('?sort=subject&order=asc'));
    expect(requestedUrls(fetchMock).at(-1)).toBe('/api/tickets?sort=subject&order=asc');
    expect(searchBox()).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('All statuses');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('shows no Clear filters button without filters', async () => {
    await renderLoaded(['/tickets?sort=subject&order=asc']);

    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('shows a "no match" empty state with its own Clear filters button', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      Response.json(String(url).includes('status=closed') ? { tickets: [] } : { tickets }),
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
