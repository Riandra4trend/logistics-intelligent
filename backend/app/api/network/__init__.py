"""Network module API (docs/API.md §10)."""
from __future__ import annotations

from datetime import date as Date
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import NETWORK_READ, NETWORK_WRITE, QC_OPERATE, require
from app.core.errors import AppError, conflict, not_found
from app.core.i18n import get_locale
from app.core.timeutil import utcnow
from app.models import (
    CalendarEvent,
    DeliverySchedule,
    Driver,
    FleetLoan,
    Forecast,
    ForecastPoint,
    Job,
    NetworkScenario,
    Promotion,
    QcBatch,
    QcOrder,
    ReplenishmentLine,
    ReplenishmentPlan,
    RiderState,
    SalesHistory,
    ServiceAreaCell,
    Site,
    Sku,
    StoreAssignment,
    TransferSuggestion,
    TruckTrip,
    User,
    Vehicle,
)
from app.schemas.network import (
    ApplyJobIn,
    AssignmentOptimizeIn,
    AutoAreasIn,
    CalendarEventIn,
    ConditionsIn,
    DeliveryDaysOptimizeIn,
    DispatchRunIn,
    FleetLoanIn,
    ForecastIn,
    InventoryIn,
    PromiseIn,
    PromotionIn,
    QcOrderIn,
    QcStatusIn,
    RebalanceApplyIn,
    RebalanceIn,
    ReplenishmentPlanIn,
    RiderStatusIn,
    SalesIn,
    ScenarioIn,
    ServiceAreasIn,
    SiteIn,
    SitePatch,
    SkuIn,
    SkuPatch,
    TransferSuggestIn,
)
from app.services import geo, jobs
from app.services.network import inventory as inv_svc
from app.services.network import qc as qc_svc
from app.services.network import qc_dispatch
from app.services.network.serializers import (
    batch_out,
    loan_out,
    plan_out,
    qc_order_out,
    scenario_out,
    site_out,
    sku_out,
    transfer_out,
    trip_out,
)
from app.services.serializers import job_out

router = APIRouter(prefix="/network", tags=["network"])
R = Depends(require(*NETWORK_READ))
W = Depends(require(*NETWORK_WRITE))


def _commit(db: Session, what: str) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("conflict", f"{what} conflicts with an existing record") from exc


# ------------------------------------------------------------------ sites & SKUs (LG-FR-80)

def _site_values(body) -> dict:
    data = body.model_dump(exclude_unset=True)
    if data.get("location"):
        loc = data.pop("location")
        data["lat"], data["lng"] = loc["lat"], loc["lng"]
    return data


@router.get("/sites")
def list_sites(kind: str | None = None, region: str | None = None, q: str | None = None, user: User = R,
               db: Session = Depends(get_db)):
    stmt = select(Site).order_by(Site.kind, Site.code)
    if kind:
        stmt = stmt.where(Site.kind.in_(kind.split(",")))
    if region:
        stmt = stmt.where(Site.region == region)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Site.code).like(like), func.lower(Site.name).like(like)))
    return [site_out(s) for s in db.scalars(stmt)]


@router.post("/sites", status_code=201)
def create_site(body: SiteIn, user: User = W, db: Session = Depends(get_db)):
    s = Site(**_site_values(body))
    db.add(s)
    _commit(db, "site")
    qc_svc.invalidate_site_cache()
    return site_out(s)


def _site(db: Session, site_id: str) -> Site:
    s = db.get(Site, site_id)
    if s is None:
        raise not_found("site")
    return s


@router.get("/sites/{site_id}")
def get_site(site_id: str, user: User = R, db: Session = Depends(get_db)):
    return site_out(_site(db, site_id))


@router.patch("/sites/{site_id}")
def patch_site(site_id: str, body: SitePatch, user: User = W, db: Session = Depends(get_db)):
    s = _site(db, site_id)
    for k, v in _site_values(body).items():
        setattr(s, k, v)
    _commit(db, "site")
    qc_svc.invalidate_site_cache()
    return site_out(s)


@router.delete("/sites/{site_id}", status_code=204)
def delete_site(site_id: str, user: User = W, db: Session = Depends(get_db)):
    s = _site(db, site_id)
    s.is_active = False
    db.commit()
    qc_svc.invalidate_site_cache()
    return Response(status_code=204)


@router.get("/skus")
def list_skus(q: str | None = None, category: str | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(Sku).order_by(Sku.code)
    if category:
        stmt = stmt.where(Sku.category == category)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Sku.code).like(like), func.lower(Sku.name).like(like)))
    return [sku_out(s) for s in db.scalars(stmt)]


@router.post("/skus", status_code=201)
def create_sku(body: SkuIn, user: User = W, db: Session = Depends(get_db)):
    s = Sku(**body.model_dump())
    db.add(s)
    _commit(db, "sku")
    qc_svc.invalidate_sku_cache()
    return sku_out(s)


