import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import { ROLES, Role } from '@ticket/shared';
import { prisma } from './db/prisma.js';
import { AI_AGENT_EMAIL } from './services/ai-agent.js';
import { CLIENT_IP_HEADER } from './lib/client-ip.js';
import { env, isProduction } from './env.js';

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
      // Soft delete: null = active. Set by admins via DELETE /api/users/:id.
      deletedAt: {
        type: 'date',
        required: false,
        input: false,
      },
    },
  },
  databaseHooks: {
    session: {
      create: {
        // Deleted users and the "AI" agent (even if an admin gave it a password)
        // can't sign in. Same message as a wrong password, so the response
        // doesn't reveal that the account exists.
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { deletedAt: true, email: true },
          });
          if (user?.deletedAt || user?.email === AI_AGENT_EMAIL) {
            throw new APIError('UNAUTHORIZED', { message: 'Invalid email or password' });
          }
        },
      },
    },
  },
  trustedOrigins: [env.WEB_ORIGIN, ...env.EXTRA_TRUSTED_ORIGINS],
  // Production only, so dev and E2E runs never get 429s. Set explicitly rather
  // than relying on Better Auth's NODE_ENV default. Default rule: 100 req / 10 s
  // per IP and path; built-in stricter rules apply too (/sign-in/email: 3 / 10 s).
  // In-memory store: per instance, reset on restart.
  rateLimit: { enabled: isProduction },
  // Better Auth turns both checks off by default when NODE_ENV=test, so E2E
  // would never exercise the CSRF / trusted-origin protection production relies
  // on. Keep them on everywhere.
  advanced: {
    disableOriginCheck: false,
    disableCSRFCheck: false,
    // Rate limits per real client: Railway's proxy sends it in X-Real-IP (no X-Forwarded-For,
    // Better Auth's default). Only the proxy can set it: the app isn't reachable directly.
    ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
  },
});

export type AuthSession = typeof auth.$Infer.Session;
