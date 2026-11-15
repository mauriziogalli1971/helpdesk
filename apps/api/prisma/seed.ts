import 'dotenv/config';
import { Role } from '@ticket/shared';
import { z } from 'zod';
import { auth } from '../src/auth.js';
import { prisma } from '../src/db/prisma.js';

// Creates (or promotes) the initial admin user. Safe to run repeatedly.
// Goes through Better Auth's internals rather than the sign-up endpoint,
// which is disabled, so the password is hashed exactly as sign-in expects.
const seedEnv = z
  .object({
    SEED_ADMIN_EMAIL: z.email(),
    SEED_ADMIN_PASSWORD: z.string().min(8),
  })
  .safeParse(process.env);

if (!seedEnv.success) {
  console.error('Invalid seed env vars (set them in apps/api/.env):');
  console.error(z.prettifyError(seedEnv.error));
  process.exit(1);
}

const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password } = seedEnv.data;

async function main() {
  const ctx = await auth.$context;
  const existing = await ctx.internalAdapter.findUserByEmail(email);

  if (existing) {
    await prisma.user.update({ where: { id: existing.user.id }, data: { role: Role.Admin } });
    console.log(`Admin ${email} already exists; ensured role is admin.`);
    return;
  }

  const user = await ctx.internalAdapter.createUser(
    { email, name: 'Admin', emailVerified: true, role: Role.Admin },
    { method: 'admin' },
  );
  await ctx.internalAdapter.linkAccount({
    providerId: 'credential',
    accountId: user.id,
    userId: user.id,
    password: await ctx.password.hash(password),
  });
  console.log(`Created admin ${email}.`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
