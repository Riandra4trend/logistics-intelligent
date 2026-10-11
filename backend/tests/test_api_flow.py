"""End-to-end API flow on a seeded depot: auth, orders, planning, driver app, re-optimization, tracking."""
from __future__ import annotations

import io
import uuid
from datetime import datetime, timedelta, timezone

import numpy as np
from PIL import Image, ImageDraw

from app.core.timeutil import today_local
from tests.conftest import login, run_job

ORDER_COUNT = 45
API = "/api/v1"
STATE: dict = {}


def now_iso(offset_s: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=offset_s)).isoformat()


def ev(type_, **kw):
    return {"client_event_id": uuid.uuid4().hex, "type": type_, "occurred_at": now_iso(), **kw}


# ------------------------------------------------------------------ auth & permissions
def test_login_refresh_rotation_and_reuse_detection(client):
    r = client.post(f"{API}/auth/login", json={"email": "dispatcher@demo.local", "password": "demo1234"})
    assert r.status_code == 200
    first = r.json()["refresh_token"]
    r2 = client.post(f"{API}/auth/refresh", json={"refresh_token": first})
    assert r2.status_code == 200
    second = r2.json()["refresh_token"]
    # replaying the rotated token revokes the whole family (theft protection)
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": first}).status_code == 401
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": second}).status_code == 401
    bad = client.post(f"{API}/auth/login", json={"email": "dispatcher@demo.local", "password": "nope"})
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "invalid_credentials"
    # a malformed refresh token is an auth failure (401), not a validation error
    assert client.post(f"{API}/auth/refresh", json={"refresh_token": "x"}).status_code == 401


def test_websocket_auth_failures_use_close_codes(client):
    from starlette.websockets import WebSocketDisconnect
    for token, code in (("not-a-token", 4401), (login(client, "driver01@demo.local")["Authorization"][7:], 4403)):
        try:
            with client.websocket_connect(f"{API}/ws?token={token}") as ws:
                ws.receive_json()
            raise AssertionError("socket stayed open")
        except WebSocketDisconnect as exc:
            assert exc.code == code
    good = login(client, "dispatcher@demo.local")["Authorization"][7:]
    with client.websocket_connect(f"{API}/ws?token={good}") as ws:
        assert ws.receive_json()["type"] == "hello"
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"


def test_sla_edits_detect_concurrent_changes(client):
    h = login(client, "ops@demo.local")
    st = next(x for x in client.get(f"{API}/service-types", headers=h).json() if x["code"] == "express")
    ok = client.patch(f"{API}/service-types/express", headers=h,
                      json={"expected_version": st["version"], "lateness_penalty_per_min": st["lateness_penalty_per_min"]})
    assert ok.status_code == 200 and ok.json()["version"] == st["version"] + 1
    stale = client.patch(f"{API}/service-types/express", headers=h,
                         json={"expected_version": st["version"], "lateness_penalty_per_min": st["lateness_penalty_per_min"]})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "version_conflict"


def test_role_checks_and_error_envelope(client):
    cs = login(client, "cs@demo.local")
    r = client.post(f"{API}/vehicles", json={}, headers=cs)
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    driver = login(client, "driver01@demo.local")
    assert client.get(f"{API}/orders", headers=driver).status_code == 403
    assert client.get(f"{API}/orders").status_code == 401
    disp = login(client, "dispatcher@demo.local")
    r = client.post(f"{API}/orders", json={"external_ref": "x"}, headers=disp)
    assert r.status_code == 422 and r.json()["error"]["details"]["fields"]


# ------------------------------------------------------------------ orders (LG-FR-04/05)
def test_order_create_is_idempotent_and_detects_conflicts(client, seeded):
    h = login(client, "dispatcher@demo.local")
    body = {"external_ref": "API-001", "service_type": "normal", "customer_name": "Dewi", "customer_phone": "0812 1111 2222",
            "dropoff": {"address": "Jl. Riau No. 5, Bandung", "lat": -6.905, "lng": 107.62}, "weight_kg": 2}
    r = client.post(f"{API}/orders", json=body, headers=h)
    assert r.status_code == 201 and r.json()["created"] is True
    order = r.json()["order"]
    assert order["customer_phone"] == "+6281211112222" and order["status"] == "pending"
    assert order["tracking_url"].startswith("http")
    again = client.post(f"{API}/orders", json=body, headers=h).json()
    assert again["created"] is False and again["order"]["id"] == order["id"]
    clash = client.post(f"{API}/orders", json={**body, "weight_kg": 9}, headers=h)
    assert clash.status_code == 409 and clash.json()["error"]["code"] == "duplicate_order"
    bad_phone = client.post(f"{API}/orders", json={**body, "external_ref": "API-002", "customer_phone": "12345"}, headers=h)
    assert bad_phone.status_code == 422


