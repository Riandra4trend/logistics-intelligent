"""Customer tracking links (LG-FR-43): `<tracking_code>-<hmac>` so links cannot be enumerated."""
from __future__ import annotations

import hmac

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import sign
from app.models import Order

_SIG_LEN = 12


def make_token(order: Order) -> str:
    return f"{order.tracking_code}-{sign(order.id, 'track')[:_SIG_LEN]}"


def resolve_token(db: Session, token: str) -> Order | None:
    if not token or "-" not in token:
        return None
    code, sig = token.split("-", 1)
    order = db.scalar(select(Order).where(Order.tracking_code == code.upper()))
    if order is None:
        return None
    if not hmac.compare_digest(sign(order.id, "track")[:_SIG_LEN], sig):
        return None
    return order
