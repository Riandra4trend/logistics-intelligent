// Pure rules about route stops on the planning board (no React): which stops can be dragged,
// which positions accept a drop, lateness and display ordering.
import type { ISODateTime, Route, RouteStatus, RouteStop, StopKind, StopStatus } from '@/api/types';

export type BoardMode = 'plan' | 'live';

/** Stop kinds that carry an order (can be moved between routes). Breaks and depot reloads cannot. */
export const ORDER_STOP_KINDS: readonly StopKind[] = ['delivery', 'pickup', 'transfer_pickup'];

/** Statuses of stops that already happened or are being served: they pin the head of a live route. */
export const FIXED_STOP_STATUSES: readonly StopStatus[] = ['en_route', 'arrived', 'completed', 'failed'];

/** Routes shown on the live board (published to drivers, not finished). */
export const LIVE_ROUTE_STATUSES: readonly RouteStatus[] = ['published', 'in_progress'];

export function isOrderStop(stop: Pick<RouteStop, 'kind'>): boolean {
  return ORDER_STOP_KINDS.includes(stop.kind);
}

/** Frozen (next stop within 10 min / in progress, LG-FR-33) or already served. */
export function isFixedStop(stop: Pick<RouteStop, 'status' | 'frozen'>): boolean {
  return stop.frozen || FIXED_STOP_STATUSES.includes(stop.status);
}

export function isLiveRoute(route: Pick<Route, 'status'>): boolean {
  return LIVE_ROUTE_STATUSES.includes(route.status);
}

/** A route accepts edits on this board (status fits the mode and the dispatcher has not locked it). */
export function isRouteEditable(route: Pick<Route, 'status' | 'locked'>, mode: BoardMode): boolean {
  if (route.locked) return false;
  return mode === 'plan' ? route.status === 'draft' : isLiveRoute(route);
}

/** Only pending order stops that are neither locked nor frozen can be picked up. */
export function canDragStop(stop: Pick<RouteStop, 'kind' | 'status' | 'locked' | 'frozen'>): boolean {
  return isOrderStop(stop) && stop.status === 'pending' && !stop.locked && !stop.frozen;
}

/**
 * A stop card is a drop target unless it is frozen / already served (nothing can go before it) or
 * locked by the dispatcher (its slot is pinned). Positions next to a locked stop stay reachable
 * through its neighbours and the end zone.
 */
export function canDropOnStop(stop: Pick<RouteStop, 'status' | 'frozen' | 'locked'>): boolean {
  return !isFixedStop(stop) && !stop.locked;
}

/** First index a moved stop may take: right after the last frozen / served stop. */
export function minInsertIndex(stops: readonly Pick<RouteStop, 'status' | 'frozen'>[]): number {
  let last = -1;
  stops.forEach((s, i) => {
    if (isFixedStop(s)) last = i;
  });
  return last + 1;
}

/** Stops ordered by `sequence` (stable); returns the same array when it is already ordered. */
export function sortStops<S extends Pick<RouteStop, 'sequence'>>(stops: readonly S[] | null | undefined): S[] {
  const list = (stops ?? []) as S[];
  for (let i = 1; i < list.length; i++) {
    if (list[i - 1].sequence > list[i].sequence) {
      return list
        .map((s, idx) => ({ s, idx }))
        .sort((a, b) => a.s.sequence - b.s.sequence || a.idx - b.idx)
        .map((x) => x.s);
    }
  }
  return list;
}

/** Routes with their stops ordered by sequence (objects are reused when nothing changes). */
export function normalizeRoutes(routes: readonly Route[] | null | undefined): Route[] {
  return (routes ?? []).map((r) => {
    const stops = sortStops(r.stops);
    return stops === r.stops ? r : { ...r, stops };
  });
}

function toMs(iso: ISODateTime | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** The time a stop must be reached by: the earlier of its deadline and window end. */
export function stopDueAt(stop: Pick<RouteStop, 'deadline' | 'window_end'>): number | null {
  const d = toMs(stop.deadline);
  const w = toMs(stop.window_end);
  if (d === null) return w;
  if (w === null) return d;
  return Math.min(d, w);
}

/**
 * Arrival used to judge lateness: actual arrival once served, else (live board) the ETA, else the
 * planned arrival.
 */
export function stopArrivalRef(
  stop: Pick<RouteStop, 'actual_arrival' | 'eta' | 'planned_arrival'>,
  mode: BoardMode,
): ISODateTime | null {
  if (stop.actual_arrival) return stop.actual_arrival;
  if (mode === 'live' && stop.eta) return stop.eta;
  return stop.planned_arrival;
}

/** Whole minutes late (rounded up), or null when on time / unknown. */
export function lateMinutes(
  stop: Pick<RouteStop, 'actual_arrival' | 'eta' | 'planned_arrival' | 'deadline' | 'window_end'>,
  mode: BoardMode,
): number | null {
  const due = stopDueAt(stop);
  const arrival = toMs(stopArrivalRef(stop, mode));
  if (due === null || arrival === null || arrival <= due) return null;
  return Math.max(1, Math.ceil((arrival - due) / 60000));
}

/** Label for a stop in toasts / announcements: order ref, else "#sequence". */
export function stopLabel(stop: Pick<RouteStop, 'order_ref' | 'sequence'>): string {
  return stop.order_ref ?? `#${stop.sequence}`;
}

/** Live board order: routes still on the road first (server order kept), finished ones after them. */
export function sortLiveRoutes<R extends Pick<Route, 'status'>>(routes: readonly R[]): R[] {
  return [...routes.filter((r) => isLiveRoute(r)), ...routes.filter((r) => !isLiveRoute(r))];
}

/** Dispatcher locks on a board: locked routes and locked order stops (on any route). */
export function lockSummary(routes: readonly Pick<Route, 'locked' | 'stops'>[]): { lockedRoutes: number; lockedStops: number } {
  let lockedRoutes = 0;
  let lockedStops = 0;
  for (const r of routes) {
    if (r.locked) lockedRoutes++;
    for (const s of r.stops ?? []) if (s.locked && isOrderStop(s)) lockedStops++;
  }
  return { lockedRoutes, lockedStops };
}

/** Routes a re-optimisation may change: right lifecycle stage for the board mode and not locked. */
export function reoptCandidates<R extends Pick<Route, 'status' | 'locked'>>(routes: readonly R[], mode: BoardMode): R[] {
  return routes.filter((r) => isRouteEditable(r, mode));
}

/** Order stops of a route (breaks and depot reloads excluded). */
export function orderStopCount(route: Pick<Route, 'stops'>): number {
  return (route.stops ?? []).filter(isOrderStop).length;
}
