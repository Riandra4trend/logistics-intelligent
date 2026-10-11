"""Stock-out risk per merchant × SKU (docs/PROCUREMENT_USE_CASES.md UC-02).

    A       = on hand − reserved + inbound arriving before the next regular delivery
    T       = from now until the next regular delivery is on the shelf (partial first / last day by trading hours)
    μ_T     = Σ μ_t ,   σ_T = √(Σ σ_t²)             (days independent; never √T × σ: μ_t differs per day)
    P       = 1 − Φ((A − μ_T) / σ_T)                 Normal; Poisson / Negative Binomial below 5 units
    short   = σ_T × [φ(k) − k (1 − Φ(k))]            Normal loss function, k = (A − μ_T) / σ_T
    lost    = short × margin per unit

Severity per ABC class with hysteresis; stale snapshots are flagged and never ordered automatically. Demand comes
from the latest stored forecast (nightly LightGBM run) where it covers the window, otherwise from the weighted
statistical model, so the monitor stays cheap enough to run every 30–60 minutes and after every stock snapshot.
"""
from __future__ import annotations

import logging
import math
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import numpy as np
from scipy import special, stats
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.events import bus
from app.core.i18n import t
from app.core.timeutil import combine_local, to_local, utcnow
from app.models import (
    DeliverySchedule,
    Forecast,
    ForecastPoint,
    InventoryLevel,
    ReplenishmentLine,
    ReplenishmentPlan,
    ReplenishmentRequest,
    SalesHistory,
    Site,
    Sku,
    StockoutRisk,
    TransferSuggestion,
)
from app.services.alerts import open_alert, resolve_alerts
from app.services.network.calendar_id import Calendar
from app.services.network.policy import get_policy, threshold
from app.services.network.seasonality import WeightBook, explain_parts, seasonal_forecast
from app.services.network.serializers import is_stale

log = logging.getLogger("app.stockout_risk")
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MAX_WINDOW_DAYS = 14
SLOW_MOVER = 5.0              # units over the window: below this, Normal is a poor fit
FORECAST_MAX_AGE_H = 36
INBOUND_STATUSES = ("approved", "dispatched")


# ------------------------------------------------------------------ math (vectorised)

def normal_risk(A, mu, sigma):
    """P(D > A) and E[(D − A)+] for D ~ N(mu, sigma²); sigma = 0 is deterministic."""
    A, mu, sigma = np.asarray(A, float), np.asarray(mu, float), np.asarray(sigma, float)
    safe = np.where(sigma > 1e-9, sigma, 1.0)
    k = (A - mu) / safe
    p = special.ndtr(-k)
    short = safe * (np.exp(-0.5 * k * k) / math.sqrt(2 * math.pi) - k * special.ndtr(-k))
    det = sigma <= 1e-9
    p = np.where(det, (mu > A).astype(float), p)
    short = np.where(det, np.maximum(0.0, mu - A), short)
    return p, np.maximum(short, 0.0)


def discrete_risk(A, mu, var):
    """Poisson (or Negative Binomial when var > mu): P(D > A) and E[(D − A)+] = mu − A + Σ_{j<A} F(j)."""
    A = np.floor(np.maximum(np.asarray(A, float), 0.0))
    mu = np.maximum(np.asarray(mu, float), 1e-9)
    var = np.asarray(var, float)
    over = var > mu * 1.05
    r = np.where(over, mu * mu / np.maximum(var - mu, 1e-9), 1.0)
    pnb = np.where(over, r / (r + mu), 0.5)
    cap = int(min(400, max(1.0, float(A.max(initial=0.0)) + 1)))
    j = np.arange(cap)[None, :]
    F = np.where(over[:, None], stats.nbinom.cdf(j, r[:, None], pnb[:, None]), stats.poisson.cdf(j, mu[:, None]))
    below = j < A[:, None]
    sum_f = np.where(below, F, 0.0).sum(axis=1)
    F_A = np.where(over, stats.nbinom.cdf(A, r, pnb), stats.poisson.cdf(A, mu))
    p = 1.0 - F_A
    short = np.maximum(0.0, mu - A + sum_f)
    method = np.where(over, "negbin", "poisson")
    return p, short, method


