"""Traffic-aware travel times from the fleet's own GPS traces (LG-FR-34).

Every 15 minutes consecutive on-duty pings are turned into observed segment speeds, compared with the routing
model's expectation for that hour, and aggregated per H3 res-8 cell × hour-of-week (EWMA). Active road-blockage
incidents (driver reports) slow down segments passing near them until they expire. The resulting overlay is
applied to every matrix the routing engine produces.
"""
from __future__ import annotations

import logging
from collections import defaultdict
from datetime import timedelta
from statistics import median

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.timeutil import to_local, utcnow
from app.models import GPSPing, TrafficIncident, TrafficSpeed, Vehicle
from app.services import geo
from app.services.routing_engine import _BASE_SPEED, _CIRCUITY, congestion_factor, profile_for, traffic_overlay

log = logging.getLogger("app.traffic")
MIN_SAMPLES = 5
EWMA_NEW = 0.3


def reload_overlay(db: Session) -> None:
    now = utcnow()
    factors = {(t.h3, t.hour_of_week): t.factor for t in db.scalars(select(TrafficSpeed).where(TrafficSpeed.samples >= MIN_SAMPLES))}
    incidents = [(i.lat, i.lng, float(i.radius_m), float(i.factor))
                 for i in db.scalars(select(TrafficIncident).where(TrafficIncident.expires_at > now))]
    traffic_overlay.load(factors, incidents)


def _expected_seconds(d_m: float, profile: str, when, tzname: str) -> float:
    km = d_m * _CIRCUITY.get(profile, 1.38) / 1000.0
    speed = _BASE_SPEED.get(profile, 26.0) * (1.0 + 0.30 * min(1.0, km / 15.0))
    return km / speed * 3600.0 * congestion_factor(when, profile, tzname)


def refresh_speeds(db: Session, window_min: int = 60, tzname: str = "Asia/Jakarta") -> dict:
    """Aggregate recent pings into cell × hour-of-week factors."""
    since = utcnow() - timedelta(minutes=window_min)
    pings = list(db.scalars(select(GPSPing).where(GPSPing.ts >= since).order_by(GPSPing.driver_id, GPSPing.ts)))
    vtypes = {v.id: v.type for v in db.scalars(select(Vehicle))}
    samples: dict[tuple[str, int], list[float]] = defaultdict(list)
    prev = None
    for p in pings:
        if prev is not None and prev.driver_id == p.driver_id:
            dt = (p.ts - prev.ts).total_seconds()
            d = geo.haversine_m(prev.lat, prev.lng, p.lat, p.lng)
            if 5 <= dt <= 120 and d >= 30 and d / dt <= 33:  # moving, plausible
                profile = profile_for(vtypes.get(p.vehicle_id or "", "motorbike"))
                expected = _expected_seconds(d, profile, prev.ts, tzname)
                if expected > 0:
                    ratio = dt / expected
                    if 0.2 <= ratio <= 6:
                        mid = ((prev.lat + p.lat) / 2, (prev.lng + p.lng) / 2)
                        local = to_local(prev.ts, tzname)
                        samples[(geo.cell(mid[0], mid[1], 8), local.weekday() * 24 + local.hour)].append(ratio)
        prev = p
    updated = 0
    for (cell, how), ratios in samples.items():
        if len(ratios) < 3:
            continue
        obs = max(0.5, min(3.0, median(ratios)))
        row = db.scalar(select(TrafficSpeed).where(TrafficSpeed.h3 == cell, TrafficSpeed.hour_of_week == how))
        if row is None:
            db.add(TrafficSpeed(h3=cell, hour_of_week=how, factor=round(obs, 3), samples=len(ratios)))
        else:
            row.factor = round((1 - EWMA_NEW) * row.factor + EWMA_NEW * obs, 3)
            row.samples += len(ratios)
        updated += 1
    db.execute(delete(TrafficIncident).where(TrafficIncident.expires_at < utcnow() - timedelta(hours=6)))
    db.commit()
    reload_overlay(db)
    return {"cells_updated": updated, "pings": len(pings)}


def slow_cells(db: Session, threshold: float = 1.4) -> list[dict]:
    """Cells currently much slower than usual (useful for explanations and dashboards)."""
    now = to_local(utcnow(), "Asia/Jakarta")
    how = now.weekday() * 24 + now.hour
    out = []
    for t in db.scalars(select(TrafficSpeed).where(TrafficSpeed.hour_of_week == how, TrafficSpeed.factor >= threshold)):
        lat, lng = geo.cell_center(t.h3)
        out.append({"h3": t.h3, "factor": t.factor, "area": geo.area_name(lat, lng)})
    return sorted(out, key=lambda x: -x["factor"])

