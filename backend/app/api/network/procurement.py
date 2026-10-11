"""Procurement & stock-out prevention API (docs/PROCUREMENT_USE_CASES.md, docs/API.md §10b)."""
from __future__ import annotations

from datetime import date as Date
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import NETWORK_READ, NETWORK_WRITE, require
from app.core.errors import AppError, conflict, not_found
from app.core.i18n import get_locale, t
from app.core.timeutil import today_local, utcnow
from app.models import (
    Alert,
    CalendarEvent,
    InventoryLevel,
    PrebuildPlan,
    PurchaseOrder,
    ReplenishmentLine,
    ReplenishmentPlan,
    ReplenishmentRequest,
    SeasonalityWeight,
    Site,
    Sku,
    StaffNotification,
    StockoutRisk,
    SupplierSku,
    User,
)
from app.schemas.network import (
    DispatchIn,
    LearnIn,
    OptionalReasonIn,
    PolicyPatch,
    PoPatch,
    PoReceiveIn,
    PoSuggestIn,
    PrebuildIn,
    ReasonIn,
    RequestCreateIn,
    RiskRunIn,
    SourcingIn,
    SupplierSkusIn,
    WeightOverridesIn,
)
from app.services import jobs
from app.services.network import procurement as po_svc
from app.services.network import requests as rq
from app.services.network.policy import get_policy, save_policy
from app.services.network.serializers import (
    plan_out,
    po_out,
    prebuild_out,
    request_out,
    risk_out,
    staff_notification_out,
    supplier_sku_out,
    weight_out,
)
from app.services.serializers import alert_out, job_out

router = APIRouter()
R = Depends(require(*NETWORK_READ))
W = Depends(require(*NETWORK_WRITE))


def _site(db: Session, site_id: str) -> Site:
    s = db.get(Site, site_id)
    if s is None:
        raise not_found("site")
    return s


def _sku(db: Session, sku_id: str) -> Sku:
    s = db.get(Sku, sku_id)
    if s is None:
        raise not_found("sku")
    return s


def _codes(db: Session, ids) -> dict[str, tuple[str, str]]:
    ids = {i for i in ids if i}
    return {s.id: (s.code, s.name) for s in db.scalars(select(Site).where(Site.id.in_(ids)))} if ids else {}


# ------------------------------------------------------------------ policy, alerts, notifications, KPIs

@router.get("/procurement/policy")
def get_procurement_policy(user: User = R, db: Session = Depends(get_db)):
    return get_policy(db)


@router.put("/procurement/policy")
def put_procurement_policy(body: PolicyPatch, user: User = W, db: Session = Depends(get_db)):
    patch = body.model_dump(exclude_unset=True)
    return save_policy(db, patch, user.email)


@router.get("/procurement/kpis")
def procurement_kpis(from_: Date | None = Query(None, alias="from"), to: Date | None = None, user: User = R,
                     db: Session = Depends(get_db)):
    from app.services.network.kpis import procurement_kpis as kpis
    d1 = to or today_local("Asia/Jakarta")
    d0 = from_ or d1 - timedelta(days=27)
    if d0 > d1:
        raise AppError(422, "validation_error", "from must be before to")
    return kpis(db, d0, d1)


