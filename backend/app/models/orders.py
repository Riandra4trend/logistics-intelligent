"""Orders, learned address corrections and customer notifications."""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.timeutil import utcnow
from app.models.base import Base, IdMixin, JSONType, TimestampMixin, UTCDateTime


class Order(IdMixin, TimestampMixin, Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("source", "external_ref", name="uq_order_source_ref"),
        Index("ix_order_depot_status", "depot_id", "status"),
        Index("ix_order_depot_plan_date", "depot_id", "plan_date"),
    )
    external_ref: Mapped[str] = mapped_column(String(100))
    source: Mapped[str] = mapped_column(String(60), default="api")
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"), index=True)
    service_type: Mapped[str] = mapped_column(ForeignKey("service_types.code"))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    customer_name: Mapped[str] = mapped_column(String(200))
    customer_phone: Mapped[str] = mapped_column(String(32))

    drop_address: Mapped[str] = mapped_column(Text)
    drop_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    drop_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    drop_location_source: Mapped[str | None] = mapped_column(String(20), nullable=True)
    drop_geocode_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    drop_address_type: Mapped[str] = mapped_column(String(12), default="house")
    drop_area_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    drop_contact_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    drop_contact_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)

    pickup_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    pickup_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    pickup_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    pickup_location_source: Mapped[str | None] = mapped_column(String(20), nullable=True)
    pickup_geocode_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    pickup_address_type: Mapped[str] = mapped_column(String(12), default="other")
    pickup_area_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    pickup_contact_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    pickup_contact_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    pickup_window_start: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    pickup_window_end: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    window_start: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    window_end: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    deadline: Mapped[datetime] = mapped_column(UTCDateTime)
    plan_date: Mapped[date] = mapped_column(Date)
    order_created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    weight_kg: Mapped[float] = mapped_column(Float, default=1.0)
    volume_m3: Mapped[float] = mapped_column(Float, default=0.01)
    parcel_count: Mapped[int] = mapped_column(Integer, default=1)
    cod_amount: Mapped[int] = mapped_column(Integer, default=0)
    cod_collected_amount: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cod_method: Mapped[str | None] = mapped_column(String(12), nullable=True)
    handling_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    items: Mapped[list] = mapped_column(JSONType, default=list)
    required_skills: Mapped[list] = mapped_column(JSONType, default=list)

    wave_id: Mapped[str | None] = mapped_column(ForeignKey("waves.id", ondelete="SET NULL"), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    tracking_code: Mapped[str] = mapped_column(String(16), unique=True)
    payload_hash: Mapped[str] = mapped_column(String(64))
    recipient_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    recipient_relation: Mapped[str | None] = mapped_column(String(20), nullable=True)
    failure_reason: Mapped[str | None] = mapped_column(String(40), nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    notify_whatsapp: Mapped[bool] = mapped_column(Boolean, default=True)
    eta_notifications: Mapped[int] = mapped_column(Integer, default=0)
    last_notified_window: Mapped[dict | None] = mapped_column(JSONType, nullable=True)


class AddressLearning(IdMixin, Base):
    """Drop points observed by drivers, keyed by normalized address (LG-FR-05)."""
    __tablename__ = "address_learning"
    key: Mapped[str] = mapped_column(String(64), unique=True)
    sample_address: Mapped[str] = mapped_column(Text)
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    samples: Mapped[int] = mapped_column(Integer, default=0)
    points: Mapped[list] = mapped_column(JSONType, default=list)  # recent [lat, lng] pairs
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class Notification(IdMixin, Base):
    __tablename__ = "notifications"
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    channel: Mapped[str] = mapped_column(String(12), default="whatsapp")
    template: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(10), default="queued")
    to_phone: Mapped[str] = mapped_column(String(32))
    body: Mapped[str] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    provider_message_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    order: Mapped[Order] = relationship()
