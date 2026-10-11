"""Master data (LG-FR-01/02/03/10/11/12/26)."""
from __future__ import annotations

from datetime import date as Date
from datetime import timedelta

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.db import get_db
from app.core.deps import MASTER_READ, MASTER_WRITE, PLANNERS, SLA_WRITE, check_depot, depot_scope, get_depot, require
from app.core.errors import AppError, conflict, not_found
from app.core.i18n import t
from app.core.security import hash_password
from app.core.timeutil import combine_local, parse_hhmm
from app.models import (
    AuditLog,
    Depot,
    Driver,
    RestrictionZone,
    Route,
    ServiceType,
    ServiceTypeHistory,
    Shift,
    User,
    Vehicle,
)
from app.schemas import (
    DepotIn,
    DepotPatch,
    DriverIn,
    DriverPatch,
    ReasonIn,
    ServiceTypeIn,
    ServiceTypePatch,
    ShiftBulkIn,
    ShiftIn,
    ShiftPatch,
    VehicleIn,
    VehiclePatch,
    ZoneIn,
    ZonePatch,
)
from app.services.serializers import (
    depot_out,
    driver_out,
    reopt_out,
    service_type_out,
    shift_out,
    vehicle_out,
    zone_out,
)

router = APIRouter(tags=["master-data"])


def _commit(db: Session, what: str) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("conflict", f"{what} conflicts with an existing record (duplicate code/plate?)") from exc


# ------------------------------------------------------------------ depots

@router.get("/depots")
def list_depots(user: User = Depends(require(*MASTER_READ, "driver")), db: Session = Depends(get_db)):
    scope = depot_scope(user)
    stmt = select(Depot).order_by(Depot.code)
    if scope is not None:
        stmt = stmt.where(Depot.id.in_(scope or ["-"]))
    return [depot_out(d) for d in db.scalars(stmt)]


def _depot_values(body) -> dict:
    data = body.model_dump(exclude_unset=True)
    if "location" in data and data["location"] is not None:
        loc = data.pop("location")
        data["lat"], data["lng"] = loc["lat"], loc["lng"]
    if "opening_hours" in data and data["opening_hours"] is not None:
        data["opening_hours"] = {k: v for k, v in data["opening_hours"].items()}
    return data


@router.post("/depots", status_code=201)
def create_depot(body: DepotIn, user: User = Depends(require("admin")), db: Session = Depends(get_db)):
    d = Depot(**_depot_values(body))
    db.add(d)
    _commit(db, "depot")
    return depot_out(d)


