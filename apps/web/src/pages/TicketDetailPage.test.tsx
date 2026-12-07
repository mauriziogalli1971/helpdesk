import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation, type InitialEntry } from 'react-router';
import {
  Category,
  MAX_REPLY_LENGTH,
  MessageDirection,
  Priority,
  Role,
  TicketStatus,
  type Assignee,
  type ConversationSummaryResponse,
  type GetTicketResponse,
  type ListAssigneesResponse,
  type PolishReplyResponse,
  type TicketDetail,
} from '@ticket/shared';
import { renderWithRouter } from '@/test/render';
import { TicketDetailPage } from './TicketDetailPage';

// The signed-in user. Better Auth's session store isn't plain `fetch`, so the session hook is
// stubbed; everything else goes through the mocked network.
const ME = { id: 'u-me', name: 'Me Myself' };
vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { ...ME, role: 'agent' } }, isPending: false }),
}));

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
  resolvedByAi: false,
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

const assignees: Assignee[] = [
  { id: 'u-admin', name: 'Ada Admin', email: 'ada@example.com', role: Role.Admin },
  { id: 'u-agent', name: 'Agent Smith', email: 'smith@example.com', role: Role.Agent },
  { id: ME.id, name: ME.name, email: 'me@example.com', role: Role.Agent },
];

type Handler = (init: RequestInit | undefined) => Response | Promise<Response>;

/**
 * Answers fetch by `METHOD path`; unknown routes → 404. The AI summary answers 503 (not
 * configured: no status or alert) unless a test serves it. Returns the mock to inspect calls.
 */
function serve(routes: Record<string, Handler>) {
  const all: Record<string, Handler> = {
    'GET /api/tickets/7/summary': () =>
      Response.json({ error: 'Ticket summaries are not configured' }, { status: 503 }),
    ...routes,
  };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const handler = all[`${init?.method ?? 'GET'} ${String(url)}`];
    return handler ? handler(init) : Response.json({ error: 'Not found' }, { status: 404 });
  });
}

/** The ticket + assignee routes; PATCH answers with the ticket carrying the sent assignee. */
function serveTicket(
  start: TicketDetail = ticket,
  patch: Handler = (init) => {
    const { assigneeId } = JSON.parse(String(init?.body)) as { assigneeId: string | null };
    const assignee = assignees.find((a) => a.id === assigneeId);
    return Response.json({
      ticket: { ...start, assignee: assignee ? { id: assignee.id, name: assignee.name } : null },
    });
  },
) {
  return serve({
    'GET /api/tickets/7': () => Response.json({ ticket: start } satisfies GetTicketResponse),
    'GET /api/assignees': () => Response.json({ assignees } satisfies ListAssigneesResponse),
    'PATCH /api/tickets/7': patch,
  });
}

/** PATCH bodies sent so far. */
const patchBodies = (fetchMock: ReturnType<typeof serve>) =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'PATCH')
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown);

/**
 * Waits for a status announcing `text`. Matched by text because the AI summary may have its
 * own status ("Summarizing conversation…") on the page at the same time.
 */
const findStatus = (text: string) =>
  waitFor(() => expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain(text));

const assigneeSelect = () => screen.getByRole('combobox', { name: 'Assignee' });

/** Opens the select named `name` and picks an option (Base UI needs focus + Enter in jsdom). */
async function choose(name: string, option: string) {
  const select = () => screen.getByRole('combobox', { name });
  await waitFor(() => expect(select()).not.toHaveAttribute('data-disabled'));
  fireEvent.click(select());
  const item = await screen.findByRole('option', { name: option });
  item.focus();
  fireEvent.keyDown(item, { key: 'Enter' });
}

