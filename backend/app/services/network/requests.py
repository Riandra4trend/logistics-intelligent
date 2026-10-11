"""Emergency replenishment requests (docs/PROCUREMENT_USE_CASES.md UC-03, with UC-04 sourcing and UC-05 fallback).

    T'  = from the emergency shipment's arrival (ETA) until the next regular delivery
    Q   = μ_T' + z × σ_T' − A_ETA          A_ETA = A − expected sales before the ETA (≥ 0)
    Q   → whole cases, capped by shelf + backroom room (shelf × (1 + backroom factor) − on hand − in transit) and,
          for perishables, by what sells within the shelf life

Lifecycle: requested → pending_approval | approved (auto: value ≤ limit, SKU not allocation-controlled, on time)
→ dispatched (routed with other approved requests of the same source at each cut-off) → delivered; or rejected /
cancelled / unfulfillable (no stock anywhere: substitutes are listed; retried on every monitor run). Only one open
request per merchant × SKU (partial unique index). The DC PIC gets one digest message per monitor run; requests
waiting longer than the escalation time go to the DC manager.
"""
from __future__ import annotations

import logging
import math
from collections import defaultdict
from datetime import datetime, timedelta
from statistics import NormalDist

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import AppError, conflict
from app.core.events import bus
from app.core.i18n import get_locale, t
from app.core.timeutil import iso, to_local, today_local, utcnow
from app.models import (
    InventoryLevel,
    ReplenishmentPlan,
    ReplenishmentRequest,
    Site,
    Sku,
    StockoutRisk,
    StoreAssignment,
    TransferSuggestion,
)
from app.models.network import OPEN_REQUEST_STATUSES
from app.services import geo
from app.services.alerts import open_alert, resolve_alerts
from app.services.network import sourcing
from app.services.network.policy import per_kind
from app.services.network.stockout_risk import normal_risk, window_between

log = logging.getLogger("app.requests")
SOURCE_KINDS = {"store": ("dc", "cross_dock", "central_warehouse"), "dark_store": ("central_warehouse", "dc")}
DELIVERED_AFTER_H = 6          # dispatched requests count as delivered this long after their ETA


# ------------------------------------------------------------------ quantity

def plan_quantity(site: Site, sku: Sku, inv: InventoryLevel | None, available: float, days: list[dict],
                  arrival_at: datetime, now: datetime, eta: datetime, policy: dict) -> dict | None:
    """Order-up-to quantity for an emergency shipment arriving at `eta` (None when not useful; `why_not`
    explains it)."""
    return plan_quantity_why(site, sku, inv, available, days, arrival_at, now, eta, policy)[0]


def plan_quantity_why(site: Site, sku: Sku, inv: InventoryLevel | None, available: float, days: list[dict],
                      arrival_at: datetime, now: datetime, eta: datetime, policy: dict) -> tuple[dict | None, str | None]:
    if eta >= arrival_at:
        return None, "regular_first"   # the regular delivery is on the shelf first
    by_date = {d["date"]: d for d in days}

    def window_sum(start: datetime, end: datetime) -> tuple[float, float, float]:
        w = window_between(site, start, end, policy)
        mu = var = share = 0.0
        for d, f in zip(w.days, w.frac):
            row = by_date.get(d.isoformat())
            if row is None or f <= 0:
                continue
            mu += row["mu_day"] * f
            var += row["sigma_day"] ** 2 * f
            share += f
        return mu, var, share

    mu_pre, _, _ = window_sum(now, eta)
    mu_post, var_post, share_post = window_sum(eta, arrival_at)
    a_eta = max(0.0, available - mu_pre)
    z = NormalDist().inv_cdf(float(policy.get("service_level", 0.95)))
    sigma_post = math.sqrt(var_post)
    raw = mu_post + z * sigma_post - a_eta
    if raw <= 0:
        return None, "no_need"
    pack = max(1, sku.case_pack)
    cases = int(math.ceil(raw / pack - 1e-9))
    capped = None
    if inv is not None and inv.shelf_capacity is not None:
        space = float(inv.shelf_capacity) * (1 + float(policy.get("backroom_factor", 0.5)))
        room = space - float(inv.on_hand or 0) - float(inv.in_transit or 0)
        if cases > int(math.floor(max(0.0, room) / pack)):
            cases, capped = int(math.floor(max(0.0, room) / pack)), "shelf"
    if sku.shelf_life_days and share_post > 0:
        daily = mu_post / share_post
        cap_units = daily * sku.shelf_life_days * float(policy.get("shelf_life_sell_fraction", 0.8)) - a_eta
        if cases > int(math.floor(max(0.0, cap_units) / pack)):
            cases, capped = int(math.floor(max(0.0, cap_units) / pack)), "shelf_life"
    if cases <= 0:
        return None, capped or "no_need"
    qty = cases * pack
    p_before, _ = normal_risk([a_eta], [mu_post], [max(sigma_post, 1e-6)])
    p_after, _ = normal_risk([a_eta + qty], [mu_post], [max(sigma_post, 1e-6)])
    return {"qty": qty, "cases": cases, "case_pack": pack, "raw_qty": round(raw, 1), "available": round(available, 1),
            "available_at_eta": round(a_eta, 1), "mu_pre": round(mu_pre, 1), "mu_t": round(mu_post, 1),
            "sigma_t": round(sigma_post, 1), "z": round(z, 3), "capped": capped,
            "p_window": round(float(p_before[0]), 4), "p_after": round(float(p_after[0]), 4)}, None


