"""Control tower (LG-FR-60..63), analytics (LG-FR-70..73) and jobs."""
from __future__ import annotations

from datetime import date as Date
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import ANALYTICS, INDIVIDUAL_VIEW, MONITOR, PLANNERS, check_depot, depot_scope, get_depot, require
from app.core.errors import AppError, not_found
from app.core.events import bus
from app.core.i18n import get_locale
from app.core.timeutil import today_local, utcnow
from app.models import Alert, Job, Route, User
from app.schemas import AskOpsIn, WeeklyReportIn, WhatIfIn
from app.services import analytics, ask_ops, jobs, monitoring
from app.services.serializers import alert_out, job_out

router = APIRouter(tags=["control-tower"])


@router.get("/monitor/vehicles")
def vehicles(depot_id: str, user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    return monitoring.vehicles_live(db, depot, today_local(depot.timezone))


@router.get("/monitor/kpis")
def kpis(depot_id: str, date: Date | None = None, user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    out = monitoring.kpis(db, depot, date or today_local(depot.timezone))
    out.pop("finished", None)
    return out


@router.get("/alerts")
def list_alerts(depot_id: str | None = None, status: str | None = "open", type: str | None = None,
                page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=500),
                user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    stmt = select(Alert)
    scope = depot_scope(user)
    if depot_id:
        check_depot(user, depot_id)
        stmt = stmt.where(Alert.depot_id == depot_id)
    elif scope is not None:
        stmt = stmt.where(Alert.depot_id.in_(scope or ["-"]))
    if status:
        stmt = stmt.where(Alert.status.in_(status.split(",")))
    if type:
        stmt = stmt.where(Alert.type.in_(type.split(",")))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    sev = {"critical": 0, "warning": 1, "info": 2}
    rows = list(db.scalars(stmt.order_by(Alert.created_at.desc()).offset((page - 1) * page_size).limit(page_size)))
    rows.sort(key=lambda a: (a.status != "open", sev.get(a.severity, 3)))
    return {"items": [alert_out(a) for a in rows], "total": total, "page": page, "page_size": page_size}


def _alert(db: Session, user: User, alert_id: str) -> Alert:
    a = db.get(Alert, alert_id)
    if a is None:
        raise not_found("alert")
    check_depot(user, a.depot_id)
    return a


@router.post("/alerts/{alert_id}/ack")
def ack(alert_id: str, user: User = Depends(require(*PLANNERS, "fleet_admin")), db: Session = Depends(get_db)):
    a = _alert(db, user, alert_id)
    if a.status == "open":
        a.status, a.acknowledged_by, a.acknowledged_at = "acknowledged", user.email, utcnow()
        db.commit()
        bus.publish("alert.updated", a.depot_id, alert_out(a))
    return alert_out(a)


@router.post("/alerts/{alert_id}/resolve")
def resolve(alert_id: str, user: User = Depends(require(*PLANNERS, "fleet_admin")), db: Session = Depends(get_db)):
    a = _alert(db, user, alert_id)
    if a.status != "resolved":
        a.status, a.resolved_at = "resolved", utcnow()
        a.acknowledged_by = a.acknowledged_by or user.email
        db.commit()
        bus.publish("alert.updated", a.depot_id, alert_out(a))
    return alert_out(a)


@router.post("/ask-ops")
def ask(body: AskOpsIn, user: User = Depends(require(*PLANNERS)), db: Session = Depends(get_db)):
    depot_id = body.depot_id or (user.depot_ids[0] if user.depot_ids else None)
    if depot_id is None:
        from app.models import Depot
        first = db.scalar(select(Depot).where(Depot.is_active.is_(True)).order_by(Depot.code))
        if first is None:
            raise not_found("depot")
        depot_id = first.id
    depot = get_depot(db, user, depot_id)
    return ask_ops.ask(db, depot, user, body.question, body.history, get_locale())


@router.get("/jobs/{job_id}")
def get_job(job_id: str, user: User = Depends(require(*MONITOR)), db: Session = Depends(get_db)):
    j = db.get(Job, job_id)
    if j is None:
        raise not_found("job")
    return job_out(j)


# ------------------------------------------------------------------ analytics

def _range(depot, d0: Date | None, d1: Date | None) -> tuple[Date, Date]:
    today = today_local(depot.timezone)
    d1 = d1 or today
    d0 = d0 or d1 - timedelta(days=6)
    if d0 > d1:
        raise AppError(422, "validation_error", "from must be before to",
                       {"fields": [{"loc": ["from"], "msg": "must be before 'to'"}]})
    if (d1 - d0).days > 366:
        raise AppError(422, "validation_error", "range too long (max 366 days)",
                       {"fields": [{"loc": ["from"], "msg": "range too long"}]})
    return d0, d1


@router.get("/analytics/summary")
def summary(depot_id: str, from_: Date | None = Query(None, alias="from"), to: Date | None = None,
            user: User = Depends(require(*ANALYTICS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    return analytics.summary(db, depot, *_range(depot, from_, to))


@router.get("/analytics/drivers")
def drivers(depot_id: str, from_: Date | None = Query(None, alias="from"), to: Date | None = None,
            user: User = Depends(require(*ANALYTICS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    return analytics.drivers(db, depot, *_range(depot, from_, to), individual=user.role in INDIVIDUAL_VIEW)


@router.get("/analytics/routes")
def routes(depot_id: str, from_: Date | None = Query(None, alias="from"), to: Date | None = None,
           user: User = Depends(require(*ANALYTICS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    rows = analytics.routes_metrics(db, depot, *_range(depot, from_, to))
    if user.role not in INDIVIDUAL_VIEW:
        for i, r in enumerate(rows):
            r["driver_name"] = f"Driver {i + 1}"
    return rows


@router.get("/analytics/routes/{route_id}/replay")
def replay(route_id: str, user: User = Depends(require(*ANALYTICS)), db: Session = Depends(get_db)):
    r = db.get(Route, route_id)
    if r is None:
        raise not_found("route")
    check_depot(user, r.depot_id)
    return analytics.replay(db, r)


@router.get("/analytics/eta-accuracy")
def eta_accuracy(depot_id: str, from_: Date | None = Query(None, alias="from"), to: Date | None = None,
                 user: User = Depends(require(*ANALYTICS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    return analytics.eta_accuracy(db, depot, *_range(depot, from_, to))


@router.post("/analytics/weekly-report")
def weekly_report(body: WeeklyReportIn, user: User = Depends(require(*ANALYTICS)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, body.depot_id)
    return analytics.weekly_report(db, depot, body.week_start, get_locale())


@router.post("/analytics/what-if")
def what_if(body: WhatIfIn, user: User = Depends(require("admin", "ops_manager", "dispatcher")),
            db: Session = Depends(get_db)):
    depot = get_depot(db, user, body.depot_id)
    if body.date > today_local(depot.timezone):
        raise AppError(422, "validation_error", "what-if runs on past or current days",
                       {"fields": [{"loc": ["date"], "msg": "must not be in the future"}]})
    return job_out(jobs.enqueue(db, "what_if", {"depot_id": depot.id, "date": body.date.isoformat(),
                                                "scenario": body.scenario.model_dump(exclude_none=True)}, user.email))