def test_low_confidence_address_needs_review_then_manual_pin(client):
    h = login(client, "dispatcher@demo.local")
    body = {"external_ref": "API-GEO", "service_type": "normal", "customer_name": "Asep", "customer_phone": "081377778888",
            "dropoff": {"address": "Gang Mawar dekat masjid, Coblong"}}
    o = client.post(f"{API}/orders", json=body, headers=h).json()["order"]
    assert o["status"] == "needs_geocode" and o["dropoff"]["geocode_confidence"] < 0.6
    review = client.get(f"{API}/geocode/review", headers=h).json()
    assert any(x["id"] == o["id"] for x in review)
    fixed = client.post(f"{API}/orders/{o['id']}/location", json={"lat": -6.887, "lng": 107.613}, headers=h).json()
    assert fixed["status"] == "pending" and fixed["dropoff"]["location_source"] == "manual"


def test_csv_import_dry_run_reports_row_errors_then_commits(client, seeded):
    h = login(client, "dispatcher@demo.local")
    csv_text = ("external_ref;layanan;nama;telepon;alamat;latitude;longitude;berat;cod\n"
                "CSV-1;normal;Rina;081234567001;Jl. Dago 1;-6.88;107.61;1,5;Rp150.000\n"
                "CSV-2;unknown_type;Budi;081234567002;Jl. Dago 2;-6.88;107.62;2;0\n"
                "CSV-1;normal;Dup;081234567003;Jl. Dago 3;-6.88;107.63;1;0\n")
    files = {"file": ("orders.csv", csv_text.encode(), "text/csv")}
    dry = client.post(f"{API}/orders/import/csv", files=files, data={"depot_id": seeded["depot_id"], "dry_run": "true"},
                      headers=h).json()
    assert dry["dry_run"] and dry["valid_rows"] == 2 and dry["created"] == 0
    assert any(e["row"] == 4 and e["column"] == "external_ref" for e in dry["errors"])
    assert dry["preview"][0]["weight_kg"] == 1.5 and dry["preview"][0]["cod_amount"] == 150000
    files = {"file": ("orders.csv", csv_text.encode(), "text/csv")}
    done = client.post(f"{API}/orders/import/csv", files=files, data={"depot_id": seeded["depot_id"], "dry_run": "false"},
                       headers=h).json()
    assert done["created"] == 1  # CSV-2 fails service-type validation on commit
    assert any("service" in (e["message"] or "").lower() or e["row"] == 3 for e in done["errors"])


# ------------------------------------------------------------------ planning (LG-FR-20/22)
def test_plan_wave_completes_with_routes(client, seeded):
    h = login(client, "dispatcher@demo.local")
    depot = seeded["depot_id"]
    today = today_local("Asia/Jakarta").isoformat()
    waves = client.get(f"{API}/waves", params={"depot_id": depot, "date": today}, headers=h).json()
    assert [w["name"] for w in waves] == ["Pagi", "Siang", "Sore"]
    plan = client.post(f"{API}/plans", json={"depot_id": depot, "date": today, "params": {"time_limit_s": 5}},
                       headers=h).json()
    assert plan["status"] == "queued"
    res = run_job(plan["job_id"])
    assert res["status"] == "completed", res
    plan = client.get(f"{API}/plans/{plan['id']}", headers=h).json()
    assert plan["status"] == "completed" and plan["metrics"]["orders_planned"] > 20
    used = [r for r in plan["routes"] if r["stops"]]
    assert used and all(r["status"] == "draft" for r in used)
    STATE["plan"] = plan


