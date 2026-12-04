import { AI_AGENT_EMAIL } from '@ticket/shared';
import { prisma } from '../db/prisma.js';

/**
 * The "AI" agent: owns new tickets while the AI tries to auto-resolve them, and the tickets it
 * resolved. A normal `user` row (role agent) without a credential account, so it can't sign in
 * (`auth.ts` also rejects it). Created by `npm run db:seed:ai-agent` (and `db:seed`). The
 * `.invalid` TLD is reserved: the address can never receive or send mail.
 */
export { AI_AGENT_EMAIL, AI_AGENT_NAME } from '@ticket/shared';

/**
 * Id of the AI agent, or null if it doesn't exist or was deleted (tickets then stay
 * unassigned while the AI works on them). Not cached, so a delete takes effect at once.
 */
export async function getAiAgentId(): Promise<string | null> {
  const user = await prisma.user.findFirst({
    where: { email: AI_AGENT_EMAIL, deletedAt: null },
    select: { id: true },
  });
  return user?.id ?? null;
}
