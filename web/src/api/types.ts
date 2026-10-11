/* eslint-disable @typescript-eslint/no-explicit-any */
// API contract v1 types, copied VERBATIM from docs/API.md (single source of truth).
// Only change: every top-level declaration is exported. Keys stay snake_case; do not rename.
// The few `any` types below come from the contract itself (opaque payloads such as Job.result).
// Shapes the contract only describes inline in endpoint tables live in ./payloads.ts.

// ---- 0. Conventions --------------------------------------------------------------------------------------
export type ID = string;
export type ISODateTime = string;
export type LocalDate = string;   // "2026-10-05"
export type LocalTime = string;   // "07:30"
export type Weekday = 'mon'|'tue'|'wed'|'thu'|'fri'|'sat'|'sun';

export interface LatLng { lat: number; lng: number }

export interface Page<T> { items: T[]; total: number; page: number; page_size: number }

// Every non-2xx response:
export interface ApiError {
  error: {
    code: string;            // machine code, e.g. "not_found", "validation_error", "version_conflict", "forbidden"
    message: string;         // localized human message
    details?: any;           // validation_error → { fields: { loc: string[]; msg: string }[] }
  }
}

export interface Job {
  id: ID;
  kind: string;              // "plan" | "reoptimize" | "what_if" | "eta_train" | "forecast" | "replenishment" | ...
  status: 'queued'|'running'|'completed'|'failed'|'cancelled';
  progress: number;          // 0..1
  message: string|null;
  result: any|null;
  error: string|null;
  created_at: ISODateTime; started_at: ISODateTime|null; finished_at: ISODateTime|null;
}

export type OpeningHours = Partial<Record<Weekday, { open: LocalTime; close: LocalTime }[]>>; // missing day = closed

// ---- 1. Auth ---------------------------------------------------------------------------------------------
export type Role = 'admin'|'ops_manager'|'dispatcher'|'cs'|'fleet_admin'|'driver';
export interface User {
  id: ID; email: string; name: string; role: Role;
  depot_ids: ID[]; driver_id: ID|null; locale: 'id'|'en'; is_active: boolean; created_at: ISODateTime;
}
export interface TokenPair {
  access_token: string; refresh_token: string; token_type: 'bearer';
  expires_in: number;       // seconds until access_token expires
  user: User;
}

// ---- 2. Master data (LG-FR-01..03, 10..12, 26) -----------------------------------------------------------
export type VehicleType = 'motorbike'|'car'|'van'|'cde'|'cdd'|'wingbox';
export type TempZone = 'dry'|'chilled'|'frozen';

export interface WaveTemplate { name: string; cutoff: LocalTime; start: LocalTime }

export interface Depot {
  id: ID; code: string; name: string; kind: 'depot'|'hub';
  address: string; location: LatLng; timezone: string;           // "Asia/Jakarta"
  opening_hours: OpeningHours;
  loading_docks: number;                // simultaneous loading bays
  dock_minutes_per_vehicle: number;     // loading time per vehicle
  waves: WaveTemplate[];                // e.g. [{name:"Pagi",cutoff:"06:00",start:"07:00"}, ...]
  is_active: boolean; created_at: ISODateTime; updated_at: ISODateTime;
}

export interface Compartment { zone: TempZone; capacity_kg: number; capacity_m3: number }

export interface Vehicle {
  id: ID; depot_id: ID; plate_number: string;
  plate_parity: 'odd'|'even'|null;     // derived from the last digit of the plate number (ganjil-genap)
  type: VehicleType;
  capacity_kg: number; capacity_m3: number; capacity_parcels: number;
  cost_per_km: number; cost_per_hour: number; fixed_cost: number;   // IDR
  toll_allowed: boolean;
  compartments: Compartment[];          // trucks with dry/chilled/frozen sections; [] otherwise
  status: 'active'|'maintenance'|'inactive';
  gps_device_id: string|null;           // Traccar device uniqueId
  home_site_id: ID|null;                // network module (LG-FR-83)
  created_at: ISODateTime; updated_at: ISODateTime;
}

export interface BreakRule {
  name: string;                         // "Istirahat siang", "Sholat Jumat"
  earliest_start: LocalTime; latest_end: LocalTime; duration_min: number;
  weekdays: Weekday[];                  // [] = every day
}

export interface Driver {
  id: ID; depot_id: ID; user_id: ID|null; name: string; phone: string; employee_code: string|null;
  skills: string[];                     // known: "fragile","cod","cold_chain","heavy","bulky"
  eligible_vehicle_types: VehicleType[];
  max_working_hours: number;            // per shift
  break_rules: BreakRule[];
  home_area: LatLng|null;
  default_vehicle_id: ID|null;
  status: 'active'|'inactive';
  created_at: ISODateTime; updated_at: ISODateTime;
}

export interface Shift {
  id: ID; driver_id: ID; driver_name: string; vehicle_id: ID|null; vehicle_plate: string|null;
  depot_id: ID; date: LocalDate; start_at: ISODateTime; end_at: ISODateTime;
  status: 'scheduled'|'on_duty'|'on_break'|'off_duty'|'cancelled'|'unavailable';
  actual_start_at: ISODateTime|null; actual_end_at: ISODateTime|null;
}

export type DeadlineRule =
  | { kind: 'same_day'; by: LocalTime }        // before cutoff → today@by, else next day@by
  | { kind: 'next_day'; by: LocalTime }        // before cutoff → tomorrow@by, else day after@by
  | { kind: 'within_hours'; hours: number }    // before cutoff → created+hours, else next opening+hours
  | { kind: 'customer_window' };               // deadline = order.window_end (required)

export interface ServiceType {
  code: string;                          // "normal","express","same_day","vip","fragile","time_sensitive"
  name: string;                          // localized by Accept-Language
  name_id: string; name_en: string;
  cutoff_time: LocalTime;
  deadline_rule: DeadlineRule;
  lateness_penalty_per_min: number;      // w_p in IDR per minute late
  unserved_penalty: number;              // P_u in IDR
  hard_deadline: boolean;                // true → never planned late (dropped instead)
  required_skills: string[];             // e.g. fragile → ["fragile"]
  allowed_vehicle_types: VehicleType[];  // [] = any; fragile → ["car","van"]
  dynamic_insertion: boolean;            // new orders of this type are inserted into live routes (LG-FR-30)
  priority: number;                      // 1 = highest
  color: string;                         // "#e11d48"
  is_active: boolean; version: number; updated_at: ISODateTime; updated_by: string|null;
}

