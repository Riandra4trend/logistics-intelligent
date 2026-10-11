# Architecture

How the Logistics Intelligent platform is put together, how the main flows run, and why. Requirement IDs
(`LG-FR-xx`) refer to [PRD.md](PRD.md); the REST/WebSocket contract is [API.md](API.md).

## 1. Components

```
 ┌────────── Web (React + MapLibre) ───────────┐      ┌──── Driver app (Flutter, Android) ────┐
 │ control tower · planning · exceptions · CS   │      │ route · POD · offline outbox · GPS    │
 │ analytics · master data · network module     │      │ (on duty only, with UU PDP consent)   │
 └───────────────┬──────────────────────────────┘      └──────────────────┬────────────────────┘
                 │ REST /api/v1  +  WebSocket /api/v1/ws                   │ REST: pings, events, POD
         ┌───────▼─────────────────────────────────────────────────────────▼───────┐
         │ nginx (web image): SPA files, /api reverse proxy with WebSocket upgrade │
         └───────┬─────────────────────────────────────────────────────────────────┘
   ┌─────────────▼──────────────┐   events   ┌───────────────────────────────────────┐
   │ API: FastAPI × N workers   │◄──NATS────►│ worker: queued jobs + periodic tasks  │
   │ stateless (JWT)            │            │ (scheduler leader: PG advisory lock)  │
   └──┬───────────┬─────────────┘            └──────────────┬────────────────────────┘
      │           │ OR-Tools solves in a process pool        │
      │           ▼                                          │
      │   PostgreSQL 16 + PostGIS  ◄─────────────────────────┘
      ├── OSRM car / motorbike (matrices, geometry) · Valhalla (isochrones) · Nominatim (geocoding)
      ├── LiteLLM → Gemini (explanations and Q&A only, never decisions)
      └── WhatsApp Cloud API · Traccar (hardware trackers) · BMKG weather
```

