"""Demo data for the Bandung pilot (idempotent).

    python -m app.seed                # master data + 14 days of history + today's orders
    python -m app.seed --reset        # wipe the SQLite database first
    python -m app.seed --live         # also plan & publish today's first wave and start some routes
    python -m app.seed --history 0    # skip history generation
"""
from __future__ import annotations

import argparse
import logging
import math
import random
import uuid
from datetime import date, datetime, timedelta

import numpy as np
from sqlalchemy import select

from app.core.config import settings
from app.core.db import SessionLocal, engine
from app.core.security import hash_password, tracking_code
from app.core.timeutil import combine_local, to_local, today_local, utcnow
from app.models import (
    Base,
    DeliveryEvent,
    Depot,
    Driver,
    ETAPrediction,
    GPSPing,
    Order,
    Plan,
    RestrictionZone,
    Route,
    ServiceType,
    Shift,
    User,
    Vehicle,
)
from app.services import geo, sla

log = logging.getLogger("app.seed")
TZ = "Asia/Jakarta"
DEPOT_LOC = (-6.9361, 107.6604)  # Kiaracondong, Bandung
PASSWORD = "demo1234"
rng = random.Random(20261004)

SERVICE_TYPES = [
    dict(code="normal", name_id="Reguler", name_en="Normal", cutoff_time="10:00",
         deadline_rule={"kind": "same_day", "by": "21:00"}, lateness_penalty_per_min=300, unserved_penalty=150_000,
         priority=5, color="#64748b"),
    dict(code="express", name_id="Ekspres", name_en="Express", cutoff_time="17:00",
         deadline_rule={"kind": "within_hours", "hours": 4}, lateness_penalty_per_min=1_500, unserved_penalty=600_000,
         dynamic_insertion=True, priority=2, color="#ea580c"),
    dict(code="same_day", name_id="Hari Ini", name_en="Same-day", cutoff_time="12:00",
         deadline_rule={"kind": "same_day", "by": "21:00"}, lateness_penalty_per_min=800, unserved_penalty=400_000,
         dynamic_insertion=True, priority=3, color="#2563eb"),
    dict(code="vip", name_id="VIP", name_en="VIP", cutoff_time="19:00",
         deadline_rule={"kind": "within_hours", "hours": 2}, lateness_penalty_per_min=4_000,
         unserved_penalty=1_500_000, dynamic_insertion=True, priority=1, color="#be185d"),
    dict(code="fragile", name_id="Pecah Belah", name_en="Fragile", cutoff_time="11:00",
         deadline_rule={"kind": "same_day", "by": "21:00"}, lateness_penalty_per_min=600, unserved_penalty=350_000,
         required_skills=["fragile"], allowed_vehicle_types=["car", "van"], priority=4, color="#9333ea"),
    dict(code="time_sensitive", name_id="Jam Tertentu", name_en="Time-sensitive", cutoff_time="16:00",
         deadline_rule={"kind": "customer_window"}, lateness_penalty_per_min=3_000, unserved_penalty=1_200_000,
         hard_deadline=True, dynamic_insertion=True, priority=2, color="#dc2626"),
]
SERVICE_MIX = [("normal", 0.58), ("express", 0.12), ("same_day", 0.12), ("vip", 0.04), ("fragile", 0.07),
               ("time_sensitive", 0.07)]
DRIVER_NAMES = ["Budi Santoso", "Agus Pratama", "Dedi Kurniawan", "Rina Wulandari", "Asep Saepudin", "Ujang Suryana",
                "Dewi Lestari", "Hendra Gunawan", "Yudi Hermawan", "Siti Aminah", "Eko Prasetyo", "Fajar Nugraha",
                "Iwan Kurnia", "Tono Sutisna"]
FIRST = ["Andi", "Rizky", "Putri", "Nur", "Dian", "Bayu", "Lina", "Arif", "Maya", "Rangga", "Sari", "Yoga", "Indah",
         "Galih", "Wulan", "Teguh", "Ratna", "Fikri", "Anisa", "Dimas"]
