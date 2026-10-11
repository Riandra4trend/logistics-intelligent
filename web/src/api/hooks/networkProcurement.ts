// Network module — procurement & stock-out prevention (docs/API.md §10b, docs/PROCUREMENT_USE_CASES.md):
// policy, seasonality weights & calendar, stock-out risk, emergency requests, sourcing, pre-build,
// supplier catalog and purchase orders.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type {
  Alert,
  ID,
  Job,
  Page,
  PrebuildPlan,
  ProcurementKpis,
  ProcurementPolicy,
  PurchaseOrder,
  ReplenishmentRequest,
  RiskSummary,
  SeasonalityBreakdown,
  SeasonalityRow,
  SeasonalityScopes,
  SeasonalityView,
  SourcingResult,
  StaffNotification,
  StockoutRisk,
  SupplierSku,
  EventWindow,
} from '../types';
import type {
  BreakdownQuery,
  DispatchResult,
  EventWindowQuery,
  LearnRequest,
  NetworkAlertQuery,
  PoAction,
  PoPatch,
  PoReceive,
  PoSuggestRequest,
  PolicyPatch,
  PrebuildCreate,
  ProcurementKpisQuery,
  PurchaseOrderListQuery,
  RequestAction,
  RequestCreate,
  RequestListQuery,
  SeasonalityQuery,
  SourcingRequest,
  StaffNotificationQuery,
  StockoutRiskQuery,
  SupplierSkuQuery,
  SupplierSkuUpsert,
  WeightOverride,
} from '../payloads';

const POLL_MS = 2000;
const isRunning = (s: string | undefined) => s === 'queued' || s === 'running';

// ---- policy, KPIs, alerts, notifications ----------------------------------------------------------

export function useProcurementPolicy(enabled = true) {
  return useQuery({
    queryKey: qk.network.policy,
    queryFn: ({ signal }) => api.get<ProcurementPolicy>('/network/procurement/policy', undefined, { signal }),
    enabled,
  });
}

/** PUT a partial policy (null resets a key to its default); returns the full merged policy. */
export function useSaveProcurementPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PolicyPatch) => api.put<ProcurementPolicy>('/network/procurement/policy', body),
    onSuccess: (policy) => {
      qc.setQueryData(qk.network.policy, policy);
      void qc.invalidateQueries({ queryKey: qk.network.risks.summary() });
    },
  });
}

export function useProcurementKpis(q: ProcurementKpisQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.procurementKpis(q),
    queryFn: ({ signal }) => api.get<ProcurementKpis>('/network/procurement/kpis', { ...q }, { signal }),
    enabled,
  });
}

export function useNetworkAlerts(q: NetworkAlertQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.alerts(q),
    queryFn: ({ signal }) => api.get<Page<Alert>>('/network/alerts', { ...q }, { signal }),
    enabled,
  });
}

export function useStaffNotifications(q: StaffNotificationQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.staffNotifications(q),
    queryFn: ({ signal }) => api.get<StaffNotification[]>('/network/notifications', { ...q }, { signal }),
    enabled,
  });
}

// ---- seasonality & calendar (UC-01) ----------------------------------------------------------------

export function useSeasonality(q: SeasonalityQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.seasonality.view(q),
    queryFn: ({ signal }) => api.get<SeasonalityView>('/network/seasonality', { ...q }, { signal }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useSeasonalityScopes(enabled = true) {
  return useQuery({
    queryKey: qk.network.seasonality.scopes(),
    queryFn: ({ signal }) => api.get<SeasonalityScopes>('/network/seasonality/scopes', undefined, { signal }),
    enabled,
  });
}

export function useSeasonalityBreakdown(q: BreakdownQuery | null) {
  return useQuery({
    queryKey: qk.network.seasonality.breakdown(q ?? { site_id: '', sku_id: '' }),
    queryFn: ({ signal }) => api.get<SeasonalityBreakdown>('/network/seasonality/breakdown', { ...q! }, { signal }),
    enabled: !!q?.site_id && !!q?.sku_id,
  });
}

/** Planner overrides (`override: null` removes one). */
export function useSaveWeightOverrides() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: WeightOverride[]) => api.put<SeasonalityRow[]>('/network/seasonality', { items }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.seasonality.all }),
  });
}

