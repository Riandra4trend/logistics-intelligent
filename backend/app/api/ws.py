"""Control-tower WebSocket (docs/API.md §8)."""
from __future__ import annotations

import asyncio
import contextlib

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from app.core.db import SessionLocal
from app.core.deps import MONITOR, depot_scope, user_from_token
from app.core.errors import AppError
from app.core.events import bus
from app.core.timeutil import iso, utcnow

router = APIRouter()


def _authorize(token: str, depot_id: str | None) -> tuple[str, list[str] | None]:
    db = SessionLocal()
    try:
        user = user_from_token(db, token)
        if user.role not in MONITOR:
            raise AppError(403, "forbidden")
        scope = depot_scope(user)
        if depot_id and scope is not None and depot_id not in scope:
            raise AppError(403, "forbidden")
        return user.id, scope
    finally:
        db.close()


@router.websocket("/ws")
async def control_tower_ws(websocket: WebSocket, token: str = Query(""), depot_id: str | None = Query(None)):
    try:
        user_id, scope = await run_in_threadpool(_authorize, token, depot_id)
    except AppError as exc:
        # accept first: closing during the handshake reaches browsers as 1006, hiding the auth failure
        await websocket.accept()
        await websocket.close(code=4401 if exc.status == 401 else 4403)
        return
    await websocket.accept()
    sub = bus.subscribe(depot_id, user_id)
    await websocket.send_json({"type": "hello", "depot_id": depot_id, "ts": iso(utcnow()),
                               "data": {"user_id": user_id, "depot_id": depot_id}})

    async def reader():
        while True:
            msg = await websocket.receive_json()
            kind = msg.get("type") if isinstance(msg, dict) else None
            if kind == "ping":
                await websocket.send_json({"type": "pong", "depot_id": sub.depot_id, "ts": iso(utcnow()), "data": {}})
            elif kind == "subscribe":
                target = msg.get("depot_id")
                if target and (scope is None or target in scope):
                    sub.depot_id = target
                    await websocket.send_json({"type": "hello", "depot_id": target, "ts": iso(utcnow()),
                                               "data": {"user_id": user_id, "depot_id": target}})

    async def writer():
        while True:
            event = await sub.queue.get()
            await websocket.send_json(event)

    tasks = [asyncio.create_task(reader()), asyncio.create_task(writer())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
    except WebSocketDisconnect:
        pass
    finally:
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        bus.unsubscribe(sub)
