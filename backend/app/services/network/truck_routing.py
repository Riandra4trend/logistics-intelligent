"""Multi-depot, multi-trip truck routing for replenishment (LG-FR-92, 95, 96).

Per source site (DC / central warehouse): the site's own fleet plus approved loans (LG-FR-83), capacity per
temperature compartment, store receiving windows (with gaps), store access limits (max vehicle type), truck-ban
zones, dock slots at the DC and a load sequence in reverse stop order.

Scale (PRD NFR: 5,000 stores across 10 DCs nightly): one model per DC stops working well beyond a few hundred
stops (at 500 stores, ~1,200 compartment stops and ~50 trucks, OR-Tools needed 1-2 minutes just for a first
solution), so each DC is planned cluster-first, route-second: stores are swept into angular sectors of at most
SECTOR_STOPS stops around the DC, the fleet is split across sectors by volume (trucks allowed into narrow streets
first, where those stores are), sectors are solved in parallel, and a final cleanup wave offers stores left over
at sector boundaries to every truck that still has time.

Several trips per truck are planned in departure waves, the way a DC dispatches: wave 1 loads and sends every
truck (departures staggered by dock capacity); each truck's next trip starts when it is back and reloaded, and
serves stores still unserved. Every wave is a plain capacitated VRP with time windows: chaining trips inside one
model needs cross-vehicle constraints that OR-Tools' fast insertion filters cannot evaluate. Stores whose windows
close earlier get a higher priority in the earlier waves, so they are not left for a trip that would arrive too
late.
"""
from __future__ import annotations

import dataclasses
import logging
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.timeutil import combine_local, local_midnight_utc
from app.models import FleetLoan, RestrictionZone, Site, Vehicle
from app.services import sla
from app.services.planning import runner
from app.services.planning.model import CENTS, Problem, PRoute, PStop, PVehicle
from app.services.planning.restrictions import apply_restrictions
from app.services.routing_engine import VEHICLE_RANK, profile_for, routing

log = logging.getLogger("app.truck_routing")
ZONES = ("dry", "chilled", "frozen")
LOAD_SLOT_S = 30 * 60      # typical loading time per truck at a dock (first-wave departures are staggered by it)
URGENCY_MAX_H = 12         # earlier waves weigh a store's priority by how early its window closes (up to 12 h)
SECTOR_STOPS = 250         # max stops per sub-problem (OR-Tools stays fast and uses parallel cheapest insertion)


@dataclass
class DestLoad:
    site: Site
    cases: dict[str, int] = field(default_factory=dict)
    weight: dict[str, float] = field(default_factory=dict)
    volume: dict[str, float] = field(default_factory=dict)


def fleet_for(db: Session, source: Site, d: date) -> list[Vehicle]:
    loans = list(db.scalars(select(FleetLoan).where(FleetLoan.status == "approved", FleetLoan.start_date <= d,
                                                    FleetLoan.end_date >= d,
                                                    or_(FleetLoan.from_site_id == source.id,
                                                        FleetLoan.to_site_id == source.id))))
    lent_out = {lo.vehicle_id for lo in loans if lo.from_site_id == source.id}
    borrowed = {lo.vehicle_id for lo in loans if lo.to_site_id == source.id}
    own = [v for v in db.scalars(select(Vehicle).where(Vehicle.home_site_id == source.id, Vehicle.status == "active"))
           if v.id not in lent_out]
    extra = [v for v in db.scalars(select(Vehicle).where(Vehicle.id.in_(borrowed), Vehicle.status == "active"))] if borrowed else []
    return own + extra


def _compartments(v: Vehicle) -> dict[str, float]:
    if v.compartments:
        return {f"{c['zone']}_m3": float(c.get("capacity_m3") or 0) for c in v.compartments}
    return {"dry_m3": float(v.capacity_m3)}


