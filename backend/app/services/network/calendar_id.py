"""Indonesian demand calendar (LG-FR-91, docs/PROCUREMENT_USE_CASES.md UC-01).

Two kinds of events:

* **Anchored events** move every year (Lebaran ~11 days earlier each year, Imlek, Idul Adha) or have a shape
  around a fixed day (Nataru around 25 December). Their effect is measured per *offset* from the anchor day
  (H-14 … H+7), never per month: "March" last year is not "March" this year. Lebaran is one curve whose offsets
  cover the pre (H-14…H-1, demand up), day (H…H+2, stores closed / visiting family, demand down) and post
  (H+3…H+7, recovery) phases.
* **Period events** apply the same weight to every day in the period: school holidays, public holidays,
  government joint leave (cuti bersama) and planner-defined events such as a 12.12 promotion.

Operational days (`truck_ban`: government restriction on large trucks during mudik; `dc_closed`) carry no demand
weight; pre-build planning and purchase orders use them.

Anchor dates follow the government calendar; lunar dates are approximate and can be corrected per year through
`PUT /network/calendar` (a row of kind `idul_fitri`, `ramadan_start`, `idul_adha` or `imlek` replaces that year's
built-in anchor). Planner rows of a period kind add days.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CalendarEvent

# (Ramadan start, Idul Fitri day 1)
RAMADAN = {
    2024: (date(2024, 3, 12), date(2024, 4, 10)),
    2025: (date(2025, 3, 1), date(2025, 3, 31)),
    2026: (date(2026, 2, 19), date(2026, 3, 20)),
    2027: (date(2027, 2, 8), date(2027, 3, 10)),
    2028: (date(2028, 1, 28), date(2028, 2, 26)),
    2029: (date(2029, 1, 16), date(2029, 2, 14)),
    2030: (date(2030, 1, 5), date(2030, 2, 4)),
}
IDUL_ADHA = {2024: date(2024, 6, 17), 2025: date(2025, 6, 6), 2026: date(2026, 5, 27), 2027: date(2027, 5, 17),
             2028: date(2028, 5, 5), 2029: date(2029, 4, 24), 2030: date(2030, 4, 13)}
IMLEK = {2024: date(2024, 2, 10), 2025: date(2025, 1, 29), 2026: date(2026, 2, 17), 2027: date(2027, 2, 6),
         2028: date(2028, 1, 26), 2029: date(2029, 2, 13), 2030: date(2030, 2, 3)}
FIXED_HOLIDAYS = [(1, 1, "Tahun Baru"), (5, 1, "Hari Buruh"), (6, 1, "Hari Lahir Pancasila"),
                  (8, 17, "Hari Kemerdekaan"), (12, 25, "Natal")]
SCHOOL_HOLIDAYS = (((6, 24), (7, 13)), ((12, 21), (12, 31)), ((1, 1), (1, 4)))

ANCHOR_KINDS = ("idul_fitri", "ramadan_start", "idul_adha", "imlek")
PERIOD_KINDS = ("payday", "school_holiday", "public_holiday", "cuti_bersama")
OPERATIONAL_KINDS = ("truck_ban", "dc_closed")
CUSTOM_KIND = re.compile(r"^[a-z][a-z0-9_]{1,19}$")


@dataclass(frozen=True)
class EventDef:
    key: str
    name_id: str
    name_en: str
    window: tuple[int, int]                 # offsets relative to the anchor, inclusive; period events: (0, 0)
    anchored: bool
    defaults: dict[int, float] = field(default_factory=dict)   # default weight per offset (missing → 1.0)
    suppressible: bool = False              # period event ignored on days inside an anchored event window

    def default(self, offset: int) -> float:
        return float(self.defaults.get(offset, 1.0))

    def offsets(self) -> range:
        return range(self.window[0], self.window[1] + 1)


def _curve(spec: list[tuple[int, int, float]]) -> dict[int, float]:
    out: dict[int, float] = {}
    for a, b, w in spec:
        for k in range(a, b + 1):
            out[k] = w
    return out


# Default curves are priors ("direction to be verified with data"); learned weights shrink toward them.
EVENTS: dict[str, EventDef] = {
    "lebaran": EventDef("lebaran", "Lebaran (Idul Fitri)", "Lebaran (Eid al-Fitr)", (-14, 7), True, _curve([
        (-14, -8, 1.10), (-7, -4, 1.25), (-3, -1, 1.40),     # pre: groceries, drinks, cookies, mudik provisions
        (0, 0, 0.60), (1, 1, 0.55), (2, 2, 0.70),            # day: stores closed or quiet, families visiting
        (3, 3, 0.80), (4, 4, 0.85), (5, 5, 0.90), (6, 6, 0.95)])),   # post: gradual recovery
    "ramadan": EventDef("ramadan", "Ramadan (paruh pertama)", "Ramadan (first half)", (0, 15), True,
                        _curve([(0, 15, 1.05)])),
    "nataru": EventDef("nataru", "Natal & Tahun Baru", "Christmas & New Year", (-7, 7), True, _curve([
        (-7, -2, 1.20), (-1, -1, 1.30), (0, 0, 0.95), (1, 5, 1.10), (6, 6, 1.35), (7, 7, 0.90)])),
    "idul_adha": EventDef("idul_adha", "Idul Adha", "Eid al-Adha", (-7, 2), True, _curve([
        (-7, -4, 1.05), (-3, -1, 1.15), (0, 0, 0.90)])),
    "imlek": EventDef("imlek", "Imlek", "Chinese New Year", (-10, 1), True, _curve([
        (-10, -4, 1.05), (-3, -1, 1.10), (0, 0, 0.95)])),
    "school_holiday": EventDef("school_holiday", "Libur sekolah", "School holiday", (0, 0), False, {}, True),
    "public_holiday": EventDef("public_holiday", "Hari libur nasional", "Public holiday", (0, 0), False,
                               {0: 0.97}, True),
    "cuti_bersama": EventDef("cuti_bersama", "Cuti bersama", "Joint leave day", (0, 0), False, {}, True),
}
ANCHOR_EVENT = {"idul_fitri": "lebaran", "ramadan_start": "ramadan", "idul_adha": "idul_adha", "imlek": "imlek"}
PAYDAY_DEFAULT = 1.10


def event_def(key: str) -> EventDef:
    """Registry entry; unknown keys are planner-defined period events (promotions, local festivals)."""
    return EVENTS.get(key) or EventDef(key, key, key, (0, 0), False, {}, False)


def easter(year: int) -> date:
    """Gregorian Easter Sunday (anonymous computus); Good Friday and Ascension are public holidays."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l_ = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_) // 451
    month = (h + l_ - 7 * m + 114) // 31
    day = (h + l_ - 7 * m + 114) % 31 + 1
    return date(year, month, day)


