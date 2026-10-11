import { describe, expect, it } from 'vitest';
import type { AtRiskItem, ReoptEvent, RouteStop } from '@/api/types';
import {
  delayMinutes,
  historyEvents,
  isRouteChange,
  matchesAtRiskQuery,
  nextOrderId,
  pendingEvents,
  sameLatLng,
  skipOrderId,
  stopActionBody,
  uniqueValues,
} from './excUtils';

function ev(id: string, status: ReoptEvent['status'], created_at: string, expires_at: string | null = null): ReoptEvent {
  return {
    id, depot_id: 'd1', trigger: 'manual', trigger_ref: null, status, touched_stops: 4, requires_approval: status === 'pending_approval',
    changes: [], unassigned_order_ids: [], cost_before: 0, cost_after: 0, distance_before_m: 0, distance_after_m: 0, late_before: 0,
    late_after: 0, explanation: null, explanation_source: null, compute_ms: 10, created_at, expires_at, decided_at: null, decided_by: null,
    decision_note: null,
  };
}

describe('pendingEvents / historyEvents', () => {
  const list = [
    ev('a', 'auto_applied', '2026-10-05T01:00:00Z'),
    ev('b', 'pending_approval', '2026-10-05T02:00:00Z', '2026-10-05T02:15:00Z'),
    ev('c', 'pending_approval', '2026-10-05T02:05:00Z', '2026-10-05T02:10:00Z'),
    ev('d', 'rejected', '2026-10-05T03:00:00Z'),
    ev('e', 'pending_approval', '2026-10-05T02:30:00Z'),
  ];

  it('keeps pending proposals, earliest expiry first, no-expiry last', () => {
    expect(pendingEvents(list).map((e) => e.id)).toEqual(['c', 'b', 'e']);
    expect(pendingEvents(undefined)).toEqual([]);
  });

  it('keeps decided events, newest first', () => {
    expect(historyEvents(list).map((e) => e.id)).toEqual(['d', 'a']);
  });
});

describe('stopActionBody', () => {
  it('sends only contract keys for route changes', () => {
    expect(stopActionBody({ action: 'swap_driver', params: { to_route_id: 'r2', to_position: 2 } })).toEqual({
      action: 'swap_driver',
      to_route_id: 'r2',
      to_position: 2,
    });
    expect(stopActionBody({ action: 'move_earlier', params: { to_position: 1 } })).toEqual({ action: 'move_earlier', to_position: 1 });
  });

  it('sends template eta_changed without a message and custom with a trimmed message (notify_customer only)', () => {
    expect(stopActionBody({ action: 'notify_customer', params: { template: 'eta_changed' } })).toEqual({ action: 'notify_customer', template: 'eta_changed' });
    expect(stopActionBody({ action: 'notify_customer', params: {} }, '  ')).toEqual({ action: 'notify_customer', template: 'eta_changed' });
    expect(stopActionBody({ action: 'notify_customer', params: {} }, ' Halo ')).toEqual({ action: 'notify_customer', template: 'custom', message: 'Halo' });
    expect(stopActionBody({ action: 'move_earlier', params: {} }, 'ignored')).toEqual({ action: 'move_earlier' });
  });

  it('classifies route-changing actions', () => {
    expect(isRouteChange('swap_driver')).toBe(true);
    expect(isRouteChange('move_earlier')).toBe(true);
    expect(isRouteChange('notify_customer')).toBe(false);
  });
});

describe('matchesAtRiskQuery', () => {
  const stop = { order_ref: 'ORD-1002', customer_name: 'Maya Putri', area_name: 'Citarum', address: 'Jl. Merdeka No. 5' } as RouteStop;
  const item = { stop, driver_name: 'Budi Santoso', vehicle_plate: 'D 1234 AB' } as AtRiskItem;

  it('matches any known field, case-insensitively', () => {
    expect(matchesAtRiskQuery(item, '')).toBe(true);
    expect(matchesAtRiskQuery(item, 'ord-1002')).toBe(true);
    expect(matchesAtRiskQuery(item, 'budi')).toBe(true);
    expect(matchesAtRiskQuery(item, 'd 1234')).toBe(true);
    expect(matchesAtRiskQuery(item, 'citarum')).toBe(true);
    expect(matchesAtRiskQuery(item, 'merdeka')).toBe(true);
    expect(matchesAtRiskQuery(item, 'siti')).toBe(false);
  });
});

describe('delayMinutes', () => {
  it('rounds to whole minutes and flags sub-minute delays', () => {
    expect(delayMinutes(33.1)).toEqual({ minutes: 33, under: false });
    expect(delayMinutes(0.4)).toEqual({ minutes: 0, under: true });
    expect(delayMinutes(0)).toEqual({ minutes: 0, under: false });
    expect(delayMinutes(-3)).toEqual({ minutes: 0, under: false });
    expect(delayMinutes(Number.NaN)).toEqual({ minutes: 0, under: false });
  });
});

describe('nextOrderId', () => {
  const orders = [{ id: 'o1' }, { id: 'o2' }, { id: 'o3' }];
  it('picks the next order, else the previous one', () => {
    expect(nextOrderId(orders, 'o1')).toBe('o2');
    expect(nextOrderId(orders, 'o3')).toBe('o2');
    expect(nextOrderId([{ id: 'o1' }], 'o1')).toBeNull();
    expect(nextOrderId(orders, 'missing')).toBe('o1');
  });
});

describe('skipOrderId', () => {
  const orders = [{ id: 'o1' }, { id: 'o2' }, { id: 'o3' }];
  it('moves to the next order and wraps around', () => {
    expect(skipOrderId(orders, 'o1')).toBe('o2');
    expect(skipOrderId(orders, 'o3')).toBe('o1');
    expect(skipOrderId([{ id: 'o1' }], 'o1')).toBeNull();
  });
});

describe('misc', () => {
  it('compares coordinates and dedupes values', () => {
    expect(sameLatLng({ lat: -6.9, lng: 107.6 }, { lat: -6.9, lng: 107.6 })).toBe(true);
    expect(sameLatLng({ lat: -6.9, lng: 107.6 }, { lat: -6.9001, lng: 107.6 })).toBe(false);
    expect(sameLatLng(null, { lat: 0, lng: 0 })).toBe(false);
    expect(uniqueValues(['traffic', 'weather', 'traffic'])).toEqual(['traffic', 'weather']);
  });
});
