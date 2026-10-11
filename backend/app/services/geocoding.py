"""Geocoding with confidence (LG-FR-05).

Priority: customer map pin (1.0) → location learned from driver drop points (0.8–0.95) → Nominatim / Pelias on
OSM (scored by match level and distance to the depot) → built-in area gazetteer (low confidence → review).
Orders below `geocode_confidence_threshold` are flagged `needs_geocode` and excluded from planning.
"""
from __future__ import annotations

import hashlib
import logging
import re
import statistics
from dataclasses import dataclass

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import AddressLearning
from app.services import geo

log = logging.getLogger("app.geocoding")
_client = httpx.Client(timeout=6.0, headers={"User-Agent": "logistics-intelligent/1.0"})


@dataclass
class GeoResult:
    lat: float
    lng: float
    confidence: float
    source: str
    area_name: str | None
    address: str


_ABBREV = {r"\bjln?\.?\b": "jalan", r"\bjl\b": "jalan", r"\bgg\.?\b": "gang", r"\bkel\.?\b": "kelurahan",
           r"\bkec\.?\b": "kecamatan", r"\bkomp\.?\b": "komplek", r"\bperum\.?\b": "perumahan", r"\bno\.?\b": "nomor"}


def normalize_address(text: str) -> str:
    s = (text or "").lower()
    for pat, rep in _ABBREV.items():
        s = re.sub(pat, rep, s)
    s = re.sub(r"[^\w\s/]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def address_key(text: str) -> str:
    return hashlib.sha256(normalize_address(text).encode()).hexdigest()


def learned(db: Session, address: str) -> GeoResult | None:
    row = db.scalar(select(AddressLearning).where(AddressLearning.key == address_key(address)))
    if row is None or row.samples < 1:
        return None
    conf = min(0.95, 0.75 + 0.05 * row.samples)
    return GeoResult(row.lat, row.lng, conf, "driver_learned", geo.area_name(row.lat, row.lng), address)


def learn_drop_point(db: Session, address: str, lat: float, lng: float, accuracy_m: float | None) -> None:
    """Driver delivered here: refine the address location (robust median of recent drop points)."""
    if not address or not geo.valid_coord(lat, lng) or (accuracy_m is not None and accuracy_m > 60):
        return
    key = address_key(address)
    row = db.scalar(select(AddressLearning).where(AddressLearning.key == key))
    if row is None:
        row = AddressLearning(key=key, sample_address=address[:500], lat=lat, lng=lng, samples=0, points=[])
        db.add(row)
    pts = list(row.points or []) + [[round(lat, 6), round(lng, 6)]]
    pts = pts[-15:]
    row.points = pts
    row.samples = (row.samples or 0) + 1
    row.lat = statistics.median(p[0] for p in pts)
    row.lng = statistics.median(p[1] for p in pts)


def _score_nominatim(item: dict, near: tuple[float, float] | None) -> float:
    addr = item.get("address", {}) or {}
    if "house_number" in addr:
        conf = 0.88
    elif item.get("addresstype") in ("road", "building", "amenity", "shop") or "road" in addr:
        conf = 0.66
    elif any(k in addr for k in ("neighbourhood", "suburb", "village", "quarter", "hamlet")):
        conf = 0.45
    else:
        conf = 0.25
    conf *= 0.85 + 0.15 * min(1.0, float(item.get("importance") or 0.3) * 2)
    if near is not None:
        d = geo.haversine_m(near[0], near[1], float(item["lat"]), float(item["lon"]))
        if d > 60_000:
            conf *= 0.4
        elif d > 30_000:
            conf *= 0.75
    return round(min(conf, 0.95), 3)


def _provider_candidates(address: str, near: tuple[float, float] | None, limit: int = 5) -> list[GeoResult]:
    out: list[GeoResult] = []
    try:
        if settings.geocoder == "nominatim" and settings.nominatim_url:
            params = {"q": address, "format": "jsonv2", "addressdetails": 1, "countrycodes": "id", "limit": limit}
            if near:
                params["viewbox"] = f"{near[1] - 0.5},{near[0] + 0.5},{near[1] + 0.5},{near[0] - 0.5}"
            r = _client.get(f"{settings.nominatim_url.rstrip('/')}/search", params=params)
            r.raise_for_status()
            for it in r.json():
                lat, lng = float(it["lat"]), float(it["lon"])
                out.append(GeoResult(lat, lng, _score_nominatim(it, near), "geocoded",
                                     geo.area_name(lat, lng) or (it.get("address", {}) or {}).get("suburb"),
                                     it.get("display_name", address)))
        elif settings.geocoder == "pelias" and settings.pelias_url:
            params = {"text": address, "boundary.country": "IDN", "size": limit}
            if near:
                params["focus.point.lat"], params["focus.point.lon"] = near
            r = _client.get(f"{settings.pelias_url.rstrip('/')}/v1/search", params=params)
            r.raise_for_status()
            for f in r.json().get("features", []):
                lng, lat = f["geometry"]["coordinates"]
                props = f.get("properties", {})
                conf = float(props.get("confidence", 0.5))
                if props.get("match_type") == "fallback":
                    conf *= 0.7
                out.append(GeoResult(lat, lng, round(conf, 3), "geocoded", geo.area_name(lat, lng),
                                     props.get("label", address)))
    except Exception as exc:
        log.warning("geocoder failed: %s", exc)
    return sorted(out, key=lambda g: -g.confidence)


def _gazetteer(address: str) -> GeoResult | None:
    norm = normalize_address(address)
    best = None
    for name, lat, lng in geo.BANDUNG_AREAS:
        if normalize_address(name) in norm:
            if best is None or len(name) > len(best[0]):
                best = (name, lat, lng)
    if best is None:
        return None
    return GeoResult(best[1], best[2], 0.4, "geocoded", best[0], address)


def geocode(db: Session, address: str, near: tuple[float, float] | None = None, lat: float | None = None,
            lng: float | None = None) -> GeoResult | None:
    if lat is not None and lng is not None and geo.valid_coord(lat, lng, indonesia_only=True):
        return GeoResult(lat, lng, 1.0, "customer_pin", geo.area_name(lat, lng), address)
    if address:
        hit = learned(db, address)
        if hit is not None:
            return hit
        cands = _provider_candidates(address, near, 3)
        if cands:
            return cands[0]
        return _gazetteer(address)
    return None


def search(db: Session, q: str, near: tuple[float, float] | None) -> list[dict]:
    results: list[GeoResult] = []
    hit = learned(db, q)
    if hit:
        results.append(hit)
    results.extend(_provider_candidates(q, near, 5))
    gz = _gazetteer(q)
    if gz:
        results.append(gz)
    seen, out = set(), []
    for r in results:
        k = (round(r.lat, 4), round(r.lng, 4))
        if k in seen:
            continue
        seen.add(k)
        out.append({"address": r.address, "location": {"lat": r.lat, "lng": r.lng}, "confidence": r.confidence,
                    "source": r.source, "area_name": r.area_name})
    return out[:8]
