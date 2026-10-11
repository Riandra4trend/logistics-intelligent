"""Live ETAs and SLA risk (LG-FR-40/41/43/44, 34).

ETA per stop = routing-engine travel time × ML correction + predicted service time, propagated along the route
with window waits and breaks by Monte Carlo (two-piece log-normal legs). Risk = P(arrival > deadline); the main
reason is attributed from the decomposed expected delay.
"""
from __future__ import annotations

import logging
import threading
import time
import zlib
from datetime import datetime, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import local_midnight_utc, to_local, today_local, utcnow
from app.models import Depot, ETAPrediction, Order, Route, RouteStop, Shift, VehicleState
from app.services import geo
from app.services.alerts import open_alert, resolve_alerts
from app.services.eta import model as eta_model
from app.services.eta.windows import customer_window, shifted_enough
from app.services.planning.builder import break_specs
from app.services.routing_engine import profile_for, routing
from app.services.serializers import route_stop_out
from app.services.weather import current_rain_mm

log = logging.getLogger("app.eta")
N_SAMPLES = 256
Z90 = 1.2816
_last_prediction_write: dict[str, float] = {}
_last_traffic_trigger: dict[str, float] = {}
_lock = threading.Lock()


def _two_piece(rng, q10: np.ndarray, q50: np.ndarray, q90: np.ndarray, n: int) -> np.ndarray:
    z = rng.standard_normal((n, len(q50)))
    lo = np.maximum(q50 - q10, 1e-6) / Z90
    hi = np.maximum(q90 - q50, 1e-6) / Z90
    return q50 + np.where(z < 0, z * lo, z * hi)


