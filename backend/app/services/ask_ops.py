"""'Ask ops' chat (LG-FR-63): Gemini function-calling over the analytics API, with a keyword fallback.

Tool results are computed locally with the caller's permissions; driver names are aliased (D1, D2…) before
anything is sent to Gemini and restored in the final answer.
"""
from __future__ import annotations

import json
import logging
import re
from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.deps import INDIVIDUAL_VIEW
from app.core.timeutil import today_local
from app.models import Depot, User
from app.services import analytics, monitoring
from app.services.llm import llm

log = logging.getLogger("app.ask_ops")

_DATE = {"type": "string", "description": "YYYY-MM-DD"}
TOOLS = [
    {"type": "function", "function": {
        "name": "get_kpi_summary", "description": "Delivery KPIs (on-time rate, failed, late, km, cost) for a date range",
        "parameters": {"type": "object", "properties": {"date_from": _DATE, "date_to": _DATE},
                       "required": ["date_from", "date_to"]}}},
    {"type": "function", "function": {
        "name": "get_driver_ranking", "description": "Rank drivers by a metric over a date range",
        "parameters": {"type": "object", "properties": {
            "metric": {"type": "string", "enum": ["late", "failed", "deliveries", "on_time_rate", "km"]},
            "date_from": _DATE, "date_to": _DATE, "limit": {"type": "integer"}},
            "required": ["metric", "date_from", "date_to"]}}},
    {"type": "function", "function": {
        "name": "get_failure_reasons", "description": "Failed delivery reasons with counts for a date range",
        "parameters": {"type": "object", "properties": {"date_from": _DATE, "date_to": _DATE},
                       "required": ["date_from", "date_to"]}}},
    {"type": "function", "function": {
        "name": "get_route_efficiency", "description": "Planned vs actual km per route (least efficient first)",
        "parameters": {"type": "object", "properties": {"date_from": _DATE, "date_to": _DATE,
                                                        "limit": {"type": "integer"}},
                       "required": ["date_from", "date_to"]}}},
    {"type": "function", "function": {
        "name": "get_live_status", "description": "Live KPIs for today (active vehicles, done, remaining, late, at risk)",
        "parameters": {"type": "object", "properties": {}}}},
]


class ToolBox:
    def __init__(self, db: Session, depot: Depot, user: User):
        self.db, self.depot, self.user = db, depot, user
        self.individual = user.role in INDIVIDUAL_VIEW
        self.aliases: dict[str, str] = {}

    def _dates(self, args: dict) -> tuple[date, date]:
        today = today_local(self.depot.timezone)
        try:
            d0 = date.fromisoformat(str(args.get("date_from")))
            d1 = date.fromisoformat(str(args.get("date_to")))
        except ValueError:
            d0, d1 = today - timedelta(days=6), today
        if d1 < d0:
            d0, d1 = d1, d0
        if (d1 - d0).days > 92:
            d0 = d1 - timedelta(days=92)
        return d0, d1

    def run(self, name: str, args: dict) -> object:
        if name == "get_kpi_summary":
            m = analytics.summary(self.db, self.depot, *self._dates(args))
            return {k: m[k] for k in ("from", "to", "orders", "delivered", "failed", "late", "on_time_rate",
                                      "total_distance_km", "km_per_delivery", "cost_per_delivery",
                                      "deliveries_per_driver_shift", "route_efficiency")}
        if name == "get_driver_ranking":
            rows = analytics.drivers(self.db, self.depot, *self._dates(args), individual=self.individual)
            metric = args.get("metric", "late")
            key = {"late": "late", "failed": "failed", "deliveries": "deliveries", "on_time_rate": "on_time_rate",
                   "km": "km"}.get(metric, "late")
            reverse = key != "on_time_rate"
            rows = sorted(rows, key=lambda r: (r.get(key) is None, -(r.get(key) or 0) if reverse else (r.get(key) or 0)))
            limit = max(1, min(20, int(args.get("limit") or 5)))
            return [{"driver": r["driver_name"], "deliveries": r["deliveries"], "late": r["late"], "failed": r["failed"],
                     "on_time_rate": r["on_time_rate"], "km": r["km"]} for r in rows[:limit]]
        if name == "get_failure_reasons":
            return analytics.summary(self.db, self.depot, *self._dates(args))["failure_reasons"]
        if name == "get_route_efficiency":
            rows = [r for r in analytics.routes_metrics(self.db, self.depot, *self._dates(args)) if r["efficiency"]]
            rows.sort(key=lambda r: r["efficiency"])
            limit = max(1, min(20, int(args.get("limit") or 5)))
            return [{"date": r["date"], "driver": r["driver_name"] if self.individual else "-",
                     "planned_km": r["planned_km"], "actual_km": r["actual_km"], "efficiency": r["efficiency"]}
                    for r in rows[:limit]]
        if name == "get_live_status":
            k = monitoring.kpis(self.db, self.depot, today_local(self.depot.timezone))
            return {x: k[x] for x in ("vehicles_active", "vehicles_total", "deliveries_done", "deliveries_remaining",
                                      "deliveries_failed", "late", "at_risk", "on_time_rate", "capacity_used_pct")}
        return {"error": f"unknown tool {name}"}

    # names never leave the server: alias before Gemini, restore after
    def alias(self, obj):
        if isinstance(obj, list):
            return [self.alias(x) for x in obj]
        if isinstance(obj, dict):
            out = {}
            for k, v in obj.items():
                if k == "driver" and isinstance(v, str) and v not in ("-",):
                    if v not in self.aliases:
                        self.aliases[v] = f"D{len(self.aliases) + 1}"
                    out[k] = self.aliases[v]
                else:
                    out[k] = self.alias(v)
            return out
        return obj

    def restore(self, text: str) -> str:
        for name, a in sorted(self.aliases.items(), key=lambda kv: -len(kv[1])):
            text = re.sub(rf"\b{re.escape(a)}\b", name, text)
        return text


