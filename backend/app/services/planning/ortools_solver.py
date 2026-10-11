"""Batch VRP with Google OR-Tools (LG-FR-20..26).

Objective (PRD §C):  Σ_v (c_km·d_v + c_hr·t_v) + Σ_s w_p(s)·max(0, a_s − D_s) + Σ_u P_u
  * c_km·d_v  → per-vehicle arc cost matrix (distance × cost_per_km)
  * c_hr·t_v  → span cost coefficient (route duration incl. waiting × cost_per_hour)
  * lateness  → soft upper bound on the time cumul at the deadline, priced per second
  * unserved  → disjunction penalty per stop
Constraints: hard windows, shifts (start/end cumul), max working hours (span bound), breaks, skills and vehicle
types (allowed vehicles), weight/volume/parcel capacity, pickup-and-delivery pairs, dispatcher locks (vehicle +
relative order), odd-even / truck-ban windows, optional workload balancing and H3 territories.
"""
from __future__ import annotations

import logging
import math
import time
from collections import Counter
from collections.abc import Callable

import numpy as np
from ortools.constraint_solver import pywrapcp, routing_enums_pb2

from app.services import geo
from app.services.planning.model import (
    CENTS,
    HORIZON_S,
    VOLUME_SCALE,
    WEIGHT_SCALE,
    Problem,
    PRoute,
    PStop,
    PVehicle,
    Solution,
    Unassigned,
)
from app.services.planning.simulate import simulate
from app.services.routing_engine import Matrix, routing

log = logging.getLogger("app.planning")

MatrixFn = Callable[[list[tuple[float, float]], str, bool], Matrix]
MANDATORY_PENALTY = 10**13
REASON_PRIORITY = ["skills", "vehicle_type", "capacity", "restriction", "shift", "time_window", "no_vehicle"]


def default_matrix_fn(problem: Problem) -> MatrixFn:
    ref = problem.reference_time or problem.origin

    def fn(points, profile, avoid_toll):
        return routing.matrix(points, profile, depart_at=ref, avoid_toll=avoid_toll, tzname=problem.tz)
    return fn


# --------------------------------------------------------------------------- consolidation

def consolidate(stops: list[PStop], vehicles: list[PVehicle]) -> list[PStop]:
    """Merge co-located deliveries (apartments, offices, malls) into one solver node (LG-FR-20 efficiency).

    Only stops with identical requirements (skills, vehicle types) are merged, and a group never exceeds the
    capacity of the vehicles eligible for it — merging must never make an otherwise servable stop unservable.
    """
    if not vehicles:
        return list(stops)
    singles: list[PStop] = []
    buckets: dict[tuple, list[PStop]] = {}
    for s in stops:
        if (s.kind != "delivery" or s.pair_with or s.mandatory or s.allowed_vehicles is not None or s.forbidden
                or s.load_origin != "depot" or s.extra or s.closed):
            singles.append(s)
        else:
            key = (round(s.lat, 4), round(s.lng, 4), s.required_skills, s.allowed_vehicle_types)
            buckets.setdefault(key, []).append(s)
    out = list(singles)
    for (_, _, skills, types), members in buckets.items():
        if len(members) == 1:
            out.append(members[0])
            continue
        eligible = [v for v in vehicles if skills <= v.skills and (not types or v.vehicle_type in types)]
        if not eligible:
            out.extend(members)  # unservable anyway: keep individual stops so each gets its own reason
            continue
        max_w = max(v.cap_weight for v in eligible)
        max_v = max(v.cap_volume for v in eligible)
        max_p = max(v.cap_parcels for v in eligible)
        members.sort(key=lambda m: (m.tw_end, m.deadline or HORIZON_S))
        group: list[PStop] = []
        for m in members:
            if group and _can_join(group, m, max_w, max_v, max_p):
                group.append(m)
                continue
            if group:
                out.append(_merge(group))
            group = [m]
        if group:
            out.append(_merge(group))
    return out


def _types_intersection(stops: list[PStop]) -> frozenset[str] | None:
    allowed: frozenset[str] | None = None
    for s in stops:
        if s.allowed_vehicle_types:
            allowed = s.allowed_vehicle_types if allowed is None else allowed & s.allowed_vehicle_types
    return allowed


