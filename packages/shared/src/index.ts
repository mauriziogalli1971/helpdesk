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
