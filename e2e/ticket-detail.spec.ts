import type { GetTicketResponse, InboundWebhookResponse } from '@ticket/shared';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { agent, expect, loginAs, test } from './fixtures.js';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './webhook-credentials.js';

// Ticket detail: `GET /api/tickets/:id` and the /tickets/:id page (opened from a list row or
// the subject link, back link back to the filtered list, not-found states).
// The DB is reset once per run and shared with other specs: every test creates its own ticket
// through the Postmark webhook (unique sender, unique ids) and scopes list lookups with `?q=`.
// Not covered yet: priority/category/assignee/resolved values and outbound ("Agent") messages —
// nothing can set them yet (AI triage, assignment and replies come later).

const WEBHOOK_PATH = '/api/webhooks/postmark';

const basicAuth = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;

const WEBHOOK_AUTH = { Authorization: basicAuth(POSTMARK_WEBHOOK_USER, POSTMARK_WEBHOOK_PASSWORD) };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

type Sender = { email: string; name: string };

let counter = 0;
function unique() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

/** A fresh student address, unique per run and per call. */
function newSender(prefix: string): Sender {
  const suffix = unique();
  return { email: `detail-${prefix}-${suffix}@example.com`, name: `E2E Student ${suffix}` };
}

/** Delivers a Postmark inbound payload with valid Basic credentials; expects 200. */
async function deliver(request: APIRequestContext, payload: unknown) {
  const res = await request.post(WEBHOOK_PATH, { data: payload, headers: WEBHOOK_AUTH });
  expect(res.status(), `webhook delivery: ${await res.text()}`).toBe(200);
  return (await res.json()) as InboundWebhookResponse;
}

/** A Postmark inbound payload from `from` with unique Postmark / RFC Message-IDs. */
function inboundEmail(
  from: Sender,
  {
    subject,
    body,
    date,
    inReplyTo,
  }: { subject: string; body: string; date: Date; inReplyTo?: string },
) {
  const suffix = unique();
  const rfcMessageId = `e2e-${suffix}@mail.example.com`;
  const headers = [{ Name: 'Message-ID', Value: `<${rfcMessageId}>` }];
  if (inReplyTo) headers.push({ Name: 'In-Reply-To', Value: `<${inReplyTo}>` });
  return {
    rfcMessageId,
    payload: {
      MessageID: `pm-${suffix}`,
      FromFull: { Email: from.email, Name: from.name },
      Subject: subject,
      Date: date.toUTCString(),
      TextBody: body,
      HtmlBody: '',
      StrippedTextReply: '',
      Headers: headers,
    },
  };
}

type Thread = {
  ticketId: number;
  sender: Sender;
  subject: string;
  /** Message bodies, oldest first. */
  bodies: [string, string];
};

/**
 * Creates a ticket from a new email (sent a minute ago) and appends a threaded reply
 * (`In-Reply-To`, sent now), so the ticket has two messages in a known order.
 */
async function createThread(request: APIRequestContext, prefix: string): Promise<Thread> {
  const sender = newSender(prefix);
  const suffix = unique();
  const subject = `E2E detail question ${suffix}`;
  const bodies: [string, string] = [
    `Hello (${suffix}),\nI cannot open the course page.\nThanks`,
    `Any update on this? (${suffix})\nIt still fails.`,
  ];

  const first = inboundEmail(sender, {
    subject,
    body: bodies[0],
    date: new Date(Date.now() - 60_000),
  });
  const created = await deliver(request, first.payload);
  expect(created.result).toBe('created');
  if (created.result !== 'created') throw new Error('unreachable');

  const reply = inboundEmail(sender, {
    subject: `Re: ${subject}`,
    body: bodies[1],
    date: new Date(),
    inReplyTo: first.rfcMessageId,
  });
  expect(await deliver(request, reply.payload)).toEqual({
    result: 'appended',
    ticketId: created.ticketId,
  });

  return { ticketId: created.ticketId, sender, subject, bodies };
}

