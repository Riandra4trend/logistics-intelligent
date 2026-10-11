"""SLA matrix logic (LG-FR-10/12): cut-offs, promised deadlines, operating days, plan dates."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from app.core.timeutil import combine_local, parse_hhmm, to_local, weekday_key

DEFAULT_HOURS = {d: [{"open": "07:00", "close": "21:00"}] for d in ("mon", "tue", "wed", "thu", "fri", "sat")}


def day_intervals(opening_hours: dict | None, d: date) -> list[tuple[time, time]]:
    hours = opening_hours if opening_hours else DEFAULT_HOURS
    out = []
    for iv in hours.get(weekday_key(d), []) or []:
        try:
            out.append((parse_hhmm(iv["open"]), parse_hhmm(iv["close"])))
        except (KeyError, ValueError):
            continue
    return sorted(out)


def is_open_day(opening_hours: dict | None, d: date) -> bool:
    return bool(day_intervals(opening_hours, d))


def next_open_day(opening_hours: dict | None, d: date, include_today: bool = False) -> date:
    cur = d if include_today else d + timedelta(days=1)
    for _ in range(14):
        if is_open_day(opening_hours, cur):
            return cur
        cur += timedelta(days=1)
    return d + timedelta(days=1)  # misconfigured (never open): fall back to tomorrow


def open_close(opening_hours: dict | None, d: date, tzname: str) -> tuple[datetime, datetime] | None:
    iv = day_intervals(opening_hours, d)
    if not iv:
        return None
    return combine_local(d, iv[0][0], tzname), combine_local(d, iv[-1][1], tzname)


def next_opening(opening_hours: dict | None, after: datetime, tzname: str) -> datetime:
    """Earliest moment at or after `after` when the depot is open."""
    local = to_local(after, tzname)
    d = local.date()
    for _ in range(14):
        for start, end in day_intervals(opening_hours, d):
            s, e = combine_local(d, start, tzname), combine_local(d, end, tzname)
            if after <= s:
                return s
            if s <= after < e:
                return after
        d += timedelta(days=1)
    return after


def is_after_cutoff(service_type, created_at: datetime, opening_hours: dict | None, tzname: str) -> bool:
    local = to_local(created_at, tzname)
    if not is_open_day(opening_hours, local.date()):
        return True
    return local.time() > parse_hhmm(service_type.cutoff_time or "23:59")


def compute_deadline(service_type, created_at: datetime, opening_hours: dict | None, tzname: str,
                     window_start: datetime | None = None, window_end: datetime | None = None) -> datetime:
    """Promised deadline D for an order (customer window wins when given)."""
    rule = service_type.deadline_rule or {"kind": "same_day", "by": "21:00"}
    kind = rule.get("kind", "same_day")
    if window_end is not None:
        return window_end
    if kind == "customer_window":
        raise ValueError("window_required")
    local = to_local(created_at, tzname)
    after_cutoff = is_after_cutoff(service_type, created_at, opening_hours, tzname)
    if kind == "same_day":
        base = next_open_day(opening_hours, local.date(), include_today=not after_cutoff)
        deadline = combine_local(base, rule.get("by", "21:00"), tzname)
    elif kind == "next_day":
        base = local.date() if not after_cutoff else next_open_day(opening_hours, local.date())
        deadline = combine_local(next_open_day(opening_hours, base), rule.get("by", "21:00"), tzname)
    elif kind == "within_hours":
        hours = float(rule.get("hours", 4))
        if not after_cutoff:
            start = created_at
        else:  # clock starts at the next operating day's opening
            nd = next_open_day(opening_hours, local.date())
            oc = open_close(opening_hours, nd, tzname)
            start = oc[0] if oc else combine_local(nd, "08:00", tzname)
        deadline = start + timedelta(hours=hours)
    else:
        deadline = combine_local(local.date(), "21:00", tzname)
    if window_start is not None and deadline < window_start + timedelta(hours=1):
        deadline = window_start + timedelta(hours=1)
    return deadline


def compute_plan_date(service_type, created_at: datetime, opening_hours: dict | None, tzname: str,
                      waves: list[dict] | None, window_start: datetime | None = None) -> date:
    """Earliest local date on which the order can be put on a route."""
    ref = max(created_at, window_start) if window_start else created_at
    local = to_local(ref, tzname)
    d = local.date()
    if not is_open_day(opening_hours, d):
        return next_open_day(opening_hours, d)
    if window_start is not None and window_start > created_at:
        return d
    last_cutoff = None
    for w in waves or []:
        try:
            c = parse_hhmm(w["cutoff"])
        except (KeyError, ValueError):
            continue
        last_cutoff = c if last_cutoff is None else max(last_cutoff, c)
    oc = open_close(opening_hours, d, tzname)
    closing_local = to_local(oc[1], tzname).time() if oc else time(21, 0)
    if getattr(service_type, "dynamic_insertion", False):
        return d if local.time() < closing_local else next_open_day(opening_hours, d)
    if last_cutoff is not None and local.time() > last_cutoff:
        return next_open_day(opening_hours, d)
    return d


def penalty_scale(deadline: datetime, plan_day_end: datetime, wave_start: datetime | None) -> float:
    """Orders due on later days can be deferred cheaply; overdue orders are pushed harder (LG-FR-20)."""
    if wave_start is not None and deadline < wave_start:
        return 1.5
    if deadline > plan_day_end + timedelta(hours=6):
        return 0.3
    return 1.0
