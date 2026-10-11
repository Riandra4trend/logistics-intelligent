# Contract notes — driver app vs `docs/API.md`

Everything the driver app assumes beyond (or interprets in) `docs/API.md`
sections 0, 1, 2, 4, 6 and 7. `docs/API.md` itself was not modified. Items
marked **[backend]** were checked against the current backend implementation
(`backend/app/api/driver.py`, `services/driver_events.py`,
`services/tracking.py`, `services/planning/service.py`).

## Transport / auth

1. **Base URL** includes the prefix: default `http://10.0.2.2:8000/api/v1`
   (Android emulator → host). Paths are appended as in the contract
   (`/auth/login`, `/driver/route`, …).
2. **Accept-Language** is sent on every request with the app language
   (`id` default, `en`). Server messages (`error.message`, event result
   messages) are shown as-is when present.
3. **Errors**: the `{error: {code, message, details}}` envelope is parsed;
   FastAPI's default `{detail}` is tolerated. HTTP status drives retry
   decisions, `error.code` drives specific UI (`invalid_credentials`,
   `user_inactive`, `no_route`, `contact_not_allowed`).
4. **Token refresh**: any 401 on an authenticated request triggers one shared
   (single in-flight) `POST /auth/refresh`, then the request is replayed.
   **[backend]** refresh tokens are rotated and *reusing* a revoked one
   revokes the whole family — the app therefore never sends the same refresh
   token twice (requests that fail with a stale access token after another
   request already refreshed simply replay). A 401/403 from `/auth/refresh`
   ends the session (outbox kept).
5. **Multipart retry**: a `POST /driver/pod` that gets 401 cannot be replayed
   by the interceptor (finalized body); the sync service rebuilds the
   multipart and retries once.
6. **Role check**: after `POST /auth/login`, users whose `role != driver` are
   refused locally (their fresh session is revoked with `/auth/logout`). A 403
   from `/driver/me` (e.g. "driver profile inactive") signs the user out and
   shows the server message.
7. **Logout**: `POST /auth/logout {refresh_token}` best effort (the backend
   does not require the bearer); local tokens are always cleared.

## Driver profile and consent

8. **Consent** is required *locally* per device: when the locally accepted
   version differs from `consent.required_version`, the consent text
   (`GET /public/consent/driver?lang=`) must be accepted before going on
   duty, even if the server already has `accepted_version` (fresh install =
   fresh notice). The consent text needs a connection the first time (it is
   not cached).
9. `shift_start.payload.consent_version` = the locally accepted version,
   which is set to `consent.required_version`. **[backend]** a mismatch is
   `rejected` with code `consent_required`; the app then reverts to off duty,
   reloads `/driver/me` and shows the consent screen again on the next start.
10. `shift_start.payload.vehicle_id` = `me.shift.vehicle_id ?? me.vehicle.id`
    when known. `odometer_km` is not collected.
11. `/driver/me` is cached (JSON in SQLite) so the app can start a shift
    offline after it was loaded once. `ping_interval_s` is clamped to 15–30 s
    (default 20 if missing).
12. **Server shift state** (`me.shift.status`) is used conservatively: the app
    never starts GPS on its own because the server says `on_duty` (privacy).
    If the server has an active shift while the device is off duty (e.g.
    reinstall), the start button resumes tracking **without** sending a second
    `shift_start`. GPS is stopped automatically only when the server recorded
    `actual_end_at` *after* the local shift start, or the shift is
    `cancelled`/`unavailable`, and only when no duty event is still queued.

## Route

13. `GET /driver/route` is called with `since_version` = cached route version
    (omitted on the first load) and without `date` (server default = today).
    **[backend]** `changes` is only filled when `since_version` is sent and
    lower than the current version. When the version increased but `changes`
    is empty, the app derives added/removed stops by comparing stop ids.
14. Only `404` with code **`no_route`** means "nothing planned" (empty state,
    cache cleared). Other 404s (e.g. generic `not_found` for a wrong server
    URL) are shown as errors.
