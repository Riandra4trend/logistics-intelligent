"""Driver app events with offline sync (LG-FR-50..54).

Events arrive in batches, possibly hours late and out of order. Each event is idempotent on `client_event_id`
and processed in `occurred_at` order. Outcomes: accepted, duplicate, rejected (never retry) or conflict (stored
but flagged — e.g. the stop was reassigned or cancelled while the driver was offline).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import ensure_utc, local_date, utcnow
from app.models import (
    AuditLog,
    ConsentRecord,
    DeliveryEvent,
    Depot,
    Driver,
    Incident,
    Order,
    PodRecord,
    Route,
    RouteStop,
    ServiceType,
    Shift,
    Vehicle,
    WeatherObservation,
)
from app.schemas import DriverEventIn
from app.services import geocoding, sla
from app.services.alerts import open_alert, resolve_stop_alerts
from app.services.eta.windows import customer_window
from app.services.serializers import route_stop_out
from app.services.tracking import current_route, set_state_status

log = logging.getLogger("app.driver_events")
FAILURE_REASONS = {"customer_absent", "address_not_found", "refused", "wrong_address", "damaged", "unsafe_area",
                   "business_closed", "cod_not_ready", "other"}
RELATIONS = {"self", "family", "security", "receptionist", "neighbor", "other"}
OPEN = ("pending", "en_route", "arrived")


@dataclass
class Outcome:
    status: str = "accepted"
    code: str | None = None
    message: str | None = None


def _loc(ev: DriverEventIn) -> tuple[float | None, float | None, float | None]:
    if not ev.location:
        return None, None, None
    try:
        return float(ev.location.get("lat")), float(ev.location.get("lng")), ev.location.get("accuracy_m")
    except (TypeError, ValueError):
        return None, None, None


class Processor:
    def __init__(self, db: Session, driver: Driver):
        self.db = db
        self.driver = driver
        self.depot = db.get(Depot, driver.depot_id)
        self.touched_routes: set[str] = set()

    # ------------------------------------------------------------------ entry
    def run(self, events: list[DriverEventIn]) -> list[dict]:
        order = sorted(range(len(events)), key=lambda i: (ensure_utc(events[i].occurred_at), i))
        results: dict[int, dict] = {}
        for i in order:
            ev = events[i]
            results[i] = self._one(ev)
        return [results[i] for i in range(len(events))]

    def _one(self, ev: DriverEventIn) -> dict:
        db = self.db
        prev = db.scalar(select(DeliveryEvent).where(DeliveryEvent.client_event_id == ev.client_event_id))
        if prev is not None:
            status = "rejected" if prev.status == "rejected" else "duplicate"
            return {"client_event_id": ev.client_event_id, "status": status, "code": prev.code, "message": prev.message}
        now = utcnow()
        occurred = ensure_utc(ev.occurred_at)
        if occurred > now + timedelta(minutes=5):
            occurred = now  # device clock ahead
        if occurred < now - timedelta(days=7):
            out = Outcome("rejected", "too_old", "event older than 7 days")
        else:
            handler = getattr(self, f"_h_{ev.type}", None)
            try:
                out = handler(ev, occurred) if handler else Outcome("rejected", "unknown_type", ev.type)
            except _Reject as r:
                db.rollback()
                out = Outcome("rejected", r.code, r.message)
        lat, lng, acc = _loc(ev)
        rs = db.get(RouteStop, ev.stop_id) if ev.stop_id else None
        db.add(DeliveryEvent(client_event_id=ev.client_event_id, driver_id=self.driver.id,
                             route_id=rs.route_id if rs else None, route_stop_id=ev.stop_id,
                             order_id=rs.order_id if rs else None, type=ev.type, occurred_at=occurred, lat=lat,
                             lng=lng, accuracy_m=acc, payload=ev.payload or {}, status=out.status, code=out.code,
                             message=out.message))
        db.commit()
        return {"client_event_id": ev.client_event_id, "status": out.status, "code": out.code, "message": out.message}

    # ------------------------------------------------------------------ helpers
    def _stop(self, ev: DriverEventIn, kinds: tuple[str, ...] | None = None) -> RouteStop:
        if not ev.stop_id:
            raise _Reject("stop_required", "stop_id is required")
        rs = self.db.get(RouteStop, ev.stop_id)
        if rs is None:
            raise _Reject("not_found", "unknown stop")
        if kinds and rs.kind not in kinds:
            raise _Reject("wrong_stop_kind", f"stop kind {rs.kind} does not accept {ev.type}")
        route = rs.route
        if route.driver_id != self.driver.id:
            # was this driver's stop before a reassignment while offline?
            was_mine = self.db.scalar(select(DeliveryEvent.id).where(DeliveryEvent.route_stop_id == rs.id,
                                                                     DeliveryEvent.driver_id == self.driver.id))
            from app.models import RouteVersion
            hist = self.db.scalars(select(RouteVersion).join(Route, Route.id == RouteVersion.route_id).where(
                Route.driver_id == self.driver.id, Route.date == route.date)).all()
            in_history = any(any(x.get("route_stop_id") == rs.id for x in (v.snapshot or [])) for v in hist)
            if not (was_mine or in_history):
                raise _Reject("not_your_stop", "stop belongs to another driver")
            rs._reassigned = True  # type: ignore[attr-defined]
        return rs

    def _start_route_if_needed(self, route: Route, at: datetime) -> None:
        if route.status == "published":
            route.status = "in_progress"
            route.started_at = route.started_at or at
            for s in route.stops:
                if s.order_id and s.kind == "delivery":
                    o = self.db.get(Order, s.order_id)
                    if o is not None and o.status == "assigned":
                        o.status = "out_for_delivery"
            self.touched_routes.add(route.id)

    def _publish_stop(self, rs: RouteStop) -> None:
        self.touched_routes.add(rs.route_id)
        bus.publish("stop.updated", rs.route.depot_id, route_stop_out(rs, rs.route))

    def _maybe_complete_route(self, route: Route, at: datetime) -> None:
        if not any(s.status in OPEN for s in route.stops if s.kind != "break"):
            route.status = "completed"
            route.completed_at = at
            self.touched_routes.add(route.id)

    # ------------------------------------------------------------------ handlers
    def _h_shift_start(self, ev: DriverEventIn, at: datetime) -> Outcome:
        db = self.db
        version = (ev.payload or {}).get("consent_version")
        required = settings.consent_version
        if version != required and self.driver.consent_version != required:
            raise _Reject("consent_required", t("consent_required"))
        if version == required and self.driver.consent_version != required:
            self.driver.consent_version, self.driver.consent_accepted_at = required, at
            db.add(ConsentRecord(driver_id=self.driver.id, version=required, accepted_at=at))
        day = local_date(at, self.depot.timezone)
        shift = db.scalar(select(Shift).where(Shift.driver_id == self.driver.id, Shift.date == day,
                                              Shift.status.notin_(("cancelled",))))
        out = Outcome()
        if shift is None:
            shift = Shift(driver_id=self.driver.id, depot_id=self.driver.depot_id, date=day, start_at=at,
                          end_at=at + timedelta(hours=self.driver.max_working_hours),
                          vehicle_id=self.driver.default_vehicle_id, status="on_duty", actual_start_at=at)
            db.add(shift)
            db.flush()
            open_alert(db, self.depot.id, "driver_report", "driver", self.driver.id,
                       t("alert.driver_report", kind="shift_start (unscheduled)"), self.driver.name, severity="info")
        elif shift.status == "unavailable":
            raise _Reject("shift_unavailable", "shift marked unavailable by dispatcher")
        elif shift.status in ("on_duty", "on_break"):
            return Outcome("accepted", "already_on_duty")
        else:
            shift.status = "on_duty"
            shift.actual_start_at = shift.actual_start_at or at
            shift.actual_end_at = None
        vid = (ev.payload or {}).get("vehicle_id")
        if vid and vid != shift.vehicle_id:
            v = db.get(Vehicle, vid)
            if v is not None and v.status == "active":
                shift.vehicle_id = vid
            else:
                out = Outcome("accepted", "vehicle_ignored", "selected vehicle is not available")
        route = current_route(db, self.driver.id, self.depot)
        if route is not None:
            self._start_route_if_needed(route, at)
            db.flush()
            self._send_out_for_delivery(route)
        set_state_status(db, (route.vehicle_id if route else shift.vehicle_id), self.depot.id, "idle", self.driver,
                         shift, route)
        if self.driver.home_site_id:  # quick-commerce rider comes online at their dark store
            from app.models import RiderState
            rs_ = db.get(RiderState, self.driver.id) or RiderState(driver_id=self.driver.id)
            rs_.site_id = rs_.site_id or self.driver.home_site_id
            if rs_.status in (None, "offline"):
                rs_.status, rs_.online_since, rs_.available_at = "idle", at, at
            db.add(rs_)
        return out

    def _send_out_for_delivery(self, route: Route) -> None:
        from app.services.eta.engine import refresh_routes
        from app.services.notifications import send_order_notification
        try:
            refresh_routes(self.db, [route.id], notify=False)
        except Exception:
            log.exception("ETA refresh on route start failed")
        for s in route.stops:
            if s.kind == "delivery" and s.order_id and s.status == "pending" and s.eta is not None:
                o = self.db.get(Order, s.order_id)
                if o is not None and not o.last_notified_window:
                    send_order_notification(self.db, o, "out_for_delivery",
                                            window=customer_window(s.eta, s.eta_p10, s.eta_p90))

    def _h_shift_end(self, ev: DriverEventIn, at: datetime) -> Outcome:
        db = self.db
        shift = db.scalar(select(Shift).where(Shift.driver_id == self.driver.id,
                                              Shift.status.in_(("on_duty", "on_break"))).order_by(Shift.start_at.desc()))
        if shift is None:
            return Outcome("accepted", "not_on_duty")
        shift.status, shift.actual_end_at = "off_duty", at
        route = current_route(db, self.driver.id, self.depot)
        leftover = 0
        if route is not None and route.status == "in_progress":
            for s in route.stops:
                if s.status in OPEN and s.kind in ("delivery", "pickup"):
                    s.status = "skipped"
                    leftover += 1
                    if s.order_id:
                        o = db.get(Order, s.order_id)
                        if o is not None and o.status in ("assigned", "out_for_delivery"):
                            o.status = "pending"
                            o.plan_date = sla.compute_plan_date(db.get(ServiceType, o.service_type), at,
                                                                self.depot.opening_hours, self.depot.timezone,
                                                                self.depot.waves)
            route.status, route.completed_at = "completed", at
            self.touched_routes.add(route.id)
        if leftover:
            open_alert(db, self.depot.id, "driver_report", "driver", self.driver.id,
                       t("alert.driver_report", kind="shift_end"),
                       f"{self.driver.name}: {leftover} stop belum terkirim, paket kembali ke depot", severity="warning")
        set_state_status(db, (route.vehicle_id if route else shift.vehicle_id), self.depot.id, "off_duty",
                         self.driver, shift, route)
        from app.models import RiderState
        rs_ = db.get(RiderState, self.driver.id)
        if rs_ is not None and not rs_.batch_id:
            rs_.status = "offline"
        return Outcome()

    def _h_arrived(self, ev: DriverEventIn, at: datetime) -> Outcome:
        rs = self._stop(ev)
        if rs.status == "cancelled":
            return Outcome("conflict", "stop_cancelled", "order was cancelled; return the parcel")
        if rs.status in ("completed", "failed", "skipped"):
            return Outcome("accepted", "already_done")
        if getattr(rs, "_reassigned", False):
            return Outcome("conflict", "stop_reassigned", "stop moved to another driver")
        self._start_route_if_needed(rs.route, at)
        rs.status, rs.actual_arrival = "arrived", rs.actual_arrival or at
        set_state_status(self.db, rs.route.vehicle_id, rs.route.depot_id, "at_stop", self.driver, None, rs.route)
        self._publish_stop(rs)
        return Outcome()

    def _h_departed(self, ev: DriverEventIn, at: datetime) -> Outcome:
        if not ev.stop_id:
            route = current_route(self.db, self.driver.id, self.depot)
            if route is not None:
                self._start_route_if_needed(route, at)
            return Outcome()
        rs = self._stop(ev)
        rs.actual_departure = rs.actual_departure or at
        if rs.kind in ("depot_reload", "break") and rs.status in ("pending", "en_route", "arrived"):
            # service stops without a delivery outcome complete when the driver leaves them
            self._start_route_if_needed(rs.route, at)
            rs.status = "completed"
            rs.actual_arrival = rs.actual_arrival or at
            self._maybe_complete_route(rs.route, at)
        self._publish_stop(rs)
        return Outcome()

    def _h_picked_up(self, ev: DriverEventIn, at: datetime) -> Outcome:
        rs = self._stop(ev, ("pickup", "transfer_pickup"))
        if rs.status == "cancelled":
            return Outcome("conflict", "stop_cancelled", "pickup cancelled")
        if rs.status in ("completed",):
            return Outcome("accepted", "already_done")
        self._start_route_if_needed(rs.route, at)
        rs.status = "completed"
        rs.actual_arrival = rs.actual_arrival or at
        rs.actual_departure = at
        for oid in (rs.data or {}).get("transfer_order_ids", []) + ([rs.order_id] if rs.order_id else []):
            o = self.db.get(Order, oid)
            if o is not None and o.status in ("assigned", "pending"):
                o.status = "out_for_delivery"
        self._publish_stop(rs)
        return Outcome()

    def _h_delivered(self, ev: DriverEventIn, at: datetime) -> Outcome:
        db = self.db
        rs = self._stop(ev, ("delivery",))
        p = ev.payload or {}
        recipient = (p.get("recipient_name") or "").strip()
        pod_ids = [x for x in (p.get("pod_ids") or []) if isinstance(x, str)]
        if not recipient and not pod_ids:
            raise _Reject("pod_required", "photo, signature or recipient name is required")
        relation = p.get("recipient_relation")
        if relation and relation not in RELATIONS:
            relation = "other"
        o = db.get(Order, rs.order_id) if rs.order_id else None
        outcome = Outcome()
        if rs.status == "completed":
            return Outcome("accepted", "already_done")
        if rs.status == "cancelled" or (o is not None and o.status == "cancelled"):
            outcome = Outcome("conflict", "stop_cancelled", "order was cancelled before delivery")
            open_alert(db, rs.route.depot_id, "driver_report", "route_stop", rs.id,
                       t("alert.driver_report", kind="delivered_cancelled_order"),
                       f"{o.external_ref if o else rs.id}: dikirim meski dibatalkan", severity="warning")
        elif getattr(rs, "_reassigned", False):
            outcome = Outcome("conflict", "stop_reassigned", "delivered by previous driver while offline")
            open_alert(db, rs.route.depot_id, "driver_report", "route_stop", rs.id,
                       t("alert.driver_report", kind="delivered_after_reassignment"),
                       f"{o.external_ref if o else rs.id}: dikirim oleh {self.driver.name}", severity="warning")
        self._start_route_if_needed(rs.route, at)
        rs.status = "completed"
        rs.actual_arrival = rs.actual_arrival or at
        rs.actual_departure = rs.actual_departure or at
        rs.failure_reason = None
        lat, lng, acc = _loc(ev)
        if o is not None and o.status != "cancelled":
            o.status, o.delivered_at = "delivered", at
            o.recipient_name, o.recipient_relation = recipient or o.recipient_name, relation
            if (o.cod_amount or 0) > 0 and o.cod_collected_amount is None:
                open_alert(db, rs.route.depot_id, "cod_mismatch", "order", o.id, t("alert.cod_mismatch", ref=o.external_ref),
                           "COD belum dicatat saat pengiriman", severity="warning",
                           data={"expected": o.cod_amount, "collected": None})
            if lat is not None:
                geocoding.learn_drop_point(db, o.drop_address, lat, lng, acc)
            from app.services.notifications import send_order_notification
            send_order_notification(db, o, "delivered")
        for pr in db.scalars(select(PodRecord).where(PodRecord.client_pod_id.in_(pod_ids))) if pod_ids else []:
            pr.route_stop_id, pr.order_id = rs.id, rs.order_id
        resolve_stop_alerts(db, rs)
        self._publish_stop(rs)
        self._maybe_complete_route(rs.route, at)
        if o is not None:
            bus.publish("order.updated", rs.route.depot_id, {"order_id": o.id, "status": o.status})
        return outcome

    def _h_failed(self, ev: DriverEventIn, at: datetime) -> Outcome:
        db = self.db
        rs = self._stop(ev, ("delivery", "pickup"))
        p = ev.payload or {}
        reason = p.get("reason")
        if reason not in FAILURE_REASONS:
            raise _Reject("reason_required", "valid failure reason required")
        if reason == "other" and not (p.get("note") or "").strip():
            raise _Reject("note_required", "a note is required for reason 'other'")
        if rs.status in ("completed",):
            return Outcome("conflict", "already_delivered", "stop already completed")
        if rs.status == "failed":
            return Outcome("accepted", "already_done")
        if rs.status == "cancelled":
            return Outcome("conflict", "stop_cancelled", "order was cancelled")
        self._start_route_if_needed(rs.route, at)
        rs.status, rs.failure_reason = "failed", reason
        rs.actual_arrival = rs.actual_arrival or at
        rs.actual_departure = at
        o = db.get(Order, rs.order_id) if rs.order_id else None
        if o is not None:
            o.attempts += 1
            o.failure_reason = reason
            o.status = "failed"
            from app.services.notifications import send_order_notification
            send_order_notification(db, o, "failed")
            bus.publish("order.updated", rs.route.depot_id, {"order_id": o.id, "status": o.status})
        resolve_stop_alerts(db, rs)
        self._publish_stop(rs)
        self._maybe_complete_route(rs.route, at)
        return Outcome()

    def _h_cod_collected(self, ev: DriverEventIn, at: datetime) -> Outcome:
        db = self.db
        rs = self._stop(ev, ("delivery",))
        p = ev.payload or {}
        try:
            amount = int(p.get("amount"))
        except (TypeError, ValueError):
            raise _Reject("amount_required", "amount must be an integer (IDR)") from None
        method = p.get("method") or "cash"
        if amount < 0 or method not in ("cash", "qris", "transfer"):
            raise _Reject("invalid_cod", "invalid amount or method")
        o = db.get(Order, rs.order_id) if rs.order_id else None
        if o is None:
            raise _Reject("not_found", "order not found")
        o.cod_collected_amount, o.cod_method = amount, method
        if amount != (o.cod_amount or 0):
            open_alert(db, rs.route.depot_id, "cod_mismatch", "order", o.id, t("alert.cod_mismatch", ref=o.external_ref),
                       f"Tagihan Rp{o.cod_amount:,} / diterima Rp{amount:,}".replace(",", "."), severity="warning",
                       data={"expected": o.cod_amount, "collected": amount})
            return Outcome("accepted", "cod_mismatch", "amount differs from the COD value")
        from app.services.alerts import resolve_alerts
        resolve_alerts(db, "cod_mismatch", o.id)
        return Outcome()

    def _h_break_start(self, ev: DriverEventIn, at: datetime) -> Outcome:
        shift = self.db.scalar(select(Shift).where(Shift.driver_id == self.driver.id, Shift.status == "on_duty"))
        if shift is None:
            return Outcome("accepted", "not_on_duty")
        shift.status = "on_break"
        route = current_route(self.db, self.driver.id, self.depot)
        set_state_status(self.db, route.vehicle_id if route else shift.vehicle_id, self.depot.id, "on_break",
                         self.driver, shift, route)
        return Outcome()

    def _h_break_end(self, ev: DriverEventIn, at: datetime) -> Outcome:
        shift = self.db.scalar(select(Shift).where(Shift.driver_id == self.driver.id, Shift.status == "on_break"))
        if shift is None:
            return Outcome("accepted", "not_on_break")
        shift.status = "on_duty"
        route = current_route(self.db, self.driver.id, self.depot)
        set_state_status(self.db, route.vehicle_id if route else shift.vehicle_id, self.depot.id, "idle",
                         self.driver, shift, route)
        if route is not None:
            self.touched_routes.add(route.id)
        return Outcome()

    def _h_incident(self, ev: DriverEventIn, at: datetime) -> Outcome:
        db = self.db
        p = ev.payload or {}
        kind = p.get("kind")
        if kind not in ("vehicle_problem", "road_blockage", "accident", "weather", "other"):
            raise _Reject("kind_required", "invalid incident kind")
        lat, lng, _ = _loc(ev)
        route = current_route(db, self.driver.id, self.depot)
        can_continue = bool(p.get("can_continue", kind not in ("accident",)))
        inc = Incident(driver_id=self.driver.id, route_id=route.id if route else None,
                       vehicle_id=route.vehicle_id if route else self.driver.default_vehicle_id, kind=kind,
                       description=(p.get("description") or "")[:1000], lat=lat, lng=lng, can_continue=can_continue,
                       occurred_at=at)
        db.add(inc)
        db.flush()
        severity = "critical" if kind in ("accident",) or not can_continue else "warning"
        open_alert(db, self.depot.id, "driver_report", "driver", self.driver.id, t("alert.driver_report", kind=kind),
                   f"{self.driver.name}: {inc.description or kind}", severity=severity,
                   data={"incident_id": inc.id, "kind": kind, "can_continue": can_continue})
        from app.services import reopt
        if kind in ("vehicle_problem", "accident") and not can_continue and inc.vehicle_id:
            vehicle_id, loc = inc.vehicle_id, ((lat, lng) if lat is not None else None)
            reopt.run_async(lambda d: reopt.handle_breakdown(d, d.get(Vehicle, vehicle_id), inc.description or kind,
                                                             loc, f"driver:{self.driver.name}"))
        elif kind == "road_blockage" and lat is not None:
            depot_id, route_id, desc = self.depot.id, route.id if route else None, inc.description
            reopt.run_async(lambda d: reopt.handle_road_blockage(d, d.get(Depot, depot_id), lat, lng, desc, route_id))
        elif kind == "weather":
            db.add(WeatherObservation(ts=at, rain_mm_h=6.0, description=inc.description or "rain (driver)",
                                      source="driver"))
        return Outcome()

    def _h_stop_swap(self, ev: DriverEventIn, at: datetime) -> Outcome:
        p = ev.payload or {}
        seq = [x for x in (p.get("sequence") or []) if isinstance(x, str)]
        reason = p.get("reason_code")
        if reason not in ("traffic", "customer_request", "access", "local_knowledge", "other") or not seq:
            raise _Reject("invalid_swap", "sequence and reason_code are required")
        route = current_route(self.db, self.driver.id, self.depot)
        if route is None:
            raise _Reject("no_route", t("no_route"))
        from app.core.errors import AppError
        from app.services.planning.service import resequence
        try:
            resequence(self.db, f"driver:{self.driver.name}", route, seq, reason, source="driver")
        except AppError as exc:
            if exc.code == "invalid_sequence":
                return Outcome("conflict", "route_changed", "route changed; refresh and try again")
            raise
        self.db.add(AuditLog(actor=f"driver:{self.driver.id}", action="driver.stop_swap", entity_type="route",
                             entity_id=route.id, data={"reason_code": reason, "note": p.get("note")}))
        return Outcome()


class _Reject(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(code)
        self.code = code
        self.message = message


def process(db: Session, driver: Driver, events: list[DriverEventIn]) -> tuple[list[dict], int | None]:
    proc = Processor(db, driver)
    results = proc.run(events)
    for rid in proc.touched_routes:
        r = db.get(Route, rid)
        if r is not None:
            bus.publish("route.updated", r.depot_id, {"route_id": r.id, "version": r.version, "status": r.status})
    if proc.touched_routes:
        try:
            from app.services.eta.engine import refresh_routes
            refresh_routes(db, list(proc.touched_routes))
        except Exception:
            log.exception("ETA refresh after driver events failed")
    route = current_route(db, driver.id, proc.depot)
    return results, route.version if route else None


def attach_pod(db: Session, driver: Driver, client_pod_id: str, stop_id: str, kind: str, taken_at: datetime,
               lat: float | None, lng: float | None, data: bytes, content_type: str) -> dict:
    from app.services import pod as podsvc
    from app.services.storage import save_bytes
    existing = db.scalar(select(PodRecord).where(PodRecord.client_pod_id == client_pod_id))
    if existing is not None:
        q = existing.quality or {}
        return {"pod_id": existing.id, "client_pod_id": client_pod_id, "duplicate": True,
                "quality": {"ok": q.get("ok", True), "issues": q.get("issues", []),
                            "blur_score": q.get("blur_score", 0.0), "brightness": q.get("brightness", 0.0)}}
    rs = db.get(RouteStop, stop_id)
    if rs is None:
        from app.core.errors import not_found
        raise not_found("route_stop")
    if rs.route.driver_id != driver.id:
        from app.models import RouteVersion
        hist = db.scalars(select(RouteVersion).join(Route, Route.id == RouteVersion.route_id).where(
            Route.driver_id == driver.id)).all()
        if not any(any(x.get("route_stop_id") == rs.id for x in (v.snapshot or [])) for v in hist):
            from app.core.errors import forbidden
            raise forbidden("stop belongs to another driver")
    quality = podsvc.check(db, data, kind, driver.id, (rs.lat, rs.lng),
                           (lat, lng) if lat is not None and lng is not None else None)
    path = save_bytes(data, content_type)
    rec = PodRecord(client_pod_id=client_pod_id, driver_id=driver.id, route_stop_id=rs.id, order_id=rs.order_id,
                    kind=kind, file_path=path, content_type=content_type, size_bytes=len(data),
                    taken_at=ensure_utc(taken_at), lat=lat, lng=lng, quality=quality.as_dict(), dhash=quality.dhash)
    db.add(rec)
    db.flush()
    if not quality.ok:
        ref = rs.order.external_ref if rs.order else rs.id[:8]
        open_alert(db, rs.route.depot_id, "pod_quality", "route_stop", rs.id,
                   t("alert.pod_quality", ref=ref, issues=", ".join(quality.issues)), severity="warning",
                   data={"pod_id": rec.id, "issues": quality.issues, "duplicate_of": quality.duplicate_of})
    db.commit()
    return {"pod_id": rec.id, "client_pod_id": client_pod_id, "duplicate": False,
            "quality": {"ok": quality.ok, "issues": quality.issues, "blur_score": round(quality.blur_score, 1),
                        "brightness": round(quality.brightness, 1)}}
