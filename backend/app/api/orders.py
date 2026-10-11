"""Orders (LG-FR-04/05), CSV import, CS lookup, geocoding."""
from __future__ import annotations

from datetime import date as Date

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import PlainTextResponse
from pydantic import ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import ORDER_READ, ORDER_WRITE, check_depot, depot_scope, get_depot, require
from app.core.errors import AppError, not_found
from app.core.i18n import t
from app.core.timeutil import iso
from app.models import DeliveryEvent, Notification, Order, PodRecord, Route, RouteStop, User
from app.schemas import (
    BulkOrdersIn,
    CancelIn,
    LocationFixIn,
    NotifyIn,
    OrderCreate,
    OrderPatch,
    ReattemptIn,
)
from app.services import csv_import
from app.services import orders as svc
from app.services.serializers import notification_out, order_out, pod_out

router = APIRouter(tags=["orders"])


def _order(db: Session, user: User, order_id: str) -> Order:
    o = db.get(Order, order_id)
    if o is None:
        raise not_found("order")
    check_depot(user, o.depot_id)
    return o


def _order_payload(db: Session, o: Order) -> dict:
    stop = svc.current_stop(db, o.id)
    driver = stop.route.driver.name if stop is not None and stop.route.driver else None
    return order_out(o, stop, driver)


@router.get("/orders")
def list_orders(depot_id: str | None = None, date: Date | None = None, status: str | None = None,
                service_type: str | None = None, q: str | None = None, at_risk: bool = False,
                wave_id: str | None = None, page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=500),
                user: User = Depends(require(*ORDER_READ)), db: Session = Depends(get_db)):
    stmt = select(Order)
    scope = depot_scope(user)
    if depot_id:
        check_depot(user, depot_id)
        stmt = stmt.where(Order.depot_id == depot_id)
    elif scope is not None:
        stmt = stmt.where(Order.depot_id.in_(scope or ["-"]))
    if date:
        stmt = stmt.where(Order.plan_date == date)
    if status:
        stmt = stmt.where(Order.status.in_([s.strip() for s in status.split(",") if s.strip()]))
    if service_type:
        stmt = stmt.where(Order.service_type.in_(service_type.split(",")))
    if wave_id:
        stmt = stmt.where(Order.wave_id == wave_id)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Order.external_ref).like(like), func.lower(Order.customer_name).like(like),
                              func.lower(Order.drop_address).like(like), Order.tracking_code == q.upper(),
                              Order.customer_phone.like(f"%{q.strip().lstrip('0')}%")))
    if at_risk:
        risky = select(RouteStop.order_id).where(RouteStop.sla_risk >= 0.3,
                                                 RouteStop.status.in_(("pending", "en_route", "arrived")))
        stmt = stmt.where(Order.id.in_(risky))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Order.order_created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    stops = {s.order_id: s for s in db.scalars(select(RouteStop).where(
        RouteStop.order_id.in_([o.id for o in rows]), RouteStop.kind == "delivery", RouteStop.status != "cancelled"))}
    routes = {r.id: r for r in db.scalars(select(Route).where(Route.id.in_({s.route_id for s in stops.values()})))}
    items = []
    for o in rows:
        s = stops.get(o.id)
        r = routes.get(s.route_id) if s else None
        items.append(order_out(o, s, r.driver.name if r and r.driver else None))
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/orders", status_code=201)
def create_order(body: OrderCreate, user: User = Depends(require(*ORDER_WRITE)), db: Session = Depends(get_db)):
    o, created, ev = svc.create_order(db, body, user.email, depot_scope(user))
    db.refresh(o)
    return {"order": _order_payload(db, o), "created": created, "reopt_event_id": ev}


@router.post("/orders/bulk")
def bulk_orders(body: BulkOrdersIn, user: User = Depends(require(*ORDER_WRITE)), db: Session = Depends(get_db)):
    return {"results": _bulk(db, body.orders, user.email, depot_scope(user), None)}


def _bulk(db: Session, orders: list[dict], actor: str, scope, source: str | None) -> list[dict]:
    results = []
    urgent = []
    for i, raw in enumerate(orders):
        ref = str(raw.get("external_ref", ""))
        try:
            data = OrderCreate.model_validate({**raw, **({"source": source} if source else {})})
            o, created, _ = svc.create_order(db, data, actor, scope, trigger_reopt=False)
            results.append({"index": i, "external_ref": ref, "status": "created" if created else "duplicate",
                            "order_id": o.id})
            if created:
                urgent.append(o.id)
        except ValidationError as exc:
            msg = "; ".join(f"{'.'.join(str(x) for x in e['loc'])}: {e['msg']}" for e in exc.errors()[:5])
            results.append({"index": i, "external_ref": ref, "status": "error", "error": msg})
        except AppError as exc:
            db.rollback()
            results.append({"index": i, "external_ref": ref, "status": "duplicate" if exc.code == "duplicate_order" else "error",
                            "error": exc.render_message()})
    if urgent:
        csv_import._insert_urgent_async(urgent)
    return results


@router.post("/orders/import/csv")
async def import_csv(file: UploadFile = File(...), depot_id: str = Form(...), dry_run: bool = Form(True),
                     user: User = Depends(require(*ORDER_WRITE)), db: Session = Depends(get_db)):
    depot = get_depot(db, user, depot_id)
    content = await file.read(csv_import.MAX_BYTES + 1)
    return csv_import.import_csv(db, content, depot, dry_run, user.email)


