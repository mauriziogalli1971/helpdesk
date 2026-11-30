import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { HttpError } from '../errors.js';
import { requireBasicAuth } from './require-basic-auth.js';

const USER = 'postmark-webhook';
const PASSWORD = 'a-long-webhook-password';

const basic = (credentials: string) => `Basic ${Buffer.from(credentials).toString('base64')}`;

/** Runs the middleware with `authorization`; returns what it did. */
function run(authorization: string | undefined, realm?: string) {
  const req = { headers: authorization === undefined ? {} : { authorization } } as Request;
  const setHeader = vi.fn();
  const res = { setHeader } as unknown as Response;
  const next = vi.fn() as NextFunction;
  let error: unknown;
  try {
    requireBasicAuth(USER, PASSWORD, realm)(req, res, next);
  } catch (err) {
    error = err;
  }
  return { error, next, setHeader };
}

describe('requireBasicAuth', () => {
  it('calls next() for the right credentials', () => {
    const { error, next, setHeader } = run(basic(`${USER}:${PASSWORD}`));

    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('accepts a lowercase scheme and a password containing ":"', () => {
    const colon = 'pass:with:colons';
    const req = { headers: { authorization: `basic ${btoa(`${USER}:${colon}`)}` } } as Request;
    const next = vi.fn();
    requireBasicAuth(USER, colon)(req, { setHeader: vi.fn() } as unknown as Response, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each([
    ['no Authorization header', undefined],
    ['an empty header', ''],
    ['a wrong password', basic(`${USER}:wrong-password`)],
    ['a wrong user', basic(`someone:${PASSWORD}`)],
    ['no separator', basic(`${USER}${PASSWORD}`)],
    ['another scheme', `Bearer ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`],
    ['the password as a prefix', basic(`${USER}:${PASSWORD}x`)],
  ])('rejects %s with 401 and a Basic challenge', (_name, header) => {
    const { error, next, setHeader } = run(header);

    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 401, message: 'Unauthorized' });
    expect(next).not.toHaveBeenCalled();
    expect(setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      'Basic realm="webhooks", charset="UTF-8"',
    );
  });

  it('names the given realm in the challenge', () => {
    const { setHeader } = run(undefined, 'postmark');
    expect(setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      'Basic realm="postmark", charset="UTF-8"',
    );
  });
});
