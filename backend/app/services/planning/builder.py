"""Build solver problems from the database.

* Batch (wave) planning: pending orders × drivers on shift, vehicles start at the depot after any earlier route.
* Live re-planning: published / in-progress routes with frozen prefixes, parcels already on board, the vehicle's
  live position, remaining working hours and breaks (LG-FR-21, 30..34).
"""
from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.i18n import t
from app.core.timeutil import combine_local, ensure_utc, local_midnight_utc, utcnow, weekday_key
from app.models import (
    DeliveryEvent,
    Depot,
    Driver,
    DriverTerritory,
    Order,
    RestrictionZone,
    Route,
    RouteStop,
    ServiceType,
    Shift,
    Vehicle,
    VehicleState,
    Wave,
)
from app.services import geo, sla
from app.services.eta.service_time import estimate_service_s
from app.services.planning.model import CENTS, HORIZON_S, BreakSpec, Problem, PStop, PVehicle
from app.services.planning.restrictions import apply_restrictions
from app.services.routing_engine import profile_for, routing
from app.services.serializers import plate_parity

log = logging.getLogger("app.planning.builder")
ACTIVE_ROUTE = ("published", "in_progress")
OPEN_STOP = ("pending", "en_route", "arrived")
SOFT_LATENESS_S = 8 * 3600  # soft deadlines may be exceeded by at most 8 h before the stop is dropped


@dataclass
class BuildResult:
    problem: Problem
    warnings: list[str] = field(default_factory=list)
    pre_unassigned: list[dict] = field(default_factory=list)  # orders excluded before solving (geocode, ...)
    orders: dict[str, Order] = field(default_factory=dict)


def _sec(origin: datetime, dt: datetime | None) -> int | None:
    if dt is None:
        return None
    return int((ensure_utc(dt) - origin).total_seconds())


def break_specs(driver: Driver, d: date, origin: datetime, tz: str) -> list[BreakSpec]:
    out: list[BreakSpec] = []
    for br in driver.break_rules or []:
        days = br.get("weekdays") or []
        if days and weekday_key(d) not in days:
            continue
        try:
            es = combine_local(d, br["earliest_start"], tz)
            le = combine_local(d, br["latest_end"], tz)
        except (KeyError, ValueError):
            continue
        dur = int(br.get("duration_min", 30)) * 60
        smin, smax = _sec(origin, es), _sec(origin, le) - dur
        if smax >= smin and dur > 0:
            out.append(BreakSpec(smin, smax, dur, br.get("name", "break")))
    return sorted(out, key=lambda b: b.start_min)