def _period(q: str, today: date) -> tuple[date, date]:
    s = q.lower()
    monday = today - timedelta(days=today.weekday())
    if "minggu lalu" in s or "last week" in s:
        return monday - timedelta(days=7), monday - timedelta(days=1)
    if "minggu ini" in s or "this week" in s or "pekan ini" in s:
        return monday, today
    if "kemarin" in s or "yesterday" in s:
        return today - timedelta(days=1), today - timedelta(days=1)
    if "hari ini" in s or "today" in s:
        return today, today
    if "bulan ini" in s or "this month" in s:
        return today.replace(day=1), today
    if "bulan lalu" in s or "last month" in s:
        first = today.replace(day=1)
        prev_last = first - timedelta(days=1)
        return prev_last.replace(day=1), prev_last
    return today - timedelta(days=6), today


def _fallback(q: str, tb: ToolBox, locale: str) -> tuple[str, list[dict]]:
    s = q.lower()
    today = today_local(tb.depot.timezone)
    d0, d1 = _period(s, today)
    args = {"date_from": d0.isoformat(), "date_to": d1.isoformat()}
    is_driver = any(w in s for w in ("driver", "pengemudi", "kurir", "sopir"))
    if is_driver and any(w in s for w in ("terlambat", "telat", "late")):
        name, args = "get_driver_ranking", {**args, "metric": "late"}
    elif is_driver and any(w in s for w in ("gagal", "failed", "fail")):
        name, args = "get_driver_ranking", {**args, "metric": "failed"}
    elif is_driver:
        name, args = "get_driver_ranking", {**args, "metric": "deliveries"}
    elif any(w in s for w in ("alasan", "reason", "kenapa gagal", "why")):
        name = "get_failure_reasons"
    elif any(w in s for w in ("efisien", "efficien", "km", "jarak", "distance")):
        name = "get_route_efficiency"
    elif any(w in s for w in ("sekarang", "saat ini", "live", "now", "risiko", "risk")):
        name, args = "get_live_status", {}
    else:
        name = "get_kpi_summary"
    result = tb.run(name, args)
    calls = [{"name": name, "args": args, "result": result}]
    period = f"{d0.isoformat()} – {d1.isoformat()}"
    idn = locale == "id"
    if name == "get_driver_ranking":
        metric = args["metric"]
        if not result:
            text = "Belum ada data pengemudi pada periode ini." if idn else "No driver data in this period."
        elif metric in ("late", "failed") and not (result[0].get(metric) or 0):
            word = ("terlambat" if metric == "late" else "gagal") if idn else ("late" if metric == "late" else "failed")
            text = f"Tidak ada pengiriman {word} pada {period}." if idn else f"No {word} deliveries in {period}."
        else:
            top = result[0]
            label = {"late": "keterlambatan" if idn else "late deliveries", "failed": "gagal kirim" if idn else "failed deliveries",
                     "deliveries": "pengiriman" if idn else "deliveries"}[args["metric"]]
            text = (f"{top['driver']} memiliki {label} terbanyak ({top[args['metric']]}) pada {period}." if idn
                    else f"{top['driver']} has the most {label} ({top[args['metric']]}) in {period}.")
            if not tb.individual:
                text += " (nama disamarkan sesuai hak akses)" if idn else " (names anonymised for your role)"
    elif name == "get_failure_reasons":
        text = ("Alasan gagal terbanyak: " if idn else "Top failure reasons: ") + \
            (", ".join(f"{r['reason']} ({r['count']})" for r in result[:5]) or "-")
    elif name == "get_route_efficiency":
        text = (f"{len(result)} rute dengan efisiensi terendah pada {period}." if idn
                else f"{len(result)} least efficient routes in {period}.")
    elif name == "get_live_status":
        r = result
        text = (f"Saat ini {r['vehicles_active']} kendaraan aktif, {r['deliveries_done']} terkirim, "
                f"{r['deliveries_remaining']} tersisa, {r['late']} terlambat, {r['at_risk']} berisiko." if idn else
                f"Now {r['vehicles_active']} active vehicles, {r['deliveries_done']} delivered, "
                f"{r['deliveries_remaining']} remaining, {r['late']} late, {r['at_risk']} at risk.")
    else:
        r = result
        otr = f"{r['on_time_rate'] * 100:.1f}%" if r["on_time_rate"] is not None else "-"
        text = (f"Periode {period}: {r['delivered']} dari {r['orders']} order terkirim, tepat waktu {otr}, "
                f"gagal {r['failed']}, terlambat {r['late']}." if idn else
                f"{period}: {r['delivered']} of {r['orders']} orders delivered, on-time {otr}, "
                f"{r['failed']} failed, {r['late']} late.")
    return text, calls


