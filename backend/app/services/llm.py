"""Gemini access through LiteLLM (or Gemini's OpenAI-compatible endpoint).

Rules from the PRD: never in the planning/GPS loop; JSON response schema; Gemini explains, never decides;
rate limited + cached; prompts carry stop IDs and area names only (PII scrubbed as a safety net). Every
method returns None on any problem so callers fall back to deterministic templates (quota exhausted ≠ outage).
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from typing import Any

import httpx

from app.core.config import settings

log = logging.getLogger("app.llm")

_PHONE = re.compile(r"(?:\+?62|0)8\d[\d\s\-]{6,13}\d")
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
_HOUSE_NO = re.compile(r"\b(?:no\.?|nomor|blok)\s*[\w/-]+", re.IGNORECASE)


def scrub(text: str) -> str:
    text = _PHONE.sub("[phone]", text)
    text = _EMAIL.sub("[email]", text)
    return _HOUSE_NO.sub("[no]", text)


class _Bucket:
    def __init__(self, rpm: int):
        self.capacity = max(1, rpm)
        self.tokens = float(self.capacity)
        self.rate = self.capacity / 60.0
        self.ts = time.monotonic()
        self.lock = threading.Lock()

    def take(self) -> bool:
        with self.lock:
            now = time.monotonic()
            self.tokens = min(self.capacity, self.tokens + (now - self.ts) * self.rate)
            self.ts = now
            if self.tokens >= 1:
                self.tokens -= 1
                return True
            return False


class LLMClient:
    def __init__(self) -> None:
        self._buckets: dict[str, _Bucket] = {}
        self._cache: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()
        self._failures = 0
        self._open_until = 0.0
        self._client = httpx.Client(timeout=settings.llm_timeout_s)
        self.last_error: str | None = None

    # ------------------------------------------------------------------ state
    def available(self) -> bool:
        return bool(settings.llm_enabled and settings.llm_base_url) and time.monotonic() >= self._open_until

    def status(self) -> str:
        if not settings.llm_enabled:
            return "disabled"
        return "gemini" if self.available() else "degraded"

    def _bucket(self, model: str) -> _Bucket:
        with self._lock:
            if model not in self._buckets:
                self._buckets[model] = _Bucket(settings.llm_rpm)
            return self._buckets[model]

    def _cache_get(self, key: str):
        with self._lock:
            hit = self._cache.get(key)
            if hit and hit[0] > time.monotonic():
                return hit[1]
            return None

    def _cache_put(self, key: str, value) -> None:
        with self._lock:
            if len(self._cache) > 2000:
                self._cache.clear()
            self._cache[key] = (time.monotonic() + settings.llm_cache_ttl_s, value)

    def _record(self, ok: bool, err: str | None = None) -> None:
        with self._lock:
            if ok:
                self._failures = 0
                return
            self._failures += 1
            self.last_error = err
            if self._failures >= settings.llm_circuit_breaker_failures:
                self._open_until = time.monotonic() + settings.llm_circuit_breaker_cooldown_s
                self._failures = 0
                log.warning("LLM circuit open for %ss after errors: %s", settings.llm_circuit_breaker_cooldown_s, err)

    def _post(self, body: dict) -> dict | None:
        headers = {"Content-Type": "application/json"}
        if settings.llm_api_key:
            headers["Authorization"] = f"Bearer {settings.llm_api_key}"
        try:
            r = self._client.post(f"{settings.llm_base_url.rstrip('/')}/chat/completions", json=body, headers=headers)
            if r.status_code == 429:
                self._record(False, "quota exhausted (429)")
                return None
            r.raise_for_status()
            self._record(True)
            return r.json()
        except Exception as exc:
            self._record(False, str(exc)[:200])
            return None

    # ------------------------------------------------------------------ calls
    def chat_json(self, model: str, system: str, payload: dict, schema: dict, name: str,
                  temperature: float = 0.2) -> dict | None:
        if not self.available():
            return None
        user = scrub(json.dumps(payload, ensure_ascii=False, default=str))
        key = hashlib.sha256(f"{model}|{system}|{user}|{name}".encode()).hexdigest()
        cached = self._cache_get(key)
        if cached is not None:
            return cached
        if not self._bucket(model).take():
            return None
        body = {"model": model, "temperature": temperature,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "response_format": {"type": "json_schema",
                                    "json_schema": {"name": name, "schema": schema, "strict": True}}}
        resp = self._post(body)
        if resp is None:
            return None
        try:
            content = resp["choices"][0]["message"]["content"]
            data = json.loads(content) if isinstance(content, str) else content
        except (KeyError, IndexError, ValueError, TypeError):
            self._record(False, "unparseable response")
            return None
        self._cache_put(key, data)
        return data

    def chat_tools(self, model: str, messages: list[dict], tools: list[dict]) -> dict | None:
        """One function-calling turn. Returns the assistant message ({content, tool_calls}) or None."""
        if not self.available() or not self._bucket(model).take():
            return None
        safe = [{**m, "content": scrub(m["content"]) if isinstance(m.get("content"), str) else m.get("content")}
                for m in messages]
        resp = self._post({"model": model, "temperature": 0.1, "messages": safe, "tools": tools,
                           "tool_choice": "auto"})
        if resp is None:
            return None
        try:
            return resp["choices"][0]["message"]
        except (KeyError, IndexError, TypeError):
            return None


llm = LLMClient()
