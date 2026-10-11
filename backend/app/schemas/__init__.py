"""Request bodies (docs/API.md). Responses are produced by app.services.serializers."""
from __future__ import annotations

import re
from datetime import date as Date
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

VehicleType = Literal["motorbike", "car", "van", "cde", "cdd", "wingbox"]
Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
Role = Literal["admin", "ops_manager", "dispatcher", "cs", "fleet_admin", "driver"]
AddressType = Literal["house", "apartment", "mall", "office", "shop", "warehouse", "other"]
TempZone = Literal["dry", "chilled", "frozen"]
_HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$|^24:00$")


def _hhmm(v: str) -> str:
    if not isinstance(v, str) or not _HHMM.match(v.strip()):
        raise ValueError("expected HH:MM")
    return v.strip()


class Body(BaseModel):
    # unknown keys are ignored (clients may echo read-only fields such as id / created_at back)
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


class LatLngIn(Body):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


# ------------------------------------------------------------------ auth / users

class LoginIn(Body):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=200)


class RefreshIn(Body):
    refresh_token: str = Field(max_length=512)  # malformed tokens get 401 invalid_token, not 422


class MePatch(Body):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    locale: Literal["id", "en"] | None = None
    current_password: str | None = None
    new_password: str | None = Field(default=None, min_length=8, max_length=200)


class UserCreate(Body):
    email: str = Field(min_length=3, max_length=255)
    name: str = Field(min_length=1, max_length=200)
    role: Role
    password: str = Field(min_length=8, max_length=200)
    depot_ids: list[str] = []
    driver_id: str | None = None
    locale: Literal["id", "en"] = "id"


class UserPatch(Body):
    email: str | None = Field(default=None, min_length=3, max_length=255)
    name: str | None = None
    role: Role | None = None
    password: str | None = Field(default=None, min_length=8)
    depot_ids: list[str] | None = None
    driver_id: str | None = None
    locale: Literal["id", "en"] | None = None
    is_active: bool | None = None


# ------------------------------------------------------------------ master data

class OpenInterval(Body):
    open: str
    close: str

    @field_validator("open", "close")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)

    @model_validator(mode="after")
    def _order(self):
        if self.close <= self.open:
            raise ValueError("close must be after open")
        return self


class WaveTemplateIn(Body):
    name: str = Field(min_length=1, max_length=60)
    cutoff: str
    start: str

    @field_validator("cutoff", "start")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)


class DepotIn(Body):
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=200)
    kind: Literal["depot", "hub"] = "depot"
    address: str = ""
    location: LatLngIn
    timezone: str = "Asia/Jakarta"
    opening_hours: dict[Weekday, list[OpenInterval]] = {}
    loading_docks: int = Field(default=4, ge=0, le=200)
    dock_minutes_per_vehicle: int = Field(default=10, ge=0, le=240)
    waves: list[WaveTemplateIn] = []
    is_active: bool = True

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v):
        from zoneinfo import ZoneInfo
        try:
            ZoneInfo(v)
        except Exception as exc:
            raise ValueError("unknown timezone") from exc
        return v


class DepotPatch(Body):
    code: str | None = None
    name: str | None = None
    kind: Literal["depot", "hub"] | None = None
    address: str | None = None
    location: LatLngIn | None = None
    timezone: str | None = None
    opening_hours: dict[Weekday, list[OpenInterval]] | None = None
    loading_docks: int | None = Field(default=None, ge=0, le=200)
    dock_minutes_per_vehicle: int | None = Field(default=None, ge=0, le=240)
    waves: list[WaveTemplateIn] | None = None
    is_active: bool | None = None


class CompartmentIn(Body):
    zone: TempZone
    capacity_kg: float = Field(gt=0)
    capacity_m3: float = Field(gt=0)


class VehicleIn(Body):
    depot_id: str
    plate_number: str = Field(min_length=2, max_length=20)
    type: VehicleType
    capacity_kg: float = Field(gt=0, le=40_000)
    capacity_m3: float = Field(gt=0, le=120)
    capacity_parcels: int = Field(gt=0, le=10_000)
    cost_per_km: int = Field(default=0, ge=0)
    cost_per_hour: int = Field(default=0, ge=0)
    fixed_cost: int = Field(default=0, ge=0)
    toll_allowed: bool = False
    compartments: list[CompartmentIn] = []
    status: Literal["active", "maintenance", "inactive"] = "active"
    gps_device_id: str | None = None
    home_site_id: str | None = None

    @field_validator("plate_number")
    @classmethod
    def _plate(cls, v):
        return re.sub(r"\s+", " ", v.upper())


