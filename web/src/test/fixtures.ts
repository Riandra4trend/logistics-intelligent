// Contract-typed fixture data for the page render smoke tests (src/test/pages.smoke.test.tsx).
// Every object is type-checked against src/api/types.ts / payloads.ts, so it also guards the contract shapes.
import type {
  AtRiskItem,
  DarkStoreStatus,
  DeliverySchedule,
  Depot,
  Driver,
  DriverMetrics,
  FleetLoan,
  InventoryLevel,
  Job,
  Kpis,
  MetricsSummary,
  NetworkScenario,
  Order,
  OrderDetail,
  Page,
  Plan,
  PlanMetrics,
  PublicTracking,
  QcBatch,
  QcOrder,
  ReoptEvent,
  ReplayData,
  ReplenishmentLine,
  ReplenishmentPlan,
  RestrictionZone,
  RiderStatus,
  Route,
  RouteMetrics,
  RouteStop,
  ServiceAreaCell,
  ServiceType,
  Shift,
  Site,
  Sku,
  StoreAssignment,
  TransferSuggestion,
  User,
  Vehicle,
  VehicleLive,
  Wave,
  Alert,
  TruckTrip,
  EventWindow,
  PrebuildPlan,
  ProcurementKpis,
  ProcurementPolicy,
  PurchaseOrder,
  ReplenishmentRequest,
  RiskSummary,
  SeasonalityScopes,
  SeasonalityView,
  StaffNotification,
  StockoutRisk,
  SupplierSku,
} from '@/api/types';
import type {
  CalendarDay,
  CoverageResponse,
  EtaAccuracy,
  EtaModelInfo,
  ForecastData,
  ForecastRun,
  GeocodeSearchResponse,
  InventoryFreshness,
  NetworkDashboard,
  PlanComparison,
  Promotion,
  QcConditions,
  ReplenishmentPlanDetail,
  RouteVersion,
  ServiceTypeHistoryEntry,
} from '@/api/payloads';
import { encodePolyline } from '@/lib/polyline';
import { cellForPoint } from '@/lib/h3';

