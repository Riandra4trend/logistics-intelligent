// Waves, plans, routes (LG-FR-20..26).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { ID, LocalDate, Plan, ReoptEvent, Route, RouteStop, Wave } from '../types';
import type {
  ImportManualPlanRequest,
  LiveReoptimizeRequest,
  MoveStopRequest,
  MoveStopResponse,
  PlanComparison,
  PlanCreate,
  PlanReoptimizeRequest,
  ResequenceRequest,
  ResequenceResponse,
  RouteListQuery,
  RouteVersion,
  WaveCreate,
} from '../payloads';

export const PLAN_POLL_MS = 2000;

export function isPlanActive(plan: Pick<Plan, 'status'> | null | undefined): boolean {
  return !!plan && (plan.status === 'queued' || plan.status === 'running');
}

// ---- waves --------------------------------------------------------------------------------------

export function useWaves(depotId: ID | undefined, date: LocalDate | undefined) {
  return useQuery({
    queryKey: qk.waves.list(depotId ?? '', date ?? ''),
    queryFn: ({ signal }) => api.get<Wave[]>('/waves', { depot_id: depotId, date }, { signal }),
    enabled: !!depotId && !!date,
  });
}

export function useCreateWave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WaveCreate) => api.post<Wave>('/waves', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.waves.all }),
  });
}

// ---- plans --------------------------------------------------------------------------------------

/** Plans of the day (routes without stops). */
export function usePlans(depotId: ID | undefined, date: LocalDate | undefined) {
  return useQuery({
    queryKey: qk.plans.list(depotId ?? '', date ?? ''),
    queryFn: ({ signal }) => api.get<Plan[]>('/plans', { depot_id: depotId, date }, { signal }),
    enabled: !!depotId && !!date,
    refetchInterval: (query) => ((query.state.data ?? []).some(isPlanActive) ? PLAN_POLL_MS * 2 : false),
  });
}

