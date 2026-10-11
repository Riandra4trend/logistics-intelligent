"""Waves, plans, versioned routes, route stops and re-optimization events."""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.timeutil import utcnow
from app.models.base import Base, IdMixin, JSONType, TimestampMixin, UTCDateTime


class Wave(IdMixin, Base):
    __tablename__ = "waves"
    __table_args__ = (UniqueConstraint("depot_id", "date", "name", name="uq_wave"),)
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"), index=True)
    date: Mapped[date] = mapped_column(Date)
    name: Mapped[str] = mapped_column(String(60))
    cutoff_at: Mapped[datetime] = mapped_column(UTCDateTime)
    start_at: Mapped[datetime] = mapped_column(UTCDateTime)
    status: Mapped[str] = mapped_column(String(12), default="open")
    plan_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Plan(IdMixin, Base):
    __tablename__ = "plans"
    __table_args__ = (Index("ix_plan_depot_date", "depot_id", "date"),)
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"))
    date: Mapped[date] = mapped_column(Date)
    wave_id: Mapped[str | None] = mapped_column(ForeignKey("waves.id", ondelete="SET NULL"), nullable=True)
    source: Mapped[str] = mapped_column(String(12), default="optimizer")
    status: Mapped[str] = mapped_column(String(12), default="queued")
    job_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    request: Mapped[dict] = mapped_column(JSONType, default=dict)  # order_ids / driver_ids requested
    metrics: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    unassigned: Mapped[list] = mapped_column(JSONType, default=list)
    warnings: Mapped[list] = mapped_column(JSONType, default=list)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    routes: Mapped[list[Route]] = relationship(back_populates="plan", order_by="Route.created_at")


class Route(IdMixin, TimestampMixin, Base):
    __tablename__ = "routes"
    __table_args__ = (Index("ix_route_depot_date", "depot_id", "date"),)
    plan_id: Mapped[str | None] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), nullable=True, index=True)
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"))
    date: Mapped[date] = mapped_column(Date)
    wave_id: Mapped[str | None] = mapped_column(ForeignKey("waves.id", ondelete="SET NULL"), nullable=True)
    driver_id: Mapped[str] = mapped_column(ForeignKey("drivers.id"), index=True)
    vehicle_id: Mapped[str] = mapped_column(ForeignKey("vehicles.id"))
    shift_id: Mapped[str | None] = mapped_column(ForeignKey("shifts.id", ondelete="SET NULL"), nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(12), default="draft")
    locked: Mapped[bool] = mapped_column(Boolean, default=False)
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    start_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    start_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    planned_distance_m: Mapped[int] = mapped_column(Integer, default=0)
    planned_duration_s: Mapped[int] = mapped_column(Integer, default=0)
    planned_cost: Mapped[int] = mapped_column(Integer, default=0)
    geometry: Mapped[str | None] = mapped_column(Text, nullable=True)
    geometry_source: Mapped[str] = mapped_column(String(12), default="straight")
    color: Mapped[str] = mapped_column(String(9), default="#2563eb")
    load: Mapped[dict] = mapped_column(JSONType, default=dict)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    first_published_version: Mapped[int | None] = mapped_column(Integer, nullable=True)

    plan: Mapped[Plan | None] = relationship(back_populates="routes")
    stops: Mapped[list[RouteStop]] = relationship(back_populates="route", order_by="RouteStop.sequence")
    driver = relationship("Driver")
    vehicle = relationship("Vehicle")


class RouteStop(IdMixin, TimestampMixin, Base):
    __tablename__ = "route_stops"
    __table_args__ = (Index("ix_route_stop_route_seq", "route_id", "sequence"),)
    route_id: Mapped[str] = mapped_column(ForeignKey("routes.id", ondelete="CASCADE"), index=True)
    order_id: Mapped[str | None] = mapped_column(ForeignKey("orders.id", ondelete="SET NULL"), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(16), default="delivery")
    sequence: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(12), default="pending")
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    address: Mapped[str] = mapped_column(Text, default="")
    area_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    service_time_s: Mapped[int] = mapped_column(Integer, default=300)
    weight_kg: Mapped[float] = mapped_column(Float, default=0.0)
    volume_m3: Mapped[float] = mapped_column(Float, default=0.0)
    parcel_count: Mapped[int] = mapped_column(Integer, default=0)
    cod_amount: Mapped[int] = mapped_column(Integer, default=0)
    window_start: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    window_end: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    deadline: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    planned_arrival: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    planned_departure: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    eta: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    eta_p10: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    eta_p90: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    sla_risk: Mapped[float | None] = mapped_column(Float, nullable=True)
    risk_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    risk_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    expected_delay_min: Mapped[float | None] = mapped_column(Float, nullable=True)
    locked: Mapped[bool] = mapped_column(Boolean, default=False)
    actual_arrival: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    actual_departure: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    failure_reason: Mapped[str | None] = mapped_column(String(40), nullable=True)
    data: Mapped[dict] = mapped_column(JSONType, default=dict)  # transfer order ids, P&D pair id, etc.

    route: Mapped[Route] = relationship(back_populates="stops")
    order = relationship("Order")


class RouteVersion(IdMixin, Base):
    __tablename__ = "route_versions"
    __table_args__ = (UniqueConstraint("route_id", "version", name="uq_route_version"),)
    route_id: Mapped[str] = mapped_column(ForeignKey("routes.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    reason: Mapped[str] = mapped_column(String(60))
    reopt_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    snapshot: Mapped[list] = mapped_column(JSONType, default=list)
    planned_distance_m: Mapped[int] = mapped_column(Integer, default=0)
    geometry: Mapped[str | None] = mapped_column(Text, nullable=True)


class ReoptEvent(IdMixin, Base):
    __tablename__ = "reopt_events"
    __table_args__ = (Index("ix_reopt_depot_status", "depot_id", "status"),)
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"))
    date: Mapped[date] = mapped_column(Date)
    trigger: Mapped[str] = mapped_column(String(24))
    trigger_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(20))
    touched_stops: Mapped[int] = mapped_column(Integer, default=0)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    changes: Mapped[list] = mapped_column(JSONType, default=list)
    unassigned_order_ids: Mapped[list] = mapped_column(JSONType, default=list)
    cost_before: Mapped[int] = mapped_column(Integer, default=0)
    cost_after: Mapped[int] = mapped_column(Integer, default=0)
    distance_before_m: Mapped[int] = mapped_column(Integer, default=0)
    distance_after_m: Mapped[int] = mapped_column(Integer, default=0)
    late_before: Mapped[int] = mapped_column(Integer, default=0)
    late_after: Mapped[int] = mapped_column(Integer, default=0)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_source: Mapped[str | None] = mapped_column(String(10), nullable=True)
    compute_ms: Mapped[int] = mapped_column(Integer, default=0)
    base_versions: Mapped[dict] = mapped_column(JSONType, default=dict)
    proposal: Mapped[dict] = mapped_column(JSONType, default=dict)
    context: Mapped[dict] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
