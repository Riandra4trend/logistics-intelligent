# Backend (FastAPI)

API, background jobs and optimizers of Logistics Intelligent. Architecture and flows:
[`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md); REST/WebSocket contract: [`../docs/API.md`](../docs/API.md).

## Requirements

- Python 3.12+ (the Docker image uses 3.12; developed and tested on 3.14 on Windows 11)
- No database server for development: SQLite is used automatically (`data/app.db`)
- PostgreSQL 16 (+ PostGIS image) for production; set `DATABASE_URL=postgresql+psycopg://user:pass@host/db`

## Run locally

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows; on Linux/macOS: source .venv/bin/activate
pip install -r requirements-dev.txt

python -m app.seed --reset --live # Bandung demo depot + network module, 14 days of delivery history, today's wave published
uvicorn app.main:app --port 8000  # API docs at http://localhost:8000/api/docs
```

In development the API process also runs queued jobs and the periodic tasks. In production run them in a
separate process with `python -m app.worker` and `SCHEDULER_ENABLED=false` on the API nodes (see
`../docker-compose.yml`).

Seed options: `--history N` days of simulated delivery history (default 14; it is planned with the real
planner), `--network-history N` days of store sales for the network module (default 760, about two years, so
month and Lebaran / Nataru weights can be learned), `--no-network` to skip the multi-warehouse demo, `--live` to
plan, publish and start today's first wave. With the network module the seed also learns the seasonality
weights, runs the stock-out risk monitor (which opens emergency requests) and suggests purchase orders. The full
`--reset --live` seed took 144 s on the test machine.

Demo accounts (password `demo1234`): `admin@demo.local`, `ops@demo.local`, `dispatcher@demo.local`,
`cs@demo.local`, `fleet@demo.local`, drivers `driver01@demo.local` … `driver12@demo.local`.

## Configuration

Settings come from environment variables or `backend/.env` (see `../.env.example` for the full list).

| Variable | Default | Purpose |
| --- | --- | --- |
| `ENV` | `dev` | `prod` enforces a real `SECRET_KEY` and disables placeholder integration secrets |
| `DATABASE_URL` | SQLite `data/app.db` | PostgreSQL URL in production |
| `SECRET_KEY` | dev value | JWT and URL signing; ≥ 32 random characters in production |
| `CORS_ORIGINS`, `PUBLIC_BASE_URL` | localhost | Web origin(s); base of customer tracking links |
| `ROUTING_PROVIDER`, `OSRM_CAR_URL`, `OSRM_MOTORBIKE_URL`, `VALHALLA_URL` | `auto`, unset | Road routing; haversine model when unset |
| `GEOCODER`, `NOMINATIM_URL` | `builtin` | Geocoding |
| `LLM_ENABLED`, `LLM_BASE_URL`, `LLM_API_KEY` | off | Gemini via LiteLLM; templates when off |
| `WHATSAPP_PROVIDER`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | `log` | Customer notifications and staff messages (template `lg_staff_alert`) |
| `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_STARTTLS` | `log`, 587, STARTTLS on | Staff e-mail: emergency requests, escalations, stock-count requests, purchase orders. `log` records the message without sending |
| `NETWORK_NIGHTLY_ENABLED`, `NETWORK_NIGHTLY_HOUR` | true, 1 | Nightly network jobs after this local hour (Asia/Jakarta): 14-day forecast, purchase-order review, seasonality learning on Sundays |
| `NATS_URL` | unset | Event fan-out between API instances |
| `SOLVER_PROCESSES` | 2 | OR-Tools worker processes |
| `SCHEDULER_ENABLED`, `RUN_JOBS_IN_PROCESS` | true | Periodic tasks / in-process jobs (disable on API nodes when a worker runs) |
| `REOPT_AUTO_APPLY_MAX_STOPS`, `FREEZE_NEXT_STOP_MIN` | 3, 10 | Change control (LG-FR-33) |
| `WEATHER_PROVIDER`, `BMKG_URL` | `none` | Rain feature for ETA and quick-commerce promises |

## Tests and lint

```bash
python -m pytest -q          # 88 tests: units, solver, end-to-end API flows, network module, procurement, analytics
python -m ruff check app tests scripts
```

Tests use throw-away SQLite files, solve in-process and use the heuristic ETA model, so they need no services.
`tests/test_procurement_units.py` checks the formulas against the worked examples in
`../docs/PROCUREMENT_USE_CASES.md` (risk 93.8 %, 2 cases, sourcing costs Rp 251,200 / 215,200 / 207,000).

## Benchmarks and tools

| Command | What it measures |
| --- | --- |
| `python scripts/bench_planning.py --stops 1000 --vehicles 60 --time-limit 45 [--pyvrp]` | Batch planning NFR (1,000 stops × 60 vehicles ≤ 60 s); optional PyVRP comparison |
| `python scripts/bench_network.py --stores 5000 --dcs 10 --skus 30 --time-limit 90 --processes 6` | Nightly replenishment NFR (≤ 30 min) on a synthetic West Java network in a temporary SQLite file |
| `python scripts/loadtest.py gps --rate 34 --seconds 30` | GPS ingest (500 vehicles × 1 ping / 15 s) against a running API |
| `python scripts/loadtest.py qc --rate 50 --seconds 20` | Quick-commerce allocation (≤ 2 s p95 at 50 orders/s) against a running API |
| `python scripts/simulate_fleet.py --speed 20 --drivers 12` | Drives today's published routes through the driver API: pings, arrivals, POD photos, COD, failures, breaks |

## Database migrations

SQLite development databases are created from the models at startup. PostgreSQL uses Alembic, applied by the
container entrypoint:

```bash
alembic upgrade head
alembic revision --autogenerate -m "describe the change"   # after changing models; review the script
alembic check                                               # models and migrations agree
```

A SQLite development database created from the models before migration `0002` (procurement; 54 tables, no
`alembic_version` table) does not get the new columns from `create_all`. Either reseed it with
`python -m app.seed --reset --live`, or keep its data and upgrade it:

```bash
alembic stamp 0001      # it already has the initial schema
alembic upgrade head    # adds the procurement tables and columns
```

## Layout

```
app/
  api/            routers (auth, master, orders, planning, driver, monitor, public, ws, network/)
  core/           config, db (engines, sessions, SQLite write queue), deps (auth, roles), i18n, events, errors
  models/         SQLAlchemy models (master, orders, routing, tracking, network)
  schemas/        Pydantic request bodies
  services/
    planning/     problem builder, OR-Tools and PyVRP solvers, process-pool runner, insertion, simulation
    eta/          LightGBM quantile ETA model, service-time model, risk engine
    network/      forecast, replenishment, truck routing, assignment, quick commerce, planning, seed data;
                  procurement: calendar_id, seasonality, stockout_risk, requests, sourcing, prebuild,
                  procurement (purchase orders), policy, notify, automation (periodic steps), kpis
    reopt.py      live re-optimization and change control
    tracking.py   GPS ingest and live vehicle state
    driver_events.py, pod.py, alerts.py, analytics.py, ask_ops.py, explain.py, llm.py, notifications.py, …
  seed.py         demo data
  worker.py       jobs + scheduler process
alembic/          migrations
scripts/          benchmarks, load tests, fleet simulator
tests/            pytest suites
```