/** `?key=value&…` with every value URL-encoded. */
const qs = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`;

/** `GET /api/tickets/:id` as admin; expects 200. */
async function fetchTicket(adminRequest: APIRequestContext, id: number) {
  const res = await adminRequest.get(`/api/tickets/${id}`);
  expect(res.status(), `GET /api/tickets/${id}`).toBe(200);
  return ((await res.json()) as GetTicketResponse).ticket;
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

/** The /tickets table row of the thread's ticket. */
function ticketRow(page: Page, thread: Thread) {
  return page
    .getByRole('table', { name: 'Tickets' })
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: thread.subject, exact: true }) })
    .filter({ hasText: thread.sender.email });
}

/** The value (`dd`) of a term in the "Details" list. */
function detail(page: Page, term: string): Locator {
  return page
    .getByRole('complementary', { name: 'Details' })
    .getByText(term, { exact: true })
    .locator('xpath=following-sibling::dd[1]');
}

const messageItems = (page: Page) =>
  page.getByRole('region', { name: 'Messages' }).getByRole('listitem');

const backLink = (page: Page) => page.getByRole('link', { name: 'Back to tickets' });

/** Checks the detail page shows the thread: header, both messages oldest first, details. */
async function expectThreadShown(page: Page, thread: Thread) {
  await expect(page.getByRole('heading', { name: thread.subject, level: 1 })).toBeVisible();
  await expect(page.getByText(`#${thread.ticketId}`, { exact: true })).toBeVisible();

  const items = messageItems(page);
  await expect(items).toHaveCount(2);
  for (const [i, body] of thread.bodies.entries()) {
    const item = items.nth(i);
    await expect(item).toContainText(thread.sender.name);
    await expect(item).toContainText(thread.sender.email);
    await expect(item.getByText('Student', { exact: true })).toBeVisible();
    await expect(item.locator('time')).toHaveAttribute('datetime', ISO_DATE);
    // Rendered with its line breaks (innerText reflects the visible layout). The first line
    // of each body is unique and locates the body's element.
    const firstLine = body.split('\n')[0] ?? body;
    await expect(item.getByText(firstLine)).toHaveJSProperty('innerText', body);
  }

  await expect(detail(page, 'Status')).toHaveText('Open');
  await expect(detail(page, 'Priority')).toHaveText('Not set');
  await expect(detail(page, 'Category')).toHaveText('Not set');
  await expect(detail(page, 'Assignee')).toHaveText('Unassigned');
  await expect(detail(page, 'Student')).toContainText(thread.sender.name);
  await expect(detail(page, 'Student')).toContainText(thread.sender.email);
  await expect(detail(page, 'Created').locator('time')).toHaveAttribute('datetime', ISO_DATE);
  await expect(detail(page, 'Last activity').locator('time')).toHaveAttribute('datetime', ISO_DATE);
  // Never resolved, so no "Resolved" entry.
  await expect(
    page.getByRole('complementary', { name: 'Details' }).getByText('Resolved', { exact: true }),
  ).toHaveCount(0);
}

test.describe('Ticket detail API', () => {
  test('GET /api/tickets/:id requires a session', async ({ request }) => {
    expect((await request.get('/api/tickets/1')).status()).toBe(401);
    // The session is checked before the id is validated.
    expect((await request.get('/api/tickets/abc')).status()).toBe(401);
  });

  test('rejects an id that is not a positive 32-bit integer with 400', async ({ adminRequest }) => {
    for (const id of ['abc', '0', '-1', '1.5', '2147483648']) {
      const res = await adminRequest.get(`/api/tickets/${id}`);
      expect(res.status(), `GET /api/tickets/${id}`).toBe(400);
    }
  });

  test('returns 404 for an unknown ticket', async ({ adminRequest }) => {
    const res = await adminRequest.get('/api/tickets/2147483647');

    expect(res.status()).toBe(404);
    expect(await res.json()).toEqual({ error: 'Ticket not found' });
  });

  test('returns the ticket with its messages oldest first and no raw email fields', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'api');

    const ticket = await fetchTicket(adminRequest, thread.ticketId);

    expect(Object.keys(ticket).sort()).toEqual(
      [
        'assignee',
        'category',
        'createdAt',
        'id',
        'lastMessageAt',
        'messageCount',
        'messages',
        'priority',
        'resolvedAt',
        'status',
        'studentEmail',
        'studentName',
        'subject',
        'updatedAt',
      ].sort(),
    );
    expect(ticket).toMatchObject({
      id: thread.ticketId,
      subject: thread.subject,
      status: 'open',
      category: null,
      priority: null,
      assignee: null,
      studentEmail: thread.sender.email,
      studentName: thread.sender.name,
      messageCount: 2,
      resolvedAt: null,
      createdAt: expect.stringMatching(ISO_DATE),
      updatedAt: expect.stringMatching(ISO_DATE),
      lastMessageAt: expect.stringMatching(ISO_DATE),
    });

    expect(ticket.messages.map((m) => m.body)).toEqual(thread.bodies);
    for (const message of ticket.messages) {
      expect(Object.keys(message).sort()).toEqual(
        ['body', 'direction', 'fromEmail', 'fromName', 'id', 'sentAt'].sort(),
      );
      expect(message).toMatchObject({
        id: expect.any(String),
        direction: 'inbound',
        fromName: thread.sender.name,
        fromEmail: thread.sender.email,
        sentAt: expect.stringMatching(ISO_DATE),
      });
    }
    const [first, reply] = ticket.messages;
    expect(Date.parse(first?.sentAt ?? '')).toBeLessThan(Date.parse(reply?.sentAt ?? ''));
    // `lastMessageAt` is when intake received the reply; `sentAt` is its `Date` header
    // (whole seconds), so the reply can't be newer than the ticket's last activity.
    expect(Date.parse(ticket.lastMessageAt)).toBeGreaterThanOrEqual(
      Date.parse(reply?.sentAt ?? ''),
    );
  });

  test('agents can read a ticket too', async ({ request, page }) => {
    const thread = await createThread(request, 'api-agent');

    await loginAs(page, agent);
    const res = await page.request.get(`/api/tickets/${thread.ticketId}`);

    expect(res.status()).toBe(200);
    const { ticket } = (await res.json()) as GetTicketResponse;
    expect(ticket).toMatchObject({ id: thread.ticketId, messageCount: 2 });
  });
});