def test_move_stop_checks_versions_and_locks(client):
    h = login(client, "dispatcher@demo.local")
    routes = [r for r in STATE["plan"]["routes"] if r["stops"]]
    src = max(routes, key=lambda r: len(r["stops"]))
    dst = next(r for r in STATE["plan"]["routes"] if r["id"] != src["id"] and r["vehicle_type"] == src["vehicle_type"])
    # a plain delivery: a pickup-and-delivery pair would move together (pickup first)
    paired = {x["order_id"] for x in src["stops"] if x["kind"] == "pickup"}
    stop = next(x for x in reversed(src["stops"]) if x["kind"] == "delivery" and x["order_id"] not in paired)
    stale = client.post(f"{API}/routes/move-stop", json={"route_stop_id": stop["id"], "to_route_id": dst["id"],
                                                           "expected_versions": {src["id"]: src["version"] + 5}}, headers=h)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "version_conflict"
    ok = client.post(f"{API}/routes/move-stop", json={"route_stop_id": stop["id"], "to_route_id": dst["id"],
                                                        "to_position": 1}, headers=h).json()
    moved = next(r for r in ok["routes"] if r["id"] == dst["id"])
    assert moved["stops"][0]["id"] == stop["id"] and moved["stops"][0]["locked"] is True


def test_reoptimize_keeps_locked_stop(client):
    h = login(client, "dispatcher@demo.local")
    plan_id = STATE["plan"]["id"]
    locked_before = {s["id"]: r["vehicle_id"]
                     for r in client.get(f"{API}/plans/{plan_id}", headers=h).json()["routes"] for s in r["stops"] if s["locked"]}
    p = client.post(f"{API}/plans/{plan_id}/reoptimize", json={"time_limit_s": 4}, headers=h).json()
    assert run_job(p["job_id"])["status"] == "completed"
    after = client.get(f"{API}/plans/{plan_id}", headers=h).json()
    # stop ids are regenerated on re-optimisation; check by order: the locked order stays on the same vehicle
    plan_orders = {s["order_id"]: r["vehicle_id"] for r in after["routes"] for s in r["stops"] if s["locked"]}
    assert len(plan_orders) == len(locked_before) and set(plan_orders.values()) == set(locked_before.values())


def test_publish_plan(client):
    h = login(client, "dispatcher@demo.local")
    pub = client.post(f"{API}/plans/{STATE['plan']['id']}/publish", headers=h).json()
    assert pub["status"] == "published"
    routes = [r for r in pub["routes"] if r["stops"]]
    assert routes and all(r["status"] == "published" and r["version"] == 1 for r in routes)
    STATE["routes"] = routes


# ------------------------------------------------------------------ driver app (LG-FR-50..55)
def _driver_login_for(client, routes):
    from app.core.db import SessionLocal
    from app.models import User
    db = SessionLocal()
    try:
        for r in routes:
            u = db.query(User).filter(User.driver_id == r["driver_id"]).first()
            if u is not None:
                return r, login(client, u.email)
    finally:
        db.close()
    raise AssertionError("no driver login for published routes")


def _jpeg() -> bytes:
    rng = np.random.default_rng(3)
    img = Image.new("RGB", (800, 600), (110, 120, 130))
    d = ImageDraw.Draw(img)
    for _ in range(80):
        x, y = rng.integers(0, 720, 2)
        d.rectangle([int(x), int(y), int(x) + 50, int(y) + 30], outline=(250, 250, 250), width=3)
    buf = io.BytesIO()
    img.save(buf, "JPEG")
    return buf.getvalue()