LAST = ["Saputra", "Hidayat", "Permana", "Ramadhan", "Kusuma", "Wijaya", "Setiawan", "Maulana", "Rahayu", "Purnama"]
STREETS = ["Jl. Soekarno-Hatta", "Jl. Kiaracondong", "Jl. Ahmad Yani", "Jl. Buah Batu", "Jl. Dago", "Jl. Riau",
           "Jl. Pasteur", "Jl. Cihampelas", "Jl. Antapani", "Jl. Terusan Jakarta", "Jl. Gatot Subroto",
           "Jl. Pasirkoja", "Jl. Cibiru", "Jl. Arcamanik", "Jl. Gedebage", "Jl. Setiabudi", "Jl. Sukajadi",
           "Jl. Martadinata", "Jl. Laswi", "Jl. Turangga"]
ADDR_TYPES = [("house", 0.55), ("apartment", 0.12), ("office", 0.15), ("shop", 0.1), ("mall", 0.05), ("warehouse", 0.03)]


def pick(weighted):
    r = rng.random()
    acc = 0.0
    for v, w in weighted:
        acc += w
        if r <= acc:
            return v
    return weighted[-1][0]


def get_or_create_user(db, email, name, role, depot_ids=(), driver_id=None):
    u = db.scalar(select(User).where(User.email == email))
    if u is None:
        u = User(email=email, name=name, role=role, password_hash=hash_password(PASSWORD), depot_ids=list(depot_ids),
                 driver_id=driver_id)
        db.add(u)
    return u


def master_data(db) -> Depot:
    depot = db.scalar(select(Depot).where(Depot.code == "BDG-01"))
    if depot is not None:
        return depot
    hours = {d: [{"open": "06:00", "close": "22:00"}] for d in ("mon", "tue", "wed", "thu", "fri", "sat")}
    hours["sun"] = [{"open": "07:00", "close": "18:00"}]
    depot = Depot(code="BDG-01", name="Depot Bandung Timur", kind="depot",
                  address="Jl. Kiaracondong No. 120, Kiaracondong, Bandung", lat=DEPOT_LOC[0], lng=DEPOT_LOC[1],
                  timezone=TZ, opening_hours=hours, loading_docks=6, dock_minutes_per_vehicle=10,
                  waves=[{"name": "Pagi", "cutoff": "06:00", "start": "07:00"},
                         {"name": "Siang", "cutoff": "10:30", "start": "11:00"},
                         {"name": "Sore", "cutoff": "14:30", "start": "15:00"}])
    db.add(depot)
    db.flush()
    for st in SERVICE_TYPES:
        db.add(ServiceType(**st, updated_by="seed"))
    get_or_create_user(db, "admin@demo.local", "Admin Demo", "admin")
    get_or_create_user(db, "ops@demo.local", "Manajer Operasional", "ops_manager")
    get_or_create_user(db, "dispatcher@demo.local", "Dispatcher Bandung", "dispatcher", [depot.id])
    get_or_create_user(db, "cs@demo.local", "Customer Service", "cs", [depot.id])
    get_or_create_user(db, "fleet@demo.local", "Fleet Admin", "fleet_admin", [depot.id])
    vehicles = []
    for i in range(10):
        vehicles.append(Vehicle(depot_id=depot.id, plate_number=f"D {2101 + i * 7} {rng.choice(['ABK', 'XYZ', 'UJN', 'PRS'])}",
                                type="motorbike", capacity_kg=30, capacity_m3=0.15, capacity_parcels=25,
                                cost_per_km=1_200, cost_per_hour=22_000, toll_allowed=False))
    for i in range(3):
        vehicles.append(Vehicle(depot_id=depot.id, plate_number=f"D {8130 + i * 11} VAN", type="van", capacity_kg=700,
                                capacity_m3=4.0, capacity_parcels=150, cost_per_km=3_200, cost_per_hour=35_000,
                                toll_allowed=True))
    vehicles.append(Vehicle(depot_id=depot.id, plate_number="D 9042 CDE", type="cde", capacity_kg=2500, capacity_m3=12,
                            capacity_parcels=300, cost_per_km=4_500, cost_per_hour=45_000, toll_allowed=True,
                            compartments=[{"zone": "dry", "capacity_kg": 2500, "capacity_m3": 12}]))
    db.add_all(vehicles)
    db.flush()
    breaks = [{"name": "Istirahat siang", "earliest_start": "11:30", "latest_end": "13:30", "duration_min": 30,
               "weekdays": ["mon", "tue", "wed", "thu", "sat", "sun"]},
              {"name": "Istirahat Jumat", "earliest_start": "11:30", "latest_end": "13:00", "duration_min": 60,
               "weekdays": ["fri"]}]
    for i, name in enumerate(DRIVER_NAMES):
        v = vehicles[i]
        van = v.type in ("van", "cde")
        d = Driver(depot_id=depot.id, name=name, phone=f"+62812{rng.randint(10_000_000, 99_999_999)}",
                   employee_code=f"KRR-{i + 1:03d}", skills=["cod"] + (["fragile", "heavy"] if van else []),
                   eligible_vehicle_types=["van", "car", "cde"] if van else ["motorbike"],
                   max_working_hours=9.0, break_rules=breaks, default_vehicle_id=v.id,
                   home_lat=DEPOT_LOC[0] + rng.uniform(-0.05, 0.05), home_lng=DEPOT_LOC[1] + rng.uniform(-0.06, 0.06))
        db.add(d)
        db.flush()
        if i < 12:
            get_or_create_user(db, f"driver{i + 1:02d}@demo.local", name, "driver", [depot.id], d.id)
    db.add(RestrictionZone(
        name="Larangan truk pusat kota (Asia Afrika–Braga)", kind="truck_ban", vehicle_types=["cde", "cdd", "wingbox"],
        polygon={"type": "Polygon", "coordinates": [[[107.600, -6.910], [107.618, -6.910], [107.618, -6.926],
                                                     [107.600, -6.926], [107.600, -6.910]]]},
        schedule=[{"weekdays": [], "start": "06:00", "end": "21:00"}], notes="Contoh aturan larangan truk"))
    db.commit()
    return depot


