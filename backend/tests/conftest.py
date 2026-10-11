"""Test configuration: isolated SQLite DB per module, synchronous jobs, in-process solver, no scheduler."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

_TMP = Path(tempfile.mkdtemp(prefix="lg-tests-"))
os.environ.update({
    "ENV": "test",
    "DATABASE_URL": f"sqlite:///{(_TMP / 'boot.db').as_posix()}",
    "SOLVER_IN_PROCESS": "true",
    "RUN_JOBS_IN_PROCESS": "false",
    "SCHEDULER_ENABLED": "false",
    "STORAGE_DIR": str(_TMP / "uploads"),
    "MODEL_DIR": str(_TMP / "models"),
    "LLM_ENABLED": "false",
    "ROUTING_PROVIDER": "haversine",
})
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core import db as dbmod  # noqa: E402
from app.main import _register_job_handlers, app  # noqa: E402
from app.models import Base  # noqa: E402

_register_job_handlers()


def fresh_db(name: str) -> None:
    dbmod.configure_engine(f"sqlite:///{(_TMP / f'{name}.db').as_posix()}")
    Base.metadata.drop_all(dbmod.engine)
    Base.metadata.create_all(dbmod.engine)


@pytest.fixture(scope="module")
def seeded(request):
    """Fresh DB with Bandung master data, today's/tomorrow's shifts and a small set of today's orders."""
    fresh_db(request.module.__name__.split(".")[-1])
    from datetime import timedelta

    from app import seed
    from app.core.timeutil import today_local
    db = dbmod.SessionLocal()
    try:
        depot = seed.master_data(db)
        today = today_local("Asia/Jakarta")
        seed.ensure_shifts(db, depot, [today, today + timedelta(days=1)])
        seed.today_orders(db, depot, count=getattr(request.module, "ORDER_COUNT", 40))
        if getattr(request.module, "WITH_NETWORK", False):
            from app.services.network.seed import seed_network
            seed_network(db, history_days=getattr(request.module, "NETWORK_HISTORY_DAYS", 120))
        yield {"depot_id": depot.id}
    finally:
        db.close()


@pytest.fixture(scope="module")
def client(seeded):
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def db():
    s = dbmod.SessionLocal()
    try:
        yield s
    finally:
        s.close()


def login(client: TestClient, email: str, password: str = "demo1234") -> dict:
    r = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def run_job(job_id: str) -> dict:
    from app.models import Job
    from app.services.jobs import run_job as _run
    _run(job_id)
    s = dbmod.SessionLocal()
    try:
        j = s.get(Job, job_id)
        return {"status": j.status, "result": j.result, "error": j.error}
    finally:
        s.close()