def order_stops(o: Order, st: ServiceType, origin: datetime, plan_end: datetime, wave_start: datetime | None,
                id_prefix: str = "o") -> list[PStop]:
    """Delivery stop (+ pickup stop for P&D jobs) for an order, with SLA penalties from the matrix."""
    deadline = _sec(origin, o.deadline)
    hard_end = deadline if st.hard_deadline else min(HORIZON_S, (deadline or HORIZON_S) + SOFT_LATENESS_S)
    tw_start = max(0, _sec(origin, o.window_start) or 0)
    late_cost = int(round(st.lateness_penalty_per_min * CENTS / 60.0))
    penalty = int(st.unserved_penalty * CENTS * sla.penalty_scale(o.deadline, plan_end, wave_start))
    skills = set(o.required_skills or []) | set(st.required_skills or [])
    if (o.cod_amount or 0) > 0:
        skills.add("cod")
    common = dict(order_ids=[o.id], weight=float(o.weight_kg or 0), volume=float(o.volume_m3 or 0),
                  parcels=int(o.parcel_count or 1), required_skills=frozenset(skills),
                  allowed_vehicle_types=frozenset(st.allowed_vehicle_types or []), priority=st.priority,
                  service_type=st.code)
    d_id = f"{id_prefix}:{o.id}:d"
    delivery = PStop(id=d_id, kind="delivery", lat=o.drop_lat, lng=o.drop_lng,
                     service_s=estimate_service_s(o.drop_address_type, o.parcel_count, o.cod_amount),
                     tw_start=tw_start, tw_end=max(tw_start, hard_end if hard_end is not None else HORIZON_S),
                     deadline=deadline, late_cost_per_s=late_cost, unserved_penalty=penalty,
                     area=o.drop_area_name, address=o.drop_address, meta={"order_id": o.id, "kind": "delivery"},
                     **common)
    if not o.pickup_address or o.pickup_lat is None:
        return [delivery]
    p_id = f"{id_prefix}:{o.id}:p"
    p_start = max(0, _sec(origin, o.pickup_window_start) or 0)
    p_end = _sec(origin, o.pickup_window_end) or delivery.tw_end
    pickup = PStop(id=p_id, kind="pickup", lat=o.pickup_lat, lng=o.pickup_lng,
                   service_s=estimate_service_s(o.pickup_address_type, o.parcel_count, 0, kind="pickup"),
                   tw_start=p_start, tw_end=max(p_start, min(p_end, delivery.tw_end)), unserved_penalty=penalty // 2,
                   pair_with=d_id, pair_role="pickup", area=o.pickup_area_name, address=o.pickup_address or "",
                   meta={"order_id": o.id, "kind": "pickup"}, **common)
    delivery.pair_with, delivery.pair_role, delivery.load_origin = p_id, "delivery", f"pickup:{p_id}"
    delivery.unserved_penalty = penalty - penalty // 2
    return [pickup, delivery]


def _worked_seconds(db: Session, driver_id: str, d: date, exclude_wave: str | None) -> tuple[int, datetime | None]:
    """Planned/actual working time already committed today and when the last route returns."""
    q = select(Route).where(Route.driver_id == driver_id, Route.date == d,
                            Route.status.in_(("published", "in_progress", "completed")))
    worked, last_end = 0, None
    for r in db.scalars(q):
        if exclude_wave and r.wave_id == exclude_wave:
            continue
        start = r.started_at or r.start_at
        end = r.completed_at or r.end_at
        if start and end:
            worked += max(0, int((end - start).total_seconds()))
            last_end = end if last_end is None else max(last_end, end)
    return worked, last_end


def _vehicle_for(db: Session, shift: Shift, driver: Driver, used: set[str], depot_id: str) -> Vehicle | None:
    candidates: list[Vehicle] = []
    if shift.vehicle_id:
        v = db.get(Vehicle, shift.vehicle_id)
        if v:
            candidates.append(v)
    if driver.default_vehicle_id:
        v = db.get(Vehicle, driver.default_vehicle_id)
        if v:
            candidates.append(v)
    for v in candidates:
        if v.status == "active" and v.id not in used:
            return v
    eligible = driver.eligible_vehicle_types or []
    pool = db.scalars(select(Vehicle).where(Vehicle.depot_id == depot_id, Vehicle.status == "active")
                      .order_by(Vehicle.plate_number)).all()
    for v in pool:
        if v.id in used or (eligible and v.type not in eligible):
            continue
        taken = db.scalar(select(Shift.id).where(Shift.vehicle_id == v.id, Shift.date == shift.date,
                                                 Shift.id != shift.id, Shift.status.notin_(("cancelled", "unavailable"))))
        if not taken:
            return v
    return None


def make_vehicle(v: Vehicle, driver: Driver, shift: Shift | None, depot: Depot, origin: datetime, d: date,
                 start_s: int, end_s: int, max_duration: int, start=None, territory=None) -> PVehicle:
    tz = depot.timezone
    return PVehicle(
        key=v.id, vehicle_id=v.id, driver_id=driver.id, driver_name=driver.name, vehicle_type=v.type,
        profile=profile_for(v.type), cap_weight=float(v.capacity_kg), cap_volume=float(v.capacity_m3),
        cap_parcels=int(v.capacity_parcels), cost_per_km=int(v.cost_per_km), cost_per_hour=int(v.cost_per_hour),
        fixed_cost=int(v.fixed_cost or 0), toll_allowed=bool(v.toll_allowed), plate_parity=plate_parity(v.plate_number),
        start=start or (depot.lat, depot.lng), end=(depot.lat, depot.lng), start_time=start_s, end_time=end_s,
        max_duration=max(0, max_duration), skills=frozenset(driver.skills or []),
        breaks=break_specs(driver, d, origin, tz), shift_id=shift.id if shift else None, territory=territory)


