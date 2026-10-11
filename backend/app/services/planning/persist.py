"""Persist solver output as routes/stops, re-time routes after edits, version snapshots, plan metrics."""
from __future__ import annotations

import logging
import statistics
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import iso, local_midnight_utc, utcnow
from app.models import Depot, Order, Plan, Route, RouteStop, RouteVersion, ServiceType, Shift, Wave
from app.services import geo
from app.services.planning.builder import (
    OPEN_STOP,
    BuildResult,
    build_live_context,
    make_vehicle,
    stop_from_route_stop,
)
from app.services.planning.model import Problem, PRoute, PStop, Solution
from app.services.planning.simulate import simulate
from app.services.routing_engine import routing
from app.services.serializers import ROUTE_COLORS, localized_reason

log = logging.getLogger("app.planning.persist")
DONE = ("completed", "failed", "cancelled", "skipped")


def _at(origin: datetime, s: int | None) -> datetime | None:
    return None if s is None else origin + timedelta(seconds=int(s))


def geometry_for(route: Route, depot: Depot) -> tuple[str | None, str]:
    from app.services.routing_engine import profile_for
    pts = [(depot.lat, depot.lng)] + [(s.lat, s.lng) for s in sorted(route.stops, key=lambda x: x.sequence)
                                      if s.status != "cancelled"] + [(depot.lat, depot.lng)]
    if len(pts) <= 2:
        return None, "straight"
    return routing.route_geometry(pts, profile_for(route.vehicle.type if route.vehicle else "car"))


def _stop_row(ps: PStop, orders: dict[str, Order], timing, origin: datetime, route_id: str, seq: int,
              locked: bool = False) -> RouteStop:
    oid = ps.meta.get("order_id") or (ps.order_ids[0] if ps.order_ids else None)
    o = orders.get(oid) if oid else None
    kind = ps.meta.get("kind", ps.kind)
    if o is not None and kind == "pickup":
        ws, we = o.pickup_window_start, o.pickup_window_end
    elif o is not None:
        ws, we = o.window_start, o.window_end
    else:
        ws = we = None
    arrival = _at(origin, timing.service_start) if timing else None
    rs = RouteStop(route_id=route_id, order_id=oid, kind=kind, sequence=seq, status="pending", lat=ps.lat, lng=ps.lng,
                   address=ps.address, area_name=ps.area, service_time_s=ps.service_s, weight_kg=ps.weight,
                   volume_m3=ps.volume, parcel_count=ps.parcels,
                   cod_amount=(o.cod_amount if (o is not None and kind == "delivery") else 0),
                   window_start=ws, window_end=we, deadline=o.deadline if (o is not None and kind == "delivery") else
                   _at(origin, ps.tw_end) if kind == "pickup" else None,
                   planned_arrival=arrival, planned_departure=_at(origin, timing.departure) if timing else None,
                   eta=arrival, locked=locked, data={})
    if ps.pair_with:
        rs.data = {"pair_role": ps.pair_role}
    return rs