def risk_moments(A, mu, sigma):
    """(P(stock-out), expected shortage, method) per series."""
    A, mu, sigma = np.asarray(A, float), np.asarray(mu, float), np.asarray(sigma, float)
    p, short = normal_risk(A, mu, sigma)
    method = np.full(A.shape, "normal", dtype=object)
    slow = (mu < SLOW_MOVER) & (mu > 0)
    if slow.any():
        dp, ds, dm = discrete_risk(A[slow], mu[slow], sigma[slow] ** 2)
        p[slow], short[slow], method[slow] = dp, ds, dm
    zero = mu <= 0
    p[zero], short[zero] = 0.0, 0.0
    return np.clip(p, 0.0, 1.0), short, method


def classify(p: float, abc: str, expected_stockout: bool, policy: dict, previous: str | None) -> str:
    crit, warn = threshold(policy, abc, "critical"), threshold(policy, abc, "warning")
    h = float(policy.get("hysteresis", 0.05))
    sev = "critical" if p >= crit or (expected_stockout and policy.get("critical_on_expected_stockout", True)) \
        else "warning" if p >= warn else "ok"
    if previous == "critical" and sev != "critical" and p >= crit - h:
        sev = "critical"
    if previous in ("critical", "warning") and sev == "ok" and p >= warn - h:
        sev = "warning"
    return sev


# ------------------------------------------------------------------ risk window per site

def _hours(hhmm: str) -> float:
    hh, mm = hhmm.split(":")[:2]
    return min(24.0, int(hh) + int(mm) / 60)


def share_after(hour: float, open_h: float, close_h: float) -> float:
    """Share of a day's sales that happen after `hour` (sales spread evenly over trading hours)."""
    if close_h <= open_h:
        return 0.0 if hour >= 24 else 1.0 - hour / 24
    if hour <= open_h:
        return 1.0
    if hour >= close_h:
        return 0.0
    return (close_h - hour) / (close_h - open_h)


@dataclass
class Window:
    site: Site
    days: list[date]
    frac: list[float]
    arrival_at: datetime
    trading: tuple[float, float]

    @property
    def length(self) -> float:
        return float(sum(self.frac))


def trading_hours(site: Site, policy: dict) -> tuple[float, float]:
    th = (policy.get("trading_hours") or {}).get(site.kind) or ["07:00", "22:00"]
    return _hours(th[0]), _hours(th[1])


def next_arrival(site: Site, schedule: DeliverySchedule | None, planned: set[date], now: datetime,
                 policy: dict) -> datetime:
    """When the next regular delivery is on the shelf: first delivery day (schedule weekdays, or an approved plan's
    delivery date) whose arrival time is still ahead; sites without a schedule get a delivery every day."""
    tz = site.timezone or "Asia/Jakarta"
    today = to_local(now, tz).date()
    arr_hhmm = (site.receiving_windows or [{}])[0].get("start") or policy.get("regular_arrival_time") or "08:00"
    weekdays = set(schedule.weekdays) if schedule is not None and schedule.weekdays else set(WEEKDAYS)
    for k in range(MAX_WINDOW_DAYS + 1):
        d = today + timedelta(days=k)
        if WEEKDAYS[d.weekday()] in weekdays or d in planned:
            cand = combine_local(d, arr_hhmm, tz)
            if cand > now:
                return cand
    return combine_local(today + timedelta(days=MAX_WINDOW_DAYS), arr_hhmm, tz)