@router.patch("/skus/{sku_id}")
def patch_sku(sku_id: str, body: SkuPatch, user: User = W, db: Session = Depends(get_db)):
    s = db.get(Sku, sku_id)
    if s is None:
        raise not_found("sku")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(s, k, v)
    db.commit()
    qc_svc.invalidate_sku_cache()
    return sku_out(s)


@router.delete("/skus/{sku_id}", status_code=204)
def delete_sku(sku_id: str, user: User = W, db: Session = Depends(get_db)):
    s = db.get(Sku, sku_id)
    if s is None:
        raise not_found("sku")
    s.is_active = False
    db.commit()
    qc_svc.invalidate_sku_cache()
    return Response(status_code=204)


# ------------------------------------------------------------------ inventory & demand (LG-FR-81, 91)

@router.get("/inventory")
def list_inventory(site_id: str | None = None, sku_id: str | None = None, stale: bool | None = None,
                   below_cover_days: float | None = None, page: int = Query(1, ge=1),
                   page_size: int = Query(50, ge=1, le=500), user: User = R, db: Session = Depends(get_db)):
    return inv_svc.list_inventory(db, site_id, sku_id, stale, below_cover_days, page, page_size)


@router.post("/inventory")
def post_inventory(body: InventoryIn, user: User = W, db: Session = Depends(get_db)):
    return inv_svc.ingest(db, body)


@router.get("/inventory/freshness")
def freshness(user: User = R, db: Session = Depends(get_db)):
    return inv_svc.freshness(db)


@router.post("/sales")
def post_sales(body: SalesIn, user: User = W, db: Session = Depends(get_db)):
    sites = {s.code: s.id for s in db.scalars(select(Site))}
    skus = {s.code: s.id for s in db.scalars(select(Sku))}
    errors, upserted = [], 0
    existing = {}
    keys = {(sites.get(r.site_code), skus.get(r.sku_code), r.date) for r in body.rows}
    for row in db.scalars(select(SalesHistory).where(SalesHistory.date.in_({k[2] for k in keys}))):
        existing[(row.site_id, row.sku_id, row.date)] = row
    for i, r in enumerate(body.rows):
        sid, kid = sites.get(r.site_code), skus.get(r.sku_code)
        if sid is None or kid is None:
            errors.append(f"row {i}: unknown {'site' if sid is None else 'sku'} code")
            continue
        row = existing.get((sid, kid, r.date))
        if row is None:
            row = SalesHistory(site_id=sid, sku_id=kid, date=r.date, qty=r.qty, promo=r.promo, stockout=r.stockout)
            db.add(row)
            existing[(sid, kid, r.date)] = row
        else:
            row.qty, row.promo, row.stockout = r.qty, r.promo, r.stockout
        upserted += 1
    db.commit()
    return {"upserted": upserted, "errors": errors[:100]}


@router.get("/promotions")
def list_promotions(user: User = R, db: Session = Depends(get_db)):
    skus = {s.id: s.code for s in db.scalars(select(Sku))}
    sites = {s.id: s.code for s in db.scalars(select(Site))}
    return [{"id": p.id, "sku_code": skus.get(p.sku_id), "site_code": sites.get(p.site_id) if p.site_id else None,
             "region": p.region, "start": p.start.isoformat(), "end": p.end.isoformat(), "uplift": p.uplift}
            for p in db.scalars(select(Promotion).order_by(Promotion.start.desc()))]


@router.post("/promotions", status_code=201)
def create_promotion(body: PromotionIn, user: User = W, db: Session = Depends(get_db)):
    sku = db.scalar(select(Sku).where(Sku.code == body.sku_code))
    if sku is None:
        raise not_found("sku")
    site = db.scalar(select(Site).where(Site.code == body.site_code)) if body.site_code else None
    if body.site_code and site is None:
        raise not_found("site")
    p = Promotion(sku_id=sku.id, site_id=site.id if site else None, region=body.region, start=body.start,
                  end=body.end, uplift=body.uplift)
    db.add(p)
    db.commit()
    return {"id": p.id, "sku_code": sku.code, "site_code": body.site_code, "region": p.region,
            "start": p.start.isoformat(), "end": p.end.isoformat(), "uplift": p.uplift}


@router.get("/calendar")
def get_calendar(year: int = Query(default_factory=lambda: utcnow().year), user: User = R,
                 db: Session = Depends(get_db)):
    from app.services.network.calendar_id import list_events
    return list_events(db, year)


@router.put("/calendar")
def put_calendar(body: list[CalendarEventIn], user: User = W, db: Session = Depends(get_db)):
    for e in body:
        row = db.scalar(select(CalendarEvent).where(CalendarEvent.date == e.date, CalendarEvent.kind == e.kind))
        if row is None:
            db.add(CalendarEvent(date=e.date, kind=e.kind, name=e.name))
        else:
            row.name = e.name
    db.commit()
    from app.services.network.calendar_id import list_events
    years = sorted({e.date.year for e in body}) or [utcnow().year]
    return [x for y in years for x in list_events(db, y)]


