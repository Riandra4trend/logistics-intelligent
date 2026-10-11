"""Alerts (LG-FR-62): idle away from a stop, off-route, vehicle offline, at-risk / late stops, plus operational
alerts raised by other services. One open alert per (type, entity); alerts auto-resolve when the condition clears."""
from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import today_local, utcnow
from app.models import Alert, Depot, Route, RouteStop, Shift, VehicleState
from app.services import geo
from app.services.serializers import alert_out

log = logging.getLogger("app.alerts")


def open_alert(db: Session, depot_id: str | None, type_: str, entity_type: str, entity_id: str, title: str,
               message: str = "", severity: str = "warning", data: dict | None = None,
               site_id: str | None = None) -> Alert:
    """Depot alerts pass depot_id; network alerts (stock-out risk, emergency requests) pass depot_id=None and
    the site they concern (their events reach every subscriber; depot-filtered lists ignore them)."""
    key = f"{type_}:{entity_id}"
    existing = db.scalar(select(Alert).where(Alert.dedup_key == key, Alert.status.in_(("open", "acknowledged"))))
    if existing is not None:
        changed = existing.title != title or existing.message != message or existing.severity != severity
        existing.title, existing.message, existing.severity = title, message, severity
        existing.data = {**(existing.data or {}), **(data or {})}
        if changed:
            existing.updated_at = utcnow()
            db.flush()
            bus.publish("alert.updated", depot_id, alert_out(existing))
        return existing
    a = Alert(depot_id=depot_id, site_id=site_id, type=type_, severity=severity, entity_type=entity_type,
              entity_id=entity_id, title=title, message=message, data=data or {}, dedup_key=key)
    db.add(a)
    db.flush()
    bus.publish("alert.created", depot_id, alert_out(a))
    return a


def resolve_alerts(db: Session, type_: str, entity_id: str) -> int:
    n = 0
    for a in db.scalars(select(Alert).where(Alert.dedup_key == f"{type_}:{entity_id}",
                                            Alert.status.in_(("open", "acknowledged")))):
        a.status, a.resolved_at = "resolved", utcnow()
        bus.publish("alert.updated", a.depot_id, alert_out(a))
        n += 1
    return n


def run_alert_engine(db: Session) -> dict:
    """Periodic checks over live vehicles and stops (every `alerts_refresh_s`)."""
    now = utcnow()
    counts = {"offline": 0, "idle": 0, "late": 0}
    for depot in db.scalars(select(Depot).where(Depot.is_active.is_(True))):
        today = today_local(depot.timezone)
        shifts = {s.driver_id: s for s in db.scalars(select(Shift).where(
            Shift.depot_id == depot.id, Shift.date == today, Shift.status.in_(("on_duty", "on_break"))))}
        routes = {r.driver_id: r for r in db.scalars(select(Route).where(
            Route.depot_id == depot.id, Route.date == today, Route.status == "in_progress"))}
        for state in db.scalars(select(VehicleState).where(VehicleState.depot_id == depot.id)):
            sh = shifts.get(state.driver_id or "")
            if sh is None:
                resolve_alerts(db, "vehicle_offline", state.vehicle_id)
                resolve_alerts(db, "idle", state.vehicle_id)
                continue
            # offline: on duty but silent
            silent = state.last_ping_at is None or now - state.last_ping_at > timedelta(minutes=settings.offline_alert_min)
            if silent:
                minutes = int((now - (state.last_ping_at or sh.actual_start_at or now)).total_seconds() // 60)
                if state.status != "offline":
                    state.status = "offline"
                    bus.publish("vehicle.updated", depot.id, {"vehicle_id": state.vehicle_id, "status": "offline"})
                open_alert(db, depot.id, "vehicle_offline", "vehicle", state.vehicle_id,
                           t("alert.vehicle_offline", minutes=max(minutes, settings.offline_alert_min)),
                           severity="critical" if minutes > 20 else "warning", data={"driver_id": state.driver_id})
                counts["offline"] += 1
            else:
                resolve_alerts(db, "vehicle_offline", state.vehicle_id)
            # idle: stationary for N minutes, on duty, not on break, away from stops and depot
            route = routes.get(state.driver_id or "")
            if (not silent and sh.status == "on_duty" and route is not None and state.stationary_since is not None
                    and now - state.stationary_since > timedelta(minutes=settings.idle_alert_min)
                    and state.lat is not None):
                near = geo.haversine_m(state.lat, state.lng, depot.lat, depot.lng) < 200 or any(
                    geo.haversine_m(state.lat, state.lng, s.lat, s.lng) < settings.at_stop_radius_m * 1.5
                    for s in route.stops if s.status in ("pending", "en_route", "arrived"))
                if not near:
                    minutes = int((now - state.stationary_since).total_seconds() // 60)
                    open_alert(db, depot.id, "idle", "vehicle", state.vehicle_id, t("alert.idle", minutes=minutes),
                               data={"driver_id": state.driver_id, "location": geo.area_name(state.lat, state.lng)})
                    counts["idle"] += 1
                    continue
            resolve_alerts(db, "idle", state.vehicle_id)
        # late: past deadline, still open
        for rs in db.scalars(select(RouteStop).join(Route).where(
                Route.depot_id == depot.id, Route.date == today, Route.status.in_(("published", "in_progress")),
                RouteStop.status.in_(("pending", "en_route", "arrived")), RouteStop.deadline < now,
                RouteStop.kind == "delivery")):
            ref = rs.order.external_ref if rs.order else rs.id[:8]
            open_alert(db, depot.id, "late", "route_stop", rs.id, t("alert.late", ref=ref), severity="critical",
                       data={"route_id": rs.route_id})
            resolve_alerts(db, "at_risk", rs.id)
            counts["late"] += 1
    db.commit()
    return counts


def resolve_stop_alerts(db: Session, rs: RouteStop) -> None:
    for kind in ("at_risk", "late"):
        resolve_alerts(db, kind, rs.id)
