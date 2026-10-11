"""Network replenishment benchmark (PRD NFR: nightly plan — quantities + truck trips — for 5,000 stores across
10 DCs in ≤ 30 min).

    python scripts/bench_network.py --stores 5000 --dcs 10 --skus 30 --time-limit 90 --processes 6

Builds a synthetic West Java network in its own SQLite file (system temp dir; the app database is not touched):
DCs with dry/chilled/frozen zones and docks, stores with receiving windows, narrow-access limits and delivery
days, 112 days of daily sales per store × SKU (weekday pattern, paydays, stock-outs), inventory snapshots and a
mixed multi-temperature truck fleet per DC. Then runs the real replenishment job — forecast → quantities with
safety stock and case rounding → one multi-trip truck routing solve per DC (in parallel) → dock schedule — and
prints stage timings and plan metrics. `--frequency 7` (default) delivers to every store every day, the worst
case for routing; `--frequency 3` uses Mon/Wed/Fri and Tue/Thu/Sat schedules.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sqlite3
import sys
import tempfile
import time
import uuid
from datetime import timedelta
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

DCS = [("DC-JKT", "Jakarta Timur", -6.2250, 106.9000), ("DC-TGR", "Tangerang", -6.1780, 106.6300),
       ("DC-BKS", "Bekasi", -6.2400, 107.0000), ("DC-BGR", "Bogor", -6.5950, 106.8160),
       ("DC-KRW", "Karawang", -6.3060, 107.3000), ("DC-BDG", "Bandung", -6.9500, 107.7000),
       ("DC-CRB", "Cirebon", -6.7320, 108.5520), ("DC-SKB", "Sukabumi", -6.9230, 106.9300),
       ("DC-TSM", "Tasikmalaya", -7.3270, 108.2200), ("DC-SRG", "Serang", -6.1200, 106.1500)]
ZONE_MIX = (("dry", 0.7), ("chilled", 0.2), ("frozen", 0.1))
WEEK = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def log(t0: float, msg: str) -> None:
    print(f"[{time.perf_counter() - t0:7.1f}s] {msg}", flush=True)


def build(path: Path, a, t0: float) -> None:
    from sqlalchemy import create_engine

    from app.core.timeutil import today_local, utcnow
    from app.models import Base
    eng = create_engine(f"sqlite:///{path.as_posix()}")
    Base.metadata.create_all(eng)
    eng.dispose()
    rng = np.random.default_rng(7)
    con = sqlite3.connect(path)
    con.execute("PRAGMA journal_mode=OFF")
    con.execute("PRAGMA synchronous=OFF")
    now = utcnow().replace(tzinfo=None).isoformat(sep=" ")
    today = today_local("Asia/Jakarta")
    depot_id = str(uuid.uuid4())
    con.execute("INSERT INTO depots (id, code, name, kind, address, lat, lng, timezone, opening_hours, loading_docks, "
                "dock_minutes_per_vehicle, waves, is_active, created_at, updated_at) "
                "VALUES (?, 'BENCH', 'Benchmark depot', 'depot', '', -6.2, 106.8, 'Asia/Jakarta', '{}', 4, 10, '[]', 1, ?, ?)",
                (depot_id, now, now))
    hours = json.dumps({d: [{"open": "03:00", "close": "23:00"}] for d in WEEK})
    site_rows, dcs, stores = [], [], []
    for k in range(a.dcs):
        code, city, lat, lng = DCS[k % len(DCS)]
        if k >= len(DCS):
            code, lat, lng = f"{code}{k // len(DCS) + 1}", lat + 0.35 * (k // len(DCS)), lng + 0.35 * (k // len(DCS))
        sid = str(uuid.uuid4())
        dcs.append((sid, lat, lng))
        site_rows.append((sid, code, f"DC {city}", "dc", "Jawa Barat", lat, lng, hours, "[]", 12,
                          json.dumps(["dry", "chilled", "frozen"]), None))
    per_dc = [a.stores // a.dcs + (1 if k < a.stores % a.dcs else 0) for k in range(a.dcs)]
    n = 0
    for k, (dc_id, lat0, lng0) in enumerate(dcs):
        for _ in range(per_dc[k]):
            r = 25.0 * math.sqrt(rng.random()) / 111.0
            ang = rng.uniform(0, 2 * math.pi)
            lat, lng = lat0 + r * math.sin(ang), lng0 + r * math.cos(ang) * 1.01
            roll = rng.random()
            windows = ([{"start": "06:00", "end": "10:00"}, {"start": "13:00", "end": "16:00"}] if roll < 0.3 else
                       [{"start": "05:30", "end": "14:00"}] if roll < 0.8 else [{"start": "05:00", "end": "21:00"}])
            zones = ["dry", "chilled", "frozen"] if rng.random() < 0.6 else ["dry", "chilled"] if rng.random() < 0.6 \
                else ["dry"]
            sid = str(uuid.uuid4())
            n += 1
            narrow = rng.random() < 0.2  # narrow street: CDE trucks only
            stores.append((sid, dc_id, zones, narrow))
            site_rows.append((sid, f"ST-{n:05d}", f"Minimarket {n}", "store", "Jawa Barat", lat, lng, "{}",
                              json.dumps(windows), 0, json.dumps(zones), "cde" if narrow else None))
    con.executemany("INSERT INTO sites (id, code, name, kind, region, lat, lng, opening_hours, receiving_windows, "
                    "dock_count, temperature_zones, max_vehicle_type, address, timezone, pickers, avg_pick_minutes, "
                    "is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', "
                    f"'Asia/Jakarta', 0, 4.0, 1, '{now}', '{now}')", site_rows)
    # SKUs
    skus = []
    for i in range(a.skus):
        r = (i + 0.5) / a.skus
        zone = "dry" if r < ZONE_MIX[0][1] else "chilled" if r < ZONE_MIX[0][1] + ZONE_MIX[1][1] else "frozen"
        # each synthetic SKU stands for a product family, so a store's daily order is ~1-3 m3 (trucks fill by
        # volume and run several trips, as in minimarket replenishment) rather than a few litres
        skus.append((str(uuid.uuid4()), f"SKU-{i + 1:04d}", f"Produk {i + 1}", f"cat{i % 8}", zone,
                     round(float(rng.uniform(1.0, 4.0)), 3), round(float(rng.uniform(0.003, 0.01)), 5),
                     int(rng.choice([6, 12, 24])), 15_000, 12_000))
    con.executemany("INSERT INTO skus (id, code, name, category, temp_zone, unit_weight_kg, unit_volume_m3, case_pack, "
                    "price, unit_cost, is_active, substitutes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '[]')", skus)
    # assignment, delivery days
    assign, sched = [], []
    for j, (sid, dc_id, zones, _) in enumerate(stores):
        for z in zones:
            assign.append((str(uuid.uuid4()), sid, z, dc_id, today.isoformat()))
        days = list(WEEK) if a.frequency >= 7 else (["mon", "wed", "fri"] if j % 2 else ["tue", "thu", "sat"])
        sched.append((sid, json.dumps(days), len(days)))
    con.executemany("INSERT INTO store_assignments (id, store_id, temp_zone, dc_id, locked, effective_from) "
                    "VALUES (?, ?, ?, ?, 0, ?)", assign)
    con.executemany("INSERT INTO delivery_schedules (store_id, weekdays, frequency, locked) VALUES (?, ?, ?, 0)", sched)
    # fleet: multi-temperature CDDs plus CDEs for narrow streets, sized from the stores each DC serves per day.
    # Weight binds first (a store delivery is ~0.8 t here): a 5 t CDD covers ~10 stores a day over two trips
    # inside the receiving windows, a 2.5 t CDE ~5.
    share = 1.0 if a.frequency >= 7 else 0.5
    vehicles = []
    for k, (dc_id, _, _) in enumerate(dcs):
        narrow = sum(1 for st in stores if st[1] == dc_id and st[3]) * share
        wide = sum(1 for st in stores if st[1] == dc_id and not st[3]) * share
        n_cde = math.ceil(narrow / 5) + 1
        trucks = a.trucks_per_dc or n_cde + math.ceil(wide / 10) + 1
        for t in range(trucks):
            cde = t < (n_cde if not a.trucks_per_dc else max(1, round(trucks * 0.25)))
            comp = ([{"zone": "dry", "capacity_kg": 1400, "capacity_m3": 7}, {"zone": "chilled", "capacity_kg": 700,
                     "capacity_m3": 3}, {"zone": "frozen", "capacity_kg": 400, "capacity_m3": 2}] if cde else
                    [{"zone": "dry", "capacity_kg": 3000, "capacity_m3": 10}, {"zone": "chilled", "capacity_kg": 1200,
                     "capacity_m3": 6}, {"zone": "frozen", "capacity_kg": 800, "capacity_m3": 4}])
            vehicles.append((str(uuid.uuid4()), depot_id, f"B {k:02d}{t:03d} BN", "cde" if cde else "cdd",
                             2500 if cde else 5000, 12 if cde else 20, 800 if cde else 1500, 5000 if cde else 6500,
                             58000 if cde else 75000, json.dumps(comp), dc_id))
    con.executemany("INSERT INTO vehicles (id, depot_id, plate_number, type, capacity_kg, capacity_m3, "
                    "capacity_parcels, cost_per_km, cost_per_hour, fixed_cost, toll_allowed, compartments, status, "
                    "home_site_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, 'active', ?, "
                    f"'{now}', '{now}')", vehicles)
    con.commit()
    log(t0, f"sites: {a.dcs} DCs, {len(stores)} stores; {len(skus)} SKUs; {len(vehicles)} trucks")
    # sales history (112 days) and inventory
    days = 112
    dates = [(today - timedelta(days=k)).isoformat() for k in range(days, 0, -1)]
    dow = np.array([(today - timedelta(days=k)).weekday() for k in range(days, 0, -1)])
    dom = np.array([(today - timedelta(days=k)).day for k in range(days, 0, -1)])
    mult = np.where(dow >= 5, 1.2, np.where(dow == 4, 1.1, 1.0)) * np.where((dom >= 25) | (dom <= 2), 1.12, 1.0)
    sku_zone = [s[4] for s in skus]
    sku_pack = [s[7] for s in skus]
    rows, inv = 0, []
    sql = "INSERT INTO sales_history (id, site_id, sku_id, date, qty, promo, stockout) VALUES (?, ?, ?, ?, ?, 0, ?)"
    batch: list[tuple] = []
    for j, (sid, _, zones, _) in enumerate(stores):
        carried = [i for i in range(len(skus)) if sku_zone[i] in zones]
        base = rng.lognormal(1.6, 0.6, len(carried))
        qty = rng.poisson(base[:, None] * mult[None, :]).astype(float)
        stock = rng.random(qty.shape) < 0.02
        qty[stock] = np.floor(qty[stock] * 0.4)
        for c, i in enumerate(carried):
            sku_id = skus[i][0]
            q, so = qty[c], stock[c]
            batch.extend((f"{rows + d:x}", sid, sku_id, dates[d], float(q[d]), int(so[d])) for d in range(days))
            rows += days
            shelf = math.ceil(base[c] * 8 / sku_pack[i]) * sku_pack[i]
            inv.append((str(uuid.uuid4()), sid, sku_id, float(round(base[c] * rng.uniform(0.3, 4.0))), 0.0, 0.0,
                        float(shelf), now, now, "wms"))
        if len(batch) >= 400_000:
            con.executemany(sql, batch)
            batch.clear()
        if (j + 1) % 1000 == 0:
            log(t0, f"sales history: {j + 1}/{len(stores)} stores ({rows / 1e6:.1f} M rows)")
    if batch:
        con.executemany(sql, batch)
    for dc_id, _, _ in dcs:
        for s in skus:
            inv.append((str(uuid.uuid4()), dc_id, s[0], float(s[7] * 20_000), 0.0, 0.0, None, now, now, "erp"))
    con.executemany("INSERT INTO inventory_levels (id, site_id, sku_id, on_hand, in_transit, reserved, shelf_capacity, "
                    "snapshot_at, updated_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", inv)
    con.commit()
    con.close()
    log(t0, f"sales history: {rows / 1e6:.1f} M rows; inventory: {len(inv)} rows; db {path.stat().st_size / 1e9:.2f} GB")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stores", type=int, default=5000)
    ap.add_argument("--dcs", type=int, default=10)
    ap.add_argument("--skus", type=int, default=30)
    ap.add_argument("--frequency", type=int, default=7, choices=(3, 7), help="deliveries per store per week")
    ap.add_argument("--time-limit", type=int, default=90,
                    help="solver budget per sector of a DC, shared by its trip waves (seconds)")
    ap.add_argument("--processes", type=int, default=6, help="parallel solver processes")
    ap.add_argument("--trucks-per-dc", type=int, default=0, help="0 = sized from the stores served per day")
    ap.add_argument("--db", default=str(Path(tempfile.gettempdir()) / "lg_bench_network.db"))
    ap.add_argument("--reuse", action="store_true", help="reuse an existing benchmark database")
    ap.add_argument("--keep", action="store_true", help="keep the benchmark database afterwards")
    ap.add_argument("--verbose", action="store_true", help="log every routing wave")
    a = ap.parse_args()
    if a.verbose:
        import logging
        logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
    path = Path(a.db)
    os.environ.update({"DATABASE_URL": f"sqlite:///{path.as_posix()}", "SOLVER_PROCESSES": str(a.processes),
                       "SCHEDULER_ENABLED": "false", "ROUTING_PROVIDER": os.environ.get("ROUTING_PROVIDER", "auto")})
    t0 = time.perf_counter()
    if not (a.reuse and path.exists()):
        for suffix in ("", "-wal", "-shm"):
            Path(str(path) + suffix).unlink(missing_ok=True)
        build(path, a, t0)
    from sqlalchemy import select

    from app.core.db import session_scope
    from app.core.timeutil import today_local
    from app.models import ReplenishmentPlan, Site
    from app.services.network.replenishment import run_plan
    from app.services.planning import runner
    today = today_local("Asia/Jakarta")
    # nightly plan for tomorrow; with 3 deliveries a week, the next Wednesday (half the stores)
    delivery = today + timedelta(days=1) if a.frequency >= 7 else         next(today + timedelta(days=k) for k in range(1, 8) if (today + timedelta(days=k)).weekday() == 2)
    with session_scope() as db:
        stores = db.scalar(select(Site.id).where(Site.kind == "store").limit(1))
        assert stores, "empty benchmark database"
        plan = ReplenishmentPlan(kind="store_replenishment", plan_date=today, delivery_date=delivery, status="queued",
                                 params={"time_limit_s": a.time_limit, "include_routing": True})
        db.add(plan)
        db.flush()
        plan_id = plan.id
    runner.warm_up()
    stages: list[tuple[float, str]] = []
    start = time.perf_counter()

    def progress(p: float, msg: str | None = None) -> None:
        stages.append((time.perf_counter() - start, msg or ""))
        log(t0, f"plan {p:4.0%} {msg or ''}")

    result = run_plan(plan_id, progress)
    total = time.perf_counter() - start
    runner.shutdown()
    m = result["metrics"]
    routing_at = next((t for t, msg in stages if msg == "routing"), total)
    print("\n=== replenishment benchmark ===")
    print(f"network: {a.dcs} DCs, {a.stores} stores, {a.skus} SKUs, deliveries {a.frequency}x/week, "
          f"solver {a.time_limit}s per sector on {a.processes} processes")
    print(f"forecast + quantities + lines: {routing_at:.1f}s | truck routing + docks: {total - routing_at:.1f}s | "
          f"total: {total:.1f}s ({total / 60:.1f} min; NFR <= 30 min: {'PASS' if total <= 1800 else 'FAIL'})")
    print(f"destinations {m['destinations']}, lines {m['lines']}, cases {m['cases']}, trips {m['trips']}, "
          f"trucks used {m['vehicles_used']}, avg fill {m['avg_fill_rate']}, cost/case {m['cost_per_case']}, "
          f"late stops {m['late_stops']}, unserved destinations {m['unserved_destinations']}")
    with session_scope() as db:
        unserved = db.get(ReplenishmentPlan, plan_id).unserved or []
    if unserved:
        reasons: dict[str, int] = {}
        for u in unserved:
            reasons[u["reason"]] = reasons.get(u["reason"], 0) + 1
        print("unserved by reason:", reasons)
    if not a.keep:
        from app.core.db import engine
        engine.dispose()
        for suffix in ("", "-wal", "-shm"):
            Path(str(path) + suffix).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
