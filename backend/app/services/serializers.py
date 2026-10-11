"""Model → contract JSON (docs/API.md). Keys and shapes must match the TypeScript interfaces exactly."""
from __future__ import annotations

import re
from datetime import timedelta
from typing import Any

from app.core.config import settings
from app.core.i18n import get_locale, t
from app.core.timeutil import iso, utcnow
from app.models import (
    Alert,
    Depot,
    Driver,
    Job,
    Notification,
    Order,
    Plan,
    PodRecord,
    ReoptEvent,
    RestrictionZone,
    Route,
    RouteStop,
    ServiceType,
    Shift,
    User,
    Vehicle,
    VehicleState,
)


def latlng(lat, lng) -> dict | None:
    if lat is None or lng is None:
        return None
    return {"lat": round(float(lat), 6), "lng": round(float(lng), 6)}


def mask_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    digits = re.sub(r"\D", "", phone)
    if digits.startswith("62"):
        digits = digits[2:]
    elif digits.startswith("0"):
        digits = digits[1:]
    if len(digits) < 7:
        return "+62 ****"
    return f"+62 {digits[:3]}-****-{digits[-4:]}"


def plate_parity(plate: str) -> str | None:
    digits = re.findall(r"\d", plate or "")
    if not digits:
        return None
    return "odd" if int(digits[-1]) % 2 == 1 else "even"


# ------------------------------------------------------------------ master data

def user_out(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "depot_ids": list(u.depot_ids or []),
            "driver_id": u.driver_id, "locale": u.locale, "is_active": u.is_active, "created_at": iso(u.created_at)}


def depot_out(d: Depot) -> dict:
    return {"id": d.id, "code": d.code, "name": d.name, "kind": d.kind, "address": d.address,
            "location": latlng(d.lat, d.lng), "timezone": d.timezone, "opening_hours": d.opening_hours or {},
            "loading_docks": d.loading_docks, "dock_minutes_per_vehicle": d.dock_minutes_per_vehicle,
            "waves": d.waves or [], "is_active": d.is_active, "created_at": iso(d.created_at),
            "updated_at": iso(d.updated_at)}


def vehicle_out(v: Vehicle) -> dict:
    return {"id": v.id, "depot_id": v.depot_id, "plate_number": v.plate_number,
            "plate_parity": plate_parity(v.plate_number), "type": v.type, "capacity_kg": v.capacity_kg,
            "capacity_m3": v.capacity_m3, "capacity_parcels": v.capacity_parcels, "cost_per_km": v.cost_per_km,
            "cost_per_hour": v.cost_per_hour, "fixed_cost": v.fixed_cost, "toll_allowed": v.toll_allowed,
            "compartments": v.compartments or [], "status": v.status, "gps_device_id": v.gps_device_id,
            "home_site_id": v.home_site_id, "created_at": iso(v.created_at), "updated_at": iso(v.updated_at)}


def driver_out(d: Driver) -> dict:
    return {"id": d.id, "depot_id": d.depot_id, "user_id": d.user.id if d.user else None, "name": d.name,
            "phone": d.phone, "employee_code": d.employee_code, "skills": d.skills or [],
            "eligible_vehicle_types": d.eligible_vehicle_types or [], "max_working_hours": d.max_working_hours,
            "break_rules": d.break_rules or [], "home_area": latlng(d.home_lat, d.home_lng),
            "default_vehicle_id": d.default_vehicle_id, "status": d.status, "created_at": iso(d.created_at),
            "updated_at": iso(d.updated_at)}


def shift_out(s: Shift) -> dict:
    return {"id": s.id, "driver_id": s.driver_id, "driver_name": s.driver.name if s.driver else "",
            "vehicle_id": s.vehicle_id, "vehicle_plate": s.vehicle.plate_number if s.vehicle else None,
            "depot_id": s.depot_id, "date": s.date.isoformat(), "start_at": iso(s.start_at), "end_at": iso(s.end_at),
            "status": s.status, "actual_start_at": iso(s.actual_start_at), "actual_end_at": iso(s.actual_end_at)}


