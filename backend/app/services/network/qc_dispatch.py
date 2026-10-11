"""Continuous rider assignment and batching (LG-FR-102) and rider rebalancing (LG-FR-105)."""
from __future__ import annotations

import itertools
import logging
import math
from collections import defaultdict
from datetime import datetime, timedelta

from ortools.graph.python import linear_sum_assignment
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import to_local, utcnow
from app.models import Driver, QcBatch, QcOrder, RiderState, Site
from app.services import geo
from app.services.routing_engine import routing

log = logging.getLogger("app.qc_dispatch")
READY_LOOKAHEAD_MIN = 4
BEARING_TOLERANCE = 50.0


def _travel_matrix(points: list[tuple[float, float]], now: datetime):
    m = routing.matrix(points, "motorbike", depart_at=now)
    return m.durations, m.distances


def _best_sequence(site: Site, orders: list[QcOrder], dur, dist, idx: dict[str, int], depart_s: float):
    """Brute-force (≤3! = 6 permutations) the drop order; returns (seq, finish offsets, distance, feasible)."""
    best = None
    for perm in itertools.permutations(orders):
        t = depart_s
        prev = 0
        d = 0
        etas = {}
        for o in perm:
            j = idx[o.id]
            t += float(dur[prev, j]) + 120  # 2 min handover per drop
            d += int(dist[prev, j])
            etas[o.id] = t
            prev = j
        d += int(dist[prev, 0])
        back = t + float(dur[prev, 0])
        if best is None or (d, back) < (best[2], best[3]):
            best = (list(perm), etas, d, back)
    return best


