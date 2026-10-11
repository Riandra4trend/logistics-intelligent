// Request / response shapes that docs/API.md describes inline in its endpoint tables
// (not as named interfaces). Field names are exactly as written in the contract.
// Where the contract leaves a field untyped (e.g. `{ driver_id; date; reason }`) the type
// chosen here is an assumption recorded in web/CONTRACT_NOTES.md.
import type {
  AddressType,
  Alert,
  DeliverySchedule,
  Depot,
  Driver,
  ID,
  ISODateTime,
  Kpis,
  LatLng,
  LocalDate,
  LocalTime,
  NetworkScenario,
  Notification,
  Order,
  OrderCreate,
  OrderStatus,
  PlanMetrics,
  PlanParams,
  PlanStatus,
  ProcurementPolicy,
  QcOrderStatus,
  QcBatch,
  ReoptEvent,
  ReplenishmentPlan,
  RestrictionZone,
  Role,
  Route,
  RouteStatus,
  RouteStop,
  ServiceAreaCell,
  ServiceType,
  Shift,
  Site,
  SiteKind,
  Sku,
  SuggestedAction,
  TempZone,
  TransferSuggestion,
  TruckTrip,
  User,
  Vehicle,
  VehicleLive,
  VehicleType,
  Weekday,
  WeightFactor,
  WhatIfScenario,
} from './types';

// ---- 1. Auth -------------------------------------------------------------------------------------
export interface LoginRequest { email: string; password: string }
export interface RefreshRequest { refresh_token: string }
export interface UpdateMeRequest { name?: string; locale?: 'id' | 'en'; current_password?: string; new_password?: string }
export interface UserListQuery { role?: Role; q?: string; page?: number; page_size?: number }
export interface UserCreate {
  email: string; name: string; role: Role; password: string;
  depot_ids?: ID[]; driver_id?: ID | null; locale?: 'id' | 'en';
}
/** ASSUMPTION: PATCH /users/{id} accepts any subset of these fields. */
export type UserUpdate = Partial<Omit<UserCreate, 'password'>> & { password?: string; is_active?: boolean };

// ---- 2. Master data ------------------------------------------------------------------------------
/** ASSUMPTION: POST /depots takes the Depot fields minus server-managed ones. */
export type DepotCreate = Omit<Depot, 'id' | 'created_at' | 'updated_at' | 'is_active'> & { is_active?: boolean };
export type DepotUpdate = Partial<DepotCreate>;

export interface VehicleListQuery { depot_id?: ID; type?: VehicleType; status?: Vehicle['status']; q?: string }
/** ASSUMPTION: plate_parity is derived server-side and therefore not sent. */
export type VehicleCreate = Omit<Vehicle, 'id' | 'plate_parity' | 'created_at' | 'updated_at'>;
export type VehicleUpdate = Partial<VehicleCreate>;
export interface BreakdownRequest { reason: string; location?: LatLng; occurred_at?: ISODateTime }

export interface DriverListQuery { depot_id?: ID; status?: Driver['status']; q?: string }
export type DriverCreate = Omit<Driver, 'id' | 'user_id' | 'created_at' | 'updated_at'> & {
  create_login?: { email: string; password: string };
};
export type DriverUpdate = Partial<Omit<DriverCreate, 'create_login'>>;
export interface UnavailableRequest { reason: string; from?: ISODateTime }

export interface ShiftListQuery { depot_id?: ID; date?: LocalDate; driver_id?: ID }
export interface ShiftCreate { driver_id: ID; vehicle_id?: ID | null; date: LocalDate; start_time: LocalTime; end_time: LocalTime }
/** ASSUMPTION: PATCH /shifts/{id} accepts these fields (contract leaves the body unspecified). */
export interface ShiftUpdate { vehicle_id?: ID | null; date?: LocalDate; start_time?: LocalTime; end_time?: LocalTime; status?: Shift['status'] }
export interface ShiftBulkCreate {
  driver_ids: ID[]; dates: LocalDate[]; start_time: LocalTime; end_time: LocalTime;
  /** null = no vehicle; drivers not listed get their default vehicle. */
  vehicle_by_driver?: Record<ID, ID | null>;
}
export type ShiftSkipReasonCode = 'driver_inactive' | 'overlapping_shift';
export interface ShiftBulkResult {
  created: Shift[];
  /** `reason` is localized by Accept-Language. */
  skipped: { driver_id: ID; date: LocalDate; reason_code: ShiftSkipReasonCode; reason: string }[];
}

