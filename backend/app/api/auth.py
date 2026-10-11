"""Auth (rotating refresh tokens with reuse detection) and user management."""
from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import current_user, require
from app.core.errors import AppError, conflict, not_found
from app.core.security import create_access_token, hash_password, new_refresh_token, sha256_hex, verify_password
from app.core.timeutil import utcnow
from app.models import AuditLog, Driver, RefreshToken, User
from app.schemas import LoginIn, MePatch, RefreshIn, UserCreate, UserPatch
from app.services.serializers import user_out

router = APIRouter(tags=["auth"])


def _issue(db: Session, user: User, family: str | None = None) -> dict:
    access, ttl = create_access_token(user.id, user.role, user.token_version)
    raw, digest = new_refresh_token()
    rt = RefreshToken(user_id=user.id, token_hash=digest, expires_at=utcnow() + timedelta(days=settings.refresh_token_ttl_days))
    if family:
        rt.family = family
    db.add(rt)
    db.commit()
    return {"access_token": access, "refresh_token": raw, "token_type": "bearer", "expires_in": ttl,
            "user": user_out(user)}


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    if user is None or not verify_password(body.password, user.password_hash):
        raise AppError(401, "invalid_credentials")
    if not user.is_active:
        raise AppError(403, "user_inactive")
    db.add(AuditLog(actor=user.email, action="auth.login", entity_type="user", entity_id=user.id))
    return _issue(db, user)


@router.post("/auth/refresh")
def refresh(body: RefreshIn, db: Session = Depends(get_db)):
    rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(body.refresh_token)))
    if rt is None:
        raise AppError(401, "invalid_token")
    if rt.revoked_at is not None:
        # token reuse → likely theft: revoke the whole rotation family
        for other in db.scalars(select(RefreshToken).where(RefreshToken.family == rt.family,
                                                           RefreshToken.revoked_at.is_(None))):
            other.revoked_at = utcnow()
        db.commit()
        raise AppError(401, "invalid_token")
    if rt.expires_at < utcnow():
        raise AppError(401, "invalid_token")
    user = db.get(User, rt.user_id)
    if user is None or not user.is_active:
        raise AppError(401, "invalid_token")
    rt.revoked_at = utcnow()
    return _issue(db, user, family=rt.family)


@router.post("/auth/logout", status_code=204)
def logout(body: RefreshIn, db: Session = Depends(get_db)):
    rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(body.refresh_token)))
    if rt is not None and rt.revoked_at is None:
        rt.revoked_at = utcnow()
        db.commit()
    return Response(status_code=204)


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


@router.patch("/auth/me")
def patch_me(body: MePatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.name is not None:
        user.name = body.name
    if body.locale is not None:
        user.locale = body.locale
    if body.new_password is not None:
        if not body.current_password or not verify_password(body.current_password, user.password_hash):
            raise AppError(422, "validation_error", "current password is wrong",
                           {"fields": [{"loc": ["current_password"], "msg": "wrong password"}]})
        user.password_hash = hash_password(body.new_password)
        user.token_version += 1  # invalidates other sessions' access tokens
        for rt in db.scalars(select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))):
            rt.revoked_at = utcnow()
    db.commit()
    return user_out(user)


# ------------------------------------------------------------------ users (admin)

@router.get("/users")
def list_users(role: str | None = None, q: str | None = None, page: int = Query(1, ge=1),
               page_size: int = Query(50, ge=1, le=500), user: User = Depends(require("admin", "ops_manager")),
               db: Session = Depends(get_db)):
    stmt = select(User)
    if role:
        stmt = stmt.where(User.role == role)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(User.email).like(like), func.lower(User.name).like(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    items = db.scalars(stmt.order_by(User.email).offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [user_out(u) for u in items], "total": total, "page": page, "page_size": page_size}


def _check_driver_link(db: Session, driver_id: str | None, user_id: str | None = None) -> None:
    if not driver_id:
        return
    if db.get(Driver, driver_id) is None:
        raise not_found("driver")
    other = db.scalar(select(User).where(User.driver_id == driver_id))
    if other is not None and other.id != user_id:
        raise conflict("conflict", "driver already linked to another user")


@router.post("/users", status_code=201)
def create_user(body: UserCreate, admin: User = Depends(require("admin")), db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise conflict("conflict", "email already registered")
    if body.role == "driver" and not body.driver_id:
        raise AppError(422, "validation_error", "driver users need driver_id",
                       {"fields": [{"loc": ["driver_id"], "msg": "required for role driver"}]})
    _check_driver_link(db, body.driver_id)
    u = User(email=email, name=body.name, role=body.role, password_hash=hash_password(body.password),
             depot_ids=body.depot_ids, driver_id=body.driver_id, locale=body.locale)
    db.add(u)
    db.add(AuditLog(actor=admin.email, action="user.create", entity_type="user", entity_id=email))
    db.commit()
    return user_out(u)


@router.patch("/users/{user_id}")
def patch_user(user_id: str, body: UserPatch, admin: User = Depends(require("admin")), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if u is None:
        raise not_found("user")
    data = body.model_dump(exclude_unset=True)
    if "driver_id" in data:
        _check_driver_link(db, data["driver_id"], u.id)
    if data.get("email"):
        data["email"] = data["email"].strip().lower()
        other = db.scalar(select(User).where(func.lower(User.email) == data["email"], User.id != u.id))
        if other is not None:
            raise conflict("conflict", "email already registered")
    elif "email" in data:
        data.pop("email")
    if data.get("password"):
        u.password_hash = hash_password(data.pop("password"))
        u.token_version += 1
    data.pop("password", None)
    if u.id == admin.id and (data.get("role") not in (None, "admin") or data.get("is_active") is False):
        raise conflict("conflict", "you cannot demote or deactivate yourself")
    for k, v in data.items():
        setattr(u, k, v)
    if data.get("is_active") is False or "role" in data:
        u.token_version += 1
    db.commit()
    return user_out(u)


@router.delete("/users/{user_id}", status_code=204)
def delete_user(user_id: str, admin: User = Depends(require("admin")), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if u is None:
        raise not_found("user")
    if u.id == admin.id:
        raise conflict("conflict", "you cannot deactivate yourself")
    u.is_active = False
    u.token_version += 1
    db.commit()
    return Response(status_code=204)