/** → Job (result LearnResult); the weights refresh when it completes. */
export function useLearnWeights() {
  return useMutation({
    mutationFn: (body: LearnRequest) => api.post<Job>('/network/seasonality/learn', body),
  });
}

export function useEventWindows(q: EventWindowQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.eventWindows(q),
    queryFn: ({ signal }) => api.get<EventWindow[]>('/network/calendar/events', { ...q }, { signal }),
    enabled,
  });
}

export function useDeleteCalendarDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, kind }: { date: string; kind: string }) =>
      api.delete<void>(`/network/calendar/${enc(date)}/${enc(kind)}`),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: qk.network.calendar(Number(v.date.slice(0, 4))) });
      void qc.invalidateQueries({ queryKey: ['network', 'calendar-events'] });
    },
  });
}

// ---- stock-out risk (UC-02) ------------------------------------------------------------------------

export function useStockoutRisks(q: StockoutRiskQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.risks.list(q),
    queryFn: ({ signal }) => api.get<Page<StockoutRisk>>('/network/stockout-risks', { ...q }, { signal }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useRiskSummary(enabled = true) {
  return useQuery({
    queryKey: qk.network.risks.summary(),
    queryFn: ({ signal }) => api.get<RiskSummary>('/network/stockout-risks/summary', undefined, { signal }),
    enabled,
  });
}

/** → Job (result RiskRunResult). */
export function useRunRiskMonitor() {
  return useMutation({
    mutationFn: (siteIds?: ID[]) => api.post<Job>('/network/stockout-risks/run', siteIds?.length ? { site_ids: siteIds } : {}),
  });
}

// ---- emergency requests (UC-03) --------------------------------------------------------------------

export function useReplenishmentRequests(q: RequestListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.network.requests.list(q),
    queryFn: ({ signal }) => api.get<Page<ReplenishmentRequest>>('/network/replenishment/requests', { ...q }, { signal }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useReplenishmentRequest(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.network.requests.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<ReplenishmentRequest>(`/network/replenishment/requests/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

function useRequestsInvalidation() {
  const qc = useQueryClient();
  return (r?: ReplenishmentRequest) => {
    if (r) qc.setQueryData(qk.network.requests.detail(r.id), r);
    void qc.invalidateQueries({ queryKey: qk.network.requests.all });
    void qc.invalidateQueries({ queryKey: qk.network.risks.all });
    void qc.invalidateQueries({ queryKey: qk.network.inventory.all });
  };
}

export function useCreateReplenishmentRequest() {
  const done = useRequestsInvalidation();
  return useMutation({
    mutationFn: (body: RequestCreate) => api.post<ReplenishmentRequest>('/network/replenishment/requests', body),
    onSuccess: (r) => done(r),
  });
}

export function useRequestAction() {
  const done = useRequestsInvalidation();
  return useMutation({
    mutationFn: ({ id, action }: { id: ID; action: RequestAction }) =>
      api.post<ReplenishmentRequest>(`/network/replenishment/requests/${enc(id)}/${action}`),
    onSuccess: (r) => done(r),
  });
}

export function useRejectRequest() {
  const done = useRequestsInvalidation();
  return useMutation({
    mutationFn: ({ id, reason }: { id: ID; reason: string }) =>
      api.post<ReplenishmentRequest>(`/network/replenishment/requests/${enc(id)}/reject`, { reason }),
    onSuccess: (r) => done(r),
  });
}

export function useCancelRequest() {
  const done = useRequestsInvalidation();
  return useMutation({
    mutationFn: ({ id, reason }: { id: ID; reason?: string }) =>
      api.post<ReplenishmentRequest>(`/network/replenishment/requests/${enc(id)}/cancel`, reason ? { reason } : {}),
    onSuccess: (r) => done(r),
  });
}

/** Routes the approved requests of one source (or all) now, instead of waiting for the cut-off. */
export function useDispatchRequests() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sourceSiteId?: ID) =>
      api.post<DispatchResult>('/network/replenishment/requests/dispatch', sourceSiteId ? { source_site_id: sourceSiteId } : {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.network.requests.all });
      void qc.invalidateQueries({ queryKey: qk.network.replenishment.all });
    },
  });
}

// ---- sourcing (UC-04) ------------------------------------------------------------------------------

/** Dry run: greedy vs min-cost flow vs fixed-charge MILP; nothing changes. */
export function useSourcingOptimize() {
  return useMutation({
    mutationFn: (body: SourcingRequest) => api.post<SourcingResult>('/network/sourcing/optimize', body),
  });
}

// ---- pre-build (UC-06) -----------------------------------------------------------------------------

export function usePrebuildPlans(dcId?: ID, enabled = true) {
  return useQuery({
    queryKey: qk.network.prebuild.list(dcId),
    queryFn: ({ signal }) => api.get<PrebuildPlan[]>('/network/prebuild/plans', { dc_id: dcId }, { signal }),
    enabled,
    refetchInterval: (query) => ((query.state.data ?? []).some((p) => isRunning(p.status)) ? POLL_MS * 2 : false),
  });
}

export function usePrebuildPlan(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.network.prebuild.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<PrebuildPlan>(`/network/prebuild/plans/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
    refetchInterval: (query) => (isRunning(query.state.data?.status) ? POLL_MS : false),
  });
}

export function useCreatePrebuild() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PrebuildCreate) => api.post<PrebuildPlan>('/network/prebuild/plans', body),
    onSuccess: (p) => {
      qc.setQueryData(qk.network.prebuild.detail(p.id), p);
      void qc.invalidateQueries({ queryKey: qk.network.prebuild.all });
    },
  });
}

