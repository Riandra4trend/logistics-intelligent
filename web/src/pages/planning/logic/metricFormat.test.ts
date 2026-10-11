import { describe, expect, it } from 'vitest';
import { createFormatters, EMPTY } from '@/lib/format';
import { formatMetric, formatMetricDelta, formatRelativeChange, solverName } from './metricFormat';

const f = createFormatters('en', 'UTC');

describe('metric formatting', () => {
  it('formats values with their unit', () => {
    expect(formatMetric('total_distance_m', 27700, f)).toBe('27.7 km');
    expect(formatMetric('total_cost', 280000, f)).toMatch(/^Rp\s?280\.000$/);
    expect(formatMetric('on_time_rate_planned', 0.8, f)).toBe('80%');
    expect(formatMetric('workload_stddev_hours', 0.5, f)).toBe('30 m');
    expect(formatMetric('vehicles_used', 2, f)).toBe('2');
    expect(formatMetric('late_stops', null, f)).toBe(EMPTY);
  });

  it('formats signed deltas', () => {
    expect(formatMetricDelta('total_distance_m', -5400, f)).toBe('−5.4 km');
    expect(formatMetricDelta('late_stops', 2, f)).toBe('+2');
    expect(formatMetricDelta('total_cost', -51000, f)).toMatch(/^−Rp\s?51\.000$/);
    expect(formatMetricDelta('late_stops', 0, f)).toBe('0');
    expect(formatMetricDelta('total_duration_s', 0, f)).toBe('0');
    expect(formatMetricDelta('late_stops', null, f)).toBe(EMPTY);
  });

  it('formats relative changes and solver names', () => {
    expect(formatRelativeChange(-0.163, f)).toBe('−16.3%');
    expect(formatRelativeChange(0, f)).toBe('0%');
    expect(formatRelativeChange(null, f)).toBe(EMPTY);
    expect(solverName('ortools')).toBe('OR-Tools');
    expect(solverName('manual')).toBe('manual');
    expect(solverName('manual', 'Manual')).toBe('Manual');
    expect(solverName('greedy')).toBe('greedy');
    expect(solverName(null)).toBe(EMPTY);
  });
});
