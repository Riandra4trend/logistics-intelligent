"""Request dependencies: DB session, current user, role checks and depot scoping."""
from __future__ import annotations

from collections.abc import Callable

import jwt
from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import AppError
from app.core.security import decode_access_token
from app.models import Depot, Driver, User

STAFF = ("admin", "ops_manager", "dispatcher", "cs", "fleet_admin")
PLANNERS = ("admin", "ops_manager", "dispatcher")
MASTER_READ = ("admin", "ops_manager", "dispatcher", "fleet_admin", "cs")
MASTER_WRITE = ("admin", "fleet_admin")
SLA_WRITE = ("admin", "ops_manager")
ORDER_WRITE = ("admin", "ops_manager", "dispatcher")
ORDER_READ = ("admin", "ops_manager", "dispatcher", "cs")
MONITOR = ("admin", "ops_manager", "dispatcher", "cs", "fleet_admin")
ANALYTICS = ("admin", "ops_manager", "dispatcher", "fleet_admin")
INDIVIDUAL_VIEW = ("admin", "ops_manager")
NETWORK_READ = ("admin", "ops_manager", "dispatcher", "fleet_admin")
NETWORK_WRITE = ("admin", "ops_manager")
QC_OPERATE = ("admin", "ops_manager", "dispatcher")


def _token(request: Request) -> str | None:
    auth = request.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return None


def user_from_token(db: Session, token: str | None) -> User:
    if not token:
        raise AppError(401, "unauthorized")
    try:
        payload = decode_access_token(token)
    except jwt.ExpiredSignatureError:
        raise AppError(401, "invalid_token") from None
    except jwt.PyJWTError:
        raise AppError(401, "unauthorized") from None
    user = db.get(User, payload["sub"])
    if user is None or payload.get("tv") != user.token_version:
        raise AppError(401, "invalid_token")
    if not user.is_active:
        raise AppError(403, "user_inactive")
    return user


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    user = user_from_token(db, _token(request))
    # end the read transaction: returns the pooled connection while the endpoint may wait on locks or I/O
    # (objects stay loaded because the session uses expire_on_commit=False)
    db.commit()
    request.state.user = user
    return user


def require(*roles: str) -> Callable[..., User]:
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise AppError(403, "forbidden")
        return user
    return dep


def current_driver(user: User = Depends(require("driver")), db: Session = Depends(get_db)) -> Driver:
    if not user.driver_id:
        raise AppError(403, "forbidden", "user is not linked to a driver profile")
    driver = db.get(Driver, user.driver_id)
    if driver is None or driver.status != "active":
        raise AppError(403, "forbidden", "driver profile inactive")
    return driver


def depot_scope(user: User) -> list[str] | None:
    """None = all depots."""
    if user.role in ("admin", "ops_manager") and not user.depot_ids:
        return None
    return list(user.depot_ids or [])


def check_depot(user: User, depot_id: str | None) -> None:
    if depot_id is None:
        return
    scope = depot_scope(user)
    if scope is not None and depot_id not in scope:
        raise AppError(403, "forbidden")


def get_depot(db: Session, user: User, depot_id: str) -> Depot:
    depot = db.get(Depot, depot_id)
    if depot is None:
        raise AppError(404, "not_found", details={"entity": "depot"})
    check_depot(user, depot.id)
    return depot


def actor(user: User) -> str:
    return user.email
