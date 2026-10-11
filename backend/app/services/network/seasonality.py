"""Weighted demand (docs/PROCUREMENT_USE_CASES.md §2, UC-01).

    μ_t = L × w_dow(t) × w_month(t) × Π_e w_event(e, offset_t) × w_payday(t) × uplift_promo(t)

Weights are learned per scope (category × region, '*' = all) from daily sales, excluding stock-out and promotion
days, then shrunk toward their prior: the parent scope's weight, and at the top the built-in default from the
event registry (w* = prior + n/(n + k0) × (ŵ − prior); n = independent occurrences, e.g. years for Lebaran).
Planner overrides are kept across re-learning. `WeightBook` looks weights up with the fallback chain
(category, region) → (category, *) → (*, region) → (*, *) → built-in default, and explains a day's multiplier.

The statistical model (`seasonal_forecast`) gives μ and σ per site × SKU × day: the level L comes from
exponential smoothing on de-seasonalised recent sales, σ_t = CV × μ_t (CV from the residuals per category, never
below Poisson noise). It backs the stock-out monitor when no fresh LightGBM forecast is stored, the LightGBM
fallback, pre-build planning and purchase-order suggestions.
"""
from __future__ import annotations

import logging
import math
import warnings
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models import SalesHistory, SeasonalityWeight, Site, Sku
from app.services.network.calendar_id import EVENTS, PAYDAY_DEFAULT, Calendar, event_def

log = logging.getLogger("app.seasonality")
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
K0 = {"dow": 4.0, "month": 2.0, "payday": 3.0, "event": 2.0}
EVENT_ORDER = ("lebaran", "nataru", "idul_adha", "imlek", "ramadan")   # learned first: strongest effects
ALPHA = 0.2              # level smoothing
LEVEL_DAYS = 56          # history used for the level
CV_FLOOR, CV_CAP = 0.15, 1.5
ALL = "*"


# ------------------------------------------------------------------ lookup

@dataclass
class Part:
    factor: str
    key: str
    weight: float
    source: str

    def out(self) -> dict:
        return {"factor": self.factor, "key": self.key, "weight": round(self.weight, 4), "source": self.source}


class WeightBook:
    def __init__(self, rows: list[SeasonalityWeight] | None = None):
        self.rows: dict[tuple[str, str, str, str], tuple[float, str]] = {}
        for r in rows or []:
            self.rows[(r.category, r.region, r.factor, r.key)] = (float(r.weight), r.source)

    @classmethod
    def load(cls, db: Session) -> WeightBook:
        return cls(list(db.scalars(select(SeasonalityWeight))))

    def get(self, category: str | None, region: str | None, factor: str, key: str) -> tuple[float, str]:
        for c, r in ((category, region), (category, ALL), (ALL, region), (ALL, ALL)):
            if c is None or r is None:
                continue
            hit = self.rows.get((c, r, factor, key))
            if hit is not None:
                return hit
        return default_weight(factor, key), "default"

    def parts(self, category: str | None, region: str | None, d: date, cal: Calendar) -> list[Part]:
        out = [Part("dow", WEEKDAYS[d.weekday()], *self.get(category, region, "dow", WEEKDAYS[d.weekday()])),
               Part("month", str(d.month), *self.get(category, region, "month", str(d.month)))]
        for ev, k in cal.events(d):
            key = f"{ev}:{k}"
            out.append(Part("event", key, *self.get(category, region, "event", key)))
        if cal.payday(d):
            out.append(Part("payday", "payday", *self.get(category, region, "payday", "payday")))
        return out

    def factor_matrices(self, scopes: list[tuple[str | None, str | None]], dates: list[date],
                        cal: Calendar) -> dict[str, np.ndarray]:
        """Per factor, weights as (n_scopes × n_dates); events multiply into one matrix."""
        n, H = len(scopes), len(dates)
        out = {f: np.ones((n, H)) for f in ("dow", "month", "event", "payday")}
        day_events = [cal.events(d) for d in dates]
        paydays = [cal.payday(d) for d in dates]
        for i, (c, r) in enumerate(scopes):
            for h, d in enumerate(dates):
                out["dow"][i, h] = self.get(c, r, "dow", WEEKDAYS[d.weekday()])[0]
                out["month"][i, h] = self.get(c, r, "month", str(d.month))[0]
                w = 1.0
                for ev, k in day_events[h]:
                    w *= self.get(c, r, "event", f"{ev}:{k}")[0]
                out["event"][i, h] = w
                if paydays[h]:
                    out["payday"][i, h] = self.get(c, r, "payday", "payday")[0]
        return out


