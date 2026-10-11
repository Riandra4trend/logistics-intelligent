"""Inventory sync from WMS/ERP (LG-FR-81): ordered snapshots, freshness, days of cover; each snapshot of a
store or dark store queues a stock-out risk check (UC-02)."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import String, cast, func, select
from sqlalchemy.orm import Session

from app.core.events import bus
from app.core.timeutil import ensure_utc, utcnow
from app.models import InventoryLevel, SalesHistory, Site, Sku
from app.services.network.serializers import inventory_out, is_stale


def ingest(db: Session, body) -> dict:
    snapshot = ensure_utc(body.snapshot_at)
    now = utcnow()
    if snapshot > now + timedelta(minutes=5):
        snapshot = now  # clock skew on the source system
    site_codes = {r.site_code for r in body.rows}
    sku_codes = {r.sku_code for r in body.rows}
    sites = {s.code: s for s in db.scalars(select(Site).where(Site.code.in_(site_codes)))}
    skus = {s.code: s for s in db.scalars(select(Sku).where(Sku.code.in_(sku_codes)))}
    existing = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_([s.id for s in sites.values()]), InventoryLevel.sku_id.in_([s.id for s in skus.values()])))}
    upserted = ignored = 0
    unknown_sites, unknown_skus = sorted(site_codes - set(sites)), sorted(sku_codes - set(skus))
    touched_sites: set[str] = set()
    for r in body.rows:
        site, sku = sites.get(r.site_code), skus.get(r.sku_code)
        if site is None or sku is None:
            continue
        inv = existing.get((site.id, sku.id))
        if inv is not None and inv.snapshot_at and inv.snapshot_at > snapshot:
            ignored += 1  # an older snapshot arriving late must not overwrite newer stock
            continue
        if inv is None:
            inv = InventoryLevel(site_id=site.id, sku_id=sku.id, reserved=0)
            db.add(inv)
            existing[(site.id, sku.id)] = inv
        inv.on_hand = r.on_hand
        if r.in_transit is not None:
            inv.in_transit = r.in_transit
        elif inv.in_transit is None:
            inv.in_transit = 0
        if r.shelf_capacity is not None:
            inv.shelf_capacity = r.shelf_capacity
        inv.reserved = min(inv.reserved or 0, inv.on_hand)
        inv.snapshot_at, inv.updated_at, inv.source = snapshot, now, body.source
        upserted += 1
        touched_sites.add(site.id)
    db.commit()
    for sid in touched_sites:
        bus.publish("qc.updated", None, {"site_id": sid}, throttle_key=f"qc:{sid}", throttle_s=2)
    merchants = sorted(sid for sid in touched_sites if sid in {s.id for s in sites.values() if s.kind in
                                                               ("store", "dark_store")})
    if merchants:   # UC-02: a new snapshot re-checks stock-out risk for those merchants (background job)
        from app.services import jobs
        jobs.enqueue(db, "stockout_risk", {"site_ids": merchants}, f"inventory:{body.source}")
    return {"upserted": upserted, "ignored_older": ignored, "unknown_sites": unknown_sites, "unknown_skus": unknown_skus}


def avg_daily_demand(db: Session, site_ids: list[str] | None, sku_ids: list[str] | None, days: int = 28,
                     end: date | None = None) -> dict[tuple[str, str], float]:
    end = end or date.today()
    start = end - timedelta(days=days)
    q = select(SalesHistory.site_id, SalesHistory.sku_id, func.sum(SalesHistory.qty),
               func.count(SalesHistory.id)).where(SalesHistory.date > start, SalesHistory.date <= end,
                                                  SalesHistory.stockout.is_(False))
    if site_ids:
        q = q.where(SalesHistory.site_id.in_(site_ids))
    if sku_ids:
        q = q.where(SalesHistory.sku_id.in_(sku_ids))
    out = {}
    for site_id, sku_id, total, _n in db.execute(q.group_by(SalesHistory.site_id, SalesHistory.sku_id)):
        out[(site_id, sku_id)] = float(total or 0) / max(1, days)
    return out


def list_inventory(db: Session, site_id: str | None, sku_id: str | None, stale: bool | None,
                   below_cover_days: float | None, page: int, page_size: int) -> dict:
    q = select(InventoryLevel, Site, Sku).join(Site, Site.id == InventoryLevel.site_id).join(Sku, Sku.id == InventoryLevel.sku_id)
    if site_id:
        q = q.where(InventoryLevel.site_id == site_id)
    if sku_id:
        q = q.where(InventoryLevel.sku_id == sku_id)
    rows = db.execute(q.order_by(Site.code, Sku.code)).all()
    demand = avg_daily_demand(db, [site_id] if site_id else None, [sku_id] if sku_id else None)
    items = [inventory_out(inv, site, sku, demand.get((site.id, sku.id))) for inv, site, sku in rows]
    if stale is not None:
        items = [i for i in items if i["stale"] == stale]
    if below_cover_days is not None:
        items = [i for i in items if i["days_of_cover"] is not None and i["days_of_cover"] < below_cover_days]
    total = len(items)
    return {"items": items[(page - 1) * page_size: page * page_size], "total": total, "page": page,
            "page_size": page_size}


def freshness(db: Session) -> list[dict]:
    latest = dict(db.execute(select(InventoryLevel.site_id, func.max(InventoryLevel.snapshot_at))
                             .group_by(InventoryLevel.site_id)).all())
    out = []
    now = utcnow()
    for s in db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(
            ("dc", "central_warehouse", "dark_store", "store", "cross_dock"))).order_by(Site.kind, Site.code)):
        last = latest.get(s.id)
        if last is not None:
            last = ensure_utc(last)
        out.append({"site_id": s.id, "site_code": s.code, "kind": s.kind,
                    "last_update": last.isoformat().replace("+00:00", "Z") if last else None,
                    "age_s": int((now - last).total_seconds()) if last else None, "stale": is_stale(s, last)})
    return out


def stock_map(db: Session, site_ids: list[str]) -> dict[tuple[str, str], InventoryLevel]:
    if not site_ids:
        return {}
    return {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(InventoryLevel.site_id.in_(site_ids)))}


def sales_matrix(db: Session, site_ids: list[str], sku_ids: list[str], start: date, end: date):
    """Dense daily sales; stock-out days are censored (NaN) so the forecast learns true demand."""
    import numpy as np
    keys = [(s, k) for s in site_ids for k in sku_ids]
    index = {k: i for i, k in enumerate(keys)}
    n_days = (end - start).days + 1
    Y = np.zeros((len(keys), n_days))
    seen = np.zeros(len(keys), dtype=bool)
    # 5,000 stores x 30 SKUs x 112 days is ~16 M rows: stream them in partitions and read the date as text, which
    # skips per-row date parsing (ISO text on both SQLite and PostgreSQL)
    stmt = select(SalesHistory.site_id, SalesHistory.sku_id, cast(SalesHistory.date, String), SalesHistory.qty,
                  SalesHistory.stockout).where(SalesHistory.site_id.in_(site_ids), SalesHistory.sku_id.in_(sku_ids),
                                               SalesHistory.date >= start, SalesHistory.date <= end)
    day_of = {(start + timedelta(days=k)).isoformat(): k for k in range(n_days)}
    result = db.execute(stmt.execution_options(yield_per=100_000))
    for batch in result.tuples().partitions():
        for site_id, sku_id, d, qty, stockout in batch:
            i = index.get((site_id, sku_id))
            j = day_of.get(d[:10]) if d else None
            if i is None or j is None:
                continue
            Y[i, j] = np.nan if stockout else qty
            seen[i] = True
    return keys, Y, seen, defaultdict(bool)
