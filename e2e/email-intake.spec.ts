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

async function listTickets(adminRequest: APIRequestContext) {
  const res = await adminRequest.get('/api/tickets');
  expect(res.status()).toBe(200);
  return ((await res.json()) as ListTicketsResponse).tickets;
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
  await expect(cells.nth(4)).toHaveText(String(ticket.messageCount));
  await expect(cells.nth(5).locator('time')).toHaveAttribute('datetime', ticket.lastMessageAt);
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
});