def service_type_out(st: ServiceType) -> dict:
    loc = get_locale()
    return {"code": st.code, "name": st.name_en if loc == "en" else st.name_id, "name_id": st.name_id,
            "name_en": st.name_en, "cutoff_time": st.cutoff_time, "deadline_rule": st.deadline_rule,
            "lateness_penalty_per_min": st.lateness_penalty_per_min, "unserved_penalty": st.unserved_penalty,
            "hard_deadline": st.hard_deadline, "required_skills": st.required_skills or [],
            "allowed_vehicle_types": st.allowed_vehicle_types or [], "dynamic_insertion": st.dynamic_insertion,
            "priority": st.priority, "color": st.color, "is_active": st.is_active, "version": st.version,
            "updated_at": iso(st.updated_at), "updated_by": st.updated_by}


def zone_out(z: RestrictionZone) -> dict:
    return {"id": z.id, "name": z.name, "kind": z.kind, "polygon": z.polygon, "vehicle_types": z.vehicle_types or [],
            "schedule": z.schedule or [], "is_active": z.is_active, "notes": z.notes}


# ------------------------------------------------------------------ orders

def tracking_url(o: Order) -> str:
    from app.services.tracking_links import make_token
    return f"{settings.public_base_url.rstrip('/')}/track/{make_token(o)}"


def eta_info(stop: RouteStop | None) -> dict | None:
    if stop is None or stop.eta is None:
        return None
    from app.services.eta.windows import customer_window
    ws, we = customer_window(stop.eta, stop.eta_p10, stop.eta_p90)
    return {"eta": iso(stop.eta), "p10": iso(stop.eta_p10 or stop.eta), "p90": iso(stop.eta_p90 or stop.eta),
            "window_start": iso(ws), "window_end": iso(we), "updated_at": iso(stop.updated_at)}


def _location(o: Order, prefix: str) -> dict:
    g = lambda k: getattr(o, f"{prefix}_{k}")
    out = {"address": g("address") or "", "location": latlng(g("lat"), g("lng")),
           "location_source": g("location_source"), "geocode_confidence": round(g("geocode_confidence") or 0, 3),
           "address_type": g("address_type") or "other", "area_name": g("area_name"),
           "contact_name": g("contact_name"), "contact_phone": g("contact_phone"),
           "window_start": None, "window_end": None}
    if prefix == "pickup":
        out["window_start"], out["window_end"] = iso(o.pickup_window_start), iso(o.pickup_window_end)
    else:
        out["window_start"], out["window_end"] = iso(o.window_start), iso(o.window_end)
    return out


def order_out(o: Order, stop: RouteStop | None = None, driver_name: str | None = None) -> dict:
    return {
        "id": o.id, "external_ref": o.external_ref, "source": o.source, "depot_id": o.depot_id,
        "service_type": o.service_type, "status": o.status, "customer_name": o.customer_name,
        "customer_phone": o.customer_phone,
        "pickup": _location(o, "pickup") if o.pickup_address else None,
        "dropoff": _location(o, "drop"),
        "window_start": iso(o.window_start), "window_end": iso(o.window_end), "deadline": iso(o.deadline),
        "weight_kg": o.weight_kg, "volume_m3": o.volume_m3, "parcel_count": o.parcel_count,
        "cod_amount": o.cod_amount, "handling_notes": o.handling_notes, "items": o.items or [],
        "required_skills": o.required_skills or [], "wave_id": o.wave_id,
        "route_id": stop.route_id if stop else None, "route_stop_id": stop.id if stop else None,
        "driver_name": driver_name, "eta": eta_info(stop) if stop and stop.status not in ("completed", "failed") else None,
        "sla_risk": stop.sla_risk if stop else None, "risk_reason": stop.risk_reason if stop else None,
        "attempts": o.attempts, "tracking_code": o.tracking_code, "tracking_url": tracking_url(o),
        "created_at": iso(o.order_created_at), "updated_at": iso(o.updated_at),
    }


def notification_out(n: Notification) -> dict:
    return {"id": n.id, "order_id": n.order_id, "channel": n.channel, "template": n.template, "status": n.status,
            "to_masked": mask_phone(n.to_phone) or "", "body": n.body, "error": n.error,
            "created_at": iso(n.created_at), "sent_at": iso(n.sent_at)}


def pod_out(p: PodRecord) -> dict:
    from app.services.storage import signed_url
    q = p.quality or {}
    return {"id": p.id, "kind": p.kind, "url": signed_url(p.file_path), "taken_at": iso(p.taken_at),
            "location": latlng(p.lat, p.lng),
            "quality": {"ok": bool(q.get("ok", True)), "issues": q.get("issues", []),
                        "blur_score": q.get("blur_score", 0.0), "brightness": q.get("brightness", 0.0),
                        "duplicate_of": q.get("duplicate_of")}}


