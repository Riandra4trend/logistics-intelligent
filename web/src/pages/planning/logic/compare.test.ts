import { describe, expect, it } from 'vitest';
import type { PlanMetrics } from '@/api/types';
import { compareRows, deltaSign, deltaTone } from './compare';

function metrics(patch: Partial<PlanMetrics>): PlanMetrics {
  return {
    total_distance_m: 0,
    total_duration_s: 0,
    total_cost: 0,
    vehicles_used: 0,
    vehicles_available: 0,
    orders_planned: 0,
    orders_unassigned: 0,
    late_stops: 0,
    on_time_rate_planned: 0,
    km_per_delivery: 0,
    stops_per_vehicle_avg: 0,
    workload_stddev_stops: 0,
    workload_stddev_hours: 0,
    solver_time_s: 0,
    objective: 0,
    solver: 'ortools',
    dock_schedule: [],
    ...patch,
  };
}

describe('compareRows', () => {
  const a = metrics({ total_distance_m: 90_000, total_cost: 1_000_000, late_stops: 1, on_time_rate_planned: 0.98, solver_time_s: 12 });
  const b = metrics({ total_distance_m: 100_000, total_cost: 900_000, late_stops: 1, on_time_rate_planned: 0.9, solver_time_s: 0 });
  const rows = compareRows(a, b);
  const row = (k: string) => rows.find((r) => r.key === k)!;

  it('computes a − b and the change relative to b', () => {
    expect(row('total_distance_m')).toMatchObject({ a: 90_000, b: 100_000, delta: -10_000, relative: -0.1, tone: 'good' });
  });

  it('colours by direction: lower vs higher is better, neutral metrics stay neutral', () => {
    expect(row('total_cost').tone).toBe('bad');
    expect(row('on_time_rate_planned').tone).toBe('good');
    expect(row('late_stops').tone).toBe('neutral');
    expect(row('solver_time_s').tone).toBe('neutral');
  });

  it('has no relative change when b is zero and handles missing metrics', () => {
    expect(row('vehicles_used').relative).toBeNull();
    const empty = compareRows(null, b);
    expect(empty[0]).toMatchObject({ a: null, delta: null, tone: 'neutral' });
  });

  it('never compares the non-numeric fields', () => {
    expect(rows.some((r) => (r.key as string) === 'solver' || (r.key as string) === 'dock_schedule')).toBe(false);
  });
});

describe('delta helpers', () => {
  it('deltaTone / deltaSign', () => {
    expect(deltaTone(-1, 'lower')).toBe('good');
    expect(deltaTone(1, 'lower')).toBe('bad');
    expect(deltaTone(1, 'higher')).toBe('good');
    expect(deltaTone(0, 'lower')).toBe('neutral');
    expect(deltaTone(null, 'lower')).toBe('neutral');
    expect(deltaSign(-3)).toBe(-1);
    expect(deltaSign(0)).toBe(0);
    expect(deltaSign(2)).toBe(1);
    expect(deltaSign(null)).toBe(0);
  });
});
