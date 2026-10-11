# API Contract v1 — Logistics Intelligent Delivery & Fleet Optimization

This document is the single source of truth shared by the backend (`backend/`), the control-tower web app (`web/`)
and the Android driver app (`driver_app/`). Shapes are written as TypeScript interfaces; JSON keys are **snake_case**
exactly as written. Requirement IDs (LG-FR-xx) refer to `docs/PRD.md`.

---

## 0. Conventions

| Topic | Rule |
| --- | --- |
| Base URL | `/api/v1` (dev: backend on `http://localhost:8000`, web dev server proxies `/api` incl. WebSocket) |
| Auth | `Authorization: Bearer <access_token>` on every endpoint except `/auth/login`, `/auth/refresh`, `/public/*`, `/health` |
| Language | `Accept-Language: id` (default) or `en`. Affects `error.message`, `status_label`, generated explanations |
| IDs | UUID strings |
| Timestamps | ISO-8601 with offset. Server always returns UTC with `Z`, e.g. `2026-10-05T01:30:00Z`. Clients may send any offset |
| Local dates / times | `LocalDate` = `YYYY-MM-DD` in the depot/site timezone; `LocalTime` = `HH:MM` (24h) |
| Money | integer IDR |
| Units | distance meters (int), duration seconds (int), weight kg (float), volume m³ (float) |
| Coordinates | `{ "lat": -6.9175, "lng": 107.6191 }` (WGS84). GeoJSON uses `[lng, lat]` order |
| Polylines | `geometry` fields are Google encoded polylines, precision 5 |
| Pagination | `?page=1&page_size=50` (max 500) → `Page<T>` |
| Idempotency | `POST /orders`, `POST /orders/bulk` are idempotent on `(source, external_ref)`. Driver events on `client_event_id`. PODs on `client_pod_id` |
| Optimistic concurrency | Routes carry `version`. Mutations may send `expected_versions`; mismatch → `409 version_conflict` |
| Request bodies | Unknown keys are ignored (clients may echo read-only fields). PATCH bodies are partial versions of the POST bodies. Array query params are comma-separated |
| WebSocket close codes | The socket is accepted, then closed with `4401` (token missing / invalid / expired → refresh, then reconnect) or `4403` (role not allowed / depot out of scope → do not retry) |
| Ratios and percentages | Ratios are `0..1` unless a field comment says `0..100` (e.g. `Kpis.capacity_used_pct`, `ScenarioResult.demand_within_minutes_pct`) |
| Server texts | Human-readable texts in responses (messages, labels, reasons, warnings, explanations, notes) follow `Accept-Language`; texts produced by background jobs use the language of the user who started the job. Machine codes (`*_code`, enums) are never localized |

### Request limits

Validated server-side (422 `validation_error` with the field in `details.fields`); clients should mirror them.

| Where | Limit |
| --- | --- |
| Passwords (`POST /users`, `PATCH /users/{id}`, `PATCH /auth/me` `new_password`, driver `create_login`) | ≥ 8 characters |
| `PlanParams` | `time_limit_s` 3–300; `max_stops_per_route` 1–1000 or `null` |
| `POST /plans/import-manual` | file ≤ 2 MB |
| `POST /shifts/bulk` | ≤ 62 dates, ≤ 500 drivers |
| `POST /ask-ops` | `question` 2–1000 characters; `history` ≤ 20 entries (the last 8 are used) |
| `POST /orders/{id}/notify` | `message` ≤ 600 characters |
| `POST /orders/{id}/cancel` | `reason` ≤ 500 characters |
| `POST /analytics/what-if` | `add_drivers` 0–200; `cutoff_shift_min` −720…720; `date` not in the future |
| `POST /network/replenishment/plans` | `cover_days` > 0 and ≤ 30; `service_level` 0.5–0.999; `time_limit_s` 3–600; `delivery_date` ≥ `plan_date` |
| `POST /network/forecasts` | `horizon_days` 1–60 |
| `POST /network/service-areas/auto` | `resolution` 6–9; `max_minutes` 5–120 |
| `PUT /network/qc/conditions` | `rain_mm_h` 0–200; `peak_override` 0.2–1.0 or `null` |
| `PUT /network/procurement/policy` | see `ProcurementPolicy` (§10b): thresholds 0.01–0.99 with `warning < critical`; `service_level` 0.5–0.999; times `HH:MM` |
| `PUT /network/calendar` | `kind` matches `^[a-z][a-z0-9_]{1,19}$` |
| `POST /network/prebuild/plans` | `end` ≥ `start`, at most 93 days |
| `PUT /network/seasonality` | `override` > 0 and ≤ 10, or `null` to remove; ≤ 500 items |

### Common types

```ts
type ID = string;
type ISODateTime = string;
type LocalDate = string;   // "2026-10-05"
type LocalTime = string;   // "07:30"
type Weekday = 'mon'|'tue'|'wed'|'thu'|'fri'|'sat'|'sun';

interface LatLng { lat: number; lng: number }

interface Page<T> { items: T[]; total: number; page: number; page_size: number }

// Every non-2xx response:
interface ApiError {
  error: {
    code: string;            // machine code, e.g. "not_found", "validation_error", "version_conflict", "forbidden"
    message: string;         // localized human message
    details?: any;           // validation_error → { fields: { loc: string[]; msg: string }[] }
  }
}

interface Job {
  id: ID;
  kind: string;              // "plan" | "reoptimize" | "what_if" | "eta_train" | "forecast" | "replenishment" | ...
  status: 'queued'|'running'|'completed'|'failed'|'cancelled';
  progress: number;          // 0..1
  message: string|null;
  result: any|null;
  error: string|null;
  created_at: ISODateTime; started_at: ISODateTime|null; finished_at: ISODateTime|null;
}

type OpeningHours = Partial<Record<Weekday, { open: LocalTime; close: LocalTime }[]>>; // missing day = closed
```

### HTTP status codes used

`200` ok · `201` created · `204` no content · `400` bad_request · `401` unauthorized (token missing/expired →
client refreshes) · `403` forbidden · `404` not_found · `409` conflict / version_conflict / duplicate ·
`413` payload_too_large · `422` validation_error · `429` rate_limited · `503` dependency_unavailable

### Roles

`admin`, `ops_manager`, `dispatcher`, `cs`, `fleet_admin`, `driver`.

| Area | admin | ops_manager | dispatcher | cs | fleet_admin | driver |
| --- | --- | --- | --- | --- | --- | --- |
| Users | RW | R | – | – | – | – |
| Depots: read · `PATCH` | RW | R | R | R | R + `PATCH` | – |
| Depots: `POST` / `DELETE` (create / deactivate) | ✓ | – | – | – | – | – |
| Vehicles, drivers, zones | RW | R | R | – | RW | – |
| Shifts (incl. `POST /shifts/bulk`) | RW | R | RW | – | RW | – |
| Service types (SLA matrix) | RW | RW | R | R | R | – |
| Orders | RW | RW | RW | R + notify/lookup | – | – |
| Planning, routes, re-opt approvals | RW | RW | RW | – | – | – |
| Monitoring, alerts | RW | RW | RW | R | R | – |
| Analytics (aggregate) | R | R | R | – | R | – |
| Analytics per named driver | R | R | anonymized | – | – | – |
| What-if (`POST /analytics/what-if`) | ✓ | ✓ | ✓ | – | – | – |
| ETA model training (`POST /eta/train`) | ✓ | ✓ | – | – | – | – |
| Ask ops | ✓ | ✓ | ✓ (aggregate only) | – | – | – |
| Network module | RW | RW | R + QC operations | – | R | – |
| Fleet loans: request (`POST`) and `return` | ✓ | ✓ | – | – | ✓ | – |
| Fleet loans: `approve` / `reject` | ✓ | ✓ | – | – | – | – |
| `/driver/*` | – | – | – | – | – | ✓ |

Non-admin users only see depots listed in `user.depot_ids`; an empty list for `admin`/`ops_manager` means all depots.

---

## 1. Auth

```ts
type Role = 'admin'|'ops_manager'|'dispatcher'|'cs'|'fleet_admin'|'driver';
interface User {
  id: ID; email: string; name: string; role: Role;
  depot_ids: ID[]; driver_id: ID|null; locale: 'id'|'en'; is_active: boolean; created_at: ISODateTime;
}
interface TokenPair {
  access_token: string; refresh_token: string; token_type: 'bearer';
  expires_in: number;       // seconds until access_token expires
  user: User;
}
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/auth/login` | `{ email, password }` | `TokenPair` (401 `invalid_credentials`, 403 `user_inactive`) |
| POST | `/auth/refresh` | `{ refresh_token }` | `TokenPair` (401 `invalid_token` for any unusable, malformed, expired or revoked token; 422 only when the field is missing). Refresh tokens rotate: the response carries a new `refresh_token` |
| POST | `/auth/logout` | `{ refresh_token }` | 204 |
| GET | `/auth/me` | – | `User` |
| PATCH | `/auth/me` | `{ name?, locale?, current_password?, new_password? }` | `User`. Changing the password requires `current_password` (wrong or missing → 422 on field `current_password`); `new_password` ≥ 8 characters; other sessions are signed out |