export const DATE = '2026-10-05';
export const NOW = '2026-10-05T03:00:00Z'; // 10:00 WIB
const T = (h: number, m = 0) => `2026-10-05T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;

export function page<T>(items: T[], page = 1, page_size = 50): Page<T> {
  return { items, total: items.length, page, page_size };
}

// ---- auth -----------------------------------------------------------------------------------------
const baseUser = { depot_ids: ['d1'], driver_id: null, locale: 'id' as const, is_active: true, created_at: '2026-09-01T00:00:00Z' };
export const users: Record<'admin' | 'ops_manager' | 'dispatcher' | 'cs' | 'fleet_admin' | 'driver', User> = {
  admin: { ...baseUser, id: 'u-admin', email: 'admin@demo.local', name: 'Admin Demo', role: 'admin', depot_ids: [] },
  ops_manager: { ...baseUser, id: 'u-ops', email: 'ops@demo.local', name: 'Rina Ops', role: 'ops_manager', depot_ids: [] },
  dispatcher: { ...baseUser, id: 'u-disp', email: 'dispatcher@demo.local', name: 'Dedi Dispatcher', role: 'dispatcher' },
  cs: { ...baseUser, id: 'u-cs', email: 'cs@demo.local', name: 'Citra CS', role: 'cs' },
  fleet_admin: { ...baseUser, id: 'u-fleet', email: 'fleet@demo.local', name: 'Fajar Fleet', role: 'fleet_admin' },
  driver: { ...baseUser, id: 'u-drv', email: 'driver01@demo.local', name: 'Budi Santoso', role: 'driver', driver_id: 'drv1' },
};

// ---- master data ------------------------------------------------------------------------------------
export const depot: Depot = {
  id: 'd1',
  code: 'BDG-01',
  name: 'Depo Bandung Kota',
  kind: 'depot',
  address: 'Jl. Soekarno-Hatta No. 1, Bandung',
  location: { lat: -6.9175, lng: 107.6191 },
  timezone: 'Asia/Jakarta',
  opening_hours: { mon: [{ open: '06:00', close: '22:00' }], sat: [{ open: '07:00', close: '15:00' }] },
  loading_docks: 4,
  dock_minutes_per_vehicle: 15,
  waves: [
    { name: 'Pagi', cutoff: '06:00', start: '07:00' },
    { name: 'Siang', cutoff: '10:00', start: '11:00' },
  ],
  is_active: true,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
};

export const vehicles: Vehicle[] = [
  {
    id: 'v1', depot_id: 'd1', plate_number: 'D 1234 AB', plate_parity: 'even', type: 'motorbike',
    capacity_kg: 30, capacity_m3: 0.12, capacity_parcels: 20, cost_per_km: 1200, cost_per_hour: 25000, fixed_cost: 50000,
    toll_allowed: false, compartments: [], status: 'active', gps_device_id: 'TRK-001', home_site_id: null,
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
  },
  {
    id: 'v2', depot_id: 'd1', plate_number: 'D 8891 XY', plate_parity: 'odd', type: 'van',
    capacity_kg: 800, capacity_m3: 4, capacity_parcels: 120, cost_per_km: 3500, cost_per_hour: 40000, fixed_cost: 150000,
    toll_allowed: true, compartments: [], status: 'active', gps_device_id: null, home_site_id: 's-dc1',
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
  },
  {
    id: 'v3', depot_id: 'd1', plate_number: 'D 9010 TR', plate_parity: 'even', type: 'cde',
    capacity_kg: 2500, capacity_m3: 12, capacity_parcels: 400, cost_per_km: 6000, cost_per_hour: 60000, fixed_cost: 300000,
    toll_allowed: true, compartments: [{ zone: 'dry', capacity_kg: 1500, capacity_m3: 7 }, { zone: 'chilled', capacity_kg: 1000, capacity_m3: 5 }],
    status: 'maintenance', gps_device_id: null, home_site_id: null,
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
  },
];

export const drivers: Driver[] = [
  {
    id: 'drv1', depot_id: 'd1', user_id: 'u-drv', name: 'Budi Santoso', phone: '+6281234560001', employee_code: 'KR-001',
    skills: ['cod', 'fragile'], eligible_vehicle_types: ['motorbike', 'car'], max_working_hours: 9,
    break_rules: [{ name: 'Istirahat siang', earliest_start: '11:30', latest_end: '13:30', duration_min: 45, weekdays: [] }],
    home_area: { lat: -6.93, lng: 107.6 }, default_vehicle_id: 'v1', status: 'active',
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
  },
  {
    id: 'drv2', depot_id: 'd1', user_id: null, name: 'Siti Aminah', phone: '+6281234560002', employee_code: 'KR-002',
    skills: ['cod'], eligible_vehicle_types: ['van'], max_working_hours: 8,
    break_rules: [{ name: 'Sholat Jumat', earliest_start: '11:45', latest_end: '13:00', duration_min: 60, weekdays: ['fri'] }],
    home_area: null, default_vehicle_id: 'v2', status: 'active',
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
  },
];

export const shifts: Shift[] = [
  {
    id: 'sh1', driver_id: 'drv1', driver_name: 'Budi Santoso', vehicle_id: 'v1', vehicle_plate: 'D 1234 AB', depot_id: 'd1', date: DATE,
    start_at: T(0), end_at: T(9), status: 'on_duty', actual_start_at: T(0, 5), actual_end_at: null,
  },
  {
    id: 'sh2', driver_id: 'drv2', driver_name: 'Siti Aminah', vehicle_id: 'v2', vehicle_plate: 'D 8891 XY', depot_id: 'd1', date: DATE,
    start_at: T(1), end_at: T(10), status: 'scheduled', actual_start_at: null, actual_end_at: null,
  },
];

export const serviceTypes: ServiceType[] = [
  {
    code: 'normal', name: 'Normal', name_id: 'Normal', name_en: 'Normal', cutoff_time: '15:00', deadline_rule: { kind: 'next_day', by: '18:00' },
    lateness_penalty_per_min: 200, unserved_penalty: 50000, hard_deadline: false, required_skills: [], allowed_vehicle_types: [],
    dynamic_insertion: false, priority: 4, color: '#64748b', is_active: true, version: 3, updated_at: '2026-09-20T00:00:00Z', updated_by: 'ops@demo.local',
  },
  {
    code: 'express', name: 'Express', name_id: 'Ekspres', name_en: 'Express', cutoff_time: '12:00', deadline_rule: { kind: 'same_day', by: '20:00' },
    lateness_penalty_per_min: 1500, unserved_penalty: 250000, hard_deadline: false, required_skills: [], allowed_vehicle_types: [],
    dynamic_insertion: true, priority: 2, color: '#e11d48', is_active: true, version: 5, updated_at: '2026-09-21T00:00:00Z', updated_by: null,
  },
  {
    code: 'fragile', name: 'Fragile', name_id: 'Pecah belah', name_en: 'Fragile', cutoff_time: '14:00', deadline_rule: { kind: 'within_hours', hours: 24 },
    lateness_penalty_per_min: 500, unserved_penalty: 100000, hard_deadline: true, required_skills: ['fragile'], allowed_vehicle_types: ['car', 'van'],
    dynamic_insertion: false, priority: 3, color: '#7c3aed', is_active: true, version: 1, updated_at: '2026-09-01T00:00:00Z', updated_by: null,
  },
  {
    code: 'time_sensitive', name: 'Time-sensitive', name_id: 'Sensitif waktu', name_en: 'Time-sensitive', cutoff_time: '09:00',
    deadline_rule: { kind: 'customer_window' }, lateness_penalty_per_min: 3000, unserved_penalty: 300000, hard_deadline: false,
    required_skills: [], allowed_vehicle_types: [], dynamic_insertion: true, priority: 1, color: '#ea580c', is_active: false,
    version: 2, updated_at: '2026-09-02T00:00:00Z', updated_by: 'admin@demo.local',
  },
];

export const serviceTypeHistory: ServiceTypeHistoryEntry[] = [
  { version: 5, changed_at: '2026-09-21T00:00:00Z', changed_by: 'ops@demo.local', before: { lateness_penalty_per_min: 1000 }, after: { lateness_penalty_per_min: 1500 } },
  { version: 1, changed_at: '2026-09-01T00:00:00Z', changed_by: null, before: null, after: { code: 'express' } },
];

export const zones: RestrictionZone[] = [
  {
    id: 'z1', name: 'Ganjil-genap Pasteur', kind: 'odd_even',
    polygon: { type: 'Polygon', coordinates: [[[107.58, -6.89], [107.6, -6.89], [107.6, -6.9], [107.58, -6.9], [107.58, -6.89]]] },
    vehicle_types: ['car', 'van'], schedule: [{ weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '10:00' }], is_active: true, notes: null,
  },
  {
    id: 'z2', name: 'Larangan truk Dago', kind: 'truck_ban',
    polygon: { type: 'Polygon', coordinates: [[[107.61, -6.88], [107.63, -6.88], [107.63, -6.9], [107.61, -6.88]]] },
    vehicle_types: ['cde', 'cdd', 'wingbox'], schedule: [], is_active: false, notes: 'Uji coba',
  },
];

// ---- routes / stops -----------------------------------------------------------------------------------
const stopBase = {
  customer_name: 'Pelanggan', window_start: null, window_end: null, deadline: T(10), planned_departure: null, eta_p10: null, eta_p90: null,
  risk_reason: null, service_time_s: 300, weight_kg: 1.5, volume_m3: 0.01, parcel_count: 1, cod_amount: 0, locked: false, frozen: false,
  actual_arrival: null, actual_departure: null, failure_reason: null,
};

export const stopsR1: RouteStop[] = [
  { ...stopBase, id: 's1', route_id: 'r1', order_id: 'o1', order_ref: 'ORD-1001', kind: 'delivery', sequence: 1, status: 'completed',
    location: { lat: -6.91, lng: 107.61 }, address: 'Jl. Braga No. 10', area_name: 'Braga', service_type: 'normal',
    planned_arrival: T(1), eta: T(1), sla_risk: 0, actual_arrival: T(1, 5), actual_departure: T(1, 12) },
  { ...stopBase, id: 's2', route_id: 'r1', order_id: 'o2', order_ref: 'ORD-1002', kind: 'delivery', sequence: 2, status: 'en_route',
    location: { lat: -6.905, lng: 107.62 }, address: 'Jl. Merdeka No. 5', area_name: 'Citarum', service_type: 'express',
    window_start: T(2), window_end: T(3), planned_arrival: T(2, 30), eta: T(2, 50), eta_p10: T(2, 40), eta_p90: T(3, 10),
    sla_risk: 0.72, risk_reason: 'Lalu lintas padat di Jl. Asia Afrika', cod_amount: 250000, frozen: true },
  { ...stopBase, id: 's3', route_id: 'r1', order_id: null, order_ref: null, kind: 'break', sequence: 3, status: 'pending',
    location: { lat: -6.9, lng: 107.625 }, address: 'Istirahat', area_name: null, customer_name: null, service_type: null,
    planned_arrival: T(5), eta: T(5), sla_risk: null, deadline: null, service_time_s: 2700 },
  { ...stopBase, id: 's4', route_id: 'r1', order_id: 'o3', order_ref: 'ORD-1003', kind: 'delivery', sequence: 4, status: 'pending',
    location: { lat: -6.895, lng: 107.63 }, address: 'Jl. Dago No. 77', area_name: 'Dago', service_type: 'fragile',
    planned_arrival: T(6), eta: T(6, 10), sla_risk: 0.35, locked: true },
];

export const stopsR2: RouteStop[] = [
  { ...stopBase, id: 's5', route_id: 'r2', order_id: 'o4', order_ref: 'ORD-1004', kind: 'pickup', sequence: 1, status: 'failed',
    location: { lat: -6.93, lng: 107.6 }, address: 'Jl. Buah Batu No. 3', area_name: 'Buah Batu', service_type: 'normal',
    planned_arrival: T(2), eta: null, sla_risk: null, failure_reason: 'customer_absent' },
  { ...stopBase, id: 's6', route_id: 'r2', order_id: 'o5', order_ref: 'ORD-1005', kind: 'delivery', sequence: 2, status: 'pending',
    location: { lat: -6.94, lng: 107.64 }, address: 'Jl. Kiaracondong No. 9', area_name: 'Kiaracondong', service_type: 'normal',
    planned_arrival: T(4), eta: T(4, 5), sla_risk: 0.12 },
];

const geometryR1 = encodePolyline([
  [-6.9175, 107.6191],
  [-6.91, 107.61],
  [-6.905, 107.62],
  [-6.9, 107.625],
  [-6.895, 107.63],
]);

export const routes: Route[] = [
  {
    id: 'r1', plan_id: 'p1', depot_id: 'd1', date: DATE, wave_id: 'w1', driver_id: 'drv1', driver_name: 'Budi Santoso',
    vehicle_id: 'v1', vehicle_plate: 'D 1234 AB', vehicle_type: 'motorbike', version: 4, status: 'in_progress', locked: false,
    start_at: T(0, 30), end_at: T(7), planned_distance_m: 18400, planned_duration_s: 23400, planned_cost: 182000,
    load: { weight_kg: 4.5, volume_m3: 0.03, parcels: 3, utilization: 0.62 },
    stats: { stops: 4, completed: 1, failed: 0, late: 0, at_risk: 2 }, color: '#2563eb', geometry: geometryR1, stops: stopsR1,
  },
  {
    id: 'r2', plan_id: 'p1', depot_id: 'd1', date: DATE, wave_id: 'w1', driver_id: 'drv2', driver_name: 'Siti Aminah',
    vehicle_id: 'v2', vehicle_plate: 'D 8891 XY', vehicle_type: 'van', version: 2, status: 'published', locked: true,
    start_at: T(1), end_at: T(5), planned_distance_m: 9300, planned_duration_s: 14400, planned_cost: 98000,
    load: { weight_kg: 300, volume_m3: 3.5, parcels: 100, utilization: 0.91 },
    stats: { stops: 2, completed: 0, failed: 1, late: 1, at_risk: 0 }, color: '#db2777', geometry: null, stops: stopsR2,
  },
];

export const routeVersions: RouteVersion[] = [{ version: 4, created_at: T(2), reason: 'move-stop', reopt_event_id: null, stop_ids: ['s1', 's2', 's3', 's4'] }];

export const waves: Wave[] = [
  { id: 'w1', depot_id: 'd1', date: DATE, name: 'Pagi', cutoff_at: '2026-10-04T23:00:00Z', start_at: T(0), status: 'planned', orders_count: 42, plan_id: 'p1' },
  { id: 'w2', depot_id: 'd1', date: DATE, name: 'Siang', cutoff_at: T(3), start_at: T(4), status: 'open', orders_count: 17, plan_id: null },
];

export const planMetrics: PlanMetrics = {
  total_distance_m: 27700, total_duration_s: 37800, total_cost: 280000, vehicles_used: 2, vehicles_available: 3,
  orders_planned: 5, orders_unassigned: 1, late_stops: 1, on_time_rate_planned: 0.8, km_per_delivery: 5.54, stops_per_vehicle_avg: 3,
  workload_stddev_stops: 1.4, workload_stddev_hours: 0.9, solver_time_s: 12.4, objective: 312345, solver: 'ortools',
  dock_schedule: [
    { vehicle_id: 'v1', vehicle_plate: 'D 1234 AB', dock: 1, load_start: T(0), depart_at: T(0, 15) },
    { vehicle_id: 'v2', vehicle_plate: 'D 8891 XY', dock: 2, load_start: T(0, 30), depart_at: T(0, 45) },
  ],
};

export const plans: Plan[] = [
  {
    id: 'p1', depot_id: 'd1', date: DATE, wave_id: 'w1', source: 'optimizer', status: 'completed', job_id: 'job-plan', progress: 1,
    params: { time_limit_s: 30, balance_workload: true, max_stops_per_route: null, use_territories: false, respect_restrictions: true, consolidate_same_address: true, solver: 'ortools' },
    metrics: planMetrics, routes, unassigned: [
      { order_id: 'o9', external_ref: 'ORD-1009', service_type: 'express', reason_code: 'capacity', reason: 'Kapasitas kendaraan tidak cukup' },
    ],
    warnings: ['1 order tidak dapat dijadwalkan'], error: null, created_at: T(0), created_by: 'dispatcher@demo.local', published_at: null,
  },
  {
    id: 'p2', depot_id: 'd1', date: DATE, wave_id: 'w1', source: 'manual', status: 'completed', job_id: null, progress: 1,
    params: {}, metrics: { ...planMetrics, total_distance_m: 33100, total_cost: 331000, solver: 'manual' }, routes: [], unassigned: [],
    warnings: [], error: null, created_at: T(0, 10), created_by: 'dispatcher@demo.local', published_at: null,
  },
];

export const planComparison: PlanComparison = {
  a: planMetrics,
  b: { ...planMetrics, total_distance_m: 33100, total_cost: 331000 },
  delta: { total_distance_m: -5400, total_cost: -51000, late_stops: 0 },
};

// ---- re-optimization / risk ----------------------------------------------------------------------------
export const reoptEvents: ReoptEvent[] = [
  {
    id: 'e1', depot_id: 'd1', trigger: 'vehicle_breakdown', trigger_ref: 'D 8891 XY', status: 'pending_approval', touched_stops: 5,
    requires_approval: true,
    changes: [
      { route_stop_id: 's6', order_id: 'o5', order_ref: 'ORD-1005', change: 'moved_route', from_route_id: 'r2', to_route_id: 'r1',
        from_driver_name: 'Siti Aminah', to_driver_name: 'Budi Santoso', from_sequence: 2, to_sequence: 5, eta_before: T(4, 5), eta_after: T(6, 40) },
    ],
    unassigned_order_ids: ['o4'], cost_before: 280000, cost_after: 296000, distance_before_m: 27700, distance_after_m: 30100,
    late_before: 1, late_after: 2, explanation: 'Rute diubah: kendaraan D 8891 XY mogok, 1 stop dipindah ke Budi', explanation_source: 'gemini',
    // relative to the real clock so the pending proposal renders as active (not expired) in the smoke test
    compute_ms: 840, created_at: T(2, 55), expires_at: new Date(Date.now() + 10 * 60_000).toISOString(), decided_at: null, decided_by: null, decision_note: null,
  },
  {
    id: 'e2', depot_id: 'd1', trigger: 'new_order', trigger_ref: 'ORD-2001', status: 'auto_applied', touched_stops: 1, requires_approval: false,
    changes: [], unassigned_order_ids: [], cost_before: 270000, cost_after: 280000, distance_before_m: 26000, distance_after_m: 27700,
    late_before: 1, late_after: 1, explanation: null, explanation_source: null, compute_ms: 210, created_at: T(1), expires_at: null,
    decided_at: T(1), decided_by: 'system', decision_note: null,
  },
];

export const atRisk: AtRiskItem[] = [
  {
    stop: stopsR1[1], route_id: 'r1', driver_id: 'drv1', driver_name: 'Budi Santoso', vehicle_plate: 'D 1234 AB', risk: 0.72,
    reason_code: 'traffic', reason: 'Lalu lintas padat', expected_delay_min: 18,
    suggestions: [
      { action: 'swap_driver', label: 'Pindahkan ke Siti', params: { to_route_id: 'r2', to_position: 2 }, expected_risk_after: 0.25, cost_delta: 12000 },
      { action: 'notify_customer', label: 'Kabari pelanggan', params: { template: 'eta_changed' }, expected_risk_after: null, cost_delta: null },
    ],
  },
];

// ---- monitoring -----------------------------------------------------------------------------------------
export const liveVehicles: VehicleLive[] = [
  { vehicle_id: 'v1', plate_number: 'D 1234 AB', vehicle_type: 'motorbike', driver_id: 'drv1', driver_name: 'Budi Santoso', route_id: 'r1',
    route_color: '#2563eb', status: 'en_route', location: { lat: -6.907, lng: 107.615 }, heading: 45, speed_kmh: 24, battery_pct: 76,
    last_ping_at: '2026-10-05T02:59:40Z', next_stop_id: 's2', next_stop_eta: T(2, 50), stops_done: 1, stops_total: 4, load_utilization: 0.62 },
  { vehicle_id: 'v2', plate_number: 'D 8891 XY', vehicle_type: 'van', driver_id: 'drv2', driver_name: 'Siti Aminah', route_id: 'r2',
    route_color: '#db2777', status: 'idle', location: { lat: -6.93, lng: 107.6 }, heading: null, speed_kmh: 0, battery_pct: null,
    last_ping_at: '2026-10-05T02:40:00Z', next_stop_id: 's6', next_stop_eta: T(4, 5), stops_done: 1, stops_total: 2, load_utilization: 0.91 },
  { vehicle_id: 'v3', plate_number: 'D 9010 TR', vehicle_type: 'cde', driver_id: null, driver_name: null, route_id: null, route_color: null,
    status: 'offline', location: null, heading: null, speed_kmh: null, battery_pct: null, last_ping_at: null, next_stop_id: null,
    next_stop_eta: null, stops_done: 0, stops_total: 0, load_utilization: 0 },
];

export const kpis: Kpis = {
  date: DATE, depot_id: 'd1', vehicles_active: 2, vehicles_total: 3, deliveries_total: 5, deliveries_done: 1, deliveries_remaining: 3,
  deliveries_failed: 1, late: 1, at_risk: 2, on_time_rate: 0.93, capacity_used_pct: 76,
  driver_workload: [
    { driver_id: 'drv1', driver_name: 'Budi Santoso', stops_total: 4, stops_done: 1, hours_planned: 6.5, hours_elapsed: 2.5, utilization: 0.62 },
    { driver_id: 'drv2', driver_name: 'Siti Aminah', stops_total: 2, stops_done: 1, hours_planned: 4, hours_elapsed: 2, utilization: 0.91 },
  ],
  updated_at: NOW,
};

export const alerts: Alert[] = [
  { id: 'a1', depot_id: 'd1', site_id: null, type: 'idle', severity: 'warning', status: 'open', entity_type: 'vehicle', entity_id: 'v2',
    title: 'D 8891 XY diam 20 menit', message: 'Kendaraan tidak bergerak jauh dari stop berikutnya', data: { minutes: 20 },
    created_at: T(2, 40), updated_at: T(2, 40), acknowledged_by: null, resolved_at: null },
  { id: 'a2', depot_id: 'd1', site_id: null, type: 'reopt_pending', severity: 'critical', status: 'open', entity_type: 'reopt_event', entity_id: 'e1',
    title: 'Usulan rute menunggu', message: 'Kendaraan mogok, 5 stop terdampak', data: {}, created_at: T(2, 55), updated_at: T(2, 55),
    acknowledged_by: null, resolved_at: null },
  { id: 'a3', depot_id: 'd1', site_id: null, type: 'at_risk', severity: 'info', status: 'acknowledged', entity_type: 'route_stop', entity_id: 's2',
    title: 'ORD-1002 berisiko terlambat', message: 'Risiko 72%', data: {}, created_at: T(2), updated_at: T(2, 10),
    acknowledged_by: 'dispatcher@demo.local', resolved_at: null },
];

// ---- orders ---------------------------------------------------------------------------------------------
const location = (address: string, lat: number, lng: number) => ({
  address, location: { lat, lng }, location_source: 'geocoded' as const, geocode_confidence: 0.92, address_type: 'house' as const,
  area_name: 'Braga', contact_name: null, contact_phone: null, window_start: null, window_end: null,
});

export const orders: Order[] = [
  {
    id: 'o1', external_ref: 'ORD-1001', source: 'api', depot_id: 'd1', service_type: 'normal', status: 'delivered', customer_name: 'Andi Wijaya',
    customer_phone: '+6281111111111', pickup: null, dropoff: location('Jl. Braga No. 10', -6.91, 107.61), window_start: null, window_end: null,
    deadline: T(10), weight_kg: 1.5, volume_m3: 0.01, parcel_count: 1, cod_amount: 0, handling_notes: null, items: [{ name: 'Buku', qty: 2 }],
    required_skills: [], wave_id: 'w1', route_id: 'r1', route_stop_id: 's1', driver_name: 'Budi Santoso', eta: null, sla_risk: 0, risk_reason: null,
    attempts: 1, tracking_code: 'LG7Q2K', tracking_url: 'https://track.example/t/LG7Q2K', created_at: '2026-10-04T10:00:00Z', updated_at: T(1, 12),
  },
  {
    id: 'o2', external_ref: 'ORD-1002', source: 'csv', depot_id: 'd1', service_type: 'express', status: 'out_for_delivery', customer_name: 'Maya Putri',
    customer_phone: '+6282222222222',
    pickup: { ...location('Gudang Cibiru', -6.93, 107.72), address_type: 'warehouse', window_start: T(0), window_end: T(1) },
    dropoff: { ...location('Jl. Merdeka No. 5', -6.905, 107.62), geocode_confidence: 0.55, location_source: 'customer_pin' },
    window_start: T(2), window_end: T(3), deadline: T(3), weight_kg: 3, volume_m3: 0.02, parcel_count: 2, cod_amount: 250000,
    handling_notes: 'Hubungi sebelum tiba', items: [{ name: 'Sepatu', qty: 1, sku: 'SKU-9' }], required_skills: ['cod'], wave_id: 'w1',
    route_id: 'r1', route_stop_id: 's2', driver_name: 'Budi Santoso',
    eta: { eta: T(2, 50), p10: T(2, 40), p90: T(3, 10), window_start: T(2, 30), window_end: T(3, 30), updated_at: NOW },
    sla_risk: 0.72, risk_reason: 'Lalu lintas padat', attempts: 0, tracking_code: 'LG8M3P', tracking_url: 'https://track.example/t/LG8M3P',
    created_at: '2026-10-04T11:00:00Z', updated_at: NOW,
  },
  {
    id: 'o3', external_ref: 'ORD-1003', source: 'oms:tokopedia', depot_id: 'd1', service_type: 'fragile', status: 'needs_geocode',
    customer_name: 'Rudi Hartono', customer_phone: '+6283333333333',
    pickup: null, dropoff: { ...location('Gg. Kenari 3, Dago', -6.895, 107.63), geocode_confidence: 0.31, location: null, location_source: null },
    window_start: null, window_end: null, deadline: '2026-10-06T10:00:00Z', weight_kg: 5, volume_m3: 0.05, parcel_count: 1, cod_amount: 0,
    handling_notes: null, items: [], required_skills: ['fragile'], wave_id: null, route_id: null, route_stop_id: null, driver_name: null,
    eta: null, sla_risk: null, risk_reason: null, attempts: 0, tracking_code: 'LG9X1Z', tracking_url: 'https://track.example/t/LG9X1Z',
    created_at: '2026-10-05T01:00:00Z', updated_at: '2026-10-05T01:00:00Z',
  },
];

export const orderDetail: OrderDetail = {
  ...orders[1],
  timeline: [
    { at: '2026-10-04T11:00:00Z', type: 'created', label: 'Order dibuat', actor: 'csv' },
    { at: T(0, 30), type: 'assigned', label: 'Ditugaskan ke Budi', actor: 'dispatcher@demo.local' },
    { at: T(1, 30), type: 'out_for_delivery', label: 'Dalam pengantaran', actor: null },
  ],
  pods: [
    { id: 'pod1', kind: 'photo', url: 'https://cdn.example/pod1.jpg', taken_at: T(1, 10), location: { lat: -6.91, lng: 107.61 },
      quality: { ok: false, issues: ['blurry'], blur_score: 0.42, brightness: 0.6, duplicate_of: null } },
    { id: 'pod2', kind: 'signature', url: 'https://cdn.example/sig1.png', taken_at: T(1, 11), location: null,
      quality: { ok: true, issues: [], blur_score: 0.9, brightness: 0.8, duplicate_of: null } },
  ],
  notifications: [
    { id: 'n1', order_id: 'o2', channel: 'whatsapp', template: 'out_for_delivery', status: 'sent', to_masked: '+62 822-****-2222',
      body: 'Paket Anda sedang diantar', error: null, created_at: T(1, 30), sent_at: T(1, 31) },
    { id: 'n2', order_id: 'o2', channel: 'sms', template: 'eta_changed', status: 'failed', to_masked: '+62 822-****-2222',
      body: 'ETA berubah', error: 'Provider timeout', created_at: T(2), sent_at: null },
  ],
  route: { id: 'r1', driver_name: 'Budi Santoso', vehicle_plate: 'D 1234 AB', sequence: 2, stops_before: 0 },
  failed_delivery_risk: 0.18, recipient_name: null, failure_reason: null, delivered_at: null,
};

export const geocodeSearch: GeocodeSearchResponse = {
  candidates: [
    { address: 'Jl. Kenari No. 3, Dago, Bandung', location: { lat: -6.8951, lng: 107.6302 }, confidence: 0.81, source: 'nominatim', area_name: 'Dago' },
    { address: 'Gg. Kenari, Coblong, Bandung', location: { lat: -6.8932, lng: 107.6155 }, confidence: 0.54, source: 'driver_learned', area_name: 'Coblong' },
  ],
};

export const publicTracking: PublicTracking = {
  order_ref: 'ORD-1002', status: 'out_for_delivery', status_label: 'Dalam pengantaran', service_type: 'express',
  eta_window: { start: T(2, 30), end: T(3, 30) }, deadline: T(3), stops_before: 2,
  driver: { first_name: 'Budi', vehicle_type: 'motorbike', location: { lat: -6.907, lng: 107.615 } },
  destination: { lat: -6.905, lng: 107.62 }, destination_area: 'Citarum', delivered_at: null, failure_reason: null, pod_photo_url: null,
  timeline: [
    { status: 'assigned', label: 'Pesanan diproses', at: T(0, 30) },
    { status: 'out_for_delivery', label: 'Dalam pengantaran', at: T(1, 30) },
  ],
  updated_at: NOW, refresh_after_s: 30, timezone: 'Asia/Jakarta',
};

// ---- analytics ------------------------------------------------------------------------------------------
export const metricsSummary: MetricsSummary = {
  depot_id: 'd1', from: '2026-09-29', to: DATE, orders: 812, delivered: 760, failed: 31, cancelled: 21, late: 44, on_time_rate: 0.942,
  avg_delivery_time_min: 312, avg_lead_time_from_dispatch_min: 96, total_distance_km: 4120.5, planned_distance_km: 3980.2,
  route_efficiency: 0.966, deliveries_per_driver_shift: 27.1, driver_utilization: 0.81, total_cost: 41250000, cost_per_delivery: 54276,
  km_per_delivery: 5.42,
  failure_reasons: [
    { reason: 'customer_absent', count: 18 },
    { reason: 'address_not_found', count: 9 },
    { reason: 'refused', count: 4 },
  ],
  series: [
    { date: '2026-10-04', delivered: 120, failed: 4, late: 6, on_time_rate: 0.95, km: 610, cost: 6100000 },
    { date: DATE, delivered: 98, failed: 6, late: 9, on_time_rate: 0.91, km: 560, cost: 5600000 },
  ],
};

export const driverMetrics: DriverMetrics[] = [
  { driver_id: 'drv1', driver_name: 'Budi Santoso', shifts: 6, deliveries: 160, failed: 5, late: 7, on_time_rate: 0.956, km: 720, avg_stops_per_shift: 27, utilization: 0.84 },
  { driver_id: null, driver_name: 'Driver 2', shifts: 5, deliveries: 130, failed: 8, late: 12, on_time_rate: null, km: 640, avg_stops_per_shift: 26, utilization: null },
];

export const routeMetrics: RouteMetrics[] = [
  { route_id: 'r1', date: DATE, driver_name: 'Budi Santoso', vehicle_plate: 'D 1234 AB', planned_km: 18.4, actual_km: 19.9, efficiency: 0.925,
    stops: 4, delivered: 1, failed: 0, late: 0, planned_duration_min: 390, actual_duration_min: null },
  { route_id: 'r2', date: '2026-10-04', driver_name: 'Siti Aminah', vehicle_plate: 'D 8891 XY', planned_km: 9.3, actual_km: null, efficiency: null,
    stops: 2, delivered: 1, failed: 1, late: 1, planned_duration_min: 240, actual_duration_min: 255 },
];

export const replay: ReplayData = {
  route: routes[0],
  planned_version: 1,
  actual: {
    pings: [
      { ts: T(0, 30), lat: -6.9175, lng: 107.6191, speed_kmh: 0 },
      { ts: T(0, 50), lat: -6.912, lng: 107.612, speed_kmh: 22 },
      { ts: T(1, 5), lat: -6.91, lng: 107.61, speed_kmh: 5 },
      { ts: T(2, 20), lat: -6.906, lng: 107.618, speed_kmh: 18 },
    ],
    events: [
      { ts: T(1, 5), type: 'arrived', stop_id: 's1', location: { lat: -6.91, lng: 107.61 } },
      { ts: T(1, 12), type: 'delivered', stop_id: 's1', location: null },
    ],
    stops: [
      { route_stop_id: 's1', sequence_planned: 1, sequence_actual: 1, planned_arrival: T(1), actual_arrival: T(1, 5), delay_min: 5, status: 'completed' },
      { route_stop_id: 's2', sequence_planned: 2, sequence_actual: null, planned_arrival: T(2, 30), actual_arrival: null, delay_min: null, status: 'en_route' },
      { route_stop_id: 's4', sequence_planned: 4, sequence_actual: null, planned_arrival: T(6), actual_arrival: null, delay_min: -3, status: 'pending' },
    ],
  },
  summary: { planned_km: 18.4, actual_km: 7.2, planned_duration_min: 390, actual_duration_min: null, on_time_rate: 1, sequence_adherence: 0.95 },
};

export const etaAccuracy: EtaAccuracy = {
  mae_min_60: 8.7, samples: 1520, within_10_min_pct: 0.71,
  by_hour: [
    { hour: 8, mae_min: 7.1, samples: 210 },
    { hour: 12, mae_min: 11.4, samples: 300 },
  ],
};

export const etaModel: EtaModelInfo = {
  version: '2026.10.01', status: 'trained', trained_at: '2026-10-01T20:00:00Z',
  metrics: { mae_min: 8.9, p10_p90_coverage: 0.79, samples: 48000 }, features: ['hour', 'weekday', 'area', 'vehicle_type', 'parcels'],
};

export const job: Job = {
  id: 'job-1', kind: 'what_if', status: 'running', progress: 0.4, message: 'Menghitung skenario', result: null, error: null,
  created_at: T(2), started_at: T(2), finished_at: null,
};

// ---- network --------------------------------------------------------------------------------------------
const siteBase = {
  timezone: 'Asia/Jakarta', opening_hours: { mon: [{ open: '06:00', close: '22:00' }] }, receiving_windows: [], dock_count: 0,
  storage_capacity_m3: null, temperature_zones: [] as Site['temperature_zones'], max_vehicle_type: null, pickers: 0, avg_pick_minutes: 0,
  promise_minutes: null, throughput_cases_per_day: null, fixed_cost_per_day: null, is_active: true,
  contacts: [] as Site['contacts'],
  created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
};

export const sites: Site[] = [
  { ...siteBase, id: 's-dc1', code: 'DC-BDG', name: 'DC Bandung', kind: 'dc', region: 'Jawa Barat', address: 'Gedebage',
    location: { lat: -6.94, lng: 107.69 }, dock_count: 8, storage_capacity_m3: 12000, temperature_zones: ['dry', 'chilled', 'frozen'],
    throughput_cases_per_day: 40000, fixed_cost_per_day: 15000000,
    contacts: [{ name: 'Andi Saputra', role: 'pic', phone: '+6281200000001', email: 'pic.dc-bdg@demo.local' },
               { name: 'Budi Hartono', role: 'manager', phone: '+6281200000002', email: null }] },
  { ...siteBase, id: 's-cw', code: 'CW-01', name: 'Gudang Pusat', kind: 'central_warehouse', region: 'Jawa Barat', address: 'Cikarang',
    location: { lat: -6.3, lng: 107.15 }, dock_count: 12 },
  { ...siteBase, id: 's-ds1', code: 'DS-DGO', name: 'Dark store Dago', kind: 'dark_store', region: 'Jawa Barat', address: 'Dago',
    location: { lat: -6.885, lng: 107.615 }, pickers: 6, avg_pick_minutes: 4, promise_minutes: 20 },
  { ...siteBase, id: 's-st1', code: 'ST-001', name: 'Toko Riau', kind: 'store', region: 'Jawa Barat', address: 'Jl. Riau',
    location: { lat: -6.91, lng: 107.62 }, receiving_windows: [{ start: '05:00', end: '09:00' }], max_vehicle_type: 'cde' },
];

export const skus: Sku[] = [
  { id: 'k1', code: 'SKU-MLK1L', name: 'Susu UHT 1L', category: 'Susu', temp_zone: 'chilled', unit_weight_kg: 1.05, unit_volume_m3: 0.0012,
    case_pack: 12, price: 18500, unit_cost: 15000, is_active: true, substitutes: ['SKU-MLK1L-B'], shelf_life_days: 60,
    allocation_controlled: false, abc_class: null },
  { id: 'k2', code: 'SKU-RICE5', name: 'Beras 5 kg', category: 'Sembako', temp_zone: 'dry', unit_weight_kg: 5, unit_volume_m3: 0.006,
    case_pack: 4, price: 72000, unit_cost: 64000, is_active: true, substitutes: [], shelf_life_days: null,
    allocation_controlled: true, abc_class: 'A' },
];

export const inventory: InventoryLevel[] = [
  { site_id: 's-ds1', site_code: 'DS-DGO', sku_id: 'k1', sku_code: 'SKU-MLK1L', sku_name: 'Susu UHT 1L', on_hand: 40, in_transit: 24, reserved: 6,
    available: 34, shelf_capacity: 120, days_of_cover: 0.8, updated_at: '2026-10-05T02:50:00Z', age_s: 600, stale: true },
  { site_id: 's-dc1', site_code: 'DC-BDG', sku_id: 'k2', sku_code: 'SKU-RICE5', sku_name: 'Beras 5 kg', on_hand: 4000, in_transit: 0, reserved: 120,
    available: 3880, shelf_capacity: null, days_of_cover: 12.5, updated_at: '2026-10-04T20:00:00Z', age_s: 25200, stale: false },
];

export const freshness: InventoryFreshness[] = [
  { site_id: 's-ds1', site_code: 'DS-DGO', kind: 'dark_store', last_update: '2026-10-05T02:50:00Z', age_s: 600, stale: true },
  { site_id: 's-dc1', site_code: 'DC-BDG', kind: 'dc', last_update: '2026-10-04T20:00:00Z', age_s: 25200, stale: false },
  { site_id: 's-st1', site_code: 'ST-001', kind: 'store', last_update: null, age_s: null, stale: true },
];

const h3a = cellForPoint({ lat: -6.885, lng: 107.615 }, 8);
const h3b = cellForPoint({ lat: -6.91, lng: 107.62 }, 8);
export const serviceAreas: ServiceAreaCell[] = [
  { h3: h3a, primary_site_id: 's-ds1', backup_site_id: 's-dc1', demand_weight: 0.8 },
  { h3: h3b, primary_site_id: 's-dc1', backup_site_id: null, demand_weight: null },
];

export const assignments: StoreAssignment[] = [
  { store_id: 's-st1', store_code: 'ST-001', temp_zone: 'dry', dc_id: 's-dc1', dc_code: 'DC-BDG', locked: false, effective_from: '2026-09-01' },
];

export const deliverySchedules: DeliverySchedule[] = [{ store_id: 's-st1', store_code: 'ST-001', weekdays: ['mon', 'thu'], frequency: 2, locked: false }];

export const forecast: ForecastData = {
  id: 'fc1', created_at: T(1), model: 'lightgbm-mlforecast', metrics: { wape: 0.18, bias: -0.02 },
  history: [
    { date: '2026-10-03', qty: 31 },
    { date: '2026-10-04', qty: 36 },
  ],
  series: [
    { site_id: 's-ds1', sku_id: 'k1', date: DATE, qty: 34, lo: 28, hi: 41 },
    { site_id: 's-ds1', sku_id: 'k1', date: '2026-10-06', qty: 38, lo: 30, hi: 47 },
  ],
};

const replMetrics: NonNullable<ReplenishmentPlan['metrics']> = {
  destinations: 1, lines: 2, units: 600, cases: 50, trips: 1, vehicles_used: 1, total_km: 42.5, total_cost: 820000, cost_per_case: 16400,
  avg_fill_rate: 0.86, capped_lines: 1, late_stops: 0, unserved_destinations: 1, not_scheduled_today: 3, solve_time_s: 8.2,
};

export const replenishmentPlans: ReplenishmentPlan[] = [
  { id: 'rp1', kind: 'store_replenishment', plan_date: DATE, delivery_date: '2026-10-06', status: 'completed', source_site_ids: ['s-dc1'],
    job_id: 'job-rp1', progress: 1, params: { cover_days: 3, service_level: 0.95, include_routing: true, time_limit_s: 60 },
    metrics: replMetrics, explanation: null, explanation_source: null, error: null, created_at: T(1), approved_at: null, approved_by: null },
  { id: 'rp2', kind: 'dark_store_restock', plan_date: DATE, delivery_date: DATE, status: 'running', source_site_ids: ['s-cw'],
    job_id: 'job-rp2', progress: 0.35, params: { cover_days: 1, service_level: 0.9, include_routing: true, time_limit_s: 30 },
    metrics: null, explanation: null, explanation_source: null, error: null, created_at: T(2), approved_at: null, approved_by: null },
];

const trip: TruckTrip = {
  id: 't1', source_site_id: 's-dc1', vehicle_id: 'v3', vehicle_plate: 'D 9010 TR', vehicle_type: 'cde', trip_no: 1, dock: 2,
  load_start_at: '2026-10-05T21:00:00Z', departure_at: '2026-10-05T21:30:00Z', return_at: '2026-10-06T01:30:00Z',
  distance_m: 42500, duration_s: 14400, cost: 820000, fill: { dry: 0.9, chilled: 0.75, frozen: null, overall: 0.86 },
  stops: [
    { sequence: 1, site_id: 's-st1', site_code: 'ST-001', site_name: 'Toko Riau', location: { lat: -6.91, lng: 107.62 },
      arrival_at: '2026-10-05T22:10:00Z', departure_at: '2026-10-05T22:40:00Z', window_start: '2026-10-05T22:00:00Z',
      window_end: '2026-10-06T02:00:00Z', late_s: 0, cases: { dry: 30, chilled: 20 }, weight_kg: 420, volume_m3: 1.6, backhaul_crates: 4 },
  ],
  load_sequence: [
    { position: 1, site_code: 'ST-001', zone: 'chilled', cases: 20 },
    { position: 2, site_code: 'ST-001', zone: 'dry', cases: 30 },
  ],
  geometry: null,
};

export const replenishmentDetail: ReplenishmentPlanDetail = {
  ...replenishmentPlans[0],
  trips: [trip],
  unserved: [{ site_id: 's-ds1', site_code: 'DS-DGO', reason: 'Jendela penerimaan tidak terjangkau' }],
};

export const replenishmentLines: ReplenishmentLine[] = [
  { destination_id: 's-st1', destination_code: 'ST-001', sku_id: 'k1', sku_code: 'SKU-MLK1L', temp_zone: 'chilled', forecast: 180, safety_stock: 40,
    on_hand: 20, in_transit: 0, raw_qty: 200, cases: 17, qty: 204, capped_by_shelf: false, note: null, source_id: 's-dc1', source_code: 'DC-BDG' },
  { destination_id: 's-st1', destination_code: 'ST-001', sku_id: 'k2', sku_code: 'SKU-RICE5', temp_zone: 'dry', forecast: 60, safety_stock: 12,
    on_hand: 10, in_transit: 0, raw_qty: 62, cases: 16, qty: 64, capped_by_shelf: true, note: 'Dibatasi kapasitas rak', source_id: null,
    source_code: null },
];

export const darkStores: DarkStoreStatus[] = [
  { site: sites[2], picker_queue: 3, active_pickers: 4, riders_idle: 2, riders_busy: 5, orders_open: 9, orders_today: 312,
    on_time_rate_today: 0.96, inventory_stale: true, shrink_factor: 0.7, serviceable_radius_km: 2.8 },
];

export const qcOrders: QcOrder[] = [
  { id: 'q1', external_ref: 'QC-5001', status: 'picking', location: { lat: -6.889, lng: 107.611 }, area_h3: h3a,
    items: [{ sku_code: 'SKU-MLK1L', qty: 2, substituted_from: null }, { sku_code: 'SKU-MLK1L-B', qty: 1, substituted_from: 'SKU-MLK1L' }],
    dark_store_id: 's-ds1', dark_store_code: 'DS-DGO', parent_order_id: null, promise_minutes: 20, promised_at: T(3, 15), eta_at: T(3, 12),
    rider_id: null, rider_name: null, batch_id: null,
    allocation: { decided_in_ms: 140, candidates: [
      { site_id: 's-ds1', site_code: 'DS-DGO', eta_min: 14, feasible: true, reason: null },
      { site_id: 's-dc1', site_code: 'DC-BDG', eta_min: null, feasible: false, reason: 'Bukan dark store' },
    ], substitutions: [{ sku_code: 'SKU-MLK1L', substitute_code: 'SKU-MLK1L-B', qty: 1 }], split: false },
    reject_reason: null, cancel_reason: null, on_time: null, created_at: T(2, 55), allocated_at: T(2, 55), picked_up_at: null, delivered_at: null },
  { id: 'q2', external_ref: 'QC-5002', status: 'delivered', location: { lat: -6.88, lng: 107.62 }, area_h3: h3a,
    items: [{ sku_code: 'SKU-RICE5', qty: 1, substituted_from: null }], dark_store_id: 's-ds1', dark_store_code: 'DS-DGO', parent_order_id: null,
    promise_minutes: 20, promised_at: T(2, 20), eta_at: T(2, 18), rider_id: 'drv1', rider_name: 'Budi Santoso', batch_id: 'b1',
    allocation: null, reject_reason: null, cancel_reason: null, on_time: true, created_at: T(2), allocated_at: T(2), picked_up_at: T(2, 8), delivered_at: T(2, 17) },
];

export const riders: RiderStatus[] = [
  { driver_id: 'drv1', name: 'Budi Santoso', site_id: 's-ds1', status: 'delivering', location: { lat: -6.886, lng: 107.617 }, batch_id: 'b1',
    order_ids: ['q2'], orders_today: 14, online_since: T(0) },
  { driver_id: 'drv2', name: 'Siti Aminah', site_id: 's-ds1', status: 'idle', location: null, batch_id: null, order_ids: [], orders_today: 9, online_since: T(1) },
];

export const batches: QcBatch[] = [
  { id: 'b1', site_id: 's-ds1', rider_id: 'drv1', rider_name: 'Budi Santoso', order_ids: ['q2'], sequence: ['q2'], created_at: T(2, 5),
    departed_at: T(2, 8), est_return_at: T(2, 30), total_distance_m: 3200 },
];

export const qcConditions: QcConditions = { raining: true, rain_mm_h: 7.5, peak_override: null, updated_at: T(2) };

export const transfers: TransferSuggestion[] = [
  { id: 'tr1', from_site_id: 's-dc1', from_site_code: 'DC-BDG', to_site_id: 's-ds1', to_site_code: 'DS-DGO', sku_id: 'k1', sku_code: 'SKU-MLK1L',
    qty: 48, transfer_cost: 85000, expected_lost_sales: 310000, saving: 225000, status: 'suggested', created_at: T(2),
    trigger: 'manual', request_id: null, details: { kind: 'merchant', km: 4.2, minutes: 12 } },
];

export const scenarios: NetworkScenario[] = [
  {
    id: 'sc1', name: 'Tutup DS Dago, buka DS Cihampelas', site_kind: 'dark_store', status: 'completed',
    params: { open_sites: [{ name: 'DS Cihampelas', location: { lat: -6.894, lng: 107.604 }, capacity: 500 }], close_site_ids: ['s-ds1'], merge: [],
      reach_minutes: 20, let_optimizer_choose: false },
    baseline: { total_cost: 52000000, transport_cost: 30000000, fixed_cost: 22000000, demand_within_minutes_pct: 82, service_level: 0.97, avg_minutes: 14.2,
      sites: [{ site_id: 's-ds1', name: 'Dark store Dago', location: { lat: -6.885, lng: 107.615 }, open: true, assigned_demand: 1200, utilization: 0.8 }] },
    result: { total_cost: 49500000, transport_cost: 28000000, fixed_cost: 21500000, demand_within_minutes_pct: 88, service_level: 0.98, avg_minutes: 12.9,
      sites: [
        { site_id: 's-ds1', name: 'Dark store Dago', location: { lat: -6.885, lng: 107.615 }, open: false, assigned_demand: 0, utilization: null },
        { site_id: null, name: 'DS Cihampelas', location: { lat: -6.894, lng: 107.604 }, open: true, assigned_demand: 1250, utilization: 0.83 },
      ] },
    explanation: 'Membuka DS Cihampelas memperpendek waktu antar rata-rata.', explanation_source: 'template', error: null, created_at: T(1),
  },
  {
    id: 'sc2', name: 'Gabung DC', site_kind: 'dc', status: 'running',
    params: { open_sites: [], close_site_ids: [], merge: [{ from_site_id: 's-cw', into_site_id: 's-dc1' }], reach_minutes: 60, let_optimizer_choose: true },
    baseline: null, result: null, explanation: null, explanation_source: null, error: null, created_at: T(2),
  },
];

export const coverage: CoverageResponse = {
  source: 'approx',
  sites: [
    {
      site_id: 's-ds1', site_code: 'DS-DGO',
      isochrones: [
        { minutes: 10, geometry: { type: 'MultiPolygon', coordinates: [[[[107.6, -6.87], [107.63, -6.87], [107.63, -6.9], [107.6, -6.9], [107.6, -6.87]]]] } },
        { minutes: 20, geometry: { type: 'MultiPolygon', coordinates: [[[[107.58, -6.85], [107.65, -6.85], [107.65, -6.92], [107.58, -6.92], [107.58, -6.85]]]] } },
      ],
    },
  ],
  demand: [
    { h3: h3a, weight: 0.9 },
    { h3: h3b, weight: 0.3 },
  ],
};

export const networkDashboard: NetworkDashboard = {
  kpis: { cost_per_case: 16400, truck_fill: 0.86, on_shelf_availability: 0.97, promise_hit_rate: 0.95, stockout_cancellations: 12, orders_per_rider_hour: 2.4 },
  by_site: [
    { site_id: 's-ds1', site_code: 'DS-DGO', site_name: 'Dark store Dago', kind: 'dark_store', region: 'Jawa Barat', cost_per_case: null, truck_fill: null,
      on_shelf_availability: 0.95, promise_hit_rate: 0.96 },
    { site_id: 's-dc1', site_code: 'DC-BDG', site_name: 'DC Bandung', kind: 'dc', region: null, cost_per_case: 16400, truck_fill: 0.86,
      on_shelf_availability: null, promise_hit_rate: null },
  ],
  by_region: [{ region: 'Jawa Barat', cost_per_case: 16400, truck_fill: 0.86, on_shelf_availability: 0.97, promise_hit_rate: 0.95 }],
  series: [
    { date: '2026-10-04', cost_per_case: 16800, truck_fill: 0.84, on_shelf_availability: 0.96, promise_hit_rate: 0.94 },
    { date: DATE, cost_per_case: 16400, truck_fill: 0.86, on_shelf_availability: 0.97, promise_hit_rate: null },
  ],
};

export const fleetLoans: FleetLoan[] = [
  { id: 'fl1', vehicle_id: 'v2', vehicle_plate: 'D 8891 XY', from_site_id: 's-dc1', to_site_id: 's-ds1', start_date: DATE, end_date: '2026-10-07',
    status: 'requested', reason: 'Puncak permintaan', requested_by: 'ops@demo.local', decided_by: null, created_at: T(1) },
  { id: 'fl2', vehicle_id: 'v1', vehicle_plate: 'D 1234 AB', from_site_id: 's-dc1', to_site_id: 's-st1', start_date: '2026-10-01', end_date: '2026-10-03',
    status: 'approved', reason: null, requested_by: 'ops@demo.local', decided_by: 'admin@demo.local', created_at: '2026-09-30T01:00:00Z' },
];

export const forecastRuns: ForecastRun[] = [
  { id: 'fc1', created_at: T(1), model: 'lightgbm-mlforecast', start: DATE, horizon_days: 14, sites: 4, skus: 2, metrics: { wape: 0.18, bias: -0.02 } },
  { id: 'fc0', created_at: '2026-10-04T01:00:00Z', model: 'seasonal-naive', start: '2026-10-04', horizon_days: 7, sites: null, skus: null, metrics: { wape: null, bias: null } },
];

export const promotions: Promotion[] = [{ id: 'pr1', sku_code: 'SKU-MLK1L', site_code: null, region: 'Jawa Barat', start: DATE, end: '2026-10-12', uplift: 0.25 }];
export const calendar: CalendarDay[] = [
  { date: '2026-10-25', kind: 'payday', name: 'Gajian', source: 'builtin' },
  { date: '2026-12-24', kind: 'cuti_bersama', name: 'Cuti bersama Natal', source: 'custom' },
  { date: '2026-12-20', kind: 'truck_ban', name: 'Pembatasan angkutan barang', source: 'custom' },
];

// ---- procurement & stock-out prevention (docs/PROCUREMENT_USE_CASES.md) -------------------------------------
export const policy: ProcurementPolicy = {
  risk_interval_minutes: 30,
  risk_thresholds: { A: { critical: 0.4, warning: 0.15 }, B: { critical: 0.5, warning: 0.2 }, C: { critical: 0.6, warning: 0.3 } },
  critical_on_expected_stockout: true, hysteresis: 0.05, abc_split: [0.8, 0.95],
  trading_hours: { store: ['07:00', '22:00'], dark_store: ['06:00', '23:59'] }, regular_arrival_time: '08:00',
  auto_request: true, service_level: 0.95, emergency_lead_hours: { store: 12, dark_store: 3 }, needed_by_buffer_hours: 4,
  loading_minutes: 45, auto_approve_max_value: 5000000, batch_cutoff_minutes: 120, ack_escalation_minutes: 60,
  notify_channels: ['whatsapp', 'email'], sourcing_level: 2, single_source: true, cost_per_case_km: 120, drop_cost: 25000,
  deviation_penalty_per_case: 50, dc_safety_days: 0, sourcing_time_limit_s: 20,
  transfer_max_minutes: { store: 45, dark_store: 30, dc: 240, central_warehouse: 240 }, transfer_fixed_cost: 150000,
  transfer_cost_per_km: 4500, truck_ban_capacity_factor: 0, prebuild_holding_cost_per_case_day: 150, backroom_factor: 0.5,
  po_service_level: 0.97, po_review_days: 7, order_cost: 250000, holding_cost_rate: 0.25, eoq_min_lot: false,
  shelf_life_sell_fraction: 0.8,
};

export const riskSummary: RiskSummary = {
  critical: 3, warning: 7, lost_value: 1250000, stale: 1, sites: 4, with_request: 2, last_run_at: T(2, 30),
  pending_requests: 2, unfulfillable_requests: 1, interval_minutes: 30,
};

export const stockoutRisks: StockoutRisk[] = [
  { id: 'rk1', site_id: 's-st1', site_code: 'ST-001', site_name: 'Toko Riau', site_kind: 'store', region: 'Jawa Barat', sku_id: 'k2',
    sku_code: 'SKU-RICE5', sku_name: 'Beras 5 kg', category: 'Sembako', status: 'open', severity: 'critical', abc_class: 'A',
    p_stockout: 0.938, peak_p: 0.938, available: 75, on_hand: 75, inbound: 0, mu_t: 96.6, sigma_t: 14, window_days: 3,
    next_delivery_at: '2026-10-08T01:00:00Z', stockout_date: '2026-10-07', stockout_at: '2026-10-07T09:00:00Z', expected_short: 22,
    lost_value: 176000, method: 'normal', stale: false, request_id: 'rq1', no_request_reason: null,
    explanation: 'Sabtu ×1,30, Desember ×1,15, pra-Natal ×1,20', demand_source: 'seasonal',
    days: [
      { date: DATE, share: 0.4, mu: 11, mu_day: 27.6, sigma_day: 6.9, remaining: 64,
        weights: [{ factor: 'dow', key: 'sat', weight: 1.3, source: 'learned' }, { factor: 'event', key: 'nataru:-5', weight: 1.2, source: 'default' }] },
      { date: '2026-10-06', share: 1, mu: 35.9, mu_day: 35.9, sigma_day: 9, remaining: 28.1, weights: [] },
    ],
    opened_at: T(1), first_critical_at: T(1), computed_at: T(2, 30), resolved_at: null },
  { id: 'rk2', site_id: 's-ds1', site_code: 'DS-DGO', site_name: 'Dark store Dago', site_kind: 'dark_store', region: 'Jawa Barat', sku_id: 'k1',
    sku_code: 'SKU-MLK1L', sku_name: 'Susu UHT 1L', category: 'Susu', status: 'open', severity: 'warning', abc_class: 'B',
    p_stockout: 0.27, peak_p: 0.31, available: 12, on_hand: 6, inbound: 6, mu_t: 9.5, sigma_t: 3.1, window_days: 0.8,
    next_delivery_at: '2026-10-05T23:00:00Z', stockout_date: null, stockout_at: null, expected_short: 0.6, lost_value: 2100,
    method: 'poisson', stale: true, request_id: null, no_request_reason: 'regular_first', explanation: '', demand_source: 'forecast',
    days: [], opened_at: T(0), first_critical_at: null, computed_at: T(2, 30), resolved_at: null },
];

export const requests: ReplenishmentRequest[] = [
  { id: 'rq1', site_id: 's-st1', site_code: 'ST-001', site_name: 'Toko Riau', sku_id: 'k2', sku_code: 'SKU-RICE5', sku_name: 'Beras 5 kg',
    source_site_id: 's-dc1', source_code: 'DC-BDG', source_name: 'DC Bandung', qty: 48, cases: 12, case_pack: 4, value: 3072000,
    urgency: 'critical', status: 'pending_approval', needed_by: '2026-10-07T05:00:00Z', eta: '2026-10-05T15:00:00Z', late: false,
    auto_approved: false, reason: null,
    message: 'ST-001 Toko Riau, Beras 5 kg: stok 75 pcs, diperkirakan habis Rabu 7 Okt (peluang 94%). Usul kirim 12 karton dari DC-BDG sebelum Rabu 7 Okt 12:00.',
    sourcing_reason: 'Gudang asal DC-BDG (8,2 km)', sourcing: { reason: { code: 'home', km: 8.2 }, late: false },
    breakdown: { qty: 48, cases: 12, case_pack: 4, raw_qty: 44.7, available: 75, available_at_eta: 70, mu_pre: 5, mu_t: 96.6, sigma_t: 14,
                 z: 1.645, capped: null, p_window: 0.9, p_after: 0.03, p_stockout: 0.938, on_hand: 75, inbound: 0,
                 stockout_at: '2026-10-07T09:00:00Z', next_delivery_at: '2026-10-08T01:00:00Z' },
    risk_id: 'rk1', plan_id: null, transfer_id: null, created_by: 'system', created_at: T(2), acknowledged_at: null, acknowledged_by: null,
    decided_at: null, decided_by: null, escalated_at: null, dispatched_at: null, delivered_at: null },
  { id: 'rq2', site_id: 's-ds1', site_code: 'DS-DGO', site_name: 'Dark store Dago', sku_id: 'k1', sku_code: 'SKU-MLK1L', sku_name: 'Susu UHT 1L',
    source_site_id: null, source_code: null, source_name: null, qty: 24, cases: 2, case_pack: 12, value: 360000, urgency: 'manual',
    status: 'unfulfillable', needed_by: T(6), eta: null, late: false, auto_approved: false, reason: null,
    message: 'DS-DGO Dark store Dago, Susu UHT 1L: butuh 2 karton tetapi tidak ada gudang dengan stok.', sourcing_reason: '',
    sourcing: { reason: { code: 'unmet' }, late: false },
    breakdown: { substitutes: [{ sku_id: 'k1b', sku_code: 'SKU-MLK1L-B', sku_name: 'Susu UHT 1L (B)', available: 14 }] },
    risk_id: null, plan_id: null, transfer_id: null, created_by: 'ops@demo.local', created_at: T(1, 30), acknowledged_at: T(1, 40),
    acknowledged_by: 'ops@demo.local', decided_at: null, decided_by: null, escalated_at: null, dispatched_at: null, delivered_at: null },
];

export const seasonalityScopes: SeasonalityScopes = { categories: ['Sembako', 'Susu'], regions: ['Jawa Barat'], last_learned_at: T(0), learned_rows: 120 };

export const seasonalityView: SeasonalityView = {
  category: '*', region: '*',
  items: [
    ...(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map((d, i) => ({
      factor: 'dow' as const, key: d, weight: [0.92, 0.9, 0.93, 0.95, 1.02, 1.18, 1.1][i], source: 'learned' as const,
      row: { id: `w-${d}`, category: '*', region: '*', factor: 'dow' as const, key: d, weight: [0.92, 0.9, 0.93, 0.95, 1.02, 1.18, 1.1][i],
             prior: 1, raw: 1, learned: 1, override: null, n_obs: 12, source: 'learned' as const, updated_at: T(0), updated_by: 'system' },
    })),
    ...Array.from({ length: 12 }, (_, i) => ({ factor: 'month' as const, key: String(i + 1), weight: i === 11 ? 1.08 : 1, source: 'default' as const, row: null })),
    { factor: 'payday', key: 'payday', weight: 1.11, source: 'learned', row: null },
    ...Array.from({ length: 22 }, (_, i) => ({ factor: 'event' as const, key: `lebaran:${i - 14}`, weight: i < 14 ? 1.25 : i < 17 ? 0.6 : 0.9,
      source: (i === 11 ? 'override' : 'default') as 'override' | 'default', row: null })),
    { factor: 'event', key: 'cuti_bersama:0', weight: 1.04, source: 'learned', row: null },
  ],
};

export const eventWindows: EventWindow[] = [
  { event: 'nataru', name: 'Natal & Tahun Baru', name_en: 'Christmas & New Year', anchor: '2026-12-25', start: '2026-12-18', end: '2027-01-01' },
  { event: 'lebaran', name: 'Lebaran (Idul Fitri)', name_en: 'Lebaran (Eid al-Fitr)', anchor: '2027-03-10', start: '2027-02-24', end: '2027-03-17' },
];

export const prebuildPlans: PrebuildPlan[] = [
  { id: 'pb1', dc_id: 's-dc1', dc_code: 'DC-BDG', name: 'DC-BDG Natal & Tahun Baru 2026', event: 'nataru', start: '2026-12-01', end: '2027-01-01',
    status: 'completed', params: {}, error: null, job_id: 'job1', created_by: 'ops@demo.local', created_at: T(1), applied_at: null, applied_by: null,
    result: {
      dc_id: 's-dc1', dc_code: 'DC-BDG', stores: 40, sku_count: 30, throughput_cases_per_day: 600, room_cases: 2400,
      total_pull_forward_cases: 520, peak_extra_cases: 380, short_cases: 0,
      days: [
        { date: '2026-12-18', demand_cases: 420, perishable_cases: 40, capacity_cases: 600, ship_cases: 600, pull_forward_cases: 180,
          extra_stock_cases: 180, short_cases: 0, flag: null },
        { date: '2026-12-20', demand_cases: 640, perishable_cases: 60, capacity_cases: 0, ship_cases: 0, pull_forward_cases: -580,
          extra_stock_cases: 0, short_cases: 0, flag: 'truck_ban' },
      ],
      store_allocations: [{ store_id: 's-st1', store_code: 'ST-001', by_date: { '2026-12-18': 12 }, total_cases: 12 }],
      skus: [{ sku_id: 'k2', sku_code: 'SKU-RICE5', extra_cases: 40, extra_units: 160, needed_by: '2026-12-18' }],
    } },
];

export const supplierSkus: SupplierSku[] = [
  { id: 'ss1', supplier_id: 's-sup1', supplier_code: 'SUP-02', supplier_name: 'Pemasok Sembako Karawang', sku_id: 'k2', sku_code: 'SKU-RICE5',
    sku_name: 'Beras 5 kg', lead_time_days: 3, lead_time_sd: 1, lead_time_samples: 4, moq: 40, pack: 4, effective_pack: 4, price: 62000,
    effective_price: 62000, order_weekdays: ['tue', 'fri'], dc_ids: [], is_primary: true, is_active: true, updated_at: T(0) },
];

export const purchaseOrders: PurchaseOrder[] = [
  { id: 'po1', code: 'PO-261005-0001', supplier_id: 's-sup1', supplier_code: 'SUP-02', supplier_name: 'Pemasok Sembako Karawang',
    dc_id: 's-dc1', dc_code: 'DC-BDG', dc_name: 'DC Bandung', status: 'suggested', trigger: 'review', order_date: DATE,
    expected_date: '2026-10-08', received_date: null, total_value: 9920000, line_count: 1, units: 160, received_units: 0, note: null,
    created_by: 'system', created_at: T(0), approved_at: null, approved_by: null, sent_at: null, cancelled_at: null,
    lines: [{ id: 'pl1', sku_id: 'k2', sku_code: 'SKU-RICE5', sku_name: 'Beras 5 kg', case_pack: 4, qty: 160, received_qty: 0, unit_price: 62000,
              value: 9920000, breakdown: { mu_daily: 30, lead_time_days: 3, lead_time_sd: 1, review_days: 3, protection_days: 6, mu_p: 180,
                                           sigma_p: 35, z: 1.88, order_up_to: 246, inventory_position: 90, on_hand: 100, reserved: 10,
                                           on_order: 0, reorder_point: 140, eoq: 410, pack: 4, moq: 40, prebuild_units: 0, capped: null,
                                           trigger: 'review', raw_qty: 156 } }] },
];

export const staffNotifications: StaffNotification[] = [
  { id: 'sn1', site_id: 's-dc1', channel: 'whatsapp', provider: 'log', recipient: '+62 812-0000-0101', contact_name: 'Budi (PIC gudang)', template: 'replenishment_request',
    subject: '2 permintaan kirim darurat untuk DC-BDG', body: '- ST-001 Toko Riau, Beras 5 kg: kirim 12 karton\n- ST-002 Toko Dago, Susu UHT 1L: kirim 2 karton',
    status: 'sent', error: null, ref_type: 'site', ref_id: 's-dc1', created_at: T(2), sent_at: T(2, 1) },
  { id: 'sn2', site_id: 's-dc1', channel: 'email', provider: 'smtp', recipient: 'gudang.bdg@example.com', contact_name: null, template: 'replenishment_escalation',
    subject: 'Eskalasi: 1 permintaan belum dikonfirmasi', body: 'Permintaan untuk DC-BDG belum dikonfirmasi selama 60 menit.',
    status: 'failed', error: 'SMTP timeout', ref_type: 'site', ref_id: 's-dc1', created_at: T(3), sent_at: null },
];

export const procurementKpis: ProcurementKpis = {
  from: '2026-09-08', to: DATE, stockout_days: 14, alert_recall: 0.86, alert_precision: 0.71,
  emergency: {
    requests: 23, auto_approved: 15, dispatched: 19, rejected: 2, unfulfillable: 1, value: 41500000,
    weekly: [
      { week: '2026-09-07', requests: 4, dispatched: 3, value: 6200000 },
      { week: '2026-09-14', requests: 7, dispatched: 6, value: 12800000 },
    ],
    rejection_reasons: [{ reason: 'Stok toko sudah dihitung ulang', count: 2 }],
  },
  forecast_error: { event: { wape: 0.34, bias: 0.06, units: 5200 }, normal: { wape: 0.27, bias: -0.02, units: 38400 } },
  dc_days_of_cover: [
    { site_id: 's-dc1', site_code: 'DC-BDG', stock_units: 48200, daily_outbound_units: 3150.5, days_of_cover: 15.3 },
    { site_id: 's-cw1', site_code: 'CW-KRW', stock_units: 0, daily_outbound_units: 0, days_of_cover: null },
  ],
};

/** A fresh deployment: no stock-outs, no emergencies, no forecasts yet (every ratio is null). */
export const procurementKpisEmpty: ProcurementKpis = {
  from: '2026-09-08', to: DATE, stockout_days: 0, alert_recall: null, alert_precision: null,
  emergency: { requests: 0, auto_approved: 0, dispatched: 0, rejected: 0, unfulfillable: 0, value: 0, weekly: [], rejection_reasons: [] },
  forecast_error: { event: { wape: null, bias: null, units: 0 }, normal: { wape: null, bias: null, units: 0 } },
  dc_days_of_cover: [],
};
