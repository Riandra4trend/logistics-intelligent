# Logistics Intelligent — Delivery & Fleet Optimization

An implementation of PRD 4 ([docs/PRD.md](docs/PRD.md)): last-mile planning and execution for a depot
(orders, SLA matrix, OR-Tools route planning, live re-optimization with change control, ETA and SLA-risk
prediction, driver app, control tower, analytics), plus the multi-warehouse network module (inventory, demand
forecasting, store replenishment with multi-trip truck routing, quick-commerce dispatch, network design) and
procurement with stock-out prevention for retail chains ([below](#retail-procurement-and-stock-out-prevention)).
Demo data is a Bandung pilot.

| Part | Stack | Docs |
| --- | --- | --- |
| [`backend/`](backend/) | Python 3.12+, FastAPI, SQLAlchemy 2, OR-Tools, LightGBM, H3 | [backend/README.md](backend/README.md) |
| [`web/`](web/) | React 18, TypeScript, Vite, TanStack Query, MapLibre GL, Tailwind | [web/README.md](web/README.md) |
| [`driver_app/`](driver_app/) | Flutter (Android), offline outbox, MapLibre Native | [driver_app/README.md](driver_app/README.md) |
| [`docs/`](docs/) | PRD, REST/WebSocket contract, architecture | [API.md](docs/API.md), [ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| [`infra/`](infra/), [`docker-compose.yml`](docker-compose.yml) | PostgreSQL/PostGIS, NATS, nginx, optional OSRM, Valhalla, LiteLLM, Nominatim, Traccar | below |

## Quick start

### Local development (no Docker)

```bash
# API on http://localhost:8000 (docs at /api/docs)
cd backend
python -m venv .venv && .venv/Scripts/activate      # Linux/macOS: source .venv/bin/activate
pip install -r requirements-dev.txt
python -m app.seed --reset --live                   # demo data; plans and publishes today's first wave (~2.5 min)
uvicorn app.main:app --port 8000

# Web on http://localhost:5173 (proxies /api to :8000)
cd web
npm install
npm run dev

# Optional: make the demo fleet drive its routes (GPS, arrivals, POD photos, COD, failures)
cd backend
python scripts/simulate_fleet.py --speed 20 --drivers 12
```

SQLite is used automatically; no other service is required. A development database created before the
procurement module needs `alembic upgrade` (see [backend/README.md](backend/README.md#database-migrations)) or a
reseed. If the web app starts on a different port, set
`PUBLIC_BASE_URL` (backend) to that origin so customer tracking links open the right app. The seed plans the
current day in Asia/Jakarta time: seeded in the evening, today's wave is already behind schedule and the at-risk
queue fills up, so seed during the day for a realistic live demo.

### Docker

```bash
cp .env.example .env
# set SECRET_KEY: python -c "import secrets; print(secrets.token_hex(32))"
docker compose up -d --build          # web http://localhost:8080 · API http://localhost:8000/api/docs
```

This starts PostgreSQL/PostGIS, NATS, the API (4 workers), the worker (jobs and periodic tasks) and the web app,
runs the migrations and seeds the demo data when `SEED_DEMO=true` (the default in `.env.example`). Optional profiles: `routing` (OSRM car and
motorbike; prepare the Java extract first with `infra/osrm/prepare.sh`), `valhalla` (isochrones), `llm`
(LiteLLM for Gemini; set `GEMINI_API_KEY` and `LLM_ENABLED=true`), `geocoding` (Nominatim), `trackers` (Traccar).

### Driver app

See [driver_app/README.md](driver_app/README.md): `flutter create --platforms=android .` to generate the
Android scaffolding, then `flutter run`, pointing the app at `http://10.0.2.2:8000/api/v1` from the emulator.

### Demo accounts

Password `demo1234` for all: `admin@demo.local`, `ops@demo.local` (operations manager),
`dispatcher@demo.local`, `cs@demo.local` (customer service), `fleet@demo.local` (fleet admin), and drivers
`driver01@demo.local` … `driver12@demo.local` (driver app only).

## Retail procurement and stock-out prevention

The network module is built for Indonesian retail chains: minimarket networks that supply thousands of stores
from regional DCs on fixed delivery days (the Indomaret / Alfamart model), and quick commerce served from dark
stores (the Astro model). The use cases and formulas are in
[docs/PROCUREMENT_USE_CASES.md](docs/PROCUREMENT_USE_CASES.md). In the web app they are under
**Stok & Pengadaan** (Stock & Procurement).

| Use case | What the system does | Where |
| --- | --- | --- |
| UC-01 Weighted demand | Learns weekday, month, payday and event weights per category × region from up to 3 years of sales: Lebaran H-14 … H+7, Ramadan, Nataru, Idul Adha, Imlek, school holidays, cuti bersama and custom events. Weights with little data are pulled toward defaults, and planners can override any weight. The forecast model is trained on event-adjusted demand, so December and Lebaran are no longer forecast too low | Seasonality & calendar page; weekly job |
| UC-02 Stock-out risk | Every 30 minutes and after each stock push, computes the probability that each store × SKU runs out before its next regular delivery, using the weighted forecast and trading hours. Thresholds depend on the ABC class. Each store gets one aggregated alert. Stale stock counts block automatic orders, and the store PIC is asked for a count | Stock-out risk page |
| UC-03 Emergency requests | Orders enough to cover demand until the next regular delivery at the target service level, in whole cases, capped by shelf space and shelf life. Small requests are approved automatically. The source warehouse PIC gets a WhatsApp / e-mail digest, and unacknowledged requests escalate to the manager. Approved requests are batched per cut-off into routed emergency trips | Emergency requests page |
| UC-04 Source selection | Chooses the warehouse for each store × SKU from road distance, stock and DC capacity, at three levels: greedy; min-cost flow (level 1); or an optimization model with drop costs, DC throughput and single sourcing (level 2). Used by daily replenishment and emergency requests, with a stated reason for every choice | Network planning → Warehouse selection |
| UC-05 Transfers | Suggests store ↔ store, dark store ↔ dark store and DC ↔ DC transfers from the forecast risk, and falls back to a transfer when no warehouse can deliver in time | Stock transfers page |
| UC-06 Peak pre-build | Ships volume to stores ahead of peaks (Nataru, Lebaran) and around truck bans or DC closures, within the room stores have. Perishables ship on their own day | Network planning → Peak pre-build |
| UC-07 Purchase orders | Suggests orders per DC × SKU from the combined demand of the stores each DC serves, using an (R, S) review policy with supplier lead time, MOQ, pack size, order days and optional EOQ. A buyer approves before sending. Receipts update stock and re-estimate the supplier's lead time | Purchase orders page |

Each retailer tunes the behaviour in the policy dialog (`/network/procurement/policy`):

- risk thresholds per ABC class;
- trading hours and emergency lead time per site kind (defaults: stores 07:00–22:00 with 12 h, dark stores
  06:00–23:59 with 3 h);
- the auto-approval limit (Rp 5 M);
- service levels, sourcing level and transport costs.

Staff contacts (PIC, manager) are stored on each site. The KPIs of the use-case document are on the Performance tab
of the stock-out risk page: stock-out days, alert recall and precision, emergency volume, forecast error on event
days and DC days of cover.

## PRD coverage

Status: **done** = implemented and exercised by tests or the demo; **partial** = see the note.

| Area | Requirements | Status | Notes |
| --- | --- | --- | --- |
| A. Master data & orders | LG-FR-01 … 05 | done | Order import via API, CSV (dry run) and HMAC-signed OMS webhook; geocoding with confidence, review queue, customer pins, learning from driver drop points |
| B. Service levels | LG-FR-10 … 12 | done | SLA matrix editable with history and optimistic concurrency |
| C. Planning | LG-FR-20 … 26 | done | Waves, capacities, windows, shifts, breaks, skills, priorities, live start positions, locks and drag & drop, P&D, workload balancing, H3 territories, toll / odd-even / truck-ban rules (enforced on serving inside a zone during its hours, not on driving through it) |
| D. Re-optimization | LG-FR-30 … 35 | done | Insertion, cancellation, driver unavailable (now or from a later time), breakdown, road blockage, traffic delay; ≤ 3 stops auto-applied, otherwise approval; next stop frozen 10 min before arrival; one-line explanations |
| E. ETA & risk | LG-FR-40 … 45 | done | LightGBM quantile ETA correction + service-time model, Monte Carlo SLA risk with reason, at-risk queue with actions, tracking link, WhatsApp (Meta Cloud API provider), failed-delivery risk |
| F. Driver app | LG-FR-50 … 55 | done (not compiled here) | Flutter code and unit/widget tests are complete; no Flutter SDK was available to build or run them (see limitations) |
| G. Control tower | LG-FR-60 … 63 | done | Live map, KPIs, alerts, Ask ops (Gemini function calling, keyword fallback) |
| H. Analytics | LG-FR-70 … 73 | done | Metrics, plan-vs-actual replay, weekly report, what-if (drivers, cut-offs, depot location) |
| I. Network model | LG-FR-80 … 83 | done | Sites, inventory snapshots with freshness, H3 service areas, fleet loans |
| J. Store replenishment | LG-FR-90 … 95 | done | Forecast with Indonesian calendar, quantities, multi-DC multi-trip truck routing with temperature compartments, store-to-DC assignment, delivery days, dock slots and load sequence |
| | LG-FR-96 (P2) | partial | Returns and crates are collected at stores on the way back. Purchase orders now exist (UC-07), but supplier pickups are not yet combined with outbound trips |
| | LG-FR-97 (P2) | partial | Cross-dock sites can supply stores, and inbound stock in transit to a DC can be cross-docked when the DC is short; there is no separate inbound flow planner |
| K. Quick commerce | LG-FR-100 … 105 | done | Allocation, substitutes or split, rider assignment and batching, promise engine with area shrink in peaks and rain, dark-store restocking, rider rebalancing |
| L. Network planning | LG-FR-110 … 114 | done | Stock transfers, network design what-if, isochrone coverage, network dashboard, plan explanations |
| Procurement (extension) | UC-01 … 07 ([use cases](docs/PROCUREMENT_USE_CASES.md)) | done | Weighted demand, stock-out risk monitor, emergency requests with approval and escalation, warehouse selection, transfers, peak pre-build, purchase orders (see above) |
| Privacy | UU PDP | done | Consent before the first shift, GPS accepted only on duty (server-enforced), masked phone numbers, aggregate driver views by default, no PII in Gemini prompts |

## Measured performance

Measured on Windows 11, AMD Ryzen 9 4900H (8 cores / 16 threads), 16 GB RAM. The API ran as a single uvicorn
process on SQLite; other unrelated applications were running on the same machine. Production is PostgreSQL with
several API workers, which was not load-tested here.

| PRD requirement | Target | Measured | How |
| --- | --- | --- | --- |
| Planning speed | 1,000 stops × 60 vehicles ≤ 60 s | 45.6 s end to end (45 s solver limit); all 1,000 stops served on 60 routes, 221 after their soft deadline on this synthetic instance | `scripts/bench_planning.py` |
| Re-optimization | insert / cancel / reassign ≤ 30 s | urgent-order insertion ≈ 20 ms, auto-applied | API tests and demo |
| GPS scale | 500 vehicles × 1 ping / 15 s (≈ 34/s), ≤ 5 s map delay | 34 pings/s sustained: p50 17 ms, p95 40 ms, p99 280 ms, 0 errors; the map event is pushed right after the write | `scripts/loadtest.py gps` |
| Network replenishment | 5,000 stores across 10 DCs ≤ 30 min | 15.6 min: forecast and quantities 4.6 min, truck routing 11.1 min; all 5,000 stores served by 1,048 trips of 624 trucks, 87 % average fill; 10 % of visits arrive after the receiving window but inside the 3 h tolerance | `scripts/bench_network.py --time-limit 90 --processes 6` (synthetic West Java network, 30 SKUs, daily deliveries) |
| Quick-commerce allocation | ≤ 2 s p95 at 50 orders/s | p50 18 ms, p95 287 ms, p99 459 ms, 0 errors | `scripts/loadtest.py qc` |
| Inventory freshness | dark stores ≤ 5 min, DCs nightly | Stale flags per site kind; depends on the WMS feed | inventory API |
| Availability | 99.9 % | Not measured: stateless API replicas, health checks, PostgreSQL, single scheduler leader | design |
| Driver app | offline; ≤ 8 % battery per 8 h | Offline outbox and adaptive GPS cadence implemented; battery not measured on a device | design |

Other results on the demo data: demand forecast WAPE ≈ 0.28 on a 7-day holdout; the store-to-DC assignment
optimizer cut weekly transport cost from Rp 6.09 M to Rp 4.41 M. The seed's first stock-out risk run evaluated
1,235 store × SKU series and created 78 emergency requests in 4.3 s.

## Known limitations

- **Not built or run here:** the Flutter driver app (no Flutter SDK on the build machine), the Docker images (the
  Docker daemon was not running; `docker compose config` validates), and the web app in a real browser (it is
  covered by a production build and 1,250+ unit and jsdom render/interaction tests, but MapLibre/WebGL rendering and real drag & drop were not
  seen).
- **External services were not exercised against real instances:** OSRM (including the custom motorbike
  profile), Valhalla, Nominatim, LiteLLM/Gemini, WhatsApp Cloud API (customer and staff templates), SMTP e-mail,
  Traccar and BMKG. Each has a fallback, and the system works without them.
- **Throughput numbers come from a single process on SQLite.** The PostgreSQL + multi-worker deployment (row locks,
  NATS event fan-out, advisory-lock scheduler) is designed for higher load but was not load-tested. The
  procurement migration (`0002`) was applied on SQLite and rendered to PostgreSQL SQL offline, but not run
  against a PostgreSQL server.
- **Procurement scope:** one retailer per deployment (the policy, calendar and weights apply to all its sites).
  Emergency trips are planned as if trucks were free; they are not checked against the trucks' regular trips
  that day.
- **Restriction zones** constrain serving stops inside a zone during its active hours. They do not prevent routes
  from driving through a zone, because matrix-based routing has no road-level path control.
- **Partially implemented P2 items:** LG-FR-96 and LG-FR-97 (see coverage).
- No git history: the project directory is not a repository yet.