def save_solution_routes(db: Session, plan: Plan, depot: Depot, problem: Problem, solution: Solution,
                         orders: dict[str, Order], existing: dict[str, Route] | None = None,
                         locks: dict[tuple[str, str], bool] | None = None) -> list[Route]:
    """Create/refresh one draft route per problem vehicle (empty routes stay as board columns)."""
    existing = existing or {}
    locks = locks or {}
    stops_by_id = {s.id: s for s in problem.stops}
    used_colors = {r.color for r in plan.routes}
    palette = [c for c in ROUTE_COLORS if c not in used_colors] or ROUTE_COLORS
    out: list[Route] = []
    for i, v in enumerate(problem.vehicles):
        pr: PRoute | None = solution.route_for(v.key)
        route = existing.get(v.key)
        if route is None:
            route = Route(plan_id=plan.id, depot_id=depot.id, date=plan.date, wave_id=plan.wave_id,
                          driver_id=v.driver_id, vehicle_id=v.vehicle_id, shift_id=v.shift_id, status="draft",
                          color=palette[i % len(palette)], version=1)
            db.add(route)
            db.flush()
        else:
            for old in list(route.stops):
                db.delete(old)
            db.flush()
            db.expire(route, ["stops"])
        pair_ids: dict[str, str] = {}
        rows: list[RouteStop] = []
        if pr is not None:
            for seq, (sid, tm) in enumerate(zip(pr.stop_ids, pr.timings), start=1):
                ps = stops_by_id[sid]
                lk = locks.get((ps.meta.get("order_id"), ps.meta.get("kind", ps.kind)), False)
                row = _stop_row(ps, orders, tm, problem.origin, route.id, seq, lk)
                db.add(row)
                rows.append(row)
                if ps.pair_with:
                    pair_ids[sid] = row.id or ""
            db.flush()
            # link P&D partners by route stop id
            by_ps = {sid: row for sid, row in zip(pr.stop_ids, rows)}
            for sid, row in by_ps.items():
                ps = stops_by_id[sid]
                if ps.pair_with and ps.pair_with in by_ps:
                    row.data = {**(row.data or {}), "pair_stop_id": by_ps[ps.pair_with].id, "pair_role": ps.pair_role}
            route.start_at = _at(problem.origin, pr.start_time)
            route.end_at = _at(problem.origin, pr.end_time)
            route.planned_distance_m, route.planned_duration_s, route.planned_cost = pr.distance_m, pr.duration_s, pr.cost
            route.load = {"weight_kg": pr.max_load[0], "volume_m3": pr.max_load[1], "parcels": pr.max_load[2],
                          "utilization": pr.utilization}
        else:
            route.start_at = _at(problem.origin, v.start_time)
            route.end_at = route.start_at
            route.planned_distance_m = route.planned_duration_s = route.planned_cost = 0
            route.load = {"weight_kg": 0, "volume_m3": 0, "parcels": 0, "utilization": 0}
        db.flush()
        db.refresh(route)
        route.geometry, route.geometry_source = geometry_for(route, depot) if pr is not None else (None, "straight")
        out.append(route)
    return out


def unassigned_entries(problem: Problem, solution: Solution, build: BuildResult | None) -> list[dict]:
    stops_by_id = {s.id: s for s in problem.stops}
    seen: set[str] = set()
    out: list[dict] = []
    for u in solution.unassigned:
        ps = stops_by_id.get(u.stop_id)
        oid = (ps.meta.get("order_id") if ps else None) or (ps.order_ids[0] if ps and ps.order_ids else None)
        if not oid or oid in seen:
            continue
        seen.add(oid)
        o = build.orders.get(oid) if build else None
        out.append({"order_id": oid, "external_ref": o.external_ref if o else oid,
                    "service_type": o.service_type if o else (ps.service_type if ps else ""),
                    "reason_code": u.reason_code, "reason": localized_reason(u.reason_code)})
    for pre in (build.pre_unassigned if build else []):
        if pre["order_id"] not in seen:
            seen.add(pre["order_id"])
            out.append({**pre, "reason": localized_reason(pre["reason_code"])})
    return out


def plan_metrics(plan: Plan, solution: Solution | None = None, previous: dict | None = None) -> dict:
    routes = [r for r in plan.routes if r.status != "cancelled"]
    used = [r for r in routes if any(s.kind in ("delivery", "pickup") for s in r.stops)]
    deliveries = [s for r in used for s in r.stops if s.kind == "delivery"]
    late = sum(1 for s in deliveries if s.deadline and s.planned_arrival and s.planned_arrival > s.deadline)
    total_m = sum(r.planned_distance_m for r in used)
    stops_counts = [sum(1 for s in r.stops if s.kind in ("delivery", "pickup")) for r in used]
    hours = [r.planned_duration_s / 3600 for r in used]
    prev = previous or {}
    vehicle_plates = {r.vehicle_id: (r.vehicle.plate_number if r.vehicle else "") for r in routes}
    return {
        "total_distance_m": int(total_m), "total_duration_s": int(sum(r.planned_duration_s for r in used)),
        "total_cost": int(sum(r.planned_cost for r in used)), "vehicles_used": len(used),
        "vehicles_available": len(routes),
        "orders_planned": len({s.order_id for r in used for s in r.stops if s.order_id}),
        "orders_unassigned": len(plan.unassigned or []), "late_stops": late,
        "on_time_rate_planned": round(1 - late / len(deliveries), 4) if deliveries else 1.0,
        "km_per_delivery": round(total_m / 1000 / len(deliveries), 3) if deliveries else 0.0,
        "stops_per_vehicle_avg": round(statistics.mean(stops_counts), 2) if stops_counts else 0.0,
        "workload_stddev_stops": round(statistics.pstdev(stops_counts), 2) if len(stops_counts) > 1 else 0.0,
        "workload_stddev_hours": round(statistics.pstdev(hours), 2) if len(hours) > 1 else 0.0,
        "solver_time_s": round(solution.solve_time_s, 2) if solution else prev.get("solver_time_s", 0.0),
        "objective": solution.objective if solution else prev.get("objective", 0),
        "solver": solution.solver if solution else prev.get("solver", "manual"),
        "dock_schedule": [
            {"vehicle_id": d["vehicle_key"], "vehicle_plate": vehicle_plates.get(d["vehicle_key"], ""),
             "dock": d["dock"], "load_start": d.get("load_start_at"), "depart_at": d.get("depart_at")}
            for d in solution.dock_schedule
        ] if solution else prev.get("dock_schedule", []),
    }


