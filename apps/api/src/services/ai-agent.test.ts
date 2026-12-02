import { describe, expect, it, vi } from 'vitest';

const findFirst = vi.hoisted(() => vi.fn());
vi.mock('../db/prisma.js', () => ({ prisma: { user: { findFirst } } }));

const { getAiAgentId, AI_AGENT_EMAIL } = await import('./ai-agent.js');

describe('getAiAgentId', () => {
  it('finds the active AI agent by its reserved address', async () => {
    findFirst.mockResolvedValueOnce({ id: 'u-ai' });

    await expect(getAiAgentId()).resolves.toBe('u-ai');
    expect(AI_AGENT_EMAIL).toMatch(/\.invalid$/);
    expect(findFirst).toHaveBeenCalledWith({
      where: { email: AI_AGENT_EMAIL, deletedAt: null },
      select: { id: true },
    });
  });

  it('is null when the AI agent is missing or deleted', async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(getAiAgentId()).resolves.toBeNull();
  });
});
