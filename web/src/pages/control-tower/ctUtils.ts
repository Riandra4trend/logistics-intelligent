// Pure helpers for the control tower (no React). Unit-tested in ctUtils.test.ts.
import type { LatLng, Route, RouteStatus, RouteStop, StopStatus, VehicleLive, VehicleLiveStatus } from '@/api/types';
import { isValidLatLng } from '@/lib/geo';

/** Routes that matter on the live map (drafts and cancelled routes are planning artefacts). */
export const LIVE_ROUTE_STATUSES: readonly RouteStatus[] = ['published', 'in_progress', 'completed'];

/** Display order of vehicle statuses (filters, legend, counts). */
export const VEHICLE_STATUSES: readonly VehicleLiveStatus[] = ['en_route', 'at_stop', 'idle', 'on_break', 'offline', 'off_duty'];

/** Display order of stop statuses (legend). */
export const STOP_STATUSES: readonly StopStatus[] = ['pending', 'en_route', 'arrived', 'completed', 'failed', 'cancelled', 'skipped'];

/** Stops that are still to be served (same set the server uses for the at-risk queue). */
const OPEN_STOP_STATUSES: readonly StopStatus[] = ['pending', 'en_route', 'arrived'];

export function isLiveRoute(route: Pick<Route, 'status'>): boolean {
  return LIVE_ROUTE_STATUSES.includes(route.status);
}

export function isOpenStop(stop: Pick<RouteStop, 'status'>): boolean {
  return OPEN_STOP_STATUSES.includes(stop.status);
}

/** Open stop whose SLA risk is at or above `minRisk`. */
export function isAtRiskStop(stop: { status: StopStatus; sla_risk?: number | null }, minRisk: number): boolean {
  return isOpenStop(stop) && typeof stop.sla_risk === 'number' && Number.isFinite(stop.sla_risk) && stop.sla_risk >= minRisk;
}

/** Stops of a route in driving order. Breaks have no customer and are not drawn. */
export function mappableStops(route: Pick<Route, 'stops'>): RouteStop[] {
  return (route.stops ?? []).filter((s) => s.kind !== 'break').sort((a, b) => a.sequence - b.sequence);
}

/**
 * `Kpis.capacity_used_pct` is a percentage (0..100; the backend computes round(100 * avg, 1)),
 * unlike the other utilisation fields which are ratios 0..1. Returns a ratio for f.percent().
 */
export function pctToRatio(pct: number | null | undefined): number | null {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  return pct / 100;
}

/** done / total as a ratio; null when there is nothing to do. */
export function ratio(done: number | null | undefined, total: number | null | undefined): number | null {
  if (!total || done === null || done === undefined || !Number.isFinite(done) || !Number.isFinite(total)) return null;
  return done / total;
}

const VEHICLE_DEFAULTS: Omit<VehicleLive, 'vehicle_id' | 'vehicle_type' | 'status'> = {
  plate_number: '',
  driver_id: null,
  driver_name: null,
  route_id: null,
  route_color: null,
  location: null,
  heading: null,
  speed_kmh: null,
  battery_pct: null,
  last_ping_at: null,
  next_stop_id: null,
  next_stop_eta: null,
  stops_done: 0,
  stops_total: 0,
  load_utilization: 0,
};

/**
 * Merge a (possibly partial) vehicle record over the last complete one we saw. The contract says
 * `vehicle.updated` carries a full VehicleLive, but a partial frame (e.g. only `{vehicle_id, status}`)
 * must not wipe the plate, driver or position from the screen until the next snapshot arrives.
 */
export function mergeVehicle(prev: VehicleLive | undefined, next: VehicleLive): VehicleLive {
  const base: Record<string, unknown> = prev ? { ...prev } : { ...VEHICLE_DEFAULTS, status: 'offline' };
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined) base[key] = value;
  }
  return base as unknown as VehicleLive;
}

export function hasLocation(v: Pick<VehicleLive, 'location'>): v is { location: LatLng } {
  return isValidLatLng(v.location);
}

/** Counts per status (every status key present, zero when absent). */
export function countByStatus(vehicles: readonly Pick<VehicleLive, 'status'>[]): Record<VehicleLiveStatus, number> {
  const out = Object.fromEntries(VEHICLE_STATUSES.map((s) => [s, 0])) as Record<VehicleLiveStatus, number>;
  for (const v of vehicles) {
    if (v.status in out) out[v.status] += 1;
  }
  return out;
}

/** Case-insensitive match on plate number and driver name. */
export function matchesVehicleQuery(v: Pick<VehicleLive, 'plate_number' | 'driver_name'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (v.plate_number ?? '').toLowerCase().includes(q) || (v.driver_name ?? '').toLowerCase().includes(q);
}

export function comparePlate(a: Pick<VehicleLive, 'plate_number'>, b: Pick<VehicleLive, 'plate_number'>): number {
  return (a.plate_number ?? '').localeCompare(b.plate_number ?? '', undefined, { numeric: true });
}