def ensure_shifts(db, depot: Depot, days: list[date]) -> None:
    drivers = list(db.scalars(select(Driver).where(Driver.depot_id == depot.id)))
    now_local = to_local(utcnow(), TZ)
    for d in days:
        for drv in drivers:
            if db.scalar(select(Shift.id).where(Shift.driver_id == drv.id, Shift.date == d)):
                continue
            veh = db.get(Vehicle, drv.default_vehicle_id)
            start, end = ("08:00", "18:00") if veh and veh.type != "motorbike" else ("07:00", "17:00")
            s, e = combine_local(d, start, TZ), combine_local(d, end, TZ)
            if d == now_local.date() and now_local.hour >= 15:
                # late-evening demo: keep today's shifts usable
                s = utcnow() - timedelta(hours=1)
                e = utcnow() + timedelta(hours=9)
            db.add(Shift(driver_id=drv.id, vehicle_id=drv.default_vehicle_id, depot_id=depot.id, date=d, start_at=s,
                         end_at=e))
    db.commit()


def random_point(spread_km: float = 9.0) -> tuple[float, float]:
    r = spread_km * math.sqrt(rng.random()) / 111.0
    a = rng.uniform(0, 2 * math.pi)
    return DEPOT_LOC[0] + r * math.sin(a), DEPOT_LOC[1] + r * math.cos(a) * 1.15


def make_order(db, depot: Depot, sts: dict, created: datetime, ref: str, pin: bool = True,
               service: str | None = None) -> Order:
    code = service or pick(SERVICE_MIX)
    st = sts[code]
    lat, lng = random_point()
    at = pick(ADDR_TYPES)
    name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
    area = geo.area_name(lat, lng)
    street = rng.choice(STREETS)
    ws = we = None
    if code == "time_sensitive":
        local = to_local(created, TZ)
        start_h = min(19, max(local.hour + 2, 9 + rng.randint(0, 8)))
        day = local.date() if start_h <= 19 else local.date() + timedelta(days=1)
        ws = combine_local(day, f"{start_h:02d}:00", TZ)
        we = ws + timedelta(hours=2)
    weight = round(rng.uniform(0.3, 6.0), 1)
    volume = round(weight * 0.004 + rng.uniform(0.001, 0.01), 4)
    parcels = 1 if rng.random() < 0.8 else rng.randint(2, 4)
    if code == "fragile" or rng.random() < 0.04:
        weight = round(rng.uniform(12, 45), 1)
        volume = round(rng.uniform(0.08, 0.4), 3)
    cod = rng.choice([0, 0, 0, 75_000, 150_000, 249_000, 410_000]) if code in ("normal", "same_day") else 0
    deadline = sla.compute_deadline(st, created, depot.opening_hours, TZ, ws, we)
    plan_date = sla.compute_plan_date(st, created, depot.opening_hours, TZ, depot.waves, ws)
    o = Order(external_ref=ref, source="seed", depot_id=depot.id, service_type=code, status="pending",
              customer_name=name, customer_phone=f"+6281{rng.randint(100_000_000, 999_999_999)}",
              drop_address=f"{street} No. {rng.randint(1, 250)}, {area}, Bandung",
              drop_lat=lat if pin else None, drop_lng=lng if pin else None,
              drop_location_source="customer_pin" if pin else None, drop_geocode_confidence=1.0 if pin else 0.0,
              drop_address_type=at, drop_area_name=area, window_start=ws, window_end=we, deadline=deadline,
              plan_date=plan_date, order_created_at=created, weight_kg=weight, volume_m3=volume, parcel_count=parcels,
              cod_amount=cod, items=[{"name": "Paket", "qty": parcels}], payload_hash=uuid.uuid4().hex,
              tracking_code=tracking_code(), required_skills=[])
    if not pin:
        from app.services.geocoding import geocode
        res = geocode(db, o.drop_address, DEPOT_LOC)
        if res:
            o.drop_lat, o.drop_lng, o.drop_location_source = res.lat, res.lng, res.source
            o.drop_geocode_confidence = res.confidence
        o.status = "needs_geocode" if o.drop_geocode_confidence < settings.geocode_confidence_threshold else "pending"
    db.add(o)
    return o


