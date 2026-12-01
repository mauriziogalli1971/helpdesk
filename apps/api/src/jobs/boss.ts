import { PgBoss } from 'pg-boss';
import { classifyTicketJob } from '../ai/classify-ticket.js';
import { env } from '../env.js';
import { logger } from '../logger.js';

/**
 * Background jobs (pg-boss, Postgres-backed; its tables live in the `pgboss` schema, created on
 * start). Workers run inside the API process.
 */

/** Job names and their payloads. */
export const JOBS = {
  classifyTicket: 'ticket.classify',
} as const;

export interface JobPayloads {
  [JOBS.classifyTicket]: { ticketId: number };
}

let boss: PgBoss | undefined;

function getBoss(): PgBoss {
  if (!boss) {
    boss = new PgBoss({ connectionString: env.DATABASE_URL });
    // Without a listener, an 'error' event would crash the process.
    boss.on('error', (err) => logger.error({ err }, 'Job queue error'));
  }
  return boss;
}

/** Starts pg-boss (creating/migrating its schema), the queues and their workers. */
export async function startJobs(): Promise<void> {
  const queue = getBoss();
  await queue.start();

  // stately + singletonKey = ticket id: at most one queued and one running job per ticket.
  await queue.createQueue(JOBS.classifyTicket, {
    policy: 'stately',
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
  });
  await queue.work<JobPayloads[typeof JOBS.classifyTicket]>(JOBS.classifyTicket, async ([job]) => {
    if (job) await classifyTicketJob(job.data.ticketId);
  });
  logger.info('Job workers started');
}

/** Stops the workers, waiting for running jobs to finish (up to 30 s), and closes the pool. */
export async function stopJobs(): Promise<void> {
  await boss?.stop();
}

/**
 * Queues an AI classification of the ticket. While one is already queued for it, no second job
 * is created (`send` returns null). The job does nothing for an already classified ticket, so callers may queue one on
 * every new message.
 */
export async function enqueueClassification(ticketId: number): Promise<void> {
  const payload: JobPayloads[typeof JOBS.classifyTicket] = { ticketId };
  await getBoss().send(JOBS.classifyTicket, payload, { singletonKey: String(ticketId) });
}
