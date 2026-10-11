"""Live tracking: GPS pings, vehicle live state, driver events, POD, ETA predictions, alerts, incidents."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, Float, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timeutil import utcnow
from app.models.base import Base, IdMixin, JSONType, UTCDateTime

BigIntPK = BigInteger().with_variant(Integer(), "sqlite")


class GPSPing(Base):
    __tablename__ = "gps_pings"
    __table_args__ = (
        UniqueConstraint("driver_id", "ts", name="uq_ping_driver_ts"),
        Index("ix_ping_vehicle_ts", "vehicle_id", "ts"),
        Index("ix_ping_route_ts", "route_id", "ts"),
    )
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    driver_id: Mapped[str] = mapped_column(String(36), index=True)
    vehicle_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    shift_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    route_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    ts: Mapped[datetime] = mapped_column(UTCDateTime)
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    speed_mps: Mapped[float | None] = mapped_column(Float, nullable=True)
    heading: Mapped[float | None] = mapped_column(Float, nullable=True)
    accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    battery_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(10), default="app")
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class VehicleState(Base):
    """Latest known live state per vehicle (fast reads for the control tower)."""
    __tablename__ = "vehicle_states"
    vehicle_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    depot_id: Mapped[str] = mapped_column(String(36), index=True)
    driver_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    route_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    shift_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="off_duty")
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    heading: Mapped[float | None] = mapped_column(Float, nullable=True)
    speed_mps: Mapped[float | None] = mapped_column(Float, nullable=True)
    battery_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_ping_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    last_moving_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    stationary_since: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    off_route_count: Mapped[int] = mapped_column(Integer, default=0)
    off_route_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    next_stop_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class DeliveryEvent(IdMixin, Base):
    __tablename__ = "delivery_events"
    __table_args__ = (Index("ix_event_stop", "route_stop_id"), Index("ix_event_driver_time", "driver_id", "occurred_at"))
    client_event_id: Mapped[str] = mapped_column(String(64), unique=True)
    driver_id: Mapped[str] = mapped_column(String(36))
    route_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    route_stop_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    order_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    type: Mapped[str] = mapped_column(String(16))
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime)
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    payload: Mapped[dict] = mapped_column(JSONType, default=dict)
    status: Mapped[str] = mapped_column(String(10), default="accepted")
    code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)


class PodRecord(IdMixin, Base):
    __tablename__ = "pod_records"
    client_pod_id: Mapped[str] = mapped_column(String(64), unique=True)
    driver_id: Mapped[str] = mapped_column(String(36), index=True)
    route_stop_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    order_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(10))
    file_path: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str] = mapped_column(String(40))
    size_bytes: Mapped[int] = mapped_column(Integer)
    taken_at: Mapped[datetime] = mapped_column(UTCDateTime)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    quality: Mapped[dict] = mapped_column(JSONType, default=dict)
    dhash: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class ETAPrediction(IdMixin, Base):
    __tablename__ = "eta_predictions"
    __table_args__ = (Index("ix_eta_stop_time", "route_stop_id", "predicted_at"),)
    route_stop_id: Mapped[str] = mapped_column(String(36))
    route_id: Mapped[str] = mapped_column(String(36), index=True)
    depot_id: Mapped[str] = mapped_column(String(36), index=True)
    predicted_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    eta: Mapped[datetime] = mapped_column(UTCDateTime)
    p10: Mapped[datetime] = mapped_column(UTCDateTime)
    p90: Mapped[datetime] = mapped_column(UTCDateTime)
    risk: Mapped[float] = mapped_column(Float)
    horizon_s: Mapped[int] = mapped_column(Integer)
    model_version: Mapped[str] = mapped_column(String(40))


class Alert(IdMixin, Base):
    __tablename__ = "alerts"
    __table_args__ = (Index("ix_alert_depot_status", "depot_id", "status"), Index("ix_alert_dedup", "dedup_key", "status"),
                      Index("ix_alert_site_status", "site_id", "status"))
    # depot alerts (fleet, stops) carry depot_id; network alerts (stock-out risk, emergency requests) carry site_id
    depot_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    site_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    type: Mapped[str] = mapped_column(String(20))
    severity: Mapped[str] = mapped_column(String(10), default="warning")
    status: Mapped[str] = mapped_column(String(14), default="open")
    entity_type: Mapped[str] = mapped_column(String(16))
    entity_id: Mapped[str] = mapped_column(String(36))
    title: Mapped[str] = mapped_column(String(255))
    message: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[dict] = mapped_column(JSONType, default=dict)
    dedup_key: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    acknowledged_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class Incident(IdMixin, Base):
    __tablename__ = "incidents"
    driver_id: Mapped[str] = mapped_column(String(36), index=True)
    route_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    vehicle_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    kind: Mapped[str] = mapped_column(String(20))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    can_continue: Mapped[bool] = mapped_column(Boolean, default=True)
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime)
    reopt_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class DriverNotification(IdMixin, Base):
    __tablename__ = "driver_notifications"
    driver_id: Mapped[str] = mapped_column(String(36), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text, default="")
    route_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class TrafficSpeed(IdMixin, Base):
    """Observed travel-time multiplier per H3 cell and hour-of-week, from fleet GPS (LG-FR-34)."""
    __tablename__ = "traffic_speeds"
    __table_args__ = (UniqueConstraint("h3", "hour_of_week", name="uq_traffic_cell_hour"),)
    h3: Mapped[str] = mapped_column(String(20))
    hour_of_week: Mapped[int] = mapped_column(Integer)
    factor: Mapped[float] = mapped_column(Float)
    samples: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class TrafficIncident(IdMixin, Base):
    """Temporary slow-downs from driver road-blockage reports (expire automatically)."""
    __tablename__ = "traffic_incidents"
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    radius_m: Mapped[int] = mapped_column(Integer, default=400)
    factor: Mapped[float] = mapped_column(Float, default=3.0)
    area_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Job(IdMixin, Base):
    __tablename__ = "jobs"
    kind: Mapped[str] = mapped_column(String(40), index=True)
    status: Mapped[str] = mapped_column(String(12), default="queued", index=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    result: Mapped[dict | list | None] = mapped_column(JSONType, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    worker: Mapped[str | None] = mapped_column(String(80), nullable=True)


class WeatherObservation(IdMixin, Base):
    """Rain intensity snapshots (BMKG feed or manual) used as an ETA feature."""
    __tablename__ = "weather_observations"
    ts: Mapped[datetime] = mapped_column(UTCDateTime, index=True)
    area: Mapped[str] = mapped_column(String(80), default="default")
    rain_mm_h: Mapped[float] = mapped_column(Float, default=0.0)
    description: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source: Mapped[str] = mapped_column(String(12), default="manual")
