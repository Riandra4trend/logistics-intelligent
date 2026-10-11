"""Network rebalancing and planning (LG-FR-110..113): stock transfers, network design what-if, coverage, KPIs."""
from __future__ import annotations

import logging
import math
from collections import defaultdict
from datetime import date, timedelta

import numpy as np
from ortools.sat.python import cp_model
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.timeutil import local_midnight_utc, utcnow
from app.models import InventoryLevel, QcOrder, SalesHistory, Site, Sku, TransferSuggestion, TruckTrip
from app.services import geo
from app.services.routing_engine import routing

log = logging.getLogger("app.network.planning")
TRANSFER_FIXED_COST = 150_000        # IDR per transfer (handling + dispatch)
TRANSFER_COST_PER_KM = 4_500         # IDR per km (van)
TARGET_COVER = {"store": 7.0, "dark_store": 2.0, "dc": 14.0, "central_warehouse": 14.0}


# ------------------------------------------------------------------ transfers (LG-FR-110, UC-05)
#
# Receivers are merchants with an open stock-out risk; their need is the order-up-to gap over the risk window
# (μ_T + z σ_T − A). Donors are merchants of the same kind whose stock exceeds their own window demand plus
# safety (A − (μ_T + z σ_T)), so a donor never runs short itself. A transfer is suggested when its cost is below
# the lost margin it prevents: margin × (expected shortage before − after), with the Normal loss function.
# Candidates are limited by road travel time (routing engine), not straight-line distance. DC ↔ DC moves cover a
# DC whose stock will not last until its next inbound while another DC has surplus.

def _transfer_cost(km: float, policy: dict, trucks: int = 1) -> int:
    return int(trucks * (float(policy.get("transfer_fixed_cost", TRANSFER_FIXED_COST))
                         + km * float(policy.get("transfer_cost_per_km", TRANSFER_COST_PER_KM))))


def _merchant_states(db: Session, sites: dict[str, Site], sku_ids: list[str], now, policy):
    """Risk-window state of every (site, SKU) that has stock data: A, μ_T, σ_T."""
    from app.services.network.stockout_risk import evaluate
    invs = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_(list(sites)), InventoryLevel.sku_id.in_(sku_ids)))}
    keys = list(invs)
    if not keys:
        return {}
    ev = evaluate(db, sites, keys, invs, now, policy)
    return {k: (float(ev.available[r]), float(ev.mu_T[r]), float(ev.sigma_T[r])) for r, k in enumerate(keys)}


def _travel(db: Session, origins: list[Site], dests: list[Site], profile: str = "car"):
    """Road minutes and km from each origin to each destination (routing engine; haversine model without OSRM)."""
    pts = [(o.lat, o.lng) for o in origins] + [(d.lat, d.lng) for d in dests]
    m = routing.matrix(pts, profile, depart_at=utcnow())
    n = len(origins)
    return m.durations[:n, n:] / 60.0, m.distances[:n, n:] / 1000.0


def _benefit(margin: float, A: float, mu: float, sigma: float, qty: float) -> tuple[float, float, float]:
    from app.services.network.stockout_risk import normal_risk
    _, before = normal_risk(np.array([A]), np.array([mu]), np.array([max(sigma, 1e-6)]))
    _, after = normal_risk(np.array([A + qty]), np.array([mu]), np.array([max(sigma, 1e-6)]))
    return margin * float(before[0] - after[0]), float(before[0]), float(after[0])


