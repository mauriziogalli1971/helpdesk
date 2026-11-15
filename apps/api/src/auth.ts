import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { ROLES, Role } from '@ticket/shared';
import { prisma } from './db/prisma.js';
import { env } from './env.js';

// Secret and base URL are read from BETTER_AUTH_SECRET / BETTER_AUTH_URL.
// Sessions are stored in the database (no secondary storage, no cookie cache).
export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: 'postgresql' }),
  emailAndPassword: { enabled: true, disableSignUp: true },
  user: {
    additionalFields: {
      role: {
        type: [...ROLES],
        required: false,
        defaultValue: Role.Agent,
        input: false, // server-owned: clients can never set their own role
      },
    },
  },
  trustedOrigins: [env.WEB_ORIGIN],
});

export type AuthSession = typeof auth.$Infer.Session;
