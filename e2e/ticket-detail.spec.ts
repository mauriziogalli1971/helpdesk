import type {
  CreateUserResponse,
  GetTicketResponse,
  InboundWebhookResponse,
  ListAssigneesResponse,
  ListTicketsResponse,
  UpdateTicketResponse,
} from '@ticket/shared';
import type { APIRequestContext, Locator, Page, PlaywrightWorkerArgs } from '@playwright/test';
import {
  admin,
  agent,
  apiStorageState,
  expect,
  loginAs,
  ORIGIN_HEADER,
  test,
  WEB_URL,
} from './fixtures.js';
import { POSTMARK_WEBHOOK_PASSWORD, POSTMARK_WEBHOOK_USER } from './webhook-credentials.js';

// Ticket detail: `GET /api/tickets/:id` and the /tickets/:id page (opened from a list row or
// the subject link, back link back to the filtered list, not-found states), plus manual
// assignment: `PATCH /api/tickets/:id`, `GET /api/assignees` and the "Assignee" select /
// "Assign to me" on the page; and status / category / priority editing (same PATCH, `resolvedAt`
// rules, the "Status" / "Category" / "Priority" selects, the list's status / category / priority
// filters).
// The DB is reset once per run and shared with other specs: every test creates its own ticket
// through the Postmark webhook (unique sender, unique ids) and scopes list lookups with `?q=`.
// Users created here are unique per test and are the only ones deleted (never the seeded ones).
// Not covered yet: outbound ("Agent") messages — nothing can create them yet (replies come later).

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

/** A term (`dt`) of the "Details" list; some terms are the `Label` of a select. */
function detailTerm(page: Page, term: string): Locator {
  return page
    .getByRole('complementary', { name: 'Details' })
    .locator('dt')
    .filter({ hasText: new RegExp(`^${term}$`) });
}

/** The value (`dd`) of a term in the "Details" list. */
function detail(page: Page, term: string): Locator {
  return detailTerm(page, term).locator('xpath=following-sibling::dd[1]');
}

/** The status badge in the page header, next to `#id`. */
const statusBadge = (page: Page, ticketId: number) =>
  page.getByText(`#${ticketId}`, { exact: true }).locator('xpath=following-sibling::*[1]');

const messageItems = (page: Page) =>
  page.getByRole('region', { name: 'Messages' }).getByRole('listitem');

// Selects in the Details panel (their text includes Base UI's hidden ▼: use toContainText).
const assigneeSelect = (page: Page) => page.getByRole('combobox', { name: 'Assignee' });
const statusSelect = (page: Page) => page.getByRole('combobox', { name: 'Status' });
const categorySelect = (page: Page) => page.getByRole('combobox', { name: 'Category' });
const prioritySelect = (page: Page) => page.getByRole('combobox', { name: 'Priority' });

const assignToMeButton = (page: Page) => page.getByRole('button', { name: 'Assign to me' });

