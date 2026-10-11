"""Planning performance benchmark (PRD NFR: 1,000 stops × 60 vehicles planned in ≤ 60 s).

    python scripts/bench_planning.py --stops 1000 --vehicles 60 --time-limit 45 [--pyvrp]

Builds a synthetic Bandung problem (mixed motorbikes/vans, windows, skills, COD, breaks), measures matrix
building + solving end to end, and prints served/unassigned/late counts and km. With --pyvrp it also runs the
PyVRP benchmark solver on the same instance for a quality comparison.
"""
from __future__ import annotations

import argparse
import math
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.planning.model import CENTS, BreakSpec, Problem, PStop, PVehicle
from app.services.planning.ortools_solver import OrToolsSolver, matrix_fn_from, precompute_matrices

H = 3600
DEPOT = (-6.9361, 107.6604)


def build(n_stops: int, n_vehicles: int, seed: int = 1) -> Problem:
    rng = random.Random(seed)
    vehicles = []
    for i in range(n_vehicles):
        van = i % 5 == 0
        vehicles.append(PVehicle(
            key=f"v{i}", vehicle_id=f"v{i}", driver_id=f"d{i}", driver_name=f"D{i}",
            vehicle_type="van" if van else "motorbike", profile="car" if van else "motorbike",
            cap_weight=700 if van else 40, cap_volume=4 if van else 0.2, cap_parcels=150 if van else 30,
            cost_per_km=3200 if van else 1200, cost_per_hour=35000 if van else 22000, start=DEPOT, end=DEPOT,
            start_time=7 * H, end_time=18 * H, max_duration=10 * H,
            skills=frozenset({"cod"} | ({"fragile"} if van else set())),
            breaks=[BreakSpec(int(11.5 * H), int(13 * H), 1800, "lunch")]))
    stops = []
    for k in range(n_stops):
        r = 14 * math.sqrt(rng.random()) / 111
        a = rng.uniform(0, 2 * math.pi)
        lat, lng = DEPOT[0] + r * math.sin(a), DEPOT[1] + r * math.cos(a) * 1.15
        tw_start, deadline = 7 * H, rng.choice([12, 15, 18, 21]) * H
        if rng.random() < 0.1:
            tw_start = rng.randint(9, 17) * H
            deadline = tw_start + 2 * H
        fragile = rng.random() < 0.05
        stops.append(PStop(
            id=f"s{k}", kind="delivery", lat=lat, lng=lng, order_ids=[f"o{k}"], service_s=rng.choice([150, 240, 420]),
            weight=round(rng.uniform(0.3, 6), 1), volume=0.01, parcels=1, tw_start=tw_start, tw_end=deadline + 4 * H,
            deadline=deadline, late_cost_per_s=int(500 * CENTS / 60), unserved_penalty=300_000 * CENTS,
            required_skills=frozenset({"fragile"} if fragile else set()),
            allowed_vehicle_types=frozenset({"van", "car"}) if fragile else frozenset()))
    return Problem(depot_id="bench", depot_lat=DEPOT[0], depot_lng=DEPOT[1], tz="Asia/Jakarta",
                   origin=datetime(2026, 10, 5, 17, 0, tzinfo=timezone.utc), vehicles=vehicles, stops=stops,
                   params={"balance_workload": True, "consolidate_same_address": True, "include_breaks": True},
                   loading_docks=6, dock_minutes=10, depot_open_s=6 * H)


def report(name: str, problem: Problem, sol, elapsed: float) -> None:
    served = sum(len(r.stop_ids) for r in sol.routes)
    late = sum(r.late_stops for r in sol.routes)
    km = sum(r.distance_m for r in sol.routes) / 1000
    viol = sum(1 for r in sol.routes if r.violations)
    print(f"{name:8s} total {elapsed:6.1f}s  routes={len(sol.routes):3d} served={served:4d}/{len(problem.stops)} "
          f"unassigned={len(sol.unassigned):3d} late={late:3d} km={km:8.1f} infeasible_routes={viol} {sol.notes}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stops", type=int, default=1000)
    ap.add_argument("--vehicles", type=int, default=60)
    ap.add_argument("--time-limit", type=float, default=45)
    ap.add_argument("--pyvrp", action="store_true")
    args = ap.parse_args()
    problem = build(args.stops, args.vehicles)
    t0 = time.monotonic()
    pre = precompute_matrices(problem)
    t_matrix = time.monotonic() - t0
    sol = OrToolsSolver(matrix_fn_from(pre)).solve(problem, args.time_limit)
    print(f"matrices {t_matrix:.1f}s")
    report("ortools", problem, sol, time.monotonic() - t0)
    if args.pyvrp:
        from app.services.planning.pyvrp_solver import PyVrpSolver
        t1 = time.monotonic()
        report("pyvrp", problem, PyVrpSolver(matrix_fn_from(pre)).solve(problem, args.time_limit), time.monotonic() - t1)


if __name__ == "__main__":
    main()
