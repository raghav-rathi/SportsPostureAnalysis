"""Local-first FastAPI coaching studio server.

What it serves:
- A SQLite store of bowlers, sessions, deliveries, notes, drawings, workload logs and background jobs (`db.py`).
- Sample deliveries seeded once, additively, and never written over user data (`recompute.seed_demo_session`).
- Video ingest as persisted background jobs (`jobs.py`): upload, net-session scan and import, two-phone fusion, live
  sessions and re-tracking return `202 {job_id}` at once; poll `GET /api/jobs/{id}`, cancel with
  `POST /api/jobs/{id}/cancel`. Calls to the 3D pose engine go through one GPU queue.
- Instant CPU recompute after calibration, frame-rate, arm and event edits.
- The built web UI (`web/dist`), or a page explaining how to build it.

Security model (see `security.py`): loopback hosts only unless listed in `STUDIO_ALLOWED_HOSTS`, no cross-origin
access unless listed in `STUDIO_ALLOWED_ORIGINS`, and a per-install token in the `X-SPA-Token` header on every
state-changing request. The UI gets the token from `GET /api/session/bootstrap`.

Every error is `{"detail": {"code", "message", "hint"}}`.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
import hashlib
import io
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import threading
import time
from typing import Annotated, Any, Callable, Dict, List, Literal, Optional, Tuple
import uuid

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
import numpy as np
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError, field_validator

from ..archetypes import get_reference_archetypes
from ..constants import JOINT_IDX, MCC_PITCH_LANDMARKS_M, SMPL24_JOINTS
from ..gpu_worker.npz_contract import tracking_npz_fields
from ..schemas import (
    BiomechanicalFactSheet,
    BowlingArm,
    CoachingStory,
    DeliveryCardSummary,
    PitchCalibration,
    VideoAudit,
    WorkloadContext,
)
from ..pipeline import finalize_pose_cache
from ..spell_analytics import compute_spell_analytics
from ..stage0_audit import analyze_frame_cadence, audit_video
from ..stage0_net_clipper import scan_net_session_video
from ..stage1_pitch_calibration import (
    auto_detect_two_wickets,
    calibrate_from_mcc_landmarks,
    transform_cam_to_pitch_world,
    world_up_from_calibration,
)
from ..stage2_ball_release import estimate_ball_release_speed_video
from ..stage2_dual_sync_fusion import (
    assess_sync_quality,
    fuse_dual_view_3d_trajectories,
    synchronize_dual_view_trajectories,
)
from ..stage5_evaluator import build_compare_story, hydrate_coaching_story
from ..stage6_coach_copilot import ask_grounded_coach
from ..stage6_stroboscopic import render_stroboscopic_jpeg
from ..stage6_visualizer import render_truthful_breakdown_reel_9x16
from ..workload_acwr import check_local_date, compute_bowler_workload_analytics
from .db import StudioDatabase
from .errors import ApiError, api_error, install_error_handlers, parse_form, sanitize_label, validation_detail
from .jobs import JobCancelled, JobContext, JobManager
from .recompute import (
    build_telemetry_v2,
    compute_session_comparison,
    project_mcc_wireframe_2d,
    recompute_delivery_cpu,
    seed_demo_session,
)
from .routes_v6 import add_compare_changes, build_v6_router, delivery_extras
from .security import (
    StudioSecurityMiddleware,
    allowed_hosts_from_env,
    allowed_origins_from_env,
    load_or_create_install_token,
)
from .store_v6 import bowler_profile, pop_note_media, purge_expired, update_bowler_profile
from .uploads import ReceivedUpload, ensure_free_space, receive_multipart_upload, validate_video_file
from .video_proxy import (
    FrameOutOfRange,
    build_all_intra_scrub_proxy,
    extract_proxy_frame_jpeg,
    file_signature,
    probe_video_metadata,
    render_synthetic_proxy_video,
    slice_video_segment,
    snap_frame_width,
)

logger = logging.getLogger("bowling_biomech.studio")

API_VERSION = "6.0.0"
REPO_ROOT = Path(__file__).resolve().parents[3]
PROXY_FPS = 30.0
DEFAULT_PITCH_LENGTH_M = 20.12
_ANCHOR_HINT = "Tap the middle of the bowler's body on a frame where the bowler is visible."
_SCAN_ID_RE = re.compile(r"^scan_[a-f0-9]{10}$")
_LIVE_PRE_S = 3.0
_LIVE_POST_S = 1.5
_ORPHAN_DIR_AGE_S = 3600.0
_VIEW_MAP = {
    "side_on": "side_on",
    "rear_on": "behind",
    "front_on": "front_on",
    "oblique": "oblique",
    "dual_fused": "fused",
    "unknown": "unknown",
}


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, str(default)))
    except ValueError:
        return default


LEGACY_DATA_DIR = Path("data") / "studio"


def resolve_data_root() -> Tuple[Path, str]:
    """Pick the data folder and say why: `("env" | "legacy" | "default")`.

    1. `STUDIO_DATA_DIR` when set.
    2. `./data/studio` when `./data/studio/studio.db` already exists in the working directory (older installs), so an
       update never opens an empty library.
    3. Otherwise the per-user folder `~/.sportsposture/studio`.
    """
    env = os.environ.get("STUDIO_DATA_DIR", "").strip()
    if env:
        return Path(env).expanduser(), "env"
    legacy = Path.cwd() / LEGACY_DATA_DIR
    if (legacy / "studio.db").exists():
        return legacy, "legacy"
    return Path.home() / ".sportsposture" / "studio", "default"


def legacy_data_notice(root: Path) -> str:
    return (
        f"Using the existing studio data in {root} (older default). To move it to the per-user folder, stop the studio "
        f"and run: mkdir -p ~/.sportsposture && mv {root} ~/.sportsposture/studio (or set STUDIO_DATA_DIR={root})."
    )


def web_dist_dir() -> Path:
    env = os.environ.get("STUDIO_WEB_DIST", "").strip()
    return Path(env).expanduser() if env else REPO_ROOT / "web" / "dist"


# ---- request models ------------------------------------------------------------------------------------------

Arm = Literal["right", "left"]
ViewHint = Literal["side_on", "behind", "front_on", "oblique", "unknown"]


def _check_landmarks(value: Optional[Dict[str, List[float]]]) -> Optional[Dict[str, List[float]]]:
    if value is None:
        return None
    unknown = sorted(set(value) - set(MCC_PITCH_LANDMARKS_M))
    if unknown:
        raise ValueError(f"unknown landmark names: {', '.join(unknown)}")
    if len(value) < 4:
        raise ValueError("tap at least 4 pitch landmarks")
    out: Dict[str, List[float]] = {}
    for key, pt in value.items():
        if len(pt) != 2 or not all(math.isfinite(float(c)) and abs(float(c)) <= 20000.0 for c in pt):
            raise ValueError(f"landmark '{key}' must be two finite pixel coordinates")
        out[key] = [float(pt[0]), float(pt[1])]
    return out


LandmarkMap = Annotated[Dict[str, List[float]], AfterValidator(_check_landmarks)]
Fps = Annotated[float, Field(ge=1.0, le=1000.0)]
PitchLength = Annotated[float, Field(ge=14.0, le=20.12)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreateSessionRequest(_Strict):
    bowler_id: Optional[str] = Field(default=None, max_length=64)
    bowler_name: Optional[str] = Field(default=None, max_length=120)
    bowling_arm: Arm = "right"
    age_band: str = Field(default="adult", max_length=32)
    title: str = Field(..., min_length=1, max_length=200)
    notes: str = Field(default="", max_length=2000)


class ScanClipItem(_Strict):
    start_frame: int = Field(..., ge=0, le=10_000_000)
    end_frame: Optional[int] = Field(default=None, ge=1, le=10_000_000)
    label: str = Field(default="Net clip", min_length=1, max_length=160)


class ImportFromScanRequest(_Strict):
    scan_id: str = Field(..., max_length=40)
    clips: List[ScanClipItem] = Field(..., min_length=1, max_length=30)
    bowling_arm: Optional[Arm] = None
    capture_fps_override: Optional[Fps] = None
    mcc_landmarks_px: Optional[LandmarkMap] = None
    pitch_length_m: Optional[PitchLength] = None


class RetrackBowlerRequest(_Strict):
    anchor_xy_norm: Optional[Tuple[Annotated[float, Field(ge=0.0, le=1.0)], Annotated[float, Field(ge=0.0, le=1.0)]]] = None
    anchor_frame_idx: Optional[int] = Field(default=None, ge=0, le=10_000_000)


class TwoWicketsPx(_Strict):
    h_near_px: float = Field(..., gt=0.0, le=20000.0)
    base_near_y_px: float = Field(..., ge=-20000.0, le=20000.0)
    h_far_px: float = Field(..., gt=0.0, le=20000.0)
    base_far_y_px: float = Field(..., ge=-20000.0, le=20000.0)


class RecomputeRequest(_Strict):
    """Partial update of a delivery's overrides.

    Merge rule (the client must apply the same rule, or simply replace its copy with the `overrides` echoed back):
    1. Keys listed in `reset` are removed first.
    2. A field present in the body replaces the stored value; `null` removes it. Absent fields keep their value.
    3. `event_overrides` merges per event: each event key replaces that event, `null` removes that event's nudge.
    """

    mcc_landmarks_px: Optional[LandmarkMap] = None
    two_wickets_px: Optional[TwoWicketsPx] = None
    capture_fps_override: Optional[Fps] = None
    bowling_arm: Optional[Arm] = None
    event_overrides: Optional[
        Dict[Literal["bfc_frame", "ffc_frame", "uah_frame", "br_frame", "ft_frame"], Optional[float]]
    ] = None
    workload: Optional[Dict[str, Any]] = None
    enable_pan_tracking: Optional[bool] = None
    pan_anchor_frame: Optional[int] = Field(default=None, ge=0)
    # Pitch length the marked crease corners and stump bases belong to (junior pitches, 16 to 22 yd)
    pitch_length_m: Optional[PitchLength] = None
    reset: List[
        Literal[
            "mcc_landmarks_px",
            "two_wickets_px",
            "capture_fps_override",
            "bowling_arm",
            "event_overrides",
            "workload",
            "enable_pan_tracking",
            "pan_anchor_frame",
            "pitch_length_m",
        ]
    ] = Field(default_factory=list, max_length=9)


class PreviewCalibrationRequest(_Strict):
    mcc_landmarks_px: LandmarkMap
    pitch_length_m: Optional[PitchLength] = None


class ConfirmFpsRequest(_Strict):
    """The rate the clip was filmed at (the answer to "What frame rate was it filmed at?")."""

    capture_fps: Annotated[float, Field(ge=10.0, le=1000.0)]


class CoachAskRequest(_Strict):
    question: str = Field(..., min_length=1, max_length=1000)
    use_external_llm: bool = False


class DualFuseRequest(_Strict):
    delivery_id_a: str = Field(..., max_length=64)
    delivery_id_b: str = Field(..., max_length=64)
    label: str = Field(default="Two-phone 3D ball", min_length=1, max_length=200)


class WorkloadLogRequest(_Strict):
    log_date: date
    deliveries_count: int = Field(..., ge=0, le=500)
    session_type: str = Field(default="net", min_length=1, max_length=40, pattern=r"^[A-Za-z0-9 _-]+$")
    notes: str = Field(default="", max_length=2000)
    rpe: Optional[int] = Field(default=None, ge=1, le=10)
    max_spell_balls: Optional[int] = Field(default=None, ge=0, le=300)
    soreness_lumbar: Optional[int] = Field(default=None, ge=0, le=10)
    fatigue_level: Optional[int] = Field(default=None, ge=1, le=10)
    pain_when_bowling: bool = False
    spells: Optional[int] = Field(default=None, ge=0, le=20)
    intensity: Optional[Literal["light", "medium", "hard"]] = None

    @field_validator("log_date")
    @classmethod
    def _not_in_future(cls, v: date) -> date:
        if v > datetime.now(timezone.utc).date() + timedelta(days=1):
            raise ValueError("the date cannot be in the future")
        return v


class SaveAnnotationsRequest(_Strict):
    annotations: List[Dict[str, Any]] = Field(default_factory=list, max_length=500)

    @field_validator("annotations")
    @classmethod
    def _bounded(cls, v: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        if len(json.dumps(v)) > 1_000_000:
            raise ValueError("drawings are larger than 1 MB")
        return v


class CreateNoteRequest(_Strict):
    frame_idx: Optional[int] = Field(default=None, ge=0, le=10_000_000)
    timestamp_s: Optional[float] = Field(default=None, ge=0.0, le=86400.0)
    tag: str = Field(default="observation", max_length=40)
    body: str = Field(..., min_length=1, max_length=2000)


class CreateBowlerRequest(_Strict):
    name: str = Field(..., min_length=1, max_length=120)
    bowling_arm: Arm = "right"
    age_band: str = Field(default="adult", max_length=32)
    height_m: Optional[float] = Field(default=None, ge=0.9, le=2.3)


class UploadForm(_Strict):
    label: str = Field(default="Uploaded ball", min_length=1, max_length=200)
    start_frame: int = Field(default=0, ge=0, le=10_000_000)
    end_frame: Optional[int] = Field(default=None, ge=1, le=10_000_000)
    capture_fps_override: Optional[Fps] = None
    bowling_arm: Optional[Arm] = None
    mcc_landmarks_json: Optional[LandmarkMap] = None
    pitch_length_m: Optional[PitchLength] = None
    view_hint: Optional[ViewHint] = None

    @field_validator("mcc_landmarks_json", mode="before")
    @classmethod
    def _parse_json(cls, v: Any) -> Any:
        if v is None or v == "":
            return None
        if isinstance(v, str):
            try:
                return json.loads(v)
            except ValueError as exc:
                raise ValueError("landmarks must be valid JSON") from exc
        return v

    @field_validator("end_frame")
    @classmethod
    def _after_start(cls, v: Optional[int], info: Any) -> Optional[int]:
        start = info.data.get("start_frame", 0)
        if v is not None and v <= start:
            raise ValueError("end_frame must be after start_frame")
        return v


class LiveMark(_Strict):
    t_s: float = Field(..., ge=0.0, le=4 * 3600.0)


class LiveSessionForm(_Strict):
    marks_json: List[LiveMark] = Field(..., min_length=1, max_length=60)
    fps_hint: Optional[Fps] = None
    view_hint: Optional[ViewHint] = None
    label: str = Field(default="Live ball", min_length=1, max_length=160)
    bowling_arm: Optional[Arm] = None
    pitch_length_m: Optional[PitchLength] = None

    @field_validator("marks_json", mode="before")
    @classmethod
    def _parse_marks(cls, v: Any) -> Any:
        if isinstance(v, str):
            try:
                return json.loads(v)
            except ValueError as exc:
                raise ValueError("marks must be valid JSON") from exc
        return v


# ---- helpers -------------------------------------------------------------------------------------------------

def _read_dotenv_optional() -> Dict[str, str]:
    """Read pose-engine settings (`GPU_WORKER_URL`, `NLF_MODEL_PATH`) from the repo `.env` if present."""
    env_file = REPO_ROOT / ".env"
    if not env_file.exists():
        return {}
    out: Dict[str, str] = {}
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            k = k.strip()
            if k in ("GPU_WORKER_URL", "NLF_MODEL_PATH"):
                out[k] = v.strip().strip("'\"")
    except OSError:
        pass
    return out


def _job_error_from_exception(exc: Exception) -> Dict[str, Any]:
    """Plain-language job error with a fix (F-05)."""
    if isinstance(exc, ApiError):
        return exc.as_dict()
    logger.exception("Studio job failed", exc_info=exc)
    low = str(exc).lower()
    if "no frames" in low or "could not open" in low or "decode" in low:
        return {
            "code": "not_a_video",
            "message": "We couldn't read video frames from that file.",
            "hint": "Export a standard MP4 or MOV clip from your camera roll and try again.",
        }
    return {
        "code": "analysis_failed",
        "message": "We couldn't complete analysis on this clip.",
        "hint": "Make sure the bowler's whole body stays in frame from run-up through release, then try again.",
    }


def _csv_cell(value: Any) -> Any:
    """Neutralise spreadsheet formulas in text cells (F-23); numbers pass through unchanged."""
    if isinstance(value, str):
        text = sanitize_label(value, max_len=2000)
        if text[:1] in ("=", "+", "-", "@", "\t", "\r"):
            return "'" + text
        return text
    return value


def _calibration_failed(exc: Exception) -> ApiError:
    return api_error(
        422,
        "calibration_failed",
        "The pitch calibration could not be solved from those points.",
        "Check that each tap sits on the named crease corner or stump, then try again.",
    )


def _calibrate_landmarks(
    lm: Optional[Dict[str, List[float]]], width: int, height: int, pitch_length_m: float
) -> Optional[PitchCalibration]:
    if not lm:
        return None
    for key, (x, y) in lm.items():
        if not (-0.5 * width <= x <= 1.5 * width and -0.5 * height <= y <= 1.5 * height):
            raise api_error(422, "invalid_input", f"The point for '{key}' is outside the video frame.",
                            "Tap the landmarks on the video frame itself.")
    lm_map = {k: (float(v[0]), float(v[1])) for k, v in lm.items()}
    try:
        return calibrate_from_mcc_landmarks(lm_map, width, height, pitch_length_m=pitch_length_m)
    except ApiError:
        raise
    except Exception as exc:
        raise _calibration_failed(exc) from exc


@dataclass
class IngestOptions:
    source: str
    start_frame: int = 0
    end_frame: Optional[int] = None
    capture_fps_override: Optional[float] = None
    bowling_arm: Optional[str] = None
    mcc_landmarks_px: Optional[Dict[str, List[float]]] = None
    pitch_length_m: float = DEFAULT_PITCH_LENGTH_M
    view_hint: Optional[str] = None
    extra_inputs: Dict[str, Any] = field(default_factory=dict)


_REQUIRED_NPZ_KEYS = ("joints3d_cam_m", "joints2d_px", "joint_uncertainties_m", "joint_in_frame", "valid_mask")


def _validate_pose_npz(path: Path) -> Tuple[int, Optional[VideoAudit]]:
    """Check the pose engine's NPZ before anything uses it; return (frame count, the engine's own audit if sent)."""
    bad = api_error(
        502,
        "engine_bad_output",
        "The pose engine returned results we could not read.",
        "Try again. If it repeats, restart the GPU worker.",
    )
    try:
        z = np.load(path, allow_pickle=False)
        missing = [k for k in _REQUIRED_NPZ_KEYS if k not in z]
        if missing:
            raise bad
        j3 = z["joints3d_cam_m"]
        n = int(j3.shape[0])
        shapes_ok = (
            j3.ndim == 3 and j3.shape[1:] == (24, 3)
            and z["joints2d_px"].shape == (n, 24, 2)
            and z["joint_uncertainties_m"].shape == (n, 24)
            and z["joint_in_frame"].shape == (n, 24)
            and z["valid_mask"].shape == (n,)
        )
        if not shapes_ok or n < 5:
            raise bad
        worker_audit = None
        if "audit_json" in z and str(z["audit_json"]).strip():
            try:
                worker_audit = VideoAudit.model_validate_json(str(z["audit_json"]))
            except ValidationError:
                worker_audit = None
        return n, worker_audit
    except ApiError:
        raise
    except Exception as exc:
        raise bad from exc


class WorkerMonitor:
    """Cached GPU worker health (F-11, F-12). Status is one of cold, loading, ready, busy, error."""

    def __init__(self, url: str, jobs: JobManager, ttl_s: float = 5.0, timeout_s: float = 3.0) -> None:
        self.url = url
        self.jobs = jobs
        self.ttl_s = ttl_s
        self.timeout_s = timeout_s
        self._lock = threading.Lock()
        self._cache: Optional[Dict[str, Any]] = None
        self._at = 0.0

    def _probe(self) -> Dict[str, Any]:
        import httpx

        base = {"configured": True, "busy": False, "queue_depth": 0, "model_sha256": None, "code_version": None}
        try:
            r = httpx.get(f"{self.url}/health", timeout=self.timeout_s)
        except httpx.TimeoutException:
            if self.jobs.gpu_active:
                return {**base, "status": "busy", "message": "The GPU engine is busy with a clip."}
            return {**base, "status": "error", "message": "The GPU engine did not answer within 3 seconds."}
        except Exception:
            return {**base, "status": "error", "message": "The GPU engine is not reachable."}
        try:
            body = r.json()
        except ValueError:
            body = {}
        ws = str(body.get("status", ""))
        out = {
            **base,
            "busy": bool(body.get("busy", False)),
            "queue_depth": int(body.get("queue_depth", 0) or 0),
            "model_sha256": body.get("model_sha256"),
            "code_version": body.get("code_version"),
        }
        if r.status_code == 200 and ws == "warm":
            if out["busy"]:
                return {**out, "status": "busy", "message": "The GPU engine is busy with a clip."}
            return {**out, "status": "ready", "message": "The GPU engine is ready."}
        if ws == "loading":
            return {**out, "status": "loading", "message": "The GPU engine is loading its model (about a minute)."}
        if ws == "error" or body.get("load_error"):
            return {**out, "status": "error", "message": "The GPU engine could not load its model.",
                    "load_error": str(body.get("load_error") or "")[:300]}
        if ws == "cold":
            return {**out, "status": "cold", "message": "The GPU engine is running but has no model loaded."}
        return {**out, "status": "error", "message": f"The GPU engine answered with HTTP {r.status_code}."}

    def status(self) -> Dict[str, Any]:
        if not self.url:
            return {"configured": False, "status": "cold", "message": "No GPU engine is configured.", "busy": False,
                    "queue_depth": 0}
        now = time.monotonic()
        if self._cache is None or now - self._at > self.ttl_s:
            if self._lock.acquire(blocking=self._cache is None):
                try:
                    self._cache = self._probe()
                    self._at = time.monotonic()
                finally:
                    self._lock.release()
        snap = dict(self._cache or {"configured": True, "status": "loading", "message": "Checking the GPU engine."})
        depth = self.jobs.gpu_queue_depth
        if self.jobs.gpu_active and snap["status"] == "ready":
            snap["status"] = "busy"
            snap["message"] = "The GPU engine is busy with a clip."
        snap["queue_depth"] = max(int(snap.get("queue_depth") or 0), depth)
        return snap


class _StudioStatic(StaticFiles):
    """Hashed build assets are immutable; HTML must always revalidate."""

    def file_response(self, full_path: Any, stat_result: os.stat_result, scope: Any, status_code: int = 200) -> Response:
        resp = super().file_response(full_path, stat_result, scope, status_code)
        path = str(scope.get("path", ""))
        if path.startswith("/assets/"):
            resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        elif path.endswith(".html") or path.endswith("/"):
            resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        return resp


_BUILD_HINT_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Studio UI not built yet</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1d2433}
code,pre{background:#eef1f6;border-radius:6px;padding:.1rem .35rem}pre{padding:.8rem}</style></head>
<body><h1>The studio server is running, but the web UI is not built yet</h1>
<p>Build it once from the repository root:</p>
<pre>cd web &amp;&amp; npm install &amp;&amp; npm run build</pre>
<p>Then reload this page. The one-command launcher <code>bowling-biomech studio</code> does this for you when npm is
installed. The API is already available under <code>/api/</code>, for example <a href="/api/health">/api/health</a>.</p>
</body></html>
"""


