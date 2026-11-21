import { z } from 'zod';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  uptime: number;
  timestamp: string;
}

export const API_PREFIX = '/api';

// Values must match the Prisma `Role` enum in apps/api/prisma/schema.prisma.
export enum Role {
  Admin = 'admin',
  Agent = 'agent',
}

export const ROLES = Object.values(Role);

/** A user as listed in the admin user management page. */
export interface UserSummary {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** ISO 8601 timestamp. */
  createdAt: string;
  /** ISO 8601 timestamp of the last change. */
  updatedAt: string;
  /** ISO 8601 timestamp of the soft delete; null while the user is active. */
  deletedAt: string | null;
}

export interface ListUsersResponse {
  users: UserSummary[];
}

export const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean(),
});

export type LoginInput = z.infer<typeof loginSchema>;

// Field rules shared by the create and update user forms. Password lengths match Better Auth's limits.
const nameField = z
  .string()
  .trim()
  .min(3, 'Name must be at least 3 characters')
  .max(100, 'Name is too long');
const emailField = z.email('Enter a valid email address');
const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters');

/** Body of `POST /api/users` (admin creates a user). */
export const createUserSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export interface CreateUserResponse {
  user: UserSummary;
}

/**
 * Body of `PATCH /api/users/:id` (admin edits a user). `password` is optional;
 * an empty string also means "keep the current password" (blank form field).
 */
export const updateUserSchema = z.object({
  name: nameField,
  email: emailField,
  role: z.enum(Role),
  password: z.union([z.literal(''), passwordField]).optional(),
});

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export interface UpdateUserResponse {
  user: UserSummary;
}

/** Response of `DELETE /api/users/:id` (soft delete). */
export interface DeleteUserResponse {
  user: UserSummary;
}
