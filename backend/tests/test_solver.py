"""Planning engine: OR-Tools model constraints, simulator, insertion, change detection."""
from __future__ import annotations

from datetime import datetime, timezone

from app.services.planning.model import CENTS, BreakSpec, Problem, PStop, PVehicle
from app.services.planning.ortools_solver import OrToolsSolver
from app.services.planning.simulate import simulate
from app.services.reopt import _lis_indices

H = 3600
DEPOT = (-6.9361, 107.6604)


def veh(key, vtype="motorbike", **kw):
    van = vtype != "motorbike"
    base = dict(key=key, vehicle_id=key, driver_id=key, driver_name=key, vehicle_type=vtype,
                profile="car" if van else "motorbike", cap_weight=600 if van else 30, cap_volume=3 if van else 0.15,
                cap_parcels=120 if van else 25, cost_per_km=3000 if van else 1200, cost_per_hour=30000,
                start=DEPOT, end=DEPOT, start_time=7 * H, end_time=19 * H, max_duration=10 * H,
                skills=frozenset({"cod"}))
    base.update(kw)
    return PVehicle(**base)


def stop(sid, dlat=0.01, dlng=0.01, **kw):
    base = dict(id=sid, kind="delivery", lat=DEPOT[0] + dlat, lng=DEPOT[1] + dlng, order_ids=[sid], service_s=240,
                weight=1, volume=0.005, parcels=1, tw_start=8 * H, tw_end=21 * H, deadline=18 * H,
                late_cost_per_s=int(1000 * CENTS / 60), unserved_penalty=500_000 * CENTS)
    base.update(kw)
    return PStop(**base)


def problem(vehicles, stops, **params):
    return Problem(depot_id="d", depot_lat=DEPOT[0], depot_lng=DEPOT[1], tz="Asia/Jakarta",
                   origin=datetime(2026, 10, 5, 17, 0, tzinfo=timezone.utc), vehicles=vehicles, stops=stops,
                   params={"consolidate_same_address": True, **params})


def route_of(sol, sid):
    for r in sol.routes:
        if sid in r.stop_ids:
            return r
    return None


def test_unservable_stops_get_reasons():
    p = problem([veh("m1")], [stop("ok"), stop("skill", required_skills=frozenset({"cold_chain"})),
                              stop("heavy", weight=500), stop("late", tw_start=6 * H, tw_end=7 * H + 60)])
    sol = OrToolsSolver().solve(p, 3)
    reasons = {u.stop_id: u.reason_code for u in sol.unassigned}
    assert route_of(sol, "ok") is not None
    assert reasons == {"skill": "skills", "heavy": "capacity", "late": "time_window"}


def test_skills_and_vehicle_types_respected():
    p = problem([veh("moto"), veh("van", "van", skills=frozenset({"cod", "fragile"}))],
                [stop("fragile", required_skills=frozenset({"fragile"}), allowed_vehicle_types=frozenset({"van", "car"})),
                 stop("plain", dlat=-0.01)])
    sol = OrToolsSolver().solve(p, 3)
    assert route_of(sol, "fragile").vehicle_key == "van"


def test_pickup_before_delivery_on_same_vehicle():
    p = problem([veh("a"), veh("b")], [
        stop("p", kind="pickup", dlat=0.02, pair_with="d", pair_role="pickup", deadline=None),
        stop("d", dlat=-0.02, pair_with="p", pair_role="delivery", load_origin="pickup:p")])
    sol = OrToolsSolver().solve(p, 3)
    r = route_of(sol, "p")
    assert r is not None and "d" in r.stop_ids
    assert r.stop_ids.index("p") < r.stop_ids.index("d")


