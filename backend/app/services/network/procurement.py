"""Purchase orders to suppliers (docs/PROCUREMENT_USE_CASES.md UC-07): periodic review (R, S) at each DC.

    demand at the DC   = Σ forecast of the stores it serves (μ summed)
    σ at the DC        = √(Σ σ_j²)                          risk pooling: smaller than Σ σ_j
    protection period  = L (supplier lead time) + R (days until the next order day)
    S (order-up-to)    = μ_{L+R} + z × √( Σ σ_t² + μ_daily² × σ_L² ) + pre-build stock (UC-06)
    IP                 = on hand − reserved + on order       (on order = max(open PO remaining, ERP in-transit))
    Q                  = max(0, S − IP), rounded up to the order multiple and at least the MOQ
    EOQ                = √(2 × D_year × order cost / (holding rate × unit cost))   (optional minimum lot)

POs are suggested on the supplier's order days (or when IP falls below the reorder point) and always need a
buyer's approval. Receipts add stock at the DC and update the supplier's lead time (mean and spread).
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date, datetime, timedelta
from statistics import NormalDist

import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, conflict
from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import today_local, utcnow
from app.models import (
    InventoryLevel,
    PrebuildPlan,
    PurchaseOrder,
    PurchaseOrderLine,
    Site,
    Sku,
    SupplierSku,
)
from app.services.network.calendar_id import Calendar
from app.services.network.policy import get_policy

WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
OPEN_PO = ("approved", "sent", "partially_received")
DC_KINDS = ("dc", "central_warehouse")


# ------------------------------------------------------------------ positions and demand

def open_po_qty(db: Session, dc_ids: list[str], due_by: date | None = None) -> dict[tuple[str, str], float]:
    q = (select(PurchaseOrder.dc_id, PurchaseOrderLine.sku_id,
                func.sum(PurchaseOrderLine.qty - PurchaseOrderLine.received_qty))
         .join(PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.po_id)
         .where(PurchaseOrder.status.in_(OPEN_PO), PurchaseOrder.dc_id.in_(dc_ids)))
    if due_by is not None:
        q = q.where(PurchaseOrder.expected_date <= due_by)
    return {(d, s): max(0.0, float(v or 0)) for d, s, v in db.execute(q.group_by(PurchaseOrder.dc_id,
                                                                                 PurchaseOrderLine.sku_id))}


def served_merchants(db: Session, sources: list[Site]) -> dict[tuple[str, str], list[Site]]:
    """(source id, temperature zone) → merchants it supplies: stores by store-to-DC assignment (nearest DC with the
    zone otherwise), dark stores from their nearest central warehouse (or DC)."""
    from app.models import StoreAssignment
    from app.services import geo
    out: dict[tuple[str, str], list[Site]] = defaultdict(list)
    assign = {(a.store_id, a.temp_zone): a.dc_id for a in db.scalars(select(StoreAssignment))}
    src_ids = {s.id for s in sources}
    all_sources = list(db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(DC_KINDS + ("cross_dock",)))))
    for m in db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(("store", "dark_store")))):
        for zone in (m.temperature_zones or ["dry"]):
            sid = assign.get((m.id, zone)) if m.kind == "store" else None
            if sid is None:
                kinds = ("dc", "cross_dock") if m.kind == "store" else ("central_warehouse", "dc")
                cands = [s for s in all_sources if s.kind in kinds and zone in (s.temperature_zones or ["dry"])]
                if m.kind == "dark_store" and any(s.kind == "central_warehouse" for s in cands):
                    cands = [s for s in cands if s.kind == "central_warehouse"]
                if not cands:
                    continue
                sid = min(cands, key=lambda s: geo.haversine_m(m.lat, m.lng, s.lat, s.lng)).id
            if sid in src_ids:
                out[(sid, zone)].append(m)
    return out


def dc_demand(db: Session, dcs: list[Site], skus: list[Sku], start: date, days: int,
              now: datetime | None = None) -> tuple[dict[tuple[str, str], np.ndarray], dict[tuple[str, str], np.ndarray]]:
    """Daily μ and σ² per (DC, SKU) over `days` from `start`, summed over the merchants each DC serves."""
    from app.services.network.calendar_id import Calendar as Cal
    from app.services.network.seasonality import WeightBook
    from app.services.network.stockout_risk import demand_matrix
    now = now or utcnow()
    served = served_merchants(db, dcs)
    sku_by_id = {s.id: s for s in skus}
    merchants = {m.id for ms in served.values() for m in ms}
    carried = {(i.site_id, i.sku_id) for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_(list(merchants)), InventoryLevel.sku_id.in_(list(sku_by_id))))} if merchants else set()
    keys = sorted(carried)
    dates = [start + timedelta(days=k) for k in range(days)]
    mu_out: dict[tuple[str, str], np.ndarray] = defaultdict(lambda: np.zeros(days))
    var_out: dict[tuple[str, str], np.ndarray] = defaultdict(lambda: np.zeros(days))
    if not keys or not dates:
        return mu_out, var_out
    mu, sigma, _ = demand_matrix(db, keys, dates, now, WeightBook.load(db), Cal(db, start - timedelta(days=60),
                                                                                  dates[-1]))
    owner = {}
    for (sid, zone), ms in served.items():
        for m in ms:
            owner[(m.id, zone)] = sid
    for r, (mid, kid) in enumerate(keys):
        sid = owner.get((mid, sku_by_id[kid].temp_zone))
        if sid is None:
            continue
        mu_out[(sid, kid)] += mu[r]
        var_out[(sid, kid)] += sigma[r] ** 2
    return mu_out, var_out


def dc_outbound_demand(db: Session, dcs: list[Site], skus: list[Sku], now: datetime, horizon: int) -> dict:
    mu, _ = dc_demand(db, dcs, skus, today_local("Asia/Jakarta") + timedelta(days=1), horizon, now)
    return {k: float(v.sum()) for k, v in mu.items()}


def _next_order_gap(ss: SupplierSku, today: date, default_days: int) -> int:
    if not ss.order_weekdays:
        return default_days
    for k in range(1, 15):
        if WEEKDAYS[(today + timedelta(days=k)).weekday()] in ss.order_weekdays:
            return k
    return default_days


def _arrival(order_date: date, lead_days: float, cal: Calendar) -> date:
    """Order date + lead time; deliveries cannot land on truck-ban or DC-closed days (shifted later)."""
    d = order_date + timedelta(days=max(1, math.ceil(lead_days)))
    for _ in range(30):
        if not (cal.is_flag(d, "truck_ban") or cal.is_flag(d, "dc_closed")):
            return d
        d += timedelta(days=1)
    return d


def prebuild_extra(db: Session, dc_id: str, today: date) -> dict[str, tuple[float, date]]:
    """SKU → (extra units the DC must hold, date they are needed) from active pre-build plans."""
    out: dict[str, tuple[float, date]] = {}
    for plan in db.scalars(select(PrebuildPlan).where(PrebuildPlan.dc_id == dc_id, PrebuildPlan.status == "active",
                                                      PrebuildPlan.end >= today)):
        for item in (plan.result or {}).get("skus", []):
            need_by = date.fromisoformat(item["needed_by"])
            prev = out.get(item["sku_id"])
            out[item["sku_id"]] = (float(item["extra_units"]) + (prev[0] if prev else 0.0),
                                   min(need_by, prev[1]) if prev else need_by)
    return out


# ------------------------------------------------------------------ suggestion

def _po_code(db: Session, d: date) -> str:
    prefix = f"PO-{d:%y%m%d}-"
    n = db.scalar(select(func.count()).select_from(PurchaseOrder).where(PurchaseOrder.code.like(prefix + "%"))) or 0
    while True:
        n += 1
        code = f"{prefix}{n:04d}"
        if db.scalar(select(PurchaseOrder.id).where(PurchaseOrder.code == code)) is None:
            return code


def suggest_purchase_orders(db: Session, dc_ids: list[str] | None = None, supplier_ids: list[str] | None = None,
                            as_of: date | None = None, user: str = "system", force: bool = False) -> list[PurchaseOrder]:
    policy = get_policy(db)
    now = utcnow()
    today = as_of or today_local("Asia/Jakarta")
    z = NormalDist().inv_cdf(float(policy.get("po_service_level", 0.97)))
    dcs = [s for s in db.scalars(select(Site).where(Site.is_active.is_(True), Site.kind.in_(DC_KINDS)))
           if not dc_ids or s.id in dc_ids]
    links = [ss for ss in db.scalars(select(SupplierSku).where(SupplierSku.is_active.is_(True),
                                                               SupplierSku.is_primary.is_(True)))
             if not supplier_ids or ss.supplier_id in supplier_ids]
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))}
    links = [ss for ss in links if ss.sku_id in skus]
    if not dcs or not links:
        return []
    horizon = max(7, max(int(math.ceil(ss.lead_time_days + 2 * ss.lead_time_sd)) for ss in links)
                  + int(policy.get("po_review_days", 7)) + 7)
    mu, var = dc_demand(db, dcs, [skus[ss.sku_id] for ss in links], today + timedelta(days=1), horizon, now)
    inv = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_([d.id for d in dcs])))}
    on_order = open_po_qty(db, [d.id for d in dcs])
    cal = Calendar(db, today, today + timedelta(days=horizon + 30))
    suppliers = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_({ss.supplier_id for ss in links})))}
    created: list[PurchaseOrder] = []
    for dc in dcs:
        extra = prebuild_extra(db, dc.id, today)
        lines_by_supplier: dict[str, list[tuple[SupplierSku, dict]]] = defaultdict(list)
        triggers: dict[str, set[str]] = defaultdict(set)
        for ss in links:
            sku = skus[ss.sku_id]
            if (ss.dc_ids and dc.id not in ss.dc_ids) or sku.temp_zone not in (dc.temperature_zones or ["dry"]):
                continue
            daily = mu.get((dc.id, sku.id))
            if daily is None or not daily.any():
                continue
            L, sL = float(ss.lead_time_days), float(ss.lead_time_sd)
            R = _next_order_gap(ss, today, int(policy.get("po_review_days", 7)))
            P = min(len(daily), int(math.ceil(L + R)))
            Lc = min(len(daily), max(1, int(math.ceil(L))))
            mu_daily = float(daily[:P].mean())
            mu_P = float(daily[:P].sum())
            sigma_P = math.sqrt(float(var[(dc.id, sku.id)][:P].sum()) + mu_daily ** 2 * sL ** 2)
            sigma_L = math.sqrt(float(var[(dc.id, sku.id)][:Lc].sum()) + mu_daily ** 2 * sL ** 2)
            rop = float(daily[:Lc].sum()) + z * sigma_L
            i = inv.get((dc.id, sku.id))
            on_hand = float(i.on_hand) if i else 0.0
            reserved = float(i.reserved or 0) if i else 0.0
            ordered = max(on_order.get((dc.id, sku.id), 0.0), float(i.in_transit or 0) if i else 0.0)
            ip = on_hand - reserved + ordered
            arrival = _arrival(today, L, cal)
            pre = extra.get(sku.id)
            pre_units = pre[0] if pre and arrival <= pre[1] else 0.0
            S = mu_P + z * sigma_P + pre_units
            is_review_day = not ss.order_weekdays or WEEKDAYS[today.weekday()] in ss.order_weekdays
            trigger = "review" if is_review_day else "reorder_point" if ip < rop else None
            if trigger is None and not force:
                continue
            raw = S - ip
            if raw <= 0:
                continue
            pack = int(ss.pack or sku.case_pack or 1)
            qty = int(math.ceil(raw / pack) * pack)
            if ss.moq and qty < ss.moq:
                qty = int(math.ceil(ss.moq / pack) * pack)
            unit_price = int(ss.price if ss.price is not None else sku.unit_cost)
            eoq = math.sqrt(2 * mu_daily * 365 * float(policy.get("order_cost", 250_000))
                            / max(1.0, float(policy.get("holding_cost_rate", 0.25)) * max(1, unit_price)))
            if policy.get("eoq_min_lot"):
                qty = max(qty, int(math.ceil(eoq / pack) * pack))
            capped = None
            if sku.shelf_life_days:
                cap = mu_daily * (sku.shelf_life_days * float(policy.get("shelf_life_sell_fraction", 0.8)) + L) - ip
                cap_q = int(math.floor(max(0.0, cap) / pack) * pack)
                if cap_q < qty:
                    qty, capped = cap_q, "shelf_life"
            if qty <= 0:
                continue
            triggers[ss.supplier_id].add(trigger or "manual")
            lines_by_supplier[ss.supplier_id].append((ss, {
                "qty": qty, "unit_price": unit_price,
                "breakdown": {"mu_daily": round(mu_daily, 2), "lead_time_days": L, "lead_time_sd": sL,
                              "review_days": R, "protection_days": P, "mu_p": round(mu_P, 1),
                              "sigma_p": round(sigma_P, 1), "z": round(z, 3), "order_up_to": round(S, 1),
                              "inventory_position": round(ip, 1), "on_hand": on_hand, "reserved": reserved,
                              "on_order": round(ordered, 1), "reorder_point": round(rop, 1), "eoq": round(eoq),
                              "pack": pack, "moq": ss.moq, "prebuild_units": round(pre_units, 1), "capped": capped,
                              "trigger": trigger or "manual", "raw_qty": round(raw, 1)}}))
        for supplier_id, items in lines_by_supplier.items():
            for old in db.scalars(select(PurchaseOrder).where(PurchaseOrder.supplier_id == supplier_id,
                                                              PurchaseOrder.dc_id == dc.id,
                                                              PurchaseOrder.status == "suggested")):
                db.delete(old)
            db.flush()
            lead = max(ss.lead_time_days for ss, _ in items)
            trig = triggers[supplier_id]
            po = PurchaseOrder(code=_po_code(db, today), supplier_id=supplier_id, dc_id=dc.id, status="suggested",
                               trigger="review" if "review" in trig else "reorder_point" if "reorder_point" in trig
                               else "manual", order_date=today, expected_date=_arrival(today, lead, cal),
                               created_by=user)
            for ss, ln in items:
                po.lines.append(PurchaseOrderLine(sku_id=ss.sku_id, qty=ln["qty"], unit_price=ln["unit_price"],
                                                  breakdown=ln["breakdown"]))
            po.total_value = sum(ln["qty"] * ln["unit_price"] for _, ln in items)
            db.add(po)
            db.flush()
            created.append(po)
            _ = suppliers
    db.commit()
    if created:
        bus.publish("purchase_order.updated", None, {"suggested": len(created)})
    return created


# ------------------------------------------------------------------ lifecycle

def update_lines(db: Session, po: PurchaseOrder, items: list[dict]) -> PurchaseOrder:
    if po.status != "suggested":
        raise conflict("conflict", "only suggested purchase orders can be edited")
    by_sku = {ln.sku_id: ln for ln in po.lines}
    for it in items:
        ln = by_sku.get(it["sku_id"])
        if ln is None:
            raise AppError(422, "validation_error", "SKU is not on this purchase order",
                           {"fields": [{"loc": ["lines", "sku_id"], "msg": "unknown line"}]})
        if it["qty"] <= 0:
            po.lines.remove(ln)
        else:
            ln.qty = int(it["qty"])
    po.total_value = sum(ln.qty * ln.unit_price for ln in po.lines)
    db.commit()
    return po


def approve(db: Session, po: PurchaseOrder, user: str) -> PurchaseOrder:
    if po.status != "suggested":
        raise conflict("conflict", f"purchase order is {po.status}")
    if not po.lines:
        raise conflict("conflict", "purchase order has no lines")
    po.status, po.approved_at, po.approved_by = "approved", utcnow(), user
    db.commit()
    bus.publish("purchase_order.updated", None, {"id": po.id, "status": po.status})
    return po


def send(db: Session, po: PurchaseOrder, user: str) -> PurchaseOrder:
    """Marks the PO as sent and messages the supplier contacts (log provider unless e-mail / WhatsApp is set up)."""
    from app.services.network.notify import notify_site
    if po.status != "approved":
        raise conflict("conflict", f"purchase order is {po.status}")
    supplier, dc = db.get(Site, po.supplier_id), db.get(Site, po.dc_id)
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_([ln.sku_id for ln in po.lines])))}
    body = t("notify.po.body", code=po.code, dc=f"{dc.code} {dc.name}", date=po.expected_date.isoformat(),
             lines="\n".join(f"- {skus[ln.sku_id].code} {skus[ln.sku_id].name}: {ln.qty}" for ln in po.lines))
    notify_site(db, supplier, ("pic", "manager"), "purchase_order", t("notify.po.subject", code=po.code), body,
                "purchase_order", po.id)
    po.status, po.sent_at = "sent", utcnow()
    db.commit()
    bus.publish("purchase_order.updated", None, {"id": po.id, "status": po.status})
    return po


def receive(db: Session, po: PurchaseOrder, items: list[dict], received_date: date | None, user: str) -> PurchaseOrder:
    if po.status not in OPEN_PO:
        raise conflict("conflict", f"purchase order is {po.status}")
    received_date = received_date or today_local("Asia/Jakarta")
    by_sku = {ln.sku_id: ln for ln in po.lines}
    links = {ss.sku_id: ss for ss in db.scalars(select(SupplierSku).where(SupplierSku.supplier_id == po.supplier_id))}
    for it in items:
        ln = by_sku.get(it["sku_id"])
        if ln is None:
            raise AppError(422, "validation_error", "SKU is not on this purchase order",
                           {"fields": [{"loc": ["lines", "sku_id"], "msg": "unknown line"}]})
        qty = float(it["qty"])
        if qty <= 0:
            continue
        first = (ln.received_qty or 0) <= 0
        ln.received_qty = (ln.received_qty or 0) + qty
        inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == po.dc_id,
                                                     InventoryLevel.sku_id == ln.sku_id))
        if inv is None:
            inv = InventoryLevel(site_id=po.dc_id, sku_id=ln.sku_id, on_hand=0, in_transit=0, reserved=0,
                                 snapshot_at=utcnow(), source="manual")
            db.add(inv)
        inv.on_hand = (inv.on_hand or 0) + qty
        inv.in_transit = max(0.0, (inv.in_transit or 0) - qty)
        inv.updated_at = utcnow()
        ss = links.get(ln.sku_id)
        if first and ss is not None:
            _learn_lead_time(ss, float((received_date - po.order_date).days))
    done = all((ln.received_qty or 0) >= ln.qty for ln in po.lines)
    po.status = "received" if done else "partially_received"
    po.received_date = received_date
    db.commit()
    bus.publish("purchase_order.updated", None, {"id": po.id, "status": po.status})
    return po


def _learn_lead_time(ss: SupplierSku, actual: float) -> None:
    """Exponentially weighted mean and variance of the observed lead time (recent receipts weigh more)."""
    n = ss.lead_time_samples or 0
    alpha = max(0.2, 1.0 / (n + 1))
    mean, var = float(ss.lead_time_days), float(ss.lead_time_sd) ** 2
    diff = actual - mean
    mean += alpha * diff
    var = (1 - alpha) * (var + alpha * diff * diff)
    ss.lead_time_days, ss.lead_time_sd = round(mean, 2), round(math.sqrt(max(var, 0.0)), 2)
    ss.lead_time_samples = n + 1


def cancel(db: Session, po: PurchaseOrder, user: str) -> PurchaseOrder:
    if po.status not in ("suggested", "approved", "sent"):
        raise conflict("conflict", f"purchase order is {po.status}")
    po.status, po.cancelled_at = "cancelled", utcnow()
    db.commit()
    return po
