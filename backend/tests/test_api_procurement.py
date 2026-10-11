"""Procurement & stock-out prevention flows on the seeded Bandung network (docs/PROCUREMENT_USE_CASES.md)."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select

from app.core.timeutil import today_local
from tests.conftest import login, run_job

ORDER_COUNT = 5
WITH_NETWORK = True
API = "/api/v1/network"
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def _sites(client, h, kind):
    return client.get(f"{API}/sites", params={"kind": kind}, headers=h).json()


def _site(client, h, code):
    return next(s for s in client.get(f"{API}/sites", headers=h).json() if s["code"] == code)


def _sku(client, h, code):
    return next(s for s in client.get(f"{API}/skus", headers=h).json() if s["code"] == code)


def _snapshot(client, h, rows, at=None):
    at = at or datetime.now(timezone.utc)
    r = client.post(f"{API}/inventory", json={"source": "wms", "snapshot_at": at.isoformat(), "rows": rows}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _inv(client, h, site_id, sku_id):
    items = client.get(f"{API}/inventory", params={"site_id": site_id, "sku_id": sku_id}, headers=h).json()["items"]
    return items[0] if items else None


def _avg_daily(db, site_id, sku_id) -> float:
    from app.models import SalesHistory
    since = today_local("Asia/Jakarta") - timedelta(days=28)
    total = db.scalar(select(func.sum(SalesHistory.qty)).where(SalesHistory.site_id == site_id,
                                                               SalesHistory.sku_id == sku_id,
                                                               SalesHistory.date > since)) or 0
    return float(total) / 28


def _deliver_in(db, store_id, days: int) -> None:
    """Only one delivery day per week, `days` ahead: a long, predictable risk window."""
    from app.models import DeliverySchedule
    target = WEEKDAYS[(today_local("Asia/Jakarta") + timedelta(days=days)).weekday()]
    row = db.get(DeliverySchedule, store_id)
    row.weekdays, row.frequency = [target], 1
    db.commit()


def test_policy_roundtrip_validation_and_roles(client):
    h = login(client, "ops@demo.local")
    pol = client.get(f"{API}/procurement/policy", headers=h).json()
    assert pol["risk_thresholds"]["A"]["critical"] == 0.4 and pol["auto_approve_max_value"] == 5_000_000
    upd = client.put(f"{API}/procurement/policy", json={"auto_approve_max_value": 2_000_000,
                                                        "risk_thresholds": {"C": {"critical": 0.7, "warning": 0.35}}},
                     headers=h).json()
    assert upd["auto_approve_max_value"] == 2_000_000 and upd["risk_thresholds"]["C"]["critical"] == 0.7
    assert upd["risk_thresholds"]["A"]["critical"] == 0.4          # untouched keys keep their defaults
    bad = client.put(f"{API}/procurement/policy", json={"risk_thresholds": {"A": {"critical": 0.2, "warning": 0.3}}},
                     headers=h)
    assert bad.status_code == 422
    reset = client.put(f"{API}/procurement/policy", json={"auto_approve_max_value": None, "risk_thresholds": None},
                       headers=h).json()
    assert reset["auto_approve_max_value"] == 5_000_000 and reset["risk_thresholds"]["C"]["critical"] == 0.6
    hd = login(client, "dispatcher@demo.local")
    assert client.get(f"{API}/procurement/policy", headers=hd).status_code == 200
    assert client.put(f"{API}/procurement/policy", json={"hysteresis": 0.1}, headers=hd).status_code == 403


def test_calendar_and_seasonality_weights(client):
    h = login(client, "ops@demo.local")
    year = today_local("Asia/Jakarta").year
    saved = client.put(f"{API}/calendar", json=[
        {"date": f"{year}-12-12", "kind": "promo_1212", "name": "Promo 12.12"},
        {"date": f"{year}-12-20", "kind": "truck_ban", "name": "Pembatasan angkutan barang Nataru"}], headers=h).json()
    custom = {(e["date"], e["kind"]) for e in saved if e["source"] == "custom"}
    assert (f"{year}-12-12", "promo_1212") in custom and (f"{year}-12-20", "truck_ban") in custom
    assert any(e["kind"] == "idul_fitri" for e in saved)             # anchors are listed, not 11 daily rows
    assert client.put(f"{API}/calendar", json=[{"date": f"{year}-12-13", "kind": "Bad Kind", "name": "x"}],
                      headers=h).status_code == 422
    events = client.get(f"{API}/calendar/events", params={"from": f"{year}-01-01", "to": f"{year}-12-31"},
                        headers=h).json()
    nataru = next(e for e in events if e["event"] == "nataru" and e["anchor"].startswith(str(year)))
    assert nataru["anchor"] == f"{year}-12-25" and nataru["start"] == f"{year}-12-18"
    assert client.delete(f"{API}/calendar/{year}-12-12/promo_1212", headers=h).status_code == 204
    # UC-01: learn weights from the sales history (stock-outs and promotions excluded)
    job = client.post(f"{API}/seasonality/learn", json={"years": 1}, headers=h).json()
    res = run_job(job["id"])
    assert res["status"] == "completed" and res["result"]["rows"] > 0
    scopes = client.get(f"{API}/seasonality/scopes", headers=h).json()
    assert "minuman" in scopes["categories"] and "Bandung" in scopes["regions"] and scopes["learned_rows"] > 0
    top = client.get(f"{API}/seasonality", params={"factor": "dow"}, headers=h).json()["items"]
    assert len(top) == 7 and all(i["source"] == "learned" for i in top)
    assert abs(sum(i["weight"] for i in top) - 7) < 0.2              # Σ dow ≈ 7 (shrinkage keeps it close)
    # planner override for one category × region survives re-learning, null removes it
    item = {"category": "minuman", "region": "Bandung", "factor": "event", "key": "lebaran:-3", "override": 1.8}
    rows = client.put(f"{API}/seasonality", json={"items": [item]}, headers=h).json()
    assert rows[0]["source"] == "override" and rows[0]["weight"] == 1.8
    run_job(client.post(f"{API}/seasonality/learn", json={"years": 1}, headers=h).json()["id"])
    ev = client.get(f"{API}/seasonality", params={"category": "minuman", "region": "Bandung", "factor": "event"},
                    headers=h).json()["items"]
    assert next(i for i in ev if i["key"] == "lebaran:-3")["weight"] == 1.8
    nataru_pre = next(i for i in ev if i["key"] == "nataru:-5")
    assert nataru_pre["weight"] > 1.0                                  # no more "December drops" fallback
    client.put(f"{API}/seasonality", json={"items": [{**item, "override": None}]}, headers=h)
    ev = client.get(f"{API}/seasonality", params={"category": "minuman", "region": "Bandung", "factor": "event"},
                    headers=h).json()["items"]
    assert next(i for i in ev if i["key"] == "lebaran:-3")["source"] != "override"
    store, sku = _sites(client, h, "store")[0], _sku(client, h, "AQ-600")
    bd = client.get(f"{API}/seasonality/breakdown", params={"site_id": store["id"], "sku_id": sku["id"]},
                    headers=h).json()
    assert len(bd["days"]) == 14 and all(any(p["factor"] == "dow" for p in d["parts"]) for d in bd["days"])


def test_risk_monitor_raises_critical_and_auto_approves_an_emergency_shipment(client, db):
    h = login(client, "ops@demo.local")
    store, sku = _site(client, h, "ST-001"), _sku(client, h, "TEH-350")
    dcs = {c: _site(client, h, c) for c in ("DC-BDG", "DC-CMH")}
    _deliver_in(db, store["id"], 5)
    avg = _avg_daily(db, store["id"], sku["id"])
    assert avg > 0
    on_hand = max(1, round(1.2 * avg))                    # lasts ~1 day, the next delivery is 5 days away
    _snapshot(client, h, [{"site_code": store["code"], "sku_code": sku["code"], "on_hand": on_hand, "in_transit": 0}])
    from app.models import Job
    assert db.scalar(select(func.count()).select_from(Job).where(Job.kind == "stockout_risk")) >= 1  # queued by WMS
    before = {c: _inv(client, h, d["id"], sku["id"]) for c, d in dcs.items()}
    res = run_job(client.post(f"{API}/stockout-risks/run", json={"site_ids": [store["id"]]}, headers=h).json()["id"])
    assert res["status"] == "completed" and res["result"]["critical"] >= 1
    risk = client.get(f"{API}/stockout-risks", params={"site_id": store["id"], "sku_id": sku["id"]},
                      headers=h).json()["items"][0]
    assert risk["severity"] == "critical" and risk["p_stockout"] >= 0.5 and risk["available"] == on_hand
    assert risk["stockout_date"] is not None and risk["days"] and risk["request_id"]
    assert date.fromisoformat(risk["stockout_date"]) <= today_local("Asia/Jakarta") + timedelta(days=3)
    summary = client.get(f"{API}/stockout-risks/summary", headers=h).json()
    assert summary["critical"] >= 1 and summary["last_run_at"]
    alerts = client.get(f"{API}/alerts", params={"type": "stockout_risk", "site_id": store["id"]}, headers=h).json()
    assert alerts["total"] == 1 and alerts["items"][0]["site_id"] == store["id"]
    reqs = client.get(f"{API}/replenishment/requests", params={"site_id": store["id"], "sku_id": sku["id"]},
                      headers=h).json()["items"]
    assert len(reqs) == 1
    req = reqs[0]
    assert req["urgency"] == "critical" and req["source_code"] in dcs and not req["late"]   # cheapest DC in time
    dc, dc_before = dcs[req["source_code"]], before[req["source_code"]]
    assert req["status"] == "approved" and req["auto_approved"] and req["qty"] % sku["case_pack"] == 0
    assert req["qty"] == req["cases"] * sku["case_pack"] and req["cases"] >= 1
    assert store["code"] in req["message"] and req["source_code"] in req["message"] and req["sourcing_reason"]
    assert req["breakdown"]["p_after"] < risk["p_stockout"]
    # approval reserved DC stock and booked the shipment in transit at the store
    assert _inv(client, h, dc["id"], sku["id"])["reserved"] == dc_before["reserved"] + req["qty"]
    assert _inv(client, h, store["id"], sku["id"])["in_transit"] == req["qty"]
    # one open request per store × SKU
    dup = client.post(f"{API}/replenishment/requests", json={"site_id": store["id"], "sku_id": sku["id"]}, headers=h)
    assert dup.status_code == 409
    # the DC PIC got a digest (log provider)
    notes = client.get(f"{API}/notifications", params={"site_id": dc["id"]}, headers=h).json()
    assert {n["channel"] for n in notes} >= {"whatsapp", "email"} and notes[0]["status"] == "sent"
    # the inbound shipment clears the risk on the next run (the alert resolves itself)
    run_job(client.post(f"{API}/stockout-risks/run", json={"site_ids": [store["id"]]}, headers=h).json()["id"])
    after = client.get(f"{API}/stockout-risks", params={"site_id": store["id"], "sku_id": sku["id"],
                                                         "status": "open,resolved"}, headers=h).json()["items"][0]
    assert after["status"] == "resolved" or after["severity"] == "warning"
    # cut-off batching: approved requests of the DC become one routed emergency plan
    out = client.post(f"{API}/replenishment/requests/dispatch", json={"source_site_id": dc["id"]}, headers=h).json()
    assert len(out["plans"]) == 1 and out["plans"][0]["kind"] == "emergency"
    assert run_job(out["plans"][0]["job_id"])["status"] == "completed"
    plan = client.get(f"{API}/replenishment/plans/{out['plans'][0]['id']}", headers=h).json()
    assert plan["status"] == "approved" and plan["trips"]
    req = client.get(f"{API}/replenishment/requests/{req['id']}", headers=h).json()
    assert req["status"] == "dispatched" and req["eta"] and req["plan_id"] == plan["id"]
    dc_after = _inv(client, h, dc["id"], sku["id"])
    assert dc_after["reserved"] == dc_before["reserved"] and dc_after["on_hand"] == dc_before["on_hand"] - req["qty"]
    done = client.post(f"{API}/replenishment/requests/{req['id']}/deliver", headers=h).json()
    assert done["status"] == "delivered"
    inv = _inv(client, h, store["id"], sku["id"])
    assert inv["on_hand"] == on_hand + req["qty"] and inv["in_transit"] == 0


def test_stale_stock_data_blocks_automatic_orders(client, db):
    from app.models import InventoryLevel, ReplenishmentRequest, Site
    h = login(client, "ops@demo.local")
    store = _site(client, h, "ST-002")
    _deliver_in(db, store["id"], 4)
    old = datetime.now(timezone.utc) - timedelta(days=3)
    for inv in db.scalars(select(InventoryLevel).where(InventoryLevel.site_id == store["id"])):
        inv.snapshot_at, inv.on_hand = old, 0.0
    db.commit()
    res = run_job(client.post(f"{API}/stockout-risks/run", json={"site_ids": [store["id"]]}, headers=h).json()["id"])
    assert res["result"]["stale_sites"] == 1 and res["result"]["requests"] == 0
    risks = client.get(f"{API}/stockout-risks", params={"site_id": store["id"]}, headers=h).json()["items"]
    assert risks and all(r["stale"] for r in risks)
    assert db.scalar(select(func.count()).select_from(ReplenishmentRequest).where(
        ReplenishmentRequest.site_id == store["id"])) == 0
    alerts = client.get(f"{API}/alerts", params={"type": "stock_data_stale", "site_id": store["id"]}, headers=h).json()
    assert alerts["total"] == 1
    notes = client.get(f"{API}/notifications", params={"site_id": store["id"]}, headers=h).json()
    assert any(n["template"] == "stock_count_request" for n in notes)
    assert db.get(Site, store["id"]).contacts


def test_manual_request_reject_and_cancel(client):
    h = login(client, "ops@demo.local")
    store = _site(client, h, "ST-003")
    soap, paste = _sku(client, h, "SBN-4"), _sku(client, h, "PSG-190")
    client.put(f"{API}/procurement/policy", json={"auto_approve_max_value": 0}, headers=h)   # everything needs a human
    try:
        r = client.post(f"{API}/replenishment/requests", json={"site_id": store["id"], "sku_id": soap["id"], "qty": 30,
                                                               "note": "promo besok"}, headers=h)
        assert r.status_code == 201, r.text
        req = r.json()
        assert req["urgency"] == "manual" and req["qty"] == 48 and req["status"] == "pending_approval"
        rej = client.post(f"{API}/replenishment/requests/{req['id']}/reject", json={"reason": "stok toko cukup"},
                          headers=h).json()
        assert rej["status"] == "rejected" and rej["reason"] == "stok toko cukup"
        assert client.post(f"{API}/replenishment/requests/{req['id']}/approve", headers=h).status_code == 409
        r2 = client.post(f"{API}/replenishment/requests", json={"site_id": store["id"], "sku_id": paste["id"],
                                                                "qty": 36}, headers=h).json()
        src = r2["source_site_id"]
        before = _inv(client, h, src, paste["id"])["reserved"]
        ok = client.post(f"{API}/replenishment/requests/{r2['id']}/approve", headers=h).json()
        assert ok["status"] == "approved" and _inv(client, h, src, paste["id"])["reserved"] == before + ok["qty"]
        cancelled = client.post(f"{API}/replenishment/requests/{r2['id']}/cancel", json={"reason": "salah input"},
                                headers=h).json()
        assert cancelled["status"] == "cancelled" and _inv(client, h, src, paste["id"])["reserved"] == before
        hd = login(client, "dispatcher@demo.local")
        assert client.get(f"{API}/replenishment/requests", headers=hd).status_code == 200
        assert client.post(f"{API}/replenishment/requests/{r2['id']}/approve", headers=hd).status_code == 403
    finally:
        client.put(f"{API}/procurement/policy", json={"auto_approve_max_value": None}, headers=h)


def test_sourcing_dry_run_beats_greedy_when_the_home_dc_is_short(client):
    h = login(client, "ops@demo.local")
    stores = _sites(client, h, "store")[:8]
    noodle = _sku(client, h, "MIE-GRG")
    _snapshot(client, h, [{"site_code": "DC-BDG", "sku_code": "MIE-GRG", "on_hand": 4 * noodle["case_pack"],
                           "in_transit": 0}])
    out = client.post(f"{API}/sourcing/optimize", json={"demands": [
        {"site_id": s["id"], "sku_id": noodle["id"], "cases": 3} for s in stores]}, headers=h).json()
    assert out["demands"] == 8 and out["cases"] == 24 and set(out["models"]) == {"greedy", "level1", "level2"}
    g, l1, l2 = (out["models"][k]["totals"] for k in ("greedy", "level1", "level2"))
    assert l1["transport_cost"] + l1["unmet_cost"] <= g["transport_cost"] + g["unmet_cost"]
    assert l2["total_cost"] + l2["unmet_cost"] <= g["total_cost"] + g["unmet_cost"]
    assert l2["unmet_cases"] == 0                                # DC-CMH covers what DC-BDG lacks
    rows = out["models"]["level2"]["allocations"]
    assert {r["source_code"] for r in rows} >= {"DC-CMH"} and all(r["reason"] for r in rows)


def test_nightly_plan_resources_instead_of_rationing(client):
    h = login(client, "ops@demo.local")
    noodle = _sku(client, h, "MIE-GRG")
    _snapshot(client, h, [{"site_code": "DC-BDG", "sku_code": "MIE-GRG", "on_hand": 2 * noodle["case_pack"],
                           "in_transit": 0}])
    today = today_local("Asia/Jakarta")
    p = client.post(f"{API}/replenishment/plans", json={
        "kind": "store_replenishment", "plan_date": today.isoformat(), "delivery_date": (today + timedelta(days=1)).isoformat(),
        "params": {"include_routing": False, "ignore_delivery_days": True}}, headers=h).json()
    assert run_job(p["job_id"])["status"] == "completed"
    lines = client.get(f"{API}/replenishment/plans/{p['id']}/lines", params={"sku_id": noodle["id"], "page_size": 500},
                       headers=h).json()["items"]
    shipped = [ln for ln in lines if ln["cases"] > 0]
    assert sum(ln["cases"] for ln in shipped) > 2                 # more than DC-BDG has
    assert any(ln["source_code"] == "DC-CMH" and "sourced from DC-CMH" in (ln["note"] or "") for ln in shipped)
    assert not any("rationed" in (ln["note"] or "") for ln in lines)   # the network had enough stock
    other = client.get(f"{API}/replenishment/plans/{p['id']}/lines", params={"page_size": 50}, headers=h).json()["items"]
    assert all(ln["source_code"] for ln in other if ln["cases"] > 0)


def test_prebuild_pulls_shipments_forward_before_a_dc_closure(client):
    h = login(client, "ops@demo.local")
    dc = _site(client, h, "DC-BDG")
    today = today_local("Asia/Jakarta")
    closed, ban = today + timedelta(days=5), today + timedelta(days=6)
    body = {"dc_id": dc["id"], "start": (today + timedelta(days=1)).isoformat(),
            "end": (today + timedelta(days=8)).isoformat(), "event": "uji"}
    probe = client.post(f"{API}/prebuild/plans", json=body, headers=h).json()   # demand at normal capacity
    run_job(probe["job_id"])
    daily = max(d["demand_cases"] for d in client.get(f"{API}/prebuild/plans/{probe['id']}", headers=h).json()
                ["result"]["days"])
    client.patch(f"{API}/sites/{dc['id']}", json={"throughput_cases_per_day": int(daily * 1.6)}, headers=h)
    client.put(f"{API}/calendar", json=[{"date": closed.isoformat(), "kind": "dc_closed", "name": "DC libur"},
                                        {"date": ban.isoformat(), "kind": "truck_ban", "name": "Larangan truk"}],
               headers=h)
    try:
        plan = client.post(f"{API}/prebuild/plans", json=body, headers=h).json()
        assert plan["status"] == "queued" and run_job(plan["job_id"])["status"] == "completed"
        plan = client.get(f"{API}/prebuild/plans/{plan['id']}", headers=h).json()
        res = plan["result"]
        assert plan["status"] == "completed" and len(res["days"]) == 8
        day = {d["date"]: d for d in res["days"]}
        shut = day[closed.isoformat()]
        assert shut["flag"] == "dc_closed" and shut["capacity_cases"] == 0 and shut["ship_cases"] == 0
        assert shut["demand_cases"] > 0 and shut["short_cases"] == 0      # its demand left on earlier days
        assert day[ban.isoformat()]["flag"] == "truck_ban"
        assert res["total_pull_forward_cases"] > 0 and res["store_allocations"] and res["skus"]
        assert client.get(f"{API}/prebuild/plans", headers=h).json()[0]["result"] is None   # list is light
        assert client.post(f"{API}/prebuild/plans/{plan['id']}/apply", headers=h).json()["status"] == "active"
        second = client.post(f"{API}/prebuild/plans", json=body, headers=h).json()
        run_job(second["job_id"])
        client.post(f"{API}/prebuild/plans/{second['id']}/apply", headers=h)
        assert client.get(f"{API}/prebuild/plans/{plan['id']}", headers=h).json()["status"] == "archived"
        bad = client.post(f"{API}/prebuild/plans", json={**body, "dc_id": _sites(client, h, "store")[0]["id"]},
                          headers=h)
        assert bad.status_code == 422
    finally:
        client.patch(f"{API}/sites/{dc['id']}", json={"throughput_cases_per_day": 9000}, headers=h)
        for d, k in ((closed, "dc_closed"), (ban, "truck_ban")):
            client.delete(f"{API}/calendar/{d.isoformat()}/{k}", headers=h)


def test_purchase_order_lifecycle_learns_supplier_lead_time(client):
    h = login(client, "ops@demo.local")
    links = client.get(f"{API}/supplier-skus", headers=h).json()
    assert links and all(link["lead_time_days"] > 0 and link["supplier_code"].startswith("SUP-") for link in links)
    pos = client.post(f"{API}/purchase-orders/suggest", json={"force": True}, headers=h).json()
    assert pos and all(p["status"] == "suggested" and p["lines"] for p in pos)
    for p in pos:
        for ln in p["lines"]:
            b = ln["breakdown"]
            assert ln["qty"] % b["pack"] == 0 and ln["qty"] >= b["moq"]
            assert b["order_up_to"] >= b["mu_p"] and "inventory_position" in b
    po = max(pos, key=lambda p: len(p["lines"]))
    first = po["lines"][0]
    edited = client.patch(f"{API}/purchase-orders/{po['id']}", json={"lines": [
        {"sku_id": first["sku_id"], "qty": first["qty"] + first["case_pack"]}], "note": "tambah 1 karton"},
        headers=h).json()
    edited_first = next(ln for ln in edited["lines"] if ln["sku_id"] == first["sku_id"])
    assert edited_first["qty"] == first["qty"] + first["case_pack"] and edited["note"] == "tambah 1 karton"
    assert [ln["sku_code"] for ln in edited["lines"]] == sorted(ln["sku_code"] for ln in edited["lines"])
    assert client.post(f"{API}/purchase-orders/{po['id']}/send", headers=h).status_code == 409   # approve first
    assert client.post(f"{API}/purchase-orders/{po['id']}/approve", headers=h).json()["status"] == "approved"
    sent = client.post(f"{API}/purchase-orders/{po['id']}/send", headers=h).json()
    assert sent["status"] == "sent"
    notes = client.get(f"{API}/notifications", params={"ref_id": po["id"]}, headers=h).json()
    assert notes and all(n["template"] == "purchase_order" for n in notes)
    dc_before = _inv(client, h, po["dc_id"], first["sku_id"])["on_hand"]
    link_before = next(link for link in links if link["sku_id"] == first["sku_id"]
                       and link["supplier_id"] == po["supplier_id"])
    received_on = (date.fromisoformat(po["order_date"]) + timedelta(days=6)).isoformat()
    half = client.post(f"{API}/purchase-orders/{po['id']}/receive", json={
        "lines": [{"sku_id": first["sku_id"], "qty": first["case_pack"]}], "received_date": received_on},
        headers=h).json()
    assert half["status"] == "partially_received"
    assert _inv(client, h, po["dc_id"], first["sku_id"])["on_hand"] == dc_before + first["case_pack"]
    link_after = next(link for link in client.get(f"{API}/supplier-skus", params={"sku_id": first["sku_id"]},
                                                  headers=h).json() if link["supplier_id"] == po["supplier_id"])
    assert link_after["lead_time_samples"] == link_before["lead_time_samples"] + 1
    assert link_after["lead_time_days"] > link_before["lead_time_days"]   # 6 days observed vs 1.5–3 expected
    rest = [{"sku_id": ln["sku_id"], "qty": ln["qty"] - (first["case_pack"] if ln["sku_id"] == first["sku_id"] else 0)}
            for ln in edited["lines"]]
    done = client.post(f"{API}/purchase-orders/{po['id']}/receive", json={"lines": rest}, headers=h).json()
    assert done["status"] == "received" and done["received_units"] == done["units"]
    assert client.post(f"{API}/purchase-orders/{po['id']}/cancel", headers=h).status_code == 409
    # supplier catalog upsert keeps one primary supplier per SKU
    sup2 = _site(client, h, "SUP-02")
    upd = client.put(f"{API}/supplier-skus", json={"items": [{
        "supplier_id": sup2["id"], "sku_id": first["sku_id"], "lead_time_days": 4, "lead_time_sd": 1, "moq": 0,
        "order_weekdays": ["mon"], "is_primary": True}]}, headers=h).json()
    assert upd[0]["is_primary"]
    primaries = [link for link in client.get(f"{API}/supplier-skus", params={"sku_id": first["sku_id"]},
                                             headers=h).json() if link["is_primary"]]
    assert [p["supplier_code"] for p in primaries] == ["SUP-02"]


def test_transfers_kpis_and_network_alerts(client):
    h = login(client, "ops@demo.local")
    run_job(client.post(f"{API}/stockout-risks/run", json={}, headers=h).json()["id"])
    suggestions = client.post(f"{API}/transfers/suggest", json={}, headers=h).json()
    for t in suggestions:
        assert t["saving"] > 0 and t["transfer_cost"] < t["expected_lost_sales"] and t["trigger"] in ("manual", "auto")
        assert t["details"].get("kind") in ("merchant", "dc")
    kpis = client.get(f"{API}/procurement/kpis", headers=h).json()
    assert set(kpis) >= {"stockout_days", "alert_recall", "alert_precision", "emergency", "forecast_error",
                         "dc_days_of_cover"}
    assert kpis["stockout_days"] > 0 and {d["site_code"] for d in kpis["dc_days_of_cover"]} >= {"DC-BDG", "CW-BDG"}
    alerts = client.get(f"{API}/alerts", params={"status": "open"}, headers=h).json()
    assert alerts["total"] > 0 and all(a["site_id"] and a["depot_id"] is None for a in alerts["items"])
    depot_alerts = client.get("/api/v1/alerts", params={"status": "open"}, headers=h).json()["items"]
    assert all(a["depot_id"] or a["site_id"] for a in depot_alerts)