# ------------------------------------------------------------------ sourcing (level 1 with arrival limits)

def _ready_at(sources: dict[str, Site], now: datetime, policy: dict) -> dict[str, datetime]:
    """Earliest departure per source: next batching cut-off on the local clock + loading time."""
    cut = max(15, int(policy.get("batch_cutoff_minutes", 120)))
    load = timedelta(minutes=int(policy.get("loading_minutes", 45)))
    out = {}
    for sid, s in sources.items():
        local = to_local(now, s.timezone)
        mins = local.hour * 60 + local.minute
        nxt = (mins // cut + 1) * cut
        out[sid] = now + timedelta(minutes=nxt - mins) + load
    return out


def _supply(db: Session, sources: dict[str, Site], skus: dict[str, Sku]) -> dict[tuple[str, str], int]:
    """ATP in cases (on hand − reserved); critical requests may use the DC safety stock."""
    out = {}
    for i in db.scalars(select(InventoryLevel).where(InventoryLevel.site_id.in_(list(sources)),
                                                     InventoryLevel.sku_id.in_(list(skus)))):
        out[(i.site_id, i.sku_id)] = int(max(0.0, i.on_hand - (i.reserved or 0)) // max(1, skus[i.sku_id].case_pack))
    return out


def _home(db: Session, site: Site, sku: Sku, sources: dict[str, Site]) -> str | None:
    if site.kind == "store":
        a = db.scalar(select(StoreAssignment.dc_id).where(StoreAssignment.store_id == site.id,
                                                          StoreAssignment.temp_zone == sku.temp_zone))
        if a:
            return a
    cands = [s for s in sources.values() if sku.temp_zone in (s.temperature_zones or ["dry"])]
    return min(cands, key=lambda s: geo.haversine_m(site.lat, site.lng, s.lat, s.lng)).id if cands else None


def source_entries(db: Session, entries: list[dict], policy: dict, now: datetime) -> list[dict]:
    """entries: {site, sku, cases, needed_by, penalty}. Returns per entry {source_id, cases, eta, late, reason}
    (source_id None when no warehouse has stock)."""
    if not entries:
        return []
    kinds = {e["site"].kind for e in entries}
    src_kinds = tuple({k for kind in kinds for k in SOURCE_KINDS.get(kind, ())})
    sources = {s.id: s for s in db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(src_kinds)))}
    skus = {e["sku"].id: e["sku"] for e in entries}
    supply = _supply(db, sources, skus)
    ready = _ready_at(sources, now, policy)
    dests = list({e["site"].id: e["site"] for e in entries}.values())
    cost = sourcing.CostModel.build(list(sources.values()), dests, policy, depart_at=now) if sources else None
    demands = []
    for k, e in enumerate(entries):
        allowed = SOURCE_KINDS.get(e["site"].kind, ())
        e["_sources"] = {sid: s for sid, s in sources.items() if s.kind in allowed}
        demands.append(sourcing.Demand(str(k), e["site"], e["sku"], e["cases"], e["penalty"],
                                       _home(db, e["site"], e["sku"], e["_sources"]), e.get("needed_by")))
    out = [{"source_id": None, "cases": 0, "eta": None, "late": False, "reason": {"code": "unmet"}} for _ in entries]
    if cost is None:
        return out
    by_kind = defaultdict(list)
    for d, e in zip(demands, entries):
        by_kind[e["site"].kind].append(d)
    for kind, ds in by_kind.items():
        srcs = {sid: s for sid, s in sources.items() if s.kind in SOURCE_KINDS.get(kind, ())}
        allocs = sourcing.min_cost(ds, srcs, supply, cost, ready)
        sourcing.explain(allocs, ds, srcs, supply, cost, ready)
        best: dict[str, sourcing.Alloc] = {}
        for a in allocs:
            if a.source_id and (a.key not in best or a.cases > best[a.key].cases):
                best[a.key] = a
        for d in ds:
            k = int(d.key)
            a = best.get(d.key)
            if a is not None:   # one source per request: the one carrying most of it
                eta = ready[a.source_id] + timedelta(minutes=cost.travel_minutes(a.source_id, d.dest.id))
                out[k] = {"source_id": a.source_id, "cases": a.cases, "eta": eta, "late": False, "reason": a.reason}
                supply[(a.source_id, d.sku.id)] = max(0, supply.get((a.source_id, d.sku.id), 0) - a.cases)
                continue
            # nobody can arrive in time: earliest arrival among sources with stock (late)
            late = [(ready[sid] + timedelta(minutes=cost.travel_minutes(sid, d.dest.id)), sid)
                    for sid, s in srcs.items() if supply.get((sid, d.sku.id), 0) > 0
                    and d.sku.temp_zone in (s.temperature_zones or ["dry"])]
            if late:
                eta, sid = min(late)
                cases = min(d.cases, supply[(sid, d.sku.id)])
                supply[(sid, d.sku.id)] -= cases
                out[k] = {"source_id": sid, "cases": cases, "eta": eta, "late": True,
                          "reason": {"code": "late", "km": round(cost.km_between(sid, d.dest.id), 1)}}
    return out


