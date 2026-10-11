"""Store-to-DC assignment (LG-FR-93) and delivery-day planning (LG-FR-94) with OR-Tools CP-SAT."""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date, timedelta

from ortools.sat.python import cp_model
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import DeliverySchedule, SalesHistory, Site, Sku, StoreAssignment
from app.services import geo

ZONES = ("dry", "chilled", "frozen")
COST_PER_CASE_KM = 120          # IDR, trucking cost proxy
CHANGE_PENALTY = 50_000         # IDR per reassignment (stability)
OVERFLOW_PENALTY = 5_000        # IDR per case above DC weekly throughput
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
PATTERNS: dict[int, list[tuple[str, ...]]] = {
    7: [WEEKDAYS],
    6: [("mon", "tue", "wed", "thu", "fri", "sat")],
    4: [("mon", "tue", "thu", "fri"), ("tue", "wed", "fri", "sat"), ("mon", "wed", "thu", "sat")],
    3: [("mon", "wed", "fri"), ("tue", "thu", "sat"), ("mon", "thu", "sat")],
    2: [("mon", "thu"), ("tue", "fri"), ("wed", "sat")],
    1: [("mon",), ("tue",), ("wed",), ("thu",), ("fri",), ("sat",)],
}


def weekly_cases(db: Session, store_ids: list[str], days: int = 28) -> dict[tuple[str, str], float]:
    end = date.today()
    start = end - timedelta(days=days)
    skus = {s.id: s for s in db.scalars(select(Sku))}
    out: dict[tuple[str, str], float] = defaultdict(float)
    rows = db.execute(select(SalesHistory.site_id, SalesHistory.sku_id, func.sum(SalesHistory.qty))
                      .where(SalesHistory.site_id.in_(store_ids), SalesHistory.date > start)
                      .group_by(SalesHistory.site_id, SalesHistory.sku_id))
    for site_id, sku_id, qty in rows:
        sku = skus.get(sku_id)
        if sku is None:
            continue
        out[(site_id, sku.temp_zone)] += float(qty or 0) / sku.case_pack * 7 / days
    return out


def optimize_assignment(db: Session, temp_zone: str | None = None, time_limit_s: float = 20) -> dict:
    stores = list(db.scalars(select(Site).where(Site.kind == "store", Site.is_active.is_(True))))
    dcs = list(db.scalars(select(Site).where(Site.kind == "dc", Site.is_active.is_(True))))
    zones = [temp_zone] if temp_zone else list(ZONES)
    current = {(a.store_id, a.temp_zone): a for a in db.scalars(select(StoreAssignment))}
    demand = weekly_cases(db, [s.id for s in stores])
    m = cp_model.CpModel()
    x: dict[tuple[str, str, str], cp_model.IntVar] = {}
    cost_terms = []
    pairs = []
    for s in stores:
        for z in zones:
            if z not in (s.temperature_zones or ["dry"]):
                continue
            w = demand.get((s.id, z), 0.0)
            cands = [d for d in dcs if z in (d.temperature_zones or ["dry"])]
            if not cands:
                continue
            cur = current.get((s.id, z))
            if cur is not None and cur.locked:
                cands = [d for d in cands if d.id == cur.dc_id] or cands
            vars_ = []
            for d in cands:
                v = m.NewBoolVar(f"x_{s.code}_{z}_{d.code}")
                x[(s.id, z, d.id)] = v
                vars_.append(v)
                km = geo.haversine_m(s.lat, s.lng, d.lat, d.lng) * 1.3 / 1000
                c = int(round(km * max(w, 1.0) * COST_PER_CASE_KM))
                if cur is not None and cur.dc_id != d.id:
                    c += CHANGE_PENALTY
                cost_terms.append(c * v)
            m.AddExactlyOne(vars_)
            pairs.append((s, z, w))
    overflow_terms = []
    loads = {}
    for d in dcs:
        load = sum(int(round(w)) * x[(s.id, z, d.id)] for s, z, w in pairs if (s.id, z, d.id) in x)
        loads[d.id] = load
        if d.throughput_cases_per_day:
            cap = int(d.throughput_cases_per_day * 6)
            over = m.NewIntVar(0, 10**9, f"over_{d.code}")
            m.Add(load - cap <= over)
            overflow_terms.append(OVERFLOW_PENALTY * over)
    m.Minimize(sum(cost_terms) + sum(overflow_terms))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit_s)
    solver.parameters.num_workers = 4
    status = solver.Solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise ValueError("assignment model infeasible")
    changes, cost_before, cost_after = [], 0, 0
    dc_load: dict[str, float] = defaultdict(float)
    codes = {d.id: d.code for d in dcs}
    for s, z, w in pairs:
        chosen = next(did for (sid, zz, did), v in x.items() if sid == s.id and zz == z and solver.Value(v))
        km_after = geo.haversine_m(s.lat, s.lng, *_loc(dcs, chosen)) * 1.3 / 1000
        cost_after += km_after * w * COST_PER_CASE_KM
        dc_load[chosen] += w
        cur = current.get((s.id, z))
        if cur is not None:
            cost_before += geo.haversine_m(s.lat, s.lng, *_loc(dcs, cur.dc_id)) * 1.3 / 1000 * w * COST_PER_CASE_KM
        else:
            cost_before += km_after * w * COST_PER_CASE_KM
        if cur is None or cur.dc_id != chosen:
            changes.append({"store_id": s.id, "store_code": s.code, "temp_zone": z,
                            "from_dc_id": cur.dc_id if cur else None, "to_dc_id": chosen})
    return {"changes": changes, "cost_before": int(cost_before), "cost_after": int(cost_after),
            "dc_load": [{"dc_id": d.id, "dc_code": codes[d.id], "load": round(dc_load.get(d.id, 0.0), 1),
                         "capacity": (d.throughput_cases_per_day * 6) if d.throughput_cases_per_day else None}
                        for d in dcs]}


