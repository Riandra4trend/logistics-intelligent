// WebSocket frame → TanStack Query cache reducer. Pure with respect to the QueryClient passed in,
// so it is unit-tested against a real QueryClient (src/api/wsHandlers.test.ts).
//
// Policy per frame type (docs/API.md §8):
//   vehicle.updated  → upsert the vehicle in place in the live-vehicles snapshot
//   stop.updated     → patch the stop inside cached routes / plans / at-risk items
//   route.updated    → refetch that route (and lists/plans holding an older version)
//   plan.updated     → patch status/progress; refetch when the plan reaches a terminal state
//   alert.*          → insert/replace/remove in every cached alert list whose filter matches
//   reopt.*          → upsert proposals in matching lists + detail
//   kpi.updated      → replace KPI snapshot
//   order.updated    → patch status in lists; refetch the order detail
//   qc.updated       → refetch the quick-commerce board
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { qk } from './keys';
import type { AlertListQuery, ReoptListQuery, WsFrame } from './payloads';
import type {
  Alert,
  AtRiskItem,
  ID,
  Order,
  Page,
  Plan,
  ReoptEvent,
  Route,
  RouteStop,
  StopStatus,
  VehicleLive,
} from './types';

const CLOSED_STOP_STATUSES: StopStatus[] = ['completed', 'failed', 'cancelled', 'skipped'];
const TERMINAL_PLAN_STATUSES = ['completed', 'failed', 'published', 'discarded'];

/** Replace `stop` inside a route; returns the same object when the route does not hold it. */
export function replaceStopInRoute(route: Route, stop: RouteStop): Route {
  if (route.id !== stop.route_id || !route.stops?.length) return route;
  const idx = route.stops.findIndex((s) => s.id === stop.id);
  if (idx === -1) return route;
  const stops = route.stops.slice();
  stops[idx] = stop;
  return { ...route, stops };
}

