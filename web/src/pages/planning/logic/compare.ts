// Shadow planning: optimizer plan (A) vs manual plan (B), metric by metric (pure).
import type { PlanMetrics } from '@/api/types';

export type NumericMetricKey = {
  [K in keyof PlanMetrics]: PlanMetrics[K] extends number ? K : never;
}[keyof PlanMetrics];

export type Better = 'lower' | 'higher' | null;
export type DeltaTone = 'good' | 'bad' | 'neutral';

/** Metrics compared, in display order, with the direction that counts as an improvement. */
export const COMPARE_METRICS: readonly { key: NumericMetricKey; better: Better }[] = [
  { key: 'total_distance_m', better: 'lower' },
  { key: 'total_duration_s', better: 'lower' },
  { key: 'total_cost', better: 'lower' },
  { key: 'vehicles_used', better: 'lower' },
  { key: 'vehicles_available', better: null },
  { key: 'orders_planned', better: 'higher' },
  { key: 'orders_unassigned', better: 'lower' },
  { key: 'late_stops', better: 'lower' },
  { key: 'on_time_rate_planned', better: 'higher' },
  { key: 'km_per_delivery', better: 'lower' },
  { key: 'stops_per_vehicle_avg', better: 'higher' },
  { key: 'workload_stddev_stops', better: 'lower' },
  { key: 'workload_stddev_hours', better: 'lower' },
  { key: 'solver_time_s', better: null },
];

export interface CompareRow {
  key: NumericMetricKey;
  better: Better;
  a: number | null;
  b: number | null;
  /** a − b (optimizer minus manual); null when either side is missing. */
  delta: number | null;
  /** delta relative to the manual plan (b); null when b is 0 or missing. */
  relative: number | null;
  tone: DeltaTone;
}

const EPS = 1e-9;

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function deltaTone(delta: number | null, better: Better): DeltaTone {
  if (delta === null || better === null || Math.abs(delta) < EPS) return 'neutral';
  const improved = better === 'lower' ? delta < 0 : delta > 0;
  return improved ? 'good' : 'bad';
}

export function compareRows(a: PlanMetrics | null | undefined, b: PlanMetrics | null | undefined): CompareRow[] {
  return COMPARE_METRICS.map(({ key, better }) => {
    const va = num(a?.[key]);
    const vb = num(b?.[key]);
    const delta = va !== null && vb !== null ? va - vb : null;
    const relative = delta !== null && vb !== null && Math.abs(vb) > EPS ? delta / Math.abs(vb) : null;
    return { key, better, a: va, b: vb, delta, relative, tone: deltaTone(delta, better) };
  });
}

/** Sign of a delta for sentence building: -1 (A lower), 0, 1 (A higher). */
export function deltaSign(delta: number | null): -1 | 0 | 1 {
  if (delta === null || Math.abs(delta) < EPS) return 0;
  return delta < 0 ? -1 : 1;
}
