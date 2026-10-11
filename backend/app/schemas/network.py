"""Network module request bodies (docs/API.md §10)."""
from __future__ import annotations

from datetime import date as Date
from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from app.schemas import Body, LatLngIn, OpenInterval, TempZone, VehicleType, Weekday, _hhmm

SiteKind = Literal["supplier", "dc", "cross_dock", "central_warehouse", "dark_store", "store"]
AbcClass = Literal["A", "B", "C"]


class ContactIn(Body):
    """Person notified about a site: DC PIC / manager, store head, supplier sales."""
    name: str = Field(min_length=1, max_length=120)
    role: Literal["pic", "manager"] = "pic"
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=255)


class WindowIn(Body):
    start: str
    end: str

    @model_validator(mode="after")
    def _v(self):
        _hhmm(self.start)
        _hhmm(self.end)
        if self.end <= self.start:
            raise ValueError("end must be after start")
        return self


class SiteIn(Body):
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=200)
    kind: SiteKind
    region: str | None = None
    address: str = ""
    location: LatLngIn
    timezone: str = "Asia/Jakarta"
    opening_hours: dict[Weekday, list[OpenInterval]] = {}
    receiving_windows: list[WindowIn] = []
    dock_count: int = Field(default=0, ge=0, le=200)
    storage_capacity_m3: float | None = Field(default=None, ge=0)
    temperature_zones: list[TempZone] = ["dry"]
    max_vehicle_type: VehicleType | None = None
    pickers: int = Field(default=0, ge=0, le=500)
    avg_pick_minutes: float = Field(default=4.0, gt=0, le=120)
    promise_minutes: int | None = Field(default=None, ge=5, le=240)
    throughput_cases_per_day: int | None = Field(default=None, ge=0)
    fixed_cost_per_day: int | None = Field(default=None, ge=0)
    contacts: list[ContactIn] = Field(default=[], max_length=20)
    is_active: bool = True


class SitePatch(Body):
    code: str | None = None
    name: str | None = None
    kind: SiteKind | None = None
    region: str | None = None
    address: str | None = None
    location: LatLngIn | None = None
    timezone: str | None = None
    opening_hours: dict[Weekday, list[OpenInterval]] | None = None
    receiving_windows: list[WindowIn] | None = None
    dock_count: int | None = Field(default=None, ge=0)
    storage_capacity_m3: float | None = None
    temperature_zones: list[TempZone] | None = None
    max_vehicle_type: VehicleType | None = None
    pickers: int | None = Field(default=None, ge=0)
    avg_pick_minutes: float | None = Field(default=None, gt=0)
    promise_minutes: int | None = Field(default=None, ge=5)
    throughput_cases_per_day: int | None = None
    fixed_cost_per_day: int | None = None
    contacts: list[ContactIn] | None = Field(default=None, max_length=20)
    is_active: bool | None = None


class SkuIn(Body):
    code: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=200)
    category: str = "general"
    temp_zone: TempZone = "dry"
    unit_weight_kg: float = Field(default=0.5, gt=0)
    unit_volume_m3: float = Field(default=0.001, gt=0)
    case_pack: int = Field(default=12, ge=1, le=10_000)
    price: int = Field(default=10_000, ge=0)
    unit_cost: int = Field(default=8_000, ge=0)
    is_active: bool = True
    substitutes: list[str] = []
    shelf_life_days: int | None = Field(default=None, ge=1, le=3650)
    allocation_controlled: bool = False
    abc_class: AbcClass | None = None


class SkuPatch(Body):
    name: str | None = None
    category: str | None = None
    temp_zone: TempZone | None = None
    unit_weight_kg: float | None = Field(default=None, gt=0)
    unit_volume_m3: float | None = Field(default=None, gt=0)
    case_pack: int | None = Field(default=None, ge=1)
    price: int | None = Field(default=None, ge=0)
    unit_cost: int | None = Field(default=None, ge=0)
    is_active: bool | None = None
    substitutes: list[str] | None = None
    shelf_life_days: int | None = Field(default=None, ge=1, le=3650)
    allocation_controlled: bool | None = None
    abc_class: AbcClass | None = None