/** Opens a Base UI select (once it's enabled) and picks `option`. */
async function chooseOption(page: Page, select: Locator, option: string | RegExp) {
  await expect(select).not.toHaveAttribute('data-disabled');
  await select.click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

/** Opens the assignee select (once the assignees have loaded) and picks `option`. */
const chooseAssignee = (page: Page, option: string | RegExp) =>
  chooseOption(page, assigneeSelect(page), option);

/** The seeded users' names (apps/api/prisma/seed.ts); never rename or delete them. */
const SEEDED_AGENT_NAME = 'Agent';
const SEEDED_ADMIN_NAME = 'Admin';

/** `GET /api/assignees`; expects 200. */
async function fetchAssignees(request: APIRequestContext) {
  const res = await request.get('/api/assignees');
  expect(res.status(), 'GET /api/assignees').toBe(200);
  return ((await res.json()) as ListAssigneesResponse).assignees;
}

/** The id of the seeded user with `email`, looked up through `GET /api/assignees`. */
async function seededUserId(request: APIRequestContext, email: string) {
  const user = (await fetchAssignees(request)).find((a) => a.email === email.toLowerCase());
  expect(user, `assignee ${email}`).toBeDefined();
  return user?.id ?? '';
}

/** `PATCH /api/tickets/:id` with `body`; returns the raw response. */
const patchTicket = (request: APIRequestContext, id: number | string, body: unknown) =>
  request.patch(`/api/tickets/${id}`, { data: body });

/** `PATCH /api/tickets/:id` with a valid `body`; expects 200 and returns the ticket. */
async function updateTicket(request: APIRequestContext, id: number, body: unknown) {
  const res = await patchTicket(request, id, body);
  expect(res.status(), `PATCH #${id} ${JSON.stringify(body)}: ${await res.text()}`).toBe(200);
  return ((await res.json()) as UpdateTicketResponse).ticket;
}

/** Assigns (or unassigns with `null`) through the API; expects 200. */
const assign = (request: APIRequestContext, id: number, assigneeId: string | null) =>
  updateTicket(request, id, { assigneeId });

/** Ids of the tickets `GET /api/tickets` returns for `params` (scope it with `q`); expects 200. */
async function listedIds(request: APIRequestContext, params: Record<string, string>) {
  const res = await request.get(`/api/tickets${qs(params)}`);
  expect(res.status(), `GET /api/tickets${qs(params)}`).toBe(200);
  return ((await res.json()) as ListTicketsResponse).tickets.map((t) => t.id);
}

let userCounter = 0;

/** Creates an agent through the API (as admin); unique name and email. */
async function createUser(adminRequest: APIRequestContext, prefix: string) {
  userCounter += 1;
  const suffix = `${Date.now()}-${userCounter}`;
  const input = {
    name: `E2E ${prefix} ${suffix}`,
    email: `detail-${prefix}-${suffix}@example.com`,
    password: 'password123',
  };
  const res = await adminRequest.post('/api/users', { data: input });
  expect(res.status(), `create ${input.email}`).toBe(201);
  return ((await res.json()) as CreateUserResponse).user;
}

/** Soft-deletes a user this test created (as admin); expects 200. */
async function deleteUser(adminRequest: APIRequestContext, id: string) {
  const res = await adminRequest.delete(`/api/users/${id}`);
  expect(res.status(), `delete ${id}`).toBe(200);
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

  await expect(statusBadge(page, thread.ticketId)).toHaveText('Open');
  await expect(statusSelect(page)).toContainText('Open');
  await expect(prioritySelect(page)).toContainText('Not set');
  await expect(categorySelect(page)).toContainText('Not set');
  await expect(assigneeSelect(page)).toContainText('Unassigned');
  await expect(detail(page, 'Student')).toContainText(thread.sender.name);
  await expect(detail(page, 'Student')).toContainText(thread.sender.email);
  await expect(detail(page, 'Created').locator('time')).toHaveAttribute('datetime', ISO_DATE);
  await expect(detail(page, 'Last activity').locator('time')).toHaveAttribute('datetime', ISO_DATE);
  // Never resolved, so no "Resolved" entry.
  await expect(detailTerm(page, 'Resolved')).toHaveCount(0);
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

test.describe('Ticket assignment API', () => {
  test('GET /api/assignees and PATCH /api/tickets/:id require a session', async ({ request }) => {
    expect((await request.get('/api/assignees')).status()).toBe(401);
    const res = await request.patch('/api/tickets/1', {
      data: { assigneeId: null },
      headers: ORIGIN_HEADER,
    });
    expect(res.status()).toBe(401);
  });

  test('GET /api/assignees lists active users by name with only public fields', async ({
    adminRequest,
  }) => {
    const active = await createUser(adminRequest, 'assignee-active');
    const deleted = await createUser(adminRequest, 'assignee-deleted');
    await deleteUser(adminRequest, deleted.id);

    const assignees = await fetchAssignees(adminRequest);

    for (const assignee of assignees) {
      expect(Object.keys(assignee).sort()).toEqual(['email', 'id', 'name', 'role']);
    }
    const names = assignees.map((a) => a.name);
    expect(names).toEqual(
      [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
    );
    expect(assignees).toContainEqual({
      id: expect.any(String),
      name: SEEDED_ADMIN_NAME,
      email: admin.email.toLowerCase(),
      role: 'admin',
    });
    expect(assignees).toContainEqual({
      id: expect.any(String),
      name: SEEDED_AGENT_NAME,
      email: agent.email.toLowerCase(),
      role: 'agent',
    });
    expect(assignees).toContainEqual({
      id: active.id,
      name: active.name,
      email: active.email,
      role: 'agent',
    });
    expect(assignees.map((a) => a.id)).not.toContain(deleted.id);
  });

  test('agents can list assignees too', async ({ playwright }) => {
    const agentRequest = await newAgentRequest(playwright);
    try {
      const assignees = await fetchAssignees(agentRequest);
      expect(assignees.map((a) => a.email)).toContain(agent.email.toLowerCase());
    } finally {
      await agentRequest.dispose();
    }
  });

  test('PATCH assigns a user and null unassigns, returning the ticket like GET', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'patch');
    const agentId = await seededUserId(adminRequest, agent.email);
    const before = await fetchTicket(adminRequest, thread.ticketId);

    const assigned = await assign(adminRequest, thread.ticketId, agentId);
    expect(assigned).toEqual({
      ...before,
      assignee: { id: agentId, name: SEEDED_AGENT_NAME },
      updatedAt: expect.stringMatching(ISO_DATE),
    });
    // Assignment isn't message activity.
    expect(assigned.lastMessageAt).toBe(before.lastMessageAt);
    expect(await fetchTicket(adminRequest, thread.ticketId)).toEqual(assigned);

    const unassigned = await assign(adminRequest, thread.ticketId, null);
    expect(unassigned.assignee).toBeNull();
    expect((await fetchTicket(adminRequest, thread.ticketId)).assignee).toBeNull();
  });

  test('admins can be assignees', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'patch-admin');
    const adminId = await seededUserId(adminRequest, admin.email);

    const ticket = await assign(adminRequest, thread.ticketId, adminId);

    expect(ticket.assignee).toEqual({ id: adminId, name: SEEDED_ADMIN_NAME });
  });

  test('agents can assign tickets', async ({ request, playwright }) => {
    const thread = await createThread(request, 'patch-agent');
    const agentRequest = await newAgentRequest(playwright);
    try {
      const agentId = await seededUserId(agentRequest, agent.email);

      const ticket = await assign(agentRequest, thread.ticketId, agentId);

      expect(ticket).toMatchObject({
        id: thread.ticketId,
        assignee: { id: agentId, name: SEEDED_AGENT_NAME },
      });
    } finally {
      await agentRequest.dispose();
    }
  });

  test('rejects an invalid body with 400 and leaves the ticket unchanged', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'patch-invalid');
    const agentId = await seededUserId(adminRequest, agent.email);
    const before = await fetchTicket(adminRequest, thread.ticketId);

    for (const body of [
      {},
      { assigneeId: '' },
      { assigneeId: '   ' },
      { assigneeId: 5 },
      { status: 'pending' },
      { status: 'Resolved' },
      { status: null },
      { category: null },
      { category: 'billing' },
      { priority: null },
      { priority: 'urgent' },
      { priority: 'High' },
      { subject: 'Changed' },
      // Strict: one unknown key rejects the whole body, valid fields included.
      { assigneeId: agentId, status: 'closed', priority: 'high', subject: 'Changed' },
    ]) {
      const res = await patchTicket(adminRequest, thread.ticketId, body);
      expect(res.status(), `PATCH ${JSON.stringify(body)}`).toBe(400);
    }

    const after = await fetchTicket(adminRequest, thread.ticketId);
    expect(after).toMatchObject({ status: 'open', category: null, priority: null, assignee: null });
    expect(after).toEqual(before);
  });

  test('rejects an id that is not a positive 32-bit integer with 400', async ({ adminRequest }) => {
    for (const id of ['abc', '0', '-1', '1.5', '2147483648']) {
      const res = await patchTicket(adminRequest, id, { assigneeId: null });
      expect(res.status(), `PATCH /api/tickets/${id}`).toBe(400);
    }
  });

  test('returns 404 for an unknown ticket', async ({ adminRequest }) => {
    const res = await patchTicket(adminRequest, 2147483647, { assigneeId: null });

    expect(res.status()).toBe(404);
    expect(await res.json()).toEqual({ error: 'Ticket not found' });
  });

  test('rejects an unknown user with 400', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'patch-unknown-user');

    const res = await patchTicket(adminRequest, thread.ticketId, {
      assigneeId: `does-not-exist-${Date.now()}`,
    });

    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual({ error: 'Assignee not found' });
    expect((await fetchTicket(adminRequest, thread.ticketId)).assignee).toBeNull();
  });

  test('rejects a deleted user with 400', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'patch-deleted-user');
    const user = await createUser(adminRequest, 'assignee-gone');
    await deleteUser(adminRequest, user.id);

    const res = await patchTicket(adminRequest, thread.ticketId, { assigneeId: user.id });

    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual({ error: 'Assignee not found' });
    expect((await fetchTicket(adminRequest, thread.ticketId)).assignee).toBeNull();
  });
});