# ------------------------------------------------------------------ routes

ROUTE_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#be185d", "#4d7c0f",
                "#7c2d12", "#1e40af", "#b45309", "#0f766e", "#6d28d9", "#c2410c", "#15803d", "#a21caf",
                "#0369a1", "#854d0e", "#334155", "#e11d48"]


def is_frozen(stop: RouteStop, route: Route, next_stop_id: str | None) -> bool:
    if route.status not in ("published", "in_progress"):
        return False
    if stop.status in ("en_route", "arrived"):
        return True
    if route.status == "in_progress" and stop.id == next_stop_id and stop.eta is not None:
        return stop.eta - utcnow() <= timedelta(minutes=settings.freeze_next_stop_min)
    return False


def next_stop(route: Route) -> RouteStop | None:
    for s in sorted(route.stops, key=lambda x: x.sequence):
        if s.status in ("pending", "en_route", "arrived") and s.kind != "break":
            return s
    return None


def route_stop_out(s: RouteStop, route: Route | None = None, next_id: str | None = None) -> dict:
    o = s.order
    route = route or s.route
    return {
        "id": s.id, "route_id": s.route_id, "order_id": s.order_id, "order_ref": o.external_ref if o else None,
        "kind": s.kind, "sequence": s.sequence, "status": s.status, "location": latlng(s.lat, s.lng),
        "address": s.address, "area_name": s.area_name, "customer_name": o.customer_name if o else None,
        "service_type": o.service_type if o else None, "window_start": iso(s.window_start),
        "window_end": iso(s.window_end), "deadline": iso(s.deadline), "planned_arrival": iso(s.planned_arrival),
        "planned_departure": iso(s.planned_departure), "eta": iso(s.eta), "eta_p10": iso(s.eta_p10),
        "eta_p90": iso(s.eta_p90), "sla_risk": None if s.sla_risk is None else round(s.sla_risk, 3),
        "risk_reason": s.risk_reason, "service_time_s": s.service_time_s, "weight_kg": s.weight_kg,
        "volume_m3": s.volume_m3, "parcel_count": s.parcel_count, "cod_amount": s.cod_amount, "locked": s.locked,
        "frozen": is_frozen(s, route, next_id) if route is not None else False,
        "actual_arrival": iso(s.actual_arrival), "actual_departure": iso(s.actual_departure),
        "failure_reason": s.failure_reason,
    }


def route_stats(r: Route) -> dict:
    stops = [s for s in r.stops if s.kind in ("delivery", "pickup")]
    late = 0
    for s in stops:
        if s.deadline is None:
            continue
        if (s.status == "completed" and s.actual_arrival and s.actual_arrival > s.deadline) or (s.status in ("pending", "en_route", "arrived") and (s.eta or s.planned_arrival) and \
                (s.eta or s.planned_arrival) > s.deadline):
            late += 1
    return {"stops": len(stops), "completed": sum(1 for s in stops if s.status == "completed"),
            "failed": sum(1 for s in stops if s.status == "failed"), "late": late,
            "at_risk": sum(1 for s in stops if s.status in ("pending", "en_route", "arrived")
                           and (s.sla_risk or 0) >= settings.at_risk_threshold)}


def route_out(r: Route, include_stops: bool = True) -> dict:
    nxt = next_stop(r)
    load = r.load or {}
    return {
        "id": r.id, "plan_id": r.plan_id, "depot_id": r.depot_id, "date": r.date.isoformat(), "wave_id": r.wave_id,
        "driver_id": r.driver_id, "driver_name": r.driver.name if r.driver else "", "vehicle_id": r.vehicle_id,
        "vehicle_plate": r.vehicle.plate_number if r.vehicle else "", "vehicle_type": r.vehicle.type if r.vehicle else "car",
        "version": r.version, "status": r.status, "locked": r.locked, "start_at": iso(r.start_at),
        "end_at": iso(r.end_at), "planned_distance_m": r.planned_distance_m, "planned_duration_s": r.planned_duration_s,
        "planned_cost": r.planned_cost,
        "load": {"weight_kg": load.get("weight_kg", 0.0), "volume_m3": load.get("volume_m3", 0.0),
                 "parcels": load.get("parcels", 0), "utilization": load.get("utilization", 0.0)},
        "stats": route_stats(r), "color": r.color, "geometry": r.geometry,
        "stops": [route_stop_out(s, r, nxt.id if nxt else None) for s in sorted(r.stops, key=lambda x: x.sequence)]
        if include_stops else [],
    }