function mapIfChanged<T>(arr: T[], fn: (item: T) => T): T[] {
  let changed = false;
  const out = arr.map((item) => {
    const next = fn(item);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? out : arr;
}

function upsertVehicleIn(old: VehicleLive[] | undefined, vehicle: VehicleLive): VehicleLive[] | undefined {
  if (!Array.isArray(old)) return old; // no snapshot yet → the next fetch brings it
  const idx = old.findIndex((v) => v.vehicle_id === vehicle.vehicle_id);
  if (idx === -1) return [...old, vehicle];
  const next = old.slice();
  next[idx] = vehicle;
  return next;
}

function upsertVehicle(qc: QueryClient, depotId: ID | undefined, vehicle: VehicleLive) {
  if (depotId) {
    qc.setQueryData<VehicleLive[]>(qk.monitor.vehicles(depotId), (old) => upsertVehicleIn(old, vehicle));
    return;
  }
  // Frame without depot_id: only update snapshots that already contain this vehicle.
  for (const [key, list] of qc.getQueriesData<VehicleLive[]>({ queryKey: [...qk.monitor.all, 'vehicles'] })) {
    if (Array.isArray(list) && list.some((v) => v.vehicle_id === vehicle.vehicle_id)) {
      qc.setQueryData<VehicleLive[]>(key, upsertVehicleIn(list, vehicle));
    }
  }
}

function patchStop(qc: QueryClient, stop: RouteStop) {
  qc.setQueryData<Route>(qk.routes.detail(stop.route_id), (old) => (old ? replaceStopInRoute(old, stop) : old));
  qc.setQueriesData<Route[]>({ queryKey: qk.routes.lists() }, (old) =>
    Array.isArray(old) ? mapIfChanged(old, (r) => replaceStopInRoute(r, stop)) : old,
  );
  qc.setQueriesData<Plan>({ queryKey: qk.plans.details() }, (old) => {
    if (!old || !Array.isArray(old.routes)) return old;
    const routes = mapIfChanged(old.routes, (r) => replaceStopInRoute(r, stop));
    return routes === old.routes ? old : { ...old, routes };
  });
  const closed = CLOSED_STOP_STATUSES.includes(stop.status);
  qc.setQueriesData<AtRiskItem[]>({ queryKey: qk.atRisk.all }, (old) => {
    if (!Array.isArray(old)) return old;
    if (!old.some((i) => i.stop.id === stop.id)) return old;
    if (closed) return old.filter((i) => i.stop.id !== stop.id);
    return old.map((i) => (i.stop.id === stop.id ? { ...i, stop } : i));
  });
}

function routeIsOlder(r: Route | undefined, routeId: ID, version: number): boolean {
  return !!r && r.id === routeId && (r.version ?? 0) < version;
}

function onRouteUpdated(qc: QueryClient, data: { route_id: ID; version: number }) {
  const detail = qc.getQueryData<Route>(qk.routes.detail(data.route_id));
  if (!detail || detail.version < data.version) {
    void qc.invalidateQueries({ queryKey: qk.routes.detail(data.route_id), exact: true });
  }
  void qc.invalidateQueries({ queryKey: qk.routes.versions(data.route_id), exact: true });
  const lists = qc.getQueriesData<Route[]>({ queryKey: qk.routes.lists() });
  let known = false;
  for (const [key, list] of lists) {
    if (!Array.isArray(list)) continue;
    if (list.some((r) => r.id === data.route_id)) known = true;
    if (list.some((r) => routeIsOlder(r, data.route_id, data.version))) {
      void qc.invalidateQueries({ queryKey: key, exact: true });
    }
  }
  // A route no cached list knows yet (e.g. created by a re-optimization): refresh the lists.
  if (!known && lists.length > 0) void qc.invalidateQueries({ queryKey: qk.routes.lists() });
  for (const [key, plan] of qc.getQueriesData<Plan>({ queryKey: qk.plans.details() })) {
    if (plan?.routes?.some((r) => routeIsOlder(r, data.route_id, data.version))) {
      void qc.invalidateQueries({ queryKey: key, exact: true });
    }
  }
}

function onPlanUpdated(qc: QueryClient, data: { plan_id: ID; status: Plan['status']; progress: number }) {
  const before = qc.getQueryData<Plan>(qk.plans.detail(data.plan_id));
  qc.setQueryData<Plan>(qk.plans.detail(data.plan_id), (old) =>
    old ? { ...old, status: data.status, progress: data.progress } : old,
  );
  qc.setQueriesData<Plan[]>({ queryKey: qk.plans.lists() }, (old) =>
    Array.isArray(old)
      ? mapIfChanged(old, (p) => (p.id === data.plan_id ? { ...p, status: data.status, progress: data.progress } : p))
      : old,
  );
  const becameTerminal = TERMINAL_PLAN_STATUSES.includes(data.status) && before?.status !== data.status;
  if (becameTerminal || !before) {
    void qc.invalidateQueries({ queryKey: qk.plans.detail(data.plan_id), exact: true });
  }
  if (becameTerminal) {
    void qc.invalidateQueries({ queryKey: qk.plans.lists() });
    void qc.invalidateQueries({ queryKey: qk.waves.all });
    if (data.status === 'published') void qc.invalidateQueries({ queryKey: qk.routes.all });
  }
}

export function alertMatchesFilter(filter: AlertListQuery | undefined, alert: Alert): boolean {
  if (!filter) return true;
  if (filter.depot_id && filter.depot_id !== alert.depot_id) return false;
  if (filter.status && filter.status !== alert.status) return false;
  if (filter.type && filter.type !== alert.type) return false;
  return true;
}

function onAlert(qc: QueryClient, alert: Alert, created: boolean) {
  for (const [key, page] of qc.getQueriesData<Page<Alert>>({ queryKey: qk.alerts.lists() })) {
    if (!page || !Array.isArray(page.items)) continue;
    const filter = (key as QueryKey)[2] as AlertListQuery | undefined;
    const matches = alertMatchesFilter(filter, alert);
    const idx = page.items.findIndex((a) => a.id === alert.id);
    const firstPage = (filter?.page ?? 1) === 1;
    if (idx !== -1) {
      if (matches) {
        const items = page.items.slice();
        items[idx] = alert;
        qc.setQueryData<Page<Alert>>(key, { ...page, items });
      } else {
        qc.setQueryData<Page<Alert>>(key, {
          ...page,
          items: page.items.filter((a) => a.id !== alert.id),
          total: Math.max(0, page.total - 1),
        });
      }
    } else if (matches) {
      if (created && firstPage) {
        const size = filter?.page_size ?? page.page_size ?? 50;
        qc.setQueryData<Page<Alert>>(key, { ...page, items: [alert, ...page.items].slice(0, size), total: page.total + 1 });
      } else {
        void qc.invalidateQueries({ queryKey: key, exact: true });
      }
    }
  }
}

export function reoptMatchesFilter(filter: ReoptListQuery | undefined, ev: ReoptEvent): boolean {
  if (!filter) return true;
  if (filter.depot_id && filter.depot_id !== ev.depot_id) return false;
  if (filter.status && filter.status !== ev.status) return false;
  return true;
}

function onReopt(qc: QueryClient, ev: ReoptEvent) {
  qc.setQueryData<ReoptEvent>(qk.reopt.detail(ev.id), ev);
  for (const [key, list] of qc.getQueriesData<ReoptEvent[]>({ queryKey: qk.reopt.lists() })) {
    if (!Array.isArray(list)) continue;
    const filter = (key as QueryKey)[2] as ReoptListQuery | undefined;
    const idx = list.findIndex((e) => e.id === ev.id);
    const matches = reoptMatchesFilter(filter, ev);
    if (filter?.date && idx === -1) {
      // the date filter is evaluated in the depot time zone server-side → let the server decide
      if (matches) void qc.invalidateQueries({ queryKey: key, exact: true });
      continue;
    }
    if (idx !== -1) {
      if (matches) {
        const next = list.slice();
        next[idx] = ev;
        qc.setQueryData<ReoptEvent[]>(key, next);
      } else {
        qc.setQueryData<ReoptEvent[]>(key, list.filter((e) => e.id !== ev.id));
      }
    } else if (matches) {
      qc.setQueryData<ReoptEvent[]>(key, [ev, ...list]); // API lists newest first
    }
  }
}

function onOrderUpdated(qc: QueryClient, data: { order_id: ID; status: Order['status'] }) {
  let wasInReview = false;
  for (const [key, page] of qc.getQueriesData<Page<Order>>({ queryKey: qk.orders.lists() })) {
    if (!page || !Array.isArray(page.items)) continue;
    const items = mapIfChanged(page.items, (o) => (o.id === data.order_id && o.status !== data.status ? { ...o, status: data.status } : o));
    if (items !== page.items) qc.setQueryData<Page<Order>>(key, { ...page, items });
  }
  qc.setQueriesData<Order[]>({ queryKey: [...qk.orders.all, 'lookup'] }, (old) =>
    Array.isArray(old)
      ? mapIfChanged(old, (o) => (o.id === data.order_id && o.status !== data.status ? { ...o, status: data.status } : o))
      : old,
  );
  for (const [, list] of qc.getQueriesData<Order[]>({ queryKey: [...qk.geocode.all, 'review'] })) {
    if (Array.isArray(list) && list.some((o) => o.id === data.order_id)) wasInReview = true;
  }
  if (wasInReview || data.status === 'needs_geocode') {
    void qc.invalidateQueries({ queryKey: [...qk.geocode.all, 'review'] });
  }
  void qc.invalidateQueries({ queryKey: qk.orders.detail(data.order_id), exact: true });
}

/** Apply one server frame to the cache. Unknown frame types are ignored (forward compatible). */
export function applyWsFrame(qc: QueryClient, frame: WsFrame): void {
  switch (frame.type) {
    case 'vehicle.updated':
      upsertVehicle(qc, frame.depot_id || undefined, frame.data);
      return;
    case 'stop.updated':
      patchStop(qc, frame.data);
      return;
    case 'route.updated':
      onRouteUpdated(qc, frame.data);
      return;
    case 'plan.updated':
      onPlanUpdated(qc, frame.data);
      return;
    case 'alert.created':
      onAlert(qc, frame.data, true);
      return;
    case 'alert.updated':
      onAlert(qc, frame.data, false);
      return;
    case 'reopt.created':
    case 'reopt.updated':
      onReopt(qc, frame.data);
      return;
    case 'kpi.updated':
      qc.setQueryData(qk.monitor.kpis(frame.data.depot_id, frame.data.date), frame.data);
      return;
    case 'order.updated':
      onOrderUpdated(qc, frame.data);
      return;
    case 'qc.updated':
      void qc.invalidateQueries({ queryKey: qk.network.qc.all });
      return;
    case 'stockout_risk.updated':
      void qc.invalidateQueries({ queryKey: qk.network.risks.all });
      void qc.invalidateQueries({ queryKey: qk.network.alertsAll });
      return;
    case 'replenishment_request.created':
    case 'replenishment_request.updated':
      // new requests and escalations also message the source warehouse
      void qc.invalidateQueries({ queryKey: qk.network.requests.all });
      void qc.invalidateQueries({ queryKey: qk.network.risks.summary() });
      void qc.invalidateQueries({ queryKey: qk.network.staffNotificationsAll });
      return;
    case 'purchase_order.updated':
      void qc.invalidateQueries({ queryKey: qk.network.purchaseOrders.all });
      void qc.invalidateQueries({ queryKey: qk.network.staffNotificationsAll });
      return;
    case 'hello':
    case 'pong':
    default:
      return;
  }
}

/** After a reconnect: refetch every live snapshot for the depot (frames may have been missed). */
export function refetchSnapshots(qc: QueryClient, depotId: ID | null): void {
  if (depotId) {
    void qc.invalidateQueries({ queryKey: qk.monitor.vehicles(depotId) });
    void qc.invalidateQueries({ queryKey: ['monitor', 'kpis', depotId] });
  }
  void qc.invalidateQueries({ queryKey: qk.alerts.all });
  void qc.invalidateQueries({ queryKey: qk.routes.all });
  void qc.invalidateQueries({ queryKey: qk.plans.all });
  void qc.invalidateQueries({ queryKey: qk.reopt.all });
  void qc.invalidateQueries({ queryKey: qk.atRisk.all });
  void qc.invalidateQueries({ queryKey: qk.network.qc.all });
  void qc.invalidateQueries({ queryKey: qk.network.risks.all });
  void qc.invalidateQueries({ queryKey: qk.network.requests.all });
}

/** Runtime validation of an incoming message before it is treated as a WsFrame. */
export function parseWsFrame(raw: unknown): WsFrame | null {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const f = value as { type?: unknown; data?: unknown };
  if (typeof f.type !== 'string') return null;
  if (f.type !== 'pong' && f.type !== 'hello' && (f.data === null || typeof f.data !== 'object')) return null;
  return value as WsFrame;
}
