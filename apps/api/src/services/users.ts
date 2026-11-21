import type { Role } from '@ticket/shared';
import { auth } from '../auth.js';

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

/** Whether a user with this email already exists (emails are stored lowercased). */
export async function userEmailExists(email: string) {
  const ctx = await auth.$context;
  return (await ctx.internalAdapter.findUserByEmail(email.toLowerCase())) !== null;
}
