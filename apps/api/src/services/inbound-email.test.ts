import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postmarkInboundSchema } from '../email/postmark-inbound.js';

// `ingestInboundEmail` "queries" through these stubs (the Prisma client needs DATABASE_URL).
const { messageFindUnique, messageFindFirst, ticketFindFirst, ticketUpdate, ticketCreate } =
  vi.hoisted(() => ({
    /** By `providerMessageId` first, then by `emailMessageId`. */
    messageFindUnique: vi.fn(),
    /** Thread lookup by In-Reply-To / References. */
    messageFindFirst: vi.fn(),
    /** Thread lookup by the `[#id]` subject token. */
    ticketFindFirst: vi.fn(),
    ticketUpdate: vi.fn(),
    ticketCreate: vi.fn(),
  }));
vi.mock('../db/prisma.js', () => ({
  prisma: {
    message: { findUnique: messageFindUnique, findFirst: messageFindFirst },
    ticket: { findFirst: ticketFindFirst, update: ticketUpdate, create: ticketCreate },
  },
}));

const { autoResolveEnabled } = vi.hoisted(() => ({ autoResolveEnabled: vi.fn(() => false) }));
vi.mock('../ai/knowledge-base.js', () => ({ isAutoResolveEnabled: autoResolveEnabled }));
const getAiAgentId = vi.hoisted(() => vi.fn());
vi.mock('./ai-agent.js', () => ({ getAiAgentId }));

const { ingestInboundEmail } = await import('./inbound-email.js');

const STUDENT = 'sam@student.example.edu';
const NEW_TICKET_ID = 101;

type Header = { Name: string; Value: string };

/** A parsed Postmark payload (defaults: a new email from the student). */
function email(overrides: Record<string, unknown> = {}, headers: Header[] = []) {
  return postmarkInboundSchema.parse({
    MessageID: 'pm-1',
    FromFull: { Email: 'Sam@Student.Example.edu', Name: 'Sam Student' },
    Subject: 'Cannot log in',
    Date: new Date().toUTCString(),
    TextBody: 'Hello, I cannot log in.',
    Headers: [{ Name: 'Message-ID', Value: '<new@mail.example>' }, ...headers],
    ...overrides,
  });
}

const inReplyTo = (id: string) => ({ Name: 'In-Reply-To', Value: `<${id}>` });

/** The `messages.create` payload of the ticket create or update. */
const storedMessage = (mock: typeof ticketCreate) =>
  mock.mock.lastCall?.[0].data.messages.create as Record<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();
  messageFindUnique.mockResolvedValue(null);
  messageFindFirst.mockResolvedValue(null);
  ticketFindFirst.mockResolvedValue(null);
  ticketCreate.mockResolvedValue({ id: NEW_TICKET_ID });
  ticketUpdate.mockResolvedValue({});
});

describe('ingestInboundEmail: new emails', () => {
  it('creates a ticket with the lowercased sender, cleaned subject and the message', async () => {
    const result = await ingestInboundEmail(email({ Subject: 'Fwd: Cannot log in [#999]' }));

    expect(result).toEqual({ result: 'created', ticketId: NEW_TICKET_ID });
    expect(ticketUpdate).not.toHaveBeenCalled();
    const data = ticketCreate.mock.lastCall?.[0].data;
    expect(data).toMatchObject({
      subject: 'Cannot log in',
      studentEmail: STUDENT,
      studentName: 'Sam Student',
      lastMessageAt: expect.any(Date),
    });
    expect(storedMessage(ticketCreate)).toMatchObject({
      direction: 'inbound',
      fromEmail: STUDENT,
      fromName: 'Sam Student',
      body: 'Hello, I cannot log in.',
      textBody: 'Hello, I cannot log in.',
      providerMessageId: 'pm-1',
      emailMessageId: 'new@mail.example',
      sentAt: expect.any(Date),
    });
  });

  it('marks a new ticket pending AI auto-resolution only when it is enabled', async () => {
    await ingestInboundEmail(email());
    expect(ticketCreate.mock.lastCall?.[0].data.aiResolution).toBeNull();

    expect(ticketCreate.mock.lastCall?.[0].data).not.toHaveProperty('assigneeId');

    autoResolveEnabled.mockReturnValue(true);
    getAiAgentId.mockResolvedValue('u-ai');
    await ingestInboundEmail(email({ MessageID: 'pm-2' }));
    expect(ticketCreate.mock.lastCall?.[0].data).toMatchObject({
      aiResolution: 'pending',
      assigneeId: 'u-ai',
    });
  });

  it('leaves a pending ticket unassigned when the AI agent does not exist', async () => {
    autoResolveEnabled.mockReturnValue(true);
    getAiAgentId.mockResolvedValue(null);

    await ingestInboundEmail(email());

    expect(ticketCreate.mock.lastCall?.[0].data).toMatchObject({
      aiResolution: 'pending',
      assigneeId: null,
    });
  });

  it('uses the email address as the name when Name is blank', async () => {
    await ingestInboundEmail(email({ FromFull: { Email: STUDENT, Name: '   ' } }));

    expect(ticketCreate.mock.lastCall?.[0].data.studentName).toBe(STUDENT);
    expect(storedMessage(ticketCreate).fromName).toBe(STUDENT);
  });

  it('does not look up a thread for an email without references or a token', async () => {
    await ingestInboundEmail(email());

    expect(messageFindFirst).not.toHaveBeenCalled();
    expect(ticketFindFirst).not.toHaveBeenCalled();
  });
});