def suggest_transfers(db: Session, sku_ids: list[str] | None, site_ids: list[str] | None,
                      include_dc: bool = True) -> list[TransferSuggestion]:
    from statistics import NormalDist

    from app.models import StockoutRisk
    from app.services.network.policy import get_policy
    policy = get_policy(db)
    now = utcnow()
    z = NormalDist().inv_cdf(float(policy.get("service_level", 0.95)))
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.is_active.is_(True),
                                                            Site.kind.in_(("store", "dark_store"))))}
    if site_ids:
        sites = {k: v for k, v in sites.items() if k in site_ids}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))}
    if sku_ids:
        skus = {k: v for k, v in skus.items() if k in sku_ids}
    db.query(TransferSuggestion).filter(TransferSuggestion.status == "suggested",
                                        TransferSuggestion.trigger == "manual").delete()
    out: list[TransferSuggestion] = []
    risks = [r for r in db.scalars(select(StockoutRisk).where(StockoutRisk.status == "open",
                                                              StockoutRisk.severity.in_(("critical", "warning"))))
             if r.site_id in sites and r.sku_id in skus and not r.stale]
    risk_skus = sorted({r.sku_id for r in risks})
    if risks:
        states = _merchant_states(db, sites, risk_skus, now, policy)
        need = {(r.site_id, r.sku_id): max(0.0, r.mu_t + z * r.sigma_t - r.available) for r in risks}
        excess = {k: a - (mu + z * sg) for k, (a, mu, sg) in states.items() if k not in need}
        site_list = list(sites.values())
        minutes, km = _travel(db, site_list, site_list)
        idx = {s.id: i for i, s in enumerate(site_list)}
        for r in sorted(risks, key=lambda x: -x.lost_value):
            sku, to = skus[r.sku_id], sites[r.site_id]
            margin = max(0, sku.price - sku.unit_cost)
            limit = float((policy.get("transfer_max_minutes") or {}).get(to.kind, 45))
            donors = sorted((sid for (sid, kid), ex in excess.items() if kid == r.sku_id and ex >= sku.case_pack
                             and sites[sid].kind == to.kind and minutes[idx[sid], idx[to.id]] <= limit),
                            key=lambda sid: minutes[idx[sid], idx[to.id]])
            for sid in donors:
                left = need[(r.site_id, r.sku_id)]
                if left < 1:
                    break
                qty = int(min(left + sku.case_pack - 1, excess[(sid, r.sku_id)]) // sku.case_pack * sku.case_pack)
                if qty <= 0:
                    continue
                d_km = float(km[idx[sid], idx[to.id]])
                cost = _transfer_cost(d_km, policy)
                gain, before, after = _benefit(margin, r.available, r.mu_t, r.sigma_t, qty)
                if cost >= gain:
                    continue
                t = TransferSuggestion(from_site_id=sid, to_site_id=to.id, sku_id=r.sku_id, qty=qty, transfer_cost=cost,
                                       expected_lost_sales=int(gain), saving=int(gain - cost), trigger="manual",
                                       details={"km": round(d_km, 1), "minutes": round(float(minutes[idx[sid], idx[to.id]])),
                                                "short_before": round(before, 1), "short_after": round(after, 1),
                                                "p_stockout": r.p_stockout, "kind": "merchant"})
                db.add(t)
                out.append(t)
                excess[(sid, r.sku_id)] -= qty
                need[(r.site_id, r.sku_id)] = max(0.0, left - qty)
                r.available += qty
    if include_dc and not site_ids:
        out += _dc_transfers(db, skus, policy, now)
    db.commit()
    return sorted(out, key=lambda t: -t.saving)


def _dc_transfers(db: Session, skus: dict[str, Sku], policy: dict, now, horizon: int = 7) -> list[TransferSuggestion]:
    """DC ↔ DC: a DC whose position (on hand − reserved + open POs due within the horizon) will not cover the
    stores it serves over the horizon receives from a DC with surplus (beyond its own horizon demand + 20 %)."""
    from app.services.network.procurement import dc_outbound_demand, open_po_qty
    dcs = list(db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(("dc", "central_warehouse")))))
    if len(dcs) < 2:
        return []
    demand = dc_outbound_demand(db, dcs, list(skus.values()), now, horizon)
    inv = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_([d.id for d in dcs])))}
    on_order = open_po_qty(db, [d.id for d in dcs], due_by=now.date() + timedelta(days=horizon))
    minutes, km = _travel(db, dcs, dcs, "truck")
    limit = float((policy.get("transfer_max_minutes") or {}).get("dc", 240))
    out = []
    for sku in skus.values():
        pos, short, surplus = {}, {}, {}
        for d in dcs:
            i = inv.get((d.id, sku.id))
            if i is None or sku.temp_zone not in (d.temperature_zones or ["dry"]):
                continue
            pos[d.id] = max(0.0, i.on_hand - (i.reserved or 0)) + on_order.get((d.id, sku.id), 0.0)
            need = demand.get((d.id, sku.id), 0.0)
            if need > pos[d.id]:
                short[d.id] = need - pos[d.id]
            elif pos[d.id] > 1.2 * need:
                surplus[d.id] = pos[d.id] - 1.2 * need
        margin = max(0, sku.price - sku.unit_cost)
        for a, d_to in enumerate(dcs):
            for b, d_from in enumerate(dcs):
                if d_to.id not in short or d_from.id not in surplus or minutes[b, a] > limit:
                    continue
                qty = int(min(short[d_to.id], surplus[d_from.id]) // sku.case_pack * sku.case_pack)
                if qty <= 0:
                    continue
                trucks = max(1, math.ceil(qty * sku.unit_volume_m3 / 20.0))
                cost = _transfer_cost(float(km[b, a]), policy, trucks)
                gain = int(margin * qty)
                if cost >= gain:
                    continue
                t = TransferSuggestion(from_site_id=d_from.id, to_site_id=d_to.id, sku_id=sku.id, qty=qty,
                                       transfer_cost=cost, expected_lost_sales=gain, saving=gain - cost, trigger="manual",
                                       details={"km": round(float(km[b, a]), 1), "minutes": round(float(minutes[b, a])),
                                                "kind": "dc", "horizon_days": horizon, "trucks": trucks,
                                                "short_before": round(short[d_to.id], 1)})
                db.add(t)
                out.append(t)
                short[d_to.id] -= qty
                surplus[d_from.id] -= qty
                if short[d_to.id] <= 0:
                    short.pop(d_to.id)
    return out


def find_transfer(db: Session, to: Site, sku: Sku, need_qty: float, assessment: dict, needed_by, policy: dict,
                  now, request_id: str | None = None) -> TransferSuggestion | None:
    """UC-05 fallback for an emergency request that no warehouse can deliver in time: the cheapest nearby merchant
    of the same kind with excess stock that can arrive before `needed_by`."""
    from statistics import NormalDist
    z = NormalDist().inv_cdf(float(policy.get("service_level", 0.95)))
    limit = float((policy.get("transfer_max_minutes") or {}).get(to.kind, 45))
    donors = [s for s in db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind == to.kind,
                                                       Site.id != to.id))]
    if not donors:
        return None
    minutes, km = _travel(db, donors, [to])
    near = [(d, float(minutes[i, 0]), float(km[i, 0])) for i, d in enumerate(donors) if minutes[i, 0] <= limit]
    if needed_by is not None:
        near = [x for x in near if now + timedelta(minutes=x[1] + 60) <= needed_by]
    if not near:
        return None
    states = _merchant_states(db, {d.id: d for d, _, _ in near}, [sku.id], now, policy)
    margin = max(0, sku.price - sku.unit_cost)
    best = None
    for d, mins, dist in sorted(near, key=lambda x: x[1]):
        st = states.get((d.id, sku.id))
        if st is None:
            continue
        excess = st[0] - (st[1] + z * st[2])
        qty = int(min(need_qty + sku.case_pack - 1, excess) // sku.case_pack * sku.case_pack)
        if qty <= 0:
            continue
        cost = _transfer_cost(dist, policy)
        gain, before, after = _benefit(margin, assessment["available"], assessment["mu_t"], assessment["sigma_t"], qty)
        if gain > cost and (best is None or gain - cost > best[0]):
            best = (gain - cost, d, qty, cost, gain, mins, dist, before, after)
    if best is None:
        return None
    _, d, qty, cost, gain, mins, dist, before, after = best
    t = TransferSuggestion(from_site_id=d.id, to_site_id=to.id, sku_id=sku.id, qty=qty, transfer_cost=cost,
                           expected_lost_sales=int(gain), saving=int(gain - cost), trigger="auto", request_id=request_id,
                           details={"km": round(dist, 1), "minutes": round(mins), "short_before": round(before, 1),
                                    "short_after": round(after, 1), "kind": "merchant"})
    db.add(t)
    return t


def apply_transfer_decision(db: Session, t: TransferSuggestion, approve: bool, user: str) -> TransferSuggestion:
    """Approval moves the stock out of the donor and books it in transit at the receiver (no commit)."""
    from app.core.errors import conflict
    if t.status != "suggested":
        raise conflict("conflict", "transfer already decided")
    t.status, t.decided_by = ("approved" if approve else "rejected"), user
    if approve:
        dst = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == t.to_site_id, InventoryLevel.sku_id == t.sku_id))
        src = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == t.from_site_id, InventoryLevel.sku_id == t.sku_id))
        if src is not None:
            src.on_hand = max(0.0, src.on_hand - t.qty)
        if dst is not None:
            dst.in_transit = (dst.in_transit or 0) + t.qty
    return t


