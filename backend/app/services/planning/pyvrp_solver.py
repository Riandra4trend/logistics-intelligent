"""PyVRP benchmark solver (PRD stack: "quality check against OR-Tools on pilot data").

Uses the same node layout and travel matrices as the OR-Tools solver so results are directly comparable.
Benchmark scope: capacities (weight/volume/parcels), shifts and working hours, time windows (deadlines are hard
in PyVRP), optional stops with prizes = unserved penalties. Not modelled: skills / vehicle-type restrictions,
pickup-and-delivery pairs, breaks, dispatcher locks — such stops are reported unassigned with a note.
Final timings/costs are recomputed with the shared simulator, exactly like OR-Tools output.
"""
from __future__ import annotations

import logging
import time

from app.services.planning.model import CENTS, VOLUME_SCALE, WEIGHT_SCALE, Problem, PRoute, Solution, Unassigned
from app.services.planning.ortools_solver import (
    MatrixFn,
    _travel_fn,
    default_matrix_fn,
    expand_route,
    solver_nodes,
    solver_stops,
)
from app.services.planning.simulate import simulate

log = logging.getLogger("app.planning.pyvrp")


class PyVrpSolver:
    name = "pyvrp"

    def __init__(self, matrix_fn: MatrixFn | None = None):
        self.matrix_fn = matrix_fn

    def solve(self, problem: Problem, time_limit_s: float = 30) -> Solution:
        t0 = time.monotonic()
        from pyvrp import Model
        from pyvrp.stop import MaxRuntime

        vehicles = problem.vehicles
        stops = solver_stops(problem)
        if not stops:
            return Solution(routes=[], unassigned=[], solver=self.name)
        if not vehicles:
            return Solution(routes=[], unassigned=[Unassigned(s.id, "no_vehicle") for s in stops], solver=self.name)
        matrix_fn = self.matrix_fn or default_matrix_fn(problem)
        locs, starts, ends, first_stop_node = solver_nodes(problem, stops)
        node_of = {s.id: first_stop_node + i for i, s in enumerate(stops)}
        groups = sorted({(v.profile, not v.toll_allowed) for v in vehicles})
        mats = {g: matrix_fn(locs, g[0], g[1]) for g in groups}

        unsupported = [s for s in stops if s.pair_with or s.is_pickup or s.mandatory or s.allowed_vehicles is not None
                       or s.required_skills or s.allowed_vehicle_types or s.extra]
        unsupported_ids = {s.id for s in unsupported}
        modelled = [s for s in stops if s.id not in unsupported_ids]

        m = Model()
        locations = [m.add_location(x=round(lo * 1e5), y=round(la * 1e5)) for la, lo in locs]
        profiles = {g: m.add_profile(name=f"{g[0]}{'-notoll' if g[1] else ''}") for g in groups}
        depot_of_node: dict[int, object] = {}
        for node in sorted(set(starts) | set(ends)):
            depot_of_node[node] = m.add_depot(locations[node])
        for vi, v in enumerate(vehicles):
            m.add_vehicle_type(
                num_available=1,
                capacity=[int(v.cap_weight * WEIGHT_SCALE), int(v.cap_volume * VOLUME_SCALE), int(v.cap_parcels)],
                start_depot=depot_of_node[starts[vi]], end_depot=depot_of_node[ends[vi]],
                fixed_cost=int(v.fixed_cost * CENTS), tw_early=int(v.start_time), tw_late=int(v.end_time),
                shift_duration=int(max(1, v.max_duration)), unit_distance_cost=max(1, int(round(v.cost_per_km / 10))),
                unit_duration_cost=int(round(v.cost_per_hour * CENTS / 3600)),
                profile=profiles[(v.profile, not v.toll_allowed)], name=v.key)
        client_ids: list[str] = []
        for s in modelled:
            tw_late = s.deadline if s.deadline is not None and s.deadline < s.tw_end else s.tw_end
            m.add_client(locations[node_of[s.id]],
                         delivery=[int(round(s.weight * WEIGHT_SCALE)), int(round(s.volume * VOLUME_SCALE)), int(s.parcels)],
                         service_duration=int(s.service_s), tw_early=int(s.tw_start), tw_late=int(max(s.tw_start, tw_late)),
                         prize=int(max(1, s.unserved_penalty)), required=False, name=s.id)
            client_ids.append(s.id)
        used_nodes = sorted(set(starts) | set(ends) | {node_of[s.id] for s in modelled})
        for g, prof in profiles.items():
            dur, dist = mats[g].durations, mats[g].distances
            for i in used_nodes:
                for j in used_nodes:
                    if i != j:
                        m.add_edge(locations[i], locations[j], distance=int(dist[i, j]), duration=int(dur[i, j]),
                                   profile=prof)
        remaining = max(1.0, time_limit_s - (time.monotonic() - t0))
        result = m.solve(stop=MaxRuntime(remaining), display=False)
        best = result.best
        stops_by_id = {s.id: s for s in stops}
        routes: list[PRoute] = []
        served: set[str] = set()
        for r in best.routes():
            vi = r.vehicle_type()
            v = vehicles[vi]
            seq_ids = [client_ids[idx] for idx in _client_visits(r)]
            seq = [stops_by_id[sid] for sid in seq_ids]
            if not seq:
                continue
            g = (v.profile, not v.toll_allowed)
            pr = simulate(v, seq, _travel_fn(mats[g], node_of, starts[vi], ends[vi]), start_time=int(r.start_time()))
            routes.append(expand_route(pr, stops_by_id))
            served.update(seq_ids)
        unassigned = []
        for s in stops:
            if s.id in served:
                continue
            code = "unknown" if s.id in unsupported_ids else "penalty_tradeoff"
            unassigned.extend(Unassigned(mm.id, code) for mm in (s.members or [s]))
        notes = []
        if unsupported:
            notes.append(f"pyvrp benchmark skipped {len(unsupported)} stops with skills/types/pairs/locks")
        if not best.is_feasible():
            notes.append("pyvrp best solution is infeasible (time warp or excess load)")
        objective = sum(p.cost + p.late_cost for p in routes)
        return Solution(routes=routes, unassigned=unassigned, solver=self.name, objective=int(objective),
                        solve_time_s=time.monotonic() - t0, notes=notes)


def _client_visits(route) -> list[int]:
    """0-based client indices in visiting order (PyVRP >= 0.13 yields ScheduledActivity objects)."""
    if hasattr(route, "visits"):  # older releases
        return list(route.visits())
    out = []
    for a in route:
        flag = getattr(a, "is_client", False)
        if callable(flag):
            flag = flag()
        if flag:
            out.append(int(a.idx))
    return out