test.describe('Ticket detail page', () => {
  test('admin opens a ticket by clicking its row and sees the thread and details', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'row');

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    const row = ticketRow(page, thread);
    await expect(row).toHaveCount(1);
    // The From cell: not a link, the row itself handles the click.
    await row.getByRole('cell').nth(2).click();

    await expect(page).toHaveURL(`/tickets/${thread.ticketId}`);
    await expectThreadShown(page, thread);
  });

  test('a ctrl/cmd-click on a non-link cell does not open the ticket', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'row-modifier');

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    const row = ticketRow(page, thread);
    await expect(row).toHaveCount(1);
    await row
      .getByRole('cell')
      .nth(2)
      .click({ modifiers: ['ControlOrMeta'] });

    await expectTicketsUrl(page, { q: thread.sender.email });
    await expect(row).toBeVisible();
    expect(page.context().pages()).toHaveLength(1);
  });

  test('agent opens a ticket through its subject link', async ({ request, page }) => {
    const thread = await createThread(request, 'agent');

    await loginAs(page, agent);
    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    await ticketRow(page, thread).getByRole('link', { name: thread.subject, exact: true }).click();

    await expect(page).toHaveURL(`/tickets/${thread.ticketId}`);
    await expectThreadShown(page, thread);
  });

  test('Back to tickets restores the filtered list, also after reloading the detail page', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'back');

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    await ticketRow(page, thread).getByRole('link', { name: thread.subject, exact: true }).click();
    await expect(page).toHaveURL(`/tickets/${thread.ticketId}`);

    await page.reload();
    await expect(page.getByRole('heading', { name: thread.subject, level: 1 })).toBeVisible();
    await expect(messageItems(page)).toHaveCount(2);

    await backLink(page).click();
    await expectTicketsUrl(page, { q: thread.sender.email });
    await expect(ticketRow(page, thread)).toHaveCount(1);
  });

  test('opened directly, the back link goes to the unfiltered list', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'direct');

    await page.goto(`/tickets/${thread.ticketId}`);

    await expectThreadShown(page, thread);
    await expect(backLink(page)).toHaveAttribute('href', '/tickets');
  });

  test('shows a loading status while the ticket loads', async ({ request, adminPage: page }) => {
    const thread = await createThread(request, 'loading');
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/tickets/${thread.ticketId}`, async (route) => {
      await released;
      await route.continue();
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    const loadingStatus = page.getByRole('status').filter({ hasText: 'Loading ticket…' });
    await expect(loadingStatus).toBeAttached();
    await expect(page.locator('[aria-busy="true"]', { has: loadingStatus })).toBeAttached();

    release();
    await expect(page.getByRole('heading', { name: thread.subject, level: 1 })).toBeVisible();
    await expect(loadingStatus).toHaveCount(0);
  });

  for (const id of ['999999', 'abc']) {
    test(`/tickets/${id} shows "Ticket not found"`, async ({ adminPage: page }) => {
      await page.goto(`/tickets/${id}`);

      await expect(page.getByRole('heading', { name: 'Ticket not found', level: 1 })).toBeVisible();
      await expect(page.getByText(`There is no ticket #${id}.`)).toBeVisible();
      await expect(backLink(page)).toHaveAttribute('href', '/tickets');
    });
  }
});