def _windows(site: Site, d: date, origin: datetime, tz: str) -> tuple[int, int, list[tuple[int, int]]]:
    wins = []
    for w in site.receiving_windows or []:
        try:
            a = int((combine_local(d, w["start"], tz) - origin).total_seconds())
            b = int((combine_local(d, w["end"], tz) - origin).total_seconds())
            if b > a:
                wins.append((a, b))
        except (KeyError, ValueError):
            continue
    if not wins:
        return 5 * 3600, 21 * 3600, []
    wins.sort()
    gaps = [(wins[i][1], wins[i + 1][0]) for i in range(len(wins) - 1) if wins[i + 1][0] > wins[i][1]]
    return wins[0][0], wins[-1][1], gaps


def _stops(loads: list[DestLoad], d: date, origin: datetime, tz: str, params: dict,
           day: tuple[int, int] | None = None) -> list[PStop]:
    stops: list[PStop] = []
    for dl in loads:
        site = dl.site
        if params.get("ignore_receiving_windows") and day is not None:
            tw_start, tw_end, gaps = day[0], max(day[0], day[1] - 3 * 3600), []   # emergency: any time it can arrive
        else:
            tw_start, tw_end, gaps = _windows(site, d, origin, site.timezone or tz)
        allowed_types = frozenset(t for t, r in VEHICLE_RANK.items()
                                  if site.max_vehicle_type is None or r <= VEHICLE_RANK.get(site.max_vehicle_type, 9))
        present = [z for z in ZONES if dl.cases.get(z, 0) > 0]
        primary = max(present, key=lambda z: dl.cases[z]) if present else None
        for zone in present:
            cases = dl.cases[zone]
            # receiving paperwork/check-in happens once per visit (largest compartment); others only add unloading
            fixed_s = 600 if zone == primary else 120
            stops.append(PStop(
                id=f"{site.id}|{zone}", kind="delivery", lat=site.lat, lng=site.lng, order_ids=[f"{site.id}|{zone}"],
                service_s=int(fixed_s + 25 * cases), weight=round(dl.weight.get(zone, 0.0), 3),
                volume=round(dl.volume.get(zone, 0.0), 4), parcels=int(cases), tw_start=tw_start,
                tw_end=tw_end + 3 * 3600, deadline=tw_end, late_cost_per_s=int(2_000 * CENTS / 60),
                unserved_penalty=int(5_000_000 * CENTS), allowed_vehicle_types=allowed_types,
                extra={f"{zone}_m3": round(dl.volume.get(zone, 0.0), 4)}, closed=gaps, area=site.code,
                address=site.name, meta={"site_id": site.id, "zone": zone, "cases": cases}))
        if params.get("include_backhaul"):
            crates = round(0.02 * sum(dl.cases.values()), 3)
            if crates > 0:
                stops.append(PStop(id=f"{site.id}|backhaul", kind="pickup", lat=site.lat, lng=site.lng,
                                   order_ids=[f"{site.id}|backhaul"], service_s=300, weight=crates * 40,
                                   volume=crates, parcels=0, tw_start=tw_start, tw_end=tw_end + 3 * 3600,
                                   unserved_penalty=int(50_000 * CENTS), allowed_vehicle_types=allowed_types,
                                   meta={"site_id": site.id, "zone": "backhaul", "crates_m3": crates}))
    return stops


def _truck(v: Vehicle, source: Site, day_start: int, day_end: int) -> PVehicle:
    """One truck; the key stays the vehicle id in every wave (restriction intervals refer to it)."""
    return PVehicle(key=v.id, vehicle_id=v.id, driver_id="", driver_name=v.plate_number, vehicle_type=v.type,
                    profile=profile_for(v.type), cap_weight=float(v.capacity_kg), cap_volume=float(v.capacity_m3),
                    cap_parcels=10**6, cost_per_km=int(v.cost_per_km), cost_per_hour=int(v.cost_per_hour),
                    fixed_cost=int(v.fixed_cost or 0), toll_allowed=bool(v.toll_allowed),
                    start=(source.lat, source.lng), end=(source.lat, source.lng), start_time=day_start,
                    end_time=day_end, max_duration=10 * 3600, extra_caps=_compartments(v))


def _volume(dl: DestLoad) -> float:
    return sum(dl.volume.values())


