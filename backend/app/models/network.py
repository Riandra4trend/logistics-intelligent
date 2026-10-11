"""Network module: sites, SKUs, inventory, demand, service areas, replenishment, quick commerce, scenarios,
procurement (seasonality weights, stock-out risk, emergency requests, supplier catalog, purchase orders)."""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.timeutil import utcnow
from app.models.base import Base, IdMixin, JSONType, TimestampMixin, UTCDateTime

# emergency requests that still block a new one for the same site × SKU (docs/PROCUREMENT_USE_CASES.md UC-03)
OPEN_REQUEST_STATUSES = ("requested", "pending_approval", "approved", "dispatched", "unfulfillable")
_OPEN_REQUEST_SQL = text("status IN ('requested', 'pending_approval', 'approved', 'dispatched', 'unfulfillable')")


class Site(IdMixin, TimestampMixin, Base):
    __tablename__ = "sites"
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(20), index=True)
    region: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    address: Mapped[str] = mapped_column(Text, default="")
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Jakarta")
    opening_hours: Mapped[dict] = mapped_column(JSONType, default=dict)
    receiving_windows: Mapped[list] = mapped_column(JSONType, default=list)
    dock_count: Mapped[int] = mapped_column(Integer, default=0)
    storage_capacity_m3: Mapped[float | None] = mapped_column(Float, nullable=True)
    temperature_zones: Mapped[list] = mapped_column(JSONType, default=list)
    max_vehicle_type: Mapped[str | None] = mapped_column(String(12), nullable=True)
    pickers: Mapped[int] = mapped_column(Integer, default=0)
    avg_pick_minutes: Mapped[float] = mapped_column(Float, default=4.0)
    promise_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    throughput_cases_per_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fixed_cost_per_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # people notified about this site: [{name, role: 'pic'|'manager', phone, email}] (DC PIC, store head, supplier)
    contacts: Mapped[list] = mapped_column(JSONType, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class Sku(IdMixin, Base):
    __tablename__ = "skus"
    code: Mapped[str] = mapped_column(String(60), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    category: Mapped[str] = mapped_column(String(80), default="general", index=True)
    temp_zone: Mapped[str] = mapped_column(String(8), default="dry")
    unit_weight_kg: Mapped[float] = mapped_column(Float, default=0.5)
    unit_volume_m3: Mapped[float] = mapped_column(Float, default=0.001)
    case_pack: Mapped[int] = mapped_column(Integer, default=12)
    price: Mapped[int] = mapped_column(Integer, default=10_000)
    unit_cost: Mapped[int] = mapped_column(Integer, default=8_000)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    substitutes: Mapped[list] = mapped_column(JSONType, default=list)
    shelf_life_days: Mapped[int | None] = mapped_column(Integer, nullable=True)   # perishables: caps order quantities
    allocation_controlled: Mapped[bool] = mapped_column(Boolean, default=False)  # e.g. regulated-price items: never auto-approved
    abc_class: Mapped[str | None] = mapped_column(String(1), nullable=True)      # manual override of the computed ABC class


class InventoryLevel(IdMixin, Base):
    __tablename__ = "inventory_levels"
    __table_args__ = (UniqueConstraint("site_id", "sku_id", name="uq_inventory_site_sku"),)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id", ondelete="CASCADE"), index=True)
    on_hand: Mapped[float] = mapped_column(Float, default=0)
    in_transit: Mapped[float] = mapped_column(Float, default=0)
    reserved: Mapped[float] = mapped_column(Float, default=0)
    shelf_capacity: Mapped[float | None] = mapped_column(Float, nullable=True)
    snapshot_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    source: Mapped[str] = mapped_column(String(12), default="manual")


class SalesHistory(IdMixin, Base):
    __tablename__ = "sales_history"
    __table_args__ = (UniqueConstraint("site_id", "sku_id", "date", name="uq_sales_day"),
                      Index("ix_sales_site_sku", "site_id", "sku_id"), Index("ix_sales_date", "date"))
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"))
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id", ondelete="CASCADE"))
    date: Mapped[date] = mapped_column(Date)
    qty: Mapped[float] = mapped_column(Float)
    promo: Mapped[bool] = mapped_column(Boolean, default=False)
    stockout: Mapped[bool] = mapped_column(Boolean, default=False)


class Promotion(IdMixin, Base):
    __tablename__ = "promotions"
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id", ondelete="CASCADE"), index=True)
    site_id: Mapped[str | None] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), nullable=True)
    region: Mapped[str | None] = mapped_column(String(80), nullable=True)
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date] = mapped_column(Date)
    uplift: Mapped[float] = mapped_column(Float, default=1.3)


