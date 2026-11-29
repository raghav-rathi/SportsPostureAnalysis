"""Phase 2 (M2A): 3-Tier True-FPS Resolver & Zero-Tear All-Intra (-g 1 -bf 0) Scrub Proxy Builder."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import math
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
from typing import Any, Dict, List, Optional

import cv2
import numpy as np


@dataclass
class ProbedVideoMeta:
    """Metadata resolved from QuickTime/ffprobe container inspection."""

    width: int
    height: int
    container_fps: float
    quicktime_capture_fps: Optional[float]
    num_frames: int
    duration_s: float
    is_probable_slomo_container: bool
    probe_notes: List[str]


def probe_video_metadata(video_path: str | Path) -> ProbedVideoMeta:
    """Tier-1 metadata probe inspecting QuickTime slow-mo atoms (`com.apple.quicktime.video-framerate`) & ffprobe."""
    p = Path(video_path)
    notes: List[str] = []
    qt_fps: Optional[float] = None
    w, h, n_frames = 0, 0, 0
    fps_container = 30.0

    if shutil.which("ffprobe") and p.exists():
        try:
            cmd = [
                "ffprobe", "-v", "quiet", "-print_format", "json",
                "-show_format", "-show_streams", str(p),
            ]
            out = subprocess.check_output(cmd, text=True, timeout=10)
            info = json.loads(out)
            fmt_tags = (info.get("format") or {}).get("tags") or {}
            for k, v in fmt_tags.items():
                if "video-framerate" in k.lower() or "capture_fps" in k.lower():
                    try:
                        qt_fps = float(v)
                        notes.append(f"Detected QuickTime capture rate tag {k}={qt_fps:.1f} fps.")
                    except ValueError:
                        pass
            for st in info.get("streams") or []:
                if st.get("codec_type") == "video":
                    w = int(st.get("width") or 0)
                    h = int(st.get("height") or 0)
                    rfr = str(st.get("avg_frame_rate") or st.get("r_frame_rate") or "30/1")
                    if "/" in rfr:
                        num, den = rfr.split("/", 1)
                        if float(den) > 0:
                            fps_container = float(num) / float(den)
                    if st.get("nb_frames") and str(st["nb_frames"]).isdigit():
                        n_frames = int(st["nb_frames"])
                    break
        except Exception:
            pass

    if w == 0 or h == 0 or n_frames == 0:
        cap = cv2.VideoCapture(str(p))
        if cap.isOpened():
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or w)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or h)
            fps_cv = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            if fps_cv > 1.0:
                fps_container = fps_cv
            n_frames = max(n_frames, int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0))
            cap.release()

    probable_slomo = bool(qt_fps is not None and qt_fps > fps_container * 1.5)
    dur = n_frames / max(fps_container, 1.0)
    return ProbedVideoMeta(
        width=w,
        height=h,
        container_fps=round(fps_container, 3),
        quicktime_capture_fps=round(qt_fps, 2) if qt_fps is not None else None,
        num_frames=n_frames,
        duration_s=round(dur, 3),
        is_probable_slomo_container=probable_slomo,
        probe_notes=notes,
    )


def build_all_intra_scrub_proxy(
    video_path: str | Path,
    out_mp4: str | Path,
    source_frame_indices: Optional[List[int]] = None,
    proxy_fps: float = 30.0,
    max_width: int = 1280,
) -> Path:
    """Build a CFR All-Intra (`-g 1 -bf 0 -pix_fmt yuv420p +faststart`) proxy MP4 for 0.0-frame browser scrubbing.

    Decodes the exact `source_frame_indices` sequentially (preserving zero-drift pulldown dedup!)
    so frame `i` of the proxy matches telemetry index `i` identically (`t_i = i / proxy_fps`).
    """
    out = Path(out_mp4)
    out.parent.mkdir(parents=True, exist_ok=True)
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video for scrub proxy: {video_path}")

    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    indices = [int(i) for i in source_frame_indices] if source_frame_indices else list(range(max(total, 1)))
    min_f, max_f = min(indices), max(indices)
    need = set(indices)
    if min_f > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, min_f)

    decoded: Dict[int, np.ndarray] = {}
    for f_idx in range(min_f, max_f + 1):
        ok, img = cap.read()
        if not ok or img is None:
            break
        if f_idx in need:
            decoded[f_idx] = img
    cap.release()

    frames = [decoded[i] for i in indices if i in decoded]
    if not frames:
        raise RuntimeError(f"No frames decoded for scrub proxy from {video_path}")

    h0, w0 = frames[0].shape[:2]
    if w0 > max_width:
        scale = max_width / float(w0)
        w_out = int(round(w0 * scale)) // 2 * 2
        h_out = int(round(h0 * scale)) // 2 * 2
    else:
        w_out = w0 // 2 * 2
        h_out = h0 // 2 * 2

    tmp_raw = out.with_suffix(".proxy_tmp.mp4")
    vw = cv2.VideoWriter(str(tmp_raw), cv2.VideoWriter_fourcc(*"mp4v"), float(proxy_fps), (w_out, h_out))
    for fr in frames:
        if fr.shape[1] != w_out or fr.shape[0] != h_out:
            fr = cv2.resize(fr, (w_out, h_out), interpolation=cv2.INTER_AREA)
        vw.write(fr)
    vw.release()

    if shutil.which("ffmpeg"):
        # Prefer Apple Silicon VideoToolbox on macOS for <0.5 s All-Intra transcoding, with libx264 fallback
        encoders = (
            [
                ["-c:v", "h264_videotoolbox", "-q:v", "65", "-g", "1", "-bf", "0"],
                ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-g", "1", "-bf", "0"],
            ]
            if platform.system() == "Darwin"
            else [["-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-g", "1", "-bf", "0"]]
        )
        for enc_args in encoders:
            cmd = [
                "ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_raw),
                *enc_args, "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(out),
            ]
            res = subprocess.run(cmd, capture_output=True, check=False)
            if res.returncode == 0 and out.exists() and out.stat().st_size > 0:
                tmp_raw.unlink(missing_ok=True)
                return out

    tmp_raw.replace(out)
    return out


def slice_video_segment(
    video_path: str | Path,
    out_mp4: str | Path,
    start_frame: int,
    end_frame: Optional[int],
) -> Path:
    """Extract `[start_frame, end_frame]` into a compact MP4 locally (avoids double-uploading 300 MB net videos)."""
    out = Path(out_mp4)
    out.parent.mkdir(parents=True, exist_ok=True)
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open source video for slicing: {video_path}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    if fps <= 1.0:
        fps = 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    sf = max(0, int(start_frame))
    ef = min(total - 1, int(end_frame)) if (end_frame is not None and total > 0) else max(total - 1, sf)
    if sf > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, sf)

    frames: List[np.ndarray] = []
    for _ in range(sf, ef + 1):
        ok, fr = cap.read()
        if not ok or fr is None:
            break
        frames.append(fr)
    cap.release()
    if not frames:
        raise RuntimeError(f"No frames decoded in slice [{sf}, {ef}] from {video_path}")

    h0, w0 = frames[0].shape[:2]
    tmp_raw = out.with_suffix(".slice_tmp.mp4")
    vw = cv2.VideoWriter(str(tmp_raw), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w0, h0))
    for fr in frames:
        vw.write(fr)
    vw.release()

    if shutil.which("ffmpeg"):
        res = subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_raw),
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(out),
            ],
            capture_output=True,
            check=False,
        )
        if res.returncode == 0 and out.exists() and out.stat().st_size > 0:
            tmp_raw.unlink(missing_ok=True)
            return out
    tmp_raw.replace(out)
    return out


FRAME_WIDTH_BUCKETS = (160, 240, 320, 480, 640, 960, 1280, 1920)


class FrameOutOfRange(IndexError):
    """The requested proxy frame index is past the end of the video."""


def snap_frame_width(requested: int) -> int:
    """Snap a requested JPEG width to a small set of buckets so the frame cache cannot grow without bound (F-22)."""
    req = int(requested)
    for bucket in FRAME_WIDTH_BUCKETS:
        if req <= bucket:
            return bucket
    return FRAME_WIDTH_BUCKETS[-1]


def file_signature(path: str | Path) -> str:
    """Short content signature from size and modification time; changes whenever the file is rewritten."""
    st = Path(path).stat()
    return hashlib.sha1(f"{st.st_size}:{st.st_mtime_ns}".encode("ascii")).hexdigest()[:10]


def extract_proxy_frame_jpeg(
    proxy_mp4: str | Path,
    frame_idx: int,
    cache_dir: Optional[str | Path] = None,
    max_width: int = 480,
) -> bytes:
    """Extract (and disk-cache) a JPEG of proxy frame `frame_idx`.

    The cache file name carries the proxy's signature, so a rebuilt proxy never serves stale frames; stale files are
    removed on the next miss. Raises `FrameOutOfRange` for indices past the end instead of returning another frame.
    """
    p = Path(proxy_mp4)
    if not p.exists():
        raise FileNotFoundError(f"Proxy video not found: {p}")
    if int(frame_idx) < 0:
        raise FrameOutOfRange(f"Frame {frame_idx} is before the start of the video.")

    safe_w = snap_frame_width(max_width)
    idx_req = int(frame_idx)
    sig = file_signature(p)
    cache_path: Optional[Path] = None
    if cache_dir is not None:
        cdir = Path(cache_dir)
        cdir.mkdir(parents=True, exist_ok=True)
        cache_path = cdir / f"f_{sig}_{idx_req}_w{safe_w}.jpg"
        if cache_path.exists() and cache_path.stat().st_size > 0:
            return cache_path.read_bytes()
        for stale in cdir.glob("f_*.jpg"):
            if not stale.name.startswith(f"f_{sig}_"):
                stale.unlink(missing_ok=True)

    cap = cv2.VideoCapture(str(p))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open proxy video for frame extraction: {p}")
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    if total > 0 and idx_req >= total:
        cap.release()
        raise FrameOutOfRange(f"Frame {idx_req} is past the end of the video ({total} frames).")
    if idx_req > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx_req)
    ok, img = cap.read()
    cap.release()
    if not ok or img is None:
        raise FrameOutOfRange(f"Could not decode frame {idx_req} from the video.")

    h0, w0 = img.shape[:2]
    if w0 > safe_w:
        scale = safe_w / float(w0)
        img = cv2.resize(img, (safe_w, max(1, int(round(h0 * scale)))), interpolation=cv2.INTER_AREA)

    ok_enc, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 86])
    if not ok_enc:
        raise RuntimeError("Failed to encode JPEG thumbnail.")
    raw_bytes = buf.tobytes()
    if cache_path is not None:
        tmp = cache_path.with_suffix(".tmp")
        tmp.write_bytes(raw_bytes)
        os.replace(tmp, cache_path)
    return raw_bytes


def _draw_capsule(
    img: np.ndarray,
    p1: np.ndarray,
    p2: np.ndarray,
    r1: float,
    r2: float,
    fill_bgr: tuple[int, int, int],
    outline_bgr: tuple[int, int, int],
) -> None:
    """Draw a smooth tapered anatomical limb capsule between 2D joints `p1` and `p2`."""
    if not (np.all(np.isfinite(p1)) and np.all(np.isfinite(p2))):
        return
    v = p2 - p1
    length = float(np.hypot(v[0], v[1]))
    c1 = (int(round(p1[0])), int(round(p1[1])))
    c2 = (int(round(p2[0])), int(round(p2[1])))
    ir1 = max(2, int(round(r1)))
    ir2 = max(2, int(round(r2)))
    if length < 1.5:
        cv2.circle(img, c1, ir1, fill_bgr, -1, cv2.LINE_AA)
        cv2.circle(img, c1, ir1, outline_bgr, 1, cv2.LINE_AA)
        return
    nx, ny = -v[1] / length, v[0] / length
    poly = np.array(
        [
            [p1[0] + nx * r1, p1[1] + ny * r1],
            [p2[0] + nx * r2, p2[1] + ny * r2],
            [p2[0] - nx * r2, p2[1] - ny * r2],
            [p1[0] - nx * r1, p1[1] - ny * r1],
        ],
        dtype=np.int32,
    )
    cv2.fillConvexPoly(img, poly, fill_bgr, cv2.LINE_AA)
    cv2.circle(img, c1, ir1, fill_bgr, -1, cv2.LINE_AA)
    cv2.circle(img, c2, ir2, fill_bgr, -1, cv2.LINE_AA)
    cv2.polylines(img, [poly], True, outline_bgr, 1, cv2.LINE_AA)


# ---- Synthetic sample render ----------------------------------------------------------------------------------
# A clean product render in the Floodlight look: graded night sky over a stadium band, striped turf, the pitch
# strip with creases, both wickets to scale and a shaded mannequin. Everything is drawn from the same projected
# joints the overlay uses and, when given, the same camera, so the picture and the telemetry agree.

_SHIFT = 4  # sub-pixel drawing precision (1/16 px), so slow movers glide instead of stepping
_SCALE = float(1 << _SHIFT)

_PELV, _LHIP, _RHIP, _SPN3 = 0, 1, 2, 9
_LKNE, _RKNE, _LANK, _RANK, _LTOE, _RTOE = 4, 5, 7, 8, 10, 11
_NECK, _HEAD = 12, 15
_LSHO, _RSHO, _LELB, _RELB, _LWRI, _RWRI, _LHAN, _RHAN = 16, 17, 18, 19, 20, 21, 22, 23

_STUMP_HEIGHT_M = 0.7112
_STUMP_RADIUS_M = 0.0175
_STUMP_OFFSETS_M = (-0.096, 0.0, 0.096)
_WICKET_HALF_WIDTH_M = 0.1143
_BALL_RADIUS_M = 0.036
_LIGHT_DIR = np.array([0.30, -1.0, -0.30]) / np.linalg.norm([0.30, -1.0, -0.30])


def _bgr(hex_rgb: str) -> tuple[int, int, int]:
    h = hex_rgb.lstrip("#")
    return int(h[4:6], 16), int(h[2:4], 16), int(h[0:2], 16)


_SKY_TOP, _SKY_HORIZON = _bgr("#070c16"), _bgr("#2a3b52")
_STAND, _STAND_TIER, _GLOW = _bgr("#121a25"), _bgr("#1c2633"), np.array(_bgr("#dce8ff"), dtype=np.float32)
_TURF_A, _TURF_B, _HAZE = _bgr("#2c6334"), _bgr("#347340"), np.array(_bgr("#2e4152"), dtype=np.float32)
_PITCH, _PITCH_WORN, _CREASE = _bgr("#bfae84"), _bgr("#b2a079"), _bgr("#f1f1ec")
_STUMP, _STUMP_SHADE, _INK = _bgr("#efe5cb"), _bgr("#c2b28d"), _bgr("#0b0f14")
_BODY_NEAR, _BODY_FAR, _BODY_TORSO = _bgr("#d3dae3"), _bgr("#8f99a7"), _bgr("#bec8d4")
_ACCENT_LEGS, _ACCENT_TRUNK = _bgr("#2dd4bf"), _bgr("#60a5fa")
_ACCENT_ARM, _ACCENT_LEAD = _bgr("#fbbf24"), _bgr("#a78bfa")
_BALL, _BALL_LIGHT = _bgr("#b5202a"), _bgr("#e2706a")

# Metric radii (m) of the mannequin segments: (start, end)
_R_THIGH, _R_SHANK, _R_FOOT = (0.085, 0.060), (0.058, 0.042), (0.040, 0.030)
_R_UPPER, _R_FORE, _R_HAND = (0.052, 0.042), (0.042, 0.032), (0.032, 0.028)
_R_PELVIS, _R_CHEST, _R_NECK, _R_HEAD = 0.13, 0.15, 0.05, 0.105


def _fx(pt: np.ndarray) -> tuple[int, int]:
    return int(round(float(pt[0]) * _SCALE)), int(round(float(pt[1]) * _SCALE))


def _disc(img: np.ndarray, c: np.ndarray, r: float, col: tuple[int, ...]) -> None:
    cv2.circle(img, _fx(c), max(1, int(round(r * _SCALE))), col, -1, cv2.LINE_AA, _SHIFT)


def _capsule_fill(img: np.ndarray, p1: np.ndarray, p2: np.ndarray, r1: float, r2: float, col: tuple[int, ...]) -> None:
    v = p2 - p1
    length = float(np.hypot(v[0], v[1]))
    if length < 0.5:
        _disc(img, p1, max(r1, r2), col)
        return
    nx, ny = -v[1] / length, v[0] / length
    poly = np.array(
        [[p1[0] + nx * r1, p1[1] + ny * r1], [p2[0] + nx * r2, p2[1] + ny * r2],
         [p2[0] - nx * r2, p2[1] - ny * r2], [p1[0] - nx * r1, p1[1] - ny * r1]],
    )
    cv2.fillConvexPoly(img, np.round(poly * _SCALE).astype(np.int32), col, cv2.LINE_AA, _SHIFT)
    _disc(img, p1, r1, col)
    _disc(img, p2, r2, col)


def _band(img: np.ndarray, p1: np.ndarray, p2: np.ndarray, r1: float, r2: float, f0: float, f1: float, col: tuple[int, ...]) -> None:
    """A coloured band across a capsule between fractions f0 and f1 of its length."""
    v = p2 - p1
    length = float(np.hypot(v[0], v[1]))
    if length < 3.0:
        return
    nx, ny = -v[1] / length, v[0] / length
    a, b = p1 + v * f0, p1 + v * f1
    ra, rb = 0.97 * (r1 + (r2 - r1) * f0), 0.97 * (r1 + (r2 - r1) * f1)
    poly = np.array([[a[0] + nx * ra, a[1] + ny * ra], [b[0] + nx * rb, b[1] + ny * rb],
                     [b[0] - nx * rb, b[1] - ny * rb], [a[0] - nx * ra, a[1] - ny * ra]])
    cv2.fillConvexPoly(img, np.round(poly * _SCALE).astype(np.int32), col, cv2.LINE_AA, _SHIFT)


def _mix(a: tuple[int, ...], b: tuple[int, ...], w: float) -> tuple[int, int, int]:
    return tuple(int(round((1.0 - w) * a[i] + w * b[i])) for i in range(3))  # type: ignore[return-value]


class _PinholeCamera:
    """World-to-image camera in the pitch frame (+X down the pitch, +Y up, +Z bowler's right)."""

    def __init__(self, K: np.ndarray, R: np.ndarray, t: np.ndarray, sx: float = 1.0, sy: float = 1.0) -> None:
        self.K = np.diag([sx, sy, 1.0]) @ np.asarray(K, dtype=np.float64).reshape(3, 3)
        self.R = np.asarray(R, dtype=np.float64).reshape(3, 3)
        self.t = np.asarray(t, dtype=np.float64).reshape(3)
        self.fx = float(self.K[0, 0])
        self.centre = -self.R.T @ self.t

    def to_cam(self, pw: np.ndarray) -> np.ndarray:
        return np.asarray(pw, dtype=np.float64) @ self.R.T + self.t

    def project_cam(self, pc: np.ndarray) -> np.ndarray:
        uvw = pc @ self.K.T
        return uvw[..., :2] / np.maximum(uvw[..., 2:3], 1e-6)

    def project(self, pw: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        pc = self.to_cam(pw)
        return self.project_cam(pc), pc[..., 2]

    def polygon(self, pts_w: np.ndarray, near: float = 0.15) -> Optional[np.ndarray]:
        """A world polygon clipped to the near plane and projected (pixel coordinates), or None if unseen."""
        pc = self.to_cam(pts_w)
        out: List[np.ndarray] = []
        for i in range(len(pc)):
            a, b = pc[i], pc[(i + 1) % len(pc)]
            if a[2] >= near:
                out.append(a)
            if (a[2] >= near) != (b[2] >= near):
                out.append(a + (near - a[2]) / (b[2] - a[2]) * (b - a))
        if len(out) < 3:
            return None
        return self.project_cam(np.asarray(out))

    def horizon(self, width: int) -> Optional[tuple[float, float]]:
        """The ground plane's vanishing line as v = a + b * u, or None when the camera looks straight down."""
        fwd = self.R[2].copy()
        fwd[1] = 0.0
        if float(np.linalg.norm(fwd)) < 1e-6:
            return None
        fwd /= np.linalg.norm(fwd)
        side = np.cross(np.array([0.0, 1.0, 0.0]), fwd)
        pts = [self.centre + 1e5 * (fwd + s * 0.3 * side) for s in (-1.0, 1.0)]
        uv, z = self.project(np.asarray(pts))
        if np.any(z <= 0) or abs(uv[1, 0] - uv[0, 0]) < 1e-6:
            return None
        b = (uv[1, 1] - uv[0, 1]) / (uv[1, 0] - uv[0, 0])
        return float(uv[0, 1] - b * uv[0, 0]), float(b)


def _fill_world(img: np.ndarray, cam: _PinholeCamera, pts_w: Any, col: tuple[int, ...]) -> None:
    poly = cam.polygon(np.asarray(pts_w, dtype=np.float64))
    if poly is not None:
        cv2.fillPoly(img, [np.round(poly * _SCALE).astype(np.int32)], col, cv2.LINE_AA, _SHIFT)


def _ground_quad(x0: float, x1: float, z0: float, z1: float, y: float = 0.0) -> List[List[float]]:
    return [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]]


def _soft_shadow(img: np.ndarray, draw: Any, bbox: tuple[float, float, float, float], blur_px: float, strength: float) -> None:
    """Darken `img` under a blurred mask drawn by `draw(mask, offset)` inside `bbox` (x0, y0, x1, y1)."""
    h, w = img.shape[:2]
    pad = int(math.ceil(3.0 * blur_px)) + 2
    x0, y0 = max(0, int(bbox[0]) - pad), max(0, int(bbox[1]) - pad)
    x1, y1 = min(w, int(math.ceil(bbox[2])) + pad), min(h, int(math.ceil(bbox[3])) + pad)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return
    mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
    draw(mask, np.array([x0, y0], dtype=np.float64))
    k = max(3, int(round(blur_px * 2)) | 1)
    mask_f = cv2.GaussianBlur(mask, (k, k), blur_px).astype(np.float32) * (strength / 255.0)
    roi = img[y0:y1, x0:x1]
    roi[:] = (roi.astype(np.float32) * (1.0 - mask_f[..., None])).astype(np.uint8)


class SyntheticProxyScene:
    """Frames of the synthetic sample video. `base` is the static scene; `frame(i)` adds the bowler and ball.

    - `joints2d_px` (N, 24, 2): the projected joints the overlay draws; the mannequin is drawn on them.
    - `camera` (K, R, t): pitch-frame camera of those joints. With it the turf, pitch, creases and both wickets
      are projected to scale, and the draw order follows depth.
    - `joints_world_m` (N, 24, 3): with the camera, gives metric limb widths and the ground shadow.
    - `ball_world_m` (N, 3): ball centre per frame (NaN hides it). Without it the ball sits in the bowling hand
      and leaves along the hand's image path after `br_frame_idx`.
    """

    def __init__(
        self,
        joints2d_px: np.ndarray,
        width: int,
        height: int,
        *,
        mcc_wireframe_2d: Optional[Dict[str, List[float]]] = None,
        joint_in_frame: Optional[np.ndarray] = None,
        bowling_arm: str = "right",
        br_frame_idx: Optional[int] = None,
        camera: Optional[tuple[np.ndarray, np.ndarray, np.ndarray]] = None,
        joints_world_m: Optional[np.ndarray] = None,
        ball_world_m: Optional[np.ndarray] = None,
        pitch_length_m: float = 20.12,
    ) -> None:
        self.w = (int(width) // 2) * 2
        self.h = (int(height) // 2) * 2
        sx = self.w / max(float(width), 1.0)
        sy = self.h / max(float(height), 1.0)
        self.j2d = np.asarray(joints2d_px, dtype=np.float64) * np.array([sx, sy])
        self.n = len(self.j2d)
        self.in_frame = (
            np.asarray(joint_in_frame, dtype=bool) if joint_in_frame is not None else np.ones(self.j2d.shape[:2], dtype=bool)
        )
        self.is_right = bowling_arm != "left"
        self.br = br_frame_idx
        self.L = float(pitch_length_m)
        self.wire = {k: np.asarray(v[:2], dtype=np.float64) * [sx, sy] for k, v in (mcc_wireframe_2d or {}).items() if len(v) >= 2}
        self.cam = _PinholeCamera(*camera, sx=sx, sy=sy) if camera is not None else None
        self.jw = np.asarray(joints_world_m, dtype=np.float64) if (joints_world_m is not None and self.cam is not None) else None
        self.jc = self.cam.to_cam(self.jw) if self.jw is not None else None
        self.ball_w = np.asarray(ball_world_m, dtype=np.float64) if (ball_world_m is not None and self.cam is not None) else None
        self._fallback_ball = self._fallback_ball_path() if self.ball_w is None else None
        self.base = self._build_base()
        self._wickets = self._wicket_groups()

    # ---- static scene ------------------------------------------------------------------------------------------
    def _fallback_horizon(self) -> float:
        ank = self.j2d[:, [_LANK, _RANK], 1].reshape(-1)
        ank = ank[np.isfinite(ank) & (ank > 0) & (ank < self.h)]
        hz = float(np.clip(np.percentile(ank, 20) - 70.0, 0.42 * self.h, 0.62 * self.h)) if len(ank) else 0.52 * self.h
        ground = [float(p[1]) for k, p in self.wire.items() if "top" not in k and np.isfinite(p[1]) and 0.0 < p[1] < self.h]
        if ground:
            hz = float(np.clip(min(hz, min(ground) - 16.0), 0.16 * self.h, 0.60 * self.h))
        return hz

    def _build_base(self) -> np.ndarray:
        h, w = self.h, self.w
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        line = self.cam.horizon(w) if self.cam is not None else None
        if self.cam is not None and line is None:
            hz = np.full((h, w), -1e6, dtype=np.float32)
        elif line is not None:
            hz = (line[0] + line[1] * xx).astype(np.float32)
        else:
            hz = np.full((h, w), self._fallback_horizon(), dtype=np.float32)
        above = hz - yy  # > 0 in the sky
        sky = above > 0

        img = np.empty((h, w, 3), dtype=np.float32)
        tt = np.clip(above / (0.6 * h), 0.0, 1.0) ** 0.8
        top, hor = np.array(_SKY_TOP, np.float32), np.array(_SKY_HORIZON, np.float32)
        img[:] = hor + (top - hor) * tt[..., None]
        # Stadium band just above the horizon: tiers, a floodlit top edge and four light towers
        band_h = 0.085 * h
        in_band = sky & (above < band_h)
        tier = (np.floor(above / 5.0) % 2 == 0)
        stand = np.where(tier[..., None], np.array(_STAND, np.float32), np.array(_STAND_TIER, np.float32))
        img[in_band] = stand[in_band]
        edge = np.exp(-(((above - band_h) / (0.025 * h)) ** 2))
        img += (edge * 0.22 * sky)[..., None] * _GLOW
        hz_mid = float(np.median(hz[:, w // 2])) if np.isfinite(hz[0, w // 2]) else 0.5 * h
        for fu in (0.1, 0.36, 0.64, 0.9):
            cy = hz_mid - band_h - 0.13 * h
            if cy < -0.1 * h:
                continue
            d2 = ((xx - fu * w) ** 2 + (yy - cy) ** 2) / (0.03 * w) ** 2
            img += (np.exp(-d2) * 0.55 + np.exp(-d2 * 12.0) * 0.6)[..., None] * _GLOW * sky[..., None]
            cv2.line(img, (int(fu * w), int(cy)), (int(fu * w), int(hz_mid - band_h)), tuple(float(c) for c in _STAND), 2, cv2.LINE_AA)
        img[~sky] = np.array(_TURF_A, np.float32)
        base = np.clip(img, 0, 255).astype(np.uint8)

        if self.cam is not None:
            self._draw_ground_camera(base)
        else:
            self._draw_ground_fallback(base, hz[0, 0])

        # Distance haze over the ground, then a soft vignette over everything
        out = base.astype(np.float32)
        below = np.clip(-above, 0.0, None)
        haze = np.where(sky, 0.0, 0.8 * np.exp(-below / (0.09 * h)))
        out = out * (1.0 - haze[..., None]) + _HAZE * haze[..., None]
        r2 = ((xx - 0.5 * w) / (0.5 * w)) ** 2 + ((yy - 0.5 * h) / (0.5 * h)) ** 2
        out *= (1.0 - 0.22 * np.clip(r2 - 0.25, 0.0, None))[..., None]
        base = np.clip(out, 0, 255).astype(np.uint8)
        if self.cam is not None:
            self._draw_static_shadows(base)
        elif self.wire:
            self._draw_stumps_fallback(base)
        return base

    def _draw_ground_camera(self, img: np.ndarray) -> None:
        cam, L = self.cam, self.L
        assert cam is not None
        for k, x0 in enumerate(np.arange(-90.0, 110.0, 3.0)):
            if k % 2 == 0:
                _fill_world(img, cam, _ground_quad(x0, x0 + 3.0, -90.0, 90.0), _TURF_B)
        _fill_world(img, cam, _ground_quad(-2.4, L + 2.4, -1.52, 1.52), _PITCH)
        for xc in (0.6, L - 0.6):
            _fill_world(img, cam, _ground_quad(xc - 1.1, xc + 1.1, -0.55, 0.55), _PITCH_WORN)
        cw = 0.05
        for end in (0, 1):
            def X(x: float) -> float:
                return x if end == 0 else L - x

            for x0, x1, z0, z1 in (
                (-cw / 2, cw / 2, -1.32, 1.32),  # bowling crease
                (1.22 - cw / 2, 1.22 + cw / 2, -1.83, 1.83),  # popping crease
                (-1.22, 1.22 + cw / 2, 1.32 - cw / 2, 1.32 + cw / 2),  # return creases
                (-1.22, 1.22 + cw / 2, -1.32 - cw / 2, -1.32 + cw / 2),
            ):
                xa, xb = sorted((X(x0), X(x1)))
                _fill_world(img, cam, _ground_quad(xa, xb, z0, z1, y=0.001), _CREASE)

    def _draw_ground_fallback(self, img: np.ndarray, hz: float) -> None:
        h, w = self.h, self.w
        rows = [hz + (h - hz) * (k / 14.0) ** 1.7 for k in range(15)]
        for k in range(0, 14, 2):
            cv2.rectangle(img, (0, int(rows[k])), (w, int(rows[k + 1])), _TURF_B, -1)
        quad = ("bowling_crease_off", "bowling_crease_leg", "popping_crease_leg", "popping_crease_off")
        if all(k in self.wire for k in quad):
            b_off, b_leg, p_leg, p_off = (self.wire[k] for k in quad)
            strip = np.array([b_off - 1.5 * (p_off - b_off), b_leg - 1.5 * (p_leg - b_leg),
                              p_leg + 5.0 * (p_leg - b_leg), p_off + 5.0 * (p_off - b_off)])
            cv2.fillConvexPoly(img, np.round(strip * _SCALE).astype(np.int32), _PITCH, cv2.LINE_AA, _SHIFT)
        for a, b in (("bowling_crease_off", "bowling_crease_leg"), ("popping_crease_off", "popping_crease_leg"),
                     ("return_crease_back_off", "bowling_crease_off"), ("return_crease_back_leg", "bowling_crease_leg")):
            if a in self.wire and b in self.wire:
                cv2.line(img, _fx(self.wire[a]), _fx(self.wire[b]), _CREASE, 2, cv2.LINE_AA, _SHIFT)

    def _draw_stumps_fallback(self, img: np.ndarray) -> None:
        for a, b in (("stump_off_base", "stump_off_top"), ("stump_middle_base", "stump_middle_top"), ("stump_leg_base", "stump_leg_top")):
            if a in self.wire and b in self.wire:
                _capsule_fill(img, self.wire[a], self.wire[b], 2.6, 2.6, _INK)
                _capsule_fill(img, self.wire[a], self.wire[b], 1.8, 1.8, _STUMP)
        if "stump_off_top" in self.wire and "stump_leg_top" in self.wire:
            _capsule_fill(img, self.wire["stump_off_top"], self.wire["stump_leg_top"], 1.2, 1.2, _STUMP)

    def _draw_static_shadows(self, img: np.ndarray) -> None:
        cam = self.cam
        assert cam is not None
        shadow_polys: List[np.ndarray] = []
        for xw in (0.0, self.L):
            for zs in _STUMP_OFFSETS_M:
                base = np.array([xw, 0.0, zs])
                top = base + np.array([0.0, _STUMP_HEIGHT_M, 0.0])
                tip = top + (-_STUMP_HEIGHT_M / _LIGHT_DIR[1]) * _LIGHT_DIR
                tip[1] = 0.0
                d = tip - base
                nrm = np.cross(d, [0.0, 1.0, 0.0])
                nrm = nrm / max(float(np.linalg.norm(nrm)), 1e-9) * _STUMP_RADIUS_M
                poly = cam.polygon(np.array([base + nrm, tip + nrm, tip - nrm, base - nrm]))
                if poly is not None:
                    shadow_polys.append(poly)
        if not shadow_polys:
            return
        allp = np.vstack(shadow_polys)

        def draw(mask: np.ndarray, off: np.ndarray) -> None:
            for p in shadow_polys:
                cv2.fillConvexPoly(mask, np.round((p - off) * _SCALE).astype(np.int32), 255, cv2.LINE_AA, _SHIFT)

        _soft_shadow(img, draw, (allp[:, 0].min(), allp[:, 1].min(), allp[:, 0].max(), allp[:, 1].max()), 1.5, 0.35)

    # ---- per-frame layers --------------------------------------------------------------------------------------
    def _fallback_ball_path(self) -> Optional[tuple[np.ndarray, np.ndarray]]:
        br = self.br
        b_han = _RHAN if self.is_right else _LHAN
        if br is None or not (1 <= br < self.n):
            return None
        p_br, p_prev = self.j2d[br, b_han], self.j2d[max(0, br - 2), b_han]
        if not (np.all(np.isfinite(p_br)) and np.all(np.isfinite(p_prev))):
            return None
        dv = (p_br - p_prev) / max(br - max(0, br - 2), 1)
        spd = max(float(np.hypot(dv[0], dv[1])), 12.0)
        return p_br, dv / max(float(np.hypot(dv[0], dv[1])), 1e-4) * max(spd * 1.45, 18.0)

    def _ok(self, i: int, j: int) -> bool:
        if not (bool(self.in_frame[i, j]) and bool(np.all(np.isfinite(self.j2d[i, j])))):
            return False
        return self.jc is None or float(self.jc[i, j, 2]) > 0.2

    def _radius_fn(self, i: int) -> Any:
        """Pixel radius of a body part of metric radius `r_m` at joint `j` in frame `i`."""
        if self.jc is not None and self.cam is not None:
            fx, z = self.cam.fx, self.jc[i, :, 2]
            return lambda j, r_m: fx * r_m / max(float(z[j]), 0.2)
        pts = self.j2d[i]
        vis = pts[self.in_frame[i], 1] if np.any(self.in_frame[i]) else pts[:, 1]
        vis = vis[np.isfinite(vis)]
        span = float(np.ptp(vis)) if len(vis) >= 2 else 220.0
        px_per_m = float(np.clip(span / 1.6, 75.0, 330.0))
        return lambda j, r_m: px_per_m * r_m

    def _body_groups(self, i: int) -> List[tuple[float, Any]]:
        pts, rad = self.j2d[i], self._radius_fn(i)
        depth = (lambda js: float(np.mean(self.jc[i, js, 2]))) if self.jc is not None else None
        bowl_side = "r" if self.is_right else "l"
        sides = {
            "l": dict(hip=_LHIP, kne=_LKNE, ank=_LANK, toe=_LTOE, sho=_LSHO, elb=_LELB, wri=_LWRI, han=_LHAN),
            "r": dict(hip=_RHIP, kne=_RKNE, ank=_RANK, toe=_RTOE, sho=_RSHO, elb=_RELB, wri=_RWRI, han=_RHAN),
        }
        if depth is not None:
            far_side = "l" if depth([_LHIP, _LSHO]) > depth([_RHIP, _RSHO]) else "r"
        else:
            far_side = "l" if self.is_right else "r"
        groups: List[tuple[float, Any]] = []
        order_fallback = {"leg_far": 6.0, "arm_far": 5.0, "torso": 4.0, "head": 3.0, "leg_near": 2.0, "arm_near": 1.0}

        def seg(a: int, b: int, r: tuple[float, float]) -> Optional[tuple[np.ndarray, np.ndarray, float, float]]:
            if not (self._ok(i, a) and self._ok(i, b)):
                return None
            return pts[a], pts[b], rad(a, r[0]), rad(b, r[1])

        for s, jj in sides.items():
            far = s == far_side
            fill = _BODY_FAR if far else _BODY_NEAR
            dim = 0.45 if far else 0.0
            leg = [seg(jj["hip"], jj["kne"], _R_THIGH), seg(jj["kne"], jj["ank"], _R_SHANK), seg(jj["ank"], jj["toe"], _R_FOOT)]
            arm = [seg(jj["sho"], jj["elb"], _R_UPPER), seg(jj["elb"], jj["wri"], _R_FORE), seg(jj["wri"], jj["han"], _R_HAND)]
            arm_accent = _ACCENT_ARM if s == bowl_side else _ACCENT_LEAD
            leg_bands = [(1, 0.30, 0.52, _mix(_ACCENT_LEGS, fill, dim))]
            arm_bands = [(1, 0.32, 0.56, _mix(arm_accent, fill, dim)), (0, 0.55, 0.70, _mix(arm_accent, fill, dim + 0.35))]
            tag = "far" if far else "near"
            d_leg = depth([jj["hip"], jj["kne"], jj["ank"]]) if depth else order_fallback[f"leg_{tag}"]
            d_arm = depth([jj["sho"], jj["elb"], jj["wri"]]) if depth else order_fallback[f"arm_{tag}"]
            groups.append((d_leg, (leg, fill, leg_bands)))
            groups.append((d_arm, (arm, fill, arm_bands)))

        torso: List[Optional[tuple[np.ndarray, np.ndarray, float, float]]] = [
            seg(_PELV, _SPN3, (_R_PELVIS, _R_CHEST)),
            seg(_LHIP, _RHIP, (0.10, 0.10)),
            seg(_LSHO, _RSHO, (0.07, 0.07)),
            seg(_SPN3, _NECK, (_R_CHEST * 0.8, _R_NECK * 1.4)),
        ]
        quad = [_LSHO, _RSHO, _RHIP, _LHIP]
        quad_pts = pts[quad] if all(self._ok(i, j) for j in quad) else None
        d_torso = depth([_PELV, _SPN3, _LHIP, _RHIP]) if depth else order_fallback["torso"]
        groups.append((d_torso, (torso, _BODY_TORSO, [(0, 0.10, 0.26, _ACCENT_TRUNK)], quad_pts)))
        head = [seg(_NECK, _HEAD, (_R_NECK, _R_NECK))]
        if self._ok(i, _HEAD):
            r_h = rad(_HEAD, _R_HEAD)
            head.append((pts[_HEAD], pts[_HEAD], r_h, r_h))
        d_head = depth([_HEAD]) if depth else order_fallback["head"]
        groups.append((d_head, (head, _BODY_NEAR, [])))
        return groups

    @staticmethod
    def _draw_group(img: np.ndarray, spec: tuple) -> None:
        segs, fill = spec[0], spec[1]
        bands = spec[2]
        quad_pts = spec[3] if len(spec) > 3 else None
        live = [s for s in segs if s is not None]
        if not live and quad_pts is None:
            return
        o = 1.25
        # One outline around the union, then the fill, then accent bands, then a soft highlight on the lit side
        for p1, p2, r1, r2 in live:
            _capsule_fill(img, p1, p2, r1 + o, r2 + o, _INK)
        if quad_pts is not None:
            cv2.polylines(img, [np.round(quad_pts * _SCALE).astype(np.int32)], True, _INK, 3, cv2.LINE_AA, _SHIFT)
        for p1, p2, r1, r2 in live:
            _capsule_fill(img, p1, p2, r1, r2, fill)
        if quad_pts is not None:
            cv2.fillConvexPoly(img, np.round(quad_pts * _SCALE).astype(np.int32), fill, cv2.LINE_AA, _SHIFT)
        for k, f0, f1, col in bands:
            if k < len(segs) and segs[k] is not None:
                p1, p2, r1, r2 = segs[k]
                _band(img, p1, p2, r1, r2, f0, f1, col)
        light = _mix(fill, (255, 255, 255), 0.35)
        for p1, p2, r1, r2 in live:
            v = p2 - p1
            length = float(np.hypot(v[0], v[1]))
            nrm = np.array([-v[1], v[0]]) / length if length > 0.5 else np.array([-0.6, -0.8])
            if float(nrm @ np.array([-0.6, -0.8])) < 0:
                nrm = -nrm
            if min(r1, r2) >= 2.0:
                _capsule_fill(img, p1 + nrm * 0.42 * r1, p2 + nrm * 0.42 * r2, 0.32 * r1, 0.32 * r2, light)

    def _wicket_groups(self) -> List[tuple[float, Any]]:
        cam = self.cam
        if cam is None:
            return []
        out: List[tuple[float, Any]] = []
        for xw in (0.0, self.L):
            stumps = []
            for zs in _STUMP_OFFSETS_M:
                uv, z = cam.project(np.array([[xw, 0.0, zs], [xw, _STUMP_HEIGHT_M, zs]]))
                if np.all(z > 0.2):
                    stumps.append((uv[0], uv[1], cam.fx * _STUMP_RADIUS_M / z[0], cam.fx * _STUMP_RADIUS_M / z[1]))
            bails = []
            for z0, z1 in ((-_WICKET_HALF_WIDTH_M, 0.0), (0.0, _WICKET_HALF_WIDTH_M)):
                uv, z = cam.project(np.array([[xw, _STUMP_HEIGHT_M + 0.012, z0 + 0.004], [xw, _STUMP_HEIGHT_M + 0.012, z1 - 0.004]]))
                if np.all(z > 0.2):
                    bails.append((uv[0], uv[1], cam.fx * 0.008 / z[0], cam.fx * 0.008 / z[1]))
            if stumps:
                d = float(cam.to_cam(np.array([xw, 0.35, 0.0]))[2])
                out.append((d, ("wicket", stumps, bails)))
        return out

    @staticmethod
    def _draw_wicket(img: np.ndarray, stumps: list, bails: list) -> None:
        for p1, p2, r1, r2 in stumps + bails:
            _capsule_fill(img, p1, p2, r1 + 1.0, r2 + 1.0, _INK)
        for p1, p2, r1, r2 in stumps + bails:
            _capsule_fill(img, p1, p2, r1, r2, _STUMP)
        for p1, p2, r1, r2 in stumps:
            if min(r1, r2) >= 1.5:
                _capsule_fill(img, p1 + np.array([0.45 * r1, 0.0]), p2 + np.array([0.45 * r2, 0.0]), 0.45 * r1, 0.45 * r2, _STUMP_SHADE)

    def _ball_group(self, i: int) -> Optional[tuple[float, Any]]:
        if self.ball_w is not None and self.cam is not None:
            p = self.ball_w[i]
            if not np.all(np.isfinite(p)):
                return None
            uv, z = self.cam.project(p[None, :])
            if z[0] <= 0.2:
                return None
            return float(z[0]), ("ball", uv[0], max(1.6, self.cam.fx * _BALL_RADIUS_M / float(z[0])))
        r = self._radius_fn(i)(0, _BALL_RADIUS_M)
        r = max(2.5, r)
        b_han, b_wri = (_RHAN, _RWRI) if self.is_right else (_LHAN, _LWRI)
        if self.br is not None and i > self.br and self._fallback_ball is not None:
            origin, vel = self._fallback_ball
            dt = float(i - self.br)
            bp = origin + vel * dt + np.array([0.0, 0.35 * dt * dt])
            if 0 <= bp[0] < self.w and 0 <= bp[1] < self.h:
                return -1.0, ("ball", bp, r)
            return None
        for j in (b_han, b_wri):
            if self._ok(i, j):
                return -1.0, ("ball", self.j2d[i, j], r)
        return None

    @staticmethod
    def _draw_ball(img: np.ndarray, c: np.ndarray, r: float) -> None:
        _disc(img, c, r, _BALL)
        if r >= 2.2:
            _disc(img, c + np.array([-0.3 * r, -0.3 * r]), 0.38 * r, _BALL_LIGHT)

    def _draw_dynamic_shadows(self, img: np.ndarray, i: int) -> None:
        cam = self.cam
        if cam is None:
            return
        if self.jw is not None:
            p = self.jw[i]
            s = np.clip(-p[:, 1:2] / _LIGHT_DIR[1], 0.0, None)
            ps = p + s * _LIGHT_DIR[None, :]
            ps[:, 1] = 0.0
            uv, z = cam.project(ps)
            ok = np.isfinite(uv).all(axis=1) & (z > 0.2) & self.in_frame[i]
            if ok.sum() >= 4:
                rad = lambda j, r_m: cam.fx * r_m / max(float(z[j]), 0.2)  # noqa: E731
                segs = [(_LHIP, _LKNE, _R_THIGH), (_LKNE, _LANK, _R_SHANK), (_LANK, _LTOE, _R_FOOT),
                        (_RHIP, _RKNE, _R_THIGH), (_RKNE, _RANK, _R_SHANK), (_RANK, _RTOE, _R_FOOT),
                        (_LSHO, _LELB, _R_UPPER), (_LELB, _LWRI, _R_FORE), (_RSHO, _RELB, _R_UPPER),
                        (_RELB, _RWRI, _R_FORE), (_PELV, _SPN3, (_R_PELVIS, _R_CHEST)), (_SPN3, _HEAD, (0.11, 0.10)),
                        (_LHIP, _RHIP, (0.1, 0.1)), (_LSHO, _RSHO, (0.08, 0.08))]
                pts = uv[ok]

                def draw(mask: np.ndarray, off: np.ndarray) -> None:
                    for a, b, rr in segs:
                        if ok[a] and ok[b]:
                            _capsule_fill(mask, uv[a] - off, uv[b] - off, rad(a, rr[0]), rad(b, rr[1]), 255)

                _soft_shadow(img, draw, (pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max()), 3.0, 0.42)
        if self.ball_w is not None:
            b = self.ball_w[i]
            if np.all(np.isfinite(b)) and b[1] > 0.0:
                g = np.array([b[0], 0.0, b[2]])
                uv, z = cam.project(np.array([g + [-_BALL_RADIUS_M, 0, 0], g + [_BALL_RADIUS_M, 0, 0], g]))
                if np.all(z > 0.2):
                    rx = max(1.2, cam.fx * _BALL_RADIUS_M / float(z[2]))
                    ry = max(0.8, abs(float(uv[1, 1] - uv[0, 1])) * 0.5 + 0.35 * rx)
                    strength = float(np.clip(0.5 - 0.18 * b[1], 0.12, 0.5))

                    def draw_b(mask: np.ndarray, off: np.ndarray) -> None:
                        c = uv[2] - off
                        cv2.ellipse(mask, _fx(c), (max(1, int(rx * _SCALE)), max(1, int(ry * _SCALE))), 0, 0, 360, 255, -1, cv2.LINE_AA, _SHIFT)

                    c = uv[2]
                    _soft_shadow(img, draw_b, (c[0] - rx, c[1] - ry, c[0] + rx, c[1] + ry), 1.0, strength)

    def frame(self, i: int) -> np.ndarray:
        img = self.base.copy()
        self._draw_dynamic_shadows(img, i)
        layers: List[tuple[float, int, Any]] = []
        for k, (d, spec) in enumerate(self._body_groups(i) + self._wickets):
            layers.append((d, k, spec))
        ball = self._ball_group(i)
        if ball is not None:
            layers.append((ball[0], 999, ball[1]))
        for d, _, spec in sorted(layers, key=lambda item: (-item[0], item[1])):
            if spec[0] == "wicket":
                self._draw_wicket(img, spec[1], spec[2])
            elif spec[0] == "ball":
                self._draw_ball(img, spec[1], spec[2])
            else:
                self._draw_group(img, spec)
        return img


def render_synthetic_proxy_video(
    joints2d_px: np.ndarray,
    width: int,
    height: int,
    out_mp4: str | Path,
    proxy_fps: float = 30.0,
    title: str = "Synthetic Pitch-Calibrated Delivery",
    mcc_wireframe_2d: Optional[Dict[str, List[float]]] = None,
    joint_in_frame: Optional[np.ndarray] = None,
    bowling_arm: str = "right",
    br_frame_idx: Optional[int] = None,
    camera: Optional[tuple[np.ndarray, np.ndarray, np.ndarray]] = None,
    joints_world_m: Optional[np.ndarray] = None,
    ball_world_m: Optional[np.ndarray] = None,
    pitch_length_m: float = 20.12,
) -> Path:
    """Render the All-Intra studio proxy MP4 of a synthetic or pose-only sample (see `SyntheticProxyScene`)."""
    del title  # Never bake developer captions or frame counters into video pixels
    out = Path(out_mp4)
    out.parent.mkdir(parents=True, exist_ok=True)
    scene = SyntheticProxyScene(
        joints2d_px, width, height, mcc_wireframe_2d=mcc_wireframe_2d, joint_in_frame=joint_in_frame,
        bowling_arm=bowling_arm, br_frame_idx=br_frame_idx, camera=camera, joints_world_m=joints_world_m,
        ball_world_m=ball_world_m, pitch_length_m=pitch_length_m,
    )
    if shutil.which("ffmpeg"):
        # libx264 first: on flat synthetic frames it beats VideoToolbox on speed, and superfast keeps files small.
        encoders = [["-c:v", "libx264", "-preset", "superfast", "-crf", "22", "-g", "1", "-bf", "0"]]
        if platform.system() == "Darwin":
            encoders.append(["-c:v", "h264_videotoolbox", "-q:v", "65", "-g", "1", "-bf", "0"])
        for enc_args in encoders:
            # Frames go straight to the encoder: no lossy intermediate file, so the small ball stays crisp.
            proc = subprocess.Popen(
                [
                    "ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "-s", f"{scene.w}x{scene.h}", "-r", f"{float(proxy_fps):g}", "-i", "-",
                    *enc_args, "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(out),
                ],
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            assert proc.stdin is not None
            try:
                for i in range(scene.n):
                    proc.stdin.write(scene.frame(i).tobytes())
                proc.stdin.close()
            except BrokenPipeError:
                pass
            if proc.wait() == 0 and out.exists() and out.stat().st_size > 0:
                return out
    vw = cv2.VideoWriter(str(out), cv2.VideoWriter_fourcc(*"mp4v"), float(proxy_fps), (scene.w, scene.h))
    for i in range(scene.n):
        vw.write(scene.frame(i))
    vw.release()
    return out
