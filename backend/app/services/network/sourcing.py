"""Which warehouse ships to which merchant (docs/PROCUREMENT_USE_CASES.md UC-04).

    ATP_i  = on hand − reserved − DC safety stock          (cases; CRITICAL requests may use the safety stock)
    c_ij   = cost per case-km × road km_ij (+ a small penalty when i is not the merchant's home DC)
    F_ij   = cost of one more drop (load, unload, paperwork)
    p_j    = penalty per unmet case (lost margin)

* greedy       — nearest source with stock, in list order (the old behaviour; reported for comparison)
* level 1      — transportation problem as min-cost flow per SKU (OR-Tools SimpleMinCostFlow): optimal, fast,
                 may split one merchant across sources
* level 2      — fixed-charge transportation (CP-SAT): level 1 + drop cost per (source, merchant) pair, DC
                 throughput (soft) and optionally one source per merchant × temperature zone

Distances come from the routing engine (truck profile: OSRM when configured, calibrated haversine otherwise).
Every allocation carries a reason: nearest / home / nearest source short (and which merchant needed it more) /
consolidated (one drop instead of two) / unmet.
"""
from __future__ import annotations

import logging
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta

import numpy as np
from ortools.graph.python import min_cost_flow
from ortools.sat.python import cp_model

from app.models import Site, Sku

log = logging.getLogger("app.sourcing")
MAX_CANDIDATES = 5
OVERFLOW_PENALTY = 5_000          # IDR per case above a source's daily throughput
MAX_L2_ARCS = 150_000


@dataclass
class Demand:
    key: str
    dest: Site
    sku: Sku
    cases: int
    penalty: int                          # IDR per unmet case
    home_id: str | None = None
    needed_by: datetime | None = None


@dataclass
class Alloc:
    key: str
    source_id: str | None                 # None = unmet
    cases: int
    case_cost: int = 0
    reason: dict = field(default_factory=dict)


class CostModel:
    """Road km / minutes source → destination (rectangular blocks of the routing matrix) and cost per case."""

    def __init__(self, source_ids: list[str], dest_ids: list[str], km: np.ndarray, minutes: np.ndarray, policy: dict):
        self.src = {s: i for i, s in enumerate(source_ids)}
        self.dst = {d: j for j, d in enumerate(dest_ids)}
        self.km, self.minutes = km, minutes
        self.per_case_km = float(policy.get("cost_per_case_km", 120))
        self.drop = int(policy.get("drop_cost", 25_000))
        self.deviation = int(policy.get("deviation_penalty_per_case", 0))

    @classmethod
    def build(cls, sources: list[Site], dests: list[Site], policy: dict, depart_at: datetime | None = None) -> CostModel:
        from app.services.routing_engine import routing
        S, D = len(sources), len(dests)
        km = np.zeros((S, D))
        minutes = np.zeros((S, D))
        pts_src = [(s.lat, s.lng) for s in sources]
        for start in range(0, D, 300):
            chunk = dests[start:start + 300]
            m = routing.matrix(pts_src + [(d.lat, d.lng) for d in chunk], "truck", depart_at=depart_at)
            km[:, start:start + len(chunk)] = m.distances[:S, S:] / 1000.0
            minutes[:, start:start + len(chunk)] = m.durations[:S, S:] / 60.0
        return cls([s.id for s in sources], [d.id for d in dests], km, minutes, policy)

    def transport(self, src_id: str, dest_id: str) -> int:
        return int(round(self.per_case_km * self.km[self.src[src_id], self.dst[dest_id]]))

    def case_cost(self, src_id: str, dest_id: str, home_id: str | None) -> int:
        return self.transport(src_id, dest_id) + (self.deviation if home_id and src_id != home_id else 0)

    def travel_minutes(self, src_id: str, dest_id: str) -> float:
        return float(self.minutes[self.src[src_id], self.dst[dest_id]])

    def km_between(self, src_id: str, dest_id: str) -> float:
        return float(self.km[self.src[src_id], self.dst[dest_id]])


