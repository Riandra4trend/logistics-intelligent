// Display formatting of PlanMetrics values and deltas (pure; formatters come from useFormat()).
import { EMPTY, type Formatters } from '@/lib/format';
import type { NumericMetricKey } from './compare';

const EPS = 1e-9;

function isNum(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** One metric value with its unit. */
export function formatMetric(key: NumericMetricKey, value: number | null | undefined, f: Formatters): string {
  if (!isNum(value)) return EMPTY;
  switch (key) {
    case 'total_distance_m':
      return f.distance(value);
    case 'total_duration_s':
    case 'solver_time_s':
      return f.duration(value);
    case 'workload_stddev_hours':
      return f.duration(value * 3600);
    case 'total_cost':
      return f.money(value);
    case 'on_time_rate_planned':
      return f.percent(value, 1);
    case 'km_per_delivery':
      return f.km(value, 2);
    case 'stops_per_vehicle_avg':
    case 'workload_stddev_stops':
      return f.number(value, 1);
    default:
      return f.number(value);
  }
}

/** Signed difference with the metric's unit: "+5,4 km", "−Rp 51.000"; no difference is a plain "0". */
export function formatMetricDelta(key: NumericMetricKey, delta: number | null | undefined, f: Formatters): string {
  if (!isNum(delta)) return EMPTY;
  if (Math.abs(delta) < EPS) return '0';
  if (key === 'total_cost') return f.moneyDelta(delta);
  return `${delta > 0 ? '+' : '−'}${formatMetric(key, Math.abs(delta), f)}`;
}

/** Signed relative change: "+12,5%", "−3%". */
export function formatRelativeChange(relative: number | null | undefined, f: Formatters): string {
  if (!isNum(relative)) return EMPTY;
  if (Math.abs(relative) < 0.0005) return f.percent(0);
  return `${relative > 0 ? '+' : '−'}${f.percent(Math.abs(relative), 1)}`;
}

/**
 * Solver product name; unknown names are shown as sent. `manualLabel` replaces the "manual" marker
 * the server puts on imported (shadow) plans.
 */
export function solverName(solver: string | null | undefined, manualLabel?: string): string {
  switch (solver) {
    case 'ortools':
      return 'OR-Tools';
    case 'pyvrp':
      return 'PyVRP';
    case 'manual':
      return manualLabel ?? solver;
    default:
      return solver || EMPTY;
  }
}
