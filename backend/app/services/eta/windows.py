"""Customer-facing ETA windows (LG-FR-43): rounded, at least 20 and at most 60 minutes wide."""
from __future__ import annotations

from datetime import datetime, timedelta

from app.core.timeutil import round_to_minutes

MIN_WIDTH = timedelta(minutes=20)
MAX_WIDTH = timedelta(minutes=60)


def customer_window(eta: datetime, p10: datetime | None, p90: datetime | None) -> tuple[datetime, datetime]:
    lo = p10 or eta - timedelta(minutes=10)
    hi = p90 or eta + timedelta(minutes=10)
    lo, hi = min(lo, eta), max(hi, eta)
    if hi - lo < MIN_WIDTH:
        pad = (MIN_WIDTH - (hi - lo)) / 2
        lo, hi = lo - pad, hi + pad
    if hi - lo > MAX_WIDTH:  # keep the window useful: centre on the median ETA
        lo, hi = eta - MAX_WIDTH * 0.4, eta + MAX_WIDTH * 0.6
    return round_to_minutes(lo, 5, "floor"), round_to_minutes(hi, 5, "ceil")


def shifted_enough(old: dict | None, new_start: datetime, new_end: datetime, minutes: int) -> bool:
    if not old:
        return True
    try:
        os_ = datetime.fromisoformat(old["start"].replace("Z", "+00:00"))
        oe = datetime.fromisoformat(old["end"].replace("Z", "+00:00"))
    except (KeyError, ValueError):
        return True
    delta = timedelta(minutes=minutes)
    return abs(new_start - os_) >= delta or abs(new_end - oe) >= delta