# ------------------------------------------------------------------ creation

def _penalty(sku: Sku) -> int:
    return max(10_000, (sku.price - sku.unit_cost) * sku.case_pack)


def _needed_by(breakdown: dict, arrival_at: datetime | None, now: datetime, policy: dict) -> datetime:
    buffer = timedelta(hours=float(policy.get("needed_by_buffer_hours", 4)))
    at = breakdown.get("stockout_at")
    target = datetime.fromisoformat(at.replace("Z", "+00:00")) if at else (arrival_at or now + timedelta(days=1))
    return max(now + timedelta(hours=1), target - buffer)


def create_for_risks(db: Session, risks: list[StockoutRisk], windows: dict, policy: dict,
                     now: datetime) -> list[ReplenishmentRequest]:
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({r.site_id for r in risks})))}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({r.sku_id for r in risks})))}
    invs = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_(list(sites)), InventoryLevel.sku_id.in_(list(skus))))}
    items = []
    for r in risks:
        site, sku = sites[r.site_id], skus[r.sku_id]
        eta = now + timedelta(hours=per_kind(policy, "emergency_lead_hours", site.kind, 12))
        arrival = windows[site.id].arrival_at
        q, why = plan_quantity_why(site, sku, invs.get((site.id, sku.id)), r.available, r.breakdown.get("days", []),
                                   arrival, now, eta, policy)
        if q is None:   # shown on the risk: why no emergency shipment
            r.breakdown = {**(r.breakdown or {}), "no_request_reason": why}
            continue
        q.update({"p_stockout": r.p_stockout, "on_hand": r.on_hand, "inbound": r.inbound,
                  "stockout_at": r.breakdown.get("stockout_at"), "next_delivery_at": iso(arrival),
                  "explanation_id": r.breakdown.get("explanation_id"), "explanation_en": r.breakdown.get("explanation_en"),
                  "days": r.breakdown.get("days", [])})
        items.append({"site": site, "sku": sku, "inv": invs.get((site.id, sku.id)), "risk": r, "q": q,
                      "needed_by": _needed_by(r.breakdown, arrival, now, policy)})
    created = create_requests(db, items, policy, now, urgency="critical", created_by="system")
    for it, req in created:
        it["risk"].request_id = req.id
    return [req for _, req in created]


