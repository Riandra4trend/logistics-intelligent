// Control tower: live vehicles, KPIs, alerts, Ask ops (LG-FR-60..63).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { Alert, ID, Kpis, LocalDate, Page, VehicleLive } from '../types';
import type { AlertListQuery, AskOpsRequest, AskOpsResponse } from '../payloads';

/** Snapshot of live vehicles; WS vehicle.updated patches it in place. Slow poll as a safety net. */
export function useLiveVehicles(depotId: ID | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.monitor.vehicles(depotId ?? ''),
    queryFn: ({ signal }) => api.get<VehicleLive[]>('/monitor/vehicles', { depot_id: depotId }, { signal }),
    enabled: enabled && !!depotId,
    refetchInterval: 60_000,
    staleTime: 10_000,
  });
}

/** KPIs for the depot/date; WS kpi.updated replaces it. */
export function useKpis(depotId: ID | undefined, date: LocalDate | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.monitor.kpis(depotId ?? '', date ?? ''),
    queryFn: ({ signal }) => api.get<Kpis>('/monitor/kpis', { depot_id: depotId, date }, { signal }),
    enabled: enabled && !!depotId && !!date,
    refetchInterval: 60_000,
  });
}

export function useAlerts(q: AlertListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.alerts.list(q),
    queryFn: ({ signal }) => api.get<Page<Alert>>('/alerts', { ...q }, { signal }),
    enabled: enabled && !!q.depot_id,
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });
}

/** Open-alert count for the top-bar bell (page_size 5 → also the bell's preview list). */
export function useOpenAlertsPreview(depotId: ID | undefined, enabled = true) {
  return useAlerts({ depot_id: depotId, status: 'open', page: 1, page_size: 5 }, enabled);
}

function patchAlert(qc: ReturnType<typeof useQueryClient>, alert: Alert) {
  // Same logic as the WS reducer: keep every cached list consistent with the new status.
  for (const [key, page] of qc.getQueriesData<Page<Alert>>({ queryKey: qk.alerts.lists() })) {
    if (!page?.items) continue;
    const filter = key[2] as AlertListQuery | undefined;
    const idx = page.items.findIndex((a) => a.id === alert.id);
    if (idx === -1) continue;
    if (filter?.status && filter.status !== alert.status) {
      qc.setQueryData<Page<Alert>>(key, {
        ...page,
        items: page.items.filter((a) => a.id !== alert.id),
        total: Math.max(0, page.total - 1),
      });
    } else {
      const items = page.items.slice();
      items[idx] = alert;
      qc.setQueryData<Page<Alert>>(key, { ...page, items });
    }
  }
}

export function useAckAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<Alert>(`/alerts/${enc(id)}/ack`),
    onSuccess: (alert) => patchAlert(qc, alert),
  });
}

export function useResolveAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<Alert>(`/alerts/${enc(id)}/resolve`),
    onSuccess: (alert) => patchAlert(qc, alert),
  });
}

/** POST /ask-ops — Gemini with function calling over the analytics API (LG-FR-63). */
export function useAskOps() {
  return useMutation({
    mutationFn: (body: AskOpsRequest) => api.post<AskOpsResponse>('/ask-ops', body),
    meta: { errorToast: false }, // the chat renders the error inline in the conversation
  });
}