def window_between(site: Site, start: datetime, end: datetime, policy: dict) -> Window:
    """Local days from `start` to `end` with the share of each day's sales that falls inside."""
    tz = site.timezone or "Asia/Jakarta"
    open_h, close_h = trading_hours(site, policy)
    s_local, e_local = to_local(start, tz), to_local(end, tz)
    s_day, e_day = s_local.date(), e_local.date()
    s_h, e_h = s_local.hour + s_local.minute / 60, e_local.hour + e_local.minute / 60
    days, frac = [], []
    for k in range(max(0, (e_day - s_day).days) + 1):
        d = s_day + timedelta(days=k)
        a = share_after(s_h, open_h, close_h) if d == s_day else 1.0
        b = share_after(e_h, open_h, close_h) if d == e_day else 0.0
        days.append(d)
        frac.append(max(0.0, a - b) if end > start else 0.0)
    return Window(site, days, frac, end, (open_h, close_h))


def site_window(site: Site, schedule: DeliverySchedule | None, planned: set[date], now: datetime, policy: dict) -> Window:
    return window_between(site, now, next_arrival(site, schedule, planned, now, policy), policy)


def crossing_time(window: Window, k: int, cum_before: float, day_mu: float, available: float,
                  now: datetime) -> datetime:
    """When cumulative expected demand passes `available` during day k of the window (sales spread evenly over
    the trading hours that fall inside the window)."""
    tz = window.site.timezone or "Asia/Jakarta"
    open_h, close_h = window.trading
    share = min(1.0, max(0.0, available - cum_before) / day_mu) if day_mu > 0 else 0.0
    start_h = open_h
    if k == 0:
        local = to_local(now, tz)
        start_h = min(close_h, max(open_h, local.hour + local.minute / 60))
    hour = min(23.99, start_h + share * window.frac[k] * max(0.0, close_h - open_h))
    return combine_local(window.days[k], f"{int(hour):02d}:{int((hour % 1) * 60):02d}", tz)


# ------------------------------------------------------------------ inputs

_abc_cache: dict[tuple, dict[str, str]] = {}


def abc_classes(db: Session, policy: dict, today: date) -> dict[str, str]:
    """ABC per SKU on 28-day network sales value; Sku.abc_class overrides."""
    split = tuple(policy.get("abc_split") or (0.8, 0.95))
    key = (today, split)
    hit = _abc_cache.get(key)
    if hit is None:
        since = today - timedelta(days=28)
        prices = {s.id: s.price for s in db.scalars(select(Sku))}
        rows = db.execute(select(SalesHistory.sku_id, func.sum(SalesHistory.qty))
                          .where(SalesHistory.date > since).group_by(SalesHistory.sku_id)).all()
        value = sorted(((float(q or 0) * prices.get(k, 0), k) for k, q in rows), reverse=True)
        total = sum(v for v, _ in value) or 1.0
        hit, acc = {}, 0.0
        for v, k in value:
            acc += v
            hit[k] = "A" if acc / total <= split[0] or not hit else "B" if acc / total <= split[1] else "C"
        _abc_cache.clear()
        _abc_cache[key] = hit
    out = dict(hit)
    for s in db.scalars(select(Sku).where(Sku.abc_class.is_not(None))):
        out[s.id] = s.abc_class
    return out


def latest_forecast(db: Session, now: datetime) -> Forecast | None:
    return db.scalar(select(Forecast).where(Forecast.created_at >= now - timedelta(hours=FORECAST_MAX_AGE_H))
                     .order_by(Forecast.created_at.desc()).limit(1))


