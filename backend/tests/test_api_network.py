"""Network module API: inventory sync, quick commerce, replenishment, CP-SAT planning, transfers, scenarios."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from app.core.timeutil import today_local
from tests.conftest import login, run_job

ORDER_COUNT = 5
WITH_NETWORK = True
API = "/api/v1/network"


def _sites(client, h, kind):
    return client.get(f"{API}/sites", params={"kind": kind}, headers=h).json()


def test_inventory_snapshots_are_ordered_and_unknown_codes_reported(client):
    h = login(client, "ops@demo.local")
    ds = _sites(client, h, "dark_store")[0]
    now = datetime.now(timezone.utc)
    newer = client.post(f"{API}/inventory", json={"source": "wms", "snapshot_at": now.isoformat(),
                                                  "rows": [{"site_code": ds["code"], "sku_code": "AQ-600", "on_hand": 40}]},
                        headers=h).json()
    assert newer["upserted"] == 1
    older = client.post(f"{API}/inventory", json={"source": "wms", "snapshot_at": (now - timedelta(hours=1)).isoformat(),
                                                  "rows": [{"site_code": ds["code"], "sku_code": "AQ-600", "on_hand": 1},
                                                           {"site_code": "NOPE", "sku_code": "AQ-600", "on_hand": 1},
                                                           {"site_code": ds["code"], "sku_code": "NOSKU", "on_hand": 1}]},
                        headers=h).json()
    assert older == {"upserted": 0, "ignored_older": 1, "unknown_sites": ["NOPE"], "unknown_skus": ["NOSKU"]}
    inv = client.get(f"{API}/inventory", params={"site_id": ds["id"]}, headers=h).json()
    row = next(i for i in inv["items"] if i["sku_code"] == "AQ-600")
    assert row["on_hand"] == 40 and row["stale"] is False


def test_promise_allocation_substitute_split_reject(client):
    h = login(client, "ops@demo.local")
    ds = _sites(client, h, "dark_store")[0]
    near = {"lat": ds["location"]["lat"] + 0.006, "lng": ds["location"]["lng"]}
    p = client.post(f"{API}/qc/promise", json={"location": near, "items": [{"sku_code": "AQ-600", "qty": 1}]}, headers=h).json()
    assert p["serviceable"] and p["eta_minutes"] <= p["promise_minutes"]
    far = client.post(f"{API}/qc/promise", json={"location": {"lat": -6.5, "lng": 107.0}}, headers=h).json()
    assert far["serviceable"] is False
    o = client.post(f"{API}/qc/orders", json={"external_ref": "QC-T1", "location": near,
                                              "items": [{"sku_code": "AQ-600", "qty": 2}]}, headers=h).json()
    assert o["status"] == "allocated" and o["allocation"]["decided_in_ms"] < 2000
    same = client.post(f"{API}/qc/orders", json={"external_ref": "QC-T1", "location": near,
                                                 "items": [{"sku_code": "AQ-600", "qty": 2}]}, headers=h).json()
    assert same["id"] == o["id"]  # idempotent on external_ref
    # TEH-350 out of stock everywhere → substitute TEH-500, or reject when policy says so
    stamp = datetime.now(timezone.utc).isoformat()
    rows = [{"site_code": s["code"], "sku_code": "TEH-350", "on_hand": 0} for s in _sites(client, h, "dark_store")]
    client.post(f"{API}/inventory", json={"source": "wms", "snapshot_at": stamp, "rows": rows}, headers=h)
    sub = client.post(f"{API}/qc/orders", json={"external_ref": "QC-T2", "location": near,
                                                "items": [{"sku_code": "TEH-350", "qty": 1}]}, headers=h).json()
    assert sub["status"] == "allocated" and sub["items"][0]["substituted_from"] == "TEH-350"
    rej = client.post(f"{API}/qc/orders", json={"external_ref": "QC-T3", "location": near, "missing_item_policy": "reject",
                                                "items": [{"sku_code": "TEH-350", "qty": 1}]}, headers=h).json()
    assert rej["status"] == "rejected" and rej["reject_reason"] == "out_of_stock"
    bad = client.post(f"{API}/qc/orders", json={"external_ref": "QC-T4", "location": near,
                                                "items": [{"sku_code": "NOPE", "qty": 1}]}, headers=h)
    assert bad.status_code == 422


def test_qc_status_flow_dispatch_and_batching(client):
    h = login(client, "ops@demo.local")
    ds = _sites(client, h, "dark_store")[0]
    ids = []
    for k in range(3):
        o = client.post(f"{API}/qc/orders", json={"external_ref": f"QC-B{k}", "items": [{"sku_code": "MIE-GRG", "qty": 1}],
                                                  "location": {"lat": ds["location"]["lat"] + 0.004 * (k + 1),
                                                               "lng": ds["location"]["lng"] + 0.001}}, headers=h).json()
        assert o["dark_store_id"] == ds["id"]
        assert client.post(f"{API}/qc/orders/{o['id']}/status", json={"status": "ready"}, headers=h).json()["status"] == "ready"
        ids.append(o["id"])
    bad = client.post(f"{API}/qc/orders/{ids[0]}/status", json={"status": "picking"}, headers=h)
    assert bad.status_code == 409
    batches = client.post(f"{API}/qc/dispatch/run", json={"site_id": ds["id"]}, headers=h).json()["batches"]
    assert batches and max(len(b["order_ids"]) for b in batches) >= 2  # orders heading the same way are batched
    for oid in ids:
        client.post(f"{API}/qc/orders/{oid}/status", json={"status": "picked_up"}, headers=h)
        done = client.post(f"{API}/qc/orders/{oid}/status", json={"status": "delivered"}, headers=h).json()
        assert done["status"] == "delivered" and done["on_time"] is True and done["rider_name"]
    stores = client.get(f"{API}/qc/dark-stores", headers=h).json()
    assert all(0.3 <= s["shrink_factor"] <= 1.0 for s in stores)
    client.put(f"{API}/qc/conditions", json={"raining": True, "rain_mm_h": 15}, headers=h)
    rainy = client.get(f"{API}/qc/dark-stores", headers=h).json()
    assert all(s["shrink_factor"] <= 0.6 for s in rainy)  # heavy rain shrinks the serviceable area (LG-FR-103)
    client.put(f"{API}/qc/conditions", json={"raining": False}, headers=h)


def test_replenishment_plan_with_trips_and_approval(client):
    h = login(client, "ops@demo.local")
    today = today_local("Asia/Jakarta")
    stores = _sites(client, h, "store")[:8]
    p = client.post(f"{API}/replenishment/plans", json={
        "kind": "store_replenishment", "plan_date": today.isoformat(), "delivery_date": (today + timedelta(days=1)).isoformat(),
        "destination_site_ids": [s["id"] for s in stores], "params": {"time_limit_s": 5}}, headers=h).json()
    assert run_job(p["job_id"])["status"] == "completed"
    plan = client.get(f"{API}/replenishment/plans/{p['id']}", headers=h).json()
    m = plan["metrics"]
    assert plan["status"] == "completed" and m["cases"] > 0 and m["trips"] >= 1
    trip = plan["trips"][0]
    assert trip["dock"] is not None and trip["load_sequence"] and trip["stops"]
    assert trip["load_sequence"][0]["site_code"] == trip["stops"][-1]["site_code"]  # LIFO loading
    lines = client.get(f"{API}/replenishment/plans/{p['id']}/lines", params={"page_size": 500}, headers=h).json()
    for ln in lines["items"]:
        assert ln["qty"] % 1 == 0 and ln["qty"] >= 0
        if ln["qty"]:
            assert ln["cases"] >= 1
    explained = client.post(f"{API}/replenishment/plans/{p['id']}/explain", headers=h).json()
    assert explained["source"] == "template" and "karton" in explained["explanation"]
    assert client.post(f"{API}/replenishment/plans/{p['id']}/approve", headers=h).json()["status"] == "approved"


def test_replenishment_only_serves_stores_scheduled_that_day(client, db):
    from sqlalchemy import select

    from app.models import DeliverySchedule
    weekdays = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    h = login(client, "ops@demo.local")
    today = today_local("Asia/Jakarta")
    delivery = next(today + timedelta(days=k) for k in range(1, 8) if (today + timedelta(days=k)).weekday() == 2)  # Wed
    off = {s.store_id for s in db.scalars(select(DeliverySchedule)) if s.weekdays and "wed" not in s.weekdays}
    assert off and weekdays[delivery.weekday()] == "wed"
    p = client.post(f"{API}/replenishment/plans", json={
        "kind": "store_replenishment", "plan_date": today.isoformat(), "delivery_date": delivery.isoformat(),
        "params": {"include_routing": False}}, headers=h).json()
    assert run_job(p["job_id"])["status"] == "completed"
    plan = client.get(f"{API}/replenishment/plans/{p['id']}", headers=h).json()
    assert plan["metrics"]["not_scheduled_today"] == len(off)
    lines = client.get(f"{API}/replenishment/plans/{p['id']}/lines", params={"page_size": 500}, headers=h).json()
    served = {ln["destination_id"] for ln in lines["items"]}
    assert served and not served & off


def test_assignment_delivery_days_transfers_scenario_coverage_dashboard(client):
    h = login(client, "ops@demo.local")
    job = client.post(f"{API}/assignments/optimize", json={}, headers=h).json()
    res = run_job(job["id"])
    assert res["status"] == "completed" and res["result"]["cost_after"] <= res["result"]["cost_before"]
    applied = client.post(f"{API}/assignments/apply", json={"job_id": job["id"]}, headers=h).json()
    assert applied["applied"] == len(res["result"]["changes"])
    job = client.post(f"{API}/delivery-days/optimize", json={}, headers=h).json()
    res = run_job(job["id"])
    loads = [d["cases"] for d in res["result"]["daily_load_after"] if d["weekday"] != "sun"]
    assert res["status"] == "completed" and max(loads) - min(loads) <= max(10, 0.15 * max(loads))
    suggestions = client.post(f"{API}/transfers/suggest", json={}, headers=h).json()
    for t in suggestions:
        assert t["saving"] > 0 and t["transfer_cost"] < t["expected_lost_sales"]
    ds = _sites(client, h, "dark_store")
    sc = client.post(f"{API}/scenarios", json={"name": "close one", "site_kind": "dark_store",
                                               "params": {"close_site_ids": [ds[0]["id"]], "reach_minutes": 15}}, headers=h).json()
    from app.core.db import SessionLocal
    from app.models import NetworkScenario
    s = SessionLocal()
    job_id = s.get(NetworkScenario, sc["id"]).job_id
    s.close()
    assert run_job(job_id)["status"] == "completed"
    sc = client.get(f"{API}/scenarios/{sc['id']}", headers=h).json()
    assert sc["result"]["service_level"] <= 1.0 and len(sc["result"]["sites"]) == len(ds) - 1
    cov = client.get(f"{API}/coverage", params={"site_ids": ds[0]["id"], "minutes": "10,20"}, headers=h).json()
    assert cov["source"] in ("approx", "valhalla") and len(cov["sites"][0]["isochrones"]) == 2
    dash = client.get(f"{API}/dashboard", headers=h).json()
    assert set(dash["kpis"]) >= {"cost_per_case", "truck_fill", "on_shelf_availability", "promise_hit_rate"}


def test_fleet_loan_lifecycle(client):
    h = login(client, "ops@demo.local")
    veh = next(v for v in client.get("/api/v1/vehicles", headers=h).json() if v["home_site_id"])
    target = next(s for s in _sites(client, h, "dc,central_warehouse") if s["id"] != veh["home_site_id"])
    today = today_local("Asia/Jakarta")
    loan = client.post(f"{API}/fleet-loans", json={"vehicle_id": veh["id"], "to_site_id": target["id"],
                                                   "start_date": today.isoformat(),
                                                   "end_date": (today + timedelta(days=1)).isoformat()}, headers=h)
    assert loan.status_code == 201 and loan.json()["status"] == "requested"
    dup = client.post(f"{API}/fleet-loans", json={"vehicle_id": veh["id"], "to_site_id": target["id"],
                                                  "start_date": today.isoformat(), "end_date": today.isoformat()}, headers=h)
    assert dup.status_code == 409
    lid = loan.json()["id"]
    assert client.post(f"{API}/fleet-loans/{lid}/approve", headers=h).json()["status"] == "approved"
    assert client.post(f"{API}/fleet-loans/{lid}/return", headers=h).json()["status"] == "returned"
    assert uuid.UUID(lid)
