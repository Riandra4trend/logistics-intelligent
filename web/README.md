# LG Control Tower (web)

Control-tower web application for **Logistics Intelligent Delivery & Fleet Optimization** (PRD 4):
live fleet map, wave planning board, exception handling, orders and customer service, master data,
analytics, the multi-warehouse network module and procurement with stock-out prevention
([`../docs/PROCUREMENT_USE_CASES.md`](../docs/PROCUREMENT_USE_CASES.md), use cases `UC-xx`), plus the public
customer tracking page.

- Product requirements: [`../docs/PRD.md`](../docs/PRD.md) (requirement IDs `LG-FR-xx`)
- REST / WebSocket contract (single source of truth): [`../docs/API.md`](../docs/API.md)
- Assumptions made where the contract is silent or ambiguous: [`CONTRACT_NOTES.md`](CONTRACT_NOTES.md)

## Stack

Vite 7 · React 18 · TypeScript 5.9 (`strict`) · React Router 6 · TanStack Query 5 · Tailwind CSS 4 ·
MapLibre GL JS 5 (+ `pmtiles`) · Recharts 3 · h3-js 4 · @dnd-kit · lucide-react · Vitest 4.

## Setup

Requirements: Node ≥ 20.19 (developed on Node 24), npm.

```bash
cd web
npm install
cp .env.example .env        # optional, defaults work for local development
npm run dev                 # http://localhost:5173
```

The dev server proxies `/api` (REST **and** the WebSocket at `/api/v1/ws`) to the FastAPI backend on
`http://localhost:8000`. Start the backend separately (see `../backend`). If port 5173 is already taken, Vite
starts on the next free port; the backend builds customer tracking links (`Order.tracking_url`) from its
`public_base_url` setting (default `http://localhost:5173`), so point that setting at the actual web origin. Demo accounts from the contract:
`admin@demo.local`, `ops@demo.local`, `dispatcher@demo.local`, `cs@demo.local`, `fleet@demo.local`
(password `demo1234`); driver accounts (`driver01@demo.local` …) are redirected to a page telling them to use
the Android app.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with the `/api` proxy (`ws: true`) |
| `npm run typecheck` | `tsc --noEmit` for the app (incl. tests) and for `vite.config.ts` |
| `npm run build` | `tsc --noEmit` (app + config) then `vite build` → `dist/` |
| `npm run preview` | Serves `dist/` on :4173 with the same `/api` proxy |
| `npm test` | Vitest unit tests (`vitest run`) |
| `npm run test:watch` | Vitest in watch mode |

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE` | `/api/v1` | REST base path or absolute URL. The WebSocket URL is derived from it (`http→ws`, `https→wss`); for a relative base the page origin is used. |
| `VITE_MAP_STYLE_URL` | `https://tiles.openfreemap.org/styles/liberty` | MapLibre style. A `pmtiles://…` URL (self-hosted basemap archive) gets a minimal built-in vector style; the `pmtiles` protocol is registered so any style may reference `pmtiles://` sources. If the style cannot load, maps fall back to a plain background and data layers still render. |
| `DEV_PROXY_TARGET` | `http://localhost:8000` | Dev/preview server only (not bundled): target of the `/api` proxy. |

## Page map