def demand_matrix(db: Session, keys: list[tuple[str, str]], dates: list[date], now: datetime, book: WeightBook,
                  cal: Calendar) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """μ, σ per (site, SKU) × date: stored forecast where it covers the day, else the weighted statistical model."""
    n, D = len(keys), len(dates)
    mu = np.full((n, D), np.nan)
    sigma = np.full((n, D), np.nan)
    source = ["seasonal"] * n
    if not n or not D:
        return np.zeros((n, D)), np.zeros((n, D)), source
    index = {k: i for i, k in enumerate(keys)}
    day = {d: j for j, d in enumerate(dates)}
    fc = latest_forecast(db, now)
    if fc is not None:
        site_ids = sorted({s for s, _ in keys})
        for start in range(0, len(site_ids), 500):
            chunk = site_ids[start:start + 500]
            for p in db.scalars(select(ForecastPoint).where(ForecastPoint.forecast_id == fc.id,
                                                            ForecastPoint.site_id.in_(chunk),
                                                            ForecastPoint.date >= dates[0],
                                                            ForecastPoint.date <= dates[-1])):
                i, j = index.get((p.site_id, p.sku_id)), day.get(p.date)
                if i is None or j is None:
                    continue
                mu[i, j] = p.qty
                sigma[i, j] = max(math.sqrt(max(p.qty, 0.0)), (p.hi - p.lo) / 2.563)
    missing = [i for i in range(n) if np.isnan(mu[i]).any()]
    for i in range(n):
        if i not in missing:
            source[i] = "forecast"
    if missing:
        mkeys = [keys[i] for i in missing]
        prof = seasonal_forecast(db, sorted({s for s, _ in mkeys}), sorted({k for _, k in mkeys}), dates[0], D,
                                 book=book, cal=cal, keys=mkeys)
        for r, i in enumerate(missing):
            gap = np.isnan(mu[i])
            mu[i, gap] = prof.mu[r, gap]
            sigma[i, gap] = prof.sigma[r, gap]
            if not gap.all():
                source[i] = "mixed"
    return np.nan_to_num(mu), np.nan_to_num(sigma), source


def _inbound(db: Session, site_ids: list[str], now: datetime) -> dict[tuple[str, str], list[tuple[datetime, float]]]:
    out: dict[tuple[str, str], list[tuple[datetime, float]]] = defaultdict(list)
    for r in db.scalars(select(ReplenishmentRequest).where(ReplenishmentRequest.site_id.in_(site_ids),
                                                           ReplenishmentRequest.status.in_(INBOUND_STATUSES))):
        out[(r.site_id, r.sku_id)].append((r.eta or now, float(r.qty)))
    for tr in db.scalars(select(TransferSuggestion).where(TransferSuggestion.to_site_id.in_(site_ids),
                                                          TransferSuggestion.status == "approved",
                                                          TransferSuggestion.created_at >= now - timedelta(hours=24))):
        out[(tr.to_site_id, tr.sku_id)].append((tr.created_at + timedelta(hours=4), float(tr.qty)))
    return out


def _planned_dates(db: Session, site_ids: list[str], today: date) -> dict[str, set[date]]:
    out: dict[str, set[date]] = defaultdict(set)
    q = (select(ReplenishmentLine.destination_id, ReplenishmentPlan.delivery_date)
         .join(ReplenishmentPlan, ReplenishmentPlan.id == ReplenishmentLine.plan_id)
         .where(ReplenishmentPlan.status == "approved", ReplenishmentPlan.kind != "emergency",
                ReplenishmentPlan.delivery_date >= today, ReplenishmentLine.qty > 0,
                ReplenishmentLine.destination_id.in_(site_ids)).distinct())
    for site_id, d in db.execute(q):
        out[site_id].add(d if isinstance(d, date) else date.fromisoformat(str(d)[:10]))
    return out


# ------------------------------------------------------------------ evaluation (vectorised over series)

