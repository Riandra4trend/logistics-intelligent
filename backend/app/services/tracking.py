"""GPS ingest (LG-FR-53, 60, 62): on-duty pings only, live vehicle state, off-route detection."""
from __future__ import annotations

import logging
import threading
from collections import Counter, OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import serialized_write
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import ensure_utc, today_local, utcnow
from app.models import Depot, Driver, GPSPing, Route, RouteStop, Shift, Vehicle, VehicleState
from app.services import geo
from app.services.alerts import open_alert, resolve_alerts
from app.services.serializers import DONE_STOP_STATUSES, vehicle_live_out

log = logging.getLogger("app.tracking")
MOVING_MPS = 1.5
_paths: OrderedDict[tuple[str, int], list[tuple[float, float]]] = OrderedDict()
_paths_lock = threading.Lock()


def _within_shift(started: datetime, end_at: datetime, at: datetime) -> bool:
    # on duty from the actual shift_start (drivers may start early) until shift_end / a 4 h grace after plan
    return started - timedelta(minutes=5) <= at <= max(end_at, started + timedelta(hours=16)) + timedelta(hours=4)


def active_shift(db: Session, driver: Driver, at: datetime | None = None) -> Shift | None:
    at = at or utcnow()
    for sh in db.scalars(select(Shift).where(Shift.driver_id == driver.id, Shift.status.in_(("on_duty", "on_break")))
                         .order_by(Shift.start_at.desc())):
        if _within_shift(sh.actual_start_at or sh.start_at, sh.end_at, at):
            return sh
    return None


def current_route(db: Session, driver_id: str, depot: Depot | None = None) -> Route | None:
    q = select(Route).where(Route.driver_id == driver_id, Route.status.in_(("in_progress", "published")))
    if depot is not None:
        q = q.where(Route.date == today_local(depot.timezone))
    routes = list(db.scalars(q.order_by(Route.start_at)))
    for r in routes:
        if r.status == "in_progress":
            return r
    return routes[0] if routes else None


# --- ping ingest ----------------------------------------------------------------------------------
# 500 vehicles x 1 ping / 15 s is ~35 requests/s, so the path reads only the columns it needs and keeps the
# write section (pings + live state + commit) short.

@dataclass(frozen=True)
class _ShiftCtx:
    id: str
    status: str
    depot_id: str
    timezone: str
    vehicle_id: str | None
    on_duty_from: datetime
    off_at: datetime | None


@dataclass(frozen=True)
class _RouteCtx:
    id: str
    status: str
    vehicle_id: str | None
    version: int
    color: str | None
    load: dict | None
    geometry_source: str | None


def _shift_ctx(db: Session, driver_id: str, at: datetime) -> _ShiftCtx | None:
    q = (select(Shift.id, Shift.status, Shift.depot_id, Shift.vehicle_id, Shift.start_at, Shift.actual_start_at,
                Shift.end_at, Shift.actual_end_at, Depot.timezone)
         .join(Depot, Depot.id == Shift.depot_id)
         .where(Shift.driver_id == driver_id, Shift.status.in_(("on_duty", "on_break")))
         .order_by(Shift.start_at.desc()))
    for r in db.execute(q):
        started = r.actual_start_at or r.start_at
        if _within_shift(started, r.end_at, at):
            return _ShiftCtx(r.id, r.status, r.depot_id, r.timezone, r.vehicle_id, started - timedelta(minutes=2),
                             r.actual_end_at)
    return None


def _route_ctx(db: Session, driver_id: str, timezone: str) -> _RouteCtx | None:
    """Same choice as current_route: the in-progress route, else the earliest published one today."""
    rows = db.execute(select(Route.id, Route.status, Route.vehicle_id, Route.version, Route.color, Route.load,
                             Route.geometry_source)
                      .where(Route.driver_id == driver_id, Route.status.in_(("in_progress", "published")),
                             Route.date == today_local(timezone))
                      .order_by(Route.start_at)).all()
    r = next((x for x in rows if x.status == "in_progress"), rows[0] if rows else None)
    return None if r is None else _RouteCtx(r.id, r.status, r.vehicle_id, r.version, r.color, r.load,
                                            r.geometry_source)


def _next_stop_row(db: Session, route_id: str):
    """Same rule as serializers.next_stop: the first open stop by sequence, breaks excluded."""
    return db.execute(select(RouteStop.id, RouteStop.lat, RouteStop.lng, RouteStop.status, RouteStop.eta)
                      .where(RouteStop.route_id == route_id, RouteStop.status.in_(("pending", "en_route", "arrived")),
                             RouteStop.kind != "break")
                      .order_by(RouteStop.sequence).limit(1)).first()


def _route_path(db: Session, route_id: str, version: int) -> list[tuple[float, float]] | None:
    key = (route_id, version)
    with _paths_lock:
        if key in _paths:
            _paths.move_to_end(key)
            return _paths[key]
    geometry = db.scalar(select(Route.geometry).where(Route.id == route_id))
    if not geometry:
        return None
    path = geo.decode_polyline(geometry)
    with _paths_lock:
        _paths[key] = path
        while len(_paths) > 500:
            _paths.popitem(last=False)
    return path