def dock_slots(problem: Problem, solution: Solution) -> None:
    """Convert solver-relative dock times to ISO timestamps (in place)."""
    for d in solution.dock_schedule:
        d["load_start_at"] = iso(problem.at(d["load_start"]))
        d["depart_at"] = iso(problem.at(d["depart"]))


# ------------------------------------------------------------------ re-timing after edits

def retime_route(db: Session, route: Route, now: datetime | None = None, geometry: bool = True) -> list[str]:
    """Recompute planned times / load / cost for the route's current sequence. Returns human warnings."""
    now = now or utcnow()
    depot = db.get(Depot, route.depot_id)
    tz = depot.timezone
    origin = local_midnight_utc(route.date, tz)
    drv, veh = route.driver, route.vehicle
    shift = db.get(Shift, route.shift_id) if route.shift_id else None
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    stops = sorted([s for s in route.stops if s.status != "cancelled"], key=lambda s: s.sequence)
    for i, s in enumerate(stops, start=1):
        s.sequence = i
    warnings: list[str] = []
    open_stops = [s for s in stops if s.status in OPEN_STOP]
    live_departed = route.status == "in_progress"
    if live_departed:
        ctx = build_live_context(db, depot, route.date, now, route_ids=[route.id])
        lr = ctx.routes.get(route.vehicle_id)
        if lr is None:
            return warnings
        vehicle = lr.vehicle
        sim_stops = [s for s in open_stops if s not in lr.frozen]
        start_time = lr.start_time
    else:
        wave = db.get(Wave, route.wave_id) if route.wave_id else None
        start_s = int(((shift.start_at if shift else route.start_at or now) - origin).total_seconds())
        if wave is not None:
            start_s = max(start_s, int((wave.start_at - origin).total_seconds()))
        if route.status == "published":
            start_s = max(start_s, int((now - origin).total_seconds()))
        end_s = int(((shift.end_at if shift else origin + timedelta(hours=22)) - origin).total_seconds())
        vehicle = make_vehicle(veh, drv, shift, depot, origin, route.date, start_s, max(start_s, end_s),
                               int(drv.max_working_hours * 3600))
        sim_stops = open_stops
        start_time = start_s
    picked = {s.id for s in route.stops if s.kind in ("pickup", "transfer_pickup") and s.status == "completed"}
    pstops = [stop_from_route_stop(s, origin, sts, live_departed, vehicle.key, picked) for s in sim_stops]
    pts = [vehicle.start, vehicle.end] + [(p.lat, p.lng) for p in pstops]
    m = routing.matrix(pts, vehicle.profile, depart_at=origin + timedelta(seconds=start_time),
                       avoid_toll=not vehicle.toll_allowed, tzname=tz)
    idx = {p.id: 2 + i for i, p in enumerate(pstops)}

    def travel(a, b):
        i = 0 if a is None else idx[a]
        j = 1 if b is None else idx[b]
        return int(m.durations[i, j]), int(m.distances[i, j])

    sim = simulate(vehicle, pstops, travel, start_time=start_time)
    if not live_departed and sim.timings and sim.timings[0].wait > 0 and route.status == "draft":
        # leave later instead of waiting at the first window
        sim = simulate(vehicle, pstops, travel, start_time=start_time + sim.timings[0].wait)
    by_id = {s.id: s for s in sim_stops}
    for tm in sim.timings:
        rs = by_id[tm.stop_id]
        rs.planned_arrival = origin + timedelta(seconds=tm.service_start)
        rs.planned_departure = origin + timedelta(seconds=tm.departure)
        rs.eta = rs.planned_arrival
        rs.eta_p10 = rs.eta_p90 = None
    if not live_departed:
        route.start_at = origin + timedelta(seconds=sim.start_time)
        route.planned_distance_m, route.planned_duration_s, route.planned_cost = sim.distance_m, sim.duration_s, sim.cost
    route.end_at = origin + timedelta(seconds=sim.end_time) if sim_stops else route.end_at
    route.load = {"weight_kg": sim.max_load[0], "volume_m3": sim.max_load[1], "parcels": sim.max_load[2],
                  "utilization": sim.utilization}
    # warnings
    for v in sim.violations:
        kind = v.split(":")[0]
        if kind == "capacity":
            warnings.append(f"{route.driver.name}: kapasitas kendaraan terlampaui ({v.split(':')[1]})")
        elif kind == "shift_end":
            warnings.append(f"{route.driver.name}: rute melewati akhir shift")
        elif kind == "max_duration":
            warnings.append(f"{route.driver.name}: melebihi jam kerja maksimum")
        elif kind == "tw":
            warnings.append(f"{route.driver.name}: jendela waktu tidak terpenuhi")
    if sim.late_stops:
        warnings.append(f"{route.driver.name}: {sim.late_stops} stop diperkirakan terlambat")
    for s in sim_stops:
        ps = next(p for p in pstops if p.id == s.id)
        if not ps.required_skills <= vehicle.skills:
            warnings.append(f"{route.driver.name}: tidak memiliki keahlian {', '.join(sorted(ps.required_skills - vehicle.skills))}")
        if ps.allowed_vehicle_types and vehicle.vehicle_type not in ps.allowed_vehicle_types:
            warnings.append(f"{route.driver.name}: jenis kendaraan {vehicle.vehicle_type} tidak sesuai layanan")
    if geometry:
        db.flush()
        db.refresh(route)
        route.geometry, route.geometry_source = geometry_for(route, depot)
    return list(dict.fromkeys(warnings))


