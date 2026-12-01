import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createReplySchema,
  polishReplySchema,
  listTicketsQuerySchema,
  ticketIdParamSchema,
  updateTicketSchema,
  type ConversationSummaryResponse,
  type CreateReplyResponse,
  type GetTicketResponse,
  type ListTicketsResponse,
  type PolishReplyResponse,
  type UpdateTicketResponse,
} from '@ticket/shared';
import { polishTicketReply } from '../ai/polish-reply.js';
import { summarizeTicket } from '../ai/summarize-ticket.js';
import { isProduction } from '../env.js';
import { requireAuth } from '../middleware/require-auth.js';
import { sendReply } from '../services/replies.js';
import { getTicket, listTickets, updateTicket } from '../services/tickets.js';

export const ticketsRouter = Router();

// Admins and agents both work tickets.
ticketsRouter.use(requireAuth);

/** Each AI call costs money: 30 a minute per user and route (production only). */
const aiRateLimit = () =>
  rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.auth.user.id,
    skip: () => !isProduction,
  });

/** Sort + filters + search + page (see `listTicketsQuerySchema`); invalid values → 400. */
ticketsRouter.get('/', async (req, res) => {
  const query = listTicketsQuerySchema.parse(req.query);
  const body: ListTicketsResponse = await listTickets(query, { userId: res.locals.auth.user.id });
  res.json(body);
});

/** One ticket with its message thread; non-numeric id → 400, unknown id → 404. */
ticketsRouter.get('/:id', async (req, res) => {
  const { id } = ticketIdParamSchema.parse(req.params);
  const body: GetTicketResponse = { ticket: await getTicket(id) };
  res.json(body);
});

/**
 * An AI summary of the ticket's conversation, generated on every call (not stored). 400
 * invalid id, 404 unknown ticket, 502 model failure, 503 no OpenAI key; rate-limited.
 */
ticketsRouter.get('/:id/summary', aiRateLimit(), async (req, res) => {
  const { id } = ticketIdParamSchema.parse(req.params);
  const body: ConversationSummaryResponse = { summary: await summarizeTicket(id) };
  res.json(body);
});

/** Changes assignee / status / category (see `updateTicketSchema`); admins and agents alike. */
ticketsRouter.patch('/:id', async (req, res) => {
  const { id } = ticketIdParamSchema.parse(req.params);
  const input = updateTicketSchema.parse(req.body);
  const body: UpdateTicketResponse = { ticket: await updateTicket(id, input) };
  res.json(body);
});

/**
 * Emails a reply to the student and adds it to the thread (`resolve: true` also resolves the
 * ticket). 400 invalid body, 404 unknown ticket, 409 closed ticket, 502 email not sent.
 */
ticketsRouter.post('/:id/replies', async (req, res) => {
  const { id } = ticketIdParamSchema.parse(req.params);
  const input = createReplySchema.parse(req.body);
  const author = { name: res.locals.auth.user.name };
  const body: CreateReplyResponse = { ticket: await sendReply(id, input, author) };
  res.status(201).json(body);
});

/**
 * Returns the agent's draft reply polished by the LLM, greeting the ticket's student and signed
 * by the caller; nothing is stored or sent. 400 invalid id/body, 404 unknown ticket, 502 model
 * failure, 503 no OpenAI key; rate-limited.
 */
ticketsRouter.post('/:id/polish-reply', aiRateLimit(), async (req, res) => {
  const { id } = ticketIdParamSchema.parse(req.params);
  const { body: draft } = polishReplySchema.parse(req.body);
  const body: PolishReplyResponse = {
    body: await polishTicketReply(id, draft, res.locals.auth.user.name),
  };
  res.json(body);
});
