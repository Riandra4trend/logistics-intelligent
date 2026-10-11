"""Procurement KPIs (docs/PROCUREMENT_USE_CASES.md §6).

* stock-out days            site × SKU × day with `stockout = true` in the sales feed
* alert recall              share of stock-out days preceded by a CRITICAL risk at least the emergency lead time
                            earlier (target ≥ 80 %)
* alert precision           share of delivered emergency requests whose merchant sold more than it had at the
                            shipment's arrival before the next regular delivery (the shipment was needed)
* emergency shipments       count and value per week; rejection reasons
* forecast error by window  WAPE and bias of stored forecasts (first 7 days of each run) on event days vs normal days
* DC days of cover          DC stock ÷ daily outbound demand of the stores it serves
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import local_midnight_utc, utcnow
from app.models import (
    Forecast,
    ForecastPoint,
    InventoryLevel,
    ReplenishmentRequest,
    SalesHistory,
    Site,
    Sku,
    StockoutRisk,
)
from app.services.network.calendar_id import Calendar
from app.services.network.policy import get_policy, per_kind

TZ = "Asia/Jakarta"


def procurement_kpis(db: Session, d0: date, d1: date) -> dict:
    policy = get_policy(db)
    start, end = local_midnight_utc(d0, TZ), local_midnight_utc(d1 + timedelta(days=1), TZ)
    sites = {s.id: s for s in db.scalars(select(Site))}
    # stock-out days and recall
    so = list(db.execute(select(SalesHistory.site_id, SalesHistory.sku_id, SalesHistory.date).where(
        SalesHistory.stockout.is_(True), SalesHistory.date >= d0, SalesHistory.date <= d1)))
    episodes = defaultdict(list)
    for r in db.scalars(select(StockoutRisk).where(StockoutRisk.first_critical_at.is_not(None),
                                                   StockoutRisk.opened_at <= end)):
        episodes[(r.site_id, r.sku_id)].append(r)
    covered = 0
    for site_id, sku_id, d in so:
        d = d if isinstance(d, date) else date.fromisoformat(str(d)[:10])
        site = sites.get(site_id)
        lead = timedelta(hours=per_kind(policy, "emergency_lead_hours", site.kind if site else "store", 12))
        day_start = local_midnight_utc(d, site.timezone if site else TZ)
        for ep in episodes.get((site_id, sku_id), []):
            closed = ep.resolved_at or utcnow()
            if ep.first_critical_at <= day_start - lead and closed >= day_start - lead:
                covered += 1
                break
    # emergency requests
    reqs = list(db.scalars(select(ReplenishmentRequest).where(ReplenishmentRequest.created_at >= start,
                                                              ReplenishmentRequest.created_at < end)))
    weekly: dict[str, dict] = defaultdict(lambda: {"requests": 0, "dispatched": 0, "value": 0})
    for r in reqs:
        wk = (r.created_at.date() - timedelta(days=r.created_at.weekday())).isoformat()
        weekly[wk]["requests"] += 1
        if r.status in ("dispatched", "delivered"):
            weekly[wk]["dispatched"] += 1
            weekly[wk]["value"] += r.value
    delivered = [r for r in reqs if r.status == "delivered" and r.delivered_at is not None]
    needed = 0
    for r in delivered:
        b = r.breakdown or {}
        nxt = b.get("next_delivery_at")
        if not nxt:
            continue
        until = datetime.fromisoformat(nxt.replace("Z", "+00:00")).date()
        sold = sum(float(q or 0) for (q,) in db.execute(select(SalesHistory.qty).where(
            SalesHistory.site_id == r.site_id, SalesHistory.sku_id == r.sku_id,
            SalesHistory.date >= r.delivered_at.date(), SalesHistory.date < until)))
        if sold > float(b.get("available_at_eta", 0)):
            needed += 1
    rejected = Counter((r.reason or "-")[:60] for r in reqs if r.status == "rejected")
    return {"from": d0.isoformat(), "to": d1.isoformat(),
            "stockout_days": len(so),
            "alert_recall": round(covered / len(so), 4) if so else None,
            "alert_precision": round(needed / len(delivered), 4) if delivered else None,
            "emergency": {"requests": len(reqs), "auto_approved": sum(1 for r in reqs if r.auto_approved),
                          "dispatched": sum(1 for r in reqs if r.status in ("dispatched", "delivered")),
                          "rejected": sum(1 for r in reqs if r.status == "rejected"),
                          "unfulfillable": sum(1 for r in reqs if r.status == "unfulfillable"),
                          "value": sum(r.value for r in reqs if r.status in ("approved", "dispatched", "delivered")),
                          "weekly": [{"week": k, **v} for k, v in sorted(weekly.items())],
                          "rejection_reasons": [{"reason": k, "count": v} for k, v in rejected.most_common(10)]},
            "forecast_error": _forecast_error(db, d0, d1),
            "dc_days_of_cover": _dc_cover(db)}


def _forecast_error(db: Session, d0: date, d1: date) -> dict:
    cal = Calendar(db, d0 - timedelta(days=1), d1 + timedelta(days=8))
    acc = {"event": [0.0, 0.0, 0.0], "normal": [0.0, 0.0, 0.0]}   # abs error, signed error, actual
    for f in db.scalars(select(Forecast).where(Forecast.created_at >= local_midnight_utc(d0, TZ),
                                               Forecast.created_at < local_midnight_utc(d1 + timedelta(days=1), TZ))):
        start = date.fromisoformat((f.params or {}).get("start") or f.created_at.date().isoformat())
        last = min(start + timedelta(days=6), d1)
        if last < start:
            continue
        actual = {(s, k, d if isinstance(d, date) else date.fromisoformat(str(d)[:10])): float(q or 0)
                  for s, k, d, q in db.execute(select(SalesHistory.site_id, SalesHistory.sku_id, SalesHistory.date,
                                                      SalesHistory.qty).where(SalesHistory.date >= start,
                                                                              SalesHistory.date <= last,
                                                                              SalesHistory.stockout.is_(False)))}
        for p in db.scalars(select(ForecastPoint).where(ForecastPoint.forecast_id == f.id,
                                                        ForecastPoint.date >= start, ForecastPoint.date <= last)):
            a = actual.get((p.site_id, p.sku_id, p.date))
            if a is None:
                continue
            bucket = "event" if cal.events(p.date) else "normal"
            acc[bucket][0] += abs(p.qty - a)
            acc[bucket][1] += p.qty - a
            acc[bucket][2] += a
    return {k: {"wape": round(v[0] / v[2], 4) if v[2] else None, "bias": round(v[1] / v[2], 4) if v[2] else None,
                "units": round(v[2])} for k, v in acc.items()}


def _dc_cover(db: Session) -> list[dict]:
    from app.services.network.procurement import dc_outbound_demand
    dcs = list(db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(("dc", "central_warehouse")))))
    skus = list(db.scalars(select(Sku).where(Sku.is_active.is_(True))))
    if not dcs or not skus:
        return []
    demand = dc_outbound_demand(db, dcs, skus, utcnow(), 7)
    stock = defaultdict(float)
    for i in db.scalars(select(InventoryLevel).where(InventoryLevel.site_id.in_([d.id for d in dcs]))):
        stock[i.site_id] += max(0.0, i.on_hand - (i.reserved or 0))
    out = []
    for d in dcs:
        daily = sum(v for (sid, _), v in demand.items() if sid == d.id) / 7
        out.append({"site_id": d.id, "site_code": d.code, "stock_units": round(stock[d.id]),
                    "daily_outbound_units": round(daily, 1),
                    "days_of_cover": round(stock[d.id] / daily, 1) if daily > 0 else None})
    return out
