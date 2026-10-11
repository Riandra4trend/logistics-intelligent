"""Driver app API (LG-FR-50..55) — role `driver` only."""
from __future__ import annotations

from datetime import date as Date
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import current_driver, current_user
from app.core.errors import AppError, not_found
from app.core.timeutil import iso, today_local, utcnow
from app.models import (
    AuditLog,
    Depot,
    Driver,
    DriverNotification,
    ReoptEvent,
    Route,
    RouteStop,
    RouteVersion,
    Shift,
    User,
)
from app.schemas import ContactIn, DriverEventsIn, PingsIn
from app.services import driver_events, tracking
from app.services.notifications import normalize_phone
from app.services.serializers import (
    driver_out,
    mask_phone,
    next_stop,
    route_out,
    route_stop_out,
    shift_out,
    user_out,
    vehicle_out,
)
from app.services.storage import ALLOWED_TYPES

router = APIRouter(prefix="/driver", tags=["driver-app"])


@router.get("/me")
def me(driver: Driver = Depends(current_driver), user: User = Depends(current_user), db: Session = Depends(get_db)):
    depot = db.get(Depot, driver.depot_id)
    today = today_local(depot.timezone)
    shift = db.scalar(select(Shift).where(Shift.driver_id == driver.id, Shift.status.in_(("on_duty", "on_break")))
                      .order_by(Shift.start_at.desc())) or \
        db.scalar(select(Shift).where(Shift.driver_id == driver.id, Shift.date == today,
                                      Shift.status.notin_(("cancelled",))).order_by(Shift.start_at))
    vehicle = None
    route = tracking.current_route(db, driver.id, depot)
    vid = (route.vehicle_id if route else None) or (shift.vehicle_id if shift else None) or driver.default_vehicle_id
    if vid:
        from app.models import Vehicle
        vehicle = db.get(Vehicle, vid)
    return {"driver": driver_out(driver), "user": user_out(user), "shift": shift_out(shift) if shift else None,
            "vehicle": vehicle_out(vehicle) if vehicle else None,
            "consent": {"required_version": settings.consent_version, "accepted_version": driver.consent_version,
                        "text_url": "/api/v1/public/consent/driver"},
            "ping_interval_s": max(15, min(30, settings.ping_interval_s)), "server_time": iso(utcnow())}


def _driver_stop(s: RouteStop, route: Route) -> dict:
    out = route_stop_out(s, route, (next_stop(route).id if next_stop(route) else None))
    o = s.order
    phone = (o.drop_contact_phone or o.customer_phone) if o else None
    active = s.status in ("pending", "en_route", "arrived") and route.status in ("published", "in_progress")
    out.update({
        "customer_phone_masked": mask_phone(phone) if phone else None,
        "handling_notes": o.handling_notes if o else None,
        "items": [{"name": i.get("name", ""), "qty": i.get("qty", 1)} for i in (o.items or [])] if o else [],
        "requires_pod": ["photo", "signature", "recipient_name"] if s.kind == "delivery" else [],
        "navigation": {
            "google_maps_url": f"https://www.google.com/maps/dir/?api=1&destination={s.lat:.6f},{s.lng:.6f}&travelmode=driving",
            "waze_url": f"https://waze.com/ul?ll={s.lat:.6f},{s.lng:.6f}&navigate=yes",
        },
        "can_contact": bool(active and phone and s.kind in ("delivery", "pickup")),
    })
    if s.data and s.data.get("return_to_depot"):
        out["handling_notes"] = ((out["handling_notes"] or "") + " [DIBATALKAN — bawa kembali ke depot]").strip()
    return out


@router.get("/route")
def my_route(date: Date | None = None, since_version: int | None = Query(None, ge=0),
             driver: Driver = Depends(current_driver), db: Session = Depends(get_db)):
    depot = db.get(Depot, driver.depot_id)
    if date is None or date == today_local(depot.timezone):
        route = tracking.current_route(db, driver.id, depot)
        if route is None:  # finished routes of today are still viewable
            route = db.scalar(select(Route).where(Route.driver_id == driver.id, Route.date == today_local(depot.timezone),
                                                  Route.status == "completed").order_by(Route.completed_at.desc()))
    else:
        route = db.scalar(select(Route).where(Route.driver_id == driver.id, Route.date == date,
                                              Route.status.in_(("published", "in_progress", "completed")))
                          .order_by(Route.start_at))
    if route is None:
        raise AppError(404, "no_route")
    base = route_out(route)
    base["stops"] = [_driver_stop(s, route) for s in sorted(route.stops, key=lambda x: x.sequence)
                     if s.status != "cancelled" or (s.data or {}).get("return_to_depot")]
    changes = []
    if since_version is not None and since_version < route.version:
        for v in db.scalars(select(RouteVersion).where(RouteVersion.route_id == route.id,
                                                       RouteVersion.version > since_version).order_by(RouteVersion.version)):
            prev = db.scalar(select(RouteVersion).where(RouteVersion.route_id == route.id,
                                                        RouteVersion.version < v.version).order_by(RouteVersion.version.desc()))
            now_ids = {x["route_stop_id"] for x in (v.snapshot or []) if x.get("status") != "cancelled"}
            prev_ids = {x["route_stop_id"] for x in (prev.snapshot or []) if x.get("status") != "cancelled"} if prev else set()
            explanation = None
            if v.reopt_event_id:
                ev = db.get(ReoptEvent, v.reopt_event_id)
                explanation = ev.explanation if ev else None
            changes.append({"version": v.version, "at": iso(v.created_at), "explanation": explanation or v.reason,
                            "added": sorted(now_ids - prev_ids), "removed": sorted(prev_ids - now_ids)})
    return {"route": base, "depot": {"name": depot.name, "location": {"lat": depot.lat, "lng": depot.lng}},
            "changes": changes}


