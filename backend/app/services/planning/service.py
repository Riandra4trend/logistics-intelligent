"""Planning use-cases: wave plans (jobs), publish/discard, draft re-optimization with locks, shadow plans,
manual moves / resequencing (LG-FR-20..26)."""
from __future__ import annotations

import csv
import importlib.util
import io
import logging
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.db import session_scope
from app.core.errors import AppError, bad_request, conflict, not_found
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import combine_local, utcnow
from app.models import AuditLog, Depot, Driver, Order, Plan, Route, RouteStop, Shift, Wave
from app.services import jobs
from app.services.driver_notify import notify_driver
from app.services.planning import runner
from app.services.planning.builder import build_batch_problem
from app.services.planning.persist import (
    DONE,
    dock_slots,
    plan_metrics,
    remaining_after_fixed,
    resequence_numbers,
    retime_route,
    save_solution_routes,
    snapshot_version,
    unassigned_entries,
)
from app.services.serializers import is_frozen, next_stop, plan_out, route_out

log = logging.getLogger("app.planning")
LIVE = ("published", "in_progress")


# ------------------------------------------------------------------ waves

def ensure_waves(db: Session, depot: Depot, d: date) -> list[Wave]:
    existing = {w.name: w for w in db.scalars(select(Wave).where(Wave.depot_id == depot.id, Wave.date == d))}
    for tpl in depot.waves or []:
        if tpl.get("name") in existing:
            continue
        try:
            w = Wave(depot_id=depot.id, date=d, name=tpl["name"],
                     cutoff_at=combine_local(d, tpl["cutoff"], depot.timezone),
                     start_at=combine_local(d, tpl["start"], depot.timezone))
        except (KeyError, ValueError):
            continue
        db.add(w)
        existing[w.name] = w
    db.flush()
    return sorted(existing.values(), key=lambda w: w.start_at)


def wave_orders_count(db: Session, wave: Wave) -> int:
    from sqlalchemy import func
    return db.scalar(select(func.count(Order.id)).where(
        Order.depot_id == wave.depot_id, Order.status.in_(("pending", "needs_geocode")), Order.plan_date <= wave.date,
        Order.order_created_at <= wave.cutoff_at)) or 0


# ------------------------------------------------------------------ plan creation & job

def create_plan(db: Session, user_email: str, depot: Depot, d: date, wave_id: str | None, order_ids, driver_ids,
                params: dict) -> Plan:
    if wave_id:
        wave = db.get(Wave, wave_id)
        if wave is None or wave.depot_id != depot.id:
            raise not_found("wave")
    p = {"time_limit_s": 30, "balance_workload": True, "use_territories": False, "respect_restrictions": True,
         "consolidate_same_address": True, "solver": "ortools", "include_breaks": True}
    p.update({k: v for k, v in (params or {}).items() if v is not None})
    p["time_limit_s"] = int(max(3, min(300, p.get("time_limit_s") or 30)))
    if p.get("solver") == "pyvrp" and importlib.util.find_spec("pyvrp") is None:
        raise AppError(422, "validation_error", "the PyVRP benchmark solver is not installed on this server",
                       {"fields": [{"loc": ["params", "solver"], "msg": "pyvrp is not installed"}]})
    plan = Plan(depot_id=depot.id, date=d, wave_id=wave_id, status="queued", params=p, created_by=user_email,
                request={"order_ids": order_ids or None, "driver_ids": driver_ids or None, "mode": "new"})
    db.add(plan)
    if wave_id:
        db.get(Wave, wave_id).status = "planning"
    db.flush()
    job = jobs.enqueue(db, "plan", {"plan_id": plan.id}, user_email)
    plan.job_id = job.id
    db.commit()
    return plan


def _publish_plan_event(plan_id: str, depot_id: str, status: str, progress: float) -> None:
    bus.publish("plan.updated", depot_id, {"plan_id": plan_id, "status": status, "progress": round(progress, 3)},
                throttle_key=f"plan:{plan_id}:{status}", throttle_s=1.0 if status == "running" else 0)


