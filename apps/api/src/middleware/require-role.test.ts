import type { NextFunction, Request, Response } from 'express';
import { Role } from '@ticket/shared';
import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '../errors.js';
import { requireRole } from './require-role.js';

/** Runs `requireRole(...roles)` for a signed-in user with `role`. */
function run(role: string, ...roles: Role[]) {
  const res = { locals: { auth: { user: { role } } } } as unknown as Response;
  const next = vi.fn() as NextFunction;
  let error: unknown;
  try {
    requireRole(...roles)({} as Request, res, next);
  } catch (err) {
    error = err;
  }
  return { error, next };
}

describe('requireRole', () => {
  it('calls next() when the user has the role', () => {
    const { error, next } = run(Role.Admin, Role.Admin);
    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });

  it('accepts any of several roles', () => {
    expect(run(Role.Agent, Role.Admin, Role.Agent).next).toHaveBeenCalledOnce();
  });

  it.each([
    ['an agent on an admin route', Role.Agent],
    ['an unknown role', 'owner'],
  ])('rejects %s with 403', (_name, role) => {
    const { error, next } = run(role, Role.Admin);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 403, message: 'Forbidden' });
    expect(next).not.toHaveBeenCalled();
  });
});
