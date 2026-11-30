import type {
  GetTicketResponse,
  InboundWebhookResponse,
  ListAssigneesResponse,
  ListTicketsResponse,
  TicketDetail,
  TicketSummary,
  UpdateTicketResponse,
} from '@ticket/shared';
import type { APIRequestContext, Page } from '@playwright/test';
import { WEB_URL, admin, agent, expect, loginAs, test } from './fixtures.js';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './webhook-credentials.js';

// Inbound email → tickets, end to end through the real webhook, DB and UI: webhook wiring
// (401 with a Basic challenge, 400, a > 1 MB payload accepted), a new email creating a ticket,
// an In-Reply-To reply appended; `GET /api/tickets` wiring (401 before validation, one 400 per
// query group) and what only Postgres decides — sort order (case-insensitive subject, message
// count, enum order, NULLS LAST), `ILIKE` search with literal `%` / `_`, filters AND-ed with
// `q`, page totals and splits; and the /tickets page for admins and agents (header sort, search
// and pages kept in the URL across reloads).
// Unit/component tests cover: wrong webhook password, subject / name normalisation, [#id] /
// References / other-sender / closed / resolved threading, stored bodies (StrippedTextReply,
// quote stripping) and Date → sentAt, duplicates, auto-reply detection, hostile-input
// truncation, the remaining query 400s and defaults, invalid URL params, the filtered empty
// state and Clear filters, rows per page and the past-the-end page UI.
// The DB is reset once per run and shared with other specs: every email uses a unique
// sender address and unique ids, and assertions look tickets up by id or sender.
// Ticket state the webhook can't produce (closed / resolved, priority, assignee) is set with
// `PATCH /api/tickets/:id`; stored messages are read back with `GET /api/tickets/:id`.

const WEBHOOK_PATH = '/api/webhooks/postmark';

const basicAuth = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;

const WEBHOOK_AUTH = { Authorization: basicAuth(POSTMARK_WEBHOOK_USER, POSTMARK_WEBHOOK_PASSWORD) };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

type Header = { Name: string; Value: string };

type InboundEmail = {
  MessageID: string;
  FromFull: { Email: string; Name: string };
  Subject: string;
  Date: string;
  TextBody: string;
  HtmlBody: string;
  StrippedTextReply: string;
  Headers: Header[];
};

type Sender = { email: string; name: string };

let counter = 0;
function unique() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

/** A fresh student address, unique per run and per call. */
function newSender(prefix: string): Sender {
  const suffix = unique();
  return { email: `intake-${prefix}-${suffix}@example.com`, name: `E2E Student ${suffix}` };
}

/**
 * A Postmark inbound payload with a unique Postmark MessageID and RFC Message-ID.
 * `rfcMessageId` is returned without angle brackets (as the API stores it).
 */
function newEmail(
  from: Sender,
  {
    subject = `E2E question ${unique()}`,
    headers = [],
    ...overrides
  }: Partial<Omit<InboundEmail, 'Headers'>> & { subject?: string; headers?: Header[] } = {},
) {
  const suffix = unique();
  const rfcMessageId = `e2e-${suffix}@mail.example.com`;
  const payload: InboundEmail = {
    MessageID: `pm-${suffix}`,
    FromFull: { Email: from.email, Name: from.name },
    Subject: subject,
    Date: new Date().toUTCString(),
    TextBody: `Hello, this is message ${suffix}.`,
    HtmlBody: '',
    StrippedTextReply: '',
    Headers: [{ Name: 'Message-ID', Value: `<${rfcMessageId}>` }, ...headers],
    ...overrides,
  };
  return { payload, rfcMessageId };
}

/** Delivers `payload` to the webhook with valid Basic credentials; expects 200. */
async function deliver(request: APIRequestContext, payload: unknown) {
  const res = await request.post(WEBHOOK_PATH, { data: payload, headers: WEBHOOK_AUTH });
  expect(res.status(), `webhook delivery: ${await res.text()}`).toBe(200);
  return (await res.json()) as InboundWebhookResponse;
}

/** Delivers a new email and returns the id of the ticket it created. */
async function createTicket(request: APIRequestContext, payload: InboundEmail) {
  const outcome = await deliver(request, payload);
  expect(outcome.result).toBe('created');
  if (outcome.result !== 'created') throw new Error('unreachable');
  return outcome.ticketId;
}