# ------------------------------------------------------------------ history (planned with the real engine, executed synthetically)

def simulate_history(db, depot: Depot, days: int) -> None:
    from app.services.planning.builder import build_batch_problem
    from app.services.planning.ortools_solver import OrToolsSolver
    from app.services.planning.persist import (
        dock_slots,
        plan_metrics,
        save_solution_routes,
        snapshot_version,
        unassigned_entries,
    )
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    today = today_local(TZ)
    nprng = np.random.default_rng(7)
    for back in range(days, 0, -1):
        d = today - timedelta(days=back)
        if db.scalar(select(Plan.id).where(Plan.depot_id == depot.id, Plan.date == d)):
            continue
        ensure_shifts(db, depot, [d])
        n = rng.randint(85, 120) if d.weekday() < 5 else rng.randint(60, 80)
        orders = []
        for i in range(n):
            created = combine_local(d - timedelta(days=1), "18:00", TZ) + timedelta(minutes=rng.randint(0, 11 * 60))
            o = make_order(db, depot, sts, created, f"H{d:%y%m%d}-{i:04d}")
            o.plan_date = d
            if o.window_start is not None:
                o.window_start = combine_local(d, f"{rng.randint(9, 17):02d}:00", TZ)
                o.window_end = o.window_start + timedelta(hours=2)
                o.deadline = o.window_end
            elif o.deadline.date() > d + timedelta(days=1) or to_local(o.deadline, TZ).date() != d:
                o.deadline = combine_local(d, "21:00", TZ)
            orders.append(o)
        db.flush()
        build = build_batch_problem(db, depot, d, None, [o.id for o in orders], None,
                                    {"balance_workload": True, "consolidate_same_address": True}, historical=True)
        sol = OrToolsSolver().solve(build.problem, time_limit_s=3)
        dock_slots(build.problem, sol)
        plan = Plan(depot_id=depot.id, date=d, status="published", params={"time_limit_s": 3}, created_by="seed",
                    published_at=combine_local(d, "06:30", TZ), source="optimizer")
        db.add(plan)
        db.flush()
        omap = {o.id: o for o in orders}
        routes = save_solution_routes(db, plan, depot, build.problem, sol, omap)
        plan.unassigned = unassigned_entries(build.problem, sol, build)
        db.flush()
        db.refresh(plan)
        plan.metrics = plan_metrics(plan, sol)
        for r in routes:
            if not r.stops:
                db.delete(r)
                continue
            r.status, r.first_published_version = "completed", 1
            snapshot_version(db, r, "published", bump=False)
            _execute_route(db, depot, r, omap, nprng)
        for u in plan.unassigned:
            o = omap.get(u["order_id"])
            if o is not None:
                o.status = "returned" if u["reason_code"] != "geocode" else "cancelled"
        db.commit()
        log.info("history %s: %d orders, %d routes", d, len(orders), len(routes))