@router.get("/alerts")
def network_alerts(status: str | None = "open", type: str | None = None, site_id: str | None = None,
                   page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=500), user: User = R,
                   db: Session = Depends(get_db)):
    """Alerts about sites (stock-out risk, stale stock data, emergency requests); depot alerts stay in /alerts."""
    stmt = select(Alert).where(Alert.site_id.is_not(None))
    if status:
        stmt = stmt.where(Alert.status.in_(status.split(",")))
    if type:
        stmt = stmt.where(Alert.type.in_(type.split(",")))
    if site_id:
        stmt = stmt.where(Alert.site_id == site_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(db.scalars(stmt.order_by(Alert.updated_at.desc()).offset((page - 1) * page_size).limit(page_size)))
    return {"items": [alert_out(a) for a in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/notifications")
def staff_notifications(site_id: str | None = None, ref_id: str | None = None, limit: int = Query(100, ge=1, le=500),
                        user: User = R, db: Session = Depends(get_db)):
    stmt = select(StaffNotification)
    if site_id:
        stmt = stmt.where(StaffNotification.site_id == site_id)
    if ref_id:
        stmt = stmt.where(StaffNotification.ref_id == ref_id)
    return [staff_notification_out(n) for n in db.scalars(stmt.order_by(StaffNotification.created_at.desc()).limit(limit))]


# ------------------------------------------------------------------ seasonality & calendar (UC-01)

@router.get("/seasonality")
def seasonality(category: str = "*", region: str = "*", factor: str | None = None, user: User = R,
                db: Session = Depends(get_db)):
    """Effective weights for a scope (most specific row, else parent scope, else built-in default) plus the rows
    stored at exactly that scope."""
    from app.services.network.calendar_id import EVENTS
    from app.services.network.seasonality import WEEKDAYS, WeightBook
    book = WeightBook.load(db)
    rows = {(w.factor, w.key): w for w in db.scalars(select(SeasonalityWeight).where(
        SeasonalityWeight.category == category, SeasonalityWeight.region == region))}
    keys = ([("dow", k) for k in WEEKDAYS] + [("month", str(m)) for m in range(1, 13)] + [("payday", "payday")]
            + [("event", f"{ev}:{k}") for ev, spec in EVENTS.items() for k in spec.offsets()]
            + sorted(k for k in rows if k[0] == "event" and k not in
                     {("event", f"{ev}:{o}") for ev, spec in EVENTS.items() for o in spec.offsets()}))
    out = []
    c, r = (None if category == "*" else category), (None if region == "*" else region)
    for f, k in keys:
        if factor and f != factor:
            continue
        w, src = book.get(c or "*", r or "*", f, k)
        row = rows.get((f, k))
        out.append({"factor": f, "key": k, "weight": round(w, 4), "source": src,
                    "row": weight_out(row) if row is not None else None})
    return {"category": category, "region": region, "items": out}


@router.get("/seasonality/scopes")
def seasonality_scopes(user: User = R, db: Session = Depends(get_db)):
    cats = sorted({c for (c,) in db.execute(select(Sku.category).distinct()) if c})
    regions = sorted({r for (r,) in db.execute(select(Site.region).where(Site.kind.in_(("store", "dark_store")))
                                                .distinct()) if r})
    last = db.scalar(select(func.max(SeasonalityWeight.updated_at)))
    learned = db.scalar(select(func.count()).select_from(SeasonalityWeight).where(SeasonalityWeight.n_obs > 0)) or 0
    return {"categories": cats, "regions": regions, "last_learned_at": last.isoformat().replace("+00:00", "Z")
            if last else None, "learned_rows": learned}


@router.put("/seasonality")
def put_seasonality(body: WeightOverridesIn, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.seasonality import save_overrides
    rows = save_overrides(db, [i.model_dump() for i in body.items], user.email)
    return [weight_out(w) for w in rows]


@router.post("/seasonality/learn")
def learn_seasonality(body: LearnIn, user: User = W, db: Session = Depends(get_db)):
    return job_out(jobs.enqueue(db, "seasonality_learn", {"years": body.years, "user": user.email}, user.email))


@router.get("/seasonality/breakdown")
def seasonality_breakdown(site_id: str, sku_id: str, from_: Date | None = Query(None, alias="from"),
                          to: Date | None = None, user: User = R, db: Session = Depends(get_db)):
    from app.services.network.seasonality import series_breakdown
    site, sku = _site(db, site_id), _sku(db, sku_id)
    d0 = from_ or today_local(site.timezone)
    d1 = to or d0 + timedelta(days=13)
    if d1 < d0 or (d1 - d0).days > 92:
        raise AppError(422, "validation_error", "from..to must span 1–93 days")
    dates = [d0 + timedelta(days=k) for k in range((d1 - d0).days + 1)]
    return {"site_id": site.id, "sku_id": sku.id, "category": sku.category, "region": site.region,
            "days": series_breakdown(db, site, sku, dates, locale=get_locale())}


@router.get("/calendar/events")
def calendar_events(from_: Date | None = Query(None, alias="from"), to: Date | None = None, user: User = R,
                    db: Session = Depends(get_db)):
    from app.services.network.calendar_id import event_windows
    d0 = from_ or today_local("Asia/Jakarta")
    d1 = to or d0 + timedelta(days=365)
    return event_windows(db, d0, d1)


@router.delete("/calendar/{day}/{kind}", status_code=204)
def delete_calendar_event(day: Date, kind: str, user: User = W, db: Session = Depends(get_db)):
    row = db.scalar(select(CalendarEvent).where(CalendarEvent.date == day, CalendarEvent.kind == kind))
    if row is None:
        raise not_found("calendar_event")
    db.delete(row)
    db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ stock-out risk (UC-02)

@router.get("/stockout-risks")
def stockout_risks(severity: str | None = None, status: str | None = "open", site_id: str | None = None,
                   sku_id: str | None = None, abc: str | None = None, stale: bool | None = None,
                   page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=500), user: User = R,
                   db: Session = Depends(get_db)):
    stmt = select(StockoutRisk)
    if status:
        stmt = stmt.where(StockoutRisk.status.in_(status.split(",")))
    if severity:
        stmt = stmt.where(StockoutRisk.severity.in_(severity.split(",")))
    if site_id:
        stmt = stmt.where(StockoutRisk.site_id == site_id)
    if sku_id:
        stmt = stmt.where(StockoutRisk.sku_id == sku_id)
    if abc:
        stmt = stmt.where(StockoutRisk.abc_class.in_(abc.split(",")))
    if stale is not None:
        stmt = stmt.where(StockoutRisk.stale.is_(stale))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(db.scalars(stmt.order_by(StockoutRisk.lost_value.desc(), StockoutRisk.p_stockout.desc())
                           .offset((page - 1) * page_size).limit(page_size)))
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({r.site_id for r in rows})))} if rows else {}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({r.sku_id for r in rows})))} if rows else {}
    loc = get_locale()
    return {"items": [risk_out(r, sites.get(r.site_id), skus.get(r.sku_id), loc) for r in rows], "total": total,
            "page": page, "page_size": page_size}