def snapshot_version(db: Session, route: Route, reason: str, reopt_event_id: str | None = None,
                     bump: bool = True) -> RouteVersion:
    if bump:
        route.version = (route.version or 1) + 1
    snap = [{"route_stop_id": s.id, "order_id": s.order_id, "sequence": s.sequence, "kind": s.kind,
             "status": s.status, "lat": s.lat, "lng": s.lng, "planned_arrival": iso(s.planned_arrival),
             "deadline": iso(s.deadline)}
            for s in sorted(route.stops, key=lambda x: x.sequence)]
    rv = RouteVersion(route_id=route.id, version=route.version, reason=reason, reopt_event_id=reopt_event_id,
                      snapshot=snap, planned_distance_m=route.planned_distance_m, geometry=route.geometry)
    db.add(rv)
    return rv


def resequence_numbers(stops: list[RouteStop]) -> None:
    for i, s in enumerate(stops, start=1):
        s.sequence = i


def remaining_after_fixed(route: Route, now: datetime | None = None) -> tuple[list[RouteStop], list[RouteStop]]:
    """(fixed prefix: done + frozen, movable open stops) in sequence order."""
    from app.services.serializers import is_frozen, next_stop
    stops = sorted(route.stops, key=lambda s: s.sequence)
    nxt = next_stop(route)
    fixed, movable = [], []
    for s in stops:
        if s.status in DONE or is_frozen(s, route, nxt.id if nxt else None):
            if movable:  # frozen stop after a movable one cannot happen; keep order stable
                movable.append(s)
            else:
                fixed.append(s)
        else:
            movable.append(s)
    return fixed, movable


def haversine_detour(prev: tuple[float, float], nxt: tuple[float, float] | None, p: tuple[float, float]) -> float:
    if nxt is None:
        return geo.haversine_m(prev[0], prev[1], p[0], p[1])
    return (geo.haversine_m(prev[0], prev[1], p[0], p[1]) + geo.haversine_m(p[0], p[1], nxt[0], nxt[1])
            - geo.haversine_m(prev[0], prev[1], nxt[0], nxt[1]))
