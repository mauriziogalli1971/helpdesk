import { Router } from 'express';
import {
  listTicketsQuerySchema,
  ticketIdParamSchema,
  type GetTicketResponse,
  type ListTicketsResponse,
} from '@ticket/shared';
import { requireAuth } from '../middleware/require-auth.js';
import { getTicket, listTickets } from '../services/tickets.js';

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
