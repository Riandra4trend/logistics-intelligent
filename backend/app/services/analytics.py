"""Performance analytics (LG-FR-70..73): metrics, driver views, plan-vs-actual replay, ETA accuracy, what-if."""
from __future__ import annotations

import hashlib
import logging
import statistics
import threading
from collections import Counter, defaultdict
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.timeutil import iso, local_midnight_utc, to_local
from app.models import (
    DeliveryEvent,
    Depot,
    ETAPrediction,
    GPSPing,
    Order,
    Route,
    RouteStop,
    RouteVersion,
    Shift,
)
from app.services import geo
from app.services.serializers import route_out

log = logging.getLogger("app.analytics")
_km_cache: dict[tuple[str, int], float] = {}
_km_lock = threading.Lock()


def actual_km(db: Session, route_id: str) -> float | None:
    """GPS-measured distance with jitter filtering (segments ≥ 15 m, ≤ 144 km/h)."""
    pings = list(db.execute(select(GPSPing.id, GPSPing.ts, GPSPing.lat, GPSPing.lng).where(GPSPing.route_id == route_id)
                            .order_by(GPSPing.ts)))
    if len(pings) < 2:
        return None
    key = (route_id, pings[-1][0])
    with _km_lock:
        if key in _km_cache:
            return _km_cache[key]
    total = 0.0
    prev = pings[0]
    for p in pings[1:]:
        d = geo.haversine_m(prev[2], prev[3], p[2], p[3])
        dt = (p[1] - prev[1]).total_seconds()
        if d < 15:
            continue  # standing still / GPS noise: keep the anchor
        if dt > 0 and d / dt <= 40:
            total += d
        prev = p
    km = round(total / 1000, 3)
    with _km_lock:
        _km_cache[key] = km
    return km


def _routes(db: Session, depot_id: str, d0: date, d1: date) -> list[Route]:
    return list(db.scalars(select(Route).options(selectinload(Route.stops), selectinload(Route.driver),
                                                 selectinload(Route.vehicle))
                           .where(Route.depot_id == depot_id, Route.date >= d0, Route.date <= d1,
                                  Route.status.in_(("published", "in_progress", "completed")))))


def _planned_km(db: Session, r: Route) -> float:
    v = db.scalar(select(RouteVersion).where(RouteVersion.route_id == r.id,
                                             RouteVersion.version == (r.first_published_version or 1)))
    return round((v.planned_distance_m if v else r.planned_distance_m) / 1000, 3)