def _apply_draft_locks(problem, plan: Plan, route_ids: list[str] | None) -> tuple[dict[str, Route], set[str]]:
    """Locked routes / routes outside `route_ids` are kept as-is; locked stops keep driver + relative order."""
    keep_vehicle_keys: set[str] = set()
    existing: dict[str, Route] = {}
    by_order_kind = {}
    for s in problem.stops:
        by_order_kind[(s.meta.get("order_id"), s.meta.get("kind", s.kind))] = s
    for r in plan.routes:
        if r.status != "draft":
            continue
        existing[r.vehicle_id] = r
        if r.locked or (route_ids and r.id not in route_ids):
            keep_vehicle_keys.add(r.vehicle_id)
            continue
        veh = next((v for v in problem.vehicles if v.key == r.vehicle_id), None)
        if veh is None:
            continue
        for rs in sorted(r.stops, key=lambda x: x.sequence):
            if not rs.locked:
                continue
            ps = by_order_kind.get((rs.order_id, rs.kind))
            if ps is None:
                continue
            ps.mandatory = True
            ps.allowed_vehicles = {veh.key}
            veh.fixed_sequence.append(ps.id)
    if keep_vehicle_keys:
        kept_orders = {rs.order_id for r in plan.routes if r.vehicle_id in keep_vehicle_keys for rs in r.stops}
        problem.vehicles = [v for v in problem.vehicles if v.key not in keep_vehicle_keys]
        problem.stops = [s for s in problem.stops if s.meta.get("order_id") not in kept_orders]
        for s in problem.stops:
            if s.allowed_vehicles:
                s.allowed_vehicles -= keep_vehicle_keys
    return existing, keep_vehicle_keys


@jobs.handler("plan")
def run_plan_job(job, progress) -> dict:
    plan_id = job.params["plan_id"]
    with session_scope() as db:
        plan = db.get(Plan, plan_id)
        if plan is None or plan.status in ("discarded", "published"):
            return {"plan_id": plan_id, "skipped": True}
        plan.status, plan.progress, plan.error = "running", 0.02, None
        depot = db.get(Depot, plan.depot_id)
        wave = db.get(Wave, plan.wave_id) if plan.wave_id else None
        req = plan.request or {}
        mode = req.get("mode", "new")
        order_ids = req.get("order_ids")
        driver_ids = req.get("driver_ids")
        if mode == "reoptimize":
            order_ids = sorted({s.order_id for r in plan.routes for s in r.stops if s.order_id}
                               | {u["order_id"] for u in (plan.unassigned or [])})
            driver_ids = sorted({r.driver_id for r in plan.routes})
        build = build_batch_problem(db, depot, plan.date, wave, order_ids, driver_ids, plan.params)
        locks = {(rs.order_id, rs.kind): True for r in plan.routes for rs in r.stops if rs.locked}
        existing_ids: dict[str, str] = {}
        if mode == "reoptimize":
            existing, _ = _apply_draft_locks(build.problem, plan, req.get("route_ids"))
            existing_ids = {vid: r.id for vid, r in existing.items()}  # ORM objects must not cross sessions
        problem = build.problem
        warnings = build.warnings
        depot_id = depot.id
    _publish_plan_event(plan_id, depot_id, "running", 0.02)

    def prog(p: float) -> None:
        val = 0.05 + 0.85 * p
        progress(val, "solving")
        try:
            with session_scope() as db2:
                pl = db2.get(Plan, plan_id)
                if pl is not None and pl.status == "running":
                    pl.progress = val
        except Exception:
            pass
        _publish_plan_event(plan_id, depot_id, "running", val)

    try:
        solution = runner.solve(problem, problem.params.get("time_limit_s", 30), problem.params.get("solver", "ortools"),
                                prog)
    except Exception as exc:
        with session_scope() as db:
            plan = db.get(Plan, plan_id)
            plan.status, plan.error = "failed", f"solver error: {exc}"
            if plan.wave_id:
                db.get(Wave, plan.wave_id).status = "open"
        _publish_plan_event(plan_id, depot_id, "failed", 1.0)
        raise
    dock_slots(problem, solution)
    with session_scope() as db:
        plan = db.get(Plan, plan_id)
        if plan.status == "discarded":
            return {"plan_id": plan_id, "discarded": True}
        depot = db.get(Depot, plan.depot_id)
        orders = {o.id: o for o in db.scalars(select(Order).where(Order.id.in_(
            {oid for s in problem.stops for oid in s.order_ids})))} if problem.stops else {}
        existing = {vid: db.get(Route, rid) for vid, rid in existing_ids.items()}
        save_solution_routes(db, plan, depot, problem, solution, orders,
                             {k: v for k, v in existing.items() if v is not None}, locks)
        if mode == "reoptimize":
            kept_unassigned = [u for u in (plan.unassigned or []) if u["order_id"] not in
                               {oid for s in problem.stops for oid in s.order_ids}]
        else:
            kept_unassigned = []
        plan.unassigned = unassigned_entries(problem, solution, build) + kept_unassigned
        db.flush()
        db.refresh(plan)
        plan.metrics = plan_metrics(plan, solution)
        plan.warnings = list(dict.fromkeys(warnings + solution.notes))
        plan.status, plan.progress = "completed", 1.0
        if plan.wave_id:
            wave = db.get(Wave, plan.wave_id)
            wave.status, wave.plan_id = "planned", plan.id
        metrics = plan.metrics
    _publish_plan_event(plan_id, depot_id, "completed", 1.0)
    return {"plan_id": plan_id, "metrics": metrics}


