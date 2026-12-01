import type {
  CreateReplyResponse,
  GetTicketResponse,
  InboundWebhookResponse,
  TicketDetail,
} from '@ticket/shared';
import type { APIRequestContext, Page, PlaywrightWorkerArgs } from '@playwright/test';
import { agent, apiStorageState, expect, ORIGIN_HEADER, test, WEB_URL } from './fixtures.js';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './webhook-credentials.js';

// Agent replies: `POST /api/tickets/:id/replies` and the reply form under the thread on
// /tickets/:id. E2E has no POSTMARK_SERVER_TOKEN, so replies are stored but never emailed, and
// the sender address is the default SUPPORT_EMAIL.
// The DB is reset once per run and shared with other specs: every test creates its own ticket
// through the Postmark webhook (unique sender, unique ids).
// Kept here: HTTP wiring (one 401 / id 400 / body 400), the stored reply's shape and author for
// admins and agents, the student's `[#id]` answer appended through the webhook, and one reply
// sent from the page.
// Not covered: the 502 "Could not send the email" path with a real Postmark failure, and
// threading through `In-Reply-To` = the reply's Message-ID — the API never exposes
// `emailMessageId`, so the round-trip uses the `[#id]` subject token instead.
// Reply polishing (`POST /api/tickets/:id/polish-reply`): wiring only — 401 without a session,
// 503 with one on a real ticket (E2E runs without OPENAI_API_KEY, so OpenAI is never called).
// Unit/component tests cover: 404 / 409 closed, `resolve` and `resolvedAt` rules, the reply form
// (Send & resolve, Ctrl/⌘+Enter, blank reply, hint, closed-ticket notice, sending and error states,
// Polish / Undo polish); `apps/api` unit tests cover the polishing prompt, 502 and 503 rules.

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

  test('rejects an id that is not a positive integer with 400', async ({ adminRequest }) => {
    const res = await postReply(adminRequest, 'abc', { body: 'Hello' });

    expect(res.status()).toBe(400);
  });

  test('rejects an invalid body with 400 and stores nothing', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'api-400');

    for (const body of [{}, { body: '   \n\t ' }]) {
      const res = await postReply(adminRequest, thread.ticketId, body);
      expect(res.status(), JSON.stringify(body)).toBe(400);
    }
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
});

test.describe('Reply polishing API', () => {
  const polish = (request: APIRequestContext, id: number, body: unknown) =>
    request.post(`/api/tickets/${id}/polish-reply`, { data: body });

  test('POST /api/tickets/:id/polish-reply requires a session', async ({ request }) => {
    expect((await polish(request, 1, { body: 'hi' })).status()).toBe(401);
  });

  test('answers 503 when no OpenAI key is configured', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'polish-503');

    const res = await polish(adminRequest, thread.ticketId, { body: 'hi, ur refund is sent' });

    expect(res.status()).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'Reply polishing is not configured' });
  });
});