def default_weight(factor: str, key: str) -> float:
    if factor == "payday":
        return PAYDAY_DEFAULT
    if factor == "event":
        ev, _, off = key.rpartition(":")
        try:
            return event_def(ev).default(int(off))
        except ValueError:
            return 1.0
    return 1.0


def explain_parts(parts: list[Part], locale: str = "id") -> str:
    """'Sabtu ×1,30, Desember ×1,15, pra-Natal ×1,20' — only factors that move demand by ≥ 3 %."""
    from app.services.network.text import factor_label, fmt_mult
    bits = [f"{factor_label(p.factor, p.key, locale)} ×{fmt_mult(p.weight, locale)}" for p in parts
            if abs(p.weight - 1.0) >= 0.03]
    return ", ".join(bits)


# ------------------------------------------------------------------ learning (UC-01 steps 1-6)

def _nan_median(a: np.ndarray) -> float:
    a = a[np.isfinite(a)]
    return float(np.median(a)) if a.size else math.nan


def _cma7(y: np.ndarray) -> np.ndarray:
    """Centred 7-day moving average ignoring NaN (needs ≥ 5 valid days)."""
    n = y.size
    out = np.full(n, np.nan)
    valid = np.isfinite(y)
    vals = np.where(valid, y, 0.0)
    cs = np.concatenate([[0.0], np.cumsum(vals)])
    cn = np.concatenate([[0], np.cumsum(valid)])
    for t in range(3, n - 3):
        cnt = cn[t + 4] - cn[t - 3]
        if cnt >= 5:
            out[t] = (cs[t + 4] - cs[t - 3]) / cnt
    return out


def _shrink(raw: float, prior: float, n: int, factor: str) -> float:
    if not math.isfinite(raw) or n <= 0:
        return prior
    return prior + n / (n + K0[factor]) * (raw - prior)


@dataclass
class Learned:
    raw: float
    n: int


