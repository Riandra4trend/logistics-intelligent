"""Control-tower snapshots: live vehicles and KPIs (LG-FR-60/61)."""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.timeutil import iso, utcnow
from app.models import Depot, Driver, Route, Shift, Vehicle, VehicleState
from app.services.serializers import vehicle_live_out


def vehicles_live(db: Session, depot: Depot, d: date) -> list[dict]:
    routes = list(db.scalars(select(Route).options(selectinload(Route.stops), selectinload(Route.driver))
                             .where(Route.depot_id == depot.id, Route.date == d,
                                    Route.status.in_(("published", "in_progress", "completed")))))
    route_by_vehicle: dict[str, Route] = {}
    for r in sorted(routes, key=lambda r: (r.status != "in_progress", r.status != "published")):
        route_by_vehicle.setdefault(r.vehicle_id, r)
    shifts = {s.vehicle_id: s for s in db.scalars(select(Shift).where(Shift.depot_id == depot.id, Shift.date == d,
                                                                      Shift.status.notin_(("cancelled",))))
              if s.vehicle_id}
    out = []
    for v in db.scalars(select(Vehicle).where(Vehicle.depot_id == depot.id, Vehicle.status != "inactive")
                        .order_by(Vehicle.plate_number)):
        st = db.get(VehicleState, v.id)
        route = route_by_vehicle.get(v.id)
        driver = route.driver if route else (db.get(Driver, shifts[v.id].driver_id) if v.id in shifts else None)
        if route is None and st is None and v.id not in shifts:
            continue  # not operating today
        item = vehicle_live_out(v, st, route, driver)
        sh = shifts.get(v.id)
        if sh is not None and sh.status in ("off_duty", "scheduled", "unavailable") and item["status"] not in ("offline",):
            item["status"] = "off_duty"
        out.append(item)
    return out


def kpis(db: Session, depot: Depot, d: date) -> dict:
    routes = list(db.scalars(select(Route).options(selectinload(Route.stops), selectinload(Route.driver))
                             .where(Route.depot_id == depot.id, Route.date == d,
                                    Route.status.in_(("published", "in_progress", "completed")))))
    now = utcnow()
    deliveries = [s for r in routes for s in r.stops if s.kind == "delivery" and s.status != "cancelled"]
    done = [s for s in deliveries if s.status == "completed"]
    failed = [s for s in deliveries if s.status == "failed"]
    remaining = [s for s in deliveries if s.status in ("pending", "en_route", "arrived")]
    late_done = [s for s in done if s.deadline and s.actual_arrival and s.actual_arrival > s.deadline]
    late_open = [s for s in remaining if s.deadline and (s.deadline < now or (s.eta and s.eta > s.deadline))]
    at_risk = [s for s in remaining if (s.sla_risk or 0) >= settings.at_risk_threshold]
    active_states = {st.vehicle_id: st for st in db.scalars(select(VehicleState).where(VehicleState.depot_id == depot.id))}
    vehicles_active = sum(1 for r in routes if r.status == "in_progress" and
                          active_states.get(r.vehicle_id) is not None and
                          active_states[r.vehicle_id].status not in ("off_duty", "offline"))
    workload = []
    utils = []
    for r in routes:
        stops = [s for s in r.stops if s.kind in ("delivery", "pickup") and s.status != "cancelled"]
        started = r.started_at
        elapsed = ((r.completed_at or now) - started).total_seconds() / 3600 if started else 0.0
        planned = r.planned_duration_s / 3600
        workload.append({"driver_id": r.driver_id, "driver_name": r.driver.name if r.driver else "",
                         "stops_total": len(stops),
                         "stops_done": sum(1 for s in stops if s.status in ("completed", "failed", "skipped")),
                         "hours_planned": round(planned, 2), "hours_elapsed": round(max(0.0, elapsed), 2),
                         "utilization": round(min(1.5, elapsed / planned), 3) if planned else 0.0})
        if r.status in ("published", "in_progress"):
            utils.append((r.load or {}).get("utilization", 0.0))
    finished = len(done) + len(failed)
    on_time = (len(done) - len(late_done)) / len(done) if done else None
    total_vehicles = len({r.vehicle_id for r in routes})
    return {"date": d.isoformat(), "depot_id": depot.id, "vehicles_active": vehicles_active,
            "vehicles_total": total_vehicles, "deliveries_total": len(deliveries), "deliveries_done": len(done),
            "deliveries_remaining": len(remaining), "deliveries_failed": len(failed),
            "late": len(late_done) + len(late_open), "at_risk": len(at_risk),
            "on_time_rate": round(on_time, 4) if on_time is not None else None,
            "capacity_used_pct": round(100 * sum(utils) / len(utils), 1) if utils else 0.0,
            "driver_workload": sorted(workload, key=lambda w: -w["stops_total"]), "updated_at": iso(now),
            "finished": finished}