def candidates(d: Demand, sources: dict[str, Site], supply: dict[tuple[str, str], int], cost: CostModel,
               ready_at: dict[str, datetime] | None = None) -> list[tuple[str, int]]:
    """(source id, cost per case), cheapest first: sources holding the SKU's temperature zone, with stock and, for
    timed requests, able to arrive before `needed_by`."""
    out = []
    for sid, s in sources.items():
        if sid not in cost.src or d.dest.id not in cost.dst:
            continue
        if d.sku.temp_zone not in (s.temperature_zones or ["dry"]):
            continue
        if supply.get((sid, d.sku.id), 0) <= 0:
            continue
        if d.needed_by is not None and ready_at is not None:
            arrive = ready_at.get(sid, d.needed_by) + timedelta(minutes=cost.travel_minutes(sid, d.dest.id))
            if arrive > d.needed_by:
                continue
        out.append((sid, cost.case_cost(sid, d.dest.id, d.home_id)))
    out.sort(key=lambda x: (x[1], x[0] != d.home_id))
    home = [c for c in out if c[0] == d.home_id]
    top = out[:MAX_CANDIDATES]
    if home and home[0] not in top:
        top.append(home[0])
    return top


# ------------------------------------------------------------------ models

def greedy(demands: list[Demand], sources: dict[str, Site], supply: dict[tuple[str, str], int],
           cost: CostModel, ready_at: dict[str, datetime] | None = None) -> list[Alloc]:
    left = dict(supply)
    out = []
    for d in demands:
        need = d.cases
        for sid, c in sorted(candidates(d, sources, supply, cost, ready_at),
                             key=lambda x: cost.km_between(x[0], d.dest.id)):
            take = min(need, left.get((sid, d.sku.id), 0))
            if take > 0:
                out.append(Alloc(d.key, sid, take, c))
                left[(sid, d.sku.id)] -= take
                need -= take
            if need == 0:
                break
        if need > 0:
            out.append(Alloc(d.key, None, need))
    return out


def min_cost(demands: list[Demand], sources: dict[str, Site], supply: dict[tuple[str, str], int],
             cost: CostModel, ready_at: dict[str, datetime] | None = None) -> list[Alloc]:
    """Level 1: one min-cost-flow per SKU; unmet demand flows from a dummy source at the penalty cost."""
    out: list[Alloc] = []
    by_sku: dict[str, list[Demand]] = defaultdict(list)
    for d in demands:
        by_sku[d.sku.id].append(d)
    for sku_id, ds in by_sku.items():
        cands = {d.key: candidates(d, sources, supply, cost, ready_at) for d in ds}
        src_ids = sorted({sid for c in cands.values() for sid, _ in c})
        sidx = {s: i for i, s in enumerate(src_ids)}
        S, D = len(src_ids), len(ds)
        dummy, slack = S + D, S + D + 1
        f = min_cost_flow.SimpleMinCostFlow()
        arcs = []
        for j, d in enumerate(ds):
            for sid, c in cands[d.key]:
                cap = min(d.cases, supply[(sid, sku_id)])
                arcs.append((f.add_arc_with_capacity_and_unit_cost(sidx[sid], S + j, cap, c), d, sid, c))
            f.add_arc_with_capacity_and_unit_cost(dummy, S + j, d.cases, max(1, d.penalty))
            f.set_node_supply(S + j, -d.cases)
        total_atp = 0
        for sid in src_ids:
            atp = supply[(sid, sku_id)]
            total_atp += atp
            f.set_node_supply(sidx[sid], atp)
            f.add_arc_with_capacity_and_unit_cost(sidx[sid], slack, atp, 0)
        need = sum(d.cases for d in ds)
        f.set_node_supply(dummy, need)
        f.add_arc_with_capacity_and_unit_cost(dummy, slack, need, 0)
        f.set_node_supply(slack, -total_atp)
        if f.solve() != f.OPTIMAL:
            log.warning("min-cost flow failed for SKU %s; greedy fallback", sku_id)
            out.extend(greedy(ds, sources, supply, cost, ready_at))
            continue
        served = defaultdict(int)
        for arc, d, sid, c in arcs:
            flow = f.flow(arc)
            if flow > 0:
                out.append(Alloc(d.key, sid, int(flow), c))
                served[d.key] += int(flow)
        for d in ds:
            if served[d.key] < d.cases:
                out.append(Alloc(d.key, None, d.cases - served[d.key]))
    return out


