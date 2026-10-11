"""Fast insertion and re-sequencing heuristics for live routes (LG-FR-30/31/32/34).

Physical rules respected:
* stops before/at a vehicle's frozen prefix never move (handled by the live context);
* a parcel already on a departed vehicle stays on that vehicle;
* a depot parcel can join a vehicle still at the depot, or a departed vehicle via a depot-reload visit;
* a rescue after breakdown visits the transfer point before delivering the transferred parcels.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

from app.services import geo
from app.services.eta.service_time import estimate_service_s
from app.services.planning.builder import LiveContext, LiveRoute
from app.services.planning.model import Problem, PRoute, PStop, PVehicle
from app.services.planning.simulate import objective, simulate
from app.services.routing_engine import routing

MAX_CANDIDATE_VEHICLES = 15
PAIR_WINDOW = 8


@dataclass
class TravelTable:
    """Matrix over [vehicle start, depot] + stops for one vehicle profile."""
    vehicle: PVehicle
    index: dict[str, int]
    durations: object
    distances: object

    def fn(self, a: str | None, b: str | None) -> tuple[int, int]:
        i = 0 if a is None else self.index[a]
        j = 1 if b is None else self.index[b]
        return int(self.durations[i, j]), int(self.distances[i, j])


def travel_table(problem: Problem, vehicle: PVehicle, stops: list[PStop]) -> TravelTable:
    pts = [vehicle.start, vehicle.end] + [(s.lat, s.lng) for s in stops]
    m = routing.matrix(pts, vehicle.profile, depart_at=problem.reference_time, avoid_toll=not vehicle.toll_allowed,
                       tzname=problem.tz)
    return TravelTable(vehicle, {s.id: 2 + i for i, s in enumerate(stops)}, m.durations, m.distances)


@dataclass
class Candidate:
    vehicle_key: str
    sequence: list[PStop]
    route: PRoute
    base: PRoute
    delta: float
    added: list[PStop] = field(default_factory=list)


def _eligible(v: PVehicle, s: PStop) -> bool:
    if s.allowed_vehicles is not None and v.key not in s.allowed_vehicles:
        return False
    if not s.required_skills <= v.skills:
        return False
    if s.allowed_vehicle_types and v.vehicle_type not in s.allowed_vehicle_types:
        return False
    return s.weight <= v.cap_weight and s.volume <= v.cap_volume and s.parcels <= v.cap_parcels


def _sequence_valid(seq: list[PStop], fixed_order: list[str]) -> bool:
    pos = {s.id: i for i, s in enumerate(seq)}
    for s in seq:
        if s.kind == "delivery" and s.load_origin.startswith(("pickup:", "reload:")):
            src = s.load_origin.split(":", 1)[1]
            if src in pos and pos[src] > pos[s.id]:
                return False
    last = -1
    for sid in fixed_order:
        if sid in pos:
            if pos[sid] < last:
                return False
            last = pos[sid]
    return True


def _nearest_vehicles(ctx: LiveContext, point: tuple[float, float], keys: list[str]) -> list[str]:
    def dist(k: str) -> float:
        lr = ctx.routes[k]
        pts = [lr.start_point] + [(s.lat, s.lng) for s in lr.open_stops]
        return min(geo.haversine_m(point[0], point[1], p[0], p[1]) for p in pts)
    return sorted(keys, key=dist)[:MAX_CANDIDATE_VEHICLES]


def current_sequences(ctx: LiveContext, problem: Problem) -> dict[str, list[PStop]]:
    by_id = {s.id: s for s in problem.stops}
    return {k: [by_id[s.id] for s in lr.open_stops if s.id in by_id] for k, lr in ctx.routes.items()}


def simulate_vehicle(lr: LiveRoute, seq: list[PStop], table: TravelTable) -> PRoute:
    return simulate(lr.vehicle, seq, table.fn, start_time=lr.start_time)


def best_insertion(ctx: LiveContext, problem: Problem, new_stops: list[PStop], depot_reload_s: int = 600,
                   budget_s: float = 20.0, sequences: dict[str, list[PStop]] | None = None) -> Candidate | None:
    """Cheapest feasible insertion of one order (delivery, or pickup+delivery pair) into a live route."""
    t0 = time.monotonic()
    seqs = sequences or current_sequences(ctx, problem)
    delivery = next(s for s in new_stops if s.kind == "delivery")
    pickup = next((s for s in new_stops if s.kind in ("pickup", "transfer_pickup")), None)
    keys = [k for k, lr in ctx.routes.items() if all(_eligible(lr.vehicle, s) for s in new_stops)]
    keys = _nearest_vehicles(ctx, (delivery.lat, delivery.lng), keys)
    best: Candidate | None = None
    for key in keys:
        if time.monotonic() - t0 > budget_s:
            break
        lr = ctx.routes[key]
        seq = seqs.get(key, [])
        extra: list[PStop] = list(new_stops)
        reload: PStop | None = None
        if pickup is None and delivery.load_origin == "depot" and lr.departed:
            reload = PStop(id=f"reload:{key}:{delivery.id}", kind="depot_reload", lat=ctx.depot.lat,
                           lng=ctx.depot.lng, service_s=depot_reload_s, unserved_penalty=0,
                           area="Depot", address=ctx.depot.name, meta={"kind": "depot_reload"})
            extra.append(reload)
        table = travel_table(problem, lr.vehicle, seq + extra)
        base = simulate_vehicle(lr, seq, table)
        base_obj = objective(base, lr.vehicle)
        options: list[list[PStop]] = []
        n = len(seq)
        if pickup is not None:
            for i in range(n + 1):
                for j in range(i, min(n, i + PAIR_WINDOW) + 1):
                    cand = seq[:i] + [pickup] + seq[i:j] + [delivery] + seq[j:]
                    options.append(cand)
        elif reload is not None:
            d_copy = PStop(**{**delivery.__dict__, "load_origin": f"reload:{reload.id}"})
            table.index[d_copy.id] = table.index[delivery.id]
            for i in range(n + 1):
                options.append(seq[:i] + [reload, d_copy] + seq[i:])
                for j in range(i + 1, min(n, i + 3) + 1):
                    options.append(seq[:i] + [reload] + seq[i:j] + [d_copy] + seq[j:])
        else:
            for i in range(n + 1):
                options.append(seq[:i] + [delivery] + seq[i:])
        for cand in options:
            if not _sequence_valid(cand, lr.vehicle.fixed_sequence):
                continue
            r = simulate_vehicle(lr, cand, table)
            if r.violations:
                continue
            delta = objective(r, lr.vehicle) - base_obj
            if best is None or delta < best.delta:
                added = [s for s in cand if s.id not in {x.id for x in seq}]
                best = Candidate(key, cand, r, base, delta, added)
    return best


def improve_sequence(lr: LiveRoute, seq: list[PStop], table: TravelTable, budget_s: float = 1.5) -> tuple[list[PStop], PRoute]:
    """2-opt + relocate local search on the open part of one route (precedence and locks respected)."""
    t0 = time.monotonic()
    best_seq = list(seq)
    best_route = simulate_vehicle(lr, best_seq, table)
    best_obj = objective(best_route, lr.vehicle)
    fixed = lr.vehicle.fixed_sequence
    improved = True
    while improved and time.monotonic() - t0 < budget_s:
        improved = False
        n = len(best_seq)
        # relocate
        for i in range(n):
            if time.monotonic() - t0 > budget_s:
                break
            for j in range(n):
                if i == j:
                    continue
                cand = best_seq[:i] + best_seq[i + 1:]
                cand.insert(j, best_seq[i])
                if not _sequence_valid(cand, fixed):
                    continue
                r = simulate_vehicle(lr, cand, table)
                obj = objective(r, lr.vehicle)
                if obj < best_obj - 1:
                    best_seq, best_route, best_obj, improved = cand, r, obj, True
                    break
            if improved:
                break
        if improved:
            continue
        # 2-opt
        for i in range(n - 1):
            if time.monotonic() - t0 > budget_s:
                break
            for j in range(i + 2, n + 1):
                cand = best_seq[:i] + best_seq[i:j][::-1] + best_seq[j:]
                if not _sequence_valid(cand, fixed):
                    continue
                r = simulate_vehicle(lr, cand, table)
                obj = objective(r, lr.vehicle)
                if obj < best_obj - 1:
                    best_seq, best_route, best_obj, improved = cand, r, obj, True
                    break
            if improved:
                break
    return best_seq, best_route


def make_transfer_stop(point: tuple[float, float], key: str, parcels: int, area: str | None) -> PStop:
    return PStop(id=f"transfer:{key}", kind="transfer_pickup", lat=point[0], lng=point[1],
                 service_s=estimate_service_s(None, parcels, 0, kind="transfer_pickup"), unserved_penalty=0,
                 area=area, address="Titik serah terima", meta={"kind": "transfer_pickup"})