export interface RestrictionZone {
  id: ID; name: string;
  kind: 'odd_even'|'truck_ban'|'no_entry';
  polygon: { type: 'Polygon'; coordinates: number[][][] };   // GeoJSON [lng,lat]
  vehicle_types: VehicleType[];          // affected types; [] = all
  schedule: { weekdays: Weekday[]; start: LocalTime; end: LocalTime }[];   // see "Restriction-zone schedules"
  is_active: boolean; notes: string|null;
}

// ---- 3. Orders (LG-FR-04, 05) ----------------------------------------------------------------------------
export type OrderStatus = 'pending'|'needs_geocode'|'assigned'|'out_for_delivery'|'delivered'|'failed'|'cancelled'|'returned';
export type AddressType = 'house'|'apartment'|'mall'|'office'|'shop'|'warehouse'|'other';
export type LocationSource = 'customer_pin'|'geocoded'|'driver_learned'|'manual';

export interface OrderLocation {
  address: string;
  location: LatLng|null;
  location_source: LocationSource|null;
  geocode_confidence: number;            // 0..1; < 0.6 → order goes to needs_geocode
  address_type: AddressType;
  area_name: string|null;                // kelurahan / kecamatan, safe to show & send to Gemini
  contact_name: string|null; contact_phone: string|null;
  window_start: ISODateTime|null; window_end: ISODateTime|null;   // pickup window for P&D pickups
}

export interface EtaInfo {
  eta: ISODateTime;                      // p50
  p10: ISODateTime; p90: ISODateTime;
  window_start: ISODateTime; window_end: ISODateTime;   // customer-facing rounded window
  updated_at: ISODateTime;
}

export interface Order {
  id: ID; external_ref: string; source: string;          // "api" | "csv" | "oms:<provider>"
  depot_id: ID; service_type: string; status: OrderStatus;
  customer_name: string; customer_phone: string;          // full values for staff roles
  pickup: OrderLocation|null;                             // set → pickup-and-delivery job (LG-FR-23)
  dropoff: OrderLocation;
  window_start: ISODateTime|null; window_end: ISODateTime|null;   // customer requested delivery window
  deadline: ISODateTime;                                  // promised deadline from SLA matrix
  weight_kg: number; volume_m3: number; parcel_count: number; cod_amount: number;
  handling_notes: string|null;
  items: { name: string; qty: number; sku?: string|null }[];
  required_skills: string[];                              // service type skills ∪ explicit
  wave_id: ID|null; route_id: ID|null; route_stop_id: ID|null;
  driver_name: string|null;
  eta: EtaInfo|null; sla_risk: number|null; risk_reason: string|null;
  attempts: number;
  tracking_code: string; tracking_url: string;
  created_at: ISODateTime; updated_at: ISODateTime;
}

export interface OrderCreate {
  external_ref: string; source?: string;                  // default "api"
  depot_id?: ID;                                          // omitted → nearest active depot
  service_type: string;
  customer_name: string; customer_phone: string;          // phone normalized to +62…
  dropoff: { address: string; lat?: number; lng?: number; address_type?: AddressType;
             contact_name?: string; contact_phone?: string };
  pickup?: { address: string; lat?: number; lng?: number; address_type?: AddressType;
             contact_name?: string; contact_phone?: string;
             window_start?: ISODateTime|null; window_end?: ISODateTime|null } | null;
  window_start?: ISODateTime|null; window_end?: ISODateTime|null;   // null = no window (PATCH: clears it)
  weight_kg?: number; volume_m3?: number; parcel_count?: number;   // defaults 1 kg, 0.01 m³, 1 parcel
  cod_amount?: number; handling_notes?: string;
  items?: { name: string; qty: number; sku?: string }[];
  required_skills?: string[];
  created_at?: ISODateTime;                               // for backfills; default now
}

export interface Notification {
  id: ID; order_id: ID; channel: 'whatsapp'|'sms'|'log';
  template: 'out_for_delivery'|'eta_changed'|'delivered'|'failed'|'custom';
  status: 'queued'|'sent'|'failed'|'skipped'; to_masked: string; body: string;
  error: string|null; created_at: ISODateTime; sent_at: ISODateTime|null;
}

export interface PodRecord {
  id: ID; kind: 'photo'|'signature';
  url: string;                           // signed, relative ("/api/v1/files/..."): usable directly in <img>
  taken_at: ISODateTime; location: LatLng|null;
  quality: { ok: boolean; issues: string[];
             blur_score: number;         // sharpness for photos (higher = sharper); ink measure for signatures
             brightness: number; duplicate_of: ID|null };
}

export interface OrderDetail extends Order {
  timeline: { at: ISODateTime; type: string; label: string; actor: string|null; data?: any }[];   // label localized
  pods: PodRecord[];
  notifications: Notification[];
  route: { id: ID; driver_name: string; vehicle_plate: string; sequence: number; stops_before: number }|null;
  failed_delivery_risk: number|null;     // LG-FR-45: probability customer is absent
  recipient_name: string|null; failure_reason: FailureReason|null; delivered_at: ISODateTime|null;
}

export interface ImportResult {
  total_rows: number; valid_rows: number; created: number; updated: number; duplicates: number;
  errors: { row: number; column: string|null; message: string }[];
  preview: OrderCreate[];                // first 20 parsed rows
  dry_run: boolean;
}

// ---- 4. Waves, plans and routes (LG-FR-20..26) -----------------------------------------------------------
export type StopStatus = 'pending'|'en_route'|'arrived'|'completed'|'failed'|'cancelled'|'skipped';
export type StopKind = 'delivery'|'pickup'|'depot_reload'|'transfer_pickup'|'break';
export type RouteStatus = 'draft'|'published'|'in_progress'|'completed'|'cancelled';
export type PlanStatus = 'queued'|'running'|'completed'|'failed'|'published'|'discarded';

