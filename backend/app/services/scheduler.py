"""Periodic tasks (alerts, ETA refresh, proposal expiry, traffic speeds, QC dispatch, procurement automation,
nightly maintenance).

Run on exactly one node: with PostgreSQL a session advisory lock elects the leader automatically; with SQLite
the single process is the leader.
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import timedelta

from sqlalchemy import select, text, update
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.db import engine, session_scope
from app.core.timeutil import combine_local, today_local, utcnow
from app.models import Depot, Order, ServiceType
from app.services import sla

log = logging.getLogger("app.scheduler")
_leader_conn = None


def acquire_leadership() -> bool:
    global _leader_conn
    if engine.dialect.name != "postgresql":
        return True
    try:
        _leader_conn = engine.connect()
        got = _leader_conn.execute(text("SELECT pg_try_advisory_lock(424242)")).scalar()
        if not got:
            _leader_conn.close()
            _leader_conn = None
        return bool(got)
    except Exception as exc:
        log.warning("leader election failed: %s", exc)
        return False


def _safe(fn: Callable[[], object], name: str) -> Callable[[], None]:
    def run() -> None:
        try:
            fn()
        except Exception:
            log.exception("scheduled task %s failed", name)
    return run


async def _every(seconds: float, name: str, fn: Callable[[], object], initial_delay: float = 5.0) -> None:
    await asyncio.sleep(initial_delay)
    while True:
        await run_in_threadpool(_safe(fn, name))
        await asyncio.sleep(seconds)


# ------------------------------------------------------------------ task bodies

def task_alerts() -> None:
    from app.services.alerts import run_alert_engine
    with session_scope() as db:
        run_alert_engine(db)


def task_eta() -> None:
    from app.services.eta.engine import refresh_all
    with session_scope() as db:
        refresh_all(db)


def task_expire() -> None:
    from app.services.reopt import expire_proposals
    with session_scope() as db:
        expire_proposals(db)


def task_traffic() -> None:
    from app.services.traffic import refresh_speeds
    with session_scope() as db:
        refresh_speeds(db, window_min=max(30, settings.traffic_refresh_min * 2))


def task_weather() -> None:
    from app.services.weather import poll_bmkg
    with session_scope() as db:
        poll_bmkg(db)


def task_jobs() -> None:
    from app.services.jobs import poll_once
    poll_once()


def task_qc() -> None:
    from app.services.network.qc_dispatch import dispatch_all
    with session_scope() as db:
        dispatch_all(db)


def task_procurement() -> None:
    """Stock-out risk monitor, emergency-request batching / escalation, nightly forecast and PO review."""
    from app.services.network.automation import task
    task()


def task_nightly() -> None:
    """Order rollover and failed-delivery policy (re-attempt next day or return to sender)."""
    with session_scope() as db:
        for depot in db.scalars(select(Depot).where(Depot.is_active.is_(True))):
            today = today_local(depot.timezone)
            db.execute(update(Order).where(Order.depot_id == depot.id, Order.status.in_(("pending", "needs_geocode")),
                                           Order.plan_date < today).values(plan_date=today))
            nxt = sla.next_open_day(depot.opening_hours, today, include_today=True)
            for o in db.scalars(select(Order).where(Order.depot_id == depot.id, Order.status == "failed",
                                                    Order.updated_at < utcnow() - timedelta(hours=2))):
                if o.attempts >= settings.max_delivery_attempts:
                    o.status = "returned"
                else:
                    st = db.get(ServiceType, o.service_type)
                    o.status, o.plan_date = "pending", nxt
                    start = combine_local(nxt, "07:00", depot.timezone)
                    if st is not None and (o.window_end is None or o.window_end < start):
                        o.deadline = sla.compute_deadline(st, start, depot.opening_hours, depot.timezone)


async def run_forever() -> list[asyncio.Task]:
    tasks = [
        asyncio.create_task(_every(settings.alerts_refresh_s, "alerts", task_alerts)),
        asyncio.create_task(_every(settings.eta_refresh_s, "eta", task_eta, 15)),
        asyncio.create_task(_every(60, "expire", task_expire)),
        asyncio.create_task(_every(settings.traffic_refresh_min * 60, "traffic", task_traffic, 60)),
        asyncio.create_task(_every(15 * 60, "weather", task_weather, 30)),
        asyncio.create_task(_every(10, "jobs", task_jobs, 3)),
        asyncio.create_task(_every(settings.qc_dispatch_interval_s, "qc_dispatch", task_qc, 20)),
        asyncio.create_task(_every(3600, "nightly", task_nightly, 120)),
        asyncio.create_task(_every(60, "procurement", task_procurement, 45)),
    ]
    return tasks
