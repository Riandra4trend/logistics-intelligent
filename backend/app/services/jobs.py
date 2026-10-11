"""Background jobs: DB-backed records executed by an in-process thread pool (dev / single node) or by the
separate worker process (`python -m app.worker`) that claims queued jobs."""
from __future__ import annotations

import logging
import os
import socket
import threading
import time
import traceback
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import session_scope
from app.core.events import bus
from app.core.i18n import get_locale, use_locale
from app.core.timeutil import utcnow
from app.models import Job

log = logging.getLogger("app.jobs")

ProgressFn = Callable[[float, str | None], None]
Handler = Callable[[Job, ProgressFn], Any]
_HANDLERS: dict[str, Handler] = {}
_executor: ThreadPoolExecutor | None = None
_lock = threading.Lock()
WORKER_NAME = f"{socket.gethostname()}:{os.getpid()}"


def handler(kind: str):
    def deco(fn: Handler) -> Handler:
        _HANDLERS[kind] = fn
        return fn
    return deco


def _get_executor() -> ThreadPoolExecutor:
    global _executor
    with _lock:
        if _executor is None:
            _executor = ThreadPoolExecutor(max_workers=max(1, settings.job_workers), thread_name_prefix="job")
        return _executor


def enqueue(db: Session, kind: str, params: dict, created_by: str | None = None, run_now: bool = True) -> Job:
    job = Job(kind=kind, params={**params, "_locale": get_locale()}, created_by=created_by, status="queued")
    db.add(job)
    db.commit()
    if run_now and settings.run_jobs_in_process:
        _get_executor().submit(run_job, job.id)
    return job


def _claim(job_id: str) -> bool:
    with session_scope() as db:
        res = db.execute(update(Job).where(Job.id == job_id, Job.status == "queued")
                         .values(status="running", started_at=utcnow(), worker=WORKER_NAME))
        return res.rowcount == 1


def run_job(job_id: str) -> None:
    if not _claim(job_id):
        return
    last = [0.0]

    def progress(p: float, msg: str | None = None) -> None:
        now = time.monotonic()
        if now - last[0] < 1.0 and p < 1.0:
            return
        last[0] = now
        try:
            with session_scope() as db:
                db.execute(update(Job).where(Job.id == job_id).values(progress=max(0.0, min(1.0, p)), message=msg))
        except Exception:
            log.debug("progress update failed", exc_info=True)

    with session_scope() as db:
        job = db.get(Job, job_id)
        kind, params = job.kind, dict(job.params or {})
    locale = params.pop("_locale", None)
    fn = _HANDLERS.get(kind)
    try:
        if fn is None:
            raise RuntimeError(f"no handler for job kind '{kind}'")
        snapshot = Job(id=job_id, kind=kind, params=params)
        with use_locale(locale):
            result = fn(snapshot, progress)
        with session_scope() as db:
            job = db.get(Job, job_id)
            job.status, job.progress, job.result, job.finished_at = "completed", 1.0, result, utcnow()
    except Exception as exc:
        log.error("job %s (%s) failed: %s\n%s", job_id, kind, exc, traceback.format_exc())
        with session_scope() as db:
            job = db.get(Job, job_id)
            job.status, job.error, job.finished_at = "failed", str(exc)[:2000], utcnow()
    bus.publish("job.updated", None, {"job_id": job_id})


def poll_once(limit: int = 4) -> int:
    """Worker loop step: claim and run queued jobs (multi-instance safe via conditional update)."""
    with session_scope() as db:
        ids = list(db.scalars(select(Job.id).where(Job.status == "queued").order_by(Job.created_at).limit(limit)))
    for jid in ids:
        _get_executor().submit(run_job, jid)
    return len(ids)


def recover_stale(minutes: int = 30) -> int:
    """Jobs left 'running' by a crashed process are marked failed so users can retry."""
    from datetime import timedelta
    with session_scope() as db:
        res = db.execute(update(Job).where(Job.status == "running", Job.started_at < utcnow() - timedelta(minutes=minutes))
                         .values(status="failed", error="worker stopped while running; please retry",
                                 finished_at=utcnow()))
        return res.rowcount


def shutdown() -> None:
    global _executor
    with _lock:
        if _executor is not None:
            _executor.shutdown(wait=False, cancel_futures=True)
            _executor = None
