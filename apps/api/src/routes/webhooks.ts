import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env, isProduction } from '../env.js';
import { postmarkInboundSchema } from '../email/postmark-inbound.js';
import { requireBasicAuth } from '../middleware/require-basic-auth.js';
import { ingestInboundEmail } from '../services/inbound-email.js';

/**
 * Inbound webhooks. Mounted before the app-wide `express.json()` because Postmark
 * payloads embed base64 attachments and can exceed its 1 MB limit.
 *
 * Postmark retries any non-200 response (10 times, up to 6 h), so failures here
 * are recoverable; a duplicate delivery is answered 200 with `result: 'duplicate'`.
 */
export const webhooksRouter = Router();

webhooksRouter.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Mirrors Better Auth's limiter: production only. Client IP behind the host's proxy: task 13.5a.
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
    // Never log the email itself (personal data).
    req.log.info({ inboundEmail: outcome }, 'Inbound email processed');
    res.status(200).json(outcome);
  },
);
