"""Geometry helpers: haversine, polylines, point-in-polygon, distance to path, H3 wrappers, area naming."""
from __future__ import annotations

import math
from collections.abc import Iterable, Sequence

import h3
import numpy as np

EARTH_R = 6_371_008.8
INDONESIA_BBOX = (-11.5, 94.5, 6.5, 141.5)  # lat_min, lng_min, lat_max, lng_max


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(min(1.0, math.sqrt(a)))


def haversine_matrix(points: Sequence[tuple[float, float]]) -> np.ndarray:
    """Pairwise great-circle distances in meters (float64 NxN)."""
    if not points:
        return np.zeros((0, 0))
    arr = np.radians(np.asarray(points, dtype=np.float64))
    lat, lng = arr[:, 0][:, None], arr[:, 1][:, None]
    dlat = lat.T - lat
    dlng = lng.T - lng
    a = np.sin(dlat / 2) ** 2 + np.cos(lat) * np.cos(lat.T) * np.sin(dlng / 2) ** 2
    return 2 * EARTH_R * np.arcsin(np.minimum(1.0, np.sqrt(a)))


def bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lng2 - lng1)
    x = math.sin(dl) * math.cos(p2)
    y = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def angle_diff(a: float, b: float) -> float:
    d = abs(a - b) % 360
    return 360 - d if d > 180 else d


def valid_coord(lat: float | None, lng: float | None, indonesia_only: bool = False) -> bool:
    if lat is None or lng is None:
        return False
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return False
    if abs(lat) < 1e-6 and abs(lng) < 1e-6:  # (0,0) "null island" from broken GPS / geocoders
        return False
    if indonesia_only:
        la0, lo0, la1, lo1 = INDONESIA_BBOX
        return la0 <= lat <= la1 and lo0 <= lng <= lo1
    return True


# --- encoded polylines (precision 5) --------------------------------------------------------------

def encode_polyline(points: Iterable[tuple[float, float]], precision: int = 5) -> str:
    factor = 10 ** precision
    out: list[str] = []
    prev_lat = prev_lng = 0
    for lat, lng in points:
        ilat, ilng = int(round(lat * factor)), int(round(lng * factor))
        for delta in (ilat - prev_lat, ilng - prev_lng):
            v = ~(delta << 1) if delta < 0 else (delta << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev_lat, prev_lng = ilat, ilng
    return "".join(out)


def decode_polyline(encoded: str, precision: int = 5) -> list[tuple[float, float]]:
    factor = 10 ** precision
    coords: list[tuple[float, float]] = []
    idx = lat = lng = 0
    n = len(encoded)
    while idx < n:
        for which in (0, 1):
            shift = result = 0
            while True:
                b = ord(encoded[idx]) - 63
                idx += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else (result >> 1)
            if which == 0:
                lat += delta
            else:
                lng += delta
        coords.append((lat / factor, lng / factor))
    return coords


# --- distances to paths ---------------------------------------------------------------------------

def _project(lat: float, lng: float, lat0: float) -> tuple[float, float]:
    k = math.cos(math.radians(lat0))
    return (math.radians(lng) * EARTH_R * k, math.radians(lat) * EARTH_R)


def distance_to_path_m(lat: float, lng: float, path: Sequence[tuple[float, float]]) -> float:
    """Shortest distance (meters) from a point to a polyline, equirectangular projection (accurate < 50 km)."""
    if not path:
        return float("inf")
    if len(path) == 1:
        return haversine_m(lat, lng, path[0][0], path[0][1])
    px, py = _project(lat, lng, lat)
    best = float("inf")
    prev = _project(path[0][0], path[0][1], lat)
    for la, lo in path[1:]:
        cur = _project(la, lo, lat)
        ax, ay = prev
        bx, by = cur
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        if seg2 <= 1e-9:
            d = math.hypot(px - ax, py - ay)
        else:
            t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg2))
            d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
        best = min(best, d)
        prev = cur
    return best


def path_length_m(path: Sequence[tuple[float, float]]) -> float:
    return sum(haversine_m(a[0], a[1], b[0], b[1]) for a, b in zip(path, path[1:]))


# --- polygons -------------------------------------------------------------------------------------

def _ring_contains(lng: float, lat: float, ring: Sequence[Sequence[float]]) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat):
            x_cross = (xj - xi) * (lat - yi) / ((yj - yi) or 1e-15) + xi
            if lng < x_cross:
                inside = not inside
        j = i
    return inside


