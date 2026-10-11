"""Database engine/session. PostgreSQL (PostGIS image) in production, SQLite for local dev and tests."""
from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings


def _make_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        kwargs: dict = {"connect_args": {"check_same_thread": False, "timeout": 30}}
        if ":memory:" in url or url in ("sqlite://", "sqlite:///"):
            kwargs["poolclass"] = StaticPool
        else:
            kwargs.update(pool_size=20, max_overflow=40, pool_timeout=15)
        eng = create_engine(url, echo=settings.db_echo, **kwargs)

        @event.listens_for(eng, "connect")
        def _sqlite_pragmas(dbapi_conn, _):  # pragma: no cover - trivial
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            if ":memory:" not in url:
                cur.execute("PRAGMA journal_mode=WAL")
                cur.execute("PRAGMA synchronous=NORMAL")  # durable in WAL mode, far fewer fsyncs
            cur.execute("PRAGMA busy_timeout=30000")
            cur.close()

        return eng
    return create_engine(url, echo=settings.db_echo, pool_pre_ping=True, pool_size=10, max_overflow=20)


engine: Engine = _make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def configure_engine(url: str) -> None:
    """Re-point the global engine (used by tests)."""
    global engine
    engine = _make_engine(url)
    SessionLocal.configure(bind=engine)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


_sqlite_writer = threading.Lock()


@contextmanager
def serialized_write(db: Session) -> Iterator[None]:
    """SQLite has a single writer and its busy handler retries with sleeps of up to 100 ms, which collapses
    throughput when many request threads write at once. Hot write paths (GPS pings, quick-commerce allocation)
    queue on this process lock instead. No-op on PostgreSQL, which has row locks."""
    if db.get_bind().dialect.name != "sqlite":
        yield
        return
    acquired = _sqlite_writer.acquire(timeout=30)  # never wait forever: fall back to SQLite's own locking
    try:
        yield
    finally:
        if acquired:
            _sqlite_writer.release()


@contextmanager
def session_scope() -> Iterator[Session]:
    """Session for background work: commits on success, rolls back on error."""
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
