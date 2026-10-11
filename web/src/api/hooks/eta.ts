// ETA, SLA risk, at-risk queue and suggested actions (LG-FR-40..43).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { AtRiskItem, ID, Job } from '../types';
import type { EtaModelInfo, EtaTrainRequest, StopActionRequest, StopActionResponse } from '../payloads';

export const DEFAULT_MIN_RISK = 0.3;

/** GET /at-risk — sorted by risk desc. */
export function useAtRisk(depotId: ID | undefined, minRisk: number = DEFAULT_MIN_RISK, enabled = true) {
  return useQuery({
    queryKey: qk.atRisk.list(depotId ?? '', minRisk),
    queryFn: ({ signal }) => api.get<AtRiskItem[]>('/at-risk', { depot_id: depotId, min_risk: minRisk }, { signal }),
    enabled: enabled && !!depotId,
    refetchInterval: 60_000,
  });
}

/** POST /route-stops/{id}/actions — swap_driver / move_earlier / notify_customer. */
export function useStopAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ stopId, body }: { stopId: ID; body: StopActionRequest }) =>
      api.post<StopActionResponse>(`/route-stops/${enc(stopId)}/actions`, body),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: qk.atRisk.all });
      if (res.reopt_event) {
        qc.setQueryData(qk.reopt.detail(res.reopt_event.id), res.reopt_event);
        void qc.invalidateQueries({ queryKey: qk.reopt.lists() });
      }
      if (res.result === 'applied') {
        void qc.invalidateQueries({ queryKey: qk.routes.all });
        void qc.invalidateQueries({ queryKey: qk.monitor.all });
      }
      if (res.notification) {
        void qc.invalidateQueries({ queryKey: qk.orders.detail(res.notification.order_id) });
      }
    },
  });
}

export function useEtaModel(enabled = true) {
  return useQuery({
    queryKey: qk.eta.model,
    queryFn: ({ signal }) => api.get<EtaModelInfo>('/eta/model', undefined, { signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useTrainEta() {
  return useMutation({
    mutationFn: (body: EtaTrainRequest) => api.post<Job>('/eta/train', body),
  });
}