def _territories(db: Session, driver_ids: list[str]) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    if not driver_ids:
        return out
    for terr in db.scalars(select(DriverTerritory).where(DriverTerritory.driver_id.in_(driver_ids))):
        out.setdefault(terr.driver_id, set()).add(terr.h3)
    return out


def _depot_open_s(depot: Depot, d: date, origin: datetime) -> int:
    oc = sla.open_close(depot.opening_hours, d, depot.timezone)
    return _sec(origin, oc[0]) if oc else 6 * 3600


# ======================================================================================== batch

def build_batch_problem(db: Session, depot: Depot, d: date, wave: Wave | None, order_ids: list[str] | None,
                        driver_ids: list[str] | None, params: dict, historical: bool = False) -> BuildResult:
    """`historical=True` re-plans past days for what-if analysis (ignores current order/route state)."""
    tz = depot.timezone
    origin = local_midnight_utc(d, tz)
    plan_end = local_midnight_utc(d + timedelta(days=1), tz)
    wave_start = wave.start_at if wave else None
    warnings: list[str] = []
    pre_unassigned: list[dict] = []

    # ---- orders
    q = select(Order).where(Order.depot_id == depot.id)
    if order_ids:
        q = q.where(Order.id.in_(order_ids))
    else:
        q = q.where(Order.status.in_(("pending", "needs_geocode")), Order.plan_date <= d)
        if wave is not None:
            q = q.where(Order.order_created_at <= wave.cutoff_at)
    orders = list(db.scalars(q))
    # orders already committed to live routes; draft plans are alternatives and do not lock orders
    busy = set(db.scalars(select(RouteStop.order_id).join(Route).where(
        RouteStop.order_id.is_not(None), RouteStop.status.in_(OPEN_STOP + ("completed",)),
        Route.status.in_(ACTIVE_ROUTE))))
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    stops: list[PStop] = []
    order_map: dict[str, Order] = {}
    for o in orders:
        if historical:
            if o.status == "cancelled":
                continue
        elif o.status not in ("pending", "needs_geocode"):
            warnings.append(t("plan.warn.order_skipped", ref=o.external_ref, status=t(f"status.{o.status}")))
            continue
        if o.id in busy and not order_ids and not historical:
            continue
        if o.window_start and ensure_utc(o.window_start) >= plan_end:
            continue  # customer asked for a later day
        if (o.status == "needs_geocode" and not historical) or o.drop_lat is None or                 not geo.valid_coord(o.drop_lat, o.drop_lng):
            pre_unassigned.append({"order_id": o.id, "external_ref": o.external_ref, "service_type": o.service_type,
                                   "reason_code": "geocode"})
            continue
        st = sts.get(o.service_type)
        if st is None:
            pre_unassigned.append({"order_id": o.id, "external_ref": o.external_ref, "service_type": o.service_type,
                                   "reason_code": "unknown"})
            continue
        order_map[o.id] = o
        stops.extend(order_stops(o, st, origin, plan_end, wave_start))

    # ---- vehicles from shifts
    active_status = ("scheduled", "on_duty", "on_break") + (("off_duty",) if historical else ())
    sq = (select(Shift).options(selectinload(Shift.driver), selectinload(Shift.vehicle))
          .where(Shift.depot_id == depot.id, Shift.date == d, Shift.status.in_(active_status)))
    if driver_ids:
        sq = sq.where(Shift.driver_id.in_(driver_ids))
    shifts = list(db.scalars(sq))
    wave_start_s = _sec(origin, wave_start) if wave_start else 0
    used: set[str] = set()
    vehicles: list[PVehicle] = []
    territories = _territories(db, [s.driver_id for s in shifts]) if params.get("use_territories") else {}
    for sh in sorted(shifts, key=lambda s: s.start_at):
        drv = sh.driver
        if drv is None or drv.status != "active":
            continue
        # drivers that already have a live route in this wave are not re-planned
        if not historical and wave is not None and db.scalar(select(Route.id).where(
                Route.driver_id == drv.id, Route.wave_id == wave.id, Route.status.in_(ACTIVE_ROUTE))):
            warnings.append(t("plan.warn.driver_has_route", driver=drv.name))
            continue
        v = _vehicle_for(db, sh, drv, used, depot.id)
        if v is None:
            warnings.append(t("plan.warn.no_vehicle", driver=drv.name))
            continue
        used.add(v.id)
        worked, last_end = (0, None) if historical else _worked_seconds(db, drv.id, d, wave.id if wave else None)
        start_s = max(_sec(origin, sh.start_at), wave_start_s)
        if last_end is not None:
            start_s = max(start_s, _sec(origin, last_end) + depot.dock_minutes_per_vehicle * 60)
        end_s = _sec(origin, sh.end_at)
        remaining = int(drv.max_working_hours * 3600) - worked
        if end_s - start_s < 30 * 60 or remaining < 30 * 60:
            warnings.append(t("plan.warn.little_time", driver=drv.name))
            continue
        vehicles.append(make_vehicle(v, drv, sh, depot, origin, d, start_s, end_s, min(remaining, end_s - start_s),
                                     territory=territories.get(drv.id)))
    if not vehicles:
        warnings.append(t("plan.warn.no_drivers"))

    if params.get("respect_restrictions", True):
        zones = list(db.scalars(select(RestrictionZone).where(RestrictionZone.is_active.is_(True))))
        n = apply_restrictions(stops, vehicles, zones, d, tz, origin)
        if n:
            warnings.append(f"{n} stops are inside restriction zones")

    ref = (wave_start or combine_local(d, "08:00", tz)) + timedelta(hours=2)
    problem = Problem(depot_id=depot.id, depot_lat=depot.lat, depot_lng=depot.lng, tz=tz, origin=origin,
                      vehicles=vehicles, stops=stops, params=params, loading_docks=depot.loading_docks or 0,
                      dock_minutes=depot.dock_minutes_per_vehicle or 0, depot_open_s=_depot_open_s(depot, d, origin),
                      reference_time=ref)
    return BuildResult(problem, warnings, pre_unassigned, order_map)


