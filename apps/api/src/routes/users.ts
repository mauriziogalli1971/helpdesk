import { Router } from 'express';
import { Role, type ListUsersResponse } from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/require-auth.js';
import { requireRole } from '../middleware/require-role.js';

export const usersRouter = Router();

// User management is admin-only.
usersRouter.use(requireAuth, requireRole(Role.Admin));

usersRouter.get('/', async (_req, res) => {
  const users = await prisma.user.findMany({
    // Explicit select: never expose auth internals.
    select: { id: true, name: true, email: true, role: true, createdAt: true },
    orderBy: [{ role: 'asc' }, { name: 'asc' }],
  });

  const body: ListUsersResponse = {
    users: users.map((user) => ({
      ...user,
      role: user.role as Role,
      createdAt: user.createdAt.toISOString(),
    })),
  };
  res.json(body);
});
