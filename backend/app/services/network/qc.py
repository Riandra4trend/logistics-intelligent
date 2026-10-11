"""Quick commerce (Astro-type): promise engine, order-to-dark-store allocation, substitutes/split, statuses.

LG-FR-100 allocation ≤ 2 s · LG-FR-101 missing items · LG-FR-103 promise + automatic area shrink.
"""
from __future__ import annotations

import itertools
import logging
import math
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.db import serialized_write
from app.core.errors import AppError, conflict, not_found
from app.core.events import bus
from app.core.timeutil import utcnow
from app.models import InventoryLevel, QcConditions, QcOrder, RiderState, ServiceAreaCell, Site, Sku
from app.services import geo
from app.services.routing_engine import routing

log = logging.getLogger("app.qc")
OPEN = ("received", "allocated", "picking", "ready", "assigned", "picked_up")
WAITING_PICK = ("allocated", "picking")
CITY_SPEED_KMH = 22.0
HANDOVER_MIN = 2.0
DEFAULT_PROMISE = 20
DEFAULT_POLICY = "substitute"


def conditions(db: Session) -> QcConditions:
    c = db.get(QcConditions, "global")
    if c is None:
        c = QcConditions(id="global", raining=False, rain_mm_h=0.0)
        db.add(c)
        db.flush()
    return c


@dataclass(frozen=True)
class Conditions:
    raining: bool
    rain_mm_h: float
    peak_override: float | None


_cond_cache: tuple[float, Conditions] | None = None


def current_conditions(db: Session) -> Conditions:
    """Rain / peak conditions, cached for a few seconds (read on every allocation)."""
    global _cond_cache
    hit = _cond_cache
    if hit is not None and time.monotonic() - hit[0] < 5.0:
        return hit[1]
    c = db.get(QcConditions, "global")
    snap = Conditions(bool(c.raining), float(c.rain_mm_h or 0.0), c.peak_override) if c else Conditions(False, 0.0, None)
    _cond_cache = (time.monotonic(), snap)
    return snap


def invalidate_conditions() -> None:
    global _cond_cache
    _cond_cache = None


@dataclass(frozen=True)
class SkuInfo:
    id: str
    code: str
    substitutes: tuple[str, ...]


_sku_cache: tuple[float, dict[str, SkuInfo]] | None = None


def sku_catalog(db: Session) -> dict[str, SkuInfo]:
    """Active SKUs by code (cached 30 s; invalidated on SKU edits)."""
    global _sku_cache
    hit = _sku_cache
    if hit is not None and time.monotonic() - hit[0] < 30.0:
        return hit[1]
    cat = {s.code: SkuInfo(s.id, s.code, tuple(s.substitutes or ()))
           for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))}
    _sku_cache = (time.monotonic(), cat)
    return cat


def invalidate_sku_cache() -> None:
    global _sku_cache
    _sku_cache = None


@dataclass(frozen=True)
class DarkStore:
    """Immutable snapshot of a dark store (safe to cache across DB sessions)."""
    id: str
    code: str
    lat: float
    lng: float
    promise_minutes: int | None
    pickers: int
    avg_pick_minutes: float


_site_cache: tuple[float, list[DarkStore]] | None = None
_site_cache_lock = threading.Lock()
SITE_CACHE_TTL_S = 30.0


def invalidate_site_cache() -> None:
    global _site_cache
    with _site_cache_lock:
        _site_cache = None


def dark_stores(db: Session) -> list[DarkStore]:
    global _site_cache
    with _site_cache_lock:
        if _site_cache is not None and time.monotonic() - _site_cache[0] < SITE_CACHE_TTL_S:
            return _site_cache[1]
    rows = [DarkStore(s.id, s.code, s.lat, s.lng, s.promise_minutes, s.pickers or 0, s.avg_pick_minutes or 4.0)
            for s in db.scalars(select(Site).where(Site.kind == "dark_store", Site.is_active.is_(True)))]
    with _site_cache_lock:
        _site_cache = (time.monotonic(), rows)
    return rows