def summary(db: Session, depot: Depot, d0: date, d1: date) -> dict:
    orders = list(db.scalars(select(Order).where(Order.depot_id == depot.id, Order.plan_date >= d0, Order.plan_date <= d1)))
    delivered = [o for o in orders if o.status == "delivered" and o.delivered_at]
    late = [o for o in delivered if o.delivered_at > o.deadline]
    routes = _routes(db, depot.id, d0, d1)
    failed_stops = [s for r in routes for s in r.stops if s.status == "failed"]
    reasons = Counter(s.failure_reason or "other" for s in failed_stops)
    total_km = planned_km = 0.0
    cost = 0.0
    eff_planned = eff_actual = 0.0
    busy_h = 0.0
    for r in routes:
        pk = _planned_km(db, r)
        ak = actual_km(db, r.id)
        planned_km += pk
        km = ak if ak is not None else (pk if r.status == "completed" else 0.0)
        total_km += km
        if ak:
            eff_planned += pk
            eff_actual += ak
        hours = ((r.completed_at - r.started_at).total_seconds() / 3600) if (r.started_at and r.completed_at) \
            else r.planned_duration_s / 3600 if r.status == "completed" else 0.0
        busy_h += hours
        if r.vehicle:
            cost += km * r.vehicle.cost_per_km + hours * r.vehicle.cost_per_hour
    shifts = list(db.scalars(select(Shift).where(Shift.depot_id == depot.id, Shift.date >= d0, Shift.date <= d1,
                                                 Shift.actual_start_at.is_not(None))))
    shift_h = sum(((s.actual_end_at or s.end_at) - s.actual_start_at).total_seconds() / 3600 for s in shifts)
    series_map: dict[date, dict] = defaultdict(lambda: {"delivered": 0, "failed": 0, "late": 0, "km": 0.0, "cost": 0.0})
    for o in delivered:
        series_map[o.plan_date]["delivered"] += 1
        if o.delivered_at > o.deadline:
            series_map[o.plan_date]["late"] += 1
    for s in failed_stops:
        series_map[s.route.date]["failed"] += 1
    for r in routes:
        km = actual_km(db, r.id) or (_planned_km(db, r) if r.status == "completed" else 0.0)
        series_map[r.date]["km"] += km
        if r.vehicle:
            hours = r.planned_duration_s / 3600
            series_map[r.date]["cost"] += km * r.vehicle.cost_per_km + hours * r.vehicle.cost_per_hour
    series = []
    day = d0
    while day <= d1:
        v = series_map.get(day, {"delivered": 0, "failed": 0, "late": 0, "km": 0.0, "cost": 0.0})
        series.append({"date": day.isoformat(), "delivered": v["delivered"], "failed": v["failed"], "late": v["late"],
                       "on_time_rate": round(1 - v["late"] / v["delivered"], 4) if v["delivered"] else None,
                       "km": round(v["km"], 1), "cost": int(v["cost"])})
        day += timedelta(days=1)
    lead = [(o.delivered_at - o.order_created_at).total_seconds() / 60 for o in delivered]
    route_start = {s.order_id: s.route.started_at for r in routes for s in r.stops if s.order_id and r.started_at}
    lead_dispatch = [(o.delivered_at - route_start[o.id]).total_seconds() / 60 for o in delivered if o.id in route_start]
    n_del = len(delivered)
    return {
        "depot_id": depot.id, "from": d0.isoformat(), "to": d1.isoformat(), "orders": len(orders),
        "delivered": n_del, "failed": len(failed_stops), "cancelled": sum(1 for o in orders if o.status == "cancelled"),
        "late": len(late), "on_time_rate": round(1 - len(late) / n_del, 4) if n_del else None,
        "avg_delivery_time_min": round(statistics.mean(lead), 1) if lead else None,
        "avg_lead_time_from_dispatch_min": round(statistics.mean(lead_dispatch), 1) if lead_dispatch else None,
        "total_distance_km": round(total_km, 1), "planned_distance_km": round(planned_km, 1),
        "route_efficiency": round(eff_planned / eff_actual, 3) if eff_actual else None,
        "deliveries_per_driver_shift": round(n_del / len(shifts), 2) if shifts else None,
        "driver_utilization": round(min(1.0, busy_h / shift_h), 3) if shift_h else None,
        "total_cost": int(cost), "cost_per_delivery": round(cost / n_del) if n_del else None,
        "km_per_delivery": round(total_km / n_del, 3) if n_del else None,
        "failure_reasons": [{"reason": k, "count": v} for k, v in reasons.most_common()],
        "series": series,
    }


def _alias(driver_id: str, mapping: dict[str, str]) -> str:
    if driver_id not in mapping:
        mapping[driver_id] = f"Driver {len(mapping) + 1}"
    return mapping[driver_id]


