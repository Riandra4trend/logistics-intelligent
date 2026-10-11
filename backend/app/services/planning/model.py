"""Solver-independent VRP problem/solution model.

Time is expressed in integer seconds from `Problem.origin` (local midnight of the plan date, as UTC).
Money inside the solver is centi-IDR (×100) to keep int64 precision for per-second / per-meter costs.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta

CENTS = 100
HORIZON_S = 2 * 86_400  # plans may run past midnight
WEIGHT_SCALE = 10       # 0.1 kg units
VOLUME_SCALE = 1000     # liters


@dataclass
class PStop:
    id: str
    kind: str                                   # delivery | pickup | transfer_pickup | depot_reload
    lat: float
    lng: float
    order_ids: list[str] = field(default_factory=list)
    service_s: int = 300
    weight: float = 0.0
    volume: float = 0.0
    parcels: int = 0
    tw_start: int = 0                           # earliest service start (hard)
    tw_end: int = HORIZON_S                     # latest service start (hard)
    deadline: int | None = None                 # soft deadline (lateness priced)
    late_cost_per_s: int = 0                    # centi-IDR per second late
    unserved_penalty: int = 0                   # centi-IDR
    mandatory: bool = False                     # locked/frozen stops cannot be dropped
    required_skills: frozenset[str] = frozenset()
    allowed_vehicle_types: frozenset[str] = frozenset()
    allowed_vehicles: set[str] | None = None    # restrict to these vehicle keys (locks)
    pair_with: str | None = None                # P&D partner stop id
    pair_role: str | None = None                # pickup | delivery
    load_origin: str = "depot"                  # depot (loaded at start) | pickup:<stop id> | reload:<stop id> | onboard
    priority: int = 5
    service_type: str | None = None
    area: str | None = None
    address: str = ""
    members: list[PStop] | None = None        # consolidated co-located stops
    forbidden: list[tuple[str, int, int]] = field(default_factory=list)  # (vehicle key, start, end) restrictions
    extra: dict[str, float] = field(default_factory=dict)       # extra capacity demands, e.g. {"chilled_m3": 0.4}
    closed: list[tuple[int, int]] = field(default_factory=list)  # gaps between receiving windows (no service)
    meta: dict = field(default_factory=dict)

    @property
    def is_pickup(self) -> bool:
        return self.kind in ("pickup", "transfer_pickup")


@dataclass
class BreakSpec:
    start_min: int
    start_max: int
    duration: int
    name: str = "break"


@dataclass
class PVehicle:
    key: str                                     # unique key in the problem (vehicle id)
    vehicle_id: str
    driver_id: str
    driver_name: str
    vehicle_type: str
    profile: str
    cap_weight: float
    cap_volume: float
    cap_parcels: int
    cost_per_km: int
    cost_per_hour: int
    start: tuple[float, float]
    end: tuple[float, float]
    start_time: int
    end_time: int
    max_duration: int
    skills: frozenset[str] = frozenset()
    fixed_cost: int = 0
    toll_allowed: bool = False
    plate_parity: str | None = None
    breaks: list[BreakSpec] = field(default_factory=list)
    shift_id: str | None = None
    route_id: str | None = None
    fixed_sequence: list[str] = field(default_factory=list)   # dispatcher-locked stops, relative order kept
    departed: bool = False                       # live vehicle already left the depot
    territory: set[str] | None = None            # H3 cells (LG-FR-25)
    extra_caps: dict[str, float] = field(default_factory=dict)  # compartment capacities (LG-FR-92)
    follows: str | None = None                   # multi-trip: this trip starts after `follows` returns
    reload_s: int = 0                            # reload time between trips
    trip_no: int = 1


@dataclass
class Problem:
    depot_id: str
    depot_lat: float
    depot_lng: float
    tz: str
    origin: datetime
    vehicles: list[PVehicle]
    stops: list[PStop]
    params: dict = field(default_factory=dict)
    loading_docks: int = 0
    dock_minutes: int = 0
    depot_open_s: int = 0
    reference_time: datetime | None = None       # representative departure time for congestion

    def at(self, seconds: int | float | None) -> datetime | None:
        if seconds is None:
            return None
        return self.origin + timedelta(seconds=int(seconds))

    def sec(self, dt: datetime | None) -> int | None:
        if dt is None:
            return None
        return int((dt - self.origin).total_seconds())

    def stop(self, sid: str) -> PStop:
        return self._index()[sid]

    def _index(self) -> dict[str, PStop]:
        idx = getattr(self, "_stop_index", None)
        if idx is None or len(idx) != len(self.stops):
            idx = {s.id: s for s in self.stops}
            object.__setattr__(self, "_stop_index", idx)
        return idx

    def vehicle(self, key: str) -> PVehicle:
        for v in self.vehicles:
            if v.key == key:
                return v
        raise KeyError(key)


@dataclass
class StopTiming:
    stop_id: str
    arrival: int
    service_start: int
    departure: int
    wait: int
    late_s: int
    load_after: tuple[float, float, int]


@dataclass
class PRoute:
    vehicle_key: str
    stop_ids: list[str]
    timings: list[StopTiming] = field(default_factory=list)
    start_time: int = 0
    end_time: int = 0
    distance_m: int = 0
    duration_s: int = 0
    cost: int = 0                                # IDR
    late_cost: int = 0                           # IDR
    late_stops: int = 0
    max_load: tuple[float, float, int] = (0.0, 0.0, 0)
    utilization: float = 0.0
    breaks: list[tuple[int, int, str]] = field(default_factory=list)
    violations: list[str] = field(default_factory=list)

    @property
    def feasible(self) -> bool:
        return not self.violations


@dataclass
class Unassigned:
    stop_id: str
    reason_code: str


@dataclass
class Solution:
    routes: list[PRoute]
    unassigned: list[Unassigned]
    solver: str = "ortools"
    status: str = "ok"
    objective: int = 0
    solve_time_s: float = 0.0
    notes: list[str] = field(default_factory=list)
    dock_schedule: list[dict] = field(default_factory=list)

    def route_for(self, key: str) -> PRoute | None:
        for r in self.routes:
            if r.vehicle_key == key:
                return r
        return None