@router.get("/stockout-risks/summary")
def stockout_risk_summary(user: User = R, db: Session = Depends(get_db)):
    from app.services.network.stockout_risk import risk_summary
    out = risk_summary(db)
    out["pending_requests"] = db.scalar(select(func.count()).select_from(ReplenishmentRequest).where(
        ReplenishmentRequest.status == "pending_approval")) or 0
    out["unfulfillable_requests"] = db.scalar(select(func.count()).select_from(ReplenishmentRequest).where(
        ReplenishmentRequest.status == "unfulfillable")) or 0
    out["interval_minutes"] = int(get_policy(db).get("risk_interval_minutes", 30))
    return out


@router.post("/stockout-risks/run")
def run_stockout_risk(body: RiskRunIn, user: User = W, db: Session = Depends(get_db)):
    return job_out(jobs.enqueue(db, "stockout_risk", {"site_ids": body.site_ids}, user.email))


@router.get("/stockout-risks/{risk_id}")
def stockout_risk(risk_id: str, user: User = R, db: Session = Depends(get_db)):
    r = db.get(StockoutRisk, risk_id)
    if r is None:
        raise not_found("stockout_risk")
    return risk_out(r, db.get(Site, r.site_id), db.get(Sku, r.sku_id), get_locale())


# ------------------------------------------------------------------ emergency requests (UC-03)

def reason_text(reason: dict, source_id: str | None, codes: dict[str, tuple[str, str]], locale: str) -> str:
    from app.services.network.text import fmt_idr
    code = (reason or {}).get("code")
    if not code:
        return ""

    def name(i):
        c = codes.get(i)
        return c[0] if c else (i or "-")

    return t(f"src.reason.{code}", locale, source=name(source_id), km=(reason or {}).get("km", "-"),
             nearest=name(reason.get("nearest_id")), competitor=name(reason.get("competitor_id")),
             extra=fmt_idr(reason.get("extra_cost", 0), locale))


def _requests_payload(db: Session, reqs: list[ReplenishmentRequest]) -> list[dict]:
    loc = get_locale()
    codes = _codes(db, {r.site_id for r in reqs} | {r.source_site_id for r in reqs}
                   | {(r.sourcing or {}).get("reason", {}).get(k) for r in reqs for k in ("nearest_id", "competitor_id")})
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({r.sku_id for r in reqs})))} if reqs else {}
    return [request_out(r, codes, skus.get(r.sku_id),
                        reason_text((r.sourcing or {}).get("reason") or {}, r.source_site_id, codes, loc),
                        rq.request_message(db, r, loc)) for r in reqs]


