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

/** Body of `POST /api/users` (admin creates a user). Lengths match Better Auth's password limits. */
export const createUserSchema = z.object({
  name: z.string().trim().min(3, 'Name must be at least 3 characters').max(100, 'Name is too long'),
  email: z.email('Enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export interface CreateUserResponse {
  user: UserSummary;
}