def plan_out(p: Plan, include_stops: bool = True) -> dict:
    routes = [route_out(r, include_stops) for r in p.routes if r.status != "cancelled"]
    return {"id": p.id, "depot_id": p.depot_id, "date": p.date.isoformat(), "wave_id": p.wave_id, "source": p.source,
            "status": p.status, "job_id": p.job_id, "progress": round(p.progress or 0, 3), "params": p.params or {},
            "metrics": p.metrics, "routes": routes, "unassigned": p.unassigned or [], "warnings": p.warnings or [],
            "error": p.error, "created_at": iso(p.created_at), "created_by": p.created_by,
            "published_at": iso(p.published_at)}


def reopt_out(e: ReoptEvent) -> dict:
    return {"id": e.id, "depot_id": e.depot_id, "trigger": e.trigger, "trigger_ref": e.trigger_ref,
            "status": e.status, "touched_stops": e.touched_stops, "requires_approval": e.requires_approval,
            "changes": e.changes or [], "unassigned_order_ids": e.unassigned_order_ids or [],
            "cost_before": e.cost_before, "cost_after": e.cost_after, "distance_before_m": e.distance_before_m,
            "distance_after_m": e.distance_after_m, "late_before": e.late_before, "late_after": e.late_after,
            "explanation": e.explanation, "explanation_source": e.explanation_source, "compute_ms": e.compute_ms,
            "created_at": iso(e.created_at), "expires_at": iso(e.expires_at), "decided_at": iso(e.decided_at),
            "decided_by": e.decided_by, "decision_note": e.decision_note}


def alert_out(a: Alert) -> dict:
    return {"id": a.id, "depot_id": a.depot_id, "site_id": a.site_id, "type": a.type, "severity": a.severity,
            "status": a.status, "entity_type": a.entity_type, "entity_id": a.entity_id, "title": a.title,
            "message": a.message,
            "data": a.data or {}, "created_at": iso(a.created_at), "updated_at": iso(a.updated_at),
            "acknowledged_by": a.acknowledged_by, "resolved_at": iso(a.resolved_at)}


def job_out(j: Job) -> dict:
    return {"id": j.id, "kind": j.kind, "status": j.status, "progress": round(j.progress or 0, 3),
            "message": j.message, "result": j.result, "error": j.error, "created_at": iso(j.created_at),
            "started_at": iso(j.started_at), "finished_at": iso(j.finished_at)}


DONE_STOP_STATUSES = ("completed", "failed", "cancelled", "skipped")
_UNSET: Any = object()


def vehicle_live_out(v: Vehicle, st: VehicleState | None, route: Route | None, driver: Driver | None,
                     nxt: Any = _UNSET, counts: tuple[int, int] | None = None) -> dict:
    """`nxt` (next stop) and `counts` (done, total) may be passed precomputed, as the GPS hot path does, to avoid
    loading every stop of the route."""
    if counts is None:
        stops = [s for s in (route.stops if route else []) if s.kind in ("delivery", "pickup")]
        counts = (sum(1 for s in stops if s.status in DONE_STOP_STATUSES), len(stops))
    if nxt is _UNSET:
        nxt = next_stop(route) if route else None
    status = st.status if st else "off_duty"
    return {
        "vehicle_id": v.id, "plate_number": v.plate_number, "vehicle_type": v.type,
        "driver_id": driver.id if driver else None, "driver_name": driver.name if driver else None,
        "route_id": route.id if route else None, "route_color": route.color if route else None, "status": status,
        "location": latlng(st.lat, st.lng) if st else None, "heading": st.heading if st else None,
        "speed_kmh": round(st.speed_mps * 3.6, 1) if st and st.speed_mps is not None else None,
        "battery_pct": st.battery_pct if st else None, "last_ping_at": iso(st.last_ping_at) if st else None,
        "next_stop_id": nxt.id if nxt else None, "next_stop_eta": iso(nxt.eta) if nxt else None,
        "stops_done": counts[0], "stops_total": counts[1], "load_utilization": (route.load or {}).get("utilization", 0.0) if route else 0.0,
    }


def localized_reason(code: str) -> str:
    return t(f"unassigned.{code}")


def compact(d: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}
