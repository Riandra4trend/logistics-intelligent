import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { applyWsFrame, parseWsFrame, refetchSnapshots } from './wsHandlers';
import { qk } from './keys';
import type { WsFrame } from './payloads';
import type { Alert, AtRiskItem, Kpis, Order, Page, Plan, ReoptEvent, Route, RouteStop, VehicleLive } from './types';

const TS = '2026-10-05T01:00:00Z';

function vehicle(id: string, patch: Partial<VehicleLive> = {}): VehicleLive {
  return {
    vehicle_id: id,
    plate_number: `D ${id}`,
    vehicle_type: 'motorbike',
    driver_id: null,
    driver_name: null,
    route_id: null,
    route_color: null,
    status: 'en_route',
    location: { lat: -6.9, lng: 107.6 },
    heading: 90,
    speed_kmh: 20,
    battery_pct: 80,
    last_ping_at: TS,
    next_stop_id: null,
    next_stop_eta: null,
    stops_done: 0,
    stops_total: 5,
    load_utilization: 0.5,
    ...patch,
  };
}

function stop(id: string, routeId: string, patch: Partial<RouteStop> = {}): RouteStop {
  return {
    id,
    route_id: routeId,
    order_id: `o-${id}`,
    order_ref: `REF-${id}`,
    kind: 'delivery',
    sequence: 1,
    status: 'pending',
    location: { lat: -6.9, lng: 107.6 },
    address: 'Jl. Asia Afrika',
    area_name: 'Braga',
    customer_name: null,
    service_type: 'normal',
    window_start: null,
    window_end: null,
    deadline: null,
    planned_arrival: null,
    planned_departure: null,
    eta: null,
    eta_p10: null,
    eta_p90: null,
    sla_risk: 0.4,
    risk_reason: null,
    service_time_s: 300,
    weight_kg: 1,
    volume_m3: 0.01,
    parcel_count: 1,
    cod_amount: 0,
    locked: false,
    frozen: false,
    actual_arrival: null,
    actual_departure: null,
    failure_reason: null,
    ...patch,
  };
}

function route(id: string, version: number, stops: RouteStop[]): Route {
  return {
    id,
    plan_id: 'p1',
    depot_id: 'd1',
    date: '2026-10-05',
    wave_id: null,
    driver_id: 'drv',
    driver_name: 'Budi',
    vehicle_id: 'v1',
    vehicle_plate: 'D 1234 AB',
    vehicle_type: 'motorbike',
    version,
    status: 'published',
    locked: false,
    start_at: null,
    end_at: null,
    planned_distance_m: 1000,
    planned_duration_s: 3600,
    planned_cost: 10000,
    load: { weight_kg: 1, volume_m3: 0.1, parcels: 1, utilization: 0.3 },
    stats: { stops: stops.length, completed: 0, failed: 0, late: 0, at_risk: 0 },
    color: '#2563eb',
    geometry: null,
    stops,
  };
}

function alert(id: string, patch: Partial<Alert> = {}): Alert {
  return {
    id,
    depot_id: 'd1',
    site_id: null,
    type: 'idle',
    severity: 'warning',
    status: 'open',
    entity_type: 'vehicle',
    entity_id: 'v1',
    title: `Alert ${id}`,
    message: 'Idle 15 min',
    data: {},
    created_at: TS,
    updated_at: TS,
    acknowledged_by: null,
    resolved_at: null,
    ...patch,
  };
}

function reopt(id: string, patch: Partial<ReoptEvent> = {}): ReoptEvent {
  return {
    id,
    depot_id: 'd1',
    trigger: 'new_order',
    trigger_ref: null,
    status: 'pending_approval',
    touched_stops: 5,
    requires_approval: true,
    changes: [],
    unassigned_order_ids: [],
    cost_before: 100,
    cost_after: 90,
    distance_before_m: 1000,
    distance_after_m: 900,
    late_before: 1,
    late_after: 0,
    explanation: null,
    explanation_source: null,
    compute_ms: 120,
    created_at: TS,
    expires_at: null,
    decided_at: null,
    decided_by: null,
    decision_note: null,
    ...patch,
  };
}

