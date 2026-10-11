"""Predicted service time at a stop (LG-FR-40): base by address type, parcels and COD, refined by history."""
from __future__ import annotations

import threading

BASE_SERVICE_S = {"house": 150, "apartment": 420, "mall": 480, "office": 330, "shop": 150, "warehouse": 600,
                  "other": 240}
PER_EXTRA_PARCEL_S = 25
COD_EXTRA_S = 75
PICKUP_BASE_S = 300
TRANSFER_BASE_S = 300

_lock = threading.Lock()
_learned_factor: dict[str, float] = {}  # address_type -> multiplicative correction learned from history


def set_learned_factors(factors: dict[str, float]) -> None:
    with _lock:
        _learned_factor.clear()
        _learned_factor.update({k: max(0.4, min(3.0, v)) for k, v in factors.items()})


def estimate_service_s(address_type: str | None, parcels: int = 1, cod_amount: int = 0, kind: str = "delivery") -> int:
    parcels = max(1, int(parcels or 1))
    if kind == "pickup":
        s = PICKUP_BASE_S + PER_EXTRA_PARCEL_S * (parcels - 1)
    elif kind == "transfer_pickup":
        s = TRANSFER_BASE_S + 15 * parcels
    elif kind == "depot_reload":
        s = 600
    else:
        at = address_type if address_type in BASE_SERVICE_S else "other"
        s = BASE_SERVICE_S[at] * _learned_factor.get(at, 1.0) + PER_EXTRA_PARCEL_S * (parcels - 1)
        if cod_amount and cod_amount > 0:
            s += COD_EXTRA_S
    return int(max(60, min(1800, s)))
