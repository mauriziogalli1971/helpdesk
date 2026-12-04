import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import {
  Priority,
  TicketStatus,
  type ListTicketsResponse,
  type TicketSummary,
} from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { OldestOpenTickets } from './OldestOpenTickets';

const ticket = (id: number, overrides: Partial<TicketSummary> = {}): TicketSummary => ({
  id,
  subject: `Ticket ${id}`,
  status: TicketStatus.Open,
  category: null,
  priority: null,
  studentName: 'Stu Dent',
  studentEmail: 'stu@example.com',
  assignee: null,
  messageCount: 1,
  createdAt: '2026-11-01T09:00:00.000Z',
  lastMessageAt: '2026-11-02T09:00:00.000Z',
  resolvedByAi: false,
  ...overrides,
});

function serve(respond: () => Response | Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
}

const list = (tickets: TicketSummary[]): ListTicketsResponse => ({
  tickets,
  total: tickets.length,
  page: 1,
  pageSize: 10,
});

const region = () => screen.getByRole('region', { name: 'Oldest open tickets' });

describe('OldestOpenTickets', () => {
  it('asks for open tickets, least recently active first', async () => {
    const fetchSpy = serve(() => Response.json(list([])));

    renderWithRouter(<OldestOpenTickets />);

    await screen.findByText(/No open tickets/);
    const url = new URL(String(fetchSpy.mock.calls[0]?.[0]), 'http://localhost');
    expect(url.pathname).toBe('/api/tickets');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      status: 'open',
      sort: 'lastMessageAt',
      order: 'asc',
    });
  });

  it('shows a skeleton and announces loading', () => {
    serve(() => new Promise<Response>(() => {}));

    renderWithRouter(<OldestOpenTickets />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading oldest open tickets…');
    expect(within(region()).getByText('Longest without new activity')).toBeInTheDocument();
  });

  it('lists the first five tickets as links, in the order returned', async () => {
    serve(() =>
      Response.json(
        list([
          ticket(4, { priority: Priority.High }),
          ticket(8),
          ticket(2),
          ticket(9),
          ticket(5),
          ticket(1),
        ]),
      ),
    );

    renderWithRouter(<OldestOpenTickets />);

    const links = await within(region()).findAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/tickets/4',
      '/tickets/8',
      '/tickets/2',
      '/tickets/9',
      '/tickets/5',
    ]);
    expect(links[0]).toHaveTextContent('#4 Ticket 4');
    expect(within(region()).getByText('High')).toBeInTheDocument();
    expect(within(region()).getAllByText(/ago$/)[0]?.closest('time')).toHaveAttribute(
      'datetime',
      '2026-11-02T09:00:00.000Z',
    );
  });

  it('says so when no ticket is open', async () => {
    serve(() => Response.json(list([])));

    renderWithRouter(<OldestOpenTickets />);

    expect(
      await screen.findByText('No open tickets. Everything has an answer.'),
    ).toBeInTheDocument();
  });

  it('shows the server error', async () => {
    serve(() => Response.json({ error: 'Unauthorized' }, { status: 401 }));

    renderWithRouter(<OldestOpenTickets />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the oldest open tickets: Unauthorized',
    );
  });
});
