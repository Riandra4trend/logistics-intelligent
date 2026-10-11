"""Network-module demo data (Bandung): minimarket replenishment + quick-commerce dark stores, with a supplier
catalog, PIC contacts and sales history that carries Indonesian seasonality (weekends, paydays, Ramadan, Lebaran,
Idul Adha, Imlek, Nataru) so the procurement module has something to learn from."""
from __future__ import annotations

import logging
import math
import random
from datetime import timedelta

import numpy as np
from sqlalchemy import insert, select, text
from sqlalchemy.orm import Session

from app.core.timeutil import combine_local, today_local, utcnow
from app.models import (
    DeliverySchedule,
    Driver,
    InventoryLevel,
    QcOrder,
    RiderState,
    SalesHistory,
    ServiceAreaCell,
    Site,
    Sku,
    StoreAssignment,
    SupplierSku,
    Vehicle,
)
from app.services import geo
from app.services.network.calendar_id import Calendar, is_payday

log = logging.getLogger("app.network.seed")
rng = random.Random(4242)
TZ = "Asia/Jakarta"
CITY = (-6.9175, 107.6191)

SKUS = [
    # code, name, category, zone, kg, m3, case_pack, price, cost, substitutes
    ("AQ-600", "Air Mineral 600ml", "minuman", "dry", 0.62, 0.0007, 24, 3500, 2400, ["LM-600"]),
    ("LM-600", "Air Mineral Le 600ml", "minuman", "dry", 0.62, 0.0007, 24, 3200, 2200, ["AQ-600"]),
    ("TEH-350", "Teh Botol 350ml", "minuman", "dry", 0.38, 0.0005, 24, 5000, 3600, ["TEH-500"]),
    ("TEH-500", "Teh Kotak 500ml", "minuman", "dry", 0.52, 0.0006, 24, 6000, 4200, ["TEH-350"]),
    ("KOP-SCH", "Kopi Sachet 20g", "minuman", "dry", 0.02, 0.00004, 120, 1500, 1000, []),
    ("MIE-GRG", "Mie Instan Goreng", "makanan", "dry", 0.09, 0.0004, 40, 3200, 2500, ["MIE-SOTO"]),
    ("MIE-SOTO", "Mie Instan Soto", "makanan", "dry", 0.08, 0.0004, 40, 3100, 2400, ["MIE-GRG"]),
    ("BRS-5", "Beras Premium 5kg", "sembako", "dry", 5.0, 0.007, 4, 75000, 66000, ["BRS-5M"]),
    ("BRS-5M", "Beras Medium 5kg", "sembako", "dry", 5.0, 0.007, 4, 64000, 57000, ["BRS-5"]),
    ("MNY-2L", "Minyak Goreng 2L", "sembako", "dry", 1.9, 0.0025, 6, 36000, 31000, ["MNY-1L"]),
    ("MNY-1L", "Minyak Goreng 1L", "sembako", "dry", 0.95, 0.0013, 12, 19000, 16000, ["MNY-2L"]),
    ("GUL-1", "Gula Pasir 1kg", "sembako", "dry", 1.0, 0.0012, 20, 17500, 15000, []),
    ("SNK-KEN", "Keripik Kentang 68g", "snack", "dry", 0.07, 0.0015, 30, 11000, 8000, ["SNK-SIN"]),
    ("SNK-SIN", "Keripik Singkong 70g", "snack", "dry", 0.07, 0.0015, 30, 9000, 6500, ["SNK-KEN"]),
    ("BIS-CHO", "Biskuit Coklat 120g", "snack", "dry", 0.13, 0.0006, 24, 9500, 7000, []),
    ("DET-800", "Deterjen 800g", "rumah_tangga", "dry", 0.8, 0.0015, 12, 22000, 17500, ["DET-1K"]),
    ("DET-1K", "Deterjen Cair 1L", "rumah_tangga", "dry", 1.05, 0.0013, 12, 25000, 20000, ["DET-800"]),
    ("SBN-4", "Sabun Mandi 4pcs", "perawatan", "dry", 0.36, 0.0005, 24, 15000, 11500, []),
    ("SHP-170", "Sampo 170ml", "perawatan", "dry", 0.19, 0.0003, 24, 21000, 16000, []),
    ("PSG-190", "Pasta Gigi 190g", "perawatan", "dry", 0.21, 0.0003, 36, 14000, 10500, []),
    ("SUS-1L", "Susu UHT 1L", "susu", "chilled", 1.05, 0.0011, 12, 19500, 15500, ["SUS-250"]),
    ("SUS-250", "Susu UHT 250ml", "susu", "chilled", 0.26, 0.0003, 24, 6500, 5000, ["SUS-1L"]),
    ("YOG-100", "Yoghurt 100g", "susu", "chilled", 0.11, 0.00015, 24, 8500, 6500, []),
    ("TLR-10", "Telur 10 butir", "segar", "chilled", 0.65, 0.0018, 15, 28000, 24000, []),
    ("ROT-TW", "Roti Tawar", "roti", "chilled", 0.4, 0.0015, 10, 16000, 12500, []),
    ("NUG-500", "Nugget Ayam 500g", "beku", "frozen", 0.52, 0.0012, 12, 45000, 37000, ["SOS-500"]),
    ("SOS-500", "Sosis Sapi 500g", "beku", "frozen", 0.51, 0.001, 12, 42000, 34000, ["NUG-500"]),
    ("ESK-1L", "Es Krim 1L", "beku", "frozen", 0.6, 0.0016, 6, 39000, 30000, ["ESK-CUP"]),
    ("ESK-CUP", "Es Krim Cup", "beku", "frozen", 0.1, 0.0002, 24, 9000, 6500, ["ESK-1L"]),
    ("DMP-FRZ", "Dimsum Beku 300g", "beku", "frozen", 0.32, 0.0008, 12, 33000, 26000, []),
]


