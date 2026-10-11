"""Waves, plans, routes, re-optimization approvals, at-risk queue, ETA model (LG-FR-20..42)."""
from __future__ import annotations

from datetime import date as Date

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.db import get_db
from app.core.deps import ANALYTICS, MONITOR, PLANNERS, check_depot, get_depot, require
from app.core.errors import AppError, conflict, not_found
from app.core.events import bus
from app.core.timeutil import combine_local, iso
from app.models import Plan, ReoptEvent, Route, RouteStop, RouteVersion, User, Wave
from app.schemas import (
    DecisionIn,
    LiveReoptIn,
    LockIn,
    MoveStopIn,
    PlanIn,
    PlanReoptIn,
    ResequenceIn,
    StopActionIn,
    TrainIn,
    WaveIn,
)
from app.services import jobs, reopt
from app.services.eta import model as eta_model
from app.services.planning import service as planning
from app.services.serializers import (
    job_out,
    notification_out,
    plan_out,
    reopt_out,
    route_out,
    route_stop_out,
)

router = APIRouter(tags=["planning"])


# ------------------------------------------------------------------ waves

def _wave_out(db: Session, w: Wave) -> dict:
    return {"id": w.id, "depot_id": w.depot_id, "date": w.date.isoformat(), "name": w.name,
            "cutoff_at": iso(w.cutoff_at), "start_at": iso(w.start_at), "status": w.status,
            "orders_count": planning.wave_orders_count(db, w), "plan_id": w.plan_id}


