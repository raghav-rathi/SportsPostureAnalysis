"""Local-first access control for the studio (ServerAudit F-28, F-14, F-26).

The studio holds bowlers' videos (some of them juniors) and pain and soreness logs, so a web page the user happens
to visit must not be able to read or change it. The model is deliberately small:

1. **Trusted hosts.** Requests must name the studio by a loopback host (`localhost`, `127.0.0.1`, `::1`) or a host
   listed in `STUDIO_ALLOWED_HOSTS`. This blocks DNS-rebinding pages that point a hostile name at 127.0.0.1.
2. **Same origin only.** The bundled UI is served by the studio itself, so no CORS headers are sent. A request that
   carries an `Origin` from anywhere else is refused with 403, unless that origin is listed in
   `STUDIO_ALLOWED_ORIGINS` (for example a Vite dev server).
3. **Install token.** Each data folder gets a random token in `<data dir>/install_token` (file mode 0600). Every
   `POST`, `PUT`, `PATCH` and `DELETE` under `/api/` must send it in the `X-SPA-Token` header. The UI reads it from
   `GET /api/session/bootstrap`; a cross-site page cannot read that response because rule 2 refuses it and no CORS
   header allows it.
4. **Size limits.** Uploads above the cap are refused from `Content-Length` before any byte is stored, and JSON
   bodies above 5 MB are refused.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import secrets
from typing import Iterable, Optional, Set
from urllib.parse import urlsplit

from starlette.types import ASGIApp, Receive, Scope, Send

TOKEN_HEADER = "x-spa-token"
_LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}
_STATE_CHANGING = {"POST", "PUT", "PATCH", "DELETE"}
_UPLOAD_PATH_RE = re.compile(
    r"^/api/(?:sessions/[^/]+/(?:deliveries/upload|scan-video)|bowlers/[^/]+/(?:deliveries/upload|scan-video|sessions/live))$"
)
_VOICEOVER_PATH_RE = re.compile(r"^/api/deliveries/[^/]+/voiceover$")
JSON_BODY_LIMIT_BYTES = 5 * 1024 * 1024
VOICEOVER_LIMIT_BYTES = 200 * 1024 * 1024
_MULTIPART_SLACK_BYTES = 1024 * 1024  # form fields and part headers around the file


def load_or_create_install_token(data_root: Path) -> str:
    """Read the per-install token, creating it (mode 0600) on first run."""
    path = Path(data_root) / "install_token"
    if path.exists():
        tok = path.read_text(encoding="utf-8").strip()
        if len(tok) >= 32:
            return tok
    tok = secrets.token_urlsafe(32)
    tmp = path.with_suffix(".tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(tok)
    os.replace(tmp, path)
    return tok


def _split_env_list(raw: Optional[str]) -> Set[str]:
    return {item.strip() for item in (raw or "").split(",") if item.strip()}


def allowed_hosts_from_env() -> Set[str]:
    return set(_LOOPBACK_HOSTS) | {h.lower().strip("[]") for h in _split_env_list(os.environ.get("STUDIO_ALLOWED_HOSTS"))}


def allowed_origins_from_env() -> Set[str]:
    return {o.rstrip("/").lower() for o in _split_env_list(os.environ.get("STUDIO_ALLOWED_ORIGINS"))}


def _hostname_of(host_header: str) -> str:
    h = host_header.strip().lower()
    if h.startswith("["):
        return h[1:].split("]", 1)[0]
    if h.count(":") == 1:
        return h.split(":", 1)[0]
    return h


class StudioSecurityMiddleware:
    """Trusted-host, same-origin, install-token and body-size checks (pure ASGI, runs before routing)."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        token: str,
        allowed_hosts: Iterable[str],
        allowed_origins: Iterable[str],
        max_upload_bytes: int,
    ) -> None:
        self.app = app
        self.token = token
        self.allowed_hosts = {h.lower() for h in allowed_hosts}
        self.allowed_origins = {o.rstrip("/").lower() for o in allowed_origins}
        self.max_upload_bytes = int(max_upload_bytes)

    async def _reject(self, send: Send, status: int, code: str, message: str, hint: Optional[str]) -> None:
        body = json.dumps({"detail": {"code": code, "message": message, "hint": hint}}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                    (b"x-content-type-options", b"nosniff"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        host_header = headers.get("host", "")
        if _hostname_of(host_header) not in self.allowed_hosts:
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
                return
            await self._reject(
                send,
                403,
                "untrusted_host",
                "This studio only answers on its own address.",
                "Open it at http://127.0.0.1:<port>, or add this host name to STUDIO_ALLOWED_HOSTS.",
            )
            return
        if scope["type"] == "websocket":
            await self.app(scope, receive, send)
            return

        path: str = scope.get("path", "")
        method: str = scope.get("method", "GET").upper()
        origin = headers.get("origin")
        if origin is not None:
            o = origin.rstrip("/").lower()
            same_origin = urlsplit(o).netloc == host_header.lower() if o != "null" else False
            if not same_origin and o not in self.allowed_origins:
                await self._reject(
                    send,
                    403,
                    "foreign_origin",
                    "Requests from other websites are not allowed.",
                    "Use the studio page itself. Developers can list an origin in STUDIO_ALLOWED_ORIGINS.",
                )
                return
        elif path.startswith("/api/") and headers.get("sec-fetch-site") == "cross-site":
            await self._reject(send, 403, "foreign_origin", "Requests from other websites are not allowed.", None)
            return

        if method in _STATE_CHANGING and path.startswith("/api/"):
            sent = headers.get(TOKEN_HEADER, "")
            if not sent or not secrets.compare_digest(sent.encode("utf-8"), self.token.encode("utf-8")):
                await self._reject(
                    send,
                    403,
                    "bad_token",
                    "This change was refused because the studio token is missing or out of date.",
                    "Reload the studio page and try again.",
                )
                return
            length_raw = headers.get("content-length")
            if length_raw is None and "transfer-encoding" in headers:
                # A chunked body has no length to check up front; the bundled UI always sends one.
                await self._reject(send, 411, "length_required", "This request must say how large it is.",
                                   "Reload the studio page and try again.")
                return
            if length_raw and length_raw.isdigit():
                length = int(length_raw)
                if _UPLOAD_PATH_RE.match(path):
                    limit, what = self.max_upload_bytes, "upload"
                elif _VOICEOVER_PATH_RE.match(path):
                    limit, what = VOICEOVER_LIMIT_BYTES, "voice-over"
                else:
                    limit, what = JSON_BODY_LIMIT_BYTES, ""
                if length > (limit + _MULTIPART_SLACK_BYTES if what else limit):
                    hints = {
                        "upload": "Trim the clip around the delivery and try again.",
                        "voice-over": "Record a shorter lesson, or split it in two.",
                    }
                    await self._reject(
                        send,
                        413,
                        "too_large",
                        f"That {what} is larger than the {limit // (1024 * 1024)} MB limit." if what else "That request is too large.",
                        hints.get(what),
                    )
                    return

        async def send_with_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                hdrs = list(message.get("headers", []))
                names = {k.lower() for k, _ in hdrs}
                if b"x-content-type-options" not in names:
                    hdrs.append((b"x-content-type-options", b"nosniff"))
                if b"referrer-policy" not in names:
                    hdrs.append((b"referrer-policy", b"same-origin"))
                if b"x-frame-options" not in names:
                    hdrs.append((b"x-frame-options", b"SAMEORIGIN"))
                message = {**message, "headers": hdrs}
            await send(message)

        await self.app(scope, receive, send_with_headers)
