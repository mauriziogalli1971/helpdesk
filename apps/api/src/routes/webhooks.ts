import express, { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { clientIp } from '../lib/client-ip.js';
import { env, isProduction } from '../env.js';
import { postmarkInboundSchema } from '../email/postmark-inbound.js';
import { requireBasicAuth } from '../middleware/require-basic-auth.js';
import { enqueueAutoResolve, enqueueClassification } from '../jobs/boss.js';
import { ingestInboundEmail } from '../services/inbound-email.js';

/**
 * Inbound webhooks. Mounted before the app-wide `express.json()` because Postmark
 * payloads embed base64 attachments and can exceed its 1 MB limit.
 *
 * Postmark retries any non-200 response (10 times, up to 6 h), so failures here
 * are recoverable; a duplicate delivery is answered 200 with `result: 'duplicate'`. Each stored
 * email queues a `ticket.classify` job (AI category + priority), and a new ticket also a
 * `ticket.autoResolve` job (answer from the knowledge base) — nothing waits for the AI.
 */
export const webhooksRouter = Router();

webhooksRouter.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Per client IP behind Railway's proxy (IPv6 per /56). Mirrors Better Auth's limiter: production only.
    keyGenerator: (req) => ipKeyGenerator(clientIp(req)),
    skip: () => !isProduction,
  }),
);

webhooksRouter.post(
  '/postmark',
  requireBasicAuth(env.POSTMARK_WEBHOOK_USER, env.POSTMARK_WEBHOOK_PASSWORD, 'postmark'),
  express.json({ limit: '10mb' }),
  async (req, res) => {
    const email = postmarkInboundSchema.parse(req.body);
    const outcome = await ingestInboundEmail(email);
    // AI classification runs in the background, so the webhook answers at once. Also queued for
    // duplicates: if queueing failed on the first delivery, the 500 made Postmark retry, and the
    // retry (a duplicate) queues it now. The job skips tickets that are already classified.
    if ('ticketId' in outcome && outcome.ticketId !== null) {
      await enqueueClassification(outcome.ticketId);
      // Only new tickets are auto-resolved; the job skips any ticket that isn't pending.
      if (outcome.result !== 'appended') await enqueueAutoResolve(outcome.ticketId);
    }
    // Never log the email itself (personal data).
    req.log.info({ inboundEmail: outcome }, 'Inbound email processed');
    res.status(200).json(outcome);
  },
);
