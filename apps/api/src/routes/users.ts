import { Router } from 'express';
import {
  createUserSchema,
  Role,
  type CreateUserResponse,
  type ListUsersResponse,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../middleware/require-auth.js';
import { requireRole } from '../middleware/require-role.js';
import { createCredentialUser, userEmailExists } from '../services/users.js';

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

const duplicateEmail = () => new HttpError(409, 'A user with this email already exists');

/** Prisma unique-constraint violation (e.g. two concurrent creates with the same email). */
const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2002';

// Creates an agent with an email/password login.
usersRouter.post('/', async (req, res) => {
  const input = createUserSchema.parse(req.body);

  if (await userEmailExists(input.email)) throw duplicateEmail();

  let user;
  try {
    user = await createCredentialUser({ ...input, role: Role.Agent });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateEmail();
    throw err;
  }

  const body: CreateUserResponse = {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: Role.Agent,
      createdAt: user.createdAt.toISOString(),
    },
  };
  res.status(201).json(body);
});