def drivers(db: Session, depot: Depot, d0: date, d1: date, individual: bool) -> list[dict]:
    routes = _routes(db, depot.id, d0, d1)
    by: dict[str, dict] = {}
    for r in routes:
        m = by.setdefault(r.driver_id, {"driver_id": r.driver_id, "driver_name": r.driver.name if r.driver else "",
                                        "shifts": set(), "deliveries": 0, "failed": 0, "late": 0, "km": 0.0,
                                        "stops": 0, "busy_h": 0.0})
        m["shifts"].add(r.date)
        for s in r.stops:
            if s.kind != "delivery":
                continue
            m["stops"] += 1
            if s.status == "completed":
                m["deliveries"] += 1
                if s.deadline and s.actual_arrival and s.actual_arrival > s.deadline:
                    m["late"] += 1
            elif s.status == "failed":
                m["failed"] += 1
        m["km"] += actual_km(db, r.id) or 0.0
        if r.started_at and r.completed_at:
            m["busy_h"] += (r.completed_at - r.started_at).total_seconds() / 3600
    shifts = defaultdict(float)
    for s in db.scalars(select(Shift).where(Shift.depot_id == depot.id, Shift.date >= d0, Shift.date <= d1,
                                            Shift.actual_start_at.is_not(None))):
        shifts[s.driver_id] += ((s.actual_end_at or s.end_at) - s.actual_start_at).total_seconds() / 3600
    out = []
    aliases: dict[str, str] = {}
    for did, m in sorted(by.items(), key=lambda kv: hashlib.sha1(kv[0].encode()).hexdigest()):
        n_shifts = len(m["shifts"])
        out.append({
            "driver_id": did if individual else None,
            "driver_name": m["driver_name"] if individual else _alias(did, aliases),
            "shifts": n_shifts, "deliveries": m["deliveries"], "failed": m["failed"], "late": m["late"],
            "on_time_rate": round(1 - m["late"] / m["deliveries"], 4) if m["deliveries"] else None,
            "km": round(m["km"], 1), "avg_stops_per_shift": round(m["stops"] / n_shifts, 1) if n_shifts else 0.0,
            "utilization": round(min(1.0, m["busy_h"] / shifts[did]), 3) if shifts.get(did) else None,
        })
    return sorted(out, key=lambda x: -x["deliveries"])


def routes_metrics(db: Session, depot: Depot, d0: date, d1: date) -> list[dict]:
    out = []
    for r in sorted(_routes(db, depot.id, d0, d1), key=lambda r: (r.date, r.start_at or r.created_at)):
        dels = [s for s in r.stops if s.kind == "delivery"]
        ak = actual_km(db, r.id)
        pk = _planned_km(db, r)
        actual_min = ((r.completed_at - r.started_at).total_seconds() / 60) if r.started_at and r.completed_at else None
        out.append({"route_id": r.id, "date": r.date.isoformat(), "driver_name": r.driver.name if r.driver else "",
                    "vehicle_plate": r.vehicle.plate_number if r.vehicle else "", "planned_km": pk, "actual_km": ak,
                    "efficiency": round(pk / ak, 3) if ak else None, "stops": len(dels),
                    "delivered": sum(1 for s in dels if s.status == "completed"),
                    "failed": sum(1 for s in dels if s.status == "failed"),
                    "late": sum(1 for s in dels if s.deadline and s.actual_arrival and s.actual_arrival > s.deadline),
                    "planned_duration_min": round(r.planned_duration_s / 60, 1),
                    "actual_duration_min": round(actual_min, 1) if actual_min is not None else None})
    return out


def _lis_len(values: list[int]) -> int:
    import bisect
    tails: list[int] = []
    for v in values:
        i = bisect.bisect_left(tails, v)
        if i == len(tails):
            tails.append(v)
        else:
            tails[i] = v
    return len(tails)