class CalendarEvent(IdMixin, Base):
    __tablename__ = "calendar_events"
    __table_args__ = (UniqueConstraint("date", "kind", name="uq_calendar_day_kind"),)
    date: Mapped[date] = mapped_column(Date, index=True)
    kind: Mapped[str] = mapped_column(String(20))
    name: Mapped[str] = mapped_column(String(120))


class ServiceAreaCell(Base):
    __tablename__ = "service_area_cells"
    h3: Mapped[str] = mapped_column(String(20), primary_key=True)
    site_kind: Mapped[str] = mapped_column(String(20), primary_key=True)
    primary_site_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    backup_site_id: Mapped[str | None] = mapped_column(ForeignKey("sites.id", ondelete="SET NULL"), nullable=True)
    demand_weight: Mapped[float | None] = mapped_column(Float, nullable=True)


class StoreAssignment(IdMixin, Base):
    __tablename__ = "store_assignments"
    __table_args__ = (UniqueConstraint("store_id", "temp_zone", name="uq_store_zone"),)
    store_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    temp_zone: Mapped[str] = mapped_column(String(8))
    dc_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    locked: Mapped[bool] = mapped_column(Boolean, default=False)
    effective_from: Mapped[date] = mapped_column(Date)


class DeliverySchedule(Base):
    __tablename__ = "delivery_schedules"
    store_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), primary_key=True)
    weekdays: Mapped[list] = mapped_column(JSONType, default=list)
    frequency: Mapped[int] = mapped_column(Integer, default=7)
    locked: Mapped[bool] = mapped_column(Boolean, default=False)


class FleetLoan(IdMixin, Base):
    __tablename__ = "fleet_loans"
    vehicle_id: Mapped[str] = mapped_column(ForeignKey("vehicles.id", ondelete="CASCADE"), index=True)
    from_site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    to_site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), default="requested")
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    requested_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Forecast(IdMixin, Base):
    __tablename__ = "forecasts"
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    model: Mapped[str] = mapped_column(String(60))
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    metrics: Mapped[dict] = mapped_column(JSONType, default=dict)


class ForecastPoint(Base):
    __tablename__ = "forecast_points"
    __table_args__ = (Index("ix_fp_lookup", "forecast_id", "site_id", "sku_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    forecast_id: Mapped[str] = mapped_column(ForeignKey("forecasts.id", ondelete="CASCADE"))
    site_id: Mapped[str] = mapped_column(String(36))
    sku_id: Mapped[str] = mapped_column(String(36))
    date: Mapped[date] = mapped_column(Date)
    qty: Mapped[float] = mapped_column(Float)
    lo: Mapped[float] = mapped_column(Float)
    hi: Mapped[float] = mapped_column(Float)


class ReplenishmentPlan(IdMixin, Base):
    __tablename__ = "replenishment_plans"
    kind: Mapped[str] = mapped_column(String(24))
    plan_date: Mapped[date] = mapped_column(Date, index=True)
    delivery_date: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(12), default="queued")
    source_site_ids: Mapped[list] = mapped_column(JSONType, default=list)
    destination_site_ids: Mapped[list] = mapped_column(JSONType, default=list)
    job_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    metrics: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    unserved: Mapped[list] = mapped_column(JSONType, default=list)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_source: Mapped[str | None] = mapped_column(String(10), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(255), nullable=True)

    trips: Mapped[list[TruckTrip]] = relationship(order_by="TruckTrip.departure_at", cascade="all, delete-orphan")


class ReplenishmentLine(IdMixin, Base):
    __tablename__ = "replenishment_lines"
    __table_args__ = (Index("ix_rl_plan_dest", "plan_id", "destination_id"),)
    plan_id: Mapped[str] = mapped_column(ForeignKey("replenishment_plans.id", ondelete="CASCADE"))
    destination_id: Mapped[str] = mapped_column(String(36))
    sku_id: Mapped[str] = mapped_column(String(36))
    source_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    temp_zone: Mapped[str] = mapped_column(String(8))
    forecast: Mapped[float] = mapped_column(Float)
    safety_stock: Mapped[float] = mapped_column(Float)
    on_hand: Mapped[float] = mapped_column(Float)
    in_transit: Mapped[float] = mapped_column(Float)
    raw_qty: Mapped[float] = mapped_column(Float)
    cases: Mapped[int] = mapped_column(Integer)
    qty: Mapped[int] = mapped_column(Integer)
    capped_by_shelf: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)


