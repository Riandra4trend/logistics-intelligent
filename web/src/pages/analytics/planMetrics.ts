// Rows of the what-if "baseline vs scenario" table (pure, unit-tested in whatIf.test.ts).
import type { PlanMetrics } from '@/api/types';
import { delta, type Better } from './compare';
import type { MetricKind } from './weekly';

export type PlanMetricKey =
  | 'total_cost'
  | 'total_distance_m'
  | 'total_duration_s'
  | 'vehicles_used'
  | 'vehicles_available'
  | 'orders_planned'
  | 'orders_unassigned'
  | 'late_stops'
  | 'on_time_rate_planned'
  | 'km_per_delivery'
  | 'stops_per_vehicle_avg'
  | 'workload_stddev_stops'
  | 'workload_stddev_hours'
  | 'solver_time_s';

export interface PlanMetricRow {
  key: PlanMetricKey;
  kind: MetricKind;
  /** Improvement direction; `neutral` for volumes that are a consequence of the scenario (vehicles, solver time). */
  better: Better;
}

/** Labels: an.whatif.metric.<key>. */
export const PLAN_METRIC_ROWS: readonly PlanMetricRow[] = [
  { key: 'total_cost', kind: 'money', better: 'lower' },
  { key: 'total_distance_m', kind: 'meters', better: 'lower' },
  { key: 'total_duration_s', kind: 'seconds', better: 'lower' },
  { key: 'vehicles_used', kind: 'count', better: 'neutral' },
  { key: 'vehicles_available', kind: 'count', better: 'neutral' },
  { key: 'orders_planned', kind: 'count', better: 'higher' },
  { key: 'orders_unassigned', kind: 'count', better: 'lower' },
  { key: 'late_stops', kind: 'count', better: 'lower' },
  { key: 'on_time_rate_planned', kind: 'ratio', better: 'higher' },
  { key: 'km_per_delivery', kind: 'km2', better: 'lower' },
  { key: 'stops_per_vehicle_avg', kind: 'decimal', better: 'neutral' },
  { key: 'workload_stddev_stops', kind: 'decimal', better: 'lower' },
  { key: 'workload_stddev_hours', kind: 'hours', better: 'lower' },
  { key: 'solver_time_s', kind: 'seconds', better: 'neutral' },
];

/** Numeric value of a metric, null when missing / not finite (Job.result is untyped at runtime). */
export function planMetricValue(m: PlanMetrics, key: PlanMetricKey): number | null {
  const v: unknown = m[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export interface PlanMetricComparison extends PlanMetricRow {
  baseline: number | null;
  scenario: number | null;
  delta: number | null;
}

export function comparePlanMetrics(baseline: PlanMetrics, scenario: PlanMetrics): PlanMetricComparison[] {
  return PLAN_METRIC_ROWS.map((row) => {
    const b = planMetricValue(baseline, row.key);
    const s = planMetricValue(scenario, row.key);
    return { ...row, baseline: b, scenario: s, delta: delta(b, s) };
  });
}
