"""Travel-time/distance matrices, route geometry and isochrones.

Providers (LG stack): OSRM (car / motorbike / truck profiles), Valhalla (motorcycle costing, isochrones,
exclude_polygons) and a calibrated haversine model used as a fallback whenever an engine is not configured,
times out or returns unroutable pairs. On top of any provider we apply a time-of-day congestion profile and
the fleet-learned H3 traffic factors / active road-blockage incidents (LG-FR-34).
"""
from __future__ import annotations

import hashlib
import logging
import math
import threading
from collections import OrderedDict
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime

import httpx
import numpy as np

from app.core.config import settings
from app.core.timeutil import to_local, utcnow
from app.services import geo

log = logging.getLogger("app.routing")

PROFILE_BY_VEHICLE = {"motorbike": "motorbike", "car": "car", "van": "car", "cde": "truck", "cdd": "truck",
                      "wingbox": "truck"}
VEHICLE_RANK = {"motorbike": 0, "car": 1, "van": 2, "cde": 3, "cdd": 4, "wingbox": 5}

# Free-flow urban speeds (km/h) and road circuity for the haversine model, calibrated for Indonesian cities.
_BASE_SPEED = {"motorbike": 30.0, "car": 26.0, "truck": 20.0}
_CIRCUITY = {"motorbike": 1.30, "car": 1.38, "truck": 1.42}
# Congestion multiplier on travel time by local hour (Bandung/Jakarta-like weekday pattern).
_HOUR_FACTOR = [0.80, 0.78, 0.78, 0.80, 0.85, 0.95, 1.10, 1.45, 1.50, 1.30, 1.15, 1.15,
                1.20, 1.15, 1.15, 1.20, 1.35, 1.55, 1.60, 1.35, 1.15, 1.05, 0.95, 0.85]
_WEEKEND_DAMPING = 0.85
_MOTORBIKE_EXPONENT = 0.6  # motorbikes filter through traffic


def profile_for(vehicle_type: str) -> str:
    return PROFILE_BY_VEHICLE.get(vehicle_type, "car")


def congestion_factor(when: datetime | None, profile: str, tzname: str | None = None) -> float:
    if when is None:
        return 1.0
    local = to_local(when, tzname or settings.default_timezone)
    f = _HOUR_FACTOR[local.hour]
    if local.weekday() >= 5:
        f = 1 + (f - 1) * _WEEKEND_DAMPING if f > 1 else f
    if profile == "motorbike":
        f = f ** _MOTORBIKE_EXPONENT
    return f


@dataclass
class Matrix:
    durations: np.ndarray            # int64 seconds
    distances: np.ndarray            # int64 meters
    source: str = "haversine"
    degraded: bool = False
    notes: list[str] = field(default_factory=list)


class _LRU:
    """Matrix cache bounded by total number of cells (not entries)."""

    def __init__(self, max_cells: int = 30_000_000):
        self.max_cells = max_cells
        self.cells = 0
        self.data: OrderedDict[str, Matrix] = OrderedDict()
        self.lock = threading.Lock()

    def get(self, key: str) -> Matrix | None:
        with self.lock:
            m = self.data.get(key)
            if m is not None:
                self.data.move_to_end(key)
            return m

    def put(self, key: str, m: Matrix) -> None:
        size = int(m.durations.size)
        if size > self.max_cells:
            return
        with self.lock:
            if key in self.data:
                return
            self.data[key] = m
            self.cells += size
            while self.cells > self.max_cells and self.data:
                _, old = self.data.popitem(last=False)
                self.cells -= int(old.durations.size)

    def clear(self) -> None:
        with self.lock:
            self.data.clear()
            self.cells = 0


