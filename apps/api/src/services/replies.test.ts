import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createReplySchema } from '@ticket/shared';
import { HttpError } from '../errors.js';

const { findUnique, lockStatus, messageCreate, ticketUpdate, sendEmail, getTicket } = vi.hoisted(
  () => ({
    findUnique: vi.fn(),
    /** `tx.$queryRaw` — the `SELECT status … FOR UPDATE` when resolving. */
    lockStatus: vi.fn(),
    messageCreate: vi.fn(),
    ticketUpdate: vi.fn(),
    sendEmail: vi.fn(),
    getTicket: vi.fn(),
  }),
);
vi.mock('../env.js', () => ({ env: { SUPPORT_EMAIL: 'support@help.example.edu' } }));
vi.mock('../email/send-email.js', () => ({ sendEmail }));
vi.mock('../db/prisma.js', () => {
  const tx = {
    $queryRaw: lockStatus,
    message: { create: messageCreate },
    ticket: { update: ticketUpdate },
  };
  return {
    prisma: {
      ticket: { findUnique },
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});
vi.mock('./tickets.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./tickets.js')>()),
  getTicket,
}));

const { sendReply } = await import('./replies.js');

const AUTHOR = { name: 'Ada Agent' };
const reply = (input: Record<string, unknown>) => createReplySchema.parse(input);

const ticketRow = (overrides: Record<string, unknown> = {}) => ({
  subject: 'Cannot log in',
  status: 'open',
  studentEmail: 'sam@student.example.edu',
  studentName: 'Sam Student',
  messages: [{ emailMessageId: 'first@mail.example' }, { emailMessageId: 'second@mail.example' }],
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  sendEmail.mockResolvedValue({ providerMessageId: 'pm-123' });
  getTicket.mockResolvedValue({ id: 7 });
});

describe('sendReply', () => {
  it('404s for an unknown ticket without sending', async () => {
    findUnique.mockResolvedValue(null);
    await expect(sendReply(7, reply({ body: 'Hi' }), AUTHOR)).rejects.toMatchObject(
      new HttpError(404, 'Ticket not found'),
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('409s for a closed ticket without sending', async () => {
    findUnique.mockResolvedValue(ticketRow({ status: 'closed' }));
    await expect(sendReply(7, reply({ body: 'Hi' }), AUTHOR)).rejects.toMatchObject({
      status: 409,
      message: 'Ticket is closed',
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('emails the student with threading headers, then stores the outbound message', async () => {
    findUnique.mockResolvedValue(ticketRow());

    await expect(sendReply(7, reply({ body: '  Try resetting it.  ' }), AUTHOR)).resolves.toEqual({
      id: 7,
    });

    const email = sendEmail.mock.calls[0]?.[0];
    expect(email).toMatchObject({
      from: '"Ada Agent" <support@help.example.edu>',
      to: '"Sam Student" <sam@student.example.edu>',
      subject: 'Re: Cannot log in [#7]',
      textBody: 'Try resetting it.',
    });
    expect(email.headers['In-Reply-To']).toBe('<second@mail.example>');
    expect(email.headers.References).toBe('<first@mail.example> <second@mail.example>');
    expect(email.headers['Message-ID']).toMatch(/^<[0-9a-f-]{36}@help\.example\.edu>$/);

    const message = messageCreate.mock.calls[0]?.[0].data;
    expect(message).toMatchObject({
      ticketId: 7,
      direction: 'outbound',
      fromName: 'Ada Agent',
      fromEmail: 'support@help.example.edu',
      body: 'Try resetting it.',
      providerMessageId: 'pm-123',
    });
    // Stored without the angle brackets, so the student's In-Reply-To matches it.
    expect(`<${message.emailMessageId}>`).toBe(email.headers['Message-ID']);

    const update = ticketUpdate.mock.calls[0]?.[0];
    expect(update.where).toEqual({ id: 7 });
    expect(update.data.lastMessageAt).toBeInstanceOf(Date);
    expect(update.data).not.toHaveProperty('status');
    expect(lockStatus).not.toHaveBeenCalled();
  });

  it('stores nothing when the email fails', async () => {
    findUnique.mockResolvedValue(ticketRow());
    sendEmail.mockRejectedValue(new HttpError(502, 'Could not send the email'));

    await expect(sendReply(7, reply({ body: 'Hi' }), AUTHOR)).rejects.toMatchObject({
      status: 502,
    });
    expect(messageCreate).not.toHaveBeenCalled();
    expect(ticketUpdate).not.toHaveBeenCalled();
  });

  it('sends without threading headers when no message has a Message-ID', async () => {
    findUnique.mockResolvedValue(ticketRow({ messages: [] }));
    await sendReply(7, reply({ body: 'Hi' }), AUTHOR);
    expect(Object.keys(sendEmail.mock.calls[0]?.[0].headers)).toEqual(['Message-ID']);
  });

  it('resolves the ticket and starts the auto-close clock', async () => {
    findUnique.mockResolvedValue(ticketRow());
    lockStatus.mockResolvedValue([{ status: 'open' }]);

    await sendReply(7, reply({ body: 'Fixed.', resolve: true }), AUTHOR);

    const data = ticketUpdate.mock.calls[0]?.[0].data;
    expect(data.status).toBe('resolved');
    expect(data.resolvedAt).toBeInstanceOf(Date);
  });

  it('keeps resolvedAt when the ticket is already resolved', async () => {
    findUnique.mockResolvedValue(ticketRow({ status: 'resolved' }));
    lockStatus.mockResolvedValue([{ status: 'resolved' }]);

    await sendReply(7, reply({ body: 'Still fixed.', resolve: true }), AUTHOR);

    const data = ticketUpdate.mock.calls[0]?.[0].data;
    expect(data.status).toBe('resolved');
    expect(data).not.toHaveProperty('resolvedAt');
  });

  it('marks the ticket resolved by AI only when asked', async () => {
    findUnique.mockResolvedValue(ticketRow());
    lockStatus.mockResolvedValue([{ status: 'open' }]);

    await sendReply(7, reply({ body: 'Answer', resolve: true }), AUTHOR);
    expect(ticketUpdate.mock.lastCall?.[0].data).not.toHaveProperty('aiResolution');

    await sendReply(7, reply({ body: 'Answer', resolve: true }), AUTHOR, { aiResolved: true });
    expect(ticketUpdate.mock.lastCall?.[0].data).toMatchObject({
      status: 'resolved',
      aiResolution: 'resolved',
    });
  });
});

describe('createReplySchema', () => {
  it('trims the body and defaults to not resolving', () => {
    expect(createReplySchema.parse({ body: '  Hi  ' })).toEqual({ body: 'Hi' });
    expect(createReplySchema.parse({ body: 'Hi', resolve: true })).toEqual({
      body: 'Hi',
      resolve: true,
    });
  });

  it('accepts a body of exactly 20 000 characters', () => {
    expect(createReplySchema.safeParse({ body: 'x'.repeat(20_000) }).success).toBe(true);
  });

  it.each([
    ['an empty object', {}],
    ['an empty body', { body: '' }],
    ['a whitespace-only body', { body: '   \n\t ' }],
    ['a non-string body', { body: 42 }],
    ['an oversized body', { body: 'x'.repeat(20_001) }],
    ['an unknown key', { body: 'Hi', status: 'closed' }],
    ['a string resolve', { body: 'Hi', resolve: 'true' }],
    ['a numeric resolve', { body: 'Hi', resolve: 1 }],
  ])('rejects %s', (_name, input) => {
    expect(createReplySchema.safeParse(input).success).toBe(false);
  });
});
