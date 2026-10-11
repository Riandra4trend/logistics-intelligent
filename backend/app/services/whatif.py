"""What-if on historical days (LG-FR-73): add drivers, move cut-offs, move or add a depot."""
from __future__ import annotations

import copy
import statistics
from datetime import date, timedelta

from sqlalchemy import select

from app.core.db import session_scope
from app.core.i18n import t
from app.core.timeutil import combine_local, to_local
from app.models import Depot, Order, ServiceType, Shift
from app.services import jobs
from app.services.planning import runner
from app.services.planning.builder import build_batch_problem
from app.services.planning.model import BreakSpec, Problem, PVehicle, Solution
from app.services.routing_engine import profile_for

TYPICAL = {"motorbike": (30, 0.15, 25, 1500, 25000), "car": (400, 2.0, 80, 3000, 35000),
           "van": (700, 4.0, 150, 3500, 40000), "cde": (2500, 12.0, 300, 5000, 60000),
           "cdd": (5000, 20.0, 500, 6500, 75000), "wingbox": (10000, 40.0, 900, 9000, 100000)}


def solution_metrics(problem: Problem, sol: Solution) -> dict:
    used = [r for r in sol.routes if r.stop_ids]
    stops_by = {s.id: s for s in problem.stops}
    deliveries = [sid for r in used for sid in r.stop_ids if stops_by.get(sid) and stops_by[sid].kind == "delivery"]
    late = sum(1 for r in used for tm in r.timings if tm.late_s > 0 and stops_by.get(tm.stop_id) and
               stops_by[tm.stop_id].kind == "delivery")
    total_m = sum(r.distance_m for r in used)
    counts = [len(r.stop_ids) for r in used]
    hours = [r.duration_s / 3600 for r in used]
    orders_planned = len({o for r in used for sid in r.stop_ids for o in (stops_by[sid].order_ids if sid in stops_by else [])})
    return {"total_distance_m": int(total_m), "total_duration_s": int(sum(r.duration_s for r in used)),
            "total_cost": int(sum(r.cost for r in used)), "vehicles_used": len(used),
            "vehicles_available": len(problem.vehicles), "orders_planned": orders_planned,
            "orders_unassigned": len({u.stop_id for u in sol.unassigned}), "late_stops": late,
            "on_time_rate_planned": round(1 - late / len(deliveries), 4) if deliveries else 1.0,
            "km_per_delivery": round(total_m / 1000 / len(deliveries), 3) if deliveries else 0.0,
            "stops_per_vehicle_avg": round(statistics.mean(counts), 2) if counts else 0.0,
            "workload_stddev_stops": round(statistics.pstdev(counts), 2) if len(counts) > 1 else 0.0,
            "workload_stddev_hours": round(statistics.pstdev(hours), 2) if len(hours) > 1 else 0.0,
            "solver_time_s": round(sol.solve_time_s, 2), "objective": sol.objective, "solver": sol.solver,
            "dock_schedule": []}


def _scenario_orders(db, depot: Depot, d: date, shift_min: int | None) -> tuple[list[str], list[str]]:
    base = list(db.scalars(select(Order).where(Order.depot_id == depot.id, Order.plan_date == d,
                                               Order.status != "cancelled")))
    notes: list[str] = []
    if not shift_min:
        return [o.id for o in base], notes
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    keep = []
    for o in base:
        st = sts.get(o.service_type)
        if st is None:
            continue
        cutoff = combine_local(d, st.cutoff_time, depot.timezone) + timedelta(minutes=shift_min)
        created_local_day = to_local(o.order_created_at, depot.timezone).date()
        if shift_min < 0 and created_local_day == d and o.order_created_at > cutoff:
            continue  # would now miss the earlier cut-off → next day
        keep.append(o.id)
    if shift_min > 0:
        nxt = db.scalars(select(Order).where(Order.depot_id == depot.id, Order.plan_date == d + timedelta(days=1),
                                             Order.status != "cancelled"))
        for o in nxt:
            st = sts.get(o.service_type)
            if st is None:
                continue
            cutoff = combine_local(d, st.cutoff_time, depot.timezone) + timedelta(minutes=shift_min)
            if to_local(o.order_created_at, depot.timezone).date() == d and o.order_created_at <= cutoff:
                keep.append(o.id)
    notes.append(t("whatif.cutoff", shift=shift_min, orders=len(keep), baseline=len(base)))
    return keep, notes