class VehiclePatch(Body):
    depot_id: str | None = None
    plate_number: str | None = None
    type: VehicleType | None = None
    capacity_kg: float | None = Field(default=None, gt=0)
    capacity_m3: float | None = Field(default=None, gt=0)
    capacity_parcels: int | None = Field(default=None, gt=0)
    cost_per_km: int | None = Field(default=None, ge=0)
    cost_per_hour: int | None = Field(default=None, ge=0)
    fixed_cost: int | None = Field(default=None, ge=0)
    toll_allowed: bool | None = None
    compartments: list[CompartmentIn] | None = None
    status: Literal["active", "maintenance", "inactive"] | None = None
    gps_device_id: str | None = None
    home_site_id: str | None = None


class BreakRuleIn(Body):
    name: str = Field(min_length=1, max_length=60)
    earliest_start: str
    latest_end: str
    duration_min: int = Field(ge=5, le=240)
    weekdays: list[Weekday] = []

    @field_validator("earliest_start", "latest_end")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)

    @model_validator(mode="after")
    def _fits(self):
        sh, sm = map(int, self.earliest_start.split(":"))
        eh, em = map(int, self.latest_end.split(":"))
        if (eh * 60 + em) - (sh * 60 + sm) < self.duration_min:
            raise ValueError("break window shorter than its duration")
        return self


class LoginCreate(Body):
    email: str
    password: str = Field(min_length=8)


class DriverIn(Body):
    depot_id: str
    name: str = Field(min_length=1, max_length=200)
    phone: str = ""
    employee_code: str | None = None
    skills: list[str] = []
    eligible_vehicle_types: list[VehicleType] = []
    max_working_hours: float = Field(default=9.0, gt=0, le=16)
    break_rules: list[BreakRuleIn] = []
    home_area: LatLngIn | None = None
    default_vehicle_id: str | None = None
    status: Literal["active", "inactive"] = "active"
    create_login: LoginCreate | None = None


class DriverPatch(Body):
    depot_id: str | None = None
    name: str | None = None
    phone: str | None = None
    employee_code: str | None = None
    skills: list[str] | None = None
    eligible_vehicle_types: list[VehicleType] | None = None
    max_working_hours: float | None = Field(default=None, gt=0, le=16)
    break_rules: list[BreakRuleIn] | None = None
    home_area: LatLngIn | None = None
    default_vehicle_id: str | None = None
    status: Literal["active", "inactive"] | None = None


class ShiftIn(Body):
    driver_id: str
    vehicle_id: str | None = None
    date: Date
    start_time: str
    end_time: str

    @field_validator("start_time", "end_time")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)


class ShiftBulkIn(Body):
    driver_ids: list[str] = Field(min_length=1, max_length=500)
    dates: list[Date] = Field(min_length=1, max_length=62)
    start_time: str
    end_time: str
    vehicle_by_driver: dict[str, str | None] = {}

    @field_validator("start_time", "end_time")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)


class ShiftPatch(Body):
    vehicle_id: str | None = None
    date: Date | None = None
    start_time: str | None = None
    end_time: str | None = None
    status: Literal["scheduled", "on_duty", "on_break", "off_duty", "cancelled", "unavailable"] | None = None

    @field_validator("start_time", "end_time")
    @classmethod
    def _v(cls, v):
        return None if v is None else _hhmm(v)


class DeadlineRuleIn(Body):
    kind: Literal["same_day", "next_day", "within_hours", "customer_window"]
    by: str | None = None
    hours: float | None = Field(default=None, gt=0, le=168)

    @model_validator(mode="after")
    def _check(self):
        if self.kind in ("same_day", "next_day"):
            if not self.by:
                raise ValueError("'by' (HH:MM) is required")
            _hhmm(self.by)
        if self.kind == "within_hours" and not self.hours:
            raise ValueError("'hours' is required")
        return self


class ServiceTypeIn(Body):
    code: str = Field(pattern=r"^[a-z0-9_]{2,32}$")
    name_id: str
    name_en: str
    cutoff_time: str = "14:00"
    deadline_rule: DeadlineRuleIn
    lateness_penalty_per_min: int = Field(ge=0, le=10_000_000)
    unserved_penalty: int = Field(ge=0, le=1_000_000_000)
    hard_deadline: bool = False
    required_skills: list[str] = []
    allowed_vehicle_types: list[VehicleType] = []
    dynamic_insertion: bool = False
    priority: int = Field(default=5, ge=1, le=10)
    color: str = Field(default="#64748b", pattern=r"^#[0-9a-fA-F]{6}$")
    is_active: bool = True

    @field_validator("cutoff_time")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)


