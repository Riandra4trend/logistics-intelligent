"""Pre-build stock before peak season (docs/PROCUREMENT_USE_CASES.md UC-06).

In the peak week (Lebaran, Nataru) what the stores need can exceed what a DC can ship per day (throughput, docks,
trucks), and the government restricts large trucks on toll roads during mudik. Goods must leave earlier. Per DC, a
lot-sizing LP over the planning window:

    min  Σ_t h × E_t + Σ_t p × short_t
    s.t. E_t = E_{t−1} + ship_t − D_t + short_t      E_t: stock built up at the stores above their normal level
         ship_t ≤ Cap_t                             Cap_t = throughput × factor (0 when the DC is closed,
                                                    `truck_ban_capacity_factor` on truck-ban days)
         E_t ≤ room                                 shelf + backroom space left at the stores

Perishables (shelf life < 30 days) cannot be pre-built: they ship on their day and use capacity first, except on
days when nothing leaves the DC, when they go out with the days before (within their shelf life). The result
gives the pull-forward per day and per store, and the extra stock the DC must hold per SKU (fed to purchase
orders, UC-07). An applied plan adds its per-store quantities to regular replenishment.
"""
from __future__ import annotations

import logging
from collections import defaultdict
from datetime import date, timedelta

import numpy as np
from ortools.linear_solver import pywraplp
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import InventoryLevel, PrebuildPlan, Site, Sku
from app.services.network.calendar_id import Calendar
from app.services.network.policy import get_policy

log = logging.getLogger("app.prebuild")
PERISHABLE_DAYS = 30


def is_perishable(sku: Sku) -> bool:
    return sku.shelf_life_days is not None and sku.shelf_life_days < PERISHABLE_DAYS


def solve_lot_sizing(demand: list[float], capacity: list[float], room: float, hold: float, penalty: float):
    """LP above; returns (ship, extra, short) per day."""
    T = len(demand)
    solver = pywraplp.Solver.CreateSolver("GLOP")
    ship = [solver.NumVar(0, max(0.0, capacity[t]), f"ship{t}") for t in range(T)]
    extra = [solver.NumVar(0, max(0.0, room), f"e{t}") for t in range(T)]
    short = [solver.NumVar(0, solver.infinity(), f"s{t}") for t in range(T)]
    for t in range(T):
        prev = extra[t - 1] if t else 0
        solver.Add(extra[t] == prev + ship[t] - demand[t] + short[t])
    solver.Minimize(sum(hold * extra[t] + penalty * short[t] for t in range(T)))
    if solver.Solve() not in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        raise ValueError("pre-build model has no solution")
    return ([v.solution_value() for v in ship], [v.solution_value() for v in extra],
            [v.solution_value() for v in short])