/** `?key=value&…` with every value URL-encoded. */
const qs = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`;

/** `GET /api/tickets` with `params`; the whole paginated response. */
async function fetchTickets(adminRequest: APIRequestContext, params: Record<string, string> = {}) {
  const query = Object.keys(params).length > 0 ? qs(params) : '';
  const res = await adminRequest.get(`/api/tickets${query}`);
  expect(res.status(), `GET /api/tickets${query}`).toBe(200);
  return (await res.json()) as ListTicketsResponse;
}

/** The tickets of one page of `GET /api/tickets` with `params`. */
async function listTickets(adminRequest: APIRequestContext, params: Record<string, string> = {}) {
  return (await fetchTickets(adminRequest, params)).tickets;
}

// The list is paginated (25 per page by default) and shared with other tests, so lookups
// search for the test's own sender (`q` matches the student email) instead of scanning
// the first page.

/** `email`'s tickets (up to 100), in the order `params` asks for. */
async function ticketsFrom(
  adminRequest: APIRequestContext,
  email: string,
  params: Record<string, string> = {},
) {
  return (await listTickets(adminRequest, { pageSize: '100', ...params, q: email })).filter(
    (t) => t.studentEmail === email.toLowerCase(),
  );
}

/** Subjects of `email`'s tickets in the order `params` asks for. */
async function subjectsInOrder(
  adminRequest: APIRequestContext,
  email: string,
  params: Record<string, string> = {},
) {
  return (await ticketsFrom(adminRequest, email, params)).map((t) => t.subject);
}

/** Ticket `id`, sent by `email`. */
async function getTicket(adminRequest: APIRequestContext, id: number, email: string) {
  const ticket = (await ticketsFrom(adminRequest, email)).find((t) => t.id === id);
  expect(ticket, `ticket #${id} from ${email} in GET /api/tickets`).toBeDefined();
  return ticket as TicketSummary;
}

/** `GET /api/tickets/:id` (ticket with its messages, oldest first); expects 200. */
async function fetchTicketDetail(adminRequest: APIRequestContext, id: number) {
  const res = await adminRequest.get(`/api/tickets/${id}`);
  expect(res.status(), `GET /api/tickets/${id}`).toBe(200);
  return ((await res.json()) as GetTicketResponse).ticket;
}

/** The only message of ticket `ticket` (fails if it has more or none). */
function onlyMessage(ticket: TicketDetail) {
  expect(ticket.messages, `messages of ticket #${ticket.id}`).toHaveLength(1);
  const [message] = ticket.messages;
  if (!message) throw new Error('unreachable');
  return message;
}

type TicketChanges = {
  status?: 'open' | 'resolved' | 'closed';
  priority?: 'low' | 'medium' | 'high';
  assigneeId?: string | null;
};

/** `PATCH /api/tickets/:id` with `changes`; expects 200 and returns the updated ticket. */
async function patchTicket(adminRequest: APIRequestContext, id: number, changes: TicketChanges) {
  const res = await adminRequest.patch(`/api/tickets/${id}`, { data: changes });
  expect(res.status(), `PATCH #${id} ${JSON.stringify(changes)}: ${await res.text()}`).toBe(200);
  return ((await res.json()) as UpdateTicketResponse).ticket;
}

const setStatus = (
  adminRequest: APIRequestContext,
  id: number,
  status: NonNullable<TicketChanges['status']>,
) => patchTicket(adminRequest, id, { status });

/** The seeded user with `email`, from `GET /api/assignees`. */
async function seededAssignee(adminRequest: APIRequestContext, email: string) {
  const res = await adminRequest.get('/api/assignees');
  expect(res.status(), 'GET /api/assignees').toBe(200);
  const { assignees } = (await res.json()) as ListAssigneesResponse;
  const user = assignees.find((a) => a.email === email.toLowerCase());
  expect(user, `seeded user ${email} in GET /api/assignees`).toBeDefined();
  if (!user) throw new Error('unreachable');
  return user;
}

/** The /tickets table row of ticket `id`. */
function ticketRow(page: Page, ticket: TicketSummary) {
  return page
    .getByRole('table', { name: 'Tickets' })
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: ticket.subject, exact: true }) })
    .filter({ hasText: ticket.studentEmail });
}

