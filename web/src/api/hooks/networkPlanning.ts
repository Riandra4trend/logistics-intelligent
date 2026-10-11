// Network module — tactical/operational planning: store-to-DC assignment, delivery days,
// forecasts, replenishment, transfers, scenarios, fleet loans (LG-FR-83, 90..95, 104, 110, 111, 114).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type {
  DeliverySchedule,
  FleetLoan,
  ID,
  Job,
  NetworkScenario,
  Page,
  ReplenishmentLine,
  ReplenishmentPlan,
  StoreAssignment,
  TransferSuggestion,
} from '../types';
import type {
  AppliedResponse,
  AssignmentOptimizeRequest,
  DeliveryDaysOptimizeRequest,
  ExplanationResponse,
  FleetLoanCreate,
  ForecastData,
  ForecastRequest,
  ForecastRun,
  ReplenishmentLinesQuery,
  ReplenishmentListQuery,
  ReplenishmentPlanCreate,
  ReplenishmentPlanDetail,
  ScenarioCreate,
  TransferListQuery,
  TransferSuggestRequest,
} from '../payloads';

const POLL_MS = 2000;
const isRunning = (s: string | undefined) => s === 'queued' || s === 'running';

// ---- store-to-DC assignment (LG-FR-93) ----------------------------------------------------------

export function useStoreAssignments(enabled = true) {
  return useQuery({
    queryKey: qk.network.assignments,
    queryFn: ({ signal }) => api.get<StoreAssignment[]>('/network/assignments', undefined, { signal }),
    enabled,
  });
}

/** → Job; result AssignmentOptimizeResult. */
export function useOptimizeAssignments() {
  return useMutation({
    mutationFn: (body: AssignmentOptimizeRequest) => api.post<Job>('/network/assignments/optimize', body),
  });
}

export function useApplyAssignments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: ID) => api.post<AppliedResponse>('/network/assignments/apply', { job_id: jobId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.assignments }),
  });
}

// ---- delivery days (LG-FR-94) -------------------------------------------------------------------

export function useDeliverySchedules(dcId?: ID, enabled = true) {
  return useQuery({
    queryKey: qk.network.deliveryDays(dcId),
    queryFn: ({ signal }) => api.get<DeliverySchedule[]>('/network/delivery-days', { dc_id: dcId }, { signal }),
    enabled,
  });
}

/** → Job; result DeliveryDaysOptimizeResult. */
export function useOptimizeDeliveryDays() {
  return useMutation({
    mutationFn: (body: DeliveryDaysOptimizeRequest) => api.post<Job>('/network/delivery-days/optimize', body),
  });
}

export function useApplyDeliveryDays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: ID) => api.post<AppliedResponse>('/network/delivery-days/apply', { job_id: jobId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.deliveryDaysAll }),
  });
}

// ---- forecasts (LG-FR-91) -----------------------------------------------------------------------

/** → Job; result { forecast_id }. The run appears in useForecastRuns once the job completes. */
export function useRunForecast() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ForecastRequest) => api.post<Job>('/network/forecasts', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.forecastRunsAll }),
  });
}

/** GET /network/forecasts?limit= — recent forecast runs, newest first. */
export function useForecastRuns(limit = 20, enabled = true) {
  return useQuery({
    queryKey: qk.network.forecastRuns(limit),
    queryFn: ({ signal }) => api.get<ForecastRun[]>('/network/forecasts', { limit }, { signal }),
    enabled,
  });
}

export function useForecast(id: ID | null | undefined, siteId?: ID, skuId?: ID) {
  return useQuery({
    queryKey: qk.network.forecast(id ?? '', siteId, skuId),
    queryFn: ({ signal }) =>
      api.get<ForecastData>(`/network/forecasts/${enc(id!)}`, { site_id: siteId, sku_id: skuId }, { signal }),
    enabled: !!id,
  });
}

// ---- replenishment (LG-FR-90/92/95/104/114) -----------------------------------------------------

export function useReplenishmentPlans(q: ReplenishmentListQuery = {}, enabled = true) {
  return useQuery({
    queryKey: qk.network.replenishment.list(q),
    queryFn: ({ signal }) => api.get<ReplenishmentPlan[]>('/network/replenishment/plans', { ...q }, { signal }),
    enabled,
    refetchInterval: (query) => ((query.state.data ?? []).some((p) => isRunning(p.status)) ? POLL_MS * 2 : false),
  });
}