@dataclass
class SiteLoad:
    site: object                      # Site or DarkStore (duck-typed: id, lat, lng, pickers, ...)
    queue: int = 0
    riders_idle: int = 0
    riders_busy: int = 0
    rider_wait_min: float = 0.0
    waiting_for_rider: int = 0
    shrink: float = 1.0
    radius_km: float = 0.0


def _load(site, counts: dict[str, int], riders: list[RiderState], now: datetime, cond: QcConditions) -> SiteLoad:
    sl = SiteLoad(site)
    sl.queue = sum(counts.get(s, 0) for s in WAITING_PICK)
    sl.waiting_for_rider = counts.get("ready", 0) + counts.get("allocated", 0) + counts.get("picking", 0)
    sl.riders_idle = sum(1 for r in riders if r.status == "idle")
    sl.riders_busy = len(riders) - sl.riders_idle
    if sl.riders_idle == 0:
        waits = [max(0.0, (r.available_at - now).total_seconds() / 60) for r in riders if r.available_at]
        sl.rider_wait_min = min(waits) if waits else (15.0 if riders else math.inf)
    pickers = max(1, site.pickers or 1)
    pick_capacity_30 = pickers * 30 / max(1.0, site.avg_pick_minutes or 4.0)
    load_ratio = sl.queue / max(1.0, pick_capacity_30)
    rider_ratio = sl.waiting_for_rider / max(1, len(riders)) / 2.0 if riders else 2.0
    shrink = 1.0 / math.sqrt(max(1.0, max(load_ratio, rider_ratio)))
    if cond.raining or (cond.rain_mm_h or 0) > 2.5:
        shrink *= 0.6 if (cond.rain_mm_h or 0) > 10 else 0.75
    if cond.peak_override:
        shrink = min(shrink, cond.peak_override)
    sl.shrink = round(max(0.3, min(1.0, shrink)), 3)
    promise = site.promise_minutes or DEFAULT_PROMISE
    base_km = max(1.0, (promise - (site.avg_pick_minutes or 4) - 5) * CITY_SPEED_KMH / 60 / 1.3)
    sl.radius_km = round(base_km * sl.shrink, 2)
    return sl


def site_loads(db: Session, sites: list, now: datetime, cond: QcConditions) -> dict[str, SiteLoad]:
    """Load of several dark stores with two grouped queries (picker queue + riders)."""
    ids = [s.id for s in sites]
    if not ids:
        return {}
    counts: dict[str, dict[str, int]] = {i: {} for i in ids}
    for site_id, status, n in db.execute(select(QcOrder.dark_store_id, QcOrder.status, func.count(QcOrder.id)).where(
            QcOrder.dark_store_id.in_(ids), QcOrder.status.in_(OPEN)).group_by(QcOrder.dark_store_id, QcOrder.status)):
        counts[site_id][status] = n
    riders: dict[str, list[RiderState]] = {i: [] for i in ids}
    for r in db.scalars(select(RiderState).where(RiderState.site_id.in_(ids), RiderState.status != "offline")):
        riders[r.site_id].append(r)
    return {s.id: _load(s, counts[s.id], riders[s.id], now, cond) for s in sites}


def site_load(db: Session, site, now: datetime, cond: QcConditions) -> SiteLoad:
    return site_loads(db, [site], now, cond)[site.id]


def _candidates(db: Session, lat: float, lng: float) -> list[DarkStore]:
    cell8 = geo.cell(lat, lng, 8)
    rows = list(db.scalars(select(ServiceAreaCell).where(ServiceAreaCell.h3 == cell8,
                                                         ServiceAreaCell.site_kind == "dark_store")))
    ids: list[str] = []
    for r in rows:
        ids += [r.primary_site_id] + ([r.backup_site_id] if r.backup_site_id else [])
    sites = dark_stores(db)
    by_id = {s.id: s for s in sites}
    ordered = [by_id[i] for i in dict.fromkeys(ids) if i in by_id]
    # also consider other nearby dark stores (service areas may be incomplete) - nearest first
    rest = sorted((s for s in sites if s.id not in ids), key=lambda s: geo.haversine_m(lat, lng, s.lat, s.lng))
    return ordered + [s for s in rest if geo.haversine_m(lat, lng, s.lat, s.lng) <= 12_000][:4]