/** `name` is localized by the server; version/audit fields are server-managed. */
export type ServiceTypeCreate = Omit<ServiceType, 'name' | 'version' | 'updated_at' | 'updated_by'>;
export type ServiceTypeUpdate = Partial<Omit<ServiceTypeCreate, 'code'>> & {
  /** Optimistic concurrency: mismatch → 409 version_conflict (details { code, version }). */
  expected_version?: number;
};
/** before/after are full snapshots without `name` (before = null for the creation). */
export interface ServiceTypeHistoryEntry {
  version: number; changed_at: ISODateTime; changed_by: string | null;
  before: Partial<ServiceType> | null; after: Partial<ServiceType> | null;
}

export type RestrictionZoneCreate = Omit<RestrictionZone, 'id'>;
export type RestrictionZoneUpdate = Partial<RestrictionZoneCreate>;

// ---- 3. Orders -----------------------------------------------------------------------------------
export interface OrderListQuery {
  depot_id?: ID; date?: LocalDate;
  status?: OrderStatus[];            // sent as a comma list
  service_type?: string; q?: string; at_risk?: boolean; wave_id?: ID;
  page?: number; page_size?: number;
}
export interface CreateOrderResponse { order: Order; created: boolean; reopt_event_id: ID | null }
export interface BulkOrdersRequest { orders: OrderCreate[] }
export interface BulkOrdersResponse {
  results: { index: number; external_ref: string; status: 'created' | 'duplicate' | 'error'; order_id?: ID; error?: string }[];
}
export type OrderUpdate = Partial<Omit<OrderCreate, 'external_ref'>>;
export interface OrderMutationResponse { order: Order; reopt_event_id: ID | null }
export interface CancelOrderRequest { reason: string }
export interface SetOrderLocationRequest { lat: number; lng: number; address_type?: AddressType }
export interface ReattemptRequest { date?: LocalDate }
export interface NotifyRequest { template: 'eta_changed' | 'custom'; message?: string }
export interface GeocodeCandidate { address: string; location: LatLng; confidence: number; source: string; area_name: string | null }
export interface GeocodeSearchResponse { candidates: GeocodeCandidate[] }
export type { Notification };

// ---- 4. Waves, plans, routes ---------------------------------------------------------------------
export interface WaveCreate { depot_id: ID; date: LocalDate; name: string; cutoff_time: LocalTime; start_time: LocalTime }
export interface PlanCreate {
  depot_id: ID; date: LocalDate; wave_id?: ID | null; order_ids?: ID[]; driver_ids?: ID[]; params?: PlanParams;
}
export interface PlanReoptimizeRequest { route_ids?: ID[]; time_limit_s?: number }
export interface ImportManualPlanRequest { file: File; depot_id: ID; date: LocalDate; wave_id?: ID | null }
export interface PlanComparison { a: PlanMetrics; b: PlanMetrics; delta: Record<string, number> }
export interface RouteListQuery { depot_id?: ID; date?: LocalDate; status?: RouteStatus; driver_id?: ID; include_stops?: boolean }
export interface RouteVersion { version: number; created_at: ISODateTime; reason: string; reopt_event_id: ID | null; stop_ids: ID[] }
export interface LockRequest { locked: boolean }
export interface MoveStopRequest {
  route_stop_id: ID; to_route_id: ID; to_position?: number | null; expected_versions?: Record<ID, number>;
}
export interface MoveStopResponse { routes: Route[]; warnings: string[] }
export interface ResequenceRequest { stop_ids: ID[]; reason_code?: string }
export interface ResequenceResponse { route: Route; warnings: string[] }
export interface LiveReoptimizeRequest { depot_id: ID; date: LocalDate; route_ids?: ID[] }