def dispatch_site(db: Session, site: Site, now: datetime | None = None) -> list[QcBatch]:
    now = now or utcnow()
    for r in db.scalars(select(RiderState).where(RiderState.site_id == site.id, RiderState.status == "returning",
                                                 RiderState.available_at <= now)):
        r.status, r.lat, r.lng = "idle", site.lat, site.lng
    riders = list(db.scalars(select(RiderState).where(RiderState.site_id == site.id, RiderState.status == "idle")
                             .order_by(RiderState.available_at)))
    horizon = now + timedelta(minutes=READY_LOOKAHEAD_MIN)
    orders = [o for o in db.scalars(select(QcOrder).where(
        QcOrder.dark_store_id == site.id, QcOrder.status.in_(("allocated", "picking", "ready")),
        QcOrder.rider_id.is_(None)).order_by(QcOrder.promised_at))
        if o.status == "ready" or (o.ready_eta_at and o.ready_eta_at <= horizon)]
    if not riders or not orders:
        db.commit()
        return []
    pts = [(site.lat, site.lng)] + [(o.lat, o.lng) for o in orders]
    dur, dist = _travel_matrix(pts, now)
    idx = {o.id: i + 1 for i, o in enumerate(orders)}
    bearing = {o.id: geo.bearing_deg(site.lat, site.lng, o.lat, o.lng) for o in orders}
    remaining = list(orders)
    batches: list[tuple[list[QcOrder], dict, int, float]] = []
    max_batch = max(1, settings.qc_batch_max)
    while remaining and len(batches) < len(riders):
        seed = remaining.pop(0)
        group = [seed]
        ready_at = max((o.ready_eta_at or now) for o in group)
        for cand in sorted(remaining, key=lambda o: geo.angle_diff(bearing[o.id], bearing[seed.id])):
            if len(group) >= max_batch:
                break
            if geo.angle_diff(bearing[cand.id], bearing[seed.id]) > BEARING_TOLERANCE:
                break
            trial = group + [cand]
            depart = max(now, max((o.ready_eta_at or now) for o in trial))
            seq, etas, d, back = _best_sequence(site, trial, dur, dist, idx, (depart - now).total_seconds())
            if all(now + timedelta(seconds=etas[o.id]) <= o.promised_at for o in trial):
                group = trial
                remaining.remove(cand)
        depart = max(now, max((o.ready_eta_at or now) for o in group))
        seq, etas, d, back = _best_sequence(site, group, dur, dist, idx, (depart - now).total_seconds())
        batches.append((seq, etas, d, back))
        _ = ready_at
    # rider ↔ batch assignment (OR-Tools linear sum assignment): longest-idle riders take the most urgent work
    n_r, n_b = len(riders), len(batches)
    assign = linear_sum_assignment.SimpleLinearSumAssignment()
    # left = batches (each must get a rider), right = riders (n_b <= n_r by construction)
    for j in range(n_b):
        urgency = max(0.0, (batches[j][0][0].promised_at - now).total_seconds() / 60) if batches[j][0] else 0.0
        for i, r in enumerate(riders):
            idle_min = min(60.0, max(0.0, (now - (r.available_at or now)).total_seconds() / 60))
            rider_pos = (r.lat, r.lng) if r.lat is not None else (site.lat, site.lng)
            dist_km = geo.haversine_m(rider_pos[0], rider_pos[1], site.lat, site.lng) / 1000
            # fairness: longest-idle rider takes the most urgent batch; riders away from the store cost more
            cost = int(100 * dist_km + (60 - idle_min) * (60 - min(60.0, urgency)) + 1)
            assign.add_arc_with_cost(j, i, cost)
    for j in range(n_b, n_r):  # the solver needs a square problem: dummy batches keep spare riders idle
        for i in range(n_r):
            assign.add_arc_with_cost(j, i, 0)
    created: list[QcBatch] = []
    if n_b and assign.solve() == assign.OPTIMAL:
        for j in range(n_b):
            i = assign.right_mate(j)
            if i < 0 or i >= n_r:
                continue
            seq, etas, d, back = batches[j]
            rider = riders[i]
            b = QcBatch(site_id=site.id, rider_id=rider.driver_id, order_ids=[o.id for o in seq],
                        sequence=[o.id for o in seq], status="assigned", est_return_at=now + timedelta(seconds=back),
                        total_distance_m=int(d))
            db.add(b)
            db.flush()
            for o in seq:
                o.rider_id, o.batch_id, o.status = rider.driver_id, b.id, ("assigned" if o.status == "ready" else o.status)
                o.eta_at = now + timedelta(seconds=etas[o.id])
            rider.status, rider.batch_id, rider.available_at = "assigned", b.id, now + timedelta(seconds=back)
            rider.orders_today = (rider.orders_today or 0) + len(seq) if rider.counter_date == now.date() else len(seq)
            rider.counter_date = now.date()
            created.append(b)
    db.commit()
    if created:
        bus.publish("qc.updated", None, {"site_id": site.id})
    return created


def dispatch_all(db: Session) -> int:
    n = 0
    for site in db.scalars(select(Site).where(Site.kind == "dark_store", Site.is_active.is_(True))):
        try:
            n += len(dispatch_site(db, site))
        except Exception:
            db.rollback()
            log.exception("dispatch failed for %s", site.code)
    return n


def set_rider_status(db: Session, driver: Driver, status: str, site_id: str | None, location) -> RiderState:
    st = db.get(RiderState, driver.id)
    if st is None:
        st = RiderState(driver_id=driver.id, site_id=site_id or driver.home_site_id)
        db.add(st)
    if status == "offline" and st.batch_id:
        from app.core.errors import conflict
        raise conflict("conflict", "rider has an active batch")
    if site_id:
        st.site_id = site_id
    st.site_id = st.site_id or driver.home_site_id
    if st.site_id is None:
        from app.core.errors import AppError
        raise AppError(422, "validation_error", "rider needs a dark store (site_id)",
                       {"fields": [{"loc": ["site_id"], "msg": "required"}]})
    now = utcnow()
    if status == "idle" and st.status == "offline":
        st.online_since = now
    st.status = status
    st.available_at = now
    if location is not None:
        st.lat, st.lng = location.lat, location.lng
    db.commit()
    bus.publish("qc.updated", None, {"site_id": st.site_id})
    return st