export interface Wave {
  id: ID; depot_id: ID; date: LocalDate; name: string;
  cutoff_at: ISODateTime; start_at: ISODateTime;
  status: 'open'|'planning'|'planned'|'published'|'closed';
  orders_count: number; plan_id: ID|null;
}

export interface RouteStop {
  id: ID; route_id: ID; order_id: ID|null; order_ref: string|null; kind: StopKind;
  sequence: number;                       // 1-based position in the route
  status: StopStatus;
  location: LatLng; address: string; area_name: string|null;
  customer_name: string|null;
  service_type: string|null;
  window_start: ISODateTime|null; window_end: ISODateTime|null; deadline: ISODateTime|null;
  planned_arrival: ISODateTime|null; planned_departure: ISODateTime|null;
  eta: ISODateTime|null; eta_p10: ISODateTime|null; eta_p90: ISODateTime|null;
  sla_risk: number|null; risk_reason: string|null;
  service_time_s: number; weight_kg: number; volume_m3: number; parcel_count: number; cod_amount: number;
  locked: boolean;                        // dispatcher lock (LG-FR-22)
  frozen: boolean;                        // next stop within 10 min of arrival or in progress (LG-FR-33)
  actual_arrival: ISODateTime|null; actual_departure: ISODateTime|null;
  failure_reason: string|null;
}

export interface Route {
  id: ID; plan_id: ID|null; depot_id: ID; date: LocalDate; wave_id: ID|null;
  driver_id: ID; driver_name: string; vehicle_id: ID; vehicle_plate: string; vehicle_type: VehicleType;
  version: number; status: RouteStatus; locked: boolean;
  start_at: ISODateTime|null; end_at: ISODateTime|null;
  planned_distance_m: number; planned_duration_s: number; planned_cost: number;
  load: { weight_kg: number; volume_m3: number; parcels: number; utilization: number };  // utilization 0..1 (max of dims)
  stats: { stops: number; completed: number; failed: number; late: number; at_risk: number };
  color: string;                          // stable display color for the route
  geometry: string|null;                  // encoded polyline of the planned path
  stops: RouteStop[];                     // omitted (empty) in list endpoints unless include_stops=true
}

export interface UnassignedOrder {
  order_id: ID; external_ref: string; service_type: string;
  reason_code: 'capacity'|'time_window'|'skills'|'vehicle_type'|'shift'|'no_vehicle'|'geocode'|'restriction'|'penalty_tradeoff'|'unknown';
  reason: string;                         // localized
}

export interface DockSlot { vehicle_id: ID; vehicle_plate: string; dock: number; load_start: ISODateTime; depart_at: ISODateTime }

export interface PlanMetrics {
  total_distance_m: number; total_duration_s: number; total_cost: number;
  vehicles_used: number; vehicles_available: number;
  orders_planned: number; orders_unassigned: number;
  late_stops: number; on_time_rate_planned: number;      // 0..1
  km_per_delivery: number; stops_per_vehicle_avg: number;
  workload_stddev_stops: number; workload_stddev_hours: number;
  solver_time_s: number; objective: number; solver: string;
  dock_schedule: DockSlot[];
}

export interface PlanParams {
  time_limit_s?: number;                  // default 30, min 3, max 300
  balance_workload?: boolean;             // LG-FR-24, default true
  max_stops_per_route?: number|null;      // 1..1000, null = no limit
  use_territories?: boolean;              // LG-FR-25, default false
  respect_restrictions?: boolean;         // LG-FR-26, default true
  consolidate_same_address?: boolean;     // default true
  include_breaks?: boolean;               // plan driver breaks (BreakRule), default true
  solver?: 'ortools'|'pyvrp';             // pyvrp = benchmark (LG stack)
}

export interface Plan {
  id: ID; depot_id: ID; date: LocalDate; wave_id: ID|null; source: 'optimizer'|'manual';
  status: PlanStatus; job_id: ID|null; progress: number;
  params: PlanParams; metrics: PlanMetrics|null;
  routes: Route[]; unassigned: UnassignedOrder[];
  warnings: string[]; error: string|null;
  created_at: ISODateTime; created_by: string|null; published_at: ISODateTime|null;
}

// ---- 5. Dynamic re-optimization (LG-FR-30..35) -----------------------------------------------------------
export type ReoptTrigger = 'new_order'|'cancellation'|'order_update'|'driver_unavailable'|'vehicle_breakdown'
                  |'traffic_delay'|'road_blockage'|'driver_report'|'manual'|'at_risk_action';
export type ReoptStatus = 'pending_approval'|'auto_applied'|'approved'|'rejected'|'expired'|'superseded'|'failed'|'no_change';

export interface StopChange {
  route_stop_id: ID|null; order_id: ID|null; order_ref: string|null;
  change: 'added'|'removed'|'moved_route'|'resequenced';
  from_route_id: ID|null; to_route_id: ID|null;
  from_driver_name: string|null; to_driver_name: string|null;
  from_sequence: number|null; to_sequence: number|null;
  eta_before: ISODateTime|null; eta_after: ISODateTime|null;
}

export interface ReoptEvent {
  id: ID; depot_id: ID; trigger: ReoptTrigger; trigger_ref: string|null;
  status: ReoptStatus;
  touched_stops: number;                 // ≤ 3 → auto-applied (LG-FR-33)
  requires_approval: boolean;
  changes: StopChange[];
  unassigned_order_ids: ID[];            // orders the change could not place
  cost_before: number; cost_after: number;
  distance_before_m: number; distance_after_m: number;
  late_before: number; late_after: number;
  explanation: string|null;              // one line (LG-FR-35)
  explanation_source: 'gemini'|'template'|null;
  compute_ms: number;
  created_at: ISODateTime; expires_at: ISODateTime|null;
  decided_at: ISODateTime|null; decided_by: string|null; decision_note: string|null;
}

// ---- 6. ETA, SLA risk, tracking (LG-FR-40..45) -----------------------------------------------------------
export interface SuggestedAction {
  action: 'swap_driver'|'move_earlier'|'notify_customer';
  label: string;                         // localized
  params: { to_route_id?: ID; to_position?: number; template?: string };
  expected_risk_after: number|null; cost_delta: number|null;
}