test.describe('Ticket assignment on the detail page', () => {
  test('agent assigns a ticket to themselves; "Assignee: Me" lists it', async ({
    request,
    page,
  }) => {
    const thread = await createThread(request, 'assign-me');

    await loginAs(page, agent);
    await page.goto(`/tickets/${thread.ticketId}`);
    await expect(assigneeSelect(page)).toContainText('Unassigned');
    await assignToMeButton(page).click();

    await expect(assigneeSelect(page)).toContainText(SEEDED_AGENT_NAME);
    await expect(assigneeSelect(page)).not.toContainText('Unassigned');
    await expect(assignToMeButton(page)).toHaveCount(0);

    await page.reload();
    await expect(assigneeSelect(page)).toContainText(SEEDED_AGENT_NAME);
    await expect(assignToMeButton(page)).toHaveCount(0);

    await page.goto(`/tickets${qs({ assignee: 'me', q: thread.sender.email })}`);
    const row = ticketRow(page, thread);
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('cell').nth(6)).toHaveText(SEEDED_AGENT_NAME);

    await page.goto(`/tickets${qs({ assignee: 'unassigned', q: thread.sender.email })}`);
    await expect(page.getByText('No tickets match your filters.')).toBeVisible();
    await expect(ticketRow(page, thread)).toHaveCount(0);
  });

  test('admin assigns the seeded agent, then unassigns; the list follows', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'assign-pick');
    const row = ticketRow(page, thread);

    await page.goto(`/tickets/${thread.ticketId}`);
    await chooseAssignee(page, SEEDED_AGENT_NAME);
    await expect(assigneeSelect(page)).toContainText(SEEDED_AGENT_NAME);

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    await expect(row.getByRole('cell').nth(6)).toHaveText(SEEDED_AGENT_NAME);

    await page.goto(`/tickets/${thread.ticketId}`);
    await expect(assigneeSelect(page)).toContainText(SEEDED_AGENT_NAME);
    await chooseAssignee(page, 'Unassigned');
    await expect(assigneeSelect(page)).toContainText('Unassigned');

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    await expect(row.getByRole('cell').nth(6)).toHaveText('Unassigned');
  });

  test('admins are listed with an "Admin" hint', async ({ request, adminPage: page }) => {
    const thread = await createThread(request, 'assign-admin-hint');

    await page.goto(`/tickets/${thread.ticketId}`);
    // Accessible name e.g. "Admin· Admin" (name + hint span).
    await chooseAssignee(page, new RegExp(`^${SEEDED_ADMIN_NAME}\\s*· Admin$`));

    await expect(assigneeSelect(page)).toContainText(SEEDED_ADMIN_NAME);
    // Assigned to the signed-in admin now.
    await expect(assignToMeButton(page)).toHaveCount(0);
  });

  test('announces saving while the assignment is in flight', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'assign-saving');
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/tickets/${thread.ticketId}`, async (route) => {
      if (route.request().method() === 'PATCH') await released;
      await route.continue();
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    await assignToMeButton(page).click();

    const saving = page.getByRole('status').filter({ hasText: 'Saving assignee…' });
    await expect(saving).toBeAttached();
    await expect(assignToMeButton(page)).toBeDisabled();

    release();
    await expect(assigneeSelect(page)).toContainText(SEEDED_ADMIN_NAME);
    await expect(saving).toHaveCount(0);
  });

  test('a deleted assignee is shown as "(deleted)" and cannot be picked again', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'assign-deleted');
    const user = await createUser(adminRequest, 'assignee-later-deleted');
    await assign(adminRequest, thread.ticketId, user.id);
    await deleteUser(adminRequest, user.id);

    // The ticket keeps its assignee.
    expect((await fetchTicket(adminRequest, thread.ticketId)).assignee).toEqual({
      id: user.id,
      name: user.name,
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    const select = assigneeSelect(page);
    await expect(select).toContainText(`${user.name} (deleted)`);

    await expect(select).not.toHaveAttribute('data-disabled');
    await select.click();
    await expect(page.getByRole('option', { name: `${user.name} (deleted)` })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

test.describe('Ticket status, category and priority API', () => {
  test('PATCH with a status, category or priority body requires a session', async ({ request }) => {
    for (const data of [
      { status: 'resolved' },
      { category: 'refund_request' },
      { priority: 'high' },
    ]) {
      const res = await request.patch('/api/tickets/1', { data, headers: ORIGIN_HEADER });
      expect(res.status(), `PATCH ${JSON.stringify(data)}`).toBe(401);
    }
  });

  test('resolving sets resolvedAt, staying resolved or closing keeps it, reopening clears it', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'status-resolved-at');
    const before = await fetchTicket(adminRequest, thread.ticketId);
    expect(before).toMatchObject({ status: 'open', resolvedAt: null });

    const start = Date.now();
    const resolved = await updateTicket(adminRequest, thread.ticketId, { status: 'resolved' });
    expect(resolved).toEqual({
      ...before,
      status: 'resolved',
      resolvedAt: expect.stringMatching(ISO_DATE),
      updatedAt: expect.stringMatching(ISO_DATE),
    });
    const resolvedAt = resolved.resolvedAt ?? '';
    expect(Date.parse(resolvedAt)).toBeGreaterThanOrEqual(start);
    expect(Date.parse(resolvedAt)).toBeLessThanOrEqual(Date.now());
    expect(await fetchTicket(adminRequest, thread.ticketId)).toEqual(resolved);

    // Resolved again: the auto-close clock doesn't restart.
    const again = await updateTicket(adminRequest, thread.ticketId, { status: 'resolved' });
    expect(again).toMatchObject({ status: 'resolved', resolvedAt });

    const closed = await updateTicket(adminRequest, thread.ticketId, { status: 'closed' });
    expect(closed).toMatchObject({ status: 'closed', resolvedAt });

    const reopened = await updateTicket(adminRequest, thread.ticketId, { status: 'open' });
    expect(reopened).toMatchObject({ status: 'open', resolvedAt: null });
    expect(await fetchTicket(adminRequest, thread.ticketId)).toMatchObject({
      status: 'open',
      resolvedAt: null,
      // Status changes aren't message activity.
      lastMessageAt: before.lastMessageAt,
    });
  });

  test('closing a ticket that was never resolved leaves resolvedAt null', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'status-close-open');

    const closed = await updateTicket(adminRequest, thread.ticketId, { status: 'closed' });

    expect(closed).toMatchObject({ status: 'closed', resolvedAt: null });
  });

  test('a category change persists and touches nothing else', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'category-patch');
    const before = await fetchTicket(adminRequest, thread.ticketId);

    const updated = await updateTicket(adminRequest, thread.ticketId, {
      category: 'technical_question',
    });

    expect(updated).toEqual({
      ...before,
      category: 'technical_question',
      updatedAt: expect.stringMatching(ISO_DATE),
    });
    expect(await fetchTicket(adminRequest, thread.ticketId)).toEqual(updated);

    const changed = await updateTicket(adminRequest, thread.ticketId, {
      category: 'refund_request',
    });
    expect(changed.category).toBe('refund_request');
    expect((await fetchTicket(adminRequest, thread.ticketId)).category).toBe('refund_request');
  });

  test('a priority change persists and touches nothing else', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'priority-patch');
    const before = await fetchTicket(adminRequest, thread.ticketId);
    expect(before.priority).toBeNull();

    const updated = await updateTicket(adminRequest, thread.ticketId, { priority: 'high' });

    // Everything else, incl. lastMessageAt and resolvedAt, stays as it was.
    expect(updated).toEqual({
      ...before,
      priority: 'high',
      updatedAt: expect.stringMatching(ISO_DATE),
    });
    expect(await fetchTicket(adminRequest, thread.ticketId)).toEqual(updated);

    const lowered = await updateTicket(adminRequest, thread.ticketId, { priority: 'low' });
    expect(lowered.priority).toBe('low');
    expect((await fetchTicket(adminRequest, thread.ticketId)).priority).toBe('low');
  });

  test('a priority change on a resolved ticket keeps its resolvedAt', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'priority-resolved');
    const resolved = await updateTicket(adminRequest, thread.ticketId, { status: 'resolved' });

    const updated = await updateTicket(adminRequest, thread.ticketId, { priority: 'medium' });

    expect(updated).toMatchObject({
      status: 'resolved',
      priority: 'medium',
      resolvedAt: resolved.resolvedAt,
      lastMessageAt: resolved.lastMessageAt,
    });
  });

  test('one body can change assignee, status and category together', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'patch-combined');
    const agentId = await seededUserId(adminRequest, agent.email);

    const ticket = await updateTicket(adminRequest, thread.ticketId, {
      assigneeId: agentId,
      status: 'resolved',
      category: 'general_question',
    });

    expect(ticket).toMatchObject({
      assignee: { id: agentId, name: SEEDED_AGENT_NAME },
      status: 'resolved',
      category: 'general_question',
      resolvedAt: expect.stringMatching(ISO_DATE),
    });
    expect(await fetchTicket(adminRequest, thread.ticketId)).toEqual(ticket);
  });

  test('one body can change status, category and priority together', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'patch-combined-priority');

    const ticket = await updateTicket(adminRequest, thread.ticketId, {
      status: 'closed',
      category: 'technical_question',
      priority: 'medium',
    });

    expect(ticket).toMatchObject({
      status: 'closed',
      category: 'technical_question',
      priority: 'medium',
      // Closed without being resolved first.
      resolvedAt: null,
    });
    expect(await fetchTicket(adminRequest, thread.ticketId)).toEqual(ticket);
  });

  test('agents can change status and category', async ({ request, adminRequest, playwright }) => {
    const thread = await createThread(request, 'status-agent');
    const before = await fetchTicket(adminRequest, thread.ticketId);
    const agentRequest = await newAgentRequest(playwright);
    try {
      const resolved = await updateTicket(agentRequest, thread.ticketId, { status: 'resolved' });
      expect(resolved).toMatchObject({ status: 'resolved', resolvedAt: expect.any(String) });

      const categorised = await updateTicket(agentRequest, thread.ticketId, {
        category: 'refund_request',
      });
      expect(categorised).toMatchObject({ status: 'resolved', category: 'refund_request' });
    } finally {
      await agentRequest.dispose();
    }
    expect(await fetchTicket(adminRequest, thread.ticketId)).toMatchObject({
      status: 'resolved',
      category: 'refund_request',
      lastMessageAt: before.lastMessageAt,
    });
  });

  test('agents can change the priority', async ({ request, adminRequest, playwright }) => {
    const thread = await createThread(request, 'priority-agent');
    const before = await fetchTicket(adminRequest, thread.ticketId);
    const agentRequest = await newAgentRequest(playwright);
    try {
      const updated = await updateTicket(agentRequest, thread.ticketId, { priority: 'high' });
      expect(updated.priority).toBe('high');
    } finally {
      await agentRequest.dispose();
    }
    expect(await fetchTicket(adminRequest, thread.ticketId)).toMatchObject({
      priority: 'high',
      resolvedAt: null,
      lastMessageAt: before.lastMessageAt,
    });
  });

  test('returns 404 for an unknown ticket with a status, category or priority body', async ({
    adminRequest,
  }) => {
    for (const body of [
      { status: 'resolved' },
      { category: 'refund_request' },
      { priority: 'low' },
    ]) {
      const res = await patchTicket(adminRequest, 2147483647, body);
      expect(res.status(), `PATCH ${JSON.stringify(body)}`).toBe(404);
      expect(await res.json()).toEqual({ error: 'Ticket not found' });
    }
  });
});

test.describe('Ticket list filters by status, category and priority', () => {
  test('?status= follows a status change', async ({ request, adminRequest }) => {
    const thread = await createThread(request, 'filter-status');
    const q = thread.sender.email;

    expect(await listedIds(adminRequest, { status: 'open', q })).toEqual([thread.ticketId]);
    expect(await listedIds(adminRequest, { status: 'resolved', q })).toEqual([]);

    await updateTicket(adminRequest, thread.ticketId, { status: 'resolved' });

    expect(await listedIds(adminRequest, { status: 'resolved', q })).toEqual([thread.ticketId]);
    expect(await listedIds(adminRequest, { status: 'open', q })).toEqual([]);
    expect(await listedIds(adminRequest, { status: 'closed', q })).toEqual([]);
  });

  test('?category= matches a set category; "none" no longer does', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'filter-category');
    const q = thread.sender.email;

    expect(await listedIds(adminRequest, { category: 'none', q })).toEqual([thread.ticketId]);

    await updateTicket(adminRequest, thread.ticketId, { category: 'refund_request' });

    expect(await listedIds(adminRequest, { category: 'refund_request', q })).toEqual([
      thread.ticketId,
    ]);
    expect(await listedIds(adminRequest, { category: 'general_question', q })).toEqual([]);
    expect(await listedIds(adminRequest, { category: 'none', q })).toEqual([]);
    // AND-ed with the status filter.
    expect(
      await listedIds(adminRequest, { category: 'refund_request', status: 'open', q }),
    ).toEqual([thread.ticketId]);
    expect(
      await listedIds(adminRequest, { category: 'refund_request', status: 'closed', q }),
    ).toEqual([]);
  });

  test('?priority= matches a set priority; "none" no longer does', async ({
    request,
    adminRequest,
  }) => {
    const thread = await createThread(request, 'filter-priority');
    const q = thread.sender.email;

    expect(await listedIds(adminRequest, { priority: 'none', q })).toEqual([thread.ticketId]);
    expect(await listedIds(adminRequest, { priority: 'high', q })).toEqual([]);

    await updateTicket(adminRequest, thread.ticketId, { priority: 'high' });

    expect(await listedIds(adminRequest, { priority: 'high', q })).toEqual([thread.ticketId]);
    expect(await listedIds(adminRequest, { priority: 'low', q })).toEqual([]);
    expect(await listedIds(adminRequest, { priority: 'none', q })).toEqual([]);
  });

  test('the Status filter on /tickets finds a resolved ticket', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'filter-status-ui');
    await updateTicket(adminRequest, thread.ticketId, { status: 'resolved' });
    const q = thread.sender.email;
    const filters = page.getByRole('search', { name: 'Filter tickets' });
    const statusFilter = filters.getByRole('combobox', { name: 'Status' });

    await page.goto(`/tickets${qs({ q })}`);
    await expect(ticketRow(page, thread)).toHaveCount(1);

    await chooseOption(page, statusFilter, 'Resolved');
    await expectTicketsUrl(page, { q, status: 'resolved' });
    const row = ticketRow(page, thread);
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('cell').nth(3)).toHaveText('Resolved');

    await chooseOption(page, statusFilter, 'Open');
    await expectTicketsUrl(page, { q, status: 'open' });
    await expect(page.getByText('No tickets match your filters.')).toBeVisible();
    await expect(ticketRow(page, thread)).toHaveCount(0);
  });
});

test.describe('Ticket status, category and priority on the detail page', () => {
  test('agent resolves an open ticket, then reopens it', async ({ request, page }) => {
    const thread = await createThread(request, 'status-ui');

    await loginAs(page, agent);
    await page.goto(`/tickets/${thread.ticketId}`);
    await expect(statusSelect(page)).toContainText('Open');
    await expect(detailTerm(page, 'Resolved')).toHaveCount(0);

    await chooseOption(page, statusSelect(page), 'Resolved');
    await expect(statusSelect(page)).toContainText('Resolved');
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Resolved');
    await expect(detail(page, 'Resolved').locator('time')).toHaveAttribute('datetime', ISO_DATE);

    await page.reload();
    await expect(statusSelect(page)).toContainText('Resolved');
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Resolved');
    await expect(detail(page, 'Resolved').locator('time')).toHaveAttribute('datetime', ISO_DATE);

    await chooseOption(page, statusSelect(page), 'Open');
    await expect(statusSelect(page)).toContainText('Open');
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Open');
    await expect(detailTerm(page, 'Resolved')).toHaveCount(0);
  });

  test('closing a resolved ticket keeps its Resolved date', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'status-ui-close');
    const { resolvedAt } = await updateTicket(adminRequest, thread.ticketId, {
      status: 'resolved',
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    await chooseOption(page, statusSelect(page), 'Closed');

    await expect(statusBadge(page, thread.ticketId)).toHaveText('Closed');
    await expect(detail(page, 'Resolved').locator('time')).toHaveAttribute(
      'datetime',
      resolvedAt ?? '',
    );
  });

  test('agent sets the category from "Not set"; it persists after reload', async ({
    request,
    page,
  }) => {
    const thread = await createThread(request, 'category-ui');

    await loginAs(page, agent);
    await page.goto(`/tickets/${thread.ticketId}`);
    await expect(categorySelect(page)).toContainText('Not set');

    await chooseOption(page, categorySelect(page), 'Refund request');
    await expect(categorySelect(page)).toContainText('Refund request');
    await expect(categorySelect(page)).not.toContainText('Not set');

    await page.reload();
    await expect(categorySelect(page)).toContainText('Refund request');

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    await expect(ticketRow(page, thread).getByRole('cell').nth(5)).toHaveText('Refund request');
  });

  test('agent sets the priority from "Not set" to High; it persists after reload', async ({
    request,
    page,
  }) => {
    const thread = await createThread(request, 'priority-ui');

    await loginAs(page, agent);
    await page.goto(`/tickets/${thread.ticketId}`);
    await expect(prioritySelect(page)).toContainText('Not set');

    await chooseOption(page, prioritySelect(page), 'High');
    await expect(prioritySelect(page)).toContainText('High');
    await expect(prioritySelect(page)).not.toContainText('Not set');

    await page.reload();
    await expect(prioritySelect(page)).toContainText('High');

    await page.goto(`/tickets${qs({ q: thread.sender.email })}`);
    await expect(ticketRow(page, thread).getByRole('cell').nth(4)).toHaveText('High');
  });

  test('announces saving while the status change is in flight', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'status-saving');
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/tickets/${thread.ticketId}`, async (route) => {
      if (route.request().method() === 'PATCH') await released;
      await route.continue();
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    await chooseOption(page, statusSelect(page), 'Resolved');

    const saving = page.getByRole('status').filter({ hasText: 'Saving status…' });
    await expect(saving).toBeAttached();
    // The select keeps the server's value until the PATCH answers.
    await expect(statusSelect(page)).toContainText('Open');
    await expect(statusSelect(page)).toHaveAttribute('data-disabled');

    release();
    await expect(statusSelect(page)).toContainText('Resolved');
    await expect(saving).toHaveCount(0);
  });

  test('announces saving while the category change is in flight', async ({
    request,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'category-saving');
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/api/tickets/${thread.ticketId}`, async (route) => {
      if (route.request().method() === 'PATCH') await released;
      await route.continue();
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    await chooseOption(page, categorySelect(page), 'General question');

    const saving = page.getByRole('status').filter({ hasText: 'Saving category…' });
    await expect(saving).toBeAttached();

    release();
    await expect(categorySelect(page)).toContainText('General question');
    await expect(saving).toHaveCount(0);
  });

  test('a failed status change shows an error and keeps the old status', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'status-error');
    await page.route(`**/api/tickets/${thread.ticketId}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status: 500, json: { error: 'Server unavailable' } });
      } else {
        await route.continue();
      }
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    await chooseOption(page, statusSelect(page), 'Closed');

    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Could not change the status: Server unavailable' }),
    ).toBeVisible();
    await expect(statusSelect(page)).toContainText('Open');
    await expect(statusBadge(page, thread.ticketId)).toHaveText('Open');
    expect((await fetchTicket(adminRequest, thread.ticketId)).status).toBe('open');
  });

  test('a failed priority change shows an error and keeps "Not set"', async ({
    request,
    adminRequest,
    adminPage: page,
  }) => {
    const thread = await createThread(request, 'priority-error');
    await page.route(`**/api/tickets/${thread.ticketId}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status: 500, json: { error: 'Server unavailable' } });
      } else {
        await route.continue();
      }
    });

    await page.goto(`/tickets/${thread.ticketId}`);
    await chooseOption(page, prioritySelect(page), 'Low');

    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Could not change the priority: Server unavailable' }),
    ).toBeVisible();
    await expect(prioritySelect(page)).toContainText('Not set');
    expect((await fetchTicket(adminRequest, thread.ticketId)).priority).toBeNull();
  });
});