def _request(db: Session, request_id: str) -> ReplenishmentRequest:
    r = db.get(ReplenishmentRequest, request_id)
    if r is None:
        raise not_found("replenishment_request")
    return r


@router.get("/replenishment/requests")
def list_requests(status: str | None = None, site_id: str | None = None, source_site_id: str | None = None,
                  urgency: str | None = None, sku_id: str | None = None, page: int = Query(1, ge=1),
                  page_size: int = Query(50, ge=1, le=500), user: User = R, db: Session = Depends(get_db)):
    stmt = select(ReplenishmentRequest)
    if status:
        stmt = stmt.where(ReplenishmentRequest.status.in_(status.split(",")))
    if site_id:
        stmt = stmt.where(ReplenishmentRequest.site_id == site_id)
    if source_site_id:
        stmt = stmt.where(ReplenishmentRequest.source_site_id == source_site_id)
    if urgency:
        stmt = stmt.where(ReplenishmentRequest.urgency.in_(urgency.split(",")))
    if sku_id:
        stmt = stmt.where(ReplenishmentRequest.sku_id == sku_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(db.scalars(stmt.order_by(ReplenishmentRequest.created_at.desc()).offset((page - 1) * page_size)
                           .limit(page_size)))
    return {"items": _requests_payload(db, rows), "total": total, "page": page, "page_size": page_size}


@router.post("/replenishment/requests", status_code=201)
def create_request(body: RequestCreateIn, user: User = W, db: Session = Depends(get_db)):
    req = rq.create_manual(db, _site(db, body.site_id), _sku(db, body.sku_id), body.qty, body.needed_by, body.note,
                           user.email, get_policy(db))
    return _requests_payload(db, [req])[0]


@router.post("/replenishment/requests/dispatch")
def dispatch_requests(body: DispatchIn, user: User = W, db: Session = Depends(get_db)):
    plans = rq.dispatch_due(db, utcnow(), get_policy(db), body.source_site_id, force=True, user=user.email)
    return {"plans": [plan_out(p) for p in plans]}


@router.get("/replenishment/requests/{request_id}")
def get_request(request_id: str, user: User = R, db: Session = Depends(get_db)):
    return _requests_payload(db, [_request(db, request_id)])[0]


@router.post("/replenishment/requests/{request_id}/approve")
def approve_request(request_id: str, user: User = W, db: Session = Depends(get_db)):
    return _requests_payload(db, [rq.approve(db, _request(db, request_id), user.email)])[0]


@router.post("/replenishment/requests/{request_id}/reject")
def reject_request(request_id: str, body: ReasonIn, user: User = W, db: Session = Depends(get_db)):
    return _requests_payload(db, [rq.reject(db, _request(db, request_id), user.email, body.reason)])[0]


@router.post("/replenishment/requests/{request_id}/ack")
def ack_request(request_id: str, user: User = W, db: Session = Depends(get_db)):
    return _requests_payload(db, [rq.acknowledge(db, _request(db, request_id), user.email)])[0]


@router.post("/replenishment/requests/{request_id}/cancel")
def cancel_request(request_id: str, body: OptionalReasonIn, user: User = W, db: Session = Depends(get_db)):
    return _requests_payload(db, [rq.cancel(db, _request(db, request_id), user.email, body.reason)])[0]


@router.post("/replenishment/requests/{request_id}/deliver")
def deliver_request(request_id: str, user: User = W, db: Session = Depends(get_db)):
    return _requests_payload(db, [rq.mark_delivered(db, _request(db, request_id), user.email)])[0]


# ------------------------------------------------------------------ sourcing dry run (UC-04)

@router.post("/sourcing/optimize")
def sourcing_optimize(body: SourcingIn, user: User = W, db: Session = Depends(get_db)):
    """Compares greedy / min-cost flow / fixed-charge MILP on a plan's lines, explicit demands, or (default) the open
    emergency requests; nothing is changed."""
    from app.services.network import sourcing
    policy = get_policy(db)
    demand_rows: dict[tuple[str, str], int] = {}
    if body.plan_id:
        if db.get(ReplenishmentPlan, body.plan_id) is None:
            raise not_found("replenishment_plan")
        for ln in db.scalars(select(ReplenishmentLine).where(ReplenishmentLine.plan_id == body.plan_id,
                                                             ReplenishmentLine.cases > 0)):
            demand_rows[(ln.destination_id, ln.sku_id)] = demand_rows.get((ln.destination_id, ln.sku_id), 0) + ln.cases
    elif body.demands:
        for d in body.demands:
            demand_rows[(d.site_id, d.sku_id)] = demand_rows.get((d.site_id, d.sku_id), 0) + d.cases
    else:
        for r in db.scalars(select(ReplenishmentRequest).where(ReplenishmentRequest.status.in_(
                ("requested", "pending_approval", "unfulfillable")))):
            demand_rows[(r.site_id, r.sku_id)] = demand_rows.get((r.site_id, r.sku_id), 0) + r.cases
    truncated = len(demand_rows) > 5_000
    items = sorted(demand_rows.items(), key=lambda x: -x[1])[:5_000]
    dests = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({k[0] for k, _ in items})))} if items else {}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({k[1] for k, _ in items})))} if items else {}
    q = select(Site).where(Site.is_active.is_(True), Site.kind.in_(("dc", "cross_dock", "central_warehouse")))
    sources = {s.id: s for s in db.scalars(q) if not body.source_site_ids or s.id in body.source_site_ids}
    demands = []
    for k, ((site_id, sku_id), cases) in enumerate(items):
        if site_id not in dests or sku_id not in skus:
            continue
        sku = skus[sku_id]
        demands.append(sourcing.Demand(str(k), dests[site_id], sku, cases,
                                       max(10_000, (sku.price - sku.unit_cost) * sku.case_pack),
                                       rq._home(db, dests[site_id], sku, sources)))
    supply = {}
    for i in db.scalars(select(InventoryLevel).where(InventoryLevel.site_id.in_(list(sources)),
                                                     InventoryLevel.sku_id.in_(list(skus)))) if sources and skus else []:
        supply[(i.site_id, i.sku_id)] = int(max(0.0, i.on_hand - (i.reserved or 0)) // max(1, skus[i.sku_id].case_pack))
    if not demands or not sources:
        return {"demands": 0, "cases": 0, "truncated": False, "models": {}, "recommended": None}
    cost = sourcing.CostModel.build(list(sources.values()), list(dests.values()), policy)
    loc = get_locale()
    codes = {s.id: (s.code, s.name) for s in list(sources.values()) + list(dests.values())}
    models = {}
    for name in ("greedy", "level1", "level2"):
        if name == "greedy":
            allocs, info = sourcing.greedy(demands, sources, supply, cost), {"model": "greedy"}
        elif name == "level1":
            allocs, info = sourcing.min_cost(demands, sources, supply, cost), {"model": "level1"}
        else:
            allocs, info = sourcing.fixed_charge(demands, sources, supply, cost, policy)
        sourcing.explain(allocs, demands, sources, supply, cost)
        by_key = {d.key: d for d in demands}
        rows = []
        for a in allocs:
            d = by_key[a.key]
            rows.append({"site_id": d.dest.id, "site_code": d.dest.code, "sku_id": d.sku.id, "sku_code": d.sku.code,
                         "source_id": a.source_id, "source_code": codes.get(a.source_id, ("", ""))[0] if a.source_id
                         else None, "cases": a.cases,
                         "cost": a.cases * cost.transport(a.source_id, d.dest.id) if a.source_id else 0,
                         "reason_code": a.reason.get("code"),
                         "reason": reason_text(a.reason, a.source_id, codes, loc)})
        models[name] = {"totals": sourcing.evaluate(allocs, demands, cost), "info": info,
                        "allocations": sorted(rows, key=lambda x: (x["site_code"], x["sku_code"]))}
    base = models["greedy"]["totals"]["total_cost"] + models["greedy"]["totals"]["unmet_cost"]
    best = min(models, key=lambda m: models[m]["totals"]["total_cost"] + models[m]["totals"]["unmet_cost"])
    for m in models.values():
        tot = m["totals"]["total_cost"] + m["totals"]["unmet_cost"]
        m["totals"]["saving_vs_greedy"] = int(base - tot)
        m["totals"]["saving_vs_greedy_pct"] = round((base - tot) / base, 4) if base else 0.0
    return {"demands": len(demands), "cases": sum(d.cases for d in demands), "truncated": truncated,
            "models": models, "recommended": best}


# ------------------------------------------------------------------ pre-build (UC-06)

def _prebuild(db: Session, plan_id: str) -> PrebuildPlan:
    p = db.get(PrebuildPlan, plan_id)
    if p is None:
        raise not_found("prebuild_plan")
    return p


@router.post("/prebuild/plans", status_code=201)
def create_prebuild(body: PrebuildIn, user: User = W, db: Session = Depends(get_db)):
    dc = _site(db, body.dc_id)
    if dc.kind not in ("dc", "central_warehouse"):
        raise AppError(422, "validation_error", "pre-build plans are made for a DC or central warehouse",
                       {"fields": [{"loc": ["dc_id"], "msg": "not a DC"}]})
    p = PrebuildPlan(dc_id=dc.id, name=body.name or f"{dc.code} {body.event or ''} {body.start:%Y-%m-%d}".strip(),
                     event=body.event, start=body.start, end=body.end, status="queued", created_by=user.email)
    db.add(p)
    db.flush()
    p.job_id = jobs.enqueue(db, "prebuild", {"plan_id": p.id}, user.email).id
    db.commit()
    return prebuild_out(p, dc)


@router.get("/prebuild/plans")
def list_prebuild(dc_id: str | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(PrebuildPlan)
    if dc_id:
        stmt = stmt.where(PrebuildPlan.dc_id == dc_id)
    rows = list(db.scalars(stmt.order_by(PrebuildPlan.created_at.desc()).limit(100)))
    dcs = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({p.dc_id for p in rows})))} if rows else {}
    return [{**prebuild_out(p, dcs.get(p.dc_id)), "result": None} for p in rows]