| Route | Page | Requirements | Roles (read) |
| --- | --- | --- | --- |
| `/login` | Sign in | Auth | everyone |
| `/control-tower` (`?panel=vehicles\|alerts\|workload`) | Live map (vehicles by status with heading, route lines, stops by status with SLA-risk ring), legend, filters, vehicle / stop panels, KPI strip, driver workload, open alerts with acknowledge / resolve | LG-FR-60, 61, 62 | admin, ops_manager, dispatcher, cs (read), fleet_admin (read) |
| `/planning` (`?tab=plan\|live\|shadow`, `?route=<id>`) | Planning board: waves, plan params, progress, plan metrics, route columns with drag & drop (`move-stop` with `expected_versions`), locks, re-optimise unlocked, publish / discard, unassigned drawer, map split view; live routes of the day with live re-optimisation; shadow planning (manual CSV + side-by-side comparison) | LG-FR-20, 21, 22, 24, 25, 26, 30, 33 | admin, ops_manager, dispatcher |
| `/exceptions` (`?tab=at-risk\|approvals\|geocode\|actions`) | At-risk queue with one-click suggested actions, re-optimisation approvals + history, geocode review with pin picker and search suggestions, driver unavailable / vehicle breakdown → proposal | LG-FR-42, 32, 33, 05 | admin, ops_manager, dispatcher |
| `/orders` | Order list with filters | LG-FR-04, 10 | admin, ops_manager, dispatcher, cs (read) |
| `/orders/new` | Create order (pin picker, P&D, window, items, COD) | LG-FR-04, 05 | admin, ops_manager, dispatcher |
| `/orders/import` | CSV import wizard (dry run → commit) | LG-FR-04 | admin, ops_manager, dispatcher |
| `/orders/:orderId` | Order detail: ETA, risk, route, timeline, POD, notifications, actions | LG-FR-04, 05, 41, 43, 44, 52 | admin, ops_manager, dispatcher, cs |
| `/cs` | Customer-service lookup with live ETA | LG-FR-43 (CS persona) | admin, ops_manager, dispatcher, cs |
| `/ask` | Ask ops chat (Gemini function calling) | LG-FR-63 | admin, ops_manager, dispatcher (aggregate) |
| `/master/depots` | Depots: opening hours, docks, waves, location | LG-FR-01 | admin (create / deactivate / edit), fleet_admin (edit); ops_manager, dispatcher (R) |
| `/master/vehicles` | Vehicles: capacities, costs, compartments, restrictions | LG-FR-02 | same as depots |
| `/master/drivers` | Drivers: skills, vehicle types, hours, breaks, home area, login | LG-FR-03 | same as depots |
| `/master/shifts` | Shifts by date, bulk creation (per-driver vehicle or none) | LG-FR-03 | admin, fleet_admin, dispatcher (RW); ops_manager (R) |
| `/master/service-types` | SLA matrix editor + history | LG-FR-10, 11, 12 | admin, ops_manager (RW); dispatcher, cs, fleet_admin (R) |
| `/master/zones` | Restriction zones (map drawing / GeoJSON, schedules) | LG-FR-26 | same as depots |
| `/master/users` | Users | Auth (admin) | admin (RW), ops_manager (R) |
| `/analytics` (`?tab=overview\|drivers\|routes\|eta\|weekly\|whatif`) | KPIs, daily charts, failure reasons, drivers (anonymised for dispatchers), routes with replay links, ETA accuracy + model, weekly report, what-if | LG-FR-70, 72, 73 | admin, ops_manager, dispatcher, fleet_admin; what-if: admin, ops_manager, dispatcher; ETA retraining: admin, ops_manager |
| `/analytics/replay/:routeId` | Plan-vs-actual replay | LG-FR-71 | same as analytics |
| `/network` | Network dashboard | LG-FR-113 | admin, ops_manager (RW); dispatcher, fleet_admin (R) |
| `/network/sites`, `/network/skus` | Sites (kind-specific editor) and SKUs | LG-FR-80 | network |
| `/network/inventory` | Inventory with freshness | LG-FR-81 | network |
| `/network/service-areas` | H3 service areas editor | LG-FR-82 | network |
| `/network/replenishment`, `/network/replenishment/:planId` (`?tab=trips\|docks\|lines\|unserved`) | Replenishment plans, metrics, trips + map, dock Gantt, load sequence, lines, approve, explain | LG-FR-90, 92, 95, 104, 114 | network |
| `/network/forecasts` | Demand forecasts with bands | LG-FR-91 | network |
| `/network/planning` (`?tab=assignment\|days\|sourcing\|prebuild`) | Store-to-DC assignment and delivery-day optimisation (job → changes → apply); warehouse selection dry run comparing greedy / level 1 / level 2 with costs and reasons; peak pre-build plans (job → daily chart → apply) | LG-FR-93, 94; UC-04, 06 | network |
| `/network/quick-commerce` (`?tab=orders\|map\|riders`, `?site=`) | Dark-store cards, live order board with allocation details, promise checker map, test orders, riders, batches + dispatch, conditions, rider rebalancing | LG-FR-100 … 105 | network (dispatcher: QC operations) |
| `/network/transfers` | Inter-site stock transfers | LG-FR-110 | network |
| `/network/scenarios` | Network design what-if + explanation | LG-FR-111, 114 | network |
| `/network/coverage` | Isochrones over the H3 demand heatmap | LG-FR-112 | network |
| `/network/fleet-loans` | Shared fleet pool loans | LG-FR-83 | network (R); request / return: admin, ops_manager, fleet_admin; approve / reject: admin, ops_manager |
| `/network/stock-risk` (`?tab=risks\|performance`, `?severity=`, `?site=`, `?abc=`, `?stale=1`, `?resolved=1`, `?weeks=`) | Stock-out risk per store × SKU with the weights that explain the demand, day-by-day drawer, manual request, run the monitor, policy dialog; KPIs (stock-out days, alert recall / precision, emergency volume, forecast error on event days, DC days of cover) | UC-02, KPIs | network |
| `/network/requests` (`?status=`, `?site=`, `?source=`) | Emergency requests: approve / reject / acknowledge / cancel / mark delivered, dispatch now, manual request, policy dialog; drawer with the quantity formula, timeline and messages to the source warehouse | UC-03, 04, 05 | network |
| `/network/purchase-orders` (`?tab=orders\|suppliers`, `?status=`, `?dc=`, `?supplier=`) | PO suggestions, line edits, approve, send, receive (partial), cancel, messages to the supplier; supplier catalog (lead time, MOQ, pack, price, order days) | UC-07 | network |
| `/network/seasonality` (`?tab=weights\|calendar`, `?category=`, `?region=`, `?event=`, `?year=`) | Learned demand weights per scope with overrides, event curves around Lebaran / Nataru / Idul Adha / Imlek / Ramadan, relearn job; Indonesian event calendar (holidays, cuti bersama, truck bans, DC closures, custom events) | UC-01 | network |
| `/track/:token` | Public tracking (no login, mobile-first) | LG-FR-43 | public |
| `/driver` | "Use the Android app" page for the `driver` role | LG-FR-50 … 55 (app) | driver |
| `*` | 404 inside the shell; render errors are caught by route error boundaries | | |

