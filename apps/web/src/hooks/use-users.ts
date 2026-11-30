import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateUserInput,
  CreateUserResponse,
  DeleteUserResponse,
  ListAssigneesResponse,
  ListUsersResponse,
  UpdateUserInput,
  UpdateUserResponse,
} from '@ticket/shared';
import { apiFetch } from '@/lib/api';

const usersKey = ['users'] as const;

export function useUsers() {
  return useQuery({
    queryKey: usersKey,
    queryFn: () => apiFetch<ListUsersResponse>('/users'),
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateUserInput) =>
      apiFetch<CreateUserResponse>('/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: usersKey }),
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateUserInput }) =>
      apiFetch<UpdateUserResponse>(`/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: usersKey }),
  });
}

/** Soft-deletes a user (admins can't be deleted; the API rejects them). */
export function useDeleteUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<DeleteUserResponse>(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    // Deleting a user also unassigns their tickets and drops them from the assignee picker.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: usersKey }),
        queryClient.invalidateQueries({ queryKey: ['tickets'] }),
        queryClient.invalidateQueries({ queryKey: ['assignees'] }),
      ]),
  });
}

/**
 * Users a ticket can be assigned to (active agents and admins; any signed-in user may ask).
 * Rarely changes, so it's cached for a few minutes.
 */
export function useAssignees() {
  return useQuery({
    queryKey: ['assignees'],
    queryFn: () => apiFetch<ListAssigneesResponse>('/assignees').then((r) => r.assignees),
    staleTime: 5 * 60_000,
  });
}
