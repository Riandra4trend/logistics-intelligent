"""File storage for proof-of-delivery media with signed, expiring URLs (img tags cannot send bearer tokens)."""
from __future__ import annotations

import os
import time
import uuid
from pathlib import Path

from app.core.config import settings
from app.core.security import sign, verify_signature
from app.core.timeutil import utcnow

ALLOWED_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}


def root() -> Path:
    p = Path(settings.storage_dir)
    p.mkdir(parents=True, exist_ok=True)
    return p


def save_bytes(data: bytes, content_type: str, prefix: str = "pod") -> str:
    ext = ALLOWED_TYPES.get(content_type, ".bin")
    now = utcnow()
    rel = f"{prefix}/{now:%Y/%m/%d}/{uuid.uuid4().hex}{ext}"
    path = root() / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    os.replace(tmp, path)  # atomic: never serve half-written files
    return rel


def resolve(rel: str) -> Path | None:
    base = root().resolve()
    path = (base / rel).resolve()
    if base not in path.parents or not path.is_file():
        return None
    return path


def signed_url(rel: str, ttl_s: int | None = None) -> str:
    exp = int(time.time()) + (ttl_s or settings.file_url_ttl_s)
    sig = sign(f"{rel}|{exp}", "file")
    return f"/api/v1/files/{rel}?exp={exp}&sig={sig}"


def verify(rel: str, exp: int, sig: str) -> bool:
    return exp >= int(time.time()) and verify_signature(f"{rel}|{exp}", sig, "file")


def delete_older_than(days: int) -> int:
    """Retention per client policy (PRD privacy): remove POD media older than `days`."""
    cutoff = time.time() - days * 86400
    removed = 0
    for p in root().rglob("*"):
        if p.is_file() and p.stat().st_mtime < cutoff:
            p.unlink(missing_ok=True)
            removed += 1
    return removed
