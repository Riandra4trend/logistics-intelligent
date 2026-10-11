// Pure drag & drop maths for the planning board: which route / position a drop means, the
// POST /routes/move-stop body, and the optimistic board state while the request is in flight.
import type { MoveStopRequest } from '@/api/payloads';
import type { RouteStop } from '@/api/types';
import { minInsertIndex } from './stops';

type StopLike = Pick<RouteStop, 'id' | 'status' | 'frozen'>;
interface RouteLike<S extends StopLike = StopLike> {
  id: string;
  stops: S[];
}

/** What the pointer / keyboard is over (stored as droppable `data` on the board). */
export type DropRef =
  | { type: 'stop'; routeId: string; stopId: string }
  | { type: 'end'; routeId: string }
  | { type: 'column'; routeId: string };

export interface ResolvedDrop {
  stopId: string;
  fromRouteId: string;
  toRouteId: string;
  /** Current 0-based index of the stop in its route. */
  fromIndex: number;
  /**
   * 0-based index the stop will have in the target route after the move (= insertion index into
   * the target's stop list without the moved stop). `to_position` = toIndex + 1.
   */
  toIndex: number;
  sameRoute: boolean;
}

export function isDropRef(value: unknown): value is DropRef {
  if (!value || typeof value !== 'object') return false;
  const v = value as { type?: unknown; routeId?: unknown; stopId?: unknown };
  if (typeof v.routeId !== 'string') return false;
  if (v.type === 'stop') return typeof v.stopId === 'string';
  return v.type === 'end' || v.type === 'column';
}

/**
 * Resolve a drop:
 *  - same route, over a stop → sortable semantics (the stop takes the hovered stop's index, which is
 *    exactly what the in-column preview shows);
 *  - another route, over a stop → insert before it, or after it when `placeAfter` (pointer below
 *    the middle of the hovered card);
 *  - over the column / its end zone → last position.
 * The index is clamped after the frozen / served head of a live route.
 * Returns null when the stop or the target route is unknown.
 */
export function resolveDrop(routes: readonly RouteLike[], activeStopId: string, over: DropRef, placeAfter: boolean): ResolvedDrop | null {
  const from = routes.find((r) => r.stops.some((s) => s.id === activeStopId));
  const to = routes.find((r) => r.id === over.routeId);
  if (!from || !to) return null;
  const fromIndex = from.stops.findIndex((s) => s.id === activeStopId);
  const sameRoute = from.id === to.id;
  const others = sameRoute ? to.stops.filter((s) => s.id !== activeStopId) : to.stops;

  let index: number;
  if (over.type === 'stop') {
    if (sameRoute) {
      const overIndex = to.stops.findIndex((s) => s.id === over.stopId);
      if (overIndex === -1) return null;
      index = overIndex;
    } else {
      const overIndex = others.findIndex((s) => s.id === over.stopId);
      if (overIndex === -1) return null;
      index = overIndex + (placeAfter ? 1 : 0);
    }
  } else {
    index = others.length;
  }
  index = Math.min(Math.max(index, minInsertIndex(others)), others.length);
  return { stopId: activeStopId, fromRouteId: from.id, toRouteId: to.id, fromIndex, toIndex: index, sameRoute };
}

/** Dropping a stop back where it was. */
export function isNoopDrop(drop: ResolvedDrop): boolean {
  return drop.sameRoute && drop.toIndex === drop.fromIndex;
}

/** True when the dragged card's vertical centre is below the hovered card's centre. */
export function isBelowMidpoint(
  active: { top: number; height: number } | null | undefined,
  over: { top: number; height: number } | null | undefined,
): boolean {
  if (!active || !over) return false;
  return active.top + active.height / 2 > over.top + over.height / 2;
}

interface VersionedRoute {
  id: string;
  version: number;
  stops?: readonly Pick<RouteStop, 'id' | 'status'>[];
}

/**
 * 1-based `to_position` as the server counts it: the server positions the stop among the target's
 * stops without the moved one and without cancelled stops (which still show on the board).
 */
export function serverPosition(drop: ResolvedDrop, targetStops: readonly Pick<RouteStop, 'id' | 'status'>[] | undefined): number {
  if (!targetStops) return drop.toIndex + 1;
  const others = targetStops.filter((s) => s.id !== drop.stopId);
  const end = Math.min(Math.max(drop.toIndex, 0), others.length);
  let before = 0;
  for (let i = 0; i < end; i++) if (others[i].status !== 'cancelled') before++;
  return before + 1;
}

/** POST /routes/move-stop body; expected_versions guards both routes against concurrent edits. */
export function buildMoveRequest(drop: ResolvedDrop, routes: readonly VersionedRoute[]): MoveStopRequest {
  const routeOf = (id: string) => routes.find((r) => r.id === id);
  const expected: Record<string, number> = {};
  const from = routeOf(drop.fromRouteId);
  const to = routeOf(drop.toRouteId);
  if (from) expected[from.id] = from.version;
  if (to) expected[to.id] = to.version;
  return {
    route_stop_id: drop.stopId,
    to_route_id: drop.toRouteId,
    to_position: serverPosition(drop, to?.stops),
    expected_versions: expected,
  };
}

/** Board state with the move applied (optimistic display while the request is in flight). */
export function applyMove<S extends { id: string }, R extends { id: string; stops: S[] }>(routes: R[], drop: ResolvedDrop): R[] {
  const from = routes.find((r) => r.id === drop.fromRouteId);
  const stop = from?.stops.find((s) => s.id === drop.stopId);
  if (!from || !stop || !routes.some((r) => r.id === drop.toRouteId)) return routes;
  return routes.map((r) => {
    if (r.id !== drop.fromRouteId && r.id !== drop.toRouteId) return r;
    let stops = r.stops;
    if (r.id === drop.fromRouteId) stops = stops.filter((s) => s.id !== drop.stopId);
    if (r.id === drop.toRouteId) {
      stops = stops.slice();
      stops.splice(Math.min(Math.max(drop.toIndex, 0), stops.length), 0, stop);
    }
    return { ...r, stops };
  });
}