def test_driver_day(client):
    # the busiest route, so the later re-optimization tests still find pending stops on it
    busiest = sorted(STATE["routes"], key=lambda r: -sum(1 for s in r["stops"] if s["kind"] == "delivery"))
    route, hd = _driver_login_for(client, busiest)
    STATE["driver_route"] = route
    me = client.get(f"{API}/driver/me", headers=hd).json()
    # pings before going on duty are refused (UU PDP)
    off = client.post(f"{API}/driver/pings", json={"pings": [{"ts": now_iso(), "lat": -6.93, "lng": 107.66}]}, headers=hd).json()
    assert off["accepted"] == 0 and off["reason"] == "off_duty"
    no_consent = client.post(f"{API}/driver/events", json={"events": [ev("shift_start", payload={})]}, headers=hd).json()
    assert no_consent["results"][0]["status"] == "rejected" and no_consent["results"][0]["code"] == "consent_required"
    start = client.post(f"{API}/driver/events", json={"events": [ev(
        "shift_start", payload={"consent_version": me["consent"]["required_version"]})]}, headers=hd).json()
    assert start["results"][0]["status"] == "accepted"
    pings = [{"ts": now_iso(i * 15), "lat": -6.9361 + 0.0005 * i, "lng": 107.6604, "speed_mps": 6} for i in range(4)]
    assert client.post(f"{API}/driver/pings", json={"pings": pings}, headers=hd).json()["accepted"] == 4
    # an offline-sync re-send is acknowledged again (so the app can drop it) but stored once
    assert client.post(f"{API}/driver/pings", json={"pings": pings}, headers=hd).json() == {
        "accepted": 4, "rejected": 0, "reason": None}
    bad = {"future_timestamp": {"ts": now_iso(3600), "lat": -6.93, "lng": 107.66},
           "too_old": {"ts": now_iso(-2 * 86400), "lat": -6.93, "lng": 107.66},
           "invalid_location": {"ts": now_iso(1), "lat": 0.0, "lng": 0.0},
           "low_accuracy": {"ts": now_iso(2), "lat": -6.93, "lng": 107.66, "accuracy_m": 900}}
    for reason, ping in bad.items():
        r = client.post(f"{API}/driver/pings", json={"pings": [ping]}, headers=hd).json()
        assert r == {"accepted": 0, "rejected": 1, "reason": reason}, (reason, r)
    # a partly bad batch keeps the good pings and carries no batch-level reason
    mixed = client.post(f"{API}/driver/pings", headers=hd, json={"pings": [
        bad["low_accuracy"], {"ts": now_iso(70), "lat": -6.9345, "lng": 107.6604, "speed_mps": 6}]}).json()
    assert mixed == {"accepted": 1, "rejected": 1, "reason": None}
    dr = client.get(f"{API}/driver/route", headers=hd).json()
    assert dr["route"]["status"] == "in_progress"
    stops = [s for s in dr["route"]["stops"] if s["kind"] == "delivery"]
    first, second = stops[0], stops[1]
    assert first["customer_phone_masked"].startswith("+62") and "****" in first["customer_phone_masked"]
    contact = client.post(f"{API}/driver/stops/{first['id']}/contact", json={"channel": "call"}, headers=hd).json()
    assert contact["uri"].startswith("tel:+62")
    pod_id = uuid.uuid4().hex
    pod = client.post(f"{API}/driver/pod", headers=hd, files={"file": ("p.jpg", _jpeg(), "image/jpeg")},
                      data={"client_pod_id": pod_id, "stop_id": first["id"], "kind": "photo", "taken_at": now_iso(),
                            "lat": first["location"]["lat"], "lng": first["location"]["lng"]}).json()
    assert pod["quality"]["ok"] is True and pod["duplicate"] is False
    again = client.post(f"{API}/driver/pod", headers=hd, files={"file": ("p.jpg", _jpeg(), "image/jpeg")},
                        data={"client_pod_id": pod_id, "stop_id": first["id"], "kind": "photo", "taken_at": now_iso()}).json()
    assert again["duplicate"] is True
    events = [ev("arrived", stop_id=first["id"])]
    if first["cod_amount"]:
        events.append(ev("cod_collected", stop_id=first["id"], payload={"amount": first["cod_amount"], "method": "cash"}))
    events.append(ev("delivered", stop_id=first["id"], payload={"recipient_name": "Satpam", "pod_ids": [pod_id]}))
    res = client.post(f"{API}/driver/events", json={"events": events}, headers=hd).json()
    assert all(x["status"] == "accepted" for x in res["results"]), res
    dup = client.post(f"{API}/driver/events", json={"events": events[:1]}, headers=hd).json()
    assert dup["results"][0]["status"] == "duplicate"
    no_pod = client.post(f"{API}/driver/events", json={"events": [ev("delivered", stop_id=second["id"], payload={})]},
                         headers=hd).json()
    assert no_pod["results"][0]["code"] == "pod_required"
    fail = client.post(f"{API}/driver/events", json={"events": [ev("failed", stop_id=second["id"],
                                                                   payload={"reason": "customer_absent"})]}, headers=hd).json()
    assert fail["results"][0]["status"] == "accepted"
    disp = login(client, "dispatcher@demo.local")
    detail = client.get(f"{API}/orders/{first['order_id']}", headers=disp).json()
    assert detail["status"] == "delivered" and detail["pods"] and detail["pods"][0]["url"].startswith("/api/v1/files/")
    img = client.get(detail["pods"][0]["url"])
    assert img.status_code == 200 and img.headers["content-type"].startswith("image/")
    STATE["delivered_order"] = detail


