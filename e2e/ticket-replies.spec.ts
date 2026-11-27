import type {
  CreateReplyResponse,
  GetTicketResponse,
  InboundWebhookResponse,
  TicketDetail,
  UpdateTicketResponse,
} from '@ticket/shared';
import type { APIRequestContext, Page, PlaywrightWorkerArgs } from '@playwright/test';
import {
  agent,
  apiStorageState,
  expect,
  loginAs,
  ORIGIN_HEADER,
  test,
  WEB_URL,
} from './fixtures.js';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './webhook-credentials.js';

// Agent replies: `POST /api/tickets/:id/replies` and the reply form under the thread on
// /tickets/:id. E2E has no POSTMARK_SERVER_TOKEN, so replies are stored but never emailed, and
// the sender address is the default SUPPORT_EMAIL.
// The DB is reset once per run and shared with other specs: every test creates its own ticket
// through the Postmark webhook (unique sender, unique ids).
// Not covered: the 502 "Could not send the email" path with a real Postmark failure (only
// simulated in the UI with a mocked response), and threading through `In-Reply-To` = the
// reply's Message-ID — the API never exposes `emailMessageId`, so the round-trip uses the
// `[#id]` subject token instead.

const WEBHOOK_PATH = '/api/webhooks/postmark';

const basicAuth = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;

const WEBHOOK_AUTH = { Authorization: basicAuth(POSTMARK_WEBHOOK_USER, POSTMARK_WEBHOOK_PASSWORD) };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** `SUPPORT_EMAIL`'s default outside production (the E2E API doesn't set it). */
const SUPPORT_EMAIL = 'support@example.com';

/** The seeded users' names (apps/api/prisma/seed.ts); never rename or delete them. */
const SEEDED_ADMIN_NAME = 'Admin';
const SEEDED_AGENT_NAME = 'Agent';

/** Longest reply body (`MAX_REPLY_LENGTH` in @ticket/shared). */
const MAX_REPLY_LENGTH = 20_000;

type Sender = { email: string; name: string };

let counter = 0;
function unique() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