@dataclass
class Evaluation:
    keys: list[tuple[str, str]]
    windows: dict[str, Window]
    dates: list[date]
    today: date
    mu: np.ndarray           # full-day μ per date
    sigma: np.ndarray
    frac: np.ndarray         # share of each date inside the series' window
    mu_w: np.ndarray
    mu_T: np.ndarray
    sigma_T: np.ndarray
    available: np.ndarray    # A
    on_hand: np.ndarray
    inbound: np.ndarray
    p: np.ndarray
    short: np.ndarray
    method: np.ndarray
    cum: np.ndarray
    crosses: np.ndarray
    source: list[str]
    book: WeightBook
    cal: Calendar

    def stockout_at(self, r: int, now: datetime) -> datetime | None:
        if not self.crosses[r].any():
            return None
        k = int(np.argmax(self.crosses[r]))
        w = self.windows[self.keys[r][0]]
        k_local = k - (w.days[0] - self.today).days
        return crossing_time(w, k_local, float(self.cum[r, k - 1]) if k else 0.0, float(self.mu_w[r, k]),
                             float(self.available[r]), now)

    def stockout_date(self, r: int) -> date | None:
        return self.dates[int(np.argmax(self.crosses[r]))] if self.crosses[r].any() else None


def evaluate(db: Session, sites: dict[str, Site], keys: list[tuple[str, str]], invs: dict, now: datetime,
             policy: dict) -> Evaluation:
    schedules = {s.store_id: s for s in db.scalars(select(DeliverySchedule).where(
        DeliverySchedule.store_id.in_(list(sites))))}
    today = min(to_local(now, s.timezone).date() for s in sites.values())
    planned = _planned_dates(db, list(sites), today)
    windows = {sid: site_window(s, schedules.get(sid), planned.get(sid, set()), now, policy) for sid, s in sites.items()}
    max_days = max(len(w.days) for w in windows.values())
    dates = [today + timedelta(days=k) for k in range(max_days + 1)]
    book = WeightBook.load(db)
    cal = Calendar(db, dates[0] - timedelta(days=60), dates[-1])
    mu, sigma, source = demand_matrix(db, keys, dates, now, book, cal)
    n = len(keys)
    frac = np.zeros((n, len(dates)))
    for r, (sid, _) in enumerate(keys):
        w = windows[sid]
        off = (w.days[0] - today).days
        frac[r, off:off + len(w.frac)] = w.frac
    mu_w = mu * frac
    mu_T = mu_w.sum(axis=1)
    sigma_T = np.sqrt(((sigma ** 2) * frac).sum(axis=1))
    inbound = _inbound(db, list(sites), now)
    on_hand = np.array([float(invs[k].on_hand or 0) if invs.get(k) else 0.0 for k in keys])
    reserved = np.array([float(invs[k].reserved or 0) if invs.get(k) else 0.0 for k in keys])
    inb = np.array([sum(q for eta, q in inbound.get(k, []) if eta < windows[k[0]].arrival_at) for k in keys])
    A = np.maximum(0.0, on_hand - reserved) + inb
    p, short, method = risk_moments(A, mu_T, sigma_T)
    cum = np.cumsum(mu_w, axis=1)
    crosses = cum > A[:, None] + 1e-9
    return Evaluation(keys, windows, dates, today, mu, sigma, frac, mu_w, mu_T, sigma_T, A, on_hand, inb, p, short,
                      method, cum, crosses, source, book, cal)


def assess_series(db: Session, site: Site, sku: Sku, now: datetime | None = None, policy: dict | None = None) -> dict:
    """Risk inputs of one site × SKU without persisting anything (manual requests, transfers)."""
    now = now or utcnow()
    policy = policy or get_policy(db)
    inv = db.scalar(select(InventoryLevel).where(InventoryLevel.site_id == site.id, InventoryLevel.sku_id == sku.id))
    key = (site.id, sku.id)
    ev = evaluate(db, {site.id: site}, [key], {key: inv}, now, policy)
    return {"site": site, "sku": sku, "inv": inv, "window": ev.windows[site.id], "available": float(ev.available[0]),
            "on_hand": float(ev.on_hand[0]), "inbound": float(ev.inbound[0]), "mu_t": float(ev.mu_T[0]),
            "sigma_t": float(ev.sigma_T[0]), "p": float(ev.p[0]), "expected_short": float(ev.short[0]),
            "breakdown": _breakdown(site, sku, ev, 0, ev.stockout_at(0, now))}


# ------------------------------------------------------------------ monitor run

