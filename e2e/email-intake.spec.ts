import type { InboundWebhookResponse, ListTicketsResponse, TicketSummary } from '@ticket/shared';
import type { APIRequestContext, Page } from '@playwright/test';
import { agent, expect, loginAs, test } from './fixtures.js';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './webhook-credentials.js';

// Inbound email → tickets: the Postmark webhook contract (auth, validation, threading,
// idempotency, auto-reply filtering) and the resulting /tickets list for admins and agents.
// The DB is reset once per run and shared with other specs: every email uses a unique
// sender address and unique ids, and assertions look tickets up by id or sender.
// Not covered yet: replies to a closed ticket (no API to close a ticket) and the stored
// message body (no endpoint exposes messages).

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

/** `GET /api/tickets` (optionally with a query string, e.g. `?sort=subject&order=asc`). */
async function listTickets(adminRequest: APIRequestContext, query = '') {
  const res = await adminRequest.get(`/api/tickets${query}`);
  expect(res.status(), `GET /api/tickets${query}`).toBe(200);
  return ((await res.json()) as ListTicketsResponse).tickets;
}

/** Subjects of `email`'s tickets in the order `GET /api/tickets${query}` returns them. */
async function subjectsInOrder(adminRequest: APIRequestContext, email: string, query = '') {
  return (await listTickets(adminRequest, query))
    .filter((t) => t.studentEmail === email.toLowerCase())
    .map((t) => t.subject);
}

async function getTicket(adminRequest: APIRequestContext, id: number) {
  const ticket = (await listTickets(adminRequest)).find((t) => t.id === id);
  expect(ticket, `ticket #${id} in GET /api/tickets`).toBeDefined();
  return ticket as TicketSummary;
}

async function ticketsFrom(adminRequest: APIRequestContext, email: string) {
  return (await listTickets(adminRequest)).filter((t) => t.studentEmail === email.toLowerCase());
}

/** The /tickets table row of ticket `id`. */
function ticketRow(page: Page, ticket: TicketSummary) {
  return page
    .getByRole('table', { name: 'Tickets' })
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: ticket.subject, exact: true }) })
    .filter({ hasText: ticket.studentEmail });
}

/** Opens /tickets and checks the row of `ticket` shows its details. */
async function expectTicketListed(page: Page, ticket: TicketSummary) {
  await page.goto('/tickets');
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

/** `?key=value&…` with every value URL-encoded. */
const qs = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`;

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

  test('rejects a wrong password with 401', async ({ request, adminRequest }) => {
    const sender = newSender('badauth');
    const res = await request.post(WEBHOOK_PATH, {
      data: newEmail(sender).payload,
      headers: { Authorization: basicAuth(POSTMARK_WEBHOOK_USER, `wrong-${unique()}`) },
    });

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

    const ticket = await getTicket(adminRequest, ticketId);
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

  test('uses the email address as the student name when Name is blank', async ({
    request,
    adminRequest,
  }) => {
    const sender = { ...newSender('noname'), name: '' };
    const ticketId = await createTicket(request, newEmail(sender).payload);

    expect((await getTicket(adminRequest, ticketId)).studentName).toBe(sender.email);
  });

  test('strips Re:/Fwd: prefixes and a foreign [#id] token from the subject', async ({
    request,
    adminRequest,
  }) => {
    const { payload } = newEmail(newSender('subject'), { subject: 'Re: Fwd: Hello [#999999]' });

    const ticketId = await createTicket(request, payload);

    expect((await getTicket(adminRequest, ticketId)).subject).toBe('Hello');
  });

  test('a blank subject becomes "(no subject)"', async ({ request, adminRequest }) => {
    const { payload } = newEmail(newSender('blank'), { subject: '   ' });

    const ticketId = await createTicket(request, payload);

    expect((await getTicket(adminRequest, ticketId)).subject).toBe('(no subject)');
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

    const tickets = await listTickets(adminRequest);
    expect(tickets[0]).toMatchObject({ id: ticketId, messageCount: 2 });
  });

  test('a reply with only the [#id] subject token is appended (sender case-insensitive)', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('token');
    const original = newEmail(sender);
    const ticketId = await createTicket(request, original.payload);

    const reply = newEmail(
      { ...sender, email: sender.email.toUpperCase() },
      { subject: `Re: ${original.payload.Subject} [#${ticketId}]` },
    );
    expect(await deliver(request, reply.payload)).toEqual({ result: 'appended', ticketId });

    expect((await getTicket(adminRequest, ticketId)).messageCount).toBe(2);
  });

  test('a reply from a different sender creates a new ticket instead', async ({
    request,
    adminRequest,
  }) => {
    const student = newSender('owner');
    const original = newEmail(student);
    const ticketId = await createTicket(request, original.payload);
    const stranger = newSender('stranger');

    const viaHeader = newEmail(stranger, {
      subject: `Re: ${original.payload.Subject}`,
      headers: [{ Name: 'In-Reply-To', Value: `<${original.rfcMessageId}>` }],
    });
    const viaToken = newEmail(stranger, { subject: `Re: question [#${ticketId}]` });
    const headerTicketId = await createTicket(request, viaHeader.payload);
    const tokenTicketId = await createTicket(request, viaToken.payload);

    expect(headerTicketId).not.toBe(ticketId);
    expect(tokenTicketId).not.toBe(ticketId);
    expect(tokenTicketId).not.toBe(headerTicketId);
    expect((await getTicket(adminRequest, ticketId)).messageCount).toBe(1);
    expect(await getTicket(adminRequest, headerTicketId)).toMatchObject({
      studentEmail: stranger.email,
      messageCount: 1,
    });
  });

  test.fixme('a reply to a closed ticket creates a new ticket', () => {
    // Needs a way to close a ticket (no API or UI yet).
  });
});

