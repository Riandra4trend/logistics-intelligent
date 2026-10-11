"""Customer notifications (LG-FR-44): out for delivery, ETA change, delivered, failed — WhatsApp Cloud API or log."""
from __future__ import annotations

import logging
import re
import threading
from datetime import datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.timeutil import fmt_hhmm, utcnow
from app.models import Depot, Notification, Order
from app.services.serializers import tracking_url

log = logging.getLogger("app.notify")
TEMPLATE_NAMES = {"out_for_delivery": "lg_out_for_delivery", "eta_changed": "lg_eta_changed",
                  "delivered": "lg_delivered", "failed": "lg_failed"}


def normalize_phone(raw: str | None) -> str | None:
    """Indonesian numbers → E.164 (+62…). Returns None when not plausible."""
    if not raw:
        return None
    s = raw.strip()
    digits = re.sub(r"\D", "", s)
    if s.startswith("+") and not digits.startswith("62"):
        return f"+{digits}" if 8 <= len(digits) <= 15 else None  # foreign number, keep as is
    if digits.startswith("62"):
        digits = digits[2:]
    elif digits.startswith("0"):
        digits = digits[1:]
    if not digits or digits[0] == "0" or not (8 <= len(digits) <= 13):
        return None
    return f"+62{digits}"


def _body(o: Order, template: str, window: tuple[datetime, datetime] | None, tz: str, custom: str | None) -> str:
    link = tracking_url(o)
    win = f"{fmt_hhmm(window[0], tz)}–{fmt_hhmm(window[1], tz)}" if window else "-"
    if template == "custom" and custom:
        return f"{custom}\n{link}"
    texts = {
        "out_for_delivery": f"Paket {o.external_ref} sedang diantar. Perkiraan tiba {win} WIB. Lacak: {link}",
        "eta_changed": f"Perkiraan kedatangan paket {o.external_ref} berubah menjadi {win} WIB. Lacak: {link}",
        "delivered": f"Paket {o.external_ref} sudah diterima{(' oleh ' + o.recipient_name) if o.recipient_name else ''}. Terima kasih!",
        "failed": f"Paket {o.external_ref} belum berhasil diantar. Kami akan menjadwalkan ulang. Info: {link}",
    }
    return texts.get(template, texts["eta_changed"])


def send_order_notification(db: Session, o: Order, template: str, window: tuple[datetime, datetime] | None = None,
                            message: str | None = None, force: bool = False) -> Notification:
    depot = db.get(Depot, o.depot_id)
    tz = depot.timezone if depot else settings.default_timezone
    phone = normalize_phone(o.drop_contact_phone or o.customer_phone)
    body = _body(o, template, window, tz, message)
    n = Notification(order_id=o.id, channel="whatsapp" if settings.whatsapp_provider == "meta" else "log",
                     template=template, status="queued", to_phone=phone or (o.customer_phone or ""), body=body)
    db.add(n)
    if window and template in ("out_for_delivery", "eta_changed"):
        o.last_notified_window = {"start": window[0].isoformat(), "end": window[1].isoformat()}
    if not o.notify_whatsapp and not force:
        n.status, n.error = "skipped", "customer opted out"
        return n
    if phone is None:
        n.status, n.error = "skipped", "invalid phone number"
        return n
    if not force and template != "eta_changed":
        recent = db.scalar(select(Notification.id).where(
            Notification.order_id == o.id, Notification.template == template, Notification.status == "sent",
            Notification.created_at > utcnow() - timedelta(minutes=10)))
        if recent:
            n.status, n.error = "skipped", "duplicate within 10 minutes"
            return n
    if settings.whatsapp_provider != "meta":
        n.status, n.sent_at, n.provider_message_id = "sent", utcnow(), "log"
        log.info("[whatsapp:log] to=%s template=%s body=%s", phone, template, body)
        return n
    db.flush()
    nid = n.id
    params = [o.external_ref] + ([f"{fmt_hhmm(window[0], tz)}–{fmt_hhmm(window[1], tz)}"] if window else []) + [tracking_url(o)]
    threading.Thread(target=_send_meta, args=(nid, phone, template, params, body), daemon=True).start()
    return n


def _send_meta(nid: str, phone: str, template: str, params: list[str], body: str) -> None:
    from app.core.db import session_scope
    url = (f"https://graph.facebook.com/{settings.whatsapp_api_version}/"
           f"{settings.whatsapp_phone_number_id}/messages")
    if template == "custom":
        payload = {"messaging_product": "whatsapp", "to": phone.lstrip("+"), "type": "text", "text": {"body": body}}
    else:
        payload = {"messaging_product": "whatsapp", "to": phone.lstrip("+"), "type": "template",
                   "template": {"name": TEMPLATE_NAMES.get(template, template),
                                "language": {"code": settings.whatsapp_template_lang},
                                "components": [{"type": "body", "parameters": [{"type": "text", "text": p} for p in params]}]}}
    status, error, mid = "failed", None, None
    try:
        r = httpx.post(url, json=payload, headers={"Authorization": f"Bearer {settings.whatsapp_token}"}, timeout=15)
        if r.status_code < 300:
            status = "sent"
            mid = (r.json().get("messages") or [{}])[0].get("id")
        else:
            error = f"HTTP {r.status_code}: {r.text[:300]}"
    except Exception as exc:
        error = str(exc)[:300]
    with session_scope() as db:
        n = db.get(Notification, nid)
        if n is not None:
            n.status, n.error, n.provider_message_id = status, error, mid
            n.sent_at = utcnow() if status == "sent" else None