// ---- 5. Re-optimization --------------------------------------------------------------------------
export interface ReoptListQuery { depot_id?: ID; status?: ReoptEvent['status']; date?: LocalDate }
export interface ReoptDecisionRequest { note?: string }

// ---- 6. ETA / risk / tracking --------------------------------------------------------------------
export interface StopActionRequest {
  action: SuggestedAction['action']; to_route_id?: ID; to_position?: number;
  /** notify_customer only: default 'custom' when `message` is given, else 'eta_changed'; 'custom' requires `message`. */
  template?: 'eta_changed' | 'custom';
  message?: string;
}
/** applied = event auto_applied/approved · proposed = pending_approval · no_change / failed = other event statuses · sent = notify_customer. */
export type StopActionResult = 'applied' | 'proposed' | 'no_change' | 'failed' | 'sent';
export interface StopActionResponse {
  result: StopActionResult; reopt_event: ReoptEvent | null; notification: Notification | null;
}
export interface EtaModelInfo {
  version: string; status: 'trained' | 'fallback'; trained_at: ISODateTime | null;
  metrics: { mae_min: number; p10_p90_coverage: number; samples: number }; features: string[];
}
export interface EtaTrainRequest { days?: number }
export interface DriverConsentText { version: string; title: string; body_markdown: string }

// ---- 8. Control tower ----------------------------------------------------------------------------
export interface AlertListQuery { depot_id?: ID; status?: Alert['status']; type?: Alert['type']; page?: number; page_size?: number }
export interface AskOpsMessage { role: 'user' | 'assistant'; content: string }
export interface AskOpsRequest { question: string; depot_id?: ID; history?: AskOpsMessage[] }
export interface AskOpsToolCall { name: string; args: unknown; result: unknown }
export interface AskOpsResponse { answer: string; source: 'gemini' | 'fallback'; tool_calls: AskOpsToolCall[] }

// WebSocket frames (server → client): { type, depot_id, ts, data }
interface WsFrameBase<T extends string, D> { type: T; depot_id: ID; ts: ISODateTime; data: D }
export type WsFrame =
  | WsFrameBase<'hello', { user_id: ID; depot_id: ID }>
  | WsFrameBase<'vehicle.updated', VehicleLive>
  | WsFrameBase<'stop.updated', RouteStop>
  | WsFrameBase<'route.updated', { route_id: ID; version: number; status: RouteStatus }>
  | WsFrameBase<'plan.updated', { plan_id: ID; status: PlanStatus; progress: number }>
  | WsFrameBase<'alert.created', Alert>
  | WsFrameBase<'alert.updated', Alert>
  | WsFrameBase<'reopt.created', ReoptEvent>
  | WsFrameBase<'reopt.updated', ReoptEvent>
  | WsFrameBase<'kpi.updated', Kpis>
  | WsFrameBase<'order.updated', { order_id: ID; status: OrderStatus }>
  | WsFrameBase<'qc.updated', { site_id: ID }>
  | WsFrameBase<'stockout_risk.updated', { critical: number; warning: number }>
  | WsFrameBase<'replenishment_request.created', { ids: ID[]; count: number }>
  | WsFrameBase<'replenishment_request.updated', { id: ID; status: string }>
  | WsFrameBase<'purchase_order.updated', { id?: ID; status?: string; suggested?: number }>
  | WsFrameBase<'pong', Record<string, never>>;
export type WsFrameType = WsFrame['type'];
export type WsClientMessage = { type: 'ping' } | { type: 'subscribe'; depot_id: ID };