def decide_transfer(db: Session, t: TransferSuggestion, approve: bool, user: str) -> TransferSuggestion:
    """Decided from the transfers page; an emergency request backed by this transfer follows the decision."""
    apply_transfer_decision(db, t, approve, user)
    if t.request_id:
        from app.models import ReplenishmentRequest
        req = db.get(ReplenishmentRequest, t.request_id)
        if req is not None and req.status in ("requested", "pending_approval"):
            now = utcnow()
            req.decided_at, req.decided_by = now, user
            req.acknowledged_at, req.acknowledged_by = req.acknowledged_at or now, req.acknowledged_by or user
            if approve:
                req.status, req.dispatched_at = "dispatched", now
            else:
                req.status, req.reason = "rejected", "transfer rejected"
    db.commit()
    return t


# ------------------------------------------------------------------ demand points

def demand_points(db: Session, site_kind: str) -> list[tuple[float, float, float]]:
    """(lat, lng, weight): stores' weekly cases for DC design, QC order cells for dark stores."""
    if site_kind == "dc":
        stores = list(db.scalars(select(Site).where(Site.kind == "store", Site.is_active.is_(True))))
        since = date.today() - timedelta(days=28)
        vol = dict(db.execute(select(SalesHistory.site_id, func.sum(SalesHistory.qty)).where(
            SalesHistory.date > since).group_by(SalesHistory.site_id)).all())
        return [(s.lat, s.lng, float(vol.get(s.id, 0)) / 4 or 1.0) for s in stores]
    since = utcnow() - timedelta(days=30)
    cells = defaultdict(float)
    for (h,) in db.execute(select(QcOrder.area_h3).where(QcOrder.created_at >= since)):
        cells[h] += 1
    if not cells:  # no history yet: use the service-area cells evenly
        from app.models import ServiceAreaCell
        for c in db.scalars(select(ServiceAreaCell).where(ServiceAreaCell.site_kind == "dark_store")):
            cells[c.h3] += c.demand_weight or 1.0
    return [(*geo.cell_center(h), w) for h, w in cells.items()]