export interface AtRiskItem {
  stop: RouteStop; route_id: ID; driver_id: ID; driver_name: string; vehicle_plate: string;
  risk: number;                          // probability 0..1 of missing the deadline
  reason_code: 'running_late'|'traffic'|'long_service_time'|'tight_window'|'many_stops_before'|'weather'|'driver_offline'|'break_due';
  reason: string;                        // localized main reason
  expected_delay_min: number;
  suggestions: SuggestedAction[];
}

export interface PublicTracking {
  order_ref: string; status: OrderStatus; status_label: string; service_type: string;
  eta_window: { start: ISODateTime; end: ISODateTime }|null;
  deadline: ISODateTime;
  stops_before: number|null;
  driver: { first_name: string; vehicle_type: VehicleType; location: LatLng|null }|null;  // location only when this is the next stop
  destination: LatLng|null; destination_area: string|null;
  delivered_at: ISODateTime|null; failure_reason: FailureReason|null;
  pod_photo_url: string|null;            // signed, relative; expires after 15 min
  timeline: { status: string; label: string; at: ISODateTime }[];
  updated_at: ISODateTime; refresh_after_s: number;
  timezone: string;                      // depot time zone for rendering local times, e.g. "Asia/Jakarta"
}

// ---- 7. Driver app API (LG-FR-50..55) — role `driver` only -----------------------------------------------
export type DriverEventType = 'shift_start'|'shift_end'|'arrived'|'departed'|'picked_up'|'delivered'|'failed'
                     |'cod_collected'|'break_start'|'break_end'|'incident'|'stop_swap';
export type FailureReason = 'customer_absent'|'address_not_found'|'refused'|'wrong_address'|'damaged'
                   |'unsafe_area'|'business_closed'|'cod_not_ready'|'other';

export interface DriverMe {
  driver: Driver; user: User;
  shift: Shift|null;                     // today's shift (or the active one)
  vehicle: Vehicle|null;
  consent: { required_version: string; accepted_version: string|null; text_url: string };
  ping_interval_s: number;               // 15..30
  server_time: ISODateTime;
}

export interface DriverStop extends RouteStop {
  customer_phone_masked: string|null;    // "+62 812-****-5678" (LG-FR-55)
  handling_notes: string|null;
  items: { name: string; qty: number }[];
  requires_pod: ('photo'|'signature'|'recipient_name')[];   // any one satisfies
  navigation: { google_maps_url: string; waze_url: string };
  can_contact: boolean;                  // true only while stop is active
}

export interface DriverRoute {
  route: Omit<Route, 'stops'> & { stops: DriverStop[] };
  depot: { name: string; location: LatLng };
  changes: { version: number; at: ISODateTime; explanation: string|null; added: ID[]; removed: ID[] }[];  // newer than since_version
}

export interface DriverEventIn {
  client_event_id: string;               // UUID generated on device; idempotency key
  type: DriverEventType;
  occurred_at: ISODateTime;              // device time when it happened (may be hours old after offline)
  stop_id?: ID|null;
  location?: { lat: number; lng: number; accuracy_m?: number }|null;
  payload?: {
    // shift_start: consent_version (required), vehicle_id?, odometer_km?
    // delivered:   recipient_name?, recipient_relation?, pod_ids?: string[] (client_pod_ids)
    // failed:      reason: FailureReason, note? (required when reason = other), pod_ids?
    // cod_collected: amount, method: 'cash'|'qris'|'transfer'
    // picked_up:   parcels?
    // break_start: kind?: 'rest'|'prayer'|'meal'
    // incident:    kind: 'vehicle_problem'|'road_blockage'|'accident'|'weather'|'other', description?, can_continue: boolean
    // stop_swap:   sequence: ID[] (new order of remaining stop ids), reason_code: 'traffic'|'customer_request'|'access'|'local_knowledge'|'other', note?
    [k: string]: any;
  };
}

export interface DriverEventResult {
  client_event_id: string;
  status: 'accepted'|'duplicate'|'rejected'|'conflict';
  // accepted  → processed
  // duplicate → already processed earlier (treat as success, remove from queue)
  // rejected  → invalid, will never succeed (show message, remove from queue)
  // conflict  → stored but flagged (e.g. stop reassigned/cancelled while offline); refresh the route
  code: string|null; message: string|null;
}

export interface PingIn {
  ts: ISODateTime; lat: number; lng: number;
  speed_mps?: number; heading?: number; accuracy_m?: number; battery_pct?: number;
}

// ---- 8. Control tower (LG-FR-60..63) ---------------------------------------------------------------------
export type VehicleLiveStatus = 'idle'|'en_route'|'at_stop'|'on_break'|'offline'|'off_duty';

export interface VehicleLive {
  vehicle_id: ID; plate_number: string; vehicle_type: VehicleType;
  driver_id: ID|null; driver_name: string|null; route_id: ID|null; route_color: string|null;
  status: VehicleLiveStatus;
  location: LatLng|null; heading: number|null; speed_kmh: number|null; battery_pct: number|null;
  last_ping_at: ISODateTime|null;
  next_stop_id: ID|null; next_stop_eta: ISODateTime|null;
  stops_done: number; stops_total: number; load_utilization: number;
}

export interface Kpis {
  date: LocalDate; depot_id: ID;
  vehicles_active: number; vehicles_total: number;
  deliveries_total: number; deliveries_done: number; deliveries_remaining: number; deliveries_failed: number;
  late: number; at_risk: number; on_time_rate: number|null;
  capacity_used_pct: number;             // 0..100: avg max-dimension utilization of active routes
  driver_workload: { driver_id: ID; driver_name: string; stops_total: number; stops_done: number;
                     hours_planned: number; hours_elapsed: number; utilization: number }[];
  updated_at: ISODateTime;
}

export type AlertType = 'idle'|'off_route'|'vehicle_offline'|'at_risk'|'late'|'geocode_review'|'driver_report'
               |'pod_quality'|'cod_mismatch'|'unassigned_urgent'|'reopt_pending'
               // network alerts (depot_id null, site_id set; §10b)
               |'stockout_risk'|'stock_data_stale'|'replen_request'|'replen_escalated';
