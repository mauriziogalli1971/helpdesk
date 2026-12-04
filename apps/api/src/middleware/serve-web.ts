import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import { API_PREFIX } from '@ticket/shared';

/** `apps/web/dist`: three levels up from both `src/middleware` and `dist/middleware`. */
const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../../web/dist/', import.meta.url));

/**
 * Production: the API also serves the built web app, so browser and API share one origin
 * (session cookie, Better Auth's trusted origin, no CORS). Vite's hashed `/assets/*` are cached
 * for a year; every other non-API GET gets `index.html` (client-side routes such as
 * `/tickets/5`), never cached, so a deploy is picked up on the next load. Unknown `/api/*`
 * paths still fall through to the JSON 404.
 */
export function serveWeb(webDistDir = DEFAULT_WEB_DIST) {
  const router = Router();
  const indexHtml = path.join(webDistDir, 'index.html');

  router.use(
    '/assets',
    express.static(path.join(webDistDir, 'assets'), {
      index: false,
      maxAge: '1y',
      immutable: true,
    }),
  );
  // A missing asset (an old tab after a deploy) is a plain 404, not index.html served as JS.
  router.use('/assets', (_req, res) => {
    res.sendStatus(404);
  });
  router.use(express.static(webDistDir, { index: false }));

  router.get('/{*splat}', (req, res, next) => {
    if (req.path === API_PREFIX || req.path.startsWith(`${API_PREFIX}/`)) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });

  return router;
}
