"""Bowler-cropped JPEG thumbnails at an event frame, cached on disk by content hash (spec 7.2, 10.3)."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np

THUMB_ASPECT_W_OVER_H = 4.0 / 5.0  # portrait card
THUMB_PAD_FRAC = 0.22


def bowler_crop_box(
    joints2d_px: Optional[np.ndarray],
    in_frame: Optional[np.ndarray],
    src_w: int,
    src_h: int,
    pad_frac: float = THUMB_PAD_FRAC,
    aspect_w_over_h: float = THUMB_ASPECT_W_OVER_H,
) -> Optional[Tuple[int, int, int, int]]:
    """Padded, aspect-fixed box (x0, y0, x1, y1) around the visible joints of one frame, inside the frame.

    Returns None when fewer than 4 joints are usable (the caller then falls back to the full frame).
    """
    if joints2d_px is None:
        return None
    pts = np.asarray(joints2d_px, dtype=np.float64).reshape(-1, 2)
    ok = np.all(np.isfinite(pts), axis=1)
    ok &= (pts[:, 0] >= 0) & (pts[:, 0] < src_w) & (pts[:, 1] >= 0) & (pts[:, 1] < src_h)
    if in_frame is not None and len(in_frame) == len(pts):
        ok &= np.asarray(in_frame, dtype=bool)
    if int(ok.sum()) < 4:
        return None
    p = pts[ok]
    x0, y0 = p.min(axis=0)
    x1, y1 = p.max(axis=0)
    w, h = max(x1 - x0, 8.0), max(y1 - y0, 8.0)
    # Joint centres sit inside the body outline: pad, with extra room above the head.
    x0 -= pad_frac * w
    x1 += pad_frac * w
    y0 -= (pad_frac + 0.12) * h
    y1 += pad_frac * h
    w, h = x1 - x0, y1 - y0
    cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
    if w / h > aspect_w_over_h:
        h = w / aspect_w_over_h
    else:
        w = h * aspect_w_over_h
    w, h = min(w, float(src_w)), min(h, float(src_h))
    x0 = float(np.clip(cx - 0.5 * w, 0.0, src_w - w))
    y0 = float(np.clip(cy - 0.5 * h, 0.0, src_h - h))
    return int(round(x0)), int(round(y0)), int(round(x0 + w)), int(round(y0 + h))


def _video_identity(path: Path) -> str:
    st = path.stat()
    return f"{path.resolve()}|{st.st_size}|{st.st_mtime_ns}"


def thumbnail_cache_key(video: Path, frame_idx: int, box: Optional[Tuple[int, int, int, int]], width: int) -> str:
    raw = f"{_video_identity(video)}|{int(frame_idx)}|{box}|{int(width)}".encode()
    return hashlib.sha256(raw).hexdigest()[:24]


def _read_frame(video: Path, frame_idx: int) -> np.ndarray:
    """Decode one frame. A failed seek or decode raises (the route answers 422): never a different frame."""
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video: {video.name}")
    try:
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        target = min(max(int(frame_idx), 0), max(total - 1, 0)) if total > 0 else max(int(frame_idx), 0)
        if target > 0 and not cap.set(cv2.CAP_PROP_POS_FRAMES, target):
            raise RuntimeError(f"Could not seek to frame {frame_idx}")
        ok, img = cap.read()
    finally:
        cap.release()
    if not ok or img is None:
        raise RuntimeError(f"Could not decode frame {frame_idx}")
    return img


def bowler_thumbnail_jpeg(
    proxy_video: str | Path,
    frame_idx: int,
    *,
    joints2d_px: Optional[np.ndarray],
    joint_in_frame: Optional[np.ndarray],
    src_size: Tuple[int, int],
    cache_dir: str | Path,
    width: int = 480,
) -> Tuple[bytes, str]:
    """(JPEG bytes, cache key) of the bowler box at `frame_idx` of the scrub proxy.

    The proxy's frame i is analysis frame i, possibly downscaled from the source, so the joint box (in source
    pixels) is scaled to the proxy size. Without a usable box the full frame is returned.
    """
    video = Path(proxy_video)
    if not video.exists():
        raise FileNotFoundError(f"Video not found: {video.name}")
    src_w, src_h = int(src_size[0]), int(src_size[1])
    box = bowler_crop_box(joints2d_px, joint_in_frame, src_w, src_h) if src_w > 0 and src_h > 0 else None
    safe_w = int(max(96, min(int(width), 1280)))
    key = thumbnail_cache_key(video, frame_idx, box, safe_w)
    cdir = Path(cache_dir)
    cdir.mkdir(parents=True, exist_ok=True)
    cached = cdir / f"thumb_{key}.jpg"
    if cached.exists() and cached.stat().st_size > 0:
        return cached.read_bytes(), key

    img = _read_frame(video, frame_idx)
    ph, pw = img.shape[:2]
    if box is not None:
        sx, sy = pw / float(src_w), ph / float(src_h)
        x0, y0, x1, y1 = int(box[0] * sx), int(box[1] * sy), int(np.ceil(box[2] * sx)), int(np.ceil(box[3] * sy))
        x0, y0 = max(0, x0), max(0, y0)
        x1, y1 = min(pw, max(x1, x0 + 2)), min(ph, max(y1, y0 + 2))
        img = img[y0:y1, x0:x1]
    h0, w0 = img.shape[:2]
    if w0 != safe_w:
        scale = safe_w / float(w0)
        interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
        img = cv2.resize(img, (safe_w, max(1, int(round(h0 * scale)))), interpolation=interp)
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    if not ok:
        raise RuntimeError("Failed to encode JPEG thumbnail.")
    data = buf.tobytes()
    # Unique temp name per writer: two requests for the same key never write into one file, so a reader can never
    # be served a half-written JPEG under a long-lived ETag (P2-6).
    tmp = cached.with_name(f".{cached.stem}.{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_bytes(data)
        tmp.replace(cached)
    finally:
        tmp.unlink(missing_ok=True)
    return data, key