Every external service is optional. Without OSRM/Valhalla the routing engine falls back to a calibrated haversine
model (urban circuity, hour-of-day congestion, the fleet's own traffic overlay); without Gemini every text comes
from deterministic templates; WhatsApp defaults to a log provider; without Nominatim/Pelias the geocoder falls back
to a built-in Bandung area gazetteer, whose low-confidence matches go to the review queue.

| Path | What lives there |
| --- | --- |
| `backend/app/api/` | FastAPI routers (214 endpoints): auth, master data, orders, planning, driver, monitor, public, network (incl. procurement), ws |
| `backend/app/services/` | Domain logic: planning (builder, OR-Tools/PyVRP solvers, insertion, simulation), re-optimization, ETA, tracking, alerts, analytics, notifications, POD vision checks, LLM, network module (incl. procurement: seasonality, stock-out risk, emergency requests, sourcing, pre-build, purchase orders) |
| `backend/app/models/` | SQLAlchemy 2 models, 63 tables (Alembic migrations in `backend/alembic/`) |
| `backend/app/core/` | Settings, DB engine, auth dependencies and roles, i18n (Indonesian default, English), event bus, errors |
| `web/` | React 18 + TypeScript + TanStack Query + MapLibre control tower (see `web/README.md`) |
| `driver_app/` | Flutter driver app (see `driver_app/README.md`) |
| `infra/` | nginx, NATS (with MQTT), LiteLLM, OSRM motorbike profile, Traccar configuration |

## 2. Main flows

### 2.1 Batch planning (LG-FR-20 … 26)

1. `POST /plans` stores a queued plan and enqueues a `plan` job.
2. The builder turns pending orders into stops: geocoded location, time window, deadline from the SLA matrix
   (cut-off, promised deadline, lateness penalty and unserved penalty per service type), handling skills, allowed
   vehicle types, COD, P&D pairs. Drivers with shifts become vehicles: start (live position or depot), remaining
   working hours, capacities, cost per km/hour, skills, breaks, toll and odd-even restrictions.
3. Matrices come from the routing engine per profile (car / motorbike / truck, with or without tolls), corrected
   by the congestion curve and the traffic overlay learned from GPS (LG-FR-34).
4. OR-Tools runs in a separate process (it holds the GIL): same-address consolidation, soft deadlines priced by
   service-type penalty, disjunction penalties for unserved orders, breaks, P&D precedence, allowed vehicles,
   compartment capacities, workload balancing (LG-FR-24), H3 territories (LG-FR-25), restriction zones (LG-FR-26).
5. The draft plan is persisted with metrics. Dispatchers lock stops, drag stops between routes (optimistic
   concurrency on route versions), re-optimize the rest, compare with a manual plan (shadow planning), publish.
   Publishing versions the routes and notifies drivers.

### 2.2 Live re-optimization and change control (LG-FR-30 … 35)

Triggers: new or urgent order, cancellation, driver unavailable (now or from a later time), vehicle breakdown,
road blockage reported by a driver, predicted traffic delay, at-risk actions, manual re-optimization.

Each trigger builds a *draft* (before/after sequences per live route) over a live context in which completed
stops, the parcels already on board, and the driver's next stop within 10 minutes of arrival are fixed. New
orders use cheapest feasible insertion followed by local improvement (about 20 ms per order at demo scale).
Orphaned stops of an unavailable driver or broken vehicle go to the other live routes, with a handover stop
when the parcels are already on the road. `finalize` simulates the result, counts touched stops, and either
auto-applies (≤ 3 touched stops) or creates a proposal for the dispatcher (expires after 15 minutes; stale if any
route version changed). Applying writes new route versions, a one-line explanation (Gemini when enabled, else a
template, e.g. "Rute diubah: …") and a driver notification.

### 2.3 ETA and SLA risk (LG-FR-40 … 45)

ETA = routing travel time × learned correction + predicted service time. The correction is a LightGBM quantile
model (q10/q50/q90) on time of day, weekday, area, vehicle type, driver, weather and parcel count; the service
time model learns per address type (mall, apartment, house, office). Arrival uncertainty is propagated along the
route by Monte Carlo sampling; the probability of missing the deadline and the dominant reason (driver running
late, traffic, long service times at earlier stops, rain, driver offline, many stops before, tight window) feed the
at-risk queue, which proposes actions (swap driver, move earlier, notify customer). Customers see an ETA window on
the tracking link and get WhatsApp messages (out for delivery, ETA changed with rate limits, delivered).
Failed-delivery risk (customer likely absent) is the customer's absence rate, Beta-smoothed with a prior per
address type.

### 2.4 Driver app, GPS and POD (LG-FR-50 … 55, 60 … 62)

- Shift start requires the current UU PDP consent version; pings are accepted only between the actual shift start
  and shift end. Off-duty, too old, future, (0,0) and low-accuracy pings are refused with a reason.
- Ingest is idempotent per (driver, timestamp), updates the live vehicle state (moving / at stop / idle / on
  break), detects off-route driving, and pushes at most one `vehicle.updated` event per vehicle every 2 s.
- Driver events (arrived, delivered, failed with reason, COD collected, breaks, incidents, stop swaps) carry a
  client event id, so offline batches can be re-sent safely; conflicts (stop cancelled or reassigned meanwhile)
  are answered per event.
- POD photos are checked on upload: sharpness (Laplacian variance), brightness, resolution, near-duplicate
  (perceptual hash), blank signature, EXIF location versus the stop.
- The alert engine (every 30 s) raises idle-away-from-stop, offline, late and at-risk alerts; alerts resolve
  themselves when the condition clears.

### 2.5 Network module (LG-FR-80 … 114)

| Horizon | Implementation |
| --- | --- |
| Strategic | Facility location what-if (CP-SAT): open, close or merge sites; cost, demand reachable within X minutes, service level; plain-language explanation |
| Tactical | Store-to-DC assignment (CP-SAT, capacities, locked assignments), delivery days per store from sales volume, balanced DC workload per weekday |
| Operational | Daily forecast per store × SKU (global LightGBM quantile model with Indonesian calendar: paydays, Ramadan, Lebaran, holidays, promotions; seasonal fallback) → quantities (forecast over cover + safety stock − on hand − in transit, case rounding, shelf cap, fair-share rationing, cross-dock) → truck routing per source site → dock slots and LIFO load sequence |
| Real time | Dark-store allocation (stock, picker queue, rider availability, distance; substitutes or split), promise engine with area shrink in peaks and rain, rider assignment and batching (linear assignment), rider rebalancing, stock transfers |

Truck routing scales by *cluster-first, route-second*: stores of a DC are swept into angular sectors of at most
250 compartment stops, the fleet is split across sectors by volume (trucks allowed into narrow streets first),
sectors are solved in parallel, and a cleanup wave offers boundary leftovers to any truck with time left. Within
a sector, trips are planned as departure waves (each truck's next trip starts when it is back and reloaded).
A single model with chained trips per truck needs cross-vehicle constraints that OR-Tools' fast insertion filters
cannot evaluate. At 500 stores per DC its first-solution search found nothing within minutes, so the
decomposition is required, not just an optimization.

### 2.6 Procurement and stock-out prevention ([PROCUREMENT_USE_CASES.md](PROCUREMENT_USE_CASES.md))

The flow is built for retail chains: minimarket stores on fixed DC delivery days, and dark stores with short
lead times. The thresholds, lead times, trading hours, costs and approval limits come from one policy document
(`network_settings`), so each retailer tunes them without code changes.

```
 sales history ──► seasonality weights (weekly) ──► forecast (nightly, 14 days) ─┐
 stock snapshot (WMS/POS push) ──────────────────────────────────────────────────┼─► risk monitor (every 30 min
                                                                                 │   and after each push)
                                  stale count → ask store PIC ◄──────────────────┤
                                                                                 ▼
  emergency request ◄── CRITICAL risk, no regular delivery in time
     │ quantity: cover until the next regular delivery at the service level, whole cases, shelf/shelf-life cap
     │ source: home DC → other DC with stock (sourcing model) → transfer → unfulfillable
     ├─ value ≤ limit, on time, not allocation-controlled → auto-approved, else pending approval
     ├─ digest to the source warehouse PIC (WhatsApp / e-mail); escalation to the manager if not acknowledged
     └─ batched per cut-off → emergency replenishment plan (truck routing, earliest departure) → delivered
```

1. **Weights (UC-01).** Weekday, month, payday and event-offset factors (Lebaran H-14 … H+7, Nataru, Ramadan,
   Idul Adha, Imlek, holidays, cuti bersama) are learned per category × region with fallback scopes and shrunk
   toward a prior when data is thin: w = prior + n / (n + k) · (ŵ − prior). The LightGBM forecast is trained on
   demand divided by the event weight and multiplied back, so rare events no longer have to appear in the
   training window. Truck bans and DC closures are operational days with no demand weight.
2. **Risk (UC-02).** Demand over the window until the next regular arrival (partial days split by trading hours)
   gives μ and σ; P(stock-out) = 1 − Φ((available − μ) / σ), with Poisson / negative binomial for slow movers.
   Thresholds depend on the ABC class with hysteresis, and risks are kept as episodes, so alert recall and
   precision can be measured. Alerts are aggregated per site to avoid alert floods at chain scale.
3. **Requests (UC-03).** One open request per site × SKU (partial unique index). Approval reserves source stock
   and books it in transit at the destination. A periodic step escalates unacknowledged requests, dispatches
   approved ones after the cut-off and closes deliveries 6 h after their ETA.
4. **Sourcing (UC-04).** Level 0 greedy, level 1 min-cost flow (OR-Tools `SimpleMinCostFlow`), level 2
   fixed-charge model (CP-SAT: drop cost per store visit, DC throughput, optional single source). Daily
   replenishment re-sources only SKUs whose home DC is short.
5. **Pre-build (UC-06).** An LP (GLOP) moves DC shipments before capacity-constrained days within store room;
   the extra cases flow into replenishment and purchase orders.
6. **Purchase orders (UC-07).** (R, S) policy per DC × SKU on the pooled outbound demand, MOQ / pack / optional
   EOQ. Orders go out on the supplier's order days and arrive one lead time later, moved past truck-ban and
   DC-closed days. Lead time is learned by EWMA from receipts. POs always need approval before they are sent.

Periodic work runs in the `procurement` scheduler task (every 60 s) with its last-run state in
`network_settings`; inventory pushes also enqueue a risk job for the touched stores.

### 2.7 Gemini (LG-FR-35, 63, 72, 114)

Used for reroute explanations, the "Ask ops" chat (function calling over the analytics API), the weekly report
and plan/scenario explanations. Calls go through an OpenAI-compatible endpoint (LiteLLM) with a token bucket,
response cache, circuit breaker and JSON response schemas. Prompts carry stop IDs, area names, aggregated metrics
and driver aliases; phone numbers, e-mail addresses and house numbers are scrubbed as a safety net. Gemini never
sets quantities, routes or sites: every call has a deterministic template fallback, so planning and ETAs keep
working when the quota runs out.

## 3. Runtime model and scaling

- **API** is stateless (JWT), so it scales horizontally (`--workers N` and/or several containers). WebSocket
  clients connect to any instance; the event bus forwards events between instances over NATS.
- **Jobs** (planning, re-optimization runs, what-if, forecasts, replenishment, ETA training) are rows in `jobs`,
  claimed with a conditional update and executed by the worker (or in-process in development). A job runs in the
  language of the user who started it.
- **Periodic tasks** (alerts 30 s, ETA refresh 60 s, proposal expiry, traffic speeds 15 min, weather, QC dispatch
  10 s, nightly order rollover, procurement 60 s: risk monitor at the policy interval, request escalation and
  dispatch every 5 min, nightly forecast / weekly seasonality / purchase-order review after
  `NETWORK_NIGHTLY_HOUR`) run on exactly one node: the holder of a PostgreSQL advisory lock.
- **Solvers** run in a process pool because OR-Tools holds the GIL; a stuck solve is cancelled after its time
  limit plus a safety margin counted from when it starts running, not while it waits in the queue.
- **SQLite** (development, demo and tests) allows a single writer. The hot write paths (GPS pings, quick-commerce
  allocation) queue on a process lock instead of SQLite's busy handler, whose back-off sleeps collapse throughput
  under concurrency. PostgreSQL uses row locks (`SELECT … FOR UPDATE` for stock reservations).

Measured performance is in the root [README](../README.md#measured-performance).

## 4. Data model (63 tables)

| Area | Tables |
| --- | --- |
| Identity | users, refresh_tokens, consent_records, audit_log |
| Master data | depots, vehicles, drivers, shifts, service_types (+ history), restriction_zones, driver_territories, waves |
| Orders | orders, address_learning, notifications |
| Planning | plans, routes, route_stops, route_versions, reopt_events, jobs |
| Execution | gps_pings, vehicle_states, delivery_events, pod_records, eta_predictions, alerts, incidents, driver_notifications, traffic_speeds, traffic_incidents, weather_observations |
| Network | sites, skus, inventory_levels, sales_history, promotions, calendar_events, service_area_cells, store_assignments, delivery_schedules, fleet_loans, forecasts, forecast_points, replenishment_plans, replenishment_lines, truck_trips, qc_orders, qc_batches, rider_states, qc_conditions, transfer_suggestions, network_scenarios |
| Procurement | network_settings, seasonality_weights, stockout_risks, replenishment_requests, supplier_skus, purchase_orders, purchase_order_lines, prebuild_plans, staff_notifications |

Timestamps are stored in UTC (timestamptz on PostgreSQL) and rendered in the depot or site time zone.

## 5. Security and privacy

- Access tokens are JWTs (60 min; 12 h for drivers). Refresh tokens rotate, and replaying a rotated token revokes
  the whole token family. Passwords are hashed and a password change ends other sessions.
- Roles: admin, ops_manager, dispatcher, cs, fleet_admin, driver, with depot scoping for non-managers (role table in
  API.md §0).
- With `ENV=prod` the API refuses to start while `SECRET_KEY` is a placeholder or shorter than 32 characters.
  Integration secrets left at a placeholder disable that integration. Integration keys are compared in constant
  time, and OMS webhooks are HMAC-signed.
- Files (POD photos, signatures) are served through short-lived signed URLs.
- UU PDP (Law 27/2022): driver consent is versioned and required before a shift starts; location is accepted only
  on duty (enforced by the server, not just the app); customer phone numbers are masked in the driver app, and
  call/WhatsApp links are issued by the server only while the stop is active; driver performance is aggregated
  by default, and names are anonymized for roles without individual access.

## 6. Where the implementation deviates from the PRD's suggested stack

| PRD suggestion | What this code does | Why |
| --- | --- | --- |
| VROOM for fast re-optimization | Cheapest feasible insertion + local improvement on the live context, OR-Tools for full re-solves | Meets the ≤ 30 s requirement (≈ 20 ms per insertion at demo scale) without another service |
| Temporal for dispatch workflows | Jobs table + worker + leader-elected scheduler | Few, short workflows; no extra cluster to operate |
| ClickHouse for history | PostgreSQL | Pilot volumes; analytics queries are indexed aggregates |
| MLflow model registry | Local versioned model files; MLflow logging when `MLFLOW_TRACKING_URI` is set | Optional dependency |
| Nixtla StatsForecast / MLForecast | Own global LightGBM quantile model in MLForecast style, seasonal fallback | Same approach with fewer dependencies; quantiles feed safety stock |
| HiGHS MIP | OR-Tools CP-SAT for assignment, delivery days, facility location and fixed-charge sourcing; GLOP for the pre-build LP; min-cost flow for level-1 sourcing | Integer models of this size solve quickly with CP-SAT; OR-Tools is already a dependency |
| Debezium CDC from WMS/ERP | Inventory push API (`/network/inventory`, `/integrations/wms/inventory`) with snapshot ordering and freshness flags | Works with any WMS that can post snapshots; CDC can feed the same endpoint |
| OSRM map matching | Speeds from consecutive on-duty pings aggregated per H3 cell × hour of week | No snapping service required; good enough for congestion factors |
| deck.gl | MapLibre GL layers | Data volumes per depot render fine in MapLibre |