def point_in_polygon(lat: float, lng: float, geometry: dict) -> bool:
    """GeoJSON Polygon / MultiPolygon containment (holes respected)."""
    if not geometry:
        return False
    gtype = geometry.get("type")
    coords = geometry.get("coordinates") or []
    polys = [coords] if gtype == "Polygon" else coords if gtype == "MultiPolygon" else []
    for poly in polys:
        if not poly:
            continue
        if _ring_contains(lng, lat, poly[0]) and not any(_ring_contains(lng, lat, hole) for hole in poly[1:]):
            return True
    return False


def polygon_valid(geometry: dict) -> bool:
    try:
        if geometry.get("type") != "Polygon":
            return False
        ring = geometry["coordinates"][0]
        return len(ring) >= 4 and all(-180 <= p[0] <= 180 and -90 <= p[1] <= 90 for p in ring)
    except (KeyError, IndexError, TypeError):
        return False


# --- H3 -------------------------------------------------------------------------------------------

def cell(lat: float, lng: float, res: int = 9) -> str:
    return h3.latlng_to_cell(lat, lng, res)


def cell_center(c: str) -> tuple[float, float]:
    return h3.cell_to_latlng(c)


def disk(c: str, k: int) -> list[str]:
    return list(h3.grid_disk(c, k))


def cells_to_multipolygon(cells: Iterable[str]) -> dict:
    cells = list(cells)
    if not cells:
        return {"type": "MultiPolygon", "coordinates": []}
    shape = h3.cells_to_h3shape(cells)
    geo = shape.__geo_interface__
    if geo["type"] == "Polygon":
        return {"type": "MultiPolygon", "coordinates": [geo["coordinates"]]}
    return {"type": "MultiPolygon", "coordinates": geo["coordinates"]}


# --- built-in gazetteer (offline area names for the Bandung pilot; extend per city) ------------------

BANDUNG_AREAS: list[tuple[str, float, float]] = [
    ("Sumur Bandung", -6.9147, 107.6098), ("Braga", -6.9175, 107.6091), ("Asia Afrika", -6.9218, 107.6070),
    ("Andir", -6.9131, 107.5799), ("Astanaanyar", -6.9286, 107.6006), ("Bojongloa Kaler", -6.9310, 107.5858),
    ("Bojongloa Kidul", -6.9490, 107.5947), ("Babakan Ciparay", -6.9410, 107.5770), ("Bandung Kulon", -6.9289, 107.5620),
    ("Bandung Kidul", -6.9550, 107.6290), ("Bandung Wetan", -6.9030, 107.6150), ("Cibeunying Kaler", -6.8890, 107.6340),
    ("Cibeunying Kidul", -6.9010, 107.6440), ("Cicendo", -6.9030, 107.5900), ("Cidadap", -6.8640, 107.6030),
    ("Coblong", -6.8870, 107.6130), ("Sukajadi", -6.8890, 107.5890), ("Sukasari", -6.8690, 107.5850),
    ("Regol", -6.9370, 107.6110), ("Lengkong", -6.9300, 107.6240), ("Batununggal", -6.9290, 107.6360),
    ("Kiaracondong", -6.9230, 107.6460), ("Antapani", -6.9130, 107.6620), ("Arcamanik", -6.9120, 107.6800),
    ("Mandalajati", -6.8990, 107.6680), ("Ujungberung", -6.9070, 107.7010), ("Cibiru", -6.9190, 107.7240),
    ("Cinambo", -6.9300, 107.6950), ("Gedebage", -6.9480, 107.6950), ("Rancasari", -6.9450, 107.6700),
    ("Buahbatu", -6.9480, 107.6480), ("Panyileukan", -6.9330, 107.7100), ("Dago", -6.8740, 107.6180),
    ("Pasteur", -6.8940, 107.5770), ("Cimahi", -6.8722, 107.5425), ("Dayeuhkolot", -6.9890, 107.6260),
    ("Jakarta Pusat", -6.1865, 106.8341), ("Jakarta Selatan", -6.2615, 106.8106), ("Jakarta Barat", -6.1683, 106.7588),
    ("Jakarta Timur", -6.2250, 106.9004), ("Jakarta Utara", -6.1384, 106.8638), ("Tangerang", -6.1783, 106.6319),
    ("Bekasi", -6.2383, 106.9756), ("Depok", -6.4025, 106.7942), ("Surabaya", -7.2575, 112.7521),
]


def area_name(lat: float | None, lng: float | None, max_km: float = 8.0) -> str | None:
    """Nearest known area (kecamatan-level) name, or an H3-based label when far from any known area."""
    if not valid_coord(lat, lng):
        return None
    best, best_d = None, float("inf")
    for name, la, lo in BANDUNG_AREAS:
        d = haversine_m(lat, lng, la, lo)
        if d < best_d:
            best, best_d = name, d
    if best_d <= max_km * 1000:
        return best
    return f"Area {cell(lat, lng, 6)[-6:]}"
