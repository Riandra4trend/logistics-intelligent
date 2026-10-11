"""Procurement policy: the knobs a retail client tunes (docs/PROCUREMENT_USE_CASES.md).

A minimarket chain (scheduled truck deliveries from regional DCs, thousands of stores) and a quick-commerce app
(dark stores restocked within hours from a central warehouse) need different thresholds, lead times and cut-offs,
so they live in one JSON document (`network_settings.key = 'procurement_policy'`) instead of code. Stored values
are deep-merged over DEFAULT_POLICY, so a client only stores what it changes.
"""
from __future__ import annotations

import copy
from typing import Any

from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import NetworkSetting

KEY = "procurement_policy"

DEFAULT_POLICY: dict[str, Any] = {
    # UC-02 stock-out risk
    "risk_interval_minutes": 30,                # periodic monitor (also runs after each inventory snapshot)
    "risk_thresholds": {                        # P(stock-out before the next regular delivery) per ABC class
        "A": {"critical": 0.40, "warning": 0.15},
        "B": {"critical": 0.50, "warning": 0.20},
        "C": {"critical": 0.60, "warning": 0.30},
    },
    "critical_on_expected_stockout": True,      # CRITICAL as soon as expected demand empties the shelf before delivery
    "hysteresis": 0.05,                         # close / downgrade only below threshold − 5 points
    "abc_split": [0.80, 0.95],                  # cumulative 28-day sales value: A ≤ 80 %, B ≤ 95 %, C rest
    "trading_hours": {"store": ["07:00", "22:00"], "dark_store": ["06:00", "23:59"]},
    "regular_arrival_time": "08:00",            # when a scheduled delivery is on the shelf if the site has no window
    "stale_blocks_ordering": True,              # stale stock snapshot: alert + ask for a stock count, never auto-order
    # UC-03 emergency requests
    "auto_request": True,                       # CRITICAL risk opens an emergency request automatically
    "service_level": 0.95,                      # order-up-to z for emergency quantities
    "emergency_lead_hours": {"store": 12, "dark_store": 3},
    "needed_by_buffer_hours": 4,
    "loading_minutes": 45,                      # pick + load at the source before a truck can leave
    "auto_approve_max_value": 5_000_000,        # IDR per request; allocation-controlled SKUs always need a human
    "batch_cutoff_minutes": 120,                # approved requests are routed together per source every cut-off
    "ack_escalation_minutes": 60,               # pending approval longer than this → escalate to the DC manager
    "notify_channels": ["whatsapp", "email"],
    # UC-04 sourcing
    "sourcing_level": 2,                        # 0 = home DC / nearest (legacy), 1 = min-cost flow, 2 = fixed-charge MILP
    "single_source": True,                      # level 2: one source per store × temperature zone
    "cost_per_case_km": 120,                    # IDR (calibrate from truck trips: cost ÷ cases ÷ km)
    "drop_cost": 25_000,                        # IDR per store visit (load, unload, paperwork)
    "deviation_penalty_per_case": 50,           # IDR: stay with the home DC unless another source is clearly better
    "dc_safety_days": 0.0,                      # DC stock held back for the DC itself (days of outbound demand)
    "sourcing_time_limit_s": 20,
    # UC-05 transfers
    "transfer_max_minutes": {"store": 45, "dark_store": 30, "dc": 240, "central_warehouse": 240},
    "transfer_fixed_cost": 150_000,
    "transfer_cost_per_km": 4_500,
    # UC-06 pre-build
    "truck_ban_capacity_factor": 0.0,           # DC outbound capacity on government truck-ban days
    "prebuild_holding_cost_per_case_day": 150,
    "backroom_factor": 0.5,                     # store backroom on top of shelf capacity
    # UC-07 purchase orders
    "po_service_level": 0.97,
    "po_review_days": 7,                        # review period when a supplier has no fixed order days
    "order_cost": 250_000,                      # IDR per PO line (EOQ)
    "holding_cost_rate": 0.25,                  # per year, of the unit cost (EOQ)
    "eoq_min_lot": False,                       # use EOQ as the minimum lot size
    "shelf_life_sell_fraction": 0.8,            # perishables: never order more than sells in 80 % of the shelf life
}


def _merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def get_policy(db: Session) -> dict:
    row = db.get(NetworkSetting, KEY)
    return _merge(DEFAULT_POLICY, row.value if row is not None else {})


def save_policy(db: Session, patch: dict, user: str) -> dict:
    """Merges `patch` into the stored overrides (null resets a key to its default) and returns the full policy."""
    row = db.get(NetworkSetting, KEY)
    stored = dict(row.value) if row is not None else {}
    for k, v in patch.items():
        if v is None:
            stored.pop(k, None)
        elif isinstance(v, dict) and isinstance(stored.get(k), dict):
            stored[k] = _merge(stored[k], v)
        else:
            stored[k] = v
    if row is None:
        row = NetworkSetting(key=KEY, value=stored, updated_by=user)
        db.add(row)
    else:
        row.value, row.updated_by, row.updated_at = stored, user, utcnow()
    db.commit()
    return get_policy(db)


def threshold(policy: dict, abc: str, level: str) -> float:
    table = policy.get("risk_thresholds") or DEFAULT_POLICY["risk_thresholds"]
    return float((table.get(abc) or table.get("B") or {}).get(level, DEFAULT_POLICY["risk_thresholds"]["B"][level]))


def per_kind(policy: dict, key: str, kind: str, fallback: float) -> float:
    value = policy.get(key)
    if isinstance(value, dict):
        return float(value.get(kind, value.get("store", fallback)))
    return float(value if value is not None else fallback)
