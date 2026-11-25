import { Router } from 'express';
import { listTicketsQuerySchema, type ListTicketsResponse } from '@ticket/shared';
import { requireAuth } from '../middleware/require-auth.js';
import { listTickets } from '../services/tickets.js';

export const ticketsRouter = Router();

// Admins and agents both work tickets.
ticketsRouter.use(requireAuth);

/** Sort + filters + search (see `listTicketsQuerySchema`); invalid values → 400. */
ticketsRouter.get('/', async (req, res) => {
  const query = listTicketsQuerySchema.parse(req.query);
  const body: ListTicketsResponse = {
    tickets: await listTickets(query, { userId: res.locals.auth.user.id }),
  };
  res.json(body);
});
