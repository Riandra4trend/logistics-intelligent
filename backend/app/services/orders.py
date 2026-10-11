"""Order intake and lifecycle (LG-FR-04/05/10..12, 30/31)."""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import date, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import AppError, conflict, unprocessable
from app.core.events import bus
from app.core.i18n import t
from app.core.security import tracking_code
from app.core.timeutil import combine_local, ensure_utc, utcnow
from app.models import AuditLog, Depot, Order, RouteStop, ServiceType
from app.schemas import OrderCreate, OrderPatch
from app.services import geo, sla
from app.services.alerts import open_alert, resolve_alerts
from app.services.eta.service_time import estimate_service_s
from app.services.geocoding import geocode
from app.services.notifications import normalize_phone

log = logging.getLogger("app.orders")
TERMINAL = ("delivered", "cancelled", "returned")


def payload_hash(data: OrderCreate) -> str:
    d = data.model_dump(mode="json", exclude={"created_at", "source"})
    return hashlib.sha256(json.dumps(d, sort_keys=True, default=str).encode()).hexdigest()


def nearest_depot(db: Session, lat: float | None, lng: float | None) -> Depot | None:
    depots = list(db.scalars(select(Depot).where(Depot.is_active.is_(True))))
    if not depots:
        return None
    if lat is None or lng is None:
        return depots[0]
    return min(depots, key=lambda d: geo.haversine_m(lat, lng, d.lat, d.lng))


def _apply_location(db: Session, o: Order, prefix: str, loc, near) -> None:
    res = geocode(db, loc.address, near, loc.lat, loc.lng)
    setattr(o, f"{prefix}_address", loc.address)
    setattr(o, f"{prefix}_address_type", loc.address_type or ("house" if prefix == "drop" else "other"))
    setattr(o, f"{prefix}_contact_name", loc.contact_name)
    setattr(o, f"{prefix}_contact_phone", normalize_phone(loc.contact_phone) if loc.contact_phone else None)
    if res is None:
        setattr(o, f"{prefix}_lat", None)
        setattr(o, f"{prefix}_lng", None)
        setattr(o, f"{prefix}_location_source", None)
        setattr(o, f"{prefix}_geocode_confidence", 0.0)
        setattr(o, f"{prefix}_area_name", None)
    else:
        setattr(o, f"{prefix}_lat", res.lat)
        setattr(o, f"{prefix}_lng", res.lng)
        setattr(o, f"{prefix}_location_source", res.source)
        setattr(o, f"{prefix}_geocode_confidence", res.confidence)
        setattr(o, f"{prefix}_area_name", res.area_name)


def _location_ok(o: Order) -> bool:
    thr = settings.geocode_confidence_threshold
    ok = o.drop_lat is not None and o.drop_geocode_confidence >= thr
    if o.pickup_address:
        ok = ok and o.pickup_lat is not None and o.pickup_geocode_confidence >= thr
    return ok


def _service_type(db: Session, code: str) -> ServiceType:
    st = db.get(ServiceType, code)
    if st is None or not st.is_active:
        raise unprocessable(t("service_type_unknown"), [{"loc": ["service_type"], "msg": t("service_type_unknown")}],
                            code="service_type_unknown")
    return st


def _deadline(st: ServiceType, created: datetime, depot: Depot, ws, we) -> datetime:
    try:
        return sla.compute_deadline(st, created, depot.opening_hours, depot.timezone, ws, we)
    except ValueError:
        raise unprocessable(t("window_required"), [{"loc": ["window_end"], "msg": t("window_required")}],
                            code="window_required") from None