def create_requests(db: Session, items: list[dict], policy: dict, now: datetime, urgency: str,
                    created_by: str) -> list[tuple[dict, ReplenishmentRequest]]:
    """items: {site, sku, inv, q (plan_quantity dict), needed_by, risk?}. Sources them as one batch."""
    pairs = {(it["site"].id, it["sku"].id) for it in items}
    if not pairs:
        return []
    taken = {(r.site_id, r.sku_id) for r in db.scalars(select(ReplenishmentRequest).where(
        ReplenishmentRequest.status.in_(OPEN_REQUEST_STATUSES),
        ReplenishmentRequest.site_id.in_({p[0] for p in pairs})))}
    items = [it for it in items if (it["site"].id, it["sku"].id) not in taken]
    entries = [{"site": it["site"], "sku": it["sku"], "cases": it["q"]["cases"], "needed_by": it["needed_by"],
                "penalty": _penalty(it["sku"])} for it in items]
    decisions = source_entries(db, entries, policy, now)
    out = []
    for it, dec in zip(items, decisions):
        site, sku, q = it["site"], it["sku"], dict(it["q"])
        req = ReplenishmentRequest(site_id=site.id, sku_id=sku.id, urgency=urgency, created_by=created_by,
                                   needed_by=it["needed_by"], case_pack=q["case_pack"], risk_id=it.get("risk").id
                                   if it.get("risk") is not None else None)
        if dec["source_id"]:
            cases = min(q["cases"], dec["cases"])
            q["partial"] = cases < q["cases"]
            req.source_site_id, req.cases, req.eta, req.late = dec["source_id"], cases, dec["eta"], dec["late"]
            req.status = "pending_approval"
        else:
            req.cases, req.status = q["cases"], "unfulfillable"
        req.qty = req.cases * q["case_pack"]
        req.value = req.qty * int(sku.unit_cost or 0)
        req.sourcing = {"reason": dec.get("reason") or {}, "late": dec.get("late", False)}
        if req.status == "unfulfillable" or dec.get("late"):
            assessment = {"available": q.get("available_at_eta", q.get("available", 0.0)), "mu_t": q["mu_t"],
                          "sigma_t": q["sigma_t"]}
            from app.services.network.planning import find_transfer
            tr = find_transfer(db, site, sku, q["qty"], assessment, it["needed_by"], policy, now)
            if tr is not None:
                req.source_site_id, req.transfer_id, req.late = tr.from_site_id, tr.id, False
                req.cases = tr.qty // max(1, q["case_pack"])
                req.qty, req.status = tr.qty, "pending_approval"
                req.value = req.qty * int(sku.unit_cost or 0)
                req.eta = now + timedelta(minutes=int((tr.details or {}).get("minutes", 30)) + 60)
                req.sourcing = {"reason": {"code": "transfer", "km": (tr.details or {}).get("km")}, "late": False}
        if req.status == "unfulfillable":
            q["substitutes"] = _substitutes(db, site, sku)
        req.breakdown = q
        try:
            with db.begin_nested():
                db.add(req)
                db.flush()
        except IntegrityError:
            continue   # another process opened a request for this merchant × SKU meanwhile
        if req.transfer_id:
            tr = db.get(TransferSuggestion, req.transfer_id)
            if tr is not None:
                tr.request_id = req.id
        req.message = request_message(db, req, get_locale())
        if _auto_ok(req, sku, policy):
            approve(db, req, "system", auto=True, commit=False)
        out.append((it, req))
    if out:
        _notify_sources(db, [r for _, r in out], now)
        bus.publish("replenishment_request.created", None, {"ids": [r.id for _, r in out], "count": len(out)})
    return out


def _auto_ok(req: ReplenishmentRequest, sku: Sku, policy: dict) -> bool:
    return (req.status == "pending_approval" and req.source_site_id is not None and req.transfer_id is None
            and not req.late and not sku.allocation_controlled
            and req.value <= int(policy.get("auto_approve_max_value", 0)))


def _substitutes(db: Session, site: Site, sku: Sku) -> list[dict]:
    if not sku.substitutes:
        return []
    subs = {s.code: s for s in db.scalars(select(Sku).where(Sku.code.in_(sku.substitutes)))}
    out = []
    for code in sku.substitutes:
        s = subs.get(code)
        if s is None:
            continue
        inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == site.id, InventoryLevel.sku_id == s.id))
        out.append({"sku_id": s.id, "sku_code": s.code, "sku_name": s.name,
                    "available": max(0.0, float(inv.on_hand - (inv.reserved or 0))) if inv else 0.0})
    return out


def create_manual(db: Session, site: Site, sku: Sku, qty: int | None, needed_by: datetime | None, note: str | None,
                  user: str, policy: dict) -> ReplenishmentRequest:
    from app.services.network.stockout_risk import assess_series
    if site.kind not in SOURCE_KINDS:
        raise AppError(422, "validation_error", "requests go to stores and dark stores",
                       {"fields": [{"loc": ["site_id"], "msg": "site must be a store or dark store"}]})
    open_req = db.scalar(select(ReplenishmentRequest.id).where(ReplenishmentRequest.site_id == site.id,
                                                               ReplenishmentRequest.sku_id == sku.id,
                                                               ReplenishmentRequest.status.in_(OPEN_REQUEST_STATUSES)))
    if open_req:
        raise conflict("conflict", "an open request for this site and SKU already exists")
    now = utcnow()
    a = assess_series(db, site, sku, now, policy)
    eta = now + timedelta(hours=per_kind(policy, "emergency_lead_hours", site.kind, 12))
    q = plan_quantity(site, sku, a["inv"], a["available"], a["breakdown"]["days"], a["window"].arrival_at, now,
                      eta, policy) if eta < a["window"].arrival_at else None
    pack = max(1, sku.case_pack)
    if qty:
        cases = int(math.ceil(qty / pack))
        base = q or {"available": round(a["available"], 1), "available_at_eta": round(a["available"], 1),
                     "mu_t": round(a["mu_t"], 1), "sigma_t": round(a["sigma_t"], 1), "mu_pre": 0.0}
        q = {**base, "qty": cases * pack, "cases": cases, "case_pack": pack, "raw_qty": float(qty), "manual_qty": True}
    if q is None:
        raise AppError(422, "validation_error", "no shipment needed before the next regular delivery; give a quantity",
                       {"fields": [{"loc": ["qty"], "msg": "quantity required"}]})
    q.update({"p_stockout": round(a["p"], 4), "on_hand": a["on_hand"], "inbound": a["inbound"],
              "stockout_at": a["breakdown"].get("stockout_at"), "next_delivery_at": iso(a["window"].arrival_at),
              "explanation_id": a["breakdown"].get("explanation_id"), "explanation_en": a["breakdown"].get("explanation_en"),
              "days": a["breakdown"]["days"], "note": note})
    item = {"site": site, "sku": sku, "inv": a["inv"], "q": q,
            "needed_by": needed_by or _needed_by(a["breakdown"], a["window"].arrival_at, now, policy)}
    created = create_requests(db, [item], policy, now, urgency="manual", created_by=user)
    if not created:
        raise conflict("conflict", "an open request for this site and SKU already exists")
    db.commit()
    return created[0][1]