def _eta_minutes(sl: SiteLoad, lat: float, lng: float, lines: int, cond: QcConditions, now: datetime) -> tuple[float, float]:
    site = sl.site
    pickers = max(1, site.pickers or 1)
    pick_wait = sl.queue * (site.avg_pick_minutes or 4.0) / pickers
    pick = (site.avg_pick_minutes or 4.0) * (1 + 0.15 * max(0, lines - 1))
    travel = routing.travel_seconds((site.lat, site.lng), (lat, lng), "motorbike", now) / 60.0
    if cond.raining or (cond.rain_mm_h or 0) > 2.5:
        travel *= 1.15
    ready = pick_wait + pick
    eta = max(ready, sl.rider_wait_min) + travel + HANDOVER_MIN
    return eta, ready


StockMap = dict[tuple[str, str], InventoryLevel]


def _stock_map(db: Session, site_ids: list[str], sku_ids: list[str]) -> StockMap:
    if not site_ids or not sku_ids:
        return {}
    return {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_(site_ids), InventoryLevel.sku_id.in_(sku_ids)))}


def _missing(stock: StockMap, site_id: str, needs: dict[str, float], skus: dict[str, Sku]) -> dict[str, float]:
    """Missing quantity per SKU code at a site (empty dict = the whole basket is available)."""
    missing = {}
    for code, qty in needs.items():
        i = stock.get((site_id, skus[code].id))
        avail = (i.on_hand - (i.reserved or 0)) if i else 0.0
        if avail + 1e-9 < qty:
            missing[code] = qty - max(0.0, avail)
    return missing


def _stock_ok(db: Session, site, needs: dict[str, float], skus: dict[str, Sku]) -> dict[str, float]:
    ids = [skus[c].id for c in needs if c in skus]
    return _missing(_stock_map(db, [site.id], ids), site.id, needs, skus)


def promise(db: Session, lat: float, lng: float, items: list) -> dict:
    now = utcnow()
    cond = conditions(db)
    needs: dict[str, float] = {}
    for it in items or []:
        needs[it.sku_code] = needs.get(it.sku_code, 0) + it.qty
    skus = {s.code: s for s in db.scalars(select(Sku).where(Sku.code.in_(list(needs))))} if needs else {}
    needs = {c: q for c, q in needs.items() if c in skus}
    cands = _candidates(db, lat, lng)
    loads = site_loads(db, cands, now, cond)
    stock = _stock_map(db, [c.id for c in cands], [s.id for s in skus.values()])
    best, reason, shrink = None, "outside_service_area", 1.0
    for site in cands:
        sl = loads[site.id]
        shrink = min(shrink, sl.shrink)
        dist_km = geo.haversine_m(lat, lng, site.lat, site.lng) / 1000
        if dist_km > sl.radius_km:
            reason = "outside_service_area" if sl.shrink >= 0.99 else "area_reduced"
            continue
        if math.isinf(sl.rider_wait_min):
            reason = "no_rider"
            continue
        if needs and _missing(stock, site.id, needs, skus):
            reason = "out_of_stock"
            continue
        eta, _ = _eta_minutes(sl, lat, lng, len(needs) or 1, cond, now)
        promise_min = site.promise_minutes or DEFAULT_PROMISE
        if eta > promise_min:
            reason = "over_capacity"
            continue
        if best is None or eta < best[1]:
            best = (site, eta, promise_min, sl.shrink)
    if best is None:
        return {"serviceable": False, "dark_store_id": None, "dark_store_code": None, "eta_minutes": None,
                "eta_range": None, "promise_minutes": None, "shrink_factor": round(shrink, 3), "reason": reason}
    site, eta, promise_min, sh = best
    lo, hi = max(5, int(eta - 3)), min(promise_min, int(math.ceil(eta + 5)))
    return {"serviceable": True, "dark_store_id": site.id, "dark_store_code": site.code, "eta_minutes": int(math.ceil(eta)),
            "eta_range": [lo, max(lo, hi)], "promise_minutes": promise_min, "shrink_factor": sh, "reason": None}