def _can_join(group: list[PStop], m: PStop, max_w: float, max_v: float, max_p: int) -> bool:
    cand = group + [m]
    if max(s.tw_start for s in cand) > min(s.tw_end for s in cand):
        return False
    types = _types_intersection(cand)
    if types is not None and not types:
        return False
    return (sum(s.weight for s in cand) <= max_w and sum(s.volume for s in cand) <= max_v
            and sum(s.parcels for s in cand) <= max_p)


def _merge(group: list[PStop]) -> PStop:
    if len(group) == 1:
        return group[0]
    services = [s.service_s for s in group]
    service = int(max(services) + 0.35 * (sum(services) - max(services)))
    deadlines = [s.deadline for s in group if s.deadline is not None]
    first = group[0]
    return PStop(
        id=f"grp:{first.id}", kind="delivery", lat=first.lat, lng=first.lng,
        order_ids=[o for s in group for o in s.order_ids], service_s=service,
        weight=sum(s.weight for s in group), volume=sum(s.volume for s in group),
        parcels=sum(s.parcels for s in group),
        tw_start=max(s.tw_start for s in group), tw_end=min(s.tw_end for s in group),
        deadline=min(deadlines) if deadlines else None,
        late_cost_per_s=sum(s.late_cost_per_s for s in group),
        unserved_penalty=sum(s.unserved_penalty for s in group),
        required_skills=frozenset().union(*[s.required_skills for s in group]),
        allowed_vehicle_types=_types_intersection(group) or frozenset(),
        priority=min(s.priority for s in group), service_type=first.service_type, area=first.area,
        address=first.address, members=list(group),
    )


def expand_route(route: PRoute, stops_by_id: dict[str, PStop]) -> PRoute:
    """Replace consolidated group nodes by their members (same arrival, consecutive sequence)."""
    ids: list[str] = []
    timings = []
    for sid, tm in zip(route.stop_ids, route.timings):
        s = stops_by_id[sid]
        if s.members:
            for m in s.members:
                ids.append(m.id)
                late = max(0, tm.service_start - m.deadline) if m.deadline is not None else 0
                timings.append(type(tm)(m.id, tm.arrival, tm.service_start, tm.departure, tm.wait, late,
                                        tm.load_after))
        else:
            ids.append(sid)
            timings.append(tm)
    route.stop_ids = ids
    route.timings = timings
    return route


# --------------------------------------------------------------------------- nodes & matrices

def solver_stops(problem: Problem) -> list[PStop]:
    if (problem.params or {}).get("consolidate_same_address", True):
        return consolidate(list(problem.stops), problem.vehicles)
    return list(problem.stops)


def solver_nodes(problem: Problem, stops: list[PStop]):
    """Node layout: depot, distinct vehicle start/end points, then one node per (consolidated) stop."""
    locs: list[tuple[float, float]] = [(problem.depot_lat, problem.depot_lng)]

    def node_for(pt: tuple[float, float]) -> int:
        for i, q in enumerate(locs):
            if geo.haversine_m(pt[0], pt[1], q[0], q[1]) < 3:
                return i
        locs.append(pt)
        return len(locs) - 1

    starts = [node_for(v.start) for v in problem.vehicles]
    ends = [node_for(v.end) for v in problem.vehicles]
    first_stop_node = len(locs)
    for s in stops:
        locs.append((s.lat, s.lng))
    return locs, starts, ends, first_stop_node


def precompute_matrices(problem: Problem, matrix_fn: MatrixFn | None = None) -> dict[tuple[str, bool], Matrix]:
    """Matrices for every routing group, computed in the parent process (cache + traffic overlay apply)."""
    if not problem.stops or not problem.vehicles:
        return {}
    fn = matrix_fn or default_matrix_fn(problem)
    locs, *_ = solver_nodes(problem, solver_stops(problem))
    return {g: fn(locs, g[0], g[1]) for g in {(v.profile, not v.toll_allowed) for v in problem.vehicles}}


def matrix_fn_from(precomputed: dict[tuple[str, bool], Matrix]) -> MatrixFn:
    def fn(points, profile, avoid_toll):
        m = precomputed[(profile, avoid_toll)]
        if m.durations.shape[0] != len(points):
            raise ValueError("precomputed matrix does not match the node layout")
        return m
    return fn


# --------------------------------------------------------------------------- solver