class TruckTrip(IdMixin, Base):
    __tablename__ = "truck_trips"
    plan_id: Mapped[str] = mapped_column(ForeignKey("replenishment_plans.id", ondelete="CASCADE"), index=True)
    source_site_id: Mapped[str] = mapped_column(String(36))
    vehicle_id: Mapped[str] = mapped_column(String(36))
    trip_no: Mapped[int] = mapped_column(Integer, default=1)
    dock: Mapped[int | None] = mapped_column(Integer, nullable=True)
    load_start_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    departure_at: Mapped[datetime] = mapped_column(UTCDateTime)
    return_at: Mapped[datetime] = mapped_column(UTCDateTime)
    distance_m: Mapped[int] = mapped_column(Integer, default=0)
    duration_s: Mapped[int] = mapped_column(Integer, default=0)
    cost: Mapped[int] = mapped_column(Integer, default=0)
    fill: Mapped[dict] = mapped_column(JSONType, default=dict)
    stops: Mapped[list] = mapped_column(JSONType, default=list)
    load_sequence: Mapped[list] = mapped_column(JSONType, default=list)
    geometry: Mapped[str | None] = mapped_column(Text, nullable=True)
    cases_total: Mapped[int] = mapped_column(Integer, default=0)


class QcOrder(IdMixin, Base):
    __tablename__ = "qc_orders"
    __table_args__ = (Index("ix_qc_site_status", "dark_store_id", "status"),)
    external_ref: Mapped[str] = mapped_column(String(100), unique=True)
    status: Mapped[str] = mapped_column(String(12), default="received")
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    area_h3: Mapped[str] = mapped_column(String(20))
    items: Mapped[list] = mapped_column(JSONType, default=list)
    dark_store_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    parent_order_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    promise_minutes: Mapped[int] = mapped_column(Integer, default=20)
    promised_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    eta_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    ready_eta_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    rider_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    batch_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    allocation: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    reserved: Mapped[bool] = mapped_column(Boolean, default=False)
    reject_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    stockout_cancel: Mapped[bool] = mapped_column(Boolean, default=False)
    on_time: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    allocated_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    picking_started_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    ready_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    picked_up_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class QcBatch(IdMixin, Base):
    __tablename__ = "qc_batches"
    site_id: Mapped[str] = mapped_column(String(36), index=True)
    rider_id: Mapped[str] = mapped_column(String(36))
    order_ids: Mapped[list] = mapped_column(JSONType, default=list)
    sequence: Mapped[list] = mapped_column(JSONType, default=list)
    status: Mapped[str] = mapped_column(String(12), default="assigned")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    departed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    est_return_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    total_distance_m: Mapped[int] = mapped_column(Integer, default=0)


class RiderState(Base):
    __tablename__ = "rider_states"
    driver_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    site_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(12), default="offline")
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    batch_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    available_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    online_since: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    orders_today: Mapped[int] = mapped_column(Integer, default=0)
    counter_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class QcConditions(Base):
    __tablename__ = "qc_conditions"
    id: Mapped[str] = mapped_column(String(20), primary_key=True, default="global")
    raining: Mapped[bool] = mapped_column(Boolean, default=False)
    rain_mm_h: Mapped[float] = mapped_column(Float, default=0.0)
    peak_override: Mapped[float | None] = mapped_column(Float, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class TransferSuggestion(IdMixin, Base):
    __tablename__ = "transfer_suggestions"
    from_site_id: Mapped[str] = mapped_column(String(36))
    to_site_id: Mapped[str] = mapped_column(String(36))
    sku_id: Mapped[str] = mapped_column(String(36))
    qty: Mapped[int] = mapped_column(Integer)
    transfer_cost: Mapped[int] = mapped_column(Integer)
    expected_lost_sales: Mapped[int] = mapped_column(Integer)
    saving: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(10), default="suggested", index=True)
    trigger: Mapped[str] = mapped_column(String(10), default="manual")   # manual | auto (emergency fallback, UC-05)
    request_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    details: Mapped[dict] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    decided_by: Mapped[str | None] = mapped_column(String(255), nullable=True)


