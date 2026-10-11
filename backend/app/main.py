"""FastAPI application factory."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.core.config import settings
from app.core.errors import install_error_handlers
from app.core.events import bus
from app.core.i18n import set_locale

logging.basicConfig(level=logging.DEBUG if settings.debug else logging.INFO,
                    format="%(asctime)s %(levelname)s %(name)s: %(message)s")


class LocaleMiddleware:
    """Pure ASGI middleware: Accept-Language → context-local locale (cheaper than BaseHTTPMiddleware)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            value = None
            for k, v in scope.get("headers") or ():
                if k == b"accept-language":
                    value = v.decode("latin-1")
                    break
            set_locale(value)
        await self.app(scope, receive, send)
log = logging.getLogger("app")


def _register_job_handlers() -> None:
    # importing the modules registers their @jobs.handler functions
    import app.services.eta.train
    import app.services.network.jobs
    import app.services.planning.service
    import app.services.whatif  # noqa: F401


def init_db() -> None:
    from app.core import db
    from app.models import Base
    Base.metadata.create_all(db.engine)


def _background_init() -> None:
    from app.core.db import session_scope
    from app.services.eta.model import load_or_bootstrap
    from app.services.jobs import recover_stale
    from app.services.planning import runner
    from app.services.traffic import reload_overlay
    try:
        with session_scope() as db:
            reload_overlay(db)
        recover_stale()
        if settings.env != "test":  # tests use the heuristic fallback model (fast, deterministic)
            load_or_bootstrap()
        runner.warm_up()
    except Exception:
        log.exception("background init failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    _register_job_handlers()
    if settings.env == "prod" and not settings.secret_usable(settings.integration_api_key):
        log.warning("INTEGRATION_API_KEY is not set: Traccar and WMS integration endpoints reject every request")
    if settings.env != "prod" or settings.is_sqlite:
        init_db()
    bus.bind_loop(asyncio.get_running_loop())
    await bus.start_nats()
    threading.Thread(target=_background_init, daemon=True, name="init").start()
    tasks: list[asyncio.Task] = []
    if settings.scheduler_enabled and settings.env != "test":
        from app.services.scheduler import acquire_leadership, run_forever
        if acquire_leadership():
            tasks = await run_forever()
            log.info("scheduler started (%d periodic tasks)", len(tasks))
        else:
            log.info("another instance holds the scheduler lock; periodic tasks disabled here")
    yield
    for t in tasks:
        t.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await t
    await bus.stop()
    from app.services import jobs
    from app.services.planning import runner
    jobs.shutdown()
    runner.shutdown()


def create_app() -> FastAPI:
    app = FastAPI(title=settings.app_name, version=settings.version, docs_url="/api/docs",
                  openapi_url="/api/openapi.json", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                       allow_methods=["*"], allow_headers=["*"])
    app.add_middleware(GZipMiddleware, minimum_size=2048)

    app.add_middleware(LocaleMiddleware)
    install_error_handlers(app)
    from app.api import auth, driver, master, monitor, orders, planning, public, ws
    from app.api.network import router as network_router
    for r in (auth.router, master.router, orders.router, planning.router, driver.router, monitor.router,
              public.router, network_router):
        app.include_router(r, prefix="/api/v1")
    app.include_router(ws.router, prefix="/api/v1")
    return app


app = create_app()
