"""Dynamic re-optimization with change control (LG-FR-30..35, 42).

Every disruption produces a `ReoptEvent` holding a concrete proposal (new open sequences per route) and the
diff a dispatcher sees. Change control (LG-FR-33): ≤ N touched stops → applied automatically; larger changes,
driver unavailability and breakdowns need dispatcher approval; a driver's next stop is frozen within 10 minutes
of arrival (enforced by the live context). Proposals carry the route versions they were computed from, so a
stale proposal can never overwrite newer changes.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import AppError, conflict
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import local_date, local_midnight_utc, today_local, utcnow
from app.models import (
    AuditLog,
    Depot,
    Driver,
    Order,
    ReoptEvent,
    Route,
    RouteStop,
    ServiceType,
    Shift,
    TrafficIncident,
    Vehicle,
    VehicleState,
)
from app.services import geo
from app.services.alerts import open_alert, resolve_alerts
from app.services.driver_notify import notify_driver
from app.services.planning.builder import LiveContext, build_live_context, live_problem, order_stops
from app.services.planning.insertion import (
    best_insertion,
    current_sequences,
    improve_sequence,
    make_transfer_stop,
    simulate_vehicle,
    travel_table,
)
from app.services.planning.model import Problem, PRoute, PStop
from app.services.planning.persist import retime_route, snapshot_version
from app.services.planning.simulate import objective
from app.services.serializers import reopt_out

log = logging.getLogger("app.reopt")
ALWAYS_APPROVE = {"driver_unavailable", "vehicle_breakdown", "manual"}


@dataclass
class Draft:
    trigger: str
    trigger_ref: str | None
    ctx: LiveContext
    problem: Problem
    before: dict[str, list[PStop]]
    after: dict[str, list[PStop]] = field(default_factory=dict)
    removed: set[str] = field(default_factory=set)              # route stop ids removed for good
    unassigned_order_ids: list[str] = field(default_factory=list)
    cancel_route_ids: list[str] = field(default_factory=list)
    force_apply: set[str] = field(default_factory=set)          # removals applied regardless of approval
    info: dict = field(default_factory=dict)                    # explanation context
    started: float = field(default_factory=time.monotonic)


# ======================================================================================== helpers

def _live_today(db: Session, depot: Depot, now: datetime | None = None) -> LiveContext:
    now = now or utcnow()
    return build_live_context(db, depot, today_local(depot.timezone), now)


def _key_of_route(ctx: LiveContext, route_id: str) -> str | None:
    for k, lr in ctx.routes.items():
        if lr.route.id == route_id:
            return k
    return None


def _lis_indices(values: list[int]) -> set[int]:
    """Indices (into `values`) of one longest increasing subsequence."""
    import bisect
    tails: list[int] = []
    tails_idx: list[int] = []
    prev = [-1] * len(values)
    for i, v in enumerate(values):
        pos = bisect.bisect_left(tails, v)
        if pos == len(tails):
            tails.append(v)
            tails_idx.append(i)
        else:
            tails[pos] = v
            tails_idx[pos] = i
        prev[i] = tails_idx[pos - 1] if pos > 0 else -1
    out: set[int] = set()
    k = tails_idx[-1] if tails_idx else -1
    while k >= 0:
        out.add(k)
        k = prev[k]
    return out


def compute_changes(draft: Draft, etas_after: dict[str, datetime | None]) -> list[dict]:
    ctx = draft.ctx
    route_of = {k: lr.route for k, lr in ctx.routes.items()}
    before_pos = {s.id: (k, i) for k, seq in draft.before.items() for i, s in enumerate(seq)}
    after_seqs = {k: draft.after.get(k, draft.before.get(k, [])) for k in set(draft.before) | set(draft.after)}
    after_pos = {s.id: (k, i) for k, seq in after_seqs.items() for i, s in enumerate(seq)}
    stop_by_id = {s.id: s for seq in list(draft.before.values()) + list(after_seqs.values()) for s in seq}

    def order_ref(sid: str) -> tuple[str | None, str | None]:
        rs = ctx.stop_index.get(sid)
        if rs is not None and rs.order is not None:
            return rs.order_id, rs.order.external_ref
        ps = stop_by_id.get(sid)
        oid = (ps.meta.get("order_id") if ps else None) or (ps.order_ids[0] if ps and ps.order_ids else None)
        return oid, draft.info.get("order_refs", {}).get(oid, oid)

    changes: list[dict] = []

    def add(sid, change, fk, tk):
        oid, ref = order_ref(sid)
        rs = ctx.stop_index.get(sid)
        changes.append({
            "route_stop_id": sid if rs is not None else None, "order_id": oid, "order_ref": ref, "change": change,
            "from_route_id": route_of[fk].id if fk else None, "to_route_id": route_of[tk].id if tk else None,
            "from_driver_name": route_of[fk].driver.name if fk else None,
            "to_driver_name": route_of[tk].driver.name if tk else None,
            "from_sequence": (before_pos[sid][1] + 1) if sid in before_pos else None,
            "to_sequence": (after_pos[sid][1] + 1) if sid in after_pos else None,
            "eta_before": rs.eta.isoformat().replace("+00:00", "Z") if rs is not None and rs.eta else None,
            "eta_after": etas_after.get(sid).isoformat().replace("+00:00", "Z") if etas_after.get(sid) else None,
        })

    for sid in list(dict.fromkeys(list(before_pos) + list(after_pos))):
        b, a = before_pos.get(sid), after_pos.get(sid)
        if b is None:
            add(sid, "added", None, a[0])
        elif a is None:
            add(sid, "removed", b[0], None)
        elif a[0] != b[0]:
            add(sid, "moved_route", b[0], a[0])
    for k, seq in after_seqs.items():
        common = [s.id for s in seq if s.id in before_pos and before_pos[s.id][0] == k]
        idx = [before_pos[sid][1] for sid in common]
        keep = _lis_indices(idx)
        for i, sid in enumerate(common):
            if i not in keep:
                add(sid, "resequenced", k, k)
    return changes


def _touched(before: list[PStop], after: list[PStop]) -> int:
    """Stops a change touches on one route, counted like compute_changes: added + removed + resequenced."""
    pos = {s.id: i for i, s in enumerate(before)}
    after_ids = [s.id for s in after]
    added = sum(1 for sid in after_ids if sid not in pos)
    removed = len(set(pos) - set(after_ids))
    common = [pos[sid] for sid in after_ids if sid in pos]
    return added + removed + len(common) - len(_lis_indices(common))


def _simulate_all(draft: Draft, seqs: dict[str, list[PStop]]) -> tuple[dict[str, PRoute], dict[str, datetime | None]]:
    out: dict[str, PRoute] = {}
    etas: dict[str, datetime | None] = {}
    for k, seq in seqs.items():
        lr = draft.ctx.routes[k]
        table = travel_table(draft.problem, lr.vehicle, seq)
        r = simulate_vehicle(lr, seq, table)
        out[k] = r
        for tm in r.timings:
            etas[tm.stop_id] = draft.ctx.at(tm.service_start)
    return out, etas


def _new_stop_spec(ps: PStop, orders: dict[str, Order]) -> dict:
    oid = ps.meta.get("order_id") or (ps.order_ids[0] if ps.order_ids else None)
    o = orders.get(oid) if oid else None
    return {"kind": ps.meta.get("kind", ps.kind), "order_id": oid, "lat": ps.lat, "lng": ps.lng, "address": ps.address,
            "area_name": ps.area, "service_time_s": ps.service_s, "weight_kg": ps.weight, "volume_m3": ps.volume,
            "parcel_count": ps.parcels, "cod_amount": (o.cod_amount if o and ps.kind == "delivery" else 0),
            "pair_with": ps.pair_with, "pair_role": ps.pair_role, "load_origin": ps.load_origin,
            "transfer_order_ids": ps.meta.get("transfer_order_ids", [])}


def finalize(db: Session, draft: Draft, user: str | None = None, extra_orders: dict[str, Order] | None = None) -> ReoptEvent:
    """Turn a draft into a ReoptEvent and apply it immediately when change control allows."""
    ctx = draft.ctx
    changed = {k for k in draft.after if [s.id for s in draft.after[k]] != [s.id for s in draft.before.get(k, [])]}
    before_routes, _ = _simulate_all(draft, {k: draft.before.get(k, []) for k in changed})
    after_routes, etas_after = _simulate_all(draft, {k: draft.after[k] for k in changed})
    changes = compute_changes(draft, etas_after)
    touched = len(changes)
    orders = dict(extra_orders or {})
    existing_ids = set(ctx.stop_index)
    new_specs = {s.id: _new_stop_spec(s, orders) for k in changed for s in draft.after[k] if s.id not in existing_ids}
    trig = draft.trigger
    requires = trig in ALWAYS_APPROVE or touched > settings.reopt_auto_apply_max_stops
    status = "pending_approval" if requires else "auto_applied"
    if not changed and not draft.removed and not draft.cancel_route_ids:
        status = "no_change" if not draft.unassigned_order_ids else "failed"
        requires = False
    event = ReoptEvent(
        depot_id=ctx.depot.id, date=ctx.date, trigger=trig, trigger_ref=draft.trigger_ref, status=status,
        touched_stops=touched, requires_approval=requires, changes=changes,
        unassigned_order_ids=draft.unassigned_order_ids,
        cost_before=int(sum(r.cost + r.late_cost for r in before_routes.values())),
        cost_after=int(sum(r.cost + r.late_cost for r in after_routes.values())),
        distance_before_m=int(sum(r.distance_m for r in before_routes.values())),
        distance_after_m=int(sum(r.distance_m for r in after_routes.values())),
        late_before=int(sum(r.late_stops for r in before_routes.values())),
        late_after=int(sum(r.late_stops for r in after_routes.values())),
        compute_ms=int((time.monotonic() - draft.started) * 1000),
        base_versions={ctx.routes[k].route.id: ctx.routes[k].route.version for k in ctx.routes
                       if k in changed or ctx.routes[k].route.id in draft.cancel_route_ids},
        proposal={"routes": {ctx.routes[k].route.id: [s.id for s in draft.after[k]] for k in changed},
                  "new_stops": new_specs, "removed": sorted(draft.removed), "cancel_routes": draft.cancel_route_ids,
                  "unassigned": draft.unassigned_order_ids},
        context={k: v for k, v in draft.info.items() if k != "order_refs"},
        expires_at=utcnow() + timedelta(minutes=settings.proposal_ttl_min) if requires else None,
    )
    from app.services.explain import reroute_explanation_template, schedule_llm_explanation
    event.explanation, event.explanation_source = reroute_explanation_template(event), "template"
    db.add(event)
    db.flush()
    if status == "auto_applied":
        apply_event(db, event, user or "system", auto=True)
    elif status == "pending_approval":
        open_alert(db, ctx.depot.id, "reopt_pending", "reopt_event", event.id, t("alert.reopt_pending"),
                   event.explanation or "", severity="warning", data={"trigger": trig, "touched": touched})
    if draft.unassigned_order_ids:
        for oid in draft.unassigned_order_ids:
            o = db.get(Order, oid)
            if o is not None:
                open_alert(db, ctx.depot.id, "unassigned_urgent", "order", oid,
                           t("alert.unassigned_urgent", ref=o.external_ref), "", severity="critical")
    db.commit()
    bus.publish("reopt.created", ctx.depot.id, reopt_out(event))
    schedule_llm_explanation(event.id)
    return event


# ======================================================================================== apply / decide

def apply_event(db: Session, event: ReoptEvent, user: str, auto: bool = False) -> ReoptEvent:
    prop = event.proposal or {}
    for rid, ver in (event.base_versions or {}).items():
        r = db.get(Route, rid)
        if r is None or r.version != ver or r.status not in ("published", "in_progress"):
            event.status = "superseded"
            event.decided_at = utcnow()
            db.flush()
            raise conflict("stale_proposal")
    created: dict[str, RouteStop] = {}
    touched_routes: dict[str, Route] = {}
    for ref, spec in (prop.get("new_stops") or {}).items():
        o = db.get(Order, spec["order_id"]) if spec.get("order_id") else None
        rs = RouteStop(route_id=None, order_id=spec.get("order_id"), kind=spec["kind"], sequence=0, status="pending",
                       lat=spec["lat"], lng=spec["lng"], address=spec.get("address") or "",
                       area_name=spec.get("area_name"), service_time_s=int(spec.get("service_time_s") or 300),
                       weight_kg=spec.get("weight_kg") or 0, volume_m3=spec.get("volume_m3") or 0,
                       parcel_count=int(spec.get("parcel_count") or 0), cod_amount=int(spec.get("cod_amount") or 0),
                       window_start=(o.pickup_window_start if spec["kind"] == "pickup" else o.window_start) if o else None,
                       window_end=(o.pickup_window_end if spec["kind"] == "pickup" else o.window_end) if o else None,
                       deadline=o.deadline if (o and spec["kind"] == "delivery") else None,
                       data={k: v for k, v in {"pair_role": spec.get("pair_role"),
                                                "transfer_order_ids": spec.get("transfer_order_ids") or None,
                                                "reload": spec["kind"] == "depot_reload" or None}.items() if v})
        created[ref] = rs
    all_refs = {ref for refs in (prop.get("routes") or {}).values() for ref in refs}
    removed_ids = set(prop.get("removed") or [])
    for rid, refs in (prop.get("routes") or {}).items():
        route = db.get(Route, rid)
        touched_routes[rid] = route
        current = sorted(route.stops, key=lambda s: s.sequence)
        # untouched stops (done, frozen) stay in front in their current order; the proposal covers the rest
        seq = [s for s in current if s.id not in all_refs and s.id not in removed_ids]
        for ref in refs:
            if ref in created:
                rs = created[ref]
                if rs.route_id is None:
                    rs.route_id = rid
                    db.add(rs)
                seq.append(rs)
            else:
                rs = db.get(RouteStop, ref)
                if rs is None:
                    continue
                if rs.route_id != rid:
                    touched_routes.setdefault(rs.route_id, db.get(Route, rs.route_id))
                    rs.route_id = rid
                seq.append(rs)
        db.flush()
        for i, rs in enumerate(seq, start=1):
            rs.sequence = i
    db.flush()
    # P&D / transfer links
    for ref, spec in (prop.get("new_stops") or {}).items():
        rs = created[ref]
        if spec.get("pair_with") and spec["pair_with"] in created:
            rs.data = {**(rs.data or {}), "pair_stop_id": created[spec["pair_with"]].id}
        if spec.get("load_origin", "").startswith("pickup:"):
            src = spec["load_origin"].split(":", 1)[1]
            target = created.get(src) or db.get(RouteStop, src)
            if target is not None:
                rs.data = {**(rs.data or {}), "pair_stop_id": target.id, "pair_role": "delivery"}
    # transferred deliveries reference their transfer pickup
    for ref, spec in (prop.get("new_stops") or {}).items():
        if spec["kind"] == "transfer_pickup":
            t_stop = created[ref]
            for oid in spec.get("transfer_order_ids") or []:
                d = db.scalar(select(RouteStop).where(RouteStop.order_id == oid, RouteStop.kind == "delivery",
                                                      RouteStop.status.in_(("pending", "en_route"))))
                if d is not None:
                    d.data = {**(d.data or {}), "pair_stop_id": t_stop.id, "pair_role": "delivery", "transfer": True}
    # removals
    for sid in prop.get("removed") or []:
        rs = db.get(RouteStop, sid)
        if rs is not None and rs.status in ("pending", "en_route", "arrived"):
            rs.status = "cancelled"
            touched_routes.setdefault(rs.route_id, db.get(Route, rs.route_id))
    # cancelled routes (driver unavailable / breakdown)
    for rid in prop.get("cancel_routes") or []:
        r = db.get(Route, rid)
        if r is None:
            continue
        has_done = any(s.status in ("completed", "failed") for s in r.stops)
        r.status = "completed" if has_done else "cancelled"
        r.completed_at = utcnow()
        touched_routes.pop(rid, None)
        notify_driver(db, r.driver_id, "route_changed", "Rute dihentikan", event.explanation or "", r.version + 1)
        r.version += 1
    # orders
    for spec in (prop.get("new_stops") or {}).values():
        if spec.get("order_id") and spec["kind"] in ("delivery", "pickup"):
            o = db.get(Order, spec["order_id"])
            if o is not None and o.status in ("pending",):
                o.status = "assigned"
    for oid in prop.get("unassigned") or []:
        o = db.get(Order, oid)
        if o is not None and o.status in ("assigned", "out_for_delivery"):
            o.status = "pending"
    db.flush()
    for route in list(touched_routes.values()):
        if route is None or route.status not in ("published", "in_progress"):
            continue
        db.expire(route, ["stops"])
        retime_route(db, route)
        snapshot_version(db, route, event.trigger, event.id)
        for s in route.stops:
            if s.order_id and route.status == "in_progress":
                o = db.get(Order, s.order_id)
                if o is not None and o.status == "assigned":
                    o.status = "out_for_delivery"
        notify_driver(db, route.driver_id, "route_changed", "Rute diubah", event.explanation or "", route.version)
    event.status = "auto_applied" if auto else "approved"
    event.decided_at = utcnow()
    event.decided_by = user
    resolve_alerts(db, "reopt_pending", event.id)
    db.add(AuditLog(actor=user, action=f"reopt.{event.status}", entity_type="reopt_event", entity_id=event.id,
                    data={"trigger": event.trigger, "touched": event.touched_stops}))
    db.flush()
    for route in touched_routes.values():
        if route is not None:
            bus.publish("route.updated", route.depot_id, {"route_id": route.id, "version": route.version,
                                                          "status": route.status})
    for rid in prop.get("cancel_routes") or []:
        r = db.get(Route, rid)
        if r is not None:
            bus.publish("route.updated", r.depot_id, {"route_id": r.id, "version": r.version, "status": r.status})
    try:
        from app.services.eta.engine import refresh_routes
        refresh_routes(db, [rid for rid in touched_routes if rid])
    except Exception:
        log.exception("ETA refresh after apply failed")
    return event


def approve(db: Session, event: ReoptEvent, user: str, note: str | None = None) -> ReoptEvent:
    if event.status != "pending_approval":
        raise conflict("conflict", "proposal is not pending")
    if event.expires_at and event.expires_at < utcnow():
        event.status = "expired"
        db.commit()
        raise conflict("stale_proposal")
    event.decision_note = note
    try:
        apply_event(db, event, user)
    except AppError:
        db.commit()
        bus.publish("reopt.updated", event.depot_id, reopt_out(event))
        raise
    db.commit()
    bus.publish("reopt.updated", event.depot_id, reopt_out(event))
    return event


def reject(db: Session, event: ReoptEvent, user: str, note: str | None = None) -> ReoptEvent:
    if event.status != "pending_approval":
        raise conflict("conflict", "proposal is not pending")
    event.status, event.decided_at, event.decided_by, event.decision_note = "rejected", utcnow(), user, note
    # removals that must happen anyway (e.g. cancelled order) were applied at creation time
    if event.trigger in ("driver_unavailable", "vehicle_breakdown"):
        # without approval the orphan stops stay on the unavailable route: tell the dispatcher clearly
        open_alert(db, event.depot_id, "driver_report", "reopt_event", event.id,
                   t("alert.driver_report", kind=event.trigger), "Usulan ditolak: stop belum dipindahkan",
                   severity="critical")
    resolve_alerts(db, "reopt_pending", event.id)
    db.add(AuditLog(actor=user, action="reopt.rejected", entity_type="reopt_event", entity_id=event.id,
                    data={"note": note}))
    db.commit()
    bus.publish("reopt.updated", event.depot_id, reopt_out(event))
    return event


def expire_proposals(db: Session) -> int:
    n = 0
    for e in db.scalars(select(ReoptEvent).where(ReoptEvent.status == "pending_approval",
                                                 ReoptEvent.expires_at < utcnow())):
        e.status = "expired"
        resolve_alerts(db, "reopt_pending", e.id)
        bus.publish("reopt.updated", e.depot_id, reopt_out(e))
        n += 1
    if n:
        db.commit()
    return n


def _supersede_pending(db: Session, route_ids: set[str]) -> None:
    """A new change on a route makes older pending proposals for that route stale."""
    for e in db.scalars(select(ReoptEvent).where(ReoptEvent.status == "pending_approval")):
        if route_ids & set((e.base_versions or {}).keys()):
            e.status = "superseded"
            resolve_alerts(db, "reopt_pending", e.id)
            bus.publish("reopt.updated", e.depot_id, reopt_out(e))


# ======================================================================================== triggers

def handle_new_order(db: Session, order: Order, trigger: str = "new_order") -> ReoptEvent | None:
    """LG-FR-30: insert an urgent order into the best feasible live route within the time budget."""
    depot = db.get(Depot, order.depot_id)
    st = db.get(ServiceType, order.service_type)
    if depot is None or st is None or not st.dynamic_insertion or order.status != "pending":
        return None
    if order.plan_date != today_local(depot.timezone) or order.drop_lat is None:
        return None
    ctx = _live_today(db, depot)
    if not ctx.routes:
        return None
    problem = live_problem(ctx, db)
    origin = ctx.origin
    new = order_stops(order, st, origin, local_midnight_utc(ctx.date + timedelta(days=1), depot.timezone), ctx.now,
                      id_prefix="o")
    for s in new:
        s.unserved_penalty = st.unserved_penalty * 100
        if s.load_origin == "depot":
            s.allowed_vehicles = None  # departed vehicles get a reload visit in best_insertion
    problem.stops.extend(new)
    seqs = current_sequences(ctx, problem)
    draft = Draft(trigger, order.external_ref, ctx, problem, before=seqs,
                  info={"order_refs": {order.id: order.external_ref}, "area": order.drop_area_name})
    cand = best_insertion(ctx, problem, new, depot_reload_s=(depot.dock_minutes_per_vehicle or 10) * 60,
                          budget_s=settings.reopt_time_budget_s, sequences=seqs)
    if cand is None:
        draft.unassigned_order_ids = [order.id]
        return finalize(db, draft, extra_orders={order.id: order})
    lr = ctx.routes[cand.vehicle_key]
    table = travel_table(problem, lr.vehicle, cand.sequence)
    improved, _ = improve_sequence(lr, cand.sequence, table, budget_s=1.0)
    before_seq = seqs.get(cand.vehicle_key, [])
    limit = settings.reopt_auto_apply_max_stops
    if _touched(before_seq, improved) > limit >= _touched(before_seq, cand.sequence):
        # change control: an extra re-ordering must not turn an automatic insertion into one that waits for a
        # dispatcher; the urgent order goes out now with fewer reroutes (a manual re-optimization can still follow)
        improved = cand.sequence
    draft.after[cand.vehicle_key] = improved
    draft.info["to_driver"] = lr.route.driver.name
    _supersede_pending(db, {lr.route.id})
    return finalize(db, draft, extra_orders={order.id: order})


def handle_cancellation(db: Session, order: Order, user: str) -> ReoptEvent | None:
    """LG-FR-31: remove the stop now (always), then re-sequence the route under change control."""
    stops = list(db.scalars(select(RouteStop).where(RouteStop.order_id == order.id,
                                                    RouteStop.status.in_(("pending", "en_route", "arrived")))))
    if not stops:
        return None
    route = stops[0].route
    if route.status not in ("published", "in_progress"):
        for s in stops:
            s.status = "cancelled"
        if route.status == "draft":
            db.flush()
        return None
    depot = db.get(Depot, route.depot_id)
    on_board = route.status == "in_progress" and any(s.kind == "delivery" for s in stops)
    for s in stops:
        s.status = "cancelled"
        s.data = {**(s.data or {}), "cancel_reason": order.cancel_reason, "return_to_depot": on_board}
    route.version += 1  # removal is applied immediately (not subject to approval)
    snapshot_version(db, route, "cancellation", bump=False)
    notify_driver(db, route.driver_id, "stop_removed", "Order dibatalkan",
                  f"Stop {order.external_ref} dibatalkan" + (" — bawa paket kembali ke depot" if on_board else ""),
                  route.version)
    db.flush()
    db.expire(route, ["stops"])
    retime_route(db, route)
    db.flush()
    bus.publish("route.updated", route.depot_id, {"route_id": route.id, "version": route.version, "status": route.status})
    ctx = build_live_context(db, depot, route.date, utcnow(), route_ids=[route.id])
    key = _key_of_route(ctx, route.id)
    if key is None:
        db.commit()
        return None
    problem = live_problem(ctx, db, only_vehicles={key})
    seqs = current_sequences(ctx, problem)
    lr = ctx.routes[key]
    table = travel_table(problem, lr.vehicle, seqs[key])
    improved, _ = improve_sequence(lr, seqs[key], table, budget_s=1.5)
    draft = Draft("cancellation", order.external_ref, ctx, problem, before=seqs,
                  info={"order_refs": {order.id: order.external_ref}, "area": order.drop_area_name})
    if [s.id for s in improved] != [s.id for s in seqs[key]]:
        draft.after[key] = improved
    return finalize(db, draft, user)


def _expected_finish(rs: RouteStop) -> datetime | None:
    if rs.eta is not None:
        return rs.eta + timedelta(seconds=rs.service_time_s or 0)
    return rs.planned_departure


def _rescue_orphans(db: Session, depot: Depot, route: Route, trigger: str, location: tuple[float, float] | None,
                    ref: str, keep_until: datetime | None = None, info: dict | None = None) -> ReoptEvent:
    """LG-FR-32: reassign the remaining stops of an unavailable driver / broken vehicle to nearby drivers.

    With `keep_until` the driver keeps the stops they finish before that time (the route stays live) and only the
    later ones move; on a route already under way their parcels are handed over at the last kept stop."""
    ctx = _live_today(db, depot)
    key = _key_of_route(ctx, route.id)
    others = {k for k in ctx.routes if k != key}
    # receivers are the other live routes only: the emptied route would otherwise look nearest and cheapest
    rescue_ctx = LiveContext(ctx.depot, ctx.date, ctx.origin, ctx.now, {k: ctx.routes[k] for k in others},
                             ctx.stop_index)
    problem = live_problem(ctx, db, only_vehicles=others)
    seqs = current_sequences(ctx, problem)
    open_rows = [s for s in sorted(route.stops, key=lambda s: s.sequence)
                 if s.status in ("pending", "en_route", "arrived") and s.kind in ("delivery", "pickup")]
    kept_rows: list[RouteStop] = []
    orphan_rows = open_rows
    if keep_until is not None:
        late = {s.id for s in open_rows if (_expected_finish(s) or keep_until + timedelta(seconds=1)) > keep_until}
        for s in open_rows:  # a pickup moves with its delivery
            partner = (s.data or {}).get("pair_stop_id")
            if s.id in late and partner:
                late.add(partner)
        kept_rows = [s for s in open_rows if s.id not in late]
        orphan_rows = [s for s in open_rows if s.id in late]
    departed = route.status == "in_progress"
    sts = {s.code: s for s in db.scalars(select(ServiceType))}
    from app.services.planning.builder import stop_from_route_stop
    origin = ctx.origin
    picked = {s.id for s in route.stops if s.kind in ("pickup", "transfer_pickup") and s.status == "completed"}
    kept = [stop_from_route_stop(rs, origin, sts, departed, key or "__keep__", picked) for rs in kept_rows]
    orphans: list[PStop] = []
    for rs in orphan_rows:
        ps = stop_from_route_stop(rs, origin, sts, departed, "__rescue__", picked)
        ps.allowed_vehicles = None
        ps.mandatory = False
        ps.pair_with = None if ps.pair_with and ps.pair_with not in {r.id for r in orphan_rows} else ps.pair_with
        orphans.append(ps)
    before = dict(seqs)
    if key is not None:  # diff shows the orphans moving away from the unavailable driver
        order = {rs.id: i for i, rs in enumerate(open_rows)}
        before[key] = sorted(kept + orphans, key=lambda s: order.get(s.id, 0))
    orphans.sort(key=lambda s: (s.deadline or 10**9))
    draft = Draft(trigger, ref, ctx, problem, before=before,
                  info={"driver": route.driver.name, "area": geo.area_name(*(location or (depot.lat, depot.lng))),
                        **(info or {})})
    if key is not None:
        draft.after[key] = list(kept)
    if not kept:
        draft.cancel_route_ids = [route.id]
    working = {k: list(v) for k, v in seqs.items() if k != key}
    transfer_point = location
    meet_after: int | None = None
    if departed and kept_rows:
        # the driver finishes the kept stops first; the handover happens at the last one
        transfer_point = (kept_rows[-1].lat, kept_rows[-1].lng)
        finish = _expected_finish(kept_rows[-1])
        meet_after = ctx.sec(finish) if finish is not None else None
    elif departed and transfer_point is None:
        state = db.get(VehicleState, route.vehicle_id)
        done = [s for s in route.stops if s.status in ("completed", "failed")]
        transfer_point = (state.lat, state.lng) if state and state.lat is not None else \
            ((done[-1].lat, done[-1].lng) if done else (depot.lat, depot.lng))
    transfers: dict[str, PStop] = {}
    receivers: dict[str, str] = {}
    for ps in orphans:
        if ps.kind == "pickup":
            continue  # handled with its delivery partner
        partner = next((p for p in orphans if p.id == ps.pair_with), None) if ps.pair_with else None
        if departed and ps.load_origin == "onboard":
            # parcel sits in the broken/abandoned vehicle: rescuer must visit the transfer point first
            best = None
            for k in others:
                lr = ctx.routes[k]
                if not ps.required_skills <= lr.vehicle.skills:
                    continue
                if ps.allowed_vehicle_types and lr.vehicle.vehicle_type not in ps.allowed_vehicle_types:
                    continue
                tstop = transfers.get(k)
                if tstop is None:
                    tstop = make_transfer_stop(transfer_point, k, 0, draft.info.get("area"))
                    if meet_after is not None:
                        tstop.tw_start = max(tstop.tw_start, meet_after)
                d = PStop(**{**ps.__dict__, "load_origin": f"pickup:{tstop.id}", "allowed_vehicles": None})
                seq = working[k]
                options = []
                if tstop.id in {s.id for s in seq}:
                    tpos = [s.id for s in seq].index(tstop.id)
                    options = [seq[:j] + [d] + seq[j:] for j in range(tpos + 1, len(seq) + 1)]
                else:
                    options = [seq[:i] + [tstop] + seq[i:j] + [d] + seq[j:]
                               for i in range(len(seq) + 1) for j in range(i, min(len(seq), i + 6) + 1)]
                table = travel_table(problem, lr.vehicle, seq + [tstop, d])
                base = objective(simulate_vehicle(lr, seq, table), lr.vehicle)
                for cand in options:
                    r = simulate_vehicle(lr, cand, table)
                    if r.violations:
                        continue
                    delta = objective(r, lr.vehicle) - base
                    if best is None or delta < best[0]:
                        best = (delta, k, cand, tstop)
            if best is None:
                draft.unassigned_order_ids.extend(ps.order_ids)
                continue
            _, k, cand, tstop = best
            tstop.parcels += ps.parcels
            tstop.meta.setdefault("transfer_order_ids", []).extend(ps.order_ids)
            transfers[k] = tstop
            working[k] = cand
            receivers[ps.id] = k
        else:
            new = [p for p in (partner, ps) if p is not None]
            cand = best_insertion(rescue_ctx, problem, new, (depot.dock_minutes_per_vehicle or 10) * 60, 10.0, working)
            if cand is None:
                draft.unassigned_order_ids.extend(ps.order_ids)
                continue
            working[cand.vehicle_key] = cand.sequence
            receivers[ps.id] = cand.vehicle_key
    for k, seq in working.items():
        if [s.id for s in seq] != [s.id for s in seqs.get(k, [])]:
            draft.after[k] = seq
    names = sorted({ctx.routes[k].route.driver.name for k in set(receivers.values())})
    draft.info["to_driver"] = ", ".join(names)
    for ps in orphans:
        if ps.id not in receivers and ps.kind == "delivery":
            draft.removed.add(ps.id)
    _supersede_pending(db, {route.id} | {ctx.routes[k].route.id for k in draft.after})
    return finalize(db, draft)


def handle_driver_unavailable(db: Session, driver: Driver, reason: str, user: str,
                              from_: datetime | None = None) -> ReoptEvent:
    """Now (or `from_` within 5 minutes): every remaining stop moves. A later `from_` today: the driver keeps the
    stops they finish before then, the rest move, and the shift ends at `from_`."""
    depot = db.get(Depot, driver.depot_id)
    today = today_local(depot.timezone)
    keep_until = from_ if from_ is not None and from_ > utcnow() + timedelta(minutes=5) else None
    if keep_until is not None and local_date(keep_until, depot.timezone) != today:
        raise AppError(422, "validation_error", "from must be later today (depot time)",
                       {"fields": [{"loc": ["from"], "msg": "must be today"}]})
    shift = db.scalar(select(Shift).where(Shift.driver_id == driver.id, Shift.date == today))
    route = db.scalar(select(Route).where(Route.driver_id == driver.id, Route.date == today,
                                          Route.status.in_(("published", "in_progress"))))

    def mark_shift() -> None:
        if shift is None:
            return
        shift.unavailable_reason = reason
        if keep_until is None:
            shift.status = "unavailable"
        else:
            shift.end_at = min(shift.end_at, keep_until)

    info = {"until": keep_until.isoformat()} if keep_until is not None else None
    if route is not None:
        event = _rescue_orphans(db, depot, route, "driver_unavailable", None, driver.name, keep_until, info)
        mark_shift()  # after the live context was built, so the route is part of the diff
        db.commit()
        return event
    mark_shift()
    db.flush()
    draft = Draft("driver_unavailable", driver.name, _live_today(db, depot), Problem(
        depot.id, depot.lat, depot.lng, depot.timezone, local_midnight_utc(today, depot.timezone), [], []), before={},
        info={"driver": driver.name, **(info or {})})
    return finalize(db, draft, user)


def handle_breakdown(db: Session, vehicle: Vehicle, reason: str, location: tuple[float, float] | None,
                     user: str, occurred_at: datetime | None = None) -> ReoptEvent:
    depot = db.get(Depot, vehicle.depot_id)
    today = today_local(depot.timezone)
    vehicle.status = "maintenance"
    route = db.scalar(select(Route).where(Route.vehicle_id == vehicle.id, Route.date == today,
                                          Route.status.in_(("published", "in_progress"))))
    db.flush()
    if route is None:
        draft = Draft("vehicle_breakdown", vehicle.plate_number, _live_today(db, depot), Problem(
            depot.id, depot.lat, depot.lng, depot.timezone, local_midnight_utc(today, depot.timezone), [], []), before={},
            info={"driver": vehicle.plate_number})
        return finalize(db, draft, user)
    if location is None:
        state = db.get(VehicleState, vehicle.id)
        if state is not None and state.lat is not None:
            location = (state.lat, state.lng)
    info = {"reason": reason, "occurred_at": (occurred_at or utcnow()).isoformat()}
    return _rescue_orphans(db, depot, route, "vehicle_breakdown", location, vehicle.plate_number, info=info)


def resequence_routes(db: Session, depot: Depot, trigger: str, ref: str | None, route_ids: list[str] | None = None,
                      area: str | None = None, min_gain_idr: int = 0) -> ReoptEvent | None:
    """LG-FR-34 / road blockage: improve the open part of affected routes; propose when it helps."""
    ctx = _live_today(db, depot)
    keys = [k for k, lr in ctx.routes.items() if route_ids is None or lr.route.id in route_ids]
    if not keys:
        return None
    problem = live_problem(ctx, db, only_vehicles=set(keys))
    seqs = current_sequences(ctx, problem)
    draft = Draft(trigger, ref, ctx, problem, before=seqs, info={"area": area})
    for k in keys:
        lr = ctx.routes[k]
        if len(seqs[k]) < 2:
            continue
        table = travel_table(problem, lr.vehicle, seqs[k])
        base = simulate_vehicle(lr, seqs[k], table)
        improved, r = improve_sequence(lr, seqs[k], table, budget_s=1.5)
        gain = objective(base, lr.vehicle) - objective(r, lr.vehicle)
        if [s.id for s in improved] != [s.id for s in seqs[k]] and gain > min_gain_idr:
            draft.after[k] = improved
    if not draft.after:
        return None
    _supersede_pending(db, {ctx.routes[k].route.id for k in draft.after})
    return finalize(db, draft)


def handle_road_blockage(db: Session, depot: Depot, lat: float, lng: float, description: str | None,
                         route_hint: str | None = None) -> ReoptEvent | None:
    area = geo.area_name(lat, lng)
    db.add(TrafficIncident(lat=lat, lng=lng, radius_m=400, factor=3.0, area_name=area,
                           expires_at=utcnow() + timedelta(minutes=90)))
    db.flush()
    from app.services.traffic import reload_overlay
    reload_overlay(db)
    affected = []
    for r in db.scalars(select(Route).where(Route.depot_id == depot.id, Route.date == today_local(depot.timezone),
                                            Route.status.in_(("published", "in_progress")))):
        pts = [(s.lat, s.lng) for s in r.stops if s.status == "pending"]
        if pts and (r.id == route_hint or min(geo.haversine_m(lat, lng, a, b) for a, b in pts) < 3000):
            affected.append(r.id)
    if not affected:
        db.commit()
        return None
    return resequence_routes(db, depot, "road_blockage", description or area, affected, area=area)


def manual_reoptimize_live(db: Session, depot: Depot, route_ids: list[str] | None, user: str) -> ReoptEvent:
    """Full OR-Tools re-solve of live routes (dispatcher-triggered, always reviewed). Locked routes stay as they
    are, also when listed in `route_ids`."""
    from app.services.planning import runner
    ctx = _live_today(db, depot)
    keys = {k for k, lr in ctx.routes.items() if (not route_ids or lr.route.id in route_ids) and not lr.route.locked}
    problem = live_problem(ctx, db, only_vehicles=keys)
    seqs = current_sequences(ctx, problem)
    draft = Draft("manual", None, ctx, problem, before=seqs, info={})
    if problem.stops:
        sol = runner.solve(problem, 15, "ortools")
        by_id = {s.id: s for s in problem.stops}
        for r in sol.routes:
            new_seq = [by_id[sid] for sid in r.stop_ids if sid in by_id]
            if [s.id for s in new_seq] != [s.id for s in seqs.get(r.vehicle_key, [])]:
                draft.after[r.vehicle_key] = new_seq
        for k in keys:
            if k not in {r.vehicle_key for r in sol.routes} and seqs.get(k):
                draft.after[k] = []
        dropped = {u.stop_id for u in sol.unassigned}
        if dropped:
            # never silently drop live stops: keep them at the end of their current route
            for k, seq in seqs.items():
                lost = [s for s in seq if s.id in dropped]
                if lost:
                    draft.after[k] = draft.after.get(k, [s for s in seq if s.id not in dropped]) + lost
    return finalize(db, draft, user)


# ======================================================================================== at-risk (LG-FR-42)

def suggestions_for(db: Session, rs: RouteStop, ctx: LiveContext | None = None) -> list[dict]:
    route = rs.route
    depot = db.get(Depot, route.depot_id)
    ctx = ctx or build_live_context(db, depot, route.date)
    key = _key_of_route(ctx, route.id)
    out: list[dict] = []
    if key is None:
        return out
    problem = live_problem(ctx, db)
    seqs = current_sequences(ctx, problem)
    lr = ctx.routes[key]
    seq = seqs.get(key, [])
    target = next((s for s in seq if s.id == rs.id), None)
    if target is not None and len(seq) > 1:
        table = travel_table(problem, lr.vehicle, seq)
        base = simulate_vehicle(lr, seq, table)
        base_late = {tm.stop_id: tm.late_s for tm in base.timings}
        idx = seq.index(target)
        best = None
        for pos in range(0, idx):
            cand = seq[:idx] + seq[idx + 1:]
            cand.insert(pos, target)
            r = simulate_vehicle(lr, cand, table)
            if r.violations:
                continue
            late = {tm.stop_id: tm.late_s for tm in r.timings}
            if late.get(target.id, 0) >= base_late.get(target.id, 0):
                continue
            new_late = sum(1 for sid, v in late.items() if v > 0 and base_late.get(sid, 0) == 0)
            score = (new_late, late.get(target.id, 0), pos)
            if best is None or score < best[0]:
                best = (score, pos, r, late.get(target.id, 0))
        if best is not None:
            fixed_count = len([s for s in route.stops if s.status in ("completed", "failed", "cancelled", "skipped")]) \
                + len(lr.frozen)
            pos_display = fixed_count + best[1] + 1
            out.append({"action": "move_earlier", "label": t("action.move_earlier", position=pos_display),
                        "params": {"to_position": pos_display},
                        "expected_risk_after": 0.15 if best[3] == 0 else 0.5,
                        "cost_delta": int(best[2].cost - base.cost)})
    if not lr.departed or (target is not None and target.load_origin.startswith("pickup:")):
        others = {k for k, o in ctx.routes.items() if k != key and (not o.departed or target.load_origin.startswith("pickup:"))} \
            if target is not None else set()
        best = None
        for k in others:
            olr = ctx.routes[k]
            sub = Problem(problem.depot_id, problem.depot_lat, problem.depot_lng, problem.tz, problem.origin,
                          [olr.vehicle], problem.stops, reference_time=problem.reference_time)
            single_ctx = LiveContext(ctx.depot, ctx.date, ctx.origin, ctx.now, {k: olr}, ctx.stop_index)
            cand = best_insertion(single_ctx, sub, [PStop(**{**target.__dict__, "allowed_vehicles": None})],
                                  budget_s=2.0, sequences={k: seqs.get(k, [])})
            if cand is None:
                continue
            tm = next(t_ for t_ in cand.route.timings if t_.stop_id == target.id)
            if best is None or (tm.late_s, cand.delta) < best[0]:
                best = ((tm.late_s, cand.delta), k, cand)
        if best is not None:
            k = best[1]
            out.append({"action": "swap_driver", "label": t("action.swap_driver", driver=ctx.routes[k].route.driver.name),
                        "params": {"to_route_id": ctx.routes[k].route.id},
                        "expected_risk_after": 0.15 if best[0][0] == 0 else 0.5, "cost_delta": int(best[2].delta)})
    out.append({"action": "notify_customer", "label": t("action.notify_customer"), "params": {"template": "eta_changed"},
                "expected_risk_after": None, "cost_delta": 0})
    return out


def at_risk_action(db: Session, rs: RouteStop, action: str, to_route_id: str | None, to_position: int | None,
                   user: str) -> ReoptEvent:
    route = rs.route
    depot = db.get(Depot, route.depot_id)
    ctx = build_live_context(db, depot, route.date)
    key = _key_of_route(ctx, route.id)
    if key is None:
        raise conflict("conflict", "route is not live")
    problem = live_problem(ctx, db)
    seqs = current_sequences(ctx, problem)
    target = next((s for s in seqs[key] if s.id == rs.id), None)
    if target is None:
        raise conflict("stop_frozen")
    ref = rs.order.external_ref if rs.order else rs.id
    draft = Draft("at_risk_action", ref, ctx, problem, before=seqs,
                  info={"order_refs": {rs.order_id: ref}, "area": rs.area_name})
    if action == "move_earlier":
        fixed_count = len([s for s in route.stops if s.status in ("completed", "failed", "cancelled", "skipped")]) \
            + len(ctx.routes[key].frozen)
        pos = max(0, (to_position or 1) - 1 - fixed_count)
        seq = [s for s in seqs[key] if s.id != rs.id]
        seq.insert(min(pos, len(seq)), target)
        draft.after[key] = seq
    elif action == "swap_driver":
        tkey = _key_of_route(ctx, to_route_id or "")
        if tkey is None:
            raise conflict("conflict", "target route is not live")
        if ctx.routes[key].departed and not target.load_origin.startswith("pickup:"):
            raise conflict("conflict", "parcel is already on the current vehicle")
        olr = ctx.routes[tkey]
        sub = Problem(problem.depot_id, problem.depot_lat, problem.depot_lng, problem.tz, problem.origin, [olr.vehicle],
                      problem.stops, reference_time=problem.reference_time)
        single_ctx = LiveContext(ctx.depot, ctx.date, ctx.origin, ctx.now, {tkey: olr}, ctx.stop_index)
        cand = best_insertion(single_ctx, sub, [PStop(**{**target.__dict__, "allowed_vehicles": None})], budget_s=5.0,
                              sequences={tkey: seqs.get(tkey, [])})
        if cand is None:
            raise conflict("conflict", "no feasible position on the target route")
        draft.after[tkey] = cand.sequence
        draft.after[key] = [s for s in seqs[key] if s.id != rs.id]
        draft.info["to_driver"] = olr.route.driver.name
    else:
        raise AppError(400, "bad_request", f"unknown action {action}")
    _supersede_pending(db, {ctx.routes[k].route.id for k in draft.after})
    return finalize(db, draft, user)


# ======================================================================================== async helper

def run_async(fn, *args) -> None:
    """Fire-and-forget for triggers raised inside request handlers (keeps API latency low)."""
    from app.core.db import session_scope

    def runner():
        try:
            with session_scope() as db:
                fn(db, *args)
        except Exception:
            log.exception("async re-optimization failed")
    threading.Thread(target=runner, daemon=True, name="reopt").start()