def retry_unfulfillable(db: Session, policy: dict, now: datetime, site_ids: list[str] | None = None) -> int:
    q = select(ReplenishmentRequest).where(ReplenishmentRequest.status == "unfulfillable",
                                           ReplenishmentRequest.updated_at <= now - timedelta(minutes=10))
    if site_ids:
        q = q.where(ReplenishmentRequest.site_id.in_(site_ids))
    reqs = list(db.scalars(q))
    if not reqs:
        return 0
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({r.site_id for r in reqs})))}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({r.sku_id for r in reqs})))}
    entries = [{"site": sites[r.site_id], "sku": skus[r.sku_id], "cases": r.cases, "needed_by": r.needed_by,
                "penalty": _penalty(skus[r.sku_id])} for r in reqs]
    n = 0
    for r, dec in zip(reqs, source_entries(db, entries, policy, now)):
        r.updated_at = now
        if not dec["source_id"]:
            continue
        r.source_site_id, r.eta, r.late = dec["source_id"], dec["eta"], dec["late"]
        r.cases = min(r.cases, dec["cases"])
        r.qty, r.status = r.cases * r.case_pack, "pending_approval"
        r.value = r.qty * int(skus[r.sku_id].unit_cost or 0)
        r.sourcing = {"reason": dec["reason"], "late": dec["late"]}
        r.message = request_message(db, r, get_locale())
        if _auto_ok(r, skus[r.sku_id], policy):
            approve(db, r, "system", auto=True, commit=False)
        n += 1
    if n:
        _notify_sources(db, [r for r in reqs if r.status != "unfulfillable"], now)
    return n


# ------------------------------------------------------------------ texts and notifications

def request_message(db: Session, req: ReplenishmentRequest, locale: str = "id") -> str:
    from app.services.network.text import fmt_day, fmt_num, fmt_pct, fmt_when
    site, sku = db.get(Site, req.site_id), db.get(Sku, req.sku_id)
    src = db.get(Site, req.source_site_id) if req.source_site_id else None
    b = req.breakdown or {}
    tz = site.timezone if site else "Asia/Jakarta"
    weights = b.get("explanation_en" if locale == "en" else "explanation_id") or ""
    weights = f" {weights}." if weights else ""
    stock = fmt_num(b.get("on_hand", 0), locale)
    p = fmt_pct(float(b.get("p_stockout") or 0), locale)
    who = f"{site.code} {site.name}" if site else req.site_id
    item = sku.name if sku else req.sku_id
    if float(b.get("on_hand") or 0) <= 0:
        head = t("req.msg.head_out", locale, site=who, sku=item,
                 demand=fmt_num(float(b.get("mu_pre", 0)) + float(b.get("mu_t", 0)), locale))
    elif b.get("stockout_at"):
        when = fmt_day(to_local(datetime.fromisoformat(b["stockout_at"].replace("Z", "+00:00")), tz).date(), locale)
        head = t("req.msg.head", locale, site=who, sku=item, stock=stock, when=when, p=p)
    else:
        head = t("req.msg.head_risk", locale, site=who, sku=item, stock=stock, p=p)
    needed = fmt_when(req.needed_by, tz, locale) if req.needed_by else "-"
    if req.status == "unfulfillable" or src is None:
        subs = ", ".join(s["sku_code"] for s in b.get("substitutes", []) if s.get("available", 0) > 0) or "-"
        tail = t("req.msg.unfulfillable", locale, cases=req.cases, subs=subs)
    elif req.transfer_id:
        tail = t("req.msg.transfer", locale, cases=req.cases, source=f"{src.code} {src.name}", needed_by=needed)
    else:
        tail = t("req.msg.ship", locale, cases=req.cases, source=f"{src.code} {src.name}", needed_by=needed)
    return f"{head}{weights} {tail}"