def ask(db: Session, depot: Depot, user: User, question: str, history: list[dict], locale: str) -> dict:
    tb = ToolBox(db, depot, user)
    if llm.available():
        today = today_local(depot.timezone)
        system = (f"You are an operations analyst for a delivery depot. Today is {today.isoformat()} "
                  f"(weeks start on Monday). Always call tools to get numbers; never invent data. Driver names appear "
                  f"as aliases like D1; use them verbatim. Answer briefly in "
                  + ("Indonesian." if locale == "id" else "English."))
        messages = [{"role": "system", "content": system}]
        for h in history[-8:]:
            if h.get("role") in ("user", "assistant") and isinstance(h.get("content"), str):
                messages.append({"role": h["role"], "content": h["content"][:2000]})
        messages.append({"role": "user", "content": question})
        calls: list[dict] = []
        for _ in range(4):
            msg = llm.chat_tools(settings.llm_model_chat, messages, TOOLS)
            if msg is None:
                break
            tool_calls = msg.get("tool_calls") or []
            if not tool_calls:
                answer = (msg.get("content") or "").strip()
                if answer:
                    return {"answer": tb.restore(answer), "source": "gemini", "tool_calls": calls}
                break
            messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": tool_calls})
            for tc in tool_calls[:4]:
                fn = tc.get("function", {})
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except ValueError:
                    args = {}
                result = tb.run(fn.get("name", ""), args)
                calls.append({"name": fn.get("name"), "args": args, "result": result})
                messages.append({"role": "tool", "tool_call_id": tc.get("id", ""),
                                 "content": json.dumps(tb.alias(result), default=str)[:12000]})
    text, calls = _fallback(question, tb, locale)
    return {"answer": text, "source": "fallback", "tool_calls": calls}