def learn_series(y: np.ndarray, dates: list[date], cal: Calendar,
                 dow_prior: dict[str, float] | None = None) -> dict[tuple[str, str], Learned]:
    """Raw weights (before shrinkage) for one aggregated daily series; NaN = no usable sales that day."""
    out: dict[tuple[str, str], Learned] = {}
    n = len(dates)
    if n < 21 or np.isfinite(y).sum() < 14:
        return out
    has_event = np.array([bool(cal.events(d)) for d in dates])
    base_y = np.where(has_event, np.nan, y)
    # step 2-3: day-of-week weights from non-event days
    base = _cma7(base_y)
    ratio = base_y / base
    wd = np.array([d.weekday() for d in dates])
    dow = {}
    counts = []
    for k in range(7):
        r = ratio[(wd == k) & np.isfinite(ratio) & (base > 0)]
        dow[k] = _nan_median(r)
        counts.append(r.size)
    if all(math.isfinite(v) for v in dow.values()) and min(counts) >= 2:
        s = sum(dow.values())
        for k in range(7):
            out[("dow", WEEKDAYS[k])] = Learned(7 * dow[k] / s, min(counts))
        w_dow = np.array([7 * dow[d.weekday()] / s for d in dates])
    else:
        w_dow = np.array([(dow_prior or {}).get(WEEKDAYS[d.weekday()], 1.0) for d in dates])
    z = base_y / w_dow
    # step 4: month weights = month mean / mean of the surrounding 12 months (removes trend), averaged over years
    months: dict[tuple[int, int], list[int]] = defaultdict(list)
    for t, d in enumerate(dates):
        months[(d.year, d.month)].append(t)
    keys = sorted(months)
    m_mean = {k: float(np.nanmean(z[months[k]])) if np.isfinite(z[months[k]]).sum() >= 15 else math.nan for k in keys}
    per_month: dict[int, list[float]] = defaultdict(list)
    for i, k in enumerate(keys):
        around = [m_mean[keys[j]] for j in range(max(0, i - 6), min(len(keys), i + 7))
                  if j != i and math.isfinite(m_mean[keys[j]])]
        if math.isfinite(m_mean[k]) and len(around) >= 9 and np.mean(around) > 0:
            per_month[k[1]].append(m_mean[k] / float(np.mean(around + [m_mean[k]])))
    w_month = np.ones(n)
    if per_month:
        raw = {m: float(np.mean(v)) for m, v in per_month.items()}
        mean_raw = float(np.mean([raw.get(m, 1.0) for m in range(1, 13)]))
        for m, v in raw.items():
            out[("month", str(m))] = Learned(v / mean_raw, len(per_month[m]))
        w_month = np.array([raw.get(d.month, mean_raw) / mean_raw for d in dates])
    z2 = z / w_month
    # step 4b: payday weight = payday days vs other days of the same month
    pd_flags = np.array([cal.payday(d) for d in dates])
    pd_ratios = []
    for idx in months.values():
        idx = np.array(idx)
        a, b = z2[idx][pd_flags[idx]], z2[idx][~pd_flags[idx]]
        if np.isfinite(a).sum() >= 3 and np.isfinite(b).sum() >= 8 and np.nanmean(b) > 0:
            pd_ratios.append(float(np.nanmean(a) / np.nanmean(b)))
    w_pd = np.ones(n)
    if pd_ratios:
        v = float(np.median(pd_ratios))
        out[("payday", "payday")] = Learned(v, len(pd_ratios))
        w_pd = np.where(pd_flags, v, 1.0)
    # step 5: event weights per offset against the expected level from surrounding non-event days
    clean = np.where(has_event, np.nan, y / (w_dow * w_month * w_pd))
    level = np.full(n, np.nan)
    valid = np.isfinite(clean)
    cs = np.concatenate([[0.0], np.cumsum(np.where(valid, clean, 0.0))])
    cn = np.concatenate([[0], np.cumsum(valid)])
    for t in range(n):
        a, b = max(0, t - 28), min(n, t + 29)
        if cn[b] - cn[a] >= 10:
            level[t] = (cs[b] - cs[a]) / (cn[b] - cn[a])
    yhat = level * w_dow * w_month * w_pd
    resid = y / yhat
    events_of = [cal.events(d) for d in dates]
    learned_ev: dict[str, float] = {}
    order = [e for e in EVENT_ORDER] + sorted({ev for evs in events_of for ev, _ in evs if ev not in EVENT_ORDER})
    for ev in order:
        spec = event_def(ev)
        if spec.anchored:
            per_offset: dict[int, dict[date, float]] = defaultdict(dict)
            for t, evs in enumerate(events_of):
                for e, k in evs:
                    if e != ev or not math.isfinite(resid[t]):
                        continue
                    other = math.prod(learned_ev.get(f"{e2}:{k2}", 1.0) for e2, k2 in evs if e2 != ev)
                    per_offset[k][dates[t] - timedelta(days=k)] = resid[t] / other
            for k, occ in per_offset.items():
                out[("event", f"{ev}:{k}")] = Learned(float(np.median(list(occ.values()))), len(occ))
                learned_ev[f"{ev}:{k}"] = out[("event", f"{ev}:{k}")].raw
        else:
            # period event: one weight; occurrences = contiguous runs of days
            runs: list[list[float]] = []
            prev = None
            for t, evs in enumerate(events_of):
                if any(e == ev for e, _ in evs) and math.isfinite(resid[t]):
                    other = math.prod(learned_ev.get(f"{e2}:{k2}", 1.0) for e2, k2 in evs if e2 != ev)
                    if prev is None or (dates[t] - prev).days > 1:
                        runs.append([])
                    runs[-1].append(resid[t] / other)
                    prev = dates[t]
            if runs:
                v = float(np.median([np.mean(r) for r in runs]))
                out[("event", f"{ev}:0")] = Learned(v, len(runs))
                learned_ev[f"{ev}:0"] = v
    return out