15. Stops are sorted by `sequence`. **[backend]** cancelled stops are omitted
    from `stops` (except "return to depot" ones, which keep status
    `cancelled` and a note in `handling_notes`); a stop that disappears is
    shown as "removed" in the change notice.
16. **Optimistic view** = last server route + outbox events not yet covered
    by a newer fetch (pending and acknowledged ones). Acknowledged events are
    purged after the next successful route fetch. A local event never moves a
    stop "backwards" (e.g. late `arrived` after server `completed`).
17. "Next stop" = first stop by sequence that is pending/en_route/arrived,
    not a planned `break`, and — for non-customer stops (`depot_reload`) — has
    no `actual_departure`. **[backend]** `departed` only sets
    `actual_departure`, so a depot stop stays `arrived` on the server.
18. Progress counts `delivery`, `pickup` and `transfer_pickup` stops that are
    not cancelled; done = completed + failed + skipped. (The server's
    `stats.stops` counts delivery + pickup only; the app computes its own
    numbers because of the offline overlay.)
19. Periodic refresh: every 60 s while the app is visible and the network is
    up, plus on resume, on `route_version` > local in an events response, on
    any `conflict`, and on notifications of kind `route_changed`,
    `stop_added`, `stop_removed` or with a higher `route_version`.

## Events (`POST /driver/events`)

20. Body `{events: [...]}` with ≤ 200 events, each the full `DriverEventIn`
    (`client_event_id` = UUID v4, `occurred_at` = original device time in UTC
    ISO-8601 with milliseconds and `Z`, `stop_id`/`location` may be null,
    `payload` always an object, possibly empty). `location` carries
    `accuracy_m` when known.
21. **Ordering**: strict FIFO by local sequence; an event that references POD
    ids waits until those files are uploaded (POD before event, so the
    server can link them). `shift_end` is sent in its own batch after the
    pings recorded before it were flushed.
22. **COD**: when a delivery has `cod_amount > 0` and no `cod_collected` was
    recorded locally, the POD screen requires the COD confirmation and queues
    `cod_collected {amount, method}` with `occurred_at` 1 ms before
    `delivered`, in the same transaction/batch. The contract has no field
    telling whether COD was already collected for a stop, so after a
    reinstall the driver may be asked again (the server raises a mismatch
    alert at worst).
23. `delivered.payload`: `recipient_name` (trimmed, omitted when empty),
    `recipient_relation` (only together with a name; one of
    self/family/security/receptionist/neighbor/other), `pod_ids` =
    `client_pod_id`s. POD ids whose upload failed permanently are removed
    from `pod_ids` before sending, so the server evaluates the remaining
    proof (`pod_required` otherwise).
24. `requires_pod`: "any one satisfies" — the POD screen demands at least one
    of the listed kinds (empty list → any of photo/signature/recipient name).
25. `failed.payload`: `reason` (FailureReason), `note` (required for
    `other`), `pod_ids` when a supporting photo was taken. **[backend]**
    `failed` is accepted for `delivery` and `pickup` stops only, so the app
    offers it only there.
26. `picked_up` (with `parcels`) is used for `pickup`/`transfer_pickup`
    stops (no POD screen); `delivered` for `delivery` stops only;
    `cod_collected` for delivery stops only.
27. `departed` is only sent from the **Depart** button of non-customer stops
    (`depot_reload`); for customer stops the server derives
    `actual_departure` from `delivered`/`failed`.
28. `break_start.payload.kind` ∈ rest/prayer/meal. Ending a shift while on
    break queues `break_end` (1 ms earlier) and then `shift_end`.
29. `incident.payload`: `kind`, `description` (required by the app for
    `other`), `can_continue`; `stop_id` = the current next stop (optional
    context).
30. **`stop_swap.payload.sequence`** — **[backend]** must contain exactly the
    route's stops that are not done and not `arrived` (status `pending` or
    `en_route`), in the new order; otherwise the server answers `conflict`
    `route_changed`. The app sends exactly that set. UI policy: only
    non-frozen, non-locked, non-break, non-depot stops can be dragged; the
    others keep their positions inside the sequence. `reason_code` from the
    contract list, `note` optional (required by the app for `other`).