describe('ingestInboundEmail: auto-replies and duplicates', () => {
  it('ignores an auto-reply without touching the database', async () => {
    const result = await ingestInboundEmail(
      email({}, [{ Name: 'Auto-Submitted', Value: 'auto-replied' }]),
    );

    expect(result).toEqual({ result: 'ignored', reason: 'auto-reply' });
    expect(messageFindUnique).not.toHaveBeenCalled();
    expect(ticketCreate).not.toHaveBeenCalled();
  });

  it('reports a redelivered Postmark MessageID as a duplicate and writes nothing', async () => {
    messageFindUnique.mockResolvedValueOnce({ ticketId: 7 });

    expect(await ingestInboundEmail(email())).toEqual({ result: 'duplicate', ticketId: 7 });
    expect(messageFindUnique).toHaveBeenCalledTimes(1);
    expect(messageFindUnique.mock.lastCall?.[0].where).toEqual({ providerMessageId: 'pm-1' });
    expect(ticketCreate).not.toHaveBeenCalled();
    expect(ticketUpdate).not.toHaveBeenCalled();
  });

  it('reports a known RFC Message-ID from the same sender as a duplicate', async () => {
    messageFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ticketId: 7, fromEmail: STUDENT });

    expect(await ingestInboundEmail(email())).toEqual({ result: 'duplicate', ticketId: 7 });
    expect(messageFindUnique.mock.lastCall?.[0].where).toEqual({
      emailMessageId: 'new@mail.example',
    });
    expect(ticketCreate).not.toHaveBeenCalled();
  });

  it('stores an email reusing another sender’s Message-ID, without the id', async () => {
    messageFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ticketId: 7, fromEmail: 'someone@else.example' });

    expect(await ingestInboundEmail(email())).toEqual({
      result: 'created',
      ticketId: NEW_TICKET_ID,
    });
    expect(storedMessage(ticketCreate).emailMessageId).toBeNull();
  });

  it('skips the Message-ID lookup for an id too long to index and stores none', async () => {
    const longId = `${'x'.repeat(260)}@mail.example`;
    await ingestInboundEmail(email({ Headers: [{ Name: 'Message-ID', Value: `<${longId}>` }] }));

    expect(messageFindUnique).toHaveBeenCalledTimes(1); // only the Postmark MessageID
    expect(storedMessage(ticketCreate).emailMessageId).toBeNull();
  });

  it('reports a concurrent delivery (unique violation) as a duplicate', async () => {
    ticketCreate.mockRejectedValueOnce(Object.assign(new Error('Unique'), { code: 'P2002' }));

    expect(await ingestInboundEmail(email())).toEqual({ result: 'duplicate', ticketId: null });
  });

  it('rethrows other database errors', async () => {
    ticketCreate.mockRejectedValueOnce(new Error('connection lost'));

    await expect(ingestInboundEmail(email())).rejects.toThrow('connection lost');
  });
});