def _execute_route(db, depot: Depot, r: Route, omap: dict, nprng) -> None:
    stops = sorted(r.stops, key=lambda s: s.sequence)
    t = (r.start_at or stops[0].planned_arrival) + timedelta(minutes=rng.randint(0, 12))
    shift = db.get(Shift, r.shift_id) if r.shift_id else None
    if shift is not None:
        shift.status, shift.actual_start_at = "off_duty", t - timedelta(minutes=20)
    r.started_at = t
    prev_pt = (depot.lat, depot.lng)
    prev_dep_planned = r.start_at
    pings: list[GPSPing] = []
    rush = lambda dt: 1.25 if to_local(dt, TZ).hour in (7, 8, 16, 17, 18) else 1.0
    driver_factor = float(nprng.normal(1.0, 0.06))
    for s in stops:
        planned_travel = max(60.0, ((s.planned_arrival or t) - (prev_dep_planned or t)).total_seconds() - 0)
        travel = planned_travel * float(np.exp(nprng.normal(0.03, 0.18))) * rush(t) * driver_factor
        dist = geo.haversine_m(prev_pt[0], prev_pt[1], s.lat, s.lng)
        steps = max(1, int(travel // 30))
        corner = (s.lat, prev_pt[1]) if rng.random() < 0.5 else (prev_pt[0], s.lng)  # street-grid detour
        leg1 = geo.haversine_m(prev_pt[0], prev_pt[1], corner[0], corner[1])
        leg2 = geo.haversine_m(corner[0], corner[1], s.lat, s.lng)
        split = leg1 / (leg1 + leg2) if leg1 + leg2 > 0 else 0.5
        dist = leg1 + leg2
        for k in range(1, steps + 1):
            f = k / steps
            ts = t + timedelta(seconds=travel * f)
            if f <= split and split > 0:
                g, a, b = f / split, prev_pt, corner
            else:
                g, a, b = ((f - split) / (1 - split) if split < 1 else 1.0), corner, (s.lat, s.lng)
            lat = a[0] + (b[0] - a[0]) * g + nprng.normal(0, 0.00005)
            lng = a[1] + (b[1] - a[1]) * g + nprng.normal(0, 0.00005)
            pings.append(GPSPing(driver_id=r.driver_id, vehicle_id=r.vehicle_id, shift_id=r.shift_id, route_id=r.id,
                                 ts=ts, lat=float(lat), lng=float(lng), speed_mps=dist / travel if travel else 0,
                                 accuracy_m=8.0, battery_pct=max(20.0, 95 - k * 0.05), source="seed"))
        arrival = t + timedelta(seconds=travel)
        if s.window_start and arrival < s.window_start:
            arrival = s.window_start
        service = s.service_time_s * float(np.exp(nprng.normal(0.0, 0.25)))
        departure = arrival + timedelta(seconds=service)
        s.actual_arrival, s.actual_departure = arrival, departure
        o = omap.get(s.order_id)
        ok = rng.random() > 0.045
        db.add(DeliveryEvent(client_event_id=uuid.uuid4().hex, driver_id=r.driver_id, route_id=r.id,
                             route_stop_id=s.id, order_id=s.order_id, type="arrived", occurred_at=arrival,
                             lat=s.lat, lng=s.lng, payload={}))
        if ok:
            s.status = "completed"
            if o is not None:
                o.status, o.delivered_at, o.recipient_name, o.attempts = "delivered", departure, o.customer_name.split()[0], 1
                if o.cod_amount:
                    o.cod_collected_amount, o.cod_method = o.cod_amount, "cash"
            db.add(DeliveryEvent(client_event_id=uuid.uuid4().hex, driver_id=r.driver_id, route_id=r.id,
                                 route_stop_id=s.id, order_id=s.order_id, type="delivered", occurred_at=departure,
                                 lat=s.lat, lng=s.lng, payload={"recipient_name": "Penerima"}))
        else:
            reason = pick([("customer_absent", 0.6), ("address_not_found", 0.2), ("refused", 0.1),
                           ("business_closed", 0.1)])
            s.status, s.failure_reason = "failed", reason
            if o is not None:
                o.status, o.failure_reason, o.attempts = "returned", reason, 1
            db.add(DeliveryEvent(client_event_id=uuid.uuid4().hex, driver_id=r.driver_id, route_id=r.id,
                                 route_stop_id=s.id, order_id=s.order_id, type="failed", occurred_at=departure,
                                 lat=s.lat, lng=s.lng, payload={"reason": reason}))
        # ETA issued ~60 min ahead (for the ETA-accuracy KPI)
        issued = arrival - timedelta(minutes=60)
        err = timedelta(minutes=float(nprng.normal(0, 7.5)))
        eta = arrival + err
        db.add(ETAPrediction(route_stop_id=s.id, route_id=r.id, depot_id=depot.id, predicted_at=issued, eta=eta,
                             p10=eta - timedelta(minutes=12), p90=eta + timedelta(minutes=18), risk=0.1,
                             horizon_s=3600, model_version="seed"))
        prev_pt, prev_dep_planned, t = (s.lat, s.lng), s.planned_departure, departure
    back = geo.haversine_m(prev_pt[0], prev_pt[1], depot.lat, depot.lng) * 1.35 / 7.0
    r.completed_at = t + timedelta(seconds=back)
    if shift is not None:
        shift.actual_end_at = r.completed_at + timedelta(minutes=15)
    db.add_all(pings)


# ------------------------------------------------------------------ today

def today_orders(db, depot: Depot, count: int = 130) -> None:
    today = today_local(TZ)
    if db.scalar(select(Order.id).where(Order.depot_id == depot.id, Order.plan_date == today, Order.source == "seed",
                                        Order.external_ref.like("T%"))):
        return
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    now = utcnow()
    start = combine_local(today - timedelta(days=1), "18:00", TZ)
    for i in range(count):
        created = start + timedelta(minutes=rng.randint(0, int((min(now, combine_local(today, "06:00", TZ)) - start)
                                                               .total_seconds() // 60) or 1))
        o = make_order(db, depot, sts, created, f"T{today:%y%m%d}-{i:04d}", pin=(i % 26 != 5))
        o.plan_date = today
        if to_local(o.deadline, TZ).date() < today:
            o.deadline = combine_local(today, "21:00", TZ)
    # a couple of same-day courier pickup-and-delivery jobs (LG-FR-23)
    for j in range(3):
        o = make_order(db, depot, sts, now - timedelta(minutes=30), f"PD{today:%y%m%d}-{j:02d}", service="same_day")
        plat, plng = random_point(6)
        o.pickup_address = f"{rng.choice(STREETS)} No. {rng.randint(1, 99)}, Bandung (toko pengirim)"
        o.pickup_lat, o.pickup_lng, o.pickup_location_source, o.pickup_geocode_confidence = plat, plng, "customer_pin", 1.0
        o.pickup_area_name, o.pickup_address_type = geo.area_name(plat, plng), "shop"
        o.plan_date = today
    db.commit()


def live_plan(db, depot: Depot) -> None:
    from app.services.planning import service as planning
    today = today_local(TZ)
    waves = planning.ensure_waves(db, depot, today)
    db.commit()
    wave = next((w for w in waves if w.status in ("open",)), None)
    if wave is None:
        return
    now = utcnow()
    if wave.start_at < now:
        wave.start_at = now + timedelta(minutes=5)
        wave.cutoff_at = now
        db.commit()
    settings.run_jobs_in_process = False  # run the job inline below
    plan = planning.create_plan(db, "seed", depot, today, wave.id, None, None, {"time_limit_s": 20})
    from app.services.jobs import run_job
    run_job(plan.job_id)
    db.expire_all()
    plan = planning.plan_with_routes(db, plan.id)
    if plan.status != "completed":
        log.warning("live plan did not complete: %s", plan.error)
        return
    planning.publish_plan(db, plan, "seed")
    log.info("published live plan %s with %d routes", plan.id, len(plan.routes))


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true")
    ap.add_argument("--history", type=int, default=14)
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--network", action="store_true", default=True)
    ap.add_argument("--no-network", dest="network", action="store_false")
    ap.add_argument("--network-history", type=int, default=760,
                    help="days of store sales for the network demo (>= 2 years lets Lebaran / Nataru be learned twice)")
    args = ap.parse_args()
    settings.solver_in_process = True
    if args.reset:
        Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        depot = master_data(db)
        today = today_local(TZ)
        ensure_shifts(db, depot, [today, today + timedelta(days=1)])
        if args.history:
            simulate_history(db, depot, args.history)
        today_orders(db, depot)
        if args.network:
            try:
                from app.services.network.seed import seed_network
                seed_network(db, history_days=args.network_history, warm_up=True)
            except ImportError:
                log.info("network module seed not available")
        if args.live:
            live_plan(db, depot)
        print("Seed complete. Log in with admin@demo.local / demo1234 (see docs for other roles).")
    finally:
        db.close()


if __name__ == "__main__":
    main()