def rider_status_out(db: Session, st: RiderState) -> dict:
    d = db.get(Driver, st.driver_id)
    order_ids = list(db.scalars(select(QcOrder.id).where(QcOrder.batch_id == st.batch_id))) if st.batch_id else []
    today = utcnow().date()
    return {"driver_id": st.driver_id, "name": d.name if d else "", "site_id": st.site_id, "status": st.status,
            "location": {"lat": st.lat, "lng": st.lng} if st.lat is not None else None, "batch_id": st.batch_id,
            "order_ids": order_ids, "orders_today": st.orders_today if st.counter_date == today else 0,
            "online_since": st.online_since.isoformat().replace("+00:00", "Z") if st.online_since else None}


def rebalance(db: Session, horizon_min: int = 60) -> dict:
    """Move idle riders from surplus to deficit dark stores ahead of predicted peaks (LG-FR-105)."""
    now = utcnow()
    local = to_local(now, "Asia/Jakarta")
    sites = list(db.scalars(select(Site).where(Site.kind == "dark_store", Site.is_active.is_(True))))
    since = now - timedelta(days=28)
    hist = defaultdict(int)
    for site_id, created in db.execute(select(QcOrder.dark_store_id, QcOrder.created_at).where(
            QcOrder.created_at >= since, QcOrder.dark_store_id.is_not(None))):
        lc = to_local(created, "Asia/Jakarta")
        if lc.weekday() == local.weekday() and lc.hour in {(local + timedelta(minutes=k)).hour for k in range(0, horizon_min, 30)}:
            hist[site_id] += 1
    riders = list(db.scalars(select(RiderState).where(RiderState.status != "offline")))
    by_site = defaultdict(list)
    for r in riders:
        by_site[r.site_id].append(r)
    forecast, needs = [], {}
    for s in sites:
        expected = hist.get(s.id, 0) / 4.0  # average over the last 4 same weekdays
        open_now = db.scalar(select(func.count(QcOrder.id)).where(QcOrder.dark_store_id == s.id,
                                                                  QcOrder.status.in_(("allocated", "picking", "ready")))) or 0
        expected += open_now
        needed = math.ceil(expected * 25 / max(15, horizon_min) / 1.4) if expected else 0
        now_n = len(by_site.get(s.id, []))
        needs[s.id] = needed - now_n
        forecast.append({"site_id": s.id, "site_code": s.code, "expected_orders": round(expected, 1),
                         "riders_now": now_n, "riders_needed": needed})
    deficits = sorted([s for s in sites if needs[s.id] > 0], key=lambda s: -needs[s.id])
    moves = []
    for target in deficits:
        donors = sorted([s for s in sites if needs[s.id] < 0], key=lambda s: geo.haversine_m(s.lat, s.lng, target.lat, target.lng))
        for donor in donors:
            if needs[target.id] <= 0:
                break
            dist = geo.haversine_m(donor.lat, donor.lng, target.lat, target.lng)
            if dist > 6000:
                continue
            for r in [r for r in by_site.get(donor.id, []) if r.status == "idle"]:
                if needs[donor.id] >= 0 or needs[target.id] <= 0:
                    break
                d = db.get(Driver, r.driver_id)
                moves.append({"driver_id": r.driver_id, "name": d.name if d else "", "from_site_id": donor.id,
                              "to_site_id": target.id, "distance_km": round(dist / 1000, 2),
                              "reason_code": "rider_shortage",
                              "reason": t("rebalance.reason", site=target.code, n=needs[target.id])})
                by_site[donor.id].remove(r)
                needs[donor.id] += 1
                needs[target.id] -= 1
    return {"moves": moves, "forecast": forecast}


def apply_rebalance(db: Session, moves: list) -> int:
    n = 0
    for mv in moves:
        st = db.get(RiderState, mv.driver_id)
        if st is None or st.status != "idle" or db.get(Site, mv.to_site_id) is None:
            continue
        st.site_id = mv.to_site_id
        n += 1
    db.commit()
    bus.publish("qc.updated", None, {"site_id": None})
    return n