const chooseAssignee = (option: string) => choose('Assignee', option);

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
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Resolved');
    expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('High');
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Not set');
    expect(screen.getByRole('combobox', { name: 'Assignee' })).toHaveTextContent('Agent Smith');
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

  it('marks a ticket resolved by AI in the header', async () => {
    mockFetch(() => Response.json({ ticket: { ...ticket, resolvedByAi: true } }));

    renderPage();

    expect(await screen.findByText('Resolved by AI')).toBeInTheDocument();
  });

  it('shows no AI mark for a ticket resolved by an agent', async () => {
    mockFetch(() => Response.json({ ticket } satisfies GetTicketResponse));

    renderPage();

    await screen.findByRole('heading', { level: 1, name: 'Cannot log in' });
    expect(screen.queryByText('Resolved by AI')).not.toBeInTheDocument();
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

  it('shows an AI summary of the conversation above the messages', async () => {
    serve({
      'GET /api/tickets/7': () => Response.json({ ticket } satisfies GetTicketResponse),
      'GET /api/assignees': () => Response.json({ assignees } satisfies ListAssigneesResponse),
      'GET /api/tickets/7/summary': () =>
        Response.json({
          summary: 'The student cannot log in; a password reset was suggested.',
        } satisfies ConversationSummaryResponse),
    });
    renderPage();

    const summary = await screen.findByRole('region', { name: 'AI summary' });
    expect(
      await within(summary).findByText(
        'The student cannot log in; a password reset was suggested.',
      ),
    ).toBeInTheDocument();
    expect(
      summary.compareDocumentPosition(screen.getByRole('region', { name: 'Messages' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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

describe('TicketDetailPage assignee', () => {
  it('lists every active user, admins marked, plus "Unassigned"', async () => {
    serveTicket();
    renderPage();

    await screen.findByRole('heading', { level: 1, name: 'Cannot log in' });
    await waitFor(() => expect(assigneeSelect()).not.toHaveAttribute('data-disabled'));
    fireEvent.click(assigneeSelect());

    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'Unassigned',
      'Ada Admin· Admin',
      'Agent Smith',
      'Me Myself',
    ]);
  });

  it('assigns the chosen user and shows them', async () => {
    const fetchMock = serveTicket();
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Cannot log in' });

    await chooseAssignee('Ada Admin· Admin');

    await waitFor(() => expect(assigneeSelect()).toHaveTextContent('Ada Admin'));
    expect(patchBodies(fetchMock)).toEqual([{ assigneeId: 'u-admin' }]);
  });

  it('unassigns with "Unassigned"', async () => {
    const fetchMock = serveTicket();
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Cannot log in' });

    await chooseAssignee('Unassigned');

    await waitFor(() => expect(assigneeSelect()).toHaveTextContent('Unassigned'));
    expect(patchBodies(fetchMock)).toEqual([{ assigneeId: null }]);
  });

  it('"Assign to me" assigns the signed-in user, then goes away', async () => {
    const fetchMock = serveTicket();
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Assign to me' }));

    await waitFor(() => expect(assigneeSelect()).toHaveTextContent('Me Myself'));
    expect(patchBodies(fetchMock)).toEqual([{ assigneeId: ME.id }]);
    expect(screen.queryByRole('button', { name: 'Assign to me' })).not.toBeInTheDocument();
  });

  it('hides "Assign to me" when the ticket is already mine', async () => {
    serveTicket({ ...ticket, assignee: ME });
    renderPage();

    await screen.findByRole('heading', { level: 1, name: 'Cannot log in' });
    expect(screen.queryByRole('button', { name: 'Assign to me' })).not.toBeInTheDocument();
  });

  it('keeps the old assignee and shows the error when saving fails', async () => {
    serveTicket(ticket, () => Response.json({ error: 'Assignee not found' }, { status: 400 }));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Assign to me' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not change the assignee: Assignee not found',
    );
    expect(assigneeSelect()).toHaveTextContent('Agent Smith');
  });

  it('shows the AI agent as a plain assignee, not "(deleted)"', async () => {
    serveTicket({ ...ticket, assignee: { id: 'u-ai', name: 'AI', isAi: true } });
    renderPage();

    await waitFor(() => expect(assigneeSelect()).toHaveTextContent('AI'));
    expect(assigneeSelect()).not.toHaveTextContent('(deleted)');
  });

  it('marks a since-deleted assignee and keeps them as the value', async () => {
    serveTicket({ ...ticket, assignee: { id: 'u-gone', name: 'Old Agent' } });
    renderPage();

    await waitFor(() => expect(assigneeSelect()).toHaveTextContent('Old Agent (deleted)'));
    fireEvent.click(assigneeSelect());
    expect(await screen.findByRole('option', { name: 'Old Agent (deleted)' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('disables the select while saving and announces it', async () => {
    serveTicket(ticket, () => new Promise<Response>(() => {}));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Assign to me' }));

    await findStatus('Saving assignee…');
    expect(assigneeSelect()).toHaveAttribute('data-disabled');
    expect(screen.getByRole('button', { name: 'Assign to me' })).toBeDisabled();
  });
});

describe('TicketDetailPage status and category', () => {
  /** PATCH answers with the ticket carrying the sent fields (+ `resolvedAt` like the API). */
  const echoPatch: Handler = (init) => {
    const body = JSON.parse(String(init?.body)) as Partial<TicketDetail>;
    const resolvedAt =
      body.status === TicketStatus.Resolved
        ? '2026-11-27T12:00:00.000Z'
        : body.status === TicketStatus.Open
          ? null
          : ticket.resolvedAt;
    return Response.json({ ticket: { ...ticket, ...body, resolvedAt } });
  };

  it('lists every status and category', async () => {
    serveTicket();
    renderPage();

    fireEvent.click(await screen.findByRole('combobox', { name: 'Status' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([
      'Open',
      'Resolved',
      'Closed',
    ]);
  });

  it('reopens a resolved ticket: badge, select and Resolved date follow the response', async () => {
    const fetchMock = serveTicket(ticket, echoPatch);
    renderPage();

    await choose('Status', 'Open');

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Open'),
    );
    expect(patchBodies(fetchMock)).toEqual([{ status: 'open' }]);
    expect(screen.getByText('Open', { selector: '[data-slot="badge"]' })).toBeInTheDocument();
    expect(screen.queryByText('Resolved', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it('resolves an open ticket and shows the Resolved date', async () => {
    serveTicket({ ...ticket, status: TicketStatus.Open, resolvedAt: null }, echoPatch);
    renderPage();

    await choose('Status', 'Resolved');

    const resolved = await screen.findByText('Resolved', { selector: 'dt' });
    expect(
      within(resolved.nextElementSibling as HTMLElement).getByText(/./, { selector: 'time' }),
    ).toHaveAttribute('datetime', '2026-11-27T12:00:00.000Z');
  });

  it('sets the category of an unclassified ticket', async () => {
    const fetchMock = serveTicket(ticket, echoPatch);
    renderPage();

    await choose('Category', 'Refund request');

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent(
        'Refund request',
      ),
    );
    expect(patchBodies(fetchMock)).toEqual([{ category: Category.RefundRequest }]);
  });

  it('changes the priority', async () => {
    const fetchMock = serveTicket(ticket, echoPatch);
    renderPage();

    await choose('Priority', 'Low');

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('Low'),
    );
    expect(patchBodies(fetchMock)).toEqual([{ priority: Priority.Low }]);
  });

  it('shows "Not set" for an unclassified priority', async () => {
    serveTicket({ ...ticket, priority: null });
    renderPage();

    expect(await screen.findByRole('combobox', { name: 'Priority' })).toHaveTextContent('Not set');
  });

  it('does not save when the current value is picked again', async () => {
    const fetchMock = serveTicket(ticket, echoPatch);
    renderPage();

    await choose('Status', 'Resolved');

    expect(patchBodies(fetchMock)).toEqual([]);
  });

  it('keeps the old status and shows the error when saving fails', async () => {
    serveTicket(ticket, () => Response.json({ error: 'Ticket not found' }, { status: 404 }));
    renderPage();

    await choose('Status', 'Closed');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not change the status: Ticket not found',
    );
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Resolved');
  });

  it('disables the select while saving and announces it', async () => {
    serveTicket(ticket, () => new Promise<Response>(() => {}));
    renderPage();

    await choose('Category', 'General question');

    await findStatus('Saving category…');
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveAttribute('data-disabled');
  });

  it.each([
    ['Category', ['General question', 'Technical question', 'Refund request']],
    ['Priority', ['Low', 'Medium', 'High']],
  ])('lists every %s, without "Not set"', async (name, options) => {
    serveTicket({ ...ticket, category: null, priority: null });
    renderPage();

    fireEvent.click(await screen.findByRole('combobox', { name }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(options);
  });

  it('closes a resolved ticket and keeps its Resolved date', async () => {
    const fetchMock = serveTicket(ticket, echoPatch);
    renderPage();

    await choose('Status', 'Closed');

    await waitFor(() =>
      expect(screen.getByText('Closed', { selector: '[data-slot="badge"]' })).toBeInTheDocument(),
    );
    expect(patchBodies(fetchMock)).toEqual([{ status: 'closed' }]);
    expect(within(detailValue('Resolved')).getByText(/./, { selector: 'time' })).toHaveAttribute(
      'datetime',
      ticket.resolvedAt,
    );
  });

  it('keeps showing the old status, disabled, while the change is saving', async () => {
    serveTicket(ticket, () => new Promise<Response>(() => {}));
    renderPage();

    await choose('Status', 'Open');

    await findStatus('Saving status…');
    const select = screen.getByRole('combobox', { name: 'Status' });
    expect(select).toHaveTextContent('Resolved');
    expect(select).toHaveAttribute('data-disabled');
    expect(screen.getByText('Resolved', { selector: '[data-slot="badge"]' })).toBeInTheDocument();
  });

  it('announces saving the priority and disables its select', async () => {
    serveTicket(ticket, () => new Promise<Response>(() => {}));
    renderPage();

    await choose('Priority', 'Low');

    await findStatus('Saving priority…');
    const select = screen.getByRole('combobox', { name: 'Priority' });
    expect(select).toHaveTextContent('High');
    expect(select).toHaveAttribute('data-disabled');
  });

  it.each([
    ['Priority', 'priority', 'High'],
    ['Category', 'category', 'Refund request'],
  ])('keeps "Not set" and shows the error when the %s change fails', async (name, noun, option) => {
    serveTicket({ ...ticket, category: null, priority: null }, () =>
      Response.json({ error: 'Something broke' }, { status: 400 }),
    );
    renderPage();

    await choose(name, option);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `Could not change the ${noun}: Something broke`,
    );
    expect(screen.getByRole('combobox', { name })).toHaveTextContent('Not set');
  });
});

describe('TicketDetailPage reply', () => {
  const openTicket: TicketDetail = { ...ticket, status: TicketStatus.Open, resolvedAt: null };
  const sentReply = {
    id: 'm-3',
    direction: MessageDirection.Outbound,
    fromName: ME.name,
    fromEmail: 'support@example.com',
    body: 'Here is the fix.',
    sentAt: '2026-11-23T08:00:00.000Z',
  };

  /** POST answers with the reply appended (and resolved when asked). */
  function serveReply(start: TicketDetail, post?: Handler) {
    return serve({
      'GET /api/tickets/7': () => Response.json({ ticket: start } satisfies GetTicketResponse),
      'GET /api/assignees': () => Response.json({ assignees } satisfies ListAssigneesResponse),
      'POST /api/tickets/7/replies':
        post ??
        ((init) => {
          const { resolve } = JSON.parse(String(init?.body)) as { resolve?: boolean };
          return Response.json(
            {
              ticket: {
                ...start,
                ...(resolve && { status: TicketStatus.Resolved, resolvedAt: sentReply.sentAt }),
                messages: [...start.messages, sentReply],
              },
            },
            { status: 201 },
          );
        }),
    });
  }

  const replyBox = () => screen.getByRole('textbox', { name: 'Reply' });
  const postBodies = (fetchMock: ReturnType<typeof serve>) =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
  const messageBodies = () =>
    within(screen.getByRole('region', { name: 'Messages' }))
      .getAllByRole('listitem')
      .map((li) => li.querySelector('p')?.textContent);

  it('sends the reply, shows it in the thread and clears the box', async () => {
    const fetchMock = serveReply(openTicket);
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: '  Here is the fix.  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    await waitFor(() => expect(messageBodies()).toContain('Here is the fix.'));
    expect(postBodies(fetchMock)).toEqual([{ body: 'Here is the fix.' }]);
    await waitFor(() => expect(replyBox()).toHaveValue(''));
    expect(screen.getByText('Open', { selector: '[data-slot="badge"]' })).toBeInTheDocument();
  });

  it('"Send & resolve" also resolves the ticket', async () => {
    const fetchMock = serveReply(openTicket);
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: 'Fixed.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send & resolve' }));

    await waitFor(() => expect(detailValue('Resolved')).toBeInTheDocument());
    expect(postBodies(fetchMock)).toEqual([{ body: 'Fixed.', resolve: true }]);
    // Resolved tickets can still be answered: the form stays, without "Send & resolve".
    await waitFor(() => expect(replyBox()).toHaveValue(''));
    expect(screen.queryByRole('button', { name: 'Send & resolve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Replying is not allowed' })).not.toBeInTheDocument();
  });

  it('sends with Ctrl+Enter', async () => {
    const fetchMock = serveReply(openTicket);
    renderPage();

    const box = await screen.findByRole('textbox', { name: 'Reply' });
    fireEvent.change(box, { target: { value: 'Quick one.' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });

    await waitFor(() => expect(postBodies(fetchMock)).toEqual([{ body: 'Quick one.' }]));
  });

  it('does not send a blank reply', async () => {
    const fetchMock = serveReply(openTicket);
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(await screen.findByText('Write a reply first')).toBeInTheDocument();
    expect(replyBox()).toHaveAttribute('aria-invalid', 'true');
    expect(replyBox()).toHaveAccessibleDescription(/Write a reply first/);
    expect(postBodies(fetchMock)).toEqual([]);
  });

  it('does not send a reply over the length limit', async () => {
    const fetchMock = serveReply(openTicket);
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: 'x'.repeat(MAX_REPLY_LENGTH + 1) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(await screen.findByText('Keep the reply under 20,000 characters')).toBeInTheDocument();
    expect(postBodies(fetchMock)).toEqual([]);
  });

  it('sends with ⌘+Enter', async () => {
    const fetchMock = serveReply(openTicket);
    renderPage();

    const box = await screen.findByRole('textbox', { name: 'Reply' });
    fireEvent.change(box, { target: { value: 'Mac user.' } });
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });

    await waitFor(() => expect(postBodies(fetchMock)).toEqual([{ body: 'Mac user.' }]));
  });

  it('shows the error when the ticket was closed meanwhile (409)', async () => {
    serveReply(openTicket, () => Response.json({ error: 'Ticket is closed' }, { status: 409 }));
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: 'Too late?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not send the reply: Ticket is closed',
    );
    expect(replyBox()).toHaveValue('Too late?');
  });

  it('keeps the text and shows the error when sending fails', async () => {
    serveReply(openTicket, () =>
      Response.json({ error: 'Could not send the email' }, { status: 502 }),
    );
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: 'Do not lose me.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not send the reply: Could not send the email',
    );
    expect(replyBox()).toHaveValue('Do not lose me.');
  });

  it('disables sending and announces it while the reply is on its way', async () => {
    serveReply(openTicket, () => new Promise<Response>(() => {}));
    renderPage();

    fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
      target: { value: 'Hello' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    await findStatus('Sending reply…');
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send & resolve' })).toBeDisabled();
    expect(replyBox()).toHaveAttribute('readonly');
  });

  describe('Polish', () => {
    const DRAFT = 'hi, ur refund is sent';
    const POLISHED = 'Hi, your refund has been sent.';
    const servePolish = (polish: Handler) =>
      serve({
        'GET /api/tickets/7': () =>
          Response.json({ ticket: openTicket } satisfies GetTicketResponse),
        'GET /api/assignees': () => Response.json({ assignees } satisfies ListAssigneesResponse),
        'POST /api/tickets/7/polish-reply': polish,
      });
    const polishBodies = (fetchMock: ReturnType<typeof serve>) =>
      fetchMock.mock.calls
        .filter(([url]) => String(url) === '/api/tickets/7/polish-reply')
        .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
    const typeDraft = async (value: string) =>
      fireEvent.change(await screen.findByRole('textbox', { name: 'Reply' }), {
        target: { value },
      });

    it('replaces the draft with the polished text and can undo it', async () => {
      const fetchMock = servePolish(() =>
        Response.json({ body: POLISHED } satisfies PolishReplyResponse),
      );
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      await waitFor(() => expect(replyBox()).toHaveValue(POLISHED));
      expect(polishBodies(fetchMock)).toEqual([{ body: DRAFT }]);

      fireEvent.click(screen.getByRole('button', { name: 'Undo polish' }));
      expect(replyBox()).toHaveValue(DRAFT);
      expect(screen.queryByRole('button', { name: 'Undo polish' })).not.toBeInTheDocument();
    });

    it('drops "Undo polish" once the polished text is edited', async () => {
      servePolish(() => Response.json({ body: POLISHED } satisfies PolishReplyResponse));
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));
      await screen.findByRole('button', { name: 'Undo polish' });

      fireEvent.change(replyBox(), { target: { value: `${POLISHED} Thanks!` } });
      expect(screen.queryByRole('button', { name: 'Undo polish' })).not.toBeInTheDocument();
    });

    it('does not polish a blank draft', async () => {
      const fetchMock = servePolish(() => Response.json({ body: POLISHED }));
      renderPage();

      await typeDraft('   ');
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      expect(await screen.findByText('Write a reply first')).toBeInTheDocument();
      expect(polishBodies(fetchMock)).toEqual([]);
    });

    it('keeps the draft and shows the error when polishing fails', async () => {
      servePolish(() =>
        Response.json({ error: 'Reply polishing is not configured' }, { status: 503 }),
      );
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not polish the reply: Reply polishing is not configured',
      );
      expect(replyBox()).toHaveValue(DRAFT);
    });

    it('locks the form and announces it while polishing', async () => {
      servePolish(() => new Promise<Response>(() => {}));
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      await findStatus('Polishing reply…');
      expect(screen.getByRole('button', { name: 'Polishing…' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Send reply' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Send & resolve' })).toBeDisabled();
      expect(replyBox()).toHaveAttribute('readonly');
    });

    /** Polish + reply routes; POST /replies answers with the reply appended. */
    const servePolishAndReply = (polish: Handler, reply?: Handler) =>
      serve({
        'GET /api/tickets/7': () =>
          Response.json({ ticket: openTicket } satisfies GetTicketResponse),
        'GET /api/assignees': () => Response.json({ assignees } satisfies ListAssigneesResponse),
        'POST /api/tickets/7/polish-reply': polish,
        'POST /api/tickets/7/replies':
          reply ??
          (() =>
            Response.json(
              { ticket: { ...openTicket, messages: [...openTicket.messages, sentReply] } },
              { status: 201 },
            )),
      });
    const polishOk = () => Response.json({ body: POLISHED } satisfies PolishReplyResponse);
    const replyBodies = (fetchMock: ReturnType<typeof serve>) =>
      fetchMock.mock.calls
        .filter(([url]) => String(url) === '/api/tickets/7/replies')
        .map(([, init]) => JSON.parse(String(init?.body)) as unknown);

    it('sits between "Send & resolve" and "Send reply"', async () => {
      servePolish(polishOk);
      renderPage();

      const form = await screen.findByRole('form', { name: 'Reply' });
      expect(
        within(form)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Send & resolve', 'Polish', 'Send reply']);
    });

    it('is not offered on a closed ticket', async () => {
      serve({
        'GET /api/tickets/7': () =>
          Response.json({
            ticket: { ...openTicket, status: TicketStatus.Closed },
          } satisfies GetTicketResponse),
        'GET /api/assignees': () => Response.json({ assignees } satisfies ListAssigneesResponse),
      });
      renderPage();

      expect(await screen.findByText('This ticket is closed. Reopen it to reply.')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Polish' })).not.toBeInTheDocument();
    });

    it('sends the trimmed draft', async () => {
      const fetchMock = servePolish(polishOk);
      renderPage();

      await typeDraft(`  ${DRAFT}\n `);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      await waitFor(() => expect(replyBox()).toHaveValue(POLISHED));
      expect(polishBodies(fetchMock)).toEqual([{ body: DRAFT }]);
    });

    it('does not polish a draft over the length limit', async () => {
      const fetchMock = servePolish(polishOk);
      renderPage();

      await typeDraft('x'.repeat(MAX_REPLY_LENGTH + 1));
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      expect(await screen.findByText('Keep the reply under 20,000 characters')).toBeInTheDocument();
      expect(polishBodies(fetchMock)).toEqual([]);
    });

    it('shows the server message for an unknown ticket', async () => {
      servePolish(() => Response.json({ error: 'Ticket not found' }, { status: 404 }));
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not polish the reply: Ticket not found',
      );
    });

    it('does not send with Ctrl+Enter while polishing', async () => {
      const fetchMock = servePolishAndReply(() => new Promise<Response>(() => {}));
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));
      await findStatus('Polishing reply…');
      fireEvent.keyDown(replyBox(), { key: 'Enter', ctrlKey: true });
      // Submitting is async (the resolver validates first): give a send time to start.
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(replyBodies(fetchMock)).toEqual([]);
      expect(screen.queryByText('Sending reply…')).not.toBeInTheDocument();
    });

    it('sends the polished text and drops "Undo polish" once it is sent', async () => {
      const fetchMock = servePolishAndReply(polishOk);
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));
      await screen.findByRole('button', { name: 'Undo polish' });
      fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

      await waitFor(() => expect(replyBox()).toHaveValue(''));
      expect(replyBodies(fetchMock)).toEqual([{ body: POLISHED }]);
      expect(screen.queryByRole('button', { name: 'Undo polish' })).not.toBeInTheDocument();
    });

    it('undoes only the latest polish', async () => {
      const second = 'Hello, your refund has been sent.';
      let calls = 0;
      servePolish(() => Response.json({ body: ++calls === 1 ? POLISHED : second }));
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));
      await waitFor(() => expect(replyBox()).toHaveValue(POLISHED));
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));
      await waitFor(() => expect(replyBox()).toHaveValue(second));

      fireEvent.click(screen.getByRole('button', { name: 'Undo polish' }));
      expect(replyBox()).toHaveValue(POLISHED);
    });

    it('clears a polish error when the reply is sent', async () => {
      servePolishAndReply(() =>
        Response.json({ error: 'Could not polish the reply' }, { status: 502 }),
      );
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));
      await screen.findByRole('alert');
      fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

      await waitFor(() => expect(replyBox()).toHaveValue(''));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('clears a send error when polishing', async () => {
      servePolishAndReply(polishOk, () =>
        Response.json({ error: 'Could not send the email' }, { status: 502 }),
      );
      renderPage();

      await typeDraft(DRAFT);
      fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the reply');
      fireEvent.click(screen.getByRole('button', { name: 'Polish' }));

      await waitFor(() => expect(replyBox()).toHaveValue(POLISHED));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('names the recipient in the hint', async () => {
    serveReply(openTicket);
    renderPage();

    await screen.findByRole('textbox', { name: 'Reply' });
    expect(screen.getByText(/Emailed to Stu Dent <stu@example.com>/)).toBeInTheDocument();
    expect(replyBox()).toHaveAccessibleDescription(
      'Emailed to Stu Dent <stu@example.com>. Ctrl/⌘+Enter to send.',
    );
  });

  it('keeps the reply form on a resolved ticket, without "Send & resolve"', async () => {
    serveReply(ticket);
    renderPage();

    expect(await screen.findByRole('textbox', { name: 'Reply' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Polish' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send & resolve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Replying is not allowed' })).not.toBeInTheDocument();
  });

  it('shows the reply form again when a closed ticket is reopened', async () => {
    const closed = { ...ticket, status: TicketStatus.Closed };
    serveTicket(closed, (init) =>
      Response.json({ ticket: { ...closed, ...JSON.parse(String(init?.body)), resolvedAt: null } }),
    );
    renderPage();
    await screen.findByRole('note', { name: 'Replying is not allowed' });

    await choose('Status', 'Open');

    expect(await screen.findByRole('textbox', { name: 'Reply' })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Replying is not allowed' })).not.toBeInTheDocument();
  });

  it('replaces the form with a "not allowed" notice at the end of a closed ticket', async () => {
    serveReply({ ...ticket, status: TicketStatus.Closed });
    renderPage();

    const note = await screen.findByRole('note', { name: 'Replying is not allowed' });
    expect(note).toHaveTextContent('This ticket is closed. Reopen it to reply.');
    // Last thing in the thread, after the messages; a static note, not an announced alert.
    const messages = screen.getByRole('region', { name: 'Messages' });
    expect(messages.lastElementChild).toBe(note);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Reply' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send reply' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send & resolve' })).not.toBeInTheDocument();
  });
});
