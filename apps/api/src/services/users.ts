import { Role } from '@ticket/shared';
import { auth } from '../auth.js';
import { prisma } from '../db/prisma.js';
import { AI_AGENT_EMAIL, AI_AGENT_NAME } from './ai-agent.js';

export interface NewCredentialUser {
  name: string;
  email: string;
  password: string;
  role: Role;
}

/**
 * Creates a user with an email/password (credential) account. Sign-up is
 * disabled, so this goes through Better Auth's internals; the password is
 * hashed exactly as sign-in expects. The caller checks for duplicate emails.
 */
export async function createCredentialUser({ name, email, password, role }: NewCredentialUser) {
  const ctx = await auth.$context;
  // Hash first so a hashing failure can't leave a user behind.
  const hash = await ctx.password.hash(password);

  const user = await ctx.internalAdapter.createUser(
    { email: email.toLowerCase(), name, emailVerified: true, role },
    { method: 'admin' },
  );

  try {
    await ctx.internalAdapter.linkAccount({
      providerId: 'credential',
      accountId: user.id,
      userId: user.id,
      password: hash,
    });
  } catch (err) {
    // A user without a credential account could never sign in: roll it back.
    await ctx.internalAdapter.deleteUser(user.id);
    throw err;
  }

  return user;
}

/**
 * Creates the "AI" agent (`services/ai-agent.ts`) if missing — no credential account, so it can
 * never sign in — or re-applies its name and role. Returns whether it was created.
 */
export async function upsertAiAgent(): Promise<boolean> {
  const ctx = await auth.$context;
  const existing = await ctx.internalAdapter.findUserByEmail(AI_AGENT_EMAIL);
  if (existing) {
    await prisma.user.update({
      where: { id: existing.user.id },
      data: { name: AI_AGENT_NAME, role: Role.Agent },
    });
    return false;
  }
  await ctx.internalAdapter.createUser(
    { email: AI_AGENT_EMAIL, name: AI_AGENT_NAME, emailVerified: true, role: Role.Agent },
    { method: 'admin' },
  );
  return true;
}

/** Whether a user with this email already exists (emails are stored lowercased). */
export async function userEmailExists(email: string) {
  const ctx = await auth.$context;
  return (await ctx.internalAdapter.findUserByEmail(email.toLowerCase())) !== null;
}

export interface CredentialUserChanges {
  name: string;
  email: string;
  role: Role;
  /** New password; omit to keep the current one. */
  password?: string;
}

/**
 * Updates a user's profile and role and, if given, their password. A new
 * password signs the user out everywhere, except for `keepSessionId` (an admin
 * changing their own password stays signed in on the current device).
 */
export async function updateCredentialUser(
  id: string,
  { name, email, role, password }: CredentialUserChanges,
  { keepSessionId }: { keepSessionId?: string } = {},
) {
  const ctx = await auth.$context;
  // Hash first so a hashing failure can't leave a half-applied update.
  const hash = password ? await ctx.password.hash(password) : undefined;

  const user = await ctx.internalAdapter.updateUser(id, {
    name,
    email: email.toLowerCase(),
    role,
  });

  if (hash) {
    await ctx.internalAdapter.updatePassword(id, hash);
    if (keepSessionId) {
      await prisma.session.deleteMany({ where: { userId: id, NOT: { id: keepSessionId } } });
    } else {
      await ctx.internalAdapter.deleteUserSessions(id);
    }
  }

  return user;
}

/**
 * Soft-deletes a user: the row is kept with `deletedAt` set, every ticket
 * assigned to them becomes unassigned (same transaction), and every session is
 * revoked. Sign-in is then refused by the session hook in auth.ts.
 * Returns how many tickets were unassigned.
 */
export async function softDeleteUser(id: string) {
  const [, unassigned] = await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { deletedAt: new Date() } }),
    prisma.ticket.updateMany({ where: { assigneeId: id }, data: { assigneeId: null } }),
  ]);
  const ctx = await auth.$context;
  await ctx.internalAdapter.deleteUserSessions(id);
  return unassigned.count;
}