test.describe('Duplicates and auto-replies', () => {
  test('a redelivery with the same Postmark MessageID is a duplicate', async ({
    request,
    adminRequest,
  }) => {
    const { payload } = newEmail(newSender('retry'));
    const ticketId = await createTicket(request, payload);

    expect(await deliver(request, payload)).toEqual({ result: 'duplicate', ticketId });
    expect((await getTicket(adminRequest, ticketId)).messageCount).toBe(1);
  });

  test('a new MessageID with an already stored RFC Message-ID is a duplicate', async ({
    request,
    adminRequest,
  }) => {
    const { payload } = newEmail(newSender('resent'));
    const ticketId = await createTicket(request, payload);

    const resent = { ...payload, MessageID: `pm-${unique()}` };
    expect(await deliver(request, resent)).toEqual({ result: 'duplicate', ticketId });
    expect((await getTicket(adminRequest, ticketId)).messageCount).toBe(1);
  });

  test('an auto-reply is ignored and creates no ticket', async ({ request, adminRequest }) => {
    const sender = newSender('ooo');
    const { payload } = newEmail(sender, {
      subject: 'Out of office',
      headers: [{ Name: 'Auto-Submitted', Value: 'auto-replied' }],
    });

    expect(await deliver(request, payload)).toEqual({ result: 'ignored', reason: 'auto-reply' });
    expect(await ticketsFrom(adminRequest, sender.email)).toEqual([]);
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

// The API returns the first 100 tickets of the requested order; a run creates far fewer,
// so each test's own tickets are always in the response. Only their relative order is
// asserted (other tests create tickets in the same DB). Nulls-last can't be covered here:
// webhook tickets have no priority/category/assignee and nothing can set them yet.
test.describe('Tickets API sorting', () => {
  for (const query of ['?sort=bogus', '?order=up', '?sort=subject&sort=id']) {
    test(`rejects ${query} with 400`, async ({ adminRequest }) => {
      const res = await adminRequest.get(`/api/tickets${query}`);

      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'Validation failed' });
    });
  }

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

    expect(await subjectsInOrder(adminRequest, sender.email, '?sort=subject&order=asc')).toEqual([
      a,
      b,
      c,
    ]);
    expect(await subjectsInOrder(adminRequest, sender.email, '?sort=subject&order=desc')).toEqual([
      c,
      b,
      a,
    ]);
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
      await subjectsInOrder(adminRequest, sender.email, '?sort=messageCount&order=desc'),
    ).toEqual([busy.payload.Subject, quiet.payload.Subject]);
  });

  test('defaults to the latest activity first', async ({ request, adminRequest }) => {
    const sender = newSender('api-default');
    const prefix = `Default ${unique()}`;
    const [older, newer] = [`${prefix} A`, `${prefix} B`];
    for (const subject of [older, newer]) {
      await createTicket(request, newEmail(sender, { subject }).payload);
    }

    const byDefault = await subjectsInOrder(adminRequest, sender.email);
    expect(byDefault).toEqual([newer, older]);
    expect(
      await subjectsInOrder(adminRequest, sender.email, '?sort=lastMessageAt&order=desc'),
    ).toEqual(byDefault);
  });
});

