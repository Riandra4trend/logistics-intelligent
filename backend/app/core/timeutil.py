"""Time helpers. Rule: everything stored and computed in UTC; local time only at the edges (depot timezone)."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo

UTC = timezone.utc
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def utcnow() -> datetime:
    return datetime.now(UTC)


@lru_cache(maxsize=64)
def tz(name: str | None) -> ZoneInfo:
    return ZoneInfo(name or "Asia/Jakarta")


def ensure_utc(dt: datetime | None) -> datetime | None:
    """Naive datetimes are interpreted as UTC (DB round-trips on SQLite drop tzinfo)."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def to_local(dt: datetime, tzname: str | None) -> datetime:
    return ensure_utc(dt).astimezone(tz(tzname))


def local_date(dt: datetime, tzname: str | None) -> date:
    return to_local(dt, tzname).date()


def today_local(tzname: str | None) -> date:
    return local_date(utcnow(), tzname)


def parse_hhmm(value: str) -> time:
    try:
        hh, mm = value.strip().split(":")[:2]
        h, m = int(hh), int(mm)
    except Exception as exc:
        raise ValueError(f"invalid time '{value}', expected HH:MM") from exc
    if h == 24 and m == 0:
        return time(23, 59, 59)
    if not (0 <= h <= 23 and 0 <= m <= 59):
        raise ValueError(f"invalid time '{value}', expected HH:MM")
    return time(h, m)


def combine_local(d: date, hhmm: str | time, tzname: str | None) -> datetime:
    """Local date + local wall time → aware UTC datetime."""
    t = parse_hhmm(hhmm) if isinstance(hhmm, str) else hhmm
    return datetime.combine(d, t, tzinfo=tz(tzname)).astimezone(UTC)


def local_midnight_utc(d: date, tzname: str | None) -> datetime:
    return datetime.combine(d, time(0, 0), tzinfo=tz(tzname)).astimezone(UTC)


def weekday_key(d: date) -> str:
    return WEEKDAYS[d.weekday()]


def fmt_hhmm(dt: datetime | None, tzname: str | None) -> str:
    if dt is None:
        return "-"
    return to_local(dt, tzname).strftime("%H:%M")


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return ensure_utc(dt).isoformat().replace("+00:00", "Z")


def round_to_minutes(dt: datetime, minutes: int, mode: str = "nearest") -> datetime:
    dt = ensure_utc(dt)
    base = dt.replace(second=0, microsecond=0)
    rem = base.minute % minutes
    if mode == "floor":
        return base - timedelta(minutes=rem)
    if mode == "ceil":
        if rem == 0 and dt.second == 0 and dt.microsecond == 0:
            return base
        return base + timedelta(minutes=(minutes - rem))
    if rem * 2 >= minutes:
        return base + timedelta(minutes=minutes - rem)
    return base - timedelta(minutes=rem)


def parse_datetime_local(value: str, tzname: str | None) -> datetime:
    """Parse ISO (with or without offset) or 'YYYY-MM-DD HH:MM' interpreted in depot local time."""
    v = value.strip().replace("/", "-")
    if v.endswith("Z"):
        v = v[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(v)
    except ValueError:
        for fmt in ("%d-%m-%Y %H:%M", "%Y-%m-%d %H:%M:%S", "%d-%m-%Y %H:%M:%S"):
            try:
                dt = datetime.strptime(v, fmt)
                break
            except ValueError:
                continue
        else:
            raise ValueError(f"invalid datetime '{value}'") from None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz(tzname))
    return dt.astimezone(UTC)