def _reserve_from(stock: StockMap, site, lines: list[dict], skus) -> bool:
    """SQLite path: rows were read inside the process-wide allocation lock, so they are current."""
    rows = [stock.get((site.id, skus[ln["sku_code"]].id)) for ln in lines]
    if any(i is None or i.on_hand - (i.reserved or 0) + 1e-9 < ln["qty"] for i, ln in zip(rows, lines)):
        return False
    for i, ln in zip(rows, lines):
        i.reserved = (i.reserved or 0) + ln["qty"]
    return True


def _reserve(db: Session, site, lines: list[dict], skus: dict[str, Sku]) -> bool:
    """Atomically reserve a basket at one site. PostgreSQL: row locks; SQLite: caller holds the process lock."""
    ids = [skus[ln["sku_code"]].id for ln in lines]
    q = select(InventoryLevel).where(InventoryLevel.site_id == site.id, InventoryLevel.sku_id.in_(ids))
    if db.bind.dialect.name == "postgresql":
        q = q.with_for_update()
    inv = {i.sku_id: i for i in db.scalars(q)}
    for ln in lines:
        i = inv.get(skus[ln["sku_code"]].id)
        if i is None or i.on_hand - (i.reserved or 0) + 1e-9 < ln["qty"]:
            return False
    for ln in lines:
        i = inv[skus[ln["sku_code"]].id]
        i.reserved = (i.reserved or 0) + ln["qty"]
    return True


def release(db: Session, order: QcOrder, picked: bool = False) -> None:
    """Undo a reservation (cancel) — picked goods go back on the shelf."""
    if not order.reserved or not order.dark_store_id:
        return
    for it in order.items or []:
        sku = db.scalar(select(Sku).where(Sku.code == it["sku_code"]))
        if sku is None:
            continue
        inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == order.dark_store_id,
                                                     InventoryLevel.sku_id == sku.id))
        if inv is None:
            continue
        if picked:
            inv.on_hand += it["qty"]
        else:
            inv.reserved = max(0.0, (inv.reserved or 0) - it["qty"])
    order.reserved = False


def consume(db: Session, order: QcOrder) -> None:
    """Picked: reserved stock leaves the shelf."""
    if not order.reserved or not order.dark_store_id:
        return
    for it in order.items or []:
        sku = db.scalar(select(Sku).where(Sku.code == it["sku_code"]))
        inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == order.dark_store_id,
                                                     InventoryLevel.sku_id == sku.id)) if sku else None
        if inv is not None:
            inv.on_hand = max(0.0, inv.on_hand - it["qty"])
            inv.reserved = max(0.0, (inv.reserved or 0) - it["qty"])
    order.reserved = False