@router.get("/waves")
def list_waves(depot_id: str, date: Date, user: User = Depends(require(*PLANNERS, "fleet_admin")),
               db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    waves = planning.ensure_waves(db, depot, date)
    db.commit()
    return [_wave_out(db, w) for w in waves]


@router.post("/waves", status_code=201)
def create_wave(body: WaveIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, body.depot_id)
    if db.scalar(select(Wave).where(Wave.depot_id == depot.id, Wave.date == body.date, Wave.name == body.name)):
        raise conflict("conflict", "wave name already used for this date")
    w = Wave(depot_id=depot.id, date=body.date, name=body.name,
             cutoff_at=combine_local(body.date, body.cutoff_time, depot.timezone),
             start_at=combine_local(body.date, body.start_time, depot.timezone))
    if w.cutoff_at > w.start_at:
        raise AppError(422, "validation_error", "cutoff must be before start",
                       {"fields": [{"loc": ["cutoff_time"], "msg": "must be before start"}]})
    db.add(w)
    db.commit()
    return _wave_out(db, w)


# ------------------------------------------------------------------ plans

def _plan(db: Session, user: User, plan_id: str) -> Plan:
    p = db.get(Plan, plan_id)
    if p is None:
        raise not_found("plan")
    check_depot(user, p.depot_id)
    return p


@router.post("/plans", status_code=201)
def create_plan(body: PlanIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, body.depot_id)
    params = body.params.model_dump(exclude_none=True) if body.params else {}
    plan = planning.create_plan(db, user.email, depot, body.date, body.wave_id, body.order_ids, body.driver_ids, params)
    bus.publish("plan.updated", depot.id, {"plan_id": plan.id, "status": plan.status, "progress": 0})
    return planning.plan_payload(db, plan.id)


@router.get("/plans")
def list_plans(depot_id: str, date: Date | None = None, user: User = Depends(require(*PLANNERS)),
               db: Session = Depends(get_db)):
    check_depot(user, depot_id)
    stmt = select(Plan).options(selectinload(Plan.routes).selectinload(Route.stops),
                                selectinload(Plan.routes).selectinload(Route.driver),
                                selectinload(Plan.routes).selectinload(Route.vehicle)).where(Plan.depot_id == depot_id)
    if date:
        stmt = stmt.where(Plan.date == date)
    return [plan_out(p, include_stops=False) for p in db.scalars(stmt.order_by(Plan.created_at.desc()).limit(100))]


@router.get("/plans/{plan_id}")
def get_plan(plan_id: str, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    _plan(db, user, plan_id)
    return planning.plan_payload(db, plan_id)


@router.post("/plans/{plan_id}/publish")
def publish(plan_id: str, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    planning.publish_plan(db, planning.plan_with_routes(db, _plan(db, user, plan_id).id), user.email)
    return planning.plan_payload(db, plan_id)


@router.post("/plans/{plan_id}/discard")
def discard(plan_id: str, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    planning.discard_plan(db, _plan(db, user, plan_id))
    return planning.plan_payload(db, plan_id)


@router.post("/plans/{plan_id}/reoptimize")
def reoptimize_plan(plan_id: str, body: PlanReoptIn, user: User = Depends(require(*PLANNERS)),
                    db: Session = Depends(get_db)):
    plan = _plan(db, user, plan_id)
    planning.reoptimize_draft(db, plan, body.route_ids, body.time_limit_s, user.email)
    return planning.plan_payload(db, plan_id)


@router.post("/plans/import-manual", status_code=201)
async def import_manual(file: UploadFile = File(...), depot_id: str = Form(...), date: Date = Form(...),
                        wave_id: str | None = Form(None), user: User = Depends(require(*PLANNERS)),
                        db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    content = await file.read(2 * 1024 * 1024 + 1)
    if len(content) > 2 * 1024 * 1024:
        raise AppError(413, "payload_too_large")
    plan = planning.import_manual_plan(db, depot, date, wave_id, content, user.email)
    return planning.plan_payload(db, plan.id)


@router.get("/plans/{plan_id}/compare/{other_id}")
def compare(plan_id: str, other_id: str, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    return planning.compare_plans(_plan(db, user, plan_id), _plan(db, user, other_id))


# ------------------------------------------------------------------ routes

def _route(db: Session, user: User, route_id: str) -> Route:
    r = db.get(Route, route_id)
    if r is None:
        raise not_found("route")
    check_depot(user, r.depot_id)
    return r


@router.get("/routes")
def list_routes(depot_id: str, date: Date, status: str | None = None, driver_id: str | None = None,
                include_stops: bool = True, user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    check_depot(user, depot_id)
    stmt = (select(Route).options(selectinload(Route.stops).selectinload(RouteStop.order), selectinload(Route.driver),
                                  selectinload(Route.vehicle))
            .where(Route.depot_id == depot_id, Route.date == date))
    if status:
        stmt = stmt.where(Route.status.in_(status.split(",")))
    else:
        stmt = stmt.where(Route.status.in_(("published", "in_progress", "completed")))
    if driver_id:
        stmt = stmt.where(Route.driver_id == driver_id)
    return [route_out(r, include_stops) for r in db.scalars(stmt.order_by(Route.start_at))]


@router.get("/routes/{route_id}")
def get_route(route_id: str, user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    return route_out(_route(db, user, route_id))


@router.get("/routes/{route_id}/versions")
def route_versions(route_id: str, user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    _route(db, user, route_id)
    rows = db.scalars(select(RouteVersion).where(RouteVersion.route_id == route_id).order_by(RouteVersion.version))
    return [{"version": v.version, "created_at": iso(v.created_at), "reason": v.reason,
             "reopt_event_id": v.reopt_event_id, "stop_ids": [x["route_stop_id"] for x in (v.snapshot or [])]}
            for v in rows]


@router.post("/routes/{route_id}/lock")
def lock_route(route_id: str, body: LockIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    r = _route(db, user, route_id)
    r.locked = body.locked
    db.commit()
    bus.publish("route.updated", r.depot_id, {"route_id": r.id, "version": r.version, "status": r.status})
    return route_out(r)


@router.post("/route-stops/{stop_id}/lock")
def lock_stop(stop_id: str, body: LockIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    rs = db.get(RouteStop, stop_id)
    if rs is None:
        raise not_found("route_stop")
    check_depot(user, rs.route.depot_id)
    rs.locked = body.locked
    db.commit()
    return route_stop_out(rs, rs.route)


@router.post("/routes/move-stop")
def move_stop(body: MoveStopIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    rs = db.get(RouteStop, body.route_stop_id)
    if rs is None:
        raise not_found("route_stop")
    check_depot(user, rs.route.depot_id)
    return planning.move_stop(db, user.email, body.route_stop_id, body.to_route_id, body.to_position,
                              body.expected_versions)


@router.post("/routes/{route_id}/resequence")
def resequence(route_id: str, body: ResequenceIn, user: User = Depends(require(*PLANNERS)),
               db: Session = Depends(get_db)):
    r = _route(db, user, route_id)
    if r.status not in ("draft", "published", "in_progress"):
        raise conflict("conflict", "route already finished")
    return planning.resequence(db, user.email, r, body.stop_ids, body.reason_code)


@router.post("/routes/reoptimize")
def live_reoptimize(body: LiveReoptIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, body.depot_id)
    from app.core.timeutil import today_local
    if body.date != today_local(depot.timezone):
        raise AppError(422, "validation_error", "live re-optimization applies to today's routes only",
                       {"fields": [{"loc": ["date"], "msg": "must be today (depot time)"}]})
    return reopt_out(reopt.manual_reoptimize_live(db, depot, body.route_ids, user.email))


# ------------------------------------------------------------------ re-optimization events (LG-FR-33)

def _event(db: Session, user: User, event_id: str) -> ReoptEvent:
    e = db.get(ReoptEvent, event_id)
    if e is None:
        raise not_found("reopt_event")
    check_depot(user, e.depot_id)
    return e


@router.get("/reopt-events")
def list_events(depot_id: str, status: str | None = None, date: Date | None = None,
                user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    check_depot(user, depot_id)
    reopt.expire_proposals(db)
    stmt = select(ReoptEvent).where(ReoptEvent.depot_id == depot_id)
    if status:
        stmt = stmt.where(ReoptEvent.status.in_(status.split(",")))
    if date:
        stmt = stmt.where(ReoptEvent.date == date)
    return [reopt_out(e) for e in db.scalars(stmt.order_by(ReoptEvent.created_at.desc()).limit(200))]


@router.get("/reopt-events/{event_id}")
def get_event(event_id: str, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    return reopt_out(_event(db, user, event_id))


@router.post("/reopt-events/{event_id}/approve")
def approve(event_id: str, body: DecisionIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    return reopt_out(reopt.approve(db, _event(db, user, event_id), user.email, body.note))


@router.post("/reopt-events/{event_id}/reject")
def reject(event_id: str, body: DecisionIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    return reopt_out(reopt.reject(db, _event(db, user, event_id), user.email, body.note))


# ------------------------------------------------------------------ at-risk queue (LG-FR-42)

@router.get("/at-risk")
def at_risk(depot_id: str, min_risk: float = Query(0.3, ge=0, le=1), user: User = Depends(require(*PLANNERS, "cs")),
            db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    from app.core.timeutil import today_local
    from app.services.planning.builder import build_live_context
    stops = list(db.scalars(select(RouteStop).join(Route).options(selectinload(RouteStop.order)).where(
        Route.depot_id == depot.id, Route.date == today_local(depot.timezone),
        Route.status.in_(("published", "in_progress")), RouteStop.status.in_(("pending", "en_route", "arrived")),
        RouteStop.kind == "delivery", RouteStop.sla_risk >= min_risk).order_by(RouteStop.sla_risk.desc()).limit(50)))
    ctx = build_live_context(db, depot, today_local(depot.timezone)) if stops else None
    out = []
    for rs in stops:
        r = rs.route
        try:
            suggestions = reopt.suggestions_for(db, rs, ctx) if user.role != "cs" else \
                [{"action": "notify_customer", "label": "notify", "params": {"template": "eta_changed"},
                  "expected_risk_after": None, "cost_delta": 0}]
        except Exception:
            suggestions = []
        out.append({"stop": route_stop_out(rs, r), "route_id": r.id, "driver_id": r.driver_id,
                    "driver_name": r.driver.name if r.driver else "", "vehicle_plate": r.vehicle.plate_number if r.vehicle else "",
                    "risk": round(rs.sla_risk or 0, 3), "reason_code": rs.risk_code or "tight_window",
                    "reason": rs.risk_reason or "", "expected_delay_min": round(rs.expected_delay_min or 0, 1),
                    "suggestions": suggestions})
    return out


@router.post("/route-stops/{stop_id}/actions")
def stop_action(stop_id: str, body: StopActionIn, user: User = Depends(require(*PLANNERS, "cs")),
                db: Session = Depends(get_db)):
    rs = db.get(RouteStop, stop_id)
    if rs is None:
        raise not_found("route_stop")
    check_depot(user, rs.route.depot_id)
    if body.action == "notify_customer":
        if rs.order is None:
            raise conflict("conflict", "stop has no order")
        from app.services.eta.windows import customer_window
        from app.services.notifications import send_order_notification
        template = body.template or ("custom" if body.message else "eta_changed")
        if template == "custom" and not body.message:
            raise AppError(422, "validation_error", "a custom notification needs a message",
                           {"fields": [{"loc": ["message"], "msg": "required for the custom template"}]})
        window = customer_window(rs.eta, rs.eta_p10, rs.eta_p90) if rs.eta else None
        n = send_order_notification(db, rs.order, template, window=window,
                                    message=body.message if template == "custom" else None, force=True)
        db.commit()
        return {"result": "sent", "reopt_event": None, "notification": notification_out(n)}
    if user.role == "cs":
        raise AppError(403, "forbidden")
    ev = reopt.at_risk_action(db, rs, body.action, body.to_route_id, body.to_position, user.email)
    result = {"auto_applied": "applied", "approved": "applied", "pending_approval": "proposed"}.get(ev.status, ev.status)
    return {"result": result, "reopt_event": reopt_out(ev), "notification": None}


# ------------------------------------------------------------------ ETA model

@router.get("/eta/model")
def eta_model_info(user: User = Depends(require(*ANALYTICS))):
    info = eta_model.current().info()
    m = info["metrics"] or {}
    return {"version": info["version"], "status": info["status"], "trained_at": info["trained_at"],
            "metrics": {"mae_min": m.get("mae_min") or 0.0, "p10_p90_coverage": m.get("p10_p90_coverage") or 0.0,
                        "samples": m.get("samples") or 0},
            "features": info["features"]}


@router.post("/eta/train")
def eta_train(body: TrainIn, user: User = Depends(require("admin", "ops_manager")), db: Session = Depends(get_db)):
    return job_out(jobs.enqueue(db, "eta_train", {"days": body.days}, user.email))