class InventoryRowIn(Body):
    site_code: str
    sku_code: str
    on_hand: float = Field(ge=0)
    in_transit: float | None = Field(default=None, ge=0)
    shelf_capacity: float | None = Field(default=None, ge=0)


class InventoryIn(Body):
    source: Literal["wms", "erp", "manual"] = "wms"
    snapshot_at: datetime
    rows: list[InventoryRowIn] = Field(min_length=1, max_length=100_000)


class SalesRowIn(Body):
    site_code: str
    sku_code: str
    date: Date
    qty: float = Field(ge=0)
    promo: bool = False
    stockout: bool = False


class SalesIn(Body):
    rows: list[SalesRowIn] = Field(min_length=1, max_length=200_000)


class PromotionIn(Body):
    sku_code: str
    site_code: str | None = None
    region: str | None = None
    start: Date
    end: Date
    uplift: float = Field(gt=0, le=20)

    @model_validator(mode="after")
    def _v(self):
        if self.end < self.start:
            raise ValueError("end before start")
        return self


class CalendarEventIn(Body):
    """Anchors (`idul_fitri`, `ramadan_start`, `idul_adha`, `imlek`) correct a year's lunar date; period kinds
    (`payday`, `school_holiday`, `public_holiday`, `cuti_bersama`) and planner events (any lowercase key such as
    `promo_1212`) add a day; `truck_ban` / `dc_closed` are operational days without a demand weight."""
    date: Date
    kind: str = Field(min_length=2, max_length=20, pattern=r"^[a-z][a-z0-9_]{1,19}$")
    name: str = Field(min_length=1, max_length=120)


class ServiceAreaCellIn(Body):
    h3: str = Field(min_length=10, max_length=20)
    primary_site_id: str
    backup_site_id: str | None = None
    demand_weight: float | None = None


class ServiceAreasIn(Body):
    cells: list[ServiceAreaCellIn] = Field(min_length=1, max_length=20_000)


class AutoAreasIn(Body):
    site_kind: Literal["dark_store", "store", "dc"] = "dark_store"
    resolution: int = Field(default=8, ge=6, le=9)
    max_minutes: int = Field(default=20, ge=5, le=120)


class AssignmentOptimizeIn(Body):
    temp_zone: TempZone | None = None


class ApplyJobIn(Body):
    job_id: str


class DeliveryDaysOptimizeIn(Body):
    dc_id: str | None = None


class ForecastIn(Body):
    site_ids: list[str] | None = None
    sku_ids: list[str] | None = None
    start: Date
    horizon_days: int = Field(default=7, ge=1, le=60)


class ReplenishmentParamsIn(Body):
    cover_days: float | None = Field(default=None, gt=0, le=30)
    service_level: float | None = Field(default=None, ge=0.5, le=0.999)
    include_routing: bool | None = None
    time_limit_s: int | None = Field(default=None, ge=3, le=600)
    include_backhaul: bool | None = None
    ignore_delivery_days: bool | None = None  # deliver to every store, not only those scheduled that weekday
    sourcing_level: Literal[0, 1, 2] | None = None  # overrides the procurement policy for this plan


class ReplenishmentPlanIn(Body):
    kind: Literal["store_replenishment", "dark_store_restock"] = "store_replenishment"
    plan_date: Date
    delivery_date: Date
    source_site_ids: list[str] | None = None
    destination_site_ids: list[str] | None = None
    params: ReplenishmentParamsIn | None = None

    @model_validator(mode="after")
    def _v(self):
        if self.delivery_date < self.plan_date:
            raise ValueError("delivery_date must be on or after plan_date")
        return self


class ItemQty(Body):
    sku_code: str
    qty: float = Field(gt=0, le=1000)


class PromiseIn(Body):
    location: LatLngIn
    items: list[ItemQty] = []


class QcOrderIn(Body):
    external_ref: str = Field(min_length=1, max_length=100)
    location: LatLngIn
    items: list[ItemQty] = Field(min_length=1, max_length=100)
    missing_item_policy: Literal["substitute", "split", "reject"] | None = None


class QcStatusIn(Body):
    status: Literal["picking", "ready", "picked_up", "delivered", "cancelled"]
    reason: str | None = None


