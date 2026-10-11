import { describe, expect, it } from 'vitest';
import {
  canDragStop,
  canDropOnStop,
  isRouteEditable,
  lateMinutes,
  lockSummary,
  minInsertIndex,
  normalizeRoutes,
  orderStopCount,
  reoptCandidates,
  sortLiveRoutes,
  sortStops,
  stopArrivalRef,
  stopLabel,
} from './stops';
import { makeRoute, makeStop } from './testUtils';

describe('drag rules', () => {
  it('only pending, unlocked, unfrozen order stops can be dragged', () => {
    expect(canDragStop(makeStop('a', 1))).toBe(true);
    expect(canDragStop(makeStop('a', 1, { kind: 'pickup' }))).toBe(true);
    expect(canDragStop(makeStop('a', 1, { kind: 'break' }))).toBe(false);
    expect(canDragStop(makeStop('a', 1, { kind: 'depot_reload' }))).toBe(false);
    expect(canDragStop(makeStop('a', 1, { locked: true }))).toBe(false);
    expect(canDragStop(makeStop('a', 1, { frozen: true }))).toBe(false);
    expect(canDragStop(makeStop('a', 1, { status: 'completed' }))).toBe(false);
  });

  it('frozen, served and locked stops are not drop targets', () => {
    expect(canDropOnStop(makeStop('a', 1))).toBe(true);
    expect(canDropOnStop(makeStop('a', 1, { locked: true }))).toBe(false);
    expect(canDropOnStop(makeStop('a', 1, { frozen: true }))).toBe(false);
    expect(canDropOnStop(makeStop('a', 1, { status: 'arrived' }))).toBe(false);
    expect(canDropOnStop(makeStop('a', 1, { status: 'cancelled' }))).toBe(true);
  });

  it('minInsertIndex skips the served / frozen head', () => {
    expect(minInsertIndex([])).toBe(0);
    expect(minInsertIndex([makeStop('a', 1), makeStop('b', 2)])).toBe(0);
    expect(minInsertIndex([makeStop('a', 1, { status: 'completed' }), makeStop('b', 2, { frozen: true }), makeStop('c', 3)])).toBe(2);
  });

  it('route editability depends on mode, status and lock', () => {
    expect(isRouteEditable(makeRoute('r', []), 'plan')).toBe(true);
    expect(isRouteEditable(makeRoute('r', [], { locked: true }), 'plan')).toBe(false);
    expect(isRouteEditable(makeRoute('r', [], { status: 'published' }), 'plan')).toBe(false);
    expect(isRouteEditable(makeRoute('r', [], { status: 'published' }), 'live')).toBe(true);
    expect(isRouteEditable(makeRoute('r', [], { status: 'in_progress' }), 'live')).toBe(true);
    expect(isRouteEditable(makeRoute('r', [], { status: 'completed' }), 'live')).toBe(false);
  });
});

describe('ordering', () => {
  it('sorts by sequence and keeps the array when already sorted', () => {
    const sorted = [makeStop('a', 1), makeStop('b', 2)];
    expect(sortStops(sorted)).toBe(sorted);
    expect(sortStops([makeStop('b', 2), makeStop('a', 1)]).map((s) => s.id)).toEqual(['a', 'b']);
    expect(sortStops(null)).toEqual([]);
  });

  it('normalizeRoutes reuses unchanged routes', () => {
    const ok = makeRoute('r1', ['a', 'b']);
    const bad = makeRoute('r2', [], { stops: [makeStop('y', 2), makeStop('x', 1)] });
    const out = normalizeRoutes([ok, bad]);
    expect(out[0]).toBe(ok);
    expect(out[1].stops.map((s) => s.id)).toEqual(['x', 'y']);
  });
});

describe('lateness', () => {
  const base = { deadline: '2026-10-05T04:00:00Z', window_end: null };

  it('is null when on time or unknown', () => {
    expect(lateMinutes(makeStop('a', 1, { ...base, planned_arrival: '2026-10-05T03:59:00Z' }), 'plan')).toBeNull();
    expect(lateMinutes(makeStop('a', 1, { ...base, planned_arrival: '2026-10-05T04:00:00Z' }), 'plan')).toBeNull();
    expect(lateMinutes(makeStop('a', 1, { planned_arrival: '2026-10-05T05:00:00Z' }), 'plan')).toBeNull();
  });

  it('uses the earlier of deadline and window end, rounding up', () => {
    const stop = makeStop('a', 1, {
      deadline: '2026-10-05T06:00:00Z',
      window_end: '2026-10-05T04:00:00Z',
      planned_arrival: '2026-10-05T04:12:30Z',
    });
    expect(lateMinutes(stop, 'plan')).toBe(13);
  });

  it('live board prefers actual arrival, then ETA', () => {
    const stop = makeStop('a', 1, { ...base, planned_arrival: '2026-10-05T03:00:00Z', eta: '2026-10-05T04:20:00Z' });
    expect(stopArrivalRef(stop, 'plan')).toBe('2026-10-05T03:00:00Z');
    expect(stopArrivalRef(stop, 'live')).toBe('2026-10-05T04:20:00Z');
    expect(lateMinutes(stop, 'live')).toBe(20);
    expect(lateMinutes({ ...stop, actual_arrival: '2026-10-05T03:50:00Z' }, 'live')).toBeNull();
  });

  it('labels stops by order ref or sequence', () => {
    expect(stopLabel(makeStop('a', 4))).toBe('REF-a');
    expect(stopLabel(makeStop('a', 4, { order_ref: null }))).toBe('#4');
  });
});

describe('board summaries', () => {
  const routes = [
    makeRoute('done', ['a'], { status: 'completed' }),
    makeRoute('live', [], {
      status: 'in_progress',
      stops: [makeStop('x', 1, { locked: true }), makeStop('brk', 2, { kind: 'break', locked: true }), makeStop('y', 3)],
    }),
    makeRoute('pub', ['b'], { status: 'published', locked: true }),
  ];

  it('sorts live routes before finished ones, keeping server order', () => {
    expect(sortLiveRoutes(routes).map((r) => r.id)).toEqual(['live', 'pub', 'done']);
  });

  it('counts locked routes and locked order stops', () => {
    expect(lockSummary(routes)).toEqual({ lockedRoutes: 1, lockedStops: 1 });
  });

  it('re-optimisation candidates are editable, unlocked routes of the mode', () => {
    expect(reoptCandidates(routes, 'live').map((r) => r.id)).toEqual(['live']);
    expect(reoptCandidates([makeRoute('d', [])], 'plan').map((r) => r.id)).toEqual(['d']);
  });

  it('counts order stops only', () => {
    expect(orderStopCount(routes[1])).toBe(2);
  });
});
