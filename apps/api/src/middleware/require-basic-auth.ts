import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from '../errors.js';

// Hash first so the comparison is constant-time regardless of input length.
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** Requires HTTP Basic credentials matching `user` / `password` (401 otherwise). */
export function requireBasicAuth(
  user: string,
  password: string,
  realm = 'webhooks',
): RequestHandler {
  return (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header);
    const decoded = match?.[1] ? Buffer.from(match[1], 'base64').toString('utf8') : '';
    const separator = decoded.indexOf(':');
    const givenUser = separator >= 0 ? decoded.slice(0, separator) : '';
    const givenPassword = separator >= 0 ? decoded.slice(separator + 1) : '';

    // Evaluate both comparisons (no short-circuit) to avoid leaking which one failed.
    const userOk = safeEqual(givenUser, user);
    const passwordOk = safeEqual(givenPassword, password);
    if (separator < 0 || !(userOk && passwordOk)) {
      res.setHeader('WWW-Authenticate', `Basic realm="${realm}", charset="UTF-8"`);
      throw new HttpError(401, 'Unauthorized');
    }
    next();
  };
}
