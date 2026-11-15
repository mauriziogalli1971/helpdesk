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

export const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean(),
});

export type LoginInput = z.infer<typeof loginSchema>;
