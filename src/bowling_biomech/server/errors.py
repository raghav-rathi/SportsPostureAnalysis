"""Structured API errors for the studio server.

Every error the studio returns has the shape `{"detail": {"code", "message", "hint"}}`, so the UI can show a plain
sentence and a fix. Validation errors add `fields` (one entry per bad field); some errors add `reasons`.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Type

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import BaseModel, ValidationError

_STATUS_CODES: Dict[int, str] = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    410: "gone",
    413: "too_large",
    415: "unsupported_media",
    422: "invalid_input",
    429: "too_many_requests",
    500: "internal_error",
    502: "engine_failed",
    503: "engine_unavailable",
    504: "engine_timeout",
    507: "disk_full",
}

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]+")


class ApiError(HTTPException):
    """An HTTPException whose detail is always `{code, message, hint}` plus optional extra keys (for example `reasons`)."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        hint: Optional[str] = None,
        extra: Optional[Dict[str, Any]] = None,
    ) -> None:
        detail: Dict[str, Any] = {"code": code, "message": message, "hint": hint, **(extra or {})}
        super().__init__(status_code=status_code, detail=detail)
        self.code = code
        self.message = message
        self.hint = hint
        self.extra = dict(extra or {})

    def as_dict(self) -> Dict[str, Any]:
        return {"code": self.code, "message": self.message, "hint": self.hint, **self.extra}


def api_error(
    status: int, code: str, message: str, hint: Optional[str] = None, extra: Optional[Dict[str, Any]] = None
) -> ApiError:
    return ApiError(status, code, message, hint, extra)


def sanitize_label(text: str, max_len: int = 200) -> str:
    """Collapse control characters and newlines to single spaces (CSV and log injection, F-23)."""
    cleaned = _CONTROL_CHARS_RE.sub(" ", str(text or ""))
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned[:max_len]


def _detail_body(status_code: int, detail: Any) -> Dict[str, Any]:
    if isinstance(detail, dict) and "code" in detail and "message" in detail:
        return {"hint": None, **detail}
    message = str(detail) if detail else "Request failed."
    return {"code": _STATUS_CODES.get(status_code, "error"), "message": message, "hint": None}


def _field_path(loc: Any) -> str:
    parts = [str(p) for p in (loc or []) if p not in ("body", "query", "path", "form")]
    return ".".join(parts) or "request"


def validation_detail(errors: List[Dict[str, Any]]) -> Dict[str, Any]:
    fields = [{"field": _field_path(e.get("loc")), "problem": str(e.get("msg", "invalid value"))} for e in errors]
    names = ", ".join(sorted({f["field"] for f in fields})) or "request"
    return {
        "code": "invalid_input",
        "message": f"Some values were not accepted: {names}.",
        "hint": "Check the highlighted fields and try again.",
        "fields": fields,
    }


def parse_form(model: Type[BaseModel], fields: Dict[str, str]) -> Any:
    """Validate multipart text fields with a pydantic model (empty strings count as not given); 422 on failure."""
    clean = {k: (None if v == "" else v) for k, v in fields.items()}
    try:
        return model.model_validate(clean)
    except ValidationError as exc:
        detail = validation_detail(list(exc.errors()))
        raise ApiError(422, detail["code"], detail["message"], detail["hint"], {"fields": detail["fields"]}) from exc


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(StarletteHTTPException)
    async def _http_exc(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": _detail_body(exc.status_code, exc.detail)},
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_exc(_: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(status_code=422, content={"detail": validation_detail(list(exc.errors()))})

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=500,
            content={
                "detail": {
                    "code": "internal_error",
                    "message": "Something went wrong on the studio server.",
                    "hint": "Try again. If it keeps happening, restart the studio and check its console output.",
                }
            },
        )
