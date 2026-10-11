"""Procurement maths against the worked examples of docs/PROCUREMENT_USE_CASES.md (no database)."""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta

import numpy as np
import pytest

from app.core.timeutil import combine_local
from app.models import Site, Sku
from app.services.network.calendar_id import Calendar, easter
from app.services.network.policy import DEFAULT_POLICY
from app.services.network.prebuild import solve_lot_sizing
from app.services.network.requests import plan_quantity
from app.services.network.seasonality import _shrink, learn_series
from app.services.network.sourcing import CostModel, Demand, evaluate, explain, fixed_charge, greedy, min_cost
from app.services.network.stockout_risk import classify, discrete_risk, normal_risk, risk_moments, window_between

TZ = "Asia/Jakarta"


def test_uc02_merchant_a_example():
    # 75 pcs on Thursday night; Fri/Sat/Sun demand 27.6 + 35.9 + 33.1 with CV 0.25
    mu = [27.6, 35.88, 33.12]
    sigma = [0.25 * m for m in mu]
    mu_t, sigma_t = sum(mu), math.sqrt(sum(s * s for s in sigma))
    assert mu_t == pytest.approx(96.6, abs=0.01) and sigma_t == pytest.approx(14.0, abs=0.05)
    p, short = normal_risk([75.0], [mu_t], [sigma_t])
    assert p[0] == pytest.approx(0.938, abs=0.002)          # P(out before Monday) = 93.8 %
    assert short[0] == pytest.approx(22.0, abs=0.3)         # expected shortage ≈ 22 pcs
    p_sun, _ = normal_risk([75.0], [mu[0] + mu[1]], [math.hypot(sigma[0], sigma[1])])
    assert p_sun[0] == pytest.approx(0.154, abs=0.003)      # P(out before Sunday) = 15.4 %


def test_uc03_emergency_quantity_example():
    site = Site(id="A", code="A", name="Merchant A", kind="store", lat=0, lng=0, timezone=TZ, receiving_windows=[])
    sku = Sku(id="S", code="MIE", name="Mi instan", case_pack=24, price=3200, unit_cost=2500, shelf_life_days=None)
    thu = date(2026, 12, 17)
    days = [{"date": (thu + timedelta(days=k)).isoformat(), "mu_day": m, "sigma_day": 0.25 * m}
            for k, m in ((1, 27.6), (2, 35.88), (3, 33.12))]
    now = combine_local(thu, "22:30", TZ)            # after closing: nothing more sells on Thursday
    eta = combine_local(thu + timedelta(days=1), "06:00", TZ)
    arrival = combine_local(thu + timedelta(days=4), "07:00", TZ)   # regular delivery Monday at opening
    q = plan_quantity(site, sku, None, 75.0, days, arrival, now, eta, DEFAULT_POLICY)
    assert q["raw_qty"] == pytest.approx(44.7, abs=0.2)     # 96.6 + 1.645 × 14.0 − 75
    assert q["cases"] == 2 and q["qty"] == 48
    assert q["p_after"] == pytest.approx(0.03, abs=0.005)   # 93.8 % → 3 %
    late = plan_quantity(site, sku, None, 75.0, days, arrival, now, arrival + timedelta(hours=1), DEFAULT_POLICY)
    assert late is None                                      # regular delivery comes first: no emergency


def test_window_shares_follow_trading_hours():
    site = Site(id="A", code="A", name="A", kind="store", lat=0, lng=0, timezone=TZ)
    d = date(2026, 10, 8)
    w = window_between(site, combine_local(d, "14:30", TZ), combine_local(d + timedelta(days=2), "08:00", TZ),
                       DEFAULT_POLICY)
    # trading 07:00-22:00: 7.5 h of 15 left today, a full day, then 1 h before the 08:00 arrival
    assert w.frac == pytest.approx([0.5, 1.0, 1 / 15])