class OrToolsSolver:
    name = "ortools"

    def __init__(self, matrix_fn: MatrixFn | None = None):
        self.matrix_fn = matrix_fn

    def solve(self, problem: Problem, time_limit_s: float = 30, progress: Callable[[float], None] | None = None,
              _relaxed: bool = False) -> Solution:
        t0 = time.monotonic()
        params = problem.params or {}
        matrix_fn = self.matrix_fn or default_matrix_fn(problem)
        vehicles = problem.vehicles
        all_stops = list(problem.stops)
        if not all_stops:
            return Solution(routes=[], unassigned=[], solver=self.name, solve_time_s=0.0)
        if not vehicles:
            return Solution(routes=[], unassigned=[Unassigned(s.id, "no_vehicle") for s in all_stops],
                            solver=self.name, status="no_vehicles")

        stops = solver_stops(problem)
        stops_by_id = {s.id: s for s in stops}

        # ---- nodes ---------------------------------------------------------------------------
        locs, starts, ends, first_stop_node = solver_nodes(problem, stops)
        n_nodes = len(locs)
        node_of = {s.id: first_stop_node + i for i, s in enumerate(stops)}
        service = np.zeros(n_nodes, dtype=np.int64)
        for s in stops:
            service[node_of[s.id]] = s.service_s

        # ---- matrices per routing profile ------------------------------------------------------
        group_of: list[tuple[str, bool]] = [(v.profile, not v.toll_allowed) for v in vehicles]
        mats: dict[tuple[str, bool], Matrix] = {}
        for g in set(group_of):
            mats[g] = matrix_fn(locs, g[0], g[1])
        notes = sorted({n for m in mats.values() for n in m.notes})

        # ---- feasibility prefilter -> allowed vehicles & upfront unassigned ---------------------
        unassigned: list[Unassigned] = []
        allowed: dict[str, list[int]] = {}
        for s in stops:
            ok, reasons = self._allowed(s, vehicles, starts, ends, group_of, mats, node_of[s.id])
            if params.get("use_territories") and ok:
                ok = self._territory_filter(s, ok, vehicles)
            allowed[s.id] = ok
        # pickup & delivery partners must share a vehicle
        for s in stops:
            if s.pair_with and s.pair_with in allowed:
                common = sorted(set(allowed[s.id]) & set(allowed[s.pair_with]))
                allowed[s.id] = common
                allowed[s.pair_with] = common
        model_stops: list[PStop] = []
        for s in stops:
            if allowed[s.id]:
                model_stops.append(s)
            else:
                _, reasons = self._allowed(s, vehicles, starts, ends, group_of, mats, node_of[s.id])
                code = next((r for r in REASON_PRIORITY if reasons.get(r)), "no_vehicle")
                unassigned.extend(Unassigned(m.id, code) for m in (s.members or [s]))
        if not model_stops:
            return Solution(routes=[], unassigned=unassigned, solver=self.name, status="no_feasible_stops",
                            solve_time_s=time.monotonic() - t0, notes=notes)

        # ---- OR-Tools model on the sub-matrix of feasible stops ---------------------------------
        model_ids = {s.id for s in model_stops}
        sub_nodes = list(range(first_stop_node)) + [node_of[s.id] for s in model_stops]
        sub_ix = np.ix_(sub_nodes, sub_nodes)
        mnode_of = {s.id: first_stop_node + k for k, s in enumerate(model_stops)}   # model node ids
        mstop_at = {first_stop_node + k: s for k, s in enumerate(model_stops)}
        msvc = service[sub_nodes]
        manager = pywrapcp.RoutingIndexManager(len(sub_nodes), len(vehicles), starts, ends)
        model = pywrapcp.RoutingModel(manager)
        solver = model.solver()

        # time transit per routing group: travel + service at the from-node
        time_cb: dict[tuple[str, bool], int] = {}
        for g, m in mats.items():
            mat = (m.durations[sub_ix] + msvc[:, None]).astype(np.int64)
            time_cb[g] = model.RegisterTransitMatrix(mat.tolist())
        # distance cost per (group, cost_per_km)
        cost_cb: dict[tuple, int] = {}
        for vi, v in enumerate(vehicles):
            ckm = max(v.cost_per_km, 100)
            key = (group_of[vi], ckm)
            if key not in cost_cb:
                cm = np.rint(mats[group_of[vi]].distances[sub_ix] * (ckm * CENTS / 1000.0)).astype(np.int64)
                cost_cb[key] = model.RegisterTransitMatrix(cm.tolist())
            model.SetArcCostEvaluatorOfVehicle(cost_cb[key], vi)
            if v.fixed_cost:
                model.SetFixedCostOfVehicle(int(v.fixed_cost * CENTS), vi)

        model.AddDimensionWithVehicleTransits([time_cb[group_of[vi]] for vi in range(len(vehicles))],
                                              HORIZON_S, HORIZON_S, False, "Time")
        tdim = model.GetDimensionOrDie("Time")
        for vi, v in enumerate(vehicles):
            start_idx, end_idx = model.Start(vi), model.End(vi)
            lo, hi = max(0, v.start_time), max(v.start_time, min(HORIZON_S, v.end_time))
            tdim.CumulVar(start_idx).SetRange(lo, hi)
            tdim.CumulVar(end_idx).SetRange(lo, hi)
            tdim.SetSpanUpperBoundForVehicle(max(0, int(v.max_duration)), vi)
            tdim.SetSpanCostCoefficientForVehicle(int(round(v.cost_per_hour * CENTS / 3600.0)), vi)
            model.AddVariableMinimizedByFinalizer(tdim.CumulVar(start_idx))
            model.AddVariableMinimizedByFinalizer(tdim.CumulVar(end_idx))
        for s in model_stops:
            idx = manager.NodeToIndex(mnode_of[s.id])
            lo = max(0, min(s.tw_start, HORIZON_S))
            hi = max(lo, min(s.tw_end, HORIZON_S))
            tdim.CumulVar(idx).SetRange(lo, hi)
            for a, b in s.closed:
                if lo < a < b < hi:
                    tdim.CumulVar(idx).RemoveInterval(int(a), int(b) - 1)
            if s.deadline is not None and s.deadline < hi and s.late_cost_per_s > 0:
                tdim.SetCumulVarSoftUpperBound(idx, max(lo, s.deadline), int(s.late_cost_per_s))

        # breaks (driver rest / prayer windows)
        if params.get("include_breaks", True) and len(vehicles) <= 120:
            visit_transit = [0] * model.Size()
            for index in range(model.Size()):
                visit_transit[index] = int(msvc[manager.IndexToNode(index)])
            for vi, v in enumerate(vehicles):
                if not v.breaks:
                    continue
                intervals = [solver.FixedDurationIntervalVar(max(0, b.start_min), max(b.start_min, b.start_max),
                                                             b.duration, False, f"break_{vi}_{k}")
                             for k, b in enumerate(v.breaks)]
                tdim.SetBreakIntervalsOfVehicle(intervals, vi, visit_transit)

        # capacities
        n_model_nodes = len(sub_nodes)
        self._add_capacity(model, vehicles, model_stops, mnode_of, n_model_nodes)
        extra_keys = sorted({k for v in vehicles for k in v.extra_caps} | {k for st in model_stops for k in st.extra})
        for key in extra_keys:
            demand = [0] * n_model_nodes
            for st in model_stops:
                demand[mnode_of[st.id]] = int(math.ceil(st.extra.get(key, 0.0) * 1000 - 1e-9))
            cb = model.RegisterUnaryTransitVector(demand)
            caps = [int(math.floor(v.extra_caps.get(key, 0.0) * 1000 + 1e-6)) for v in vehicles]
            model.AddDimensionWithVehicleCapacity(cb, 0, caps, True, f"x_{key}")
        # multi-trip: trip k+1 leaves only after trip k is back and reloaded
        index_of_key = {v.key: i for i, v in enumerate(vehicles)}
        for vi, v in enumerate(vehicles):
            if v.follows and v.follows in index_of_key:
                pi = index_of_key[v.follows]
                solver.Add(tdim.CumulVar(model.End(pi)) + int(v.reload_s) <= tdim.CumulVar(model.Start(vi)))

        # workload balancing (LG-FR-24) and per-route stop cap
        count = [0] * n_model_nodes
        for s in model_stops:
            count[mnode_of[s.id]] = len(s.order_ids) or 1
        count_cb = model.RegisterUnaryTransitVector(count)
        max_stops = int(params.get("max_stops_per_route") or 10_000)
        model.AddDimension(count_cb, 0, max_stops, True, "Stops")
        if params.get("balance_workload", True) and len(vehicles) > 1:
            sdim = model.GetDimensionOrDie("Stops")
            total = sum(count)
            target = math.ceil(total / len(vehicles) * 1.15) + 1
            weight = int(params.get("balance_penalty_idr", 4000)) * CENTS
            for vi in range(len(vehicles)):
                sdim.SetCumulVarSoftUpperBound(model.End(vi), target, weight)

        # disjunctions / pairs / locks / restrictions
        pair_done: set[str] = set()
        for s in model_stops:
            idx = manager.NodeToIndex(mnode_of[s.id])
            ok = allowed[s.id]
            if len(ok) < len(vehicles):
                # (SetAllowedVehiclesForIndex's absl::Span binding is broken in some wheels; -1 = unperformed)
                model.VehicleVar(idx).SetValues([int(x) for x in ok] + [-1])
            penalty = MANDATORY_PENALTY if (s.mandatory and _relaxed) else int(max(1, s.unserved_penalty))
            if not s.mandatory or _relaxed:
                model.AddDisjunction([idx], penalty)
            if s.pair_with and s.pair_with in model_ids and s.id not in pair_done:
                p, d = (s, stops_by_id[s.pair_with]) if s.pair_role == "pickup" else (stops_by_id[s.pair_with], s)
                pi, di = manager.NodeToIndex(mnode_of[p.id]), manager.NodeToIndex(mnode_of[d.id])
                model.AddPickupAndDelivery(pi, di)
                solver.Add(model.VehicleVar(pi) == model.VehicleVar(di))
                solver.Add(model.ActiveVar(pi) == model.ActiveVar(di))
                solver.Add(tdim.CumulVar(pi) + p.service_s <= tdim.CumulVar(di))
                pair_done.update({p.id, d.id})
            for vkey, a, b in s.forbidden:
                vi = next((i for i, v in enumerate(vehicles) if v.key == vkey), None)
                if vi is None or vi not in ok:
                    continue
                c1 = solver.IsDifferentCstVar(model.VehicleVar(idx), vi)
                c2 = solver.IsLessOrEqualCstVar(tdim.CumulVar(idx), max(0, a - s.service_s))
                c3 = solver.IsGreaterOrEqualCstVar(tdim.CumulVar(idx), b)
                solver.Add(c1 + c2 + c3 >= 1)
        for v in vehicles:
            seq = [sid for sid in v.fixed_sequence if sid in model_ids]
            for a, b in zip(seq, seq[1:]):
                ia, ib = manager.NodeToIndex(mnode_of[a]), manager.NodeToIndex(mnode_of[b])
                solver.Add(tdim.CumulVar(ia) + stops_by_id[a].service_s <= tdim.CumulVar(ib))

        # ---- search ----------------------------------------------------------------------------
        search = pywrapcp.DefaultRoutingSearchParameters()
        n_model = len(model_stops)
        if params.get("first_solution_strategy"):
            search.first_solution_strategy = getattr(routing_enums_pb2.FirstSolutionStrategy,
                                                     params["first_solution_strategy"])
        elif n_model <= 250:
            search.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PARALLEL_CHEAPEST_INSERTION
        else:
            search.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
        search.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
        remaining = max(1.0, float(time_limit_s) - (time.monotonic() - t0))
        search.time_limit.FromMilliseconds(int(remaining * 1000))
        search.log_search = False

        if progress is not None:
            started = time.monotonic()

            def _cb():
                progress(min(0.99, (time.monotonic() - started) / remaining))
            model.AddAtSolutionCallback(_cb)

        solution = model.SolveWithParameters(search)
        if solution is None:
            has_mandatory = any(s.mandatory for s in model_stops)
            if has_mandatory and not _relaxed:
                log.warning("no solution with mandatory locks; retrying with relaxed locks")
                relaxed = self.solve(problem, max(5.0, time_limit_s / 2), progress, _relaxed=True)
                relaxed.notes.append("locked stops relaxed: original locks were infeasible")
                return relaxed
            log.warning("OR-Tools found no solution (status %s)", model.status())
            return Solution(routes=[], unassigned=unassigned + [Unassigned(m.id, "unknown") for s in model_stops
                                                                  for m in (s.members or [s])],
                            solver=self.name, status="no_solution", solve_time_s=time.monotonic() - t0, notes=notes)

        # ---- extract ---------------------------------------------------------------------------
        routes: list[PRoute] = []
        served: set[str] = set()
        solver_seqs: dict[str, list[PStop]] = {}
        for vi, v in enumerate(vehicles):
            index = solution.Value(model.NextVar(model.Start(vi)))
            seq: list[PStop] = []
            while not model.IsEnd(index):
                seq.append(mstop_at[manager.IndexToNode(index)])
                index = solution.Value(model.NextVar(index))
            if not seq:
                continue
            start_cumul = solution.Value(tdim.CumulVar(model.Start(vi)))
            g = group_of[vi]
            route = simulate(v, seq, _travel_fn(mats[g], node_of, starts[vi], ends[vi]), start_time=start_cumul)
            routes.append(expand_route(route, stops_by_id))
            solver_seqs[v.key] = seq
            served.update(s.id for s in seq)
        dropped = [s for s in model_stops if s.id not in served]
        total_demand = (sum(s.weight for s in model_stops), sum(s.volume for s in model_stops),
                        sum(s.parcels for s in model_stops))
        fleet_cap = (sum(v.cap_weight for v in vehicles), sum(v.cap_volume for v in vehicles),
                     sum(v.cap_parcels for v in vehicles))
        over_capacity = any(d > c for d, c in zip(total_demand, fleet_cap))
        for s in dropped:
            code = self._drop_reason(s, over_capacity, vehicles, starts, group_of, mats, node_of)
            unassigned.extend(Unassigned(m.id, code) for m in (s.members or [s]))

        sol = Solution(routes=routes, unassigned=unassigned, solver=self.name,
                       objective=int(solution.ObjectiveValue() / CENTS), solve_time_s=time.monotonic() - t0,
                       notes=notes)
        if problem.loading_docks and problem.dock_minutes:
            self._dock_schedule(problem, sol, mats, group_of, node_of, starts, ends, stops_by_id, solver_seqs)
        return sol

    # ------------------------------------------------------------------------------------------
    @staticmethod
    def _allowed(s: PStop, vehicles, starts, ends, group_of, mats, node) -> tuple[list[int], Counter]:
        ok: list[int] = []
        reasons: Counter = Counter()
        for vi, v in enumerate(vehicles):
            if s.allowed_vehicles is not None and v.key not in s.allowed_vehicles:
                reasons["no_vehicle"] += 1
                continue
            if not s.required_skills <= v.skills:
                reasons["skills"] += 1
                continue
            if s.allowed_vehicle_types and v.vehicle_type not in s.allowed_vehicle_types:
                reasons["vehicle_type"] += 1
                continue
            if s.weight > v.cap_weight + 1e-9 or s.volume > v.cap_volume + 1e-9 or s.parcels > v.cap_parcels:
                reasons["capacity"] += 1
                continue
            if any(q > v.extra_caps.get(k, 0.0) + 1e-9 for k, q in s.extra.items() if q > 0):
                reasons["capacity"] += 1  # e.g. chilled goods on a truck without a chilled compartment
                continue
            m = mats[group_of[vi]]
            earliest = v.start_time + int(m.durations[starts[vi], node])
            if earliest > s.tw_end:
                reasons["time_window" if s.tw_end < v.end_time else "shift"] += 1
                continue
            back = int(m.durations[node, ends[vi]])
            if max(earliest, s.tw_start) + s.service_s + back > v.end_time:
                reasons["shift"] += 1
                continue
            blocked = False
            for vkey, a, b in s.forbidden:
                if vkey == v.key and a <= max(earliest, s.tw_start) and b >= s.tw_end:
                    blocked = True
                    break
            if blocked:
                reasons["restriction"] += 1
                continue
            ok.append(vi)
        return ok, reasons

    @staticmethod
    def _territory_filter(s: PStop, ok: list[int], vehicles: list[PVehicle]) -> list[int]:
        cell7 = geo.cell(s.lat, s.lng, 7)
        for k in (0, 1, 2):
            ring = set(geo.disk(cell7, k))
            pick = [vi for vi in ok if vehicles[vi].territory and ring & vehicles[vi].territory]
            if pick:
                return pick
        return ok

    @staticmethod
    def _add_capacity(model, vehicles, stops, node_of, n_nodes) -> None:
        has_pickups = any(s.is_pickup or s.load_origin.startswith("pickup:") for s in stops)
        dims = (("Weight", "weight", "cap_weight", WEIGHT_SCALE), ("Volume", "volume", "cap_volume", VOLUME_SCALE),
                ("Parcels", "parcels", "cap_parcels", 1))
        for name, attr, cap_attr, scale in dims:
            caps = [int(math.floor(getattr(v, cap_attr) * scale + 1e-6)) for v in vehicles]
            if not has_pickups:
                demand = [0] * n_nodes
                for s in stops:
                    if s.kind == "delivery":
                        demand[node_of[s.id]] = int(math.ceil(getattr(s, attr) * scale - 1e-9))
                cb = model.RegisterUnaryTransitVector(demand)
                model.AddDimensionWithVehicleCapacity(cb, 0, caps, True, name)
                continue
            net = [0] * n_nodes
            depot_load = [0] * n_nodes
            for s in stops:
                q = int(math.ceil(getattr(s, attr) * scale - 1e-9))
                node = node_of[s.id]
                if s.kind == "delivery" and s.load_origin in ("depot", "onboard"):
                    net[node] = -q
                    depot_load[node] = q
                elif s.kind == "delivery":
                    net[node] = -q
                elif s.kind in ("pickup", "transfer_pickup"):
                    net[node] = q
            cb = model.RegisterUnaryTransitVector(net)
            model.AddDimensionWithVehicleCapacity(cb, 0, caps, False, name)
            cb2 = model.RegisterUnaryTransitVector(depot_load)
            model.AddDimensionWithVehicleCapacity(cb2, 0, [10**9] * len(vehicles), True, name + "Depot")
            load_dim = model.GetDimensionOrDie(name)
            dep_dim = model.GetDimensionOrDie(name + "Depot")
            for vi in range(len(vehicles)):
                model.solver().Add(load_dim.CumulVar(model.Start(vi)) == dep_dim.CumulVar(model.End(vi)))

    @staticmethod
    def _drop_reason(s: PStop, over_capacity: bool, vehicles, starts, group_of, mats, node_of) -> str:
        if over_capacity:
            return "capacity"
        slack = []
        for vi, v in enumerate(vehicles):
            earliest = v.start_time + int(mats[group_of[vi]].durations[starts[vi], node_of[s.id]])
            slack.append(s.tw_end - max(earliest, s.tw_start))
        if slack and max(slack) < 45 * 60:
            return "time_window"
        return "penalty_tradeoff"

    def _dock_schedule(self, problem: Problem, sol: Solution, mats, group_of, node_of, starts, ends,
                       stops_by_id, solver_seqs: dict[str, list[PStop]]) -> None:
        """Assign loading docks (LG-FR-01 dock capacity); delay departures that do not fit and re-time."""
        load_s = problem.dock_minutes * 60
        docks_free = [problem.depot_open_s] * max(1, problem.loading_docks)
        veh_index = {v.key: i for i, v in enumerate(problem.vehicles)}
        depot = (problem.depot_lat, problem.depot_lng)
        candidates = []
        for r in sol.routes:
            v = problem.vehicles[veh_index[r.vehicle_key]]
            if v.departed or geo.haversine_m(v.start[0], v.start[1], depot[0], depot[1]) > 50:
                continue
            candidates.append((r.start_time, r, v))
        candidates.sort(key=lambda x: x[0])
        for desired, r, v in candidates:
            d = min(range(len(docks_free)), key=lambda k: docks_free[k])
            load_start = max(docks_free[d], desired - load_s, problem.depot_open_s)
            depart = load_start + load_s
            docks_free[d] = depart
            if depart > desired:
                vi = veh_index[r.vehicle_key]
                new = simulate(v, solver_seqs[r.vehicle_key],
                               _travel_fn(mats[group_of[vi]], node_of, starts[vi], ends[vi]), start_time=depart)
                r.__dict__.update(expand_route(new, stops_by_id).__dict__)
            sol.dock_schedule.append({"vehicle_key": r.vehicle_key, "dock": d + 1, "load_start": load_start,
                                      "depart": depart})


def _travel_fn(m: Matrix, node_of: dict[str, int], start_node: int, end_node: int):
    def fn(a: str | None, b: str | None) -> tuple[int, int]:
        i = start_node if a is None else node_of[a]
        j = end_node if b is None else node_of[b]
        return int(m.durations[i, j]), int(m.distances[i, j])
    return fn