class NetworkScenario(IdMixin, Base):
    __tablename__ = "network_scenarios"
    name: Mapped[str] = mapped_column(String(200))
    site_kind: Mapped[str] = mapped_column(String(12))
    status: Mapped[str] = mapped_column(String(12), default="queued")
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    baseline: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    result: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    explanation_source: Mapped[str | None] = mapped_column(String(10), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    job_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# ------------------------------------------------------------------ procurement & stock-out prevention
# (docs/PROCUREMENT_USE_CASES.md: UC-01 seasonality, UC-02 risk, UC-03 requests, UC-06 pre-build, UC-07 POs)

class NetworkSetting(Base):
    """Small key → JSON settings store (e.g. the procurement policy each retail client tunes)."""
    __tablename__ = "network_settings"
    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONType, default=dict)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    updated_by: Mapped[str | None] = mapped_column(String(255), nullable=True)


class SeasonalityWeight(IdMixin, Base):
    """Demand weight per scope (category × region, '*' = all) and factor: dow, month, event offset, payday."""
    __tablename__ = "seasonality_weights"
    __table_args__ = (UniqueConstraint("category", "region", "factor", "key", name="uq_seasonality_key"),)
    category: Mapped[str] = mapped_column(String(80), default="*")
    region: Mapped[str] = mapped_column(String(80), default="*")
    factor: Mapped[str] = mapped_column(String(10))            # dow | month | event | payday
    key: Mapped[str] = mapped_column(String(40))               # 'sat', '12', 'lebaran:-3', 'payday'
    weight: Mapped[float] = mapped_column(Float)               # effective: override, else learned, else prior
    prior: Mapped[float] = mapped_column(Float, default=1.0)   # built-in default or the parent scope weight
    raw: Mapped[float | None] = mapped_column(Float, nullable=True)       # learned, before shrinkage
    learned: Mapped[float | None] = mapped_column(Float, nullable=True)   # after shrinkage toward the prior
    override: Mapped[float | None] = mapped_column(Float, nullable=True)  # planner value
    n_obs: Mapped[int] = mapped_column(Integer, default=0)
    source: Mapped[str] = mapped_column(String(10), default="default")    # learned | default | override
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    updated_by: Mapped[str | None] = mapped_column(String(255), nullable=True)


