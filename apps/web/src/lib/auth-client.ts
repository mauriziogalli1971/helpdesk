import { createAuthClient } from 'better-auth/react';
import { inferAdditionalFields } from 'better-auth/client/plugins';
import { ROLES } from '@ticket/shared';

// Same origin as the app: Vite proxies /api to the API server.
export const authClient = createAuthClient({
  plugins: [
    inferAdditionalFields({
      user: { role: { type: [...ROLES], required: false, input: false } },
    }),
  ],
});

export const { useSession, signIn, signOut } = authClient;