def _notify_sources(db: Session, reqs: list[ReplenishmentRequest], now: datetime) -> None:
    """One digest per source (DC PIC) and an alert with the number of requests waiting for approval."""
    from app.services.network.notify import notify_site
    by_src = defaultdict(list)
    for r in reqs:
        if r.source_site_id:
            by_src[r.source_site_id].append(r)
    for sid, rs in by_src.items():
        src = db.get(Site, sid)
        if src is None:
            continue
        _refresh_source_alert(db, src)
        lines = "\n".join(f"- {r.message or request_message(db, r, 'id')}" for r in rs[:5])
        pending = sum(1 for r in rs if r.status == "pending_approval")
        link = f"{settings.public_base_url.rstrip('/')}/network/requests?source={sid}"
        notify_site(db, src, ("pic",), "replenishment_request",
                    t("req.digest.subject", "id", n=len(rs), site=src.code),
                    t("req.digest.body", "id", n=len(rs), pending=pending, lines=lines, link=link),
                    "site", sid)


def _refresh_source_alert(db: Session, src: Site) -> None:
    db.flush()
    pending = list(db.scalars(select(ReplenishmentRequest).where(ReplenishmentRequest.source_site_id == src.id,
                                                                 ReplenishmentRequest.status == "pending_approval")))
    if pending:
        open_alert(db, None, "replen_request", "site", src.id, t("alert.replen_request", site=src.code, n=len(pending)),
                   severity="critical" if any(r.escalated_at for r in pending) else "warning",
                   data={"site_code": src.code, "pending": len(pending)}, site_id=src.id)
    else:
        resolve_alerts(db, "replen_request", src.id)


# ------------------------------------------------------------------ decisions

def _inv(db: Session, site_id: str, sku_id: str, create: bool = False) -> InventoryLevel | None:
    inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == site_id, InventoryLevel.sku_id == sku_id))
    if inv is None and create:
        inv = InventoryLevel(site_id=site_id, sku_id=sku_id, on_hand=0, in_transit=0, reserved=0, snapshot_at=utcnow(),
                             source="manual")
        db.add(inv)
    return inv


def approve(db: Session, req: ReplenishmentRequest, user: str, auto: bool = False,
            commit: bool = True) -> ReplenishmentRequest:
    """Reserves the source stock and books the quantity as in transit at the merchant; transfer-backed requests
    approve their transfer (stock moves from the donor right away)."""
    if req.status not in ("requested", "pending_approval"):
        raise conflict("conflict", f"request is {req.status}")
    if req.source_site_id is None:
        raise conflict("conflict", "request has no source")
    now = utcnow()
    if req.transfer_id:
        from app.services.network.planning import apply_transfer_decision
        tr = db.get(TransferSuggestion, req.transfer_id)
        if tr is not None and tr.status == "suggested":
            apply_transfer_decision(db, tr, True, user)
        req.status, req.dispatched_at = "dispatched", now
    else:
        src = _inv(db, req.source_site_id, req.sku_id)
        if src is not None:
            src.reserved = (src.reserved or 0) + req.qty
        dst = _inv(db, req.site_id, req.sku_id, create=True)
        dst.in_transit = (dst.in_transit or 0) + req.qty
        req.status = "approved"
    req.decided_at, req.decided_by, req.auto_approved = now, user, auto
    req.acknowledged_at = req.acknowledged_at or now
    req.acknowledged_by = req.acknowledged_by or user
    src_site = db.get(Site, req.source_site_id)
    if src_site is not None and src_site.kind not in ("store", "dark_store"):
        _refresh_source_alert(db, src_site)
    if commit:
        db.commit()
    bus.publish("replenishment_request.updated", None, {"id": req.id, "status": req.status})
    return req


def reject(db: Session, req: ReplenishmentRequest, user: str, reason: str) -> ReplenishmentRequest:
    if req.status not in ("requested", "pending_approval", "unfulfillable"):
        raise conflict("conflict", f"request is {req.status}")
    if req.transfer_id:
        tr = db.get(TransferSuggestion, req.transfer_id)
        if tr is not None and tr.status == "suggested":
            tr.status, tr.decided_by = "rejected", user
    now = utcnow()
    req.status, req.reason, req.decided_at, req.decided_by = "rejected", reason, now, user
    req.acknowledged_at = req.acknowledged_at or now
    req.acknowledged_by = req.acknowledged_by or user
    if req.source_site_id:
        src = db.get(Site, req.source_site_id)
        if src is not None and src.kind not in ("store", "dark_store"):
            _refresh_source_alert(db, src)
    db.commit()
    bus.publish("replenishment_request.updated", None, {"id": req.id, "status": req.status})
    return req