def reoptimize_draft(db: Session, plan: Plan, route_ids: list[str] | None, time_limit_s: int | None,
                     user_email: str) -> Plan:
    if plan.status != "completed":
        raise conflict("plan_not_draft")
    plan.request = {**(plan.request or {}), "mode": "reoptimize", "route_ids": route_ids or None}
    if time_limit_s:
        plan.params = {**plan.params, "time_limit_s": int(max(3, min(300, time_limit_s)))}
    plan.status, plan.progress = "queued", 0.0
    db.flush()
    job = jobs.enqueue(db, "plan", {"plan_id": plan.id}, user_email)
    plan.job_id = job.id
    db.commit()
    return plan


# ------------------------------------------------------------------ publish / discard

def publish_plan(db: Session, plan: Plan, user_email: str) -> Plan:
    if plan.status == "published":
        return plan
    if plan.status != "completed":
        raise conflict("plan_not_ready")
    routes = [r for r in plan.routes if r.status == "draft"]
    nonempty = [r for r in routes if any(s.kind in ("delivery", "pickup") for s in r.stops)]
    # overlap: same driver already has a live route in this wave (or same date when no wave)
    for r in nonempty:
        q = select(Route.id).where(Route.driver_id == r.driver_id, Route.date == r.date, Route.status.in_(LIVE),
                                   Route.id != r.id)
        q = q.where(Route.wave_id == r.wave_id) if r.wave_id else q.where(Route.wave_id.is_(None))
        if db.scalar(q):
            raise conflict("plan_overlap", details={"driver_id": r.driver_id})
    # orders already assigned elsewhere since planning → drop from this plan with a warning
    warnings = list(plan.warnings or [])
    for r in nonempty:
        for s in list(r.stops):
            if s.order_id is None:
                continue
            o = db.get(Order, s.order_id)
            if o is None or o.status not in ("pending", "needs_geocode"):
                warnings.append(t("plan.warn.order_removed", ref=o.external_ref if o else s.order_id))
                db.delete(s)
        db.flush()
        db.refresh(r)
    now = utcnow()
    for r in routes:
        if r not in nonempty or not r.stops:
            for s in list(r.stops):
                db.delete(s)
            db.delete(r)
            continue
        resequence_numbers(sorted(r.stops, key=lambda s: s.sequence))
        r.status, r.version, r.first_published_version = "published", 1, 1
        snapshot_version(db, r, "published", bump=False)
        for s in r.stops:
            if s.order_id:
                o = db.get(Order, s.order_id)
                o.status, o.wave_id = "assigned", plan.wave_id
        notify_driver(db, r.driver_id, "route_changed", "Rute baru tersedia",
                      f"{len(r.stops)} stop untuk {r.date.isoformat()}", r.version)
    plan.status, plan.published_at, plan.warnings = "published", now, warnings
    if plan.wave_id:
        wave = db.get(Wave, plan.wave_id)
        wave.status, wave.plan_id = "published", plan.id
        for other in db.scalars(select(Plan).where(Plan.wave_id == plan.wave_id, Plan.id != plan.id,
                                                   Plan.status.in_(("completed", "queued", "running")))):
            _discard(db, other)
    db.add(AuditLog(actor=user_email, action="plan.publish", entity_type="plan", entity_id=plan.id,
                    data={"routes": len(nonempty)}))
    db.commit()
    db.refresh(plan)
    for r in plan.routes:
        bus.publish("route.updated", plan.depot_id, {"route_id": r.id, "version": r.version, "status": r.status})
    _publish_plan_event(plan.id, plan.depot_id, "published", 1.0)
    try:
        from app.services.eta.engine import refresh_routes
        refresh_routes(db, [r.id for r in plan.routes])
        db.commit()
    except Exception:
        log.exception("initial ETA refresh failed")
    return plan


