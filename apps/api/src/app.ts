import express from 'express';
import { pinoHttp } from 'pino-http';
import { toNodeHandler } from 'better-auth/node';
import { API_PREFIX } from '@ticket/shared';
import { logger } from './logger.js';
import { auth } from './auth.js';
import { healthRouter } from './routes/health.js';
import { usersRouter } from './routes/users.js';
import { ticketsRouter } from './routes/tickets.js';
import { assigneesRouter } from './routes/assignees.js';
import { dashboardRouter } from './routes/dashboard.js';
import { webhooksRouter } from './routes/webhooks.js';
import { serveWeb } from './middleware/serve-web.js';
import { isProduction } from './env.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(pinoHttp({ logger }));
  // Better Auth parses its own body: mount before express.json().
  app.all(`${API_PREFIX}/auth/*splat`, toNodeHandler(auth));
  // Webhooks parse their own (larger) bodies: mount before express.json().
  app.use(`${API_PREFIX}/webhooks`, webhooksRouter);
  app.use(express.json({ limit: '1mb' }));

  app.use(`${API_PREFIX}/health`, healthRouter);
  app.use(`${API_PREFIX}/users`, usersRouter);
  app.use(`${API_PREFIX}/tickets`, ticketsRouter);
  app.use(`${API_PREFIX}/assignees`, assigneesRouter);
  app.use(`${API_PREFIX}/dashboard`, dashboardRouter);
  // Production: one origin for the SPA and the API (in development Vite serves the web app).
  if (isProduction) app.use(serveWeb());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