/** A fresh student address, unique per run and per call. */
function newSender(prefix: string): Sender {
  const suffix = unique();
  return { email: `reply-${prefix}-${suffix}@example.com`, name: `E2E Student ${suffix}` };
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

type Thread = { ticketId: number; sender: Sender; subject: string };

/**
 * Creates a ticket from a new email (sent a minute ago) and appends a threaded follow-up
 * (`In-Reply-To`, sent half a minute ago), so the ticket has two inbound messages.
 */
async function createThread(request: APIRequestContext, prefix: string): Promise<Thread> {
  const sender = newSender(prefix);
  const suffix = unique();
  const subject = `E2E reply question ${suffix}`;

  const first = inboundEmail(sender, {
    subject,
    body: `Hello (${suffix}),\nI cannot open the course page.`,
    date: new Date(Date.now() - 60_000),
  });
  const created = await deliver(request, first.payload);
  expect(created.result).toBe('created');
  if (created.result !== 'created') throw new Error('unreachable');

  const followUp = inboundEmail(sender, {
    subject: `Re: ${subject}`,
    body: `Any update on this? (${suffix})`,
    date: new Date(Date.now() - 30_000),
    inReplyTo: first.rfcMessageId,
  });
  expect(await deliver(request, followUp.payload)).toEqual({
    result: 'appended',
    ticketId: created.ticketId,
  });

  return { ticketId: created.ticketId, sender, subject };
}

/** `POST /api/tickets/:id/replies` with `body`; returns the raw response. */
const postReply = (request: APIRequestContext, id: number | string, body: unknown) =>
  request.post(`/api/tickets/${id}/replies`, { data: body });

/** `POST /api/tickets/:id/replies` with a valid `body`; expects 201 and returns the ticket. */
async function sendReply(request: APIRequestContext, id: number, body: unknown) {
  const res = await postReply(request, id, body);
  expect(res.status(), `POST #${id}/replies ${JSON.stringify(body)}: ${await res.text()}`).toBe(
    201,
  );
  return ((await res.json()) as CreateReplyResponse).ticket;
}

/** `GET /api/tickets/:id`; expects 200. */
async function fetchTicket(request: APIRequestContext, id: number) {
  const res = await request.get(`/api/tickets/${id}`);
  expect(res.status(), `GET /api/tickets/${id}`).toBe(200);
  return ((await res.json()) as GetTicketResponse).ticket;
}

/** `PATCH /api/tickets/:id` with a valid `body`; expects 200 and returns the ticket. */
async function updateTicket(request: APIRequestContext, id: number, body: unknown) {
  const res = await request.patch(`/api/tickets/${id}`, { data: body });
  expect(res.status(), `PATCH #${id} ${JSON.stringify(body)}: ${await res.text()}`).toBe(200);
  return ((await res.json()) as UpdateTicketResponse).ticket;
}

/** An API request context signed in as the seeded agent (dispose it after use). */
async function newAgentRequest(playwright: PlaywrightWorkerArgs['playwright']) {
  const request = await playwright.request.newContext({
    baseURL: WEB_URL,
    extraHTTPHeaders: ORIGIN_HEADER,
  });
  await apiStorageState(request, agent);
  return request;
}

/** The newest message of a ticket. */
const lastMessage = (ticket: TicketDetail) => ticket.messages.at(-1);

/** The status badge in the page header, next to `#id`. */
const statusBadge = (page: Page, ticketId: number) =>
  page.getByText(`#${ticketId}`, { exact: true }).locator('xpath=following-sibling::*[1]');

const messageItems = (page: Page) =>
  page.getByRole('region', { name: 'Messages' }).getByRole('listitem');

const replyBox = (page: Page) => page.getByRole('textbox', { name: 'Reply', exact: true });
const sendButton = (page: Page) => page.getByRole('button', { name: 'Send reply', exact: true });
const sendAndResolveButton = (page: Page) =>
  page.getByRole('button', { name: 'Send & resolve', exact: true });

/** Opens the ticket and waits for its thread (two inbound messages) and the reply form. */
async function openTicket(page: Page, thread: Thread) {
  await page.goto(`/tickets/${thread.ticketId}`);
  await expect(page.getByRole('heading', { name: thread.subject, level: 1 })).toBeVisible();
  await expect(messageItems(page)).toHaveCount(2);
}

/** Checks the newest message on the page is the agent's reply `body` from `authorName`. */
async function expectAgentReplyShown(page: Page, authorName: string, body: string) {
  const items = messageItems(page);
  await expect(items).toHaveCount(3);
  const reply = items.last();
  // The badge, not the author: the seeded agent is literally named "Agent".
  await expect(reply.locator('[data-slot="badge"]')).toHaveText('Agent');
  await expect(reply).toContainText(authorName);
  await expect(reply).toContainText(SUPPORT_EMAIL);
  await expect(reply.getByText(body, { exact: true })).toBeVisible();
  await expect(reply.locator('time')).toHaveAttribute('datetime', ISO_DATE);
}

test.describe('Ticket replies API', () => {
  test('POST /api/tickets/:id/replies requires a session', async ({ request }) => {
    expect((await postReply(request, 1, { body: 'Hello' })).status()).toBe(401);
    // The session is checked before the id and body are validated.
    expect((await postReply(request, 'abc', {})).status()).toBe(401);
  });

  test('rejects an id that is not a positive 32-bit integer with 400', async ({ adminRequest }) => {
    for (const id of ['abc', '0', '-1', '1.5', '2147483648']) {
      const res = await postReply(adminRequest, id, { body: 'Hello' });
      expect(res.status(), `POST /api/tickets/${id}/replies`).toBe(400);
    }
  });

  test('rejects invalid bodies with 400 and stores nothing', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'api-400');
    const bodies: unknown[] = [
      {},
      { body: '' },
      { body: '   \n\t ' },
      { body: 42 },
      { body: 'x'.repeat(MAX_REPLY_LENGTH + 1) },
      { body: 'Hello', subject: 'Changed' },
      { body: 'Hello', resolve: 'true' },
      { body: 'Hello', resolve: 1 },
    ];

    for (const body of bodies) {
      const res = await postReply(adminRequest, thread.ticketId, body);
      expect(res.status(), JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    expect((await fetchTicket(adminRequest, thread.ticketId)).messageCount).toBe(2);
  });

  test('returns 404 for an unknown ticket', async ({ adminRequest }) => {
    const res = await postReply(adminRequest, 2147483647, { body: 'Hello' });

    expect(res.status()).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'Ticket not found' });
  });

  test('returns 409 for a closed ticket and stores nothing', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'api-closed');
    await updateTicket(adminRequest, thread.ticketId, { status: 'closed' });

    const res = await postReply(adminRequest, thread.ticketId, { body: 'Too late' });

    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'Ticket is closed' });
    expect((await fetchTicket(adminRequest, thread.ticketId)).messageCount).toBe(2);
  });

  test('admin reply: 201, appended last as outbound, trimmed, status unchanged, no raw fields', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'api-admin');
    const before = await fetchTicket(adminRequest, thread.ticketId);
    const text = `Thanks for writing (${unique()}).\nPlease try again now.`;

    const ticket = await sendReply(adminRequest, thread.ticketId, { body: `  \n${text}\n  ` });

    expect(ticket).toMatchObject({
      id: thread.ticketId,
      status: 'open',
      resolvedAt: null,
      messageCount: 3,
    });
    expect(ticket.messages).toHaveLength(3);
    expect(ticket.messages.map((m) => m.direction)).toEqual(['inbound', 'inbound', 'outbound']);
    const reply = lastMessage(ticket);
    expect(reply).toEqual({
      id: expect.any(String),
      direction: 'outbound',
      fromName: SEEDED_ADMIN_NAME,
      fromEmail: SUPPORT_EMAIL,
      body: text,
      sentAt: expect.stringMatching(ISO_DATE),
    });
    expect(Date.parse(ticket.lastMessageAt)).toBeGreaterThan(Date.parse(before.lastMessageAt));

    // Same shape as GET /api/tickets/:id: never the raw text or provider / RFC ids.
    expect(Object.keys(ticket).sort()).toEqual(Object.keys(before).sort());
    for (const message of ticket.messages) {
      expect(Object.keys(message).sort()).toEqual(
        ['body', 'direction', 'fromEmail', 'fromName', 'id', 'sentAt'].sort(),
      );
    }

    // Stored: a fresh read returns the same thread.
    expect(await fetchTicket(adminRequest, thread.ticketId)).toMatchObject({
      messageCount: 3,
      messages: ticket.messages,
    });
  });

  test('agents can reply too; the reply is from the agent', async ({ request, playwright }) => {
    const thread = await createThread(request, 'api-agent');
    const agentRequest = await newAgentRequest(playwright);
    const text = `Agent here (${unique()}).`;

    const ticket = await sendReply(agentRequest, thread.ticketId, { body: text });
    await agentRequest.dispose();

    expect(ticket).toMatchObject({ status: 'open', messageCount: 3 });
    expect(lastMessage(ticket)).toMatchObject({
      direction: 'outbound',
      fromName: SEEDED_AGENT_NAME,
      fromEmail: SUPPORT_EMAIL,
      body: text,
    });
  });

  test('resolve: true resolves the ticket and sets resolvedAt', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'api-resolve');

    const ticket = await sendReply(adminRequest, thread.ticketId, {
      body: 'This is fixed now.',
      resolve: true,
    });

    expect(ticket).toMatchObject({
      status: 'resolved',
      resolvedAt: expect.stringMatching(ISO_DATE),
      messageCount: 3,
    });
    expect(lastMessage(ticket)?.direction).toBe('outbound');
  });

  test('replying to a resolved ticket keeps it resolved and keeps resolvedAt', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'api-resolved');
    const { resolvedAt } = await updateTicket(adminRequest, thread.ticketId, {
      status: 'resolved',
    });
    expect(resolvedAt).toMatch(ISO_DATE);

    const plain = await sendReply(adminRequest, thread.ticketId, { body: 'One more thing.' });
    expect(plain).toMatchObject({ status: 'resolved', resolvedAt, messageCount: 3 });

    // Resolving again doesn't restart the auto-close clock.
    const again = await sendReply(adminRequest, thread.ticketId, {
      body: 'Resolving again.',
      resolve: true,
    });
    expect(again).toMatchObject({ status: 'resolved', resolvedAt, messageCount: 4 });
  });

  test("the student's answer with the [#id] subject token is appended to the same ticket", async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'api-roundtrip');
    await sendReply(adminRequest, thread.ticketId, { body: 'Could you send a screenshot?' });

    // Like a mail client answering the reply (`Re: … [#id]`), but without In-Reply-To: the
    // API doesn't expose the reply's Message-ID. Dated a few seconds ahead so it sorts after
    // the reply (the `Date` header has whole seconds only).
    const answerBody = `Here it is (${unique()}).`;
    const answer = inboundEmail(thread.sender, {
      subject: `Re: ${thread.subject} [#${thread.ticketId}]`,
      body: answerBody,
      date: new Date(Date.now() + 5_000),
    });
    expect(await deliver(request, answer.payload)).toEqual({
      result: 'appended',
      ticketId: thread.ticketId,
    });

    const ticket = await fetchTicket(adminRequest, thread.ticketId);
    expect(ticket.messageCount).toBe(4);
    expect(ticket.messages.map((m) => m.direction)).toEqual([
      'inbound',
      'inbound',
      'outbound',
      'inbound',
    ]);
    expect(lastMessage(ticket)).toMatchObject({
      fromEmail: thread.sender.email,
      body: answerBody,
    });
  });
});