class TrafficOverlay:
    """Multiplicative travel-time factors from fleet GPS (per H3 res-8 cell × hour of week) and incidents."""

    def __init__(self):
        self.cell_factors: dict[tuple[str, int], float] = {}
        self.incidents: list[tuple[float, float, float, float]] = []  # lat, lng, radius_m, factor
        self.lock = threading.Lock()
        self.version = 0

    def load(self, cell_factors: dict[tuple[str, int], float], incidents: list[tuple[float, float, float, float]]):
        with self.lock:
            self.cell_factors = dict(cell_factors)
            self.incidents = list(incidents)
            self.version += 1

    def point_factors(self, points: Sequence[tuple[float, float]], how: int) -> np.ndarray:
        if not self.cell_factors:
            return np.ones(len(points))
        out = np.ones(len(points))
        for i, (la, lo) in enumerate(points):
            out[i] = self.cell_factors.get((geo.cell(la, lo, 8), how), 1.0)
        return out

    def incident_factor_matrix(self, points: Sequence[tuple[float, float]]) -> np.ndarray | None:
        if not self.incidents or len(points) == 0:
            return None
        pts = np.asarray(points, dtype=np.float64)
        lat0 = float(pts[:, 0].mean())
        k = math.cos(math.radians(lat0))
        xs = np.radians(pts[:, 1]) * geo.EARTH_R * k
        ys = np.radians(pts[:, 0]) * geo.EARTH_R
        ax, ay = xs[:, None], ys[:, None]
        bx, by = xs[None, :], ys[None, :]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        fac = np.ones((len(points), len(points)))
        for la, lo, radius, factor in self.incidents:
            px = math.radians(lo) * geo.EARTH_R * k
            py = math.radians(la) * geo.EARTH_R
            with np.errstate(invalid="ignore", divide="ignore"):
                t = np.clip(((px - ax) * dx + (py - ay) * dy) / np.where(seg2 > 1e-9, seg2, 1.0), 0.0, 1.0)
            d = np.hypot(px - (ax + t * dx), py - (ay + t * dy))
            fac = np.where(d <= radius, np.maximum(fac, factor), fac)
        np.fill_diagonal(fac, 1.0)
        return fac


traffic_overlay = TrafficOverlay()