def _aggregate(db: Session, start: date, end: date):
    """Daily mean sales per active series-day, per (category, region), stock-out and promo days excluded."""
    usable = (SalesHistory.stockout.is_(False)) & (SalesHistory.promo.is_(False))
    q = (select(Sku.category, Site.region, SalesHistory.date,
                func.sum(case((usable, SalesHistory.qty), else_=0.0)),
                func.sum(case((usable, 1), else_=0)))
         .join(Sku, Sku.id == SalesHistory.sku_id).join(Site, Site.id == SalesHistory.site_id)
         .where(SalesHistory.date >= start, SalesHistory.date <= end, Site.kind.in_(("store", "dark_store")))
         .group_by(Sku.category, Site.region, SalesHistory.date))
    n_days = (end - start).days + 1
    sums: dict[tuple[str, str | None], np.ndarray] = {}
    cnts: dict[tuple[str, str | None], np.ndarray] = {}
    for cat, reg, d, s, c in db.execute(q):
        if isinstance(d, str):
            d = date.fromisoformat(d[:10])
        key = (cat, reg)
        if key not in sums:
            sums[key], cnts[key] = np.zeros(n_days), np.zeros(n_days)
        t = (d - start).days
        sums[key][t] += float(s or 0)
        cnts[key][t] += float(c or 0)
    return sums, cnts


def learn_weights(db: Session, years: int = 3, as_of: date | None = None, user: str = "system") -> dict:
    """Weekly job: learn weights for every scope and persist them (overrides are kept)."""
    end = (as_of or utcnow().date()) - timedelta(days=1)
    start = end - timedelta(days=365 * years - 1)
    first = db.scalar(select(func.min(SalesHistory.date)))
    if first is not None:
        first = date.fromisoformat(str(first)[:10])
        start = max(start, first)
    dates = [start + timedelta(days=k) for k in range((end - start).days + 1)] if start <= end else []
    cal = Calendar(db, start, end) if dates else None
    sums, cnts = _aggregate(db, start, end) if dates else ({}, {})

    def series(keys) -> np.ndarray:
        s = sum((sums[k] for k in keys), np.zeros(len(dates)))
        c = sum((cnts[k] for k in keys), np.zeros(len(dates)))
        with np.errstate(invalid="ignore", divide="ignore"):
            return np.where(c > 0, s / np.maximum(c, 1), np.nan)

    cats = sorted({c for c, _ in sums})
    regions = sorted({r for _, r in sums if r})
    scopes: list[tuple[str, str, list]] = [(ALL, ALL, list(sums))]
    scopes += [(c, ALL, [k for k in sums if k[0] == c]) for c in cats]
    scopes += [(ALL, r, [k for k in sums if k[1] == r]) for r in regions]
    scopes += [(c, r, [k for k in sums if k == (c, r)]) for c in cats for r in regions if (c, r) in sums]
    existing = {(w.category, w.region, w.factor, w.key): w for w in db.scalars(select(SeasonalityWeight))}
    effective: dict[tuple[str, str, str, str], float] = {}
    written = 0
    now = utcnow()

    def prior_of(c: str, r: str, factor: str, key: str) -> float:
        for pc, pr in ((c, ALL), (ALL, r), (ALL, ALL)) if (c, r) != (ALL, ALL) else ():
            if (pc, pr) == (c, r):
                continue
            hit = effective.get((pc, pr, factor, key))
            if hit is not None:
                return hit
        return default_weight(factor, key)

    def put(c: str, r: str, factor: str, key: str, learned: Learned | None) -> None:
        nonlocal written
        prior = prior_of(c, r, factor, key)
        row = existing.get((c, r, factor, key))
        if learned is None and row is None and (c, r) != (ALL, ALL):
            return   # nothing learned and nothing overridden at this scope: the parent answers lookups
        if row is None:
            row = SeasonalityWeight(category=c, region=r, factor=factor, key=key, weight=prior)
            db.add(row)
            existing[(c, r, factor, key)] = row
        row.prior = round(prior, 4)
        row.raw = round(learned.raw, 4) if learned is not None else None
        row.n_obs = learned.n if learned is not None else 0
        row.learned = round(_shrink(learned.raw, prior, learned.n, factor), 4) if learned is not None else None
        if row.override is not None:
            row.weight, row.source = row.override, "override"
        elif row.learned is not None:
            row.weight, row.source = row.learned, "learned"
        else:
            row.weight, row.source = row.prior, "default"
        row.updated_at, row.updated_by = now, user
        effective[(c, r, factor, key)] = row.weight
        written += 1

    all_keys = ([("dow", k) for k in WEEKDAYS] + [("month", str(m)) for m in range(1, 13)] + [("payday", "payday")]
                + [("event", f"{ev}:{k}") for ev, spec in EVENTS.items() for k in spec.offsets()])
    learned_counts = defaultdict(int)
    for c, r, members in scopes:
        res = learn_series(series(members), dates, cal) if dates and members else {}
        keys = list(all_keys) + [k for k in res if k not in all_keys]
        for factor, key in keys:
            put(c, r, factor, key, res.get((factor, key)))
        learned_counts[f"{c}|{r}"] = len(res)
    # keep normalisation after shrinkage: Σ dow = 7 per scope
    db.flush()
    db.commit()
    return {"from": start.isoformat() if dates else None, "to": end.isoformat(), "days": len(dates),
            "scopes": len(scopes), "rows": written,
            "learned_keys": {k: v for k, v in learned_counts.items() if v}}


