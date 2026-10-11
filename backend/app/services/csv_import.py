"""CSV order import with dry run (LG-FR-04)."""
from __future__ import annotations

import csv
import io
import logging
import re

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.errors import AppError, bad_request
from app.core.timeutil import parse_datetime_local
from app.models import Depot
from app.schemas import OrderCreate

log = logging.getLogger("app.csv")
MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 5000
REQUIRED = ("external_ref", "service_type", "customer_name", "customer_phone", "address")
ALIASES = {
    "ref": "external_ref", "order_ref": "external_ref", "order_id": "external_ref", "no_order": "external_ref",
    "nomor_order": "external_ref", "layanan": "service_type", "service": "service_type", "jenis_layanan": "service_type",
    "nama": "customer_name", "nama_penerima": "customer_name", "customer": "customer_name", "penerima": "customer_name",
    "telepon": "customer_phone", "hp": "customer_phone", "no_hp": "customer_phone", "phone": "customer_phone",
    "alamat": "address", "drop_address": "address", "latitude": "lat", "longitude": "lng", "lon": "lng",
    "long": "lng", "tipe_alamat": "address_type", "jenis_alamat": "address_type", "mulai": "window_start",
    "selesai": "window_end", "berat": "weight_kg", "berat_kg": "weight_kg", "weight": "weight_kg",
    "volume": "volume_m3", "koli": "parcel_count", "jumlah_paket": "parcel_count", "parcels": "parcel_count",
    "cod": "cod_amount", "nilai_cod": "cod_amount", "catatan": "handling_notes", "notes": "handling_notes",
    "alamat_pickup": "pickup_address", "pickup_latitude": "pickup_lat", "pickup_longitude": "pickup_lng",
}
TEMPLATE = ("external_ref,service_type,customer_name,customer_phone,address,lat,lng,address_type,window_start,"
            "window_end,weight_kg,volume_m3,parcel_count,cod_amount,handling_notes,pickup_address,pickup_lat,pickup_lng\n"
            "INV-1001,normal,Siti Rahma,081234567890,\"Jl. Dago No. 10, Coblong, Bandung\",-6.8851,107.6136,house,,,"
            "1.5,0.01,1,0,Titip satpam jika tidak ada,,,\n"
            "INV-1002,express,PT Maju Jaya,022-7271234,\"Jl. Asia Afrika No. 8, Bandung\",-6.9218,107.6070,office,"
            "2026-10-05 13:00,2026-10-05 15:00,4,0.03,2,150000,Lantai 3,,,\n")


def _norm_header(h: str) -> str:
    key = re.sub(r"[^a-z0-9]+", "_", (h or "").strip().lower()).strip("_")
    return ALIASES.get(key, key)


def _num(raw: str, comma_decimal: bool, money: bool = False) -> float | None:
    """Parse '1,5' / '1.234,56' / '1,234.56' / 'Rp150.000' style numbers (Indonesian and English formats)."""
    s = (raw or "").strip().replace(" ", "").replace("Rp", "").replace("rp", "").replace("IDR", "")
    if not s:
        return None
    if "," in s and "." in s:
        # the right-most separator is the decimal one
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:
        head, _, tail = s.rpartition(",")
        thousands = len(tail) == 3 and s.count(",") >= 1 and (money or not comma_decimal)
        s = s.replace(",", "") if thousands else head.replace(",", "") + "." + tail
    elif "." in s:
        head, _, tail = s.rpartition(".")
        if s.count(".") > 1 or (money and len(tail) == 3):
            s = s.replace(".", "")
    return float(s)


