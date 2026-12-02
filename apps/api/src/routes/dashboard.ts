import { Router } from 'express';
import {
  ticketsPerDayQuerySchema,
  type DashboardStatsResponse,
  type TicketsPerDayResponse,
} from '@ticket/shared';
import { requireAuth } from '../middleware/require-auth.js';
import { getDashboardStats, getTicketsPerDay } from '../services/dashboard.js';

export const dashboardRouter = Router();

// Admins and agents.
dashboardRouter.use(requireAuth);

dashboardRouter.get('/stats', async (_req, res) => {
  const body: DashboardStatsResponse = { stats: await getDashboardStats() };
  res.json(body);
});

dashboardRouter.get('/tickets-per-day', async (req, res) => {
  const { tz } = ticketsPerDayQuerySchema.parse(req.query);
  const body: TicketsPerDayResponse = { days: await getTicketsPerDay(tz) };
  res.json(body);
});
