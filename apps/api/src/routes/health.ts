import { Router } from 'express';
import type { HealthResponse } from '@ticket/shared';
import { prisma } from '../db/prisma.js';

export const healthRouter = Router();

healthRouter.get('/', async (req, res) => {
  let database: HealthResponse['database'] = 'up';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (err) {
    req.log.error({ err }, 'Database health check failed');
    database = 'down';
  }

  const body: HealthResponse = {
    status: database === 'up' ? 'ok' : 'degraded',
    database,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  };
  res.status(database === 'up' ? 200 : 503).json(body);
});