class ServiceTypePatch(Body):
    expected_version: int | None = None  # 409 version_conflict when someone else saved in between
    name_id: str | None = None
    name_en: str | None = None
    cutoff_time: str | None = None
    deadline_rule: DeadlineRuleIn | None = None
    lateness_penalty_per_min: int | None = Field(default=None, ge=0)
    unserved_penalty: int | None = Field(default=None, ge=0)
    hard_deadline: bool | None = None
    required_skills: list[str] | None = None
    allowed_vehicle_types: list[VehicleType] | None = None
    dynamic_insertion: bool | None = None
    priority: int | None = Field(default=None, ge=1, le=10)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    is_active: bool | None = None

    @field_validator("cutoff_time")
    @classmethod
    def _v(cls, v):
        return None if v is None else _hhmm(v)


class ScheduleIn(Body):
    weekdays: list[Weekday] = []
    start: str
    end: str

    @field_validator("start", "end")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)


class PolygonIn(Body):
    type: Literal["Polygon"]
    coordinates: list[list[list[float]]]

    @model_validator(mode="after")
    def _ring(self):
        if not self.coordinates or len(self.coordinates[0]) < 4:
            raise ValueError("polygon needs at least 4 positions (closed ring)")
        ring = self.coordinates[0]
        if ring[0] != ring[-1]:
            ring.append(list(ring[0]))
        for p in ring:
            if len(p) < 2 or not (-180 <= p[0] <= 180 and -90 <= p[1] <= 90):
                raise ValueError("invalid [lng, lat] position")
        return self


class ZoneIn(Body):
    name: str = Field(min_length=1, max_length=200)
    kind: Literal["odd_even", "truck_ban", "no_entry"]
    polygon: PolygonIn
    vehicle_types: list[VehicleType] = []
    schedule: list[ScheduleIn] = []
    is_active: bool = True
    notes: str | None = None


class ZonePatch(Body):
    name: str | None = None
    kind: Literal["odd_even", "truck_ban", "no_entry"] | None = None
    polygon: PolygonIn | None = None
    vehicle_types: list[VehicleType] | None = None
    schedule: list[ScheduleIn] | None = None
    is_active: bool | None = None
    notes: str | None = None


class ReasonIn(Body):
    reason: str = Field(min_length=1, max_length=500)
    location: LatLngIn | None = None
    occurred_at: datetime | None = None
    from_: datetime | None = Field(default=None, alias="from")

    model_config = ConfigDict(extra="ignore", populate_by_name=True)


# ------------------------------------------------------------------ orders

class LocationIn(Body):
    address: str = Field(min_length=3, max_length=500)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    address_type: AddressType | None = None
    contact_name: str | None = Field(default=None, max_length=200)
    contact_phone: str | None = Field(default=None, max_length=32)


class PickupIn(LocationIn):
    window_start: datetime | None = None
    window_end: datetime | None = None


class ItemIn(Body):
    name: str = Field(min_length=1, max_length=200)
    qty: float = Field(gt=0)
    sku: str | None = None


class OrderCreate(Body):
    external_ref: str = Field(min_length=1, max_length=100)
    source: str = Field(default="api", max_length=60)
    depot_id: str | None = None
    service_type: str
    customer_name: str = Field(min_length=1, max_length=200)
    customer_phone: str = Field(min_length=6, max_length=32)
    dropoff: LocationIn
    pickup: PickupIn | None = None
    window_start: datetime | None = None
    window_end: datetime | None = None
    weight_kg: float = Field(default=1.0, ge=0, le=30_000)
    volume_m3: float = Field(default=0.01, ge=0, le=100)
    parcel_count: int = Field(default=1, ge=1, le=10_000)
    cod_amount: int = Field(default=0, ge=0, le=1_000_000_000)
    handling_notes: str | None = Field(default=None, max_length=1000)
    items: list[ItemIn] = []
    required_skills: list[str] = []
    created_at: datetime | None = None

    @model_validator(mode="after")
    def _windows(self):
        if self.window_start and self.window_end and self.window_end <= self.window_start:
            raise ValueError("window_end must be after window_start")
        if self.pickup and self.pickup.window_start and self.pickup.window_end and \
                self.pickup.window_end <= self.pickup.window_start:
            raise ValueError("pickup window_end must be after window_start")
        return self


class OrderPatch(Body):
    service_type: str | None = None
    customer_name: str | None = None
    customer_phone: str | None = None
    dropoff: LocationIn | None = None
    pickup: PickupIn | None = None
    window_start: datetime | None = None
    window_end: datetime | None = None
    weight_kg: float | None = Field(default=None, ge=0)
    volume_m3: float | None = Field(default=None, ge=0)
    parcel_count: int | None = Field(default=None, ge=1)
    cod_amount: int | None = Field(default=None, ge=0)
    handling_notes: str | None = None
    items: list[ItemIn] | None = None
    required_skills: list[str] | None = None
    depot_id: str | None = None


