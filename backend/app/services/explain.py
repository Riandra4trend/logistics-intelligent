"""Plain-language explanations (LG-FR-35, 72, 114) with deterministic template fallbacks.

Gemini receives only stop IDs, area names, counts and aliases (D1, D2 …) for drivers; real first names are
substituted after generation, so no personal names leave the system.
"""
from __future__ import annotations

import logging
import threading
from collections import Counter

from app.core.config import settings
from app.core.i18n import get_locale, t
from app.services.llm import llm

log = logging.getLogger("app.explain")

ONE_LINE_SCHEMA = {"type": "object", "properties": {"explanation": {"type": "string"}},
                   "required": ["explanation"], "additionalProperties": False}


def _first(name: str | None) -> str:
    return (name or "").split(" ")[0] if name else ""


def _trigger_text(event, locale: str) -> str:
    ctx = event.context or {}
    area = ctx.get("area") or (event.trigger_ref if event.trigger in ("traffic_delay", "road_blockage") else None) or "-"
    return t(f"trigger.{event.trigger}", locale, ref=event.trigger_ref or "", driver=_first(ctx.get("driver")),
             area=area)


def reroute_explanation_template(event, locale: str | None = None) -> str:
    """e.g. "Rute diubah: Jl. Asia Afrika macet, 3 stop dipindah ke Budi"."""
    loc = locale or get_locale()
    counts = Counter(c["change"] for c in (event.changes or []))
    trig = _trigger_text(event, loc)
    receivers = Counter(_first(c.get("to_driver_name")) for c in (event.changes or [])
                        if c["change"] in ("moved_route", "added") and c.get("to_driver_name"))
    head = "Rute diubah" if loc == "id" else "Route changed"
    if counts.get("moved_route"):
        who = ", ".join(n for n, _ in receivers.most_common(3))
        body = (f"{counts['moved_route']} stop dipindah ke {who}" if loc == "id"
                else f"{counts['moved_route']} stops moved to {who}")
    elif counts.get("added"):
        who = ", ".join(n for n, _ in receivers.most_common(2))
        body = f"{counts['added']} stop ditambahkan ke {who}" if loc == "id" else f"{counts['added']} stops added to {who}"
    elif counts.get("resequenced"):
        body = (f"urutan {counts['resequenced']} stop disesuaikan" if loc == "id"
                else f"{counts['resequenced']} stops re-sequenced")
    elif counts.get("removed"):
        body = f"{counts['removed']} stop dihapus" if loc == "id" else f"{counts['removed']} stops removed"
    elif event.unassigned_order_ids:
        body = ("belum ada rute yang memungkinkan" if loc == "id" else "no feasible route found yet")
    else:
        body = "tidak ada perubahan" if loc == "id" else "no change"
    return f"{head}: {trig}, {body}"


def llm_reroute_explanation(event, locale: str = "id") -> str | None:
    aliases: dict[str, str] = {}

    def alias(name: str | None) -> str | None:
        if not name:
            return None
        first = _first(name)
        if first not in aliases:
            aliases[first] = f"D{len(aliases) + 1}"
        return aliases[first]

    changes = [{"stop": (c.get("route_stop_id") or c.get("order_ref") or "")[:8], "change": c["change"],
                "from": alias(c.get("from_driver_name")), "to": alias(c.get("to_driver_name"))}
               for c in (event.changes or [])][:20]
    ctx = event.context or {}
    payload = {"trigger": event.trigger, "area": ctx.get("area"), "changes": changes,
               "late_before": event.late_before, "late_after": event.late_after,
               "km_delta": round((event.distance_after_m - event.distance_before_m) / 1000, 1),
               "language": "Indonesian" if locale == "id" else "English",
               "example": "Rute diubah: Jl. Asia Afrika macet, 3 stop dipindah ke D2"}
    system = ("You write ONE short line (max 120 characters) explaining a delivery route change for a dispatcher "
              "and a driver. Use the driver aliases exactly as given (D1, D2...). Do not invent facts or numbers. "
              "Start with 'Rute diubah:' in Indonesian or 'Route changed:' in English.")
    out = llm.chat_json(settings.llm_model_fast, system, payload, ONE_LINE_SCHEMA, "reroute_explanation")
    if not out or not isinstance(out.get("explanation"), str):
        return None
    text = out["explanation"].strip().splitlines()[0][:160]
    for first, a in aliases.items():
        text = text.replace(a, first)
    return text or None


def schedule_llm_explanation(event_id: str) -> None:
    if not llm.available():
        return

    def work():
        from app.core.db import session_scope
        from app.core.events import bus
        from app.models import ReoptEvent
        from app.services.serializers import reopt_out
        try:
            with session_scope() as db:
                e = db.get(ReoptEvent, event_id)
                if e is None:
                    return
                text = llm_reroute_explanation(e)
                if text:
                    e.explanation, e.explanation_source = text, "gemini"
                    bus.publish("reopt.updated", e.depot_id, reopt_out(e))
        except Exception:
            log.exception("LLM explanation failed")
    threading.Thread(target=work, daemon=True, name="llm-explain").start()