def _sectors(source: Site, loads: list[DestLoad], n: int) -> list[list[DestLoad]]:
    """Sweep: stores ordered by bearing from the DC (starting after the widest empty arc), cut into n groups of
    similar volume."""
    if n <= 1 or len(loads) <= n:
        return [loads]
    k = math.cos(math.radians(source.lat))

    def bearing(dl: DestLoad) -> float:
        return math.atan2(dl.site.lat - source.lat, (dl.site.lng - source.lng) * k)

    items = sorted(loads, key=bearing)
    ang = [bearing(dl) for dl in items]
    gaps = [(ang[i] - ang[i - 1]) % (2 * math.pi) for i in range(len(items))]
    first = max(range(len(items)), key=lambda i: gaps[i])
    items = items[first:] + items[:first]
    target = sum(_volume(dl) for dl in items) / n
    groups: list[list[DestLoad]] = [[]]
    acc = 0.0
    for dl in items:
        if acc >= target * len(groups) and len(groups) < n:
            groups.append([])
        groups[-1].append(dl)
        acc += _volume(dl)
    return [g for g in groups if g]


def _split_fleet(vehicles: list[Vehicle], groups: list[list[DestLoad]]) -> list[list[Vehicle]]:
    """Trucks to sectors by remaining load deficit; trucks allowed at every access-restricted store go first, to
    the sectors where those stores are. Loads and capacities are measured in "average trucks" on whichever of
    weight and volume binds, so heavy-but-compact and light-but-bulky sectors are both sized right."""
    w_ref = sum(float(v.capacity_kg) for v in vehicles) / len(vehicles) or 1.0
    v_ref = sum(float(v.capacity_m3) for v in vehicles) / len(vehicles) or 1.0

    def load(dl: DestLoad) -> float:
        return max(sum(dl.weight.values()) / w_ref, _volume(dl) / v_ref)

    def capacity(v: Vehicle) -> float:
        return min(float(v.capacity_kg) / w_ref, float(v.capacity_m3) / v_ref)

    restricted_max = min((VEHICLE_RANK.get(dl.site.max_vehicle_type, 9) for g in groups for dl in g
                          if dl.site.max_vehicle_type), default=None)
    small = [v for v in vehicles if restricted_max is not None and VEHICLE_RANK.get(v.type, 9) <= restricted_max]
    small_ids = {v.id for v in small}
    big = [v for v in vehicles if v.id not in small_ids]
    need = [sum(load(dl) for dl in g) for g in groups]
    need_r = [sum(load(dl) for dl in g if dl.site.max_vehicle_type) for g in groups]
    alloc: list[list[Vehicle]] = [[] for _ in groups]
    cap = [0.0] * len(groups)
    cap_r = [0.0] * len(groups)
    for v in sorted(small, key=lambda v: -capacity(v)):
        g = max(range(len(groups)), key=lambda i: need_r[i] - cap_r[i])
        if need_r[g] - cap_r[g] <= 0:
            g = max(range(len(groups)), key=lambda i: need[i] - cap[i])
        alloc[g].append(v)
        cap[g] += capacity(v)
        cap_r[g] += capacity(v)
    for v in sorted(big, key=lambda v: -capacity(v)):
        g = max(range(len(groups)), key=lambda i: need[i] - cap[i])
        alloc[g].append(v)
        cap[g] += capacity(v)
    return alloc


@dataclass
class _WaveResult:
    routes: list[tuple[PRoute, PVehicle]] = field(default_factory=list)
    remaining: list[PStop] = field(default_factory=list)
    reasons: dict[str, str] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    solve_time_s: float = 0.0


