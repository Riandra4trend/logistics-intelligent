"""Replenishment quantities and plans (LG-FR-90, 92, 95, 97, 104; docs/PROCUREMENT_USE_CASES.md UC-04/06).

qty = forecast(cover) + safety stock − on hand − in transit, rounded up to case packs and capped by shelf
capacity and, for perishables, by what sells within the shelf life. Items with an open stock-out risk get a higher
safety stock; an active pre-build plan adds its pull-forward cases. Lines start at the destination's home source
(store-to-DC assignment, or the nearest central warehouse for dark stores). When a home source is short, the SKU
is re-sourced across all sources (policy `sourcing_level`: 1 = min-cost flow, 2 = fixed-charge MILP with drop
costs and DC throughput; 0 = legacy fair-share rationing at the home source); lines are rationed only when the whole
network is short. Goods in transit to a DC can be cross-docked (LG-FR-97). Truck trips are then planned per source.
Emergency plans (kind `emergency`) carry approved emergency requests instead of computed lines.
"""
from __future__ import annotations

import logging
import math
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta
from statistics import NormalDist

import numpy as np
from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import session_scope
from app.core.events import bus
from app.core.timeutil import utcnow
from app.models import (
    DeliverySchedule,
    ReplenishmentLine,
    ReplenishmentPlan,
    Site,
    Sku,
    StockoutRisk,
    StoreAssignment,
    TruckTrip,
)
from app.services import geo
from app.services.network import sourcing
from app.services.network.forecast import forecast
from app.services.network.inventory import stock_map
from app.services.network.policy import get_policy
from app.services.network.truck_routing import DestLoad, plan_trips

log = logging.getLogger("app.replenishment")
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def _cover_days(sched: DeliverySchedule | None, delivery: date, default: float) -> float:
    if sched is None or not sched.weekdays:
        return default
    for k in range(1, 8):
        if WEEKDAYS[(delivery + timedelta(days=k)).weekday()] in sched.weekdays:
            return float(k)
    return default


def _source_for(db: Session, dest: Site, zone: str, sources: list[Site], assignments: dict) -> Site | None:
    sid = assignments.get((dest.id, zone))
    if sid:
        for s in sources:
            if s.id == sid:
                return s
        return None  # assigned to a DC outside this plan
    cands = [s for s in sources if zone in (s.temperature_zones or ["dry"])]
    if not cands:
        return None
    return min(cands, key=lambda s: geo.haversine_m(dest.lat, dest.lng, s.lat, s.lng))