def test_slow_movers_use_discrete_distributions():
    p, short, method = discrete_risk(np.array([1.0]), np.array([2.0]), np.array([2.0]))
    assert method[0] == "poisson"
    assert p[0] == pytest.approx(1 - math.exp(-2) * 3, abs=1e-6)
    assert short[0] == pytest.approx(1 + math.exp(-2), abs=1e-6)       # μ − A + F(0)
    p_nb, _, m_nb = discrete_risk(np.array([1.0]), np.array([2.0]), np.array([6.0]))
    assert m_nb[0] == "negbin" and p_nb[0] < p[0]                       # more mass at zero when overdispersed
    _, _, methods = risk_moments(np.array([3.0, 3.0, 30.0]), np.array([2.0, 2.0, 40.0]), np.array([1.4, 1.5, 8.0]))
    assert list(methods) == ["poisson", "negbin", "normal"]   # σ² ≤ μ: Poisson; σ² > μ: Negative Binomial


def test_severity_thresholds_abc_and_hysteresis():
    pol = DEFAULT_POLICY
    assert classify(0.42, "A", False, pol, None) == "critical"      # A items: critical from 40 %
    assert classify(0.42, "B", False, pol, None) == "warning"
    assert classify(0.47, "B", False, pol, "critical") == "critical"  # stays until below 50 − 5 %
    assert classify(0.44, "B", False, pol, "critical") == "warning"
    assert classify(0.16, "B", False, pol, "warning") == "warning"
    assert classify(0.14, "B", False, pol, "warning") == "ok"
    assert classify(0.10, "C", True, pol, None) == "critical"       # shelf expected empty before delivery


def test_uc04_three_dcs_three_merchants_example():
    sites = {k: Site(id=k, code=k, name=k, kind=kind, lat=0, lng=0, temperature_zones=["dry"])
             for k, kind in (("GP", "central_warehouse"), ("G1", "dc"), ("G2", "dc"))}
    stores = {k: Site(id=k, code=k, name=k, kind="store", lat=0, lng=0) for k in "ABC"}
    sku = Sku(id="S", code="S", name="S", temp_zone="dry", case_pack=24, price=3000, unit_cost=2000)
    km = np.array([[12, 25, 30], [5, 8, 22], [18, 28, 6]], dtype=float)
    policy = {"cost_per_case_km": 120, "drop_cost": 25_000, "deviation_penalty_per_case": 0}
    cost = CostModel(["GP", "G1", "G2"], ["A", "B", "C"], km, km * 2, policy)
    supply = {("GP", "S"): 200, ("G1", "S"): 60, ("G2", "S"): 40}
    demands = [Demand(k.lower(), stores[k], sku, n, 1_000_000) for k, n in (("A", 50), ("B", 40), ("C", 30))]
    g = greedy(demands, sites, supply, cost)
    l1 = min_cost(demands, sites, supply, cost)
    l2, info = fixed_charge(demands, sites, supply, cost, policy)
    assert evaluate(g, demands, cost)["total_cost"] == 251_200
    assert evaluate(l1, demands, cost)["transport_cost"] == 115_200
    assert evaluate(l1, demands, cost)["total_cost"] == 215_200
    assert evaluate(l2, demands, cost)["total_cost"] == 207_000 and info["model"] == "level2"
    explain(l2, demands, sites, supply, cost)
    a = next(x for x in l2 if x.key == "a")
    assert a.source_id == "GP" and a.reason["code"] == "nearest_short" and a.reason["competitor_id"] == "B"


def test_uc04_time_limit_excludes_late_sources():
    src = {k: Site(id=k, code=k, name=k, kind="dc", lat=0, lng=0, temperature_zones=["dry"]) for k in ("NEAR", "FAR")}
    a = Site(id="A", code="A", name="A", kind="store", lat=0, lng=0)
    sku = Sku(id="S", code="S", name="S", temp_zone="dry", case_pack=12, price=10_000, unit_cost=8_000)
    cost = CostModel(["NEAR", "FAR"], ["A"], np.array([[10.0], [80.0]]), np.array([[30.0], [300.0]]),
                     {"cost_per_case_km": 120, "drop_cost": 25_000})
    now = datetime(2026, 10, 8, 3, 0)
    d = Demand("a", a, sku, 5, 100_000, needed_by=now + timedelta(hours=2))
    ready = {"NEAR": now + timedelta(minutes=45), "FAR": now + timedelta(minutes=45)}
    allocs = min_cost([d], src, {("NEAR", "S"): 0, ("FAR", "S"): 50}, cost, ready)
    assert [x.source_id for x in allocs] == [None]        # FAR has stock but cannot arrive in time


