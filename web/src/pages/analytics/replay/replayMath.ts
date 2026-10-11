// Pure plan-vs-actual replay logic (unit-tested in replayMath.test.ts): GPS track, interpolated vehicle
// position and heading, travelled path, stop visits, time bounds, playback clock and delay classes.
import type { ID, ISODateTime, LatLng, ReplayData, RouteStop } from '@/api/types';
import { bearingDeg, isValidLatLng, lerpLatLng, type LngLat } from '@/lib/geo';
import { zonedParts } from '@/lib/time';

export type ReplayPing = ReplayData['actual']['pings'][number];
export type ReplayEvent = ReplayData['actual']['events'][number];
export type ReplayActualStop = ReplayData['actual']['stops'][number];

export interface TrackPoint extends LatLng {
  /** Epoch milliseconds. */
  t: number;
  speedKmh: number | null;
}

/** ISO timestamp → epoch ms (the server sends microseconds; Date.parse keeps milliseconds). */
export function parseTs(iso: ISODateTime | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** Valid pings sorted by time (unparsable timestamps and invalid coordinates are dropped). */
export function buildTrack(pings: readonly ReplayPing[]): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const p of pings) {
    const t = parseTs(p.ts);
    if (t === null || !isValidLatLng({ lat: p.lat, lng: p.lng })) continue;
    const speed = typeof p.speed_kmh === 'number' && Number.isFinite(p.speed_kmh) ? p.speed_kmh : null;
    out.push({ t, lat: p.lat, lng: p.lng, speedKmh: speed });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Index of the last element whose time is at or before `t` (−1 when `t` is before the first). Binary search. */
export function lastIndexAtOrBefore(times: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid].t <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

const samePlace = (a: LatLng, b: LatLng) => Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7;

/**
 * Direction of travel on segment i (point i → i+1). A stationary segment keeps the last known heading;
 * before any movement the first upcoming movement is used. null when the vehicle never moves.
 */
export function headingAt(track: readonly TrackPoint[], i: number): number | null {
  for (let j = Math.min(i, track.length - 2); j >= 0; j--) {
    if (!samePlace(track[j], track[j + 1])) return bearingDeg(track[j], track[j + 1]);
  }
  for (let j = Math.max(i + 1, 0); j < track.length - 1; j++) {
    if (!samePlace(track[j], track[j + 1])) return bearingDeg(track[j], track[j + 1]);
  }
  return null;
}

export interface ReplayPosition extends LatLng {
  heading: number | null;
  speedKmh: number | null;
  /** Index of the last ping at or before the clock (−1 while the clock is before the first ping). */
  index: number;
}

/** Vehicle position at time `t`: linear interpolation between the surrounding pings, clamped to the track ends. */
export function positionAt(track: readonly TrackPoint[], t: number): ReplayPosition | null {
  if (track.length === 0) return null;
  const i = lastIndexAtOrBefore(track, t);
  if (i < 0) {
    const p = track[0];
    return { lat: p.lat, lng: p.lng, heading: headingAt(track, 0), speedKmh: p.speedKmh, index: -1 };
  }
  if (i >= track.length - 1) {
    const p = track[track.length - 1];
    return { lat: p.lat, lng: p.lng, heading: headingAt(track, track.length - 1), speedKmh: p.speedKmh, index: track.length - 1 };
  }
  const a = track[i];
  const b = track[i + 1];
  const span = b.t - a.t;
  const frac = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 0;
  const p = lerpLatLng(a, b, frac);
  return { lat: p.lat, lng: p.lng, heading: headingAt(track, i), speedKmh: a.speedKmh, index: i };
}

/**
 * Path driven up to ping `index` as [lng, lat]. It only changes when the clock passes a ping, so the map
 * source is not rewritten on every animation frame (the vehicle marker itself moves smoothly).
 */
export function travelledPath(track: readonly TrackPoint[], index: number): LngLat[] {
  if (index < 1) return [];
  return track.slice(0, Math.min(index, track.length - 1) + 1).map((p): LngLat => [p.lng, p.lat]);
}

export interface TimeBounds {
  start: number;
  end: number;
}

/** First / last instant of the replay: pings and events together (events may precede the first ping). */
export function timeBounds(track: readonly TrackPoint[], events: readonly ReplayEvent[]): TimeBounds | null {
  let start = Infinity;
  let end = -Infinity;
  const take = (t: number) => {
    if (t < start) start = t;
    if (t > end) end = t;
  };
  for (const p of track) take(p.t);
  for (const e of events) {
    const t = parseTs(e.ts);
    if (t !== null) take(t);
  }
  return start === Infinity ? null : { start, end };
}

export const REPLAY_SPEEDS = [1, 10, 30, 60, 120] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
export const DEFAULT_REPLAY_SPEED: ReplaySpeed = 60;

/** Longest wall-clock step applied per animation frame (a background tab must not make the clock jump). */
export const MAX_FRAME_MS = 250;

export function clampTime(t: number, bounds: TimeBounds): number {
  if (!Number.isFinite(t)) return bounds.start;
  return Math.min(bounds.end, Math.max(bounds.start, t));
}

/** Clock value after `elapsedMs` of wall time at `speed`× real time, clamped to the bounds. */
export function advanceClock(t: number, elapsedMs: number, speed: number, bounds: TimeBounds): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return clampTime(t, bounds);
  return clampTime(t + Math.min(elapsedMs, MAX_FRAME_MS) * speed, bounds);
}