export interface Alert {
  id: ID; depot_id: ID|null; site_id: ID|null; type: AlertType; severity: 'info'|'warning'|'critical';
  status: 'open'|'acknowledged'|'resolved';
  entity_type: 'vehicle'|'driver'|'route'|'route_stop'|'order'|'reopt_event'|'site';
  entity_id: ID; title: string; message: string; data: Record<string, any>;
  created_at: ISODateTime; updated_at: ISODateTime;
  acknowledged_by: string|null; resolved_at: ISODateTime|null;
}

// ---- 9. Analytics (LG-FR-70..73) -------------------------------------------------------------------------
export interface MetricsSummary {
  depot_id: ID; from: LocalDate; to: LocalDate;
  orders: number; delivered: number; failed: number; cancelled: number; late: number;
  on_time_rate: number|null;
  avg_delivery_time_min: number|null;    // order created → delivered
  avg_lead_time_from_dispatch_min: number|null;
  total_distance_km: number; planned_distance_km: number;
  route_efficiency: number|null;         // planned km / actual km (> 1 = less driven than planned)
  deliveries_per_driver_shift: number|null;
  driver_utilization: number|null;       // busy time / shift time
  total_cost: number; cost_per_delivery: number|null; km_per_delivery: number|null;
  failure_reasons: { reason: string; count: number }[];
  series: { date: LocalDate; delivered: number; failed: number; late: number; on_time_rate: number|null; km: number; cost: number }[];
}

export interface DriverMetrics {
  driver_id: ID|null; driver_name: string;   // anonymized ("Driver 1") for roles without individual view
  shifts: number; deliveries: number; failed: number; late: number; on_time_rate: number|null;
  km: number; avg_stops_per_shift: number; utilization: number|null;
}

export interface RouteMetrics {
  route_id: ID; date: LocalDate; driver_name: string; vehicle_plate: string;
  planned_km: number; actual_km: number|null; efficiency: number|null;   // planned / actual km
  stops: number; delivered: number; failed: number; late: number;
  planned_duration_min: number; actual_duration_min: number|null;
}

export interface ReplayData {
  route: Route;                          // planned (first published version) stops & geometry
  planned_version: number;
  actual: {
    pings: { ts: ISODateTime; lat: number; lng: number; speed_kmh: number|null }[];
    events: { ts: ISODateTime; type: string; stop_id: ID|null; location: LatLng|null }[];   // type: a DriverEventType
    stops: { route_stop_id: ID; sequence_planned: number; sequence_actual: number|null;
             planned_arrival: ISODateTime|null; actual_arrival: ISODateTime|null; delay_min: number|null; status: StopStatus }[];
  };
  summary: { planned_km: number; actual_km: number|null; planned_duration_min: number; actual_duration_min: number|null;
             on_time_rate: number|null; sequence_adherence: number|null };
}

export interface WeeklyReport {
  depot_id: ID; week_start: LocalDate; narrative: string; source: 'gemini'|'template';
  highlights: string[]; metrics: MetricsSummary; previous: MetricsSummary|null; generated_at: ISODateTime;
}

export interface WhatIfScenario {
  add_drivers?: number; add_vehicle_type?: VehicleType;
  cutoff_shift_min?: number;             // move service-type cut-offs by N minutes (+ later / − earlier)
  move_depot_to?: LatLng|null; add_depot_at?: LatLng|null;
}
export interface WhatIfResult {
  date: LocalDate; scenario: WhatIfScenario;
  baseline: PlanMetrics; result: PlanMetrics;
  delta: { cost: number; distance_km: number; late_stops: number; unassigned: number; vehicles_used: number };
  notes: string[];                       // localized
}

// ---- 10. Network module (LG-FR-80..114) ------------------------------------------------------------------
export type SiteKind = 'supplier'|'dc'|'cross_dock'|'central_warehouse'|'dark_store'|'store';

export interface Site {
  id: ID; code: string; name: string; kind: SiteKind; region: string|null;
  address: string; location: LatLng; timezone: string;
  opening_hours: OpeningHours;
  receiving_windows: { start: LocalTime; end: LocalTime }[];      // stores
  dock_count: number; storage_capacity_m3: number|null;
  temperature_zones: TempZone[];
  max_vehicle_type: VehicleType|null;    // largest vehicle that can access (narrow roads)
  pickers: number; avg_pick_minutes: number;                       // dark stores
  promise_minutes: number|null;          // dark store promise window, e.g. 20
  throughput_cases_per_day: number|null; // DC capacity for assignment
  fixed_cost_per_day: number|null;
  contacts: SiteContact[];               // DC PIC / manager, store head, supplier (procurement messages)
  is_active: boolean; created_at: ISODateTime; updated_at: ISODateTime;
}

export interface SiteContact { name: string; role: 'pic'|'manager'; phone: string|null; email: string|null }

export type AbcClass = 'A'|'B'|'C';

export interface Sku {
  id: ID; code: string; name: string; category: string; temp_zone: TempZone;
  unit_weight_kg: number; unit_volume_m3: number; case_pack: number;
  price: number; unit_cost: number; is_active: boolean; substitutes: string[];   // sku codes in preference order
  shelf_life_days: number|null;          // perishables: quantities never exceed what sells within the shelf life
  allocation_controlled: boolean;        // e.g. regulated-price items: emergency requests always need a human
  abc_class: AbcClass|null;              // manual override of the computed class
}

export interface InventoryLevel {
  site_id: ID; site_code: string; sku_id: ID; sku_code: string; sku_name: string;
  on_hand: number; in_transit: number; reserved: number; available: number;
  shelf_capacity: number|null; days_of_cover: number|null;
  updated_at: ISODateTime; age_s: number; stale: boolean;   // stale: dark store > 5 min, others > 26 h
}

