"""Public endpoints (tracking link, consent text, signed files), integrations, health."""
from __future__ import annotations

import hmac
import json

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import FileResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.errors import AppError
from app.core.i18n import get_locale, t
from app.core.security import hmac_sha256_hex
from app.core.timeutil import iso, utcnow
from app.models import DeliveryEvent, PodRecord, RouteStop
from app.services import storage, tracking
from app.services.eta.engine import public_window
from app.services.llm import llm
from app.services.routing_engine import routing
from app.services.tracking_links import resolve_token

router = APIRouter(tags=["public"])

CONSENT = {
    "id": ("Persetujuan Pelacakan Lokasi Pengemudi",
           "Sesuai **UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi**, aplikasi ini mengumpulkan lokasi Anda "
           "**hanya selama Anda bertugas** (antara *Mulai Shift* dan *Akhir Shift*).\n\n"
           "- Tujuan: menyusun rute, memperkirakan waktu tiba, dan keselamatan pengemudi.\n"
           "- Frekuensi: setiap 15–30 detik saat bertugas; tidak ada pelacakan saat istirahat panjang di luar shift.\n"
           "- Akses: dispatcher dan manajer operasional depot Anda. Laporan kinerja ditampilkan secara agregat.\n"
           "- Penyimpanan: data lokasi disimpan sesuai kebijakan perusahaan dan dapat Anda minta untuk dihapus.\n\n"
           "Anda dapat menarik persetujuan kapan saja melalui atasan Anda; tanpa persetujuan, aplikasi tidak dapat "
           "digunakan untuk bertugas."),
    "en": ("Driver Location Tracking Consent",
           "Under **Indonesia's Personal Data Protection Law (UU 27/2022)** this app collects your location **only "
           "while you are on duty** (between *Start shift* and *End shift*).\n\n"
           "- Purpose: route planning, arrival estimates and driver safety.\n"
           "- Frequency: every 15–30 seconds while on duty.\n"
           "- Access: your depot's dispatchers and operations managers. Performance is reported in aggregate.\n"
           "- Retention: per company policy; you may request deletion.\n\n"
           "You may withdraw consent at any time via your supervisor; without consent the app cannot be used on duty."),
}


@router.get("/public/consent/driver")
def consent_text(lang: str = "id"):
    title, body = CONSENT.get(lang if lang in CONSENT else "id")
    return {"version": settings.consent_version, "title": title, "body_markdown": body}


@router.get("/public/track/{token}")
def track(token: str, db: Session = Depends(get_db)):
    o = resolve_token(db, token)
    if o is None:
        raise AppError(404, "not_found")
    if o.status in ("delivered", "cancelled", "returned"):
        ended = o.delivered_at or o.cancelled_at or o.updated_at
        if ended and (utcnow() - ended).total_seconds() > 7 * 86400:
            raise AppError(410, "expired")
    stop = db.scalar(select(RouteStop).where(RouteStop.order_id == o.id, RouteStop.kind == "delivery",
                                             RouteStop.status != "cancelled").order_by(RouteStop.created_at.desc()))
    eta_window = stops_before = driver = None
    if stop is not None and stop.status in ("pending", "en_route", "arrived") and \
            stop.route.status in ("published", "in_progress"):
        w = public_window(stop)
        if w:
            eta_window = {"start": iso(w[0]), "end": iso(w[1])}
        route = stop.route
        stops_before = sum(1 for s in route.stops if s.sequence < stop.sequence and s.kind != "break"
                           and s.status in ("pending", "en_route", "arrived"))
        loc = None
        if route.status == "in_progress" and stops_before == 0:
            from app.models import VehicleState
            st = db.get(VehicleState, route.vehicle_id)
            if st is not None and st.lat is not None and st.status not in ("offline", "off_duty"):
                loc = {"lat": round(st.lat, 5), "lng": round(st.lng, 5)}
        first = (route.driver.name.split(" ")[0] if route.driver else "")
        driver = {"first_name": first, "vehicle_type": route.vehicle.type if route.vehicle else "car", "location": loc}
    timeline = [{"status": "pending", "label": t("status.pending"), "at": iso(o.order_created_at)}]
    for e in db.scalars(select(DeliveryEvent).where(DeliveryEvent.order_id == o.id, DeliveryEvent.status != "rejected",
                                                    DeliveryEvent.type.in_(("arrived", "delivered", "failed")))
                        .order_by(DeliveryEvent.occurred_at)):
        label = {"arrived": "Kurir tiba" if get_locale() == "id" else "Courier arrived",
                 "delivered": t("status.delivered"), "failed": t("status.failed")}[e.type]
        timeline.append({"status": e.type, "label": label, "at": iso(e.occurred_at)})
    if stop is not None and stop.route.started_at:
        timeline.append({"status": "out_for_delivery", "label": t("status.out_for_delivery"),
                         "at": iso(stop.route.started_at)})
    timeline.sort(key=lambda x: x["at"] or "")
    pod_url = None
    if o.status == "delivered":
        pod = db.scalar(select(PodRecord).where(PodRecord.order_id == o.id, PodRecord.kind == "photo")
                        .order_by(PodRecord.taken_at.desc()))
        if pod is not None:
            pod_url = storage.signed_url(pod.file_path, ttl_s=900)
    from app.models import Depot
    depot = db.get(Depot, o.depot_id)
    return {"order_ref": o.external_ref, "status": o.status, "status_label": t(f"status.{o.status}"),
            "timezone": depot.timezone if depot else settings.default_timezone,
            "service_type": o.service_type, "eta_window": eta_window, "deadline": iso(o.deadline),
            "stops_before": stops_before, "driver": driver,
            "destination": {"lat": round(o.drop_lat, 5), "lng": round(o.drop_lng, 5)} if o.drop_lat is not None else None,
            "destination_area": o.drop_area_name, "delivered_at": iso(o.delivered_at), "failure_reason": o.failure_reason,
            "pod_photo_url": pod_url, "timeline": timeline, "updated_at": iso(utcnow()),
            "refresh_after_s": 30 if o.status in ("assigned", "out_for_delivery") else 300}