def _discard(db: Session, plan: Plan) -> None:
    for r in list(plan.routes):
        if r.status == "draft":
            for s in list(r.stops):
                db.delete(s)
            db.delete(r)
    plan.status = "discarded"
    if plan.wave_id:
        wave = db.get(Wave, plan.wave_id)
        if wave is not None and wave.plan_id in (plan.id, None) and wave.status in ("planning", "planned"):
            wave.status, wave.plan_id = "open", None


def discard_plan(db: Session, plan: Plan) -> Plan:
    if plan.status == "published":
        raise conflict("plan_not_draft")
    _discard(db, plan)
    db.commit()
    _publish_plan_event(plan.id, plan.depot_id, "discarded", 1.0)
    return plan


# ------------------------------------------------------------------ shadow planning (manual plan)

def import_manual_plan(db: Session, depot: Depot, d: date, wave_id: str | None, content: bytes, user_email: str) -> Plan:
    text = content.decode("utf-8-sig", errors="replace")
    sample = text[:2048]
    delim = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.DictReader(io.StringIO(text), delimiter=delim)
    rows = [{(k or "").strip().lower(): (v or "").strip() for k, v in r.items()} for r in reader]
    errors = []
    by_driver: dict[str, list[tuple[int, Order]]] = {}
    for i, row in enumerate(rows, start=2):
        ref, code = row.get("external_ref"), row.get("driver_employee_code")
        try:
            seq = int(row.get("sequence") or 0)
        except ValueError:
            errors.append(f"row {i}: invalid sequence")
            continue
        orders = list(db.scalars(select(Order).where(Order.external_ref == ref, Order.depot_id == depot.id)))
        if len(orders) != 1:
            errors.append(f"row {i}: order '{ref}' {'not found' if not orders else 'ambiguous'}")
            continue
        by_driver.setdefault(code, []).append((seq, orders[0]))
    if not by_driver:
        raise bad_request("; ".join(errors[:10]) or "empty file")
    plan = Plan(depot_id=depot.id, date=d, wave_id=wave_id, source="manual", status="completed",
                params={"source": "manual"}, created_by=user_email, warnings=errors[:50], request={"mode": "manual"})
    db.add(plan)
    db.flush()
    for i, (code, items) in enumerate(sorted(by_driver.items())):
        drv = db.scalar(select(Driver).where(Driver.employee_code == code))
        if drv is None:
            plan.warnings = (plan.warnings or []) + [f"driver '{code}' not found"]
            continue
        shift = db.scalar(select(Shift).where(Shift.driver_id == drv.id, Shift.date == d))
        vehicle_id = (shift.vehicle_id if shift else None) or drv.default_vehicle_id
        if vehicle_id is None:
            plan.warnings = (plan.warnings or []) + [f"driver '{code}' has no vehicle"]
            continue
        from app.services.serializers import ROUTE_COLORS
        r = Route(plan_id=plan.id, depot_id=depot.id, date=d, wave_id=wave_id, driver_id=drv.id, vehicle_id=vehicle_id,
                  shift_id=shift.id if shift else None, status="draft", color=ROUTE_COLORS[i % len(ROUTE_COLORS)])
        db.add(r)
        db.flush()
        for seq, (_, o) in enumerate(sorted(items, key=lambda x: x[0]), start=1):
            from app.services.eta.service_time import estimate_service_s
            db.add(RouteStop(route_id=r.id, order_id=o.id, kind="delivery", sequence=seq, lat=o.drop_lat or depot.lat,
                             lng=o.drop_lng or depot.lng, address=o.drop_address, area_name=o.drop_area_name,
                             service_time_s=estimate_service_s(o.drop_address_type, o.parcel_count, o.cod_amount),
                             weight_kg=o.weight_kg, volume_m3=o.volume_m3, parcel_count=o.parcel_count,
                             cod_amount=o.cod_amount, window_start=o.window_start, window_end=o.window_end,
                             deadline=o.deadline))
        db.flush()
        db.refresh(r)
        retime_route(db, r)
    db.flush()
    db.refresh(plan)
    plan.metrics = plan_metrics(plan, None, {"solver": "manual"})
    db.commit()
    return plan


