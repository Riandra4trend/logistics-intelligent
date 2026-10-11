// Pure helpers for replenishment trips (LG-FR-92/95): display order and colours, map lines,
// dock-schedule (Gantt) layout and a time axis aligned to the source site's wall clock.
import type { ID, LatLng, TempZone, TruckTrip } from '@/api/types';
import { categoricalColor } from '@/lib/status';
import { tzOffsetMinutes } from '@/lib/time';

export type TripStop = TruckTrip['stops'][number];

const ts = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);

/** Trips in display order: departure time, then plate, then trip number. */
export function sortTrips(trips: readonly TruckTrip[]): TruckTrip[] {
  return [...trips].sort(
    (a, b) =>
      (ts(a.departure_at) || 0) - (ts(b.departure_at) || 0) ||
      a.vehicle_plate.localeCompare(b.vehicle_plate) ||
      a.trip_no - b.trip_no,
  );
}

/** One categorical colour per trip (same colour in the table, on the map and in the dock schedule). */
export function tripColors(sorted: readonly TruckTrip[]): Map<ID, string> {
  return new Map(sorted.map((t, i) => [t.id, categoricalColor(i)] as const));
}

export function orderedStops(trip: TruckTrip): TripStop[] {
  return [...trip.stops].sort((a, b) => a.sequence - b.sequence);
}

/** Straight-line fallback (source → stops → source) when the trip has no encoded geometry. */
export function tripPoints(trip: TruckTrip, source: LatLng | null | undefined): LatLng[] {
  const stops = orderedStops(trip).map((s) => s.location);
  return source ? [source, ...stops, source] : stops;
}

/** Cases on a stop, per zone and in total. */
export function stopCases(stop: TripStop): { total: number; byZone: [TempZone, number][] } {
  const byZone = (Object.entries(stop.cases) as [TempZone, number | undefined][])
    .filter((e): e is [TempZone, number] => typeof e[1] === 'number' && e[1] > 0);
  return { total: byZone.reduce((s, [, n]) => s + n, 0), byZone };
}

export function tripCases(trip: TruckTrip): number {
  return trip.stops.reduce((s, st) => s + stopCases(st).total, 0);
}

/** Load sequence in loading order (position 1 is loaded first, i.e. deepest in the truck). */
export function loadOrder(trip: TruckTrip): TruckTrip['load_sequence'] {
  return [...trip.load_sequence].sort((a, b) => a.position - b.position);
}

// ---- dock schedule (Gantt) ------------------------------------------------------------------------

export interface GanttBar {
  trip: TruckTrip;
  /** Loading start (epoch ms); departure when the solver gave no loading start. */
  start: number;
  /** Departure (epoch ms). */
  end: number;
  lane: number;
  /** True when load_start_at is missing: the bar marks the departure slot only. */
  noLoadStart: boolean;
}

export interface GanttRow {
  dock: number | null;
  lanes: number;
  bars: GanttBar[];
}

export interface GanttGroup {
  sourceSiteId: ID;
  rows: GanttRow[];
  min: number;
  max: number;
  trips: number;
}

/** Minimum visual length used to keep zero-length bars from sharing a lane. */
const MIN_LANE_MS = 10 * 60_000;

/** Rows = docks (ascending, "no dock" last) per source site; overlapping slots on one dock get extra lanes. */
export function ganttGroups(trips: readonly TruckTrip[]): GanttGroup[] {
  const bySource = new Map<ID, TruckTrip[]>();
  for (const t of trips) {
    const list = bySource.get(t.source_site_id) ?? [];
    list.push(t);
    bySource.set(t.source_site_id, list);
  }
  const groups: GanttGroup[] = [];
  for (const [sourceSiteId, list] of bySource) {
    const byDock = new Map<number | null, GanttBar[]>();
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const trip of list) {
      const dep = ts(trip.departure_at);
      if (!Number.isFinite(dep)) continue;
      const load = ts(trip.load_start_at);
      const hasLoad = Number.isFinite(load) && load <= dep;
      const bar: GanttBar = { trip, start: hasLoad ? load : dep, end: dep, lane: 0, noLoadStart: !hasLoad };
      const dock = trip.dock ?? null;
      const bars = byDock.get(dock) ?? [];
      bars.push(bar);
      byDock.set(dock, bars);
      min = Math.min(min, bar.start);
      max = Math.max(max, bar.end);
    }
    if (byDock.size === 0) continue;
    const rows: GanttRow[] = [...byDock.entries()]
      .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a - b))
      .map(([dock, bars]) => {
        const sorted = [...bars].sort((a, b) => a.start - b.start || a.end - b.end);
        const laneEnds: number[] = [];
        for (const bar of sorted) {
          const visualEnd = Math.max(bar.end, bar.start + MIN_LANE_MS);
          let lane = laneEnds.findIndex((end) => end <= bar.start);
          if (lane < 0) {
            lane = laneEnds.length;
            laneEnds.push(visualEnd);
          } else {
            laneEnds[lane] = visualEnd;
          }
          bar.lane = lane;
        }
        return { dock, lanes: Math.max(1, laneEnds.length), bars: sorted };
      });
    groups.push({ sourceSiteId, rows, min, max, trips: list.length });
  }
  return groups;
}

// ---- time axis ------------------------------------------------------------------------------------

/** Tick steps in minutes; all divide a day so ticks land on round wall-clock times. */
const STEPS_MIN = [15, 30, 60, 120, 180, 240, 360, 720, 1440];

export interface TimeAxis {
  start: number;
  end: number;
  ticks: number[];
  stepMs: number;
}

/**
 * Axis covering [min, max] with ticks on round wall-clock times of `tz` (at most ~`maxTicks` ticks).
 */
export function timeAxis(min: number, max: number, tz: string, maxTicks = 12): TimeAxis {
  const lo = Number.isFinite(min) ? min : Date.now();
  const hi = Number.isFinite(max) && max > lo ? max : lo + 60 * 60_000;
  const span = hi - lo;
  const stepMin = STEPS_MIN.find((s) => span / (s * 60_000) <= maxTicks) ?? 1440;
  const step = stepMin * 60_000;
  const off = tzOffsetMinutes(new Date(lo), tz) * 60_000;
  const start = Math.floor((lo + off) / step) * step - off;
  let end = Math.ceil((hi + off) / step) * step - off;
  if (end <= start) end = start + step;
  const ticks: number[] = [];
  for (let t = start; t <= end; t += step) ticks.push(t);
  return { start, end, ticks, stepMs: step };
}

/** Position of an instant on the axis, in percent (clamped to 0..100). */
export function axisPct(axis: TimeAxis, t: number): number {
  const span = axis.end - axis.start;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((t - axis.start) / span) * 100));
}