@router.get("/prebuild/plans/{plan_id}")
def get_prebuild(plan_id: str, user: User = R, db: Session = Depends(get_db)):
    p = _prebuild(db, plan_id)
    return prebuild_out(p, db.get(Site, p.dc_id))


@router.post("/prebuild/plans/{plan_id}/apply")
def apply_prebuild(plan_id: str, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.prebuild import activate
    p = activate(db, _prebuild(db, plan_id), user.email)
    return prebuild_out(p, db.get(Site, p.dc_id))


# ------------------------------------------------------------------ supplier catalog & purchase orders (UC-07)

def _supplier_payload(db: Session, rows: list[SupplierSku]) -> list[dict]:
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({r.supplier_id for r in rows})))} if rows else {}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_({r.sku_id for r in rows})))} if rows else {}
    return [supplier_sku_out(r, sites.get(r.supplier_id), skus.get(r.sku_id)) for r in rows]


@router.get("/supplier-skus")
def list_supplier_skus(supplier_id: str | None = None, sku_id: str | None = None, user: User = R,
                       db: Session = Depends(get_db)):
    stmt = select(SupplierSku)
    if supplier_id:
        stmt = stmt.where(SupplierSku.supplier_id == supplier_id)
    if sku_id:
        stmt = stmt.where(SupplierSku.sku_id == sku_id)
    return _supplier_payload(db, list(db.scalars(stmt.order_by(SupplierSku.supplier_id, SupplierSku.sku_id))))


