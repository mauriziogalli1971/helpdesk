import type { RequestHandler } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { auth, type AuthSession } from '../auth.js';
import { HttpError } from '../errors.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      auth: AuthSession;
    }
  }
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  // Deleted users' sessions are revoked on delete; this is a second line of defence.
  if (!session || session.user.deletedAt) throw new HttpError(401, 'Unauthorized');
  res.locals.auth = session;
  next();
};