/** Plan with routes + stops; polled every 2 s while queued/running (WS plan.updated also patches it). */
export function usePlan(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.plans.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Plan>(`/plans/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
    refetchInterval: (query) => (isPlanActive(query.state.data) ? PLAN_POLL_MS : false),
  });
}

function setPlan(qc: ReturnType<typeof useQueryClient>, plan: Plan) {
  qc.setQueryData(qk.plans.detail(plan.id), plan);
  void qc.invalidateQueries({ queryKey: qk.plans.lists() });
}

export function useCreatePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PlanCreate) => api.post<Plan>('/plans', body),
    onSuccess: (plan) => {
      setPlan(qc, plan);
      void qc.invalidateQueries({ queryKey: qk.waves.all });
    },
  });
}

export function usePublishPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<Plan>(`/plans/${enc(id)}/publish`),
    onSuccess: (plan) => {
      setPlan(qc, plan);
      void qc.invalidateQueries({ queryKey: qk.waves.all });
      void qc.invalidateQueries({ queryKey: qk.routes.all });
      void qc.invalidateQueries({ queryKey: qk.orders.all });
      void qc.invalidateQueries({ queryKey: qk.monitor.all });
    },
  });
}

export function useDiscardPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: ID) => api.post<Plan>(`/plans/${enc(id)}/discard`),
    onSuccess: (plan) => {
      setPlan(qc, plan);
      void qc.invalidateQueries({ queryKey: qk.waves.all });
    },
  });
}

/** Draft plans only; keeps locked stops/routes; returns the plan queued again. */
export function useReoptimizePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: PlanReoptimizeRequest }) => api.post<Plan>(`/plans/${enc(id)}/reoptimize`, body),
    onSuccess: (plan) => setPlan(qc, plan),
  });
}

/** Shadow planning: upload a dispatcher's manual plan (CSV external_ref,driver_employee_code,sequence). */
export function useImportManualPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, depot_id, date, wave_id }: ImportManualPlanRequest) => {
      const form = new FormData();
      form.append('file', file);
      form.append('depot_id', depot_id);
      form.append('date', date);
      if (wave_id) form.append('wave_id', wave_id);
      return api.upload<Plan>('/plans/import-manual', form);
    },
    onSuccess: (plan) => setPlan(qc, plan),
  });
}

export function usePlanComparison(a: ID | null | undefined, b: ID | null | undefined) {
  return useQuery({
    queryKey: qk.plans.compare(a ?? '', b ?? ''),
    queryFn: ({ signal }) => api.get<PlanComparison>(`/plans/${enc(a!)}/compare/${enc(b!)}`, undefined, { signal }),
    enabled: !!a && !!b && a !== b,
  });
}

// ---- routes -------------------------------------------------------------------------------------

export function useRoutes(q: RouteListQuery, enabled = true) {
  return useQuery({
    queryKey: qk.routes.list(q),
    queryFn: ({ signal }) => api.get<Route[]>('/routes', { ...q, include_stops: q.include_stops ? true : undefined }, { signal }),
    enabled: enabled && !!q.depot_id,
  });
}

export function useRoute(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.routes.detail(id ?? ''),
    queryFn: ({ signal }) => api.get<Route>(`/routes/${enc(id!)}`, undefined, { signal }),
    enabled: !!id,
  });
}

export function useRouteVersions(id: ID | null | undefined) {
  return useQuery({
    queryKey: qk.routes.versions(id ?? ''),
    queryFn: ({ signal }) => api.get<RouteVersion[]>(`/routes/${enc(id!)}/versions`, undefined, { signal }),
    enabled: !!id,
  });
}

/** Writes fresh Route objects returned by a mutation into every cache that holds them. */
export function applyRoutesToCache(qc: ReturnType<typeof useQueryClient>, routes: Route[]) {
  const byId = new Map(routes.map((r) => [r.id, r]));
  for (const r of routes) qc.setQueryData(qk.routes.detail(r.id), r);
  qc.setQueriesData<Route[]>({ queryKey: qk.routes.lists() }, (old) =>
    Array.isArray(old)
      ? old.map((r) => {
          const fresh = byId.get(r.id);
          if (!fresh) return r;
          // list endpoints omit stops unless include_stops=true: keep the list's shape
          return r.stops?.length || !fresh.stops?.length ? fresh : { ...fresh, stops: r.stops };
        })
      : old,
  );
  qc.setQueriesData<Plan>({ queryKey: qk.plans.details() }, (old) => {
    if (!old?.routes?.some((r) => byId.has(r.id))) return old;
    return { ...old, routes: old.routes.map((r) => byId.get(r.id) ?? r) };
  });
}

export function useLockRoute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, locked }: { id: ID; locked: boolean }) => api.post<Route>(`/routes/${enc(id)}/lock`, { locked }),
    onSuccess: (route) => applyRoutesToCache(qc, [route]),
  });
}

export function useLockStop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, locked }: { id: ID; locked: boolean }) => api.post<RouteStop>(`/route-stops/${enc(id)}/lock`, { locked }),
    onSuccess: (stop) => {
      qc.setQueriesData<Plan>({ queryKey: qk.plans.details() }, (old) => {
        if (!old?.routes?.some((r) => r.id === stop.route_id)) return old;
        return {
          ...old,
          routes: old.routes.map((r) =>
            r.id === stop.route_id ? { ...r, stops: r.stops.map((s) => (s.id === stop.id ? stop : s)) } : r,
          ),
        };
      });
      void qc.invalidateQueries({ queryKey: qk.routes.detail(stop.route_id) });
      void qc.invalidateQueries({ queryKey: qk.routes.lists() });
    },
  });
}

/** POST /routes/move-stop — send expected_versions for optimistic concurrency (409 version_conflict). */
export function useMoveStop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MoveStopRequest) => api.post<MoveStopResponse>('/routes/move-stop', body),
    onSuccess: (res) => {
      applyRoutesToCache(qc, res.routes);
      void qc.invalidateQueries({ queryKey: qk.monitor.all });
      void qc.invalidateQueries({ queryKey: qk.atRisk.all });
    },
  });
}

export function useResequenceRoute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: ID; body: ResequenceRequest }) =>
      api.post<ResequenceResponse>(`/routes/${enc(id)}/resequence`, body),
    onSuccess: (res) => applyRoutesToCache(qc, [res.route]),
  });
}

/** POST /routes/reoptimize — live routes; returns a ReoptEvent for the dispatcher to review. */
export function useReoptimizeLiveRoutes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LiveReoptimizeRequest) => api.post<ReoptEvent>('/routes/reoptimize', body),
    onSuccess: (ev) => {
      qc.setQueryData(qk.reopt.detail(ev.id), ev);
      void qc.invalidateQueries({ queryKey: qk.reopt.all });
      if (ev.status === 'auto_applied' || ev.status === 'approved') void qc.invalidateQueries({ queryKey: qk.routes.all });
    },
  });
}