@router.put("/supplier-skus")
def put_supplier_skus(body: SupplierSkusIn, user: User = W, db: Session = Depends(get_db)):
    out = []
    for it in body.items:
        sup = _site(db, it.supplier_id)
        if sup.kind != "supplier":
            raise AppError(422, "validation_error", "supplier_id must be a supplier site",
                           {"fields": [{"loc": ["items", "supplier_id"], "msg": "not a supplier"}]})
        _sku(db, it.sku_id)
        row = db.scalar(select(SupplierSku).where(SupplierSku.supplier_id == it.supplier_id,
                                                  SupplierSku.sku_id == it.sku_id))
        if row is None:
            row = SupplierSku(supplier_id=it.supplier_id, sku_id=it.sku_id)
            db.add(row)
        for k, v in it.model_dump().items():
            if k not in ("supplier_id", "sku_id"):
                setattr(row, k, v)
        if it.is_primary:   # one primary supplier per SKU
            for other in db.scalars(select(SupplierSku).where(SupplierSku.sku_id == it.sku_id,
                                                              SupplierSku.supplier_id != it.supplier_id)):
                other.is_primary = False
        out.append(row)
    db.commit()
    return _supplier_payload(db, out)


@router.delete("/supplier-skus/{link_id}", status_code=204)
def delete_supplier_sku(link_id: str, user: User = W, db: Session = Depends(get_db)):
    row = db.get(SupplierSku, link_id)
    if row is None:
        raise not_found("supplier_sku")
    db.delete(row)
    db.commit()
    return Response(status_code=204)