def allocate(db: Session, body) -> QcOrder:
    """Order -> dark store in <= 2 s (LG-FR-100). A handful of batched queries; SQLite serialises with a process
    lock taken *before* touching the database (so waiting requests do not pin pooled connections)."""
    t0 = time.perf_counter()
    sqlite = db.bind.dialect.name == "sqlite"
    needs: dict[str, float] = {}
    for it in body.items:
        needs[it.sku_code] = needs.get(it.sku_code, 0) + it.qty
    catalog = sku_catalog(db)
    unknown = sorted(set(needs) - set(catalog))
    if unknown:
        raise AppError(422, "validation_error", f"unknown SKUs: {', '.join(unknown)}",
                       {"fields": [{"loc": ["items"], "msg": f"unknown sku {c}"} for c in unknown]})
    skus = {c: catalog[c] for c in needs}
    for s in list(skus.values()):
        for sub in s.substitutes:
            if sub in catalog:
                skus.setdefault(sub, catalog[sub])
    db.commit()  # do not hold a pooled connection while waiting for the allocation lock
    with serialized_write(db):  # SQLite: one allocation at a time; PostgreSQL: row locks in _reserve
        lat, lng = body.location.lat, body.location.lng
        policy = body.missing_item_policy or DEFAULT_POLICY
        now = utcnow()
        cond = current_conditions(db)
        order = QcOrder(external_ref=body.external_ref, status="received", lat=lat, lng=lng,
                        area_h3=geo.cell(lat, lng, 8),
                        items=[{"sku_code": c, "qty": q, "substituted_from": None} for c, q in needs.items()])
        cands = _candidates(db, lat, lng)
        loads = site_loads(db, cands, now, cond)
        stock = _stock_map(db, [c.id for c in cands], [s.id for s in skus.values()])
        cands_info, feasible = [], []
        for site in cands:
            sl = loads[site.id]
            dist_km = geo.haversine_m(lat, lng, site.lat, site.lng) / 1000
            info = {"site_id": site.id, "site_code": site.code, "eta_min": None, "feasible": False, "reason": None}
            cands_info.append(info)
            if dist_km > sl.radius_km:
                info["reason"] = "outside_service_area" if sl.shrink >= 0.99 else "area_reduced"
                continue
            if math.isinf(sl.rider_wait_min):
                info["reason"] = "no_rider"
                continue
            eta, ready = _eta_minutes(sl, lat, lng, len(needs), cond, now)
            info["eta_min"] = round(eta, 1)
            promise_min = site.promise_minutes or DEFAULT_PROMISE
            if eta > promise_min:
                info["reason"] = "over_capacity"
                continue
            missing = _missing(stock, site.id, needs, skus)
            if missing:
                info["reason"] = "out_of_stock"
            else:
                info["feasible"] = True
            feasible.append((site, eta, ready, promise_min, missing))
        subs_used: list[dict] = []
        chosen = None
        reserve = (lambda site_, lines_: _reserve_from(stock, site_, lines_, skus)) if sqlite else \
            (lambda site_, lines_: _reserve(db, site_, lines_, skus))
        for site, eta, ready, promise_min, _ in sorted([f for f in feasible if not f[4]], key=lambda f: f[1]):
            if reserve(site, order.items):
                chosen = (site, eta, ready, promise_min)
                break
        if chosen is None and feasible and policy == "substitute":
            for site, eta, ready, promise_min, missing in sorted(feasible, key=lambda f: f[1]):
                lines, subs, ok = _with_substitutes(stock, site, order.items, missing, skus)
                if ok and reserve(site, lines):
                    order.items, subs_used, chosen = lines, subs, (site, eta, ready, promise_min)
                    break
        if chosen is None and feasible and policy == "split":
            split = _split(db, stock, order, feasible, skus, now)
            if split is not None:
                elapsed = int((time.perf_counter() - t0) * 1000)
                for o in [split[0], *split[1]]:
                    o.allocation = {**(o.allocation or {}), "decided_in_ms": elapsed, "candidates": cands_info}
                db.commit()
                bus.publish("qc.updated", None, {"site_id": split[1][0].dark_store_id})
                return split[0]
        elapsed = int((time.perf_counter() - t0) * 1000)
        if chosen is None:
            order.status = "rejected"
            any_stock_issue = any(c["reason"] == "out_of_stock" for c in cands_info)
            order.reject_reason = "out_of_stock" if any_stock_issue else (
                next((c["reason"] for c in cands_info if c["reason"]), None) or "outside_service_area")
            order.stockout_cancel = any_stock_issue
            order.allocation = {"decided_in_ms": elapsed, "candidates": cands_info, "substitutions": [], "split": False}
            db.add(order)
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                existing = db.scalar(select(QcOrder).where(QcOrder.external_ref == body.external_ref))
                if existing is None:
                    raise
                return existing
            return order
        site, eta, ready, promise_min = chosen
        order.status, order.dark_store_id, order.reserved = "allocated", site.id, True
        order.promise_minutes = promise_min
        order.promised_at = now + timedelta(minutes=promise_min)
        order.eta_at = now + timedelta(minutes=eta)
        order.ready_eta_at = now + timedelta(minutes=ready)
        order.allocated_at = now
        order.allocation = {"decided_in_ms": elapsed, "candidates": cands_info, "substitutions": subs_used,
                            "split": False}
        db.add(order)
        try:
            db.commit()
        except IntegrityError:  # same external_ref submitted twice: return the first allocation (idempotent)
            db.rollback()
            existing = db.scalar(select(QcOrder).where(QcOrder.external_ref == body.external_ref))
            if existing is None:
                raise
            return existing
    bus.publish("qc.updated", None, {"site_id": order.dark_store_id}, throttle_key=f"qc:{order.dark_store_id}",
                throttle_s=1.0)
    return order


