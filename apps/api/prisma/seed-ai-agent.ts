import 'dotenv/config';
import { prisma } from '../src/db/prisma.js';
import { AI_AGENT_EMAIL } from '../src/services/ai-agent.js';
import { upsertAiAgent } from '../src/services/users.js';

// Creates the "AI" agent that owns new tickets while the AI tries to auto-resolve them
// (`npm run db:seed:ai-agent`). It has no password and can't sign in. Safe to run repeatedly:
// an existing AI agent gets its name and role re-applied. `db:seed` runs this too.
try {
  const created = await upsertAiAgent();
  console.log(`${created ? 'Created' : 'AI agent already exists:'} ${AI_AGENT_EMAIL}.`);
} finally {
  await prisma.$disconnect();
}
