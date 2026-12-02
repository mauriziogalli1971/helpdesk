import { Router } from 'express';
import type { DashboardStatsResponse } from '@ticket/shared';
import { requireAuth } from '../middleware/require-auth.js';
import { getDashboardStats } from '../services/dashboard.js';

export const dashboardRouter = Router();

// Admins and agents.
dashboardRouter.use(requireAuth);

dashboardRouter.get('/stats', async (_req, res) => {
  const body: DashboardStatsResponse = { stats: await getDashboardStats() };
  res.json(body);
});