def compare_plans(a: Plan, b: Plan) -> dict:
    ma, mb = a.metrics or {}, b.metrics or {}
    delta = {k: round((mb.get(k) or 0) - (ma.get(k) or 0), 4) for k in ma
             if isinstance(ma.get(k), (int, float)) and isinstance(mb.get(k), (int, float))}
    return {"a": ma, "b": mb, "delta": delta}


# ------------------------------------------------------------------ manual edits (LG-FR-22)

def _check_versions(routes: list[Route], expected: dict[str, int] | None) -> None:
    if not expected:
        return
    for r in routes:
        if r.id in expected and int(expected[r.id]) != r.version:
            raise conflict("version_conflict", details={"route_id": r.id, "version": r.version})


def _ordered(route: Route) -> list[RouteStop]:
    return sorted([s for s in route.stops if s.status != "cancelled"], key=lambda s: s.sequence)


def move_stop(db: Session, user_email: str, route_stop_id: str, to_route_id: str, to_position: int | None,
              expected_versions: dict[str, int] | None) -> dict:
    rs = db.get(RouteStop, route_stop_id)
    if rs is None:
        raise not_found("route_stop")
    src = rs.route
    dst = db.get(Route, to_route_id)
    if dst is None:
        raise not_found("route")
    if src.depot_id != dst.depot_id or src.date != dst.date:
        raise bad_request("routes must belong to the same depot and date")
    if (src.status == "draft") != (dst.status == "draft") or (src.status == "draft" and src.plan_id != dst.plan_id):
        raise bad_request("stops can only move between routes of the same plan or between live routes")
    if dst.status in ("completed", "cancelled") or src.status in ("completed", "cancelled"):
        raise conflict("conflict", "route already finished")
    _check_versions([src, dst], expected_versions)
    if rs.status in DONE:
        raise conflict("conflict", "stop already finished")
    nxt = next_stop(src)
    if is_frozen(rs, src, nxt.id if nxt else None):
        raise conflict("stop_frozen")
    warnings: list[str] = []
    # move P&D partners together
    moving = [rs]
    partner_id = (rs.data or {}).get("pair_stop_id")
    if partner_id:
        partner = db.get(RouteStop, partner_id)
        if partner is not None and partner.status not in DONE and partner.route_id == src.id:
            moving = sorted([rs, partner], key=lambda s: 0 if (s.data or {}).get("pair_role") == "pickup" else 1)
        elif partner is not None and partner.status == "completed":
            warnings.append(t("move.handover_picked"))
    if src.status == "in_progress" and src.id != dst.id and rs.kind == "delivery" and not partner_id:
        warnings.append(t("move.handover_onboard"))
    dst_list = [s for s in _ordered(dst) if s not in moving]
    fixed_count = 0
    if dst.status in LIVE:
        fixed, _ = remaining_after_fixed(dst)
        fixed_count = len([s for s in fixed if s not in moving])
    if to_position is None:
        depot = db.get(Depot, dst.depot_id)
        pos = _best_position((depot.lat, depot.lng), dst_list, moving, fixed_count)
    else:
        pos = max(fixed_count, min(len(dst_list), int(to_position) - 1))
        if int(to_position) - 1 < fixed_count:
            warnings.append(t("move.position_adjusted"))
    for s in moving:
        s.route_id = dst.id
        s.locked = True  # keep dispatcher intent through later re-optimizations
    new_dst = dst_list[:pos] + moving + dst_list[pos:]
    resequence_numbers(new_dst)
    if src.id != dst.id:
        resequence_numbers([s for s in _ordered(src) if s not in moving])
    db.flush()
    db.expire(src, ["stops"])
    db.expire(dst, ["stops"])
    touched = [src] if src.id == dst.id else [src, dst]
    for r in touched:
        warnings.extend(retime_route(db, r))
        if r.status in LIVE:
            snapshot_version(db, r, "manual_move")
            notify_driver(db, r.driver_id, "route_changed", "Rute diperbarui dispatcher",
                          f"Stop {moving[0].order.external_ref if moving[0].order else ''} dipindahkan", r.version)
    db.add(AuditLog(actor=user_email, action="route.move_stop", entity_type="route_stop", entity_id=rs.id,
                    data={"from": src.id, "to": dst.id, "position": pos + 1}))
    if src.plan_id and src.status == "draft":
        plan = db.get(Plan, src.plan_id)
        db.flush()
        db.refresh(plan)
        plan.metrics = plan_metrics(plan, None, plan.metrics)
    db.commit()
    for r in touched:
        db.refresh(r)
        bus.publish("route.updated", r.depot_id, {"route_id": r.id, "version": r.version, "status": r.status})
    return {"routes": [route_out(r) for r in touched], "warnings": list(dict.fromkeys(warnings))}