# ======================================================================================== live

@dataclass
class LiveRoute:
    route: Route
    vehicle: PVehicle
    frozen: list[RouteStop]           # completed-in-place prefix that may not change (incl. next stop rule)
    open_stops: list[RouteStop]        # remaining, re-plannable stops in current order
    departed: bool
    start_time: int
    start_point: tuple[float, float]


@dataclass
class LiveContext:
    depot: Depot
    date: date
    origin: datetime
    now: datetime
    routes: dict[str, LiveRoute]       # vehicle key -> live route
    stop_index: dict[str, RouteStop] = field(default_factory=dict)

    def sec(self, dt):
        return _sec(self.origin, dt)

    def at(self, s):
        return None if s is None else self.origin + timedelta(seconds=int(s))


def _taken_breaks(db: Session, driver_id: str, since: datetime) -> int:
    return len(list(db.scalars(select(DeliveryEvent.id).where(
        DeliveryEvent.driver_id == driver_id, DeliveryEvent.type == "break_start",
        DeliveryEvent.occurred_at >= since, DeliveryEvent.status == "accepted"))))


def stop_from_route_stop(rs: RouteStop, origin: datetime, sts: dict[str, ServiceType], departed: bool,
                         vehicle_key: str, picked_up: set[str]) -> PStop:
    o: Order | None = rs.order
    st = sts.get(o.service_type) if o else None
    deadline = _sec(origin, rs.deadline)
    hard = bool(st and st.hard_deadline)
    tw_end = deadline if (hard and deadline is not None) else min(HORIZON_S, (deadline or HORIZON_S) + SOFT_LATENESS_S)
    tw_start = max(0, _sec(origin, rs.window_start) or 0)
    skills = set((o.required_skills if o else []) or []) | set((st.required_skills if st else []) or [])
    if rs.cod_amount:
        skills.add("cod")
    load_origin = "depot"
    allowed: set[str] | None = None
    pair_with = rs.data.get("pair_stop_id") if rs.data else None
    if rs.kind == "delivery":
        if pair_with and pair_with not in picked_up:
            load_origin = f"pickup:{pair_with}"
        elif departed or (pair_with and pair_with in picked_up) or rs.data.get("transfer"):
            load_origin = "onboard"
            allowed = {vehicle_key}   # parcel is physically on this vehicle
    late = int(round((st.lateness_penalty_per_min if st else 500) * CENTS / 60.0))
    penalty = int((st.unserved_penalty if st else 500_000) * CENTS * 10)  # dropping a live stop is a big change
    return PStop(id=rs.id, kind=rs.kind, lat=rs.lat, lng=rs.lng, order_ids=[rs.order_id] if rs.order_id else [],
                 service_s=rs.service_time_s, weight=rs.weight_kg, volume=rs.volume_m3, parcels=rs.parcel_count,
                 tw_start=tw_start, tw_end=max(tw_start, tw_end), deadline=deadline, late_cost_per_s=late,
                 unserved_penalty=penalty, mandatory=rs.locked, required_skills=frozenset(skills),
                 allowed_vehicle_types=frozenset((st.allowed_vehicle_types if st else []) or []),
                 allowed_vehicles={vehicle_key} if rs.locked else allowed,
                 pair_with=pair_with if (pair_with and pair_with not in picked_up) else None,
                 pair_role=rs.data.get("pair_role") if rs.data else None, load_origin=load_origin,
                 service_type=o.service_type if o else None, area=rs.area_name, address=rs.address,
                 meta={"route_stop_id": rs.id, "order_id": rs.order_id, "kind": rs.kind})


