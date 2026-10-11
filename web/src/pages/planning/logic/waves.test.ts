import { describe, expect, it } from 'vitest';
import type { Plan, PlanMetrics, Shift, Wave } from '@/api/types';
import {
  comparablePlans,
  defaultComparePair,
  pickCompareB,
  pickDefaultPlanId,
  pickDefaultWave,
  plansOfWave,
  shiftsOnDuty,
  sortWaves,
} from './waves';

const metricsStub: PlanMetrics = {
  total_distance_m: 1000,
  total_duration_s: 600,
  total_cost: 10000,
  vehicles_used: 1,
  vehicles_available: 2,
  orders_planned: 3,
  orders_unassigned: 0,
  late_stops: 0,
  on_time_rate_planned: 1,
  km_per_delivery: 0.3,
  stops_per_vehicle_avg: 3,
  workload_stddev_stops: 0,
  workload_stddev_hours: 0,
  solver_time_s: 1,
  objective: 10000,
  solver: 'ortools',
  dock_schedule: [],
};

function wave(id: string, start: string, status: Wave['status'], plan_id: string | null = null): Wave {
  return { id, depot_id: 'd', date: '2026-10-05', name: id, cutoff_at: start, start_at: start, status, orders_count: 0, plan_id };
}

function plan(id: string, waveId: string, created: string, patch: Partial<Plan> = {}): Plan {
  return {
    id,
    depot_id: 'd',
    date: '2026-10-05',
    wave_id: waveId,
    source: 'optimizer',
    status: 'completed',
    job_id: null,
    progress: 1,
    params: {},
    metrics: null,
    routes: [],
    unassigned: [],
    warnings: [],
    error: null,
    created_at: created,
    created_by: null,
    published_at: null,
    ...patch,
  };
}

function shift(driver: string, start: string, status: Shift['status']): Shift {
  return {
    id: `${driver}-${start}`,
    driver_id: driver,
    driver_name: driver,
    vehicle_id: null,
    vehicle_plate: null,
    depot_id: 'd',
    date: '2026-10-05',
    start_at: start,
    end_at: start,
    status,
    actual_start_at: null,
    actual_end_at: null,
  };
}

describe('waves', () => {
  const waves = sortWaves([
    wave('sore', '2026-10-05T08:00:00Z', 'open'),
    wave('pagi', '2026-10-05T00:00:00Z', 'published'),
    wave('siang', '2026-10-05T04:00:00Z', 'planned'),
  ]);

  it('sorts by start time', () => {
    expect(waves.map((w) => w.id)).toEqual(['pagi', 'siang', 'sore']);
  });

  it('defaults to the first wave still being planned, else the last one', () => {
    expect(pickDefaultWave(waves)?.id).toBe('siang');
    expect(pickDefaultWave(waves.map((w) => ({ ...w, status: 'published' as const })))?.id).toBe('sore');
    expect(pickDefaultWave([])).toBeNull();
  });
});

describe('plans', () => {
  const plans = [
    plan('old', 'w1', '2026-10-05T00:10:00Z'),
    plan('new', 'w1', '2026-10-05T00:30:00Z', { status: 'discarded' }),
    plan('manual', 'w1', '2026-10-05T00:40:00Z', { source: 'manual' }),
    plan('other', 'w2', '2026-10-05T00:50:00Z'),
  ];

  it('lists plans of a wave newest first', () => {
    expect(plansOfWave(plans, 'w1').map((p) => p.id)).toEqual(['manual', 'new', 'old']);
    expect(plansOfWave(plans, null)).toEqual([]);
  });

  it('prefers the wave plan, then the newest live optimizer plan', () => {
    const w1 = plansOfWave(plans, 'w1');
    expect(pickDefaultPlanId({ plan_id: 'pinned' }, w1)).toBe('pinned');
    expect(pickDefaultPlanId({ plan_id: null }, w1)).toBe('old');
    expect(pickDefaultPlanId({ plan_id: null }, [plans[1]])).toBe('new');
    expect(pickDefaultPlanId(null, [])).toBeNull();
  });

  it('shows a plan that is still being computed before the wave plan', () => {
    const running = plan('running', 'w1', '2026-10-05T01:00:00Z', { status: 'running', progress: 0.4 });
    expect(pickDefaultPlanId({ plan_id: 'old' }, plansOfWave([...plans, running], 'w1'))).toBe('running');
  });

  it('picks the shadow-planning pair: optimizer vs manual', () => {
    const list = comparablePlans([
      plan('opt', 'w1', '2026-10-05T00:10:00Z', { metrics: metricsStub }),
      plan('man', 'w1', '2026-10-05T00:40:00Z', { source: 'manual', metrics: metricsStub }),
      plan('queued', 'w1', '2026-10-05T00:50:00Z', { status: 'queued' }),
    ]);
    expect(list.map((p) => p.id)).toEqual(['man', 'opt']);
    expect(defaultComparePair(list)).toEqual({ a: 'opt', b: 'man' });
    expect(defaultComparePair(list.slice(0, 1))).toEqual({ a: 'man', b: null });
    expect(defaultComparePair([])).toEqual({ a: null, b: null });
    expect(pickCompareB(list, 'man')).toBe('opt');
    expect(pickCompareB(list, null)).toBe('man');
  });
});

describe('shifts', () => {
  it('keeps available drivers once, earliest shift first', () => {
    const out = shiftsOnDuty([
      shift('budi', '2026-10-05T03:00:00Z', 'scheduled'),
      shift('ani', '2026-10-05T01:00:00Z', 'on_duty'),
      shift('budi', '2026-10-05T01:30:00Z', 'on_break'),
      shift('cici', '2026-10-05T00:00:00Z', 'cancelled'),
      shift('dodi', '2026-10-05T00:00:00Z', 'off_duty'),
    ]);
    expect(out.map((s) => `${s.driver_id}@${s.start_at.slice(11, 16)}`)).toEqual(['ani@01:00', 'budi@01:30']);
  });
});