/** Opens /tickets searching for the ticket's sender and checks its row shows its details. */
async function expectTicketListed(page: Page, ticket: TicketSummary) {
  await page.goto(`/tickets${qs({ q: ticket.studentEmail })}`);
  await expect(page.getByRole('heading', { name: 'Tickets', level: 1 })).toBeVisible();

  const row = ticketRow(page, ticket);
  await expect(row).toHaveCount(1);
  const cells = row.getByRole('cell');
  await expect(cells.nth(0)).toHaveText(String(ticket.id));
  await expect(row.getByRole('link', { name: ticket.subject, exact: true })).toHaveAttribute(
    'href',
    `/tickets/${ticket.id}`,
  );
  await expect(cells.nth(2)).toContainText(ticket.studentName);
  await expect(cells.nth(2)).toContainText(ticket.studentEmail);
  await expect(cells.nth(3)).toHaveText('Open');
  // Webhook tickets are unclassified (the AI hasn't run) and unassigned.
  await expect(cells.nth(4)).toHaveText('—');
  await expect(cells.nth(5)).toHaveText('—');
  await expect(cells.nth(6)).toHaveText('Unassigned');
  await expect(cells.nth(7)).toHaveText(String(ticket.messageCount));
  await expect(cells.nth(8).locator('time')).toHaveAttribute('datetime', ticket.lastMessageAt);
  await expect(cells).toHaveCount(9);
}

/** The header cell of a /tickets column (carries `aria-sort`). */
function columnHeader(page: Page, name: string) {
  return page
    .getByRole('table', { name: 'Tickets' })
    .getByRole('columnheader', { name, exact: true });
}

/** Clicks the sort button in the header of a /tickets column. */
async function sortBy(page: Page, name: string) {
  await columnHeader(page, name).getByRole('button', { name, exact: true }).click();
}

/** The search and filter toolbar above the /tickets table. */
const filterBar = (page: Page) => page.getByRole('search', { name: 'Filter tickets' });

/** Body rows of the /tickets table (the header row has no `cell`s). */
function bodyRows(page: Page) {
  return page
    .getByRole('table', { name: 'Tickets' })
    .getByRole('row')
    .filter({ has: page.getByRole('cell') });
}

/** Creates one ticket per subject from `sender`, oldest first. */
async function createTickets(request: APIRequestContext, sender: Sender, subjects: string[]) {
  for (const subject of subjects) {
    await createTicket(request, newEmail(sender, { subject }).payload);
  }
}

/** Subject links of the /tickets rows from `email`, in table order. */
function subjectsFrom(page: Page, email: string) {
  return page
    .getByRole('table', { name: 'Tickets' })
    .getByRole('row')
    .filter({ hasText: email })
    .getByRole('link');
}

/** Waits until the page is /tickets with exactly `params` in its query (any order). */
async function expectTicketsUrl(page: Page, params: Record<string, string>) {
  const expected = new URLSearchParams(params);
  expected.sort();
  await expect(page).toHaveURL((url) => {
    const actual = new URLSearchParams(url.searchParams);
    actual.sort();
    return url.pathname === '/tickets' && actual.toString() === expected.toString();
  });
}

/** The pagination bar below the /tickets table. */
const pagination = (page: Page) => page.getByRole('navigation', { name: 'Pagination' });

test.describe('Postmark webhook authentication', () => {
  test('rejects a request without credentials with 401 and a Basic challenge', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('noauth');
    const res = await request.post(WEBHOOK_PATH, { data: newEmail(sender).payload });

    expect(res.status()).toBe(401);
    expect(res.headers()['www-authenticate']).toMatch(/^Basic /);
    expect(await ticketsFrom(adminRequest, sender.email)).toEqual([]);
  });
});

test.describe('Postmark webhook validation', () => {
  test('rejects a payload without a sender with 400', async ({ request }) => {
    const withoutSender: Partial<InboundEmail> = newEmail(newSender('invalid')).payload;
    delete withoutSender.FromFull;

    const res = await request.post(WEBHOOK_PATH, { data: withoutSender, headers: WEBHOOK_AUTH });

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Validation failed' });
  });
});