// ---- 9. Analytics --------------------------------------------------------------------------------
export interface DateRangeQuery { depot_id?: ID; from?: LocalDate; to?: LocalDate }
export interface EtaAccuracy {
  mae_min_60: number | null; samples: number; within_10_min_pct: number | null;
  by_hour: { hour: number; mae_min: number; samples: number }[];
}
export interface WeeklyReportRequest { depot_id: ID; week_start: LocalDate }
export interface WhatIfRequest { depot_id: ID; date: LocalDate; scenario: WhatIfScenario }

// ---- 10. Network ---------------------------------------------------------------------------------
export interface SiteListQuery { kind?: SiteKind; region?: string; q?: string }
export type SiteCreate = Omit<Site, 'id' | 'created_at' | 'updated_at'>;
export type SiteUpdate = Partial<SiteCreate>;
export interface SkuListQuery { q?: string; category?: string }
export type SkuCreate = Omit<Sku, 'id'>;
export type SkuUpdate = Partial<SkuCreate>;

export interface InventoryQuery {
  site_id?: ID; sku_id?: ID; stale?: boolean; below_cover_days?: number; page?: number; page_size?: number;
}
export interface InventoryUpload {
  source: 'wms' | 'erp' | 'manual'; snapshot_at: ISODateTime;
  rows: { site_code: string; sku_code: string; on_hand: number; in_transit?: number; shelf_capacity?: number }[];
}
export interface InventoryUploadResult { upserted: number; ignored_older: number; unknown_sites: string[]; unknown_skus: string[] }
export interface InventoryFreshness {
  site_id: ID; site_code: string; kind: SiteKind; last_update: ISODateTime | null; age_s: number | null; stale: boolean;
}
export interface SalesUpload {
  rows: { site_code: string; sku_code: string; date: LocalDate; qty: number; promo?: boolean; stockout?: boolean }[];
}
export interface SalesUploadResult { upserted: number; errors: string[] }
/** POST body; GET returns the same fields plus `id` (newest start first). */
export interface Promotion {
  id?: ID; sku_code: string; site_code?: string | null; region?: string | null;
  start: LocalDate; end: LocalDate; uplift: number;
}
/**
 * Calendar row. Kinds: anchors `idul_fitri` | `ramadan_start` | `idul_adha` | `imlek` (correct a year's lunar date),
 * periods `payday` | `school_holiday` | `public_holiday` | `cuti_bersama`, operational `truck_ban` | `dc_closed`,
 * or any lowercase planner key (e.g. `promo_1212`). GET adds `source`.
 */
export interface CalendarDay {
  date: LocalDate; kind: string; name: string; source?: 'builtin' | 'custom';
}

export interface ServiceAreasPut { cells: ServiceAreaCell[] }
export interface ServiceAreasAutoRequest { site_kind: 'dark_store' | 'store' | 'dc'; resolution?: number; max_minutes?: number }

export interface AssignmentOptimizeRequest { temp_zone?: TempZone }
export interface AssignmentOptimizeResult {
  changes: { store_id: ID; store_code: string; temp_zone: TempZone; from_dc_id: ID | null; to_dc_id: ID }[];
  cost_before: number; cost_after: number;
  dc_load: { dc_id: ID; dc_code: string; load: number; capacity: number | null }[];
}
export interface ApplyJobRequest { job_id: ID }
export interface AppliedResponse { applied: number }
export interface DeliveryDaysOptimizeRequest { dc_id?: ID }
export interface DeliveryDaysOptimizeResult {
  schedules: DeliverySchedule[];
  daily_load_before: { weekday: Weekday; cases: number }[];
  daily_load_after: { weekday: Weekday; cases: number }[];
}

export interface ForecastRequest { site_ids?: ID[]; sku_ids?: ID[]; start: LocalDate; horizon_days: number }
export interface ForecastJobResult { forecast_id: ID }
/** GET /network/forecasts?limit= (newest first); `sites` / `skus` are counts. */
export interface ForecastRun {
  id: ID; created_at: ISODateTime; model: string; start: LocalDate | null; horizon_days: number | null;
  sites: number | null; skus: number | null; metrics: { wape: number | null; bias: number | null };
}
export interface ForecastData {
  id: ID; created_at: ISODateTime; model: string;
  metrics: { wape: number | null; bias: number | null };
  history: { date: LocalDate; qty: number }[];
  series: { site_id: ID; sku_id: ID; date: LocalDate; qty: number; lo: number; hi: number }[];
}

