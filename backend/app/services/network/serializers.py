"""Network module model → contract JSON (docs/API.md §10)."""
from __future__ import annotations

from datetime import timedelta

from app.core.timeutil import iso, utcnow
from app.models import (
    FleetLoan,
    InventoryLevel,
    NetworkScenario,
    QcBatch,
    QcOrder,
    ReplenishmentPlan,
    Site,
    Sku,
    TransferSuggestion,
    TruckTrip,
)
from app.services.serializers import latlng

DARK_STORE_STALE_S = 5 * 60
OTHER_STALE_S = 26 * 3600


def site_out(s: Site) -> dict:
    return {"id": s.id, "code": s.code, "name": s.name, "kind": s.kind, "region": s.region, "address": s.address,
            "location": latlng(s.lat, s.lng), "timezone": s.timezone, "opening_hours": s.opening_hours or {},
            "receiving_windows": s.receiving_windows or [], "dock_count": s.dock_count,
            "storage_capacity_m3": s.storage_capacity_m3, "temperature_zones": s.temperature_zones or [],
            "max_vehicle_type": s.max_vehicle_type, "pickers": s.pickers, "avg_pick_minutes": s.avg_pick_minutes,
            "promise_minutes": s.promise_minutes, "throughput_cases_per_day": s.throughput_cases_per_day,
            "fixed_cost_per_day": s.fixed_cost_per_day, "contacts": s.contacts or [], "is_active": s.is_active,
            "created_at": iso(s.created_at), "updated_at": iso(s.updated_at)}


def sku_out(s: Sku) -> dict:
    return {"id": s.id, "code": s.code, "name": s.name, "category": s.category, "temp_zone": s.temp_zone,
            "unit_weight_kg": s.unit_weight_kg, "unit_volume_m3": s.unit_volume_m3, "case_pack": s.case_pack,
            "price": s.price, "unit_cost": s.unit_cost, "is_active": s.is_active, "substitutes": s.substitutes or [],
            "shelf_life_days": s.shelf_life_days, "allocation_controlled": bool(s.allocation_controlled),
            "abc_class": s.abc_class}


def is_stale(site: Site, updated_at) -> bool:
    if updated_at is None:
        return True
    limit = DARK_STORE_STALE_S if site.kind == "dark_store" else OTHER_STALE_S
    return (utcnow() - updated_at).total_seconds() > limit


def inventory_out(inv: InventoryLevel, site: Site, sku: Sku, daily_demand: float | None) -> dict:
    available = max(0.0, inv.on_hand - inv.reserved)
    age = int((utcnow() - inv.snapshot_at).total_seconds()) if inv.snapshot_at else None
    return {"site_id": site.id, "site_code": site.code, "sku_id": sku.id, "sku_code": sku.code, "sku_name": sku.name,
            "on_hand": inv.on_hand, "in_transit": inv.in_transit, "reserved": inv.reserved, "available": available,
            "shelf_capacity": inv.shelf_capacity,
            "days_of_cover": round((inv.on_hand + inv.in_transit) / daily_demand, 1) if daily_demand else None,
            "updated_at": iso(inv.snapshot_at), "age_s": age if age is not None else 0,
            "stale": is_stale(site, inv.snapshot_at)}


def plan_out(p: ReplenishmentPlan) -> dict:
    return {"id": p.id, "kind": p.kind, "plan_date": p.plan_date.isoformat(), "delivery_date": p.delivery_date.isoformat(),
            "status": p.status, "source_site_ids": p.source_site_ids or [], "job_id": p.job_id,
            "progress": round(p.progress or 0, 3), "params": p.params or {}, "metrics": p.metrics,
            "explanation": p.explanation, "explanation_source": p.explanation_source, "error": p.error,
            "created_at": iso(p.created_at), "approved_at": iso(p.approved_at), "approved_by": p.approved_by}


def trip_out(t: TruckTrip, plate: str, vtype: str) -> dict:
    return {"id": t.id, "source_site_id": t.source_site_id, "vehicle_id": t.vehicle_id, "vehicle_plate": plate,
            "vehicle_type": vtype, "trip_no": t.trip_no, "dock": t.dock, "load_start_at": iso(t.load_start_at),
            "departure_at": iso(t.departure_at), "return_at": iso(t.return_at), "distance_m": t.distance_m,
            "duration_s": t.duration_s, "cost": t.cost, "fill": t.fill or {}, "stops": t.stops or [],
            "load_sequence": t.load_sequence or [], "geometry": t.geometry}


def qc_order_out(o: QcOrder, site_code: str | None, rider_name: str | None) -> dict:
    return {"id": o.id, "external_ref": o.external_ref, "status": o.status, "location": latlng(o.lat, o.lng),
            "area_h3": o.area_h3, "items": o.items or [], "dark_store_id": o.dark_store_id,
            "dark_store_code": site_code, "parent_order_id": o.parent_order_id, "promise_minutes": o.promise_minutes,
            "promised_at": iso(o.promised_at), "eta_at": iso(o.eta_at), "rider_id": o.rider_id,
            "rider_name": rider_name, "batch_id": o.batch_id, "allocation": o.allocation,
            "reject_reason": o.reject_reason, "cancel_reason": o.cancel_reason, "on_time": o.on_time,
            "created_at": iso(o.created_at), "allocated_at": iso(o.allocated_at), "picked_up_at": iso(o.picked_up_at),
            "delivered_at": iso(o.delivered_at)}