def fixed_charge(demands: list[Demand], sources: dict[str, Site], supply: dict[tuple[str, str], int],
                 cost: CostModel, policy: dict, fixed_drops: set[tuple[str, str]] | None = None,
                 capacity: dict[str, int] | None = None, ready_at: dict[str, datetime] | None = None,
                 time_limit_s: float | None = None) -> tuple[list[Alloc], dict]:
    """Level 2 (CP-SAT). `fixed_drops`: (source, merchant) pairs already visited by other lines (no extra drop
    cost); `capacity`: cases a source can still ship that day (soft)."""
    fixed_drops = fixed_drops or set()
    l1 = min_cost(demands, sources, supply, cost, ready_at)
    cands = {d.key: candidates(d, sources, supply, cost, ready_at) for d in demands}
    n_arcs = sum(len(c) for c in cands.values())
    if not demands or n_arcs == 0:
        return l1, {"model": "level1", "status": "trivial"}
    if n_arcs > MAX_L2_ARCS:
        return l1, {"model": "level1", "status": "too_large", "arcs": n_arcs}
    m = cp_model.CpModel()
    x: dict[tuple[str, str], cp_model.IntVar] = {}
    y: dict[tuple[str, str], cp_model.IntVar | int] = {}
    u: dict[str, cp_model.IntVar] = {}
    obj = []
    by_src_sku: dict[tuple[str, str], list] = defaultdict(list)
    by_src: dict[str, list] = defaultdict(list)
    zone_pairs: dict[tuple[str, str], dict[str, cp_model.IntVar]] = defaultdict(dict)
    hint = defaultdict(int)
    for a in l1:
        if a.source_id:
            hint[(a.key, a.source_id)] += a.cases
    for d in demands:
        terms = []
        for sid, c in cands[d.key]:
            v = m.NewIntVar(0, min(d.cases, supply[(sid, d.sku.id)]), f"x_{d.key}_{sid}")
            m.AddHint(v, hint.get((d.key, sid), 0))
            x[(d.key, sid)] = v
            terms.append(v)
            obj.append(c * v)
            by_src_sku[(sid, d.sku.id)].append(v)
            by_src[sid].append(v)
            pair = (sid, d.dest.id)
            if pair not in y:
                if pair in fixed_drops:
                    y[pair] = 1
                else:
                    y[pair] = m.NewBoolVar(f"y_{sid}_{d.dest.id}")
                    obj.append(cost.drop * y[pair])
            if not isinstance(y[pair], int):
                m.Add(v <= d.cases * y[pair])
            if policy.get("single_source"):
                zkey = (d.dest.id, d.sku.temp_zone)
                if sid not in zone_pairs[zkey]:
                    zone_pairs[zkey][sid] = m.NewBoolVar(f"z_{d.dest.id}_{d.sku.temp_zone}_{sid}")
                m.Add(v <= d.cases * zone_pairs[zkey][sid])
        u[d.key] = m.NewIntVar(0, d.cases, f"u_{d.key}")
        m.Add(sum(terms) + u[d.key] == d.cases)
        obj.append(max(1, d.penalty) * u[d.key])
    for (sid, kid), vs in by_src_sku.items():
        m.Add(sum(vs) <= supply[(sid, kid)])
    for zs in zone_pairs.values():
        m.Add(sum(zs.values()) <= 1)
    for sid, vs in by_src.items():
        cap = (capacity or {}).get(sid)
        if cap is not None:
            over = m.NewIntVar(0, 10**9, f"over_{sid}")
            m.Add(sum(vs) - max(0, int(cap)) <= over)
            obj.append(OVERFLOW_PENALTY * over)
    m.Minimize(sum(obj))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit_s or policy.get("sourcing_time_limit_s", 20))
    solver.parameters.num_workers = 4
    status = solver.Solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return l1, {"model": "level1", "status": "level2_failed"}
    out = []
    for d in demands:
        got = 0
        for sid, c in cands[d.key]:
            val = int(solver.Value(x[(d.key, sid)]))
            if val > 0:
                out.append(Alloc(d.key, sid, val, c))
                got += val
        if got < d.cases:
            out.append(Alloc(d.key, None, d.cases - got))
    return out, {"model": "level2", "status": "optimal" if status == cp_model.OPTIMAL else "feasible",
                 "objective": int(solver.ObjectiveValue())}