def route_predictions(db: Session, route: Route, now: datetime | None = None, rng=None) -> list[dict]:
    """Monte-Carlo ETA distribution for the open stops of one route."""
    now = now or utcnow()
    # deterministic per route: identical inputs give identical windows (no flapping customer messages)
    rng = rng or np.random.default_rng(zlib.crc32(route.id.encode()))
    depot = db.get(Depot, route.depot_id)
    stops = [s for s in sorted(route.stops, key=lambda x: x.sequence)
             if s.status in ("pending", "en_route", "arrived") and s.kind != "break"]
    if not stops:
        return []
    departed = route.status == "in_progress"
    state = db.get(VehicleState, route.vehicle_id)
    fresh = state is not None and state.last_ping_at is not None and state.lat is not None and \
        now - state.last_ping_at <= timedelta(minutes=10)
    offline_min = 0.0
    if departed and state is not None and state.last_ping_at is not None:
        offline_min = max(0.0, (now - state.last_ping_at).total_seconds() / 60 - settings.offline_alert_min)
    done = [s for s in route.stops if s.status in ("completed", "failed")]
    if departed:
        start = (state.lat, state.lng) if fresh else ((done[-1].lat, done[-1].lng) if done else (depot.lat, depot.lng))
        t0 = now
    else:
        start = (depot.lat, depot.lng)
        t0 = max(now, route.start_at or now)
    vtype = route.vehicle.type if route.vehicle else "car"
    profile = profile_for(vtype)
    pts = [start] + [(s.lat, s.lng) for s in stops]
    m = routing.matrix(pts, profile, depart_at=t0, avoid_toll=not (route.vehicle.toll_allowed if route.vehicle else False),
                       tzname=depot.timezone)
    n = len(stops)
    base = np.array([m.durations[i, i + 1] for i in range(n)], dtype=float)
    dist = np.array([m.distances[i, i + 1] for i in range(n)], dtype=float)
    rain = current_rain_mm(db)
    local = to_local(t0, depot.timezone)
    rows = []
    for i, s in enumerate(stops):
        o: Order | None = s.order
        rows.append(eta_model.feature_row(local.hour, local.weekday(), geo.cell(s.lat, s.lng, 7), vtype,
                                          route.driver_id, rain, s.parcel_count, base[i], dist[i],
                                          o.drop_address_type if o else "other"))
    model = eta_model.current()
    q10, q50, q90 = model.travel_quantiles(rows)
    s10, s50, s90 = model.service_quantiles(rows, [s.service_time_s for s in stops])
    if offline_min > 0:  # unknown progress: widen the distribution
        q90 = q90 + min(0.6, offline_min / 60)
    log_ratio = _two_piece(rng, np.asarray(q10), np.asarray(q50), np.asarray(q90), N_SAMPLES)
    travel = base[None, :] * np.exp(log_ratio)
    log_svc = _two_piece(rng, np.log(np.maximum(s10, 20)), np.log(np.maximum(s50, 20)), np.log(np.maximum(s90, 20)),
                         N_SAMPLES)
    service = np.exp(log_svc)
    origin = local_midnight_utc(route.date, depot.timezone)
    shift = db.get(Shift, route.shift_id) if route.shift_id else None
    breaks = break_specs(route.driver, route.date, origin, depot.timezone) if route.driver else []
    if shift is not None and shift.status == "on_break":
        breaks = []  # already on a break; its remaining time is part of the current delay
    now_s = (t0 - origin).total_seconds()
    tcur = np.full(N_SAMPLES, now_s)
    taken = np.zeros((N_SAMPLES, len(breaks)), dtype=bool)
    for k, b in enumerate(breaks):
        if b.start_max < now_s - 3600 or (route.started_at and b.start_max < (route.started_at - origin).total_seconds()):
            taken[:, k] = True  # window passed before the route started
    arrivals = np.zeros((N_SAMPLES, n))
    planned_ref = []
    for i, s in enumerate(stops):
        if i == 0 and s.status == "arrived" and s.actual_arrival is not None:
            arr = np.full(N_SAMPLES, (s.actual_arrival - origin).total_seconds())
            spent = now_s - arr
            arrivals[:, i] = arr
            tcur = np.maximum(now_s, arr + np.maximum(service[:, i] - spent, 30))
            planned_ref.append(s)
            continue
        for k, b in enumerate(breaks):
            due = (~taken[:, k]) & ((tcur >= b.start_min) | (tcur + travel[:, i] > b.start_max))
            tcur = np.where(due, np.maximum(tcur, b.start_min) + b.duration, tcur)
            taken[:, k] |= due
        arr = tcur + travel[:, i]
        tw_start = (s.window_start - origin).total_seconds() if s.window_start else 0
        arr = np.maximum(arr, tw_start)
        arrivals[:, i] = arr
        tcur = arr + service[:, i]
        planned_ref.append(s)
    p10, p50, p90 = np.percentile(arrivals, [10, 50, 90], axis=0)
    out = []
    # reason attribution helpers
    behind = 0.0
    if departed and done:
        last_done = max(done, key=lambda x: x.sequence)
        if last_done.planned_departure and last_done.actual_departure:
            behind = (last_done.actual_departure - last_done.planned_departure).total_seconds() / 60
        elif last_done.planned_arrival and last_done.actual_arrival:
            behind = (last_done.actual_arrival - last_done.planned_arrival).total_seconds() / 60
    traffic_extra = np.cumsum(base * (np.exp(np.asarray(q50)) - 1.0)) / 60
    service_extra = np.cumsum(np.asarray(s50) - np.array([s.service_time_s for s in stops])) / 60
    for i, s in enumerate(stops):
        deadline = (s.deadline - origin).total_seconds() if s.deadline else None
        risk = float(np.mean(arrivals[:, i] > deadline)) if deadline is not None else 0.0
        delay = float(np.mean(np.maximum(0, arrivals[:, i] - deadline)) / 60) if deadline is not None else 0.0
        code, minutes = "tight_window", 0.0
        comps = {"running_late": max(0.0, behind), "traffic": max(0.0, float(traffic_extra[i])),
                 "long_service_time": max(0.0, float(service_extra[i - 1]) if i > 0 else 0.0),
                 "weather": float(traffic_extra[i]) * 0.5 if rain > 2 else 0.0}
        if offline_min > 5:
            code, minutes = "driver_offline", offline_min
        else:
            code, minutes = max(comps.items(), key=lambda kv: kv[1])
            if minutes < 3:
                slack = (deadline - p50[i]) / 60 if deadline is not None else 999
                code = "many_stops_before" if i >= 12 and slack < 20 else "tight_window"
        reason = t(f"risk.{code}", minutes=int(round(minutes)), count=i)
        out.append({"stop": s, "eta": origin + timedelta(seconds=float(p50[i])),
                    "p10": origin + timedelta(seconds=float(p10[i])), "p90": origin + timedelta(seconds=float(p90[i])),
                    "risk": round(risk, 4), "delay_min": round(delay, 1), "reason": reason, "code": code})
    return out


def refresh_routes(db: Session, route_ids: list[str], now: datetime | None = None, notify: bool = True) -> int:
    now = now or utcnow()
    if not route_ids:
        return 0
    routes = list(db.scalars(select(Route).options(selectinload(Route.stops).selectinload(RouteStop.order),
                                                   selectinload(Route.driver), selectinload(Route.vehicle))
                             .where(Route.id.in_(route_ids), Route.status.in_(("published", "in_progress")))))
    updated = 0
    for r in routes:
        try:
            updated += _apply_predictions(db, r, route_predictions(db, r, now), now, notify)
        except Exception:
            log.exception("ETA refresh failed for route %s", r.id)
    db.commit()
    return updated


