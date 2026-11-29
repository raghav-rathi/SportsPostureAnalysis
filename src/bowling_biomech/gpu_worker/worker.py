"""Warm GPU worker for Neural Localizer Fields (`nlf_l_multi.torchscript`).

Keeps NLF loaded in GPU memory so a clip takes seconds instead of the ~78 s cold TorchScript compile, and caches
results on disk by content.

Contract with the studio (ServerAudit F-07, F-11 to F-13):
- `GET /health` answers at once, even during inference. It returns 200 with `status: "warm"` (plus `busy` and
  `queue_depth`) once the model is loaded and warmed, and 503 with `status: "loading" | "cold" | "error"` (and
  `load_error`) otherwise.
- `POST /infer` returns the `raw_nlf.npz`. It runs inference in a worker thread behind one lock, so clips queue
  instead of running two at once. It returns 503 `{"detail": {"code": "model_loading"}}` until the model is warm.
- When the studio sends `source_frame_indices_json`, the worker uses exactly those frames, so the NPZ always has
  one row per studio proxy frame.
- Every error is JSON: `{"detail": {"code", "message", "hint"}}`.
- The cache key includes the worker code version and the model file's signature; the cache is size-bounded (LRU)
  and written atomically.

Run with:
  CUDA_VISIBLE_DEVICES=1 NLF_MODEL_PATH=/path/to/nlf_l_multi.torchscript \
  GPU_WORKER_CACHE_DIR=/path/to/cache/gpu_worker \
  uvicorn bowling_biomech.gpu_worker.worker:app --host 127.0.0.1 --port 8090
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
import uuid

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
import numpy as np

from ..schemas import BowlingArm
from ..stage0_audit import analyze_frame_cadence, audit_video
from ..stage1_pitch_calibration import auto_detect_two_wickets, world_up_from_calibration
from ..stage2_nlf_3d import (
    BowlerAnchorNotFoundError,
    _load_nlf_cached,
    extract_bml_movi_87_for_boxes,
    extract_bowler_3d_nlf,
)
from .npz_contract import NPZ_OUTPUT_VERSION, tracking_npz_fields

_ALLOWED_VIDEO_SUFFIXES = {".mp4", ".mov", ".mkv", ".avi", ".m4v", ".webm"}
_MAX_UPLOAD_BYTES = int(os.environ.get("GPU_WORKER_MAX_UPLOAD_MB", "512")) * 1024 * 1024
_CACHE_MAX_BYTES = int(os.environ.get("GPU_WORKER_CACHE_MAX_MB", "4096")) * 1024 * 1024
_MAX_NUM_AUG = 5
_MAX_FRAMES = 20000

_CODE_FILES = (
    "gpu_worker/worker.py",
    "stage0_audit.py",
    "stage1_pitch_calibration.py",
    "stage2_nlf_3d.py",
    "schemas.py",
    "constants.py",
    "gpu_worker/npz_contract.py",
)


def _compute_code_version() -> str:
    """Package version plus a hash of the modules that shape the NPZ, so code changes never serve stale results."""
    try:
        from importlib.metadata import version

        pkg = version("bowling-biomech")
    except Exception:
        pkg = "0"
    h = hashlib.sha256()
    pkg_root = Path(__file__).resolve().parents[1]
    for rel in _CODE_FILES:
        p = pkg_root / rel
        if p.exists():
            h.update(rel.encode("utf-8"))
            h.update(p.read_bytes())
    return f"{pkg}+out{NPZ_OUTPUT_VERSION}+{h.hexdigest()[:12]}"


WORKER_CODE_VERSION = _compute_code_version()
_model_sig_cache: Dict[Tuple[str, int, int], str] = {}


def _model_signature(model_path: str) -> str:
    """SHA-256 prefix of the model file, re-hashed whenever its size or mtime changes."""
    st = os.stat(model_path)
    key = (str(Path(model_path).resolve()), int(st.st_mtime_ns), int(st.st_size))
    if key not in _model_sig_cache:
        h = hashlib.sha256()
        with open(model_path, "rb") as fh:
            for chunk in iter(lambda: fh.read(8 * 1024 * 1024), b""):
                h.update(chunk)
        _model_sig_cache[key] = h.hexdigest()[:16]
    return _model_sig_cache[key]


def _worker_cache_dir() -> Path:
    d = Path(os.environ.get("GPU_WORKER_CACHE_DIR", "cache/gpu_worker"))
    d.mkdir(parents=True, exist_ok=True)
    return d


def _evict_cache(cache_dir: Path, keep: Optional[Path] = None) -> None:
    """Remove least recently used results until the cache fits `GPU_WORKER_CACHE_MAX_MB`."""
    files = sorted(cache_dir.glob("nlf_*.npz"), key=lambda p: p.stat().st_mtime)
    total = sum(p.stat().st_size for p in files)
    for p in files:
        if total <= _CACHE_MAX_BYTES:
            break
        if keep is not None and p == keep:
            continue
        total -= p.stat().st_size
        p.unlink(missing_ok=True)


def _warmup_nlf_jit(model: Any, device: str) -> None:
    """Run a 1-frame pass through the SMPL-24 and `bml_movi_87` heads to absorb the TorchScript compile."""
    import torch

    with torch.inference_mode():
        dummy = torch.zeros((1, 3, 384, 384), dtype=torch.uint8, device=device)
        model.detect_smpl_batched(dummy, default_fov_degrees=55.0, num_aug=1)
        c_locs = model.crop_model.canonical_locs()
        idx_87 = model.per_skeleton_indices["bml_movi_87"].long()
        w87 = model.get_weights_for_canonical_points(c_locs[idx_87])
        dummy_box = [torch.tensor([[64.0, 32.0, 192.0, 320.0, 0.99]], dtype=torch.float32, device=device)]
        model.estimate_poses_batched(dummy, boxes=dummy_box, weights=w87, default_fov_degrees=55.0, num_aug=1)


class WorkerState:
    def __init__(self) -> None:
        self.status = "cold"
        self.load_error: Optional[str] = None
        self.jit_warmed = False
        self.model_sha256 = ""
        self.device = os.environ.get("GPU_WORKER_DEVICE", "cuda")
        self.infer_lock = threading.Lock()
        self.count_lock = threading.Lock()
        self.queue_depth = 0
        self.busy = False


def _load_model(state: WorkerState) -> None:
    mpath = os.environ.get("NLF_MODEL_PATH", "")
    if not mpath or not Path(mpath).exists():
        state.status = "cold"
        state.load_error = "NLF_MODEL_PATH is not set or the file does not exist."
        return
    state.status = "loading"
    try:
        model = _load_nlf_cached(mpath, state.device)
        state.model_sha256 = _model_signature(mpath)
        if os.environ.get("GPU_WORKER_SKIP_WARMUP", "0") != "1":
            _warmup_nlf_jit(model, state.device)
            state.jit_warmed = True
        state.status = "warm"
    except Exception as exc:
        state.status = "error"
        state.load_error = str(exc)[:500]


@asynccontextmanager
async def _lifespan(app: FastAPI):
    state = WorkerState()
    app.state.worker = state
    # Load in the background so /health answers "loading" during the ~78 s warm-up instead of refusing connections.
    threading.Thread(target=_load_model, args=(state,), name="nlf-loader", daemon=True).start()
    yield


app = FastAPI(title="SportsPostureAnalysis GPU Worker", version="3.0.0", lifespan=_lifespan)


def _err(status: int, code: str, message: str, hint: Optional[str] = None) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message, "hint": hint})


@app.exception_handler(HTTPException)
async def _http_error(_: Request, exc: HTTPException) -> JSONResponse:
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "error", "message": str(exc.detail), "hint": None}
    return JSONResponse(status_code=exc.status_code, content={"detail": detail})


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    fields = [".".join(str(p) for p in e.get("loc", []) if p not in ("body", "form")) for e in exc.errors()]
    return JSONResponse(
        status_code=422,
        content={"detail": {"code": "invalid_input", "message": f"Invalid form fields: {', '.join(fields)}.", "hint": None}},
    )


@app.exception_handler(Exception)
async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=500,
        content={
            "detail": {
                "code": "inference_failed",
                "message": "The pose engine failed on this clip.",
                "hint": f"Worker error: {type(exc).__name__}: {str(exc)[:200]}",
            }
        },
    )


def _state(request: Request) -> WorkerState:
    return request.app.state.worker


@app.get("/health")
def health(request: Request) -> JSONResponse:
    state = _state(request)
    gpu_info: Dict[str, Any] = {"cuda_available": False}
    try:
        import torch

        if torch.cuda.is_available():
            idx = torch.cuda.current_device()
            gpu_info = {
                "cuda_available": True,
                "device_name": torch.cuda.get_device_name(idx),
                "mem_allocated_mb": round(torch.cuda.memory_allocated(idx) / (1024 * 1024), 1),
                "mem_reserved_mb": round(torch.cuda.memory_reserved(idx) / (1024 * 1024), 1),
            }
    except Exception:
        pass
    body = {
        "status": state.status,
        "busy": state.busy,
        "queue_depth": state.queue_depth,
        "jit_warmed": state.jit_warmed,
        "model_sha256": state.model_sha256,
        "code_version": WORKER_CODE_VERSION,
        "load_error": state.load_error,
        "gpu": gpu_info,
    }
    return JSONResponse(status_code=200 if state.status == "warm" else 503, content=body)


def _parse_json_field(raw: Optional[str], name: str) -> Any:
    if raw is None or raw == "":
        return None
    try:
        return json.loads(raw)
    except ValueError as exc:
        raise _err(422, "invalid_input", f"The form field '{name}' is not valid JSON.") from exc


def _validate_params(
    start_frame: int,
    end_frame: Optional[int],
    capture_fps_override: Optional[float],
    bowling_arm: Optional[str],
    intrinsic_matrix_json: Optional[str],
    world_up_json: Optional[str],
    anchor_xy_json: Optional[str],
    num_aug: int,
    source_frame_indices_json: Optional[str],
    pitch_length_m: float,
    anchor_frame_idx: Optional[int] = None,
) -> Dict[str, Any]:
    if start_frame < 0 or (end_frame is not None and end_frame <= start_frame):
        raise _err(422, "invalid_input", "start_frame must be 0 or more and end_frame after it.")
    if capture_fps_override is not None and not (1.0 <= capture_fps_override <= 1000.0):
        raise _err(422, "invalid_input", "capture_fps_override must be between 1 and 1000.")
    if bowling_arm not in (None, "", "right", "left"):
        raise _err(422, "invalid_input", "bowling_arm must be 'right' or 'left'.")
    if not (1 <= num_aug <= _MAX_NUM_AUG):
        raise _err(422, "invalid_input", f"num_aug must be between 1 and {_MAX_NUM_AUG}.")
    if not (14.0 <= pitch_length_m <= 20.12):
        raise _err(422, "invalid_input", "pitch_length_m must be between 14.0 and 20.12.")
    K = _parse_json_field(intrinsic_matrix_json, "intrinsic_matrix_json")
    K_arr = None
    if K is not None:
        K_arr = np.asarray(K, dtype=np.float64)
        if K_arr.shape != (3, 3) or not np.all(np.isfinite(K_arr)) or K_arr[0, 0] <= 0 or K_arr[1, 1] <= 0:
            raise _err(422, "invalid_input", "intrinsic_matrix_json must be a finite 3x3 camera matrix.")
    up = _parse_json_field(world_up_json, "world_up_json")
    up_arr = None
    if up is not None:
        up_arr = np.asarray(up, dtype=np.float64)
        if up_arr.shape != (3,) or not np.all(np.isfinite(up_arr)) or np.linalg.norm(up_arr) < 1e-6:
            raise _err(422, "invalid_input", "world_up_json must be a non-zero 3-vector.")
    anchor = _parse_json_field(anchor_xy_json, "anchor_xy_json")
    anchor_xy = None
    if anchor is not None:
        if not (isinstance(anchor, list) and len(anchor) == 2 and all(isinstance(a, (int, float)) and 0.0 <= a <= 1.0 for a in anchor)):
            raise _err(422, "invalid_input", "anchor_xy_json must be [x, y] with both in 0..1.")
        anchor_xy = (float(anchor[0]), float(anchor[1]))
    idx = _parse_json_field(source_frame_indices_json, "source_frame_indices_json")
    src_idx: Optional[List[int]] = None
    if idx is not None:
        if not (isinstance(idx, list) and 5 <= len(idx) <= _MAX_FRAMES and all(isinstance(i, int) and i >= 0 for i in idx)):
            raise _err(422, "invalid_input", "source_frame_indices_json must list 5 or more non-negative frame numbers.")
        if any(b <= a for a, b in zip(idx, idx[1:])):
            raise _err(422, "invalid_input", "source_frame_indices_json must be strictly increasing.")
        src_idx = [int(i) for i in idx]
    if anchor_frame_idx is not None:
        if anchor_frame_idx < 0 or (src_idx is not None and anchor_frame_idx >= len(src_idx)):
            raise _err(422, "invalid_input", "anchor_frame_idx must be a frame inside the requested frames.")
        if anchor_xy is None:
            raise _err(422, "invalid_input", "anchor_frame_idx needs anchor_xy_json as well.")
    return {"K": K_arr, "up": up_arr, "anchor": anchor_xy, "src_idx": src_idx, "anchor_frame": anchor_frame_idx}


def _run_inference(
    state: WorkerState,
    tmp_vid: Path,
    cache_npz: Path,
    start_frame: int,
    end_frame: Optional[int],
    capture_fps_override: Optional[float],
    bowling_arm: Optional[str],
    num_aug: int,
    extract_bml87: bool,
    pitch_length_m: float,
    parsed: Dict[str, Any],
) -> Tuple[bool, float]:
    """Blocking inference (runs in a thread, one clip at a time). Returns (cache_hit, seconds)."""
    t0 = time.perf_counter()
    with state.infer_lock:
        state.busy = True
        try:
            if cache_npz.exists():
                os.utime(cache_npz)
                return True, time.perf_counter() - t0
            mpath = os.environ.get("NLF_MODEL_PATH", "")
            audit = audit_video(
                tmp_vid,
                start_frame=start_frame,
                end_frame=end_frame,
                capture_fps_override=capture_fps_override,
                dedup_regular_pulldown=True,
            )
            if parsed["src_idx"] is not None:
                src_indices = parsed["src_idx"]
                audit = audit.model_copy(update={"source_frame_indices": src_indices, "num_frames": len(src_indices)})
            else:
                src_indices = audit.source_frame_indices or list(range(start_frame, start_frame + audit.num_frames))

            K_arr, up_arr = parsed["K"], parsed["up"]
            auto_cal_json = ""
            if K_arr is None:
                cal_tw = auto_detect_two_wickets(
                    tmp_vid, start_frame=start_frame, end_frame=end_frame, source_frame_indices=src_indices,
                    pitch_length_m=pitch_length_m,
                )
                if cal_tw is not None:
                    K_arr = np.asarray(cal_tw.camera_matrix_K, dtype=np.float64)
                    up_arr = world_up_from_calibration(cal_tw)
                    auto_cal_json = cal_tw.model_dump_json()

            arm_ov = BowlingArm(bowling_arm) if bowling_arm in ("right", "left") else None
            if parsed["anchor_frame"] is not None and parsed["anchor_frame"] >= len(src_indices):
                raise _err(422, "invalid_input", "anchor_frame_idx must be a frame inside the clip.")
            try:
                tracked = extract_bowler_3d_nlf(
                    video_path=tmp_vid,
                    model_path=mpath,
                    source_frame_indices=src_indices,
                    num_aug=int(num_aug),
                    intrinsic_matrix=K_arr,
                    world_up_vector=up_arr,
                    bowling_arm_override=arm_ov,
                    anchor_xy_norm=parsed["anchor"],
                    anchor_frame_idx=parsed["anchor_frame"],
                    device=state.device,
                )
            except BowlerAnchorNotFoundError as exc:
                raise _err(422, "anchor_not_found", str(exc),
                           "Tap the middle of the bowler's body on a frame where the bowler is visible.") from exc
            if len(tracked.valid_mask) != len(src_indices):
                raise _err(500, "frame_count_mismatch",
                           f"Decoded {len(tracked.valid_mask)} frames for {len(src_indices)} requested frames.",
                           "Re-export the clip as a constant-frame-rate MP4.")
            bg_up_arr = (
                np.asarray(tracked.background_upright_vectors, dtype=np.float32).reshape(-1, 3)
                if tracked.background_upright_vectors
                else np.zeros((0, 3), dtype=np.float32)
            )
            held_mask_arr = np.zeros(len(tracked.valid_mask), dtype=np.bool_)
            if audit.timebase_status == "edited_or_frozen":
                cad = analyze_frame_cadence(tmp_vid, start_frame=start_frame, end_frame=end_frame)
                hm = cad.get("held_mask")
                if hm is not None and len(hm) == len(held_mask_arr):
                    held_mask_arr = np.asarray(hm, dtype=np.bool_)

            save_kwargs: Dict[str, Any] = {
                "joints3d_cam_m": tracked.joints3d_cam_m.astype(np.float32),
                "joints2d_px": tracked.joints2d_px.astype(np.float32),
                "joint_uncertainties_m": tracked.joint_uncertainties_m.astype(np.float32),
                "joint_in_frame": tracked.joint_in_frame.astype(np.bool_),
                "valid_mask": tracked.valid_mask.astype(np.bool_),
                "interp_gap_frames": tracked.interp_gap_frames.astype(np.int32),
                "bowler_boxes_xyxy": tracked.bowler_boxes_xyxy.astype(np.float32),
                "background_upright_vectors": bg_up_arr,
                "held_frame_mask": held_mask_arr,
                "all_tracks_json": np.array(json.dumps(tracked.all_tracks_snapshot)),
                "audit_json": np.array(audit.model_dump_json()),
                "detected_bowling_arm": np.array(tracked.detected_bowling_arm.value),
                "model_sha256": np.array(tracked.model_sha256),
                "worker_code_version": np.array(WORKER_CODE_VERSION),
                "nlf_fx_used": np.array(float(K_arr[0, 0]) if K_arr is not None else 0.0, dtype=np.float64),
                "auto_cal_json": np.array(auto_cal_json),
                **tracking_npz_fields(tracked),
            }
            if extract_bml87:
                bml_cam, bml_unc = extract_bml_movi_87_for_boxes(
                    video_path=tmp_vid,
                    model_path=mpath,
                    source_frame_indices=src_indices,
                    bowler_boxes_xyxy=tracked.bowler_boxes_xyxy,
                    intrinsic_matrix=K_arr,
                    world_up_vector=up_arr,
                    device=state.device,
                )
                save_kwargs["bml_movi_87_cam_m"] = bml_cam.astype(np.float32)
                save_kwargs["bml_movi_87_unc_m"] = bml_unc.astype(np.float32)

            tmp_npz = cache_npz.with_name(f"tmp_{uuid.uuid4().hex[:10]}.npz")
            np.savez_compressed(tmp_npz, **save_kwargs)
            os.replace(tmp_npz, cache_npz)
            _evict_cache(cache_npz.parent, keep=cache_npz)
            return False, time.perf_counter() - t0
        finally:
            state.busy = False


@app.post("/infer")
async def infer_clip(
    request: Request,
    video: UploadFile = File(...),
    start_frame: int = Form(0),
    end_frame: Optional[int] = Form(None),
    capture_fps_override: Optional[float] = Form(None),
    bowling_arm: Optional[str] = Form(None),
    intrinsic_matrix_json: Optional[str] = Form(None),
    world_up_json: Optional[str] = Form(None),
    anchor_xy_json: Optional[str] = Form(None),
    num_aug: int = Form(1),
    extract_bml87: bool = Form(True),
    source_frame_indices_json: Optional[str] = Form(None),
    pitch_length_m: float = Form(20.12),
    anchor_frame_idx: Optional[int] = Form(None),
) -> FileResponse:
    """Run warm NLF SMPL-24 (and optionally `bml_movi_87`) inference and return a content-addressed `raw_nlf.npz`."""
    state = _state(request)
    if state.status != "warm":
        code = "model_loading" if state.status == "loading" else "model_unavailable"
        message = (
            "The pose model is still loading."
            if state.status == "loading"
            else f"The pose model is not available: {state.load_error or 'not loaded'}"
        )
        return JSONResponse(  # type: ignore[return-value]
            status_code=503,
            content={"status": state.status, "detail": {"code": code, "message": message, "hint": "Try again shortly."}},
        )
    parsed = _validate_params(
        start_frame, end_frame, capture_fps_override, bowling_arm, intrinsic_matrix_json, world_up_json,
        anchor_xy_json, num_aug, source_frame_indices_json, pitch_length_m, anchor_frame_idx,
    )
    suffix = Path(video.filename or "clip.mp4").suffix.lower() or ".mp4"
    if suffix not in _ALLOWED_VIDEO_SUFFIXES:
        raise _err(415, "unsupported_video", f"Unsupported video type '{suffix}'.", "Send MP4, MOV, M4V, MKV, AVI or WebM.")

    cache_dir = _worker_cache_dir()
    hasher = hashlib.sha256()
    total_bytes = 0
    with tempfile.NamedTemporaryFile(dir=str(cache_dir), prefix="upload_", suffix=suffix, delete=False) as tf:
        tmp_vid = Path(tf.name)
        try:
            while True:
                chunk = await video.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > _MAX_UPLOAD_BYTES:
                    raise _err(413, "too_large", f"Upload exceeds the {_MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit.")
                hasher.update(chunk)
                tf.write(chunk)
        except BaseException:
            tf.close()
            tmp_vid.unlink(missing_ok=True)
            raise
    if total_bytes == 0:
        tmp_vid.unlink(missing_ok=True)
        raise _err(400, "empty_video", "The uploaded video is empty.")

    try:
        key_material = json.dumps(
            {
                "code": WORKER_CODE_VERSION,
                "model": state.model_sha256,
                "start": start_frame,
                "end": end_frame,
                "fps": capture_fps_override,
                "arm": bowling_arm,
                "K": intrinsic_matrix_json,
                "up": world_up_json,
                "anchor": anchor_xy_json,
                "aug": num_aug,
                "bml87": bool(extract_bml87),
                "idx": source_frame_indices_json,
                "pitch": pitch_length_m,
                "anchor_frame": anchor_frame_idx,
            },
            sort_keys=True,
        ).encode("utf-8")
        hasher.update(key_material)
        cache_npz = cache_dir / f"nlf_{hasher.hexdigest()[:24]}.npz"
        with state.count_lock:
            state.queue_depth += 1
        try:
            cache_hit, elapsed = await run_in_threadpool(
                _run_inference, state, tmp_vid, cache_npz, start_frame, end_frame, capture_fps_override, bowling_arm,
                num_aug, bool(extract_bml87), pitch_length_m, parsed,
            )
        finally:
            with state.count_lock:
                state.queue_depth -= 1
    finally:
        tmp_vid.unlink(missing_ok=True)

    n_frames = int(np.load(cache_npz, allow_pickle=False)["valid_mask"].shape[0])
    return FileResponse(
        str(cache_npz),
        media_type="application/octet-stream",
        filename="raw_nlf.npz",
        headers={
            "X-Cache-Hit": "true" if cache_hit else "false",
            "X-Infer-Seconds": f"{elapsed:.2f}",
            "X-Frame-Count": str(n_frames),
            "X-Code-Version": WORKER_CODE_VERSION,
        },
    )