def batch_out(b: QcBatch, rider_name: str) -> dict:
    return {"id": b.id, "site_id": b.site_id, "rider_id": b.rider_id, "rider_name": rider_name,
            "order_ids": b.order_ids or [], "sequence": b.sequence or [], "created_at": iso(b.created_at),
            "departed_at": iso(b.departed_at), "est_return_at": iso(b.est_return_at),
            "total_distance_m": b.total_distance_m}


def transfer_out(t: TransferSuggestion, codes: dict[str, str], sku_code: str) -> dict:
    return {"id": t.id, "from_site_id": t.from_site_id, "from_site_code": codes.get(t.from_site_id, ""),
            "to_site_id": t.to_site_id, "to_site_code": codes.get(t.to_site_id, ""), "sku_id": t.sku_id,
            "sku_code": sku_code, "qty": t.qty, "transfer_cost": t.transfer_cost,
            "expected_lost_sales": t.expected_lost_sales, "saving": t.saving, "status": t.status,
            "trigger": t.trigger or "manual", "request_id": t.request_id, "details": t.details or {},
            "created_at": iso(t.created_at)}


def scenario_out(s: NetworkScenario) -> dict:
    params = {"open_sites": [], "close_site_ids": [], "merge": [], "reach_minutes": 30, "let_optimizer_choose": False}
    params.update(s.params or {})
    return {"id": s.id, "name": s.name, "site_kind": s.site_kind, "status": s.status, "params": params,
            "baseline": s.baseline, "result": s.result, "explanation": s.explanation,
            "explanation_source": s.explanation_source, "error": s.error,
            "created_at": iso(s.created_at)}


def loan_out(lo: FleetLoan, plate: str) -> dict:
    return {"id": lo.id, "vehicle_id": lo.vehicle_id, "vehicle_plate": plate, "from_site_id": lo.from_site_id,
            "to_site_id": lo.to_site_id, "start_date": lo.start_date.isoformat(), "end_date": lo.end_date.isoformat(),
            "status": lo.status, "reason": lo.reason, "requested_by": lo.requested_by, "decided_by": lo.decided_by,
            "created_at": iso(lo.created_at)}


def ready_eta(o: QcOrder):
    return o.ready_eta_at or (o.allocated_at + timedelta(minutes=8) if o.allocated_at else None)


# ------------------------------------------------------------------ procurement (docs/PROCUREMENT_USE_CASES.md)

def weight_out(w) -> dict:
    return {"id": w.id, "category": w.category, "region": w.region, "factor": w.factor, "key": w.key,
            "weight": w.weight, "prior": w.prior, "raw": w.raw, "learned": w.learned, "override": w.override,
            "n_obs": w.n_obs, "source": w.source, "updated_at": iso(w.updated_at), "updated_by": w.updated_by}


def risk_out(r, site: Site | None, sku: Sku | None, locale: str = "id") -> dict:
    b = r.breakdown or {}
    return {"id": r.id, "site_id": r.site_id, "site_code": site.code if site else "", "site_name": site.name if site else "",
            "site_kind": site.kind if site else None, "region": site.region if site else None, "sku_id": r.sku_id,
            "sku_code": sku.code if sku else "", "sku_name": sku.name if sku else "",
            "category": sku.category if sku else None, "status": r.status, "severity": r.severity,
            "abc_class": r.abc_class, "p_stockout": r.p_stockout, "peak_p": r.peak_p, "available": r.available,
            "on_hand": r.on_hand, "inbound": r.inbound, "mu_t": r.mu_t, "sigma_t": r.sigma_t,
            "window_days": r.window_days, "next_delivery_at": iso(r.next_delivery_at),
            "stockout_date": r.stockout_date.isoformat() if r.stockout_date else None,
            "stockout_at": b.get("stockout_at"), "expected_short": r.expected_short, "lost_value": r.lost_value,
            "method": r.method, "stale": r.stale, "request_id": r.request_id,
            "no_request_reason": b.get("no_request_reason"),
            "explanation": b.get("explanation_en" if locale == "en" else "explanation_id") or "",
            "demand_source": b.get("source"), "days": b.get("days", []), "opened_at": iso(r.opened_at),
            "first_critical_at": iso(r.first_critical_at), "computed_at": iso(r.computed_at),
            "resolved_at": iso(r.resolved_at)}


