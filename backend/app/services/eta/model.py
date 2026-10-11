"""ETA correction and service-time models (LG-FR-40): LightGBM quantile regression (sklearn fallback).

travel model : target log(actual_leg_s / routing_engine_leg_s)  → q10, q50, q90
service model: target log(service_s)                              → q10, q50, q90
Features: time of day, weekday, area (H3 res 7), vehicle type, driver, rain, parcel count, address type,
engine travel time and distance.
"""
from __future__ import annotations

import json
import logging
import pickle
import threading
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from app.core.config import settings
from app.core.timeutil import iso, utcnow

log = logging.getLogger("app.eta.model")
QUANTILES = (0.1, 0.5, 0.9)
VEHICLE_CODES = {"motorbike": 0, "car": 1, "van": 2, "cde": 3, "cdd": 4, "wingbox": 5}
ADDRESS_CODES = {"house": 0, "apartment": 1, "mall": 2, "office": 3, "shop": 4, "warehouse": 5, "other": 6}
FEATURES = ["hour", "weekday", "weekend", "area_code", "vehicle_code", "driver_code", "rain_mm", "parcels",
            "log_base_s", "log_dist_m", "address_code"]


def stable_code(value: str | None, buckets: int = 997) -> int:
    return zlib.crc32((value or "").encode()) % buckets


def feature_row(hour: int, weekday: int, area_h3: str | None, vehicle_type: str | None, driver_id: str | None,
                rain_mm: float, parcels: int, base_s: float, dist_m: float, address_type: str | None) -> list[float]:
    return [hour, weekday, 1.0 if weekday >= 5 else 0.0, stable_code(area_h3), VEHICLE_CODES.get(vehicle_type or "", 1),
            stable_code(driver_id, 499), float(rain_mm or 0), float(parcels or 1), float(np.log1p(max(base_s, 0))),
            float(np.log1p(max(dist_m, 0))), ADDRESS_CODES.get(address_type or "other", 6)]


class QuantileTable:
    """Dependency-free fallback: empirical quantiles per (hour band, vehicle, rain) with shrinkage to global."""

    def fit(self, X: np.ndarray, y: np.ndarray) -> QuantileTable:
        self.global_q = np.quantile(y, QUANTILES)
        self.cells: dict[tuple, tuple[np.ndarray, int]] = {}
        keys = [self._key(r) for r in X]
        groups: dict[tuple, list[float]] = {}
        for k, v in zip(keys, y):
            groups.setdefault(k, []).append(float(v))
        for k, vals in groups.items():
            self.cells[k] = (np.quantile(vals, QUANTILES), len(vals))
        return self

    @staticmethod
    def _key(row) -> tuple:
        hour = int(row[0])
        band = 0 if hour < 6 else 1 if hour < 10 else 2 if hour < 16 else 3 if hour < 20 else 4
        return band, int(row[4]), int(row[6] > 0.5)

    def predict(self, X: np.ndarray) -> np.ndarray:
        out = np.zeros((len(QUANTILES), len(X)))
        for i, r in enumerate(X):
            q, n = self.cells.get(self._key(r), (self.global_q, 0))
            w = min(1.0, n / 30.0)
            out[:, i] = w * q + (1 - w) * self.global_q
        return out