# ---- application ---------------------------------------------------------------------------------------------

def create_app(
    data_root: Optional[str | Path] = None,
    fixtures_dir: Optional[str | Path] = None,
    gpu_worker_url: Optional[str] = None,
    seed_demo: bool = True,
    seed_in_background: bool = False,
    public_clips_dir: Optional[str | Path] = None,
) -> FastAPI:
    if data_root:
        root = Path(data_root).expanduser()
    else:
        root, root_source = resolve_data_root()
        if root_source == "legacy":
            logger.warning(legacy_data_notice(root.resolve()))
    sessions_root = root / "sessions"
    uploads_root = root / "uploads"
    staging_root = uploads_root / ".incoming"
    for d in (sessions_root, uploads_root, staging_root):
        d.mkdir(parents=True, exist_ok=True)

    max_upload_bytes = _env_int("STUDIO_MAX_UPLOAD_MB", 512) * 1024 * 1024
    min_free_mb = _env_int("STUDIO_MIN_FREE_MB", 500)
    scan_ttl_s = _env_int("STUDIO_SCAN_TTL_HOURS", 24) * 3600
    worker_timeout_s = float(_env_int("STUDIO_WORKER_TIMEOUT_S", 900))
    worker_warmup_wait_s = float(_env_int("STUDIO_WORKER_WARMUP_WAIT_S", 240))
    allow_external_llm = os.environ.get("STUDIO_ALLOW_EXTERNAL_LLM", "0") == "1"

    db = StudioDatabase(root / "studio.db")
    token = load_or_create_install_token(root)
    jobs = JobManager(db, error_mapper=_job_error_from_exception, max_workers=_env_int("STUDIO_JOB_WORKERS", 2))
    repo_fixtures = Path(fixtures_dir) if fixtures_dir else (REPO_ROOT / "tests" / "fixtures")
    clips_dir = Path(public_clips_dir) if public_clips_dir else None

    dotenv_vals = _read_dotenv_optional()
    worker_url = (gpu_worker_url or os.environ.get("GPU_WORKER_URL") or dotenv_vals.get("GPU_WORKER_URL", "")).rstrip("/")
    monitor = WorkerMonitor(worker_url, jobs)

    app = FastAPI(title="SportsPostureAnalysis Coaching Studio API", version=API_VERSION)
    install_error_handlers(app)
    app.add_middleware(
        GZipMiddleware,
        minimum_size=1024,
        exclude_content_types=(
            "text/event-stream", "video/mp4", "video/webm", "audio/webm", "image/jpeg", "image/png",
            "application/zip", "application/octet-stream",
        ),
    )
    app.add_middleware(
        StudioSecurityMiddleware,
        token=token,
        allowed_hosts=allowed_hosts_from_env(),
        allowed_origins=allowed_origins_from_env(),
        max_upload_bytes=max_upload_bytes,
    )
    dev_origins = sorted(allowed_origins_from_env())
    if dev_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=dev_origins,
            allow_credentials=False,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
            allow_headers=["Content-Type", "X-SPA-Token"],
        )

    seeding: Dict[str, Any] = {"status": "off", "error": None}
    app.state.db = db
    app.state.data_root = root
    app.state.sessions_root = sessions_root
    app.state.uploads_root = uploads_root
    app.state.gpu_worker_url = worker_url
    app.state.jobs = jobs
    app.state.worker_monitor = monitor
    app.state.install_token = token
    app.state.seeding = seeding
    app.state.staging_root = staging_root
    app.state.min_free_mb = min_free_mb

    # ---- housekeeping (F-06) ----------------------------------------------------------------------------------
    def _sweep_uploads() -> None:
        now = time.time()
        for p in staging_root.glob(".incoming-*"):
            try:
                if now - p.stat().st_mtime > 3600:
                    p.unlink(missing_ok=True)
            except OSError:
                pass
        for p in uploads_root.glob("scan_*"):
            try:
                if now - p.stat().st_mtime > scan_ttl_s:
                    p.unlink(missing_ok=True)
            except OSError:
                pass
        for p in uploads_root.glob("live_*"):
            try:
                if now - p.stat().st_mtime > scan_ttl_s:
                    p.unlink(missing_ok=True)
            except OSError:
                pass

    def _sweep_orphan_delivery_dirs() -> None:
        known = db.known_data_dirs()
        now = time.time()
        for ses_dir in sessions_root.iterdir() if sessions_root.exists() else []:
            if not ses_dir.is_dir():
                continue
            for ddir in ses_dir.glob("del_*"):
                try:
                    if ddir.is_dir() and str(ddir.resolve()) not in known and now - ddir.stat().st_mtime > _ORPHAN_DIR_AGE_S:
                        shutil.rmtree(ddir, ignore_errors=True)
                except OSError:
                    pass

    def _remove_delivery_dir(ddir: Path, did: str) -> None:
        try:
            if db.row_exists("deliveries", did):
                return
            resolved = ddir.resolve()
            if sessions_root.resolve() in resolved.parents and resolved.exists():
                shutil.rmtree(resolved, ignore_errors=True)
        except OSError:
            pass

    # Purge balls and sessions deleted more than 30 days ago before anything else touches the folders, so the
    # background seed cannot race it (P2-8).
    purge_expired(db, sessions_root)
    _sweep_uploads()
    _sweep_orphan_delivery_dirs()

    # ---- sample seeding ---------------------------------------------------------------------------------------
    def _run_seed() -> None:
        seeding["status"] = "running"
        try:
            seed_demo_session(db, sessions_root, fixtures_dir=repo_fixtures, public_clips_dir=clips_dir)
            seeding["status"] = "ready"
        except Exception as exc:
            logger.exception("Sample seeding failed")
            seeding["status"] = "error"
            seeding["error"] = str(exc)[:300]

    if seed_demo:
        if seed_in_background:
            seeding["status"] = "running"
            threading.Thread(target=_run_seed, name="studio-seed", daemon=True).start()
        else:
            _run_seed()
            if seeding["status"] == "error":
                raise RuntimeError(f"Sample seeding failed: {seeding['error']}")

    def _local_nlf_model_path() -> Optional[Path]:
        p_str = (os.environ.get("NLF_MODEL_PATH") or dotenv_vals.get("NLF_MODEL_PATH", "")).strip()
        if not p_str:
            return None
        p = Path(p_str)
        return p if p.exists() else None

    def _read_meta(ddir: Path) -> Dict[str, Any]:
        meta_p = ddir / "meta.json"
        try:
            return json.loads(meta_p.read_text(encoding="utf-8")) if meta_p.exists() else {}
        except ValueError:
            return {}

    def _sync_bowler_height(ddir: Path, bowler_id: Optional[str]) -> None:
        """Mirror the bowler profile height into meta.json (`bowler_height_m`) for height-relative metrics."""
        profile = bowler_profile(db, bowler_id) if bowler_id else None
        height = profile.get("height_m") if profile else None
        meta = _read_meta(ddir)
        if meta.get("bowler_height_m") == height or (height is None and "bowler_height_m" not in meta):
            return
        if height is None:
            meta.pop("bowler_height_m", None)
        else:
            meta["bowler_height_m"] = float(height)
        tmp = ddir / f".meta.{uuid.uuid4().hex[:8]}.tmp"
        tmp.write_text(json.dumps(meta), encoding="utf-8")
        os.replace(tmp, ddir / "meta.json")

    def _get_live_delivery(delivery_id: str) -> Dict[str, Any]:
        """A ball that is neither soft-deleted itself nor inside a soft-deleted session."""
        rec = db.get_delivery_with_bowler(delivery_id)
        if not rec or rec.get("deleted_at") or rec.get("session_deleted_at"):
            raise api_error(404, "not_found", "That ball was not found.", "It may have been deleted.")
        return rec

    def _get_session_or_404(session_id: str) -> Dict[str, Any]:
        ses = db.get_session(session_id)
        if not ses:
            raise api_error(404, "not_found", "That session was not found.", None)
        return ses

    def _get_bowler_or_404(bowler_id: str) -> Dict[str, Any]:
        b = db.get_bowler(bowler_id)
        if not b:
            raise api_error(404, "not_found", "That bowler was not found.", None)
        return b

    def _workload_profile(bowler_id: str, fallback: Dict[str, Any]) -> Dict[str, Any]:
        """Bowler row plus profile fields (growth spurt, height) that the workload rules read."""
        return bowler_profile(db, bowler_id) or fallback

    def _proxy_fps_for(rec: Dict[str, Any]) -> float:
        """Timebase of the proxy the browser plays (F-16): stored input, then meta.json, then the file itself."""
        inputs = rec.get("inputs") or {}
        if inputs.get("proxy_fps"):
            return float(inputs["proxy_fps"])
        meta = _read_meta(Path(rec["data_dir"]))
        if meta.get("proxy_fps"):
            return float(meta["proxy_fps"])
        proxy = Path(rec.get("proxy_path") or "")
        if proxy.exists():
            fps = probe_video_metadata(proxy).container_fps
            if fps and fps > 1.0:
                return float(fps)
        return PROXY_FPS

    # ---- stories and cards ------------------------------------------------------------------------------------
    def _resolve_delivery_story_and_card(
        rec_in: Dict[str, Any],
    ) -> Tuple[BiomechanicalFactSheet, CoachingStory, DeliveryCardSummary]:
        rec = rec_in if "bowler_name" in rec_in else (db.get_delivery_with_bowler(rec_in["id"]) or rec_in)
        ddir = Path(rec["data_dir"])
        meta = _read_meta(ddir)
        fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
        mode = str(rec.get("pipeline_mode", ""))
        did = str(rec["id"])
        has_real_vid = bool(meta.get("has_real_video", False))
        if mode == "dual_3d_ray_fusion":
            card_kind = "fused_3d"
            is_sample = bool(rec.get("is_sample")) or bool(meta.get("is_noiseless_synthetic", False))
            sample_kind: Optional[str] = "synthetic" if is_sample else None
        elif rec.get("is_sample") and has_real_vid:
            card_kind, is_sample, sample_kind = "sample_real", True, "real"
        elif rec.get("is_sample") or mode in ("single_view_studio", "real_clip_fixture"):
            card_kind, is_sample, sample_kind = "sample_demo", True, "synthetic"
        else:
            card_kind, is_sample, sample_kind = "upload", False, None

        story = hydrate_coaching_story(fs, delivery_id=did, is_sample=is_sample, sample_kind=sample_kind)
        thumb_frame = int(fs.events.br.frame_idx) if fs.events.is_complete_delivery else max(0, int(fs.audit.num_frames) // 2)
        proxy_p = Path(rec.get("proxy_path") or rec.get("video_path") or "")
        thumb_url = f"/api/deliveries/{did}/frame/{thumb_frame}.jpg?w=480" if proxy_p.exists() else None
        card = DeliveryCardSummary(
            id=did,
            session_id=str(rec["session_id"]),
            bowler_id=str(rec.get("bowler_id", "")),
            bowler_name=str(rec.get("bowler_name", "")),
            label=str(rec["label"]),
            created_at=str(rec.get("created_at", "")),
            thumbnail_url=thumb_url,
            kind=card_kind,  # type: ignore[arg-type]
            headline=story.headline,
            top_takeaway_title=story.top_takeaway.title,
            capture_grade=story.capture.grade,
            view_label=story.capture.view_label,
            checkpoint_statuses={cp.id: cp.status for cp in story.checkpoints},
        )
        return fs, story, card

    # ---- pose engine ------------------------------------------------------------------------------------------
    def _post_to_worker(ctx: JobContext, raw_vid: Path, form_data: Dict[str, str], out_npz: Path) -> None:
        import httpx

        deadline = time.monotonic() + worker_warmup_wait_s
        timeout = httpx.Timeout(connect=10.0, read=worker_timeout_s, write=300.0, pool=10.0)
        while True:
            ctx.check_cancelled()
            try:
                with raw_vid.open("rb") as vf:
                    resp = httpx.post(
                        f"{worker_url}/infer",
                        files={"video": (raw_vid.name, vf, "video/mp4")},
                        data=form_data,
                        timeout=timeout,
                    )
            except httpx.TimeoutException as exc:
                raise api_error(504, "engine_timeout", "The GPU engine took too long on this clip.",
                                "Trim the clip to the delivery (a few seconds) and try again.") from exc
            except httpx.HTTPError as exc:
                raise api_error(503, "engine_offline", "The GPU engine is not reachable.",
                                "Check that the GPU worker and its tunnel are running, then try again.") from exc
            body: Dict[str, Any] = {}
            if resp.status_code != 200:
                try:
                    body = resp.json()
                except ValueError:
                    body = {}
            detail = body.get("detail") if isinstance(body.get("detail"), dict) else {}
            if resp.status_code == 503 and (body.get("status") == "loading" or detail.get("code") == "model_loading"):
                if time.monotonic() > deadline:
                    raise api_error(503, "engine_loading", "The GPU engine is still loading its model.",
                                    "Wait a minute and try again.")
                ctx.update(message="The GPU engine is warming up (about a minute on first use).")
                time.sleep(5.0)
                continue
            if resp.status_code != 200:
                if resp.status_code == 422 and detail.get("code") == "anchor_not_found":
                    raise api_error(422, "anchor_not_found", str(detail.get("message") or "No person was found where you tapped."),
                                    detail.get("hint") or _ANCHOR_HINT)
                if detail.get("code") and detail.get("message"):
                    raise api_error(502, f"engine_{detail['code']}", str(detail["message"]), detail.get("hint"))
                raise api_error(502, "engine_failed", f"The GPU engine failed on this clip (HTTP {resp.status_code}).",
                                "Try again. If it repeats, check the GPU worker's console.")
            tmp = out_npz.with_name(f".{out_npz.name}.{uuid.uuid4().hex[:8]}.part")
            tmp.write_bytes(resp.content)
            os.replace(tmp, out_npz)
            return

    def _run_pose_and_save_npz(
        ctx: JobContext,
        raw_vid: Path,
        out_npz: Path,
        audit: VideoAudit,
        src_indices: List[int],
        start_frame: int,
        end_frame: Optional[int],
        eff_fps: Optional[float],
        bowling_arm: Optional[str],
        cal_pre: Optional[PitchCalibration],
        pitch_length_m: float,
        anchor_xy_norm: Optional[Tuple[float, float]] = None,
        anchor_frame_idx: Optional[int] = None,
    ) -> str:
        """Remote GPU worker, else local NLF, else a 503 with a plain explanation. Runs in the single GPU queue."""
        if worker_url:
            form_data: Dict[str, str] = {
                "start_frame": str(start_frame),
                "num_aug": "1",
                "extract_bml87": "true",
                "source_frame_indices_json": json.dumps([int(i) for i in src_indices]),
                "pitch_length_m": str(pitch_length_m),
            }
            if end_frame is not None:
                form_data["end_frame"] = str(end_frame)
            if eff_fps is not None:
                form_data["capture_fps_override"] = str(eff_fps)
            if bowling_arm in ("right", "left"):
                form_data["bowling_arm"] = bowling_arm
            if cal_pre is not None:
                form_data["intrinsic_matrix_json"] = json.dumps(cal_pre.camera_matrix_K)
                form_data["world_up_json"] = json.dumps(world_up_from_calibration(cal_pre).tolist())
            if anchor_xy_norm is not None:
                form_data["anchor_xy_json"] = json.dumps([float(anchor_xy_norm[0]), float(anchor_xy_norm[1])])
                if anchor_frame_idx is not None:
                    form_data["anchor_frame_idx"] = str(int(anchor_frame_idx))
            with ctx.gpu_slot():
                ctx.update(message="Tracking the bowler in 3D on the GPU engine.")
                _post_to_worker(ctx, raw_vid, form_data, out_npz)
            return "single_view_gpu_worker"

        local_nlf = _local_nlf_model_path()
        if local_nlf is not None:
            with ctx.gpu_slot():
                _run_local_nlf(raw_vid, out_npz, audit, src_indices, start_frame, end_frame, bowling_arm, cal_pre,
                               pitch_length_m, anchor_xy_norm, anchor_frame_idx, local_nlf)
            return "single_view_local_nlf"

        raise api_error(
            503,
            "engine_unavailable",
            "Analysing new videos needs the 3D pose engine, which is not connected.",
            "Start the GPU worker and set GPU_WORKER_URL, or set NLF_MODEL_PATH to a local model. The samples still work.",
        )

    def _run_local_nlf(
        raw_vid: Path,
        out_npz: Path,
        audit: VideoAudit,
        src_indices: List[int],
        start_frame: int,
        end_frame: Optional[int],
        bowling_arm: Optional[str],
        cal_pre: Optional[PitchCalibration],
        pitch_length_m: float,
        anchor_xy_norm: Optional[Tuple[float, float]],
        anchor_frame_idx: Optional[int],
        local_nlf: Path,
    ) -> None:
        import torch

        from ..stage2_nlf_3d import BowlerAnchorNotFoundError, extract_bml_movi_87_for_boxes, extract_bowler_3d_nlf

        dev = os.environ.get("NLF_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
        K_arr = np.asarray(cal_pre.camera_matrix_K, dtype=np.float64) if cal_pre is not None else None
        up_arr = world_up_from_calibration(cal_pre) if cal_pre is not None else None
        auto_cal_json = ""
        if K_arr is None:
            cal_tw = auto_detect_two_wickets(
                raw_vid, start_frame=start_frame, end_frame=end_frame, source_frame_indices=src_indices,
                pitch_length_m=pitch_length_m,
            )
            if cal_tw is not None:
                K_arr = np.asarray(cal_tw.camera_matrix_K, dtype=np.float64)
                up_arr = world_up_from_calibration(cal_tw)
                auto_cal_json = cal_tw.model_dump_json()

        arm_ov = BowlingArm(bowling_arm) if bowling_arm in ("right", "left") else None
        try:
            tracked = extract_bowler_3d_nlf(
                video_path=raw_vid,
                model_path=local_nlf,
                source_frame_indices=src_indices,
                num_aug=1,
                intrinsic_matrix=K_arr,
                world_up_vector=up_arr,
                bowling_arm_override=arm_ov,
                anchor_xy_norm=anchor_xy_norm,
                anchor_frame_idx=anchor_frame_idx,
                device=dev,
            )
        except BowlerAnchorNotFoundError as exc:
            raise api_error(422, "anchor_not_found", str(exc), _ANCHOR_HINT) from exc
        bg_up_arr = (
            np.asarray(tracked.background_upright_vectors, dtype=np.float32).reshape(-1, 3)
            if tracked.background_upright_vectors
            else np.zeros((0, 3), dtype=np.float32)
        )
        held_mask_arr = np.zeros(len(tracked.valid_mask), dtype=np.bool_)
        if audit.timebase_status == "edited_or_frozen":
            cad = analyze_frame_cadence(raw_vid, start_frame=start_frame, end_frame=end_frame)
            hm = cad.get("held_mask")
            if hm is not None and len(hm) == len(held_mask_arr):
                held_mask_arr = np.asarray(hm, dtype=np.bool_)
        bml_cam, bml_unc = extract_bml_movi_87_for_boxes(
            video_path=raw_vid,
            model_path=local_nlf,
            source_frame_indices=src_indices,
            bowler_boxes_xyxy=tracked.bowler_boxes_xyxy,
            intrinsic_matrix=K_arr,
            world_up_vector=up_arr,
            device=dev,
        )
        tmp = out_npz.with_name(f".{out_npz.stem}.{uuid.uuid4().hex[:8]}.npz")
        np.savez_compressed(
            tmp,
            joints3d_cam_m=tracked.joints3d_cam_m.astype(np.float32),
            joints2d_px=tracked.joints2d_px.astype(np.float32),
            joint_uncertainties_m=tracked.joint_uncertainties_m.astype(np.float32),
            joint_in_frame=tracked.joint_in_frame.astype(np.bool_),
            valid_mask=tracked.valid_mask.astype(np.bool_),
            interp_gap_frames=tracked.interp_gap_frames.astype(np.int32),
            bowler_boxes_xyxy=tracked.bowler_boxes_xyxy.astype(np.float32),
            background_upright_vectors=bg_up_arr,
            held_frame_mask=held_mask_arr,
            all_tracks_json=np.array(json.dumps(tracked.all_tracks_snapshot)),
            audit_json=np.array(audit.model_dump_json()),
            detected_bowling_arm=np.array(tracked.detected_bowling_arm.value),
            model_sha256=np.array(tracked.model_sha256),
            nlf_fx_used=np.array(float(K_arr[0, 0]) if K_arr is not None else 0.0, dtype=np.float64),
            auto_cal_json=np.array(auto_cal_json),
            bml_movi_87_cam_m=bml_cam.astype(np.float32),
            bml_movi_87_unc_m=bml_unc.astype(np.float32),
            **tracking_npz_fields(tracked),
        )
        os.replace(tmp, out_npz)

    def _reconcile_frame_count(
        npz_path: Path, audit: VideoAudit, src_indices: List[int]
    ) -> Tuple[VideoAudit, List[int], Optional[str]]:
        """Check the engine's frame count against our audit and proxy (F-07); re-align to the engine or refuse."""
        n_pose, worker_audit = _validate_pose_npz(npz_path)
        if n_pose == len(src_indices):
            return audit, src_indices, None
        if worker_audit is not None and len(worker_audit.source_frame_indices or []) == n_pose:
            new_idx = [int(i) for i in worker_audit.source_frame_indices or []]
            warning = (
                f"The pose engine decoded {n_pose} frames where this computer found {len(src_indices)}; "
                "playback was re-aligned to the pose engine's frames."
            )
            audit_new = audit.model_copy(
                update={
                    "source_frame_indices": new_idx,
                    "num_frames": n_pose,
                    "duration_s": round(n_pose / max(float(audit.fps), 1.0), 3),
                    "warnings": [*audit.warnings, warning],
                }
            )
            return audit_new, new_idx, warning
        raise api_error(
            502,
            "frame_count_mismatch",
            f"The pose engine returned {n_pose} frames for a clip with {len(src_indices)} frames, so the overlay would drift.",
            "Re-export the clip as a standard constant-frame-rate MP4 and upload it again.",
        )

    def _finalize_ingested_npz(
        raw_vid: Path,
        ddir: Path,
        audit: VideoAudit,
        src_indices: List[int],
        bowling_arm: Optional[str],
        cal_pre: Optional[PitchCalibration],
        pipeline_mode: str,
        pitch_length_m: float,
    ) -> Tuple[VideoAudit, PitchCalibration, str]:
        """Post-pose steps shared with the CLI (`pipeline.finalize_pose_cache`)."""
        return finalize_pose_cache(
            raw_vid, ddir, audit, src_indices, bowling_arm, cal_pre, pipeline_mode, pitch_length_m, PROXY_FPS
        )

    # ---- ingest -----------------------------------------------------------------------------------------------
    def _ingest_clip(
        ctx: JobContext,
        *,
        session_id: str,
        raw_vid: Path,
        ddir: Path,
        did: str,
        label: str,
        opts: IngestOptions,
        progress_base: float = 0.0,
        progress_span: float = 1.0,
    ) -> Dict[str, Any]:
        """Analyse one saved clip into a delivery. On any failure the delivery folder is removed (F-06)."""

        def step(p: float, stage: str, message: str) -> None:
            ctx.update(stage=stage, progress=progress_base + progress_span * p, message=message)

        try:
            step(0.03, "checking_video", "Checking video quality and timing.")
            probed = probe_video_metadata(raw_vid)
            eff_fps = opts.capture_fps_override or (
                probed.quicktime_capture_fps if probed.is_probable_slomo_container else None
            )
            audit = audit_video(
                raw_vid,
                start_frame=opts.start_frame,
                end_frame=opts.end_frame,
                capture_fps_override=eff_fps,
                dedup_regular_pulldown=True,
                fps_status="confirmed" if opts.capture_fps_override else ("metadata" if eff_fps else None),
            )
            if audit.num_frames < 5:
                raise api_error(422, "clip_too_short", "The clip has too few frames to analyse.",
                                "Upload a clip that covers the run-up, delivery stride and release.")
            src_indices = audit.source_frame_indices or list(range(opts.start_frame, opts.start_frame + audit.num_frames))
            step(0.12, "building_proxy", "Preparing smooth frame-by-frame playback.")
            proxy_mp4 = build_all_intra_scrub_proxy(raw_vid, ddir / "scrub_proxy.mp4", source_frame_indices=src_indices,
                                                    proxy_fps=PROXY_FPS)
            cal_pre = _calibrate_landmarks(opts.mcc_landmarks_px, audit.width, audit.height, opts.pitch_length_m)

            step(0.25, "tracking", "Tracking the bowler in 3D across every frame.")
            pipeline_mode = _run_pose_and_save_npz(
                ctx, raw_vid, ddir / "raw_nlf.npz", audit, src_indices, opts.start_frame, opts.end_frame, eff_fps,
                opts.bowling_arm, cal_pre, opts.pitch_length_m,
            )
            audit, src_indices, realign_warning = _reconcile_frame_count(ddir / "raw_nlf.npz", audit, src_indices)
            if realign_warning:
                proxy_mp4 = build_all_intra_scrub_proxy(raw_vid, ddir / "scrub_proxy.mp4", source_frame_indices=src_indices,
                                                        proxy_fps=PROXY_FPS)

            step(0.75, "spotting_moments", "Finding back-foot landing, front-foot landing and release.")
            audit, cal_final, det_arm = _finalize_ingested_npz(
                raw_vid, ddir, audit, src_indices, opts.bowling_arm, cal_pre, pipeline_mode, opts.pitch_length_m
            )
            overrides: Dict[str, Any] = {}
            if opts.mcc_landmarks_px:
                overrides["mcc_landmarks_px"] = opts.mcc_landmarks_px
            step(0.88, "measuring", "Measuring body positions and their uncertainty ranges.")
            ses_row = db.get_session(session_id)
            _sync_bowler_height(ddir, ses_row.get("bowler_id") if ses_row else None)
            res = recompute_delivery_cpu(ddir, bowler_id=label, overrides=overrides, video_path=raw_vid)
            inputs = {
                "source": opts.source,
                "bowling_arm": opts.bowling_arm,
                "detected_bowling_arm": det_arm,
                "capture_fps_override": opts.capture_fps_override,
                "probed_capture_fps": probed.quicktime_capture_fps,
                "container_fps": probed.container_fps,
                "effective_fps": float(audit.fps),
                "proxy_fps": PROXY_FPS,
                "start_frame": int(opts.start_frame),
                "end_frame": opts.end_frame,
                "frame_count": int(audit.num_frames),
                "intrinsics_K": cal_pre.camera_matrix_K if cal_pre is not None else None,
                "pitch_length_m": float(opts.pitch_length_m),
                "view_hint": opts.view_hint,
                **opts.extra_inputs,
            }
            ctx.check_cancelled()
            db.upsert_delivery(
                delivery_id=did,
                session_id=session_id,
                label=label,
                data_dir=ddir,
                video_path=raw_vid,
                proxy_path=proxy_mp4,
                pipeline_mode=pipeline_mode,
                start_frame=opts.start_frame,
                end_frame=opts.end_frame,
                status="ready",
                fact_sheet_json=res["fact_sheet"].model_dump_json(),
                isb_summary=res["isb_summary"],
                pan_summary=res["pan_summary"],
                overrides=overrides,
                inputs=inputs,
                is_sample=False,
            )
            ctx.add_delivery(did)
            return {
                "delivery_id": did,
                "session_id": session_id,
                "label": label,
                "pipeline_mode": pipeline_mode,
                "warnings": [realign_warning] if realign_warning else [],
                "fps_prompt": res["fps_prompt"],
                "refusal": res["refusal"],
                "probed_meta": {
                    "container_fps": probed.container_fps,
                    "quicktime_capture_fps": probed.quicktime_capture_fps,
                    "is_probable_slomo_container": probed.is_probable_slomo_container,
                    "width": probed.width,
                    "height": probed.height,
                    "num_frames": probed.num_frames,
                    "duration_s": probed.duration_s,
                },
            }
        except BaseException:
            _remove_delivery_dir(ddir, did)
            raise

    async def _receive_video(request: Request) -> ReceivedUpload:
        received = await receive_multipart_upload(
            request, staging_dir=staging_root, max_bytes=max_upload_bytes, reserve_mb=min_free_mb
        )
        assert received.path is not None
        try:
            await run_in_threadpool(validate_video_file, received.path)
        except BaseException:
            received.path.unlink(missing_ok=True)
            raise
        return received

    def _accepted(job_id: str, **extra: Any) -> JSONResponse:
        return JSONResponse(status_code=202, content={"job_id": job_id, "status_url": f"/api/jobs/{job_id}", **extra})

    async def _accept_delivery_upload(request: Request, session_id: str, default_arm: Optional[str]) -> JSONResponse:
        received = await _receive_video(request)
        assert received.path is not None
        try:
            form: UploadForm = parse_form(UploadForm, received.fields)
            did = f"del_{uuid.uuid4().hex[:10]}"
            ddir = sessions_root / session_id / did
            ddir.mkdir(parents=True, exist_ok=True)
            raw_vid = ddir / f"source{received.path.suffix}"
            os.replace(received.path, raw_vid)
        except BaseException:
            received.path.unlink(missing_ok=True)
            raise
        label = sanitize_label(form.label) or "Uploaded ball"
        opts = IngestOptions(
            source="upload",
            start_frame=form.start_frame,
            end_frame=form.end_frame,
            capture_fps_override=form.capture_fps_override,
            bowling_arm=form.bowling_arm or default_arm,
            mcc_landmarks_px=form.mcc_landmarks_json,
            pitch_length_m=form.pitch_length_m or DEFAULT_PITCH_LENGTH_M,
            view_hint=form.view_hint,
            extra_inputs={"filename": sanitize_label(received.filename, 200)},
        )

        def run(ctx: JobContext) -> Dict[str, Any]:
            out = _ingest_clip(ctx, session_id=session_id, raw_vid=raw_vid, ddir=ddir, did=did, label=label, opts=opts)
            out["_message"] = "Analysis complete."
            return out

        def abort() -> None:
            # Cancelled before it started: `run` never ran, so its own cleanup did not either (P2-2).
            raw_vid.unlink(missing_ok=True)
            _remove_delivery_dir(ddir, did)

        job_id = jobs.submit("upload", run, session_id=session_id, message="Upload received. Waiting to start.",
                             params={"label": label}, on_abort=abort)
        return _accepted(job_id, session_id=session_id)

    # ---- routes: system ---------------------------------------------------------------------------------------
    @app.get("/api/session/bootstrap")
    def api_bootstrap() -> Dict[str, Any]:
        """Same-origin bootstrap for the bundled UI: the install token for `X-SPA-Token`."""
        return {"token": token, "api_version": API_VERSION}

    def _health_payload() -> Dict[str, Any]:
        gpu = monitor.status()
        has_local_nlf = _local_nlf_model_path() is not None
        if gpu.get("configured") and gpu["status"] in ("ready", "busy", "loading"):
            pose_engine = "remote_gpu_worker"
        elif has_local_nlf:
            pose_engine = "local_nlf_model"
        else:
            pose_engine = "cpu_recompute_only"
        try:
            free_mb = shutil.disk_usage(str(root)).free // (1024 * 1024)
        except OSError:
            free_mb = None
        return {
            "status": "ok",
            "version": API_VERSION,
            "api_version": API_VERSION,
            "mode": "local_first_studio",
            "pose_engine": pose_engine,
            "local_nlf_configured": has_local_nlf,
            "gpu_worker": gpu,
            "samples": {"status": seeding["status"], "error": seeding["error"]},
            "storage": {"free_mb": free_mb, "min_free_mb": min_free_mb, "max_upload_mb": max_upload_bytes // (1024 * 1024)},
            "external_llm_allowed": allow_external_llm,
            "mcc_landmark_keys": list(MCC_PITCH_LANDMARKS_M.keys()),
        }

    @app.get("/api/health")
    def api_health() -> Dict[str, Any]:
        return _health_payload()

    @app.get("/api/jobs/{job_id}")
    def api_get_job(job_id: str) -> Dict[str, Any]:
        job = jobs.get(job_id)
        if not job:
            raise api_error(404, "not_found", "That job was not found.", "It may be older than 14 days.")
        return job

    @app.post("/api/jobs/{job_id}/cancel")
    def api_cancel_job(job_id: str) -> Dict[str, Any]:
        job = jobs.cancel(job_id)
        if not job:
            raise api_error(404, "not_found", "That job was not found.", None)
        return job

    # ---- routes: overview, bowlers, sessions --------------------------------------------------------------------
    _SAMPLE_ORDER = [
        "del_real_steyn",
        "del_real_indoor",
        "del_demo_dual_240",
        "del_real_side_240a",
        "del_real_side_240b",
        "del_demo_side_240",
        "del_demo_side_b2",
        "del_demo_side_b3",
        "del_demo_side_b4",
        "del_demo_rear_240",
        "del_real_mcgrath",
    ]

    def _sample_subtitle(did: str, has_real: bool) -> str:
        if did in ("del_real_steyn", "del_real_indoor"):
            if has_real:
                return "Real clip with its measured pose." if did == "del_real_steyn" else "Real slow-motion clip with its measured pose."
            return "Pose measured from a real clip. The clip is not downloaded, so a stick figure plays instead."
        if did == "del_real_mcgrath":
            return "Shows how the studio withholds results when the release is missing."
        if did in ("del_real_side_240a", "del_real_side_240b"):
            return "Real 240 fps slow-motion clip from side-on, with its measured pose."
        if did == "del_demo_dual_240":
            return "Synthetic ball seen by two phones and fused in 3D."
        if did == "del_demo_rear_240":
            return "Synthetic ball from behind the bowler, with a simulated ball flight you can measure; pairs with ball 1."
        return "Synthetic calibrated side-on ball."

    @app.get("/api/overview")
    def api_overview() -> Dict[str, Any]:
        h = _health_payload()
        pe = str(h["pose_engine"])
        gpu_status = h["gpu_worker"]["status"]
        can_analyse = pe in ("remote_gpu_worker", "local_nlf_model")
        if pe == "remote_gpu_worker":
            engine_lbl = {"ready": "GPU analysis ready", "busy": "GPU analysis busy, new clips will queue",
                          "loading": "GPU engine warming up"}.get(gpu_status, "GPU analysis ready")
            reason_plain = None
        elif pe == "local_nlf_model":
            engine_lbl = "Local 3D pose model ready"
            reason_plain = None
        else:
            engine_lbl = "Samples only (3D pose engine offline)"
            reason_plain = "Analysing new videos needs the 3D pose engine, which is not connected. You can explore the samples now."

        rows, _ = db.page_deliveries(limit=60)
        cards: List[DeliveryCardSummary] = []
        cards_by_id: Dict[str, DeliveryCardSummary] = {}
        for row in rows:
            if not row.get("fact_sheet_json"):
                continue
            try:
                _, _, card = _resolve_delivery_story_and_card(row)
            except (ValidationError, ValueError, OSError):
                logger.exception("Could not build card for %s", row.get("id"))
                continue
            cards.append(card)
            cards_by_id[card.id] = card
        has_user_upload = any(c.kind == "upload" for c in cards)

        samples: List[Dict[str, Any]] = []
        for sid_d in _SAMPLE_ORDER:
            c = cards_by_id.get(sid_d)
            if c is None:
                continue
            samples.append(
                {
                    "delivery_id": c.id,
                    "title": c.label,
                    "subtitle": _sample_subtitle(sid_d, c.kind == "sample_real"),
                    "kind": "real" if c.kind == "sample_real" else "synthetic",
                    "thumbnail_url": c.thumbnail_url,
                    "capture_grade": c.capture_grade,
                }
            )
        if not has_user_upload:
            rank = {did: idx for idx, did in enumerate(_SAMPLE_ORDER)}
            recent = sorted(cards, key=lambda item: rank.get(item.id, 99))[:24]
        else:
            recent = ([c for c in cards if c.kind == "upload"] + [c for c in cards if c.kind != "upload"])[:24]

        bowlers_list = db.list_bowlers_with_stats()
        workload_snapshot: Optional[Dict[str, Any]] = None
        spell_snapshot: Optional[Dict[str, Any]] = None
        if bowlers_list:
            primary_b = sorted(bowlers_list, key=lambda b_item: int(b_item.get("delivery_count") or 0), reverse=True)[0]
            pb_id = str(primary_b["id"])
            w_an = compute_bowler_workload_analytics(_workload_profile(pb_id, primary_b), db.list_workload_logs(pb_id))
            acwr_s = w_an.get("acwr_summary") or {}
            workload_snapshot = {
                "bowler_id": pb_id,
                "balls_7d": w_an.get("deliveries_last_7d"),
                "days_bowled_7d": w_an.get("days_bowled_7d"),
                "max_days_per_week": w_an.get("max_days_per_week"),
                "week_status": w_an.get("week_status"),
                "week_note": w_an.get("week_note"),
                "acwr_available": bool(acwr_s.get("available", acwr_s.get("acwr_ewma") is not None)),
                "acwr_zone": acwr_s.get("zone"),
                "acwr_zone_label_plain": acwr_s.get("zone_label_plain"),
                "acwr_value": acwr_s.get("acwr_ewma") if acwr_s.get("acwr_ewma") is not None else acwr_s.get("acwr_coupled"),
                "daily_loop_sentence": w_an.get("daily_loop_summary"),
            }
            latest_rows, _ = db.page_deliveries(bowler_id=pb_id, limit=1)
            if latest_rows:
                latest_sid = str(latest_rows[0]["session_id"])
                ses_rows = db.list_session_deliveries(latest_sid)
                sp_an = compute_spell_analytics(ses_rows, bowler_id=pb_id, session_id=latest_sid)
                cloud = sp_an.get("release_cloud") or {}
                spell_snapshot = {
                    "bowler_id": pb_id,
                    "latest_session_id": latest_sid,
                    "completed_count": sp_an.get("completed_count"),
                    "view": sp_an.get("view"),
                    "release_spread_cm": cloud.get("spread_cm"),
                }

        return {
            "is_first_run": not has_user_upload,
            "health": {
                "pose_engine": pe,
                "engine_status": gpu_status,
                "engine_label": engine_lbl,
                "can_analyse_new_video": can_analyse,
                "reason_plain": reason_plain,
                "samples_status": seeding["status"],
            },
            "bowlers": bowlers_list,
            "samples": samples,
            "recent_deliveries": [c.model_dump() for c in recent],
            "total_deliveries": db.count_deliveries(),
            "workload_snapshot": workload_snapshot,
            "spell_snapshot": spell_snapshot,
        }

    @app.get("/api/bowlers")
    def api_list_bowlers() -> Dict[str, Any]:
        return {"bowlers": db.list_bowlers_with_stats()}

    @app.post("/api/bowlers")
    def api_create_bowler(req: CreateBowlerRequest) -> Dict[str, Any]:
        clean_name = sanitize_label(req.name, 120)
        if not clean_name:
            raise api_error(422, "invalid_input", "The bowler's name cannot be empty.", "Type a name.")
        bowler = db.create_bowler(clean_name, bowling_arm=req.bowling_arm, age_band=req.age_band.strip().lower() or "adult")
        if req.height_m is not None:
            # Saved in the same request, so a client never has to retry a follow-up PATCH (a retry would duplicate the bowler).
            update_bowler_profile(db, bowler["id"], {"height_m": float(req.height_m)})
        return {"bowler": {**bowler, "delivery_count": 0, "last_delivery_at": None}}

    @app.get("/api/bowlers/{bowler_id}/progress")
    def api_bowler_progress(bowler_id: str, limit: int = 100, cursor: Optional[str] = None) -> Dict[str, Any]:
        """Newest first with cursor paging; `total` is the true count. One series per metric across this page."""
        b = _get_bowler_or_404(bowler_id)
        lim = int(max(1, min(limit, 500)))
        try:
            rows, next_cursor = db.page_deliveries(bowler_id=bowler_id, limit=lim, cursor=cursor)
        except ValueError as exc:
            raise api_error(422, "invalid_input", "The paging cursor is not valid.", "Start again from the first page.") from exc
        total = db.count_deliveries(bowler_id)
        deliv_items: List[Dict[str, Any]] = []
        series_map: Dict[str, Dict[str, Any]] = {}
        complete_count = 0
        for r in rows:
            if not r.get("fact_sheet_json"):
                continue
            try:
                fs_i, st_i, card_i = _resolve_delivery_story_and_card(r)
            except (ValidationError, ValueError, OSError):
                logger.exception("Could not read delivery %s", r.get("id"))
                continue
            view = _VIEW_MAP.get(str(st_i.capture.view), "unknown")
            if fs_i.events.is_complete_delivery:
                complete_count += 1
            deliv_items.append(
                {
                    "id": card_i.id,
                    "session_id": card_i.session_id,
                    "label": card_i.label,
                    "created_at": card_i.created_at,
                    "thumbnail_url": card_i.thumbnail_url,
                    "view": view,
                    "is_sample": bool(r.get("is_sample")),
                }
            )
            for mk, me in fs_i.all_metric_estimates().items():
                entry = series_map.setdefault(
                    mk,
                    {
                        "metric_key": mk,
                        "label": getattr(me, "plain_label", None) or mk.replace("_", " "),
                        "unit": me.unit,
                        "phase": getattr(me, "phase", None),
                        "points": [],
                    },
                )
                if me.suppressed or me.value is None:
                    continue
                verdict = getattr(me, "verdict", None)
                entry["points"].append(
                    {
                        "delivery_id": card_i.id,
                        "session_id": card_i.session_id,
                        "created_at": card_i.created_at,
                        "view": view,
                        "value": me.value,
                        "ci_low": me.ci_low,
                        "ci_high": me.ci_high,
                        "verdict": verdict.model_dump() if verdict is not None else None,
                    }
                )
        series: List[Dict[str, Any]] = []
        for entry in series_map.values():
            views: Dict[str, int] = {}
            for p in entry["points"]:
                views[p["view"]] = views.get(p["view"], 0) + 1
            best = max(views.values()) if views else 0
            if best >= 2:
                eligible, note = True, (
                    "Compare balls filmed from the same angle." if len(views) > 1 else "All points come from the same camera angle."
                )
            elif entry["points"]:
                eligible, note = False, "Needs at least two measured balls filmed from the same angle."
            else:
                eligible, note = False, "Not measured on any ball yet; check the capture tips for the angle it needs."
            series.append({**entry, "eligible": eligible, "eligibility_note": note})

        wkl = compute_bowler_workload_analytics(_workload_profile(bowler_id, b), db.list_workload_logs(bowler_id))
        if complete_count == 0:
            summary_plain = "Upload or pick a complete ball for this bowler to track trends over time."
        elif complete_count == 1:
            summary_plain = "One complete ball so far. Film a second ball from the same angle to compare."
        else:
            summary_plain = f"{complete_count} complete balls on this page. Tap a point to open that ball."
        return {
            "bowler": {**b, "delivery_count": total, "last_delivery_at": deliv_items[0]["created_at"] if deliv_items else None},
            "deliveries": deliv_items,
            "series": series,
            "total": total,
            "next_cursor": next_cursor,
            "workload": wkl.get("guidance"),
            "summary_plain": summary_plain,
        }

    @app.get("/api/sessions")
    def api_list_sessions() -> Dict[str, Any]:
        return {"sessions": db.list_sessions()}

    @app.post("/api/sessions")
    def api_create_session(req: CreateSessionRequest) -> Dict[str, Any]:
        if req.bowler_id:
            bowler = _get_bowler_or_404(req.bowler_id)
        else:
            name = sanitize_label(req.bowler_name or "", 120)
            if not name:
                raise api_error(422, "invalid_input", "Pick an existing bowler or type a new bowler's name.", None)
            bowler = db.create_bowler(name, bowling_arm=req.bowling_arm, age_band=req.age_band.strip().lower() or "adult")
        ses = db.create_session(bowler["id"], title=sanitize_label(req.title), notes=req.notes)
        return {"session": db.get_session(ses["id"])}

    @app.get("/api/sessions/{session_id}")
    def api_get_session(session_id: str) -> Dict[str, Any]:
        return {"session": _get_session_or_404(session_id)}

    @app.get("/api/sessions/{session_id}/compare")
    def api_compare_session(session_id: str) -> Dict[str, Any]:
        _get_session_or_404(session_id)
        return compute_session_comparison(db.list_session_deliveries(session_id))

    # ---- routes: uploads, scans, live sessions (202 jobs) ------------------------------------------------------
    @app.post("/api/sessions/{session_id}/deliveries/upload", status_code=202)
    async def api_upload_delivery(session_id: str, request: Request) -> JSONResponse:
        """Multipart `{video, label?, start_frame?, end_frame?, capture_fps_override?, bowling_arm?,
        mcc_landmarks_json?, pitch_length_m?, view_hint?}`. Returns 202 `{job_id}`."""
        ses = _get_session_or_404(session_id)
        return await _accept_delivery_upload(request, session_id, ses.get("bowling_arm"))

    @app.post("/api/bowlers/{bowler_id}/deliveries/upload", status_code=202)
    async def api_bowler_upload_delivery(bowler_id: str, request: Request) -> JSONResponse:
        b = _get_bowler_or_404(bowler_id)
        ses = db.get_or_create_dated_session(bowler_id)
        return await _accept_delivery_upload(request, ses["id"], b.get("bowling_arm", "right"))

    async def _accept_scan(request: Request, session_id: str) -> JSONResponse:
        await run_in_threadpool(_sweep_uploads)
        received = await _receive_video(request)
        assert received.path is not None
        scan_id = f"scan_{uuid.uuid4().hex[:10]}"
        dest = uploads_root / f"{scan_id}{received.path.suffix}"
        os.replace(received.path, dest)
        filename = sanitize_label(received.filename, 200)

        def run(ctx: JobContext) -> Dict[str, Any]:
            try:
                ctx.update(stage="scanning", progress=0.1, message="Scanning the video for deliveries.")
                meta = probe_video_metadata(dest)
                cands = scan_net_session_video(dest, include_thumbnails=True)
                manifest = {
                    "scan_id": scan_id,
                    "session_id": session_id,
                    "video_file": dest.name,
                    "filename": filename,
                    "probed_capture_fps": meta.quicktime_capture_fps if meta.is_probable_slomo_container else None,
                }
                (uploads_root / f"{scan_id}.json").write_text(json.dumps(manifest), encoding="utf-8")
                return {
                    "scan_id": scan_id,
                    "session_id": session_id,
                    "video_meta": {
                        "width": meta.width, "height": meta.height, "container_fps": meta.container_fps,
                        "quicktime_capture_fps": meta.quicktime_capture_fps, "num_frames": meta.num_frames,
                        "duration_s": meta.duration_s, "is_probable_slomo_container": meta.is_probable_slomo_container,
                    },
                    "candidates": [c.__dict__ for c in cands],
                    "expires_in_hours": scan_ttl_s // 3600,
                    "_message": f"Found {len(cands)} possible deliveries.",
                }
            except BaseException:
                dest.unlink(missing_ok=True)
                raise

        job_id = jobs.submit("scan", run, session_id=session_id, message="Video received. Waiting to scan.",
                             on_abort=lambda: dest.unlink(missing_ok=True))
        return _accepted(job_id, session_id=session_id, scan_id=scan_id)

    @app.post("/api/sessions/{session_id}/scan-video", status_code=202)
    async def api_scan_video(session_id: str, request: Request) -> JSONResponse:
        """Scan a multi-ball net video in the background; the job result lists candidate clips."""
        _get_session_or_404(session_id)
        return await _accept_scan(request, session_id)

    @app.post("/api/bowlers/{bowler_id}/scan-video", status_code=202)
    async def api_bowler_scan_video(bowler_id: str, request: Request) -> JSONResponse:
        _get_bowler_or_404(bowler_id)
        ses = db.get_or_create_dated_session(bowler_id)
        return await _accept_scan(request, ses["id"])

    def _load_scan_manifest(scan_id: str) -> Dict[str, Any]:
        if not _SCAN_ID_RE.match(scan_id):
            raise api_error(400, "bad_request", "That scan id is not valid.", None)
        manifest_path = uploads_root / f"{scan_id}.json"
        if not manifest_path.exists():
            raise api_error(404, "scan_expired", "That scanned video was not found or has expired.",
                            "Scan the video again.")
        return json.loads(manifest_path.read_text(encoding="utf-8"))

    def _import_scan_clips(session_id: str, req: ImportFromScanRequest, manifest: Dict[str, Any], default_arm: Optional[str]) -> JSONResponse:
        src_vid = uploads_root / str(manifest.get("video_file", ""))
        if not manifest.get("video_file") or not src_vid.exists():
            raise api_error(404, "scan_expired", "The scanned video is no longer on disk.", "Scan the video again.")
        clips = list(req.clips)
        fps_use = req.capture_fps_override or manifest.get("probed_capture_fps")

        def run(ctx: JobContext) -> Dict[str, Any]:
            imported: List[Dict[str, Any]] = []
            failures: List[Dict[str, Any]] = []
            first_error: Optional[BaseException] = None
            span = 1.0 / max(len(clips), 1)
            for i, clip in enumerate(clips):
                ctx.check_cancelled()
                label = sanitize_label(clip.label, 160) or f"Net clip {i + 1}"
                did = f"del_{uuid.uuid4().hex[:10]}"
                ddir = sessions_root / session_id / did
                ddir.mkdir(parents=True, exist_ok=True)
                try:
                    ctx.update(stage="slicing", progress=i * span, message=f"Cutting clip {i + 1} of {len(clips)}.")
                    sliced = slice_video_segment(src_vid, ddir / "source.mp4", clip.start_frame, clip.end_frame)
                    out = _ingest_clip(
                        ctx, session_id=session_id, raw_vid=sliced, ddir=ddir, did=did, label=label,
                        opts=IngestOptions(
                            source="scan", capture_fps_override=fps_use, bowling_arm=req.bowling_arm or default_arm,
                            mcc_landmarks_px=req.mcc_landmarks_px,
                            pitch_length_m=req.pitch_length_m or DEFAULT_PITCH_LENGTH_M,
                            extra_inputs={"scan_id": req.scan_id, "scan_start_frame": clip.start_frame,
                                          "scan_end_frame": clip.end_frame},
                        ),
                        progress_base=i * span, progress_span=span,
                    )
                    imported.append({"delivery_id": out["delivery_id"], "label": label, "warnings": out["warnings"]})
                except JobCancelled:
                    _remove_delivery_dir(ddir, did)
                    raise
                except Exception as exc:
                    _remove_delivery_dir(ddir, did)
                    first_error = first_error or exc
                    failures.append({"label": label, "error": _job_error_from_exception(exc)})
            if not imported and first_error is not None:
                raise first_error
            return {
                "scan_id": req.scan_id,
                "session_id": session_id,
                "deliveries": imported,
                "failures": failures,
                "_message": f"Imported {len(imported)} of {len(clips)} clips.",
            }

        job_id = jobs.submit("from_scan", run, session_id=session_id, message="Waiting to import clips.",
                             params={"scan_id": req.scan_id, "clips": len(clips)})
        return _accepted(job_id, session_id=session_id)

    @app.post("/api/sessions/{session_id}/deliveries/from-scan", status_code=202)
    def api_import_from_scan(session_id: str, req: ImportFromScanRequest) -> JSONResponse:
        """Cut the selected balls out of a scanned video (no second upload) and analyse them in one job."""
        ses = _get_session_or_404(session_id)
        manifest = _load_scan_manifest(req.scan_id)
        if manifest.get("session_id") != session_id:
            raise api_error(403, "forbidden", "That scanned video belongs to another session.", None)
        return _import_scan_clips(session_id, req, manifest, ses.get("bowling_arm"))

    @app.post("/api/bowlers/{bowler_id}/deliveries/from-scan", status_code=202)
    def api_bowler_import_from_scan(bowler_id: str, req: ImportFromScanRequest) -> JSONResponse:
        b = _get_bowler_or_404(bowler_id)
        manifest = _load_scan_manifest(req.scan_id)
        ses_id = str(manifest.get("session_id", ""))
        ses = db.get_session(ses_id)
        if not ses or ses.get("bowler_id") != bowler_id:
            raise api_error(403, "forbidden", "That scanned video belongs to another bowler.", None)
        return _import_scan_clips(ses_id, req, manifest, b.get("bowling_arm", "right"))

    @app.post("/api/bowlers/{bowler_id}/sessions/live", status_code=202)
    async def api_live_session(bowler_id: str, request: Request) -> JSONResponse:
        """Multipart `{video, marks_json: [{t_s}], fps_hint?, view_hint?, label?, bowling_arm?, pitch_length_m?}`.

        Creates a session, cuts a clip around each ball mark (3.0 s before to 1.5 s after) and analyses each clip.
        """
        b = _get_bowler_or_404(bowler_id)
        received = await _receive_video(request)
        assert received.path is not None
        try:
            form: LiveSessionForm = parse_form(LiveSessionForm, received.fields)
        except BaseException:
            received.path.unlink(missing_ok=True)
            raise
        live_id = f"live_{uuid.uuid4().hex[:10]}"
        src = uploads_root / f"{live_id}{received.path.suffix}"
        os.replace(received.path, src)
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")
        ses = db.create_session(bowler_id, title=f"Live session, {stamp} UTC", notes="Recorded with the live camera.")
        session_id = ses["id"]
        marks = sorted(m.t_s for m in form.marks_json)
        base_label = sanitize_label(form.label, 140) or "Live ball"
        arm = form.bowling_arm or b.get("bowling_arm", "right")

        def run(ctx: JobContext) -> Dict[str, Any]:
            imported: List[Dict[str, Any]] = []
            failures: List[Dict[str, Any]] = []
            first_error: Optional[BaseException] = None
            try:
                meta = probe_video_metadata(src)
                container_fps = float(meta.container_fps or 30.0)
                n_total = int(meta.num_frames or 0)
                span = 1.0 / len(marks)
                for i, t_s in enumerate(marks):
                    ctx.check_cancelled()
                    label = f"{base_label} {i + 1}"
                    did = f"del_{uuid.uuid4().hex[:10]}"
                    ddir = sessions_root / session_id / did
                    ddir.mkdir(parents=True, exist_ok=True)
                    start_f = max(0, int(math.floor((t_s - _LIVE_PRE_S) * container_fps)))
                    end_f = int(math.ceil((t_s + _LIVE_POST_S) * container_fps))
                    if n_total > 0:
                        end_f = min(end_f, n_total - 1)
                    try:
                        if end_f - start_f < 5:
                            raise api_error(422, "mark_out_of_range", f"Ball mark {i + 1} is past the end of the recording.",
                                            None)
                        ctx.update(stage="slicing", progress=i * span, message=f"Cutting ball {i + 1} of {len(marks)}.")
                        sliced = slice_video_segment(src, ddir / "source.mp4", start_f, end_f)
                        out = _ingest_clip(
                            ctx, session_id=session_id, raw_vid=sliced, ddir=ddir, did=did, label=label,
                            opts=IngestOptions(
                                source="live", capture_fps_override=form.fps_hint, bowling_arm=arm,
                                pitch_length_m=form.pitch_length_m or DEFAULT_PITCH_LENGTH_M, view_hint=form.view_hint,
                                extra_inputs={"live_mark_t_s": t_s, "live_window_s": [_LIVE_PRE_S, _LIVE_POST_S]},
                            ),
                            progress_base=i * span, progress_span=span,
                        )
                        imported.append({"delivery_id": out["delivery_id"], "label": label, "warnings": out["warnings"]})
                    except JobCancelled:
                        _remove_delivery_dir(ddir, did)
                        raise
                    except Exception as exc:
                        _remove_delivery_dir(ddir, did)
                        first_error = first_error or exc
                        failures.append({"label": label, "error": _job_error_from_exception(exc)})
            finally:
                src.unlink(missing_ok=True)
            if not imported and first_error is not None:
                raise first_error
            return {
                "session_id": session_id,
                "deliveries": imported,
                "failures": failures,
                "_message": f"Analysed {len(imported)} of {len(marks)} balls.",
            }

        job_id = jobs.submit("live_session", run, session_id=session_id, bowler_id=bowler_id,
                             message="Recording received. Waiting to start.", params={"marks": len(marks)},
                             on_abort=lambda: src.unlink(missing_ok=True))
        return _accepted(job_id, session_id=session_id)

    # ---- routes: one delivery -----------------------------------------------------------------------------------
    def _delivery_detail(delivery_id: str) -> Dict[str, Any]:
        rec = _get_live_delivery(delivery_id)
        ddir = Path(rec["data_dir"])
        fs_dict: Optional[Dict[str, Any]] = None
        story_dict: Optional[Dict[str, Any]] = None
        card_dict: Optional[Dict[str, Any]] = None
        if rec.get("fact_sheet_json"):
            fs_obj, story_obj, card_obj = _resolve_delivery_story_and_card(rec)
            fs_dict = fs_obj.model_copy(update={"coaching_story": story_obj}).model_dump()
            story_dict = story_obj.model_dump()
            card_dict = card_obj.model_dump()
        tel_path = ddir / "telemetry.json"
        tel = json.loads(tel_path.read_text(encoding="utf-8")) if tel_path.exists() else None
        rep_path = ddir / "coaching_report.md"
        rep_md = rep_path.read_text(encoding="utf-8") if rep_path.exists() else ""
        return {
            "delivery": {
                "id": rec["id"],
                "session_id": rec["session_id"],
                "bowler_id": rec.get("bowler_id"),
                "label": rec["label"],
                "pipeline_mode": rec["pipeline_mode"],
                "status": rec["status"],
                "is_sample": bool(rec.get("is_sample")),
                "overrides": rec["overrides"],
                "inputs": rec.get("inputs") or {},
                "isb_summary": rec["isb_summary"],
                "pan_summary": rec["pan_summary"],
                "video_proxy_url": f"/api/deliveries/{delivery_id}/video",
                "created_at": rec.get("created_at"),
                "updated_at": rec.get("updated_at"),
            },
            "card": card_dict,
            "story": story_dict,
            "fact_sheet": fs_dict,
            "telemetry": tel,
            "report_markdown": rep_md,
            "notes": db.list_notes(delivery_id),
            "annotations": db.get_annotations(delivery_id),
            "mcc_landmarks_3d": {k: list(v) for k, v in MCC_PITCH_LANDMARKS_M.items()},
            **delivery_extras(db, delivery_id),
        }

    @app.get("/api/deliveries/{delivery_id}")
    def api_get_delivery(delivery_id: str) -> Dict[str, Any]:
        return _delivery_detail(delivery_id)

    def _etag_response(request: Request, etag: str, make: Callable[[], Tuple[bytes, Dict[str, str]]], media_type: str) -> Response:
        quoted = f'"{etag}"'
        if request.headers.get("if-none-match") == quoted:
            return Response(status_code=304, headers={"ETag": quoted, "Cache-Control": "no-cache"})
        body, extra = make()
        return Response(content=body, media_type=media_type, headers={"ETag": quoted, "Cache-Control": "no-cache", **extra})

    @app.get("/api/deliveries/{delivery_id}/frame/{frame_idx}.jpg")
    def api_get_delivery_frame_jpg(delivery_id: str, frame_idx: int, request: Request, w: int = 480) -> Response:
        rec = _get_live_delivery(delivery_id)
        p = Path(rec["proxy_path"] or rec["video_path"])
        if not p.exists():
            raise api_error(404, "not_found", "The playback video for this ball is missing.", None)
        safe_w = snap_frame_width(w)
        etag = f"{file_signature(p)}-{int(frame_idx)}-{safe_w}"

        def make() -> Tuple[bytes, Dict[str, str]]:
            try:
                return extract_proxy_frame_jpeg(p, frame_idx=frame_idx, cache_dir=Path(rec["data_dir"]) / "frames", max_width=safe_w), {}
            except FrameOutOfRange as exc:
                raise api_error(404, "frame_out_of_range", "That frame is outside this clip.", None) from exc

        return _etag_response(request, etag, make, "image/jpeg")

    @app.get("/api/deliveries/{delivery_id}/video")
    def api_stream_delivery_video(delivery_id: str) -> FileResponse:
        rec = _get_live_delivery(delivery_id)
        p = Path(rec["proxy_path"] or rec["video_path"])
        if not p.exists():
            raise api_error(404, "not_found", "The playback video for this ball is missing.", None)
        return FileResponse(str(p), media_type="video/mp4", filename=f"{delivery_id}_proxy.mp4")

    def _ball_deleted_during_job() -> ApiError:
        return api_error(409, "ball_deleted", "The ball was deleted while it was being re-tracked, so nothing was saved.",
                         None)

    def _run_retrack(
        ctx: JobContext, delivery_id: str, anchor: Optional[Tuple[float, float]], anchor_frame_idx: Optional[int]
    ) -> Dict[str, Any]:
        rec = _get_live_delivery(delivery_id)
        raw_vid = Path(rec["video_path"])
        ddir = Path(rec["data_dir"])
        inputs = dict(rec.get("inputs") or {})
        ov = dict(rec.get("overrides") or {})
        audit = VideoAudit.model_validate_json((ddir / "audit.json").read_text(encoding="utf-8"))
        start_f = int(inputs.get("start_frame", rec.get("start_frame") or 0))
        end_f = inputs.get("end_frame", rec.get("end_frame"))
        src_indices = audit.source_frame_indices or list(range(start_f, start_f + audit.num_frames))
        pitch_len = float(inputs.get("pitch_length_m") or DEFAULT_PITCH_LENGTH_M)
        cal_pre = _calibrate_landmarks(ov.get("mcc_landmarks_px"), audit.width, audit.height, pitch_len)
        arm = ov.get("bowling_arm") or inputs.get("bowling_arm")
        eff_fps = ov.get("capture_fps_override") or inputs.get("effective_fps")
        ctx.update(stage="tracking", progress=0.2, message="Re-tracking the bowler in 3D.")
        # Job-unique temp name: two re-tracks of one ball never share, or clean up, each other's file (P2-4).
        new_npz = ddir / f"raw_nlf.retrack.{ctx.job_id}.npz"
        try:
            pipeline_mode = _run_pose_and_save_npz(
                ctx, raw_vid, new_npz, audit, src_indices, start_f, end_f, eff_fps, arm, cal_pre, pitch_len, anchor,
                anchor_frame_idx,
            )
            audit, src_indices, realign_warning = _reconcile_frame_count(new_npz, audit, src_indices)
            if not db.row_exists("deliveries", delivery_id):
                raise _ball_deleted_during_job()
        except BaseException as exc:
            new_npz.unlink(missing_ok=True)
            if isinstance(exc, Exception) and not isinstance(exc, ApiError) and not db.row_exists("deliveries", delivery_id):
                # Hard-deleted mid-job: its folder vanished under the engine call, which is why this failed.
                _remove_delivery_dir(ddir, delivery_id)
                raise _ball_deleted_during_job() from exc
            raise
        try:
            os.replace(new_npz, ddir / "raw_nlf.npz")
            if realign_warning:
                build_all_intra_scrub_proxy(raw_vid, Path(rec["proxy_path"]), source_frame_indices=src_indices, proxy_fps=PROXY_FPS)
            ctx.update(stage="measuring", progress=0.8, message="Measuring again with the new tracking.")
            _finalize_ingested_npz(raw_vid, ddir, audit, src_indices, arm, cal_pre, pipeline_mode, pitch_len)
            # Re-read the row: a rename, event or calibration edit, or a ball mark made during the minutes of
            # tracking must survive (P1-2). Recompute with the current overrides and write only analysis columns.
            fresh = db.get_delivery_with_bowler(delivery_id)
            if fresh is None:
                raise _ball_deleted_during_job()
            _sync_bowler_height(ddir, fresh.get("bowler_id"))
            res = recompute_delivery_cpu(ddir, bowler_id=fresh["label"], overrides=dict(fresh.get("overrides") or {}),
                                         video_path=raw_vid, proxy_fps=PROXY_FPS)
            inputs_new = {**(fresh.get("inputs") or {}),
                          "retracked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                          "anchor_xy_norm": list(anchor) if anchor else None,
                          "intrinsics_K": cal_pre.camera_matrix_K if cal_pre is not None else inputs.get("intrinsics_K"),
                          "frame_count": int(audit.num_frames)}
            saved = db.update_delivery_analysis(
                delivery_id,
                fact_sheet_json=res["fact_sheet"].model_dump_json(),
                isb_summary=res["isb_summary"],
                pan_summary=res["pan_summary"],
                inputs=inputs_new,
                pipeline_mode=pipeline_mode,
            )
            if not saved:
                raise _ball_deleted_during_job()
        except BaseException as exc:
            # Hard-deleted mid-job: drop whatever this job wrote back into the removed folder.
            _remove_delivery_dir(ddir, delivery_id)
            if isinstance(exc, Exception) and not isinstance(exc, ApiError) and not db.row_exists("deliveries", delivery_id):
                raise _ball_deleted_during_job() from exc
            raise
        ctx.add_delivery(delivery_id)
        return {
            "delivery_id": delivery_id,
            "anchor_xy_norm": [round(anchor[0], 4), round(anchor[1], 4)] if anchor else None,
            "anchor_frame_idx": anchor_frame_idx,
            "warnings": [realign_warning] if realign_warning else [],
            "_message": "Re-tracking complete.",
        }

    @app.post("/api/deliveries/{delivery_id}/retrack-bowler", status_code=202)
    def api_retrack_bowler(delivery_id: str, req: RetrackBowlerRequest) -> JSONResponse:
        """Re-run 3D tracking as a job. With `anchor_xy_norm` it locks onto the tapped person (on frame
        `anchor_frame_idx` of the analysed clip when given); without it, it refits with the current calibration's focal
        length (the refit `needs_gpu_refit_for_K` asks for)."""
        rec = _get_live_delivery(delivery_id)
        if rec.get("is_sample") or str(rec.get("pipeline_mode")) in ("single_view_studio", "real_clip_fixture", "dual_3d_ray_fusion"):
            raise api_error(400, "not_supported", "Re-tracking needs an uploaded video clip.",
                            "Samples and two-phone balls cannot be re-tracked.")
        if not Path(rec["video_path"]).exists():
            raise api_error(404, "not_found", "The original video for this ball is missing.", None)
        anchor = (float(req.anchor_xy_norm[0]), float(req.anchor_xy_norm[1])) if req.anchor_xy_norm else None
        if req.anchor_frame_idx is not None:
            if anchor is None:
                raise api_error(422, "invalid_input", "Tap the bowler as well as choosing the frame.", None)
            n_frames = VideoAudit.model_validate_json((Path(rec["data_dir"]) / "audit.json").read_text(encoding="utf-8")).num_frames
            if req.anchor_frame_idx >= n_frames:
                raise api_error(422, "invalid_input", f"The frame must be between 0 and {n_frames - 1}.", None)
        anchor_frame = req.anchor_frame_idx
        job_id = jobs.submit("retrack", lambda ctx: _run_retrack(ctx, delivery_id, anchor, anchor_frame),
                             session_id=rec["session_id"], message="Waiting to re-track.")
        return _accepted(job_id, delivery_id=delivery_id)

    @app.get("/api/deliveries/{delivery_id}/annotations")
    def api_get_annotations(delivery_id: str) -> Dict[str, Any]:
        _get_live_delivery(delivery_id)
        return {"delivery_id": delivery_id, "annotations": db.get_annotations(delivery_id)}

    @app.put("/api/deliveries/{delivery_id}/annotations")
    def api_save_annotations(delivery_id: str, req: SaveAnnotationsRequest) -> Dict[str, Any]:
        _get_live_delivery(delivery_id)
        return {"delivery_id": delivery_id, "annotations": db.save_annotations(delivery_id, req.annotations)}

    @app.get("/api/deliveries/{delivery_id}/notes")
    def api_list_notes(delivery_id: str) -> Dict[str, Any]:
        _get_live_delivery(delivery_id)
        return {"delivery_id": delivery_id, "notes": db.list_notes(delivery_id)}

    @app.post("/api/deliveries/{delivery_id}/notes")
    def api_add_note(delivery_id: str, req: CreateNoteRequest) -> Dict[str, Any]:
        _get_live_delivery(delivery_id)
        body = req.body.strip()
        if not body:
            raise api_error(422, "invalid_input", "The note is empty.", None)
        note = db.add_note(delivery_id, body, frame_idx=req.frame_idx, timestamp_s=req.timestamp_s,
                           tag=sanitize_label(req.tag, 40))
        return {"note": note}

    @app.delete("/api/deliveries/{delivery_id}/notes/{note_id}")
    def api_delete_note(delivery_id: str, note_id: str) -> Dict[str, Any]:
        """Delete a note; a voice-over note's recording goes with it (row and file), so it is never exported."""
        rec = _get_live_delivery(delivery_id)
        if not db.delete_note(delivery_id, note_id):
            raise api_error(404, "not_found", "That note was not found.", None)
        rel = pop_note_media(db, delivery_id, note_id)
        if rel:
            ddir = Path(rec["data_dir"]).resolve()
            media_file = (ddir / rel).resolve()
            if ddir in media_file.parents:
                media_file.unlink(missing_ok=True)
        return {"deleted": True, "note_id": note_id}

    @app.post("/api/deliveries/{delivery_id}/preview-calibration")
    def api_preview_calibration(delivery_id: str, req: PreviewCalibrationRequest) -> Dict[str, Any]:
        """Live pitch-calibration preview (wireframe and reprojection error) before saving."""
        rec = _get_live_delivery(delivery_id)
        ddir = Path(rec["data_dir"])
        audit = VideoAudit.model_validate_json((ddir / "audit.json").read_text(encoding="utf-8"))
        ov = rec.get("overrides") or {}
        pitch_len = float(
            req.pitch_length_m or ov.get("pitch_length_m") or (rec.get("inputs") or {}).get("pitch_length_m") or DEFAULT_PITCH_LENGTH_M
        )
        cal = _calibrate_landmarks(req.mcc_landmarks_px, audit.width, audit.height, pitch_len)
        assert cal is not None
        return {
            "calibration": cal.model_dump(),
            "mcc_wireframe_2d": project_mcc_wireframe_2d(cal),
            "reprojection_error_px": cal.reprojection_error_px,
        }

    def _recompute_and_save(delivery_id: str, overrides: Dict[str, Any]) -> Dict[str, Any]:
        """Recompute with the given full override set and save it. Only analysis columns and overrides are written,
        so notes, drawings and a rename made meanwhile survive."""
        rec = _get_live_delivery(delivery_id)
        _sync_bowler_height(Path(rec["data_dir"]), rec.get("bowler_id"))
        try:
            res = recompute_delivery_cpu(
                data_dir=rec["data_dir"],
                bowler_id=rec["label"],
                overrides=overrides,
                video_path=rec["video_path"] or None,
                proxy_fps=_proxy_fps_for(rec),
            )
        except (ValueError, np.linalg.LinAlgError) as exc:
            if overrides.get("mcc_landmarks_px") or overrides.get("two_wickets_px"):
                raise _calibration_failed(exc) from exc
            raise
        if not db.update_delivery_analysis(
            delivery_id,
            fact_sheet_json=res["fact_sheet"].model_dump_json(),
            isb_summary=res["isb_summary"],
            pan_summary=res["pan_summary"],
            overrides=overrides,
        ):
            raise api_error(404, "not_found", "That ball was not found.", "It may have been deleted.")
        saved_rec = db.get_delivery(delivery_id) or rec
        _, story_obj, _ = _resolve_delivery_story_and_card(saved_rec)
        return {
            "recompute_ms": res["recompute_ms"],
            "needs_gpu_refit_for_K": res["needs_gpu_refit_for_K"],
            "overrides": overrides,
            "fact_sheet": res["fact_sheet"].model_dump(),
            "story": story_obj.model_dump(),
            "telemetry": res["telemetry"],
            "report_markdown": res["report_markdown"],
            "isb_summary": res["isb_summary"],
            "pan_summary": res["pan_summary"],
            "fps_prompt": res["fps_prompt"],
            "refusal": res["refusal"],
        }

    @app.post("/api/deliveries/{delivery_id}/recompute")
    def api_recompute_delivery(delivery_id: str, req: RecomputeRequest) -> Dict[str, Any]:
        """Instant CPU recompute. See `RecomputeRequest` for the merge rule; the merged overrides are echoed back."""
        rec = _get_live_delivery(delivery_id)
        audit = VideoAudit.model_validate_json((Path(rec["data_dir"]) / "audit.json").read_text(encoding="utf-8"))
        n = int(audit.num_frames)
        merged: Dict[str, Any] = dict(rec.get("overrides") or {})
        for key in req.reset:
            merged.pop(key, None)
        patch = req.model_dump(exclude_unset=True, exclude={"reset"})
        for key, val in patch.items():
            if key == "event_overrides":
                if val is None:
                    merged.pop(key, None)
                    continue
                ev = dict(merged.get(key) or {})
                for ek, evv in val.items():
                    if evv is None:
                        ev.pop(ek, None)
                    else:
                        if not (0.0 <= float(evv) <= n - 1):
                            raise api_error(422, "invalid_input", f"The {ek.replace('_frame', '').upper()} frame must be between 0 and {n - 1}.",
                                            "Pick a frame inside the clip.")
                        ev[ek] = float(evv)
                if ev:
                    merged[key] = ev
                else:
                    merged.pop(key, None)
            elif val is None:
                merged.pop(key, None)
            else:
                merged[key] = val
        if merged.get("pan_anchor_frame") is not None and not (0 <= int(merged["pan_anchor_frame"]) < n):
            raise api_error(422, "invalid_input", f"The pan anchor frame must be between 0 and {n - 1}.", None)
        if merged.get("workload") is not None:
            try:
                WorkloadContext.model_validate(merged["workload"])
            except ValidationError as exc:
                detail = validation_detail(list(exc.errors()))
                raise ApiError(422, "invalid_input", "The workload details were not accepted.", detail["hint"],
                               {"fields": detail["fields"]}) from exc
        if merged.get("mcc_landmarks_px"):
            pitch_len = float(
                merged.get("pitch_length_m") or (rec.get("inputs") or {}).get("pitch_length_m") or DEFAULT_PITCH_LENGTH_M
            )
            _calibrate_landmarks(merged["mcc_landmarks_px"], audit.width, audit.height, pitch_len)
        return _recompute_and_save(delivery_id, merged)

    @app.post("/api/deliveries/{delivery_id}/confirm-fps")
    def api_confirm_fps(delivery_id: str, req: ConfirmFpsRequest) -> Dict[str, Any]:
        """Recompute at the rate the clip was filmed at (frame-rate status "confirmed"); every frame time, duration
        and speed is rescaled. Stored as the `capture_fps_override`; the response matches `/recompute`."""
        rec = _get_live_delivery(delivery_id)
        audit = VideoAudit.model_validate_json((Path(rec["data_dir"]) / "audit.json").read_text(encoding="utf-8"))
        playback = min(float(audit.fps), float(audit.container_fps or audit.fps))
        if req.capture_fps < 0.8 * playback:
            raise api_error(
                422,
                "invalid_input",
                f"{req.capture_fps:g} fps is slower than this video plays back ({playback:.0f} fps).",
                "Pick the rate the camera recorded at, for example 120 or 240 for slow motion.",
            )
        merged: Dict[str, Any] = dict(rec.get("overrides") or {})
        merged["capture_fps_override"] = float(req.capture_fps)
        return _recompute_and_save(delivery_id, merged)

    @app.post("/api/deliveries/{delivery_id}/coach/ask")
    def api_coach_ask(delivery_id: str, req: CoachAskRequest) -> Dict[str, Any]:
        """Grounded copilot with a numeric verifier. External LLMs only when the server opts in."""
        rec = _get_live_delivery(delivery_id)
        if not rec.get("fact_sheet_json"):
            raise api_error(404, "not_found", "This ball has no analysis yet.", None)
        fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
        ans = ask_grounded_coach(req.question, fs, use_external_llm=bool(req.use_external_llm and allow_external_llm))
        return {
            "answer_markdown": ans.answer_markdown,
            "cited_metric_keys": ans.cited_metric_keys,
            "verification_passed": ans.verification_passed,
            "blocked_violations": ans.blocked_violations,
            "generator_mode": ans.generator_mode,
        }

    @app.post("/api/deliveries/{delivery_id}/export-reel")
    def api_export_reel(delivery_id: str) -> Dict[str, Any]:
        """Render the 1080x1920 breakdown reel MP4 on demand."""
        rec = _get_live_delivery(delivery_id)
        ddir = Path(rec["data_dir"])
        if not rec.get("fact_sheet_json") or not (ddir / "raw_nlf.npz").exists() or not (ddir / "telemetry.json").exists():
            raise api_error(404, "not_found", "This ball has no analysis to render.", None)
        fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
        ensure_free_space(ddir, 50 * 1024 * 1024, min_free_mb)
        z = np.load(ddir / "raw_nlf.npz", allow_pickle=False)
        j2d = z["joints2d_px"].astype(np.float64)
        tel = json.loads((ddir / "telemetry.json").read_text(encoding="utf-8"))
        jw = np.asarray(tel["joints3d_world_m"], dtype=np.float64)
        out_reel = render_truthful_breakdown_reel_9x16(
            video_path=rec["proxy_path"] or rec["video_path"],
            start_frame=0,
            joints2d_px=j2d,
            joints_world_m=jw,
            fact_sheet=fs,
            out_path=ddir / "truthful_breakdown_9x16.mp4",
            source_frame_indices=list(range(len(j2d))),
        )
        return {"reel_url": f"/api/deliveries/{delivery_id}/reel", "size_bytes": out_reel.stat().st_size}

    @app.get("/api/deliveries/{delivery_id}/reel")
    def api_download_reel(delivery_id: str) -> FileResponse:
        rec = _get_live_delivery(delivery_id)
        p = Path(rec["data_dir"]) / "truthful_breakdown_9x16.mp4"
        if not p.exists():
            raise api_error(404, "not_found", "The reel has not been made yet.", "Make the reel first.")
        return FileResponse(str(p), media_type="video/mp4", filename=f"{delivery_id}_reel_9x16.mp4")

    # ---- routes: two-phone fusion (F-03) ------------------------------------------------------------------------
    def _fusion_refusals(session_id: str, req: DualFuseRequest) -> Tuple[List[Dict[str, str]], Optional[Dict[str, Any]]]:
        reasons: List[Dict[str, str]] = []

        def refuse(code: str, message: str) -> None:
            reasons.append({"code": code, "message": message})

        if req.delivery_id_a == req.delivery_id_b:
            refuse("same_delivery", "Both picks are the same ball. Pick the side-on clip and the behind clip of one ball.")
            return reasons, None
        rec_a = db.get_delivery_with_bowler(req.delivery_id_a)
        rec_b = db.get_delivery_with_bowler(req.delivery_id_b)
        if not rec_a or rec_a.get("deleted_at") or not rec_b or rec_b.get("deleted_at"):
            raise api_error(404, "not_found", "Both balls must exist.", None)
        if not rec_a.get("fact_sheet_json") or not rec_b.get("fact_sheet_json"):
            raise api_error(409, "fusion_refused", "Both balls need a finished analysis first.", None)
        ses = _get_session_or_404(session_id)
        if rec_a["session_id"] != session_id or rec_b["session_id"] != session_id:
            refuse("different_session", "Both clips must belong to this session.")
        if rec_a.get("bowler_id") != rec_b.get("bowler_id") or rec_a.get("bowler_id") != ses.get("bowler_id"):
            refuse("different_bowler", "The two clips are from different bowlers.")
        if "dual_3d_ray_fusion" in (rec_a["pipeline_mode"], rec_b["pipeline_mode"]):
            refuse("already_fused", "One pick is already a two-phone ball; fusing it again would count the same evidence twice.")
        vid_a, vid_b = rec_a.get("video_path") or "", rec_b.get("video_path") or ""
        same_file = bool(vid_a) and vid_a == vid_b
        if not same_file:
            npz_a, npz_b = Path(rec_a["data_dir"]) / "raw_nlf.npz", Path(rec_b["data_dir"]) / "raw_nlf.npz"
            if npz_a.exists() and npz_b.exists() and npz_a.stat().st_size == npz_b.stat().st_size:
                same_file = hashlib.sha256(npz_a.read_bytes()).digest() == hashlib.sha256(npz_b.read_bytes()).digest()
        if same_file:
            refuse("same_clip", "Both picks come from the same video, so there is no second viewpoint.")
        fs_a = BiomechanicalFactSheet.model_validate_json(rec_a["fact_sheet_json"])
        fs_b = BiomechanicalFactSheet.model_validate_json(rec_b["fact_sheet_json"])
        if fs_a.bowling_arm != fs_b.bowling_arm:
            refuse("different_arm", "The two clips disagree on the bowling arm.")
        d_az = abs((fs_a.calibration.azimuth_deg - fs_b.calibration.azimuth_deg + 180.0) % 360.0 - 180.0)
        baseline_sin = abs(math.sin(math.radians(d_az)))
        if baseline_sin < 0.45:
            refuse(
                "cameras_too_similar",
                f"The two cameras look along nearly the same line ({d_az:.0f} degrees apart). Film one from the side and one from behind.",
            )
        ctx_data: Optional[Dict[str, Any]] = None
        if not reasons:
            za = np.load(Path(rec_a["data_dir"]) / "raw_nlf.npz", allow_pickle=False)
            zb = np.load(Path(rec_b["data_dir"]) / "raw_nlf.npz", allow_pickle=False)
            jwa = transform_cam_to_pitch_world(za["joints3d_cam_m"].astype(np.float64), fs_a.calibration)
            jwb = transform_cam_to_pitch_world(zb["joints3d_cam_m"].astype(np.float64), fs_b.calibration)
            sync = synchronize_dual_view_trajectories(
                jwa, float(fs_a.audit.fps), jwb, float(fs_b.audit.fps), bowling_arm=fs_a.bowling_arm,
                unc_a=za["joint_uncertainties_m"].astype(np.float64), unc_b=zb["joint_uncertainties_m"].astype(np.float64),
            )
            ok_sync, sync_reason = assess_sync_quality(sync)
            if not ok_sync:
                refuse("sync_failed", sync_reason)
            ctx_data = {"rec_a": rec_a, "rec_b": rec_b, "fs_a": fs_a, "fs_b": fs_b, "za": za, "zb": zb, "jwa": jwa, "jwb": jwb}
        return reasons, ctx_data

    def _run_fusion(ctx: JobContext, session_id: str, req: DualFuseRequest, data: Dict[str, Any]) -> Dict[str, Any]:
        rec_a, rec_b, fs_a, fs_b = data["rec_a"], data["rec_b"], data["fs_a"], data["fs_b"]
        za, zb, jwa, jwb = data["za"], data["zb"], data["jwa"], data["jwb"]
        label = sanitize_label(req.label) or "Two-phone 3D ball"
        ctx.update(stage="fusing", progress=0.2, message="Synchronising the two phones and fusing in 3D.")
        try:
            fused = fuse_dual_view_3d_trajectories(
                bowler_id=label,
                bowling_arm=fs_a.bowling_arm,
                joints_world_a=jwa,
                cal_a=fs_a.calibration,
                audit_a=fs_a.audit,
                joints_world_b=jwb,
                cal_b=fs_b.calibration,
                audit_b=fs_b.audit,
                unc_a=za["joint_uncertainties_m"].astype(np.float64),
                unc_b=zb["joint_uncertainties_m"].astype(np.float64),
                in_frame_a=za["joint_in_frame"].astype(bool),
                in_frame_b=zb["joint_in_frame"].astype(bool),
            )
        except ValueError as exc:
            raise api_error(409, "fusion_refused", str(exc), "Pick a side-on clip and a behind clip of the same ball.",
                            {"reasons": [{"code": "fusion_refused", "message": str(exc)}]}) from exc

        fused_fs = fused.fact_sheet
        cached_ball_metric: Optional[Dict[str, Any]] = None
        ctx.update(stage="measuring", progress=0.5, message="Measuring the fused ball.")
        real_candidates = [
            (abs(math.sin(math.radians(fs_a.calibration.azimuth_deg))), rec_a, fs_a, za, jwa),
            (abs(math.sin(math.radians(fs_b.calibration.azimuth_deg))), rec_b, fs_b, zb, jwb),
        ]
        real_candidates.sort(key=lambda item: item[0], reverse=True)
        for _, rec_s, fs_s, zs, jws in real_candidates:
            if rec_s.get("is_sample") or str(rec_s["pipeline_mode"]) in ("single_view_studio", "real_clip_fixture"):
                continue
            vp = Path(rec_s["video_path"]) if rec_s.get("video_path") else None
            if vp is None or not vp.exists():
                continue
            wri_i = JOINT_IDX["rwri" if fs_s.bowling_arm == BowlingArm.RIGHT else "lwri"]
            u_arr = zs["joint_uncertainties_m"].astype(np.float64)
            wri_u = float(u_arr[min(fs_s.events.br.frame_idx, len(u_arr) - 1), wri_i])
            ball_res = estimate_ball_release_speed_video(
                video_path=vp,
                joints2d_px=zs["joints2d_px"].astype(np.float64),
                joints_world_m=jws,
                audit=fs_s.audit,
                cal=fs_s.calibration,
                events=fs_s.events,
                bowling_arm=fs_s.bowling_arm,
                wrist_unc_m=max(wri_u, 0.12),
            )
            if not ball_res.metric.suppressed:
                new_metrics = dict(fused_fs.metrics)
                new_metrics["ball_release_speed_kph"] = ball_res.metric
                fused_fs = fused_fs.model_copy(update={"metrics": new_metrics})
                cached_ball_metric = ball_res.metric.model_dump()
                break

        did_f = f"del_fused_{uuid.uuid4().hex[:8]}"
        ddir = sessions_root / session_id / did_f
        ddir.mkdir(parents=True, exist_ok=True)
        try:
            Ka = np.asarray(fs_a.calibration.camera_matrix_K, dtype=np.float64).reshape(3, 3)
            Ra = np.asarray(fs_a.calibration.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
            ta = np.asarray(fs_a.calibration.translation_t, dtype=np.float64).reshape(3)
            j_cam_f = np.einsum("ij,tkj->tki", Ra, fused.joints_world_fused) + ta[None, None, :]
            z_safe = np.maximum(j_cam_f[:, :, 2:3], 0.2)
            j2d_f = np.einsum("ij,tkj->tki", Ka, j_cam_f)[:, :, :2] / z_safe
            np.savez_compressed(
                ddir / "raw_nlf.npz",
                joints3d_cam_m=j_cam_f.astype(np.float32),
                joints2d_px=j2d_f.astype(np.float32),
                joint_uncertainties_m=fused.joint_uncertainties_fused.astype(np.float32),
                joint_in_frame=fused.joint_in_frame_fused.astype(np.bool_),
                valid_mask=np.ones(len(j_cam_f), dtype=np.bool_),
                cov_world_fused=fused.cov_world_fused.astype(np.float32),
                dual_baseline_sin=np.array(float(fused.baseline_sin), dtype=np.float64),
            )
            synthetic_source = bool(rec_a.get("is_sample")) and str(rec_a["pipeline_mode"]) == "single_view_studio"
            (ddir / "audit.json").write_text(fused_fs.audit.model_dump_json(indent=2), encoding="utf-8")
            (ddir / "base_calibration.json").write_text(fused_fs.calibration.model_dump_json(indent=2), encoding="utf-8")
            (ddir / "meta.json").write_text(
                json.dumps(
                    {
                        "bowling_arm": fs_a.bowling_arm.value,
                        "pipeline_mode": "dual_3d_ray_fusion",
                        "dual_baseline_sin": float(fused.baseline_sin),
                        "nlf_fx_used": float(Ka[0, 0]),
                        "is_noiseless_synthetic": synthetic_source,
                        "source_delivery_ids": [req.delivery_id_a, req.delivery_id_b],
                        "cached_ball_speed_metric": cached_ball_metric,
                        "proxy_fps": PROXY_FPS,
                    }
                ),
                encoding="utf-8",
            )
            (ddir / "fact_sheet.json").write_text(fused_fs.model_dump_json(indent=2), encoding="utf-8")
            rep = ask_grounded_coach("Give a complete verified summary of this dual-view fused delivery.", fused_fs)
            (ddir / "coaching_report.md").write_text(rep.answer_markdown, encoding="utf-8")
            v5_b = getattr(fused, "v5_bundle", None)
            tel = build_telemetry_v2(
                joints_world_m=fused.joints_world_fused,
                joints2d_px=j2d_f,
                joint_uncertainties_m=fused.joint_uncertainties_fused,
                joint_in_frame=fused.joint_in_frame_fused,
                kin_series=fused.kinematics.series,
                audit=fused_fs.audit,
                cal=fused_fs.calibration,
                events=fused.events,
                proxy_fps=PROXY_FPS,
                bowling_arm=fs_a.bowling_arm,
                sequence_series=getattr(v5_b, "sequence_series", None),
                wrist_rel_speed_mps=getattr(v5_b, "wrist_rel_speed_mps", None),
            )
            (ddir / "telemetry.json").write_text(json.dumps(tel), encoding="utf-8")

            ctx.update(stage="building_proxy", progress=0.75, message="Preparing playback.")
            proxy_mp4: Optional[Path] = None
            if not (rec_a.get("is_sample") or str(rec_a["pipeline_mode"]) in ("single_view_studio", "real_clip_fixture")):
                real_src_a = Path(rec_a["video_path"]) if rec_a.get("video_path") else None
                if real_src_a and real_src_a.exists():
                    src_a_idx = fs_a.audit.source_frame_indices or list(range(len(jwa)))
                    fused_fps = max(float(fused_fs.audit.fps), 1.0)
                    t_grid_a = fused.sync.overlap_start_a_s + np.arange(len(j_cam_f), dtype=np.float64) / fused_fps
                    raw_a_pos = np.clip(np.round(t_grid_a * max(float(fs_a.audit.fps), 1.0)).astype(int), 0, len(src_a_idx) - 1)
                    fused_idx = [int(src_a_idx[int(pos)]) for pos in raw_a_pos]
                    if len(fused_idx) == len(j_cam_f):
                        proxy_mp4 = build_all_intra_scrub_proxy(real_src_a, ddir / "scrub_proxy.mp4",
                                                                source_frame_indices=fused_idx, proxy_fps=PROXY_FPS)
            if proxy_mp4 is None:
                proxy_mp4 = render_synthetic_proxy_video(
                    j2d_f,
                    fused_fs.audit.width,
                    fused_fs.audit.height,
                    ddir / "scrub_proxy.mp4",
                    proxy_fps=PROXY_FPS,
                    mcc_wireframe_2d=project_mcc_wireframe_2d(fused_fs.calibration) if fused_fs.calibration.is_intrinsics_calibrated else None,
                )
            ctx.check_cancelled()
            db.upsert_delivery(
                delivery_id=did_f,
                session_id=session_id,
                label=label,
                data_dir=ddir,
                video_path=proxy_mp4,
                proxy_path=proxy_mp4,
                pipeline_mode="dual_3d_ray_fusion",
                start_frame=0,
                end_frame=len(j_cam_f),
                status="ready",
                fact_sheet_json=fused_fs.model_dump_json(),
                inputs={"source": "fused", "source_delivery_ids": [req.delivery_id_a, req.delivery_id_b],
                        "proxy_fps": PROXY_FPS, "bowling_arm": fs_a.bowling_arm.value},
                is_sample=False,
            )
        except BaseException:
            _remove_delivery_dir(ddir, did_f)
            raise
        ctx.add_delivery(did_f)
        return {
            "delivery_id": did_f,
            "sync": {k: (v if not isinstance(v, np.generic) else v.item()) for k, v in fused.sync.__dict__.items()},
            "alignment_method": fused.alignment_method,
            "baseline_angle_deg": fused.baseline_angle_deg,
            "baseline_sin": fused.baseline_sin,
            "_message": "Two-phone ball ready.",
        }

    @app.post("/api/sessions/{session_id}/fuse-dual", status_code=202)
    def api_fuse_dual(session_id: str, req: DualFuseRequest) -> JSONResponse:
        """Two-phone fusion. Guards refuse with 409 and reasons; otherwise a job runs the fusion."""
        _get_session_or_404(session_id)
        reasons, data = _fusion_refusals(session_id, req)
        if reasons or data is None:
            raise api_error(
                409,
                "fusion_refused",
                " ".join(r["message"] for r in reasons),
                "Pick the side-on clip and the behind clip of the same ball, from the same bowler and session.",
                {"reasons": reasons},
            )
        job_id = jobs.submit("fuse_dual", lambda ctx: _run_fusion(ctx, session_id, req, data), session_id=session_id,
                             message="Waiting to fuse the two clips.")
        return _accepted(job_id, session_id=session_id)

    # ---- routes: images, exports, analytics ---------------------------------------------------------------------
    @app.get("/api/archetypes")
    def api_get_archetypes(arm: Arm = "right") -> Dict[str, Any]:
        """Illustrative reference models for each arm."""
        return {"archetypes": get_reference_archetypes(BowlingArm(arm))}

    @app.get("/api/deliveries/{delivery_id}/stroboscopic.jpg")
    @app.get("/api/deliveries/{delivery_id}/strobe.jpg")
    def api_get_stroboscopic_jpg(
        delivery_id: str,
        request: Request,
        w: int = 1280,
        skeleton: bool = False,
        trails: bool = True,
    ) -> Response:
        """Multi-exposure image; cached by a content hash of the analysis so event edits never serve a stale image (F-18)."""
        rec = _get_live_delivery(delivery_id)
        if not rec.get("fact_sheet_json"):
            raise api_error(404, "not_found", "This ball has no analysis yet.", None)
        ddir = Path(rec["data_dir"])
        tel_p = ddir / "telemetry.json"
        if not tel_p.exists():
            raise api_error(404, "not_found", "This ball has no telemetry yet.", None)
        safe_w = int(max(480, min(w, 1920)))
        vid = rec["proxy_path"] or rec["video_path"]
        content_key = hashlib.sha1(
            "|".join([rec["fact_sheet_json"], file_signature(tel_p), file_signature(vid) if Path(vid).exists() else ""]).encode("utf-8")
        ).hexdigest()[:12]
        etag = f"{content_key}-{safe_w}-{int(skeleton)}-{int(trails)}"

        def make() -> Tuple[bytes, Dict[str, str]]:
            fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
            tel = json.loads(tel_p.read_text(encoding="utf-8"))
            meta = _read_meta(ddir)
            is_syn_only = bool(rec.get("is_sample")) and not bool(meta.get("has_real_video", False))
            frames_dir = ddir / "frames"
            frames_dir.mkdir(parents=True, exist_ok=True)
            for stale in frames_dir.glob("strobo_*.jpg"):
                if not stale.name.startswith(f"strobo_{content_key}_"):
                    stale.unlink(missing_ok=True)
            cache_p = frames_dir / f"strobo_{content_key}_w{safe_w}_sk{int(skeleton)}_tr{int(trails)}.jpg"
            try:
                jpg_bytes, mode_used = render_stroboscopic_jpeg(
                    proxy_or_video_path=vid,
                    joints2d_px=np.asarray(tel["joints2d_px"], dtype=np.float64),
                    com_2d_px=np.asarray(tel["com_2d_px"], dtype=np.float64) if tel.get("com_2d_px") else None,
                    fact_sheet=fs,
                    is_synthetic_proxy=is_syn_only,
                    pan_poses_per_frame=tel.get("camera_poses_per_frame"),
                    max_width=safe_w,
                    draw_skeleton=skeleton,
                    draw_trails=trails,
                    cache_path=cache_p,
                )
            except Exception as exc:
                logger.exception("Stroboscopic render failed for %s", delivery_id)
                raise api_error(422, "render_failed", "Could not draw the multi-exposure image for this ball.", None) from exc
            return jpg_bytes, {"X-Stroboscopic-Mode": mode_used}

        return _etag_response(request, etag, make, "image/jpeg")

    @app.get("/api/deliveries/{delivery_id}/export")
    def api_export_delivery_research_data(delivery_id: str, format: Literal["csv", "json", "CSV", "JSON"] = "csv") -> Response:
        """Research export (CSV or JSON) with the NLF licence and ICC refusal notices."""
        rec = _get_live_delivery(delivery_id)
        if not rec.get("fact_sheet_json"):
            raise api_error(404, "not_found", "This ball has no analysis yet.", None)
        ddir = Path(rec["data_dir"])
        fs, story, card = _resolve_delivery_story_and_card(rec)
        tel_p = ddir / "telemetry.json"
        tel = json.loads(tel_p.read_text(encoding="utf-8")) if tel_p.exists() else {}
        fmt = format.lower()
        license_notice = (
            "NON-COMMERCIAL RESEARCH NOTICE: 3D pose trajectories extracted with NLF (isarandi/nlf, NeurIPS 2024) "
            "inherit CC-BY-NC-4.0 pretrained weight licensing. The ICC 15-degree elbow verdict is PERMANENTLY REFUSED "
            "on video (an accredited 3D optical lab at 250 Hz or more is required). This is mechanical data, not medical advice."
        )
        if fmt == "json":
            payload = {
                "export_version": "6.0",
                "licensing_and_guardrail_notice": license_notice,
                "delivery": card.model_dump(),
                "inputs": rec.get("inputs") or {},
                "fact_sheet": fs.model_copy(update={"coaching_story": story}).model_dump(),
                "telemetry": tel,
            }
            return Response(
                content=json.dumps(payload, indent=2),
                media_type="application/json",
                headers={"Content-Disposition": f'attachment; filename="{delivery_id}_biomechanics.json"'},
            )

        buf = io.StringIO()
        buf.write("# SportsPostureAnalysis Studio: trajectory and metric export\n")
        buf.write(f"# {license_notice}\n")
        buf.write(
            f"# delivery_id={delivery_id}, label={_csv_cell(str(rec.get('label', '')))}, arm={fs.bowling_arm.value}, fps={fs.audit.fps}\n"
        )
        for mk, me in fs.all_metric_estimates().items():
            if me.suppressed or me.value is None:
                buf.write(f"# metric.{mk}=SUPPRESSED ({me.observability.value}: {sanitize_label(me.suppression_reason or '', 400)})\n")
            else:
                buf.write(f"# metric.{mk}={me.value} [{me.ci_low}, {me.ci_high}] {me.unit} ({me.observability.value})\n")
        jw = tel.get("joints3d_world_m") or []
        com_w = tel.get("com_world_m") or []
        t_ffc = tel.get("time_rel_ffc_ms") or []
        ks = tel.get("kin_series") or {}
        ss = tel.get("sequence_series") or {}
        ks_keys = sorted(ks.keys())
        ss_keys = sorted(ss.keys())
        cols = ["frame_idx", "time_rel_ffc_ms", "com_x_m", "com_y_m", "com_z_m"]
        for j_name in SMPL24_JOINTS:
            cols.extend([f"{j_name}_x_m", f"{j_name}_y_m", f"{j_name}_z_m"])
        cols.extend(ks_keys)
        cols.extend(ss_keys)
        writer = csv.writer(buf)
        writer.writerow([_csv_cell(c) for c in cols])
        for i in range(len(jw)):
            c_xyz = com_w[i] if i < len(com_w) else ["", "", ""]
            row_vals: List[Any] = [i, t_ffc[i] if i < len(t_ffc) else "", c_xyz[0], c_xyz[1], c_xyz[2]]
            for j_idx in range(len(SMPL24_JOINTS)):
                pt3 = jw[i][j_idx] if j_idx < len(jw[i]) else ["", "", ""]
                row_vals.extend([pt3[0], pt3[1], pt3[2]])
            for kk in ks_keys:
                row_vals.append(ks[kk][i] if i < len(ks[kk]) else "")
            for sk in ss_keys:
                row_vals.append(ss[sk][i] if i < len(ss[sk]) else "")
            writer.writerow([_csv_cell(v) for v in row_vals])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{delivery_id}_trajectories.csv"'},
        )

    @app.get("/api/bowlers/{bowler_id}/spell-analytics")
    def api_bowler_spell_analytics(bowler_id: str, session_id: str) -> Dict[str, Any]:
        """Release-point spread and drift within one session (session_id is required)."""
        _get_bowler_or_404(bowler_id)
        ses = db.get_session(session_id)
        if not ses or ses.get("bowler_id") != bowler_id:
            raise api_error(404, "not_found", "That session was not found for this bowler.", None)
        return compute_spell_analytics(db.list_session_deliveries(session_id), bowler_id=bowler_id, session_id=session_id)

    @app.get("/api/sessions/{session_id}/spell")
    def api_session_spell_analytics(session_id: str) -> Dict[str, Any]:
        ses = _get_session_or_404(session_id)
        return compute_spell_analytics(db.list_session_deliveries(session_id), bowler_id=str(ses["bowler_id"]), session_id=session_id)

    @app.get("/api/compare")
    def api_compare_two_deliveries(a: str, b: str) -> Dict[str, Any]:
        rec_a = _get_live_delivery(a)
        rec_b = _get_live_delivery(b)
        if not rec_a.get("fact_sheet_json") or not rec_b.get("fact_sheet_json"):
            raise api_error(404, "not_found", "Both balls need a finished analysis.", None)
        fs_a, st_a, card_a = _resolve_delivery_story_and_card(rec_a)
        fs_b, st_b, card_b = _resolve_delivery_story_and_card(rec_b)
        return add_compare_changes(
            build_compare_story(card_a, fs_a, st_a, card_b, fs_b, st_b).model_dump(), rec_a, fs_a, st_a, rec_b, fs_b, st_b
        )

    def _workload_today(ref_date: Optional[date]) -> Optional[date]:
        """The client's local date (`?ref_date=YYYY-MM-DD`) so "today" matches the bowler's time zone (P1-7)."""
        if ref_date is None:
            return None
        try:
            return check_local_date(ref_date)
        except ValueError as exc:
            raise api_error(422, "invalid_ref_date", str(exc), "Send the device's local date as YYYY-MM-DD.") from exc

    @app.get("/api/bowlers/{bowler_id}/workload")
    def api_get_workload(bowler_id: str, ref_date: Optional[date] = None) -> Dict[str, Any]:
        b = _get_bowler_or_404(bowler_id)
        logs = db.list_workload_logs(bowler_id)
        today = _workload_today(ref_date)
        return {"bowler": b, "logs": logs, **compute_bowler_workload_analytics(_workload_profile(bowler_id, b), logs, ref_date=today)}

    @app.post("/api/bowlers/{bowler_id}/workload")
    def api_add_workload(bowler_id: str, req: WorkloadLogRequest, ref_date: Optional[date] = None) -> Dict[str, Any]:
        b = _get_bowler_or_404(bowler_id)
        today = _workload_today(ref_date)
        entry = db.add_workload_log(
            bowler_id=bowler_id,
            log_date=req.log_date.isoformat(),
            deliveries_count=req.deliveries_count,
            session_type=req.session_type.strip().lower(),
            notes=req.notes,
            rpe=req.rpe,
            max_spell_balls=req.max_spell_balls,
            soreness_lumbar=req.soreness_lumbar,
            fatigue_level=req.fatigue_level,
            pain_when_bowling=req.pain_when_bowling,
            spells=req.spells,
            intensity=req.intensity,
        )
        analytics = compute_bowler_workload_analytics(
            _workload_profile(bowler_id, b), db.list_workload_logs(bowler_id), ref_date=today
        )
        return {"entry": entry, "log": entry, "bowler": b, **analytics}

    @app.delete("/api/bowlers/{bowler_id}/workload/{log_id}")
    def api_delete_workload(bowler_id: str, log_id: str) -> Dict[str, Any]:
        _get_bowler_or_404(bowler_id)
        if not db.delete_workload_log(bowler_id, log_id):
            raise api_error(404, "not_found", "That workload entry was not found.", None)
        return {"deleted": True, "log_id": log_id}

    # Shared with routes_v6 (read at request time from app.state)
    app.state.resolve_delivery = _resolve_delivery_story_and_card
    app.state.delivery_detail = _delivery_detail
    app.state.recompute_and_save = _recompute_and_save
    app.include_router(build_v6_router(db, sessions_root))

    # ---- web UI -------------------------------------------------------------------------------------------------
    web_dist = web_dist_dir()
    index_html = web_dist / "index.html"
    if index_html.exists():
        @app.get("/", include_in_schema=False)
        @app.get("/index.html", include_in_schema=False)
        def serve_spa_index() -> FileResponse:
            return FileResponse(
                index_html,
                media_type="text/html; charset=utf-8",
                headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0", "Pragma": "no-cache"},
            )

        app.mount("/", _StudioStatic(directory=str(web_dist), html=True), name="studio_ui")
    else:
        @app.get("/", include_in_schema=False)
        @app.get("/index.html", include_in_schema=False)
        def serve_build_hint() -> HTMLResponse:
            return HTMLResponse(_BUILD_HINT_HTML, headers={"Cache-Control": "no-store"})

    return app


def create_studio_app() -> FastAPI:
    """Factory for `bowling-biomech serve-studio` and `studio`: samples are seeded in the background."""
    return create_app(seed_demo=True, seed_in_background=True)