@router.get("/orders/import/template.csv", response_class=PlainTextResponse)
def csv_template(user: User = Depends(require(*ORDER_READ))):
    return PlainTextResponse(csv_import.TEMPLATE, media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=orders_template.csv"})


@router.get("/orders/lookup")
def lookup(q: str, user: User = Depends(require(*ORDER_READ)), db: Session = Depends(get_db)):
    return [_order_payload(db, o) for o in svc.lookup(db, q, depot_scope(user))]


@router.get("/orders/{order_id}")
def get_order(order_id: str, user: User = Depends(require(*ORDER_READ)), db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    out = _order_payload(db, o)
    timeline = [{"at": iso(o.order_created_at), "type": "created", "label": t("status.pending"), "actor": o.source}]
    for e in db.scalars(select(DeliveryEvent).where(DeliveryEvent.order_id == o.id).order_by(DeliveryEvent.occurred_at)):
        timeline.append({"at": iso(e.occurred_at), "type": e.type, "label": t(f"event.{e.type}"),
                         "actor": "driver", "data": {"status": e.status, **(e.payload or {})}})
    if o.cancelled_at:
        timeline.append({"at": iso(o.cancelled_at), "type": "cancelled", "label": t("status.cancelled"),
                         "actor": None, "data": {"reason": o.cancel_reason}})
    timeline.sort(key=lambda x: x["at"] or "")
    stop = svc.current_stop(db, o.id)
    route_info = None
    if stop is not None:
        r = stop.route
        before = sum(1 for s in r.stops if s.sequence < stop.sequence and s.status in ("pending", "en_route", "arrived")
                     and s.kind != "break")
        route_info = {"id": r.id, "driver_name": r.driver.name if r.driver else "",
                      "vehicle_plate": r.vehicle.plate_number if r.vehicle else "", "sequence": stop.sequence,
                      "stops_before": before}
    out.update({
        "timeline": timeline,
        "pods": [pod_out(p) for p in db.scalars(select(PodRecord).where(PodRecord.order_id == o.id)
                                                .order_by(PodRecord.taken_at))],
        "notifications": [notification_out(n) for n in db.scalars(select(Notification).where(
            Notification.order_id == o.id).order_by(Notification.created_at))],
        "route": route_info, "failed_delivery_risk": svc.failed_delivery_risk(db, o),
        "recipient_name": o.recipient_name, "failure_reason": o.failure_reason, "delivered_at": iso(o.delivered_at),
    })
    return out


@router.patch("/orders/{order_id}")
def patch_order(order_id: str, body: OrderPatch, user: User = Depends(require(*ORDER_WRITE)),
                db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    if body.depot_id:
        check_depot(user, body.depot_id)
    o, ev = svc.update_order(db, o, body, user.email)
    return {"order": _order_payload(db, o), "reopt_event_id": ev}


@router.post("/orders/{order_id}/cancel")
def cancel(order_id: str, body: CancelIn, user: User = Depends(require(*ORDER_WRITE)), db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    o, ev = svc.cancel_order(db, o, body.reason, user.email)
    return {"order": _order_payload(db, o), "reopt_event_id": ev}


@router.post("/orders/{order_id}/location")
def fix_location(order_id: str, body: LocationFixIn, user: User = Depends(require(*ORDER_WRITE)),
                 db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    return _order_payload(db, svc.fix_location(db, o, body.lat, body.lng, body.address_type, user.email))


@router.post("/orders/{order_id}/reattempt")
def reattempt(order_id: str, body: ReattemptIn, user: User = Depends(require(*ORDER_WRITE, "cs")),
              db: Session = Depends(get_db)):
    o = _order(db, user, order_id)
    return _order_payload(db, svc.reattempt(db, o, body.date, user.email))


@router.post("/orders/{order_id}/notify")
def notify(order_id: str, body: NotifyIn, user: User = Depends(require(*ORDER_WRITE, "cs")),
           db: Session = Depends(get_db)):
    from app.services.eta.windows import customer_window
    from app.services.notifications import send_order_notification
    o = _order(db, user, order_id)
    if body.template == "custom" and not (body.message or "").strip():
        raise AppError(422, "validation_error", "message required for custom notifications",
                       {"fields": [{"loc": ["message"], "msg": "required"}]})
    stop = svc.current_stop(db, o.id)
    window = customer_window(stop.eta, stop.eta_p10, stop.eta_p90) if stop is not None and stop.eta else None
    n = send_order_notification(db, o, body.template, window=window, message=body.message, force=True)
    db.commit()
    return notification_out(n)


# ------------------------------------------------------------------ geocoding

@router.get("/geocode/search")
def geocode_search(q: str = Query(min_length=3), depot_id: str | None = None,
                   user: User = Depends(require(*ORDER_READ)), db: Session = Depends(get_db)):
    from app.services.geocoding import search
    near = None
    if depot_id:
        d = get_depot(db, user, depot_id)
        near = (d.lat, d.lng)
    return {"candidates": search(db, q, near)}


@router.get("/geocode/review")
def geocode_review(depot_id: str | None = None, user: User = Depends(require(*ORDER_READ)),
                   db: Session = Depends(get_db)):
    stmt = select(Order).where(Order.status == "needs_geocode").order_by(Order.order_created_at)
    scope = depot_scope(user)
    if depot_id:
        check_depot(user, depot_id)
        stmt = stmt.where(Order.depot_id == depot_id)
    elif scope is not None:
        stmt = stmt.where(Order.depot_id.in_(scope or ["-"]))
    return [order_out(o) for o in db.scalars(stmt.limit(500))]
