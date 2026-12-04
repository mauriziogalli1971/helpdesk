import * as Sentry from '@sentry/node';
import { PgBoss, type Job } from 'pg-boss';
import { autoResolveTicketJob } from '../ai/auto-resolve-ticket.js';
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
  autoResolveTicket: 'ticket.autoResolve',
} as const;

export interface JobPayloads {
  [JOBS.classifyTicket]: { ticketId: number };
  [JOBS.autoResolveTicket]: { ticketId: number };
}

/** Per-ticket queues: stately + singletonKey = ticket id → at most one queued and one running job per ticket. */
const TICKET_QUEUE_OPTIONS = {
  policy: 'stately',
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
} as const;

let boss: PgBoss | undefined;

/**
 * Runs a ticket job, reporting a failure to Sentry before rethrowing it (pg-boss catches it to
 * retry, so Sentry would never see it otherwise). Tags only ids and counters, never the payload.
 */
async function runTicketJob(
  job: Job<{ ticketId: number }>,
  handler: (job: Job<{ ticketId: number }>) => Promise<void>,
): Promise<void> {
  try {
    await handler(job);
  } catch (err) {
    Sentry.captureException(err, {
      tags: {
        queue: job.name,
        ticketId: job.data.ticketId,
        retryCount: job.retryCount,
        lastAttempt: job.retryCount >= TICKET_QUEUE_OPTIONS.retryLimit,
      },
    });
    throw err;
  }
}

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

  await queue.createQueue(JOBS.classifyTicket, TICKET_QUEUE_OPTIONS);
  await queue.work<JobPayloads[typeof JOBS.classifyTicket]>(JOBS.classifyTicket, async ([job]) => {
    if (job) await runTicketJob(job, (j) => classifyTicketJob(j.data.ticketId));
  });

  await queue.createQueue(JOBS.autoResolveTicket, TICKET_QUEUE_OPTIONS);
  await queue.work<JobPayloads[typeof JOBS.autoResolveTicket]>(
    JOBS.autoResolveTicket,
    async ([job]) => {
      if (!job) return;
      await runTicketJob(job, (j) =>
        autoResolveTicketJob(j.data.ticketId, {
          lastAttempt: j.retryCount >= TICKET_QUEUE_OPTIONS.retryLimit,
        }),
      );
    },
  );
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

/**
 * Queues the AI auto-resolution of a new ticket (answer from the knowledge base, or hand it to
 * humans). Like classification: one queued job per ticket; the job skips tickets that aren't
 * pending, so a duplicate delivery may queue it again.
 */
export async function enqueueAutoResolve(ticketId: number): Promise<void> {
  const payload: JobPayloads[typeof JOBS.autoResolveTicket] = { ticketId };
  await getBoss().send(JOBS.autoResolveTicket, payload, { singletonKey: String(ticketId) });
}
