// Network module — quick commerce: dark stores, promise engine, orders, riders, batches,
// conditions and rider rebalancing (LG-FR-100..105). WS `qc.updated` invalidates all of these.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { DarkStoreStatus, ID, Page, QcBatch, QcOrder, RiderStatus } from '../types';
import type {
  DispatchRunResult,
  QcConditions,
  QcConditionsInput,
  QcOrderCreate,
  QcOrderStatusUpdate,
  QcOrdersQuery,
  QcPromise,
  QcPromiseRequest,
  RiderRebalanceRequest,
  RiderRebalanceResult,
  RiderStatusUpdate,
} from '../payloads';

const LIVE_MS = 15_000;

export function useDarkStores(enabled = true) {
  return useQuery({
    queryKey: qk.network.qc.darkStores(),
    queryFn: ({ signal }) => api.get<DarkStoreStatus[]>('/network/qc/dark-stores', undefined, { signal }),
    enabled,
    refetchInterval: LIVE_MS,
  });
}

export function useQcOrders(q: QcOrdersQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.qc.orders(q),
    queryFn: ({ signal }) => api.get<Page<QcOrder>>('/network/qc/orders', { ...q }, { signal }),
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: LIVE_MS,
  });
}

export function useRiders(siteId?: ID, enabled = true) {
  return useQuery({
    queryKey: qk.network.qc.riders(siteId),
    queryFn: ({ signal }) => api.get<RiderStatus[]>('/network/qc/riders', { site_id: siteId }, { signal }),
    enabled,
    refetchInterval: LIVE_MS,
  });
}

export function useQcBatches(siteId?: ID, enabled = true) {
  return useQuery({
    queryKey: qk.network.qc.batches(siteId),
    queryFn: ({ signal }) => api.get<QcBatch[]>('/network/qc/batches', { site_id: siteId }, { signal }),
    enabled,
    refetchInterval: LIVE_MS,
  });
}

export function useQcConditions(enabled = true) {
  return useQuery({
    queryKey: qk.network.qc.conditions(),
    queryFn: ({ signal }) => api.get<QcConditions>('/network/qc/conditions', undefined, { signal }),
    enabled,
  });
}

function invalidateQc(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: qk.network.qc.all });
}

export function useSaveQcConditions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QcConditionsInput) => api.put<QcConditions>('/network/qc/conditions', body),
    onSuccess: (c) => {
      qc.setQueryData(qk.network.qc.conditions(), c);
      invalidateQc(qc);
    },
  });
}

/** Promise checker (LG-FR-103). A mutation because it is a POST evaluated on demand. */
export function useQcPromise() {
  return useMutation({
    mutationFn: (body: QcPromiseRequest) => api.post<QcPromise>('/network/qc/promise', body),
  });
}

export function useCreateQcOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QcOrderCreate) => api.post<QcOrder>('/network/qc/orders', body),
    onSuccess: () => invalidateQc(qc),
  });
}

export function useUpdateQcOrderStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: QcOrderStatusUpdate }) =>
      api.post<QcOrder>(`/network/qc/orders/${enc(id)}/status`, body),
    onSuccess: () => invalidateQc(qc),
  });
}

export function useSetRiderStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ driverId, body }: { driverId: ID; body: RiderStatusUpdate }) =>
      api.post<RiderStatus>(`/network/qc/riders/${enc(driverId)}/status`, body),
    onSuccess: () => invalidateQc(qc),
  });
}

export function useRunDispatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (siteId?: ID) => api.post<DispatchRunResult>('/network/qc/dispatch/run', siteId ? { site_id: siteId } : {}),
    onSuccess: () => invalidateQc(qc),
  });
}

export function useRiderRebalancing() {
  return useMutation({
    mutationFn: (body: RiderRebalanceRequest) => api.post<RiderRebalanceResult>('/network/rebalancing/riders', body),
  });
}

export function useApplyRiderRebalancing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (moves: { driver_id: ID; to_site_id: ID }[]) =>
      api.post<{ applied: number }>('/network/rebalancing/riders/apply', { moves }),
    onSuccess: () => invalidateQc(qc),
  });
}