describe('ingestInboundEmail: threading', () => {
  it('appends a reply referenced by In-Reply-To / References, only from the student', async () => {
    messageFindFirst.mockResolvedValueOnce({ ticket: { id: 7, status: 'open' } });

    const result = await ingestInboundEmail(
      email({ Subject: 'Re: Cannot log in' }, [
        inReplyTo('parent@mail.example'),
        { Name: 'References', Value: '<root@mail.example> <parent@mail.example>' },
      ]),
    );

    expect(result).toEqual({ result: 'appended', ticketId: 7 });
    expect(messageFindFirst.mock.lastCall?.[0].where).toEqual({
      emailMessageId: { in: ['parent@mail.example', 'root@mail.example'] },
      ticket: { studentEmail: STUDENT },
    });
    expect(ticketCreate).not.toHaveBeenCalled();
  });

  it('threads by References alone', async () => {
    messageFindFirst.mockResolvedValueOnce({ ticket: { id: 7, status: 'open' } });

    const result = await ingestInboundEmail(
      email({}, [{ Name: 'References', Value: '<root@mail.example>' }]),
    );

    expect(result).toEqual({ result: 'appended', ticketId: 7 });
  });

  it('falls back to the [#id] subject token, only for the student’s own ticket', async () => {
    ticketFindFirst.mockResolvedValueOnce({ id: 42, status: 'open' });

    const result = await ingestInboundEmail(email({ Subject: 'Re: Cannot log in [#42]' }));

    expect(result).toEqual({ result: 'appended', ticketId: 42 });
    expect(ticketFindFirst.mock.lastCall?.[0].where).toEqual({ id: 42, studentEmail: STUDENT });
  });

  it('tries the token when the referenced message belongs to no ticket of the sender', async () => {
    ticketFindFirst.mockResolvedValueOnce({ id: 42, status: 'open' });

    const result = await ingestInboundEmail(
      email({ Subject: 'Re: [#42]' }, [inReplyTo('unknown@mail.example')]),
    );

    expect(messageFindFirst).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ result: 'appended', ticketId: 42 });
  });

  it('creates a new ticket when no ticket of the sender matches', async () => {
    const result = await ingestInboundEmail(
      email({ Subject: 'Re: question [#42]' }, [inReplyTo('parent@mail.example')]),
    );

    expect(result).toEqual({ result: 'created', ticketId: NEW_TICKET_ID });
    expect(ticketUpdate).not.toHaveBeenCalled();
  });

  it('starts a new ticket for a reply to a closed ticket', async () => {
    messageFindFirst.mockResolvedValueOnce({ ticket: { id: 7, status: 'closed' } });

    const result = await ingestInboundEmail(email({}, [inReplyTo('parent@mail.example')]));

    expect(result).toEqual({ result: 'created', ticketId: NEW_TICKET_ID });
    expect(ticketUpdate).not.toHaveBeenCalled();
  });

  it.each(['open', 'resolved'])(
    'appends to a %s ticket without changing its status or resolvedAt',
    async (status) => {
      messageFindFirst.mockResolvedValueOnce({ ticket: { id: 7, status } });

      await ingestInboundEmail(email({}, [inReplyTo('parent@mail.example')]));

      const args = ticketUpdate.mock.lastCall?.[0];
      expect(args.where).toEqual({ id: 7 });
      expect(Object.keys(args.data).sort()).toEqual(['lastMessageAt', 'messages']);
      expect(args.data.lastMessageAt).toBeInstanceOf(Date);
    },
  );

  it('reopens a ticket the AI resolved and hands it to humans', async () => {
    getAiAgentId.mockResolvedValue('u-ai');
    messageFindFirst.mockResolvedValueOnce({
      ticket: { id: 7, status: 'resolved', aiResolution: 'resolved', assigneeId: 'u-ai' },
    });

    const result = await ingestInboundEmail(email({}, [inReplyTo('parent@mail.example')]));

    expect(result).toEqual({ result: 'appended', ticketId: 7 });
    expect(ticketUpdate.mock.lastCall?.[0].data).toMatchObject({
      status: 'open',
      resolvedAt: null,
      aiResolution: 'escalated',
      assigneeId: null,
    });
  });

  it('keeps a human assignee when reopening a ticket the AI resolved', async () => {
    getAiAgentId.mockResolvedValue('u-ai');
    messageFindFirst.mockResolvedValueOnce({
      ticket: { id: 7, status: 'resolved', aiResolution: 'resolved', assigneeId: 'u-human' },
    });

    await ingestInboundEmail(email({}, [inReplyTo('parent@mail.example')]));

    const data = ticketUpdate.mock.lastCall?.[0].data;
    expect(data).toMatchObject({ status: 'open', aiResolution: 'escalated' });
    expect(data).not.toHaveProperty('assigneeId');
  });

  it('stores Postmark’s StrippedTextReply as the body of a reply', async () => {
    messageFindFirst.mockResolvedValueOnce({ ticket: { id: 7, status: 'open' } });

    await ingestInboundEmail(
      email(
        {
          TextBody: 'Thanks!\n\nOn Mon, Support wrote:\n> old',
          StrippedTextReply: 'Thanks!',
        },
        [inReplyTo('parent@mail.example')],
      ),
    );

    expect(storedMessage(ticketUpdate)).toMatchObject({
      body: 'Thanks!',
      textBody: 'Thanks!\n\nOn Mon, Support wrote:\n> old',
    });
  });

  it('treats a "Re:" subject as a reply and strips the quoted history itself', async () => {
    await ingestInboundEmail(
      email({ Subject: 'Re: Cannot log in', TextBody: 'Still broken.\n> old text' }),
    );

    expect(storedMessage(ticketCreate).body).toBe('Still broken.');
  });
});