def build_live_context(db: Session, depot: Depot, d: date, now: datetime | None = None,
                       route_ids: list[str] | None = None) -> LiveContext:
    now = now or utcnow()
    tz = depot.timezone
    origin = local_midnight_utc(d, tz)
    q = (select(Route).options(selectinload(Route.stops).selectinload(RouteStop.order), selectinload(Route.driver),
                                selectinload(Route.vehicle))
         .where(Route.depot_id == depot.id, Route.date == d, Route.status.in_(ACTIVE_ROUTE)))
    if route_ids:
        q = q.where(Route.id.in_(route_ids))
    routes = list(db.scalars(q))
    ctx = LiveContext(depot=depot, date=d, origin=origin, now=now, routes={})
    now_s = _sec(origin, now)
    for r in routes:
        drv, veh = r.driver, r.vehicle
        if drv is None or veh is None:
            continue
        shift = db.get(Shift, r.shift_id) if r.shift_id else None
        if shift is not None and shift.status in ("unavailable", "cancelled", "off_duty"):
            continue
        stops = sorted(r.stops, key=lambda s: s.sequence)
        for s in stops:
            ctx.stop_index[s.id] = s
        open_stops = [s for s in stops if s.status in OPEN_STOP and s.kind != "break"]
        departed = r.status == "in_progress" or any(s.status in ("completed", "failed", "arrived") for s in stops)
        frozen: list[RouteStop] = []
        for s in open_stops:
            if s.status in ("arrived", "en_route"):
                frozen.append(s)
                continue
            if departed and not frozen and s.eta is not None and \
                    s.eta - now <= timedelta(minutes=settings.freeze_next_stop_min):
                frozen.append(s)
            break
        remaining = [s for s in open_stops if s not in frozen]
        # start point & time
        state = db.get(VehicleState, veh.id)
        fresh = state is not None and state.last_ping_at is not None and \
            now - state.last_ping_at <= timedelta(minutes=10) and state.lat is not None
        if frozen:
            last = frozen[-1]
            start_point = (last.lat, last.lng)
            depart = (last.eta or last.planned_arrival or now)
            if last.actual_arrival:
                depart = last.actual_arrival
            start_time = max(now_s, _sec(origin, depart) + last.service_time_s)
        elif departed:
            done = [s for s in stops if s.status in ("completed", "failed")]
            start_point = (state.lat, state.lng) if fresh else ((done[-1].lat, done[-1].lng) if done else (depot.lat, depot.lng))
            start_time = now_s
        else:
            start_point = (depot.lat, depot.lng)
            start_time = max(now_s, _sec(origin, r.start_at) if r.start_at else now_s)
        end_s = _sec(origin, shift.end_at) if shift else start_time + 10 * 3600
        started = r.started_at or (shift.actual_start_at if shift else None)
        worked = int((now - started).total_seconds()) if started and departed else 0
        remaining_hours = int(drv.max_working_hours * 3600) - worked
        pv = make_vehicle(veh, drv, shift, depot, origin, d, start_time, max(start_time, end_s),
                          max(0, min(remaining_hours, end_s - start_time)) or 3600, start=start_point)
        if started:
            pv.breaks = [b for b in pv.breaks][_taken_breaks(db, drv.id, started):]
        pv.route_id = r.id
        pv.departed = departed
        pv.fixed_sequence = [s.id for s in remaining if s.locked]
        ctx.routes[pv.key] = LiveRoute(r, pv, frozen, remaining, departed, start_time, start_point)
    return ctx


