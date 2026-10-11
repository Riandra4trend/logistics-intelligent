import { describe, expect, it } from 'vitest';
import type { RouteStop } from '@/api/types';
import {
  advanceClock,
  buildTrack,
  clampTime,
  clockLabel,
  delayClass,
  headingAt,
  joinReplayStops,
  lastIndexAtOrBefore,
  MAX_FRAME_MS,
  positionAt,
  sortEvents,
  stopVisits,
  timeBounds,
  travelledPath,
  visitAt,
  type ReplayEvent,
} from './replayMath';

const T0 = Date.parse('2026-09-28T00:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

// A vehicle driving north (lat increases), pausing, then east (lng increases).
const pings = [
  { ts: at(60), lat: -6.91, lng: 107.6, speed_kmh: 30 },
  { ts: at(0), lat: -6.92, lng: 107.6, speed_kmh: 30 }, // out of order on purpose
  { ts: at(120), lat: -6.91, lng: 107.6, speed_kmh: 0 }, // stationary
  { ts: at(180), lat: -6.91, lng: 107.61, speed_kmh: 25 },
  { ts: 'not-a-date', lat: -6.9, lng: 107.6, speed_kmh: 10 },
  { ts: at(240), lat: 999, lng: 107.6, speed_kmh: 10 },
];

describe('replay track', () => {
  it('drops invalid pings and sorts by time (microsecond timestamps parse)', () => {
    const track = buildTrack(pings);
    expect(track.map((p) => p.t - T0)).toEqual([0, 60_000, 120_000, 180_000]);
    expect(buildTrack([{ ts: '2026-09-28T00:27:41.257325Z', lat: -6.9, lng: 107.6, speed_kmh: null }])[0]).toMatchObject({
      t: Date.parse('2026-09-28T00:27:41.257Z'),
      speedKmh: null,
    });
  });

  it('finds the last point at or before a time', () => {
    const track = buildTrack(pings);
    expect(lastIndexAtOrBefore(track, T0 - 1)).toBe(-1);
    expect(lastIndexAtOrBefore(track, T0)).toBe(0);
    expect(lastIndexAtOrBefore(track, T0 + 59_999)).toBe(0);
    expect(lastIndexAtOrBefore(track, T0 + 60_000)).toBe(1);
    expect(lastIndexAtOrBefore(track, T0 + 999_999)).toBe(3);
    expect(lastIndexAtOrBefore([], T0)).toBe(-1);
  });

  it('interpolates the position linearly between pings', () => {
    const track = buildTrack(pings);
    const mid = positionAt(track, T0 + 30_000)!;
    expect(mid.lat).toBeCloseTo(-6.915, 9);
    expect(mid.lng).toBeCloseTo(107.6, 9);
    expect(mid.index).toBe(0);
    expect(mid.heading).toBeCloseTo(0, 3); // north
    const east = positionAt(track, T0 + 150_000)!;
    expect(east.lng).toBeCloseTo(107.605, 9);
    expect(east.heading).toBeCloseTo(90, 0); // east
  });

  it('keeps the last heading while stationary and clamps to the track ends', () => {
    const track = buildTrack(pings);
    // segment 1 (60 s → 120 s) does not move: heading stays north
    expect(positionAt(track, T0 + 90_000)!.heading).toBeCloseTo(0, 3);
    expect(headingAt(track, 1)).toBeCloseTo(0, 3);
    const before = positionAt(track, T0 - 10_000)!;
    expect(before).toMatchObject({ lat: -6.92, lng: 107.6, index: -1 });
    const after = positionAt(track, T0 + 10_000_000)!;
    expect(after).toMatchObject({ lat: -6.91, lng: 107.61, index: 3 });
    expect(after.heading).toBeCloseTo(90, 0);
  });

  it('handles empty and single-ping tracks', () => {
    expect(positionAt([], T0)).toBeNull();
    const single = buildTrack([{ ts: at(0), lat: -6.9, lng: 107.6, speed_kmh: null }]);
    expect(positionAt(single, T0 + 5_000)).toEqual({ lat: -6.9, lng: 107.6, heading: null, speedKmh: null, index: 0 });
    expect(travelledPath(single, 0)).toEqual([]);
  });

  it('returns the travelled path up to the current ping', () => {
    const track = buildTrack(pings);
    expect(travelledPath(track, -1)).toEqual([]);
    expect(travelledPath(track, 1)).toEqual([
      [107.6, -6.92],
      [107.6, -6.91],
    ]);
    expect(travelledPath(track, 99)).toHaveLength(4);
  });
});

describe('replay clock', () => {
  const events: ReplayEvent[] = [
    { ts: at(-60), type: 'shift_start', stop_id: null, location: null },
    { ts: at(300), type: 'delivered', stop_id: 's1', location: null },
  ];

  it('spans pings and events', () => {
    const track = buildTrack(pings);
    expect(timeBounds(track, events)).toEqual({ start: T0 - 60_000, end: T0 + 300_000 });
    expect(timeBounds([], [])).toBeNull();
    expect(timeBounds([], [{ ts: 'x', type: 'arrived', stop_id: null, location: null }])).toBeNull();
  });

  it('advances at the playback speed, caps long frames and clamps to the bounds', () => {
    const b = { start: 0, end: 600_000 };
    expect(advanceClock(0, 100, 60, b)).toBe(6_000);
    expect(advanceClock(0, 5_000, 1, b)).toBe(MAX_FRAME_MS);
    expect(advanceClock(599_000, 200, 120, b)).toBe(600_000);
    expect(advanceClock(10, -5, 60, b)).toBe(10);
    expect(clampTime(-5, b)).toBe(0);
    expect(clampTime(Number.NaN, b)).toBe(0);
  });

  it('labels the clock in the depot time zone', () => {
    expect(clockLabel(Date.parse('2026-09-28T00:27:41.257Z'), 'Asia/Jakarta')).toBe('07:27:41');
    expect(clockLabel(Date.parse('2026-09-28T23:05:09Z'), 'Asia/Makassar')).toBe('07:05:09');
  });
});

describe('stop visits', () => {
  const ev = sortEvents([
    { ts: at(120), type: 'delivered', stop_id: 's1', location: null },
    { ts: at(60), type: 'arrived', stop_id: 's1', location: null },
    { ts: at(130), type: 'departed', stop_id: 's1', location: null },
    { ts: at(400), type: 'arrived', stop_id: 's2', location: null },
    { ts: at(500), type: 'break_start', stop_id: null, location: null },
    { ts: 'bad', type: 'arrived', stop_id: 's3', location: null },
  ]);

  it('sorts events and drops unparsable timestamps', () => {
    expect(ev.map((e) => e.type)).toEqual(['arrived', 'delivered', 'departed', 'arrived', 'break_start']);
  });

  it('builds visits from arrival to the last event of the same stop', () => {
    const visits = stopVisits(ev);
    expect(visits).toEqual([
      { stopId: 's1', from: T0 + 60_000, to: T0 + 130_000 },
      { stopId: 's2', from: T0 + 400_000, to: T0 + 400_000 },
    ]);
    expect(visitAt(visits, T0 + 100_000)?.stopId).toBe('s1');
    expect(visitAt(visits, T0 + 200_000)).toBeNull();
  });
});

describe('plan vs actual rows', () => {
  it('classifies delays against the minor threshold', () => {
    expect(delayClass(-3, 10)).toBe('onTime');
    expect(delayClass(0, 10)).toBe('onTime');
    expect(delayClass(9.9, 10)).toBe('minor');
    expect(delayClass(10, 10)).toBe('minor');
    expect(delayClass(13.2, 10)).toBe('major');
    expect(delayClass(null, 10)).toBeNull();
    expect(delayClass(Number.NaN, 10)).toBeNull();
  });

  it('joins planned stop details and sorts by planned sequence', () => {
    const stop = { id: 's2', order_ref: 'ORD-2' } as RouteStop;
    const rows = joinReplayStops(
      [stop],
      [
        { route_stop_id: 's2', sequence_planned: 2, sequence_actual: 1, planned_arrival: null, actual_arrival: null, delay_min: null, status: 'completed' },
        { route_stop_id: 'gone', sequence_planned: 1, sequence_actual: null, planned_arrival: null, actual_arrival: null, delay_min: null, status: 'skipped' },
      ],
    );
    expect(rows.map((r) => r.route_stop_id)).toEqual(['gone', 's2']);
    expect(rows[0].stop).toBeNull();
    expect(rows[1].stop?.order_ref).toBe('ORD-2');
  });
});