// Filters and search narrow the list server-side. Each test searches for its own unique
// subject prefix, so the other tickets in the shared DB never match.
test.describe('Tickets API filters and search', () => {
  const tooLong = 'x'.repeat(201);
  for (const [label, query] of [
    ['?status=pending', '?status=pending'],
    ['?priority=urgent', '?priority=urgent'],
    ['?assignee=bob', '?assignee=bob'],
    ['?status=open&status=closed', '?status=open&status=closed'],
    ['?q=<201 chars>', `?q=${tooLong}`],
  ] as const) {
    test(`rejects ${label} with 400`, async ({ adminRequest }) => {
      const res = await adminRequest.get(`/api/tickets${query}`);

      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'Validation failed' });
    });
  }

  test('q matches the subject case-insensitively and the student email', async ({
    request,
    adminRequest,
  }) => {
    const sender = newSender('api-search');
    const prefix = `find-${unique()}`;
    const [first, second] = [`${prefix} first`, `${prefix} second`];
    await createTickets(request, sender, [first, second]);
    const subjects = async (q: string) =>
      (await listTickets(adminRequest, qs({ q }))).map((t) => t.subject);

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
      (await listTickets(adminRequest, qs({ q }))).map((t) => t.subject);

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
      (await listTickets(adminRequest, qs({ ...matching, q: prefix }))).map((t) => t.subject),
    ).toEqual([second, first]);

    const excluding: Record<string, string>[] = [
      { priority: 'high' },
      { category: 'refund_request' },
      { assignee: 'me' },
      { status: 'closed' },
    ];
    for (const filter of excluding) {
      expect(await listTickets(adminRequest, qs({ ...filter, q: prefix })), qs(filter)).toEqual([]);
    }
  });
});

