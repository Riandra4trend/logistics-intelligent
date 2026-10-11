import { describe, expect, it } from 'vitest';
import type { PlanMetrics } from '@/api/types';
import { comparePlanMetrics, planMetricValue } from './planMetrics';
import { buildScenario, isWhatIfResult, type WhatIfFormState } from './whatIf';

const TODAY = '2026-10-05';
const base: WhatIfFormState = { date: '2026-10-04', addDrivers: '', vehicleType: '', cutoffShift: '', moveDepotTo: null, addDepotAt: null };

describe('what-if scenario form', () => {
  it('requires at least one change', () => {
    expect(buildScenario(base, TODAY)).toEqual({ scenario: null, errors: { form: 'empty' } });
    expect(buildScenario({ ...base, addDrivers: '0', cutoffShift: '0' }, TODAY).errors).toEqual({ form: 'empty' });
  });

  it('builds only the fields that change something', () => {
    expect(buildScenario({ ...base, addDrivers: '3', vehicleType: 'van' }, TODAY)).toEqual({
      scenario: { add_drivers: 3, add_vehicle_type: 'van' },
      errors: {},
    });
    // the vehicle type only applies to added drivers
    expect(buildScenario({ ...base, vehicleType: 'van', cutoffShift: '-30' }, TODAY).scenario).toEqual({ cutoff_shift_min: -30 });
    expect(
      buildScenario({ ...base, moveDepotTo: { lat: -6.9361234567, lng: 107.66041234 }, addDepotAt: { lat: -6.9, lng: 107.6 } }, TODAY)
        .scenario,
    ).toEqual({ move_depot_to: { lat: -6.936123, lng: 107.660412 }, add_depot_at: { lat: -6.9, lng: 107.6 } });
  });

  it('validates the date and the numeric limits of the server schema', () => {
    expect(buildScenario({ ...base, date: '2026-10-06', addDrivers: '1' }, TODAY).errors.date).toBe('dateFuture');
    expect(buildScenario({ ...base, date: '2026-02-30', addDrivers: '1' }, TODAY).errors.date).toBe('dateInvalid');
    expect(buildScenario({ ...base, date: TODAY, addDrivers: '1' }, TODAY).errors).toEqual({});
    expect(buildScenario({ ...base, addDrivers: '201' }, TODAY).errors.addDrivers).toBe('driversInvalid');
    expect(buildScenario({ ...base, addDrivers: '1.5' }, TODAY).errors.addDrivers).toBe('driversInvalid');
    expect(buildScenario({ ...base, addDrivers: 'x' }, TODAY).errors.addDrivers).toBe('driversInvalid');
    expect(buildScenario({ ...base, cutoffShift: '721' }, TODAY).errors.cutoffShift).toBe('cutoffInvalid');
    expect(buildScenario({ ...base, cutoffShift: '-720' }, TODAY).scenario).toEqual({ cutoff_shift_min: -720 });
    expect(buildScenario({ ...base, moveDepotTo: { lat: 95, lng: 107 } }, TODAY).errors.pins).toBe('pinInvalid');
  });
});

const metrics = (over: Partial<PlanMetrics>): PlanMetrics => ({
  total_distance_m: 100_000, total_duration_s: 36_000, total_cost: 1_000_000, vehicles_used: 5, vehicles_available: 6,
  orders_planned: 90, orders_unassigned: 2, late_stops: 4, on_time_rate_planned: 0.95, km_per_delivery: 1.1,
  stops_per_vehicle_avg: 18, workload_stddev_stops: 2, workload_stddev_hours: 0.5, solver_time_s: 15, objective: 1,
  solver: 'ortools', dock_schedule: [], ...over,
});

describe('what-if result', () => {
  it('accepts a WhatIfResult and rejects other job results', () => {
    const ok = { date: TODAY, scenario: {}, baseline: metrics({}), result: metrics({}), delta: { cost: 0 }, notes: [] };
    expect(isWhatIfResult(ok)).toBe(true);
    expect(isWhatIfResult({ ...ok, notes: undefined })).toBe(true);
    expect(isWhatIfResult({ ...ok, baseline: null })).toBe(false);
    expect(isWhatIfResult({ ...ok, delta: [] })).toBe(false);
    expect(isWhatIfResult(null)).toBe(false);
    expect(isWhatIfResult('done')).toBe(false);
  });

  it('compares baseline and scenario metric by metric', () => {
    const rows = comparePlanMetrics(metrics({}), metrics({ total_cost: 900_000, late_stops: 6 }));
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.total_cost).toMatchObject({ baseline: 1_000_000, scenario: 900_000, delta: -100_000, better: 'lower' });
    expect(byKey.late_stops.delta).toBe(2);
    expect(byKey.vehicles_used.better).toBe('neutral');
    const broken = { ...metrics({}), total_cost: 'n/a' } as unknown as PlanMetrics;
    expect(planMetricValue(broken, 'total_cost')).toBeNull();
  });
});
