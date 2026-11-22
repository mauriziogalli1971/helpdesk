import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { TicketStatus, type ListTicketsResponse } from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { TicketsPage } from './TicketsPage';

const tickets: ListTicketsResponse['tickets'] = [
  {
    id: 12,
    subject: 'Cannot log in',
    status: TicketStatus.Open,
    category: null,
    priority: null,
    studentName: 'Stu Dent',
    studentEmail: 'stu@example.com',
    assignee: null,
    messageCount: 2,
    createdAt: '2026-11-20T09:00:00.000Z',
    lastMessageAt: '2026-11-21T10:30:00.000Z',
  },
  {
    id: 7,
    subject: 'Refund for course',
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

const getTable = () => screen.getByRole('table', { name: 'Tickets' });
/** Data rows only (skips the header row). */
const getBodyRows = () => within(getTable()).getAllByRole('row').slice(1);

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

  it('requests GET /api/tickets and renders one row per ticket, in the order returned', async () => {
    const fetchMock = mockFetch(json({ tickets }));

    renderWithRouter(<TicketsPage />);

    await screen.findByText('Cannot log in');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tickets',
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
      ['12', 'Cannot log in', 'Stu Dentstu@example.com', 'Open', '2', expect.any(String)],
      ['7', 'Refund for course', 'Ann Otherann@example.com', 'Resolved', '1', expect.any(String)],
    ]);
    expect(rows.map((row) => row.querySelector('time')?.getAttribute('datetime'))).toEqual([
      '2026-11-21T10:30:00.000Z',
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