class BulkOrdersIn(Body):
    orders: list[dict[str, Any]] = Field(min_length=1, max_length=5000)


class CancelIn(Body):
    reason: str = Field(min_length=1, max_length=500)


class LocationFixIn(Body):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    address_type: AddressType | None = None


class ReattemptIn(Body):
    date: Date | None = None


class NotifyIn(Body):
    template: Literal["eta_changed", "custom"]
    message: str | None = Field(default=None, max_length=600)


# ------------------------------------------------------------------ planning

class WaveIn(Body):
    depot_id: str
    date: Date
    name: str = Field(min_length=1, max_length=60)
    cutoff_time: str
    start_time: str

    @field_validator("cutoff_time", "start_time")
    @classmethod
    def _v(cls, v):
        return _hhmm(v)


class PlanParamsIn(Body):
    time_limit_s: int | None = Field(default=None, ge=3, le=300)
    balance_workload: bool | None = None
    max_stops_per_route: int | None = Field(default=None, ge=1, le=1000)
    use_territories: bool | None = None
    respect_restrictions: bool | None = None
    consolidate_same_address: bool | None = None
    include_breaks: bool | None = None
    solver: Literal["ortools", "pyvrp"] | None = None


class PlanIn(Body):
    depot_id: str
    date: Date
    wave_id: str | None = None
    order_ids: list[str] | None = None
    driver_ids: list[str] | None = None
    params: PlanParamsIn | None = None


class PlanReoptIn(Body):
    route_ids: list[str] | None = None
    time_limit_s: int | None = Field(default=None, ge=3, le=300)


class LockIn(Body):
    locked: bool


class MoveStopIn(Body):
    route_stop_id: str
    to_route_id: str
    to_position: int | None = Field(default=None, ge=1)
    expected_versions: dict[str, int] | None = None


class ResequenceIn(Body):
    stop_ids: list[str] = Field(min_length=1)
    reason_code: str | None = None


class LiveReoptIn(Body):
    depot_id: str
    date: Date
    route_ids: list[str] | None = None


class DecisionIn(Body):
    note: str | None = Field(default=None, max_length=500)


class StopActionIn(Body):
    action: Literal["swap_driver", "move_earlier", "notify_customer"]
    to_route_id: str | None = None
    to_position: int | None = Field(default=None, ge=1)
    message: str | None = Field(default=None, max_length=600)
    template: Literal["eta_changed", "custom"] | None = None  # notify_customer; custom needs `message`


class TrainIn(Body):
    days: int = Field(default=60, ge=1, le=730)


# ------------------------------------------------------------------ driver app

class DriverEventIn(Body):
    client_event_id: str = Field(min_length=8, max_length=64)
    type: Literal["shift_start", "shift_end", "arrived", "departed", "picked_up", "delivered", "failed",
                  "cod_collected", "break_start", "break_end", "incident", "stop_swap"]
    occurred_at: datetime
    stop_id: str | None = None
    location: dict | None = None
    payload: dict[str, Any] = {}

    model_config = ConfigDict(extra="ignore")


class DriverEventsIn(Body):
    events: list[DriverEventIn] = Field(min_length=1, max_length=200)


class PingIn(Body):
    ts: datetime
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speed_mps: float | None = Field(default=None, ge=0, le=120)
    heading: float | None = None
    accuracy_m: float | None = Field(default=None, ge=0)
    battery_pct: float | None = Field(default=None, ge=0, le=100)

    model_config = ConfigDict(extra="ignore")


class PingsIn(Body):
    pings: list[PingIn] = Field(min_length=1, max_length=500)


class ContactIn(Body):
    channel: Literal["call", "whatsapp"]


# ------------------------------------------------------------------ monitoring / analytics

class AskOpsIn(Body):
    question: str = Field(min_length=2, max_length=1000)
    depot_id: str | None = None
    history: list[dict[str, str]] = Field(default=[], max_length=20)


class WeeklyReportIn(Body):
    depot_id: str
    week_start: Date


class WhatIfScenarioIn(Body):
    add_drivers: int | None = Field(default=None, ge=0, le=200)
    add_vehicle_type: VehicleType | None = None
    cutoff_shift_min: int | None = Field(default=None, ge=-720, le=720)
    move_depot_to: LatLngIn | None = None
    add_depot_at: LatLngIn | None = None


class WhatIfIn(Body):
    depot_id: str
    date: Date
    scenario: WhatIfScenarioIn