export interface ReplenishmentPlanCreate {
  kind: ReplenishmentPlan['kind']; plan_date: LocalDate; delivery_date: LocalDate;
  source_site_ids?: ID[]; destination_site_ids?: ID[];
  params?: Partial<ReplenishmentPlan['params']>;
}
export interface ReplenishmentListQuery { kind?: ReplenishmentPlan['kind']; date?: LocalDate }
export type ReplenishmentUnservedReason =
  | 'time_window' | 'shift' | 'capacity' | 'skills' | 'vehicle_type' | 'restriction' | 'no_vehicle' | 'penalty_tradeoff' | 'unknown';
export type ReplenishmentPlanDetail = ReplenishmentPlan & {
  /** `reason` is a ReplenishmentUnservedReason code (typed as string so unknown future codes still render). */
  trips: TruckTrip[]; unserved: { site_id: ID; site_code: string; reason: ReplenishmentUnservedReason | (string & {}) }[];
};
export interface ReplenishmentLinesQuery { destination_id?: ID; sku_id?: ID; page?: number; page_size?: number }
export interface ExplanationResponse { explanation: string; source: 'gemini' | 'template' }

export interface QcPromiseRequest { location: LatLng; items?: { sku_code: string; qty: number }[] }
export interface QcPromise {
  serviceable: boolean; dark_store_id: ID | null; dark_store_code: string | null;
  eta_minutes: number | null; eta_range: [number, number] | null; promise_minutes: number | null;
  shrink_factor: number; reason: string | null;
}
export interface QcOrderCreate {
  external_ref: string; location: LatLng; items: { sku_code: string; qty: number }[];
  missing_item_policy?: 'substitute' | 'split' | 'reject';
}
export interface QcOrdersQuery { site_id?: ID; status?: QcOrderStatus; page?: number; page_size?: number }
export interface QcOrderStatusUpdate { status: 'picking' | 'ready' | 'picked_up' | 'delivered' | 'cancelled'; reason?: string }
export interface RiderStatusUpdate { status: 'idle' | 'offline'; site_id?: ID; location?: LatLng }
export interface DispatchRunRequest { site_id?: ID }
export interface DispatchRunResult { batches: QcBatch[] }
export interface QcConditionsInput { raining: boolean; rain_mm_h?: number; peak_override?: number | null }
export type QcConditions = QcConditionsInput & { updated_at: ISODateTime };
export interface RiderRebalanceRequest { horizon_min?: number }
export interface RiderRebalanceResult {
  /** `reason` is localized; `reason_code` currently always 'rider_shortage'. */
  moves: {
    driver_id: ID; name: string; from_site_id: ID | null; to_site_id: ID; distance_km: number;
    reason_code: 'rider_shortage' | (string & {}); reason: string;
  }[];
  forecast: { site_id: ID; site_code: string; expected_orders: number; riders_now: number; riders_needed: number }[];
}
export interface RiderRebalanceApply { moves: { driver_id: ID; to_site_id: ID }[] }

export interface TransferSuggestRequest { sku_ids?: ID[]; site_ids?: ID[] }
export interface ScenarioCreate {
  name: string; site_kind: 'dc' | 'dark_store'; params: NetworkScenario['params'];
}
export interface CoverageQuery { site_ids?: ID[]; minutes?: number[] }
export interface CoverageResponse {
  source: 'valhalla' | 'approx';
  sites: {
    site_id: ID; site_code: string;
    isochrones: { minutes: number; geometry: { type: 'MultiPolygon'; coordinates: number[][][][] } }[];
  }[];
  demand: { h3: string; weight: number }[];
}
export interface NetworkKpiValues {
  cost_per_case: number | null; truck_fill: number | null; on_shelf_availability: number | null; promise_hit_rate: number | null;
}
export interface NetworkDashboard {
  kpis: NetworkKpiValues & { stockout_cancellations: number; orders_per_rider_hour: number | null };
  by_site: (NetworkKpiValues & { site_id: ID; site_code: string; site_name: string; kind: SiteKind; region: string | null })[];
  by_region: (NetworkKpiValues & { region: string })[];
  series: (NetworkKpiValues & { date: LocalDate })[];
}
export interface NetworkDashboardQuery { region?: string; from?: LocalDate; to?: LocalDate }
export interface FleetLoanCreate { vehicle_id: ID; to_site_id: ID; start_date: LocalDate; end_date: LocalDate; reason?: string }
export interface TransferListQuery { status?: TransferSuggestion['status'] }