const frame = <T extends WsFrame['type']>(type: T, data: Extract<WsFrame, { type: T }>['data'], depot_id = 'd1') =>
  ({ type, depot_id, ts: TS, data }) as Extract<WsFrame, { type: T }>;

const isInvalidated = (qc: QueryClient, key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated ?? false;

describe('WS frame → cache reducer', () => {
  let qc: QueryClient;
  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  it('vehicle.updated patches the vehicle in place and appends unknown vehicles', () => {
    const v1 = vehicle('v1');
    const v2 = vehicle('v2');
    qc.setQueryData(qk.monitor.vehicles('d1'), [v1, v2]);
    applyWsFrame(qc, frame('vehicle.updated', vehicle('v1', { status: 'at_stop', heading: 180 })));
    applyWsFrame(qc, frame('vehicle.updated', vehicle('v3')));
    const list = qc.getQueryData<VehicleLive[]>(qk.monitor.vehicles('d1'))!;
    expect(list.map((v) => v.vehicle_id)).toEqual(['v1', 'v2', 'v3']);
    expect(list[0].status).toBe('at_stop');
    expect(list[0].heading).toBe(180);
    expect(list[1]).toBe(v2); // untouched entries keep identity (no re-render churn)
  });

  it('vehicle.updated does not create a partial snapshot before the first fetch', () => {
    applyWsFrame(qc, frame('vehicle.updated', vehicle('v1'), 'd9'));
    expect(qc.getQueryData(qk.monitor.vehicles('d9'))).toBeUndefined();
  });

  it('stop.updated patches routes, plans and drops closed stops from the at-risk queue', () => {
    const s1 = stop('s1', 'r1');
    const s2 = stop('s2', 'r1', { sequence: 2 });
    qc.setQueryData(qk.routes.detail('r1'), route('r1', 3, [s1, s2]));
    const plan = { id: 'p1', routes: [route('r1', 3, [s1, s2])] } as unknown as Plan;
    qc.setQueryData(qk.plans.detail('p1'), plan);
    const atRisk: AtRiskItem[] = [{ stop: s1, route_id: 'r1' } as AtRiskItem, { stop: s2, route_id: 'r1' } as AtRiskItem];
    qc.setQueryData(qk.atRisk.list('d1', 0.3), atRisk);

    applyWsFrame(qc, frame('stop.updated', stop('s1', 'r1', { status: 'completed' })));

    expect(qc.getQueryData<Route>(qk.routes.detail('r1'))!.stops[0].status).toBe('completed');
    expect(qc.getQueryData<Route>(qk.routes.detail('r1'))!.stops[1]).toBe(s2);
    expect(qc.getQueryData<Plan>(qk.plans.detail('p1'))!.routes[0].stops[0].status).toBe('completed');
    expect(qc.getQueryData<AtRiskItem[]>(qk.atRisk.list('d1', 0.3))!.map((i) => i.stop.id)).toEqual(['s2']);
  });

  it('route.updated refetches only when the cached version is older', () => {
    qc.setQueryData(qk.routes.detail('r1'), route('r1', 4, []));
    applyWsFrame(qc, frame('route.updated', { route_id: 'r1', version: 4, status: 'in_progress' }));
    expect(isInvalidated(qc, qk.routes.detail('r1'))).toBe(false);
    applyWsFrame(qc, frame('route.updated', { route_id: 'r1', version: 5, status: 'in_progress' }));
    expect(isInvalidated(qc, qk.routes.detail('r1'))).toBe(true);
  });

  it('route.updated refreshes route lists that do not know the route yet', () => {
    const listKey = qk.routes.list({ depot_id: 'd1', date: '2026-10-05', include_stops: true });
    qc.setQueryData(listKey, [route('r1', 2, [])]);
    applyWsFrame(qc, frame('route.updated', { route_id: 'r1', version: 2, status: 'in_progress' }));
    expect(isInvalidated(qc, listKey)).toBe(false);
    applyWsFrame(qc, frame('route.updated', { route_id: 'r-new', version: 1, status: 'published' }));
    expect(isInvalidated(qc, listKey)).toBe(true);
  });

  it('plan.updated patches progress and refetches once the plan completes', () => {
    qc.setQueryData(qk.plans.detail('p1'), { id: 'p1', status: 'running', progress: 0.1, routes: [] } as unknown as Plan);
    applyWsFrame(qc, frame('plan.updated', { plan_id: 'p1', status: 'running', progress: 0.6 }));
    expect(qc.getQueryData<Plan>(qk.plans.detail('p1'))!.progress).toBe(0.6);
    expect(isInvalidated(qc, qk.plans.detail('p1'))).toBe(false);
    applyWsFrame(qc, frame('plan.updated', { plan_id: 'p1', status: 'completed', progress: 1 }));
    expect(qc.getQueryData<Plan>(qk.plans.detail('p1'))!.status).toBe('completed');
    expect(isInvalidated(qc, qk.plans.detail('p1'))).toBe(true);
  });

  it('alert.created prepends to matching first pages only and keeps page size', () => {
    const openKey = qk.alerts.list({ depot_id: 'd1', status: 'open', page: 1, page_size: 2 });
    const otherDepotKey = qk.alerts.list({ depot_id: 'd2', status: 'open', page: 1, page_size: 2 });
    qc.setQueryData<Page<Alert>>(openKey, { items: [alert('a1'), alert('a2')], total: 2, page: 1, page_size: 2 });
    qc.setQueryData<Page<Alert>>(otherDepotKey, { items: [], total: 0, page: 1, page_size: 2 });

    applyWsFrame(qc, frame('alert.created', alert('a3', { severity: 'critical' })));

    const open = qc.getQueryData<Page<Alert>>(openKey)!;
    expect(open.items.map((a) => a.id)).toEqual(['a3', 'a1']);
    expect(open.total).toBe(3);
    expect(qc.getQueryData<Page<Alert>>(otherDepotKey)!.total).toBe(0);
  });

  it('alert.updated removes alerts that no longer match the list filter', () => {
    const openKey = qk.alerts.list({ depot_id: 'd1', status: 'open', page: 1, page_size: 50 });
    const allKey = qk.alerts.list({ depot_id: 'd1', page: 1, page_size: 50 });
    qc.setQueryData<Page<Alert>>(openKey, { items: [alert('a1'), alert('a2')], total: 2, page: 1, page_size: 50 });
    qc.setQueryData<Page<Alert>>(allKey, { items: [alert('a1'), alert('a2')], total: 2, page: 1, page_size: 50 });

    applyWsFrame(qc, frame('alert.updated', alert('a1', { status: 'resolved' })));

    expect(qc.getQueryData<Page<Alert>>(openKey)!.items.map((a) => a.id)).toEqual(['a2']);
    expect(qc.getQueryData<Page<Alert>>(openKey)!.total).toBe(1);
    expect(qc.getQueryData<Page<Alert>>(allKey)!.items[0].status).toBe('resolved');
  });

  it('reopt.created / reopt.updated keep proposal lists and details consistent', () => {
    const pendingKey = qk.reopt.list({ depot_id: 'd1', status: 'pending_approval' });
    qc.setQueryData<ReoptEvent[]>(pendingKey, [reopt('e1')]);
    applyWsFrame(qc, frame('reopt.created', reopt('e2')));
    expect(qc.getQueryData<ReoptEvent[]>(pendingKey)!.map((e) => e.id)).toEqual(['e2', 'e1']);
    applyWsFrame(qc, frame('reopt.updated', reopt('e1', { status: 'approved' })));
    expect(qc.getQueryData<ReoptEvent[]>(pendingKey)!.map((e) => e.id)).toEqual(['e2']);
    expect(qc.getQueryData<ReoptEvent>(qk.reopt.detail('e1'))!.status).toBe('approved');
  });

  it('kpi.updated replaces the KPI snapshot for that depot/date', () => {
    const k = { depot_id: 'd1', date: '2026-10-05', late: 3 } as Kpis;
    applyWsFrame(qc, frame('kpi.updated', k));
    expect(qc.getQueryData(qk.monitor.kpis('d1', '2026-10-05'))).toEqual(k);
  });

  it('order.updated patches the status in lists and invalidates the detail', () => {
    const listKey = qk.orders.list({ depot_id: 'd1', page: 1 });
    qc.setQueryData<Page<Order>>(listKey, {
      items: [{ id: 'o1', status: 'assigned' } as Order, { id: 'o2', status: 'pending' } as Order],
      total: 2,
      page: 1,
      page_size: 50,
    });
    qc.setQueryData(qk.orders.detail('o1'), { id: 'o1', status: 'assigned' });
    applyWsFrame(qc, frame('order.updated', { order_id: 'o1', status: 'out_for_delivery' }));
    expect(qc.getQueryData<Page<Order>>(listKey)!.items[0].status).toBe('out_for_delivery');
    expect(isInvalidated(qc, qk.orders.detail('o1'))).toBe(true);
  });

  it('qc.updated invalidates every quick-commerce query', () => {
    qc.setQueryData(qk.network.qc.darkStores(), []);
    qc.setQueryData(qk.network.qc.riders(undefined), []);
    applyWsFrame(qc, frame('qc.updated', { site_id: 's1' }));
    expect(isInvalidated(qc, qk.network.qc.darkStores())).toBe(true);
    expect(isInvalidated(qc, qk.network.qc.riders(undefined))).toBe(true);
  });

  it('stockout_risk.updated invalidates risks and network alerts', () => {
    qc.setQueryData(qk.network.risks.summary(), {});
    qc.setQueryData(qk.network.alerts({ status: 'open' }), {});
    qc.setQueryData(qk.network.requests.list({}), {});
    applyWsFrame(qc, frame('stockout_risk.updated', { critical: 3, warning: 7 }));
    expect(isInvalidated(qc, qk.network.risks.summary())).toBe(true);
    expect(isInvalidated(qc, qk.network.alerts({ status: 'open' }))).toBe(true);
    expect(isInvalidated(qc, qk.network.requests.list({}))).toBe(false);
  });

  it('replenishment_request.* invalidates requests, the risk summary and staff messages', () => {
    for (const f of [frame('replenishment_request.created', { ids: ['rq1'], count: 1 }), frame('replenishment_request.updated', { id: 'rq1', status: 'approved' })]) {
      qc.setQueryData(qk.network.requests.list({}), {});
      qc.setQueryData(qk.network.risks.summary(), {});
      qc.setQueryData(qk.network.staffNotifications({ site_id: 's-dc1', limit: 5 }), []);
      applyWsFrame(qc, f);
      expect(isInvalidated(qc, qk.network.requests.list({}))).toBe(true);
      expect(isInvalidated(qc, qk.network.risks.summary())).toBe(true);
      expect(isInvalidated(qc, qk.network.staffNotifications({ site_id: 's-dc1', limit: 5 }))).toBe(true);
    }
  });

  it('purchase_order.updated invalidates purchase orders and staff messages', () => {
    qc.setQueryData(qk.network.purchaseOrders.list({}), []);
    qc.setQueryData(qk.network.staffNotifications({ ref_id: 'po1', limit: 10 }), []);
    applyWsFrame(qc, frame('purchase_order.updated', { id: 'po1', status: 'sent' }));
    expect(isInvalidated(qc, qk.network.purchaseOrders.list({}))).toBe(true);
    expect(isInvalidated(qc, qk.network.staffNotifications({ ref_id: 'po1', limit: 10 }))).toBe(true);
  });

  it('refetchSnapshots invalidates live snapshots after a reconnect', () => {
    qc.setQueryData(qk.monitor.vehicles('d1'), []);
    qc.setQueryData(qk.monitor.kpis('d1', '2026-10-05'), {});
    refetchSnapshots(qc, 'd1');
    expect(isInvalidated(qc, qk.monitor.vehicles('d1'))).toBe(true);
    expect(isInvalidated(qc, qk.monitor.kpis('d1', '2026-10-05'))).toBe(true);
  });
});

describe('parseWsFrame', () => {
  it('accepts well-formed frames and rejects garbage', () => {
    expect(parseWsFrame('{"type":"pong","depot_id":"d1","ts":"x","data":{}}')?.type).toBe('pong');
    expect(parseWsFrame('not json')).toBeNull();
    expect(parseWsFrame('{"data":{}}')).toBeNull();
    expect(parseWsFrame('{"type":"vehicle.updated","data":null}')).toBeNull();
  });
});