def create_order(db: Session, data: OrderCreate, actor: str | None = None, allowed_depots: list[str] | None = None,
                 trigger_reopt: bool = True, commit: bool = True) -> tuple[Order, bool, str | None]:
    phone = normalize_phone(data.customer_phone)
    if phone is None:
        raise unprocessable("invalid phone number", [{"loc": ["customer_phone"], "msg": "invalid Indonesian phone number"}])
    h = payload_hash(data)
    existing = db.scalar(select(Order).where(Order.source == data.source, Order.external_ref == data.external_ref))
    if existing is not None:
        if existing.payload_hash == h:
            return existing, False, None
        raise conflict("duplicate_order", details={"order_id": existing.id})
    st = _service_type(db, data.service_type)
    if data.depot_id:
        depot = db.get(Depot, data.depot_id)
        if depot is None or not depot.is_active:
            raise unprocessable(t("depot_unknown"), [{"loc": ["depot_id"], "msg": t("depot_unknown")}],
                                code="depot_unknown")
    else:
        depot = nearest_depot(db, data.dropoff.lat, data.dropoff.lng)
        if depot is None:
            raise unprocessable(t("depot_unknown"), [{"loc": ["depot_id"], "msg": "no active depot configured"}],
                                code="depot_unknown")
    if allowed_depots is not None and depot.id not in allowed_depots:
        raise AppError(403, "forbidden")
    created = ensure_utc(data.created_at) if data.created_at else utcnow()
    if created > utcnow() + timedelta(minutes=5):
        raise unprocessable("created_at in the future", [{"loc": ["created_at"], "msg": "must not be in the future"}])
    ws, we = ensure_utc(data.window_start), ensure_utc(data.window_end)
    if we is not None and we < created - timedelta(minutes=1) and data.created_at is None:
        raise unprocessable("window already passed", [{"loc": ["window_end"], "msg": "window end is in the past"}])
    o = Order(external_ref=data.external_ref, source=data.source, depot_id=depot.id, service_type=st.code,
              status="pending", customer_name=data.customer_name, customer_phone=phone, window_start=ws,
              window_end=we, weight_kg=data.weight_kg, volume_m3=data.volume_m3, parcel_count=data.parcel_count,
              cod_amount=data.cod_amount, handling_notes=data.handling_notes,
              items=[i.model_dump() for i in data.items], required_skills=sorted(set(data.required_skills)),
              order_created_at=created, payload_hash=h, tracking_code=tracking_code(),
              deadline=_deadline(st, created, depot, ws, we),
              plan_date=sla.compute_plan_date(st, created, depot.opening_hours, depot.timezone, depot.waves, ws))
    near = (depot.lat, depot.lng)
    _apply_location(db, o, "drop", data.dropoff, near)
    if data.pickup:
        _apply_location(db, o, "pickup", data.pickup, near)
        o.pickup_window_start, o.pickup_window_end = ensure_utc(data.pickup.window_start), ensure_utc(data.pickup.window_end)
    if not _location_ok(o):
        o.status = "needs_geocode"
    db.add(o)
    for _ in range(3):
        try:
            db.flush()
            break
        except IntegrityError as exc:
            db.rollback()
            if "tracking_code" in str(exc).lower():
                o.tracking_code = tracking_code()
                db.add(o)
                continue
            dup = db.scalar(select(Order).where(Order.source == data.source, Order.external_ref == data.external_ref))
            if dup is not None:  # concurrent duplicate submission
                if dup.payload_hash == h:
                    return dup, False, None
                raise conflict("duplicate_order", details={"order_id": dup.id}) from exc
            raise
    if o.status == "needs_geocode":
        open_alert(db, depot.id, "geocode_review", "order", o.id, t("alert.geocode_review", ref=o.external_ref),
                   severity="info", data={"confidence": o.drop_geocode_confidence})
    db.add(AuditLog(actor=actor, action="order.create", entity_type="order", entity_id=o.id,
                    data={"source": o.source, "ref": o.external_ref}))
    if commit:
        db.commit()
    bus.publish("order.updated", depot.id, {"order_id": o.id, "status": o.status})
    event_id = None
    if trigger_reopt and commit and o.status == "pending" and st.dynamic_insertion:
        from app.services.reopt import handle_new_order
        try:
            ev = handle_new_order(db, o)
            event_id = ev.id if ev else None
        except Exception:
            log.exception("dynamic insertion failed for %s", o.external_ref)
            db.rollback()
    return o, True, event_id


def current_stop(db: Session, order_id: str) -> RouteStop | None:
    return db.scalar(select(RouteStop).where(RouteStop.order_id == order_id, RouteStop.kind == "delivery",
                                             RouteStop.status != "cancelled").order_by(RouteStop.created_at.desc()))


def cancel_order(db: Session, o: Order, reason: str, actor: str) -> tuple[Order, str | None]:
    if o.status == "cancelled":
        return o, None
    if o.status in ("delivered", "returned"):
        raise conflict("order_not_cancellable")
    o.status, o.cancelled_at, o.cancel_reason = "cancelled", utcnow(), reason
    resolve_alerts(db, "geocode_review", o.id)
    resolve_alerts(db, "unassigned_urgent", o.id)
    db.add(AuditLog(actor=actor, action="order.cancel", entity_type="order", entity_id=o.id, data={"reason": reason}))
    db.flush()
    from app.services.reopt import handle_cancellation
    ev = handle_cancellation(db, o, actor)
    for s in db.scalars(select(RouteStop).where(RouteStop.order_id == o.id)):
        resolve_alerts(db, "at_risk", s.id)
        resolve_alerts(db, "late", s.id)
    db.commit()
    bus.publish("order.updated", o.depot_id, {"order_id": o.id, "status": o.status})
    return o, ev.id if ev else None