def _with_substitutes(stock: StockMap, site, items: list[dict], missing: dict[str, float],
                      skus: dict[str, Sku]) -> tuple[list[dict], list[dict], bool]:
    lines = [dict(it) for it in items]
    subs: list[dict] = []
    for code in missing:
        found = False
        for sub_code in skus[code].substitutes or []:
            if sub_code not in skus:
                continue
            line = next(ln for ln in lines if ln["sku_code"] == code)
            if not _missing(stock, site.id, {sub_code: line["qty"]}, skus):
                line["substituted_from"], line["sku_code"] = code, sub_code
                subs.append({"sku_code": code, "substitute_code": sub_code, "qty": line["qty"]})
                found = True
                break
        if not found:
            return lines, subs, False
    return lines, subs, True


def _split(db: Session, stock: StockMap, parent: QcOrder, feasible, skus, now) -> tuple[QcOrder, list[QcOrder]] | None:
    """Two dark stores together fill the basket (LG-FR-101 'split')."""
    needs = {it["sku_code"]: it["qty"] for it in parent.items}
    for (s1, e1, r1, p1, m1), (s2, e2, r2, p2, _m2) in itertools.permutations(sorted(feasible, key=lambda f: f[1])[:4], 2):
        part1 = {c: q for c, q in needs.items() if c not in m1}
        part2 = {c: q for c, q in needs.items() if c not in part1}
        if not part1 or not part2 or _missing(stock, s2.id, part2, skus):
            continue
        l1 = [{"sku_code": c, "qty": q, "substituted_from": None} for c, q in part1.items()]
        l2 = [{"sku_code": c, "qty": q, "substituted_from": None} for c, q in part2.items()]
        if not _reserve(db, s1, l1, skus):
            continue
        if not _reserve(db, s2, l2, skus):
            db.rollback()
            return None
        parent.status, parent.allocated_at = "allocated", now
        parent.promise_minutes = max(p1, p2)
        parent.promised_at = now + timedelta(minutes=parent.promise_minutes)
        parent.eta_at = now + timedelta(minutes=max(e1, e2))
        parent.allocation = {"substitutions": [], "split": True}
        db.add(parent)
        db.flush()
        children = []
        for k, (site, lines, eta, ready, prom) in enumerate(((s1, l1, e1, r1, p1), (s2, l2, e2, r2, p2)), start=1):
            child = QcOrder(external_ref=f"{parent.external_ref}-{k}", status="allocated", lat=parent.lat,
                            lng=parent.lng, area_h3=parent.area_h3, items=lines, dark_store_id=site.id,
                            parent_order_id=parent.id, promise_minutes=prom,
                            promised_at=now + timedelta(minutes=prom), eta_at=now + timedelta(minutes=eta),
                            ready_eta_at=now + timedelta(minutes=ready), allocated_at=now, reserved=True,
                            allocation={"substitutions": [], "split": True})
            db.add(child)
            children.append(child)
        return parent, children
    return None


