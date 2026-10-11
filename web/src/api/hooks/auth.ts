import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import { session } from '../session';
import type { Page, User } from '../types';
import type { UpdateMeRequest, UserCreate, UserListQuery, UserUpdate } from '../payloads';

export function useMe(enabled = true) {
  return useQuery({
    queryKey: qk.auth.me,
    queryFn: ({ signal }) => api.get<User>('/auth/me', undefined, { signal }),
    enabled,
    staleTime: 60_000,
  });
}

/** PATCH /auth/me — name, locale and/or password change. Updates the session user on success. */
export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateMeRequest) => api.patch<User>('/auth/me', body),
    onSuccess: (user) => {
      qc.setQueryData(qk.auth.me, user);
      session.setUser(user);
    },
  });
}

// ---- users (admin RW, ops_manager R) ---------------------------------------------------------------

export function useUsers(q: UserListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.users.list(q),
    queryFn: ({ signal }) => api.get<Page<User>>('/users', { ...q }, { signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UserCreate) => api.post<User>('/users', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.users.all }),
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UserUpdate }) => api.patch<User>(`/users/${enc(id)}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.users.all }),
  });
}

/** DELETE /users/{id} deactivates the user (204). */
export function useDeactivateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/users/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.users.all }),
  });
}
