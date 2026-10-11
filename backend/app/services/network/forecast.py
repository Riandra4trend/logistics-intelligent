"""Daily store × SKU demand forecasting (LG-FR-91).

Global direct multi-horizon LightGBM quantile model (MLForecast-style) on scale-normalised targets with lag
features and Indonesian calendar features (payday, Ramadan, Lebaran, school/public holidays) plus promotions.
Stock-out days are treated as censored (NaN).

Event effects are learned from multi-year history as seasonality weights (seasonality.py, UC-01): the model is
trained on event-adjusted sales y / w_event and its predictions are multiplied by w_event of the target day, so
Lebaran and Nataru are forecast correctly even though the LightGBM window is only HISTORY_DAYS long. The
fallback (weekday-seasonal average) uses the same learned weights instead of fixed multipliers.
"""
from __future__ import annotations

import logging
import warnings
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Promotion, Site, Sku
from app.services.network.calendar_id import Calendar
from app.services.network.inventory import sales_matrix
from app.services.network.seasonality import WeightBook

log = logging.getLogger("app.forecast")
QUANTILES = (0.1, 0.5, 0.9)
HISTORY_DAYS = 112
MAX_TRAIN_ROWS = 400_000
CAL_KEYS = ("payday", "ramadan", "lebaran", "school_holiday", "public_holiday")


@dataclass
class ForecastResult:
    keys: list[tuple[str, str]]
    dates: list[date]
    q10: np.ndarray
    q50: np.ndarray
    q90: np.ndarray
    model: str
    metrics: dict
    history: np.ndarray
    history_start: date
    scopes: list[tuple[str | None, str | None]] | None = None   # (category, region) per weight scope
    scope_of: np.ndarray | None = None                           # series -> scope index


def _nanmean(a, axis=-1):
    with warnings.catch_warnings(), np.errstate(invalid="ignore", divide="ignore"):
        warnings.simplefilter("ignore", RuntimeWarning)  # all-NaN rows (stock-outs only) give 0
        m = np.nanmean(a, axis=axis)
    return np.nan_to_num(m, nan=0.0)


def _promo_flags(db: Session, keys, sites: dict[str, Site], start: date, n_days: int) -> np.ndarray:
    flags = np.ones((len(keys), n_days))
    sku_index: dict[str, list[int]] = {}
    for i, (_, sku_id) in enumerate(keys):
        sku_index.setdefault(sku_id, []).append(i)
    end = start + timedelta(days=n_days - 1)
    for p in db.scalars(select(Promotion).where(Promotion.start <= end, Promotion.end >= start,
                                                Promotion.sku_id.in_(list(sku_index)))):
        for i in sku_index.get(p.sku_id, []):
            site = sites.get(keys[i][0])
            if p.site_id and keys[i][0] != p.site_id:
                continue
            if p.region and (site is None or site.region != p.region):
                continue
            a = max(0, (p.start - start).days)
            b = min(n_days - 1, (p.end - start).days)
            flags[i, a:b + 1] = np.maximum(flags[i, a:b + 1], p.uplift)
    return flags


