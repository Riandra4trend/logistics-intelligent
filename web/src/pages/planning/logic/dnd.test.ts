import { describe, expect, it } from 'vitest';
import { applyMove, buildMoveRequest, isBelowMidpoint, isDropRef, isNoopDrop, resolveDrop, serverPosition } from './dnd';
import { makeRoute, makeStop } from './testUtils';

const ids = (r: { stops: { id: string }[] }) => r.stops.map((s) => s.id);

describe('resolveDrop: same route (sortable semantics)', () => {
  const routes = [makeRoute('r1', ['a', 'b', 'c', 'd'])];

  it('moving down takes the hovered stop index', () => {
    const drop = resolveDrop(routes, 'a', { type: 'stop', routeId: 'r1', stopId: 'c' }, false);
    expect(drop).toMatchObject({ fromRouteId: 'r1', toRouteId: 'r1', fromIndex: 0, toIndex: 2, sameRoute: true });
    expect(buildMoveRequest(drop!, routes).to_position).toBe(3);
  });

  it('moving up takes the hovered stop index', () => {
    const drop = resolveDrop(routes, 'd', { type: 'stop', routeId: 'r1', stopId: 'b' }, true);
    expect(drop).toMatchObject({ fromIndex: 3, toIndex: 1 });
  });

  it('hovering itself is a no-op', () => {
    const drop = resolveDrop(routes, 'b', { type: 'stop', routeId: 'r1', stopId: 'b' }, false)!;
    expect(isNoopDrop(drop)).toBe(true);
  });

  it('end zone moves the stop to the last position; already last is a no-op', () => {
    const drop = resolveDrop(routes, 'b', { type: 'end', routeId: 'r1' }, false)!;
    expect(drop.toIndex).toBe(3);
    expect(isNoopDrop(drop)).toBe(false);
    expect(isNoopDrop(resolveDrop(routes, 'd', { type: 'end', routeId: 'r1' }, false)!)).toBe(true);
  });

  it('matches arrayMove when applied', () => {
    const drop = resolveDrop(routes, 'a', { type: 'stop', routeId: 'r1', stopId: 'c' }, false)!;
    expect(ids(applyMove(routes, drop)[0])).toEqual(['b', 'c', 'a', 'd']);
  });
});

describe('resolveDrop: across routes', () => {
  const routes = [makeRoute('r1', ['a', 'b']), makeRoute('r2', ['x', 'y', 'z'], { version: 7 })];

  it('inserts before the hovered stop in the upper half', () => {
    const drop = resolveDrop(routes, 'a', { type: 'stop', routeId: 'r2', stopId: 'y' }, false)!;
    expect(drop).toMatchObject({ fromRouteId: 'r1', toRouteId: 'r2', toIndex: 1, sameRoute: false });
    expect(isNoopDrop(drop)).toBe(false);
  });

  it('inserts after the hovered stop in the lower half', () => {
    const drop = resolveDrop(routes, 'a', { type: 'stop', routeId: 'r2', stopId: 'z' }, true)!;
    expect(drop.toIndex).toBe(3);
  });

  it('column and end zone append', () => {
    expect(resolveDrop(routes, 'b', { type: 'column', routeId: 'r2' }, false)!.toIndex).toBe(3);
    expect(resolveDrop(routes, 'b', { type: 'end', routeId: 'r2' }, false)!.toIndex).toBe(3);
  });

  it('works for an empty target route', () => {
    const withEmpty = [...routes, makeRoute('r3', [])];
    const drop = resolveDrop(withEmpty, 'a', { type: 'column', routeId: 'r3' }, false)!;
    expect(drop.toIndex).toBe(0);
    expect(buildMoveRequest(drop, withEmpty).to_position).toBe(1);
  });

  it('builds the move-stop body with 1-based position and both route versions', () => {
    const drop = resolveDrop(routes, 'a', { type: 'stop', routeId: 'r2', stopId: 'y' }, true)!;
    expect(buildMoveRequest(drop, routes)).toEqual({
      route_stop_id: 'a',
      to_route_id: 'r2',
      to_position: 3,
      expected_versions: { r1: 1, r2: 7 },
    });
  });

  it('sends a single expected version for a move inside one route', () => {
    const drop = resolveDrop(routes, 'x', { type: 'end', routeId: 'r2' }, false)!;
    expect(buildMoveRequest(drop, routes).expected_versions).toEqual({ r2: 7 });
  });

  it('does not count cancelled stops in the server position', () => {
    const target = makeRoute('r2', [], {
      stops: [
        makeStop('x', 1, { route_id: 'r2' }),
        makeStop('gone', 2, { route_id: 'r2', status: 'cancelled' }),
        makeStop('y', 3, { route_id: 'r2' }),
      ],
    });
    const withCancelled = [routes[0], target];
    const drop = resolveDrop(withCancelled, 'a', { type: 'stop', routeId: 'r2', stopId: 'y' }, false)!;
    expect(drop.toIndex).toBe(2);
    expect(buildMoveRequest(drop, withCancelled).to_position).toBe(2);
    expect(serverPosition(drop, undefined)).toBe(3);
  });

  it('applies the move optimistically to both routes', () => {
    const drop = resolveDrop(routes, 'a', { type: 'stop', routeId: 'r2', stopId: 'y' }, false)!;
    const next = applyMove(routes, drop);
    expect(ids(next[0])).toEqual(['b']);
    expect(ids(next[1])).toEqual(['x', 'a', 'y', 'z']);
    expect(next[1]).not.toBe(routes[1]);
    expect(routes[1].stops).toHaveLength(3); // input untouched
  });

  it('returns the input when the stop already left the source route', () => {
    const drop = resolveDrop(routes, 'a', { type: 'end', routeId: 'r2' }, false)!;
    const moved = applyMove(routes, drop);
    expect(applyMove(moved, drop)).toBe(moved);
  });

  it('returns null for unknown stops or routes', () => {
    expect(resolveDrop(routes, 'nope', { type: 'end', routeId: 'r2' }, false)).toBeNull();
    expect(resolveDrop(routes, 'a', { type: 'end', routeId: 'nope' }, false)).toBeNull();
    expect(resolveDrop(routes, 'a', { type: 'stop', routeId: 'r2', stopId: 'nope' }, false)).toBeNull();
  });
});