def run(db: Session, plan: PrebuildPlan) -> dict:
    from app.services.network.procurement import served_merchants
    from app.services.network.seasonality import WeightBook
    from app.services.network.stockout_risk import demand_matrix
    policy = get_policy(db)
    dc = db.get(Site, plan.dc_id)
    if dc is None:
        raise ValueError("DC not found")
    days = [plan.start + timedelta(days=k) for k in range((plan.end - plan.start).days + 1)]
    cal = Calendar(db, plan.start - timedelta(days=60), plan.end)
    skus = [s for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))
            if s.temp_zone in (dc.temperature_zones or ["dry"])]
    served = served_merchants(db, [dc])
    stores = {m.id: m for (sid, _z), ms in served.items() for m in ms}
    sku_by_id = {s.id: s for s in skus}
    invs = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_(list(stores)), InventoryLevel.sku_id.in_(list(sku_by_id))))} if stores else {}
    zone_ok = {(m.id, z) for (sid, z), ms in served.items() for m in ms}
    keys = [k for k in invs if (k[0], sku_by_id[k[1]].temp_zone) in zone_ok]
    mu, _sigma, _src = demand_matrix(db, keys, days, utcnow(), WeightBook.load(db), cal) if keys else \
        (np.zeros((0, len(days))), None, None)
    cases = np.array([[mu[r, j] / max(1, sku_by_id[k].case_pack) for j in range(len(days))]
                      for r, (_, k) in enumerate(keys)]) if keys else np.zeros((0, len(days)))
    perish = np.array([is_perishable(sku_by_id[k]) for _, k in keys], dtype=bool) if keys else np.zeros(0, bool)
    d_dry = cases[~perish].sum(axis=0) if keys else np.zeros(len(days))
    d_perish = cases[perish].sum(axis=0) if keys else np.zeros(len(days))
    throughput = float(dc.throughput_cases_per_day or 0)
    ban_factor = float(policy.get("truck_ban_capacity_factor", 0.0))
    flags, cap, full_cap = [], [], []
    d_perish_raw = d_perish.copy()
    d_dry, d_perish = d_dry.astype(float).copy(), d_perish.astype(float).copy()
    for j, d in enumerate(days):
        f = 1.0
        flag = None
        if cal.is_flag(d, "dc_closed"):
            f, flag = 0.0, "dc_closed"
        elif cal.is_flag(d, "truck_ban"):
            f, flag = ban_factor, "truck_ban"
        flags.append(flag)
        base = throughput if throughput > 0 else float(d_dry[j] + d_perish[j]) * 10
        full_cap.append(base * f)
        if base * f <= 0:   # nothing leaves: that day's perishables must ship earlier as well
            d_dry[j] += d_perish[j]
            d_perish[j] = 0.0
        cap.append(max(0.0, base * f - float(d_perish[j])))
    room_units = 0.0
    key_set = set(keys)
    for k, i in invs.items():
        if k not in key_set or is_perishable(sku_by_id[k[1]]):
            continue
        shelf = float(i.shelf_capacity or 0)
        room_units += max(0.0, shelf * (1 + float(policy.get("backroom_factor", 0.5))) - float(i.on_hand or 0)) \
            / max(1, sku_by_id[k[1]].case_pack)
    margins = [max(0, s.price - s.unit_cost) * s.case_pack for s in skus if not is_perishable(s)]
    penalty = float(np.mean(margins)) if margins else 50_000.0
    hold = float(policy.get("prebuild_holding_cost_per_case_day", 150))
    ship, extra, short = solve_lot_sizing([float(x) for x in d_dry], cap, room_units, hold, max(penalty, hold * 60))
    peak_days = [j for j in range(len(days)) if extra[j] > 1e-6 and ship[j] < d_dry[j] - 1e-6] or \
        [j for j in range(len(days)) if d_dry[j] > cap[j] + 1e-6]
    build_days = [j for j in range(len(days)) if ship[j] > d_dry[j] + 1e-6]
    # per store: build quantities split by each store's share of peak-day demand, capped by its own room
    store_share: dict[str, float] = defaultdict(float)
    store_room: dict[str, float] = defaultdict(float)
    for r, (sid, kid) in enumerate(keys):
        if perish[r]:
            continue
        store_share[sid] += float(sum(cases[r, j] for j in peak_days))
        i = invs[(sid, kid)]
        store_room[sid] += max(0.0, float(i.shelf_capacity or 0) * (1 + float(policy.get("backroom_factor", 0.5)))
                               - float(i.on_hand or 0)) / max(1, sku_by_id[kid].case_pack)
    total_share = sum(store_share.values()) or 1.0
    per_store: dict[str, dict[str, float]] = defaultdict(dict)
    for j in build_days:
        amount = ship[j] - float(d_dry[j])
        for sid, sh in store_share.items():
            give = min(amount * sh / total_share, store_room[sid] - sum(per_store[sid].values()))
            if give > 0.05:
                per_store[sid][days[j].isoformat()] = round(give, 1)
    # per SKU: extra DC stock = peak pre-built stock split by SKU share of peak demand (non-perishable)
    sku_peak: dict[str, float] = defaultdict(float)
    for r, (_sid, kid) in enumerate(keys):
        if not perish[r]:
            sku_peak[kid] += float(sum(cases[r, j] for j in peak_days))
    peak_extra = max(extra) if extra else 0.0
    total_peak = sum(sku_peak.values()) or 1.0
    first_build = days[build_days[0]] if build_days else plan.start
    sku_items = [{"sku_id": kid, "sku_code": sku_by_id[kid].code,
                  "extra_cases": round(peak_extra * v / total_peak, 1),
                  "extra_units": round(peak_extra * v / total_peak * sku_by_id[kid].case_pack),
                  "needed_by": first_build.isoformat()}
                 for kid, v in sorted(sku_peak.items(), key=lambda x: -x[1]) if peak_extra * v / total_peak >= 0.5]
    out_days = [{"date": d.isoformat(), "demand_cases": round(float(d_dry[j] + d_perish[j]), 1),
                 "perishable_cases": round(float(d_perish_raw[j]), 1), "capacity_cases": round(full_cap[j], 1),
                 "ship_cases": round(ship[j] + float(d_perish[j]), 1), "pull_forward_cases": round(ship[j] - float(d_dry[j]), 1),
                 "extra_stock_cases": round(extra[j], 1), "short_cases": round(short[j], 1), "flag": flags[j]}
                for j, d in enumerate(days)]
    return {"dc_id": dc.id, "dc_code": dc.code, "stores": len(stores), "sku_count": items_count(keys),
            "throughput_cases_per_day": throughput or None, "room_cases": round(room_units, 1),
            "total_pull_forward_cases": round(sum(max(0.0, ship[j] - float(d_dry[j])) for j in range(len(days))), 1),
            "peak_extra_cases": round(peak_extra, 1), "short_cases": round(sum(short), 1),
            "days": out_days,
            "store_allocations": [{"store_id": sid, "store_code": stores[sid].code, "by_date": v,
                                   "total_cases": round(sum(v.values()), 1)}
                                  for sid, v in sorted(per_store.items(), key=lambda x: -sum(x[1].values())) if v],
            "skus": sku_items}


def items_count(keys) -> int:
    return len({k for _, k in keys})


def activate(db: Session, plan: PrebuildPlan, user: str) -> PrebuildPlan:
    """One active plan per DC and overlapping period: older ones are archived."""
    from app.core.errors import conflict
    if plan.status not in ("completed", "archived"):
        raise conflict("conflict", f"pre-build plan is {plan.status}")
    for other in db.scalars(select(PrebuildPlan).where(PrebuildPlan.dc_id == plan.dc_id,
                                                       PrebuildPlan.status == "active", PrebuildPlan.id != plan.id)):
        if other.start <= plan.end and other.end >= plan.start:
            other.status = "archived"
    plan.status, plan.applied_at, plan.applied_by = "active", utcnow(), user
    db.commit()
    return plan


def store_extra_cases(db: Session, store_id: str, delivery: date, previous_delivery: date | None) -> float:
    """Cases an active pre-build plan adds to a store's delivery on `delivery` (its build quantities dated after the
    previous delivery, up to this one)."""
    total = 0.0
    lo = previous_delivery or delivery - timedelta(days=7)
    for plan in db.scalars(select(PrebuildPlan).where(PrebuildPlan.status == "active",
                                                      PrebuildPlan.start <= delivery, PrebuildPlan.end >= lo)):
        for a in (plan.result or {}).get("store_allocations", []):
            if a["store_id"] != store_id:
                continue
            for d, c in a["by_date"].items():
                if lo < date.fromisoformat(d) <= delivery:
                    total += float(c)
    return total
