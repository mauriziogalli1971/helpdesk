import type { Role } from './roles.js';

/** A user a ticket can be assigned to (`GET /api/assignees`: active agents and admins). */
export interface Assignee {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface ListAssigneesResponse {
  /** Sorted by name, case-insensitively. */
  assignees: Assignee[];
}