class QuantileModel:
    def __init__(self) -> None:
        self.models: list = []
        self.table: QuantileTable | None = None
        self.backend = "none"

    def fit(self, X: np.ndarray, y: np.ndarray) -> None:
        self.models, self.table = [], None
        try:  # native LightGBM API: no scikit-learn dependency (sklearn DLLs can be blocked on locked-down Windows)
            import lightgbm as lgb
            for q in QUANTILES:
                params = {"objective": "quantile", "alpha": q, "learning_rate": 0.05, "num_leaves": 31,
                          "min_data_in_leaf": 20, "bagging_fraction": 0.9, "bagging_freq": 1,
                          "feature_fraction": 0.9, "verbose": -1, "num_threads": 2, "seed": 7}
                self.models.append(lgb.train(params, lgb.Dataset(X, y), num_boost_round=250))
            self.backend = "lightgbm"
            return
        except Exception as exc:
            log.warning("LightGBM unavailable (%s); trying scikit-learn", exc)
        try:
            from sklearn.ensemble import HistGradientBoostingRegressor
            for q in QUANTILES:
                m = HistGradientBoostingRegressor(loss="quantile", quantile=q, max_iter=250, learning_rate=0.05)
                m.fit(X, y)
                self.models.append(m)
            self.backend = "sklearn"
        except Exception as exc:
            log.warning("scikit-learn unavailable (%s); using quantile table", exc)
            self.models = []
            self.table = QuantileTable().fit(X, y)
            self.backend = "table"

    def predict(self, X: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        preds = self.table.predict(X) if self.table is not None else np.vstack([m.predict(X) for m in self.models])
        preds = np.sort(preds, axis=0)  # guard against quantile crossing
        return preds[0], preds[1], preds[2]


@dataclass
class EtaModel:
    version: str = "fallback"
    status: str = "fallback"
    trained_at: str | None = None
    metrics: dict = field(default_factory=lambda: {"mae_min": None, "p10_p90_coverage": None, "samples": 0})
    travel: QuantileModel | None = None
    service: QuantileModel | None = None
    source: str = "none"

    # ---------------------------------------------------------------- predictions
    def travel_quantiles(self, rows: list[list[float]]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        n = len(rows)
        if n == 0:
            z = np.zeros(0)
            return z, z, z
        if self.travel is None:
            X = np.asarray(rows, dtype=float)
            hour = X[:, 0]
            rush = ((hour >= 7) & (hour <= 9)) | ((hour >= 16) & (hour <= 19))
            rain = X[:, 6] > 0.5
            q50 = 0.03 + 0.04 * rush + 0.08 * rain
            return q50 - 0.18, q50, q50 + 0.30 + 0.05 * rush
        return self.travel.predict(np.asarray(rows, dtype=float))

    def service_quantiles(self, rows: list[list[float]], planned_s: list[int]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        planned = np.asarray(planned_s, dtype=float)
        if len(rows) == 0:
            return planned, planned, planned
        if self.service is None:
            return planned * 0.7, planned, planned * 1.6
        q10, q50, q90 = self.service.predict(np.asarray(rows, dtype=float))
        return np.exp(q10), np.exp(q50), np.exp(q90)

    def info(self) -> dict:
        return {"version": self.version, "status": self.status, "trained_at": self.trained_at,
                "metrics": self.metrics, "features": FEATURES, "source": self.source}


def train(travel_rows: list[list[float]], travel_ratio: list[float], service_rows: list[list[float]],
          service_s: list[float], source: str) -> EtaModel:
    Xt = np.asarray(travel_rows, dtype=float)
    yt = np.log(np.clip(np.asarray(travel_ratio, dtype=float), 0.05, 20))
    n = len(yt)
    if n < 200:
        raise ValueError(f"not enough legs to train ({n} < 200)")
    split = int(n * 0.8)
    model = EtaModel(version=f"v{utcnow():%Y%m%d%H%M}-{source}", status="trained", trained_at=iso(utcnow()),
                     source=source)
    model.travel = QuantileModel()
    model.travel.fit(Xt[:split], yt[:split])
    q10, q50, q90 = model.travel.predict(Xt[split:])
    base_s = np.expm1(Xt[split:, 8])
    actual = base_s * np.exp(yt[split:])
    pred = base_s * np.exp(q50)
    mae_min = float(np.mean(np.abs(actual - pred)) / 60.0)
    coverage = float(np.mean((yt[split:] >= q10) & (yt[split:] <= q90)))
    model.travel.fit(Xt, yt)  # refit on all data
    if len(service_s) >= 200:
        Xs = np.asarray(service_rows, dtype=float)
        ys = np.log(np.clip(np.asarray(service_s, dtype=float), 20, 7200))
        model.service = QuantileModel()
        model.service.fit(Xs, ys)
    model.metrics = {"mae_min": round(mae_min, 2), "p10_p90_coverage": round(coverage, 3), "samples": int(n),
                     "backend": model.travel.backend}
    return model


# ------------------------------------------------------------------ registry (local files; MLflow optional)

_current: EtaModel = EtaModel()
_lock = threading.Lock()


def model_path() -> Path:
    p = Path(settings.model_dir)
    p.mkdir(parents=True, exist_ok=True)
    return p / "eta_model.pkl"


def current() -> EtaModel:
    return _current


def set_current(model: EtaModel, persist: bool = True) -> None:
    global _current
    with _lock:
        _current = model
    if persist:
        path = model_path()
        tmp = path.with_suffix(".tmp")
        with open(tmp, "wb") as fh:
            pickle.dump(model, fh)
        tmp.replace(path)
        path.with_suffix(".json").write_text(json.dumps(model.info(), indent=2))
        _log_mlflow(model)


def load_or_bootstrap() -> EtaModel:
    path = model_path()
    if path.exists():
        try:
            with open(path, "rb") as fh:
                model = pickle.load(fh)
            set_current(model, persist=False)
            return model
        except Exception as exc:
            log.warning("could not load ETA model (%s); bootstrapping", exc)
    from app.services.eta.synthetic import synthetic_training_set
    try:
        tr, ty, sr, sy = synthetic_training_set(12_000)
        model = train(tr, ty, sr, sy, "synthetic")
        set_current(model)
        return model
    except Exception as exc:
        log.warning("ETA bootstrap failed, using heuristic fallback: %s", exc)
        return current()


def _log_mlflow(model: EtaModel) -> None:
    if not settings.mlflow_tracking_uri:
        return
    try:
        import mlflow  # type: ignore
        mlflow.set_tracking_uri(settings.mlflow_tracking_uri)
        with mlflow.start_run(run_name=model.version):
            for k, v in model.metrics.items():
                if isinstance(v, (int, float)):
                    mlflow.log_metric(k, v)
            mlflow.log_artifact(str(model_path()))
    except Exception as exc:
        log.warning("MLflow logging failed: %s", exc)
