// Performance analytics, replay, ETA accuracy, weekly report, what-if (LG-FR-70..73).
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, enc } from '../client';
import { qk } from '../keys';
import type { DriverMetrics, ID, Job, MetricsSummary, ReplayData, RouteMetrics, WeeklyReport } from '../types';
import type { DateRangeQuery, EtaAccuracy, WeeklyReportRequest, WhatIfRequest } from '../payloads';

function rangeReady(q: DateRangeQuery) {
  return !!q.depot_id && !!q.from && !!q.to;
}

export function useAnalyticsSummary(q: DateRangeQuery, enabled = true) {
  return useQuery({
    queryKey: qk.analytics.summary(q),
    queryFn: ({ signal }) => api.get<MetricsSummary>('/analytics/summary', { ...q }, { signal }),
    enabled: enabled && rangeReady(q),
  });
}

/** Driver names are anonymized by the server for roles without individual view (dispatcher). */
export function useDriverMetrics(q: DateRangeQuery, enabled = true) {
  return useQuery({
    queryKey: qk.analytics.drivers(q),
    queryFn: ({ signal }) => api.get<DriverMetrics[]>('/analytics/drivers', { ...q }, { signal }),
    enabled: enabled && rangeReady(q),
  });
}

export function useRouteMetrics(q: DateRangeQuery, enabled = true) {
  return useQuery({
    queryKey: qk.analytics.routes(q),
    queryFn: ({ signal }) => api.get<RouteMetrics[]>('/analytics/routes', { ...q }, { signal }),
    enabled: enabled && rangeReady(q),
  });
}

export function useReplay(routeId: ID | undefined) {
  return useQuery({
    queryKey: qk.analytics.replay(routeId ?? ''),
    queryFn: ({ signal }) => api.get<ReplayData>(`/analytics/routes/${enc(routeId!)}/replay`, undefined, { signal }),
    enabled: !!routeId,
    staleTime: 5 * 60_000,
  });
}

export function useEtaAccuracy(q: DateRangeQuery, enabled = true) {
  return useQuery({
    queryKey: qk.analytics.etaAccuracy(q),
    queryFn: ({ signal }) => api.get<EtaAccuracy>('/analytics/eta-accuracy', { ...q }, { signal }),
    enabled: enabled && rangeReady(q),
  });
}

export function useWeeklyReport() {
  return useMutation({
    mutationFn: (body: WeeklyReportRequest) => api.post<WeeklyReport>('/analytics/weekly-report', body),
  });
}

/** POST /analytics/what-if → Job (poll with useJob; result: WhatIfResult). */
export function useWhatIf() {
  return useMutation({
    mutationFn: (body: WhatIfRequest) => api.post<Job>('/analytics/what-if', body),
  });
}
