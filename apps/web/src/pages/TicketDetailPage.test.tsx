import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes, useLocation, type InitialEntry } from 'react-router';
import {
  MessageDirection,
  Priority,
  TicketStatus,
  type GetTicketResponse,
  type TicketDetail,
} from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { TicketDetailPage } from './TicketDetailPage';

const ticket: TicketDetail = {
  id: 7,
  subject: 'Cannot log in',
  status: TicketStatus.Resolved,
  category: null,
  priority: Priority.High,
  studentName: 'Stu Dent',
  studentEmail: 'stu@example.com',
  assignee: { id: 'u-agent', name: 'Agent Smith' },
  messageCount: 2,
  createdAt: '2026-11-20T09:00:00.000Z',
  lastMessageAt: '2026-11-21T10:30:00.000Z',
  resolvedAt: '2026-11-22T08:00:00.000Z',
  updatedAt: '2026-11-22T08:00:00.000Z',
  messages: [
    {
      id: 'm-1',
      direction: MessageDirection.Inbound,
      fromName: 'Stu Dent',
      fromEmail: 'stu@example.com',
      body: 'I cannot log in.\nPlease help.',
      sentAt: '2026-11-20T09:00:00.000Z',
    },
    {
      id: 'm-2',
      direction: MessageDirection.Outbound,
      fromName: 'Agent Smith',
      fromEmail: 'support@example.com',
      body: 'Try resetting your password.',
      sentAt: '2026-11-21T10:30:00.000Z',
    },
  ],
};

function mockFetch(respond: () => Response | Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
}

function ListProbe() {
  return <div aria-label="Tickets list">{useLocation().search}</div>;
}

function renderPage(entry: InitialEntry = '/tickets/7') {
  return renderWithRouter(
    <Routes>
      <Route path="/tickets" element={<ListProbe />} />
      <Route path="/tickets/:ticketId" element={<TicketDetailPage />} />
    </Routes>,
    { initialEntries: [entry] },
  );
}

const detailValue = (term: string) =>
  screen.getByText(term, { selector: 'dt' }).nextElementSibling as HTMLElement;

describe('TicketDetailPage', () => {
  it('shows a skeleton and announces loading while the request is pending', () => {
    mockFetch(() => new Promise<Response>(() => {}));

    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading ticket…');
    expect(screen.getByRole('status').parentElement).toHaveAttribute('aria-busy', 'true');
  });

  it('requests the ticket and shows its subject, status and details', async () => {
    const fetchMock = mockFetch(() => Response.json({ ticket } satisfies GetTicketResponse));

    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cannot log in' }),
    ).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/tickets/7');
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(detailValue('Status')).toHaveTextContent('Resolved');
    expect(detailValue('Priority')).toHaveTextContent('High');
    expect(detailValue('Category')).toHaveTextContent('Not set');
    expect(detailValue('Assignee')).toHaveTextContent('Agent Smith');
    expect(detailValue('Student')).toHaveTextContent('Stu Dentstu@example.com');
    expect(within(detailValue('Created')).getByText(/./, { selector: 'time' })).toHaveAttribute(
      'datetime',
      ticket.createdAt,
    );
    expect(within(detailValue('Resolved')).getByText(/./, { selector: 'time' })).toHaveAttribute(
      'datetime',
      ticket.resolvedAt,
    );
  });

  it('shows the thread oldest first, marking student and agent messages', async () => {
    mockFetch(() => Response.json({ ticket } satisfies GetTicketResponse));

    renderPage();

    const thread = within(await screen.findByRole('region', { name: 'Messages' }));
    const items = thread.getAllByRole('listitem');
    expect(items.map((item) => within(item).getByText(/^(Student|Agent)$/).textContent)).toEqual([
      'Student',
      'Agent',
    ]);
    expect(items[0]).toHaveTextContent('I cannot log in. Please help.');
    expect(items[1]).toHaveTextContent('Try resetting your password.');
    expect(items.map((item) => item.querySelector('time')?.getAttribute('datetime'))).toEqual([
      '2026-11-20T09:00:00.000Z',
      '2026-11-21T10:30:00.000Z',
    ]);
  });

  it('hides the Resolved date for tickets that were never resolved', async () => {
    mockFetch(() => Response.json({ ticket: { ...ticket, resolvedAt: null } }));

    renderPage();

    await screen.findByRole('heading', { level: 1, name: 'Cannot log in' });
    expect(screen.queryByText('Resolved', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('shows "Ticket not found" for an unknown id without retrying', async () => {
    const fetchMock = mockFetch(() =>
      Response.json({ error: 'Ticket not found' }, { status: 404 }),
    );

    renderPage('/tickets/999');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ticket not found' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/There is no ticket #999/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('treats an invalid id (400) as not found', async () => {
    mockFetch(() => Response.json({ error: 'Validation failed' }, { status: 400 }));

    renderPage('/tickets/abc');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ticket not found' }),
    ).toBeInTheDocument();
  });

  it('retries a 5xx response 3 times, then shows an error', async () => {
    const fetchMock = mockFetch(() => new Response('down', { status: 500 }));

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the ticket: Request failed (500)',
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('goes back to the list with the query it came from', async () => {
    mockFetch(() => Response.json({ ticket }));

    renderPage({ pathname: '/tickets/7', state: { listSearch: '?status=open&page=2' } });

    fireEvent.click(await screen.findByRole('link', { name: 'Back to tickets' }));
    expect(screen.getByLabelText('Tickets list')).toHaveTextContent('?status=open&page=2');
  });

  it('goes back to the plain list when opened directly', async () => {
    mockFetch(() => Response.json({ ticket }));

    renderPage();

    expect(await screen.findByRole('link', { name: 'Back to tickets' })).toHaveAttribute(
      'href',
      '/tickets',
    );
  });
});
