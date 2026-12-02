import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createUserSchema, Role, updateUserSchema } from '@ticket/shared';

// Better Auth's internals and the Prisma client are stubbed: the service only orchestrates them.
const { ctx, sessionDeleteMany, userUpdate, ticketUpdateMany, transaction } = vi.hoisted(() => ({
  ctx: {
    password: { hash: vi.fn() },
    internalAdapter: {
      createUser: vi.fn(),
      linkAccount: vi.fn(),
      deleteUser: vi.fn(),
      findUserByEmail: vi.fn(),
      updateUser: vi.fn(),
      updatePassword: vi.fn(),
      deleteUserSessions: vi.fn(),
    },
  },
  sessionDeleteMany: vi.fn(),
  userUpdate: vi.fn(),
  ticketUpdateMany: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('../auth.js', () => ({ auth: { $context: Promise.resolve(ctx) } }));
vi.mock('../db/prisma.js', () => ({
  prisma: {
    session: { deleteMany: sessionDeleteMany },
    user: { update: userUpdate },
    ticket: { updateMany: ticketUpdateMany },
    $transaction: transaction,
  },
}));

const {
  createCredentialUser,
  softDeleteUser,
  updateCredentialUser,
  upsertAiAgent,
  userEmailExists,
} = await import('./users.js');

const adapter = ctx.internalAdapter;
const USER = { id: 'u-1', name: 'Ada Agent', email: 'ada@example.com' };

beforeEach(() => {
  vi.resetAllMocks();
  ctx.password.hash.mockResolvedValue('hashed-secret');
  adapter.createUser.mockResolvedValue(USER);
  adapter.updateUser.mockResolvedValue(USER);
});

describe('createCredentialUser', () => {
  const input = {
    name: 'Ada Agent',
    email: 'Ada@Example.COM',
    password: 'secret123',
    role: Role.Agent,
  };

  it('creates the user with a lowercased email and links a hashed credential account', async () => {
    expect(await createCredentialUser(input)).toBe(USER);

    expect(ctx.password.hash).toHaveBeenCalledWith('secret123');
    expect(adapter.createUser).toHaveBeenCalledWith(
      { email: 'ada@example.com', name: 'Ada Agent', emailVerified: true, role: Role.Agent },
      { method: 'admin' },
    );
    expect(adapter.linkAccount).toHaveBeenCalledWith({
      providerId: 'credential',
      accountId: 'u-1',
      userId: 'u-1',
      password: 'hashed-secret',
    });
    expect(adapter.deleteUser).not.toHaveBeenCalled();
  });

  it('creates nothing when hashing fails', async () => {
    ctx.password.hash.mockRejectedValueOnce(new Error('hash failed'));

    await expect(createCredentialUser(input)).rejects.toThrow('hash failed');
    expect(adapter.createUser).not.toHaveBeenCalled();
  });

  it('rolls the user back when linking the account fails', async () => {
    adapter.linkAccount.mockRejectedValueOnce(new Error('link failed'));

    await expect(createCredentialUser(input)).rejects.toThrow('link failed');
    expect(adapter.deleteUser).toHaveBeenCalledWith('u-1');
  });
});

describe('userEmailExists', () => {
  it('looks the email up lowercased', async () => {
    adapter.findUserByEmail.mockResolvedValueOnce({ user: USER });
    expect(await userEmailExists('ADA@example.com')).toBe(true);
    expect(adapter.findUserByEmail).toHaveBeenCalledWith('ada@example.com');

    adapter.findUserByEmail.mockResolvedValueOnce(null);
    expect(await userEmailExists('nobody@example.com')).toBe(false);
  });
});

describe('updateCredentialUser', () => {
  const changes = { name: 'Ada A.', email: 'ADA@example.com', role: Role.Admin };

  it('updates profile and role with a lowercased email, keeping password and sessions', async () => {
    expect(await updateCredentialUser('u-1', changes)).toBe(USER);

    expect(adapter.updateUser).toHaveBeenCalledWith('u-1', {
      name: 'Ada A.',
      email: 'ada@example.com',
      role: Role.Admin,
    });
    expect(ctx.password.hash).not.toHaveBeenCalled();
    expect(adapter.updatePassword).not.toHaveBeenCalled();
    expect(adapter.deleteUserSessions).not.toHaveBeenCalled();
    expect(sessionDeleteMany).not.toHaveBeenCalled();
  });

  it('a new password is hashed, stored and signs the user out everywhere', async () => {
    await updateCredentialUser('u-1', { ...changes, password: 'new-secret1' });

    expect(ctx.password.hash).toHaveBeenCalledWith('new-secret1');
    expect(adapter.updatePassword).toHaveBeenCalledWith('u-1', 'hashed-secret');
    expect(adapter.deleteUserSessions).toHaveBeenCalledWith('u-1');
    expect(sessionDeleteMany).not.toHaveBeenCalled();
  });

  it('with keepSessionId, a new password revokes only the other sessions', async () => {
    await updateCredentialUser(
      'u-1',
      { ...changes, password: 'new-secret1' },
      { keepSessionId: 's-current' },
    );

    expect(sessionDeleteMany).toHaveBeenCalledWith({
      where: { userId: 'u-1', NOT: { id: 's-current' } },
    });
    expect(adapter.deleteUserSessions).not.toHaveBeenCalled();
  });

  it('changes nothing when hashing the new password fails', async () => {
    ctx.password.hash.mockRejectedValueOnce(new Error('hash failed'));

    await expect(
      updateCredentialUser('u-1', { ...changes, password: 'new-secret1' }),
    ).rejects.toThrow('hash failed');
    expect(adapter.updateUser).not.toHaveBeenCalled();
  });
});

describe('softDeleteUser', () => {
  // The array form of $transaction receives the (lazy) queries; the stubs return markers so
  // the test can check both writes went into the same transaction.
  beforeEach(() => {
    userUpdate.mockReturnValue('user-update');
    ticketUpdateMany.mockReturnValue('ticket-update-many');
    transaction.mockResolvedValue([USER, { count: 2 }]);
  });

  it('sets deletedAt and unassigns their tickets in one transaction', async () => {
    await expect(softDeleteUser('u-1')).resolves.toBe(2);

    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { deletedAt: expect.any(Date) },
    });
    expect(ticketUpdateMany).toHaveBeenCalledWith({
      where: { assigneeId: 'u-1' },
      data: { assigneeId: null },
    });
    expect(transaction).toHaveBeenCalledWith(['user-update', 'ticket-update-many']);
  });

  it('revokes every session after the transaction', async () => {
    await softDeleteUser('u-1');

    expect(adapter.deleteUserSessions).toHaveBeenCalledWith('u-1');
    expect(transaction.mock.invocationCallOrder[0]).toBeLessThan(
      adapter.deleteUserSessions.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('revokes no sessions when the transaction fails', async () => {
    transaction.mockRejectedValue(new Error('db down'));

    await expect(softDeleteUser('u-1')).rejects.toThrow('db down');
    expect(adapter.deleteUserSessions).not.toHaveBeenCalled();
  });
});

/** The field paths a schema reports for `input`. */
const issuePaths = (schema: typeof createUserSchema | typeof updateUserSchema, input: unknown) => {
  const result = schema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('createUserSchema', () => {
  it('trims the name', () => {
    expect(
      createUserSchema.parse({ name: '  Ada  ', email: 'ada@example.com', password: 'secret123' })
        .name,
    ).toBe('Ada');
  });

  it('reports every invalid field', () => {
    expect(
      issuePaths(createUserSchema, { name: '  ab  ', email: 'nope', password: 'short' }),
    ).toEqual(['name', 'email', 'password']);
    expect(issuePaths(createUserSchema, {})).toEqual(['name', 'email', 'password']);
  });

  it('caps the name at 100 and the password at 128 characters', () => {
    expect(
      issuePaths(createUserSchema, {
        name: 'n'.repeat(101),
        email: 'ada@example.com',
        password: 'p'.repeat(129),
      }),
    ).toEqual(['name', 'password']);
  });
});

describe('updateUserSchema', () => {
  const valid = { name: 'Ada', email: 'ada@example.com', role: 'agent' };

  it('accepts an omitted or blank password (keep the current one)', () => {
    expect(updateUserSchema.parse(valid)).toEqual(valid);
    expect(updateUserSchema.parse({ ...valid, password: '' }).password).toBe('');
  });

  it('accepts a new password of at least 8 characters', () => {
    expect(updateUserSchema.parse({ ...valid, password: 'secret123' }).password).toBe('secret123');
  });

  it('reports every invalid field, including an unknown role', () => {
    expect(
      issuePaths(updateUserSchema, { name: 'ab', email: 'nope', role: 'owner', password: 'short' }),
    ).toEqual(['name', 'email', 'role', 'password']);
  });
});

describe('upsertAiAgent', () => {
  const AI_EMAIL = 'ai-agent@ticket-system.invalid';

  it('creates the AI agent without a credential account, so it can never sign in', async () => {
    adapter.findUserByEmail.mockResolvedValue(null);

    await expect(upsertAiAgent()).resolves.toBe(true);

    expect(adapter.createUser).toHaveBeenCalledWith(
      { email: AI_EMAIL, name: 'AI', emailVerified: true, role: Role.Agent },
      { method: 'admin' },
    );
    expect(adapter.linkAccount).not.toHaveBeenCalled();
    expect(ctx.password.hash).not.toHaveBeenCalled();
  });

  it('re-applies the name and role of an existing AI agent', async () => {
    adapter.findUserByEmail.mockResolvedValue({ user: { id: 'u-ai' } });

    await expect(upsertAiAgent()).resolves.toBe(false);

    expect(adapter.createUser).not.toHaveBeenCalled();
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'u-ai' },
      data: { name: 'AI', role: Role.Agent },
    });
  });
});