def compute_lines(db: Session, plan: ReplenishmentPlan) -> tuple[list[dict], dict[str, Site], dict[str, Site], list[dict]]:
    kind = plan.kind
    params = plan.params or {}
    dest_kind = "store" if kind == "store_replenishment" else "dark_store"
    src_kinds = ("dc", "cross_dock") if kind == "store_replenishment" else ("central_warehouse", "dc")
    sources = list(db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(src_kinds))))
    if plan.source_site_ids:
        sources = [s for s in sources if s.id in plan.source_site_ids]
    dests = list(db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind == dest_kind)))
    schedules = {s.store_id: s for s in db.scalars(select(DeliverySchedule))}
    warnings: list[dict] = []
    if plan.destination_site_ids:  # an explicit selection is delivered even on an unscheduled day
        dests = [s for s in dests if s.id in plan.destination_site_ids]
    elif not params.get("ignore_delivery_days"):
        # LG-FR-94: only stores whose delivery days include this date get a delivery
        weekday = WEEKDAYS[plan.delivery_date.weekday()]
        scheduled = [d for d in dests if not (schedules.get(d.id) and schedules[d.id].weekdays)
                     or weekday in schedules[d.id].weekdays]
        if len(scheduled) < len(dests):
            warnings.append({"code": "not_delivery_day", "count": len(dests) - len(scheduled)})
        dests = scheduled
    skus = [s for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))]
    if not sources or not dests or not skus:
        return [], {s.id: s for s in sources}, {d.id: d for d in dests}, warnings
    assignments = {(a.store_id, a.temp_zone): a.dc_id for a in db.scalars(select(StoreAssignment))}
    lead = max(0, (plan.delivery_date - plan.plan_date).days)
    default_cover = float(params.get("cover_days") or (1.0 if kind == "dark_store_restock" else 2.0))
    covers = {d.id: _cover_days(schedules.get(d.id), plan.delivery_date, default_cover) for d in dests}
    horizon = int(math.ceil(lead + max(covers.values()))) + 1
    fc = forecast(db, [d.id for d in dests], [s.id for s in skus], plan.plan_date + timedelta(days=1), max(1, horizon))
    service_level = float(params.get("service_level") or 0.95)
    z = NormalDist().inv_cdf(service_level)
    # items with an open stock-out risk (UC-02 WARNING / CRITICAL) get a higher safety stock in this plan
    at_risk = {(r.site_id, r.sku_id) for r in db.scalars(select(StockoutRisk).where(
        StockoutRisk.status == "open", StockoutRisk.severity.in_(("warning", "critical"))))}
    z_risk = NormalDist().inv_cdf(max(service_level, 0.98))
    policy = get_policy(db)
    sell_fraction = float(policy.get("shelf_life_sell_fraction", 0.8))
    stock = stock_map(db, [d.id for d in dests] + [s.id for s in sources])
    sku_by_id = {s.id: s for s in skus}
    dest_by_id = {d.id: d for d in dests}
    raw_lines: list[dict] = []
    for i, (dest_id, sku_id) in enumerate(fc.keys):
        dest, sku = dest_by_id[dest_id], sku_by_id[sku_id]
        if sku.temp_zone not in (dest.temperature_zones or ["dry", "chilled", "frozen"]):
            continue  # store cannot hold this temperature zone
        inv = stock.get((dest_id, sku_id))
        if inv is None and not np.any(fc.history[i] > 0):
            continue  # not in this store's assortment
        cover = covers[dest_id]
        days = int(math.ceil(lead + cover))
        demand = float(fc.q50[i, :days].sum())
        sigma_d = float(np.mean((fc.q90[i, :days] - fc.q10[i, :days]) / 2.563)) if days else 0.0
        risky = (dest_id, sku_id) in at_risk
        safety = (z_risk if risky else z) * max(sigma_d, 0.0) * math.sqrt(max(1.0, lead + cover))
        on_hand = float(inv.on_hand) if inv else 0.0
        in_transit = float(inv.in_transit) if inv else 0.0
        raw = demand + safety - on_hand - in_transit
        note = "stock-out risk: higher safety stock" if risky else None
        if not np.any(fc.history[i] > 0) and on_hand + in_transit <= 0 and inv is not None and inv.shelf_capacity:
            raw, note = max(raw, sku.case_pack), "new SKU: presentation stock"
        cases = int(math.ceil(raw / sku.case_pack - 1e-9)) if raw > 0 else 0
        capped = False
        if inv is not None and inv.shelf_capacity is not None:
            room = inv.shelf_capacity - on_hand - in_transit
            max_cases = int(math.floor(max(0.0, room) / sku.case_pack))
            if cases > max_cases:
                cases, capped = max_cases, True
                note = note or "capped by shelf capacity"
        if sku.shelf_life_days and days:
            sellable = demand / days * sku.shelf_life_days * sell_fraction - on_hand - in_transit
            max_cases = int(math.floor(max(0.0, sellable) / sku.case_pack))
            if cases > max_cases:
                cases, note = max_cases, "capped by shelf life"
        raw_lines.append({"destination_id": dest_id, "sku_id": sku_id, "temp_zone": sku.temp_zone,
                          "forecast": round(demand, 2), "safety_stock": round(safety, 2), "on_hand": on_hand,
                          "in_transit": in_transit, "raw_qty": round(max(raw, 0.0), 2), "cases": cases,
                          "case_pack": sku.case_pack, "capped_by_shelf": capped, "note": note,
                          "daily": demand / days if days else 0.0})
    if kind == "store_replenishment":
        _add_prebuild(db, raw_lines, dests, schedules, plan.delivery_date, sku_by_id)
    level = int(params["sourcing_level"]) if params.get("sourcing_level") is not None else \
        int(policy.get("sourcing_level", 2))
    if level > 0:
        raw_lines = _optimize_sources(db, raw_lines, sources, dest_by_id, sku_by_id, stock, assignments, policy, level)
        for ln in raw_lines:
            ln["qty"] = int(ln["cases"] * ln["case_pack"])
        return raw_lines, {s.id: s for s in sources}, dest_by_id, warnings
    # legacy (level 0): home source + fair-share rationing when it is short
    src_by_id = {s.id: s for s in sources}
    by_source_sku: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for ln in raw_lines:
        src = _source_for(db, dest_by_id[ln["destination_id"]], ln["temp_zone"], sources, assignments)
        if src is None:
            ln["source_id"], ln["note"] = None, "no source site for this temperature zone"
            ln["cases"] = 0
            continue
        ln["source_id"] = src.id
        if ln["cases"] > 0:
            by_source_sku[(src.id, ln["sku_id"])].append(ln)
    for (src_id, sku_id), lines in by_source_sku.items():
        inv = stock.get((src_id, sku_id))
        if inv is None:
            continue  # source stock unknown: assume available (warn via note)
        pack = lines[0]["case_pack"]
        available = max(0.0, inv.on_hand - inv.reserved)
        crossdock = max(0.0, inv.in_transit)
        avail_cases = int(available // pack)
        need = sum(ln["cases"] for ln in lines)
        if need <= avail_cases:
            continue
        total_cases = avail_cases + int(crossdock // pack)
        if total_cases >= need:
            for ln in lines:
                ln["note"] = (ln["note"] + "; " if ln["note"] else "") + "partly cross-docked from inbound"
            continue
        # ration proportionally to need (largest remainder)
        share = [ln["cases"] * total_cases / need for ln in lines]
        alloc = [int(math.floor(x)) for x in share]
        rest = total_cases - sum(alloc)
        for k in sorted(range(len(lines)), key=lambda k: share[k] - alloc[k], reverse=True)[:rest]:
            alloc[k] += 1
        for ln, a in zip(lines, alloc):
            if a < ln["cases"]:
                ln["note"] = (ln["note"] + "; " if ln["note"] else "") + f"rationed ({a}/{ln['cases']} cases)"
                ln["cases"] = a
    for ln in raw_lines:
        ln["qty"] = int(ln["cases"] * ln["case_pack"])
    return raw_lines, src_by_id, dest_by_id, warnings


def _add_prebuild(db: Session, lines: list[dict], dests: list[Site], schedules: dict, delivery: date,
                  skus: dict[str, Sku]) -> None:
    """Active pre-build plans (UC-06): the store's pull-forward cases since its previous delivery, spread over its
    non-perishable lines by forecast."""
    from app.services.network.prebuild import is_perishable, store_extra_cases
    by_dest: dict[str, list[dict]] = defaultdict(list)
    for ln in lines:
        if not is_perishable(skus[ln["sku_id"]]):
            by_dest[ln["destination_id"]].append(ln)
    for d in dests:
        sched = schedules.get(d.id)
        prev = None
        if sched is not None and sched.weekdays:
            prev = next((delivery - timedelta(days=k) for k in range(1, 8)
                         if WEEKDAYS[(delivery - timedelta(days=k)).weekday()] in sched.weekdays), None)
        extra = store_extra_cases(db, d.id, delivery, prev)
        rows = by_dest.get(d.id) or []
        total = sum(r["forecast"] for r in rows)
        if extra < 0.5 or not rows or total <= 0:
            continue
        for r in rows:
            add = int(round(extra * r["forecast"] / total))
            if add > 0:
                r["cases"] += add
                r["note"] = (r["note"] + "; " if r["note"] else "") + f"pre-build +{add} cases"


def _optimize_sources(db: Session, lines: list[dict], sources: list[Site], dests: dict[str, Site],
                      skus: dict[str, Sku], stock: dict, assignments: dict, policy: dict, level: int) -> list[dict]:
    """UC-04: lines keep their home source unless it is short; short SKUs are re-sourced network-wide."""
    src_by_id = {s.id: s for s in sources}
    for ln in lines:
        src = _source_for(db, dests[ln["destination_id"]], ln["temp_zone"], sources, assignments)
        ln["home_id"] = ln["source_id"] = src.id if src else None
    safety_days = float(policy.get("dc_safety_days", 0.0))
    daily_out: dict[tuple[str, str], float] = defaultdict(float)
    for ln in lines:
        if ln["home_id"]:
            daily_out[(ln["home_id"], ln["sku_id"])] += ln.get("daily", 0.0)
    supply: dict[tuple[str, str], int] = {}
    onhand_cases: dict[tuple[str, str], int] = {}
    for s in sources:
        for kid, sku in skus.items():
            inv = stock.get((s.id, kid))
            if inv is None or sku.temp_zone not in (s.temperature_zones or ["dry"]):
                continue
            pack = max(1, sku.case_pack)
            atp = max(0.0, inv.on_hand - (inv.reserved or 0) - safety_days * daily_out.get((s.id, kid), 0.0))
            onhand_cases[(s.id, kid)] = int(atp // pack)
            supply[(s.id, kid)] = int(atp // pack) + int(max(0.0, inv.in_transit or 0) // pack)   # + cross-dock
    need: dict[tuple[str, str], int] = defaultdict(int)
    for ln in lines:
        if ln["cases"] > 0 and ln["home_id"]:
            need[(ln["home_id"], ln["sku_id"])] += ln["cases"]
    contested = {kid for (sid, kid), n in need.items() if (sid, kid) in supply and n > supply[(sid, kid)]}
    contested |= {ln["sku_id"] for ln in lines if ln["cases"] > 0 and ln["home_id"] is None}
    fixed_drops: set[tuple[str, str]] = set()
    fixed_cases: dict[str, int] = defaultdict(int)
    for ln in lines:
        if ln["cases"] > 0 and ln["sku_id"] not in contested and ln["home_id"]:
            fixed_drops.add((ln["home_id"], ln["destination_id"]))
            fixed_cases[ln["home_id"]] += ln["cases"]
    work = [k for k, ln in enumerate(lines) if ln["cases"] > 0 and ln["sku_id"] in contested]
    for ln in lines:
        if ln["home_id"] is None and ln["sku_id"] not in contested:
            ln["note"], ln["cases"] = "no source site for this temperature zone", 0
    if not work:
        return lines
    demands = [sourcing.Demand(str(k), dests[lines[k]["destination_id"]], skus[lines[k]["sku_id"]], lines[k]["cases"],
                               max(10_000, (skus[lines[k]["sku_id"]].price - skus[lines[k]["sku_id"]].unit_cost)
                                   * skus[lines[k]["sku_id"]].case_pack), lines[k]["home_id"]) for k in work]
    cost = sourcing.CostModel.build(sources, list({d.dest.id: d.dest for d in demands}.values()), policy)
    sup = {k: v for k, v in supply.items() if k[1] in contested}
    if level >= 2:
        capacity = {s.id: max(0, int(s.throughput_cases_per_day) - fixed_cases.get(s.id, 0))
                    for s in sources if s.throughput_cases_per_day}
        allocs, info = sourcing.fixed_charge(demands, src_by_id, sup, cost, policy, fixed_drops, capacity)
    else:
        allocs, info = sourcing.min_cost(demands, src_by_id, sup, cost), {"model": "level1"}
    sourcing.explain(allocs, demands, src_by_id, sup, cost)
    log.info("sourcing: %d contested SKUs, %d lines, %s", len(contested), len(work), info)
    by_line: dict[int, list[sourcing.Alloc]] = defaultdict(list)
    for a in allocs:
        by_line[int(a.key)].append(a)
    shipped: dict[tuple[str, str], int] = defaultdict(int)
    out = [ln for k, ln in enumerate(lines) if k not in set(work)]
    for k in work:
        ln = lines[k]
        got = [a for a in by_line[k] if a.source_id]
        unmet = sum(a.cases for a in by_line[k] if a.source_id is None)
        want = ln["cases"]
        if not got:
            ln["cases"], ln["source_id"] = 0, ln["home_id"]
            ln["note"] = (ln["note"] + "; " if ln["note"] else "") + f"network short ({want} cases unmet)"
            out.append(ln)
            continue
        for j, a in enumerate(sorted(got, key=lambda a: -a.cases)):
            part = dict(ln) if j else ln
            part["cases"], part["source_id"] = a.cases, a.source_id
            notes = [ln["note"]] if ln["note"] and not j else []
            if a.source_id != ln["home_id"]:
                notes.append(f"sourced from {src_by_id[a.source_id].code}" + (
                    f" (home {src_by_id[ln['home_id']].code} short)" if ln["home_id"] in src_by_id else ""))
            if len(got) > 1:
                notes.append(f"split {a.cases}/{want} cases")
            if unmet and not j:
                notes.append(f"rationed ({want - unmet}/{want} cases)")
            part["note"] = "; ".join(n for n in notes if n) or None
            part["sourcing_reason"] = a.reason
            shipped[(a.source_id, ln["sku_id"])] += a.cases
            out.append(part)
    for ln in out:
        key = (ln.get("source_id"), ln["sku_id"])
        if ln["cases"] > 0 and key in onhand_cases and shipped.get(key, 0) > onhand_cases[key] \
                and ln["sku_id"] in contested:
            ln["note"] = (ln["note"] + "; " if ln["note"] else "") + "partly cross-docked from inbound"
    return out


def run_plan(plan_id: str, progress) -> dict:
    with session_scope() as db:
        plan = db.get(ReplenishmentPlan, plan_id)
        plan.status, plan.progress, plan.error = "running", 0.05, None
    started = time.monotonic()
    try:
        with session_scope() as db:
            plan = db.get(ReplenishmentPlan, plan_id)
            if plan.kind == "emergency":
                from app.services.network.requests import emergency_lines
                lines, _sources, dests, warnings = emergency_lines(db, plan)
            else:
                lines, _sources, dests, warnings = compute_lines(db, plan)
            t_lines = time.monotonic()
            not_scheduled = sum(w["count"] for w in warnings if w["code"] == "not_delivery_day")
            db.execute(delete(ReplenishmentLine).where(ReplenishmentLine.plan_id == plan_id))
            db.execute(delete(TruckTrip).where(TruckTrip.plan_id == plan_id))
            rows = [{"plan_id": plan_id, "destination_id": ln["destination_id"], "sku_id": ln["sku_id"],
                     "source_id": ln.get("source_id"),
                     "temp_zone": ln["temp_zone"], "forecast": ln["forecast"], "safety_stock": ln["safety_stock"],
                     "on_hand": ln["on_hand"], "in_transit": ln["in_transit"], "raw_qty": ln["raw_qty"],
                     "cases": ln["cases"], "qty": ln["qty"], "capped_by_shelf": ln["capped_by_shelf"],
                     "note": ln["note"]} for ln in lines]
            for start in range(0, len(rows), 20_000):  # executemany: 150k lines would take minutes as ORM objects
                db.execute(insert(ReplenishmentLine), rows[start:start + 20_000])
            plan.progress = 0.35
            params = dict(plan.params or {})
            delivery = plan.delivery_date
            skus = {s.id: s for s in db.scalars(select(Sku))}
        t_saved = time.monotonic()
        progress(0.35, "routing")
        trips_all, unserved_all, solve_time = [], [], 0.0
        if params.get("include_routing", True):
            by_source: dict[str, dict[str, DestLoad]] = defaultdict(dict)
            for ln in lines:
                if ln["cases"] <= 0 or not ln.get("source_id"):
                    continue
                dl = by_source[ln["source_id"]].setdefault(ln["destination_id"], DestLoad(dests[ln["destination_id"]]))
                sku = skus[ln["sku_id"]]
                z = ln["temp_zone"]
                dl.cases[z] = dl.cases.get(z, 0) + ln["cases"]
                dl.weight[z] = dl.weight.get(z, 0.0) + ln["qty"] * sku.unit_weight_kg
                dl.volume[z] = dl.volume.get(z, 0.0) + ln["qty"] * sku.unit_volume_m3
            n = max(1, len(by_source))

            def route_source(src_id: str, loads: dict[str, DestLoad]):
                with session_scope() as db:
                    return plan_trips(db, db.get(Site, src_id), list(loads.values()), delivery, params)

            # one solve per source site; they are independent, so they run side by side on the solver processes
            with ThreadPoolExecutor(max_workers=max(1, min(n, settings.solver_processes)),
                                    thread_name_prefix="replenishment") as pool:
                futures = {pool.submit(route_source, src_id, loads): src_id for src_id, loads in by_source.items()}
                for k, fut in enumerate(as_completed(futures)):
                    trips, unserved, stats = fut.result()
                    for t in trips:
                        t["source_site_id"] = futures[fut]
                    trips_all.extend(trips)
                    unserved_all.extend(unserved)
                    solve_time = max(solve_time, stats.get("solve_time_s", 0.0))
                    progress(0.35 + 0.55 * (k + 1) / n, f"routing {k + 1}/{n}")
        with session_scope() as db:
            plan = db.get(ReplenishmentPlan, plan_id)
            for t in trips_all:
                db.add(TruckTrip(plan_id=plan_id, source_site_id=t["source_site_id"], vehicle_id=t["vehicle_id"],
                                 trip_no=t["trip_no"], dock=t.get("dock"), load_start_at=t.get("load_start_at"),
                                 departure_at=t["departure_at"], return_at=t["return_at"], distance_m=t["distance_m"],
                                 duration_s=t["duration_s"], cost=t["cost"], fill=t["fill"], stops=t["stops"],
                                 load_sequence=t["load_sequence"], geometry=t.get("geometry"),
                                 cases_total=t["cases_total"]))
            cases = sum(ln["cases"] for ln in lines)
            routed_cases = sum(t["cases_total"] for t in trips_all)
            total_cost = sum(t["cost"] for t in trips_all)
            fills = [t["fill"]["overall"] for t in trips_all]
            plan.metrics = {
                "destinations": len({ln["destination_id"] for ln in lines if ln["cases"] > 0}),
                "lines": sum(1 for ln in lines if ln["cases"] > 0), "units": sum(ln["qty"] for ln in lines),
                "cases": cases, "trips": len(trips_all), "vehicles_used": len({t["vehicle_id"] for t in trips_all}),
                "total_km": round(sum(t["distance_m"] for t in trips_all) / 1000, 1), "total_cost": int(total_cost),
                "cost_per_case": round(total_cost / routed_cases) if routed_cases else None,
                "avg_fill_rate": round(float(np.mean(fills)), 3) if fills else None,
                "capped_lines": sum(1 for ln in lines if ln["capped_by_shelf"]),
                "late_stops": sum(1 for t in trips_all for s in t["stops"] if s["late_s"] > 0),
                "unserved_destinations": len(unserved_all), "solve_time_s": round(solve_time, 2),
                "not_scheduled_today": not_scheduled,
            }
            plan.unserved = unserved_all
            plan.status, plan.progress = "completed", 1.0
            if plan.kind == "emergency":
                from app.services.network.requests import finalize_emergency
                finalize_emergency(db, plan, trips_all, lines)
            metrics = plan.metrics
        log.info("replenishment plan %s: forecast+quantities %.1fs, lines saved %.1fs, routing %.1fs, total %.1fs",
                 plan_id, t_lines - started, t_saved - t_lines, time.monotonic() - t_saved, time.monotonic() - started)
        bus.publish("replenishment.updated", None, {"plan_id": plan_id, "status": "completed"})
        return {"plan_id": plan_id, "metrics": metrics}
    except Exception as exc:
        with session_scope() as db:
            plan = db.get(ReplenishmentPlan, plan_id)
            plan.status, plan.error = "failed", str(exc)[:1000]
        raise


def approve(db: Session, plan: ReplenishmentPlan, user: str) -> ReplenishmentPlan:
    """Approval books the shipped quantities as in transit at the destinations (source stock is not reserved: the
    DC's next WMS snapshot reflects what left). Emergency plans are approved with their requests."""
    from app.core.errors import conflict
    from app.models import InventoryLevel
    if plan.status != "completed":
        raise conflict("conflict", "plan is not completed")
    lines = list(db.scalars(select(ReplenishmentLine).where(ReplenishmentLine.plan_id == plan.id,
                                                            ReplenishmentLine.qty > 0)))
    for ln in lines:
        inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == ln.destination_id,
                                                     InventoryLevel.sku_id == ln.sku_id))
        if inv is None:
            inv = InventoryLevel(site_id=ln.destination_id, sku_id=ln.sku_id, on_hand=0, in_transit=0, reserved=0,
                                 snapshot_at=utcnow())
            db.add(inv)
        inv.in_transit = (inv.in_transit or 0) + ln.qty
    plan.status, plan.approved_at, plan.approved_by = "approved", utcnow(), user
    db.commit()
    return plan