@router.get("/files/{path:path}")
def get_file(path: str, exp: int, sig: str):
    if not storage.verify(path, exp, sig):
        raise AppError(403, "forbidden", "link expired or invalid")
    full = storage.resolve(path)
    if full is None:
        raise AppError(404, "not_found")
    return FileResponse(full, headers={"Cache-Control": "private, max-age=600"})


# ------------------------------------------------------------------ integrations (server-to-server)

def _api_key(x_api_key: str | None) -> None:
    key = settings.integration_api_key
    if not settings.secret_usable(key) or not x_api_key or not hmac.compare_digest(x_api_key.encode(), key.encode()):
        raise AppError(401, "unauthorized")


@router.post("/integrations/oms/{provider}/orders")
async def oms_orders(provider: str, request: Request, x_signature: str | None = Header(None),
                     db: Session = Depends(get_db)):
    secret = settings.oms_secrets.get(provider)
    if not settings.secret_usable(secret):
        raise AppError(404, "not_found", "unknown provider")
    raw = await request.body()
    expected = "sha256=" + hmac_sha256_hex(secret, raw)
    if not x_signature or not hmac.compare_digest(expected, x_signature.strip()):
        raise AppError(401, "unauthorized", "invalid signature")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise AppError(400, "bad_request", "invalid JSON") from None
    orders = payload.get("orders") if isinstance(payload, dict) else None
    if not isinstance(orders, list) or not orders:
        raise AppError(422, "validation_error", "expected {\"orders\": [...]}")
    from app.api.orders import _bulk
    return {"results": _bulk(db, orders[:5000], f"oms:{provider}", None, f"oms:{provider}")}


@router.post("/integrations/traccar/positions")
async def traccar(request: Request, x_api_key: str | None = Header(None), db: Session = Depends(get_db)):
    _api_key(x_api_key)
    try:
        payload = await request.json()
    except ValueError:
        raise AppError(400, "bad_request", "invalid JSON") from None
    accepted, reason = tracking.traccar_ingest(db, payload)
    return {"accepted": accepted, "reason": reason}


@router.post("/integrations/wms/inventory")
async def wms_inventory(request: Request, x_api_key: str | None = Header(None), db: Session = Depends(get_db)):
    _api_key(x_api_key)
    from app.schemas.network import InventoryIn
    from app.services.network.inventory import ingest
    body = InventoryIn.model_validate(await request.json())
    return ingest(db, body)


@router.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        db_status = "ok"
    except Exception:
        db_status = "error"
    return {"status": "ok" if db_status == "ok" else "degraded", "db": db_status, "routing": routing.describe(),
            "llm": llm.status(), "version": settings.version}
