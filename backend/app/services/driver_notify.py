"""In-app notifications for drivers (polled by the driver app via GET /driver/notifications)."""
from __future__ import annotations

from sqlalchemy.orm import Session

from app.models import DriverNotification


def notify_driver(db: Session, driver_id: str, kind: str, title: str, body: str = "",
                  route_version: int | None = None) -> DriverNotification:
    n = DriverNotification(driver_id=driver_id, kind=kind, title=title[:255], body=body or "",
                           route_version=route_version)
    db.add(n)
    return n
