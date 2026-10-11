"""Proof-of-delivery media checks (LG-FR-52) — lightweight computer vision with Pillow + NumPy.

* blur          : variance of the Laplacian on a normalised grayscale thumbnail
* exposure      : mean luminance / clipped-pixel ratio (too dark / too bright)
* resolution    : shortest side
* duplicates    : 64-bit difference hash (dHash); Hamming distance ≤ 6 against the driver's recent PODs flags a
                  re-used photo (common fraud pattern)
* signatures    : ink ratio on a binarised image (blank signature pad)
* location      : EXIF GPS (if present) or the device stamp vs the stop location
"""
from __future__ import annotations

import io
import logging
from dataclasses import dataclass, field
from datetime import timedelta

import numpy as np
from PIL import ExifTags, Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import PodRecord
from app.services import geo

log = logging.getLogger("app.pod")
Image.MAX_IMAGE_PIXELS = 40_000_000  # decompression-bomb guard

BLUR_THRESHOLD = 60.0
DARK_THRESHOLD = 45.0
BRIGHT_THRESHOLD = 225.0
MIN_SIDE = 480
DUP_HAMMING = 6
MIN_INK_RATIO = 0.004
LOCATION_MISMATCH_M = 400


@dataclass
class PodQuality:
    ok: bool = True
    issues: list[str] = field(default_factory=list)
    blur_score: float = 0.0
    brightness: float = 0.0
    dhash: str | None = None
    duplicate_of: str | None = None
    exif_location: tuple[float, float] | None = None
    width: int = 0
    height: int = 0

    def as_dict(self) -> dict:
        return {"ok": self.ok, "issues": self.issues, "blur_score": round(self.blur_score, 1),
                "brightness": round(self.brightness, 1), "duplicate_of": self.duplicate_of,
                "width": self.width, "height": self.height}


class InvalidImage(ValueError):
    pass


def load_image(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()  # structural check
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
        return img
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, SyntaxError) as exc:
        raise InvalidImage(str(exc)) from exc


def laplacian_variance(gray: np.ndarray) -> float:
    g = gray.astype(np.float64)
    lap = (-4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:])
    return float(lap.var())


def dhash(img: Image.Image, size: int = 8) -> str:
    small = np.asarray(img.convert("L").resize((size + 1, size), Image.Resampling.LANCZOS), dtype=np.int16)
    bits = (small[:, 1:] > small[:, :-1]).flatten()
    value = 0
    for b in bits:
        value = (value << 1) | int(b)
    return f"{value:016x}"


def hamming(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def _gps_from_exif(img: Image.Image) -> tuple[float, float] | None:
    try:
        exif = img.getexif()
        gps_ifd = exif.get_ifd(ExifTags.IFD.GPSInfo)
        if not gps_ifd:
            return None

        def conv(v, ref):
            d, m, s = (float(x) for x in v)
            val = d + m / 60 + s / 3600
            return -val if ref in ("S", "W") else val
        lat = conv(gps_ifd[2], gps_ifd[1])
        lng = conv(gps_ifd[4], gps_ifd[3])
        return (lat, lng) if geo.valid_coord(lat, lng) else None
    except Exception:
        return None


def analyze_photo(img: Image.Image) -> PodQuality:
    q = PodQuality(width=img.width, height=img.height)
    gray = img.convert("L")
    thumb = gray.copy()
    thumb.thumbnail((640, 640))
    arr = np.asarray(thumb)
    q.blur_score = laplacian_variance(arr)
    q.brightness = float(arr.mean())
    q.dhash = dhash(img)
    q.exif_location = _gps_from_exif(img)
    clipped_dark = float((arr < 15).mean())
    clipped_bright = float((arr > 245).mean())
    if q.blur_score < BLUR_THRESHOLD:
        q.issues.append("blurry")
    if q.brightness < DARK_THRESHOLD or clipped_dark > 0.6:
        q.issues.append("too_dark")
    elif q.brightness > BRIGHT_THRESHOLD or clipped_bright > 0.6:
        q.issues.append("too_bright")
    if min(img.width, img.height) < MIN_SIDE:
        q.issues.append("low_resolution")
    return q


def analyze_signature(img: Image.Image) -> PodQuality:
    q = PodQuality(width=img.width, height=img.height)
    if img.mode in ("RGBA", "LA"):
        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
        bg.alpha_composite(img.convert("RGBA"))
        img = bg
    arr = np.asarray(img.convert("L"))
    ink = float((arr < 128).mean())
    q.brightness = float(arr.mean())
    q.blur_score = ink * 1000
    if ink < MIN_INK_RATIO:
        q.issues.append("blank_signature")
    return q


def check(db: Session, data: bytes, kind: str, driver_id: str, stop_location: tuple[float, float] | None,
          device_location: tuple[float, float] | None) -> PodQuality:
    img = load_image(data)
    q = analyze_signature(img) if kind == "signature" else analyze_photo(img)
    if kind == "photo" and q.dhash:
        since = utcnow() - timedelta(days=7)
        for rec in db.scalars(select(PodRecord).where(PodRecord.driver_id == driver_id, PodRecord.kind == "photo",
                                                      PodRecord.created_at >= since, PodRecord.dhash.is_not(None))):
            if hamming(rec.dhash, q.dhash) <= DUP_HAMMING:
                q.issues.append("duplicate_photo")
                q.duplicate_of = rec.id
                break
    if stop_location is not None:
        loc = q.exif_location or device_location
        if loc is not None and geo.haversine_m(loc[0], loc[1], stop_location[0], stop_location[1]) > LOCATION_MISMATCH_M:
            q.issues.append("location_mismatch")
    q.ok = not q.issues
    return q