Navigation is grouped as **Operasional / Data Master / Analitik / Jaringan / Stok & Pengadaan** and hides every page the
signed-in role cannot use (`src/auth/permissions.ts` transcribes the roles table of the contract); routes
are guarded too, so a hidden page opened by URL shows a "no access" message.

## Architecture

```
src/
  api/          client.ts (fetch wrapper, refresh single flight), session.ts, connectivity.ts,
                types.ts (contract, verbatim), payloads.ts (endpoint-table shapes), keys.ts (query keys),
                queryClient.ts (global error policy), ws.ts + wsHandlers.ts + WsProvider.tsx (WebSocket),
                hooks/<domain>.ts (TanStack Query hooks for every endpoint)
  auth/         AuthProvider, guards, role matrix, post-login redirect sanitising
  context/      DepotContext (selected depot, operating date, depot time zone)
  components/   ui/ (buttons, forms, tables, dialogs, toasts, badges, metrics…), map/ (BaseMap + layers),
                layout/ (shell, sidebar, top bar), domain/ (status badges, pickers, re-opt proposal view)
  i18n/         typed dictionaries: locales/id (default) + locales/en, one namespace file per area
  lib/          format (IDR, numbers, dates in a time zone), time (zone conversion), status colours,
                polyline codec, geo + h3 helpers, hooks
  pages/        one folder per area (see page map)
```

### Cross-cutting behaviour

- **API client** (`src/api/client.ts`): typed `api.get/post/put/patch/delete/upload`; sends
  `Authorization` and `Accept-Language` on every request; parses the contract `ApiError` envelope into
  `ApiRequestError` (`status`, `code`, localized `message`, `fieldErrors` from 422 `details.fields`).
  On 401 all concurrent callers share **one** in-flight `POST /auth/refresh` and retry once; a rejected
  refresh clears the session and redirects to `/login?next=…` (the `next` path is sanitised against open
  redirects). Refreshes are serialized across browser tabs (Web Locks) so a rotating refresh token is never
  spent twice, and signing out in one tab signs out the others. Network failures and proxy/gateway errors switch on the offline banner, which probes the API
  and refetches failed queries when it is back.
- **Global error policy** (`src/api/queryClient.ts`): every mutation error is toasted with the server
  message; `409 version_conflict` and `stale_proposal` refetch the affected data and explain that it changed;
  `409 stop_frozen` explains the 10-minute freeze of the driver's next stop; 422 errors are also mapped onto
  form fields. Destructive actions always ask for confirmation.
- **WebSocket** (`src/api/ws.ts`): `GET /api/v1/ws?token=…&depot_id=…` with exponential backoff + jitter,
  `ping` every 25 s (a silent connection is recycled), `subscribe` on depot change, reconnect with the fresh
  token after every refresh. Close code `4401` refreshes the token before reconnecting, `4403` stops
  (forbidden depot / role); a handshake that is rejected before the socket opens also triggers a refresh when
  the token is expired or the rejection repeats. Frames patch the TanStack Query cache in place (`src/api/wsHandlers.ts`):
  vehicle positions, stops, routes, plans, alerts, proposals, KPIs, orders, quick-commerce, stock-out risks,
  emergency requests and purchase orders. After a reconnect
  every live snapshot is refetched. The top bar shows the connection state.
- **Depot context**: depot selector (accessible depots only) and operating date (defaults to *today in the
  depot time zone*, follows midnight). Every timestamp is rendered in the depot (or site) time zone with
  `Intl.DateTimeFormat({ timeZone })`; money is `Intl.NumberFormat('id-ID', { style: 'currency',
  currency: 'IDR', maximumFractionDigits: 0 })`.
