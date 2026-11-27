import { Router } from 'express';
import {
  createReplySchema,
  listTicketsQuerySchema,
  ticketIdParamSchema,
  updateTicketSchema,
  type CreateReplyResponse,
  type GetTicketResponse,
  type ListTicketsResponse,
  type UpdateTicketResponse,
} from '@ticket/shared';
import { requireAuth } from '../middleware/require-auth.js';
import { sendReply } from '../services/replies.js';
import { getTicket, listTickets, updateTicket } from '../services/tickets.js';

export const ticketsRouter = Router();

// Admins and agents both work tickets.
ticketsRouter.use(requireAuth);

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
