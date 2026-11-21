import { Router } from 'express';
import {
  createUserSchema,
  Role,
  updateUserSchema,
  type CreateUserResponse,
  type DeleteUserResponse,
  type ListUsersResponse,
  type UpdateUserResponse,
  type UserSummary,
} from '@ticket/shared';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../middleware/require-auth.js';
import { requireRole } from '../middleware/require-role.js';
import {
  createCredentialUser,
  softDeleteUser,
  updateCredentialUser,
  userEmailExists,
} from '../services/users.js';

export const usersRouter = Router();

// User management is admin-only.
usersRouter.use(requireAuth, requireRole(Role.Admin));

// Explicit select: never expose auth internals.
const userSummarySelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
} as const;

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

const toUserSummary = (user: UserRow): UserSummary => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role as Role,
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
  deletedAt: user.deletedAt?.toISOString() ?? null,
});

usersRouter.get('/', async (_req, res) => {
  const users = await prisma.user.findMany({
    select: userSummarySelect,
    // Active users first, then deleted ones.
    orderBy: [{ deletedAt: { sort: 'asc', nulls: 'first' } }, { role: 'asc' }, { name: 'asc' }],
  });

  const body: ListUsersResponse = { users: users.map(toUserSummary) };
  res.json(body);
});

const duplicateEmail = () => new HttpError(409, 'A user with this email already exists');

/** Prisma unique-constraint violation (e.g. two concurrent writes with the same email). */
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
    user: toUserSummary({ ...user, role: Role.Agent, deletedAt: null }),
  };
  res.status(201).json(body);
});

// Updates name, email, role and (optionally) the password of a user.
usersRouter.patch('/:id', async (req, res) => {
  const { id } = req.params;
  const input = updateUserSchema.parse(req.body);
  const current = res.locals.auth;
  const isSelf = current.user.id === id;

  const existing = await prisma.user.findUnique({
    where: { id },
    select: { email: true, deletedAt: true },
  });
  if (!existing) throw new HttpError(404, 'User not found');
  if (existing.deletedAt) throw new HttpError(409, "Deleted users can't be edited");

  // There must always be an admin left to manage users.
  if (isSelf && input.role !== Role.Admin) {
    throw new HttpError(400, "You can't remove your own admin role");
  }

  const email = input.email.toLowerCase();
  if (email !== existing.email && (await userEmailExists(email))) throw duplicateEmail();

  try {
    await updateCredentialUser(
      id,
      { name: input.name, email, role: input.role, password: input.password || undefined },
      { keepSessionId: isSelf ? current.session.id : undefined },
    );
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateEmail();
    throw err;
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id }, select: userSummarySelect });
  const body: UpdateUserResponse = { user: toUserSummary(user) };
  res.json(body);
});

// Soft-deletes an agent: the row is kept (deletedAt set) and their sessions are revoked.
usersRouter.delete('/:id', async (req, res) => {
  const { id } = req.params;

  const existing = await prisma.user.findUnique({
    where: { id },
    select: { role: true, deletedAt: true },
  });
  if (!existing) throw new HttpError(404, 'User not found');
  // Also covers an admin deleting themselves.
  if (existing.role === Role.Admin) throw new HttpError(400, "Admins can't be deleted");
  if (existing.deletedAt) throw new HttpError(409, 'User is already deleted');

  await softDeleteUser(id);

  const user = await prisma.user.findUniqueOrThrow({ where: { id }, select: userSummarySelect });
  const body: DeleteUserResponse = { user: toUserSummary(user) };
  res.json(body);
});