export interface ServiceAreaCell { h3: string; primary_site_id: ID; backup_site_id: ID|null; demand_weight: number|null }
export interface StoreAssignment { store_id: ID; store_code: string; temp_zone: TempZone; dc_id: ID; dc_code: string; locked: boolean; effective_from: LocalDate }
export interface DeliverySchedule { store_id: ID; store_code: string; weekdays: Weekday[]; frequency: number; locked: boolean }
export interface FleetLoan {
  id: ID; vehicle_id: ID; vehicle_plate: string; from_site_id: ID; to_site_id: ID;
  start_date: LocalDate; end_date: LocalDate; status: 'requested'|'approved'|'rejected'|'returned';
  reason: string|null; requested_by: string|null; decided_by: string|null; created_at: ISODateTime;
}

export interface ReplenishmentPlan {
  id: ID; kind: 'store_replenishment'|'dark_store_restock'|'emergency';
  plan_date: LocalDate; delivery_date: LocalDate;
  status: 'queued'|'running'|'completed'|'failed'|'approved';
  source_site_ids: ID[]; job_id: ID|null; progress: number;
  params: { cover_days: number; service_level: number; include_routing: boolean;
            time_limit_s: number;                // solver budget per routing sector (<= 250 stops), shared by its trip waves
            include_backhaul?: boolean;          // collect crates / returns on the way back (LG-FR-96), default false
            ignore_delivery_days?: boolean;      // deliver to every store, not only those scheduled that weekday
            sourcing_level?: 0|1|2 };            // overrides the procurement policy for this plan
  metrics: {
    destinations: number; lines: number; units: number; cases: number;
    trips: number; vehicles_used: number; total_km: number; total_cost: number;
    cost_per_case: number|null; avg_fill_rate: number|null;
    capped_lines: number; late_stops: number; unserved_destinations: number;
    not_scheduled_today: number;         // stores skipped because the delivery date is not one of their delivery days
    solve_time_s: number;                // longest per-source routing time (sources are solved in parallel)
  }|null;
  explanation: string|null; explanation_source: 'gemini'|'template'|null;
  error: string|null; created_at: ISODateTime; approved_at: ISODateTime|null; approved_by: string|null;
}

export interface ReplenishmentLine {
  destination_id: ID; destination_code: string; sku_id: ID; sku_code: string; temp_zone: TempZone;
  source_id: ID|null; source_code: string|null;   // shipping site (home DC unless re-sourced)
  forecast: number; safety_stock: number; on_hand: number; in_transit: number;
  raw_qty: number; cases: number; qty: number; capped_by_shelf: boolean; note: string|null;
}

export interface TruckTrip {
  id: ID; source_site_id: ID; vehicle_id: ID; vehicle_plate: string; vehicle_type: VehicleType;
  trip_no: number;                       // per truck, in departure order
  dock: number|null; load_start_at: ISODateTime|null;
  departure_at: ISODateTime; return_at: ISODateTime;
  distance_m: number; duration_s: number; cost: number;
  fill: { dry: number|null; chilled: number|null; frozen: number|null; overall: number };   // 0..1
  stops: { sequence: number; site_id: ID; site_code: string; site_name: string; location: LatLng;
           arrival_at: ISODateTime; departure_at: ISODateTime;
           window_start: ISODateTime|null; window_end: ISODateTime|null; late_s: number;
           cases: Partial<Record<TempZone, number>>; weight_kg: number; volume_m3: number;
           backhaul_crates: number }[];
  load_sequence: { position: number; site_code: string; zone: TempZone; cases: number }[];   // reverse stop order
  geometry: string|null;
}

export type QcOrderStatus = 'received'|'allocated'|'picking'|'ready'|'assigned'|'picked_up'|'delivered'|'cancelled'|'rejected';
export interface QcOrder {
  id: ID; external_ref: string; status: QcOrderStatus;
  location: LatLng; area_h3: string;
  items: { sku_code: string; qty: number; substituted_from: string|null }[];
  dark_store_id: ID|null; dark_store_code: string|null; parent_order_id: ID|null;   // split child → parent
  promise_minutes: number; promised_at: ISODateTime|null; eta_at: ISODateTime|null;
  rider_id: ID|null; rider_name: string|null; batch_id: ID|null;
  allocation: {
    decided_in_ms: number;
    candidates: { site_id: ID; site_code: string; eta_min: number|null; feasible: boolean; reason: string|null }[];
    substitutions: { sku_code: string; substitute_code: string; qty: number }[];
    split: boolean;
  }|null;
  reject_reason: string|null; cancel_reason: string|null; on_time: boolean|null;
  created_at: ISODateTime; allocated_at: ISODateTime|null; picked_up_at: ISODateTime|null; delivered_at: ISODateTime|null;
}

export interface QcBatch {
  id: ID; site_id: ID; rider_id: ID; rider_name: string; order_ids: ID[];
  sequence: ID[]; created_at: ISODateTime; departed_at: ISODateTime|null;
  est_return_at: ISODateTime|null; total_distance_m: number;
}

export interface DarkStoreStatus {
  site: Site; picker_queue: number; active_pickers: number;
  riders_idle: number; riders_busy: number; orders_open: number; orders_today: number;
  on_time_rate_today: number|null; inventory_stale: boolean;
  shrink_factor: number;                 // 1 = full area; <1 = shrunk by peak/rain (LG-FR-103)
  serviceable_radius_km: number;         // current radius, already multiplied by shrink_factor
}

export interface RiderStatus {
  driver_id: ID; name: string; site_id: ID|null;
  status: 'idle'|'assigned'|'delivering'|'returning'|'offline';
  location: LatLng|null; batch_id: ID|null; order_ids: ID[]; orders_today: number; online_since: ISODateTime|null;
}

export interface TransferSuggestion {
  id: ID; from_site_id: ID; from_site_code: string; to_site_id: ID; to_site_code: string;
  sku_id: ID; sku_code: string; qty: number;
  transfer_cost: number; expected_lost_sales: number; saving: number;
  status: 'suggested'|'approved'|'rejected'|'done'; created_at: ISODateTime;
  trigger: 'manual'|'auto';              // auto: fallback of an emergency request
  request_id: ID|null;
  details: { kind?: 'merchant'|'dc'; km?: number; minutes?: number; short_before?: number; short_after?: number;
             p_stockout?: number; trucks?: number; horizon_days?: number };
}