def request_out(r, codes: dict[str, tuple[str, str]], sku: Sku | None, reason_text: str, message: str) -> dict:
    site = codes.get(r.site_id, ("", ""))
    src = codes.get(r.source_site_id, ("", "")) if r.source_site_id else (None, None)
    return {"id": r.id, "site_id": r.site_id, "site_code": site[0], "site_name": site[1], "sku_id": r.sku_id,
            "sku_code": sku.code if sku else "", "sku_name": sku.name if sku else "",
            "source_site_id": r.source_site_id, "source_code": src[0], "source_name": src[1], "qty": r.qty,
            "cases": r.cases, "case_pack": r.case_pack, "value": r.value, "urgency": r.urgency, "status": r.status,
            "needed_by": iso(r.needed_by), "eta": iso(r.eta), "late": r.late, "auto_approved": r.auto_approved,
            "reason": r.reason, "message": message, "sourcing_reason": reason_text,
            "sourcing": r.sourcing or {}, "breakdown": r.breakdown or {}, "risk_id": r.risk_id, "plan_id": r.plan_id,
            "transfer_id": r.transfer_id, "created_by": r.created_by, "created_at": iso(r.created_at),
            "acknowledged_at": iso(r.acknowledged_at), "acknowledged_by": r.acknowledged_by,
            "decided_at": iso(r.decided_at), "decided_by": r.decided_by, "escalated_at": iso(r.escalated_at),
            "dispatched_at": iso(r.dispatched_at), "delivered_at": iso(r.delivered_at)}


def supplier_sku_out(ss, supplier: Site | None, sku: Sku | None) -> dict:
    return {"id": ss.id, "supplier_id": ss.supplier_id, "supplier_code": supplier.code if supplier else "",
            "supplier_name": supplier.name if supplier else "", "sku_id": ss.sku_id, "sku_code": sku.code if sku else "",
            "sku_name": sku.name if sku else "", "lead_time_days": ss.lead_time_days, "lead_time_sd": ss.lead_time_sd,
            "lead_time_samples": ss.lead_time_samples, "moq": ss.moq, "pack": ss.pack,
            "effective_pack": ss.pack or (sku.case_pack if sku else 1),
            "price": ss.price, "effective_price": ss.price if ss.price is not None else (sku.unit_cost if sku else 0),
            "order_weekdays": ss.order_weekdays or [], "dc_ids": ss.dc_ids or [], "is_primary": ss.is_primary,
            "is_active": ss.is_active, "updated_at": iso(ss.updated_at)}


def po_out(po, codes: dict[str, tuple[str, str]], skus: dict[str, Sku], with_lines: bool = True) -> dict:
    sup, dc = codes.get(po.supplier_id, ("", "")), codes.get(po.dc_id, ("", ""))
    out = {"id": po.id, "code": po.code, "supplier_id": po.supplier_id, "supplier_code": sup[0], "supplier_name": sup[1],
           "dc_id": po.dc_id, "dc_code": dc[0], "dc_name": dc[1], "status": po.status, "trigger": po.trigger,
           "order_date": po.order_date.isoformat(), "expected_date": po.expected_date.isoformat(),
           "received_date": po.received_date.isoformat() if po.received_date else None, "total_value": po.total_value,
           "line_count": len(po.lines), "units": sum(ln.qty for ln in po.lines),
           "received_units": sum(float(ln.received_qty or 0) for ln in po.lines), "note": po.note,
           "created_by": po.created_by, "created_at": iso(po.created_at), "approved_at": iso(po.approved_at),
           "approved_by": po.approved_by, "sent_at": iso(po.sent_at), "cancelled_at": iso(po.cancelled_at)}
    if with_lines:
        out["lines"] = [{"id": ln.id, "sku_id": ln.sku_id, "sku_code": skus[ln.sku_id].code if ln.sku_id in skus else "",
                         "sku_name": skus[ln.sku_id].name if ln.sku_id in skus else "",
                         "case_pack": skus[ln.sku_id].case_pack if ln.sku_id in skus else 1, "qty": ln.qty,
                         "received_qty": ln.received_qty, "unit_price": ln.unit_price, "value": ln.qty * ln.unit_price,
                         "breakdown": ln.breakdown or {}}
                        for ln in sorted(po.lines, key=lambda x: skus[x.sku_id].code if x.sku_id in skus else x.sku_id)]
    return out


def prebuild_out(p, dc: Site | None) -> dict:
    return {"id": p.id, "dc_id": p.dc_id, "dc_code": dc.code if dc else "", "name": p.name, "event": p.event,
            "start": p.start.isoformat(), "end": p.end.isoformat(), "status": p.status, "params": p.params or {},
            "result": p.result, "error": p.error, "job_id": p.job_id, "created_by": p.created_by,
            "created_at": iso(p.created_at), "applied_at": iso(p.applied_at), "applied_by": p.applied_by}


def staff_notification_out(n) -> dict:
    return {"id": n.id, "site_id": n.site_id, "channel": n.channel, "provider": n.provider, "recipient": n.recipient,
            "contact_name": n.contact_name, "template": n.template, "subject": n.subject, "body": n.body,
            "status": n.status, "error": n.error, "ref_type": n.ref_type, "ref_id": n.ref_id,
            "created_at": iso(n.created_at), "sent_at": iso(n.sent_at)}
