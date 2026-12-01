import { createApp } from './app.js';
import { env } from './env.js';
import { startJobs, stopJobs } from './jobs/boss.js';
import { logger } from './logger.js';
import { prisma } from './db/prisma.js';

// Background jobs first: the webhook queues jobs as soon as the server accepts requests.
await startJobs();

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}`);
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(() => {
    void stopJobs()
      .catch((err: unknown) => logger.error({ err }, 'Stopping the job queue failed'))
      .finally(() => void prisma.$disconnect().finally(() => process.exit(0)));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