def run_monitor(db: Session, site_ids: list[str] | None = None, now: datetime | None = None,
                create_requests: bool = True) -> dict:
    started = time.monotonic()
    now = now or utcnow()
    policy = get_policy(db)
    q = select(Site).where(Site.is_active.is_(True), Site.kind.in_(("store", "dark_store")))
    if site_ids:
        q = q.where(Site.id.in_(site_ids))
    sites = {s.id: s for s in db.scalars(q)}
    summary = {"sites": len(sites), "series": 0, "critical": 0, "warning": 0, "opened": 0, "resolved": 0,
               "stale_sites": 0, "requests": 0}
    if not sites:
        return summary
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))}
    invs = {(i.site_id, i.sku_id): i for i in db.scalars(select(InventoryLevel).where(
        InventoryLevel.site_id.in_(list(sites)))) if i.sku_id in skus}
    keys = list(invs)
    summary["series"] = len(keys)
    stale_site = {sid: False for sid in sites}
    for k, i in invs.items():
        if is_stale(sites[k[0]], i.snapshot_at):
            stale_site[k[0]] = True
    open_rows = {(r.site_id, r.sku_id): r for r in db.scalars(select(StockoutRisk).where(
        StockoutRisk.site_id.in_(list(sites)), StockoutRisk.status == "open"))}
    touched: dict[str, list[StockoutRisk]] = defaultdict(list)
    new_critical: list[StockoutRisk] = []
    ev = evaluate(db, sites, keys, invs, now, policy) if keys else None
    abc = abc_classes(db, policy, ev.today) if ev else {}
    for r, (sid, kid) in enumerate(keys):
        prev = open_rows.get((sid, kid))
        cls = abc.get(kid, "C")
        p = float(ev.p[r])
        sev = classify(p, cls, bool(ev.crosses[r].any()), policy, prev.severity if prev else None)
        if sev == "ok":
            if prev is not None:
                prev.status, prev.severity, prev.resolved_at, prev.p_stockout = "resolved", "ok", now, round(p, 4)
                prev.computed_at = now
                summary["resolved"] += 1
            continue
        sku, site, w = skus[kid], sites[sid], ev.windows[sid]
        row = prev
        if row is None:
            row = StockoutRisk(site_id=sid, sku_id=kid, opened_at=now, status="open")
            db.add(row)
            summary["opened"] += 1
        margin = max(0, (sku.price or 0) - (sku.unit_cost or 0))
        row.severity, row.abc_class, row.p_stockout = sev, cls, round(p, 4)
        row.peak_p = max(row.peak_p or 0.0, row.p_stockout)
        row.available, row.on_hand, row.inbound = round(float(ev.available[r]), 2), float(ev.on_hand[r]), \
            float(ev.inbound[r])
        row.mu_t, row.sigma_t = round(float(ev.mu_T[r]), 2), round(float(ev.sigma_T[r]), 2)
        row.window_days, row.next_delivery_at = round(w.length, 3), w.arrival_at
        row.stockout_date = ev.stockout_date(r)
        row.expected_short = round(float(ev.short[r]), 2)
        row.lost_value = int(round(float(ev.short[r]) * margin))
        row.method, row.stale, row.computed_at = str(ev.method[r]), stale_site[sid], now
        if sev == "critical":
            row.first_critical_at = row.first_critical_at or now
            if not row.stale and row.request_id is None:
                new_critical.append(row)   # one automatic request per risk episode (planners can add more)
        row.breakdown = _breakdown(site, sku, ev, r, ev.stockout_at(r, now))
        summary[sev] += 1
        touched[sid].append(row)
    db.flush()
    _site_alerts(db, sites, touched, stale_site)
    summary["stale_sites"] = sum(1 for v in stale_site.values() if v)
    from app.services.network import requests as req_svc
    if create_requests and policy.get("auto_request", True) and new_critical:
        summary["requests"] = len(req_svc.create_for_risks(db, new_critical, ev.windows, policy, now))
    req_svc.retry_unfulfillable(db, policy, now, site_ids=list(sites))
    db.commit()
    summary["duration_ms"] = int((time.monotonic() - started) * 1000)
    bus.publish("stockout_risk.updated", None, {k: v for k, v in summary.items() if k != "duration_ms"},
                throttle_key="stockout_risk", throttle_s=2)
    log.info("stock-out risk: %s", summary)
    return summary


