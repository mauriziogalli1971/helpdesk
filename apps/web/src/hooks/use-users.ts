import { useQuery } from '@tanstack/react-query';
import type { ListUsersResponse } from '@ticket/shared';
import { apiFetch } from '@/lib/api';

export function useUsers() {
  return useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<ListUsersResponse>('/users'),
  });
}