# ------------------------------------------------------------------ network design (LG-FR-111)

def _evaluate(sites: list[dict], demand: list[tuple[float, float, float]], site_kind: str, reach_min: int,
              choose: bool) -> dict:
    """Assign demand to open sites (capacity-aware); optionally let CP-SAT choose which candidates to open."""
    profile = "truck" if site_kind == "dc" else "motorbike"
    speed_kmh = 35.0 if site_kind == "dc" else 22.0
    cost_per_unit_km = 120.0 if site_kind == "dc" else 2_500.0 / 3
    if not sites or not demand:
        return {"total_cost": 0, "transport_cost": 0, "fixed_cost": 0, "demand_within_minutes_pct": 0.0,
                "service_level": 0.0, "avg_minutes": 0.0, "sites": []}
    D = np.array([[geo.haversine_m(dl, dg, s["lat"], s["lng"]) * 1.3 / 1000 for s in sites] for dl, dg, _ in demand])
    W = np.array([w for _, _, w in demand])
    m = cp_model.CpModel()
    x = {(i, j): m.NewBoolVar(f"x{i}_{j}") for i in range(len(demand)) for j in range(len(sites))}
    y = {j: m.NewBoolVar(f"y{j}") for j in range(len(sites))}
    unserved = {i: m.NewBoolVar(f"u{i}") for i in range(len(demand))}
    for j, s in enumerate(sites):
        if s.get("forced_open"):
            m.Add(y[j] == 1)
        elif not choose:
            m.Add(y[j] == (1 if s.get("open", True) else 0))
    for i in range(len(demand)):
        m.Add(sum(x[(i, j)] for j in range(len(sites))) + unserved[i] == 1)
        for j in range(len(sites)):
            m.AddImplication(x[(i, j)], y[j])
    for j, s in enumerate(sites):
        cap = s.get("capacity")
        if cap:
            m.Add(sum(int(round(W[i])) * x[(i, j)] for i in range(len(demand))) <= int(cap))
    big = int(W.max() * D.max() * cost_per_unit_km * 10) + 10**7
    obj = []
    for (i, j), v in x.items():
        obj.append(int(W[i] * D[i, j] * cost_per_unit_km) * v)
    for j, s in enumerate(sites):
        obj.append(int(s.get("fixed_cost") or 0) * 7 * y[j])  # weekly basis
    obj.extend(big * u for u in unserved.values())
    m.Minimize(sum(obj))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 20.0
    solver.parameters.num_workers = 4
    if solver.Solve(m) not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise ValueError("network model infeasible")
    transport = 0.0
    within = served = 0.0
    minutes_sum = 0.0
    assigned = defaultdict(float)
    for i in range(len(demand)):
        js = [j for j in range(len(sites)) if solver.Value(x[(i, j)])]
        if not js:
            continue
        j = js[0]
        served += W[i]
        assigned[j] += W[i]
        transport += W[i] * D[i, j] * cost_per_unit_km
        mins = D[i, j] / speed_kmh * 60
        minutes_sum += W[i] * mins
        if mins <= reach_min:
            within += W[i]
    total_w = float(W.sum())
    fixed = sum(int(s.get("fixed_cost") or 0) for j, s in enumerate(sites) if solver.Value(y[j]))
    _ = profile
    return {"total_cost": int(transport / 7 + fixed), "transport_cost": int(transport / 7), "fixed_cost": int(fixed),
            "demand_within_minutes_pct": round(100 * within / total_w, 1) if total_w else 0.0,
            "service_level": round(served / total_w, 4) if total_w else 0.0,
            "avg_minutes": round(minutes_sum / served, 1) if served else 0.0,
            "sites": [{"site_id": s.get("id"), "name": s["name"], "location": {"lat": s["lat"], "lng": s["lng"]},
                       "open": bool(solver.Value(y[j])), "assigned_demand": round(assigned.get(j, 0.0), 1),
                       "utilization": round(assigned.get(j, 0.0) / s["capacity"], 3) if s.get("capacity") else None}
                      for j, s in enumerate(sites)]}