def test_locked_stops_keep_vehicle_and_relative_order():
    stops = [stop(f"s{i}", dlat=0.004 * i, dlng=-0.003 * i) for i in range(8)]
    stops[5].allowed_vehicles, stops[5].mandatory = {"b"}, True
    stops[1].allowed_vehicles, stops[1].mandatory = {"b"}, True
    vb = veh("b", fixed_sequence=["s5", "s1"])
    sol = OrToolsSolver().solve(problem([veh("a"), vb], stops), 3)
    r = route_of(sol, "s5")
    assert r.vehicle_key == "b" and r.stop_ids.index("s5") < r.stop_ids.index("s1")


def test_co_located_stops_are_consolidated_and_expanded():
    p = problem([veh("a")], [stop("x1"), stop("x2"), stop("y", dlat=-0.02)])
    sol = OrToolsSolver().solve(p, 3)
    r = route_of(sol, "x1")
    i, j = r.stop_ids.index("x1"), r.stop_ids.index("x2")
    assert abs(i - j) == 1
    assert r.timings[i].arrival == r.timings[j].arrival


def test_restriction_window_excludes_vehicle():
    s = stop("zone")
    s.forbidden = [("a", 0, 48 * H)]                 # vehicle a may never serve inside this zone
    sol = OrToolsSolver().solve(problem([veh("a"), veh("b")], [s]), 3)
    assert route_of(sol, "zone").vehicle_key == "b"


def test_compartments_and_multi_trip():
    reefer = veh("reefer", "van", extra_caps={"dry_m3": 2.0, "chilled_m3": 1.0})
    dry = veh("dry", "van", extra_caps={"dry_m3": 3.0})
    chilled = stop("c", extra={"chilled_m3": 0.5})
    dry_stop = stop("d", dlat=-0.01, extra={"dry_m3": 0.5})
    sol = OrToolsSolver().solve(problem([dry, reefer], [chilled, dry_stop]), 3)
    assert route_of(sol, "c").vehicle_key == "reefer"
    # a second trip may only start after the first trip is back and reloaded
    t1 = veh("t#1", "van", extra_caps={"dry_m3": 0.6})
    t2 = veh("t#2", "van", extra_caps={"dry_m3": 0.6}, follows="t#1", reload_s=1800, trip_no=2)
    loads = [stop(f"L{k}", dlat=0.01 * (k + 1), extra={"dry_m3": 0.5}) for k in range(2)]
    sol = OrToolsSolver().solve(problem([t1, t2], loads), 4)
    r1, r2 = sol.route_for("t#1"), sol.route_for("t#2")
    assert r1 is not None and r2 is not None
    assert r2.start_time >= r1.end_time + 1800


def test_break_before_route_start_is_not_forced():
    v = veh("late", start_time=16 * H, breaks=[BreakSpec(int(11.5 * H), int(12.5 * H), 1800, "lunch")], end_time=18 * H)
    r = simulate(v, [stop("s", tw_start=16 * H)], lambda a, b: (600, 3000), start_time=16 * H)
    assert r.breaks == [] and not r.violations


def test_simulate_waits_for_window_and_prices_lateness():
    v = veh("a")
    s1 = stop("w", tw_start=10 * H, deadline=12 * H)
    s2 = stop("late", deadline=10 * H + 60)
    r = simulate(v, [s1, s2], lambda a, b: (900, 5000), start_time=7 * H)
    assert r.timings[0].service_start == 10 * H and r.timings[0].wait > 0
    assert r.timings[1].late_s > 0 and r.late_stops == 1 and r.late_cost > 0


def test_closed_receiving_gap_is_respected():
    s = stop("gap", tw_start=6 * H, tw_end=16 * H)
    s.closed = [(10 * H, 13 * H)]
    r = simulate(veh("a"), [s], lambda a, b: (2 * 3600 + 3 * 3600, 1000), start_time=6 * H)
    assert r.timings[0].service_start == 13 * H


def test_lis_based_resequence_detection():
    # positions before/after: stop at old index 3 jumped to the front → only that stop is "resequenced"
    keep = _lis_indices([3, 0, 1, 2, 4])
    assert len(keep) == 4 and 0 not in keep
