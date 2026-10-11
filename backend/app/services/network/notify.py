"""Messages to staff and partners about procurement: DC PIC (emergency requests), DC manager (escalation),
store head (stock count), supplier (purchase order). Contacts live on `Site.contacts`.

WhatsApp uses the same provider switch as customer notifications (`WHATSAPP_PROVIDER=log|meta`; business-initiated
messages need the approved template `lg_staff_alert` with one body parameter); e-mail uses `EMAIL_PROVIDER=log|smtp`.
Every message is stored in `staff_notifications`, whatever the outcome.
"""
from __future__ import annotations

import logging
import smtplib
import threading
from email.message import EmailMessage

import httpx
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.timeutil import utcnow
from app.models import Site, StaffNotification
from app.services.notifications import normalize_phone

log = logging.getLogger("app.notify.staff")
STAFF_TEMPLATE = "lg_staff_alert"


def contacts_for(site: Site | None, roles: tuple[str, ...]) -> list[dict]:
    if site is None:
        return []
    return [c for c in (site.contacts or []) if (c.get("role") or "pic") in roles]


def notify_site(db: Session, site: Site | None, roles: tuple[str, ...], template: str, subject: str, body: str,
                ref_type: str | None = None, ref_id: str | None = None,
                channels: tuple[str, ...] | list[str] = ("whatsapp", "email")) -> list[StaffNotification]:
    out = []
    for c in contacts_for(site, roles):
        if "whatsapp" in channels and c.get("phone"):
            out.append(_send(db, site, c, "whatsapp", template, subject, body, ref_type, ref_id))
        if "email" in channels and c.get("email"):
            out.append(_send(db, site, c, "email", template, subject, body, ref_type, ref_id))
    return out


def _send(db: Session, site: Site, contact: dict, channel: str, template: str, subject: str, body: str,
          ref_type: str | None, ref_id: str | None) -> StaffNotification:
    to = normalize_phone(contact.get("phone")) if channel == "whatsapp" else (contact.get("email") or "").strip()
    provider = settings.whatsapp_provider if channel == "whatsapp" else settings.email_provider
    provider = provider if provider in ("meta", "smtp") else "log"
    n = StaffNotification(site_id=site.id, channel=channel, provider=provider, recipient=to or str(contact.get(
        "phone" if channel == "whatsapp" else "email") or ""), contact_name=contact.get("name"), template=template,
        subject=subject[:255], body=body, status="queued", ref_type=ref_type, ref_id=ref_id)
    db.add(n)
    if not to:
        n.status, n.error = "skipped", "invalid recipient"
        return n
    if provider == "log":   # recorded only; the UI labels it as not delivered
        n.status, n.sent_at = "sent", utcnow()
        log.info("[%s:log] to=%s subject=%s body=%s", channel, to, subject, body)
        return n
    db.flush()
    target = _send_whatsapp if channel == "whatsapp" else _send_email
    threading.Thread(target=target, args=(n.id, to, subject, body), daemon=True).start()
    return n


def _finish(nid: str, ok: bool, error: str | None) -> None:
    from app.core.db import session_scope
    with session_scope() as db:
        n = db.get(StaffNotification, nid)
        if n is not None:
            n.status, n.error = ("sent" if ok else "failed"), error
            n.sent_at = utcnow() if ok else None


def _send_whatsapp(nid: str, to: str, subject: str, body: str) -> None:
    url = f"https://graph.facebook.com/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    payload = {"messaging_product": "whatsapp", "to": to.lstrip("+"), "type": "template",
               "template": {"name": STAFF_TEMPLATE, "language": {"code": settings.whatsapp_template_lang},
                            "components": [{"type": "body", "parameters": [{"type": "text", "text": body[:1000]}]}]}}
    try:
        r = httpx.post(url, json=payload, headers={"Authorization": f"Bearer {settings.whatsapp_token}"}, timeout=15)
        _finish(nid, r.status_code < 300, None if r.status_code < 300 else f"HTTP {r.status_code}: {r.text[:300]}")
    except Exception as exc:
        _finish(nid, False, str(exc)[:300])


def _send_email(nid: str, to: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, to, subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(settings.smtp_host or "localhost", settings.smtp_port, timeout=20) as s:
            if settings.smtp_starttls:
                s.starttls()
            if settings.smtp_user:
                s.login(settings.smtp_user, settings.smtp_password or "")
            s.send_message(msg)
        _finish(nid, True, None)
    except Exception as exc:
        _finish(nid, False, str(exc)[:300])
