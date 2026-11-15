import type { RequestHandler } from 'express';
import type { Role } from '@ticket/shared';
import { HttpError } from '../errors.js';

/** Use after `requireAuth`. Responds 403 unless the user has one of the given roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    if (!roles.includes(res.locals.auth.user.role as Role)) {
      throw new HttpError(403, 'Forbidden');
    }
    next();
  };
}
