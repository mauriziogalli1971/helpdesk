import type { Request } from 'express';

/**
 * Header with the client's address. Railway's edge proxy sets `X-Real-IP` (it doesn't add
 * `X-Forwarded-For`), and the app is only reachable through that proxy. Better Auth reads the
 * same header (`advanced.ipAddress` in `auth.ts`).
 */
export const CLIENT_IP_HEADER = 'x-real-ip';

/** The client's IP: the proxy's `X-Real-IP`, else the socket address (no proxy: local runs). */
export function clientIp(req: Pick<Request, 'get' | 'ip'>): string {
  return req.get(CLIENT_IP_HEADER)?.trim() || req.ip || '';
}