def save_overrides(db: Session, items: list[dict], user: str) -> list[SeasonalityWeight]:
    """Planner overrides; `override: null` removes one (the learned or default weight applies again)."""
    out = []
    now = utcnow()
    for it in items:
        key = (it["category"] or ALL, it["region"] or ALL, it["factor"], it["key"])
        row = db.scalar(select(SeasonalityWeight).where(
            SeasonalityWeight.category == key[0], SeasonalityWeight.region == key[1],
            SeasonalityWeight.factor == key[2], SeasonalityWeight.key == key[3]))
        if row is None:
            prior = WeightBook.load(db).get(key[0], key[1], key[2], key[3])[0]
            row = SeasonalityWeight(category=key[0], region=key[1], factor=key[2], key=key[3], weight=prior,
                                    prior=prior)
            db.add(row)
        row.override = it.get("override")
        if row.override is not None:
            row.weight, row.source = float(row.override), "override"
        elif row.learned is not None:
            row.weight, row.source = row.learned, "learned"
        else:
            row.weight, row.source = row.prior, "default"
        row.updated_at, row.updated_by = now, user
        out.append(row)
    db.commit()
    return out


# ------------------------------------------------------------------ statistical forecast

@dataclass
class DemandProfile:
    keys: list[tuple[str, str]]
    dates: list[date]
    mu: np.ndarray          # (n × H) expected units per day
    sigma: np.ndarray       # (n × H)
    scope_of: list[int]     # series → index in scopes
    scopes: list[tuple[str | None, str | None]]
    source: str             # 'seasonal' | 'forecast' | 'mixed'
    level: np.ndarray       # (n,) de-seasonalised daily level


def promo_matrix(db: Session, keys: list[tuple[str, str]], sites: dict[str, Site], dates: list[date]) -> np.ndarray:
    from app.services.network.forecast import _promo_flags
    if not dates:
        return np.ones((len(keys), 0))
    return _promo_flags(db, keys, sites, dates[0], len(dates))


