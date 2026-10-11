"""Rain feature for ETAs: BMKG open-data forecast (optional) or manual conditions."""
from __future__ import annotations

import logging
from datetime import timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.timeutil import utcnow
from app.models import QcConditions, WeatherObservation

log = logging.getLogger("app.weather")


def current_rain_mm(db: Session) -> float:
    cond = db.get(QcConditions, "global")
    if cond is not None and cond.raining:
        return max(cond.rain_mm_h or 0.0, 2.5)
    obs = db.scalar(select(WeatherObservation).where(WeatherObservation.ts >= utcnow() - timedelta(minutes=90))
                    .order_by(WeatherObservation.ts.desc()))
    return float(obs.rain_mm_h) if obs else 0.0


def poll_bmkg(db: Session) -> float | None:
    """BMKG public forecast API (api.bmkg.go.id/publik/prakiraan-cuaca?adm4=...). Stores the nearest-hour precipitation."""
    if settings.weather_provider != "bmkg" or not settings.bmkg_url:
        return None
    try:
        r = httpx.get(settings.bmkg_url, timeout=10)
        r.raise_for_status()
        body = r.json()
        entries = []
        for block in body.get("data", []):
            for day in block.get("cuaca", []):
                entries.extend(day if isinstance(day, list) else [day])
        now = utcnow()
        best, best_dt = None, None
        from datetime import datetime
        for e in entries:
            try:
                ts = datetime.fromisoformat(str(e.get("utc_datetime", "")).replace(" ", "T") + "+00:00")
            except ValueError:
                continue
            dt = abs((ts - now).total_seconds())
            if best_dt is None or dt < best_dt:
                best, best_dt = e, dt
        if best is None:
            return None
        rain = float(best.get("tp") or 0.0)
        db.add(WeatherObservation(ts=now, rain_mm_h=rain, description=str(best.get("weather_desc") or "")[:120],
                                  source="bmkg"))
        db.commit()
        return rain
    except Exception as exc:
        log.warning("BMKG poll failed: %s", exc)
        return None
