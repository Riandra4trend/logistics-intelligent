"""Network job handlers (registered on import)."""
from __future__ import annotations

from datetime import date

from sqlalchemy import select

from app.core.db import session_scope
from app.models import Forecast, ForecastPoint, NetworkScenario, Site, Sku
from app.services import jobs


@jobs.handler("forecast")
def forecast_job(job, progress) -> dict:
    from app.services.network.forecast import forecast
    p = job.params
    with session_scope() as db:
        site_ids = p.get("site_ids") or [s.id for s in db.scalars(select(Site).where(
            Site.kind.in_(("store", "dark_store")), Site.is_active.is_(True)))]
        sku_ids = p.get("sku_ids") or [s.id for s in db.scalars(select(Sku).where(Sku.is_active.is_(True)))]
        res = forecast(db, site_ids, sku_ids, date.fromisoformat(p["start"]), int(p["horizon_days"]))
        progress(0.7, "saving")
        f = Forecast(model=res.model, params={"start": p["start"], "horizon_days": p["horizon_days"],
                                              "sites": len(site_ids), "skus": len(sku_ids)}, metrics=res.metrics)
        db.add(f)
        db.flush()
        rows = []
        for i, (site_id, sku_id) in enumerate(res.keys):
            if not res.history[i].any() and not res.q50[i].any():
                continue
            for h, d in enumerate(res.dates):
                rows.append(ForecastPoint(forecast_id=f.id, site_id=site_id, sku_id=sku_id, date=d,
                                          qty=round(float(res.q50[i, h]), 2), lo=round(float(res.q10[i, h]), 2),
                                          hi=round(float(res.q90[i, h]), 2)))
        db.add_all(rows)
        return {"forecast_id": f.id, "model": res.model, "series": len(res.keys), "metrics": res.metrics}


@jobs.handler("replenishment")
def replenishment_job(job, progress) -> dict:
    from app.services.network.replenishment import run_plan
    return run_plan(job.params["plan_id"], progress)


@jobs.handler("assignment_optimize")
def assignment_job(job, progress) -> dict:
    from app.services.network.assignment import optimize_assignment
    with session_scope() as db:
        return optimize_assignment(db, job.params.get("temp_zone"))


@jobs.handler("delivery_days_optimize")
def delivery_days_job(job, progress) -> dict:
    from app.services.network.assignment import optimize_delivery_days
    with session_scope() as db:
        return optimize_delivery_days(db, job.params.get("dc_id"))


@jobs.handler("seasonality_learn")
def seasonality_job(job, progress) -> dict:
    from app.services.network.seasonality import learn_weights
    with session_scope() as db:
        return learn_weights(db, years=int(job.params.get("years") or 3), user=job.params.get("user") or "system")


@jobs.handler("stockout_risk")
def stockout_risk_job(job, progress) -> dict:
    from app.services.network.stockout_risk import run_monitor
    with session_scope() as db:
        return run_monitor(db, job.params.get("site_ids") or None)


@jobs.handler("prebuild")
def prebuild_job(job, progress) -> dict:
    from app.models import PrebuildPlan
    from app.services.network.prebuild import run
    pid = job.params["plan_id"]
    with session_scope() as db:
        db.get(PrebuildPlan, pid).status = "running"
    try:
        with session_scope() as db:
            plan = db.get(PrebuildPlan, pid)
            plan.result = run(db, plan)
            plan.status, plan.error = "completed", None
            return {"plan_id": pid, "peak_extra_cases": plan.result["peak_extra_cases"]}
    except Exception as exc:
        with session_scope() as db:
            plan = db.get(PrebuildPlan, pid)
            plan.status, plan.error = "failed", str(exc)[:1000]
        raise


@jobs.handler("network_scenario")
def scenario_job(job, progress) -> dict:
    from app.services.network.planning import run_scenario
    sid = job.params["scenario_id"]
    with session_scope() as db:
        sc = db.get(NetworkScenario, sid)
        sc.status = "running"
    try:
        with session_scope() as db:
            sc = db.get(NetworkScenario, sid)
            baseline, result = run_scenario(db, sc.site_kind, sc.params or {})
            sc.baseline, sc.result, sc.status = baseline, result, "completed"
            return {"scenario_id": sid}
    except Exception as exc:
        with session_scope() as db:
            sc = db.get(NetworkScenario, sid)
            sc.status, sc.error = "failed", str(exc)[:1000]
        raise