def _loc(dcs: list[Site], dc_id: str) -> tuple[float, float]:
    d = next((d for d in dcs if d.id == dc_id), dcs[0])
    return d.lat, d.lng


def apply_assignment(db: Session, result: dict) -> int:
    n = 0
    for ch in result.get("changes", []):
        row = db.scalar(select(StoreAssignment).where(StoreAssignment.store_id == ch["store_id"],
                                                      StoreAssignment.temp_zone == ch["temp_zone"]))
        if row is None:
            db.add(StoreAssignment(store_id=ch["store_id"], temp_zone=ch["temp_zone"], dc_id=ch["to_dc_id"],
                                   effective_from=utcnow().date()))
        elif not row.locked:
            row.dc_id, row.effective_from = ch["to_dc_id"], utcnow().date()
        else:
            continue
        n += 1
    db.commit()
    return n


# ------------------------------------------------------------------ delivery days (LG-FR-94)

def frequency_for(weekly: float, drop_target: float = 40.0) -> int:
    f = max(1, math.ceil(weekly / drop_target))
    for allowed in (1, 2, 3, 4, 6, 7):
        if f <= allowed:
            return allowed
    return 7


def optimize_delivery_days(db: Session, dc_id: str | None = None, time_limit_s: float = 15) -> dict:
    stores = list(db.scalars(select(Site).where(Site.kind == "store", Site.is_active.is_(True))))
    assign = {a.store_id: a.dc_id for a in db.scalars(select(StoreAssignment).where(StoreAssignment.temp_zone == "dry"))}
    if dc_id:
        stores = [s for s in stores if assign.get(s.id) == dc_id]
    demand = weekly_cases(db, [s.id for s in stores])
    current = {d.store_id: d for d in db.scalars(select(DeliverySchedule))}
    m = cp_model.CpModel()
    choice: dict[str, list[tuple[tuple[str, ...], cp_model.IntVar]]] = {}
    per_drop: dict[str, int] = {}
    groups: dict[str, list[str]] = defaultdict(list)
    for s in stores:
        weekly = sum(demand.get((s.id, z), 0.0) for z in ZONES)
        cur = current.get(s.id)
        if cur is not None and cur.locked and cur.weekdays:
            pats = [tuple(cur.weekdays)]
        else:
            f = frequency_for(weekly)
            pats = PATTERNS.get(f, PATTERNS[7])
        per_drop[s.id] = int(round(weekly / max(1, len(pats[0]))))
        opts = []
        for p in pats:
            v = m.NewBoolVar(f"p_{s.code}_{''.join(d[0] for d in p)}")
            opts.append((p, v))
        m.AddExactlyOne([v for _, v in opts])
        choice[s.id] = opts
        groups[assign.get(s.id, "unassigned")].append(s.id)
    peak_terms, change_terms = [], []
    for g, ids in groups.items():
        peak = m.NewIntVar(0, 10**9, f"peak_{g}")
        for day in WEEKDAYS[:6]:
            load = sum(per_drop[sid] * v for sid in ids for p, v in choice[sid] if day in p)
            m.Add(load <= peak)
        peak_terms.append(peak)
    for sid, opts in choice.items():
        cur = current.get(sid)
        if cur is not None and cur.weekdays:
            for p, v in opts:
                if list(p) != list(cur.weekdays):
                    change_terms.append(v)
    m.Minimize(100 * sum(peak_terms) + sum(change_terms))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit_s)
    solver.parameters.num_workers = 4
    status = solver.Solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise ValueError("delivery-day model infeasible")
    codes = {s.id: s.code for s in stores}
    before = {d: 0 for d in WEEKDAYS}
    after = {d: 0 for d in WEEKDAYS}
    schedules = []
    for sid, opts in choice.items():
        p = next(p for p, v in opts if solver.Value(v))
        for d in p:
            after[d] += per_drop[sid]
        cur = current.get(sid)
        for d in (cur.weekdays if cur and cur.weekdays else WEEKDAYS[:6]):
            before[d] += int(round(sum(demand.get((sid, z), 0.0) for z in ZONES) / max(1, len(cur.weekdays) if cur and cur.weekdays else 6)))
        schedules.append({"store_id": sid, "store_code": codes[sid], "weekdays": list(p), "frequency": len(p),
                          "locked": bool(cur.locked) if cur else False})
    return {"schedules": schedules, "daily_load_before": [{"weekday": d, "cases": before[d]} for d in WEEKDAYS],
            "daily_load_after": [{"weekday": d, "cases": after[d]} for d in WEEKDAYS]}


def apply_delivery_days(db: Session, result: dict) -> int:
    n = 0
    for s in result.get("schedules", []):
        row = db.get(DeliverySchedule, s["store_id"])
        if row is None:
            db.add(DeliverySchedule(store_id=s["store_id"], weekdays=s["weekdays"], frequency=s["frequency"]))
        elif not row.locked:
            row.weekdays, row.frequency = s["weekdays"], s["frequency"]
        else:
            continue
        n += 1
    db.commit()
    return n