test.describe('New emails', () => {
  test('a new email creates an open, unclassified ticket', async ({ request, adminRequest }) => {
    const sender = newSender('new');
    const mixedCase = { ...sender, email: sender.email.replace('intake', 'InTake') };
    const { payload } = newEmail(mixedCase);

    const ticketId = await createTicket(request, payload);

    const ticket = await getTicket(adminRequest, ticketId, sender.email);
    expect(ticket).toMatchObject({
      subject: payload.Subject,
      status: 'open',
      category: null,
      priority: null,
      assignee: null,
      studentName: sender.name,
      studentEmail: sender.email.toLowerCase(),
      messageCount: 1,
    });
    expect(ticket.createdAt).toMatch(ISO_DATE);
    expect(ticket.lastMessageAt).toMatch(ISO_DATE);
  });
});

test.describe('Replies', () => {
  test('a reply with In-Reply-To from the student is appended and moves the ticket to the top', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('reply');
    const original = newEmail(sender);
    const ticketId = await createTicket(request, original.payload);
    // Activity on another ticket, so "listed first" is caused by the reply.
    await createTicket(request, newEmail(newSender('other')).payload);

    const reply = newEmail(sender, {
      subject: `Re: ${original.payload.Subject}`,
      headers: [{ Name: 'In-Reply-To', Value: `<${original.rfcMessageId}>` }],
    });
    expect(await deliver(request, reply.payload)).toEqual({ result: 'appended', ticketId });

    // Latest activity first across all tickets (the default sort); page 1 is enough.
    const tickets = await listTickets(adminRequest);
    expect(tickets[0]).toMatchObject({ id: ticketId, messageCount: 2 });
  });
});

// Postmark payloads embed base64 attachments: the webhook has its own 10 MB body limit, mounted
// before the global 1 MB `express.json()`.
test.describe('Postmark webhook payload size', () => {
  test('a payload over 1 MB (base64 attachment) is accepted', async ({ request, adminRequest }) => {
    const sender = newSender('big');
    const content = Buffer.alloc(1_500_000, 7).toString('base64'); // ~2 MB of base64
    const { payload } = newEmail(sender);
    const withAttachment = {
      ...payload,
      Attachments: [
        {
          Name: 'scan.bin',
          Content: content,
          ContentType: 'application/octet-stream',
          ContentLength: 1_500_000,
        },
      ],
    };
    expect(JSON.stringify(withAttachment).length, 'payload size').toBeGreaterThan(1024 * 1024);

    const ticketId = await createTicket(request, withAttachment);

    // Attachments are ignored for now; the text is stored as usual.
    expect(onlyMessage(await fetchTicketDetail(adminRequest, ticketId)).body).toBe(
      payload.TextBody,
    );
  });
});

test.describe('Tickets API', () => {
  test('GET /api/tickets requires a session', async ({ request }) => {
    const res = await request.get('/api/tickets');

    expect(res.status()).toBe(401);
  });

  test('checks the session before validating the query', async ({ request }) => {
    const res = await request.get('/api/tickets?sort=bogus');

    expect(res.status()).toBe(401);
  });
});