def apply_scenario(problem: Problem, sc: dict, notes: list[str]) -> Problem:
    p = copy.deepcopy(problem)
    if sc.get("move_depot_to"):
        loc = (sc["move_depot_to"]["lat"], sc["move_depot_to"]["lng"])
        p.depot_lat, p.depot_lng = loc
        for v in p.vehicles:
            v.start = v.end = loc
        notes.append(t("whatif.depot_moved", lat=loc[0], lng=loc[1]))
    if sc.get("add_depot_at"):
        loc = (sc["add_depot_at"]["lat"], sc["add_depot_at"]["lng"])
        for i, v in enumerate(p.vehicles):
            if i % 2 == 1:
                v.start = v.end = loc
        notes.append(t("whatif.depot_added"))
    n = int(sc.get("add_drivers") or 0)
    if n:
        vtype = sc.get("add_vehicle_type")
        if not vtype:
            types = [v.vehicle_type for v in p.vehicles] or ["motorbike"]
            vtype = max(set(types), key=types.count)
        cap_kg, cap_m3, cap_p, ckm, chr_ = TYPICAL.get(vtype, TYPICAL["van"])
        start_t = min((v.start_time for v in p.vehicles), default=7 * 3600)
        end_t = max((v.end_time for v in p.vehicles), default=17 * 3600)
        skills = frozenset.union(*[v.skills for v in p.vehicles]) if p.vehicles else frozenset({"cod"})
        for i in range(n):
            p.vehicles.append(PVehicle(
                key=f"whatif-{i}", vehicle_id=f"whatif-{i}", driver_id=f"whatif-{i}", driver_name=f"Tambahan {i + 1}",
                vehicle_type=vtype, profile=profile_for(vtype), cap_weight=cap_kg, cap_volume=cap_m3, cap_parcels=cap_p,
                cost_per_km=ckm, cost_per_hour=chr_, start=(p.depot_lat, p.depot_lng), end=(p.depot_lat, p.depot_lng),
                start_time=start_t, end_time=end_t, max_duration=9 * 3600, skills=skills,
                breaks=[BreakSpec(12 * 3600, 13 * 3600, 1800, "Istirahat")]))
        notes.append(t("whatif.drivers_added", n=n, vtype=vtype))
    return p


@jobs.handler("what_if")
def what_if_job(job, progress) -> dict:
    prm = job.params
    sc = prm.get("scenario") or {}
    d = date.fromisoformat(prm["date"])
    with session_scope() as db:
        depot = db.get(Depot, prm["depot_id"])
        notes: list[str] = []
        base_ids = [o.id for o in db.scalars(select(Order).where(Order.depot_id == depot.id, Order.plan_date == d,
                                                                 Order.status != "cancelled"))]
        scen_ids, n2 = _scenario_orders(db, depot, d, sc.get("cutoff_shift_min"))
        notes.extend(n2)
        driver_ids = [s.driver_id for s in db.scalars(select(Shift).where(Shift.depot_id == depot.id, Shift.date == d,
                                                                          Shift.status != "cancelled"))]
        params = {"time_limit_s": 15, "balance_workload": True, "consolidate_same_address": True, "include_breaks": True}
        base = build_batch_problem(db, depot, d, None, base_ids or ["-"], driver_ids or None, params, historical=True)
        scen = build_batch_problem(db, depot, d, None, scen_ids or ["-"], driver_ids or None, params, historical=True)
    if not base.problem.stops:
        raise ValueError("no orders on that date to replay")
    progress(0.1, "baseline")
    base_sol = runner.solve(base.problem, 15)
    progress(0.55, "scenario")
    scen_problem = apply_scenario(scen.problem, sc, notes)
    scen_sol = runner.solve(scen_problem, 15)
    bm, sm = solution_metrics(base.problem, base_sol), solution_metrics(scen_problem, scen_sol)
    return {"date": d.isoformat(), "scenario": sc, "baseline": bm, "result": sm,
            "delta": {"cost": sm["total_cost"] - bm["total_cost"],
                      "distance_km": round((sm["total_distance_m"] - bm["total_distance_m"]) / 1000, 2),
                      "late_stops": sm["late_stops"] - bm["late_stops"],
                      "unassigned": sm["orders_unassigned"] - bm["orders_unassigned"],
                      "vehicles_used": sm["vehicles_used"] - bm["vehicles_used"]},
            "notes": notes + base.warnings[:5]}