def _waves(source: Site, origin: datetime, tz: str, stops: list[PStop], trucks: dict[str, PVehicle], order: list[str],
           ready: dict[str, int], used: set[str], waves: int, reload_s: int, day_end: int, budget_s: float,
           params: dict, label: str) -> _WaveResult:
    """Departure waves for one group of trucks; `ready` / `used` are updated for those trucks."""
    out = _WaveResult(remaining=list(stops))
    weights = [waves - k for k in range(waves)]   # earlier waves carry more stops: more of the budget
    for wave in range(waves):
        if not out.remaining:
            break
        fleet = [dataclasses.replace(trucks[k], start_time=ready[k], fixed_cost=0 if k in used else trucks[k].fixed_cost,
                                     trip_no=wave + 1)
                 for k in order if ready[k] < day_end - 3600]
        if not fleet:
            break
        last = wave == waves - 1
        latest = max((s.deadline or 0) for s in out.remaining)

        def priority(s: PStop, last: bool = last, latest: int = latest) -> PStop:
            if last or s.deadline is None:
                return s
            urgency = min(URGENCY_MAX_H, max(0, latest - s.deadline) / 3600)
            return dataclasses.replace(s, unserved_penalty=int(s.unserved_penalty * (1 + urgency)))

        problem = Problem(depot_id=source.id, depot_lat=source.lat, depot_lng=source.lng, tz=tz, origin=origin,
                          vehicles=fleet, stops=[priority(s) for s in out.remaining],
                          params={"balance_workload": False, "include_breaks": False, "consolidate_same_address": False,
                                  "first_solution_strategy": params.get("first_solution_strategy")},
                          loading_docks=0, reference_time=origin + timedelta(hours=8))
        # budget by solver time actually used, not wall time: a solve may wait in the shared process pool
        left = max(3.0, budget_s - out.solve_time_s)
        sol = runner.solve(problem, max(3.0, left * weights[wave] / sum(weights[wave:])), "ortools")
        out.solve_time_s += sol.solve_time_s
        out.notes.extend(sol.notes)
        served: set[str] = set()
        for r in sol.routes:
            if not r.stop_ids:
                continue
            pv = next(v for v in fleet if v.key == r.vehicle_key)
            out.routes.append((r, pv))
            served.update(r.stop_ids)
            used.add(pv.key)
            ready[pv.key] = r.end_time + reload_s
        out.reasons = {u.stop_id: u.reason_code for u in sol.unassigned}
        out.remaining = [s for s in out.remaining if s.id not in served]
        log.info("%s wave %d: %d trips, %d stops served, %d left", label, wave + 1,
                 sum(1 for r in sol.routes if r.stop_ids), len(served), len(out.remaining))
        if not served:
            break  # nothing else fits (trucks out of time or capacity)
    return out