def _features(Y: np.ndarray, origin: int, horizon: int, target_day: date, cal: Calendar, promo: np.ndarray,
              cat_codes: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Feature matrix for all series at a given origin index (last observed day) and horizon."""
    hist = Y[:, max(0, origin - 27): origin + 1]
    mean28 = _nanmean(hist)
    mean7 = _nanmean(Y[:, max(0, origin - 6): origin + 1])
    dow_idx = [origin + horizon - 7 * k for k in range(1, 5) if 0 <= origin + horizon - 7 * k <= origin]
    dow = _nanmean(Y[:, dow_idx]) if dow_idx else mean28
    scale = mean28 + 0.1
    cf = cal.features(target_day)
    n = Y.shape[0]
    X = np.column_stack([
        np.full(n, horizon), np.full(n, target_day.weekday()), np.full(n, target_day.day),
        mean7 / scale, dow / scale, mean7 / np.maximum(mean28, 0.1), np.log1p(mean28),
        np.full(n, cf["payday"]), np.full(n, cf["ramadan"]), np.full(n, cf["lebaran"]),
        np.full(n, cf["school_holiday"]), np.full(n, cf["public_holiday"]),
        promo[:, min(promo.shape[1] - 1, origin + horizon)], cat_codes,
    ])
    return X, scale


def forecast(db: Session, site_ids: list[str], sku_ids: list[str], start: date, horizon: int,
             book: WeightBook | None = None) -> ForecastResult:
    hist_end = start - timedelta(days=1)
    hist_start = hist_end - timedelta(days=HISTORY_DAYS - 1)
    keys, Y, seen, _ = sales_matrix(db, site_ids, sku_ids, hist_start, hist_end)
    sites = {s.id: s for s in db.scalars(select(Site).where(Site.id.in_(site_ids)))}
    skus = {s.id: s for s in db.scalars(select(Sku).where(Sku.id.in_(sku_ids)))}
    cats = sorted({s.category for s in skus.values()})
    cat_codes = np.array([cats.index(skus[k].category) if k in skus else 0 for _, k in keys], dtype=float)
    n_total = HISTORY_DAYS + horizon
    promo = _promo_flags(db, keys, sites, hist_start, n_total)
    cal = Calendar(db, hist_start, start + timedelta(days=horizon))
    dates = [start + timedelta(days=h) for h in range(horizon)]
    # learned seasonality weights per (category, region) scope, gathered per series
    book = book or WeightBook.load(db)
    scope_index: dict[tuple, int] = {}
    scope_of = np.array([scope_index.setdefault((skus[k].category if k in skus else None,
                                                 sites[s].region if s in sites else None), len(scope_index))
                         for s, k in keys], dtype=int)
    scopes = list(scope_index)
    all_dates = [hist_start + timedelta(days=k) for k in range(n_total)]
    W = book.factor_matrices(scopes, all_dates, cal)
    weights = {f: (m[scope_of] if len(keys) else np.ones((0, n_total))) for f, m in W.items()}
    origin = HISTORY_DAYS - 1
    model_name = "seasonal_naive"
    metrics: dict = {"wape": None, "bias": None}
    q10 = q50 = q90 = None
    if len(keys) and seen.any() and HISTORY_DAYS >= 56:
        try:
            q10, q50, q90, metrics = _lightgbm(Y, origin, horizon, dates, hist_start, cal, promo, cat_codes,
                                               weights["event"])
            model_name = "lightgbm_global_quantile"
        except Exception as exc:
            log.warning("LightGBM forecast failed (%s); using seasonal fallback", exc)
    if q50 is None:
        q10, q50, q90 = _seasonal(Y, origin, dates, promo, weights)
    return ForecastResult(keys, dates, np.maximum(q10, 0), np.maximum(q50, 0), np.maximum(q90, 0), model_name,
                          metrics, Y, hist_start, scopes, scope_of)


def _seasonal(Y, origin, dates, promo, weights):
    """Same-weekday average of the last 4 weeks of sales with month, event, payday and promotion effects removed,
    times the learned weights of the target day."""
    n, H = Y.shape[0], len(dates)
    q50 = np.zeros((n, H))
    adj = weights["month"] * weights["event"] * weights["payday"] * promo[:, :weights["event"].shape[1]]
    Ya = Y / adj[:, :Y.shape[1]]
    mean28 = _nanmean(Ya[:, max(0, origin - 27): origin + 1])
    resid_sd = np.nan_to_num(np.nanstd(Ya[:, max(0, origin - 27): origin + 1], axis=1), nan=0.0)
    for h in range(1, H + 1):
        idx = [origin + h - 7 * k for k in range(1, 5) if 0 <= origin + h - 7 * k <= origin]
        base = _nanmean(Ya[:, idx]) if idx else mean28
        base = np.where(base > 0, base, mean28)
        q50[:, h - 1] = base * adj[:, min(adj.shape[1] - 1, origin + h)]
    spread = 1.2816 * resid_sd[:, None] * adj[:, origin + 1: origin + 1 + H]
    return q50 - spread, q50, q50 + spread


def _lightgbm(Y, origin, horizon, dates, hist_start, cal, promo, cat_codes, w_event):
    """Trained on event-adjusted sales (y / w_event) so lags and targets are free of Lebaran / Nataru spikes;
    predictions are multiplied back by w_event of the target day (docs/PROCUREMENT_USE_CASES.md section 2.4)."""
    import lightgbm as lgb
    Y = Y / w_event[:, :Y.shape[1]]
    # training origins: every 3 days over the last ~10 weeks, horizons 1..min(horizon, 14)
    max_h = max(1, min(horizon, 14))
    origins = [o for o in range(origin - 70, origin - max_h + 1, 3) if o >= 28]
    if not origins:
        raise ValueError("not enough history")
    # features are per series, so a random subset of series trains the global model and keeps the training set
    # bounded (5,000 stores x 30 SKUs would otherwise build ~40 M feature rows before any subsampling)
    per_series = len(origins) * max_h
    train = slice(None)
    if Y.shape[0] * per_series > MAX_TRAIN_ROWS:
        k = max(1, MAX_TRAIN_ROWS // per_series)
        train = np.sort(np.random.default_rng(1).choice(Y.shape[0], k, replace=False))
    Yt, promo_t, cat_t = Y[train], promo[train], cat_codes[train]
    Xs, ys = [], []
    for o in origins:
        for h in range(1, max_h + 1):
            target_day = hist_start + timedelta(days=o + h)
            X, scale = _features(Yt, o, h, target_day, cal, promo_t, cat_t)
            y = Yt[:, o + h] / scale
            ok = ~np.isnan(y)
            Xs.append(X[ok])
            ys.append(y[ok])
    X = np.vstack(Xs)
    y = np.concatenate(ys)
    models = []
    for q in QUANTILES:
        params = {"objective": "quantile", "alpha": q, "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 30,
                  "feature_fraction": 0.9, "bagging_fraction": 0.8, "bagging_freq": 1, "verbose": -1, "num_threads": 4,
                  "seed": 11}
        models.append(lgb.train(params, lgb.Dataset(X, y, categorical_feature=[13]), num_boost_round=200))
    # holdout metrics on the last 7 observed days (origin-7 → h=1..7)
    hold_err, hold_act, hold_bias = 0.0, 0.0, 0.0
    o = origin - 7
    for h in range(1, 8):
        target_day = hist_start + timedelta(days=o + h)
        X_h, scale = _features(Y, o, h, target_day, cal, promo, cat_codes)
        pred = np.maximum(models[1].predict(X_h), 0) * scale * w_event[:, o + h]
        act = Y[:, o + h] * w_event[:, o + h]
        ok = ~np.isnan(act)
        hold_err += float(np.abs(pred[ok] - act[ok]).sum())
        hold_bias += float((pred[ok] - act[ok]).sum())
        hold_act += float(act[ok].sum())
    metrics = {"wape": round(hold_err / hold_act, 4) if hold_act else None,
               "bias": round(hold_bias / hold_act, 4) if hold_act else None}
    n, H = Y.shape[0], len(dates)
    out = [np.zeros((n, H)) for _ in QUANTILES]
    for h, d in enumerate(dates, start=1):
        X_f, scale = _features(Y, origin, min(h, 60), d, cal, promo, cat_codes)
        preds = np.sort(np.vstack([m.predict(X_f) for m in models]), axis=0)
        for qi in range(3):
            out[qi][:, h - 1] = np.maximum(preds[qi], 0) * scale * w_event[:, origin + h]
    return out[0], out[1], out[2], metrics