def acknowledge(db: Session, req: ReplenishmentRequest, user: str) -> ReplenishmentRequest:
    if req.acknowledged_at is None:
        req.acknowledged_at, req.acknowledged_by = utcnow(), user
        db.commit()
    return req


def cancel(db: Session, req: ReplenishmentRequest, user: str, reason: str | None) -> ReplenishmentRequest:
    if req.status not in ("requested", "pending_approval", "approved", "unfulfillable"):
        raise conflict("conflict", f"request is {req.status}")
    if req.status == "approved":
        _release(db, req)
    req.status, req.reason, req.decided_by, req.decided_at = "cancelled", reason, user, utcnow()
    db.commit()
    bus.publish("replenishment_request.updated", None, {"id": req.id, "status": req.status})
    return req


def _release(db: Session, req: ReplenishmentRequest) -> None:
    src = _inv(db, req.source_site_id, req.sku_id) if req.source_site_id else None
    if src is not None:
        src.reserved = max(0.0, (src.reserved or 0) - req.qty)
    dst = _inv(db, req.site_id, req.sku_id)
    if dst is not None:
        dst.in_transit = max(0.0, (dst.in_transit or 0) - req.qty)


def mark_delivered(db: Session, req: ReplenishmentRequest, user: str, commit: bool = True) -> ReplenishmentRequest:
    if req.status not in ("dispatched", "approved"):
        raise conflict("conflict", f"request is {req.status}")
    if req.status == "approved":   # delivered without a routed trip (e.g. picked up by the store)
        src = _inv(db, req.source_site_id, req.sku_id) if req.source_site_id else None
        if src is not None:
            src.reserved = max(0.0, (src.reserved or 0) - req.qty)
            src.on_hand = max(0.0, (src.on_hand or 0) - req.qty)
    dst = _inv(db, req.site_id, req.sku_id, create=True)
    dst.in_transit = max(0.0, (dst.in_transit or 0) - req.qty)   # booked at approval (request or its transfer)
    dst.on_hand = (dst.on_hand or 0) + req.qty
    req.status, req.delivered_at = "delivered", utcnow()
    if commit:
        db.commit()
    bus.publish("replenishment_request.updated", None, {"id": req.id, "status": req.status})
    return req


# ------------------------------------------------------------------ periodic: batching, escalation, delivery

def dispatch_due(db: Session, now: datetime, policy: dict, source_id: str | None = None, force: bool = False,
                 user: str = "system") -> list[ReplenishmentPlan]:
    """Routes approved requests per source together (one plan per source) when the cut-off has passed, a request is
    about to be late, or on demand."""
    from app.services import jobs
    q = select(ReplenishmentRequest).where(ReplenishmentRequest.status == "approved",
                                           ReplenishmentRequest.plan_id.is_(None),
                                           ReplenishmentRequest.transfer_id.is_(None),
                                           ReplenishmentRequest.source_site_id.is_not(None))
    if source_id:
        q = q.where(ReplenishmentRequest.source_site_id == source_id)
    by_src = defaultdict(list)
    for r in db.scalars(q):
        by_src[r.source_site_id].append(r)
    cut = timedelta(minutes=int(policy.get("batch_cutoff_minutes", 120)))
    load = timedelta(minutes=int(policy.get("loading_minutes", 45)))
    plans = []
    for sid, rs in by_src.items():
        src = db.get(Site, sid)
        if src is None:
            continue
        oldest = min((r.decided_at or r.created_at) for r in rs)
        urgent = any(r.needed_by and r.needed_by - now <= cut + load + timedelta(hours=2) for r in rs)
        if not (force or urgent or now - oldest >= cut):
            continue
        depart = now + load
        plan = ReplenishmentPlan(kind="emergency", plan_date=today_local(src.timezone),
                                 delivery_date=to_local(depart, src.timezone).date(), status="queued",
                                 source_site_ids=[sid], destination_site_ids=sorted({r.site_id for r in rs}),
                                 params={"request_ids": [r.id for r in rs], "include_routing": True, "time_limit_s": 10,
                                         "earliest_departure": iso(depart), "ignore_receiving_windows": True,
                                         "trips_per_vehicle": 2, "cover_days": 1.0, "service_level":
                                         float(policy.get("service_level", 0.95))})
        db.add(plan)
        db.flush()
        for r in rs:
            r.plan_id = plan.id
        plan.job_id = jobs.enqueue(db, "replenishment", {"plan_id": plan.id}, user).id
        db.commit()
        plans.append(plan)
    return plans