def run_scenario(db: Session, site_kind: str, params: dict) -> tuple[dict, dict]:
    kinds = ("dc",) if site_kind == "dc" else ("dark_store",)
    existing = list(db.scalars(select(Site).where(Site.kind.in_(kinds), Site.is_active.is_(True))))
    demand = demand_points(db, site_kind)

    def cap(s: Site) -> float | None:
        if site_kind == "dc":
            return (s.throughput_cases_per_day * 7) if s.throughput_cases_per_day else None
        return (s.pickers or 2) * 60 / max(1.0, s.avg_pick_minutes or 4) * 12 * 30 if s.pickers else None

    base_sites = [{"id": s.id, "name": s.code, "lat": s.lat, "lng": s.lng, "capacity": cap(s),
                   "fixed_cost": s.fixed_cost_per_day or 0, "forced_open": True} for s in existing]
    reach = int(params.get("reach_minutes", 30))
    baseline = _evaluate(base_sites, demand, site_kind, reach, choose=False)
    closed = set(params.get("close_site_ids") or [])
    merged_from = {m["from_site_id"]: m["into_site_id"] for m in params.get("merge") or []}
    scen_sites = []
    for s in base_sites:
        if s["id"] in closed or s["id"] in merged_from:
            continue
        into_cap = [b["capacity"] for b in base_sites if merged_from.get(b["id"]) == s["id"] and b["capacity"]]
        scen_sites.append({**s, "capacity": (s["capacity"] or 0) + sum(into_cap) if s["capacity"] else None})
    choose = bool(params.get("let_optimizer_choose"))
    for k, ns in enumerate(params.get("open_sites") or []):
        scen_sites.append({"id": None, "name": ns.get("name") or f"NEW-{k + 1}", "lat": ns["location"]["lat"],
                           "lng": ns["location"]["lng"], "capacity": ns.get("capacity"),
                           "fixed_cost": ns.get("fixed_cost_per_day") or 0, "forced_open": not choose})
    result = _evaluate(scen_sites, demand, site_kind, reach, choose=choose)
    return baseline, result


