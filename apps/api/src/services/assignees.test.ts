import { describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('../db/prisma.js', () => ({ prisma: { user: { findMany } } }));

const { listAssignees } = await import('./assignees.js');

describe('listAssignees', () => {
  it('lists only active users except the AI agent, with public fields, sorted by name ignoring case', async () => {
    findMany.mockResolvedValueOnce([
      { id: 'u-3', name: 'bob', email: 'bob@example.com', role: 'agent' },
      { id: 'u-1', name: 'Zoe', email: 'zoe@example.com', role: 'agent' },
      { id: 'u-2', name: 'Ada', email: 'ada@example.com', role: 'admin' },
    ]);

    const assignees = await listAssignees();

    expect(assignees.map((a) => a.name)).toEqual(['Ada', 'bob', 'Zoe']);
    const args = findMany.mock.lastCall?.[0];
    expect(args.where).toEqual({
      deletedAt: null,
      email: { not: 'ai-agent@ticket-system.invalid' },
    });
    expect(args.select).toEqual({ id: true, name: true, email: true, role: true });
  });
});