def _breakdown(site: Site, sku: Sku, ev: Evaluation, r: int, stockout_at: datetime | None) -> dict:
    days = []
    for j, d in enumerate(ev.dates):
        f = float(ev.frac[r, j])
        if f <= 0:
            continue
        parts = ev.book.parts(sku.category, site.region, d, ev.cal)
        days.append({"date": d.isoformat(), "share": round(f, 3), "mu": round(float(ev.mu_w[r, j]), 2),
                     "mu_day": round(float(ev.mu[r, j]), 3), "sigma_day": round(float(ev.sigma[r, j]), 3),
                     "weights": [p.out() for p in parts if abs(p.weight - 1) >= 0.005],
                     "remaining": round(float(ev.available[r] - ev.cum[r, j]), 2)})
    peak = max(days, key=lambda x: x["mu_day"], default=None)
    parts = ev.book.parts(sku.category, site.region, date.fromisoformat(peak["date"]), ev.cal) if peak else []
    return {"days": days, "source": ev.source[r], "explanation_id": explain_parts(parts, "id"),
            "explanation_en": explain_parts(parts, "en"),
            "stockout_at": stockout_at.isoformat().replace("+00:00", "Z") if stockout_at else None}


def _site_alerts(db: Session, sites: dict[str, Site], touched: dict[str, list[StockoutRisk]],
                 stale_site: dict[str, bool]) -> None:
    from app.services.network.notify import notify_site
    for sid, site in sites.items():
        rows = touched.get(sid, [])
        crit = sum(1 for r in rows if r.severity == "critical")
        warn = sum(1 for r in rows if r.severity == "warning")
        if crit or warn:
            lost = sum(r.lost_value for r in rows)
            open_alert(db, None, "stockout_risk", "site", sid, t("alert.stockout_risk", site=site.code, critical=crit,
                                                                   warning=warn),
                       severity="critical" if crit else "warning",
                       data={"site_code": site.code, "critical": crit, "warning": warn, "lost_value": lost},
                       site_id=sid)
        else:
            resolve_alerts(db, "stockout_risk", sid)
        if stale_site.get(sid):
            from app.models import Alert
            already = db.scalar(select(Alert.id).where(Alert.dedup_key == f"stock_data_stale:{sid}",
                                                       Alert.status.in_(("open", "acknowledged"))))
            open_alert(db, None, "stock_data_stale", "site", sid, t("alert.stock_data_stale", site=site.code),
                       severity="warning", data={"site_code": site.code}, site_id=sid)
            if not already:
                notify_site(db, site, ("pic",), "stock_count_request",
                            t("notify.stock_count.subject", site=site.code),
                            t("notify.stock_count.body", site=f"{site.code} {site.name}"), "site", sid)
        else:
            resolve_alerts(db, "stock_data_stale", sid)


def risk_summary(db: Session) -> dict:
    rows = list(db.scalars(select(StockoutRisk).where(StockoutRisk.status == "open")))
    last = db.scalar(select(func.max(StockoutRisk.computed_at)))
    return {"critical": sum(1 for r in rows if r.severity == "critical"),
            "warning": sum(1 for r in rows if r.severity == "warning"),
            "lost_value": sum(r.lost_value for r in rows if r.severity in ("critical", "warning")),
            "stale": sum(1 for r in rows if r.stale), "sites": len({r.site_id for r in rows}),
            "with_request": sum(1 for r in rows if r.request_id),
            "last_run_at": last.isoformat().replace("+00:00", "Z") if last else None}