export interface ScenarioResult {
  total_cost: number; transport_cost: number; fixed_cost: number;
  demand_within_minutes_pct: number;     // 0..100: share of demand reachable within reach_minutes
  service_level: number;                 // 0..1: share of demand served within capacity
  avg_minutes: number;
  sites: { site_id: ID|null; name: string; location: LatLng; open: boolean; assigned_demand: number; utilization: number|null }[];
}
export interface NetworkScenario {
  id: ID; name: string; site_kind: 'dc'|'dark_store';
  status: 'queued'|'running'|'completed'|'failed';
  params: {
    open_sites: { name: string; location: LatLng; capacity?: number; fixed_cost_per_day?: number }[];
    close_site_ids: ID[]; merge: { from_site_id: ID; into_site_id: ID }[];
    reach_minutes: number; let_optimizer_choose: boolean;
  };
  baseline: ScenarioResult|null; result: ScenarioResult|null;
  explanation: string|null; explanation_source: 'gemini'|'template'|null;
  error: string|null; created_at: ISODateTime;
}

// ---- 10b. Procurement & stock-out prevention (docs/PROCUREMENT_USE_CASES.md) --------------------------------
export interface ProcurementPolicy {
  risk_interval_minutes: number;
  risk_thresholds: Record<AbcClass, { critical: number; warning: number }>;
  critical_on_expected_stockout: boolean; hysteresis: number; abc_split: [number, number];
  trading_hours: { store: [LocalTime, LocalTime]; dark_store: [LocalTime, LocalTime] };
  regular_arrival_time: LocalTime; auto_request: boolean; service_level: number;
  emergency_lead_hours: { store: number; dark_store: number }; needed_by_buffer_hours: number;
  loading_minutes: number; auto_approve_max_value: number;
  batch_cutoff_minutes: number; ack_escalation_minutes: number; notify_channels: ('whatsapp'|'email')[];
  sourcing_level: 0|1|2; single_source: boolean; cost_per_case_km: number; drop_cost: number;
  deviation_penalty_per_case: number; dc_safety_days: number; sourcing_time_limit_s: number;
  transfer_max_minutes: { store: number; dark_store: number; dc: number; central_warehouse: number };
  transfer_fixed_cost: number; transfer_cost_per_km: number;
  truck_ban_capacity_factor: number; prebuild_holding_cost_per_case_day: number; backroom_factor: number;
  po_service_level: number; po_review_days: number; order_cost: number; holding_cost_rate: number;
  eoq_min_lot: boolean; shelf_life_sell_fraction: number;
}

export type WeightFactor = 'dow'|'month'|'event'|'payday';
export type WeightSource = 'learned'|'default'|'override';
export interface WeightPart { factor: WeightFactor; key: string; weight: number; source: WeightSource }
export interface SeasonalityRow {
  id: ID; category: string; region: string; factor: WeightFactor; key: string;
  weight: number; prior: number; raw: number|null; learned: number|null; override: number|null;
  n_obs: number; source: WeightSource; updated_at: ISODateTime; updated_by: string|null;
}
export interface SeasonalityItem { factor: WeightFactor; key: string; weight: number; source: WeightSource; row: SeasonalityRow|null }
export interface SeasonalityView { category: string; region: string; items: SeasonalityItem[] }
export interface SeasonalityScopes { categories: string[]; regions: string[]; last_learned_at: ISODateTime|null; learned_rows: number }
export interface SeasonalityBreakdown {
  site_id: ID; sku_id: ID; category: string; region: string|null;
  days: { date: LocalDate; multiplier: number; parts: WeightPart[]; promo: number; text: string }[];
}
export interface EventWindow { event: string; name: string; name_en: string; anchor: LocalDate; start: LocalDate; end: LocalDate }

export type RiskSeverity = 'critical'|'warning'|'ok';
export interface StockoutRisk {
  id: ID; site_id: ID; site_code: string; site_name: string; site_kind: SiteKind|null; region: string|null;
  sku_id: ID; sku_code: string; sku_name: string; category: string|null;
  status: 'open'|'resolved'; severity: RiskSeverity; abc_class: AbcClass;
  p_stockout: number; peak_p: number; available: number; on_hand: number; inbound: number;
  mu_t: number; sigma_t: number; window_days: number;
  next_delivery_at: ISODateTime|null; stockout_date: LocalDate|null; stockout_at: ISODateTime|null;
  expected_short: number; lost_value: number; method: 'normal'|'poisson'|'negbin'; stale: boolean;
  request_id: ID|null; no_request_reason: 'regular_first'|'no_need'|'shelf'|'shelf_life'|null;
  explanation: string; demand_source: 'forecast'|'seasonal'|'mixed'|null;
  days: { date: LocalDate; share: number; mu: number; mu_day: number; sigma_day: number; remaining: number; weights: WeightPart[] }[];
  opened_at: ISODateTime; first_critical_at: ISODateTime|null; computed_at: ISODateTime; resolved_at: ISODateTime|null;
}
export interface RiskSummary {
  critical: number; warning: number; lost_value: number; stale: number; sites: number; with_request: number;
  last_run_at: ISODateTime|null; pending_requests: number; unfulfillable_requests: number; interval_minutes: number;
}

