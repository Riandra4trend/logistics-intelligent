# PRD 4 — Logistics Intelligent Delivery & Fleet Optimization

Oct 4, 2026 · @Binabola

## Overview

The MVP runs one depot end to end: it assigns orders to drivers, builds routes that respect capacity, time windows, priority and shifts, re-optimizes when orders, traffic or drivers change, and predicts which deliveries will miss their SLA early enough to act. Dispatchers get a live control tower; drivers get an Android app. A network module extends this to clients with many warehouses, such as minimarket chains replenishing stores from distribution centers and quick-commerce apps delivering from dark stores.

### Problem and goals

Static routes planned each morning break as soon as orders, traffic or driver availability change, and dispatchers fix them by phone and spreadsheet. The product keeps every route optimal all day and warns before an SLA is missed.

| Goal | Target at end of pilot (vs baseline) |
| --- | --- |
| Cost | -12% km per delivery |
| Productivity | +15% deliveries per driver shift |
| SLA | On-time rate ≥95% |
| Planning effort | Daily route planning ≤15 min per dispatcher |
| ETA accuracy | Mean absolute error ≤10 min for ETAs issued 60 min ahead |
| Responsiveness | New urgent order inserted into a live route ≤30 s |

Non-goals for MVP: inter-island and long-haul line-haul, warehouse management itself (stock is read from the client's WMS or ERP), billing, vehicle maintenance management.

### Personas

| Persona | Main need | Key screens |
| --- | --- | --- |
| Dispatcher / planner | Plan waves fast, handle exceptions, keep SLA | Planning board, live map, exception queue |
| Driver (kurir) | Clear route, few surprises, easy proof of delivery | Android driver app |
| Operations manager | Cost, SLA and productivity across depots | Analytics dashboard, weekly report |
| Customer service | Answer "where is my package?" instantly | Order lookup with live ETA |
| End customer | Accurate ETA window, live tracking | Tracking link, WhatsApp updates |
| Fleet admin | Vehicles, drivers, shifts, restrictions | Master data screens |

Conventions: requirement IDs LG-FR-xx; P0 = MVP must-have, P1 = next release, P2 = later; money in IDR; Indonesian and English UI.

## Functional requirements

### A. Master data and orders

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-01 | Depots and hubs with opening hours and loading-dock capacity | P0 |
| LG-FR-02 | Vehicles: type (motorbike, car/van, CDE, CDD), capacity (kg, m³, parcel count), cost per km and per hour, restrictions (toll allowed, odd-even plate) | P0 |
| LG-FR-03 | Drivers: shift, max working hours, break rules, skills (fragile, COD), eligible vehicle types, home area | P0 |
| LG-FR-04 | Order import by API, CSV and OMS/marketplace integration: pickup and drop location, time window, weight and volume, service type, COD amount, handling notes | P0 |
| LG-FR-05 | Geocoding with a confidence score; low-confidence addresses flagged; customer map pin preferred; corrections learned from actual driver drop points | P0 |

### B. Priority and service levels

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-10 | Service types Normal, Express, Same-day, VIP, Fragile, Time-sensitive, each with cut-off time, promised deadline and lateness penalty weight | P0 |
| LG-FR-11 | Handling constraints per type (for example Fragile → car/van and a driver with fragile skill) | P0 |
| LG-FR-12 | SLA matrix editable by operations without code | P0 |

### C. Driver assignment and route planning

The planner minimizes total cost, where lateness and unserved orders are priced by their service-type penalty:

```latex
\min \sum_{v} \left( c^{km}_v d_v + c^{hr}_v t_v \right) + \sum_{s} w_{p(s)} \max(0, a_s - D_s) + \sum_{u} P_u
```

Here d and t are each vehicle's distance and time, a is the arrival at stop s, D its deadline, w the penalty weight of its priority p, and P the penalty for leaving order u unserved.

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-20 | Batch planning per wave (for example 07:00, 11:00, 15:00): assign orders to drivers and sequence stops under capacity, time windows, shifts, breaks, skills and priority | P0 |
| LG-FR-21 | Use each driver's live location or start depot, vehicle capacity, remaining working hours and order priority | P0 |
| LG-FR-22 | Dispatcher can lock stops or assignments, drag stops between drivers, then re-optimize the rest | P0 |
| LG-FR-23 | Pickup-and-delivery pairs for same-day courier jobs | P1 |
| LG-FR-24 | Workload balancing: cap variance in stops and hours across drivers | P1 |
| LG-FR-25 | Stable driver territories using H3 hexagon clusters | P1 |
| LG-FR-26 | Road and time restrictions: toll use, odd-even plate zones and hours, truck bans by road and time | P1 |

### D. Dynamic re-optimization

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-30 | New order inserted into the best feasible route ≤30 s, without moving stops a driver is already heading to | P0 |
| LG-FR-31 | Cancellation removes the stop and re-sequences the route | P0 |
| LG-FR-32 | Driver unavailable or vehicle breakdown → remaining stops reassigned to nearby drivers, dispatcher approves | P0 |
| LG-FR-33 | Change control: changes touching ≤3 stops apply automatically; larger changes need dispatcher approval; a driver's next stop never changes within 10 minutes of arrival | P0 |
| LG-FR-34 | Traffic-aware travel times: road speeds refreshed every 15 min from the fleet's own GPS traces; re-sequence when predicted delay exceeds a threshold | P1 |
| LG-FR-35 | Gemini writes a one-line explanation of each reroute for dispatcher and driver ("Rute diubah: Jl. Asia Afrika macet, 3 stop dipindah ke Budi") | P1 |

### E. ETA and delay prediction

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-40 | ETA per stop = routing-engine travel time + ML correction (time of day, weekday, area, vehicle type, driver, weather, parcel count) + predicted service time at the stop (mall, apartment, house, office) | P0 |
| LG-FR-41 | SLA-risk score per stop: probability of missing the deadline, with the main reason | P0 |
| LG-FR-42 | At-risk queue with suggested actions: swap driver, move stop earlier, notify customer | P0 |
| LG-FR-43 | Customer tracking link with live ETA window | P0 |
| LG-FR-44 | WhatsApp notifications: out for delivery, ETA change, delivered | P1 |
| LG-FR-45 | Failed-delivery risk (customer likely absent) from history | P2 |

### F. Driver app (Android)

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-50 | Today's route, stop details, navigation handoff to Google Maps or Waze, call or WhatsApp the customer | P0 |
| LG-FR-51 | Stop statuses: arrived, delivered, failed with reason, COD collected | P0 |
| LG-FR-52 | Proof of delivery: photo, signature or recipient name, time and location stamp | P0 |
| LG-FR-53 | Offline mode with sync; GPS ping every 15–30 s only while on duty | P0 |
| LG-FR-54 | Report break, vehicle problem or road blockage, which triggers re-optimization | P1 |
| LG-FR-55 | Masked customer phone numbers | P1 |

### G. Fleet monitoring (control tower)

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-60 | Live map: vehicles by status (idle, en route, at stop, on break, offline), route lines, stops colored by status and SLA risk | P0 |
| LG-FR-61 | Live KPIs: active vehicles, deliveries done and remaining, late, at-risk, driver workload, vehicle capacity used | P0 |
| LG-FR-62 | Alerts: idle >N min away from a stop, off-route, vehicle offline, at-risk stop | P0 |
| LG-FR-63 | "Ask ops" chat: Gemini calls the analytics API via function calling ("Driver mana yang paling sering terlambat minggu ini?") | P1 |

### H. Performance analytics

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-70 | Metrics: average delivery time, distance, deliveries per driver, failed, late, route efficiency (planned vs actual km), driver utilization, cost per delivery | P0 |
| LG-FR-71 | Plan-vs-actual replay for any route | P0 |
| LG-FR-72 | Weekly narrative report written by Gemini from the metrics JSON | P1 |
| LG-FR-73 | What-if on historical days: add drivers, change cut-off times, move or add a depot | P1 |

## Multi-warehouse distribution networks

Clients with many warehouses need the optimizer to decide not only routes, but which site serves which store or order, how much to send, and when to move stock between sites. The network module covers two archetypes: a minimarket chain replenishing many stores from regional distribution centers (Indomaret-type), and a quick-commerce app fulfilling orders from dark stores within minutes (Astro-type).

### Two network archetypes

| Aspect | Store replenishment (Indomaret-type) | Quick commerce (Astro-type) |
| --- | --- | --- |
| Network | Suppliers → regional DCs (dry, chilled, frozen) → hundreds to thousands of stores | Suppliers → central warehouse → dark stores → customers |
| Delivery | Scheduled, daily or several times a week, by truck (CDE, CDD, wingbox), multi-stop | On demand, single or batched orders by motorbike riders |
| Time pressure | Store receiving windows; shelves must not run empty | Promise window of minutes (configurable, for example 15–30 min) |
| Main decisions | What each store gets, which truck, route and departure time, DC dock slot | Which dark store fulfills an order, which rider, batching, when to restock each dark store |
| Key constraints | Truck capacity per temperature compartment, store access (narrow roads, parking), receiving hours | Stock on hand per dark store, picker queue, rider availability |
| Success metric | Cost per case delivered, on-shelf availability, truck fill rate | Orders on time, orders per rider-hour, cancellations from stock-outs |

Both networks share the same engine; what changes is the vehicle (truck vs motorbike), the clock (scheduled vs minutes) and which decision matters most.

### Goals for the network module

| Goal | Target at end of network pilot (vs baseline) |
| --- | --- |
| Transport cost | -10% cost per case delivered to stores |
| Truck utilization | ≥85% average fill by weight or volume |
| Store availability | -20% stock-outs on replenished SKUs |
| Quick-commerce speed | ≥95% of orders delivered inside the promise window |
| Rider productivity | +15% orders per rider-hour through batching |
| Fewer stock cancellations | -30% orders cancelled because the chosen dark store lacked an item |

### How the optimizer is layered

Each horizon fixes inputs for the next one down, so the daily router never has to redesign the network.

| Horizon | Decisions | Cadence | Method |
| --- | --- | --- | --- |
| Strategic | Where to open, merge or close DCs and dark stores; which site serves each area | Monthly / quarterly what-if | Facility-location MILP (OR-Tools with HiGHS) |
| Tactical | Store-to-DC assignment, delivery days per store, fleet size per DC, rider shift plan | Weekly | MILP + forecast |
| Operational | Replenishment quantities, truck trips and routes, dock slots, dark-store restocking | Daily / intraday | Forecast + multi-depot, multi-trip VRP |
| Real time | Order-to-dark-store allocation, rider assignment and batching, ETA promise, rebalancing | Seconds | Assignment / min-cost flow + insertion heuristics |

### I. Network and inventory model

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-80 | Model sites: suppliers, DCs with temperature zones, cross-docks, dark stores and stores, each with location, opening hours, dock count and storage capacity | P0 (network) |
| LG-FR-81 | Read stock on hand and inbound stock per site and SKU from the client's WMS or ERP: every ≤5 min for dark stores, nightly for DCs | P0 (network) |
| LG-FR-82 | Service areas: each store or customer zone mapped to a primary and a backup site, editable on a map using H3 hexagons | P0 (network) |
| LG-FR-83 | Shared fleet pool: vehicles have a home site but can be lent to another site with approval | P1 |

### J. Store replenishment (Indomaret-type)

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-90 | Order quantity per store and SKU = forecast demand over the cover period + safety stock − on hand − in transit, rounded to case or pack and capped by shelf capacity | P0 (network) |
| LG-FR-91 | Daily demand forecast per store × SKU, with paydays, Ramadan and Lebaran, school holidays, promotions and weather as features | P0 (network) |
| LG-FR-92 | Multi-depot, multi-trip truck routing: several trips per truck per day from its DC; capacity per temperature compartment (dry, chilled, frozen); store receiving windows; large-truck road restrictions | P0 (network) |
| LG-FR-93 | Store-to-DC assignment, re-optimized monthly as DC load changes or new stores open | P1 |
| LG-FR-94 | Delivery-day planning: delivery frequency per store from sales volume, balanced so DC workload is even across the week | P1 |
| LG-FR-95 | Dock and loading schedule: departure slot per truck per dock; load sequence in reverse stop order | P1 |
| LG-FR-96 | Backhaul: collect returns, crates and empty roll cages on the way back; combine supplier pickups with outbound trips | P2 |
| LG-FR-97 | Cross-dock flows: supplier goods routed through a DC without storage | P2 |

### K. Quick-commerce dispatch (Astro-type)

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-100 | Order-to-dark-store allocation ≤2 s: pick the site that can fill the whole basket inside the promise window, given stock, picker queue, rider availability and distance | P0 (network) |
| LG-FR-101 | Missing items: propose a substitute SKU or split the order across two sites (configurable; default substitute) | P1 |
| LG-FR-102 | Continuous rider assignment; batch 2–3 orders heading the same way when all stay inside their windows | P0 (network) |
| LG-FR-103 | Promise engine: the ETA shown before checkout comes from picker queue + rider availability + travel time; the serviceable area shrinks automatically during peaks or heavy rain | P0 (network) |
| LG-FR-104 | Dark-store restocking: daily or intraday transfers from the central warehouse, sized by per-SKU forecast and routed as multi-stop trips | P0 (network) |
| LG-FR-105 | Rider rebalancing: move idle riders between nearby dark stores ahead of predicted peaks | P1 |

### L. Network rebalancing and planning

| ID | Requirement | Priority |
| --- | --- | --- |
| LG-FR-110 | Inter-site stock transfers: suggest moves from overstocked to understocked sites when transfer cost is below the expected lost-sales cost | P1 |
| LG-FR-111 | Network design what-if: open a new DC or dark store, merge or close sites; output cost, share of demand reachable within X minutes, and service level per scenario | P1 |
| LG-FR-112 | Coverage map: 10/20/30-minute motorbike isochrones per dark store over the demand heatmap | P1 |
| LG-FR-113 | Network dashboard: cost per case, truck fill, on-shelf availability, promise hit rate, by site and region | P0 (network) |
| LG-FR-114 | Gemini explains replenishment plans and network scenarios in plain language from optimizer output; it never sets quantities or picks sites | P1 |

P0 (network) = required for the first network-module release, which follows the single-depot MVP.

## Optimization and AI stack

Routing, assignment and ETA prediction run entirely on open-source solvers and models; Gemini only explains reroutes and answers questions, so operations continue if the Gemini quota runs out.

| Component | Open-source choice | License | Role |
| --- | --- | --- | --- |
| Road network | OpenStreetMap Indonesia extract | ODbL | Base map for routing and geocoding |
| Travel-time matrices | OSRM (MLD mode) with car and motorbike profiles | BSD-2 | Fast matrices; speeds updatable every 15 min |
| Motorbike-specific routing (alternative) | Valhalla | MIT | Native motorcycle costing, time-dependent speeds |
| Batch VRP solver | Google OR-Tools routing | Apache 2.0 | Capacity, time windows, breaks, skills, pickup-delivery, soft deadlines |
| Fast re-optimization | VROOM | BSD-2 | Sub-minute insertion and re-sequencing |
| Solver benchmark | PyVRP | MIT | Quality check against OR-Tools on pilot data |
| ETA and SLA risk | LightGBM + quantile regression | MIT | ETA windows and miss probability |
| Map matching | OSRM match service | BSD-2 | Snap GPS traces to roads; build speed profiles |
| GPS ingest | NATS (MQTT support) or Traccar for hardware trackers | Apache 2.0 | Location stream |
| Geospatial | PostGIS, H3 | GPL-2.0 (server-side), Apache 2.0 | Zones, territories, geofences |
| Geocoding | Nominatim or Pelias on OSM data | GPL-2.0, MIT | Address to coordinates |
| Maps UI | MapLibre GL JS, deck.gl, self-hosted PMTiles | BSD-3, MIT, BSD | Control tower and tracking page |
| Driver app | Flutter + MapLibre Native | BSD-3 | Android-first |
| Workflow and data | Temporal, PostgreSQL, ClickHouse, MLflow | MIT, PostgreSQL, Apache 2.0, Apache 2.0 | Dispatch workflows, history, model registry |
| Weather | BMKG open data | Public | ETA feature |

### Network module additions

| Component | Open-source choice | License | Role |
| --- | --- | --- | --- |
| Demand forecasting | Nixtla StatsForecast + MLForecast with LightGBM | Apache 2.0, MIT | Store × SKU × day forecasts with payday, Ramadan / Lebaran and promotion features |
| Allocation and network design | OR-Tools (CP-SAT and MIP) with the HiGHS solver | Apache 2.0, MIT | Store-to-DC assignment, delivery days, facility location |
| Multi-depot, multi-trip routing | OR-Tools routing; PyVRP as benchmark | Apache 2.0, MIT | Truck trips from several DCs with temperature compartments |
| Real-time allocation | OR-Tools linear assignment and min-cost flow | Apache 2.0 | Sub-second dark-store and rider choice |
| Coverage | Valhalla isochrones | MIT | X-minute reach per site |
| Inventory sync | Debezium change-data capture from WMS / ERP into NATS | Apache 2.0 | Near-real-time stock per site |
| Plan explanation | `gemini-3.8-flash` | — | Plain-language summaries of replenishment plans and network what-ifs, from optimizer output only |

### Gemini usage

Gemini 3.8 Flash and 3.5 Flash-Lite are free on the free tier with per-project limits shown in AI Studio ([pricing](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)).

| Use in PRD 4 | Model ID | Input |
| --- | --- | --- |
| Reroute explanation (one line) | `gemini-3.5-flash-lite` | Old vs new route summary, trigger event |
| "Ask ops" chat | `gemini-3.8-flash` with function calling | Analytics API results |
| Weekly narrative report | `gemini-3.5-flash-lite` | Metrics JSON |
| Customer message drafts | `gemini-3.5-flash-lite` | Stop ID, area name, ETA window |

Rules for every call: never in the planning or GPS loop; JSON response schema; Gemini explains but never decides routes; calls go through LiteLLM with rate limiting and caching. Free-tier content is used to improve Google's products ([pricing](https://ai.google.dev/gemini-api/docs/pricing)), so prompts carry stop IDs and area names, never customer names, phone numbers or exact addresses.

### Privacy

- Driver location tracked only on duty, with clear notice and consent under UU PDP (Law 27/2022).
- Customer phone numbers masked in the driver app (P1); proof-of-delivery photos retained per client policy.
- Driver performance reported in aggregate by default; individual views by role.

## Delivery

### Key data entities

Depot, Vehicle, Driver, Shift, Order, Stop, Route (versioned), RouteStop, GPSPing, DeliveryEvent, ETAPrediction, ReoptimizationEvent.

### Non-functional requirements

| Area | Requirement |
| --- | --- |
| Planning speed | 1,000 stops × 60 vehicles planned ≤60 s |
| Re-optimization | Insert, cancel or reassign ≤30 s end to end |
| GPS scale | 500 vehicles × 1 ping per 15 s with ≤5 s map delay |
| Network replenishment | Nightly plan (quantities + truck trips) for 5,000 stores across 10 DCs ≤30 min |
| Quick-commerce allocation | Dark-store and rider decision ≤2 s (p95) at 50 orders per second |
| Inventory freshness | Dark-store stock ≤5 min old; DC stock refreshed nightly |
| Availability | 99.9% during operating hours |
| Driver app | Works offline; tracking uses ≤8% battery per 8-hour shift |
| Privacy | Location tracked only on duty; UU PDP notice and consent for drivers and customers |

### Rollout

1. Weeks 1–3: audit 6 months of orders and GPS, build OSRM for the pilot city, measure baseline KPIs.
2. Weeks 4–8: master data, batch planning on OR-Tools, control-tower map, driver app P0.
3. Weeks 9–12: dynamic insertion, cancellation and breakdown handling on VROOM; ETA model v1; SLA-risk queue.
4. Weeks 13–16: one-depot pilot — 2 weeks shadow planning (AI plan vs dispatcher plan on the same orders), then live.
5. Weeks 17–20: traffic speeds from fleet GPS, Gemini explanations, analytics and what-if.
6. Weeks 21–28: network module for the first multi-warehouse client — site and inventory model plus either store replenishment (1 DC, ~200 stores) or dark-store allocation and rider batching (1 city cluster).
7. Weeks 29–34: store-to-DC assignment, delivery-day planning, stock and rider rebalancing, network design what-if.

### Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Bad addresses break routes | Customer pins, geocode confidence, learning from driver drop points |
| Drivers ignore suggested sequence | Involve senior drivers in pilot; allow swaps with a reason code; feed local knowledge back as constraints |
| OSM gaps in alleys (gang) | Use driver GPS traces to fix OSM; motorbike profile for narrow roads |
| Too many reroutes confuse drivers | Change-control thresholds; freeze the next stop |
| Driver location privacy | On-duty tracking only; clear notice; aggregate reporting by default |
| Gemini quota exhausted | Gemini only explains; planning and ETAs run without it |

### Open questions

- [ ] Which depot and city is the pilot, and how many vehicles and stops per day?
- [ ] Vehicle mix: mostly motorbikes, vans or trucks?
- [ ] Is a paid live-traffic feed needed beyond the fleet's own GPS traces?
- [ ] Which OMS or marketplace systems must the order import support first?
- [ ] First network client: store replenishment (Indomaret-type) or quick commerce (Astro-type)?
- [ ] Can we read stock per site and SKU from the client's WMS or ERP, and how often?
- [ ] Does the client own the replenishment decision (we suggest quantities) or only the delivery (we route the orders they give us)?

### Sources

- [Gemini Developer API pricing](https://ai.google.dev/gemini-api/docs/pricing)
- [Gemini API rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