def plan_trips(db: Session, source: Site, loads: list[DestLoad], d: date, params: dict) -> tuple[list[dict], list[dict], dict]:
    """Returns (trips, unserved, stats). Trips are plain dicts ready for TruckTrip rows."""
    tz = source.timezone
    origin = local_midnight_utc(d, tz)
    vehicles_db = fleet_for(db, source, d)
    if not loads:
        return [], [], {"solve_time_s": 0.0}
    if not vehicles_db:
        return [], [{"site_id": dl.site.id, "site_code": dl.site.code, "reason": "no_vehicle"} for dl in loads], \
            {"solve_time_s": 0.0}
    oc = sla.open_close(source.opening_hours, d, tz)
    day_start = int((oc[0] - origin).total_seconds()) if oc else 4 * 3600
    day_end = int((oc[1] - origin).total_seconds()) if oc else 22 * 3600
    if params.get("earliest_departure"):   # emergency batches leave after loading, never in the past
        earliest = datetime.fromisoformat(str(params["earliest_departure"]).replace("Z", "+00:00"))
        day_start = max(day_start, int((earliest - origin).total_seconds()))
        day_end = max(day_end, day_start + 4 * 3600)
    waves = max(1, int(params.get("trips_per_vehicle", 3)))
    reload_s = int(params.get("reload_minutes", 45)) * 60
    budget_s = float(params.get("time_limit_s", 30))
    stops = _stops(loads, d, origin, tz, params, (day_start, day_end))
    trucks = {v.id: _truck(v, source, day_start, day_end) for v in vehicles_db}
    zones = list(db.scalars(select(RestrictionZone).where(RestrictionZone.is_active.is_(True))))
    apply_restrictions(stops, list(trucks.values()), zones, d, tz, origin)
    docks = max(1, source.dock_count or 1)
    # wave 1 departures: the largest trucks load first, `docks` at a time
    order = sorted(trucks, key=lambda k: (-trucks[k].cap_volume, k))
    ready = {k: day_start + (i // docks) * LOAD_SLOT_S for i, k in enumerate(order)}
    used: set[str] = set()
    groups = _sectors(source, loads, math.ceil(len(stops) / SECTOR_STOPS))
    fleets = _split_fleet(vehicles_db, groups) if len(groups) > 1 else [vehicles_db]
    jobs = []
    for g, (group, fleet) in enumerate(zip(groups, fleets)):
        ids = {dl.site.id for dl in group}
        keys = {v.id for v in fleet}
        jobs.append(([s for s in stops if s.meta["site_id"] in ids], [k for k in order if k in keys],
                     f"{source.code}/{g + 1}"))

    def solve_sector(job: tuple[list[PStop], list[str], str]) -> _WaveResult:
        return _waves(source, origin, tz, job[0], trucks, job[1], ready, used, waves, reload_s, day_end, budget_s,
                      params, job[2])

    # sectors are independent (disjoint stores and trucks): solve them side by side on the solver processes
    with ThreadPoolExecutor(max_workers=len(jobs), thread_name_prefix="sector") as pool:
        results = list(pool.map(solve_sector, jobs))
    routes = [rt for res in results for rt in res.routes]
    remaining = [s for res in results for s in res.remaining]
    reasons = {k: v for res in results for k, v in res.reasons.items()}
    notes = [n for res in results for n in res.notes]
    solve_time = max((res.solve_time_s for res in results), default=0.0)
    if len(results) > 1 and 0 < len(remaining) <= SECTOR_STOPS:
        # stores left over at sector boundaries: any truck with time left may take them
        cleanup = _waves(source, origin, tz, remaining, trucks, order, ready, used, 1, reload_s, day_end,
                         max(5.0, budget_s / 4), params, f"{source.code}/cleanup")
        routes += cleanup.routes
        remaining = cleanup.remaining
        reasons.update(cleanup.reasons)
        notes += cleanup.notes
        solve_time += cleanup.solve_time_s
    trips = _trips(loads, routes, {s.id: s for s in stops}, {v.id: v for v in vehicles_db}, d, origin, tz)
    _dock_schedule(source, trips)
    for t in trips:
        pts = [(source.lat, source.lng)] + [(v["location"]["lat"], v["location"]["lng"]) for v in t["stops"]] + \
              [(source.lat, source.lng)]
        t["geometry"], _ = routing.route_geometry(pts, profile_for(t["type"]))
        for v in t["stops"]:
            for k in ("arrival_at", "departure_at", "window_start", "window_end"):
                v[k] = v[k].isoformat().replace("+00:00", "Z") if isinstance(v[k], datetime) else v[k]
    unserved = []
    seen = set()
    sites = {dl.site.id: dl.site for dl in loads}
    for s in remaining:
        if s.meta.get("zone") == "backhaul" or s.meta["site_id"] in seen:
            continue
        seen.add(s.meta["site_id"])
        site = sites[s.meta["site_id"]]
        unserved.append({"site_id": site.id, "site_code": site.code, "reason": reasons.get(s.id, "capacity")})
    return trips, unserved, {"solve_time_s": round(solve_time, 2), "notes": notes, "sectors": len(groups)}


def _trips(loads: list[DestLoad], routes: list[tuple[PRoute, PVehicle]], stop_by_id: dict[str, PStop],
           vmap: dict[str, Vehicle], d: date, origin: datetime, tz: str) -> list[dict]:
    sites = {dl.site.id: dl.site for dl in loads}
    trips = []
    for r, pv in routes:
        veh = vmap[pv.vehicle_id]
        caps = _compartments(veh)
        visits: list[dict] = []
        zone_used: dict[str, float] = {}
        for sid, tm in zip(r.stop_ids, r.timings):
            ps = stop_by_id[sid]
            site_id = ps.meta["site_id"]
            if visits and visits[-1]["site_id"] == site_id:
                v = visits[-1]
            else:
                site = sites[site_id]
                tw0, tw1, _ = _windows(site, d, origin, site.timezone or tz)
                v = {"sequence": len(visits) + 1, "site_id": site_id, "site_code": site.code, "site_name": site.name,
                     "location": {"lat": site.lat, "lng": site.lng}, "arrival_at": origin + timedelta(seconds=tm.service_start),
                     "departure_at": origin + timedelta(seconds=tm.departure), "window_start": origin + timedelta(seconds=tw0),
                     "window_end": origin + timedelta(seconds=tw1), "late_s": 0, "cases": {}, "weight_kg": 0.0,
                     "volume_m3": 0.0, "backhaul_crates": 0}
                visits.append(v)
            v["departure_at"] = max(v["departure_at"], origin + timedelta(seconds=tm.departure))
            zone = ps.meta["zone"]
            if zone == "backhaul":
                v["backhaul_crates"] = int(math.ceil(ps.meta.get("crates_m3", 0) / 0.05))
                continue
            v["cases"][zone] = v["cases"].get(zone, 0) + int(ps.meta["cases"])
            v["weight_kg"] = round(v["weight_kg"] + ps.weight, 2)
            v["volume_m3"] = round(v["volume_m3"] + ps.volume, 3)
            if ps.deadline is not None:
                v["late_s"] = max(v["late_s"], max(0, tm.service_start - ps.deadline))
            zone_used[zone] = zone_used.get(zone, 0.0) + ps.volume
        fill = {z: (round(zone_used.get(z, 0.0) / caps[f"{z}_m3"], 3) if caps.get(f"{z}_m3") else None) for z in ZONES}
        overall = max(r.max_load[0] / veh.capacity_kg if veh.capacity_kg else 0,
                      sum(zone_used.values()) / veh.capacity_m3 if veh.capacity_m3 else 0)
        load_seq = []
        pos = 1
        for v in reversed(visits):  # last stop is loaded first (LIFO unloading)
            for z in ZONES:
                if v["cases"].get(z):
                    load_seq.append({"position": pos, "site_code": v["site_code"], "zone": z, "cases": v["cases"][z]})
                    pos += 1
        trips.append({"vehicle_id": veh.id, "plate": veh.plate_number, "type": veh.type, "trip_no": pv.trip_no,
                      "departure_at": origin + timedelta(seconds=r.start_time),
                      "return_at": origin + timedelta(seconds=r.end_time), "distance_m": r.distance_m,
                      "duration_s": r.duration_s, "cost": r.cost, "fill": {**fill, "overall": round(min(overall, 1.5), 3)},
                      "stops": visits, "load_sequence": load_seq,
                      "cases_total": sum(sum(v["cases"].values()) for v in visits)})
    # trip numbers per truck in departure order (a truck idle in wave 1 starts with trip 1 in wave 2)
    by_truck: dict[str, list[dict]] = {}
    for t in sorted(trips, key=lambda x: x["departure_at"]):
        by_truck.setdefault(t["vehicle_id"], []).append(t)
    for lst in by_truck.values():
        for k, t in enumerate(lst, start=1):
            t["trip_no"] = k
    return trips


def _dock_schedule(source: Site, trips: list[dict]) -> None:
    """LG-FR-95: departure slot per trip per dock; loading = 15 min + 12 s per case. Late slots shift the trip."""
    docks = max(1, source.dock_count or 1)
    free = [None] * docks
    for t in sorted(trips, key=lambda x: x["departure_at"]):
        load = timedelta(minutes=15) + timedelta(seconds=12 * t["cases_total"])
        desired_start = t["departure_at"] - load
        k = min(range(docks), key=lambda i: free[i] or datetime.min.replace(tzinfo=desired_start.tzinfo))
        start = max(desired_start, free[k]) if free[k] else desired_start
        depart = start + load
        free[k] = depart
        delay = depart - t["departure_at"]
        t["dock"], t["load_start_at"] = k + 1, start
        if delay > timedelta(0):
            t["departure_at"] += delay
            t["return_at"] += delay
            for v in t["stops"]:
                v["arrival_at"] += delay
                v["departure_at"] += delay
                v["late_s"] = max(v["late_s"], int((v["arrival_at"] - v["window_end"]).total_seconds())) \
                    if v["arrival_at"] > v["window_end"] else v["late_s"]