def update_order(db: Session, o: Order, data: OrderPatch, actor: str) -> tuple[Order, str | None]:
    if o.status in TERMINAL:
        raise conflict("conflict", "order can no longer be changed")
    fields = data.model_dump(exclude_unset=True)
    depot = db.get(Depot, fields.get("depot_id") or o.depot_id)
    if depot is None:
        raise unprocessable(t("depot_unknown"), [{"loc": ["depot_id"], "msg": t("depot_unknown")}])
    if "depot_id" in fields and fields["depot_id"] != o.depot_id:
        if o.status not in ("pending", "needs_geocode"):
            raise conflict("conflict", "assigned orders cannot change depot")
        o.depot_id = depot.id
    st = _service_type(db, fields.get("service_type") or o.service_type)
    o.service_type = st.code
    if "customer_phone" in fields:
        phone = normalize_phone(data.customer_phone)
        if phone is None:
            raise unprocessable("invalid phone number", [{"loc": ["customer_phone"], "msg": "invalid phone number"}])
        o.customer_phone = phone
    for k in ("customer_name", "weight_kg", "volume_m3", "parcel_count", "cod_amount", "handling_notes",
              "required_skills"):
        if k in fields and fields[k] is not None:
            setattr(o, k, fields[k])
    if data.items is not None:
        o.items = [i.model_dump() for i in data.items]
    if data.dropoff is not None:
        _apply_location(db, o, "drop", data.dropoff, (depot.lat, depot.lng))
    if data.pickup is not None:
        _apply_location(db, o, "pickup", data.pickup, (depot.lat, depot.lng))
        o.pickup_window_start, o.pickup_window_end = ensure_utc(data.pickup.window_start), ensure_utc(data.pickup.window_end)
    if "window_start" in fields:
        o.window_start = ensure_utc(data.window_start)
    if "window_end" in fields:
        o.window_end = ensure_utc(data.window_end)
    if o.window_start and o.window_end and o.window_end <= o.window_start:
        raise unprocessable("window_end must be after window_start", [{"loc": ["window_end"], "msg": "invalid window"}])
    o.deadline = _deadline(st, o.order_created_at, depot, o.window_start, o.window_end)
    if o.status in ("pending", "needs_geocode"):
        o.status = "pending" if _location_ok(o) else "needs_geocode"
        if o.status == "pending":
            resolve_alerts(db, "geocode_review", o.id)
    stop = current_stop(db, o.id)
    event_id = None
    if stop is not None and stop.status in ("pending", "en_route"):
        stop.lat, stop.lng = o.drop_lat or stop.lat, o.drop_lng or stop.lng
        stop.address, stop.area_name = o.drop_address, o.drop_area_name
        stop.window_start, stop.window_end, stop.deadline = o.window_start, o.window_end, o.deadline
        stop.weight_kg, stop.volume_m3, stop.parcel_count = o.weight_kg, o.volume_m3, o.parcel_count
        stop.cod_amount = o.cod_amount
        stop.service_time_s = estimate_service_s(o.drop_address_type, o.parcel_count, o.cod_amount)
        route = stop.route
        db.add(AuditLog(actor=actor, action="order.update", entity_type="order", entity_id=o.id, data=fields and
                        {k: str(v)[:80] for k, v in fields.items()}))
        db.flush()
        if route.status in ("published", "in_progress"):
            from app.services.planning.persist import retime_route, snapshot_version
            from app.services.reopt import resequence_routes
            retime_route(db, route)
            snapshot_version(db, route, "order_update")
            ev = resequence_routes(db, depot, "order_update", o.external_ref, [route.id], area=o.drop_area_name)
            event_id = ev.id if ev else None
            bus.publish("route.updated", route.depot_id, {"route_id": route.id, "version": route.version,
                                                          "status": route.status})
    else:
        db.add(AuditLog(actor=actor, action="order.update", entity_type="order", entity_id=o.id,
                        data={k: str(v)[:80] for k, v in fields.items()}))
    db.commit()
    bus.publish("order.updated", o.depot_id, {"order_id": o.id, "status": o.status})
    return o, event_id