// Each request searches for the test's own sender, so other tickets in the shared DB never
// interfere. Webhook tickets are open, unclassified and unassigned; the tests set status,
// priority and assignee with PATCH.
test.describe('Tickets API sorting', () => {
  test('sorts by status in declaration order: open, resolved, closed', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-status');
    const prefix = `Status ${unique()}`;
    // Created in neither sort order, so the id tie-break can't produce the expected order.
    const [closed, open, resolved] = [`${prefix} closed`, `${prefix} open`, `${prefix} resolved`];
    for (const subject of [closed, open, resolved]) {
      const id = await createTicket(request, newEmail(sender, { subject }).payload);
      if (subject === closed) await setStatus(adminRequest, id, 'closed');
      if (subject === resolved) await setStatus(adminRequest, id, 'resolved');
    }

    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'status', order: 'asc' }),
    ).toEqual([open, resolved, closed]);
    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'status', order: 'desc' }),
    ).toEqual([closed, resolved, open]);
  });

  test('sorts by priority low → high and lists unset priorities last both ways', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-priority');
    const prefix = `Priority ${unique()}`;
    const [none, high, low, medium] = ['none', 'high', 'low', 'medium'].map(
      (p) => `${prefix} ${p}`,
    );
    for (const subject of [none, high, low, medium]) {
      const id = await createTicket(request, newEmail(sender, { subject }).payload);
      if (subject === high) await patchTicket(adminRequest, id, { priority: 'high' });
      if (subject === low) await patchTicket(adminRequest, id, { priority: 'low' });
      if (subject === medium) await patchTicket(adminRequest, id, { priority: 'medium' });
    }

    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'priority', order: 'asc' }),
    ).toEqual([low, medium, high, none]);
    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'priority', order: 'desc' }),
    ).toEqual([high, medium, low, none]);
  });

  test('sorts by assignee name and lists unassigned tickets last both ways', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-assignee');
    const prefix = `Assignee ${unique()}`;
    const users = [
      await seededAssignee(adminRequest, agent.email),
      await seededAssignee(adminRequest, admin.email),
    ];
    // Same comparison as the API: lower-cased names in byte order ("C" collation).
    const [first, second] = users.sort((a, b) =>
      a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1,
    );
    if (!first || !second) throw new Error('unreachable');
    expect(first.name.toLowerCase(), 'seeded names differ').not.toBe(second.name.toLowerCase());

    const [unassigned, toSecond, toFirst] = [
      `${prefix} unassigned`,
      `${prefix} ${second.role}`,
      `${prefix} ${first.role}`,
    ];
    for (const subject of [unassigned, toSecond, toFirst]) {
      const id = await createTicket(request, newEmail(sender, { subject }).payload);
      if (subject === toFirst) await patchTicket(adminRequest, id, { assigneeId: first.id });
      if (subject === toSecond) await patchTicket(adminRequest, id, { assigneeId: second.id });
    }

    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'assignee', order: 'asc' }),
    ).toEqual([toFirst, toSecond, unassigned]);
    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'assignee', order: 'desc' }),
    ).toEqual([toSecond, toFirst, unassigned]);
  });

  test('rejects ?sort=bogus with 400', async ({ adminRequest }) => {
    const res = await adminRequest.get('/api/tickets?sort=bogus');

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Validation failed' });
  });

  test('sorts by subject case-insensitively in both directions', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-sort');
    const prefix = `Sort ${unique()}`;
    const [a, b, c] = [`${prefix} A`, `${prefix} b`, `${prefix} C`];
    for (const subject of [c, a, b]) {
      await createTicket(request, newEmail(sender, { subject }).payload);
    }

    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'subject', order: 'asc' }),
    ).toEqual([a, b, c]);
    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'subject', order: 'desc' }),
    ).toEqual([c, b, a]);
  });

  test('sorts by message count, most messages first', async ({ request, adminRequest }) => {
    const sender = newSender('api-count');
    const prefix = `Count ${unique()}`;
    const busy = newEmail(sender, { subject: `${prefix} busy` });
    await createTicket(request, busy.payload);
    const reply = newEmail(sender, {
      subject: `Re: ${busy.payload.Subject}`,
      headers: [{ Name: 'In-Reply-To', Value: `<${busy.rfcMessageId}>` }],
    });
    expect((await deliver(request, reply.payload)).result).toBe('appended');
    // Created last: newer activity and a higher id, so only the count puts `busy` first.
    const quiet = newEmail(sender, { subject: `${prefix} quiet` });
    await createTicket(request, quiet.payload);

    expect(
      await subjectsInOrder(adminRequest, sender.email, { sort: 'messageCount', order: 'desc' }),
    ).toEqual([busy.payload.Subject, quiet.payload.Subject]);
  });
});