def _best_position(depot_pt: tuple[float, float], stops: list[RouteStop], moving: list[RouteStop],
                   fixed_count: int) -> int:
    """Cheapest insertion position by straight-line detour (exact timing is recomputed afterwards)."""
    from app.services.planning.persist import haversine_detour
    best_pos, best_cost = len(stops), float("inf")
    first = moving[0]
    for pos in range(fixed_count, len(stops) + 1):
        prev = (stops[pos - 1].lat, stops[pos - 1].lng) if pos > 0 else depot_pt
        nxt = (stops[pos].lat, stops[pos].lng) if pos < len(stops) else None
        cost = haversine_detour(prev, nxt, (first.lat, first.lng))
        if cost < best_cost:
            best_pos, best_cost = pos, cost
    return best_pos


def resequence(db: Session, user_email: str, route: Route, stop_ids: list[str], reason_code: str | None,
               source: str = "dispatcher") -> dict:
    fixed, movable = remaining_after_fixed(route) if route.status in LIVE else ([], _ordered(route))
    if source == "driver":  # drivers may also reorder their (frozen) next stop
        fixed = [s for s in _ordered(route) if s.status in DONE or s.status == "arrived"]
        movable = [s for s in _ordered(route) if s not in fixed]
    movable_ids = [s.id for s in movable if s.status not in DONE]
    if sorted(stop_ids) != sorted(movable_ids):
        raise AppError(400, "invalid_sequence", details={"expected": movable_ids})
    by_id = {s.id: s for s in movable}
    ordered = fixed + [by_id[i] for i in stop_ids] + [s for s in movable if s.id not in stop_ids]
    resequence_numbers(ordered)
    db.flush()
    db.expire(route, ["stops"])
    warnings = retime_route(db, route)
    if route.status in LIVE:
        snapshot_version(db, route, f"resequence:{reason_code or source}")
        if source != "driver":
            notify_driver(db, route.driver_id, "route_changed", "Urutan stop diubah dispatcher", "", route.version)
    db.add(AuditLog(actor=user_email, action="route.resequence", entity_type="route", entity_id=route.id,
                    data={"reason_code": reason_code, "source": source}))
    db.commit()
    db.refresh(route)
    bus.publish("route.updated", route.depot_id, {"route_id": route.id, "version": route.version, "status": route.status})
    return {"route": route_out(route), "warnings": warnings}


def plan_with_routes(db: Session, plan_id: str) -> Plan:
    plan = db.scalar(select(Plan).options(
        selectinload(Plan.routes).selectinload(Route.stops).selectinload(RouteStop.order),
        selectinload(Plan.routes).selectinload(Route.driver), selectinload(Plan.routes).selectinload(Route.vehicle))
        .where(Plan.id == plan_id))
    if plan is None:
        raise not_found("plan")
    return plan


def plan_payload(db: Session, plan_id: str, include_stops: bool = True) -> dict:
    return plan_out(plan_with_routes(db, plan_id), include_stops)