# perishables (shelf life caps order quantities) and regulated-price items (never auto-approved)
SHELF_LIFE = {"ROT-TW": 4, "TLR-10": 14, "YOG-100": 21, "SUS-1L": 60, "SUS-250": 60, "NUG-500": 180,
              "SOS-500": 180, "ESK-1L": 270, "ESK-CUP": 270, "DMP-FRZ": 180}
ALLOCATION_CONTROLLED = {"MNY-1L", "BRS-5M"}
# supplier: (code, name, location, zones, categories, lead days, lead sd, order weekdays)
SUPPLIERS = [
    ("SUP-01", "Pemasok Minuman Cikarang", (-6.2615, 107.1527), ["dry"], {"minuman"}, 2.0, 0.5, ["mon", "thu"]),
    ("SUP-02", "Pemasok Sembako & Makanan Karawang", (-6.3227, 107.3376), ["dry"],
     {"makanan", "sembako", "snack", "rumah_tangga", "perawatan"}, 3.0, 1.0, ["tue", "fri"]),
    ("SUP-03", "Pemasok Susu & Beku Bekasi", (-6.2383, 106.9756), ["chilled", "frozen"],
     {"susu", "segar", "roti", "beku"}, 1.5, 0.5, ["mon", "wed", "fri"]),
]
SHORT_AT_DC = {"MIE-GRG", "GUL-1", "AQ-600"}   # DC-BDG low on these: re-sourcing from DC-CMH (UC-04)


def _contact(name: str, role: str, n: int, slug: str) -> dict:
    return {"name": name, "role": role, "phone": f"+62812{n:08d}", "email": f"{role}.{slug}@demo.local"}


def _pt(spread_km: float, center=CITY) -> tuple[float, float]:
    r = spread_km * math.sqrt(rng.random()) / 111.0
    a = rng.uniform(0, 2 * math.pi)
    return center[0] + r * math.sin(a), center[1] + r * math.cos(a) * 1.15


