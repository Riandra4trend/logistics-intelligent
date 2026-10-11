"""Standalone worker: runs queued jobs and the periodic scheduler (use with SCHEDULER_ENABLED=false on API nodes).

    python -m app.worker
"""
from __future__ import annotations

import asyncio
import logging
import signal

from app.core.events import bus
from app.main import _background_init, _register_job_handlers, init_db

log = logging.getLogger("app.worker")


async def main() -> None:
    _register_job_handlers()
    init_db()
    bus.bind_loop(asyncio.get_running_loop())
    await bus.start_nats()
    await asyncio.to_thread(_background_init)
    from app.services.scheduler import acquire_leadership, run_forever
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except NotImplementedError:  # Windows
            pass
    tasks = []
    while not stop.is_set():
        if not tasks and acquire_leadership():
            tasks = await run_forever()
            log.info("worker is scheduler leader")
        try:
            await asyncio.wait_for(stop.wait(), timeout=30)
        except TimeoutError:
            continue
    for t in tasks:
        t.cancel()
    await bus.stop()


if __name__ == "__main__":
    asyncio.run(main())