# ------------------------------------------------------------------ evaluation and reasons

def evaluate(allocs: list[Alloc], demands: list[Demand], cost: CostModel,
             fixed_drops: set[tuple[str, str]] | None = None) -> dict:
    by_key = {d.key: d for d in demands}
    transport = 0
    pairs = set()
    unmet = unmet_cost = 0
    for a in allocs:
        d = by_key[a.key]
        if a.source_id is None:
            unmet += a.cases
            unmet_cost += a.cases * d.penalty
            continue
        transport += a.cases * cost.transport(a.source_id, d.dest.id)
        pairs.add((a.source_id, d.dest.id))
    drops = len(pairs - (fixed_drops or set()))
    return {"transport_cost": int(transport), "drops": drops, "drop_cost": drops * cost.drop,
            "total_cost": int(transport + drops * cost.drop), "unmet_cases": unmet, "unmet_cost": int(unmet_cost),
            "served_cases": sum(a.cases for a in allocs if a.source_id)}


def explain(allocs: list[Alloc], demands: list[Demand], sources: dict[str, Site], supply: dict[tuple[str, str], int],
            cost: CostModel, ready_at: dict[str, datetime] | None = None) -> None:
    """Fills Alloc.reason: why this source (codes + numbers; texts are rendered per locale by the API)."""
    by_key = {d.key: d for d in demands}
    used = defaultdict(int)
    for a in allocs:
        if a.source_id:
            used[(a.source_id, by_key[a.key].sku.id)] += a.cases
    for a in allocs:
        d = by_key[a.key]
        if a.source_id is None:
            a.reason = {"code": "unmet", "cases": a.cases}
            continue
        cands = candidates(d, sources, supply, cost, ready_at)
        best = cands[0][0] if cands else a.source_id
        km = round(cost.km_between(a.source_id, d.dest.id), 1)
        if a.source_id == best:
            a.reason = {"code": "home" if a.source_id == d.home_id else "nearest", "km": km}
            continue
        extra = (cost.transport(a.source_id, d.dest.id) - cost.transport(best, d.dest.id)) * a.cases
        left = supply.get((best, d.sku.id), 0) - used[(best, d.sku.id)]
        mine = sum(x.cases for x in allocs if x.key == a.key and x.source_id == best)
        others = [x for x in allocs if x.source_id == best and x.key != a.key and by_key[x.key].sku.id == d.sku.id]
        if left + mine < d.cases and others:
            comp = max(others, key=lambda x: x.cases)
            a.reason = {"code": "nearest_short", "nearest_id": best, "competitor_id": by_key[comp.key].dest.id,
                        "extra_cost": int(extra), "km": km}
        else:
            a.reason = {"code": "consolidated", "nearest_id": best, "extra_cost": int(extra), "km": km}