# ------------------------------------------------------------------ coverage (LG-FR-112)

def coverage(db: Session, site_ids: list[str] | None, minutes: list[int]) -> dict:
    sites = list(db.scalars(select(Site).where(Site.kind == "dark_store", Site.is_active.is_(True))))
    if site_ids:
        sites = [s for s in sites if s.id in site_ids]
    out_sites = []
    source = "approx"
    for s in sites:
        iso = routing.isochrones(s.lat, s.lng, minutes, "motorbike")
        if iso is not None:
            source = "valhalla"
            out_sites.append({"site_id": s.id, "site_code": s.code, "isochrones": iso})
            continue
        # approximation: H3 res-8 cells whose travel time from the site is within each budget
        max_km = max(minutes) * 24 / 60
        ring = geo.disk(geo.cell(s.lat, s.lng, 8), max(1, int(max_km / 0.9)))
        centers = [geo.cell_center(c) for c in ring]
        m = routing.matrix([(s.lat, s.lng)] + centers, "motorbike", depart_at=utcnow())
        isos = []
        for budget in sorted(minutes):
            cells = [c for c, t in zip(ring, m.durations[0, 1:]) if t <= budget * 60]
            isos.append({"minutes": budget, "geometry": geo.cells_to_multipolygon(cells)})
        out_sites.append({"site_id": s.id, "site_code": s.code, "isochrones": isos})
    demand = defaultdict(float)
    for la, lo, w in demand_points(db, "dark_store"):
        demand[geo.cell(la, lo, 8)] += w
    return {"source": source, "sites": out_sites, "demand": [{"h3": h, "weight": round(w, 2)} for h, w in demand.items()]}


# ------------------------------------------------------------------ dashboard (LG-FR-113)