class RiderStatusIn(Body):
    status: Literal["idle", "offline"]
    site_id: str | None = None
    location: LatLngIn | None = None


class DispatchRunIn(Body):
    site_id: str | None = None


class ConditionsIn(Body):
    raining: bool
    rain_mm_h: float | None = Field(default=None, ge=0, le=200)
    peak_override: float | None = Field(default=None, ge=0.2, le=1.0)


class RebalanceIn(Body):
    horizon_min: int = Field(default=60, ge=15, le=240)


class RebalanceMove(Body):
    driver_id: str
    to_site_id: str


class RebalanceApplyIn(Body):
    moves: list[RebalanceMove] = Field(min_length=1)


class TransferSuggestIn(Body):
    sku_ids: list[str] | None = None
    site_ids: list[str] | None = None
    include_dc: bool = True   # also DC ↔ DC moves (only when no site filter is given)


class NewSiteIn(Body):
    name: str = Field(min_length=1, max_length=120)
    location: LatLngIn
    capacity: float | None = Field(default=None, ge=0)
    fixed_cost_per_day: int | None = Field(default=None, ge=0)


class MergeIn(Body):
    from_site_id: str
    into_site_id: str


class ScenarioParamsIn(Body):
    open_sites: list[NewSiteIn] = []
    close_site_ids: list[str] = []
    merge: list[MergeIn] = []
    reach_minutes: int = Field(default=30, ge=5, le=240)
    let_optimizer_choose: bool = False


class ScenarioIn(Body):
    name: str = Field(min_length=1, max_length=200)
    site_kind: Literal["dc", "dark_store"]
    params: ScenarioParamsIn


