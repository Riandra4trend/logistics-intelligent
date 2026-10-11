"""Synthetic history to bootstrap the ETA model before a pilot has real legs (replaced by `POST /eta/train`)."""
from __future__ import annotations

import numpy as np

from app.services import geo
from app.services.eta.model import feature_row
from app.services.eta.service_time import BASE_SERVICE_S

ADDRESS_TYPES = list(BASE_SERVICE_S)


def synthetic_training_set(n: int = 12_000, seed: int = 42):
    rng = np.random.default_rng(seed)
    areas = [geo.cell(la, lo, 7) for _, la, lo in geo.BANDUNG_AREAS[:36]]
    area_effect = {a: rng.normal(0, 0.08) for a in areas}
    drivers = [f"drv-{i:02d}" for i in range(40)]
    driver_effect = {d: rng.normal(0, 0.07) for d in drivers}
    vehicles = ["motorbike"] * 6 + ["car", "van", "cde"]
    travel_rows, ratios, service_rows, services = [], [], [], []
    for _ in range(n):
        hour = int(rng.integers(6, 21))
        weekday = int(rng.integers(0, 7))
        area = areas[int(rng.integers(0, len(areas)))]
        drv = drivers[int(rng.integers(0, len(drivers)))]
        vt = vehicles[int(rng.integers(0, len(vehicles)))]
        rain = float(rng.exponential(6)) if rng.random() < 0.22 else 0.0
        parcels = int(rng.integers(1, 6))
        dist = float(rng.uniform(250, 9000))
        base = dist / (7.5 if vt == "motorbike" else 6.5)
        rush = (7 <= hour <= 9) or (16 <= hour <= 19)
        mu = 0.04 + (0.16 if rush else 0.0) * (0.6 if vt == "motorbike" else 1.0) + (0.10 if rain > 2 else 0.0) \
            + area_effect[area] + driver_effect[drv] - (0.05 if weekday >= 5 else 0.0)
        ratio = float(np.exp(rng.normal(mu, 0.17 + (0.05 if rush else 0))))
        at = ADDRESS_TYPES[int(rng.integers(0, len(ADDRESS_TYPES)))]
        row = feature_row(hour, weekday, area, vt, drv, rain, parcels, base, dist, at)
        travel_rows.append(row)
        ratios.append(ratio)
        svc = BASE_SERVICE_S[at] * float(np.exp(rng.normal(driver_effect[drv] * 0.5, 0.25))) + 25 * (parcels - 1)
        service_rows.append(row)
        services.append(max(45.0, svc))
    return travel_rows, ratios, service_rows, services