def builtin_anchors(year: int) -> dict[str, date]:
    out: dict[str, date] = {"nataru": date(year, 12, 25)}
    if year in RAMADAN:
        out["ramadan"], out["lebaran"] = RAMADAN[year]
    if year in IDUL_ADHA:
        out["idul_adha"] = IDUL_ADHA[year]
    if year in IMLEK:
        out["imlek"] = IMLEK[year]
    return out


def builtin_events(year: int) -> list[dict]:
    """Calendar rows of a year: anchors, public holidays and school holidays (one row per day for periods)."""
    out: list[dict] = []
    for m, d, name in FIXED_HOLIDAYS:
        out.append({"date": date(year, m, d), "kind": "public_holiday", "name": name})
    ea = easter(year)
    out.append({"date": ea - timedelta(days=2), "kind": "public_holiday", "name": "Jumat Agung"})
    out.append({"date": ea + timedelta(days=39), "kind": "public_holiday", "name": "Kenaikan Isa Almasih"})
    anchors = builtin_anchors(year)
    names = {"lebaran": ("idul_fitri", "Idul Fitri"), "ramadan": ("ramadan_start", "Awal Ramadan"),
             "idul_adha": ("idul_adha", "Idul Adha"), "imlek": ("imlek", "Imlek")}
    for ev, (kind, name) in names.items():
        if ev in anchors:
            out.append({"date": anchors[ev], "kind": kind, "name": name})
            if ev in ("lebaran", "idul_adha", "imlek"):
                out.append({"date": anchors[ev], "kind": "public_holiday", "name": name})
    for (m0, d0), (m1, d1) in SCHOOL_HOLIDAYS:
        day = date(year, m0, d0)
        while day <= date(year, m1, d1):
            out.append({"date": day, "kind": "school_holiday", "name": "Libur sekolah"})
            day += timedelta(days=1)
    return out


def is_payday(d: date) -> bool:
    """Indonesian payroll: most salaries land on the 25th–1st (spending spike)."""
    return d.day >= 25 or d.day <= 2


