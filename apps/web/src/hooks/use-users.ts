import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateUserInput, CreateUserResponse, ListUsersResponse } from '@ticket/shared';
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