@router.get("/depots/{depot_id}")
def get_depot_ep(depot_id: str, user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    return depot_out(get_depot(db, user, depot_id))


@router.patch("/depots/{depot_id}")
def patch_depot(depot_id: str, body: DepotPatch, user: User = Depends(require(*MASTER_WRITE)),
                db: Session = Depends(get_db)):
    d = get_depot(db, user, depot_id)
    for k, v in _depot_values(body).items():
        setattr(d, k, v)
    _commit(db, "depot")
    return depot_out(d)


@router.delete("/depots/{depot_id}", status_code=204)
def delete_depot(depot_id: str, user: User = Depends(require("admin")), db: Session = Depends(get_db)):
    d = get_depot(db, user, depot_id)
    d.is_active = False
    db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ vehicles

@router.get("/vehicles")
def list_vehicles(depot_id: str | None = None, type: str | None = None, status: str | None = None,
                  q: str | None = None, user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    stmt = select(Vehicle).order_by(Vehicle.plate_number)
    scope = depot_scope(user)
    if depot_id:
        check_depot(user, depot_id)
        stmt = stmt.where(Vehicle.depot_id == depot_id)
    elif scope is not None:
        stmt = stmt.where(Vehicle.depot_id.in_(scope or ["-"]))
    if type:
        stmt = stmt.where(Vehicle.type == type)
    if status:
        stmt = stmt.where(Vehicle.status == status)
    if q:
        stmt = stmt.where(func.lower(Vehicle.plate_number).like(f"%{q.lower()}%"))
    return [vehicle_out(v) for v in db.scalars(stmt)]


@router.post("/vehicles", status_code=201)
def create_vehicle(body: VehicleIn, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    get_depot(db, user, body.depot_id)
    data = body.model_dump()
    data["compartments"] = [c for c in data["compartments"]]
    v = Vehicle(**data)
    db.add(v)
    _commit(db, "vehicle")
    return vehicle_out(v)


def _vehicle(db: Session, user: User, vehicle_id: str) -> Vehicle:
    v = db.get(Vehicle, vehicle_id)
    if v is None:
        raise not_found("vehicle")
    check_depot(user, v.depot_id)
    return v


@router.get("/vehicles/{vehicle_id}")
def get_vehicle(vehicle_id: str, user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    return vehicle_out(_vehicle(db, user, vehicle_id))


@router.patch("/vehicles/{vehicle_id}")
def patch_vehicle(vehicle_id: str, body: VehiclePatch, user: User = Depends(require(*MASTER_WRITE)),
                  db: Session = Depends(get_db)):
    v = _vehicle(db, user, vehicle_id)
    data = body.model_dump(exclude_unset=True)
    if "depot_id" in data:
        get_depot(db, user, data["depot_id"])
    if data.get("plate_number"):
        data["plate_number"] = " ".join(data["plate_number"].upper().split())
    for k, val in data.items():
        setattr(v, k, val)
    _commit(db, "vehicle")
    return vehicle_out(v)


@router.delete("/vehicles/{vehicle_id}", status_code=204)
def delete_vehicle(vehicle_id: str, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    v = _vehicle(db, user, vehicle_id)
    if db.scalar(select(Route.id).where(Route.vehicle_id == v.id, Route.status.in_(("published", "in_progress")))):
        raise conflict("conflict", "vehicle has a live route")
    v.status = "inactive"
    db.commit()
    return Response(status_code=204)


@router.post("/vehicles/{vehicle_id}/breakdown")
def vehicle_breakdown(vehicle_id: str, body: ReasonIn, user: User = Depends(require(*PLANNERS)),
                      db: Session = Depends(get_db)):
    from app.services.reopt import handle_breakdown
    v = _vehicle(db, user, vehicle_id)
    loc = (body.location.lat, body.location.lng) if body.location else None
    ev = handle_breakdown(db, v, body.reason, loc, user.email, body.occurred_at)
    return reopt_out(ev)


# ------------------------------------------------------------------ drivers

def _driver_values(data: dict) -> dict:
    if "home_area" in data:
        ha = data.pop("home_area")
        data["home_lat"], data["home_lng"] = (ha["lat"], ha["lng"]) if ha else (None, None)
    if "break_rules" in data and data["break_rules"] is not None:
        data["break_rules"] = [b for b in data["break_rules"]]
    return data


@router.get("/drivers")
def list_drivers(depot_id: str | None = None, status: str | None = None, q: str | None = None,
                 user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    stmt = select(Driver).options(selectinload(Driver.user)).order_by(Driver.name)
    scope = depot_scope(user)
    if depot_id:
        check_depot(user, depot_id)
        stmt = stmt.where(Driver.depot_id == depot_id)
    elif scope is not None:
        stmt = stmt.where(Driver.depot_id.in_(scope or ["-"]))
    if status:
        stmt = stmt.where(Driver.status == status)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Driver.name).like(like), func.lower(Driver.employee_code).like(like)))
    return [driver_out(d) for d in db.scalars(stmt)]


@router.post("/drivers", status_code=201)
def create_driver(body: DriverIn, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    get_depot(db, user, body.depot_id)
    data = _driver_values(body.model_dump(exclude={"create_login"}))
    if data.get("default_vehicle_id") and db.get(Vehicle, data["default_vehicle_id"]) is None:
        raise not_found("vehicle")
    d = Driver(**data)
    db.add(d)
    db.flush()
    if body.create_login:
        email = body.create_login.email.strip().lower()
        if db.scalar(select(User).where(func.lower(User.email) == email)):
            db.rollback()
            raise conflict("conflict", "email already registered")
        db.add(User(email=email, name=d.name, role="driver", password_hash=hash_password(body.create_login.password),
                    depot_ids=[d.depot_id], driver_id=d.id))
    _commit(db, "driver")
    db.refresh(d)
    return driver_out(d)


def _driver(db: Session, user: User, driver_id: str) -> Driver:
    d = db.get(Driver, driver_id)
    if d is None:
        raise not_found("driver")
    check_depot(user, d.depot_id)
    return d


@router.get("/drivers/{driver_id}")
def get_driver(driver_id: str, user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    return driver_out(_driver(db, user, driver_id))


@router.patch("/drivers/{driver_id}")
def patch_driver(driver_id: str, body: DriverPatch, user: User = Depends(require(*MASTER_WRITE)),
                 db: Session = Depends(get_db)):
    d = _driver(db, user, driver_id)
    data = _driver_values(body.model_dump(exclude_unset=True))
    if "depot_id" in data:
        get_depot(db, user, data["depot_id"])
    for k, v in data.items():
        setattr(d, k, v)
    _commit(db, "driver")
    return driver_out(d)


@router.delete("/drivers/{driver_id}", status_code=204)
def delete_driver(driver_id: str, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    d = _driver(db, user, driver_id)
    if db.scalar(select(Route.id).where(Route.driver_id == d.id, Route.status.in_(("published", "in_progress")))):
        raise conflict("conflict", "driver has a live route; mark unavailable first")
    d.status = "inactive"
    if d.user:
        d.user.is_active = False
        d.user.token_version += 1
    db.commit()
    return Response(status_code=204)


@router.post("/drivers/{driver_id}/unavailable")
def driver_unavailable(driver_id: str, body: ReasonIn, user: User = Depends(require(*PLANNERS)),
                       db: Session = Depends(get_db)):
    from app.services.reopt import handle_driver_unavailable
    d = _driver(db, user, driver_id)
    ev = handle_driver_unavailable(db, d, body.reason, user.email, body.from_)
    return reopt_out(ev)


# ------------------------------------------------------------------ shifts

def _shift_times(depot: Depot, d: Date, start: str, end: str):
    s = combine_local(d, start, depot.timezone)
    e = combine_local(d, end, depot.timezone)
    if parse_hhmm(end) <= parse_hhmm(start):
        e += timedelta(days=1)  # overnight shift
    if (e - s) > timedelta(hours=16):
        raise AppError(422, "validation_error", "shift longer than 16 hours",
                       {"fields": [{"loc": ["end_time"], "msg": "shift longer than 16 hours"}]})
    return s, e


def _overlap(db: Session, driver_id: str, s, e, exclude: str | None = None) -> bool:
    stmt = select(Shift.id).where(Shift.driver_id == driver_id, Shift.status.notin_(("cancelled",)),
                                  Shift.start_at < e, Shift.end_at > s)
    if exclude:
        stmt = stmt.where(Shift.id != exclude)
    return db.scalar(stmt) is not None


@router.get("/shifts")
def list_shifts(depot_id: str | None = None, date: Date | None = None, driver_id: str | None = None,
                user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    stmt = select(Shift).options(selectinload(Shift.driver), selectinload(Shift.vehicle)).order_by(Shift.start_at)
    scope = depot_scope(user)
    if depot_id:
        check_depot(user, depot_id)
        stmt = stmt.where(Shift.depot_id == depot_id)
    elif scope is not None:
        stmt = stmt.where(Shift.depot_id.in_(scope or ["-"]))
    if date:
        stmt = stmt.where(Shift.date == date)
    if driver_id:
        stmt = stmt.where(Shift.driver_id == driver_id)
    return [shift_out(s) for s in db.scalars(stmt)]


@router.post("/shifts", status_code=201)
def create_shift(body: ShiftIn, user: User = Depends(require(*MASTER_WRITE, "dispatcher")), db: Session = Depends(get_db)):
    d = _driver(db, user, body.driver_id)
    depot = db.get(Depot, d.depot_id)
    if body.vehicle_id:
        v = db.get(Vehicle, body.vehicle_id)
        if v is None:
            raise not_found("vehicle")
        if d.eligible_vehicle_types and v.type not in d.eligible_vehicle_types:
            raise AppError(422, "validation_error", "driver is not eligible for this vehicle type",
                           {"fields": [{"loc": ["vehicle_id"], "msg": "vehicle type not eligible"}]})
    s, e = _shift_times(depot, body.date, body.start_time, body.end_time)
    if _overlap(db, d.id, s, e):
        raise conflict("conflict", "driver already has an overlapping shift")
    sh = Shift(driver_id=d.id, vehicle_id=body.vehicle_id, depot_id=d.depot_id, date=body.date, start_at=s, end_at=e)
    db.add(sh)
    db.commit()
    db.refresh(sh)
    return shift_out(sh)


@router.post("/shifts/bulk")
def bulk_shifts(body: ShiftBulkIn, user: User = Depends(require(*MASTER_WRITE, "dispatcher")),
                db: Session = Depends(get_db)):
    created, skipped = [], []
    for driver_id in body.driver_ids:
        d = db.get(Driver, driver_id)
        if d is None or d.status != "active":
            skipped.extend({"driver_id": driver_id, "date": x.isoformat(), "reason_code": "driver_inactive",
                            "reason": t("shift.skip.driver_inactive")} for x in body.dates)
            continue
        check_depot(user, d.depot_id)
        depot = db.get(Depot, d.depot_id)
        for day in body.dates:
            s, e = _shift_times(depot, day, body.start_time, body.end_time)
            if _overlap(db, d.id, s, e):
                skipped.append({"driver_id": d.id, "date": day.isoformat(), "reason_code": "overlapping_shift",
                                "reason": t("shift.skip.overlap")})
                continue
            # a driver listed with null gets no vehicle; drivers not listed get their default vehicle
            vehicle_id = body.vehicle_by_driver.get(d.id, d.default_vehicle_id)
            sh = Shift(driver_id=d.id, vehicle_id=vehicle_id,
                       depot_id=d.depot_id, date=day, start_at=s, end_at=e)
            db.add(sh)
            db.flush()
            created.append(sh)
    db.commit()
    for sh in created:
        db.refresh(sh)
    return {"created": [shift_out(s) for s in created], "skipped": skipped}


@router.patch("/shifts/{shift_id}")
def patch_shift(shift_id: str, body: ShiftPatch, user: User = Depends(require(*MASTER_WRITE, "dispatcher")),
                db: Session = Depends(get_db)):
    sh = db.get(Shift, shift_id)
    if sh is None:
        raise not_found("shift")
    check_depot(user, sh.depot_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("date") and data["date"] != sh.date:
        if sh.status in ("on_duty", "on_break", "off_duty"):
            raise conflict("conflict", "a started shift cannot move to another date")
        if db.scalar(select(Route.id).where(Route.shift_id == sh.id, Route.status.in_(("published", "in_progress")))):
            raise conflict("conflict", "shift has a live route")
    if "start_time" in data or "end_time" in data or data.get("date"):
        depot = db.get(Depot, sh.depot_id)
        from app.core.timeutil import fmt_hhmm
        start = data.get("start_time") or fmt_hhmm(sh.start_at, depot.timezone)
        end = data.get("end_time") or fmt_hhmm(sh.end_at, depot.timezone)
        day = data.get("date") or sh.date
        s, e = _shift_times(depot, day, start, end)
        if _overlap(db, sh.driver_id, s, e, exclude=sh.id):
            raise conflict("conflict", "overlapping shift")
        sh.start_at, sh.end_at, sh.date = s, e, day
    if "vehicle_id" in data:
        if data["vehicle_id"] and db.get(Vehicle, data["vehicle_id"]) is None:
            raise not_found("vehicle")
        sh.vehicle_id = data["vehicle_id"]
    if data.get("status"):
        if data["status"] == "unavailable":
            raise AppError(400, "bad_request", "use POST /drivers/{id}/unavailable to re-plan the driver's stops")
        sh.status = data["status"]
    db.commit()
    db.refresh(sh)
    return shift_out(sh)


@router.delete("/shifts/{shift_id}", status_code=204)
def delete_shift(shift_id: str, user: User = Depends(require(*MASTER_WRITE, "dispatcher")), db: Session = Depends(get_db)):
    sh = db.get(Shift, shift_id)
    if sh is None:
        raise not_found("shift")
    check_depot(user, sh.depot_id)
    if sh.status in ("on_duty", "on_break"):
        raise conflict("conflict", "shift is in progress")
    if db.scalar(select(Route.id).where(Route.shift_id == sh.id, Route.status.in_(("published", "in_progress")))):
        raise conflict("conflict", "shift has a live route")
    sh.status = "cancelled"
    db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ service types (SLA matrix, LG-FR-12)

@router.get("/service-types")
def list_service_types(user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    return [service_type_out(s) for s in db.scalars(select(ServiceType).order_by(ServiceType.priority, ServiceType.code))]


def _st_snapshot(st: ServiceType) -> dict:
    out = service_type_out(st)
    out.pop("name", None)
    return out


@router.post("/service-types", status_code=201)
def create_service_type(body: ServiceTypeIn, user: User = Depends(require(*SLA_WRITE)), db: Session = Depends(get_db)):
    if db.get(ServiceType, body.code):
        raise conflict("conflict", "service type code exists")
    data = body.model_dump()
    data["deadline_rule"] = {k: v for k, v in data["deadline_rule"].items() if v is not None}
    st = ServiceType(**data, version=1, updated_by=user.email)
    db.add(st)
    db.flush()
    db.add(ServiceTypeHistory(code=st.code, version=1, changed_by=user.email, before=None, after=_st_snapshot(st)))
    db.commit()
    return service_type_out(st)


@router.patch("/service-types/{code}")
def patch_service_type(code: str, body: ServiceTypePatch, user: User = Depends(require(*SLA_WRITE)),
                       db: Session = Depends(get_db)):
    st = db.get(ServiceType, code)
    if st is None:
        raise not_found("service_type")
    before = _st_snapshot(st)
    data = body.model_dump(exclude_unset=True)
    expected = data.pop("expected_version", None)
    if expected is not None and expected != st.version:
        raise conflict("version_conflict", details={"code": code, "version": st.version})
    if "deadline_rule" in data and data["deadline_rule"] is not None:
        data["deadline_rule"] = {k: v for k, v in data["deadline_rule"].items() if v is not None}
    for k, v in data.items():
        setattr(st, k, v)
    st.version += 1
    st.updated_by = user.email
    db.flush()
    db.add(ServiceTypeHistory(code=code, version=st.version, changed_by=user.email, before=before, after=_st_snapshot(st)))
    db.add(AuditLog(actor=user.email, action="sla.update", entity_type="service_type", entity_id=code,
                    data={"version": st.version}))
    db.commit()
    return service_type_out(st)


@router.delete("/service-types/{code}", status_code=204)
def delete_service_type(code: str, user: User = Depends(require(*SLA_WRITE)), db: Session = Depends(get_db)):
    st = db.get(ServiceType, code)
    if st is None:
        raise not_found("service_type")
    before = _st_snapshot(st)
    st.is_active = False
    st.version += 1
    st.updated_by = user.email
    db.flush()
    db.add(ServiceTypeHistory(code=code, version=st.version, changed_by=user.email, before=before, after=_st_snapshot(st)))
    db.add(AuditLog(actor=user.email, action="sla.deactivate", entity_type="service_type", entity_id=code,
                    data={"version": st.version}))
    db.commit()
    return Response(status_code=204)


@router.get("/service-types/{code}/history")
def service_type_history(code: str, user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    from app.core.timeutil import iso
    rows = db.scalars(select(ServiceTypeHistory).where(ServiceTypeHistory.code == code)
                      .order_by(ServiceTypeHistory.version.desc()))
    return [{"version": r.version, "changed_at": iso(r.changed_at), "changed_by": r.changed_by, "before": r.before,
             "after": r.after} for r in rows]


# ------------------------------------------------------------------ restriction zones (LG-FR-26)

@router.get("/restriction-zones")
def list_zones(user: User = Depends(require(*MASTER_READ)), db: Session = Depends(get_db)):
    return [zone_out(z) for z in db.scalars(select(RestrictionZone).order_by(RestrictionZone.name))]


@router.post("/restriction-zones", status_code=201)
def create_zone(body: ZoneIn, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    z = RestrictionZone(**body.model_dump())
    db.add(z)
    db.commit()
    return zone_out(z)


@router.patch("/restriction-zones/{zone_id}")
def patch_zone(zone_id: str, body: ZonePatch, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    z = db.get(RestrictionZone, zone_id)
    if z is None:
        raise not_found("zone")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(z, k, v)
    db.commit()
    return zone_out(z)


@router.delete("/restriction-zones/{zone_id}", status_code=204)
def delete_zone(zone_id: str, user: User = Depends(require(*MASTER_WRITE)), db: Session = Depends(get_db)):
    z = db.get(RestrictionZone, zone_id)
    if z is None:
        raise not_found("zone")
    db.delete(z)
    db.commit()
    return Response(status_code=204)