TRANSITIONS = {"picking": ("allocated",), "ready": ("allocated", "picking"),
               "picked_up": ("ready", "assigned", "allocated", "picking"), "delivered": ("picked_up", "assigned"),
               "cancelled": ("received", "allocated", "picking", "ready", "assigned")}


def set_status(db: Session, order: QcOrder, status: str, reason: str | None) -> QcOrder:
    if order.status == status:
        return order
    if order.allocation and order.allocation.get("split") and order.parent_order_id is None and status != "cancelled":
        raise conflict("conflict", "update the split child orders instead of the parent")
    if order.status not in TRANSITIONS.get(status, ()):
        raise conflict("conflict", f"cannot move from {order.status} to {status}")
    now = utcnow()
    if status == "picking":
        order.picking_started_at = now
    elif status == "ready":
        consume(db, order)
        order.ready_at = now
    elif status == "picked_up":
        if order.reserved:
            consume(db, order)
        order.picked_up_at = now
        if order.rider_id:
            rider = db.get(RiderState, order.rider_id)
            if rider is not None:
                rider.status = "delivering"
        if order.batch_id:
            from app.models import QcBatch
            b = db.get(QcBatch, order.batch_id)
            if b is not None and b.departed_at is None:
                b.departed_at, b.status = now, "delivering"
    elif status == "delivered":
        order.delivered_at = now
        order.on_time = order.promised_at is not None and now <= order.promised_at
        _maybe_free_rider(db, order, now)
    elif status == "cancelled":
        release(db, order, picked=order.status in ("ready", "assigned"))
        order.cancel_reason = reason or "cancelled"
        _maybe_free_rider(db, order, now)
        if order.allocation and order.allocation.get("split") and order.parent_order_id is None:
            for child in db.scalars(select(QcOrder).where(QcOrder.parent_order_id == order.id)):
                if child.status not in ("delivered", "cancelled"):
                    release(db, child, picked=child.status in ("ready", "assigned"))
                    child.status, child.cancel_reason = "cancelled", reason or "parent cancelled"
    order.status = status
    if order.parent_order_id:
        parent = db.get(QcOrder, order.parent_order_id)
        siblings = list(db.scalars(select(QcOrder).where(QcOrder.parent_order_id == order.parent_order_id)))
        if parent is not None and all(s.status in ("delivered", "cancelled") for s in siblings):
            delivered = [s for s in siblings if s.status == "delivered"]
            parent.status = "delivered" if delivered else "cancelled"
            parent.delivered_at = max((s.delivered_at for s in delivered), default=None)
            parent.on_time = all(s.on_time for s in delivered) if delivered else None
    db.commit()
    bus.publish("qc.updated", None, {"site_id": order.dark_store_id})
    return order


def _maybe_free_rider(db: Session, order: QcOrder, now: datetime) -> None:
    if not order.rider_id or not order.batch_id:
        return
    from app.models import QcBatch
    b = db.get(QcBatch, order.batch_id)
    rider = db.get(RiderState, order.rider_id)
    if b is None or rider is None:
        return
    others = [o for o in db.scalars(select(QcOrder).where(QcOrder.batch_id == b.id)) if o.id != order.id]
    if all(o.status in ("delivered", "cancelled") for o in others):
        site = db.get(Site, b.site_id)
        back = routing.travel_seconds((order.lat, order.lng), (site.lat, site.lng), "motorbike", now) if site else 600
        rider.status, rider.available_at, rider.batch_id = "returning", now + timedelta(seconds=back), None
        b.status = "done"


def get_order(db: Session, order_id: str) -> QcOrder:
    o = db.get(QcOrder, order_id)
    if o is None:
        raise not_found("qc_order")
    return o