export function useReplenishmentPlan(id: ID | undefined) {
  return useQuery({
    queryKey: qk.network.replenishment.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<ReplenishmentPlanDetail>(`/network/replenishment/plans/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
    refetchInterval: (query) => (isRunning(query.state.data?.status) ? POLL_MS : false),
  });
}

export function useReplenishmentLines(id: ID | undefined, q: ReplenishmentLinesQuery) {
  return useQuery({
    queryKey: qk.network.replenishment.lines(id ?? '', q),
    queryFn: ({ signal }) =>
      api.get<Page<ReplenishmentLine>>(`/network/replenishment/plans/${enc(id!)}/lines`, { ...q }, { signal }),
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}

export function useCreateReplenishmentPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReplenishmentPlanCreate) => api.post<ReplenishmentPlan>('/network/replenishment/plans', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.replenishment.all }),
  });
}

export function useApproveReplenishmentPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<ReplenishmentPlan>(`/network/replenishment/plans/${enc(id)}/approve`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.replenishment.all }),
  });
}

/** Gemini plain-language explanation of a replenishment plan (never sets quantities). */
export function useExplainReplenishmentPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<ExplanationResponse>(`/network/replenishment/plans/${enc(id)}/explain`),
    onSuccess: (res, id) => {
      qc.setQueryData<ReplenishmentPlanDetail>(qk.network.replenishment.detail(id), (old) =>
        old ? { ...old, explanation: res.explanation, explanation_source: res.source } : old,
      );
    },
  });
}

// ---- transfers (LG-FR-110) ----------------------------------------------------------------------

export function useTransfers(q: TransferListQuery = {}, enabled = true) {
  return useQuery({
    queryKey: qk.network.transfers.list(q),
    queryFn: ({ signal }) => api.get<TransferSuggestion[]>('/network/transfers', { ...q }, { signal }),
    enabled,
  });
}

export function useSuggestTransfers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TransferSuggestRequest) => api.post<TransferSuggestion[]>('/network/transfers/suggest', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.transfers.all }),
  });
}

export function useDecideTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: ID; decision: 'approve' | 'reject' }) =>
      api.post<TransferSuggestion>(`/network/transfers/${enc(id)}/${decision}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.transfers.all }),
  });
}

// ---- network design scenarios (LG-FR-111) -------------------------------------------------------

export function useScenarios(enabled = true) {
  return useQuery({
    queryKey: qk.network.scenarios.list(),
    queryFn: ({ signal }) => api.get<NetworkScenario[]>('/network/scenarios', undefined, { signal }),
    enabled,
    refetchInterval: (query) => ((query.state.data ?? []).some((s) => isRunning(s.status)) ? POLL_MS * 2 : false),
  });
}

export function useScenario(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.network.scenarios.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<NetworkScenario>(`/network/scenarios/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
    refetchInterval: (query) => (isRunning(query.state.data?.status) ? POLL_MS : false),
  });
}

export function useCreateScenario() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ScenarioCreate) => api.post<NetworkScenario>('/network/scenarios', body),
    onSuccess: (s) => {
      qc.setQueryData(qk.network.scenarios.detail(s.id), s);
      void qc.invalidateQueries({ queryKey: qk.network.scenarios.all });
    },
  });
}

export function useExplainScenario() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<ExplanationResponse>(`/network/scenarios/${enc(id)}/explain`),
    onSuccess: (res, id) => {
      qc.setQueryData<NetworkScenario>(qk.network.scenarios.detail(id), (old) =>
        old ? { ...old, explanation: res.explanation } : old,
      );
    },
  });
}

// ---- fleet loans (LG-FR-83) ---------------------------------------------------------------------

export function useFleetLoans(enabled = true) {
  return useQuery({
    queryKey: qk.network.fleetLoans,
    queryFn: ({ signal }) => api.get<FleetLoan[]>('/network/fleet-loans', undefined, { signal }),
    enabled,
  });
}

export function useRequestFleetLoan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: FleetLoanCreate) => api.post<FleetLoan>('/network/fleet-loans', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.network.fleetLoans }),
  });
}

export function useDecideFleetLoan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: ID; action: 'approve' | 'reject' | 'return' }) =>
      api.post<FleetLoan>(`/network/fleet-loans/${enc(id)}/${action}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.network.fleetLoans });
      void qc.invalidateQueries({ queryKey: qk.vehicles.all });
    },
  });
}