// Filters and search narrow the list server-side. Each test searches for its own unique
// subject prefix, so the other tickets in the shared DB never match.
test.describe('Tickets API filters and search', () => {
  test('rejects ?status=pending with 400', async ({ adminRequest }) => {
    const res = await adminRequest.get('/api/tickets?status=pending');

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Validation failed' });
  });

  test('q matches the subject case-insensitively and the student email', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-search');
    const prefix = `find-${unique()}`;
    const [first, second] = [`${prefix} first`, `${prefix} second`];
    await createTickets(request, sender, [first, second]);
    const subjects = async (q: string) =>
      (await listTickets(adminRequest, { q })).map((t) => t.subject);

    expect(await subjects(prefix)).toEqual([second, first]);
    expect(await subjects(prefix.toUpperCase())).toEqual([second, first]);
    expect(await subjects(` ${sender.email.split('@')[0]?.toUpperCase()} `)).toEqual([
      second,
      first,
    ]);
  });

  test('q matches % and _ literally, not as wildcards', async ({ request, adminRequest }) => {
    const sender = newSender('api-wildcard');
    const prefix = `wild-${unique()}`;
    const subjects = [`${prefix} 100%`, `${prefix} 100x`, `${prefix} a_b`, `${prefix} axb`];
    await createTickets(request, sender, subjects);
    const matches = async (q: string) =>
      (await listTickets(adminRequest, { q })).map((t) => t.subject);

    expect(await matches(prefix)).toHaveLength(4);
    expect(await matches(`${prefix} 100%`)).toEqual([`${prefix} 100%`]);
    expect(await matches(`${prefix} a_b`)).toEqual([`${prefix} a_b`]);
  });

  test('filters AND together with the search', async ({ request, adminRequest }) => {
    const sender = newSender('api-filter');
    const prefix = `filter-${unique()}`;
    const [first, second] = [`${prefix} first`, `${prefix} second`];
    await createTickets(request, sender, [first, second]);

    // Webhook tickets are open, unclassified and unassigned.
    const matching = { status: 'open', priority: 'none', category: 'none', assignee: 'unassigned' };
    expect(
      (await listTickets(adminRequest, { ...matching, q: prefix })).map((t) => t.subject),
    ).toEqual([second, first]);

    const excluding: Record<string, string>[] = [
      { priority: 'high' },
      { category: 'refund_request' },
      { assignee: 'me' },
      { status: 'closed' },
    ];
    for (const filter of excluding) {
      expect(await listTickets(adminRequest, { ...filter, q: prefix }), qs(filter)).toEqual([]);
    }
  });
});

test.describe('Tickets API pagination', () => {
  test('rejects ?page=0 with 400', async ({ adminRequest }) => {
    const res = await adminRequest.get('/api/tickets?page=0');

    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Validation failed' });
  });

  test('reports the total and returns an empty page past the end', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-page-total');
    const prefix = `Total ${unique()}`;
    const subjects = [`${prefix} A`, `${prefix} B`, `${prefix} C`];
    await createTickets(request, sender, subjects);
    const params = { q: sender.email, sort: 'subject', order: 'asc', pageSize: '10' };

    const first = await fetchTickets(adminRequest, params);
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 10 });
    expect(first.tickets.map((t) => t.subject)).toEqual(subjects);

    expect(await fetchTickets(adminRequest, { ...params, page: '2' })).toEqual({
      tickets: [],
      total: 3,
      page: 2,
      pageSize: 10,
    });
  });
});

test.describe('Tickets page', () => {
  test('admin sees an emailed ticket in the list', async ({ request, adminRequest, adminPage }) => {
    const sender = newSender('ui-admin');
    const ticketId = await createTicket(request, newEmail(sender).payload);
    const ticket = await getTicket(adminRequest, ticketId, sender.email);

    await expectTicketListed(adminPage, ticket);
  });

  test('agent sees an emailed ticket in the list', async ({ request, adminRequest, page }) => {
    const sender = newSender('ui-agent');
    const ticketId = await createTicket(request, newEmail(sender).payload);
    const ticket = await getTicket(adminRequest, ticketId, sender.email);

    await loginAs(page, agent);
    await expectTicketListed(page, ticket);
  });

  test('sorts by a column via the header, keeps it in the URL and across reloads', async ({
    request,
    adminPage: page,
  }) => {
    // The page searches for this test's subject prefix, so only its rows are listed.
    // Mixed case checks the sort is case-insensitive.
    const sender = newSender('sort');
    const prefix = `Sort ${unique()}`;
    const [a, b, c] = [`${prefix} A`, `${prefix} b`, `${prefix} C`];
    // Created C, A, b → newest activity first is b, A, C (differs from both subject orders).
    for (const subject of [c, a, b]) {
      await createTicket(request, newEmail(sender, { subject }).payload);
    }
    const subjects = subjectsFrom(page, sender.email);

    await page.goto(`/tickets${qs({ q: prefix })}`);
    await expect(columnHeader(page, 'Last activity')).toHaveAttribute('aria-sort', 'descending');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'none');
    await expect(subjects).toHaveText([b, a, c]);

    await sortBy(page, 'Subject');
    await expectTicketsUrl(page, { q: prefix, sort: 'subject', order: 'asc' });
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'ascending');
    await expect(columnHeader(page, 'Last activity')).toHaveAttribute('aria-sort', 'none');
    await expect(subjects).toHaveText([a, b, c]);

    await sortBy(page, 'Subject');
    await expectTicketsUrl(page, { q: prefix, sort: 'subject', order: 'desc' });
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'descending');
    await expect(subjects).toHaveText([c, b, a]);

    await page.reload();
    await expectTicketsUrl(page, { q: prefix, sort: 'subject', order: 'desc' });
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'descending');
    await expect(subjects).toHaveText([c, b, a]);
  });

  test('search narrows the list, is written to the URL and survives a reload', async ({
    request,
    adminPage: page,
  }) => {
    const sender = newSender('ui-search');
    const prefix = `find-${unique()}`;
    const [first, second] = [`${prefix} first`, `${prefix} second`];
    await createTickets(request, sender, [first, second]);
    const search = filterBar(page).getByRole('searchbox', { name: 'Search tickets' });

    await page.goto('/tickets');
    await search.fill(prefix);
    await expectTicketsUrl(page, { q: prefix });
    await expect(bodyRows(page)).toHaveCount(2);
    await expect(bodyRows(page).filter({ hasText: sender.email })).toHaveCount(2);
    await expect(subjectsFrom(page, sender.email)).toHaveText([second, first]);

    await page.reload();
    await expect(search).toHaveValue(prefix);
    await expect(bodyRows(page)).toHaveCount(2);
    await expect(subjectsFrom(page, sender.email)).toHaveText([second, first]);
  });
});

