import { describe, expect, it } from 'vitest';
import type { RouteStop, VehicleLive } from '@/api/types';
import {
  comparePlate,
  countByStatus,
  isAtRiskStop,
  isLiveRoute,
  mappableStops,
  matchesVehicleQuery,
  mergeVehicle,
  pctToRatio,
  ratio,
} from './ctUtils';
import { DEFAULT_MAP_FILTERS, sanitizeMapFilters, toggleStatus } from './filters';

const vehicle: VehicleLive = {
  vehicle_id: 'v1', plate_number: 'D 1234 AB', vehicle_type: 'motorbike', driver_id: 'drv1', driver_name: 'Budi Santoso',
  route_id: 'r1', route_color: '#2563eb', status: 'en_route', location: { lat: -6.9, lng: 107.6 }, heading: 45, speed_kmh: 20,
  battery_pct: 80, last_ping_at: '2026-10-05T03:00:00Z', next_stop_id: 's2', next_stop_eta: '2026-10-05T03:20:00Z',
  stops_done: 1, stops_total: 4, load_utilization: 0.6,
};

describe('ratios', () => {
  it('converts the KPI capacity percentage (0..100) to a ratio', () => {
    expect(pctToRatio(76)).toBeCloseTo(0.76);
    expect(pctToRatio(null)).toBeNull();
    expect(pctToRatio(Number.NaN)).toBeNull();
  });

  it('returns null when there is nothing to do', () => {
    expect(ratio(1, 4)).toBe(0.25);
    expect(ratio(0, 0)).toBeNull();
    expect(ratio(null, 4)).toBeNull();
  });
});

describe('stops and routes', () => {
  const stop = (id: string, sequence: number, extra: Partial<RouteStop> = {}) => ({ id, sequence, kind: 'delivery', ...extra }) as RouteStop;

  it('keeps live routes only', () => {
    expect(isLiveRoute({ status: 'in_progress' })).toBe(true);
    expect(isLiveRoute({ status: 'draft' })).toBe(false);
  });

  it('orders mappable stops by sequence and drops breaks', () => {
    const stops = [stop('b', 3), stop('x', 2, { kind: 'break' }), stop('a', 1)];
    expect(mappableStops({ stops }).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('flags open stops at or above the risk threshold', () => {
    expect(isAtRiskStop({ status: 'pending', sla_risk: 0.3 }, 0.3)).toBe(true);
    expect(isAtRiskStop({ status: 'completed', sla_risk: 0.9 }, 0.3)).toBe(false);
    expect(isAtRiskStop({ status: 'en_route', sla_risk: null }, 0.3)).toBe(false);
  });
});

describe('vehicles', () => {
  it('keeps the last known fields when a partial frame arrives', () => {
    const partial = { vehicle_id: 'v1', status: 'idle' } as VehicleLive;
    const merged = mergeVehicle(vehicle, partial);
    expect(merged.status).toBe('idle');
    expect(merged.plate_number).toBe('D 1234 AB');
    expect(merged.location).toEqual({ lat: -6.9, lng: 107.6 });
  });

  it('counts every status and matches plate or driver', () => {
    const counts = countByStatus([vehicle, { ...vehicle, status: 'offline' }]);
    expect(counts.en_route).toBe(1);
    expect(counts.offline).toBe(1);
    expect(counts.at_stop).toBe(0);
    expect(matchesVehicleQuery(vehicle, 'budi')).toBe(true);
    expect(matchesVehicleQuery(vehicle, 'd 1234')).toBe(true);
    expect(matchesVehicleQuery(vehicle, 'siti')).toBe(false);
    expect(comparePlate({ plate_number: 'D 2 A' }, { plate_number: 'D 10 A' })).toBeLessThan(0);
  });
});

describe('map filters', () => {
  it('sanitizes whatever localStorage holds', () => {
    expect(sanitizeMapFilters(null)).toEqual(DEFAULT_MAP_FILTERS);
    expect(sanitizeMapFilters({ hiddenStatuses: ['offline', 'bogus', 'offline'], showRoutes: 'yes', onlyAtRisk: true })).toEqual({
      hiddenStatuses: ['offline'],
      showRoutes: true,
      showStops: true,
      onlyAtRisk: true,
    });
  });

  it('toggles a vehicle status', () => {
    const hidden = toggleStatus(DEFAULT_MAP_FILTERS, 'idle');
    expect(hidden.hiddenStatuses).toEqual(['idle']);
    expect(toggleStatus(hidden, 'idle').hiddenStatuses).toEqual([]);
  });
});