def parse(content: bytes, depot: Depot) -> tuple[list[tuple[int, dict]], list[dict]]:
    if len(content) > MAX_BYTES:
        raise AppError(413, "payload_too_large")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = content.decode("latin-1")
    lines = text.splitlines()
    if not lines or not lines[0].strip():
        raise bad_request("empty file")
    header_line = lines[0]
    delim = ";" if header_line.count(";") > header_line.count(",") else ("\t" if "\t" in header_line else ",")
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    rows = list(reader)
    headers = [_norm_header(h) for h in rows[0]]
    errors: list[dict] = []
    missing = [c for c in REQUIRED if c not in headers]
    if missing:
        raise bad_request(f"missing required columns: {', '.join(missing)}", details={"missing": missing})
    data_rows = rows[1:]
    if len(data_rows) > MAX_ROWS:
        raise AppError(413, "payload_too_large", f"maximum {MAX_ROWS} rows per file")
    parsed: list[tuple[int, dict]] = []
    seen: dict[str, int] = {}
    comma_decimal = delim == ";"
    for i, raw in enumerate(data_rows, start=2):
        if not any((c or "").strip() for c in raw):
            continue
        rec = {headers[k]: (raw[k] if k < len(raw) else "").strip() for k in range(len(headers))}
        row_errors: list[dict] = []

        def err(col, msg):
            row_errors.append({"row": i, "column": col, "message": msg})

        body: dict = {"external_ref": rec.get("external_ref"), "service_type": (rec.get("service_type") or "").lower(),
                      "customer_name": rec.get("customer_name"), "customer_phone": rec.get("customer_phone"),
                      "source": "csv", "depot_id": depot.id}
        ref = rec.get("external_ref") or ""
        if ref in seen:
            err("external_ref", f"duplicate of row {seen[ref]}")
        elif ref:
            seen[ref] = i
        drop = {"address": rec.get("address") or ""}
        for col, key in (("lat", "lat"), ("lng", "lng")):
            if rec.get(col):
                try:
                    drop[key] = _num(rec[col], False)
                except ValueError:
                    err(col, "not a number")
        if rec.get("address_type"):
            drop["address_type"] = rec["address_type"].lower()
        body["dropoff"] = drop
        for col in ("weight_kg", "volume_m3", "parcel_count", "cod_amount"):
            if rec.get(col):
                try:
                    v = _num(rec[col], comma_decimal, money=col == "cod_amount")
                    body[col] = int(round(v)) if col in ("parcel_count", "cod_amount") else v
                except ValueError:
                    err(col, "not a number")
        for col in ("window_start", "window_end"):
            if rec.get(col):
                try:
                    body[col] = parse_datetime_local(rec[col], depot.timezone)
                except ValueError:
                    err(col, "invalid date/time (use YYYY-MM-DD HH:MM)")
        if rec.get("handling_notes"):
            body["handling_notes"] = rec["handling_notes"]
        if rec.get("pickup_address"):
            p = {"address": rec["pickup_address"]}
            for col, key in (("pickup_lat", "lat"), ("pickup_lng", "lng")):
                if rec.get(col):
                    try:
                        p[key] = _num(rec[col], False)
                    except ValueError:
                        err(col, "not a number")
            body["pickup"] = p
        try:
            OrderCreate.model_validate(body)
        except ValidationError as exc:
            for e in exc.errors():
                loc = [str(x) for x in e.get("loc", [])]
                col = {"dropoff": "address", "pickup": "pickup_address"}.get(loc[0], loc[0]) if loc else None
                if loc and loc[0] == "dropoff" and len(loc) > 1:
                    col = {"address": "address", "lat": "lat", "lng": "lng", "address_type": "address_type"}.get(loc[1], loc[1])
                err(col, e.get("msg", "invalid"))
        if row_errors:
            errors.extend(row_errors)
        else:
            parsed.append((i, body))
    return parsed, errors


def import_csv(db: Session, content: bytes, depot: Depot, dry_run: bool, actor: str) -> dict:
    from app.core.errors import AppError as _AppError
    from app.services.orders import create_order
    parsed, errors = parse(content, depot)
    total = len(parsed) + len({e["row"] for e in errors})
    result = {"total_rows": total, "valid_rows": len(parsed), "created": 0, "updated": 0, "duplicates": 0,
              "errors": errors, "preview": [OrderCreate.model_validate(b).model_dump(mode="json") for _, b in parsed[:20]],
              "dry_run": dry_run}
    if dry_run:
        return result
    urgent: list[str] = []
    for row, body in parsed:
        try:
            order, created, _ = create_order(db, OrderCreate.model_validate(body), actor, trigger_reopt=False)
            if created:
                result["created"] += 1
                urgent.append(order.id)
            else:
                result["duplicates"] += 1
        except _AppError as exc:
            db.rollback()
            if exc.code == "duplicate_order":
                result["duplicates"] += 1
                errors.append({"row": row, "column": "external_ref", "message": "already exists with different data"})
            else:
                errors.append({"row": row, "column": None, "message": exc.render_message()})
    if urgent:
        _insert_urgent_async(urgent)
    return result


def _insert_urgent_async(order_ids: list[str]) -> None:
    from app.services.reopt import run_async

    def work(db, ids):
        from app.models import Order, ServiceType
        from app.services.reopt import handle_new_order
        for oid in ids:
            o = db.get(Order, oid)
            st = db.get(ServiceType, o.service_type) if o else None
            if o is not None and st is not None and st.dynamic_insertion and o.status == "pending":
                try:
                    handle_new_order(db, o)
                except Exception:
                    log.exception("insertion failed for %s", o.external_ref)
                    db.rollback()
    run_async(work, order_ids)