class StockoutRisk(IdMixin, Base):
    """One episode of stock-out risk for a site × SKU: opened when it becomes WARNING/CRITICAL, updated by every
    monitor run, resolved when the risk clears (with hysteresis)."""
    __tablename__ = "stockout_risks"
    __table_args__ = (Index("ix_risk_site_sku_status", "site_id", "sku_id", "status"),
                      Index("ix_risk_status_severity", "status", "severity"))
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"))
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(10), default="open")          # open | resolved
    severity: Mapped[str] = mapped_column(String(10), default="warning")     # critical | warning | ok
    abc_class: Mapped[str] = mapped_column(String(1), default="B")
    p_stockout: Mapped[float] = mapped_column(Float, default=0.0)
    peak_p: Mapped[float] = mapped_column(Float, default=0.0)
    available: Mapped[float] = mapped_column(Float, default=0.0)             # A = on hand − reserved + inbound
    on_hand: Mapped[float] = mapped_column(Float, default=0.0)
    inbound: Mapped[float] = mapped_column(Float, default=0.0)
    mu_t: Mapped[float] = mapped_column(Float, default=0.0)
    sigma_t: Mapped[float] = mapped_column(Float, default=0.0)
    window_days: Mapped[float] = mapped_column(Float, default=0.0)
    next_delivery_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    stockout_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    expected_short: Mapped[float] = mapped_column(Float, default=0.0)
    lost_value: Mapped[int] = mapped_column(Integer, default=0)
    method: Mapped[str] = mapped_column(String(8), default="normal")         # normal | poisson | negbin
    stale: Mapped[bool] = mapped_column(Boolean, default=False)
    breakdown: Mapped[dict] = mapped_column(JSONType, default=dict)
    request_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    opened_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    first_critical_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    computed_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class ReplenishmentRequest(IdMixin, Base):
    """Emergency (outside the regular schedule) or manual request to ship one SKU to one merchant (UC-03)."""
    __tablename__ = "replenishment_requests"
    __table_args__ = (Index("ix_rr_status", "status"), Index("ix_rr_site_sku", "site_id", "sku_id"),
                      Index("uq_rr_open_site_sku", "site_id", "sku_id", unique=True, sqlite_where=_OPEN_REQUEST_SQL,
                            postgresql_where=_OPEN_REQUEST_SQL))
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"))
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id", ondelete="CASCADE"))
    source_site_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    qty: Mapped[int] = mapped_column(Integer, default=0)
    cases: Mapped[int] = mapped_column(Integer, default=0)
    case_pack: Mapped[int] = mapped_column(Integer, default=1)
    value: Mapped[int] = mapped_column(Integer, default=0)                     # qty × unit cost (IDR)
    urgency: Mapped[str] = mapped_column(String(10), default="critical")      # critical | warning | manual
    status: Mapped[str] = mapped_column(String(16), default="requested")
    needed_by: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    eta: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    late: Mapped[bool] = mapped_column(Boolean, default=False)
    auto_approved: Mapped[bool] = mapped_column(Boolean, default=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    message: Mapped[str] = mapped_column(Text, default="")
    breakdown: Mapped[dict] = mapped_column(JSONType, default=dict)
    sourcing: Mapped[dict] = mapped_column(JSONType, default=dict)
    risk_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    plan_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    transfer_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by: Mapped[str] = mapped_column(String(255), default="system")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    acknowledged_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    escalated_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    dispatched_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class SupplierSku(IdMixin, Base):
    """Supplier catalog per SKU: lead time (mean and spread, learned from receipts), MOQ, order multiple, price."""
    __tablename__ = "supplier_skus"
    __table_args__ = (UniqueConstraint("supplier_id", "sku_id", name="uq_supplier_sku"),)
    supplier_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id", ondelete="CASCADE"), index=True)
    lead_time_days: Mapped[float] = mapped_column(Float, default=3.0)
    lead_time_sd: Mapped[float] = mapped_column(Float, default=1.0)
    lead_time_samples: Mapped[int] = mapped_column(Integer, default=0)
    moq: Mapped[int] = mapped_column(Integer, default=0)                      # units
    pack: Mapped[int | None] = mapped_column(Integer, nullable=True)           # order multiple in units (case / pallet)
    price: Mapped[int | None] = mapped_column(Integer, nullable=True)          # purchase price per unit
    order_weekdays: Mapped[list] = mapped_column(JSONType, default=list)      # empty = any day
    dc_ids: Mapped[list] = mapped_column(JSONType, default=list)              # empty = every DC / central warehouse
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class PurchaseOrder(IdMixin, Base):
    __tablename__ = "purchase_orders"
    __table_args__ = (Index("ix_po_status", "status"),)
    code: Mapped[str] = mapped_column(String(30), unique=True)
    supplier_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    dc_id: Mapped[str] = mapped_column(ForeignKey("sites.id"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="suggested")
    trigger: Mapped[str] = mapped_column(String(16), default="review")       # review | reorder_point | manual
    order_date: Mapped[date] = mapped_column(Date)
    expected_date: Mapped[date] = mapped_column(Date)
    received_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    total_value: Mapped[int] = mapped_column(Integer, default=0)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str] = mapped_column(String(255), default="system")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    approved_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    lines: Mapped[list[PurchaseOrderLine]] = relationship(cascade="all, delete-orphan",
                                                          order_by="PurchaseOrderLine.sku_id")


class PurchaseOrderLine(IdMixin, Base):
    __tablename__ = "purchase_order_lines"
    po_id: Mapped[str] = mapped_column(ForeignKey("purchase_orders.id", ondelete="CASCADE"), index=True)
    sku_id: Mapped[str] = mapped_column(String(36), index=True)
    qty: Mapped[int] = mapped_column(Integer)
    received_qty: Mapped[float] = mapped_column(Float, default=0.0)
    unit_price: Mapped[int] = mapped_column(Integer, default=0)
    breakdown: Mapped[dict] = mapped_column(JSONType, default=dict)


class StaffNotification(IdMixin, Base):
    """WhatsApp / e-mail messages to staff and partners (DC PIC, store head, supplier); log provider by default."""
    __tablename__ = "staff_notifications"
    site_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    channel: Mapped[str] = mapped_column(String(10))                          # whatsapp | email
    provider: Mapped[str] = mapped_column(String(10), default="log")          # log (recorded only) | meta | smtp
    recipient: Mapped[str] = mapped_column(String(255))
    contact_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    template: Mapped[str] = mapped_column(String(40))
    subject: Mapped[str] = mapped_column(String(255), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(10), default="queued")         # queued | sent | failed | skipped
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    ref_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    ref_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class PrebuildPlan(IdMixin, Base):
    """Peak-season pre-build for one DC (UC-06): lot-sizing LP result; an applied plan adds pull-forward
    quantities to regular replenishment and DC stock needs to purchase-order suggestions."""
    __tablename__ = "prebuild_plans"
    dc_id: Mapped[str] = mapped_column(ForeignKey("sites.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    event: Mapped[str | None] = mapped_column(String(30), nullable=True)
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(12), default="queued")  # queued|running|completed|failed|active|archived
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    result: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    job_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    applied_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    applied_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