export interface TimedEvent extends ReplayEvent {
  t: number;
}

/** Events with a parsable timestamp, in time order. */
export function sortEvents(events: readonly ReplayEvent[]): TimedEvent[] {
  const out: TimedEvent[] = [];
  for (const e of events) {
    const t = parseTs(e.ts);
    if (t !== null) out.push({ ...e, t });
  }
  return out.sort((a, b) => a.t - b.t);
}

export interface StopVisit {
  stopId: ID;
  from: number;
  to: number;
}

/**
 * Time spent at each stop: from its `arrived` event to the last event of the same stop before the
 * next `arrived` (delivered / failed / departed / cod_collected…).
 */
export function stopVisits(events: readonly TimedEvent[]): StopVisit[] {
  const visits: StopVisit[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type !== 'arrived' || !e.stop_id) continue;
    let to = e.t;
    for (let j = i + 1; j < events.length; j++) {
      const next = events[j];
      if (next.type === 'arrived') break;
      if (next.stop_id === e.stop_id) to = next.t;
    }
    visits.push({ stopId: e.stop_id, from: e.t, to });
  }
  return visits;
}

/** The stop the vehicle is at, at time `t` (null while driving). */
export function visitAt(visits: readonly StopVisit[], t: number): StopVisit | null {
  for (const v of visits) if (t >= v.from && t <= v.to) return v;
  return null;
}

/** Delay buckets for the plan-vs-actual table: on time or early, minor (≤ threshold), major. */
export type DelayClass = 'onTime' | 'minor' | 'major';

export function delayClass(delayMin: number | null | undefined, minorMaxMin: number): DelayClass | null {
  if (delayMin === null || delayMin === undefined || !Number.isFinite(delayMin)) return null;
  if (delayMin <= 0) return 'onTime';
  return delayMin <= minorMaxMin ? 'minor' : 'major';
}

export interface ReplayStopRow extends ReplayActualStop {
  /** Planned stop details (address, order, kind, location) from `route.stops`; null when unknown. */
  stop: RouteStop | null;
}

/** Plan-vs-actual rows in planned order, joined with the route's stop details. */
export function joinReplayStops(routeStops: readonly RouteStop[], actual: readonly ReplayActualStop[]): ReplayStopRow[] {
  const byId = new Map(routeStops.map((s) => [s.id, s]));
  return actual
    .map((a) => ({ ...a, stop: byId.get(a.route_stop_id) ?? null }))
    .sort((a, b) => a.sequence_planned - b.sequence_planned);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "HH:MM:SS" wall-clock label of an epoch-ms instant in the given (depot) time zone. */
export function clockLabel(t: number, tz: string): string {
  const p = zonedParts(new Date(t), tz);
  return `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/** Epoch ms → ISO timestamp (fed to the formatters, which render it in the depot time zone). */
export function isoOf(t: number): ISODateTime {
  return new Date(t).toISOString();
}