test.describe('Tickets page', () => {
  test('admin sees an emailed ticket in the list', async ({ request, adminRequest, adminPage }) => {
    const ticketId = await createTicket(request, newEmail(newSender('ui-admin')).payload);
    const ticket = await getTicket(adminRequest, ticketId);

    await expectTicketListed(adminPage, ticket);
  });

  test('agent sees an emailed ticket in the list', async ({ request, adminRequest, page }) => {
    const ticketId = await createTicket(request, newEmail(newSender('ui-agent')).payload);
    const ticket = await getTicket(adminRequest, ticketId);

    await loginAs(page, agent);
    await expectTicketListed(page, ticket);
  });

  test('sorts by a column via the header, keeps it in the URL and across reloads', async ({
    request,
    adminPage: page,
  }) => {
    // Other tickets exist in the shared DB, so only the relative order of this
    // sender's rows is asserted. Mixed case checks the sort is case-insensitive.
    const sender = newSender('sort');
    const prefix = `Sort ${unique()}`;
    const [a, b, c] = [`${prefix} A`, `${prefix} b`, `${prefix} C`];
    // Created C, A, b → newest activity first is b, A, C (differs from both subject orders).
    for (const subject of [c, a, b]) {
      await createTicket(request, newEmail(sender, { subject }).payload);
    }
    const subjects = subjectsFrom(page, sender.email);

    await page.goto('/tickets');
    await expect(columnHeader(page, 'Last activity')).toHaveAttribute('aria-sort', 'descending');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'none');
    await expect(subjects).toHaveText([b, a, c]);

    await sortBy(page, 'Subject');
    await expect(page).toHaveURL('/tickets?sort=subject&order=asc');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'ascending');
    await expect(columnHeader(page, 'Last activity')).toHaveAttribute('aria-sort', 'none');
    await expect(subjects).toHaveText([a, b, c]);

    await sortBy(page, 'Subject');
    await expect(page).toHaveURL('/tickets?sort=subject&order=desc');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'descending');
    await expect(subjects).toHaveText([c, b, a]);

    await page.reload();
    await expect(page).toHaveURL('/tickets?sort=subject&order=desc');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'descending');
    await expect(subjects).toHaveText([c, b, a]);
  });

  test('falls back to the default sort for an invalid sort parameter', async ({
    request,
    adminPage: page,
  }) => {
    const sender = newSender('sort-bogus');
    const prefix = `Bogus ${unique()}`;
    const [first, second] = [`${prefix} A`, `${prefix} B`];
    for (const subject of [first, second]) {
      await createTicket(request, newEmail(sender, { subject }).payload);
    }

    // Each param falls back on its own (`order=asc` would be kept), so both are invalid.
    await page.goto('/tickets?sort=bogus&order=up');
    await expect(columnHeader(page, 'Last activity')).toHaveAttribute('aria-sort', 'descending');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'none');
    await expect(subjectsFrom(page, sender.email)).toHaveText([second, first]);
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
    await expect(page).toHaveURL(`/tickets${qs({ q: prefix })}`);
    await expect(bodyRows(page)).toHaveCount(2);
    await expect(bodyRows(page).filter({ hasText: sender.email })).toHaveCount(2);
    await expect(subjectsFrom(page, sender.email)).toHaveText([second, first]);

    await page.reload();
    await expect(search).toHaveValue(prefix);
    await expect(bodyRows(page)).toHaveCount(2);
    await expect(subjectsFrom(page, sender.email)).toHaveText([second, first]);
  });

  test('a filter with no matches shows an empty state whose Clear filters resets the list', async ({
    request,
    adminPage: page,
  }) => {
    const sender = newSender('ui-empty');
    const prefix = `empty-${unique()}`;
    const subject = `${prefix} open ticket`;
    await createTickets(request, sender, [subject]);
    const table = page.getByRole('table', { name: 'Tickets' });
    const status = filterBar(page).getByRole('combobox', { name: 'Status' });

    await page.goto(`/tickets${qs({ q: prefix })}`);
    await expect(subjectsFrom(page, sender.email)).toHaveText([subject]);

    await status.click();
    await page.getByRole('option', { name: 'Closed', exact: true }).click();
    await expect(page).toHaveURL(`/tickets${qs({ q: prefix, status: 'closed' })}`);
    await expect(table.getByText('No tickets match your filters.')).toBeVisible();

    await table.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL('/tickets');
    await expect(table.getByRole('link', { name: subject, exact: true })).toBeVisible();
    await expect(filterBar(page).getByRole('searchbox', { name: 'Search tickets' })).toHaveValue(
      '',
    );
    await expect(status).toContainText('All statuses');
    await expect(filterBar(page).getByRole('button', { name: 'Clear filters' })).toBeHidden();
  });

  test('Clear filters keeps the sort', async ({ adminPage: page }) => {
    await page.goto(`/tickets?sort=subject&order=asc&q=keep-sort-${unique()}`);

    await filterBar(page).getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL('/tickets?sort=subject&order=asc');
    await expect(columnHeader(page, 'Subject')).toHaveAttribute('aria-sort', 'ascending');
  });

  test('an invalid filter param is ignored and the others still apply', async ({
    request,
    adminPage: page,
  }) => {
    const sender = newSender('ui-invalid');
    const prefix = `invalid-${unique()}`;
    const subject = `${prefix} ticket`;
    await createTickets(request, sender, [subject]);

    await page.goto(`/tickets${qs({ status: 'pending', q: prefix })}`);
    await expect(filterBar(page).getByRole('combobox', { name: 'Status' })).toContainText(
      'All statuses',
    );
    await expect(filterBar(page).getByRole('searchbox', { name: 'Search tickets' })).toHaveValue(
      prefix,
    );
    await expect(bodyRows(page)).toHaveCount(1);
    await expect(subjectsFrom(page, sender.email)).toHaveText([subject]);
  });
});
