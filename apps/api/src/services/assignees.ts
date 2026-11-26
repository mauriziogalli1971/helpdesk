import type { Assignee, Role } from '@ticket/shared';
import { prisma } from '../db/prisma.js';

/**
 * Users a ticket can be assigned to: everyone not deleted (agents and admins — the admin
 * picks up tickets manually). Sorted by name in JS: the DB's "C" collation would put every
 * uppercase letter before lowercase.
 */
export async function listAssignees(): Promise<Assignee[]> {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    // Explicit select: never expose auth internals.
    select: { id: true, name: true, email: true, role: true },
  });
  return users
    .map((u) => ({ ...u, role: u.role as Role }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}