def emergency_lines(db: Session, plan: ReplenishmentPlan) -> tuple[list[dict], dict[str, Site], dict[str, Site], list]:
    ids = (plan.params or {}).get("request_ids") or []
    reqs = [r for r in db.scalars(select(ReplenishmentRequest).where(ReplenishmentRequest.id.in_(ids)))
            if r.status == "approved"]
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({r.sku_id for r in reqs})))}
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_(
        {r.site_id for r in reqs} | {r.source_site_id for r in reqs})))}
    lines = []
    for r in reqs:
        b = r.breakdown or {}
        lines.append({"destination_id": r.site_id, "sku_id": r.sku_id, "temp_zone": skus[r.sku_id].temp_zone,
                      "forecast": float(b.get("mu_t", 0.0)), "safety_stock": round(float(b.get("z", 0)) *
                                                                                    float(b.get("sigma_t", 0)), 2),
                      "on_hand": float(b.get("on_hand", 0.0)), "in_transit": 0.0, "raw_qty": float(b.get("raw_qty", 0)),
                      "cases": r.cases, "qty": r.qty, "case_pack": r.case_pack, "capped_by_shelf": b.get("capped") == "shelf",
                      "note": f"emergency request {r.id[:8]}", "source_id": r.source_site_id, "request_id": r.id})
    sources = {sid: s for sid, s in sites.items() if s.kind not in ("store", "dark_store")}
    dests = {sid: s for sid, s in sites.items() if s.kind in ("store", "dark_store")}
    return lines, sources, dests, []


def finalize_emergency(db: Session, plan: ReplenishmentPlan, trips: list[dict], lines: list[dict]) -> None:
    """Requests on a planned trip are dispatched (source stock leaves, ETA from the trip); the rest wait for the
    next cut-off."""
    arrival: dict[str, datetime] = {}
    for tr in trips:
        for stop in tr["stops"]:
            at = stop["arrival_at"]
            at = datetime.fromisoformat(at.replace("Z", "+00:00")) if isinstance(at, str) else at
            arrival[stop["site_id"]] = min(at, arrival.get(stop["site_id"], at))
    now = utcnow()
    for ln in lines:
        r = db.get(ReplenishmentRequest, ln["request_id"])
        if r is None or r.status != "approved":
            continue
        if r.site_id in arrival:
            r.status, r.dispatched_at, r.eta = "dispatched", now, arrival[r.site_id]
            src = _inv(db, r.source_site_id, r.sku_id)
            if src is not None:
                src.reserved = max(0.0, (src.reserved or 0) - r.qty)
                src.on_hand = max(0.0, (src.on_hand or 0) - r.qty)
        else:
            r.plan_id = None   # no truck could take it: retried at the next cut-off
    plan.status, plan.approved_at, plan.approved_by = "approved", now, "system"


def escalate_overdue(db: Session, now: datetime, policy: dict) -> int:
    from app.services.network.notify import notify_site
    limit = now - timedelta(minutes=int(policy.get("ack_escalation_minutes", 60)))
    reqs = list(db.scalars(select(ReplenishmentRequest).where(
        ReplenishmentRequest.status == "pending_approval", ReplenishmentRequest.acknowledged_at.is_(None),
        ReplenishmentRequest.escalated_at.is_(None), ReplenishmentRequest.created_at <= limit)))
    by_src = defaultdict(list)
    for r in reqs:
        r.escalated_at = now
        by_src[r.source_site_id or r.site_id].append(r)
    for sid, rs in by_src.items():
        site = db.get(Site, sid)
        if site is None:
            continue
        minutes = int((now - min(r.created_at for r in rs)).total_seconds() // 60)
        open_alert(db, None, "replen_escalated", "site", sid, t("alert.replen_escalated", site=site.code, n=len(rs),
                                                                   minutes=minutes),
                   severity="critical", data={"site_code": site.code, "requests": [r.id for r in rs]}, site_id=sid)
        notify_site(db, site, ("manager",), "replenishment_escalation",
                    t("req.escalation.subject", "id", site=site.code, n=len(rs)),
                    t("req.escalation.body", "id", site=site.code, n=len(rs), minutes=minutes,
                      lines="\n".join(f"- {r.message}" for r in rs[:5])), "site", sid)
        if site.kind not in ("store", "dark_store"):
            _refresh_source_alert(db, site)
    if reqs:
        db.commit()
    return len(reqs)


def deliver_overdue(db: Session, now: datetime) -> int:
    n = 0
    for r in db.scalars(select(ReplenishmentRequest).where(ReplenishmentRequest.status == "dispatched",
                                                           ReplenishmentRequest.eta.is_not(None))):
        if r.eta + timedelta(hours=DELIVERED_AFTER_H) <= now:
            mark_delivered(db, r, "system", commit=False)
            n += 1
    if n:
        db.commit()
    return n
