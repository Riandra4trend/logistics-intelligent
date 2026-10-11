# Contract notes (web ↔ docs/API.md)

`src/api/types.ts` is a verbatim copy of every TypeScript block in `docs/API.md` (only change: the `export`
keyword), re-synced after each contract update. Shapes the contract only describes inline in endpoint tables are
transcribed in `src/api/payloads.ts`.

The contract was revised to resolve most earlier findings: backend changes were made, and the remaining
behaviours were documented in `docs/API.md`. This file keeps the client behaviour and assumptions that still
apply, plus the history of resolved items (**R**) for the backend author.

Legend: **A** assumption (contract silent / ambiguous) · **D** client behaviour worth knowing · **R** resolved
(contract and backend now agree; kept for history).

## Still applicable

| # | Kind | Where | Web behaviour |
| --- | --- | --- | --- |
| 0.1 | D | Query strings | Arrays are sent comma-joined; null / undefined / empty values are omitted; `at_risk` and `include_stops` only when `true` (contract §0). |
| 0.2 | A | 422 `details.fields[].loc` | A leading `body` / `query` / `path` element is dropped if present and the rest joined with `.` (`items.0.qty`) to highlight form fields; several messages for one field are joined with `; `. |
| 0.4 | D | 401 handling | All concurrent 401s share ONE `POST /auth/refresh`; each request is retried once. A request that fails after another one rotated the token is retried without a new refresh. Across tabs refreshes are serialized with the Web Locks API and the stored refresh token is re-read inside the lock (rotating tokens are never spent twice); signing out in one tab ends the session in the others. Rejected refresh (401, defensively also 400/403/422) → logout; network errors / 5xx keep the session. |
| 0.6 | D | API unreachable | A 5xx **without** the `ApiError` envelope (the Vite dev proxy answers `500 text/plain` when the backend is down) shows the offline banner instead of an API error. |
| 0.7 | D | `Accept-Language` | Sent on every request. Switching language refetches all queries and fires `PATCH /auth/me { locale }` (errors ignored). English UI text is a lazily loaded chunk. |
| 0.9 | A | Depot access | `admin` / `ops_manager` with empty `depot_ids` see every depot returned; other roles are additionally filtered by `user.depot_ids` client-side. A 403 on `GET /depots` (no longer expected) falls back to `user.depot_ids`. |
| 4.6 | D | Route caches | Responses of lock / move-stop / resequence are written into every cached copy of those routes (detail, lists, plan detail). |
| 5.2 | D | Change-control constants | ≤ 3 touched stops, 10-minute freeze, 15-minute expiry (contract §5) are shown in explanatory text; they are constants in `pages/exceptions/excUtils.ts`, so keep them in sync if the server changes them. |
| 6.2 | D | `GET /public/track/{token}` | Polled every `max(10, refresh_after_s)` s; polling stops on 404 / 410 and once delivered or cancelled. Times are rendered in `PublicTracking.timezone`. |
| 8.2 | D | WebSocket | `ping` every 25 s; a socket silent for 62.5 s is recycled; reconnect with exponential backoff + jitter (0.5–1 s … 30 s); every live snapshot is refetched after a reconnect; the socket reconnects with the new token after each refresh. Close `4401` → refresh, then reconnect; `4403` → stop (a depot switch or a new token tries again). Fallback kept for proxies that reject the upgrade: a socket closing before it ever opened triggers a refresh when the token is expired or after 3 consecutive failures. |
| 8.3 | D | `subscribe` | Sent when the depot changes on an open socket; the server's new `hello` is ignored. |
| 8.4 | A | Frames | `depot_id` targets caches; a `vehicle.updated` without `depot_id` only patches snapshots containing that vehicle; unknown frame types are ignored; `route.updated` refetches a route only when the cached `version` is older, and refreshes route lists that do not know the route yet. |
| 8.6 | A | `ask-ops` | `history` = previous answered turns (last 20, each clipped to 2000 characters), excluding the current question and failed turns; `depot_id` always sent; any `source` other than `gemini` is shown as fallback; `tool_calls` treated as opaque JSON. |
| 10.11 | D | Coverage | Per-site "share of demand within X min" is computed client-side from the returned isochrones and demand cells (labelled as computed). |
| 10b.1 | D | Procurement | The policy dialog edits percentages (0–100) and sends ratios; ranges, warning < critical and closing after opening are checked client-side. KPI periods (4 / 8 / 13 weeks) end today in Asia/Jakarta. A request drawer lists the messages sent to its source warehouse (`site_id` = source; one digest covers several requests); a PO drawer lists those with `ref_id` = the PO. Messages with `provider: 'log'` are labelled "logged only". `stockout_risk.updated` invalidates risks and network alerts; `replenishment_request.*` and `purchase_order.updated` also refresh the message lists. |
| D.1 | D | Dev setup | The backend builds `Order.tracking_url` from its `public_base_url` setting (default `http://localhost:5173`). When port 5173 is taken, Vite starts this app on another port: point the setting at the actual web origin. |

## Resolved (contract and backend aligned)

