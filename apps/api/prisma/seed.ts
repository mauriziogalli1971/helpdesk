import 'dotenv/config';
import { Role } from '@ticket/shared';
import { z } from 'zod';
import { auth } from '../src/auth.js';
import { prisma } from '../src/db/prisma.js';

// Creates the initial admin user and, optionally, an agent user (used by E2E
// and local testing). Safe to run repeatedly: existing users keep their
// password but get their role re-applied. Goes through Better Auth's internals
// rather than the sign-up endpoint, which is disabled, so the password is
// hashed exactly as sign-in expects.
const seedEnv = z
  .object({
    SEED_ADMIN_EMAIL: z.email(),
    SEED_ADMIN_PASSWORD: z.string().min(8),
    SEED_AGENT_EMAIL: z.email().optional(),
    SEED_AGENT_PASSWORD: z.string().min(8).optional(),
  })
  .refine((e) => !!e.SEED_AGENT_EMAIL === !!e.SEED_AGENT_PASSWORD, {
    message: 'Set both SEED_AGENT_EMAIL and SEED_AGENT_PASSWORD, or neither',
  })
  .safeParse(process.env);

if (!seedEnv.success) {
  console.error('Invalid seed env vars (set them in apps/api/.env):');
  console.error(z.prettifyError(seedEnv.error));
  process.exit(1);
}

const env = seedEnv.data;

async function upsertUser(email: string, password: string, role: Role, name: string) {
  const ctx = await auth.$context;
  const existing = await ctx.internalAdapter.findUserByEmail(email);

  if (existing) {
    await prisma.user.update({ where: { id: existing.user.id }, data: { role } });
    console.log(`${name} ${email} already exists; ensured role is ${role}.`);
    return;
  }

  const user = await ctx.internalAdapter.createUser(
    { email, name, emailVerified: true, role },
    { method: 'admin' },
  );
  await ctx.internalAdapter.linkAccount({
    providerId: 'credential',
    accountId: user.id,
    userId: user.id,
    password: await ctx.password.hash(password),
  });
  console.log(`Created ${role} ${email}.`);
}

try {
  await upsertUser(env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD, Role.Admin, 'Admin');
  if (env.SEED_AGENT_EMAIL && env.SEED_AGENT_PASSWORD) {
    await upsertUser(env.SEED_AGENT_EMAIL, env.SEED_AGENT_PASSWORD, Role.Agent, 'Agent');
  }
} finally {
  await prisma.$disconnect();
}