def seasonal_forecast(db: Session, site_ids: list[str], sku_ids: list[str], start: date, horizon: int,
                      book: WeightBook | None = None, cal: Calendar | None = None,
                      keys: list[tuple[str, str]] | None = None) -> DemandProfile:
    """μ and σ per (site, SKU) for `horizon` days from `start` (statistical model, UC-01 §2.1/2.3)."""
    from app.services.network.inventory import sales_matrix
    book = book or WeightBook.load(db)
    hist_end = start - timedelta(days=1)
    hist_start = hist_end - timedelta(days=LEVEL_DAYS - 1)
    all_keys, Y, _seen, _ = sales_matrix(db, site_ids, sku_ids, hist_start, hist_end)
    if keys is not None:   # keep only requested pairs (and their order)
        index = {k: i for i, k in enumerate(all_keys)}
        Y = Y[[index[k] for k in keys]] if keys else np.zeros((0, LEVEL_DAYS))
    else:
        keys = all_keys
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_(site_ids)))}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))}
    cal = cal or Calendar(db, hist_start, start + timedelta(days=max(1, horizon)))
    scope_index: dict[tuple, int] = {}
    scope_of = []
    for site_id, sku_id in keys:
        sc = (skus[sku_id].category if sku_id in skus else None, sites[site_id].region if site_id in sites else None)
        scope_of.append(scope_index.setdefault(sc, len(scope_index)))
    scopes = list(scope_index)
    hist_dates = [hist_start + timedelta(days=k) for k in range(LEVEL_DAYS)]
    dates = [start + timedelta(days=k) for k in range(horizon)]
    so = np.array(scope_of, dtype=int)
    Wh = book.factor_matrices(scopes, hist_dates, cal)
    Wf = book.factor_matrices(scopes, dates, cal)
    w_hist = (Wh["dow"] * Wh["month"] * Wh["event"] * Wh["payday"])[so] if len(keys) else np.ones((0, LEVEL_DAYS))
    w_fut = (Wf["dow"] * Wf["month"] * Wf["event"] * Wf["payday"])[so] if len(keys) else np.ones((0, horizon))
    promo_all = promo_matrix(db, keys, sites, hist_dates + dates)
    p_hist, p_fut = promo_all[:, :LEVEL_DAYS], promo_all[:, LEVEL_DAYS:]
    n = len(keys)
    with np.errstate(invalid="ignore", divide="ignore"):
        Z = Y / (w_hist * p_hist)
    level = np.full(n, np.nan)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        init = np.nanmean(Z[:, :14], axis=1) if n else np.zeros(0)
    level = np.where(np.isfinite(init), init, np.nan)
    resid_sq = np.zeros(n)
    resid_n = np.zeros(n)
    for t in range(LEVEL_DAYS):
        z = Z[:, t]
        ok = np.isfinite(z)
        pred = level * w_hist[:, t] * p_hist[:, t]
        good = ok & np.isfinite(pred) & (pred > 0.5) & (t >= 14)
        r = np.where(good, Y[:, t] / np.where(good, pred, 1.0) - 1.0, 0.0)
        resid_sq += r ** 2
        resid_n += good
        level = np.where(ok & np.isfinite(level), ALPHA * z + (1 - ALPHA) * level, np.where(ok, z, level))
    level = np.nan_to_num(level, nan=0.0)
    # CV pooled per category (single SKU × store series are too noisy)
    cv = np.full(n, 0.35)
    cats = np.array([s[0] or "" for s in scopes])[so] if n else np.array([])
    for c in set(cats.tolist()):
        m = cats == c
        tot_n = resid_n[m].sum()
        if tot_n >= 30:
            cv[m] = math.sqrt(resid_sq[m].sum() / tot_n)
    cv = np.clip(cv, CV_FLOOR, CV_CAP)
    mu = level[:, None] * w_fut * p_fut
    sigma = np.sqrt(np.maximum((cv[:, None] * mu) ** 2, mu))
    return DemandProfile(keys, dates, mu, sigma, scope_of, scopes, "seasonal", level)


def series_breakdown(db: Session, site: Site, sku: Sku, dates: list[date], book: WeightBook | None = None,
                     cal: Calendar | None = None, locale: str = "id") -> list[dict]:
    """Per-day weights for one site × SKU (forecast explanation, request breakdown)."""
    book = book or WeightBook.load(db)
    if not dates:
        return []
    cal = cal or Calendar(db, dates[0], dates[-1])
    promo = promo_matrix(db, [(site.id, sku.id)], {site.id: site}, dates)[0]
    out = []
    for h, d in enumerate(dates):
        parts = book.parts(sku.category, site.region, d, cal)
        mult = math.prod(p.weight for p in parts) * float(promo[h])
        item = {"date": d.isoformat(), "multiplier": round(mult, 4), "parts": [p.out() for p in parts],
                "promo": round(float(promo[h]), 3), "text": explain_parts(parts, locale)}
        out.append(item)
    return out
