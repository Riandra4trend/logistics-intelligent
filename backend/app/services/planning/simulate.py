"""Deterministic route timing simulation shared by the batch solver, insertion heuristic and ETA engine.

Rules: wait for the window opening; lateness against the soft deadline; breaks are taken as soon as they are
due (at a departure or during waiting time); loads follow each stop's `load_origin`.
"""
from __future__ import annotations

from collections.abc import Callable

from app.services.planning.model import BreakSpec, PRoute, PStop, PVehicle, StopTiming

TravelFn = Callable[[str | None, str | None], tuple[int, int]]  # (from stop id|None=vehicle start, to) -> (sec, m)


def initial_load(stops: list[PStop]) -> list[float]:
    w = v = p = 0.0
    for s in stops:
        if s.kind in ("delivery",) and s.load_origin in ("depot", "onboard"):
            w += s.weight
            v += s.volume
            p += s.parcels
    return [w, v, p]


def simulate(vehicle: PVehicle, seq: list[PStop], travel: TravelFn, start_time: int | None = None,
             start_load: list[float] | None = None, breaks_done: int = 0) -> PRoute:
    t = vehicle.start_time if start_time is None else start_time
    route = PRoute(vehicle_key=vehicle.key, stop_ids=[s.id for s in seq], start_time=t)
    load = list(start_load) if start_load is not None else initial_load(seq)
    max_load = list(load)
    pending: list[BreakSpec] = sorted(vehicle.breaks, key=lambda b: b.start_min)[breaks_done:]
    # a break whose window closed before the route starts was taken before departure (as OR-Tools places it)
    pending = [b for b in pending if b.start_max >= t]
    reload_loads: dict[str, list[float]] = {}
    pickup_loads: dict[str, list[float]] = {}
    for s in seq:
        if s.kind == "delivery" and s.load_origin.startswith("reload:"):
            acc = reload_loads.setdefault(s.load_origin.split(":", 1)[1], [0.0, 0.0, 0.0])
            acc[0] += s.weight; acc[1] += s.volume; acc[2] += s.parcels
        elif s.kind == "delivery" and s.load_origin.startswith("pickup:"):
            acc = pickup_loads.setdefault(s.load_origin.split(":", 1)[1], [0.0, 0.0, 0.0])
            acc[0] += s.weight; acc[1] += s.volume; acc[2] += s.parcels

    def take_breaks(now: int, next_arrival_if_leave: int) -> int:
        while pending:
            b = pending[0]
            if now >= b.start_min or next_arrival_if_leave > b.start_max:
                bstart = max(now, b.start_min)
                route.breaks.append((bstart, bstart + b.duration, b.name))
                now = bstart + b.duration
                pending.pop(0)
            else:
                break
        return now

    prev: str | None = None
    distance = 0
    late_cost = 0
    for s in seq:
        sec, m = travel(prev, s.id)
        t = take_breaks(t, t + sec)
        arrival = t + sec
        distance += m
        service_start = max(arrival, s.tw_start)
        for a, b in s.closed:  # wait for the next receiving window
            if a <= service_start < b:
                service_start = b
        # drivers rest while waiting for a window to open (service starts after the break if it overruns)
        if pending and service_start > arrival:
            b = pending[0]
            bstart = max(arrival, b.start_min)
            if bstart <= b.start_max and bstart < service_start:
                route.breaks.append((bstart, bstart + b.duration, b.name))
                service_start = max(service_start, bstart + b.duration)
                pending.pop(0)
        late = 0
        if s.deadline is not None and service_start > s.deadline:
            late = service_start - s.deadline
            late_cost += late * s.late_cost_per_s
            route.late_stops += 1
        if service_start > s.tw_end:
            route.violations.append(f"tw:{s.id}")
        # load changes
        if s.kind == "delivery":
            load[0] -= s.weight; load[1] -= s.volume; load[2] -= s.parcels
        elif s.kind in ("pickup", "transfer_pickup"):
            add = pickup_loads.get(s.id)
            if add:
                load[0] += add[0]; load[1] += add[1]; load[2] += add[2]
            elif s.kind == "pickup" and s.pair_with is None:
                load[0] += s.weight; load[1] += s.volume; load[2] += s.parcels   # pure pickup (return to depot)
        elif s.kind == "depot_reload":
            add = reload_loads.get(s.id)
            if add:
                load[0] += add[0]; load[1] += add[1]; load[2] += add[2]
        for k in range(3):
            max_load[k] = max(max_load[k], load[k])
        departure = service_start + s.service_s
        route.timings.append(StopTiming(s.id, arrival, service_start, departure, service_start - arrival, late,
                                        (round(load[0], 3), round(load[1], 4), int(round(load[2])))))
        t = departure
        prev = s.id
    sec, m = travel(prev, None) if seq else (0, 0)
    t = take_breaks(t, t + sec) if seq else t
    route.end_time = t + sec
    distance += m
    route.distance_m = int(distance)
    route.duration_s = int(route.end_time - route.start_time)
    route.late_cost = int(late_cost / 100)
    route.max_load = (round(max_load[0], 3), round(max_load[1], 4), int(round(max_load[2])))
    caps = (vehicle.cap_weight, vehicle.cap_volume, vehicle.cap_parcels)
    util = 0.0
    for k in range(3):
        if caps[k] and caps[k] > 0:
            util = max(util, max_load[k] / caps[k])
            if max_load[k] > caps[k] * 1.0001:
                route.violations.append(f"capacity:{('weight', 'volume', 'parcels')[k]}")
    for key, cap in (vehicle.extra_caps or {}).items():
        used = sum(s.extra.get(key, 0.0) for s in seq if s.kind == "delivery")
        if cap > 0:
            util = max(util, used / cap)
        if used > cap * 1.0001:
            route.violations.append(f"capacity:{key}")
    for s in seq:
        for key, q in s.extra.items():
            if q > 0 and key not in (vehicle.extra_caps or {}):
                route.violations.append(f"capacity:{key}")
    route.utilization = round(util, 4)
    if seq and route.end_time > vehicle.end_time:
        route.violations.append("shift_end")
    if seq and route.duration_s > vehicle.max_duration:
        route.violations.append("max_duration")
    if seq:
        km = route.distance_m / 1000.0
        hours = route.duration_s / 3600.0
        route.cost = int(round(km * vehicle.cost_per_km + hours * vehicle.cost_per_hour + vehicle.fixed_cost))
    return route


def objective(route: PRoute, vehicle: PVehicle) -> float:
    """Comparable objective in IDR: transport cost + lateness penalties (+ violation guard)."""
    return route.cost + route.late_cost + (10**9 if route.violations else 0)
