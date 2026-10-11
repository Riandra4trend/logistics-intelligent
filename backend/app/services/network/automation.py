"""Procurement automation on the scheduler leader (runs every minute, decides what is due).

* stock-out risk monitor          every `risk_interval_minutes` (policy), plus after every stock snapshot
* emergency requests              batching at each cut-off, escalation, delivered after ETA
* nightly (after NETWORK_NIGHTLY_HOUR, Asia/Jakarta)
    - demand forecast for every store / dark store × SKU, 14 days (the monitor reads it)
    - purchase-order suggestions for suppliers whose order day it is
    - weekly (Sunday night, or when nothing was learned yet): seasonality weights from up to 3 years of sales

The last nightly date is stored in `network_settings` so a restart does not run it twice.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import session_scope
from app.core.timeutil import to_local, utcnow
from app.models import NetworkSetting, SeasonalityWeight, Site
from app.services import jobs
from app.services.network.policy import get_policy

log = logging.getLogger("app.automation")
STATE_KEY = "automation_state"
_last: dict[str, float] = {}


def _due(name: str, every_s: float) -> bool:
    now = time.monotonic()
    if now - _last.get(name, -1e18) >= every_s:
        _last[name] = now
        return True
    return False


def _has_network(db: Session) -> bool:
    return bool(db.scalar(select(func.count()).select_from(Site).where(Site.is_active.is_(True),
                                                                        Site.kind.in_(("store", "dark_store")))))


def tick(now: datetime | None = None) -> dict:
    now = now or utcnow()
    done: dict[str, object] = {}
    with session_scope() as db:
        if not _has_network(db):
            return done
        policy = get_policy(db)
        if _due("risk", 60 * max(5, int(policy.get("risk_interval_minutes", 30)))):
            from app.services.network.stockout_risk import run_monitor
            done["risk"] = run_monitor(db, now=now)
        if _due("requests", 300):
            from app.services.network import requests as rq
            done["escalated"] = rq.escalate_overdue(db, now, policy)
            done["dispatched"] = len(rq.dispatch_due(db, now, policy))
            done["delivered"] = rq.deliver_overdue(db, now)
        if settings.network_nightly_enabled:
            done.update(_nightly(db, now))
    return done


def _nightly(db: Session, now: datetime) -> dict:
    local = to_local(now, settings.default_timezone)
    if local.hour < settings.network_nightly_hour:
        return {}
    state = db.get(NetworkSetting, STATE_KEY)
    last = (state.value or {}).get("nightly") if state else None
    today = local.date()
    if last == today.isoformat():
        return {}
    out: dict[str, object] = {}
    learned = db.scalar(select(func.count()).select_from(SeasonalityWeight).where(SeasonalityWeight.n_obs > 0))
    if today.weekday() == 6 or not learned:
        out["seasonality_job"] = jobs.enqueue(db, "seasonality_learn", {"years": 3}, "system").id
    out["forecast_job"] = jobs.enqueue(db, "forecast", {"site_ids": None, "sku_ids": None, "start": today.isoformat(),
                                                        "horizon_days": 14}, "system").id
    try:
        from app.services.network.procurement import suggest_purchase_orders
        out["purchase_orders"] = len(suggest_purchase_orders(db, as_of=today))
    except Exception:
        log.exception("purchase-order suggestion failed")
    if state is None:
        state = NetworkSetting(key=STATE_KEY, value={})
        db.add(state)
    state.value = {**(state.value or {}), "nightly": today.isoformat(), "nightly_at": now.isoformat()}
    db.commit()
    log.info("network nightly: %s", out)
    return out


def task() -> None:
    try:
        tick()
    except Exception:
        log.exception("procurement automation failed")


def reset_timers() -> None:
    _last.clear()