class Calendar:
    """Calendar for a date range: LightGBM flags (`features`), demand events with offsets (`events`) and
    operational days (`is_flag`)."""

    def __init__(self, db: Session | None, start: date, end: date):
        lo, hi = start - timedelta(days=40), end + timedelta(days=40)
        self.flags: dict[date, set[str]] = {}
        anchors: dict[tuple[str, int], date] = {}
        for y in range(lo.year - 1, hi.year + 2):
            for ev, d in builtin_anchors(y).items():
                anchors[(ev, y)] = d
            for e in builtin_events(y):
                if lo <= e["date"] <= hi and e["kind"] not in ANCHOR_KINDS:
                    self.flags.setdefault(e["date"], set()).add(e["kind"])
        rows = list(db.scalars(select(CalendarEvent).where(CalendarEvent.date >= date(lo.year - 1, 1, 1),
                                                           CalendarEvent.date <= date(hi.year + 1, 12, 31)))) if db else []
        for e in rows:
            if e.kind in ANCHOR_EVENT:   # planner correction of a lunar anchor wins over the built-in table
                anchors[(ANCHOR_EVENT[e.kind], e.date.year)] = e.date
            elif lo <= e.date <= hi:
                self.flags.setdefault(e.date, set()).add(e.kind)
        self.anchors: dict[str, list[date]] = {}
        for (ev, _y), d in anchors.items():
            self.anchors.setdefault(ev, []).append(d)
        ram = {y: d for (ev, y), d in anchors.items() if ev == "ramadan"}
        eid = {y: d for (ev, y), d in anchors.items() if ev == "lebaran"}
        self._ramadan_days: set[date] = set()
        for y, s in ram.items():
            e = eid.get(y, s + timedelta(days=30))
            day = s
            while day < e:
                self._ramadan_days.add(day)
                day += timedelta(days=1)
        self._lebaran_flag = {a + timedelta(days=k) for a in eid.values() for k in range(-7, 4)}
        self._cache: dict[date, list[tuple[str, int]]] = {}

    # LightGBM feature flags (names unchanged for the trained feature layout)
    def features(self, d: date) -> dict[str, float]:
        f = self.flags.get(d, set())
        return {"payday": 1.0 if is_payday(d) or "payday" in f else 0.0,
                "ramadan": 1.0 if d in self._ramadan_days else 0.0,
                "lebaran": 1.0 if d in self._lebaran_flag else 0.0,
                "school_holiday": 1.0 if "school_holiday" in f else 0.0,
                "public_holiday": 1.0 if "public_holiday" in f else 0.0}

    def events(self, d: date) -> list[tuple[str, int]]:
        """Demand events active on `d` as (event key, offset); period events have offset 0."""
        hit = self._cache.get(d)
        if hit is not None:
            return hit
        out: list[tuple[str, int]] = []
        for ev, dates in self.anchors.items():
            spec = EVENTS[ev]
            for a in dates:
                k = (d - a).days
                if spec.window[0] <= k <= spec.window[1]:
                    out.append((ev, k))
                    break
        in_window = bool(out)
        for kind in sorted(self.flags.get(d, ())):
            if kind == "payday" or kind in OPERATIONAL_KINDS:
                continue
            if event_def(kind).suppressible and in_window:
                continue   # the anchored curve already measures that holiday
            out.append((kind, 0))
        self._cache[d] = out
        return out

    def is_flag(self, d: date, kind: str) -> bool:
        return kind in self.flags.get(d, set())

    def payday(self, d: date) -> bool:
        return is_payday(d) or "payday" in self.flags.get(d, set())


def list_events(db: Session, year: int) -> list[dict]:
    custom = {(e.date, e.kind): e for e in db.scalars(select(CalendarEvent).where(
        CalendarEvent.date >= date(year, 1, 1), CalendarEvent.date <= date(year, 12, 31)))}
    out = {(e["date"], e["kind"]): {"date": e["date"].isoformat(), "kind": e["kind"], "name": e["name"],
                                    "source": "builtin"} for e in builtin_events(year)}
    replaced = {k for (_, k) in custom if k in ANCHOR_KINDS}
    out = {k: v for k, v in out.items() if k[1] not in replaced}   # a corrected anchor replaces the built-in one
    for k, e in custom.items():
        out[k] = {"date": e.date.isoformat(), "kind": e.kind, "name": e.name, "source": "custom"}
    return sorted(out.values(), key=lambda x: (x["date"], x["kind"]))


def event_windows(db: Session | None, start: date, end: date) -> list[dict]:
    """Anchored event windows overlapping [start, end] (seasonality curves, pre-build planning)."""
    cal = Calendar(db, start, end)
    out = []
    for ev, dates in cal.anchors.items():
        spec = EVENTS[ev]
        for a in sorted(set(dates)):
            w0, w1 = a + timedelta(days=spec.window[0]), a + timedelta(days=spec.window[1])
            if w1 >= start and w0 <= end:
                out.append({"event": ev, "name": spec.name_id, "name_en": spec.name_en, "anchor": a.isoformat(),
                            "start": w0.isoformat(), "end": w1.isoformat()})
    return sorted(out, key=lambda x: x["start"])
