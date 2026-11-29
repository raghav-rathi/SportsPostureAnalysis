"""Streaming multipart upload handling for the studio (ServerAudit F-06, F-10, F-14).

The request body is parsed as it arrives and the video part is written straight to a staging file inside the data
folder, so a too-large upload stops at the cap instead of first being spooled whole to the system temp folder.
Free disk space is checked before the first byte is stored. On any failure the staging file is removed; on success
it is renamed into place.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import json
from pathlib import Path
import shutil
import subprocess
from typing import Dict, Optional
import uuid

import cv2
from python_multipart.multipart import MultipartParser, parse_options_header
from starlette.requests import ClientDisconnect, Request

from .errors import api_error

ALLOWED_VIDEO_SUFFIXES = {".mp4", ".mov", ".mkv", ".avi", ".m4v", ".webm"}
_MAX_FIELD_BYTES = 256 * 1024
_MAX_FIELDS = 32


@dataclass
class ReceivedUpload:
    path: Optional[Path]
    filename: str
    size_bytes: int
    fields: Dict[str, str] = field(default_factory=dict)
    content_type: str = ""


def ensure_free_space(target_dir: Path, needed_bytes: int, reserve_mb: int) -> None:
    """Refuse work that would leave less than `reserve_mb` free on the data volume."""
    target_dir.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(str(target_dir)).free
    if free - int(needed_bytes) < reserve_mb * 1024 * 1024:
        free_mb = free // (1024 * 1024)
        raise api_error(
            507,
            "disk_full",
            f"Not enough free disk space to store this clip ({free_mb} MB free).",
            "Delete old clips or free up space on this computer, then try again.",
        )


async def receive_multipart_upload(
    request: Request,
    *,
    staging_dir: Path,
    max_bytes: int,
    reserve_mb: int,
    file_field: str = "video",
    file_required: bool = True,
    allowed_suffixes: Optional[Dict[str, str]] = None,
    too_large_hint: str = "Trim the clip around the delivery and try again.",
) -> ReceivedUpload:
    """Stream a multipart body: the `file_field` part goes to a staging file, the other parts become text fields.

    `allowed_suffixes` maps an accepted file suffix to the plain list shown when a different one is sent; the
    default accepts the video containers."""
    suffixes = allowed_suffixes or {s: "an MP4, MOV, M4V, MKV, AVI or WebM video" for s in ALLOWED_VIDEO_SUFFIXES}
    ctype, params = parse_options_header(request.headers.get("content-type", ""))
    boundary = params.get(b"boundary")
    if ctype != b"multipart/form-data" or not boundary:
        raise api_error(415, "not_multipart", "Send the clip as a multipart form upload.", "Use the upload form in the studio.")

    length_raw = request.headers.get("content-length", "")
    expected = int(length_raw) if length_raw.isdigit() else max_bytes
    if expected > max_bytes + 1024 * 1024:
        raise api_error(413, "too_large", f"That upload is larger than the {max_bytes // (1024 * 1024)} MB limit.",
                        too_large_hint)
    staging_dir.mkdir(parents=True, exist_ok=True)
    ensure_free_space(staging_dir, expected * 2, reserve_mb)

    part_path = staging_dir / f".incoming-{uuid.uuid4().hex[:12]}.part"
    state: Dict[str, object] = {
        "header_field": b"",
        "header_value": b"",
        "headers": {},
        "name": None,
        "filename": None,
        "buf": bytearray(),
        "file_bytes": 0,
        "fh": None,
        "file_seen": False,
        "suffix": ".mp4",
    }
    fields: Dict[str, str] = {}

    def on_part_begin() -> None:
        state["headers"] = {}
        state["name"] = None
        state["filename"] = None
        state["buf"] = bytearray()

    def on_header_field(data: bytes, start: int, end: int) -> None:
        state["header_field"] = bytes(state["header_field"]) + data[start:end]  # type: ignore[operator]

    def on_header_value(data: bytes, start: int, end: int) -> None:
        state["header_value"] = bytes(state["header_value"]) + data[start:end]  # type: ignore[operator]

    def on_header_end() -> None:
        hdrs = state["headers"]
        assert isinstance(hdrs, dict)
        hdrs[bytes(state["header_field"]).lower()] = bytes(state["header_value"])  # type: ignore[arg-type]
        state["header_field"] = b""
        state["header_value"] = b""

    def on_headers_finished() -> None:
        hdrs = state["headers"]
        assert isinstance(hdrs, dict)
        _, opts = parse_options_header(hdrs.get(b"content-disposition", b""))
        name = opts.get(b"name", b"").decode("utf-8", "replace")
        fname = opts.get(b"filename")
        state["name"] = name
        if name == file_field and fname is not None:
            if state["file_seen"]:
                raise api_error(400, "bad_request", "Send one file per upload.", None)
            filename = fname.decode("utf-8", "replace")
            suffix = Path(filename).suffix.lower() or (".mp4" if ".mp4" in suffixes else next(iter(suffixes)))
            if suffix not in suffixes:
                raise api_error(
                    415,
                    "unsupported_video",
                    f"Files of type '{suffix}' are not supported.",
                    f"Upload {next(iter(suffixes.values()))}.",
                )
            state["filename"] = filename
            state["suffix"] = suffix
            state["content_type"] = hdrs.get(b"content-type", b"").decode("latin-1").split(";")[0].strip().lower()
            state["file_seen"] = True
            state["fh"] = part_path.open("wb")
        elif len(fields) >= _MAX_FIELDS:
            raise api_error(400, "bad_request", "The upload form has too many fields.", None)

    def on_part_data(data: bytes, start: int, end: int) -> None:
        chunk = data[start:end]
        fh = state["fh"]
        if fh is not None and state["filename"] is not None:
            n = int(state["file_bytes"]) + len(chunk)  # type: ignore[arg-type]
            if n > max_bytes:
                raise api_error(413, "too_large", f"That upload is larger than the {max_bytes // (1024 * 1024)} MB limit.",
                                too_large_hint)
            state["file_bytes"] = n
            fh.write(chunk)  # type: ignore[union-attr]
        else:
            buf = state["buf"]
            assert isinstance(buf, bytearray)
            if len(buf) + len(chunk) > _MAX_FIELD_BYTES:
                raise api_error(413, "too_large", f"The form field '{state['name']}' is too large.", None)
            buf.extend(chunk)

    def on_part_end() -> None:
        fh = state["fh"]
        if fh is not None and state["filename"] is not None:
            fh.close()  # type: ignore[union-attr]
            state["fh"] = None
            state["filename_final"] = state["filename"]
            state["filename"] = None
        elif state["name"]:
            buf = state["buf"]
            assert isinstance(buf, bytearray)
            fields[str(state["name"])] = buf.decode("utf-8", "replace")

    parser = MultipartParser(
        boundary,
        callbacks={
            "on_part_begin": on_part_begin,
            "on_part_data": on_part_data,
            "on_part_end": on_part_end,
            "on_header_field": on_header_field,
            "on_header_value": on_header_value,
            "on_header_end": on_header_end,
            "on_headers_finished": on_headers_finished,
        },
    )
    try:
        async for chunk in request.stream():
            if chunk:
                parser.write(chunk)
        parser.finalize()
    except ClientDisconnect:
        _cleanup(state, part_path)
        raise api_error(400, "upload_interrupted", "The upload was interrupted.", "Check the connection and try again.")
    except Exception:
        _cleanup(state, part_path)
        raise

    total = int(state["file_bytes"])  # type: ignore[arg-type]
    if not state["file_seen"]:
        _cleanup(state, part_path)
        if file_required:
            raise api_error(400, "no_video", "No video file was attached.", "Choose a clip and upload it again.")
        return ReceivedUpload(path=None, filename="", size_bytes=0, fields=fields)
    if total == 0:
        _cleanup(state, part_path)
        raise api_error(400, "empty_video", "The uploaded video file is empty.", "Export the clip again and retry.")
    final = part_path.with_name(f".incoming-{uuid.uuid4().hex[:12]}{state['suffix']}")
    part_path.replace(final)
    return ReceivedUpload(path=final, filename=str(state.get("filename_final") or final.name), size_bytes=total,
                          fields=fields, content_type=str(state.get("content_type") or ""))


def _cleanup(state: Dict[str, object], part_path: Path) -> None:
    fh = state.get("fh")
    if fh is not None:
        try:
            fh.close()  # type: ignore[union-attr]
        except Exception:
            pass
    part_path.unlink(missing_ok=True)


def validate_video_file(path: Path) -> None:
    """Check that a file really holds a decodable video stream before any work starts (F-10)."""
    # The ffprobe check (when ffprobe exists) restricts demuxers to local files; the decode check proves a frame reads.
    ok = True
    if shutil.which("ffprobe"):
        try:
            out = subprocess.run(
                [
                    "ffprobe", "-v", "error", "-protocol_whitelist", "file",
                    "-select_streams", "v:0", "-show_entries", "stream=codec_type,width,height",
                    "-of", "json", str(path),
                ],
                capture_output=True,
                text=True,
                timeout=20,
                check=False,
            )
            streams = (json.loads(out.stdout or "{}").get("streams") or []) if out.returncode == 0 else []
            ok = any(s.get("codec_type") == "video" and int(s.get("width") or 0) > 0 for s in streams)
        except (subprocess.TimeoutExpired, ValueError):
            ok = False
    if ok:
        cap = cv2.VideoCapture(str(path))
        try:
            ok = bool(cap.isOpened()) and bool(cap.read()[0])
        finally:
            cap.release()
    if not ok:
        raise api_error(
            415,
            "not_a_video",
            "We couldn't read video frames from that file.",
            "Export a standard MP4 or MOV clip from your camera roll and try again.",
        )