def test_uc01_shrinkage_example():
    # ŵ = 1.60 from 2 years, k0 = 2: w* = 1 + 2/4 × 0.60 = 1.30
    assert _shrink(1.6, 1.0, 2, "event") == pytest.approx(1.30)
    assert _shrink(float("nan"), 1.2, 0, "event") == 1.2


def test_uc01_weights_are_learned_from_history():
    rng = np.random.default_rng(7)
    start, end = date(2023, 10, 1), date(2026, 9, 30)
    dates = [start + timedelta(days=k) for k in range((end - start).days + 1)]
    cal = Calendar(None, start, end)
    dow = {5: 1.3, 6: 1.2}
    y = []
    for d in dates:
        m = 50.0 * dow.get(d.weekday(), 0.9) * (1.15 if d.month == 12 else 1.0) * (1.1 if cal.payday(d) else 1.0)
        for ev, k in cal.events(d):
            if ev == "lebaran" and k == -3:
                m *= 1.6
            if ev == "lebaran" and k == 1:
                m *= 0.5
        y.append(rng.normal(m, 0.03 * m))
    out = learn_series(np.array(y), dates, cal)
    w = {k: v.raw for k, v in out.items()}
    assert w[("dow", "sat")] == pytest.approx(1.3, rel=0.04)   # Σ dow = 7: (1.3 + 1.2 + 5 × 0.9) / 7 = 1
    assert w[("dow", "sun")] / w[("dow", "mon")] == pytest.approx(1.2 / 0.9, rel=0.04)
    assert w[("payday", "payday")] == pytest.approx(1.1, abs=0.03)
    assert w[("month", "12")] / w[("month", "6")] == pytest.approx(1.15, rel=0.05)
    assert w[("event", "lebaran:-3")] == pytest.approx(1.6, rel=0.08)
    assert w[("event", "lebaran:1")] == pytest.approx(0.5, rel=0.08)
    assert out[("event", "lebaran:-3")].n == 3           # Lebaran 2024, 2025, 2026


def test_calendar_anchors_offsets_and_suppressed_holidays():
    cal = Calendar(None, date(2026, 1, 1), date(2027, 1, 10))
    assert ("lebaran", -3) in cal.events(date(2026, 3, 17))         # Idul Fitri 20 March 2026
    assert ("lebaran", 1) in cal.events(date(2026, 3, 21))
    assert ("nataru", -1) in cal.events(date(2026, 12, 24))
    assert ("nataru", 7) in cal.events(date(2027, 1, 1))             # window crosses the year boundary
    assert "public_holiday" not in {e for e, _ in cal.events(date(2026, 12, 25))}   # inside Nataru's curve
    assert easter(2026) == date(2026, 4, 5) and cal.is_flag(date(2026, 4, 3), "public_holiday")  # Good Friday
    assert ("imlek", 0) in cal.events(date(2026, 2, 17))


def test_uc06_lot_sizing_pulls_forward_before_a_truck_ban():
    ship, extra, short = solve_lot_sizing([10, 10, 30, 30], [30, 30, 20, 0], room=100, hold=1, penalty=1000)
    assert ship == pytest.approx([30, 30, 20, 0], abs=1e-6)
    assert extra == pytest.approx([20, 40, 30, 0], abs=1e-6) and sum(short) == pytest.approx(0, abs=1e-6)
    ship2, _, short2 = solve_lot_sizing([10, 10, 30, 30], [30, 30, 20, 0], room=15, hold=1, penalty=1000)
    assert sum(short2) == pytest.approx(25, abs=1e-6)    # store room limits how much can be built ahead
    assert max(ship2) <= 30