def replay(db: Session, route: Route) -> dict:
    """Plan-vs-actual (LG-FR-71): first published version vs GPS trace and events."""
    planned_v = route.first_published_version or 1
    v = db.scalar(select(RouteVersion).where(RouteVersion.route_id == route.id, RouteVersion.version == planned_v))
    data = route_out(route)
    if v is not None:
        snap = {x["route_stop_id"]: x for x in (v.snapshot or [])}
        if v.geometry:
            data["geometry"] = v.geometry
    else:
        snap = {}
    pings = [{"ts": iso(p.ts), "lat": p.lat, "lng": p.lng,
              "speed_kmh": round(p.speed_mps * 3.6, 1) if p.speed_mps is not None else None}
             for p in db.scalars(select(GPSPing).where(GPSPing.route_id == route.id).order_by(GPSPing.ts))]
    events = [{"ts": iso(e.occurred_at), "type": e.type, "stop_id": e.route_stop_id,
               "location": {"lat": e.lat, "lng": e.lng} if e.lat is not None else None}
              for e in db.scalars(select(DeliveryEvent).where(DeliveryEvent.route_id == route.id,
                                                              DeliveryEvent.status != "rejected")
                                  .order_by(DeliveryEvent.occurred_at))]
    stops = sorted(route.stops, key=lambda s: s.sequence)
    actual_order = sorted([s for s in stops if s.actual_arrival], key=lambda s: s.actual_arrival)
    actual_seq = {s.id: i + 1 for i, s in enumerate(actual_order)}
    rows = []
    for s in stops:
        sp = snap.get(s.id, {})
        planned_arr = sp.get("planned_arrival") or iso(s.planned_arrival)
        delay = None
        if planned_arr and s.actual_arrival:
            from datetime import datetime
            pa = datetime.fromisoformat(planned_arr.replace("Z", "+00:00"))
            delay = round((s.actual_arrival - pa).total_seconds() / 60, 1)
        rows.append({"route_stop_id": s.id, "sequence_planned": sp.get("sequence", s.sequence),
                     "sequence_actual": actual_seq.get(s.id), "planned_arrival": planned_arr,
                     "actual_arrival": iso(s.actual_arrival), "delay_min": delay, "status": s.status})
    planned_positions = [r["sequence_planned"] for r in sorted(rows, key=lambda r: r["sequence_actual"] or 10**6)
                         if r["sequence_actual"]]
    adherence = round(_lis_len(planned_positions) / len(planned_positions), 3) if planned_positions else None
    dels = [s for s in stops if s.kind == "delivery" and s.status == "completed"]
    on_time = round(sum(1 for s in dels if not (s.deadline and s.actual_arrival and s.actual_arrival > s.deadline))
                    / len(dels), 4) if dels else None
    ak = actual_km(db, route.id)
    actual_min = ((route.completed_at - route.started_at).total_seconds() / 60) \
        if route.started_at and route.completed_at else None
    return {"route": data, "planned_version": planned_v,
            "actual": {"pings": pings, "events": events, "stops": rows},
            "summary": {"planned_km": _planned_km(db, route), "actual_km": ak,
                        "planned_duration_min": round(route.planned_duration_s / 60, 1),
                        "actual_duration_min": round(actual_min, 1) if actual_min is not None else None,
                        "on_time_rate": on_time, "sequence_adherence": adherence}}


def eta_accuracy(db: Session, depot: Depot, d0: date, d1: date) -> dict:
    """MAE of ETAs issued ~60 minutes ahead (PRD goal ≤ 10 min)."""
    start = local_midnight_utc(d0, depot.timezone)
    end = local_midnight_utc(d1 + timedelta(days=1), depot.timezone)
    rows = db.execute(select(ETAPrediction, RouteStop.actual_arrival).join(RouteStop, RouteStop.id == ETAPrediction.route_stop_id)
                      .where(ETAPrediction.depot_id == depot.id, ETAPrediction.predicted_at >= start,
                             ETAPrediction.predicted_at < end, ETAPrediction.horizon_s.between(50 * 60, 70 * 60),
                             RouteStop.actual_arrival.is_not(None))).all()
    errs, by_hour = [], defaultdict(list)
    seen = set()
    for pred, actual in rows:
        if pred.route_stop_id in seen:
            continue  # one prediction per stop at the 60-min horizon
        seen.add(pred.route_stop_id)
        e = abs((actual - pred.eta).total_seconds()) / 60
        errs.append(e)
        by_hour[to_local(pred.predicted_at, depot.timezone).hour].append(e)
    return {"mae_min_60": round(statistics.mean(errs), 2) if errs else None, "samples": len(errs),
            "within_10_min_pct": round(sum(1 for e in errs if e <= 10) / len(errs), 4) if errs else None,
            "by_hour": [{"hour": h, "mae_min": round(statistics.mean(v), 2), "samples": len(v)}
                        for h, v in sorted(by_hour.items())]}


def weekly_report(db: Session, depot: Depot, week_start: date, locale: str) -> dict:
    from app.core.timeutil import utcnow
    from app.services.explain import weekly_report as narrate
    ws = week_start - timedelta(days=week_start.weekday())
    m = summary(db, depot, ws, ws + timedelta(days=6))
    prev = summary(db, depot, ws - timedelta(days=7), ws - timedelta(days=1))
    narrative, highlights, source = narrate(m, prev if prev["orders"] else None, locale)
    return {"depot_id": depot.id, "week_start": ws.isoformat(), "narrative": narrative, "source": source,
            "highlights": highlights, "metrics": m, "previous": prev if prev["orders"] else None,
            "generated_at": iso(utcnow())}