def seed_network(db: Session, history_days: int = 120, warm_up: bool = False) -> None:
    """`history_days` of daily sales (the demo CLI uses ~2 years so every yearly event is seen twice); `warm_up`
    learns seasonality weights, runs the stock-out monitor and suggests purchase orders so the demo screens are
    filled at once."""
    if db.scalar(select(Site.id).where(Site.code == "DC-BDG")):
        return
    hours = {d: [{"open": "03:00", "close": "23:00"}] for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}
    dc = Site(code="DC-BDG", name="DC Bandung Gedebage", kind="dc", region="Jawa Barat", address="Gedebage, Bandung",
              lat=-6.9505, lng=107.7006, opening_hours=hours, dock_count=6, storage_capacity_m3=12000,
              temperature_zones=["dry", "chilled", "frozen"], throughput_cases_per_day=9000, fixed_cost_per_day=18_000_000)
    cw = Site(code="CW-BDG", name="Gudang Pusat Quick Commerce", kind="central_warehouse", region="Jawa Barat",
              address="Jl. Soekarno-Hatta, Bandung", lat=-6.9372, lng=107.5823, opening_hours=hours, dock_count=3,
              storage_capacity_m3=3000, temperature_zones=["dry", "chilled", "frozen"], fixed_cost_per_day=6_000_000)
    dc2 = Site(code="DC-CMH", name="DC Cimahi (kering)", kind="dc", region="Jawa Barat", address="Cimahi",
               lat=-6.8840, lng=107.5413, opening_hours=hours, dock_count=3, storage_capacity_m3=5000,
               temperature_zones=["dry"], throughput_cases_per_day=1200, fixed_cost_per_day=8_000_000)
    dc.contacts = [_contact("Andi Saputra", "pic", 1, "dc-bdg"), _contact("Budi Hartono", "manager", 2, "dc-bdg")]
    dc2.contacts = [_contact("Cecep Hidayat", "pic", 3, "dc-cmh"), _contact("Dewi Lestari", "manager", 4, "dc-cmh")]
    cw.contacts = [_contact("Eka Pratama", "pic", 5, "cw-bdg"), _contact("Fajar Nugraha", "manager", 6, "cw-bdg")]
    suppliers = []
    for k, (code, name, loc, zones, _cats, _lt, _sd, _days) in enumerate(SUPPLIERS):
        suppliers.append(Site(code=code, name=name, kind="supplier", region="Jawa Barat", address=name, lat=loc[0],
                              lng=loc[1], temperature_zones=zones,
                              contacts=[_contact(f"Sales {code}", "pic", 10 + k, code.lower())]))
    db.add_all([dc, dc2, cw, *suppliers])
    darks = []
    for code, name, loc in (("DS-DGO", "Dark Store Dago", (-6.8871, 107.6141)),
                            ("DS-BBT", "Dark Store Buahbatu", (-6.9462, 107.6402)),
                            ("DS-ATP", "Dark Store Antapani", (-6.9131, 107.6606)),
                            ("DS-SKJ", "Dark Store Sukajadi", (-6.8893, 107.5902))):
        s = Site(code=code, name=name, kind="dark_store", region="Bandung", address=name, lat=loc[0], lng=loc[1],
                 opening_hours={d: [{"open": "06:00", "close": "23:59"}] for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")},
                 dock_count=1, storage_capacity_m3=120, temperature_zones=["dry", "chilled", "frozen"], pickers=3,
                 avg_pick_minutes=4.0, promise_minutes=20, fixed_cost_per_day=1_500_000)
        darks.append(s)
    db.add_all(darks)
    stores = []
    for i in range(40):
        lat, lng = _pt(13)
        narrow = rng.random() < 0.3
        split = rng.random() < 0.35
        windows = [{"start": "06:00", "end": "10:00"}, {"start": "13:00", "end": "16:00"}] if split \
            else [{"start": "05:30", "end": "14:00"}]
        stores.append(Site(code=f"ST-{i + 1:03d}", name=f"Minimarket {geo.area_name(lat, lng)} {i + 1}", kind="store",
                           region="Bandung", address=f"Bandung {geo.area_name(lat, lng)}", lat=lat, lng=lng,
                           receiving_windows=windows, temperature_zones=["dry", "chilled", "frozen"] if rng.random() < 0.7 else ["dry", "chilled"],
                           max_vehicle_type="cde" if narrow else None, storage_capacity_m3=40,
                           contacts=[_contact(f"Kepala Toko ST-{i + 1:03d}", "pic", 100 + i, f"st-{i + 1:03d}")]))
    db.add_all(stores)
    db.flush()
    sku_rows = []
    for code, name, cat, zone, kg, m3, pack, price, cost, subs in SKUS:
        sku_rows.append(Sku(code=code, name=name, category=cat, temp_zone=zone, unit_weight_kg=kg, unit_volume_m3=m3,
                            case_pack=pack, price=price, unit_cost=cost, substitutes=subs,
                            shelf_life_days=SHELF_LIFE.get(code), allocation_controlled=code in ALLOCATION_CONTROLLED))
    db.add_all(sku_rows)
    db.flush()
    for sup_site, (_code, _name, _loc, zones, cats, lead, sd, days) in zip(suppliers, SUPPLIERS):
        for sku in sku_rows:
            if sku.category in cats and sku.temp_zone in zones:
                db.add(SupplierSku(supplier_id=sup_site.id, sku_id=sku.id, lead_time_days=lead, lead_time_sd=sd,
                                   moq=sku.case_pack * 10, pack=sku.case_pack, price=int(sku.unit_cost * 0.97),
                                   order_weekdays=days))
    # fleet: DC reefer CDDs + dry CDEs; central warehouse vans + small reefer
    for k in range(2):
        db.add(Vehicle(depot_id=_depot_id(db), plate_number=f"D {9500 + k} RF", type="cdd", capacity_kg=5000,
                       capacity_m3=20, capacity_parcels=1500, cost_per_km=6500, cost_per_hour=75000, toll_allowed=True,
                       home_site_id=dc.id, compartments=[{"zone": "dry", "capacity_kg": 3000, "capacity_m3": 10},
                                                         {"zone": "chilled", "capacity_kg": 1200, "capacity_m3": 6},
                                                         {"zone": "frozen", "capacity_kg": 800, "capacity_m3": 4}]))
    for k in range(3):
        db.add(Vehicle(depot_id=_depot_id(db), plate_number=f"D {9600 + k} DC", type="cde", capacity_kg=2500,
                       capacity_m3=12, capacity_parcels=800, cost_per_km=4800, cost_per_hour=55000, toll_allowed=True,
                       home_site_id=dc.id, compartments=[{"zone": "dry", "capacity_kg": 2500, "capacity_m3": 12}]))
    db.add(Vehicle(depot_id=_depot_id(db), plate_number="D 9650 RC", type="cde", capacity_kg=2200, capacity_m3=10,
                   capacity_parcels=700, cost_per_km=5000, cost_per_hour=58000, toll_allowed=True, home_site_id=dc.id,
                   compartments=[{"zone": "dry", "capacity_kg": 1200, "capacity_m3": 5},
                                 {"zone": "chilled", "capacity_kg": 600, "capacity_m3": 3},
                                 {"zone": "frozen", "capacity_kg": 400, "capacity_m3": 2}]))
    for k in range(2):
        db.add(Vehicle(depot_id=_depot_id(db), plate_number=f"D {9660 + k} CM", type="cde", capacity_kg=2500,
                       capacity_m3=12, capacity_parcels=800, cost_per_km=4800, cost_per_hour=55000, toll_allowed=True,
                       home_site_id=dc2.id, compartments=[{"zone": "dry", "capacity_kg": 2500, "capacity_m3": 12}]))
    for k in range(2):
        db.add(Vehicle(depot_id=_depot_id(db), plate_number=f"D {9700 + k} CW", type="van", capacity_kg=700,
                       capacity_m3=4, capacity_parcels=200, cost_per_km=3200, cost_per_hour=35000, toll_allowed=True,
                       home_site_id=cw.id, compartments=[{"zone": "dry", "capacity_kg": 500, "capacity_m3": 2.8},
                                                         {"zone": "chilled", "capacity_kg": 200, "capacity_m3": 1.2}]))
    db.add(Vehicle(depot_id=_depot_id(db), plate_number="D 9710 CF", type="cde", capacity_kg=2000, capacity_m3=10,
                   capacity_parcels=600, cost_per_km=4800, cost_per_hour=55000, toll_allowed=True, home_site_id=cw.id,
                   compartments=[{"zone": "dry", "capacity_kg": 1000, "capacity_m3": 5},
                                 {"zone": "chilled", "capacity_kg": 500, "capacity_m3": 3},
                                 {"zone": "frozen", "capacity_kg": 500, "capacity_m3": 2}]))
    # riders for dark stores
    names = ["Rizal", "Wawan", "Ikbal", "Dodi", "Rafi", "Gilang", "Hilman", "Taufik", "Yayan", "Ridwan"]
    for k, n in enumerate(names):
        ds = darks[k % len(darks)]
        d = Driver(depot_id=_depot_id(db), name=f"{n} (rider)", phone=f"+62813{rng.randint(10_000_000, 99_999_999)}",
                   employee_code=f"RDR-{k + 1:03d}", skills=["cod"], eligible_vehicle_types=["motorbike"],
                   home_site_id=ds.id, max_working_hours=9)
        db.add(d)
        db.flush()
        if k < 8:
            db.add(RiderState(driver_id=d.id, site_id=ds.id, status="idle", lat=ds.lat, lng=ds.lng,
                              online_since=utcnow() - timedelta(hours=2), available_at=utcnow() - timedelta(minutes=k)))
    # store → DC assignment + delivery days
    for s in stores:
        for z in s.temperature_zones:
            db.add(StoreAssignment(store_id=s.id, temp_zone=z, dc_id=dc.id, effective_from=today_local(TZ)))
        db.add(DeliverySchedule(store_id=s.id, weekdays=["mon", "wed", "fri"] if rng.random() < 0.5 else ["tue", "thu", "sat"],
                                frequency=3))
    db.flush()
    _sales_and_stock(db, stores, darks, dc, cw, sku_rows, dc2, max(30, history_days))
    _service_areas(db, darks)
    _qc_history(db, darks, sku_rows)
    db.commit()
    log.info("network seed: %d stores, %d dark stores, %d SKUs, %d days of sales", len(stores), len(darks),
             len(sku_rows), history_days)
    if warm_up:
        from app.services.network.procurement import suggest_purchase_orders
        from app.services.network.seasonality import learn_weights
        from app.services.network.stockout_risk import run_monitor
        log.info("seasonality weights: %s", learn_weights(db))
        log.info("stock-out monitor: %s", run_monitor(db))
        log.info("purchase orders suggested: %d", len(suggest_purchase_orders(db, force=True)))


def _true_effect(ev: str, k: int, cat: str, dark: bool) -> float:
    """Event effects baked into the demo history (what the seasonality job should learn back)."""
    big = cat in ("sembako", "minuman", "snack", "makanan")
    w = 1.0
    if ev == "lebaran":
        if -14 <= k <= -8:
            w = 1.15
        elif -7 <= k <= -4:
            w = 1.35 if big else 1.15
        elif -3 <= k <= -1:
            w = 1.6 if big else 1.25
        elif k in (0, 1):
            w = 0.5 if k == 0 else 0.45
        elif k == 2:
            w = 0.65
        elif 3 <= k <= 5:
            w = 0.8
        elif 6 <= k <= 7:
            w = 0.92
    elif ev == "nataru":
        festive = cat in ("snack", "minuman", "susu", "beku", "roti")
        w = {-1: 1.35, 0: 0.9, 6: 1.5 if festive else 1.2, 7: 0.85}.get(k, 1.25 if festive and k < -1 else
                                                                       1.1 if k < -1 else 1.12)
    elif ev == "idul_adha":
        w = 1.2 if (-3 <= k <= -1 and cat in ("sembako", "makanan")) else 0.9 if k == 0 else 1.0
    elif ev == "imlek":
        w = 1.1 if (-3 <= k <= -1 and cat in ("snack", "minuman")) else 1.0
    elif ev == "ramadan":
        w = 1.08 if cat in ("minuman", "makanan") else 1.0
    elif ev == "public_holiday":
        w = 0.95
    if dark:   # quick commerce: smaller swings (online baskets, no mudik closures)
        w = 1 + (w - 1) * 0.5
    return w


def _depot_id(db: Session) -> str:
    from app.models import Depot
    return db.scalar(select(Depot.id).order_by(Depot.code))


def _sales_and_stock(db: Session, stores, darks, dc, cw, skus, dc2=None, days: int = 120) -> None:
    today = today_local(TZ)
    nprng = np.random.default_rng(99)
    cal = Calendar(None, today - timedelta(days=days), today)
    dates = [today - timedelta(days=k) for k in range(days, 0, -1)]
    wd = np.array([d.weekday() for d in dates])
    payday = np.where([is_payday(d) for d in dates], 1.12, 1.0)
    december = np.where([d.month == 12 for d in dates], 1.05, 1.0)
    weekly = {False: np.where(wd >= 5, 1.2, np.where(wd >= 4, 1.1, 1.0)), True: np.where(wd >= 4, 1.1, 1.0)}
    day_events = [cal.events(d) for d in dates]
    event_mult: dict[tuple[str, bool], np.ndarray] = {}
    rows = []
    inv_rows = []
    now = utcnow()
    for site in stores + darks:
        dark = site.kind == "dark_store"
        for sku in skus:
            if sku.temp_zone not in site.temperature_zones:
                continue
            base = float(nprng.lognormal(1.6 if not dark else 2.0, 0.6))
            promo_start = rng.randint(0, days - 10) if rng.random() < 0.15 else None
            key = (sku.category, dark)
            if key not in event_mult:
                event_mult[key] = np.array([math.prod(_true_effect(ev, off, sku.category, dark) for ev, off in evs)
                                            for evs in day_events])
            mult = weekly[dark] * payday * event_mult[key] * (1.0 if dark else december)
            promo = np.zeros(days, dtype=bool)
            if promo_start is not None:
                promo[promo_start:promo_start + 7] = True
            qty = nprng.poisson(base * mult * np.where(promo, 1.4, 1.0)).astype(float)
            stockout = nprng.random(days) < 0.02
            qty = np.where(stockout, np.floor(qty * 0.4), qty)
            rows.extend({"site_id": site.id, "sku_id": sku.id, "date": d, "qty": float(q), "promo": bool(pr),
                         "stockout": bool(so)} for d, q, pr, so in zip(dates, qty, promo, stockout))
            shelf = math.ceil(base * (3 if dark else 8) / sku.case_pack) * sku.case_pack
            roll = rng.random()
            if dark:   # dark stores are restocked daily: up to a few days of stock
                on_hand = 0 if roll < 0.05 else round(base * rng.uniform(0.3, 4.0))
            elif roll < 0.04:
                on_hand = 0                                         # out of stock (OSA, transfers)
            elif roll < 0.12:
                on_hand = round(base * rng.uniform(0.2, 0.9))       # running low before the next delivery
            else:
                on_hand = round(base * rng.uniform(1.5, 5.0))       # normal replenishment cycle
            if roll >= 0.94:
                on_hand = round(base * (rng.uniform(5, 9) if dark else rng.uniform(16, 25)))  # overstock
                shelf = max(shelf, on_hand)
            inv_rows.append({"site_id": site.id, "sku_id": sku.id, "on_hand": float(on_hand), "in_transit": 0.0,
                             "reserved": 0.0, "shelf_capacity": float(shelf),
                             "snapshot_at": now - (timedelta(minutes=2) if dark else timedelta(hours=7)),
                             "updated_at": now, "source": "wms"})
    for src in tuple(x for x in (dc, dc2, cw) if x is not None):
        for sku in skus:
            cases = rng.randint(150, 400) if src is dc else rng.randint(20, 60)
            if src is dc and sku.code in SHORT_AT_DC:
                cases = rng.randint(8, 16)
            inv_rows.append({"site_id": src.id, "sku_id": sku.id,
                             "on_hand": float(sku.case_pack * cases)
                             if sku.temp_zone in (src.temperature_zones or ["dry"]) else 0.0,
                             "in_transit": float(sku.case_pack * rng.randint(0, 20)), "reserved": 0.0, "shelf_capacity": None,
                             "snapshot_at": now - timedelta(hours=6), "updated_at": now, "source": "erp"})
    if db.get_bind().dialect.name == "sqlite":
        db.execute(text("PRAGMA cache_size = -262144"))   # 256 MB page cache: bulk insert into four B-trees
    for start in range(0, len(rows), 20_000):
        db.execute(insert(SalesHistory), rows[start:start + 20_000])
    import uuid
    stamp = utcnow()   # snapshot ages relative to the end of the (long) history insert
    for r in inv_rows:
        r["id"] = str(uuid.uuid4())
        r["snapshot_at"] = stamp - (now - r["snapshot_at"])
        r["updated_at"] = stamp
    db.execute(insert(InventoryLevel), inv_rows)


def _service_areas(db: Session, darks) -> None:
    cells: dict[str, list] = {}
    for s in darks:
        for c in geo.disk(geo.cell(s.lat, s.lng, 8), 6):
            lat, lng = geo.cell_center(c)
            cells.setdefault(c, []).append((geo.haversine_m(lat, lng, s.lat, s.lng), s.id))
    for c, opts in cells.items():
        opts.sort()
        if opts[0][0] > 5500:
            continue
        backup = opts[1][1] if len(opts) > 1 and opts[1][0] < 7000 else None
        db.add(ServiceAreaCell(h3=c, site_kind="dark_store", primary_site_id=opts[0][1], backup_site_id=backup,
                               demand_weight=round(rng.uniform(0.5, 3.0), 2)))


def _qc_history(db: Session, darks, skus) -> None:
    import uuid
    now = utcnow()
    today = today_local(TZ)
    rows = []
    for k in range(14, 0, -1):
        d = today - timedelta(days=k)
        for _ in range(rng.randint(90, 140)):
            ds = rng.choice(darks)
            lat, lng = _pt(3.5, (ds.lat, ds.lng))
            hour = rng.choice([8, 9, 11, 12, 13, 17, 18, 19, 20, 20, 21, 19, 12])
            created = combine_local(d, f"{hour:02d}:{rng.randint(0, 59):02d}", TZ)
            items = [{"sku_code": s.code, "qty": rng.randint(1, 3), "substituted_from": None}
                     for s in rng.sample(skus, rng.randint(1, 5))]
            rejected = rng.random() < 0.03
            lead = rng.gauss(17, 4)
            delivered = created + timedelta(minutes=max(8, lead))
            rows.append({"id": str(uuid.uuid4()), "external_ref": f"QC-{d:%y%m%d}-{uuid.uuid4().hex[:6]}",
                         "status": "rejected" if rejected else "delivered", "lat": lat, "lng": lng,
                         "area_h3": geo.cell(lat, lng, 8), "items": items, "dark_store_id": None if rejected else ds.id,
                         "promise_minutes": 20, "promised_at": created + timedelta(minutes=20),
                         "eta_at": created + timedelta(minutes=lead), "allocated_at": None if rejected else created,
                         "delivered_at": None if rejected else delivered,
                         "on_time": None if rejected else delivered <= created + timedelta(minutes=20),
                         "reject_reason": "out_of_stock" if rejected else None, "stockout_cancel": rejected,
                         "created_at": created, "reserved": False, "allocation": None})
    db.execute(insert(QcOrder), rows)
    _ = now
