// Dynamic re-optimization proposals (LG-FR-30..35).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { ID, ReoptEvent } from '../types';
import type { ReoptDecisionRequest, ReoptListQuery } from '../payloads';

export function useReoptEvents(q: ReoptListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.reopt.list(q),
    queryFn: ({ signal }) => api.get<ReoptEvent[]>('/reopt-events', { ...q }, { signal }),
    enabled: enabled && !!q.depot_id,
    // proposals expire after 15 min; WS reopt.* keeps it live, this is a safety net
    refetchInterval: 60_000,
  });
}

export function useReoptEvent(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.reopt.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<ReoptEvent>(`/reopt-events/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

function onDecision(qc: ReturnType<typeof useQueryClient>, ev: ReoptEvent) {
  qc.setQueryData(qk.reopt.detail(ev.id), ev);
  void qc.invalidateQueries({ queryKey: qk.reopt.lists() });
  void qc.invalidateQueries({ queryKey: qk.routes.all });
  void qc.invalidateQueries({ queryKey: qk.atRisk.all });
  void qc.invalidateQueries({ queryKey: qk.monitor.all });
}

/** 409 stale_proposal → the global handler refetches and explains (status becomes superseded). */
export function useApproveReopt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body?: ReoptDecisionRequest }) =>
      api.post<ReoptEvent>(`/reopt-events/${enc(id)}/approve`, body ?? {}),
    onSuccess: (ev) => onDecision(qc, ev),
  });
}

export function useRejectReopt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body?: ReoptDecisionRequest }) =>
      api.post<ReoptEvent>(`/reopt-events/${enc(id)}/reject`, body ?? {}),
    onSuccess: (ev) => onDecision(qc, ev),
  });
}