Users (admin): `GET /users?role=&q=&page=&page_size=` → `Page<User>` (`q` matches name or email); `POST /users`
`{ email, name, role, password, depot_ids?, driver_id?, locale? }` → `User`; `PATCH /users/{id}` (any subset of
`{ email, name, role, depot_ids, driver_id, locale, is_active, password }`; `email` is lower-cased; a new
`password` signs the user's other sessions out); `DELETE /users/{id}` (deactivates) → 204.

User rules: role `driver` requires `driver_id` (422); a driver can be linked to only one user (409); changing your
own role or deactivating yourself → 409.

Demo seed accounts (password `demo1234`): `admin@demo.local`, `ops@demo.local`, `dispatcher@demo.local`,
`cs@demo.local`, `fleet@demo.local`, `driver01@demo.local` … `driver12@demo.local`.

---

## 2. Master data (LG-FR-01..03, 10..12, 26)

```ts
type VehicleType = 'motorbike'|'car'|'van'|'cde'|'cdd'|'wingbox';
type TempZone = 'dry'|'chilled'|'frozen';

interface WaveTemplate { name: string; cutoff: LocalTime; start: LocalTime }

interface Depot {
  id: ID; code: string; name: string; kind: 'depot'|'hub';
  address: string; location: LatLng; timezone: string;           // "Asia/Jakarta"
  opening_hours: OpeningHours;
  loading_docks: number;                // simultaneous loading bays
  dock_minutes_per_vehicle: number;     // loading time per vehicle
  waves: WaveTemplate[];                // e.g. [{name:"Pagi",cutoff:"06:00",start:"07:00"}, ...]
  is_active: boolean; created_at: ISODateTime; updated_at: ISODateTime;
}

interface Compartment { zone: TempZone; capacity_kg: number; capacity_m3: number }

interface Vehicle {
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

interface BreakRule {
  name: string;                         // "Istirahat siang", "Sholat Jumat"
  earliest_start: LocalTime; latest_end: LocalTime; duration_min: number;
  weekdays: Weekday[];                  // [] = every day
}

interface Driver {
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

interface Shift {
  id: ID; driver_id: ID; driver_name: string; vehicle_id: ID|null; vehicle_plate: string|null;
  depot_id: ID; date: LocalDate; start_at: ISODateTime; end_at: ISODateTime;
  status: 'scheduled'|'on_duty'|'on_break'|'off_duty'|'cancelled'|'unavailable';
  actual_start_at: ISODateTime|null; actual_end_at: ISODateTime|null;
}

type DeadlineRule =
  | { kind: 'same_day'; by: LocalTime }        // before cutoff → today@by, else next day@by
  | { kind: 'next_day'; by: LocalTime }        // before cutoff → tomorrow@by, else day after@by
  | { kind: 'within_hours'; hours: number }    // before cutoff → created+hours, else next opening+hours
  | { kind: 'customer_window' };               // deadline = order.window_end (required)

interface ServiceType {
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

interface RestrictionZone {
  id: ID; name: string;
  kind: 'odd_even'|'truck_ban'|'no_entry';
  polygon: { type: 'Polygon'; coordinates: number[][][] };   // GeoJSON [lng,lat]
  vehicle_types: VehicleType[];          // affected types; [] = all
  schedule: { weekdays: Weekday[]; start: LocalTime; end: LocalTime }[];   // see "Restriction-zone schedules"
  is_active: boolean; notes: string|null;
}
```

**Restriction-zone schedules.** A zone applies when the vehicle type is affected and the time falls in one of the
`schedule` entries (`weekdays: []` = every day; `end ≤ start` wraps past midnight). An empty `schedule` means
*always* for `no_entry`, but *never* for `odd_even` and `truck_ban` (those need explicit hours).

| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/depots` | list accessible depots (every staff role) / create (admin only) |
| GET/PATCH/DELETE | `/depots/{id}` | PATCH: admin, fleet_admin. DELETE (admin only) deactivates |
| GET | `/vehicles?depot_id=&type=&status=&q=` | `Vehicle[]` |
| POST | `/vehicles` | body = `Vehicle` without `id`, `plate_parity` (derived from the plate), timestamps |
| GET/PATCH/DELETE | `/vehicles/{id}` | DELETE deactivates (`status: 'inactive'`); 409 while the vehicle has a live route |
| POST | `/vehicles/{id}/breakdown` | `{ reason: string; location?: LatLng; occurred_at?: ISODateTime }` → `ReoptEvent` (always `pending_approval`, LG-FR-32). See "Driver unavailable / vehicle breakdown" |
| GET | `/drivers?depot_id=&status=&q=` | `Driver[]` |
| POST | `/drivers` | body = `Driver` without `id`, `user_id`, timestamps; may include `create_login: { email, password }` |
| GET/PATCH/DELETE | `/drivers/{id}` | DELETE deactivates (`status: 'inactive'`, the linked login is deactivated too); 409 while the driver has a live route |
| POST | `/drivers/{id}/unavailable` | `{ reason: string; from?: ISODateTime }` → `ReoptEvent` (LG-FR-32). See "Driver unavailable / vehicle breakdown" |
| GET | `/shifts?depot_id=&date=&driver_id=` | `Shift[]` |
| POST | `/shifts` | `{ driver_id, vehicle_id?, date, start_time: LocalTime, end_time: LocalTime }` (end < start = overnight) |
| POST | `/shifts/bulk` | `{ driver_ids: ID[], dates: LocalDate[], start_time, end_time, vehicle_by_driver?: Record<ID, ID\|null> }` → `{ created: Shift[]; skipped: { driver_id: ID; date: LocalDate; reason_code: 'driver_inactive'\|'overlapping_shift'; reason: string }[] }`. `vehicle_by_driver[id] = null` = no vehicle; drivers not listed get their default vehicle; `reason` is localized |
| PATCH | `/shifts/{id}` | `{ vehicle_id?, date?, start_time?, end_time?, status? }`. Moving a started shift to another date → 409; `status: 'unavailable'` → 400 (use `POST /drivers/{id}/unavailable`) |
| DELETE | `/shifts/{id}` | sets `status: 'cancelled'` (the shift stays listed); 409 for a running shift or one with a live route |
| GET | `/service-types` | `ServiceType[]` (SLA matrix) |
| POST | `/service-types` | body = `ServiceType` without `name` (derived from `name_id` / `name_en`), `version`, `updated_at`, `updated_by` |
| PATCH | `/service-types/{code}` | bumps `version`; audited. Optional `expected_version: number` → 409 `version_conflict` (`details: { code, version }`) when it differs from the stored version |
| DELETE | `/service-types/{code}` | deactivates; bumps `version` and writes a history entry |
| GET | `/service-types/{code}/history` | `{ version: number; changed_at: ISODateTime; changed_by: string\|null; before: ServiceType\|null; after: ServiceType }[]` newest first; `before`/`after` are full snapshots without `name`; `before` is `null` for the creation |
| GET/POST | `/restriction-zones` | |
| PATCH/DELETE | `/restriction-zones/{id}` | |

**Driver unavailable / vehicle breakdown (LG-FR-32).** Both act on the driver's / vehicle's route of *today* in the
depot time zone, re-plan its remaining stops onto other live routes (never back onto the affected route) and return
a `ReoptEvent` (`pending_approval`; `no_change` when there is no live route, `failed` when nothing could be placed).
- `POST /drivers/{id}/unavailable`: `from` absent or ≤ now + 5 min → immediate: all remaining stops move and the
  shift becomes `unavailable`. `from` later today → the driver keeps the stops expected to finish before `from`,
  later ones are reassigned (a pickup moves together with its delivery) and the shift's `end_at` becomes `from`; if
  the route is already in progress, the moved parcels are handed over at the driver's last kept stop (the rescuing
  driver's transfer stop waits until then). `from` on another day → 422 on field `from`. The time is stored with the
  event.
- `POST /vehicles/{id}/breakdown`: `reason` and `occurred_at` are stored with the event; without `location` the
  vehicle's last GPS position is used. Side effect: the vehicle's `status` becomes `'maintenance'`.

---

## 3. Orders (LG-FR-04, 05)

```ts
type OrderStatus = 'pending'|'needs_geocode'|'assigned'|'out_for_delivery'|'delivered'|'failed'|'cancelled'|'returned';
type AddressType = 'house'|'apartment'|'mall'|'office'|'shop'|'warehouse'|'other';
type LocationSource = 'customer_pin'|'geocoded'|'driver_learned'|'manual';

interface OrderLocation {
  address: string;
  location: LatLng|null;
  location_source: LocationSource|null;
  geocode_confidence: number;            // 0..1; < 0.6 → order goes to needs_geocode
  address_type: AddressType;
  area_name: string|null;                // kelurahan / kecamatan, safe to show & send to Gemini
  contact_name: string|null; contact_phone: string|null;
  window_start: ISODateTime|null; window_end: ISODateTime|null;   // pickup window for P&D pickups
}

interface EtaInfo {
  eta: ISODateTime;                      // p50
  p10: ISODateTime; p90: ISODateTime;
  window_start: ISODateTime; window_end: ISODateTime;   // customer-facing rounded window
  updated_at: ISODateTime;
}

interface Order {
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

interface OrderCreate {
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

interface Notification {
  id: ID; order_id: ID; channel: 'whatsapp'|'sms'|'log';
  template: 'out_for_delivery'|'eta_changed'|'delivered'|'failed'|'custom';
  status: 'queued'|'sent'|'failed'|'skipped'; to_masked: string; body: string;
  error: string|null; created_at: ISODateTime; sent_at: ISODateTime|null;
}

interface PodRecord {
  id: ID; kind: 'photo'|'signature';
  url: string;                           // signed, relative ("/api/v1/files/..."): usable directly in <img>
  taken_at: ISODateTime; location: LatLng|null;
  quality: { ok: boolean; issues: string[];
             blur_score: number;         // sharpness for photos (higher = sharper); ink measure for signatures
             brightness: number; duplicate_of: ID|null };
}

interface OrderDetail extends Order {
  timeline: { at: ISODateTime; type: string; label: string; actor: string|null; data?: any }[];   // label localized
  pods: PodRecord[];
  notifications: Notification[];
  route: { id: ID; driver_name: string; vehicle_plate: string; sequence: number; stops_before: number }|null;
  failed_delivery_risk: number|null;     // LG-FR-45: probability customer is absent
  recipient_name: string|null; failure_reason: FailureReason|null; delivered_at: ISODateTime|null;
}

interface ImportResult {
  total_rows: number; valid_rows: number; created: number; updated: number; duplicates: number;
  errors: { row: number; column: string|null; message: string }[];
  preview: OrderCreate[];                // first 20 parsed rows
  dry_run: boolean;
}
```

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/orders` | `depot_id, date, status (comma list), service_type, q, at_risk=true, wave_id, page, page_size` | `Page<Order>` |
| POST | `/orders` | `OrderCreate` | `{ order: Order; created: boolean; reopt_event_id: ID|null }` (same ref + different payload → 409 `duplicate_order`) |
| POST | `/orders/bulk` | `{ orders: OrderCreate[] }` (≤ 5000) | `{ results: { index; external_ref; status: 'created'|'duplicate'|'error'; order_id?: ID; error?: string }[] }` |
| POST | `/orders/import/csv` | multipart `file`, `depot_id`, `dry_run` (`true` default) | `ImportResult` |
| GET | `/orders/import/template.csv` | – | CSV template |
| GET | `/orders/lookup?q=` | tracking code (any case; also the full tracking token), exact external ref (case-sensitive), or phone (any format). Names are not searched | `Order[]` (max 20) |
| GET | `/orders/{id}` | – | `OrderDetail` |
| PATCH | `/orders/{id}` | partial `OrderCreate` (not `external_ref`). `window_start` / `window_end` (also inside `pickup`) may be `null` to clear the window. `dropoff` and `pickup` are replaced as a whole object: omitted contact fields are cleared, a missing `address_type` becomes `house`, and a `dropoff` without `lat`/`lng` is geocoded again | `{ order: Order; reopt_event_id: ID|null }` |
| POST | `/orders/{id}/cancel` | `{ reason: string }` | `{ order: Order; reopt_event_id: ID|null }` (409 if delivered) |
| POST | `/orders/{id}/location` | `{ lat, lng, address_type? }` | `Order` (manual pin; clears `needs_geocode`) |
| POST | `/orders/{id}/reattempt` | `{ date?: LocalDate }` | `Order` (failed → pending) |
| POST | `/orders/{id}/notify` | `{ template: 'eta_changed'|'custom'; message?: string }` | `Notification` (a 2xx response may still carry `status: 'skipped'` or `'failed'`, e.g. no channel available) |
| GET | `/geocode/search?q=&depot_id=` | – | `{ candidates: { address; location: LatLng; confidence: number; source: string; area_name: string|null }[] }` |
| GET | `/geocode/review?depot_id=` | – | `Order[]` with status `needs_geocode` |

CSV columns (header row required, `;` or `,` separated, UTF-8): `external_ref, service_type, customer_name,
customer_phone, address, lat, lng, address_type, window_start, window_end, weight_kg, volume_m3, parcel_count,
cod_amount, handling_notes, pickup_address, pickup_lat, pickup_lng`. Times accept `YYYY-MM-DD HH:MM` (depot local) or ISO.

---

## 4. Waves, plans and routes (LG-FR-20..26)

```ts
type StopStatus = 'pending'|'en_route'|'arrived'|'completed'|'failed'|'cancelled'|'skipped';
type StopKind = 'delivery'|'pickup'|'depot_reload'|'transfer_pickup'|'break';
type RouteStatus = 'draft'|'published'|'in_progress'|'completed'|'cancelled';
type PlanStatus = 'queued'|'running'|'completed'|'failed'|'published'|'discarded';

interface Wave {
  id: ID; depot_id: ID; date: LocalDate; name: string;
  cutoff_at: ISODateTime; start_at: ISODateTime;
  status: 'open'|'planning'|'planned'|'published'|'closed';
  orders_count: number; plan_id: ID|null;
}

interface RouteStop {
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

interface Route {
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

interface UnassignedOrder {
  order_id: ID; external_ref: string; service_type: string;
  reason_code: 'capacity'|'time_window'|'skills'|'vehicle_type'|'shift'|'no_vehicle'|'geocode'|'restriction'|'penalty_tradeoff'|'unknown';
  reason: string;                         // localized
}

interface DockSlot { vehicle_id: ID; vehicle_plate: string; dock: number; load_start: ISODateTime; depart_at: ISODateTime }

interface PlanMetrics {
  total_distance_m: number; total_duration_s: number; total_cost: number;
  vehicles_used: number; vehicles_available: number;
  orders_planned: number; orders_unassigned: number;
  late_stops: number; on_time_rate_planned: number;      // 0..1
  km_per_delivery: number; stops_per_vehicle_avg: number;
  workload_stddev_stops: number; workload_stddev_hours: number;
  solver_time_s: number; objective: number; solver: string;
  dock_schedule: DockSlot[];
}

interface PlanParams {
  time_limit_s?: number;                  // default 30, min 3, max 300
  balance_workload?: boolean;             // LG-FR-24, default true
  max_stops_per_route?: number|null;      // 1..1000, null = no limit
  use_territories?: boolean;              // LG-FR-25, default false
  respect_restrictions?: boolean;         // LG-FR-26, default true
  consolidate_same_address?: boolean;     // default true
  include_breaks?: boolean;               // plan driver breaks (BreakRule), default true
  solver?: 'ortools'|'pyvrp';             // pyvrp = benchmark (LG stack)
}

interface Plan {
  id: ID; depot_id: ID; date: LocalDate; wave_id: ID|null; source: 'optimizer'|'manual';
  status: PlanStatus; job_id: ID|null; progress: number;
  params: PlanParams; metrics: PlanMetrics|null;
  routes: Route[]; unassigned: UnassignedOrder[];
  warnings: string[]; error: string|null;
  created_at: ISODateTime; created_by: string|null; published_at: ISODateTime|null;
}
```

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/waves?depot_id=&date=` | waves are auto-created from `depot.waves` templates | `Wave[]` |
| POST | `/waves` | `{ depot_id, date, name, cutoff_time, start_time }` | `Wave` |
| POST | `/plans` | `{ depot_id, date, wave_id?, order_ids?, driver_ids?, params?: PlanParams }` | `Plan` (status `queued`; poll `GET /plans/{id}` or WS `plan.updated`) |
| GET | `/plans?depot_id=&date=` | – | `Plan[]` (routes without stops) |
| GET | `/plans/{id}` | – | `Plan` (routes with stops) |
| POST | `/plans/{id}/publish` | – | `Plan` (routes → `published`, orders → `assigned`; 409 if another published plan overlaps same drivers) |
| POST | `/plans/{id}/discard` | – | `Plan` |
| POST | `/plans/{id}/reoptimize` | `{ route_ids?: ID[]; time_limit_s?: number }` | `Plan` (draft only; keeps locked stops/routes; queued) |
| POST | `/plans/import-manual` | multipart `file` (CSV `external_ref,driver_employee_code,sequence`), `depot_id`, `date`, `wave_id?` | `Plan` with `source: 'manual'` (shadow planning) |
| GET | `/plans/{id}/compare/{other_id}` | – | `{ a: PlanMetrics; b: PlanMetrics; delta: Record<string, number> }` — `a` = `{id}`, `b` = `{other_id}`, `delta` = b − a per numeric metric |
| GET | `/routes?depot_id=&date=&status=&driver_id=&include_stops=true` | – | `Route[]` |
| GET | `/routes/{id}` | – | `Route` |
| GET | `/routes/{id}/versions` | – | `{ version: number; created_at; reason: string; reopt_event_id: ID|null; stop_ids: ID[] }[]` |
| POST | `/routes/{id}/lock` | `{ locked: boolean }` | `Route` |
| POST | `/route-stops/{id}/lock` | `{ locked: boolean }` | `RouteStop` |
| POST | `/routes/move-stop` | `{ route_stop_id, to_route_id, to_position?: number|null, expected_versions?: Record<ID, number> }` | `{ routes: Route[]; warnings: string[] }` — `to_position` is 1-based among the target route's stops **excluding** the moved stop and cancelled stops; null = cheapest position. Also used to reorder within one route. A pickup and its delivery (P&D partners) move together. The moved stop is locked. `warnings` are localized |
| POST | `/routes/{id}/resequence` | `{ stop_ids: ID[]; reason_code?: string }` | `{ route: Route; warnings: string[] }` |
| POST | `/routes/reoptimize` | `{ depot_id, date, route_ids?: ID[] }` | `ReoptEvent` (live routes; dispatcher reviews diff). `date` must be today in the depot time zone (else 422 on `date`); locked routes (`Route.locked`) are never re-optimized, even when listed in `route_ids`; manual runs always need approval |

Moving or locking a stop in a frozen position returns 409 `stop_frozen`.

**Plan lifecycle.** `queued` → `running` → `completed` (a reviewable draft: only then can it be re-optimized
(`/plans/{id}/reoptimize`) or published) or `failed` (`error` set). Publishing makes the routes `published` and the
orders `assigned`; `discard` is allowed for completed, failed, queued and running plans (cancelling the job).
`Wave.plan_id` is set once a plan of the wave completes; a queued/running plan is found via `GET /plans`.
`Plan.warnings` (planner and manual import) are localized.

---

## 5. Dynamic re-optimization (LG-FR-30..35)

```ts
type ReoptTrigger = 'new_order'|'cancellation'|'order_update'|'driver_unavailable'|'vehicle_breakdown'
                  |'traffic_delay'|'road_blockage'|'driver_report'|'manual'|'at_risk_action';
type ReoptStatus = 'pending_approval'|'auto_applied'|'approved'|'rejected'|'expired'|'superseded'|'failed'|'no_change';

interface StopChange {
  route_stop_id: ID|null; order_id: ID|null; order_ref: string|null;
  change: 'added'|'removed'|'moved_route'|'resequenced';
  from_route_id: ID|null; to_route_id: ID|null;
  from_driver_name: string|null; to_driver_name: string|null;
  from_sequence: number|null; to_sequence: number|null;
  eta_before: ISODateTime|null; eta_after: ISODateTime|null;
}

interface ReoptEvent {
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
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/reopt-events?depot_id=&status=&date=` | – | `ReoptEvent[]` (newest first) |
| GET | `/reopt-events/{id}` | – | `ReoptEvent` |
| POST | `/reopt-events/{id}/approve` | `{ note?: string }` | `ReoptEvent` (409 `stale_proposal` if routes changed since → status `superseded`) |
| POST | `/reopt-events/{id}/reject` | `{ note?: string }` | `ReoptEvent` |

**Change control (LG-FR-33).** A change touching ≤ 3 stops is applied automatically (`auto_applied`); larger
changes, and every manual or disruption-triggered run, wait for approval (`pending_approval`). A driver's next stop
is frozen (`RouteStop.frozen`) within 10 minutes of its arrival or while in progress. Pending proposals expire after
15 minutes (`expired`). `explanation` is localized.

---

## 6. ETA, SLA risk, tracking (LG-FR-40..45)

```ts
interface SuggestedAction {
  action: 'swap_driver'|'move_earlier'|'notify_customer';
  label: string;                         // localized
  params: { to_route_id?: ID; to_position?: number; template?: string };
  expected_risk_after: number|null; cost_delta: number|null;
}

interface AtRiskItem {
  stop: RouteStop; route_id: ID; driver_id: ID; driver_name: string; vehicle_plate: string;
  risk: number;                          // probability 0..1 of missing the deadline
  reason_code: 'running_late'|'traffic'|'long_service_time'|'tight_window'|'many_stops_before'|'weather'|'driver_offline'|'break_due';
  reason: string;                        // localized main reason
  expected_delay_min: number;
  suggestions: SuggestedAction[];
}

interface PublicTracking {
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
```

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/at-risk?depot_id=&min_risk=0.3` | – | `AtRiskItem[]` sorted by risk desc, at most 50 items; `expected_delay_min` may be fractional |
| POST | `/route-stops/{id}/actions` | `{ action, to_route_id?, to_position?, template?: 'eta_changed'\|'custom', message? }` | `{ result: 'applied'\|'proposed'\|'no_change'\|'failed'\|'sent'; reopt_event: ReoptEvent\|null; notification: Notification\|null }` — `applied` = event `auto_applied`/`approved`; `proposed` = `pending_approval`; `no_change` / `failed` = other event statuses; `sent` = `notify_customer`. `template` (notify only) defaults to `custom` when `message` is given, else `eta_changed`; `custom` requires `message` (422 on `message`). `swap_driver` uses `to_route_id`, `move_earlier` uses `to_position` (as in the suggestion's `params`) |
| GET | `/eta/model` | – | `{ version: string; status: 'trained'|'fallback'; trained_at: ISODateTime|null; metrics: { mae_min: number; p10_p90_coverage: number; samples: number }; features: string[] }` |
| POST | `/eta/train` | `{ days?: number }` | `Job` (roles: admin, ops_manager) |
| GET | `/public/track/{token}` | no auth | `PublicTracking` (404 `not_found`, 410 `expired`) |
| GET | `/public/consent/driver?lang=id` | no auth | `{ version: string; title: string; body_markdown: string }` |

---

## 7. Driver app API (LG-FR-50..55) — role `driver` only

```ts
type DriverEventType = 'shift_start'|'shift_end'|'arrived'|'departed'|'picked_up'|'delivered'|'failed'
                     |'cod_collected'|'break_start'|'break_end'|'incident'|'stop_swap';
type FailureReason = 'customer_absent'|'address_not_found'|'refused'|'wrong_address'|'damaged'
                   |'unsafe_area'|'business_closed'|'cod_not_ready'|'other';

interface DriverMe {
  driver: Driver; user: User;
  shift: Shift|null;                     // today's shift (or the active one)
  vehicle: Vehicle|null;
  consent: { required_version: string; accepted_version: string|null; text_url: string };
  ping_interval_s: number;               // 15..30
  server_time: ISODateTime;
}

interface DriverStop extends RouteStop {
  customer_phone_masked: string|null;    // "+62 812-****-5678" (LG-FR-55)
  handling_notes: string|null;
  items: { name: string; qty: number }[];
  requires_pod: ('photo'|'signature'|'recipient_name')[];   // any one satisfies
  navigation: { google_maps_url: string; waze_url: string };
  can_contact: boolean;                  // true only while stop is active
}

interface DriverRoute {
  route: Omit<Route, 'stops'> & { stops: DriverStop[] };
  depot: { name: string; location: LatLng };
  changes: { version: number; at: ISODateTime; explanation: string|null; added: ID[]; removed: ID[] }[];  // newer than since_version
}

interface DriverEventIn {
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

interface DriverEventResult {
  client_event_id: string;
  status: 'accepted'|'duplicate'|'rejected'|'conflict';
  // accepted  → processed
  // duplicate → already processed earlier (treat as success, remove from queue)
  // rejected  → invalid, will never succeed (show message, remove from queue)
  // conflict  → stored but flagged (e.g. stop reassigned/cancelled while offline); refresh the route
  code: string|null; message: string|null;
}

interface PingIn {
  ts: ISODateTime; lat: number; lng: number;
  speed_mps?: number; heading?: number; accuracy_m?: number; battery_pct?: number;
}
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/driver/me` | – | `DriverMe` |
| GET | `/driver/route?date=&since_version=` | – | `DriverRoute` (404 `no_route` when nothing planned) |
| POST | `/driver/events` | `{ events: DriverEventIn[] }` (≤ 200, any order; server sorts by `occurred_at`) | `{ results: DriverEventResult[]; route_version: number|null }` — `departed` on a `depot_reload` stop completes it |
| POST | `/driver/pings` | `{ pings: PingIn[] }` (≤ 500) | `{ accepted: number; rejected: number; reason: string|null }` — `reason` only when the whole batch was refused: `off_duty` (no active shift / outside the on-duty period: stop sending until the next accepted `shift_start`), `too_old` (> 24 h), `future_timestamp`, `invalid_location`, `low_accuracy` (> 500 m) |
| POST | `/driver/pod` | multipart: `client_pod_id`, `stop_id`, `kind` (`photo`/`signature`), `taken_at`, `lat?`, `lng?`, `file` (jpeg/png ≤ 8 MB) | `{ pod_id: ID; client_pod_id: string; duplicate: boolean; quality: { ok: boolean; issues: ('blurry'|'too_dark'|'too_bright'|'low_resolution'|'duplicate_photo'|'blank_signature'|'location_mismatch')[]; blur_score: number; brightness: number } }` |
| POST | `/driver/stops/{stop_id}/contact` | `{ channel: 'call'|'whatsapp' }` | `{ uri: string; expires_at: ISODateTime }` (`tel:+62…` or `https://wa.me/62…`; 403 `contact_not_allowed` when stop not active) |
| GET | `/driver/notifications?since=` | – | `{ items: { id: ID; kind: 'route_changed'|'stop_added'|'stop_removed'|'message'; title: string; body: string; created_at: ISODateTime; route_version: number|null }[] }` |

Rules the server enforces: `delivered` needs at least one of photo POD, signature POD or `recipient_name`;
a stop with `cod_amount > 0` needs a `cod_collected` event (mismatched amount → accepted + alert); `failed` needs
`reason`. Events for another driver's stop → `rejected`. Pings are only stored for on-duty shifts (UU PDP).

---

## 8. Control tower (LG-FR-60..63)

```ts
type VehicleLiveStatus = 'idle'|'en_route'|'at_stop'|'on_break'|'offline'|'off_duty';

interface VehicleLive {
  vehicle_id: ID; plate_number: string; vehicle_type: VehicleType;
  driver_id: ID|null; driver_name: string|null; route_id: ID|null; route_color: string|null;
  status: VehicleLiveStatus;
  location: LatLng|null; heading: number|null; speed_kmh: number|null; battery_pct: number|null;
  last_ping_at: ISODateTime|null;
  next_stop_id: ID|null; next_stop_eta: ISODateTime|null;
  stops_done: number; stops_total: number; load_utilization: number;
}

interface Kpis {
  date: LocalDate; depot_id: ID;
  vehicles_active: number; vehicles_total: number;
  deliveries_total: number; deliveries_done: number; deliveries_remaining: number; deliveries_failed: number;
  late: number; at_risk: number; on_time_rate: number|null;
  capacity_used_pct: number;             // 0..100: avg max-dimension utilization of active routes
  driver_workload: { driver_id: ID; driver_name: string; stops_total: number; stops_done: number;
                     hours_planned: number; hours_elapsed: number; utilization: number }[];
  updated_at: ISODateTime;
}

type AlertType = 'idle'|'off_route'|'vehicle_offline'|'at_risk'|'late'|'geocode_review'|'driver_report'
               |'pod_quality'|'cod_mismatch'|'unassigned_urgent'|'reopt_pending'
               // network alerts (depot_id null, site_id set; §10b)
               |'stockout_risk'|'stock_data_stale'|'replen_request'|'replen_escalated';
interface Alert {
  id: ID; depot_id: ID|null; site_id: ID|null; type: AlertType; severity: 'info'|'warning'|'critical';
  status: 'open'|'acknowledged'|'resolved';
  entity_type: 'vehicle'|'driver'|'route'|'route_stop'|'order'|'reopt_event'|'site';
  entity_id: ID; title: string; message: string; data: Record<string, any>;
  created_at: ISODateTime; updated_at: ISODateTime;
  acknowledged_by: string|null; resolved_at: ISODateTime|null;
}
```

| Method | Path | Response |
| --- | --- | --- |
| GET | `/monitor/vehicles?depot_id=` | `VehicleLive[]` |
| GET | `/monitor/kpis?depot_id=&date=` | `Kpis` |
| GET | `/alerts?depot_id=&status=&type=&page=&page_size=` | `Page<Alert>` — a `depot_id` filter (always used by the control tower) excludes network alerts; network alerts are listed by `GET /network/alerts` |
| POST | `/alerts/{id}/ack` | `Alert` |
| POST | `/alerts/{id}/resolve` | `Alert` |
| POST | `/ask-ops` | body `{ question: string; depot_id?: ID; history?: { role: 'user'|'assistant'; content: string }[] }` → `{ answer: string; source: 'gemini'|'fallback'; tool_calls: { name: string; args: any; result: any }[] }` |

### WebSocket `GET /api/v1/ws?token=<access_token>&depot_id=<id>`

Server → client frames: `{ "type": string, "depot_id": ID, "ts": ISODateTime, "data": any }`

| type | data |
| --- | --- |
| `hello` | `{ user_id, depot_id }` |
| `vehicle.updated` | `VehicleLive` (throttled ≤ 1 per vehicle per 2 s) |
| `stop.updated` | `RouteStop` |
| `route.updated` | `{ route_id: ID; version: number; status: RouteStatus }` → refetch route |
| `plan.updated` | `{ plan_id: ID; status: PlanStatus; progress: number }` |
| `alert.created` / `alert.updated` | `Alert` |
| `reopt.created` / `reopt.updated` | `ReoptEvent` |
| `kpi.updated` | `Kpis` |
| `order.updated` | `{ order_id: ID; status: OrderStatus }` |
| `qc.updated` | `{ site_id: ID }` → refetch quick-commerce board |
| `stockout_risk.updated` | `{ sites; series; critical; warning; opened; resolved; stale_sites; requests }` → refetch the risk queue |
| `replenishment_request.created` / `.updated` | `{ ids: ID[]; count }` / `{ id; status }` → refetch requests |
| `purchase_order.updated` | `{ id?: ID; status?: string; suggested?: number }` → refetch purchase orders |
| `pong` | `{}` |

Client → server: `{ "type": "ping" }` (every 25 s), `{ "type": "subscribe", "depot_id": ID }` (switch depot; the
server answers with a new `hello`).
On reconnect, clients refetch snapshots (vehicles, routes, KPIs, alerts).

Authentication / authorization failures are reported after the handshake: the server accepts the socket and closes
it with `4401` (token missing, invalid or expired: refresh the token, then reconnect) or `4403` (role not allowed or
depot out of scope: do not retry with the same depot).

---

## 9. Analytics (LG-FR-70..73)

```ts
interface MetricsSummary {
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

interface DriverMetrics {
  driver_id: ID|null; driver_name: string;   // anonymized ("Driver 1") for roles without individual view
  shifts: number; deliveries: number; failed: number; late: number; on_time_rate: number|null;
  km: number; avg_stops_per_shift: number; utilization: number|null;
}

interface RouteMetrics {
  route_id: ID; date: LocalDate; driver_name: string; vehicle_plate: string;
  planned_km: number; actual_km: number|null; efficiency: number|null;   // planned / actual km
  stops: number; delivered: number; failed: number; late: number;
  planned_duration_min: number; actual_duration_min: number|null;
}

interface ReplayData {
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

interface WeeklyReport {
  depot_id: ID; week_start: LocalDate; narrative: string; source: 'gemini'|'template';
  highlights: string[]; metrics: MetricsSummary; previous: MetricsSummary|null; generated_at: ISODateTime;
}

interface WhatIfScenario {
  add_drivers?: number; add_vehicle_type?: VehicleType;
  cutoff_shift_min?: number;             // move service-type cut-offs by N minutes (+ later / − earlier)
  move_depot_to?: LatLng|null; add_depot_at?: LatLng|null;
}
interface WhatIfResult {
  date: LocalDate; scenario: WhatIfScenario;
  baseline: PlanMetrics; result: PlanMetrics;
  delta: { cost: number; distance_km: number; late_stops: number; unassigned: number; vehicles_used: number };
  notes: string[];                       // localized
}
```

| Method | Path | Response |
| --- | --- | --- |
| GET | `/analytics/summary?depot_id=&from=&to=` | `MetricsSummary` |
| GET | `/analytics/drivers?depot_id=&from=&to=` | `DriverMetrics[]` |
| GET | `/analytics/routes?depot_id=&from=&to=` | `RouteMetrics[]` (`driver_name` anonymized as "Driver N" for roles without individual view, like `/analytics/drivers`) |
| GET | `/analytics/routes/{id}/replay` | `ReplayData` |
| GET | `/analytics/eta-accuracy?depot_id=&from=&to=` | `{ mae_min_60: number|null; samples: number; within_10_min_pct: number|null; by_hour: { hour: number; mae_min: number; samples: number }[] }` — `within_10_min_pct` is a 0..1 ratio; `by_hour[].hour` is the depot-local hour the ETA was issued |
| POST | `/analytics/weekly-report` | body `{ depot_id, week_start }` → `WeeklyReport` (`week_start` is normalized to the Monday of its week) |
| POST | `/analytics/what-if` | body `{ depot_id, date, scenario: WhatIfScenario }` → `Job` (result: `WhatIfResult`). Roles: admin, ops_manager, dispatcher |
| GET | `/jobs/{id}` | `Job` |

---

## 10. Network module (LG-FR-80..114)

```ts
type SiteKind = 'supplier'|'dc'|'cross_dock'|'central_warehouse'|'dark_store'|'store';

interface Site {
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
  contacts: { name: string; role: 'pic'|'manager'; phone: string|null; email: string|null }[];  // §10b messages
  is_active: boolean; created_at: ISODateTime; updated_at: ISODateTime;
}

interface Sku {
  id: ID; code: string; name: string; category: string; temp_zone: TempZone;
  unit_weight_kg: number; unit_volume_m3: number; case_pack: number;
  price: number; unit_cost: number; is_active: boolean; substitutes: string[];   // sku codes in preference order
  shelf_life_days: number|null;          // perishables: order quantities never exceed what sells in 80 % of it
  allocation_controlled: boolean;        // e.g. regulated-price items: emergency requests always need a human
  abc_class: 'A'|'B'|'C'|null;           // manual override of the computed class (28-day sales value)
}

interface InventoryLevel {
  site_id: ID; site_code: string; sku_id: ID; sku_code: string; sku_name: string;
  on_hand: number; in_transit: number; reserved: number; available: number;
  shelf_capacity: number|null; days_of_cover: number|null;
  updated_at: ISODateTime; age_s: number; stale: boolean;   // stale: dark store > 5 min, others > 26 h
}

interface ServiceAreaCell { h3: string; primary_site_id: ID; backup_site_id: ID|null; demand_weight: number|null }
interface StoreAssignment { store_id: ID; store_code: string; temp_zone: TempZone; dc_id: ID; dc_code: string; locked: boolean; effective_from: LocalDate }
interface DeliverySchedule { store_id: ID; store_code: string; weekdays: Weekday[]; frequency: number; locked: boolean }
interface FleetLoan {
  id: ID; vehicle_id: ID; vehicle_plate: string; from_site_id: ID; to_site_id: ID;
  start_date: LocalDate; end_date: LocalDate; status: 'requested'|'approved'|'rejected'|'returned';
  reason: string|null; requested_by: string|null; decided_by: string|null; created_at: ISODateTime;
}

interface ReplenishmentPlan {
  id: ID; kind: 'store_replenishment'|'dark_store_restock'|'emergency';   // emergency: routed emergency requests (§10b)
  plan_date: LocalDate; delivery_date: LocalDate;
  status: 'queued'|'running'|'completed'|'failed'|'approved';
  source_site_ids: ID[]; job_id: ID|null; progress: number;
  params: { cover_days: number; service_level: number; include_routing: boolean;
            time_limit_s: number;                // solver budget per routing sector (<= 250 stops), shared by its trip waves
            include_backhaul?: boolean;          // collect crates / returns on the way back (LG-FR-96), default false
            ignore_delivery_days?: boolean;      // deliver to every store, not only those scheduled that weekday
            sourcing_level?: 0|1|2 };            // overrides the policy: 0 home DC + rationing, 1 min-cost flow, 2 MILP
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

interface ReplenishmentLine {
  destination_id: ID; destination_code: string; sku_id: ID; sku_code: string; temp_zone: TempZone;
  source_id: ID|null; source_code: string|null;   // shipping site (home DC unless re-sourced, UC-04)
  forecast: number; safety_stock: number; on_hand: number; in_transit: number;
  raw_qty: number; cases: number; qty: number; capped_by_shelf: boolean; note: string|null;
}

interface TruckTrip {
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

type QcOrderStatus = 'received'|'allocated'|'picking'|'ready'|'assigned'|'picked_up'|'delivered'|'cancelled'|'rejected';
interface QcOrder {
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

interface QcBatch {
  id: ID; site_id: ID; rider_id: ID; rider_name: string; order_ids: ID[];
  sequence: ID[]; created_at: ISODateTime; departed_at: ISODateTime|null;
  est_return_at: ISODateTime|null; total_distance_m: number;
}

interface DarkStoreStatus {
  site: Site; picker_queue: number; active_pickers: number;
  riders_idle: number; riders_busy: number; orders_open: number; orders_today: number;
  on_time_rate_today: number|null; inventory_stale: boolean;
  shrink_factor: number;                 // 1 = full area; <1 = shrunk by peak/rain (LG-FR-103)
  serviceable_radius_km: number;         // current radius, already multiplied by shrink_factor
}

interface RiderStatus {
  driver_id: ID; name: string; site_id: ID|null;
  status: 'idle'|'assigned'|'delivering'|'returning'|'offline';
  location: LatLng|null; batch_id: ID|null; order_ids: ID[]; orders_today: number; online_since: ISODateTime|null;
}

interface TransferSuggestion {
  id: ID; from_site_id: ID; from_site_code: string; to_site_id: ID; to_site_code: string;
  sku_id: ID; sku_code: string; qty: number;
  transfer_cost: number; expected_lost_sales: number; saving: number;
  status: 'suggested'|'approved'|'rejected'|'done'; created_at: ISODateTime;
  trigger: 'manual'|'auto';              // auto: fallback of an emergency request (UC-05)
  request_id: ID|null;
  details: { kind?: 'merchant'|'dc'; km?: number; minutes?: number; short_before?: number; short_after?: number;
             p_stockout?: number; trucks?: number; horizon_days?: number };
}

interface ScenarioResult {
  total_cost: number; transport_cost: number; fixed_cost: number;
  demand_within_minutes_pct: number;     // 0..100: share of demand reachable within reach_minutes
  service_level: number;                 // 0..1: share of demand served within capacity
  avg_minutes: number;
  sites: { site_id: ID|null; name: string; location: LatLng; open: boolean; assigned_demand: number; utilization: number|null }[];
}
interface NetworkScenario {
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
```

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET/POST | `/network/sites?kind=&region=&q=` | | `Site[]` / `Site` |
| GET/PATCH/DELETE | `/network/sites/{id}` | | |
| GET/POST | `/network/skus?q=&category=` | | `Sku[]` / `Sku` |
| PATCH/DELETE | `/network/skus/{id}` | | |
| GET | `/network/inventory?site_id=&sku_id=&stale=&below_cover_days=&page=` | | `Page<InventoryLevel>` |
| POST | `/network/inventory` | `{ source: 'wms'|'erp'|'manual'; snapshot_at: ISODateTime; rows: { site_code; sku_code; on_hand; in_transit?; shelf_capacity? }[] }` | `{ upserted: number; ignored_older: number; unknown_sites: string[]; unknown_skus: string[] }` |
| GET | `/network/inventory/freshness` | | `{ site_id; site_code; kind; last_update: ISODateTime|null; age_s: number|null; stale: boolean }[]` |
| POST | `/network/sales` | `{ rows: { site_code; sku_code; date: LocalDate; qty; promo?: boolean; stockout?: boolean }[] }` | `{ upserted: number; errors: string[] }` |
| GET/POST | `/network/promotions` | `{ sku_code, site_code?, region?, start: LocalDate, end: LocalDate, uplift: number }` | GET → `{ id: ID; sku_code: string; site_code: string\|null; region: string\|null; start: LocalDate; end: LocalDate; uplift: number }[]` (newest start first); POST → the created promotion |
| GET/PUT | `/network/calendar?year=` | `{ date: LocalDate; kind: string; name: string }[]` | GET → `{ date; kind; name; source: 'builtin'|'custom' }[]`. Kinds: anchors `idul_fitri`, `ramadan_start`, `idul_adha`, `imlek` (a row corrects that year's lunar date); periods `payday`, `school_holiday`, `public_holiday`, `cuti_bersama`; operational `truck_ban`, `dc_closed` (no demand weight); any other lowercase key is a planner event (e.g. `promo_1212`). PUT upserts rows by (date, kind) |
| GET | `/network/service-areas?site_id=` | | `ServiceAreaCell[]` |
| PUT | `/network/service-areas` | `{ cells: ServiceAreaCell[] }` | `{ updated: number }` — each cell is stored per layer = (h3, kind of its primary site; kinds other than dark_store / store / dc count as dark_store); `demand_weight: null` keeps the stored weight |
| DELETE | `/network/service-areas/{h3}` | | 204. removes the hexagon from every layer |
| POST | `/network/service-areas/auto` | `{ site_kind: 'dark_store'|'store'|'dc'; resolution?: number; max_minutes?: number }` | `{ cells: number }` — creates or overwrites reachable cells of that layer, never deletes others |
| GET | `/network/assignments` | | `StoreAssignment[]` |
| POST | `/network/assignments/optimize` | `{ temp_zone?: TempZone }` | `Job` (result `{ changes: { store_id; store_code; temp_zone; from_dc_id; to_dc_id }[]; cost_before; cost_after; dc_load: { dc_id; dc_code; load; capacity }[] }`) — DC `load` / `capacity` in cases per week; `from_dc_id` / `capacity` may be null |
| POST | `/network/assignments/apply` | `{ job_id }` | `{ applied: number }` |
| GET | `/network/delivery-days?dc_id=` | | `DeliverySchedule[]` |
| POST | `/network/delivery-days/optimize` | `{ dc_id? }` | `Job` (result `{ schedules: DeliverySchedule[]; daily_load_before: { weekday; cases }[]; daily_load_after: { weekday; cases }[] }`) — daily loads in cases per weekday |
| POST | `/network/delivery-days/apply` | `{ job_id }` | `{ applied: number }` |
| POST | `/network/forecasts` | `{ site_ids?: ID[]; sku_ids?: ID[]; start: LocalDate; horizon_days: number }` | `Job` (result `{ forecast_id }`) |
| GET | `/network/forecasts?limit=20` | `limit` 1–100 | `{ id: ID; created_at: ISODateTime; model: string; start: LocalDate\|null; horizon_days: number\|null; sites: number\|null; skus: number\|null; metrics: { wape: number\|null; bias: number\|null } }[]` newest first (`sites` / `skus` = counts) |
| GET | `/network/forecasts/{id}?site_id=&sku_id=` | | `{ id; created_at; model: string; metrics: { wape: number|null; bias: number|null }; history: { date; qty }[]; series: { site_id; sku_id; date; qty; lo; hi }[] }` — `history` is returned only when both `site_id` and `sku_id` are given; `wape` / `bias` come from a 7-day holdout |
| POST | `/network/replenishment/plans` | `{ kind, plan_date, delivery_date, source_site_ids?: ID[], destination_site_ids?: ID[], params? }` | `ReplenishmentPlan` — without `destination_site_ids` only stores whose `DeliverySchedule.weekdays` include the delivery date's weekday are served (stores without a schedule always qualify; set `params.ignore_delivery_days` to serve all); explicit destination lists are always served |
| GET | `/network/replenishment/plans?kind=&date=` | | `ReplenishmentPlan[]` |
| GET | `/network/replenishment/plans/{id}` | | `ReplenishmentPlan & { trips: TruckTrip[]; unserved: { site_id; site_code; reason }[] }` — `unserved[].reason` is a code: `time_window`\|`shift`\|`capacity`\|`skills`\|`vehicle_type`\|`restriction`\|`no_vehicle`\|`penalty_tradeoff`\|`unknown` |
| GET | `/network/replenishment/plans/{id}/lines?destination_id=&sku_id=&page=` | | `Page<ReplenishmentLine>` — includes lines with `qty: 0` (so `total` can exceed `metrics.lines`) |
| POST | `/network/replenishment/plans/{id}/approve` | | `ReplenishmentPlan` — completed plans only; books the quantities as in transit at the destinations |
| POST | `/network/replenishment/plans/{id}/explain` | | `{ explanation: string; source: 'gemini'|'template' }` (LG-FR-114) — 409 until the plan is completed or approved |
| POST | `/network/qc/promise` | `{ location: LatLng; items?: { sku_code; qty }[] }` | `{ serviceable: boolean; dark_store_id: ID|null; dark_store_code: string|null; eta_minutes: number|null; eta_range: [number, number]|null; promise_minutes: number|null; shrink_factor: number; reason: string|null }` — `reason` is a code, see quick-commerce rules |
| POST | `/network/qc/orders` | `{ external_ref; location: LatLng; items: { sku_code; qty }[]; missing_item_policy?: 'substitute'|'split'|'reject' }` | `QcOrder` (≤ 2 s) |
| GET | `/network/qc/orders?site_id=&status=&page=` | | `Page<QcOrder>` |
| POST | `/network/qc/orders/{id}/status` | `{ status: 'picking'|'ready'|'picked_up'|'delivered'|'cancelled'; reason?: string }` | `QcOrder` — allowed transitions: see quick-commerce rules |
| GET | `/network/qc/dark-stores` | | `DarkStoreStatus[]` |
| GET | `/network/qc/riders?site_id=` | | `RiderStatus[]` |
| POST | `/network/qc/riders/{driver_id}/status` | `{ status: 'idle'|'offline'; site_id?: ID; location?: LatLng }` | `RiderStatus` — 409 for a rider with an active batch |
| GET | `/network/qc/batches?site_id=` | | `QcBatch[]` |
| POST | `/network/qc/dispatch/run` | `{ site_id? }` | `{ batches: QcBatch[] }` (also runs automatically every 10 s) |
| GET/PUT | `/network/qc/conditions` | `{ raining: boolean; rain_mm_h?: number; peak_override?: number|null }` | same shape + `{ updated_at }` — the area also shrinks when `rain_mm_h > 2.5`, even with `raining: false` |
| POST | `/network/rebalancing/riders` | `{ horizon_min?: number }` | `{ moves: { driver_id; name; from_site_id; to_site_id; distance_km; reason }[]; forecast: { site_id; site_code; expected_orders; riders_now; riders_needed }[] }` — `moves[]` also carry `reason_code: 'rider_shortage'` (`reason` is localized); `from_site_id` may be null |
| POST | `/network/rebalancing/riders/apply` | `{ moves: { driver_id; to_site_id }[] }` | `{ applied: number }` |
| POST | `/network/transfers/suggest` | `{ sku_ids?: ID[]; site_ids?: ID[]; include_dc?: boolean }` | `TransferSuggestion[]` — replaces the earlier undecided manual suggestions. Receivers are merchants with an open stock-out risk; donors are merchants of the same kind with stock beyond their own window demand + safety, within `transfer_max_minutes` road time; the transfer must cost less than the lost margin it prevents (Normal loss function). `include_dc` (default true, ignored with `site_ids`) adds DC ↔ DC moves |
| GET | `/network/transfers?status=` | | `TransferSuggestion[]` |
| POST | `/network/transfers/{id}/approve` · `/reject` | | `TransferSuggestion` |
| GET/POST | `/network/scenarios` | create body: `{ name, site_kind, params }` | `NetworkScenario[]` / `NetworkScenario` (queued) |
| GET | `/network/scenarios/{id}` | | `NetworkScenario` |
| POST | `/network/scenarios/{id}/explain` | | `{ explanation; source }` — also stored as `NetworkScenario.explanation` / `explanation_source` |
| GET | `/network/coverage?site_ids=&minutes=10,20,30` | | `{ source: 'valhalla'|'approx'; sites: { site_id; site_code; isochrones: { minutes: number; geometry: { type: 'MultiPolygon'; coordinates: number[][][][] } }[] }[]; demand: { h3: string; weight: number }[] }` — only dark stores have isochrones |
| GET | `/network/dashboard?region=&from=&to=` | | `{ kpis: { cost_per_case: number|null; truck_fill: number|null; on_shelf_availability: number|null; promise_hit_rate: number|null; stockout_cancellations: number; orders_per_rider_hour: number|null }; by_site: { site_id; site_code; site_name; kind; region; cost_per_case: number|null; truck_fill: number|null; on_shelf_availability: number|null; promise_hit_rate: number|null }[]; by_region: { region; cost_per_case: number|null; truck_fill: number|null; on_shelf_availability: number|null; promise_hit_rate: number|null }[]; series: { date: LocalDate; cost_per_case: number|null; truck_fill: number|null; on_shelf_availability: number|null; promise_hit_rate: number|null }[] }` |
| GET/POST | `/network/fleet-loans` | create body `{ vehicle_id, to_site_id, start_date, end_date, reason? }` | `FleetLoan[]` / `FleetLoan` — request roles: admin, ops_manager, fleet_admin; the vehicle needs a `home_site_id` (422) and `to_site_id` must differ from it |
| POST | `/network/fleet-loans/{id}/approve` · `/reject` · `/return` | | `FleetLoan` — approve / reject: admin, ops_manager; return: admin, ops_manager, fleet_admin |

**Quick-commerce rules (LG-FR-100..105).** Reason codes in `allocation.candidates[].reason`, `QcPromise.reason` and
`QcOrder.reject_reason`: `outside_service_area`, `area_reduced`, `no_rider`, `out_of_stock`, `over_capacity`
(`cancel_reason` is free text). Status changes via `POST /network/qc/orders/{id}/status`: `allocated → picking →
ready → picked_up → delivered` and `assigned → picked_up`; `cancelled` is allowed before pick-up (`received`,
`allocated`, `picking`, `ready`, `assigned`), later → 409. A split parent (`allocation.split` and no
`parent_order_id`) can only be cancelled. `peak_override` caps the radius factor (0.2–1.0).

**Units.** Store-to-DC assignment loads and capacities are cases per week; delivery-day loads are cases per weekday;
procurement quantities (`qty`, `on_hand`, `mu_t`, PO lines) are units, `cases` are units ÷ `case_pack`;
scenario `open_sites[].capacity` uses the same demand unit as `ScenarioResult.sites[].assigned_demand`;
`fixed_cost_per_day` is integer IDR per day.

---

## 10b. Procurement & stock-out prevention (docs/PROCUREMENT_USE_CASES.md)

Weighted demand (UC-01), stock-out risk per merchant × SKU (UC-02), emergency requests to the warehouse (UC-03),
warehouse selection (UC-04), transfers (UC-05), peak-season pre-build (UC-06) and purchase orders (UC-07).
Roles: read = network readers; every write = admin, ops_manager.

```ts
interface ProcurementPolicy {           // GET returns every key (defaults merged); PUT takes any subset, null resets a key
  risk_interval_minutes: number;        // monitor cadence (also runs after each store / dark-store stock snapshot)
  risk_thresholds: Record<'A'|'B'|'C', { critical: number; warning: number }>;   // P(stock-out) per ABC class
  critical_on_expected_stockout: boolean; hysteresis: number; abc_split: [number, number];
  trading_hours: { store: [LocalTime, LocalTime]; dark_store: [LocalTime, LocalTime] };
  regular_arrival_time: LocalTime; auto_request: boolean; service_level: number;
  emergency_lead_hours: { store: number; dark_store: number }; needed_by_buffer_hours: number;
  loading_minutes: number; auto_approve_max_value: number;   // IDR per request
  batch_cutoff_minutes: number; ack_escalation_minutes: number; notify_channels: ('whatsapp'|'email')[];
  sourcing_level: 0|1|2; single_source: boolean; cost_per_case_km: number; drop_cost: number;
  deviation_penalty_per_case: number; dc_safety_days: number; sourcing_time_limit_s: number;
  transfer_max_minutes: { store: number; dark_store: number; dc: number; central_warehouse: number };
  transfer_fixed_cost: number; transfer_cost_per_km: number;
  truck_ban_capacity_factor: number; prebuild_holding_cost_per_case_day: number; backroom_factor: number;
  po_service_level: number; po_review_days: number; order_cost: number; holding_cost_rate: number;
  eoq_min_lot: boolean; shelf_life_sell_fraction: number;
}

interface WeightPart { factor: 'dow'|'month'|'event'|'payday'; key: string; weight: number; source: 'learned'|'default'|'override' }
interface SeasonalityRow {
  id: ID; category: string; region: string;            // '*' = all
  factor: 'dow'|'month'|'event'|'payday';
  key: string;                                          // 'sat' | '12' | 'lebaran:-3' (offset from the anchor) | 'payday'
  weight: number;                                       // effective: override ?? learned ?? prior
  prior: number; raw: number|null; learned: number|null; override: number|null;
  n_obs: number;                                        // independent occurrences (weeks, years, events)
  source: 'learned'|'default'|'override'; updated_at: ISODateTime; updated_by: string|null;
}

interface StockoutRisk {
  id: ID; site_id: ID; site_code: string; site_name: string; site_kind: SiteKind; region: string|null;
  sku_id: ID; sku_code: string; sku_name: string; category: string|null;
  status: 'open'|'resolved'; severity: 'critical'|'warning'|'ok'; abc_class: 'A'|'B'|'C';
  p_stockout: number; peak_p: number;                  // 0..1, before the next regular delivery
  available: number; on_hand: number; inbound: number; // A = on hand − reserved + inbound arriving before it
  mu_t: number; sigma_t: number; window_days: number;  // demand over the window (partial days by trading hours)
  next_delivery_at: ISODateTime|null; stockout_date: LocalDate|null; stockout_at: ISODateTime|null;
  expected_short: number; lost_value: number;          // units; IDR (expected shortage × margin)
  method: 'normal'|'poisson'|'negbin'; stale: boolean; // stale stock data: never ordered automatically
  request_id: ID|null; no_request_reason: 'regular_first'|'no_need'|'shelf'|'shelf_life'|null;
  explanation: string;                                 // e.g. "Sabtu ×1,30, Desember ×1,15, pra-Natal ×1,20"
  demand_source: 'forecast'|'seasonal'|'mixed';
  days: { date: LocalDate; share: number; mu: number; mu_day: number; sigma_day: number; remaining: number;
          weights: WeightPart[] }[];
  opened_at: ISODateTime; first_critical_at: ISODateTime|null; computed_at: ISODateTime; resolved_at: ISODateTime|null;
}

type RequestStatus = 'requested'|'pending_approval'|'approved'|'dispatched'|'delivered'|'rejected'|'cancelled'|'unfulfillable';
interface ReplenishmentRequest {
  id: ID; site_id: ID; site_code: string; site_name: string; sku_id: ID; sku_code: string; sku_name: string;
  source_site_id: ID|null; source_code: string|null; source_name: string|null;
  qty: number; cases: number; case_pack: number; value: number;     // units, cases, IDR at unit cost
  urgency: 'critical'|'warning'|'manual'; status: RequestStatus;
  needed_by: ISODateTime|null; eta: ISODateTime|null; late: boolean; auto_approved: boolean;
  reason: string|null;                                  // rejection / cancellation reason
  message: string;                                      // localized summary (also sent to the DC PIC)
  sourcing_reason: string;                              // localized: why this source (UC-04)
  sourcing: { reason: { code: 'home'|'nearest'|'nearest_short'|'consolidated'|'late'|'transfer'|'unmet'; km?: number;
                        nearest_id?: ID; competitor_id?: ID; extra_cost?: number }; late: boolean };
  breakdown: { qty; cases; case_pack; raw_qty; available; available_at_eta; mu_pre; mu_t; sigma_t; z; capped;
               p_window; p_after; p_stockout; on_hand; inbound; stockout_at; next_delivery_at; days;
               substitutes?: { sku_id; sku_code; sku_name; available }[]; partial?: boolean; note?: string };
  risk_id: ID|null; plan_id: ID|null; transfer_id: ID|null; created_by: string; created_at: ISODateTime;
  acknowledged_at: ISODateTime|null; acknowledged_by: string|null; decided_at: ISODateTime|null; decided_by: string|null;
  escalated_at: ISODateTime|null; dispatched_at: ISODateTime|null; delivered_at: ISODateTime|null;
}

interface SourcingResult {             // POST /network/sourcing/optimize (dry run, nothing changes)
  demands: number; cases: number; truncated: boolean; recommended: 'greedy'|'level1'|'level2'|null;
  models: Record<'greedy'|'level1'|'level2', {
    totals: { transport_cost; drops; drop_cost; total_cost; unmet_cases; unmet_cost; served_cases;
              saving_vs_greedy; saving_vs_greedy_pct };
    info: { model: string; status?: string; objective?: number };
    allocations: { site_id; site_code; sku_id; sku_code; source_id: ID|null; source_code: string|null; cases;
                   cost; reason_code; reason }[] }>;
}

interface PrebuildPlan {
  id: ID; dc_id: ID; dc_code: string; name: string; event: string|null; start: LocalDate; end: LocalDate;
  status: 'queued'|'running'|'completed'|'failed'|'active'|'archived'; error: string|null; job_id: ID|null;
  result: { stores: number; sku_count: number; throughput_cases_per_day: number|null; room_cases: number;
            total_pull_forward_cases: number; peak_extra_cases: number; short_cases: number;
            days: { date; demand_cases; perishable_cases; capacity_cases; ship_cases; pull_forward_cases;
                    extra_stock_cases; short_cases; flag: 'dc_closed'|'truck_ban'|null }[];
            store_allocations: { store_id; store_code; by_date: Record<LocalDate, number>; total_cases }[];
            skus: { sku_id; sku_code; extra_cases; extra_units; needed_by: LocalDate }[] }|null;   // null in lists
  created_by: string|null; created_at: ISODateTime; applied_at: ISODateTime|null; applied_by: string|null;
}

interface SupplierSku {
  id: ID; supplier_id: ID; supplier_code: string; supplier_name: string; sku_id: ID; sku_code: string; sku_name: string;
  lead_time_days: number; lead_time_sd: number; lead_time_samples: number;   // learned from receipts
  moq: number; pack: number|null; effective_pack: number; price: number|null; effective_price: number;
  order_weekdays: Weekday[]; dc_ids: ID[]; is_primary: boolean; is_active: boolean; updated_at: ISODateTime;
}

type PoStatus = 'suggested'|'approved'|'sent'|'partially_received'|'received'|'cancelled';
interface PurchaseOrder {
  id: ID; code: string; supplier_id: ID; supplier_code: string; supplier_name: string;
  dc_id: ID; dc_code: string; dc_name: string; status: PoStatus; trigger: 'review'|'reorder_point'|'manual';
  order_date: LocalDate; expected_date: LocalDate; received_date: LocalDate|null; total_value: number;
  line_count: number; units: number; received_units: number; note: string|null;
  created_by: string; created_at: ISODateTime; approved_at: ISODateTime|null; approved_by: string|null;
  sent_at: ISODateTime|null; cancelled_at: ISODateTime|null;
  lines?: { id; sku_id; sku_code; sku_name; case_pack; qty; received_qty; unit_price; value;
            breakdown: { mu_daily; lead_time_days; lead_time_sd; review_days; protection_days; mu_p; sigma_p; z;
                         order_up_to; inventory_position; on_hand; reserved; on_order; reorder_point; eoq; pack; moq;
                         prebuild_units; capped: 'shelf_life'|null; trigger; raw_qty } }[];   // detail only
}

interface StaffNotification {
  id: ID; site_id: ID|null; channel: 'whatsapp'|'email'; provider: 'log'|'meta'|'smtp'; recipient: string;
  contact_name: string|null; template: string; subject: string; body: string;
  status: 'queued'|'sent'|'failed'|'skipped'; error: string|null;
  ref_type: string|null; ref_id: ID|null; created_at: ISODateTime; sent_at: ISODateTime|null;
}
```

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET/PUT | `/network/procurement/policy` | PUT: partial `ProcurementPolicy` | `ProcurementPolicy` |
| GET | `/network/procurement/kpis?from=&to=` | default: last 28 days | `{ from; to; stockout_days; alert_recall: number\|null; alert_precision: number\|null; emergency: { requests; auto_approved; dispatched; rejected; unfulfillable; value; weekly: { week; requests; dispatched; value }[]; rejection_reasons: { reason; count }[] }; forecast_error: Record<'event'\|'normal', { wape; bias; units }>; dc_days_of_cover: { site_id; site_code; stock_units; daily_outbound_units; days_of_cover }[] }` |
| GET | `/network/alerts?status=open&type=&site_id=&page=` | | `Page<Alert>` — alerts with a `site_id` |
| GET | `/network/notifications?site_id=&ref_id=&limit=` | | `StaffNotification[]` newest first. `provider: 'log'` (the default, `WHATSAPP_PROVIDER` / `EMAIL_PROVIDER`) means recorded, not delivered |
| GET | `/network/seasonality?category=*&region=*&factor=` | | `{ category; region; items: { factor; key; weight; source; row: SeasonalityRow\|null }[] }` — effective weight via (category, region) → (category, *) → (*, region) → (*, *) → built-in default; `row` is what is stored at exactly that scope |
| PUT | `/network/seasonality` | `{ items: { category; region; factor; key; override: number\|null }[] }` | `SeasonalityRow[]` — overrides survive re-learning |
| POST | `/network/seasonality/learn` | `{ years?: 1..5 }` | `Job` (result `{ from; to; days; scopes; rows; learned_keys }`); also weekly (Sunday night) |
| GET | `/network/seasonality/scopes` | | `{ categories: string[]; regions: string[]; last_learned_at; learned_rows }` |
| GET | `/network/seasonality/breakdown?site_id=&sku_id=&from=&to=` | default 14 days | `{ site_id; sku_id; category; region; days: { date; multiplier; parts: WeightPart[]; promo; text }[] }` |
| GET | `/network/calendar/events?from=&to=` | | `{ event; name; name_en; anchor; start; end }[]` anchored event windows |
| DELETE | `/network/calendar/{date}/{kind}` | | 204 (planner rows only) |
| GET | `/network/stockout-risks?severity=&status=open&site_id=&sku_id=&abc=&stale=&page=` | | `Page<StockoutRisk>` ordered by `lost_value` |
| GET | `/network/stockout-risks/summary` | | `{ critical; warning; lost_value; stale; sites; with_request; last_run_at; pending_requests; unfulfillable_requests; interval_minutes }` |
| GET | `/network/stockout-risks/{id}` | | `StockoutRisk` |
| POST | `/network/stockout-risks/run` | `{ site_ids?: ID[] }` | `Job` (result: run summary) |
| GET | `/network/replenishment/requests?status=&site_id=&source_site_id=&sku_id=&urgency=&page=` | | `Page<ReplenishmentRequest>` newest first |
| POST | `/network/replenishment/requests` | `{ site_id; sku_id; qty?: units; needed_by?; note? }` | `ReplenishmentRequest` (201; 409 when one is already open for the pair; 422 when nothing is needed before the next delivery and no `qty` is given) |
| GET | `/network/replenishment/requests/{id}` | | `ReplenishmentRequest` |
| POST | `/network/replenishment/requests/{id}/approve` · `/ack` · `/deliver` | | `ReplenishmentRequest` — approve reserves source stock and books it in transit (transfer-backed: approves the transfer); 409 from the wrong status |
| POST | `/network/replenishment/requests/{id}/reject` | `{ reason }` | `ReplenishmentRequest` |
| POST | `/network/replenishment/requests/{id}/cancel` | `{ reason? }` | `ReplenishmentRequest` — releases a reservation |
| POST | `/network/replenishment/requests/dispatch` | `{ source_site_id? }` | `{ plans: ReplenishmentPlan[] }` — routes approved requests per source now (otherwise every cut-off); the plan (`kind: 'emergency'`) is approved when routed |
| POST | `/network/sourcing/optimize` | `{ plan_id? } \| { demands: { site_id; sku_id; cases }[] } \| {}` (+ `source_site_ids?`) | `SourcingResult` — `{}` uses the open emergency requests; at most 5,000 demands |
| GET/POST | `/network/prebuild/plans?dc_id=` | `{ dc_id; start; end; name?; event? }` | `PrebuildPlan[]` / `PrebuildPlan` (201, queued; job `prebuild`) |
| GET | `/network/prebuild/plans/{id}` | | `PrebuildPlan` with `result` |
| POST | `/network/prebuild/plans/{id}/apply` | | `PrebuildPlan` (`active`; overlapping active plans of the DC are archived) |
| GET | `/network/supplier-skus?supplier_id=&sku_id=` | | `SupplierSku[]` |
| PUT | `/network/supplier-skus` | `{ items: { supplier_id; sku_id; lead_time_days; lead_time_sd; moq; pack?; price?; order_weekdays; dc_ids; is_primary; is_active }[] }` | `SupplierSku[]` — upsert by (supplier, SKU); one primary supplier per SKU |
| DELETE | `/network/supplier-skus/{id}` | | 204 |
| GET | `/network/purchase-orders?status=&supplier_id=&dc_id=` | | `PurchaseOrder[]` (no lines) newest first |
| POST | `/network/purchase-orders/suggest` | `{ dc_ids?; supplier_ids?; force?: boolean }` | `PurchaseOrder[]` with lines — replaces that supplier × DC's earlier `suggested` PO; without `force` only suppliers whose order day is today or whose position is below the reorder point |
| GET/PATCH | `/network/purchase-orders/{id}` | PATCH `{ lines?: { sku_id; qty }[]; note? }` (qty 0 removes a line; suggested only) | `PurchaseOrder` with lines |
| POST | `/network/purchase-orders/{id}/approve` · `/send` · `/cancel` | | `PurchaseOrder` — send messages the supplier contacts |
| POST | `/network/purchase-orders/{id}/receive` | `{ lines: { sku_id; qty }[]; received_date? }` | `PurchaseOrder` — adds stock at the DC; the first receipt of a line updates the supplier lead time |

**Procurement rules.** Severity: `critical` when P ≥ the ABC class threshold or (with
`critical_on_expected_stockout`) expected demand empties the shelf before the next regular delivery; `warning` from
the warning threshold; a risk closes only below threshold − `hysteresis`. Stale stock data (dark store > 5 min,
others > 26 h) raises `stock_data_stale`, asks the merchant's PIC for a count and never orders automatically. One
automatic request per risk episode; auto-approval needs a source that arrives before `needed_by`, value ≤
`auto_approve_max_value` and a SKU that is not `allocation_controlled`. Requests waiting for approval longer than
`ack_escalation_minutes` are escalated to the source's `manager` contacts.

---

## 11. Integrations (server-to-server)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/integrations/oms/{provider}/orders` | header `X-Signature: sha256=<hex HMAC of raw body>` with the provider secret | body: provider payload; `generic` provider accepts `{ orders: OrderCreate[] }` |
| POST | `/integrations/traccar/positions` | header `X-Api-Key` | Traccar position forward (`deviceId`/`uniqueId`, `latitude`, `longitude`, `speed` knots, `course`, `fixTime`) |
| POST | `/integrations/wms/inventory` | header `X-Api-Key` | same body as `POST /network/inventory` |
| GET | `/health` | none | `{ status: 'ok', db: 'ok', routing: 'osrm'|'valhalla'|'haversine', llm: 'gemini'|'disabled', version }` |