| # | Topic | Resolution |
| --- | --- | --- |
| 0.3 | Refresh with an unusable token | R: `401 invalid_token` for any unusable token (422 only when the field is missing). Verified live. |
| 0.5 | `/health` path | R: `/api/v1/health`. |
| 0.8 | `GET /depots` for cs | R: allowed for every staff role. |
| 0.10 | Roles vs server | R: roles table aligned with the server (depot create/deactivate admin-only, PATCH admin + fleet_admin; shifts writable by dispatcher; what-if admin/ops/dispatcher; ETA training admin/ops; fleet-loan request/return incl. fleet_admin, approve/reject admin/ops). `src/auth/permissions.ts` follows it (`depotEdit`, `depotLifecycle`, `shifts`, `whatIf`, `etaTrain`, `fleetLoanRequest`, `fleetLoanDecide`). |
| 0.11 | Request limits | R: documented in contract §0 "Request limits"; mirrored as client validation. |
| 0.12 | Localized server texts | R: all server texts follow `Accept-Language` (jobs use the starter's language); the UI shows them as-is (timeline labels still fall back to client labels if a raw event type arrives). |
| 1.1 | `PATCH /users/{id}` body | R: documented (incl. `email`). |
| 1.2 | User rules | R: documented. |
| 1.3 | Password rule | R: ≥ 8 characters; wrong `current_password` → 422 on that field. |
| 2.1 | Create bodies | R: documented per resource. |
| 2.2 | Vehicle / driver deactivation | R: documented (inactive, driver login deactivated, 409 with a live route); the UI labels the action "Nonaktifkan". |
| 2.3 | Shift PATCH / DELETE rules | R: documented. |
| 2.4 | Bulk shifts | R: `skipped[].reason_code` (`driver_inactive` / `overlapping_shift`) + localized `reason`; `vehicle_by_driver` values may be `null`. The bulk dialog offers "no vehicle" per driver. |
| 2.5 | SLA concurrency / history | R: `expected_version` → 409 `version_conflict`; deactivation writes history. The SLA editor sends the version it started from; conflicts use the global version-conflict handling (refetch + explanation). |
| 2.6 | Restriction-zone schedules | R: documented. |
| 2.7 | Driver unavailable `from` | R: honoured (immediate vs later today, P&D moved together, hand-over at the last kept stop); another day → 422 on `from`. The form validates "today" client-side and explains the rules. |
| 2.8 | Vehicle breakdown | R: `occurred_at` / `reason` stored; status → `maintenance` documented (the form warns). |
| 3.1 | Multipart field names | R: documented. |
| 3.2 | Clearing an order window | R: PATCH accepts `null`; `dropoff` / `pickup` replaced as a whole. The edit dialog now clears a window by emptying the field (sends `null`). |
| 3.3 | POD URLs / `blur_score` | R: signed relative URLs; `blur_score` = sharpness for photos (ink measure for signatures). |
| 3.4 | `failure_reason` | R: typed `FailureReason`. |
| 3.5 | Lookup semantics | R: documented. |
| 3.6 | Notify outcome | R: documented (`skipped` / `failed` on 2xx); the UI shows them as warning / error. |
| 4.1 | `move-stop` `to_position` | R: documented (excludes the moved and cancelled stops; P&D partners move together; moved stop locked). |
| 4.2 | Compare `delta` | R: `delta = b − a` documented; the UI still computes its own deltas from `a` / `b`. |
| 4.3 | Live re-optimization | R: `date` must be today (422), locked routes never re-optimized, manual runs need approval. The UI keeps sending explicit unlocked `route_ids` and disables the action for other dates. |
| 4.4 | Plan lifecycle | R: documented. |
| 4.5 | Extra params | R: `PlanParams.include_breaks`, `ReplenishmentPlan.params.include_backhaul` / `ignore_delivery_days` are in the contract. |
| 5.1 | At-risk actions | R: `result` = `applied` / `proposed` / `no_change` / `failed` / `sent`; optional `template`. The UI sends `template: 'custom'` with a message, else `eta_changed`, and keeps a decision card only for `proposed`. |
| 5.3 | `/at-risk` cap | R: documented (≤ 50 items, fractional delay). |
| 6.1 | `PublicTracking.timezone` | R: added; the public page renders times in it. |
| 8.1 | WebSocket auth failures | R: the server accepts then closes with `4401` / `4403` (verified live: invalid token → 4401). |
| 8.5 | `capacity_used_pct` unit | R: 0..100 documented. |
| 9.1–9.5 | Analytics semantics | R: `within_10_min_pct` 0..1, efficiency = planned / actual, `/analytics/routes` anonymization, replay event types, weekly `week_start` normalization documented. |
| 10.1 / 10.2 | Calendar PUT / promotions list | R: documented. |
| 10.3 | Nullable ids in job results | R: confirmed. |
| 10.4 | Service-area layers | R: layer key, `demand_weight: null`, DELETE across layers and auto behaviour documented. |
| 10.5 | Replenishment | R: qty-0 lines, approve / explain rules, unserved reason codes documented; delivery-day filtering + `ignore_delivery_days` + `not_scheduled_today` added. The create dialog offers "deliver to every store"; the plan detail shows the new metric and explains `solve_time_s` (longest per source). |
| 10.6 | Forecast runs list | R: `GET /network/forecasts?limit=` added. The forecasts page lists server runs; the per-browser list remains only as a fallback / bridge until the list refetches. |
| 10.7 | `serviceable_radius_km` | R: documented as already shrunk. |
| 10.8 | Scenario units / source | R: units documented; `NetworkScenario.explanation_source` added and shown. |
| 10.9 | Quick-commerce codes and rules | R: reason codes, status transitions and the rain rule documented. |
| 10.10 | Transfer suggestions | R: replacement of undecided suggestions documented. |
| 10.12 | Fleet-loan rules | R: documented (home site required, destination ≠ home site, roles). |
| 10.13 | Planning units | R: documented. |