def _reject_reason(p, ts: datetime, now: datetime, sh: _ShiftCtx) -> str | None:
    if ts > now + timedelta(minutes=2):
        return "future_timestamp"
    if ts < now - timedelta(hours=24):
        return "too_old"
    if ts < sh.on_duty_from or (sh.off_at is not None and ts > sh.off_at):
        return "off_duty"  # recorded outside the on-duty period: never stored (UU PDP)
    if not geo.valid_coord(p.lat, p.lng):
        return "invalid_location"
    if p.accuracy_m is not None and p.accuracy_m > 500:
        return "low_accuracy"
    return None


def ingest_pings(db: Session, driver: Driver, pings: list, source: str = "app") -> tuple[int, int, str | None]:
    now = utcnow()
    sh = _shift_ctx(db, driver.id, now)
    if sh is None:
        return 0, len(pings), "off_duty"
    route = _route_ctx(db, driver.id, sh.timezone)
    vehicle_id = (route.vehicle_id if route else None) or sh.vehicle_id or driver.default_vehicle_id
    valid: list[tuple[datetime, Any]] = []
    reasons: Counter[str] = Counter()
    for p in pings:
        ts = ensure_utc(p.ts)
        reason = _reject_reason(p, ts, now, sh)
        if reason:
            reasons[reason] += 1
        else:
            valid.append((ts, p))
    valid.sort(key=lambda x: x[0])
    st = nxt = None
    if valid:
        nxt = _next_stop_row(db, route.id) if route else None
        for attempt in (1, 2):
            try:
                with serialized_write(db):
                    st = _store(db, driver, sh, route, vehicle_id, valid, nxt, source)
                    db.commit()
                break
            except IntegrityError:  # the same batch re-sent concurrently (offline sync retry): the retry skips it
                db.rollback()
                if attempt == 2:
                    raise
    if st is not None:
        _publish_live(db, sh, route, driver, st, nxt)
    rejected = sum(reasons.values())
    # a reason only when the whole batch was refused; `off_duty` strictly means "outside the on-duty period"
    reason = reasons.most_common(1)[0][0] if rejected and not valid else None
    return len(valid), rejected, reason


def _store(db: Session, driver: Driver, sh: _ShiftCtx, route: _RouteCtx | None, vehicle_id: str | None,
           valid: list[tuple[datetime, Any]], nxt, source: str) -> VehicleState | None:
    """Insert the new pings and advance the live state (inside the write section)."""
    existing = set(db.scalars(select(GPSPing.ts).where(GPSPing.driver_id == driver.id,
                                                      GPSPing.ts >= valid[0][0] - timedelta(seconds=1))))
    rows, latest = [], None
    for ts, p in valid:
        if ts in existing:
            continue  # duplicate re-send after offline sync (still counted as accepted)
        existing.add(ts)
        rows.append(GPSPing(driver_id=driver.id, vehicle_id=vehicle_id, shift_id=sh.id,
                            route_id=route.id if route else None, ts=ts, lat=p.lat, lng=p.lng, speed_mps=p.speed_mps,
                            heading=p.heading, accuracy_m=p.accuracy_m, battery_pct=p.battery_pct, source=source))
        latest = (ts, p)
    if rows:
        db.add_all(rows)
    if latest is None or not vehicle_id:
        return None
    return _update_state(db, sh, route, driver.id, vehicle_id, latest[0], latest[1], nxt)


def _update_state(db: Session, sh: _ShiftCtx, route: _RouteCtx | None, driver_id: str, vehicle_id: str,
                  ts: datetime, p, nxt) -> VehicleState | None:
    st = db.get(VehicleState, vehicle_id)
    if st is None:
        st = VehicleState(vehicle_id=vehicle_id, depot_id=sh.depot_id)
        db.add(st)
    if st.last_ping_at is not None and ts <= st.last_ping_at:
        return None  # older than what we already know (out-of-order offline batch)
    prev_ping, prev_status = st.last_ping_at, st.status
    moved = st.lat is None or geo.haversine_m(st.lat, st.lng, p.lat, p.lng) > 30
    speed = p.speed_mps
    if speed is None and prev_ping is not None and st.lat is not None:
        dt = (ts - prev_ping).total_seconds()
        speed = geo.haversine_m(st.lat, st.lng, p.lat, p.lng) / dt if dt > 0 else 0.0
    moving = (speed or 0) >= MOVING_MPS or (moved and prev_ping is not None and (ts - prev_ping).total_seconds() < 120)
    st.driver_id, st.shift_id, st.route_id, st.depot_id = driver_id, sh.id, route.id if route else None, sh.depot_id
    st.lat, st.lng, st.heading, st.speed_mps, st.battery_pct, st.last_ping_at = p.lat, p.lng, p.heading, speed, \
        p.battery_pct, ts
    if moving:
        st.last_moving_at, st.stationary_since = ts, None
    elif st.stationary_since is None:
        st.stationary_since = ts
    st.next_stop_id = nxt.id if nxt else None
    near_stop = nxt is not None and geo.haversine_m(p.lat, p.lng, nxt.lat, nxt.lng) <= settings.at_stop_radius_m
    if sh.status == "on_break":
        st.status = "on_break"
    elif (nxt is not None and nxt.status == "arrived") or (near_stop and not moving):
        st.status = "at_stop"
    elif moving:
        st.status = "en_route"
    elif (st.stationary_since and ts - st.stationary_since > timedelta(minutes=2)) or st.status in ("off_duty", "offline"):
        st.status = "idle"
    # the alert engine marks a silent vehicle offline when it opens the alert, so only then (or after a gap that
    # long) can one be open
    if prev_status == "offline" or prev_ping is None or ts - prev_ping >= timedelta(minutes=settings.offline_alert_min):
        resolve_alerts(db, "vehicle_offline", vehicle_id)
    # off-route (only meaningful while driving an in-progress route)
    if route is not None and route.status == "in_progress" and moving:
        path = _route_path(db, route.id, route.version)
        if path:
            threshold = settings.off_route_meters if route.geometry_source in ("osrm", "valhalla") \
                else settings.off_route_meters_approx_geometry
            d = geo.distance_to_path_m(p.lat, p.lng, path)
            if d > threshold:
                st.off_route_count = (st.off_route_count or 0) + 1
                st.off_route_m = d
                if st.off_route_count >= settings.off_route_consecutive:
                    open_alert(db, sh.depot_id, "off_route", "vehicle", vehicle_id,
                               t("alert.off_route", meters=int(d)), data={"driver_id": driver_id, "route_id": route.id})
            else:
                if st.off_route_count:
                    resolve_alerts(db, "off_route", vehicle_id)
                st.off_route_count, st.off_route_m = 0, d
    return st


