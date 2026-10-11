import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { Depot } from '../types';
import type { DepotCreate, DepotUpdate } from '../payloads';

/** GET /depots — accessible depots (server filters by user.depot_ids). */
export function useDepots(enabled = true) {
  return useQuery({
    queryKey: qk.depots.list(),
    queryFn: ({ signal }) => api.get<Depot[]>('/depots', undefined, { signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useDepotDetail(id: string | undefined) {
  return useQuery({
    queryKey: qk.depots.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Depot>(`/depots/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

export function useCreateDepot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DepotCreate) => api.post<Depot>('/depots', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.depots.all }),
  });
}

export function useUpdateDepot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: DepotUpdate }) => api.patch<Depot>(`/depots/${enc(id)}`, body),
    onSuccess: (depot) => {
      qc.setQueryData(qk.depots.detail(depot.id), depot);
      void qc.invalidateQueries({ queryKey: qk.depots.all });
    },
  });
}

/** DELETE /depots/{id} deactivates. */
export function useDeactivateDepot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/depots/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.depots.all }),
  });
}
