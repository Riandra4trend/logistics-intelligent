"""Road/time restrictions (LG-FR-26): odd-even plate zones (ganjil-genap), truck bans, no-entry zones.

Matrix-based routing cannot forbid *driving through* a zone; we enforce *serving inside* a zone during its
active hours (the dominant operational constraint). Toll avoidance is handled by the routing engine
(OSRM `exclude=toll` / Valhalla `use_tolls`).
"""
from __future__ import annotations

from datetime import date

from app.core.timeutil import combine_local, weekday_key
from app.models import RestrictionZone
from app.services import geo
from app.services.planning.model import HORIZON_S, PStop, PVehicle


def zone_windows(zone: RestrictionZone, d: date, tz: str, origin) -> list[tuple[int, int]]:
    if not zone.is_active:
        return []
    if zone.kind == "no_entry" and not zone.schedule:
        return [(0, HORIZON_S)]
    out = []
    wk = weekday_key(d)
    for sch in zone.schedule or []:
        days = sch.get("weekdays") or []
        if days and wk not in days:
            continue
        try:
            a = int((combine_local(d, sch["start"], tz) - origin).total_seconds())
            b = int((combine_local(d, sch["end"], tz) - origin).total_seconds())
        except (KeyError, ValueError):
            continue
        if b <= a:
            b += 86_400
        out.append((a, b))
    return out


def vehicle_affected(zone: RestrictionZone, vehicle_type: str, parity: str | None, d: date) -> bool:
    if zone.vehicle_types and vehicle_type not in zone.vehicle_types:
        return False
    if zone.kind == "odd_even":
        if parity is None:
            return False
        date_parity = "odd" if d.day % 2 == 1 else "even"
        return parity != date_parity
    return True


def apply_restrictions(stops: list[PStop], vehicles: list[PVehicle], zones: list[RestrictionZone], d: date,
                       tz: str, origin) -> int:
    """Adds per-vehicle forbidden service intervals to stops inside active zones. Returns #affected stops."""
    active = [(z, zone_windows(z, d, tz, origin)) for z in zones if z.is_active]
    active = [(z, w) for z, w in active if w]
    if not active:
        return 0
    affected = 0
    for s in stops:
        hit = False
        for z, windows in active:
            if not geo.point_in_polygon(s.lat, s.lng, z.polygon):
                continue
            for v in vehicles:
                if vehicle_affected(z, v.vehicle_type, v.plate_parity, d):
                    for a, b in windows:
                        s.forbidden.append((v.key, a, b))
                        hit = True
        affected += hit
    return affected