- **i18n**: Indonesian (default) and English; every visible string goes through a typed `t()` (unknown keys
  are compile errors; the English dictionary must have exactly the same keys). The choice is persisted in
  `localStorage` and sent as `Accept-Language`; switching language refetches server-localized data.
- **Status colours** are defined once in `src/lib/status.ts` and reused by the map, tables, badges and
  legends (vehicle, stop, SLA-risk thresholds < 0.3 / 0.3–0.6 / ≥ 0.6, plus every other status enum).
  Routes use the `color` returned by the API.

## Design notes

Design read: operations console for dispatchers, operations managers, CS and fleet admins; dense and
data-first; light theme; ENERGY 1 / RHYTHM 1 / MOTION 1 (hover/transition states only).

| Decision | Reason |
| --- | --- |
| Slate neutrals + a single blue accent | Status colours carry meaning on the map; the chrome stays neutral so they stand out. |
| Dark sidebar, light work area | Separates navigation from data at a glance on large ops screens. |
| 14 px base, 12 px secondary, tabular numerals | Dense tables and KPIs stay readable and numbers align in columns. |
| Sentence-case labels, no decorative uppercase | Calmer hierarchy; labels never compete with values. |
| Bordered cards without shadows; shadows only on floating layers | Elevation is reserved for things that float (menus, dialogs, toasts). |
| Icons only where they identify a domain object (truck, route, package…) | Faster scanning of the navigation and toolbars. |
| Maps full-bleed with list alternatives | Dispatchers live on the map; every map selection is also possible from a keyboard-accessible list. |
| Public tracking page mobile-first | Customers open it from WhatsApp on phones. |

Dark mode is not implemented (optional in the brief).

## Security notes

- The access token lives in memory only; the refresh token is stored in `localStorage` so a reload can resume
  the session. This is readable by any script on the origin (XSS); an httpOnly cookie would be safer but the
  v1 contract returns tokens in the response body. Mitigations: no third-party scripts, no HTML injection
  (`dangerouslySetInnerHTML` / `Popup.setHTML` are not used), logout revokes the refresh token.
- Upstream advisories on the versions pinned by the brief: MapLibre GL JS ≤ 6.4 (`DOM.sanitize` XSS bypass,
  only reachable through HTML popups/attribution, which this app does not feed with user data) and React
  Router ≤ 7.17 (open redirect via backslash paths: the post-login `next` parameter is sanitised and never
  passed unchecked to `navigate`). Upgrading to MapLibre ≥ 6.5 / React Router ≥ 7.18 removes them.

## Tests

`npm test` runs 41 Vitest files (1,250+ tests, about 25 s). Foundation suites: polyline decoder (precision 5, truncation, round trip), IDR / number /
time-zone formatting and zone conversion, risk → colour mapping and status palettes, the 401 refresh
single-flight logic (concurrent requests, rotated tokens, rejected / network-failed refresh, session resume),
the WebSocket frame → cache reducer (every frame type), WebSocket URL / backoff helpers, the role matrix and
redirect sanitising, i18n dictionary integrity (prefix ownership, no duplicates, same keys and placeholders
in both languages), geo / H3 / time helpers, plus page-level logic tests where pages have non-trivial pure
logic.

**Page render smoke test** (`src/test/pages.smoke.test.tsx`, jsdom): because the backend is not available in
CI, every routed page is rendered with contract-typed fixture data (`src/test/fixtures.ts`, type-checked
against `src/api/types.ts`) injected into the TanStack Query cache, for **every role allowed to open it** and
in three data modes (full data, empty lists, still loading). A case fails on a render exception, on any React
`console.error` (missing keys, invalid DOM nesting…) and on `undefined` / `NaN` / `null` leaking into the
markup. The app shell (sidebar + top bar) is rendered for every staff role. MapLibre is mocked (no WebGL in
jsdom); effects do not run in this test, so map / WebSocket behaviour is covered by the unit tests instead.

Page-level suites live next to the pages: pure logic (drag & drop positions, plan comparison, replay
interpolation, chat history, what-if validation, service-area edits, scenario models…), extra render tests of
dialogs / tabs / states the smoke test does not reach, and jsdom interaction tests that click through flows and
assert the exact request bodies sent to a stubbed API (planning, exceptions, master data).

The backend is not required for `npm run build` or `npm test`. During development the client, WebSocket
manager and pages were additionally checked against the running backend with read-only calls (login,
concurrent 401 → single refresh → retry, 422 field mapping, WebSocket hello / ping → pong through the dev
proxy).