def test_depot_reload_completes_when_driver_departs(client, db):
    from sqlalchemy import func, select

    from app.models import Depot, Route, RouteStop
    route = db.get(Route, STATE["driver_route"]["id"])
    depot = db.get(Depot, route.depot_id)
    last = db.scalar(select(func.max(RouteStop.sequence)).where(RouteStop.route_id == route.id))
    reload_stop = RouteStop(route_id=route.id, kind="depot_reload", sequence=last + 1, lat=depot.lat, lng=depot.lng,
                            address=depot.name, area_name="Depot", service_time_s=600)
    db.add(reload_stop)
    db.commit()
    _, hd = _driver_login_for(client, [STATE["driver_route"]])
    for kind in ("arrived", "departed"):
        res = client.post(f"{API}/driver/events", json={"events": [ev(kind, stop_id=reload_stop.id)]}, headers=hd).json()
        assert res["results"][0]["status"] == "accepted", res
    h = login(client, "dispatcher@demo.local")
    after = client.get(f"{API}/routes/{route.id}", headers=h).json()
    stop = next(s for s in after["stops"] if s["id"] == reload_stop.id)
    assert stop["status"] == "completed" and after["status"] == "in_progress",         [(s["kind"], s["status"]) for s in after["stops"]]


def test_public_tracking(client):
    token = STATE["delivered_order"]["tracking_url"].rsplit("/", 1)[1]
    t = client.get(f"{API}/public/track/{token}", headers={"Accept-Language": "en"}).json()
    assert t["status"] == "delivered" and t["status_label"] == "Delivered" and t["timezone"] == "Asia/Jakarta"
    assert client.get(f"{API}/public/track/{token[:-2]}xx").status_code == 404


# ------------------------------------------------------------------ dynamic re-optimization (LG-FR-30..33)
def test_urgent_order_is_inserted_automatically(client):
    h = login(client, "dispatcher@demo.local")
    body = {"external_ref": f"URG-{uuid.uuid4().hex[:5]}", "service_type": "express", "customer_name": "Express",
            "customer_phone": "081299990000", "dropoff": {"address": "Jl. Antapani 3, Bandung", "lat": -6.915, "lng": 107.66}}
    r = client.post(f"{API}/orders", json=body, headers=h).json()
    assert r["reopt_event_id"], r
    e = client.get(f"{API}/reopt-events/{r['reopt_event_id']}", headers=h).json()
    assert e["status"] == "auto_applied" and 1 <= e["touched_stops"] <= 3 and e["compute_ms"] < 30_000
    assert e["explanation"].startswith("Rute diubah")
    o = client.get(f"{API}/orders/{r['order']['id']}", headers=h).json()
    assert o["status"] in ("assigned", "out_for_delivery") and o["route"] is not None


def test_cancellation_removes_stop_and_bumps_version(client):
    h = login(client, "dispatcher@demo.local")
    route = client.get(f"{API}/routes/{STATE['driver_route']['id']}", headers=h).json()
    pending = [s for s in route["stops"] if s["status"] == "pending" and s["order_id"]]
    target = pending[-1]
    r = client.post(f"{API}/orders/{target['order_id']}/cancel", json={"reason": "customer request"}, headers=h).json()
    assert r["order"]["status"] == "cancelled"
    after = client.get(f"{API}/routes/{route['id']}", headers=h).json()
    assert after["version"] > route["version"]
    assert next(s for s in after["stops"] if s["id"] == target["id"])["status"] == "cancelled"
    # the driver (offline) later reports delivering the cancelled order → stored as a conflict
    _, hd = _driver_login_for(client, [STATE["driver_route"]])
    res = client.post(f"{API}/driver/events", json={"events": [ev("delivered", stop_id=target["id"],
                                                                  payload={"recipient_name": "X"})]}, headers=hd).json()
    assert res["results"][0]["status"] == "conflict" and res["results"][0]["code"] == "stop_cancelled"


