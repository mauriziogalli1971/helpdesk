import { Router } from 'express';
import type { ListAssigneesResponse } from '@ticket/shared';
import { requireAuth } from '../middleware/require-auth.js';
import { listAssignees } from '../services/assignees.js';

export const assigneesRouter = Router();

// Agents assign tickets too, so this isn't admin-only like /api/users.
assigneesRouter.use(requireAuth);

assigneesRouter.get('/', async (_req, res) => {
  const body: ListAssigneesResponse = { assignees: await listAssignees() };
  res.json(body);
});