31. **Result handling**: `accepted`/`duplicate` (with or without `code`, e.g.
    `already_done`, `cod_mismatch`, `already_on_duty`) → success;
    `rejected` (e.g. `pod_required`, `consent_required`, `note_required`,
    `too_old`, `not_your_stop`) → removed from the queue and listed in
    *Sync problems* with code + message; `conflict` (e.g. `stop_cancelled`,
    `stop_reassigned`, `route_changed`, `already_delivered`) → removed,
    listed, route refreshed, notice shown. A missing result for a sent event
    → kept and retried.
32. **Request-level failures**: 400/409/422 for a batch → events are sent one
    by one to isolate the bad one, which is then treated as `rejected`
    locally; 413 → batch halved; 404/405 → kept (probably a wrong base URL);
    5xx/408/429/timeouts/no network → kept, exponential backoff with jitter.
    **[backend]** events older than 7 days are rejected `too_old`.
33. `route_version` in the response triggers a route fetch when newer.

## Pings (`POST /driver/pings`)

34. Recorded only while on duty, uploaded in batches (≥ 20 queued or oldest
    ≥ 60 s; ≤ 500 per request). Held back while a `shift_start` is queued.
35. **[backend]** `{accepted: 0, rejected: n, reason: "off_duty"}` → the app
    **stops sending** pings: queued pings are dropped, new ones are not
    queued, and `/driver/me` is reloaded. Sending resumes when the next
    `shift_start` is acknowledged, or when `/driver/me` reports the shift as
    `on_duty`/`on_break` while the device is on duty (guards against an
    all-rejected batch for other reasons, which the backend also reports as
    `off_duty`). Starting a new shift on the device re-enables *queueing*
    immediately (so an offline shift start keeps its track), but those pings
    are only *sent* after that `shift_start` was accepted (item 34).
36. **[backend]** limits respected client-side: fixes with `accuracy_m > 500`
    are not queued; `speed_mps` outside 0..120 and negative headings are
    omitted (an out-of-range `speed_mps` would fail the whole batch with 422).
    Pings older than 24 h are rejected by the server (long offline periods).
37. A stationary heartbeat re-sends the last fix (≤ 10 min old) with the
    current timestamp every 60 s on duty / 5 min on break.
38. `battery_pct` is not sent (no battery plugin, to keep dependencies
    minimal).
39. Ping responses with `rejected > 0` for other reasons are not retried
    (the pings are deleted either way); 400/422 for a ping batch drops that
    batch (location is best effort; events and PODs are never dropped this
    way).

## Proof of delivery (`POST /driver/pod`)

40. Multipart fields exactly as in the contract; `taken_at` UTC ISO, `lat`/
    `lng` as decimal strings when known, `file` with content type
    `image/jpeg` (photos, resized to ≤ 1600 px, quality 70) or `image/png`
    (signatures). **[backend]** accepts JPEG/PNG/WebP ≤ 8 MB,
    `client_pod_id` 8–64 chars (UUID v4 used).
41. Uploaded immediately after capture when online (quality feedback), else
    by the sync cycle before any event. `duplicate: true` is treated as
    success. 400/404/409/413/415/422 → marked failed (kept on the device,
    listed in *Sync problems*, retry or delete). A missing local file → failed.
42. `quality.ok == false` with an empty `issues` list is shown as a generic
    quality warning.

## Contact, notifications

43. `POST /driver/stops/{id}/contact` is only called online and when the
    stop's `can_contact` is true; only `tel:` and `https://wa.me/`
    (`api.whatsapp.com`, `whatsapp:`) URIs are launched. `403
    contact_not_allowed` shows an explanation.
44. `GET /driver/notifications?since=` uses the newest cached `created_at`
    (server compares with `>`); without `since` the server returns the last
    two days. Notifications are cached in SQLite; opening the inbox marks
    them read locally (no read-receipt endpoint exists).

## Not used

45. `GET/PATCH /auth/me`, `GET /driver/route?date=` for other days, and the
    WebSocket are not used by the driver app (polling instead, to keep the
    background battery cost low).
