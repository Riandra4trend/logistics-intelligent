"""Master data: users, depots, vehicles, drivers, shifts, service types (SLA matrix), restriction zones."""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.timeutil import utcnow
from app.models.base import Base, IdMixin, JSONType, TimestampMixin, UTCDateTime, new_id


class User(IdMixin, TimestampMixin, Base):
    __tablename__ = "users"
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20), index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    depot_ids: Mapped[list] = mapped_column(JSONType, default=list)
    driver_id: Mapped[str | None] = mapped_column(ForeignKey("drivers.id", ondelete="SET NULL"), nullable=True, unique=True)
    locale: Mapped[str] = mapped_column(String(5), default="id")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    token_version: Mapped[int] = mapped_column(Integer, default=0)

    driver: Mapped[Driver | None] = relationship(back_populates="user", foreign_keys=[driver_id])


class RefreshToken(IdMixin, Base):
    __tablename__ = "refresh_tokens"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    family: Mapped[str] = mapped_column(String(36), index=True, default=new_id)  # rotation chain
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Depot(IdMixin, TimestampMixin, Base):
    __tablename__ = "depots"
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(10), default="depot")  # depot | hub
    address: Mapped[str] = mapped_column(Text, default="")
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Jakarta")
    opening_hours: Mapped[dict] = mapped_column(JSONType, default=dict)
    loading_docks: Mapped[int] = mapped_column(Integer, default=4)
    dock_minutes_per_vehicle: Mapped[int] = mapped_column(Integer, default=10)
    waves: Mapped[list] = mapped_column(JSONType, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class Vehicle(IdMixin, TimestampMixin, Base):
    __tablename__ = "vehicles"
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"), index=True)
    plate_number: Mapped[str] = mapped_column(String(20), unique=True)
    type: Mapped[str] = mapped_column(String(12))  # motorbike|car|van|cde|cdd|wingbox
    capacity_kg: Mapped[float] = mapped_column(Float)
    capacity_m3: Mapped[float] = mapped_column(Float)
    capacity_parcels: Mapped[int] = mapped_column(Integer)
    cost_per_km: Mapped[int] = mapped_column(Integer, default=0)
    cost_per_hour: Mapped[int] = mapped_column(Integer, default=0)
    fixed_cost: Mapped[int] = mapped_column(Integer, default=0)
    toll_allowed: Mapped[bool] = mapped_column(Boolean, default=False)
    compartments: Mapped[list] = mapped_column(JSONType, default=list)
    status: Mapped[str] = mapped_column(String(12), default="active")
    gps_device_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    home_site_id: Mapped[str | None] = mapped_column(ForeignKey("sites.id", ondelete="SET NULL"), nullable=True)

    depot: Mapped[Depot] = relationship()


class Driver(IdMixin, TimestampMixin, Base):
    __tablename__ = "drivers"
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    phone: Mapped[str] = mapped_column(String(32), default="")
    employee_code: Mapped[str | None] = mapped_column(String(40), unique=True, nullable=True)
    skills: Mapped[list] = mapped_column(JSONType, default=list)
    eligible_vehicle_types: Mapped[list] = mapped_column(JSONType, default=list)
    max_working_hours: Mapped[float] = mapped_column(Float, default=9.0)
    break_rules: Mapped[list] = mapped_column(JSONType, default=list)
    home_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    home_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    default_vehicle_id: Mapped[str | None] = mapped_column(ForeignKey("vehicles.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="active")
    home_site_id: Mapped[str | None] = mapped_column(ForeignKey("sites.id", ondelete="SET NULL"), nullable=True)  # QC riders
    consent_version: Mapped[str | None] = mapped_column(String(20), nullable=True)
    consent_accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    user: Mapped[User | None] = relationship(back_populates="driver", foreign_keys="User.driver_id", uselist=False)
    default_vehicle: Mapped[Vehicle | None] = relationship(foreign_keys=[default_vehicle_id])


class Shift(IdMixin, TimestampMixin, Base):
    __tablename__ = "shifts"
    __table_args__ = (Index("ix_shift_depot_date", "depot_id", "date"),)
    driver_id: Mapped[str] = mapped_column(ForeignKey("drivers.id", ondelete="CASCADE"), index=True)
    vehicle_id: Mapped[str | None] = mapped_column(ForeignKey("vehicles.id", ondelete="SET NULL"), nullable=True)
    depot_id: Mapped[str] = mapped_column(ForeignKey("depots.id"))
    date: Mapped[date] = mapped_column(Date)
    start_at: Mapped[datetime] = mapped_column(UTCDateTime)
    end_at: Mapped[datetime] = mapped_column(UTCDateTime)
    status: Mapped[str] = mapped_column(String(12), default="scheduled")
    actual_start_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    actual_end_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    unavailable_reason: Mapped[str | None] = mapped_column(Text, nullable=True)

    driver: Mapped[Driver] = relationship()
    vehicle: Mapped[Vehicle | None] = relationship()


class ServiceType(Base):
    __tablename__ = "service_types"
    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    name_id: Mapped[str] = mapped_column(String(100))
    name_en: Mapped[str] = mapped_column(String(100))
    cutoff_time: Mapped[str] = mapped_column(String(5), default="14:00")
    deadline_rule: Mapped[dict] = mapped_column(JSONType, default=dict)
    lateness_penalty_per_min: Mapped[int] = mapped_column(Integer, default=500)
    unserved_penalty: Mapped[int] = mapped_column(Integer, default=500_000)
    hard_deadline: Mapped[bool] = mapped_column(Boolean, default=False)
    required_skills: Mapped[list] = mapped_column(JSONType, default=list)
    allowed_vehicle_types: Mapped[list] = mapped_column(JSONType, default=list)
    dynamic_insertion: Mapped[bool] = mapped_column(Boolean, default=False)
    priority: Mapped[int] = mapped_column(Integer, default=5)
    color: Mapped[str] = mapped_column(String(9), default="#64748b")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    updated_by: Mapped[str | None] = mapped_column(String(255), nullable=True)


class ServiceTypeHistory(IdMixin, Base):
    __tablename__ = "service_type_history"
    code: Mapped[str] = mapped_column(String(32), index=True)
    version: Mapped[int] = mapped_column(Integer)
    changed_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    changed_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    before: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    after: Mapped[dict] = mapped_column(JSONType)


class RestrictionZone(IdMixin, TimestampMixin, Base):
    __tablename__ = "restriction_zones"
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(12))  # odd_even | truck_ban | no_entry
    polygon: Mapped[dict] = mapped_column(JSONType)
    vehicle_types: Mapped[list] = mapped_column(JSONType, default=list)
    schedule: Mapped[list] = mapped_column(JSONType, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class DriverTerritory(IdMixin, Base):
    """Stable H3 territories per driver (LG-FR-25)."""
    __tablename__ = "driver_territories"
    __table_args__ = (UniqueConstraint("driver_id", "h3", name="uq_territory_cell"),)
    driver_id: Mapped[str] = mapped_column(ForeignKey("drivers.id", ondelete="CASCADE"), index=True)
    h3: Mapped[str] = mapped_column(String(20))
    weight: Mapped[float] = mapped_column(Float, default=1.0)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class ConsentRecord(IdMixin, Base):
    __tablename__ = "consent_records"
    driver_id: Mapped[str] = mapped_column(ForeignKey("drivers.id", ondelete="CASCADE"), index=True)
    version: Mapped[str] = mapped_column(String(20))
    accepted_at: Mapped[datetime] = mapped_column(UTCDateTime)
    source: Mapped[str] = mapped_column(String(40), default="driver_app")


class AuditLog(IdMixin, Base):
    __tablename__ = "audit_log"
    at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    actor: Mapped[str | None] = mapped_column(String(255), nullable=True)
    action: Mapped[str] = mapped_column(String(80))
    entity_type: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    data: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
