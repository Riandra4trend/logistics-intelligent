"""Localized labels and messages for procurement texts (weights, risk, requests, purchase orders).

Deterministic templates only: notifications go out on every monitor run, so they never wait on Gemini.
"""
from __future__ import annotations

from datetime import date, datetime

from app.core.timeutil import to_local
from app.services.network.calendar_id import event_def

DAYS = {"id": ("Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"),
        "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")}
DAYS_SHORT = {"id": ("Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"),
              "en": ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")}
WEEKDAY_KEYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MONTHS = {"id": ("Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober",
                 "November", "Desember"),
          "en": ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
                 "November", "December")}
MONTHS_SHORT = {"id": ("Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"),
                "en": ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")}
# readable names of the phases of anchored events, e.g. 'lebaran:-3' → 'pra-Lebaran'
PHASES = {
    "lebaran": [((-14, -1), "pra-Lebaran", "pre-Lebaran"), ((0, 2), "hari Lebaran", "Lebaran days"),
                ((3, 7), "pasca-Lebaran", "post-Lebaran")],
    "nataru": [((-7, -2), "pra-Natal", "pre-Christmas"), ((-1, -1), "malam Natal", "Christmas Eve"),
               ((0, 0), "Natal", "Christmas Day"), ((1, 5), "libur Nataru", "year-end holidays"),
               ((6, 6), "malam Tahun Baru", "New Year's Eve"), ((7, 7), "Tahun Baru", "New Year's Day")],
    "idul_adha": [((-7, -1), "pra-Idul Adha", "pre-Eid al-Adha"), ((0, 2), "Idul Adha", "Eid al-Adha")],
    "imlek": [((-10, -1), "pra-Imlek", "pre-Chinese New Year"), ((0, 1), "Imlek", "Chinese New Year")],
    "ramadan": [((0, 15), "awal Ramadan", "early Ramadan")],
}


def fmt_mult(w: float, locale: str = "id") -> str:
    s = f"{w:.2f}"
    return s.replace(".", ",") if locale == "id" else s


def fmt_num(v: float, locale: str = "id", digits: int = 0) -> str:
    s = f"{v:,.{digits}f}"
    if locale == "id":
        s = s.replace(",", "§").replace(".", ",").replace("§", ".")
    return s


def fmt_idr(v: float, locale: str = "id") -> str:
    return f"Rp {fmt_num(round(v), locale)}"


def fmt_pct(p: float, locale: str = "id") -> str:
    return f"{fmt_num(100 * p, locale)}%"


def fmt_day(d: date, locale: str = "id") -> str:
    return f"{DAYS[locale][d.weekday()]} {d.day} {MONTHS_SHORT[locale][d.month - 1]}"


def fmt_when(dt: datetime, tz: str, locale: str = "id") -> str:
    loc = to_local(dt, tz)
    return f"{DAYS[locale][loc.weekday()]} {loc.day} {MONTHS_SHORT[locale][loc.month - 1]} {loc:%H:%M}"


def factor_label(factor: str, key: str, locale: str = "id") -> str:
    loc = "en" if locale == "en" else "id"
    if factor == "dow":
        return DAYS[loc][WEEKDAY_KEYS.index(key)] if key in WEEKDAY_KEYS else key
    if factor == "month":
        try:
            return MONTHS[loc][int(key) - 1]
        except (ValueError, IndexError):
            return key
    if factor == "payday":
        return "gajian" if loc == "id" else "payday"
    ev, _, off = key.rpartition(":")
    spec = event_def(ev)
    try:
        k = int(off)
    except ValueError:
        k = 0
    for (a, b), name_id, name_en in PHASES.get(ev, []):
        if a <= k <= b:
            return name_id if loc == "id" else name_en
    name = spec.name_id if loc == "id" else spec.name_en
    if spec.anchored and k:
        return f"{name} H{k:+d}"
    return name