def test_breakdown_requires_approval_and_moves_stops(client):
    h = login(client, "dispatcher@demo.local")
    victim = next(r for r in STATE["routes"] if r["id"] != STATE["driver_route"]["id"] and r["vehicle_type"] == "motorbike")
    e = client.post(f"{API}/vehicles/{victim['vehicle_id']}/breakdown", json={"reason": "ban bocor"}, headers=h).json()
    assert e["status"] == "pending_approval" and e["requires_approval"] and e["trigger"] == "vehicle_breakdown"
    # every orphaned stop leaves the broken vehicle's route: none may be re-inserted into it
    moved = [c for c in e["changes"] if c["from_route_id"] == victim["id"]]
    assert moved and not any(c["to_route_id"] == victim["id"] for c in e["changes"]), e["changes"]
    pending = client.get(f"{API}/reopt-events", params={"depot_id": victim["depot_id"], "status": "pending_approval"},
                         headers=h).json()
    assert any(x["id"] == e["id"] for x in pending)
    approved = client.post(f"{API}/reopt-events/{e['id']}/approve", json={"note": "ok"}, headers=h).json()
    assert approved["status"] == "approved"
    gone = client.get(f"{API}/routes/{victim['id']}", headers=h).json()
    assert gone["status"] in ("cancelled", "completed")
    again = client.post(f"{API}/reopt-events/{e['id']}/approve", json={}, headers=h)
    assert again.status_code == 409


def test_driver_leaving_later_keeps_the_stops_finished_before(client, db):
    from app.models import Depot, Route
    from app.services import reopt
    h = login(client, "dispatcher@demo.local")
    routes = [client.get(f"{API}/routes/{r['id']}", headers=h).json() for r in STATE["routes"]
              if r["id"] != STATE["driver_route"]["id"]]

    def plain(r):  # published, no pickup-and-delivery pairs, at least 4 open deliveries
        open_ = [s for s in r["stops"] if s["status"] == "pending" and s["kind"] in ("delivery", "pickup")]
        return r["status"] == "published" and len(open_) >= 4 and all(s["kind"] == "delivery" for s in open_)
    rj = next(r for r in routes if plain(r))
    open_stops = [s for s in rj["stops"] if s["status"] == "pending" and s["kind"] == "delivery"]
    second = open_stops[1]
    second_end = datetime.fromisoformat((second["eta"] or second["planned_arrival"]).replace("Z", "+00:00"))
    keep_until = second_end + timedelta(seconds=second["service_time_s"] + 60)
    route = db.get(Route, rj["id"])
    ev = reopt._rescue_orphans(db, db.get(Depot, route.depot_id), route, "driver_unavailable", None, "test",
                               keep_until)
    assert route.id not in ev.proposal["cancel_routes"]
    assert ev.proposal["routes"][route.id] == [s["id"] for s in open_stops[:2]]
    moved = [c for c in ev.changes if c["from_route_id"] == route.id]
    assert len(moved) == len(open_stops) - 2 and not any(c["to_route_id"] == route.id for c in ev.changes)


def test_monitoring_alerts_and_at_risk(client, seeded):
    h = login(client, "dispatcher@demo.local")
    k = client.get(f"{API}/monitor/kpis", params={"depot_id": seeded["depot_id"]}, headers=h).json()
    assert k["deliveries_done"] >= 1 and k["deliveries_failed"] >= 1
    v = client.get(f"{API}/monitor/vehicles", params={"depot_id": seeded["depot_id"]}, headers=h).json()
    assert any(x["location"] for x in v)
    risk = client.get(f"{API}/at-risk", params={"depot_id": seeded["depot_id"], "min_risk": 0}, headers=h).json()
    assert isinstance(risk, list)
    if risk:
        assert {"stop", "risk", "reason", "suggestions"} <= set(risk[0])
    alerts = client.get(f"{API}/alerts", params={"depot_id": seeded["depot_id"], "status": "open,acknowledged"},
                        headers=h).json()
    if alerts["items"]:
        a = alerts["items"][0]
        assert client.post(f"{API}/alerts/{a['id']}/ack", headers=h).json()["status"] == "acknowledged"
        assert client.post(f"{API}/alerts/{a['id']}/resolve", headers=h).json()["status"] == "resolved"


def test_shift_end_returns_leftover_parcels(client):
    route, hd = _driver_login_for(client, [STATE["driver_route"]])
    res = client.post(f"{API}/driver/events", json={"events": [ev("shift_end")]}, headers=hd).json()
    assert res["results"][0]["status"] == "accepted"
    h = login(client, "dispatcher@demo.local")
    r = client.get(f"{API}/routes/{route['id']}", headers=h).json()
    assert r["status"] == "completed"
    off = client.post(f"{API}/driver/pings", json={"pings": [{"ts": now_iso(60), "lat": -6.93, "lng": 107.66}]},
                      headers=hd).json()
    assert off["accepted"] == 0