def fix_location(db: Session, o: Order, lat: float, lng: float, address_type: str | None, actor: str) -> Order:
    if not geo.valid_coord(lat, lng, indonesia_only=True):
        raise unprocessable("location outside Indonesia", [{"loc": ["lat"], "msg": "invalid location"}])
    o.drop_lat, o.drop_lng, o.drop_location_source, o.drop_geocode_confidence = lat, lng, "manual", 1.0
    o.drop_area_name = geo.area_name(lat, lng)
    if address_type:
        o.drop_address_type = address_type
    if o.status == "needs_geocode" and _location_ok(o):
        o.status = "pending"
    resolve_alerts(db, "geocode_review", o.id)
    stop = current_stop(db, o.id)
    if stop is not None and stop.status == "pending":
        stop.lat, stop.lng, stop.area_name = lat, lng, o.drop_area_name
        db.flush()
        if stop.route.status in ("published", "in_progress", "draft"):
            from app.services.planning.persist import retime_route
            retime_route(db, stop.route)
    db.add(AuditLog(actor=actor, action="order.fix_location", entity_type="order", entity_id=o.id,
                    data={"lat": lat, "lng": lng}))
    db.commit()
    bus.publish("order.updated", o.depot_id, {"order_id": o.id, "status": o.status})
    return o


def reattempt(db: Session, o: Order, d: date | None, actor: str) -> Order:
    if o.status not in ("failed",):
        raise conflict("conflict", "only failed orders can be re-attempted")
    depot = db.get(Depot, o.depot_id)
    from app.core.timeutil import today_local
    target = d or sla.next_open_day(depot.opening_hours, today_local(depot.timezone))
    if target < today_local(depot.timezone):
        raise unprocessable("date in the past", [{"loc": ["date"], "msg": "must be today or later"}])
    st = db.get(ServiceType, o.service_type)
    o.status, o.plan_date, o.failure_reason = "pending", target, None
    start = combine_local(target, "07:00", depot.timezone)
    if not o.window_end or o.window_end < start:
        o.deadline = sla.compute_deadline(st, start, depot.opening_hours, depot.timezone)
    db.add(AuditLog(actor=actor, action="order.reattempt", entity_type="order", entity_id=o.id,
                    data={"date": target.isoformat()}))
    db.commit()
    bus.publish("order.updated", o.depot_id, {"order_id": o.id, "status": o.status})
    return o


def lookup(db: Session, q: str, depot_ids: list[str] | None) -> list[Order]:
    q = (q or "").strip()
    if len(q) < 3:
        return []
    conds = [Order.tracking_code == q.upper().split("-")[0], Order.external_ref == q]
    phone = normalize_phone(q)
    if phone:
        conds.append(Order.customer_phone == phone)
    stmt = select(Order).where(or_(*conds)).order_by(Order.order_created_at.desc()).limit(20)
    if depot_ids is not None:
        stmt = stmt.where(Order.depot_id.in_(depot_ids))
    return list(db.scalars(stmt))


def failed_delivery_risk(db: Session, o: Order) -> float | None:
    """LG-FR-45 (P2): Beta-smoothed absence rate for this customer, prior by address type."""
    from app.models import DeliveryEvent
    total_type = db.scalar(select(func.count(Order.id)).where(Order.drop_address_type == o.drop_address_type,
                                                              Order.attempts > 0)) or 0
    failed_type = db.scalar(select(func.count(Order.id)).where(Order.drop_address_type == o.drop_address_type,
                                                               Order.failure_reason == "customer_absent")) or 0
    prior = (failed_type + 1) / (total_type + 10) if total_type else 0.08
    attempts = db.scalar(select(func.count(DeliveryEvent.id)).join(Order, Order.id == DeliveryEvent.order_id).where(
        Order.customer_phone == o.customer_phone, DeliveryEvent.type.in_(("delivered", "failed")))) or 0
    absent = db.scalar(select(func.count(DeliveryEvent.id)).join(Order, Order.id == DeliveryEvent.order_id).where(
        Order.customer_phone == o.customer_phone, DeliveryEvent.type == "failed",
        DeliveryEvent.payload["reason"].as_string() == "customer_absent")) or 0
    k = 5.0
    return round((absent + k * prior) / (attempts + k), 3)
