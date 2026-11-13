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
  if (!session) throw new HttpError(401, 'Unauthorized');
  res.locals.auth = session;
  next();
};