# ------------------------------------------------------------------ weekly report (LG-FR-72)

REPORT_SCHEMA = {"type": "object", "properties": {
    "narrative": {"type": "string"}, "highlights": {"type": "array", "items": {"type": "string"}}},
    "required": ["narrative", "highlights"], "additionalProperties": False}


def _pct(v, locale: str = "id") -> str:
    if v is None:
        return "-"
    txt = f"{v * 100:.1f}%"
    return txt.replace(".", ",") if locale == "id" else txt


def num(v, decimals: int = 0, locale: str = "id") -> str:
    """1234.5 -> '1.234,5' (id) / '1,234.5' (en)."""
    txt = f"{float(v or 0):,.{decimals}f}"
    return txt.replace(",", "_").replace(".", ",").replace("_", ".") if locale == "id" else txt


def idr(v, locale: str = "id") -> str:
    return ("Rp" if locale == "id" else "IDR ") + num(v, 0, locale)


def weekly_report_template(m: dict, prev: dict | None, locale: str = "id") -> tuple[str, list[str]]:
    idn = locale == "id"
    trend = ""
    if prev and prev.get("on_time_rate") is not None and m.get("on_time_rate") is not None:
        pts = (m["on_time_rate"] - prev["on_time_rate"]) * 100
        sign = "+" if pts >= 0 else ""
        trend = (f" ({sign}{num(pts, 1, locale)} poin vs minggu lalu)" if idn else f" ({sign}{pts:.1f} pts vs last week)")
    if idn:
        narrative = (f"Minggu ini terkirim {num(m['delivered'])} dari {num(m['orders'])} order dengan tingkat tepat "
                     f"waktu {_pct(m.get('on_time_rate'))}{trend}. Total jarak {num(m['total_distance_km'])} km "
                     f"({num(m.get('km_per_delivery') or 0, 2)} km per pengiriman), biaya per pengiriman "
                     f"{idr(m.get('cost_per_delivery') or 0)}. Gagal kirim {num(m['failed'])} dan terlambat "
                     f"{num(m['late'])} order.")
    else:
        narrative = (f"This week {m['delivered']:,} of {m['orders']:,} orders were delivered, on-time rate "
                     f"{_pct(m.get('on_time_rate'), 'en')}{trend}. Distance {m['total_distance_km']:,.0f} km "
                     f"({m.get('km_per_delivery') or 0:.2f} km per delivery), cost per delivery "
                     f"{idr(m.get('cost_per_delivery') or 0, 'en')}. {m['failed']} failed and {m['late']} late deliveries.")
    highlights = []
    reasons = m.get("failure_reasons") or []
    if reasons:
        top = reasons[0]
        highlights.append(f"Alasan gagal terbanyak: {top['reason']} ({top['count']})" if idn
                          else f"Top failure reason: {top['reason']} ({top['count']})")
    if m.get("route_efficiency") is not None:
        highlights.append(f"Efisiensi rute (km rencana/aktual): {num(m['route_efficiency'], 2)}" if idn
                          else f"Route efficiency (planned/actual km): {m['route_efficiency']:.2f}")
    if m.get("on_time_rate") is not None and m["on_time_rate"] < 0.95:
        highlights.append("Tepat waktu masih di bawah target 95%" if idn else "On-time rate below the 95% target")
    return narrative, highlights


def weekly_report(m: dict, prev: dict | None, locale: str = "id") -> tuple[str, list[str], str]:
    system = ("You are an operations analyst. Write a concise weekly narrative (max 120 words) and 2-4 highlights "
              "from the metrics JSON only. Never invent numbers. Write in "
              + ("Indonesian." if locale == "id" else "English."))
    out = llm.chat_json(settings.llm_model_fast, system, {"this_week": m, "previous_week": prev}, REPORT_SCHEMA,
                        "weekly_report")
    if out and isinstance(out.get("narrative"), str):
        return out["narrative"], [h for h in out.get("highlights", []) if isinstance(h, str)][:4], "gemini"
    n, h = weekly_report_template(m, prev, locale)
    return n, h, "template"


# ------------------------------------------------------------------ customer drafts (LG-FR-44)

MSG_SCHEMA = {"type": "object", "properties": {"message": {"type": "string"}}, "required": ["message"],
              "additionalProperties": False}