# ------------------------------------------------------------------ service areas (LG-FR-82)

@router.get("/service-areas")
def service_areas(site_id: str | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(ServiceAreaCell)
    if site_id:
        stmt = stmt.where(or_(ServiceAreaCell.primary_site_id == site_id, ServiceAreaCell.backup_site_id == site_id))
    return [{"h3": c.h3, "primary_site_id": c.primary_site_id, "backup_site_id": c.backup_site_id,
             "demand_weight": c.demand_weight} for c in db.scalars(stmt)]


@router.put("/service-areas")
def put_service_areas(body: ServiceAreasIn, user: User = W, db: Session = Depends(get_db)):
    import h3
    n = 0
    for c in body.cells:
        if not h3.is_valid_cell(c.h3):
            raise AppError(422, "validation_error", f"invalid H3 cell {c.h3}",
                           {"fields": [{"loc": ["cells", "h3"], "msg": "invalid H3 index"}]})
        prim = _site(db, c.primary_site_id)
        if c.backup_site_id and (c.backup_site_id == c.primary_site_id or db.get(Site, c.backup_site_id) is None):
            raise AppError(422, "validation_error", "backup site must differ from primary and exist",
                           {"fields": [{"loc": ["cells", "backup_site_id"], "msg": "invalid backup"}]})
        kind = prim.kind if prim.kind in ("dark_store", "store", "dc") else "dark_store"
        row = db.get(ServiceAreaCell, (c.h3, kind))
        if row is None:
            db.add(ServiceAreaCell(h3=c.h3, site_kind=kind, primary_site_id=prim.id, backup_site_id=c.backup_site_id,
                                   demand_weight=c.demand_weight))
        else:
            row.primary_site_id, row.backup_site_id = prim.id, c.backup_site_id
            if c.demand_weight is not None:
                row.demand_weight = c.demand_weight
        n += 1
    db.commit()
    return {"updated": n}


@router.delete("/service-areas/{h3_cell}", status_code=204)
def delete_service_area(h3_cell: str, user: User = W, db: Session = Depends(get_db)):
    for row in db.scalars(select(ServiceAreaCell).where(ServiceAreaCell.h3 == h3_cell)):
        db.delete(row)
    db.commit()
    return Response(status_code=204)


@router.post("/service-areas/auto")
def auto_service_areas(body: AutoAreasIn, user: User = W, db: Session = Depends(get_db)):
    from app.services.routing_engine import routing
    sites = list(db.scalars(select(Site).where(Site.kind == body.site_kind, Site.is_active.is_(True))))
    if not sites:
        raise AppError(422, "validation_error", f"no active {body.site_kind} sites")
    speed = 22 if body.site_kind == "dark_store" else 35
    cells: set[str] = set()
    k = max(1, int(body.max_minutes * speed / 60 / {6: 3.7, 7: 1.4, 8: 0.53, 9: 0.2}[body.resolution]))
    for s in sites:
        cells.update(geo.disk(geo.cell(s.lat, s.lng, body.resolution), k))
    profile = "motorbike" if body.site_kind == "dark_store" else "truck"
    cells_l = sorted(cells)
    centers = [geo.cell_center(c) for c in cells_l]
    n = 0
    for start in range(0, len(cells_l), 400):
        chunk, pts = cells_l[start:start + 400], centers[start:start + 400]
        m = routing.matrix([(s.lat, s.lng) for s in sites] + pts, profile, depart_at=utcnow())
        for j, c in enumerate(chunk):
            times = [(m.durations[i, len(sites) + j], s) for i, s in enumerate(sites)]
            times.sort(key=lambda x: x[0])
            if times[0][0] > body.max_minutes * 60:
                continue
            backup = times[1][1].id if len(times) > 1 and times[1][0] <= body.max_minutes * 60 * 1.5 else None
            row = db.get(ServiceAreaCell, (c, body.site_kind))
            if row is None:
                db.add(ServiceAreaCell(h3=c, site_kind=body.site_kind, primary_site_id=times[0][1].id,
                                       backup_site_id=backup))
            else:
                row.primary_site_id, row.backup_site_id = times[0][1].id, backup
            n += 1
    db.commit()
    return {"cells": n}


# ------------------------------------------------------------------ store-to-DC & delivery days (LG-FR-93/94)

@router.get("/assignments")
def assignments(user: User = R, db: Session = Depends(get_db)):
    codes = {s.id: s.code for s in db.scalars(select(Site))}
    return [{"store_id": a.store_id, "store_code": codes.get(a.store_id, ""), "temp_zone": a.temp_zone,
             "dc_id": a.dc_id, "dc_code": codes.get(a.dc_id, ""), "locked": a.locked,
             "effective_from": a.effective_from.isoformat()}
            for a in db.scalars(select(StoreAssignment).order_by(StoreAssignment.store_id))]


@router.post("/assignments/optimize")
def optimize_assignments(body: AssignmentOptimizeIn, user: User = W, db: Session = Depends(get_db)):
    return job_out(jobs.enqueue(db, "assignment_optimize", {"temp_zone": body.temp_zone}, user.email))


def _job_result(db: Session, job_id: str, kind: str) -> dict:
    j = db.get(Job, job_id)
    if j is None or j.kind != kind:
        raise not_found("job")
    if j.status != "completed" or not j.result:
        raise conflict("conflict", "job has not completed")
    return j.result


@router.post("/assignments/apply")
def apply_assignments(body: ApplyJobIn, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.assignment import apply_assignment
    return {"applied": apply_assignment(db, _job_result(db, body.job_id, "assignment_optimize"))}


@router.get("/delivery-days")
def delivery_days(dc_id: str | None = None, user: User = R, db: Session = Depends(get_db)):
    codes = {s.id: s.code for s in db.scalars(select(Site))}
    rows = list(db.scalars(select(DeliverySchedule)))
    if dc_id:
        stores = {a.store_id for a in db.scalars(select(StoreAssignment).where(StoreAssignment.dc_id == dc_id))}
        rows = [r for r in rows if r.store_id in stores]
    return [{"store_id": r.store_id, "store_code": codes.get(r.store_id, ""), "weekdays": r.weekdays or [],
             "frequency": r.frequency, "locked": r.locked} for r in rows]


@router.post("/delivery-days/optimize")
def optimize_days(body: DeliveryDaysOptimizeIn, user: User = W, db: Session = Depends(get_db)):
    return job_out(jobs.enqueue(db, "delivery_days_optimize", {"dc_id": body.dc_id}, user.email))


@router.post("/delivery-days/apply")
def apply_days(body: ApplyJobIn, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.assignment import apply_delivery_days
    return {"applied": apply_delivery_days(db, _job_result(db, body.job_id, "delivery_days_optimize"))}


# ------------------------------------------------------------------ forecasts (LG-FR-91)

@router.post("/forecasts")
def create_forecast(body: ForecastIn, user: User = W, db: Session = Depends(get_db)):
    return job_out(jobs.enqueue(db, "forecast", {"site_ids": body.site_ids, "sku_ids": body.sku_ids,
                                                 "start": body.start.isoformat(), "horizon_days": body.horizon_days},
                                user.email))


@router.get("/forecasts")
def list_forecasts(limit: int = Query(20, ge=1, le=100), user: User = R, db: Session = Depends(get_db)):
    """Most recent forecast runs (newest first); points via GET /forecasts/{id}."""
    rows = db.scalars(select(Forecast).order_by(Forecast.created_at.desc()).limit(limit))
    return [{"id": f.id, "created_at": f.created_at.isoformat().replace("+00:00", "Z"), "model": f.model,
             "start": (f.params or {}).get("start"), "horizon_days": (f.params or {}).get("horizon_days"),
             "sites": (f.params or {}).get("sites"), "skus": (f.params or {}).get("skus"),
             "metrics": {"wape": (f.metrics or {}).get("wape"), "bias": (f.metrics or {}).get("bias")}} for f in rows]


@router.get("/forecasts/{forecast_id}")
def get_forecast(forecast_id: str, site_id: str | None = None, sku_id: str | None = None, user: User = R,
                 db: Session = Depends(get_db)):
    f = db.get(Forecast, forecast_id)
    if f is None:
        raise not_found("forecast")
    stmt = select(ForecastPoint).where(ForecastPoint.forecast_id == f.id)
    if site_id:
        stmt = stmt.where(ForecastPoint.site_id == site_id)
    if sku_id:
        stmt = stmt.where(ForecastPoint.sku_id == sku_id)
    points = list(db.scalars(stmt.order_by(ForecastPoint.site_id, ForecastPoint.sku_id, ForecastPoint.date).limit(5000)))
    history = []
    if site_id and sku_id:
        start = Date.fromisoformat(f.params["start"]) - timedelta(days=56)
        history = [{"date": h.date.isoformat(), "qty": h.qty} for h in db.scalars(
            select(SalesHistory).where(SalesHistory.site_id == site_id, SalesHistory.sku_id == sku_id,
                                       SalesHistory.date >= start).order_by(SalesHistory.date))]
    return {"id": f.id, "created_at": f.created_at.isoformat().replace("+00:00", "Z"), "model": f.model,
            "metrics": {"wape": (f.metrics or {}).get("wape"), "bias": (f.metrics or {}).get("bias")},
            "history": history,
            "series": [{"site_id": p.site_id, "sku_id": p.sku_id, "date": p.date.isoformat(), "qty": p.qty, "lo": p.lo,
                        "hi": p.hi} for p in points]}


# ------------------------------------------------------------------ replenishment (LG-FR-90/92/95/104)

def _plan(db: Session, plan_id: str) -> ReplenishmentPlan:
    p = db.get(ReplenishmentPlan, plan_id)
    if p is None:
        raise not_found("replenishment_plan")
    return p


@router.post("/replenishment/plans", status_code=201)
def create_replenishment(body: ReplenishmentPlanIn, user: User = W, db: Session = Depends(get_db)):
    params = {"cover_days": 1.0 if body.kind == "dark_store_restock" else 2.0, "service_level": 0.95,
              "include_routing": True, "time_limit_s": 30, "include_backhaul": False}
    if body.params:
        params.update(body.params.model_dump(exclude_none=True))
    p = ReplenishmentPlan(kind=body.kind, plan_date=body.plan_date, delivery_date=body.delivery_date,
                          source_site_ids=body.source_site_ids or [], destination_site_ids=body.destination_site_ids or [],
                          params=params, status="queued")
    db.add(p)
    db.flush()
    job = jobs.enqueue(db, "replenishment", {"plan_id": p.id}, user.email)
    p.job_id = job.id
    db.commit()
    return plan_out(p)


@router.get("/replenishment/plans")
def list_replenishment(kind: str | None = None, date: Date | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(ReplenishmentPlan)
    if kind:
        stmt = stmt.where(ReplenishmentPlan.kind == kind)
    if date:
        stmt = stmt.where(ReplenishmentPlan.plan_date == date)
    return [plan_out(p) for p in db.scalars(stmt.order_by(ReplenishmentPlan.created_at.desc()).limit(100))]


@router.get("/replenishment/plans/{plan_id}")
def get_replenishment(plan_id: str, user: User = R, db: Session = Depends(get_db)):
    p = _plan(db, plan_id)
    vehicles = {v.id: v for v in db.scalars(select(Vehicle))}
    trips = list(db.scalars(select(TruckTrip).where(TruckTrip.plan_id == p.id).order_by(TruckTrip.departure_at)))
    out = plan_out(p)
    out["trips"] = [trip_out(t, vehicles[t.vehicle_id].plate_number if t.vehicle_id in vehicles else "",
                             vehicles[t.vehicle_id].type if t.vehicle_id in vehicles else "cde") for t in trips]
    out["unserved"] = p.unserved or []
    return out


@router.get("/replenishment/plans/{plan_id}/lines")
def replenishment_lines(plan_id: str, destination_id: str | None = None, sku_id: str | None = None,
                        page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=500), user: User = R,
                        db: Session = Depends(get_db)):
    _plan(db, plan_id)
    stmt = select(ReplenishmentLine).where(ReplenishmentLine.plan_id == plan_id)
    if destination_id:
        stmt = stmt.where(ReplenishmentLine.destination_id == destination_id)
    if sku_id:
        stmt = stmt.where(ReplenishmentLine.sku_id == sku_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(ReplenishmentLine.destination_id, ReplenishmentLine.sku_id)
                      .offset((page - 1) * page_size).limit(page_size)).all()
    sites = {s.id: s.code for s in db.scalars(select(Site))}
    skus = {s.id: s.code for s in db.scalars(select(Sku))}
    return {"items": [{"destination_id": r.destination_id, "destination_code": sites.get(r.destination_id, ""),
                       "source_id": r.source_id, "source_code": sites.get(r.source_id, "") if r.source_id else None,
                       "sku_id": r.sku_id, "sku_code": skus.get(r.sku_id, ""), "temp_zone": r.temp_zone,
                       "forecast": r.forecast, "safety_stock": r.safety_stock, "on_hand": r.on_hand,
                       "in_transit": r.in_transit, "raw_qty": r.raw_qty, "cases": r.cases, "qty": r.qty,
                       "capped_by_shelf": r.capped_by_shelf, "note": r.note} for r in rows],
            "total": total, "page": page, "page_size": page_size}


@router.post("/replenishment/plans/{plan_id}/approve")
def approve_replenishment(plan_id: str, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.replenishment import approve
    return plan_out(approve(db, _plan(db, plan_id), user.email))


@router.post("/replenishment/plans/{plan_id}/explain")
def explain_replenishment(plan_id: str, user: User = R, db: Session = Depends(get_db)):
    from app.services.explain import network_explanation
    p = _plan(db, plan_id)
    if p.status not in ("completed", "approved"):
        raise conflict("conflict", "plan not completed")
    text, source = network_explanation("replenishment", {"metrics": p.metrics, "unserved": len(p.unserved or [])},
                                       get_locale())
    p.explanation, p.explanation_source = text, source
    db.commit()
    return {"explanation": text, "source": source}


# ------------------------------------------------------------------ quick commerce (LG-FR-100..105)

def _qc_payload(db: Session, o: QcOrder) -> dict:
    code = next((d.code for d in qc_svc.dark_stores(db) if d.id == o.dark_store_id), None) if o.dark_store_id else None
    if o.dark_store_id and code is None:
        site = db.get(Site, o.dark_store_id)
        code = site.code if site else None
    rider = db.get(Driver, o.rider_id) if o.rider_id else None
    return qc_order_out(o, code, rider.name if rider else None)


@router.post("/qc/promise")
def qc_promise(body: PromiseIn, user: User = Depends(require(*NETWORK_READ)), db: Session = Depends(get_db)):
    out = qc_svc.promise(db, body.location.lat, body.location.lng, body.items)
    db.commit()
    return out


@router.post("/qc/orders", status_code=201)
def qc_create(body: QcOrderIn, user: User = Depends(require(*QC_OPERATE)), db: Session = Depends(get_db)):
    return _qc_payload(db, qc_svc.allocate(db, body))


@router.get("/qc/orders")
def qc_list(site_id: str | None = None, status: str | None = None, page: int = Query(1, ge=1),
            page_size: int = Query(50, ge=1, le=500), user: User = R, db: Session = Depends(get_db)):
    stmt = select(QcOrder)
    if site_id:
        stmt = stmt.where(QcOrder.dark_store_id == site_id)
    if status:
        stmt = stmt.where(QcOrder.status.in_(status.split(",")))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(QcOrder.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [_qc_payload(db, o) for o in rows], "total": total, "page": page, "page_size": page_size}


@router.post("/qc/orders/{order_id}/status")
def qc_status(order_id: str, body: QcStatusIn, user: User = Depends(require(*QC_OPERATE)),
              db: Session = Depends(get_db)):
    return _qc_payload(db, qc_svc.set_status(db, qc_svc.get_order(db, order_id), body.status, body.reason))


@router.get("/qc/dark-stores")
def qc_dark_stores(user: User = R, db: Session = Depends(get_db)):
    now = utcnow()
    cond = qc_svc.conditions(db)
    out = []
    start_day = now - timedelta(hours=24)
    for s in db.scalars(select(Site).where(Site.kind == "dark_store", Site.is_active.is_(True)).order_by(Site.code)):
        sl = qc_svc.site_load(db, s, now, cond)
        today = list(db.scalars(select(QcOrder).where(QcOrder.dark_store_id == s.id, QcOrder.created_at >= start_day)))
        delivered = [o for o in today if o.status == "delivered"]
        fresh = [f for f in inv_svc.freshness(db) if f["site_id"] == s.id]
        out.append({"site": site_out(s), "picker_queue": sl.queue, "active_pickers": s.pickers,
                    "riders_idle": sl.riders_idle, "riders_busy": sl.riders_busy,
                    "orders_open": sum(1 for o in today if o.status in qc_svc.OPEN),
                    "orders_today": len(today),
                    "on_time_rate_today": round(sum(1 for o in delivered if o.on_time) / len(delivered), 3) if delivered else None,
                    "inventory_stale": bool(fresh and fresh[0]["stale"]), "shrink_factor": sl.shrink,
                    "serviceable_radius_km": sl.radius_km})
    db.commit()
    return out


@router.get("/qc/riders")
def qc_riders(site_id: str | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(RiderState)
    if site_id:
        stmt = stmt.where(RiderState.site_id == site_id)
    rows = list(db.scalars(stmt))
    known = {r.driver_id for r in rows}
    # riders with a home dark store but no state yet show as offline
    drivers = select(Driver).where(Driver.home_site_id.is_not(None), Driver.status == "active")
    if site_id:
        drivers = drivers.where(Driver.home_site_id == site_id)
    out = [qc_dispatch.rider_status_out(db, r) for r in rows]
    for d in db.scalars(drivers):
        if d.id not in known:
            out.append({"driver_id": d.id, "name": d.name, "site_id": d.home_site_id, "status": "offline",
                        "location": None, "batch_id": None, "order_ids": [], "orders_today": 0, "online_since": None})
    return sorted(out, key=lambda r: (r["site_id"] or "", r["name"]))


@router.post("/qc/riders/{driver_id}/status")
def qc_rider_status(driver_id: str, body: RiderStatusIn, user: User = Depends(require(*QC_OPERATE)),
                    db: Session = Depends(get_db)):
    d = db.get(Driver, driver_id)
    if d is None:
        raise not_found("driver")
    st = qc_dispatch.set_rider_status(db, d, body.status, body.site_id, body.location)
    return qc_dispatch.rider_status_out(db, st)


@router.get("/qc/batches")
def qc_batches(site_id: str | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(QcBatch).where(QcBatch.created_at >= utcnow() - timedelta(hours=12))
    if site_id:
        stmt = stmt.where(QcBatch.site_id == site_id)
    names = {d.id: d.name for d in db.scalars(select(Driver))}
    return [batch_out(b, names.get(b.rider_id, "")) for b in db.scalars(stmt.order_by(QcBatch.created_at.desc()).limit(200))]


@router.post("/qc/dispatch/run")
def qc_dispatch_run(body: DispatchRunIn, user: User = Depends(require(*QC_OPERATE)), db: Session = Depends(get_db)):
    names = {d.id: d.name for d in db.scalars(select(Driver))}
    if body.site_id:
        created = qc_dispatch.dispatch_site(db, _site(db, body.site_id))
    else:
        created = []
        for s in db.scalars(select(Site).where(Site.kind == "dark_store", Site.is_active.is_(True))):
            created += qc_dispatch.dispatch_site(db, s)
    return {"batches": [batch_out(b, names.get(b.rider_id, "")) for b in created]}


def _cond_out(c) -> dict:
    return {"raining": c.raining, "rain_mm_h": c.rain_mm_h, "peak_override": c.peak_override,
            "updated_at": c.updated_at.isoformat().replace("+00:00", "Z") if c.updated_at else None}


@router.get("/qc/conditions")
def get_conditions(user: User = R, db: Session = Depends(get_db)):
    c = qc_svc.conditions(db)
    db.commit()
    return _cond_out(c)


@router.put("/qc/conditions")
def put_conditions(body: ConditionsIn, user: User = Depends(require(*QC_OPERATE)), db: Session = Depends(get_db)):
    c = qc_svc.conditions(db)
    c.raining = body.raining
    c.rain_mm_h = body.rain_mm_h if body.rain_mm_h is not None else (5.0 if body.raining else 0.0)
    c.peak_override = body.peak_override
    c.updated_at = utcnow()
    db.commit()
    qc_svc.invalidate_conditions()
    from app.core.events import bus
    bus.publish("qc.updated", None, {"site_id": None})
    return _cond_out(c)


@router.post("/rebalancing/riders")
def rebalance_riders(body: RebalanceIn, user: User = Depends(require(*QC_OPERATE)), db: Session = Depends(get_db)):
    return qc_dispatch.rebalance(db, body.horizon_min)


@router.post("/rebalancing/riders/apply")
def apply_rebalance(body: RebalanceApplyIn, user: User = Depends(require(*QC_OPERATE)), db: Session = Depends(get_db)):
    return {"applied": qc_dispatch.apply_rebalance(db, body.moves)}


# ------------------------------------------------------------------ transfers (LG-FR-110)

def _transfer_payload(db: Session, rows: list[TransferSuggestion]) -> list[dict]:
    codes = {s.id: s.code for s in db.scalars(select(Site))}
    skus = {s.id: s.code for s in db.scalars(select(Sku))}
    return [transfer_out(t, codes, skus.get(t.sku_id, "")) for t in rows]


@router.post("/transfers/suggest")
def suggest(body: TransferSuggestIn, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.planning import suggest_transfers
    return _transfer_payload(db, suggest_transfers(db, body.sku_ids, body.site_ids, body.include_dc))


@router.get("/transfers")
def list_transfers(status: str | None = None, user: User = R, db: Session = Depends(get_db)):
    stmt = select(TransferSuggestion)
    if status:
        stmt = stmt.where(TransferSuggestion.status.in_(status.split(",")))
    return _transfer_payload(db, list(db.scalars(stmt.order_by(TransferSuggestion.saving.desc()).limit(500))))


def _transfer(db: Session, tid: str) -> TransferSuggestion:
    t = db.get(TransferSuggestion, tid)
    if t is None:
        raise not_found("transfer")
    return t


@router.post("/transfers/{transfer_id}/approve")
def approve_transfer(transfer_id: str, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.planning import decide_transfer
    return _transfer_payload(db, [decide_transfer(db, _transfer(db, transfer_id), True, user.email)])[0]


@router.post("/transfers/{transfer_id}/reject")
def reject_transfer(transfer_id: str, user: User = W, db: Session = Depends(get_db)):
    from app.services.network.planning import decide_transfer
    return _transfer_payload(db, [decide_transfer(db, _transfer(db, transfer_id), False, user.email)])[0]


# ------------------------------------------------------------------ scenarios, coverage, dashboard (LG-FR-111..114)

@router.get("/scenarios")
def list_scenarios(user: User = R, db: Session = Depends(get_db)):
    return [scenario_out(s) for s in db.scalars(select(NetworkScenario).order_by(NetworkScenario.created_at.desc()).limit(100))]


@router.post("/scenarios", status_code=201)
def create_scenario(body: ScenarioIn, user: User = W, db: Session = Depends(get_db)):
    params = body.params.model_dump()
    for sid in params["close_site_ids"] + [m["from_site_id"] for m in params["merge"]] + [m["into_site_id"] for m in params["merge"]]:
        _site(db, sid)
    sc = NetworkScenario(name=body.name, site_kind=body.site_kind, params=params, status="queued")
    db.add(sc)
    db.flush()
    sc.job_id = jobs.enqueue(db, "network_scenario", {"scenario_id": sc.id}, user.email).id
    db.commit()
    return scenario_out(sc)


@router.get("/scenarios/{scenario_id}")
def get_scenario(scenario_id: str, user: User = R, db: Session = Depends(get_db)):
    sc = db.get(NetworkScenario, scenario_id)
    if sc is None:
        raise not_found("scenario")
    return scenario_out(sc)


@router.post("/scenarios/{scenario_id}/explain")
def explain_scenario(scenario_id: str, user: User = R, db: Session = Depends(get_db)):
    from app.services.explain import network_explanation
    sc = db.get(NetworkScenario, scenario_id)
    if sc is None:
        raise not_found("scenario")
    if sc.status != "completed":
        raise conflict("conflict", "scenario not completed")
    payload = {"baseline": {k: v for k, v in (sc.baseline or {}).items() if k != "sites"},
               "result": {k: v for k, v in (sc.result or {}).items() if k != "sites"}}
    text, source = network_explanation("scenario", payload, get_locale())
    sc.explanation, sc.explanation_source = text, source
    db.commit()
    return {"explanation": text, "source": source}


@router.get("/coverage")
def coverage(site_ids: str | None = None, minutes: str = "10,20,30", user: User = R, db: Session = Depends(get_db)):
    from app.services.network.planning import coverage as cov
    try:
        mins = sorted({int(m) for m in minutes.split(",") if m.strip()})
    except ValueError:
        raise AppError(422, "validation_error", "minutes must be integers") from None
    if not mins or any(m <= 0 or m > 120 for m in mins):
        raise AppError(422, "validation_error", "minutes must be between 1 and 120")
    return cov(db, site_ids.split(",") if site_ids else None, mins)


@router.get("/dashboard")
def dashboard(region: str | None = None, from_: Date | None = Query(None, alias="from"), to: Date | None = None,
              user: User = R, db: Session = Depends(get_db)):
    from app.services.network.planning import dashboard as dash
    d1 = to or utcnow().date()
    d0 = from_ or d1 - timedelta(days=6)
    if d0 > d1:
        raise AppError(422, "validation_error", "from must be before to")
    return dash(db, region, d0, d1)


# ------------------------------------------------------------------ fleet loans (LG-FR-83)

def _loan_payload(db: Session, lo: FleetLoan) -> dict:
    v = db.get(Vehicle, lo.vehicle_id)
    return loan_out(lo, v.plate_number if v else "")


@router.get("/fleet-loans")
def list_loans(user: User = R, db: Session = Depends(get_db)):
    return [_loan_payload(db, lo) for lo in db.scalars(select(FleetLoan).order_by(FleetLoan.created_at.desc()))]


@router.post("/fleet-loans", status_code=201)
def create_loan(body: FleetLoanIn, user: User = Depends(require(*NETWORK_WRITE, "fleet_admin")),
                db: Session = Depends(get_db)):
    v = db.get(Vehicle, body.vehicle_id)
    if v is None:
        raise not_found("vehicle")
    if v.home_site_id is None:
        raise AppError(422, "validation_error", "vehicle has no home site",
                       {"fields": [{"loc": ["vehicle_id"], "msg": "vehicle needs a home site"}]})
    if v.home_site_id == body.to_site_id:
        raise AppError(422, "validation_error", "vehicle already belongs to that site")
    _site(db, body.to_site_id)
    overlap = db.scalar(select(FleetLoan.id).where(FleetLoan.vehicle_id == v.id, FleetLoan.status.in_(("requested", "approved")),
                                                   FleetLoan.start_date <= body.end_date, FleetLoan.end_date >= body.start_date))
    if overlap:
        raise conflict("conflict", "vehicle already has a loan in that period")
    lo = FleetLoan(vehicle_id=v.id, from_site_id=v.home_site_id, to_site_id=body.to_site_id, start_date=body.start_date,
                   end_date=body.end_date, reason=body.reason, requested_by=user.email)
    db.add(lo)
    db.commit()
    return _loan_payload(db, lo)


def _loan_decide(db: Session, loan_id: str, status: str, allowed_from: tuple[str, ...], user: User) -> dict:
    lo = db.get(FleetLoan, loan_id)
    if lo is None:
        raise not_found("fleet_loan")
    if lo.status not in allowed_from:
        raise conflict("conflict", f"loan is {lo.status}")
    lo.status, lo.decided_by = status, user.email
    db.commit()
    return _loan_payload(db, lo)


@router.post("/fleet-loans/{loan_id}/approve")
def approve_loan(loan_id: str, user: User = W, db: Session = Depends(get_db)):
    return _loan_decide(db, loan_id, "approved", ("requested",), user)


@router.post("/fleet-loans/{loan_id}/reject")
def reject_loan(loan_id: str, user: User = W, db: Session = Depends(get_db)):
    return _loan_decide(db, loan_id, "rejected", ("requested",), user)


@router.post("/fleet-loans/{loan_id}/return")
def return_loan(loan_id: str, user: User = Depends(require(*NETWORK_WRITE, "fleet_admin")), db: Session = Depends(get_db)):
    return _loan_decide(db, loan_id, "returned", ("approved",), user)


# ------------------------------------------------------------------ procurement & stock-out prevention
from app.api.network.procurement import router as _procurement_router  # noqa: E402

router.include_router(_procurement_router)