// 11 tickets from one sender: two pages of 10. Created once for these read-only tests.
test.describe('Tickets pagination with 11 tickets', () => {
  let sender: Sender;
  let subjects: string[];

  test.beforeAll(async ({ playwright }) => {
    sender = newSender('pages');
    const prefix = `Page ${unique()}`;
    subjects = Array.from({ length: 11 }, (_, i) => `${prefix} ${String(i + 1).padStart(2, '0')}`);
    const request = await playwright.request.newContext({ baseURL: WEB_URL });
    await createTickets(request, sender, subjects);
    await request.dispose();
  });

  test('API pages split the list without gaps or overlap', async ({ adminRequest }) => {
    const params = { q: sender.email, sort: 'subject', order: 'asc' };

    const page1 = await fetchTickets(adminRequest, { ...params, pageSize: '10' });
    const page2 = await fetchTickets(adminRequest, { ...params, pageSize: '10', page: '2' });
    const all = await fetchTickets(adminRequest, { ...params, pageSize: '25' });

    expect(page1).toMatchObject({ total: 11, page: 1, pageSize: 10 });
    expect(page2).toMatchObject({ total: 11, page: 2, pageSize: 10 });
    expect(page1.tickets).toHaveLength(10);
    expect(page2.tickets).toHaveLength(1);
    expect([...page1.tickets, ...page2.tickets].map((t) => t.id)).toEqual(
      all.tickets.map((t) => t.id),
    );
    expect(all.tickets.map((t) => t.subject)).toEqual(subjects);
  });

  test('next page, reload and sorting go through the pages', async ({ adminPage: page }) => {
    const nav = pagination(page);

    await page.goto(`/tickets${qs({ q: sender.email, pageSize: '10' })}`);
    await expect(nav.getByText('Showing 1–10 of 11', { exact: true })).toBeVisible();
    await expect(nav.getByText('Page 1 of 2', { exact: true })).toBeVisible();
    await expect(bodyRows(page)).toHaveCount(10);
    await expect(nav.getByRole('button', { name: 'First page' })).toBeDisabled();
    await expect(nav.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await nav.getByRole('button', { name: 'Next page' }).click();
    await expectTicketsUrl(page, { q: sender.email, pageSize: '10', page: '2' });
    await expect(nav.getByText('Showing 11–11 of 11', { exact: true })).toBeVisible();
    await expect(nav.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    await expect(bodyRows(page)).toHaveCount(1);
    await expect(nav.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await expect(nav.getByRole('button', { name: 'Last page' })).toBeDisabled();

    await page.reload();
    await expect(nav.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    await expect(bodyRows(page)).toHaveCount(1);

    await sortBy(page, 'Subject');
    await expectTicketsUrl(page, {
      q: sender.email,
      pageSize: '10',
      sort: 'subject',
      order: 'asc',
    });
    await expect(nav.getByText('Page 1 of 2', { exact: true })).toBeVisible();
    await expect(subjectsFrom(page, sender.email)).toHaveText(subjects.slice(0, 10));
  });
});