export type RequestStatus = 'requested'|'pending_approval'|'approved'|'dispatched'|'delivered'|'rejected'|'cancelled'|'unfulfillable';
export type SourcingReasonCode = 'home'|'nearest'|'nearest_short'|'consolidated'|'late'|'transfer'|'unmet';
export interface ReplenishmentRequest {
  id: ID; site_id: ID; site_code: string; site_name: string; sku_id: ID; sku_code: string; sku_name: string;
  source_site_id: ID|null; source_code: string|null; source_name: string|null;
  qty: number; cases: number; case_pack: number; value: number;
  urgency: 'critical'|'warning'|'manual'; status: RequestStatus;
  needed_by: ISODateTime|null; eta: ISODateTime|null; late: boolean; auto_approved: boolean;
  reason: string|null; message: string; sourcing_reason: string;
  sourcing: { reason?: { code?: SourcingReasonCode; km?: number; nearest_id?: ID; competitor_id?: ID; extra_cost?: number }; late?: boolean };
  breakdown: {
    qty?: number; cases?: number; case_pack?: number; raw_qty?: number; available?: number; available_at_eta?: number;
    mu_pre?: number; mu_t?: number; sigma_t?: number; z?: number; capped?: string|null; p_window?: number; p_after?: number;
    p_stockout?: number; on_hand?: number; inbound?: number; stockout_at?: ISODateTime|null; next_delivery_at?: ISODateTime|null;
    substitutes?: { sku_id: ID; sku_code: string; sku_name: string; available: number }[]; partial?: boolean; note?: string|null;
  };
  risk_id: ID|null; plan_id: ID|null; transfer_id: ID|null; created_by: string; created_at: ISODateTime;
  acknowledged_at: ISODateTime|null; acknowledged_by: string|null; decided_at: ISODateTime|null; decided_by: string|null;
  escalated_at: ISODateTime|null; dispatched_at: ISODateTime|null; delivered_at: ISODateTime|null;
}

export type SourcingModel = 'greedy'|'level1'|'level2';
export interface SourcingTotals {
  transport_cost: number; drops: number; drop_cost: number; total_cost: number; unmet_cases: number; unmet_cost: number;
  served_cases: number; saving_vs_greedy: number; saving_vs_greedy_pct: number;
}
export interface SourcingAllocation {
  site_id: ID; site_code: string; sku_id: ID; sku_code: string; source_id: ID|null; source_code: string|null;
  cases: number; cost: number; reason_code: SourcingReasonCode|null; reason: string;
}
export interface SourcingResult {
  demands: number; cases: number; truncated: boolean; recommended: SourcingModel|null;
  models: Partial<Record<SourcingModel, { totals: SourcingTotals; info: { model: string; status?: string; objective?: number };
                                           allocations: SourcingAllocation[] }>>;
}

export type PrebuildStatus = 'queued'|'running'|'completed'|'failed'|'active'|'archived';
export interface PrebuildDay {
  date: LocalDate; demand_cases: number; perishable_cases: number; capacity_cases: number; ship_cases: number;
  pull_forward_cases: number; extra_stock_cases: number; short_cases: number; flag: 'dc_closed'|'truck_ban'|null;
}
export interface PrebuildPlan {
  id: ID; dc_id: ID; dc_code: string; name: string; event: string|null; start: LocalDate; end: LocalDate;
  status: PrebuildStatus; params: Record<string, unknown>; error: string|null; job_id: ID|null;
  result: {
    dc_id: ID; dc_code: string; stores: number; sku_count: number; throughput_cases_per_day: number|null; room_cases: number;
    total_pull_forward_cases: number; peak_extra_cases: number; short_cases: number; days: PrebuildDay[];
    store_allocations: { store_id: ID; store_code: string; by_date: Record<LocalDate, number>; total_cases: number }[];
    skus: { sku_id: ID; sku_code: string; extra_cases: number; extra_units: number; needed_by: LocalDate }[];
  }|null;
  created_by: string|null; created_at: ISODateTime; applied_at: ISODateTime|null; applied_by: string|null;
}

export interface SupplierSku {
  id: ID; supplier_id: ID; supplier_code: string; supplier_name: string; sku_id: ID; sku_code: string; sku_name: string;
  lead_time_days: number; lead_time_sd: number; lead_time_samples: number; moq: number; pack: number|null;
  effective_pack: number; price: number|null; effective_price: number; order_weekdays: Weekday[]; dc_ids: ID[];
  is_primary: boolean; is_active: boolean; updated_at: ISODateTime;
}

export type PoStatus = 'suggested'|'approved'|'sent'|'partially_received'|'received'|'cancelled';
export interface PurchaseOrderLine {
  id: ID; sku_id: ID; sku_code: string; sku_name: string; case_pack: number; qty: number; received_qty: number;
  unit_price: number; value: number;
  breakdown: {
    mu_daily?: number; lead_time_days?: number; lead_time_sd?: number; review_days?: number; protection_days?: number;
    mu_p?: number; sigma_p?: number; z?: number; order_up_to?: number; inventory_position?: number; on_hand?: number;
    reserved?: number; on_order?: number; reorder_point?: number; eoq?: number; pack?: number; moq?: number;
    prebuild_units?: number; capped?: string|null; trigger?: string; raw_qty?: number;
  };
}
export interface PurchaseOrder {
  id: ID; code: string; supplier_id: ID; supplier_code: string; supplier_name: string;
  dc_id: ID; dc_code: string; dc_name: string; status: PoStatus; trigger: 'review'|'reorder_point'|'manual';
  order_date: LocalDate; expected_date: LocalDate; received_date: LocalDate|null; total_value: number;
  line_count: number; units: number; received_units: number; note: string|null;
  created_by: string; created_at: ISODateTime; approved_at: ISODateTime|null; approved_by: string|null;
  sent_at: ISODateTime|null; cancelled_at: ISODateTime|null;
  lines?: PurchaseOrderLine[];
}

export interface StaffNotification {
  id: ID; site_id: ID|null; channel: 'whatsapp'|'email'; provider: 'log'|'meta'|'smtp'; recipient: string;
  contact_name: string|null; template: string; subject: string; body: string;
  status: 'queued'|'sent'|'failed'|'skipped'; error: string|null;
  ref_type: string|null; ref_id: ID|null; created_at: ISODateTime; sent_at: ISODateTime|null;
}

export interface ProcurementKpis {
  from: LocalDate; to: LocalDate; stockout_days: number; alert_recall: number|null; alert_precision: number|null;
  emergency: {
    requests: number; auto_approved: number; dispatched: number; rejected: number; unfulfillable: number; value: number;
    weekly: { week: LocalDate; requests: number; dispatched: number; value: number }[];
    rejection_reasons: { reason: string; count: number }[];
  };
  forecast_error: Record<'event'|'normal', { wape: number|null; bias: number|null; units: number }>;
  dc_days_of_cover: { site_id: ID; site_code: string; stock_units: number; daily_outbound_units: number; days_of_cover: number|null }[];
}
