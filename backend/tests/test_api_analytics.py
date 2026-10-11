"""Analytics on simulated history: metrics, role-based anonymisation, replay, ETA accuracy, reports, what-if."""
from __future__ import annotations

from datetime import timedelta

import pytest

from app.core.timeutil import today_local
from tests.conftest import login, run_job

ORDER_COUNT = 10
API = "/api/v1"


@pytest.fixture(scope="module", autouse=True)
def history(seeded):
    from app import seed
    from app.core.db import SessionLocal
    from app.models import Depot
    db = SessionLocal()
    try:
        seed.simulate_history(db, db.get(Depot, seeded["depot_id"]), 2)
    finally:
        db.close()


def test_summary_metrics(client, seeded):
    h = login(client, "ops@demo.local")
    today = today_local("Asia/Jakarta")
    m = client.get(f"{API}/analytics/summary", params={"depot_id": seeded["depot_id"],
                                                       "from": (today - timedelta(days=2)).isoformat(),
                                                       "to": today.isoformat()}, headers=h).json()
    assert m["delivered"] > 50 and 0 < m["on_time_rate"] <= 1
    assert m["total_distance_km"] > 0 and m["route_efficiency"] is not None and m["cost_per_delivery"] > 0
    assert len(m["series"]) == 3 and m["failure_reasons"]
    bad = client.get(f"{API}/analytics/summary", params={"depot_id": seeded["depot_id"], "from": today.isoformat(),
                                                         "to": (today - timedelta(days=3)).isoformat()}, headers=h)
    assert bad.status_code == 422


def test_driver_view_is_anonymised_for_dispatchers(client, seeded):
    params = {"depot_id": seeded["depot_id"], "from": (today_local("Asia/Jakarta") - timedelta(days=2)).isoformat()}
    named = client.get(f"{API}/analytics/drivers", params=params, headers=login(client, "ops@demo.local")).json()
    anon = client.get(f"{API}/analytics/drivers", params=params, headers=login(client, "dispatcher@demo.local")).json()
    assert named and named[0]["driver_id"] is not None
    assert all(r["driver_id"] is None and r["driver_name"].startswith("Driver ") for r in anon)


def test_replay_and_eta_accuracy(client, seeded):
    h = login(client, "ops@demo.local")
    params = {"depot_id": seeded["depot_id"], "from": (today_local("Asia/Jakarta") - timedelta(days=2)).isoformat()}
    routes = client.get(f"{API}/analytics/routes", params=params, headers=h).json()
    assert routes and routes[0]["actual_km"]
    rp = client.get(f"{API}/analytics/routes/{routes[0]['route_id']}/replay", headers=h).json()
    assert rp["actual"]["pings"] and rp["actual"]["events"] and rp["summary"]["sequence_adherence"] is not None
    acc = client.get(f"{API}/analytics/eta-accuracy", params=params, headers=h).json()
    assert acc["samples"] > 0 and acc["mae_min_60"] < 15


def test_weekly_report_and_ask_ops_fallback(client, seeded):
    h = login(client, "ops@demo.local")
    rep = client.post(f"{API}/analytics/weekly-report", json={"depot_id": seeded["depot_id"],
                                                              "week_start": today_local("Asia/Jakarta").isoformat()},
                      headers=h).json()
    assert rep["source"] == "template" and rep["narrative"]
    ans = client.post(f"{API}/ask-ops", json={"question": "Driver mana yang paling sering gagal kirim bulan ini?",
                                              "depot_id": seeded["depot_id"]}, headers=h).json()
    assert ans["source"] == "fallback" and ans["tool_calls"][0]["name"] == "get_driver_ranking"


def test_what_if_adds_drivers(client, seeded):
    h = login(client, "ops@demo.local")
    day = (today_local("Asia/Jakarta") - timedelta(days=1)).isoformat()
    job = client.post(f"{API}/analytics/what-if", json={"depot_id": seeded["depot_id"], "date": day,
                                                        "scenario": {"add_drivers": 2}}, headers=h).json()
    res = run_job(job["id"])
    assert res["status"] == "completed", res
    r = res["result"]
    assert r["result"]["vehicles_available"] == r["baseline"]["vehicles_available"] + 2
    future = client.post(f"{API}/analytics/what-if", json={"depot_id": seeded["depot_id"],
                                                           "date": (today_local("Asia/Jakarta") + timedelta(days=3)).isoformat(),
                                                           "scenario": {}}, headers=h)
    assert future.status_code == 422