class RoutingService:
    def __init__(self):
        self.cache = _LRU()
        self._client = httpx.Client(timeout=settings.routing_timeout_s)
        self._pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="routing")
        self._down_until: dict[str, float] = {}

    # ------------------------------------------------------------------ provider selection
    def provider_for(self, profile: str) -> str:
        pref = settings.routing_provider
        osrm = self._osrm_url(profile)
        if pref == "haversine":
            return "haversine"
        if pref == "osrm":
            return "osrm" if osrm else "haversine"
        if pref == "valhalla":
            return "valhalla" if settings.valhalla_url else "haversine"
        if osrm:
            return "osrm"
        if settings.valhalla_url:
            return "valhalla"
        return "haversine"

    def describe(self) -> str:
        return self.provider_for("car")

    def _osrm_url(self, profile: str) -> str | None:
        return {"motorbike": settings.osrm_motorbike_url or settings.osrm_car_url,
                "car": settings.osrm_car_url,
                "truck": settings.osrm_truck_url or settings.osrm_car_url}.get(profile)

    def _is_down(self, name: str) -> bool:
        import time
        return self._down_until.get(name, 0) > time.monotonic()

    def _mark_down(self, name: str, seconds: float = 60) -> None:
        import time
        self._down_until[name] = time.monotonic() + seconds

    # ------------------------------------------------------------------ matrices
    def matrix(self, points: Sequence[tuple[float, float]], profile: str = "car", depart_at: datetime | None = None,
               avoid_toll: bool = False, tzname: str | None = None, apply_traffic: bool = True) -> Matrix:
        n = len(points)
        if n == 0:
            return Matrix(np.zeros((0, 0), dtype=np.int64), np.zeros((0, 0), dtype=np.int64))
        when = depart_at or utcnow()
        local = to_local(when, tzname or settings.default_timezone)
        how = local.weekday() * 24 + local.hour
        key = self._key(points, profile, avoid_toll, how, traffic_overlay.version if apply_traffic else -1)
        cached = self.cache.get(key)
        if cached is not None:
            return cached

        provider = self.provider_for(profile)
        base: Matrix | None = None
        if provider == "osrm" and not self._is_down("osrm:" + profile):
            base = self._osrm_matrix(points, profile, avoid_toll)
        elif provider == "valhalla" and not self._is_down("valhalla"):
            base = self._valhalla_matrix(points, profile, avoid_toll)
        if base is None:
            base = self._haversine_matrix(points, profile)
            if provider != "haversine":
                base.degraded = True
                base.notes.append(f"{provider} unavailable, used haversine estimate")

        durations = base.durations.astype(np.float64)
        factor = congestion_factor(when, profile, tzname)
        durations *= factor
        if apply_traffic:
            pf = traffic_overlay.point_factors(points, how)
            if not np.all(pf == 1.0):
                durations *= (pf[:, None] + pf[None, :]) / 2.0
            inc = traffic_overlay.incident_factor_matrix(points)
            if inc is not None:
                durations *= inc
        np.fill_diagonal(durations, 0)
        out = Matrix(np.rint(durations).astype(np.int64), base.distances.astype(np.int64), base.source,
                     base.degraded, base.notes)
        self.cache.put(key, out)
        return out

    @staticmethod
    def _key(points, profile, avoid_toll, how, traffic_version) -> str:
        h = hashlib.sha1()
        h.update(f"{profile}|{avoid_toll}|{how}|{traffic_version}|".encode())
        for la, lo in points:
            h.update(f"{la:.5f},{lo:.5f};".encode())
        return h.hexdigest()

    def _haversine_matrix(self, points, profile: str) -> Matrix:
        d = geo.haversine_matrix(points) * _CIRCUITY.get(profile, 1.38)
        km = d / 1000.0
        speed = _BASE_SPEED.get(profile, 26.0) * (1.0 + 0.30 * np.minimum(1.0, km / 15.0))
        with np.errstate(divide="ignore", invalid="ignore"):
            secs = np.where(km > 0, km / speed * 3600.0, 0.0)
        return Matrix(np.rint(secs).astype(np.int64), np.rint(d).astype(np.int64), "haversine")

    def _osrm_matrix(self, points, profile: str, avoid_toll: bool) -> Matrix | None:
        url = self._osrm_url(profile)
        n = len(points)
        chunk = max(2, settings.osrm_max_table_size // 2)
        durations = np.full((n, n), -1.0)
        distances = np.full((n, n), -1.0)
        osrm_profile = "driving"  # each OSRM container serves one profile under the default name
        blocks = [(i, j) for i in range(0, n, chunk) for j in range(0, n, chunk)]

        def fetch(block):
            i0, j0 = block
            src = list(range(i0, min(n, i0 + chunk)))
            dst = list(range(j0, min(n, j0 + chunk)))
            idx = sorted(set(src) | set(dst))
            pos = {g: k for k, g in enumerate(idx)}
            coords = ";".join(f"{points[g][1]:.6f},{points[g][0]:.6f}" for g in idx)
            params = {"annotations": "duration,distance",
                      "sources": ";".join(str(pos[g]) for g in src),
                      "destinations": ";".join(str(pos[g]) for g in dst)}
            if avoid_toll:
                params["exclude"] = "toll"
            r = self._client.get(f"{url}/table/v1/{osrm_profile}/{coords}", params=params)
            r.raise_for_status()
            body = r.json()
            if body.get("code") != "Ok":
                raise RuntimeError(body.get("message") or body.get("code"))
            return src, dst, body["durations"], body.get("distances")

        try:
            for src, dst, dur, dist in self._pool.map(fetch, blocks):
                for a, gi in enumerate(src):
                    for b, gj in enumerate(dst):
                        v = dur[a][b]
                        durations[gi, gj] = -1 if v is None else v
                        if dist is not None and dist[a][b] is not None:
                            distances[gi, gj] = dist[a][b]
        except Exception as exc:
            log.warning("OSRM matrix failed (%s): %s", profile, exc)
            self._mark_down("osrm:" + profile)
            return None
        return self._fill_missing(points, profile, durations, distances, "osrm")

    def _valhalla_matrix(self, points, profile: str, avoid_toll: bool) -> Matrix | None:
        costing = {"motorbike": "motorcycle", "car": "auto", "truck": "truck"}[profile]
        n = len(points)
        chunk = 50
        durations = np.full((n, n), -1.0)
        distances = np.full((n, n), -1.0)
        locs = [{"lat": la, "lon": lo} for la, lo in points]
        options = {costing: {"use_tolls": 0.0 if avoid_toll else 0.5}}
        try:
            for i0 in range(0, n, chunk):
                for j0 in range(0, n, chunk):
                    body = {"sources": locs[i0:i0 + chunk], "targets": locs[j0:j0 + chunk], "costing": costing,
                            "costing_options": options}
                    r = self._client.post(f"{settings.valhalla_url}/sources_to_targets", json=body)
                    r.raise_for_status()
                    rows = r.json()["sources_to_targets"]
                    for a, row in enumerate(rows):
                        for b, cellv in enumerate(row):
                            if cellv.get("time") is not None:
                                durations[i0 + a, j0 + b] = cellv["time"]
                                distances[i0 + a, j0 + b] = (cellv.get("distance") or 0) * 1000.0
        except Exception as exc:
            log.warning("Valhalla matrix failed: %s", exc)
            self._mark_down("valhalla")
            return None
        return self._fill_missing(points, profile, durations, distances, "valhalla")

    def _fill_missing(self, points, profile, durations, distances, source) -> Matrix:
        missing = durations < 0
        notes: list[str] = []
        degraded = False
        if missing.any():
            est = self._haversine_matrix(points, profile)
            # unroutable pairs: penalised estimate keeps the solver feasible but discourages them
            durations = np.where(missing, est.durations * 1.5, durations)
            distances = np.where(distances < 0, est.distances * 1.3, distances)
            np.fill_diagonal(durations, 0)
            np.fill_diagonal(distances, 0)
            degraded = True
            notes.append(f"{int(missing.sum())} unroutable pairs estimated")
        distances = np.where(distances < 0, 0, distances)
        return Matrix(np.rint(durations).astype(np.int64), np.rint(distances).astype(np.int64), source, degraded, notes)

    # ------------------------------------------------------------------ geometry
    def route_geometry(self, points: Sequence[tuple[float, float]], profile: str = "car") -> tuple[str | None, str]:
        pts = [p for p in points if geo.valid_coord(*p)]
        if len(pts) < 2:
            return (geo.encode_polyline(pts) if pts else None), "straight"
        provider = self.provider_for(profile)
        try:
            if provider == "osrm" and not self._is_down("osrm:" + profile):
                coords: list[tuple[float, float]] = []
                for start in range(0, len(pts) - 1, 90):
                    seg = pts[start:start + 91]
                    c = ";".join(f"{lo:.6f},{la:.6f}" for la, lo in seg)
                    r = self._client.get(f"{self._osrm_url(profile)}/route/v1/driving/{c}",
                                         params={"overview": "full", "geometries": "polyline"})
                    r.raise_for_status()
                    body = r.json()
                    if body.get("code") != "Ok":
                        raise RuntimeError(body.get("code"))
                    part = geo.decode_polyline(body["routes"][0]["geometry"])
                    coords.extend(part if not coords else part[1:])
                return geo.encode_polyline(coords), "osrm"
            if provider == "valhalla" and not self._is_down("valhalla"):
                costing = {"motorbike": "motorcycle", "car": "auto", "truck": "truck"}[profile]
                body = {"locations": [{"lat": la, "lon": lo} for la, lo in pts], "costing": costing}
                r = self._client.post(f"{settings.valhalla_url}/route", json=body)
                r.raise_for_status()
                coords = []
                for leg in r.json()["trip"]["legs"]:
                    part = geo.decode_polyline(leg["shape"], precision=6)
                    coords.extend(part if not coords else part[1:])
                return geo.encode_polyline(coords), "valhalla"
        except Exception as exc:
            log.warning("route geometry via %s failed: %s", provider, exc)
        return geo.encode_polyline(pts), "straight"

    # ------------------------------------------------------------------ isochrones (LG-FR-112)
    def isochrones(self, lat: float, lng: float, minutes: list[int], profile: str = "motorbike") -> list[dict] | None:
        if not settings.valhalla_url or self._is_down("valhalla"):
            return None
        costing = {"motorbike": "motorcycle", "car": "auto", "truck": "truck"}[profile]
        body = {"locations": [{"lat": lat, "lon": lng}], "costing": costing,
                "contours": [{"time": m} for m in sorted(minutes)], "polygons": True}
        try:
            r = self._client.post(f"{settings.valhalla_url}/isochrone", json=body)
            r.raise_for_status()
            out = []
            for feat in r.json().get("features", []):
                g = feat["geometry"]
                if g["type"] == "Polygon":
                    g = {"type": "MultiPolygon", "coordinates": [g["coordinates"]]}
                out.append({"minutes": int(feat["properties"]["contour"]), "geometry": g})
            return sorted(out, key=lambda x: x["minutes"])
        except Exception as exc:
            log.warning("valhalla isochrone failed: %s", exc)
            self._mark_down("valhalla")
            return None

    def travel_seconds(self, a: tuple[float, float], b: tuple[float, float], profile: str,
                       when: datetime | None = None) -> int:
        m = self.matrix([a, b], profile, when)
        return int(m.durations[0, 1])


routing = RoutingService()