// ---- 11. Health ----------------------------------------------------------------------------------
export interface Health {
  status: 'ok'; db: 'ok' | string; routing: 'osrm' | 'valhalla' | 'haversine'; llm: 'gemini' | 'disabled'; version: string;
}

export type { User };

// ---- 10b. Procurement & stock-out prevention ---------------------------------------------------------
export type PolicyPatch = { [K in keyof ProcurementPolicy]?: ProcurementPolicy[K] | null };
export interface ProcurementKpisQuery { from?: LocalDate; to?: LocalDate }
export interface NetworkAlertQuery { status?: string; type?: string; site_id?: ID; page?: number; page_size?: number }
export interface StaffNotificationQuery { site_id?: ID; ref_id?: ID; limit?: number }
export interface SeasonalityQuery { category: string; region: string; factor?: WeightFactor }
export interface WeightOverride { category: string; region: string; factor: WeightFactor; key: string; override: number | null }
export interface LearnRequest { years?: number }
export interface LearnResult { from: LocalDate | null; to: LocalDate; days: number; scopes: number; rows: number; learned_keys: Record<string, number> }
export interface BreakdownQuery { site_id: ID; sku_id: ID; from?: LocalDate; to?: LocalDate }
export interface EventWindowQuery { from: LocalDate; to: LocalDate }
export interface StockoutRiskQuery {
  severity?: string; status?: string; site_id?: ID; sku_id?: ID; abc?: string; stale?: boolean; page?: number; page_size?: number;
}
export interface RiskRunResult {
  sites: number; series: number; critical: number; warning: number; opened: number; resolved: number; stale_sites: number;
  requests: number; duration_ms?: number;
}
export interface RequestListQuery {
  status?: string; site_id?: ID; source_site_id?: ID; sku_id?: ID; urgency?: string; page?: number; page_size?: number;
}
export interface RequestCreate { site_id: ID; sku_id: ID; qty?: number; needed_by?: ISODateTime; note?: string }
export type RequestAction = 'approve' | 'ack' | 'deliver';
export interface DispatchResult { plans: ReplenishmentPlan[] }
export interface SourcingRequest { plan_id?: ID; demands?: { site_id: ID; sku_id: ID; cases: number }[]; source_site_ids?: ID[] }
export interface PrebuildCreate { dc_id: ID; start: LocalDate; end: LocalDate; name?: string; event?: string }
export interface SupplierSkuQuery { supplier_id?: ID; sku_id?: ID }
export interface SupplierSkuUpsert {
  supplier_id: ID; sku_id: ID; lead_time_days: number; lead_time_sd: number; moq: number; pack?: number | null;
  price?: number | null; order_weekdays: Weekday[]; dc_ids: ID[]; is_primary: boolean; is_active: boolean;
}
export interface PurchaseOrderListQuery { status?: string; supplier_id?: ID; dc_id?: ID }
export interface PoSuggestRequest { dc_ids?: ID[]; supplier_ids?: ID[]; force?: boolean }
export interface PoPatch { lines?: { sku_id: ID; qty: number }[]; note?: string }
export interface PoReceive { lines: { sku_id: ID; qty: number }[]; received_date?: LocalDate }
export type PoAction = 'approve' | 'send' | 'cancel';
