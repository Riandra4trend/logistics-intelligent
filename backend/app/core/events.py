"""Event bus feeding the control-tower WebSocket (docs/API.md §8).

Publish from any thread (request threads, job workers, scheduler). Delivery happens on the asyncio loop.
With NATS_URL set, events are also published to NATS so every API instance can fan out to its own sockets.
"""
from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from app.core.config import settings
from app.core.timeutil import iso, utcnow

log = logging.getLogger("app.events")
INSTANCE_ID = uuid.uuid4().hex[:12]


@dataclass(eq=False)
class Subscriber:
    depot_id: str | None
    user_id: str
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=2000))
    topics: set[str] | None = None  # None = all


class EventBus:
    def __init__(self) -> None:
        self._subs: set[Subscriber] = set()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._throttle: dict[str, float] = {}
        self._lock = threading.Lock()
        self.recent: deque[dict] = deque(maxlen=500)
        self._nats = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def subscribe(self, depot_id: str | None, user_id: str) -> Subscriber:
        sub = Subscriber(depot_id=depot_id, user_id=user_id)
        self._subs.add(sub)
        return sub

    def unsubscribe(self, sub: Subscriber) -> None:
        self._subs.discard(sub)

    def allow(self, key: str, every_s: float) -> bool:
        """Rate gate for high-frequency events: True at most once per `every_s` seconds per key."""
        now = time.monotonic()
        with self._lock:
            last = self._throttle.get(key)
            if last is not None and now - last < every_s:
                return False
            self._throttle[key] = now
            if len(self._throttle) > 50_000:
                self._throttle.clear()
        return True

    def publish(self, type_: str, depot_id: str | None, data: Any, throttle_key: str | None = None,
                throttle_s: float = 0.0) -> None:
        if throttle_key and throttle_s > 0 and not self.allow(throttle_key, throttle_s):
            return
        event = {"type": type_, "depot_id": depot_id, "ts": iso(utcnow()), "data": data}
        self.recent.append(event)
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            loop.call_soon_threadsafe(self._dispatch, event)
        except RuntimeError:  # loop shutting down
            return
        if self._nats is not None:
            try:
                loop.call_soon_threadsafe(asyncio.ensure_future, self._nats_publish(event))
            except RuntimeError:
                pass

    def _dispatch(self, event: dict) -> None:
        for sub in list(self._subs):
            if sub.depot_id and event.get("depot_id") and sub.depot_id != event["depot_id"]:
                continue
            if sub.topics is not None and event["type"] not in sub.topics:
                continue
            try:
                sub.queue.put_nowait(event)
            except asyncio.QueueFull:
                # slow consumer: drop the oldest event to keep the stream live
                try:
                    sub.queue.get_nowait()
                    sub.queue.put_nowait(event)
                except Exception:
                    pass

    # ------------------------------------------------------------------ NATS bridge
    async def start_nats(self) -> None:
        if not settings.nats_url:
            return
        try:
            import nats  # type: ignore
        except ImportError:
            log.warning("nats-py not installed; NATS bridge disabled")
            return
        try:
            self._nats = await nats.connect(settings.nats_url, name=f"lg-api-{INSTANCE_ID}",
                                            max_reconnect_attempts=-1)

            async def handler(msg):
                try:
                    body = json.loads(msg.data)
                except ValueError:
                    return
                if body.get("origin") == INSTANCE_ID:
                    return
                self._dispatch(body["event"])

            await self._nats.subscribe("lg.events", cb=handler)
            log.info("NATS bridge connected to %s", settings.nats_url)
        except Exception as exc:
            log.warning("NATS connect failed: %s", exc)
            self._nats = None

    async def _nats_publish(self, event: dict) -> None:
        if self._nats is None:
            return
        try:
            await self._nats.publish("lg.events", json.dumps({"origin": INSTANCE_ID, "event": event},
                                                             default=str).encode())
        except Exception as exc:
            log.debug("NATS publish failed: %s", exc)

    async def stop(self) -> None:
        if self._nats is not None:
            try:
                await self._nats.drain()
            except Exception:
                pass
            self._nats = None


bus = EventBus()
