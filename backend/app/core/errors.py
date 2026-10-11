"""Uniform error envelope: {"error": {"code", "message", "details"}} (docs/API.md §0)."""
from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.i18n import t

log = logging.getLogger("app.errors")


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str | None = None, details: Any = None, **fmt):
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.fmt = fmt

    def render_message(self) -> str:
        return self.message or t(self.code, **self.fmt)


def not_found(what: str | None = None) -> AppError:
    return AppError(404, "not_found", details={"entity": what} if what else None)


def forbidden(msg: str | None = None) -> AppError:
    return AppError(403, "forbidden", msg)


def bad_request(msg: str, code: str = "bad_request", details: Any = None) -> AppError:
    return AppError(400, code, msg, details)


def conflict(code: str = "conflict", msg: str | None = None, details: Any = None) -> AppError:
    return AppError(409, code, msg, details)


def unprocessable(msg: str, fields: list[dict] | None = None, code: str = "validation_error") -> AppError:
    return AppError(422, code, msg, {"fields": fields or []})


def _envelope(status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    body: dict[str, Any] = {"error": {"code": code, "message": message}}
    if details is not None:
        body["error"]["details"] = details
    return JSONResponse(status_code=status, content=body)


_STATUS_CODES = {400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "bad_request",
                 409: "conflict", 413: "payload_too_large", 422: "validation_error", 429: "rate_limited",
                 503: "dependency_unavailable"}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        return _envelope(exc.status, exc.code, exc.render_message(), exc.details)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        fields = []
        for e in exc.errors():
            loc = [str(p) for p in e.get("loc", ()) if p not in ("body", "query", "path")]
            fields.append({"loc": loc, "msg": e.get("msg", "invalid")})
        return _envelope(422, "validation_error", t("validation_error"), {"fields": fields})

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException):
        code = _STATUS_CODES.get(exc.status_code, "error")
        msg = exc.detail if isinstance(exc.detail, str) and exc.detail not in ("Not Found", "Method Not Allowed") else t(code)
        return _envelope(exc.status_code, code, msg)

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception):  # pragma: no cover - safety net
        log.exception("unhandled error: %s", exc)
        return _envelope(500, "internal_error", t("internal_error"))