export function useApplyPrebuild() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<PrebuildPlan>(`/network/prebuild/plans/${enc(id)}/apply`),
    onSuccess: (p) => {
      qc.setQueryData(qk.network.prebuild.detail(p.id), p);
      void qc.invalidateQueries({ queryKey: qk.network.prebuild.all });
    },
  });
}

// ---- supplier catalog & purchase orders (UC-07) -------------------------------------------------------

export function useSupplierSkus(q: SupplierSkuQuery = {}, enabled = true) {
  return useQuery({
    queryKey: qk.network.supplierSkus.list(q),
    queryFn: ({ signal }) => api.get<SupplierSku[]>('/network/supplier-skus', { ...q }, { signal }),
    enabled,
  });
}

export function useSaveSupplierSkus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: SupplierSkuUpsert[]) => api.put<SupplierSku[]>('/network/supplier-skus', { items }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.supplierSkus.all }),
  });
}

export function useDeleteSupplierSku() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.delete<void>(`/network/supplier-skus/${enc(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.supplierSkus.all }),
  });
}

export function usePurchaseOrders(q: PurchaseOrderListQuery = {}, enabled = true) {
  return useQuery({
    queryKey: qk.network.purchaseOrders.list(q),
    queryFn: ({ signal }) => api.get<PurchaseOrder[]>('/network/purchase-orders', { ...q }, { signal }),
    enabled,
  });
}

export function usePurchaseOrder(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.network.purchaseOrders.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<PurchaseOrder>(`/network/purchase-orders/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

function usePoDone() {
  const qc = useQueryClient();
  return (po?: PurchaseOrder) => {
    if (po) qc.setQueryData(qk.network.purchaseOrders.detail(po.id), po);
    void qc.invalidateQueries({ queryKey: qk.network.purchaseOrders.all });
  };
}

export function useSuggestPurchaseOrders() {
  const done = usePoDone();
  return useMutation({
    mutationFn: (body: PoSuggestRequest) => api.post<PurchaseOrder[]>('/network/purchase-orders/suggest', body),
    onSuccess: () => done(),
  });
}

export function usePatchPurchaseOrder() {
  const done = usePoDone();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: PoPatch }) => api.patch<PurchaseOrder>(`/network/purchase-orders/${enc(id)}`, body),
    onSuccess: (po) => done(po),
  });
}

export function usePoAction() {
  const done = usePoDone();
  return useMutation({
    mutationFn: ({ id, action }: { id: ID; action: PoAction }) => api.post<PurchaseOrder>(`/network/purchase-orders/${enc(id)}/${action}`),
    onSuccess: (po) => done(po),
  });
}

export function useReceivePurchaseOrder() {
  const done = usePoDone();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: PoReceive }) => api.post<PurchaseOrder>(`/network/purchase-orders/${enc(id)}/receive`, body),
    onSuccess: (po) => {
      done(po);
      void qc.invalidateQueries({ queryKey: qk.network.inventory.all });
      void qc.invalidateQueries({ queryKey: qk.network.supplierSkus.all });
    },
  });
}