@router.post("/events")
def events(body: DriverEventsIn, driver: Driver = Depends(current_driver), db: Session = Depends(get_db)):
    results, version = driver_events.process(db, driver, body.events)
    return {"results": results, "route_version": version}


@router.post("/pings")
def pings(body: PingsIn, driver: Driver = Depends(current_driver), db: Session = Depends(get_db)):
    accepted, rejected, reason = tracking.ingest_pings(db, driver, body.pings)
    return {"accepted": accepted, "rejected": rejected, "reason": reason}


@router.post("/pod")
async def upload_pod(client_pod_id: str = Form(..., min_length=8, max_length=64), stop_id: str = Form(...),
                     kind: str = Form(...), taken_at: datetime = Form(...), lat: float | None = Form(None),
                     lng: float | None = Form(None), file: UploadFile = File(...),
                     driver: Driver = Depends(current_driver), db: Session = Depends(get_db)):
    if kind not in ("photo", "signature"):
        raise AppError(422, "validation_error", "kind must be photo or signature",
                       {"fields": [{"loc": ["kind"], "msg": "photo|signature"}]})
    ctype = (file.content_type or "").lower()
    if ctype not in ALLOWED_TYPES:
        raise AppError(422, "validation_error", "only JPEG, PNG or WebP images are accepted",
                       {"fields": [{"loc": ["file"], "msg": "unsupported type"}]})
    limit = settings.max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise AppError(413, "payload_too_large")
    if not data:
        raise AppError(422, "validation_error", "empty file", {"fields": [{"loc": ["file"], "msg": "empty"}]})
    from app.services.pod import InvalidImage
    try:
        return driver_events.attach_pod(db, driver, client_pod_id, stop_id, kind, taken_at, lat, lng, data, ctype)
    except InvalidImage:
        raise AppError(422, "validation_error", "file is not a valid image",
                       {"fields": [{"loc": ["file"], "msg": "invalid image"}]}) from None


@router.post("/stops/{stop_id}/contact")
def contact(stop_id: str, body: ContactIn, driver: Driver = Depends(current_driver), db: Session = Depends(get_db)):
    rs = db.get(RouteStop, stop_id)
    if rs is None:
        raise not_found("route_stop")
    route = rs.route
    if route.driver_id != driver.id or route.status not in ("published", "in_progress") or \
            rs.status not in ("pending", "en_route", "arrived") or rs.order is None:
        raise AppError(403, "contact_not_allowed")
    o = rs.order
    phone = normalize_phone(o.drop_contact_phone or o.customer_phone)
    if phone is None:
        raise AppError(403, "contact_not_allowed", "customer phone unavailable")
    db.add(AuditLog(actor=f"driver:{driver.id}", action=f"contact.{body.channel}", entity_type="order", entity_id=o.id))
    db.commit()
    digits = phone.lstrip("+")
    uri = f"tel:{phone}" if body.channel == "call" else f"https://wa.me/{digits}"
    return {"uri": uri, "expires_at": iso(utcnow() + timedelta(minutes=5))}


@router.get("/notifications")
def notifications(since: datetime | None = None, driver: Driver = Depends(current_driver), db: Session = Depends(get_db)):
    stmt = select(DriverNotification).where(DriverNotification.driver_id == driver.id)
    if since is not None:
        stmt = stmt.where(DriverNotification.created_at > since)
    else:
        stmt = stmt.where(DriverNotification.created_at > utcnow() - timedelta(days=2))
    rows = db.scalars(stmt.order_by(DriverNotification.created_at.desc()).limit(100))
    return {"items": [{"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "created_at": iso(n.created_at),
                       "route_version": n.route_version} for n in rows]}