def _po_payload(db: Session, pos: list[PurchaseOrder], with_lines: bool = True) -> list[dict]:
    codes = _codes(db, {p.supplier_id for p in pos} | {p.dc_id for p in pos})
    sku_ids = {ln.sku_id for p in pos for ln in p.lines}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))} if sku_ids else {}
    return [po_out(p, codes, skus, with_lines) for p in pos]


def _po(db: Session, po_id: str) -> PurchaseOrder:
    p = db.get(PurchaseOrder, po_id)
    if p is None:
        raise not_found("purchase_order")
    return p


@router.get("/purchase-orders")
def list_purchase_orders(status: str | None = None, supplier_id: str | None = None, dc_id: str | None = None,
                         user: User = R, db: Session = Depends(get_db)):
    stmt = select(PurchaseOrder)
    if status:
        stmt = stmt.where(PurchaseOrder.status.in_(status.split(",")))
    if supplier_id:
        stmt = stmt.where(PurchaseOrder.supplier_id == supplier_id)
    if dc_id:
        stmt = stmt.where(PurchaseOrder.dc_id == dc_id)
    return _po_payload(db, list(db.scalars(stmt.order_by(PurchaseOrder.created_at.desc()).limit(200))), False)


@router.post("/purchase-orders/suggest")
def suggest_purchase_orders(body: PoSuggestIn, user: User = W, db: Session = Depends(get_db)):
    pos = po_svc.suggest_purchase_orders(db, body.dc_ids, body.supplier_ids, user=user.email, force=body.force)
    return _po_payload(db, pos)


@router.get("/purchase-orders/{po_id}")
def get_purchase_order(po_id: str, user: User = R, db: Session = Depends(get_db)):
    return _po_payload(db, [_po(db, po_id)])[0]


@router.patch("/purchase-orders/{po_id}")
def patch_purchase_order(po_id: str, body: PoPatch, user: User = W, db: Session = Depends(get_db)):
    po = _po(db, po_id)
    if body.lines is not None:
        po = po_svc.update_lines(db, po, [ln.model_dump() for ln in body.lines])
    if body.note is not None:
        if po.status not in ("suggested", "approved"):
            raise conflict("conflict", f"purchase order is {po.status}")
        po.note = body.note
        db.commit()
    return _po_payload(db, [po])[0]


@router.post("/purchase-orders/{po_id}/approve")
def approve_purchase_order(po_id: str, user: User = W, db: Session = Depends(get_db)):
    return _po_payload(db, [po_svc.approve(db, _po(db, po_id), user.email)])[0]


@router.post("/purchase-orders/{po_id}/send")
def send_purchase_order(po_id: str, user: User = W, db: Session = Depends(get_db)):
    return _po_payload(db, [po_svc.send(db, _po(db, po_id), user.email)])[0]


@router.post("/purchase-orders/{po_id}/receive")
def receive_purchase_order(po_id: str, body: PoReceiveIn, user: User = W, db: Session = Depends(get_db)):
    po = po_svc.receive(db, _po(db, po_id), [ln.model_dump() for ln in body.lines], body.received_date, user.email)
    return _po_payload(db, [po])[0]


@router.post("/purchase-orders/{po_id}/cancel")
def cancel_purchase_order(po_id: str, user: User = W, db: Session = Depends(get_db)):
    return _po_payload(db, [po_svc.cancel(db, _po(db, po_id), user.email)])[0]