def customer_message(stop_ref: str, area: str | None, window: str, template: str, locale: str = "id") -> tuple[str, str]:
    fallback = {
        "eta_changed": {"id": f"Perkiraan kedatangan paket {stop_ref} ke area {area or '-'} diperbarui: {window}.",
                        "en": f"The delivery estimate for parcel {stop_ref} to {area or '-'} was updated: {window}."},
        "out_for_delivery": {"id": f"Paket {stop_ref} sedang diantar. Perkiraan tiba {window}.",
                             "en": f"Parcel {stop_ref} is out for delivery. Estimated arrival {window}."},
        "delivered": {"id": f"Paket {stop_ref} telah diterima. Terima kasih!", "en": f"Parcel {stop_ref} was delivered. Thank you!"},
        "failed": {"id": f"Paket {stop_ref} belum berhasil diantar. Kami akan menghubungi Anda untuk penjadwalan ulang.",
                   "en": f"We could not deliver parcel {stop_ref}. We will contact you to reschedule."},
    }
    base = fallback.get(template, fallback["eta_changed"])[locale if locale in ("id", "en") else "id"]
    if template != "eta_changed":
        return base, "template"
    system = ("Write one friendly WhatsApp sentence (max 200 characters) for a customer about an updated delivery "
              "window. Use only the given parcel id, area and window. Language: "
              + ("Indonesian." if locale == "id" else "English."))
    out = llm.chat_json(settings.llm_model_fast, system, {"parcel": stop_ref, "area": area, "window": window},
                        MSG_SCHEMA, "customer_message")
    if out and isinstance(out.get("message"), str) and stop_ref in out["message"]:
        return out["message"][:300], "gemini"
    return base, "template"


# ------------------------------------------------------------------ network explanations (LG-FR-114)

def network_explanation(kind: str, payload: dict, locale: str = "id") -> tuple[str, str]:
    system = ("You explain supply-chain optimizer output to operations managers in plain language (max 150 words). "
              "Use only numbers present in the JSON. You never change quantities, routes or site choices. Language: "
              + ("Indonesian." if locale == "id" else "English."))
    out = llm.chat_json(settings.llm_model_chat, system, {"kind": kind, "result": payload},
                        {"type": "object", "properties": {"explanation": {"type": "string"}},
                         "required": ["explanation"], "additionalProperties": False}, "network_explanation")
    if out and isinstance(out.get("explanation"), str):
        return out["explanation"], "gemini"
    return network_template(kind, payload, locale), "template"


def network_template(kind: str, p: dict, locale: str = "id") -> str:
    idn = locale == "id"
    if kind == "replenishment":
        m = p.get("metrics") or {}
        if idn:
            return (f"Rencana mengirim {num(m.get('cases', 0))} karton ke {num(m.get('destinations', 0))} lokasi dengan "
                    f"{num(m.get('trips', 0))} trip ({num(m.get('vehicles_used', 0))} truk), total "
                    f"{num(m.get('total_km', 0))} km. Rata-rata pengisian truk {_pct(m.get('avg_fill_rate'))}, biaya per "
                    f"karton {idr(m.get('cost_per_case') or 0)}. {num(m.get('capped_lines', 0))} baris dibatasi "
                    f"kapasitas rak dan {num(m.get('unserved_destinations', 0))} lokasi belum terlayani.")
        return (f"The plan ships {m.get('cases', 0):,} cases to {m.get('destinations', 0):,} sites in {m.get('trips', 0)} "
                f"trips ({m.get('vehicles_used', 0)} trucks), {m.get('total_km', 0):,.0f} km in total. Average truck fill "
                f"{_pct(m.get('avg_fill_rate'), 'en')}, cost per case {idr(m.get('cost_per_case') or 0, 'en')}. "
                f"{m.get('capped_lines', 0)} lines capped by shelf capacity, {m.get('unserved_destinations', 0)} sites unserved.")
    b, r = p.get("baseline") or {}, p.get("result") or {}
    if idn:
        return (f"Skenario mengubah biaya total dari {idr(b.get('total_cost', 0))} menjadi {idr(r.get('total_cost', 0))} "
                f"per hari. Permintaan terjangkau dalam batas waktu: {num(b.get('demand_within_minutes_pct', 0), 1)}% -> "
                f"{num(r.get('demand_within_minutes_pct', 0), 1)}%. Tingkat layanan {_pct(b.get('service_level'))} -> "
                f"{_pct(r.get('service_level'))}.")
    return (f"The scenario changes daily total cost from {idr(b.get('total_cost', 0), 'en')} to "
            f"{idr(r.get('total_cost', 0), 'en')}. Demand reachable within the target time: "
            f"{b.get('demand_within_minutes_pct', 0):.1f}% -> {r.get('demand_within_minutes_pct', 0):.1f}%. "
            f"Service level {_pct(b.get('service_level'), 'en')} -> {_pct(r.get('service_level'), 'en')}.")