describe('resolveDrop: live routes keep their served / frozen head', () => {
  const live = makeRoute('r2', [], {
    status: 'in_progress',
    stops: [
      makeStop('done1', 1, { route_id: 'r2', status: 'completed' }),
      makeStop('done2', 2, { route_id: 'r2', status: 'failed' }),
      makeStop('next', 3, { route_id: 'r2', frozen: true, status: 'en_route' }),
      makeStop('p1', 4, { route_id: 'r2' }),
      makeStop('p2', 5, { route_id: 'r2' }),
    ],
  });
  const other = makeRoute('r1', ['a'], { status: 'published' });

  it('clamps an insertion before the head to the first free position', () => {
    const drop = resolveDrop([other, live], 'a', { type: 'stop', routeId: 'r2', stopId: 'done1' }, false)!;
    expect(drop.toIndex).toBe(3);
  });

  it('keeps valid positions after the head', () => {
    expect(resolveDrop([other, live], 'a', { type: 'stop', routeId: 'r2', stopId: 'p2' }, false)!.toIndex).toBe(4);
  });

  it('reordering inside a live route cannot pass the frozen stop', () => {
    const drop = resolveDrop([live], 'p2', { type: 'stop', routeId: 'r2', stopId: 'next' }, false)!;
    expect(drop.toIndex).toBe(3);
    expect(buildMoveRequest(drop, [live]).to_position).toBe(4);
  });
});

describe('helpers', () => {
  it('isBelowMidpoint compares vertical centres', () => {
    expect(isBelowMidpoint({ top: 60, height: 40 }, { top: 0, height: 100 })).toBe(true);
    expect(isBelowMidpoint({ top: 0, height: 40 }, { top: 0, height: 100 })).toBe(false);
    expect(isBelowMidpoint(null, { top: 0, height: 10 })).toBe(false);
  });

  it('isDropRef validates droppable data', () => {
    expect(isDropRef({ type: 'stop', routeId: 'r', stopId: 's' })).toBe(true);
    expect(isDropRef({ type: 'end', routeId: 'r' })).toBe(true);
    expect(isDropRef({ type: 'column', routeId: 'r' })).toBe(true);
    expect(isDropRef({ type: 'stop', routeId: 'r' })).toBe(false);
    expect(isDropRef({ sortable: {} })).toBe(false);
    expect(isDropRef(null)).toBe(false);
  });
});