def _apply_predictions(db: Session, route: Route, preds: list[dict], now: datetime, notify: bool) -> int:
    changed = 0
    thr = settings.at_risk_threshold
    total_delay = 0.0
    for p in preds:
        s: RouteStop = p["stop"]
        old_eta, old_risk = s.eta, s.sla_risk
        s.eta, s.eta_p10, s.eta_p90 = p["eta"], p["p10"], p["p90"]
        s.sla_risk, s.risk_reason, s.risk_code, s.expected_delay_min = p["risk"], p["reason"], p["code"], p["delay_min"]
        total_delay += p["delay_min"]
        moved = old_eta is None or abs((p["eta"] - old_eta).total_seconds()) >= 60
        if moved or old_risk is None or abs((old_risk or 0) - p["risk"]) >= 0.05:
            changed += 1
            bus.publish("stop.updated", route.depot_id, route_stop_out(s, route))
        ref = s.order.external_ref if s.order else s.id[:8]
        if s.kind == "delivery" and p["risk"] >= thr and not (s.deadline and s.deadline < now):
            open_alert(db, route.depot_id, "at_risk", "route_stop", s.id,
                       t("alert.at_risk", ref=ref, risk=int(round(p["risk"] * 100))), p["reason"],
                       severity="critical" if p["risk"] >= 0.8 else "warning",
                       data={"route_id": route.id, "risk": p["risk"], "reason_code": p["code"]})
        elif p["risk"] < max(0.0, thr - 0.1):
            resolve_alerts(db, "at_risk", s.id)
        # store predictions (≤ 1 per stop per 5 min) for ETA accuracy (LG goal: MAE ≤ 10 min @ 60 min ahead)
        key = s.id
        with _lock:
            last = _last_prediction_write.get(key, 0)
            write = time.monotonic() - last >= 300
            if write:
                _last_prediction_write[key] = time.monotonic()
        if write:
            db.add(ETAPrediction(route_stop_id=s.id, route_id=route.id, depot_id=route.depot_id, predicted_at=now,
                                 eta=p["eta"], p10=p["p10"], p90=p["p90"], risk=p["risk"],
                                 horizon_s=int((p["eta"] - now).total_seconds()),
                                 model_version=eta_model.current().version))
        if notify and route.status == "in_progress" and s.kind == "delivery" and s.order is not None:
            _maybe_notify_eta(db, s, p)
    _maybe_traffic_reopt(db, route, preds, total_delay)
    return changed


def _maybe_notify_eta(db: Session, s: RouteStop, p: dict) -> None:
    o: Order = s.order
    if not o.notify_whatsapp or o.eta_notifications >= settings.eta_notify_max_per_order:
        return
    ws, we = customer_window(p["eta"], p["p10"], p["p90"])
    if not o.last_notified_window:
        return  # the first window is sent with the out-for-delivery message
    from app.models import Notification
    recent = db.scalar(select(Notification.id).where(
        Notification.order_id == o.id, Notification.template.in_(("eta_changed", "out_for_delivery")),
        Notification.created_at > utcnow() - timedelta(minutes=20)))
    if recent:
        return  # at most one ETA message per 20 minutes per order
    if shifted_enough(o.last_notified_window, ws, we, settings.eta_notify_shift_min):
        from app.services.notifications import send_order_notification
        send_order_notification(db, o, "eta_changed", window=(ws, we))
        o.eta_notifications += 1


def _maybe_traffic_reopt(db: Session, route: Route, preds: list[dict], total_delay: float) -> None:
    """LG-FR-34: re-sequence when the predicted delay exceeds the threshold (rate-limited per route)."""
    if route.status != "in_progress" or len(preds) < 3 or total_delay < settings.traffic_delay_threshold_min:
        return
    traffic_driven = sum(1 for p in preds if p["code"] in ("traffic", "weather"))
    if traffic_driven == 0:
        return
    with _lock:
        last = _last_traffic_trigger.get(route.id, 0)
        if time.monotonic() - last < 15 * 60:
            return
        _last_traffic_trigger[route.id] = time.monotonic()
    worst = max(preds, key=lambda p: p["delay_min"])
    area = worst["stop"].area_name
    depot_id = route.depot_id
    route_id = route.id

    def work(db2: Session):
        from app.services.reopt import resequence_routes
        depot = db2.get(Depot, depot_id)
        resequence_routes(db2, depot, "traffic_delay", area, [route_id], area=area, min_gain_idr=2000)
    from app.services.reopt import run_async
    run_async(work)


def refresh_all(db: Session) -> int:
    total = 0
    for depot in db.scalars(select(Depot).where(Depot.is_active.is_(True))):
        ids = list(db.scalars(select(Route.id).where(Route.depot_id == depot.id,
                                                     Route.date == today_local(depot.timezone),
                                                     Route.status.in_(("published", "in_progress")))))
        total += refresh_routes(db, ids)
    return total


def public_window(s: RouteStop) -> tuple[datetime, datetime] | None:
    if s.eta is None:
        return None
    return customer_window(s.eta, s.eta_p10, s.eta_p90)