test.describe('Reply form on the ticket detail page', () => {
  test('admin sends a reply: it appears as an Agent message and the box clears', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'ui-send');
    const text = `We are looking into it (${unique()}).`;

    await openTicket(page, thread);
    await replyBox(page).fill(text);
    await sendButton(page).click();

    await expectAgentReplyShown(page, SEEDED_ADMIN_NAME, text);
    await expect(replyBox(page)).toHaveValue('');
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Open');
    expect(lastMessage(await fetchTicket(adminRequest, thread.ticketId))?.body).toBe(text);
  });

  test('agent sends with "Send & resolve": the ticket becomes Resolved', async ({
    request,
    page,
  }) => {
    const thread = await createThread(request, 'ui-resolve');
    const text = `Fixed, please try again (${unique()}).`;

    await loginAs(page, agent);
    await openTicket(page, thread);
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Open');
    await replyBox(page).fill(text);
    await sendAndResolveButton(page).click();

    await expectAgentReplyShown(page, SEEDED_AGENT_NAME, text);
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Resolved');
    // Only open tickets offer "Send & resolve"; a plain reply is still possible.
    await expect(sendAndResolveButton(page)).toHaveCount(0);
    await expect(sendButton(page)).toBeVisible();
    await expect(replyBox(page)).toHaveValue('');
  });

  test('Ctrl+Enter sends the reply', async ({ request, adminPage: page }) => {
    const thread = await createThread(request, 'ui-shortcut');
    const text = `Sent from the keyboard (${unique()}).`;

    await openTicket(page, thread);
    await replyBox(page).fill(text);
    await replyBox(page).press('Control+Enter');

    await expectAgentReplyShown(page, SEEDED_ADMIN_NAME, text);
    await expect(replyBox(page)).toHaveValue('');
  });

  test('a blank reply shows "Write a reply first" and sends nothing', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'ui-blank');
    const posts: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/replies')) posts.push(req.url());
    });

    await openTicket(page, thread);
    await replyBox(page).fill('   ');
    await sendButton(page).click();

    await expect(page.getByText('Write a reply first', { exact: true })).toBeVisible();
    await expect(replyBox(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(replyBox(page)).toHaveAccessibleDescription(/Write a reply first/);
    await expect(messageItems(page)).toHaveCount(2);
    expect(posts).toEqual([]);
    expect((await fetchTicket(adminRequest, thread.ticketId)).messageCount).toBe(2);
  });

  test('the hint names the student the reply is emailed to', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'ui-hint');
    const hint = `Emailed to ${thread.sender.name} <${thread.sender.email}>`;

    await openTicket(page, thread);

    await expect(page.getByText(hint)).toBeVisible();
    await expect(replyBox(page)).toHaveAccessibleDescription(`${hint}. Ctrl/⌘+Enter to send.`);
  });

  test('a closed ticket shows "Reopen it to reply" instead of the form', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'ui-closed');
    await updateTicket(adminRequest, thread.ticketId, { status: 'closed' });

    await openTicket(page, thread);

    await expect(
      page.getByText('This ticket is closed. Reopen it to reply.', { exact: true }),
    ).toBeVisible();
    await expect(replyBox(page)).toHaveCount(0);
    await expect(sendButton(page)).toHaveCount(0);
    await expect(sendAndResolveButton(page)).toHaveCount(0);
  });

  test('announces sending and disables the form while the reply is in flight', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'ui-sending');
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/tickets/${thread.ticketId}/replies`, async (route) => {
      await released;
      await route.continue();
    });
    const text = `Hold on (${unique()}).`;

    await openTicket(page, thread);
    await replyBox(page).fill(text);
    await sendButton(page).click();

    const sending = page.getByRole('status').filter({ hasText: 'Sending reply…' });
    await expect(sending).toBeAttached();
    await expect(sendButton(page)).toBeDisabled();
    await expect(sendAndResolveButton(page)).toBeDisabled();
    await expect(replyBox(page)).not.toBeEditable();

    release();
    await expectAgentReplyShown(page, SEEDED_ADMIN_NAME, text);
    await expect(sending).toHaveCount(0);
    await expect(replyBox(page)).toHaveValue('');
  });

  test('a failed send shows an error and keeps the text', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'ui-error');
    await page.route(`**/api/tickets/${thread.ticketId}/replies`, (route) =>
      route.fulfill({ status: 502, json: { error: 'Could not send the email' } }),
    );
    const text = `This will not go out (${unique()}).`;

    await openTicket(page, thread);
    await replyBox(page).fill(text);
    await sendButton(page).click();

    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Could not send the reply: Could not send the email' }),
    ).toBeVisible();
    await expect(replyBox(page)).toHaveValue(text);
    await expect(messageItems(page)).toHaveCount(2);
    expect((await fetchTicket(adminRequest, thread.ticketId)).messageCount).toBe(2);
  });
});