def live_problem(ctx: LiveContext, db: Session, extra: list[PStop] | None = None,
                 only_vehicles: set[str] | None = None) -> Problem:
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    stops: list[PStop] = []
    vehicles: list[PVehicle] = []
    for key, lr in ctx.routes.items():
        if only_vehicles is not None and key not in only_vehicles:
            continue
        vehicles.append(lr.vehicle)
        picked = {s.id for s in lr.route.stops if s.kind in ("pickup", "transfer_pickup") and s.status == "completed"}
        for rs in lr.open_stops:
            ps = stop_from_route_stop(rs, ctx.origin, sts, lr.departed, key, picked)
            if ps.allowed_vehicles is None and ps.load_origin == "depot":
                # depot parcels can only go to vehicles still at the depot
                ps.allowed_vehicles = {k for k, other in ctx.routes.items() if not other.departed} or {key}
            stops.append(ps)
    stops.extend(extra or [])
    depot = ctx.depot
    return Problem(depot_id=depot.id, depot_lat=depot.lat, depot_lng=depot.lng, tz=depot.timezone, origin=ctx.origin,
                   vehicles=vehicles, stops=stops, params={"balance_workload": False, "include_breaks": True,
                                                           "consolidate_same_address": False},
                   reference_time=ctx.now)


def travel_fn_for(problem: Problem, vehicle: PVehicle, points_extra: list[tuple[float, float]] | None = None):
    """Matrix-backed travel function for simulate() over the problem's stops (used outside the solver)."""
    pts = [vehicle.start, vehicle.end] + [(s.lat, s.lng) for s in problem.stops] + (points_extra or [])
    m = routing.matrix(pts, vehicle.profile, depart_at=problem.reference_time, avoid_toll=not vehicle.toll_allowed,
                       tzname=problem.tz)
    index = {s.id: 2 + i for i, s in enumerate(problem.stops)}

    def fn(a, b):
        i = 0 if a is None else index[a]
        j = 1 if b is None else index[b]
        return int(m.durations[i, j]), int(m.distances[i, j])
    return fn, index, m


def ceil_div(a: float, b: float) -> int:
    return int(math.ceil(a / b)) if b else 0