def _publish_live(db: Session, sh: _ShiftCtx, route: _RouteCtx | None, driver: Driver, st: VehicleState,
                  nxt) -> None:
    """Control-tower update, at most every 2 s per vehicle; the payload is only built when it will be sent."""
    if not bus.allow(f"veh:{st.vehicle_id}", 2.0):
        return
    v = db.execute(select(Vehicle.id, Vehicle.plate_number, Vehicle.type).where(Vehicle.id == st.vehicle_id)).first()
    if v is None:
        return
    counts = (0, 0)
    if route is not None:
        done, total = db.execute(
            select(func.coalesce(func.sum(case((RouteStop.status.in_(DONE_STOP_STATUSES), 1), else_=0)), 0),
                   func.count())
            .where(RouteStop.route_id == route.id, RouteStop.kind.in_(("delivery", "pickup")))).one()
        counts = (int(done), int(total))
    bus.publish("vehicle.updated", sh.depot_id, vehicle_live_out(v, st, route, driver, nxt=nxt, counts=counts))


def set_state_status(db: Session, vehicle_id: str | None, depot_id: str, status: str, driver: Driver | None = None,
                     shift: Shift | None = None, route: Route | None = None) -> None:
    if not vehicle_id:
        return
    st = db.get(VehicleState, vehicle_id)
    if st is None:
        st = VehicleState(vehicle_id=vehicle_id, depot_id=depot_id)
        db.add(st)
    st.status = status
    if driver is not None:
        st.driver_id = driver.id
    if shift is not None:
        st.shift_id = shift.id
    if route is not None:
        st.route_id = route.id
    if status in ("off_duty",):
        st.stationary_since = None
        st.off_route_count = 0
    db.flush()
    vehicle = db.get(Vehicle, vehicle_id)
    if vehicle is not None:
        bus.publish("vehicle.updated", depot_id, vehicle_live_out(vehicle, st, route, driver))


def traccar_ingest(db: Session, payload: dict) -> tuple[int, str | None]:
    """Traccar position forward → ping for the driver currently on shift with that vehicle."""
    pos = payload.get("position", payload)
    dev = payload.get("device", {})
    unique = str(dev.get("uniqueId") or pos.get("uniqueId") or pos.get("deviceId") or "")
    vehicle = db.scalar(select(Vehicle).where(Vehicle.gps_device_id == unique)) if unique else None
    if vehicle is None:
        return 0, "unknown_device"
    depot = db.get(Depot, vehicle.depot_id)
    shift = db.scalar(select(Shift).where(Shift.vehicle_id == vehicle.id, Shift.date == today_local(depot.timezone),
                                          Shift.status.in_(("on_duty", "on_break"))))
    if shift is None:
        return 0, "off_duty"
    driver = db.get(Driver, shift.driver_id)
    from app.schemas import PingIn
    try:
        ping = PingIn(ts=pos.get("fixTime") or pos.get("deviceTime"), lat=float(pos["latitude"]),
                      lng=float(pos["longitude"]),
                      speed_mps=float(pos.get("speed", 0)) * 0.514444, heading=pos.get("course"),
                      accuracy_m=pos.get("accuracy") or None)
    except Exception:
        return 0, "invalid_position"
    accepted, _, reason = ingest_pings(db, driver, [ping], source="traccar")
    return accepted, reason


def stop_location(rs: RouteStop | None) -> tuple[float, float] | None:
    return (rs.lat, rs.lng) if rs is not None else None
