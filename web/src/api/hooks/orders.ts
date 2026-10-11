// Orders (LG-FR-04/05), geocoding, CSV import.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile, enc } from '../client';
import { qk } from '../keys';
import type { ID, ImportResult, Notification, Order, OrderCreate, OrderDetail, Page } from '../types';
import type {
  BulkOrdersResponse,
  CancelOrderRequest,
  CreateOrderResponse,
  GeocodeSearchResponse,
  NotifyRequest,
  OrderListQuery,
  OrderMutationResponse,
  OrderUpdate,
  ReattemptRequest,
  SetOrderLocationRequest,
} from '../payloads';

function orderQuery(q: OrderListQuery) {
  return { ...q, status: q.status && q.status.length ? q.status : undefined, at_risk: q.at_risk ? true : undefined };
}

export function useOrders(q: OrderListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.orders.list(q),
    queryFn: ({ signal }) => api.get<Page<Order>>('/orders', orderQuery(q), { signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useOrder(id: string | undefined) {
  return useQuery({
    queryKey: qk.orders.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<OrderDetail>(`/orders/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

/** GET /orders/lookup?q= (tracking code, external ref or phone) → max 20 orders. */
export function useOrderLookup(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: qk.orders.lookup(term),
    queryFn: ({ signal }) => api.get<Order[]>('/orders/lookup', { q: term }, { signal }),
    enabled: term.length >= 3,
    refetchInterval: 30_000, // keep the live ETA fresh while CS has the card open
  });
}

function invalidateOrders(qc: ReturnType<typeof useQueryClient>, orderId?: ID) {
  void qc.invalidateQueries({ queryKey: qk.orders.all });
  if (orderId) void qc.invalidateQueries({ queryKey: qk.orders.detail(orderId) });
  void qc.invalidateQueries({ queryKey: qk.geocode.all });
}

function invalidateAfterReopt(qc: ReturnType<typeof useQueryClient>, reoptEventId: ID | null) {
  if (!reoptEventId) return;
  void qc.invalidateQueries({ queryKey: qk.reopt.all });
  void qc.invalidateQueries({ queryKey: qk.routes.all });
}

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OrderCreate) => api.post<CreateOrderResponse>('/orders', body),
    onSuccess: (res) => {
      invalidateOrders(qc, res.order.id);
      invalidateAfterReopt(qc, res.reopt_event_id);
    },
  });
}

export function useBulkCreateOrders() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orders: OrderCreate[]) => api.post<BulkOrdersResponse>('/orders/bulk', { orders }),
    onSuccess: () => invalidateOrders(qc),
  });
}

export function useUpdateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: OrderUpdate }) => api.patch<OrderMutationResponse>(`/orders/${enc(id)}`, body),
    onSuccess: (res) => {
      invalidateOrders(qc, res.order.id);
      invalidateAfterReopt(qc, res.reopt_event_id);
    },
  });
}

export function useCancelOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CancelOrderRequest }) =>
      api.post<OrderMutationResponse>(`/orders/${enc(id)}/cancel`, body),
    onSuccess: (res) => {
      invalidateOrders(qc, res.order.id);
      invalidateAfterReopt(qc, res.reopt_event_id);
    },
  });
}

/** POST /orders/{id}/location — manual pin; clears needs_geocode. */
export function useSetOrderLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: SetOrderLocationRequest }) => api.post<Order>(`/orders/${enc(id)}/location`, body),
    onSuccess: (order) => invalidateOrders(qc, order.id),
  });
}

export function useReattemptOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ReattemptRequest }) => api.post<Order>(`/orders/${enc(id)}/reattempt`, body),
    onSuccess: (order) => invalidateOrders(qc, order.id),
  });
}

export function useNotifyOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: NotifyRequest }) => api.post<Notification>(`/orders/${enc(id)}/notify`, body),
    onSuccess: (n) => qc.invalidateQueries({ queryKey: qk.orders.detail(n.order_id) }),
  });
}

/** POST /orders/import/csv (multipart). dry_run=true validates only; false commits. */
export function useImportOrdersCsv() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, depotId, dryRun }: { file: File; depotId: ID; dryRun: boolean }) => {
      const form = new FormData();
      form.append('file', file);
      form.append('depot_id', depotId);
      form.append('dry_run', String(dryRun));
      return api.upload<ImportResult>('/orders/import/csv', form);
    },
    onSuccess: (res) => {
      if (!res.dry_run) invalidateOrders(qc);
    },
  });
}

export function downloadOrderCsvTemplate(): Promise<void> {
  return downloadFile('/orders/import/template.csv', 'orders-template.csv');
}

// ---- geocoding ----------------------------------------------------------------------------------

export function useGeocodeSearch(q: string, depotId: ID | undefined) {
  const term = q.trim();
  return useQuery({
    queryKey: qk.geocode.search(term, depotId),
    queryFn: ({ signal }) => api.get<GeocodeSearchResponse>('/geocode/search', { q: term, depot_id: depotId }, { signal }),
    enabled: term.length >= 3,
    staleTime: 5 * 60_000,
  });
}

/** Orders with status needs_geocode for the depot. */
export function useGeocodeReview(depotId: ID | undefined) {
  return useQuery({
    queryKey: qk.geocode.review(depotId),
    queryFn: ({ signal }) => api.get<Order[]>('/geocode/review', { depot_id: depotId }, { signal }),
    enabled: !!depotId,
  });
}