def dashboard(db: Session, region: str | None, d0: date, d1: date) -> dict:
    tz = "Asia/Jakarta"
    start, end = local_midnight_utc(d0, tz), local_midnight_utc(d1 + timedelta(days=1), tz)
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.is_active.is_(True)))}
    if region:
        sites = {k: v for k, v in sites.items() if v.region == region}
    trips = [t for t in db.scalars(select(TruckTrip).where(TruckTrip.departure_at >= start, TruckTrip.departure_at < end))
             if t.source_site_id in sites]
    qc = [o for o in db.scalars(select(QcOrder).where(QcOrder.created_at >= start, QcOrder.created_at < end))
          if (o.dark_store_id in sites) or o.dark_store_id is None]
    inv = [i for i in db.scalars(select(InventoryLevel)) if i.site_id in sites and sites[i.site_id].kind in ("store", "dark_store")]

    def kpis(trs, orders, invs) -> dict:
        cases = sum(t.cases_total for t in trs)
        cost = sum(t.cost for t in trs)
        fills = [(t.fill or {}).get("overall") for t in trs if (t.fill or {}).get("overall") is not None]
        delivered = [o for o in orders if o.status == "delivered" and o.parent_order_id is None]
        return {"cost_per_case": round(cost / cases) if cases else None,
                "truck_fill": round(float(np.mean(fills)), 3) if fills else None,
                "on_shelf_availability": round(sum(1 for i in invs if i.on_hand > 0) / len(invs), 4) if invs else None,
                "promise_hit_rate": round(sum(1 for o in delivered if o.on_time) / len(delivered), 4) if delivered else None}

    total = kpis(trips, qc, inv)
    from app.models import QcBatch
    spans: dict[tuple[str, date], list] = defaultdict(list)
    batched_orders = 0
    for b in db.scalars(select(QcBatch).where(QcBatch.created_at >= start, QcBatch.created_at < end)):
        if b.site_id not in sites:
            continue
        spans[(b.rider_id, b.created_at.date())].append((b.created_at, b.est_return_at or b.created_at))
        batched_orders += len(b.order_ids or [])
    # rider-hours = first dispatch → last return per rider-day (+ 15 min check-in/out)
    rider_hours = sum((max(e for _, e in v) - min(s for s, _ in v)).total_seconds() / 3600 + 0.25
                      for v in spans.values())
    total.update({"stockout_cancellations": sum(1 for o in qc if o.stockout_cancel),
                  "orders_per_rider_hour": round(batched_orders / rider_hours, 2) if rider_hours > 0.25 else None})
    by_site = []
    for s in sorted(sites.values(), key=lambda s: (s.kind, s.code)):
        if s.kind not in ("dc", "central_warehouse", "dark_store", "store"):
            continue
        k = kpis([t for t in trips if t.source_site_id == s.id], [o for o in qc if o.dark_store_id == s.id],
                 [i for i in inv if i.site_id == s.id])
        by_site.append({"site_id": s.id, "site_code": s.code, "site_name": s.name, "kind": s.kind, "region": s.region, **k})
    by_region = []
    for reg in sorted({s.region for s in sites.values() if s.region}):
        ids = {k for k, v in sites.items() if v.region == reg}
        k = kpis([t for t in trips if t.source_site_id in ids], [o for o in qc if o.dark_store_id in ids],
                 [i for i in inv if i.site_id in ids])
        by_region.append({"region": reg, **k})
    series = []
    day = d0
    while day <= d1:
        s0, s1 = local_midnight_utc(day, tz), local_midnight_utc(day + timedelta(days=1), tz)
        k = kpis([t for t in trips if s0 <= t.departure_at < s1], [o for o in qc if s0 <= o.created_at < s1], [])
        k["on_shelf_availability"] = total["on_shelf_availability"] if day == d1 else None
        series.append({"date": day.isoformat(), **k})
        day += timedelta(days=1)
    return {"kpis": total, "by_site": by_site, "by_region": by_region, "series": series}


def ceil_div(a: float, b: float) -> int:
    return int(math.ceil(a / b)) if b else 0