class FleetLoanIn(Body):
    vehicle_id: str
    to_site_id: str
    start_date: Date
    end_date: Date
    reason: str | None = None

    @model_validator(mode="after")
    def _v(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date before start_date")
        return self


# ------------------------------------------------------------------ procurement (docs/PROCUREMENT_USE_CASES.md)

class RiskThresholdIn(Body):
    critical: float = Field(ge=0.05, le=0.99)
    warning: float = Field(ge=0.01, le=0.95)

    @model_validator(mode="after")
    def _v(self):
        if self.warning >= self.critical:
            raise ValueError("warning must be below critical")
        return self


class PolicyPatch(Body):
    """Partial procurement policy; `null` resets a key to its default."""
    risk_interval_minutes: int | None = Field(default=None, ge=5, le=1440)
    risk_thresholds: dict[AbcClass, RiskThresholdIn] | None = None
    critical_on_expected_stockout: bool | None = None
    hysteresis: float | None = Field(default=None, ge=0, le=0.3)
    abc_split: list[float] | None = Field(default=None, min_length=2, max_length=2)
    trading_hours: dict[Literal["store", "dark_store"], list[str]] | None = None
    regular_arrival_time: str | None = None
    auto_request: bool | None = None
    service_level: float | None = Field(default=None, ge=0.5, le=0.999)
    emergency_lead_hours: dict[Literal["store", "dark_store"], float] | None = None
    needed_by_buffer_hours: float | None = Field(default=None, ge=0, le=48)
    loading_minutes: int | None = Field(default=None, ge=0, le=480)
    auto_approve_max_value: int | None = Field(default=None, ge=0)
    batch_cutoff_minutes: int | None = Field(default=None, ge=15, le=1440)
    ack_escalation_minutes: int | None = Field(default=None, ge=5, le=1440)
    notify_channels: list[Literal["whatsapp", "email"]] | None = None
    sourcing_level: Literal[0, 1, 2] | None = None
    single_source: bool | None = None
    cost_per_case_km: float | None = Field(default=None, ge=0)
    drop_cost: int | None = Field(default=None, ge=0)
    deviation_penalty_per_case: int | None = Field(default=None, ge=0)
    dc_safety_days: float | None = Field(default=None, ge=0, le=30)
    transfer_max_minutes: dict[Literal["store", "dark_store", "dc", "central_warehouse"], float] | None = None
    truck_ban_capacity_factor: float | None = Field(default=None, ge=0, le=1)
    backroom_factor: float | None = Field(default=None, ge=0, le=5)
    po_service_level: float | None = Field(default=None, ge=0.5, le=0.999)
    po_review_days: int | None = Field(default=None, ge=1, le=60)
    order_cost: int | None = Field(default=None, ge=0)
    holding_cost_rate: float | None = Field(default=None, ge=0.01, le=2)
    eoq_min_lot: bool | None = None
    shelf_life_sell_fraction: float | None = Field(default=None, ge=0.1, le=1)

    @model_validator(mode="after")
    def _v(self):
        for v in [self.regular_arrival_time] + [x for pair in (self.trading_hours or {}).values() for x in pair]:
            if v is not None:
                _hhmm(v)
        for pair in (self.trading_hours or {}).values():
            if len(pair) != 2 or pair[1] <= pair[0]:
                raise ValueError("trading hours need [open, close] with close after open")
        if self.abc_split is not None and not (0 < self.abc_split[0] < self.abc_split[1] < 1):
            raise ValueError("abc_split must be two increasing shares between 0 and 1")
        return self


class WeightOverrideIn(Body):
    category: str = Field(default="*", min_length=1, max_length=80)
    region: str = Field(default="*", min_length=1, max_length=80)
    factor: Literal["dow", "month", "event", "payday"]
    key: str = Field(min_length=1, max_length=40)
    override: float | None = Field(default=None, gt=0, le=10)


class WeightOverridesIn(Body):
    items: list[WeightOverrideIn] = Field(min_length=1, max_length=500)


class LearnIn(Body):
    years: int = Field(default=3, ge=1, le=5)


class RiskRunIn(Body):
    site_ids: list[str] | None = None


class RequestCreateIn(Body):
    site_id: str
    sku_id: str
    qty: int | None = Field(default=None, ge=1, le=1_000_000)   # units; computed when omitted
    needed_by: datetime | None = None
    note: str | None = Field(default=None, max_length=500)


class ReasonIn(Body):
    reason: str = Field(min_length=1, max_length=500)


class OptionalReasonIn(Body):
    reason: str | None = Field(default=None, max_length=500)


class DispatchIn(Body):
    source_site_id: str | None = None


class SourcingDemandIn(Body):
    site_id: str
    sku_id: str
    cases: int = Field(ge=1, le=100_000)


class SourcingIn(Body):
    plan_id: str | None = None
    demands: list[SourcingDemandIn] | None = Field(default=None, max_length=20_000)
    source_site_ids: list[str] | None = None


class PrebuildIn(Body):
    dc_id: str
    start: Date
    end: Date
    name: str | None = Field(default=None, max_length=120)
    event: str | None = Field(default=None, max_length=30)

    @model_validator(mode="after")
    def _v(self):
        if self.end < self.start:
            raise ValueError("end before start")
        if (self.end - self.start).days > 92:
            raise ValueError("the window may span at most 93 days")
        return self


class SupplierSkuIn(Body):
    supplier_id: str
    sku_id: str
    lead_time_days: float = Field(default=3.0, ge=0, le=180)
    lead_time_sd: float = Field(default=1.0, ge=0, le=90)
    moq: int = Field(default=0, ge=0)
    pack: int | None = Field(default=None, ge=1)
    price: int | None = Field(default=None, ge=0)
    order_weekdays: list[Weekday] = []
    dc_ids: list[str] = []
    is_primary: bool = True
    is_active: bool = True


class SupplierSkusIn(Body):
    items: list[SupplierSkuIn] = Field(min_length=1, max_length=5_000)


class PoSuggestIn(Body):
    dc_ids: list[str] | None = None
    supplier_ids: list[str] | None = None
    force: bool = False      # also suppliers whose order day is not today and whose stock is above reorder point


class PoLineQtyIn(Body):
    sku_id: str
    qty: float = Field(ge=0)


class PoPatch(Body):
    lines: list[PoLineQtyIn] | None = None
    note: str | None = Field(default=None, max_length=1000)


class PoReceiveIn(Body):
    lines: list[PoLineQtyIn] = Field(min_length=1)
    received_date: Date | None = None
