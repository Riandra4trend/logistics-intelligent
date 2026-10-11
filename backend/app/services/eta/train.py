"""Train the ETA models from completed routes (POST /eta/train)."""
from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.db import session_scope
from app.core.timeutil import to_local, utcnow
from app.models import Depot, Route, RouteStop, WeatherObservation
from app.services import geo, jobs
from app.services.eta import model as eta_model
from app.services.eta.service_time import set_learned_factors
from app.services.routing_engine import profile_for, routing

log = logging.getLogger("app.eta.train")


def collect_legs(db, days: int):
    since = utcnow() - timedelta(days=days)
    travel_rows, ratios, service_rows, services = [], [], [], []
    by_type: dict[str, list[float]] = {}
    rain_obs = list(db.scalars(select(WeatherObservation).where(WeatherObservation.ts >= since)))

    def rain_at(ts):
        best = None
        for o in rain_obs:
            if abs((o.ts - ts).total_seconds()) <= 3600 and (best is None or abs((o.ts - ts).total_seconds()) <
                                                             abs((best.ts - ts).total_seconds())):
                best = o
        return best.rain_mm_h if best else 0.0

    routes = db.scalars(select(Route).options(selectinload(Route.stops).selectinload(RouteStop.order),
                                              selectinload(Route.vehicle))
                        .where(Route.status == "completed", Route.started_at >= since))
    for r in routes:
        depot = db.get(Depot, r.depot_id)
        vtype = r.vehicle.type if r.vehicle else "car"
        prev_pt, prev_dep = (depot.lat, depot.lng), r.started_at
        for s in sorted([x for x in r.stops if x.actual_arrival], key=lambda x: x.actual_arrival):
            if prev_dep is None or s.actual_arrival <= prev_dep:
                prev_pt, prev_dep = (s.lat, s.lng), s.actual_departure or s.actual_arrival
                continue
            actual = (s.actual_arrival - prev_dep).total_seconds()
            m = routing.matrix([prev_pt, (s.lat, s.lng)], profile_for(vtype), depart_at=prev_dep,
                               tzname=depot.timezone, apply_traffic=False)
            base, dist = float(m.durations[0, 1]), float(m.distances[0, 1])
            local = to_local(prev_dep, depot.timezone)
            at = s.order.drop_address_type if s.order else "other"
            row = eta_model.feature_row(local.hour, local.weekday(), geo.cell(s.lat, s.lng, 7), vtype, r.driver_id,
                                        rain_at(prev_dep), s.parcel_count, base, dist, at)
            if base >= 60 and 0.2 <= actual / base <= 8:  # drop GPS glitches / forgotten taps
                travel_rows.append(row)
                ratios.append(actual / base)
            if s.actual_departure and s.actual_departure > s.actual_arrival:
                svc = (s.actual_departure - s.actual_arrival).total_seconds()
                if 20 <= svc <= 3600:
                    service_rows.append(row)
                    services.append(svc)
                    if s.service_time_s:
                        by_type.setdefault(at, []).append(svc / s.service_time_s)
            prev_pt, prev_dep = (s.lat, s.lng), s.actual_departure or s.actual_arrival
    return travel_rows, ratios, service_rows, services, by_type


@jobs.handler("eta_train")
def eta_train_job(job, progress) -> dict:
    days = int(job.params.get("days", 60))
    with session_scope() as db:
        tr, ty, sr, sy, by_type = collect_legs(db, days)
    progress(0.4, f"{len(ty)} legs")
    model = eta_model.train(tr, ty, sr, sy, "history")
    eta_model.set_current(model)
    factors = {k: sorted(v)[len(v) // 2] for k, v in by_type.items() if len(v) >= 30}
    if factors:
        set_learned_factors(factors)
    return model.info()
