"""Stage 0: Untrusted-Video Timebase Integrity, ROI Sharpness, & 4-DOF Camera Motion Audit.

Fixes EXP-007 B2 (repeated-frame pulldown, slow-mo retiming, freeze frames, scene cuts, inverted caption blur),
B14 (short-baseline 4-DOF similarity RANSAC detecting horizontal pan, vertical tilt, AND focal zoom) and the
v6 timebase items (N23):
  - Per-frame presentation timestamps (PTS) are read with ffprobe when available, so durations and speeds use
    real frame times instead of `index / fps`.
  - Variable frame rate (common on phones) is detected from the spread of frame intervals. Mild VFR keeps the
    per-frame times and adds a warning; strong VFR (interval CV above 10%) marks the timebase unreliable.
  - Display rotation metadata (90/270 deg) is honoured: OpenCV decodes frames already rotated, so the audit
    reports the displayed width and height.
"""

from __future__ import annotations

import json
import math
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np

from .constants import JOINT_IDX, NOMINAL_FAST_ARM_DPS, NOMINAL_FAST_BALL_MPS
from .schemas import VideoAudit

# Frame-interval coefficient of variation above which a clip counts as variable frame rate. Constant-rate
# containers repeat one tick count per frame, so their CV is ~0 (timebase rounding stays below 0.5%).
VFR_CV_THRESHOLD = 0.02
# Above this interval CV the per-frame timing is too irregular for velocity and duration metrics.
VFR_UNRELIABLE_CV = 0.10

# Strict duplicate-frame test (analyze_frame_cadence): a frame is a repeat of its predecessor when their mean
# absolute difference on a 240 px wide grey crop is below max(DUP_REL_THRESHOLD x typical moving difference,
# DUP_ABS_THRESHOLD). Calibrated on the RealVideoAudit clips: repeats measured 0.00 to 0.25, the slowest genuine
# inter-frame motion on real-speed clips stayed above 1.4 with typical moving differences of 3 to 14.
DUP_REL_THRESHOLD = 0.06
DUP_ABS_THRESHOLD = 0.12
# Edited-timebase rule (RealVideoAudit fix 8): repeats on at least 8% of frames, or a run of 4 or more.
EDITED_DUP_RATIO = 0.08
EDITED_DUP_RUN = 4

# Capture-rate inference (RealVideoAudit F1, Q17). Device slow-motion rates, plus the common real-time rates.
SLOW_MOTION_RATES = (60.0, 120.0, 240.0, 480.0, 960.0)
REAL_TIME_RATES = (25.0, 30.0, 50.0)
# Mean bowling-arm angular speed over the fastest 90 deg of the delivery swing. Real fast bowlers reach peak arm
# speeds of 1,500 to 2,500 deg/s (RealVideoAudit section 7, Worthington et al. 2013); the mean over the fastest
# quarter turn sits a little below the peak. Log-normal prior: centre 1,750 deg/s, log-SD 0.25.
ARM_SWEEP_DPS_CENTRE = 1750.0
ARM_SWEEP_LOG_SD = 0.25
# Back-foot landing to release: Felton et al. 2019 male means 192 + 103 ms; the log-SD allows between-bowler spread
# and event-detection error.
BFC_TO_BR_S_CENTRE = 0.295
BFC_TO_BR_LOG_SD = 0.25
# Relative 1-sigma error of an estimated capture rate (RealVideoAudit: about +-25% at 95%).
ESTIMATED_FPS_REL_SIGMA = 0.25 / 1.96
# A typed or confirmed rate is not verified against the file: device rates are exact but people mistype or pick
# the playback rate, so time metrics keep a small extra term and are never graded high.
CONFIRMED_FPS_REL_SIGMA = 0.02


@dataclass
class StreamProbe:
    width: int
    height: int
    fps: float
    num_frames: int
    duration_s: float
    rotation_deg: int = 0


def _rotation_from_stream(vs: Dict) -> int:
    rot = 0.0
    tags = vs.get("tags") or {}
    if "rotate" in tags:
        try:
            rot = float(tags["rotate"])
        except (TypeError, ValueError):
            rot = 0.0
    for sd in vs.get("side_data_list") or []:
        if "rotation" in sd:
            try:
                rot = float(sd["rotation"])
            except (TypeError, ValueError):
                pass
    return int(round(rot / 90.0) * 90) % 360


def probe_stream(video_path: str | Path) -> StreamProbe:
    """Read size, frame rate, frame count, duration and display rotation (ffprobe, then OpenCV fallback).

    Width and height are the displayed size: they are swapped when the rotation is 90 or 270 deg, matching
    the already-rotated frames that OpenCV decodes.
    """
    path_str = str(video_path)
    cmd = ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_streams", "-show_format", path_str]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    except FileNotFoundError:
        proc = None
    if proc is not None and proc.returncode == 0 and proc.stdout.strip():
        data = json.loads(proc.stdout)
        vstreams = [s for s in data.get("streams", []) if s.get("codec_type") == "video"]
        if vstreams:
            vs = vstreams[0]
            w = int(vs.get("width", 0))
            h = int(vs.get("height", 0))
            fps_str = vs.get("avg_frame_rate") or vs.get("r_frame_rate") or "30/1"
            num, den = fps_str.split("/")
            fps = float(num) / max(float(den), 1.0)
            dur = float(vs.get("duration") or data.get("format", {}).get("duration") or 0.0)
            nb = int(vs.get("nb_frames") or round(dur * fps))
            rot = _rotation_from_stream(vs)
            if rot in (90, 270):
                w, h = h, w
            if w > 0 and h > 0 and fps > 0:
                return StreamProbe(w, h, fps, nb, dur, rot)

    cap = cv2.VideoCapture(path_str)
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video file: {video_path}")
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    nb = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    rot = int(round(float(cap.get(cv2.CAP_PROP_ORIENTATION_META) or 0.0) / 90.0) * 90) % 360
    cap.release()
    return StreamProbe(w, h, fps, nb, nb / max(fps, 1.0), rot)


def probe_frame_timestamps(video_path: str | Path) -> Optional[np.ndarray]:
    """Presentation time (s) of every video frame in display order, or None when ffprobe cannot supply them.

    Packets arrive in decode order (B-frames reorder them), so the times are sorted to give display order,
    which is the order OpenCV returns frames in.
    """
    cmd = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "packet=pts_time", "-of", "csv=p=0", str(video_path),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    except FileNotFoundError:
        return None
    if proc.returncode != 0 or not proc.stdout.strip():
        return None
    vals: List[float] = []
    for line in proc.stdout.splitlines():
        tok = line.strip().split(",")[0]
        if not tok or tok == "N/A":
            continue
        try:
            vals.append(float(tok))
        except ValueError:
            continue
    if len(vals) < 2:
        return None
    return np.sort(np.asarray(vals, dtype=np.float64))


def frame_interval_stats(times_s: Sequence[float]) -> Tuple[float, float, bool]:
    """Return `(mean_rate_fps, interval_cv, is_vfr)` for a run of consecutive frame times.

    VFR is flagged when the coefficient of variation of the intervals exceeds VFR_CV_THRESHOLD or when more
    than 2% of intervals differ from the median by over 25% (dropped or doubled frames).
    """
    t = np.asarray(times_s, dtype=np.float64)
    if t.size < 3:
        return 0.0, 0.0, False
    d = np.diff(t)
    d = d[d > 0.0]
    if d.size < 2:
        return 0.0, 0.0, False
    mean_d = float(np.mean(d))
    cv = float(np.std(d) / max(mean_d, 1e-9))
    med = float(np.median(d))
    irregular = float(np.mean(np.abs(d - med) > 0.25 * med))
    rate = (t.size - 1) / max(float(t[-1] - t[0]), 1e-9)
    return rate, cv, bool(cv > VFR_CV_THRESHOLD or irregular > 0.02)


def processed_frame_times(audit: VideoAudit) -> np.ndarray:
    """Time (s) of each processed frame: PTS when the audit carries them, otherwise index / fps."""
    n = int(audit.num_frames)
    if audit.frame_times_s and len(audit.frame_times_s) == n:
        return np.asarray(audit.frame_times_s, dtype=np.float64)
    return np.arange(n, dtype=np.float64) / max(float(audit.fps), 1e-6)


def _fps_grade(fps: float) -> str:
    if fps >= 200.0:
        return "high_speed_240"
    if fps >= 100.0:
        return "slow_mo_120"
    if fps >= 48.0:
        return "medium_60"
    if fps >= 28.0:
        return "standard_30"
    return "low_25"


def analyze_frame_cadence(
    video_path: str | Path,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    roi_box_xyxy: Optional[Tuple[int, int, int, int]] = None,
) -> Dict:
    """Scan consecutive frames for exact/near-exact repeats, pulldown cadence, freeze frames, and scene cuts."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video file: {video_path}")
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    sf = max(0, int(start_frame))
    ef = min(total, int(end_frame)) if end_frame is not None else total
    if ef <= sf:
        ef = max(sf + 1, total)

    cap.set(cv2.CAP_PROP_POS_FRAMES, sf)
    prev_small: Optional[np.ndarray] = None
    diffs: List[float] = []
    lap_vars: List[float] = []
    sample_stride = max(1, (ef - sf) // 24)

    for rel_i in range(ef - sf):
        ok, frame = cap.read()
        if not ok or frame is None:
            break
        if roi_box_xyxy is not None:
            x0, y0, x1, y1 = roi_box_xyxy
            crop = frame[max(0, y0) : min(h, y1), max(0, x0) : min(w, x1)]
            if crop.size == 0:
                crop = frame
        else:
            # Central 60% crop avoids top/bottom letterbox bars, scoreboards, and burned-in captions
            y0, y1 = int(0.20 * h), int(0.80 * h)
            x0, x1 = int(0.15 * w), int(0.85 * w)
            crop = frame[y0:y1, x0:x1]

        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        # Downsample to width ~240 for fast, compression-noise-averaged frame-difference cadence check
        sc = 240.0 / max(gray.shape[1], 1)
        small = cv2.resize(
            gray,
            (max(16, int(round(gray.shape[1] * sc))), max(16, int(round(gray.shape[0] * sc)))),
            interpolation=cv2.INTER_AREA,
        ).astype(np.float32)

        if prev_small is not None:
            diffs.append(float(np.mean(np.abs(small - prev_small))))
        prev_small = small

        if rel_i % sample_stride == 0:
            # Compute sharpness strictly on the non-black, non-caption interior crop
            norm_h = 360
            sc_l = norm_h / max(gray.shape[0], 1)
            g_l = cv2.resize(gray, (max(16, int(round(gray.shape[1] * sc_l))), norm_h))
            lap_vars.append(float(cv2.Laplacian(g_l, cv2.CV_64F).var()))
    cap.release()

    n_read = len(diffs) + (1 if prev_small is not None else 0)
    diffs_arr = np.asarray(diffs, dtype=np.float64)
    if diffs_arr.size == 0:
        return {
            "raw_num_frames": max(1, n_read),
            "held_mask": np.zeros(max(1, n_read), dtype=bool),
            "held_frame_ratio": 0.0,
            "longest_held_run_frames": 0,
            "dup_mask": np.zeros(max(1, n_read), dtype=bool),
            "dup_frame_ratio": 0.0,
            "longest_dup_run_frames": 0,
            "regular_repeat_cadence": None,
            "scene_cut_indices": [],
            "median_laplacian_var": float(np.median(lap_vars)) if lap_vars else 0.0,
        }

    moving = diffs_arr[diffs_arr > 0.0]
    med_all = float(np.median(moving)) if moving.size else 0.0
    # Two-pass moving median so clips with >50% repeats still find a sensible motion scale
    p75_all = float(np.percentile(moving, 75)) if moving.size else 0.0
    ref_motion = max(med_all, 0.5 * p75_all)
    held_thresh = max(0.22 * ref_motion, 0.35)
    held_pairs = diffs_arr < held_thresh

    held_idx = np.flatnonzero(held_pairs)
    gaps = np.diff(held_idx)
    max_run = _longest_true_run(held_pairs)

    cadence: Optional[int] = None
    if gaps.size >= 4:
        vals, counts = np.unique(gaps, return_counts=True)
        top_gap = int(vals[int(np.argmax(counts))])
        if top_gap >= 2 and (float(counts.max()) / float(gaps.size)) >= 0.70:
            cadence = top_gap

    # Strict repeats (RealVideoAudit F4/F9): a duplicated frame differs from its predecessor by compression noise
    # only (measured 0.0 to 0.25 grey levels on 240 px crops), while the slowest genuine motion between unique
    # frames stays above about 6% of the typical moving difference. The motion scale comes from pairs that clearly
    # move, so clips with mostly repeated frames (74% on one audit clip) still get a sensible scale.
    clear_moving = diffs_arr[diffs_arr > 0.5]
    if clear_moving.size >= max(3, int(0.15 * diffs_arr.size)):
        dup_ref = float(np.median(clear_moving))
    else:
        dup_ref = float(np.percentile(diffs_arr, 90))
    dup_thresh = max(DUP_REL_THRESHOLD * dup_ref, DUP_ABS_THRESHOLD)
    dup_pairs = diffs_arr < dup_thresh

    # Hard scene cuts / graphic jump-cuts (e.g., creator inserting an AI graphic freeze frame)
    moving_diffs = diffs_arr[~held_pairs]
    med_mov = float(np.median(moving_diffs)) if moving_diffs.size else 10.0
    cut_thresh = max(4.2 * med_mov, 28.0)
    scene_cuts = [int(i + 1) for i in np.flatnonzero(diffs_arr > cut_thresh)]

    # Per-frame masks aligned to frame 0..n_read-1 (frame i is a repeat of i-1)
    held_frame_mask = np.zeros(n_read, dtype=bool)
    held_frame_mask[1:] = held_pairs
    dup_frame_mask = np.zeros(n_read, dtype=bool)
    dup_frame_mask[1:] = dup_pairs

    return {
        "raw_num_frames": n_read,
        "held_mask": held_frame_mask,
        "held_frame_ratio": round(float(np.mean(held_pairs)), 3),
        "longest_held_run_frames": int(max_run),
        "dup_mask": dup_frame_mask,
        "dup_frame_ratio": round(float(np.mean(dup_pairs)), 3),
        "longest_dup_run_frames": int(_longest_true_run(dup_pairs)),
        "regular_repeat_cadence": cadence,
        "scene_cut_indices": scene_cuts,
        "median_laplacian_var": float(np.median(lap_vars)) if lap_vars else 0.0,
    }


def _longest_true_run(mask: Sequence[bool]) -> int:
    run = 0
    best = 0
    for v in mask:
        run = run + 1 if v else 0
        best = max(best, run)
    return best


def measure_bowler_roi_blur(
    video_path: str | Path,
    source_frame_indices: List[int],
    bowler_boxes_xyxy: np.ndarray,
    sample_count: int = 18,
) -> Tuple[float, str]:
    """Measure motion blur strictly inside the bowler's bounding box (rejects Reel captions/borders)."""
    n = min(len(source_frame_indices), len(bowler_boxes_xyxy))
    if n < 2:
        return 0.0, "moderate_blur"
    pick = np.unique(np.linspace(0, n - 1, min(n, sample_count), dtype=int))
    pick_src = {source_frame_indices[int(i)]: int(i) for i in pick}

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return 0.0, "moderate_blur"
    sf = int(source_frame_indices[0])
    ef = int(source_frame_indices[-1]) + 1
    cap.set(cv2.CAP_PROP_POS_FRAMES, sf)

    lap_vars: List[float] = []
    for abs_f in range(sf, ef):
        ok, frame = cap.read()
        if not ok or frame is None:
            break
        rel_u = pick_src.get(abs_f)
        if rel_u is None:
            continue
        h, w = frame.shape[:2]
        bx0, by0, bx1, by1 = bowler_boxes_xyxy[rel_u]
        x0 = max(0, int(bx0))
        y0 = max(0, int(by0))
        x1 = min(w, int(bx1))
        y1 = min(h, int(by1))
        if (x1 - x0) < 24 or (y1 - y0) < 40:
            continue
        crop = frame[y0:y1, x0:x1]
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        # Normalize bowler height to 320 px so sharpness is scale-comparable across 720p/1080p/crop sizes
        sc = 320.0 / max(gray.shape[0], 1)
        g_norm = cv2.resize(gray, (max(16, int(round(gray.shape[1] * sc))), 320))
        # Mask out extreme white burned-in subtitle pixels (>238) inside the crop
        sub_mask = g_norm < 238
        lap = cv2.Laplacian(g_norm, cv2.CV_64F)
        if int(sub_mask.sum()) > 100:
            lap_vars.append(float(np.var(lap[sub_mask])))
        else:
            lap_vars.append(float(lap.var()))
    cap.release()

    if not lap_vars:
        return 0.0, "moderate_blur"
    med_lap = float(np.median(lap_vars))
    if med_lap >= 140.0:
        grade = "crisp"
    elif med_lap >= 45.0:
        grade = "moderate_blur"
    else:
        grade = "severe_blur"
    return round(med_lap, 2), grade


def read_capture_fps_tag(video_path: str | Path) -> Optional[float]:
    """Capture rate from slow-motion metadata tags (QuickTime and Android), or None.

    Phones that record slow motion and export a normal-speed file keep the capture rate in a tag:
    `com.apple.quicktime.video-framerate` / `capture_fps` (QuickTime) or `com.android.capture.fps` (Android),
    at format or stream level. Re-encodes by YouTube, WhatsApp or Instagram usually drop it.
    """
    cmd = ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_streams", "-show_format", str(video_path)]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False, timeout=20)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0 or not proc.stdout.strip():
        return None
    try:
        data = json.loads(proc.stdout)
    except ValueError:
        return None
    tag_sets = [(data.get("format") or {}).get("tags") or {}]
    tag_sets += [(s.get("tags") or {}) for s in data.get("streams", []) if s.get("codec_type") == "video"]
    for tags in tag_sets:
        for key, val in tags.items():
            k = str(key).lower()
            if any(s in k for s in ("capture.fps", "capture_fps", "capturefps", "video-framerate", "capture.framerate")):
                try:
                    fps = float(str(val).strip().split()[0])
                except (ValueError, IndexError):
                    continue
                if 1.0 < fps <= 1000.0:
                    return fps
    return None


def audit_video(
    video_path: str | Path,
    sample_count: int = 24,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    capture_fps_override: Optional[float] = None,
    dedup_regular_pulldown: bool = True,
    fps_status: Optional[str] = None,
) -> VideoAudit:
    """Audit resolution, rotation, timebase/pulldown integrity, PTS/VFR, freeze frames, cuts, and sharpness.

    Capture rate (RealVideoAudit F1): `capture_fps_override` is the rate the clip was filmed at. Without it, a
    QuickTime or Android capture-rate tag above 1.5x the container rate is used (`fps_status="metadata"`). A caller
    override is `confirmed` unless the caller says it came from metadata. Content-based inference runs after pose
    (`infer_capture_fps`) and may set `estimated`.

    Repeated frames (F4, F9): exact repeats are dropped whatever their cadence, and `source_frame_indices` keeps the
    file frame of every processed frame. The time base is flagged edited (unreliable) when repeats cover at least
    8% of frames or one run reaches 4 frames; a capture-rate override never clears that flag.
    """
    path_str = str(video_path)
    probe = probe_stream(path_str)
    w, h, container_fps, total_nb = probe.width, probe.height, probe.fps, probe.num_frames

    status_fps = "container"
    if capture_fps_override is not None and capture_fps_override > 0:
        status_fps = fps_status if fps_status in ("metadata", "confirmed", "estimated") else "confirmed"
    else:
        capture_fps_override = None
        tag_fps = read_capture_fps_tag(path_str)
        if tag_fps is not None and tag_fps > 1.5 * container_fps:
            capture_fps_override = tag_fps
            status_fps = "metadata"

    sf = max(0, int(start_frame))
    ef = min(total_nb, int(end_frame)) if end_frame is not None else total_nb
    if ef <= sf:
        ef = max(sf + 1, total_nb)

    cad = analyze_frame_cadence(path_str, start_frame=sf, end_frame=ef)
    raw_nb = int(cad["raw_num_frames"])
    held_mask: np.ndarray = cad["held_mask"]
    held_ratio = float(cad["held_frame_ratio"])
    longest_run = int(cad["longest_held_run_frames"])
    dup_mask: np.ndarray = cad["dup_mask"]
    dup_ratio = float(cad["dup_frame_ratio"])
    dup_run = int(cad["longest_dup_run_frames"])
    cadence: Optional[int] = cad["regular_repeat_cadence"]
    scene_cuts: List[int] = cad["scene_cut_indices"]
    med_lap = float(cad["median_laplacian_var"])

    raw_indices = [sf + i for i in range(raw_nb)]
    warnings: List[str] = []
    timebase_unreliable = False
    timebase_status = "verified_native"
    edited = dup_ratio >= EDITED_DUP_RATIO or dup_run >= EDITED_DUP_RUN

    # Classify timebase integrity and deduplicate regular pulldown frames cleanly (EXP-007 B2)
    if cadence is not None and cadence >= 2 and held_ratio >= 0.08 and dup_run < EDITED_DUP_RUN:
        # Regular pulldown cadence (e.g., 25 fps in 29.97 -> repeat every 6th; 24 in 30 -> repeat every 5th)
        if dedup_regular_pulldown:
            source_indices = [sf + i for i in range(raw_nb) if not bool(held_mask[i])]
            if len(source_indices) < 6:
                source_indices = raw_indices
        else:
            source_indices = raw_indices
        unique_factor = len(source_indices) / max(raw_nb, 1)
        if capture_fps_override is not None:
            # Caller supplied a slow-mo capture rate on a clip that ALSO contains regular repeats (e.g., SloPro 1-in-5)
            eff_fps = float(capture_fps_override) * unique_factor
            timebase_status = "retimed_unverified_override"
            timebase_unreliable = True
            warnings.append(
                f"Container has regular 1-in-{cadence} repeated frames ({held_ratio:.0%} repeats) under manual "
                f"capture-FPS override ({capture_fps_override:.1f} -> {eff_fps:.1f} unique fps); "
                "true physical capture rate is unverified."
            )
        else:
            eff_fps = container_fps * unique_factor
            timebase_status = "pulldown_deduped"
            warnings.append(
                f"Regular 1-in-{cadence} pulldown detected ({held_ratio:.0%} repeated frames); "
                f"dropped {raw_nb - len(source_indices)} duplicate frames and adjusted FPS from "
                f"{container_fps:.2f} to {eff_fps:.2f} unique fps."
            )
    elif bool(np.any(dup_mask)):
        # Irregular repeats (app slow motion by duplication, freeze frames, frozen tails): drop every exact repeat.
        held_ratio, longest_run = dup_ratio, dup_run
        source_indices = [sf + i for i in range(raw_nb) if not bool(dup_mask[i])]
        if len(source_indices) < 6:
            source_indices = raw_indices
        unique_factor = len(source_indices) / max(raw_nb, 1)
        n_drop = raw_nb - len(source_indices)
        if capture_fps_override is not None:
            # The capture rate is the rate of the filmed (unique) frames.
            eff_fps = float(capture_fps_override)
            timebase_status = "retimed_unverified_override"
        else:
            eff_fps = container_fps * unique_factor
            timebase_status = "deduped_repeats"
        if edited:
            # Never cleared by an override: the spacing of the remaining frames in real time is unknown.
            timebase_status = "edited_or_frozen"
            timebase_unreliable = True
            warnings.append(
                f"This file repeats frames ({held_ratio:.0%} repeated, longest run {longest_run} frames): it was "
                f"edited, slowed by repeating frames, or frozen. Dropped {n_drop} repeated frames; timing and speed "
                "checks are withheld. Export the original video for full timing."
            )
        else:
            warnings.append(
                f"Dropped {n_drop} repeated frame(s) ({held_ratio:.0%} of the clip, longest run {longest_run}); "
                "timing uses the remaining frames."
            )
    else:
        held_ratio, longest_run = dup_ratio, dup_run
        source_indices = raw_indices
        if capture_fps_override is not None:
            eff_fps = float(capture_fps_override)
            timebase_status = "retimed_unverified_override"
            warnings.append(
                f"Using caller-specified true capture FPS={eff_fps:.1f} fps (slow-motion playback override)."
                if status_fps != "metadata"
                else f"Using the capture rate stored in the file's metadata ({eff_fps:.1f} fps)."
            )
        else:
            eff_fps = container_fps

    # Per-frame presentation times and variable-frame-rate detection (N23)
    timestamps_source = "container_fps"
    frame_times: List[float] = []
    is_vfr = False
    interval_cv: Optional[float] = None
    pts_all = probe_frame_timestamps(path_str)
    if pts_all is not None and raw_nb >= 3 and len(pts_all) >= sf + raw_nb:
        raw_t = pts_all[sf : sf + raw_nb]
        pts_rate, cv_val, is_vfr = frame_interval_stats(raw_t)
        interval_cv = round(cv_val, 4)
        deduped = len(source_indices) != raw_nb
        if (not deduped) and timebase_status != "edited_or_frozen" and pts_rate > 0.0:
            # PTS are playback times; a declared slow-motion capture rate rescales them to capture time.
            scale = (pts_rate / float(capture_fps_override)) if (capture_fps_override and capture_fps_override > 0) else 1.0
            src_t = pts_all[np.asarray(source_indices, dtype=np.int64)]
            frame_times = [round(float(v), 6) for v in (src_t - src_t[0]) * scale]
            timestamps_source = "pts"
            if is_vfr and not (capture_fps_override and capture_fps_override > 0):
                eff_fps = pts_rate
        if is_vfr:
            if cv_val > VFR_UNRELIABLE_CV:
                timebase_unreliable = True
                if timebase_status == "verified_native":
                    timebase_status = "variable_frame_rate"
                warnings.append(
                    f"Strongly variable frame rate (frame interval varies by {cv_val:.0%}); speeds and phase "
                    "durations are withheld because frame timing is too irregular."
                )
            else:
                warnings.append(
                    f"Variable frame rate detected (frame interval varies by {cv_val:.1%}); durations and speeds "
                    "use each frame's own timestamp."
                    if timestamps_source == "pts"
                    else f"Variable frame rate detected (frame interval varies by {cv_val:.1%}) but frame "
                    "timestamps could not be applied to this clip; durations and speeds assume an even rate."
                )
    if probe.rotation_deg:
        warnings.append(f"Video carries {probe.rotation_deg} deg display rotation; frames are analysed upright.")
    if scene_cuts:
        warnings.append(
            f"Detected {len(scene_cuts)} abrupt scene/graphic cut(s) at relative frame(s) {scene_cuts[:5]}; "
            "verify clip does not splice multiple shots or freeze-frame overlays."
        )

    proc_nb = len(source_indices)
    if frame_times:
        slice_dur = frame_times[-1] + 1.0 / max(eff_fps, 1.0)
    else:
        slice_dur = proc_nb / max(eff_fps, 1.0)

    if med_lap >= 140.0:
        blur_grade = "crisp"
    elif med_lap >= 45.0:
        blur_grade = "moderate_blur"
    else:
        blur_grade = "severe_blur"

    arm_deg_per_frame = NOMINAL_FAST_ARM_DPS / max(eff_fps, 1.0)
    ball_m_per_frame = NOMINAL_FAST_BALL_MPS / max(eff_fps, 1.0)

    if eff_fps < 90.0:
        warnings.append(
            f"Effective unique frame rate is {eff_fps:.1f} fps (~{arm_deg_per_frame:.1f} deg arm sweep/frame); "
            "release-instant kinematics carry elevated temporal quantization error."
        )
    if blur_grade == "severe_blur":
        warnings.append(
            f"Low interior sharpness detected (Laplacian var={med_lap:.1f}); motion blur or compression "
            "will widen joint-angle uncertainty intervals."
        )
    if min(w, h) < 480:
        warnings.append(f"Low video resolution ({w}x{h}) degrades distal limb keypoint localization.")

    return VideoAudit(
        video_path=path_str,
        width=w,
        height=h,
        fps=round(eff_fps, 3),
        container_fps=round(container_fps, 3),
        num_frames=proc_nb,
        raw_num_frames=raw_nb,
        duration_s=round(slice_dur, 3),
        median_laplacian_var=round(med_lap, 2),
        blur_grade=blur_grade,
        blur_roi_method="center_crop",
        fps_grade=_fps_grade(eff_fps),
        est_arm_deg_per_frame=round(arm_deg_per_frame, 2),
        est_ball_m_per_frame=round(ball_m_per_frame, 3),
        timebase_status=timebase_status,
        timebase_unreliable=timebase_unreliable,
        held_frame_ratio=held_ratio,
        longest_held_run_frames=longest_run,
        regular_repeat_cadence=cadence,
        scene_cut_indices=scene_cuts,
        source_frame_indices=source_indices,
        warnings=warnings,
        timestamps_source=timestamps_source,
        is_vfr=is_vfr,
        frame_interval_cv=interval_cv,
        frame_times_s=frame_times,
        rotation_deg=probe.rotation_deg,
        fps_status=status_fps,  # type: ignore[arg-type]
    )


def retime_audit(audit: VideoAudit, capture_fps: float, fps_status: str, note: Optional[str] = None) -> VideoAudit:
    """Copy of `audit` analysed at `capture_fps` (the rate of the processed, unique frames).

    Frame times scale with the rate. The time-base status and the unreliable flag are kept as they are: a capture
    rate never clears an edited time base (repeated frames) or a variable-frame-rate flag. `fps_status` records
    where the rate came from.
    """
    new_fps = float(capture_fps)
    old_fps = max(float(audit.fps), 1e-6)
    times = [round(float(t) * old_fps / new_fps, 6) for t in audit.frame_times_s] if audit.frame_times_s else []
    unreliable = bool(audit.timebase_unreliable)
    status = audit.timebase_status
    warnings = list(audit.warnings)
    if note:
        warnings.append(note)
    dur = (times[-1] + 1.0 / new_fps) if times else audit.num_frames / new_fps
    return audit.model_copy(
        update={
            "fps": round(new_fps, 3),
            "duration_s": round(dur, 3),
            "frame_times_s": times,
            "fps_grade": _fps_grade(new_fps),
            "est_arm_deg_per_frame": round(NOMINAL_FAST_ARM_DPS / new_fps, 2),
            "est_ball_m_per_frame": round(NOMINAL_FAST_BALL_MPS / new_fps, 3),
            "timebase_status": status,
            "timebase_unreliable": unreliable,
            "fps_status": fps_status,
            "warnings": warnings,
        }
    )


def refine_timebase_on_bowler_roi(
    audit: VideoAudit, video_path: str | Path, bowler_boxes_xyxy: Optional[np.ndarray]
) -> VideoAudit:
    """Re-measure repeated frames on the bowler's region and clear an edited flag the bowler does not show.

    The edited rule (repeats on 8% or more of frames, or a run of 4 or more) is applied to the region the bowler
    occupies, so a frozen scoreboard or a still background does not mark a clip edited. This only ever clears
    the flag; it never sets it.
    """
    if audit.timebase_status != "edited_or_frozen" or bowler_boxes_xyxy is None or not audit.source_frame_indices:
        return audit
    boxes = np.asarray(bowler_boxes_xyxy, dtype=np.float64)
    ok = np.all(np.isfinite(boxes), axis=1) if boxes.ndim == 2 else np.zeros(0, dtype=bool)
    if boxes.ndim != 2 or int(ok.sum()) < 3:
        return audit
    b = boxes[ok]
    x0, y0 = float(np.min(b[:, 0])), float(np.min(b[:, 1]))
    x1, y1 = float(np.max(b[:, 2])), float(np.max(b[:, 3]))
    pad_x, pad_y = 0.1 * (x1 - x0), 0.1 * (y1 - y0)
    roi = (int(max(0.0, x0 - pad_x)), int(max(0.0, y0 - pad_y)), int(x1 + pad_x), int(y1 + pad_y))
    if roi[2] - roi[0] < 24 or roi[3] - roi[1] < 40:
        return audit
    src = audit.source_frame_indices
    try:
        cad = analyze_frame_cadence(video_path, start_frame=int(src[0]), end_frame=int(src[-1]) + 1, roi_box_xyxy=roi)
    except FileNotFoundError:
        return audit
    ratio, run = float(cad["dup_frame_ratio"]), int(cad["longest_dup_run_frames"])
    if ratio >= EDITED_DUP_RATIO or run >= EDITED_DUP_RUN:
        return audit
    unreliable = bool(audit.is_vfr and (audit.frame_interval_cv or 0.0) > VFR_UNRELIABLE_CV)
    return audit.model_copy(
        update={
            "timebase_status": "variable_frame_rate" if unreliable else "deduped_repeats",
            "timebase_unreliable": unreliable,
            "held_frame_ratio": round(ratio, 3),
            "longest_held_run_frames": run,
            "warnings": [w for w in audit.warnings if not w.startswith("This file repeats frames")]
            + [
                f"Repeated frames on the bowler: {ratio:.0%}, longest run {run}; the repeats elsewhere in the frame "
                "do not affect timing."
            ],
        }
    )


def _lowpass_frames(x: np.ndarray, rate_hz: float, cutoff_hz: float) -> np.ndarray:
    """Zero-lag 2nd-order Butterworth (dual pass) along axis 0, after filling non-finite samples linearly."""
    from scipy.signal import butter, filtfilt

    n = x.shape[0]
    flat = np.asarray(x, dtype=np.float64).reshape(n, -1).copy()
    idx = np.arange(n)
    for c in range(flat.shape[1]):
        col = flat[:, c]
        fin = np.isfinite(col)
        if fin.sum() >= 2 and not fin.all():
            flat[:, c] = np.interp(idx, idx[fin], col[fin])
    wn = cutoff_hz / (0.5 * max(rate_hz, 1e-6))
    if n < 10 or wn >= 0.95 or not np.all(np.isfinite(flat)):
        return flat.reshape(x.shape)
    b, a = butter(2, max(wn, 1e-3), btype="low")
    out = filtfilt(b, a, flat, axis=0, padlen=min(9, n - 1))
    return out.reshape(x.shape)


# Arm-direction low-pass used by the capture-rate inference: the delivery swing has no content above about 14 Hz,
# so smoothing at the candidate rate removes per-frame keypoint noise in slow motion and leaves real-speed swings
# (where 14 Hz is close to the Nyquist rate) untouched.
ARM_SMOOTH_HZ = 14.0


def fastest_quarter_turn_frames(joints3d: np.ndarray, max_k: int = 64, smooth_fps: Optional[float] = None) -> Optional[float]:
    """Fewest frames (sub-frame, linear in angle) either arm needs to turn its shoulder-to-wrist line by 90 deg.

    Works in any rigid frame (camera or world), so it needs no calibration. The chord angle between the arm
    direction at t and t+k is used rather than a summed path, so per-frame jitter does not add up. `smooth_fps`
    low-passes the joints at ARM_SMOOTH_HZ assuming that frame rate. A start is rejected when a single step jumps
    by more than 120 deg, when the chord angle falls back by more than 15 deg or snaps back after the crossing,
    or when the arm is not also turning fast just before and just after (left/right swaps, keypoint jumps).
    """
    j = np.asarray(joints3d, dtype=np.float64)
    n = j.shape[0]
    if n < 3:
        return None
    if smooth_fps is not None:
        j = _lowpass_frames(j, smooth_fps, ARM_SMOOTH_HZ)
    best: Optional[float] = None
    for sho, wri in (("rsho", "rwri"), ("lsho", "lwri")):
        v = j[:, JOINT_IDX[wri]] - j[:, JOINT_IDX[sho]]
        nrm = np.linalg.norm(v, axis=1)
        good = np.all(np.isfinite(v), axis=1) & (nrm > 0.15)
        d = np.where(good[:, None], v / np.maximum(nrm, 1e-9)[:, None], np.nan)
        kmax = min(max_k, n - 1)
        ang = np.full((kmax + 1, n), np.nan)
        ang[0] = 0.0
        for k in range(1, kmax + 1):
            dots = np.einsum("ij,ij->i", d[: n - k], d[k:])
            ang[k, : n - k] = np.degrees(np.arccos(np.clip(dots, -1.0, 1.0)))
        for t in range(n - 1):
            if not good[t]:
                continue
            prev, run_max = 0.0, 0.0
            for k in range(1, kmax + 1):
                a = ang[k, t]
                if not np.isfinite(a):
                    break
                if a < run_max - 15.0:
                    break
                step = ang[1, t + k - 1] if t + k - 1 < n else np.nan
                if np.isfinite(step) and step > 120.0:
                    break
                if a >= 90.0:
                    # The arm must keep going: a chord that snaps back within two frames is a glitch, not a sweep.
                    after = [ang[k + m, t] for m in (1, 2) if k + m <= kmax and np.isfinite(ang[k + m, t])]
                    if any(x < 75.0 for x in after):
                        break
                    frac = (k - 1) + (90.0 - prev) / max(a - prev, 1e-6)
                    # A real delivery swing is also fast just before and just after its fastest quarter turn; a
                    # left/right swap or a keypoint jump inside slow motion is not.
                    kk = int(math.ceil(frac))
                    pre = ang[kk, t - kk] if t - kk >= 0 else np.nan
                    post = ang[kk, t + kk] if t + kk < n and kk <= kmax else np.nan
                    if not (np.isfinite(pre) and np.isfinite(post)) or min(pre, post) < 22.5:
                        break
                    if best is None or frac < best:
                        best = float(frac)
                    break
                prev = a
                run_max = max(run_max, a)
                if best is not None and k >= best:
                    break
    return best


def infer_capture_fps(
    joints3d: np.ndarray,
    base_fps: float,
    duration_probe: Optional[Callable[[float], Optional[Tuple[float, bool]]]] = None,
) -> Dict[str, Any]:
    """Infer the capture rate from the bowler's motion (RealVideoAudit F1, Q17).

    Two cues, combined as log-likelihoods over candidate rates (the processed rate `base_fps` and the device rates
    25, 30, 50, 60, 120, 240, 480, 960 above it):
      1. Arm speed: the mean angular speed over the fastest 90 deg of either arm's swing (joints low-passed at
         14 Hz assuming the candidate rate), in degrees per processed frame times the candidate rate, against a
         log-normal prior centred on 1,750 deg/s (log-SD 0.25).
      2. Tempo: `duration_probe(fps)` returns `(bfc_to_br_s, clamped)` from event detection at that rate, or None
         when no delivery is found; scored against Felton 2019 (295 ms, log-SD 0.25, doubled when an event hit
         its search boundary). No delivery at a rate multiplies its likelihood by 0.15.
    Prior: 0.4 on the processed rate, the rest shared. Returns the proposal with its posterior probability.
    """
    base = float(base_fps)
    cands: List[float] = [base]
    for r in sorted(set(REAL_TIME_RATES + SLOW_MOTION_RATES)):
        if r > 1.1 * base and all(abs(r - c) > 0.1 * c for c in cands):
            cands.append(float(r))
    log_prior = {c: math.log(0.4 if c == base else 0.6 / max(len(cands) - 1, 1)) for c in cands}
    rows: List[Dict[str, Any]] = []
    base_dpf: Optional[float] = None
    for c in cands:
        ll = log_prior[c]
        frames_q = fastest_quarter_turn_frames(joints3d, smooth_fps=c)
        dpf = (90.0 / frames_q) if frames_q is not None and frames_q > 0 else None
        if c == base:
            base_dpf = dpf
        arm_dps = dpf * c if dpf is not None else None
        if arm_dps is not None:
            z = math.log(arm_dps / ARM_SWEEP_DPS_CENTRE) / ARM_SWEEP_LOG_SD
            ll += -0.5 * z * z
        dur_ms: Optional[float] = None
        if duration_probe is not None:
            res = duration_probe(c)
            if res is None:
                ll += math.log(0.15)
            else:
                dur_s, clamped = res
                dur_ms = round(1000.0 * dur_s, 1)
                sd = BFC_TO_BR_LOG_SD * (2.0 if clamped else 1.0)
                z = math.log(max(dur_s, 1e-3) / BFC_TO_BR_S_CENTRE) / sd
                ll += -0.5 * z * z
        rows.append({"fps": round(c, 3), "log_score": ll, "arm_dps": None if arm_dps is None else round(arm_dps, 0), "bfc_to_br_ms": dur_ms})
    deg_per_frame = base_dpf
    mx = max(r["log_score"] for r in rows)
    tot = sum(math.exp(r["log_score"] - mx) for r in rows)
    for r in rows:
        r["probability"] = round(math.exp(r.pop("log_score") - mx) / tot, 3)
    rows.sort(key=lambda r: -r["probability"])
    best = rows[0]
    slow_mass = sum(r["probability"] for r in rows if r["fps"] >= 1.5 * base)
    return {
        "proposed_fps": best["fps"],
        "confidence": best["probability"],
        "slow_motion_suspected": bool(slow_mass >= 0.5),
        "slow_motion_probability": round(slow_mass, 3),
        "base_fps": round(base, 3),
        "arm_deg_per_frame": None if deg_per_frame is None else round(deg_per_frame, 2),
        "candidates": rows,
        "method": "arm quarter-turn speed against 1,750 deg/s plus back-foot-landing-to-release time against Felton 2019",
    }


def detect_camera_motion(
    video_path: str | Path,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    bowler_boxes_xyxy: Optional[np.ndarray] = None,
    source_frame_indices: Optional[List[int]] = None,
    fps_hint: float = 30.0,
) -> Tuple[bool, float, Dict[str, float]]:
    """Detect camera pan, vertical tilt, AND focal zoom robustly via short-baseline 4-DOF similarity RANSAC.

    Fixes EXP-007 B14:
      - Uses short-baseline consecutive/near-consecutive frame pairs `(idx, idx + dt_step)` across up to 28
        anchor points (preventing Farneback/KLT aliasing on long 300-frame panning clips!)
      - Fits 4-DOF similarity transform `(tx, ty, scale, rot)` via RANSAC on masked textured background features
        (catching horizontal pan, vertical tilt, AND zoom while staying False on static cameras with moving TVs).

    Returns:
        (is_moving_camera, total_motion_fraction, motion_metrics_dict)
    """
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return False, 0.0, {"pan_x_frac": 0.0, "tilt_y_frac": 0.0, "zoom_frac": 0.0}
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w_orig = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h_orig = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    if source_frame_indices and len(source_frame_indices) >= 4:
        frame_list = [int(i) for i in source_frame_indices]
    else:
        sf = max(0, int(start_frame))
        ef = min(total, int(end_frame)) if end_frame is not None else total
        frame_list = list(range(sf, ef))

    n_seq = len(frame_list)
    if n_seq < 4:
        cap.release()
        return False, 0.0, {"pan_x_frac": 0.0, "tilt_y_frac": 0.0, "zoom_frac": 0.0}

    # Short baseline dt_step ensures pixel displacement between pair frames stays small (<15 px) even on 300+ frame pans
    dt_step = max(1, min(3, int(round(max(fps_hint, 20.0) / 30.0))))
    n_anchors = min(28, max(4, (n_seq - dt_step) // max(dt_step, 1)))
    anchor_pos = np.unique(np.linspace(0, max(0, n_seq - 1 - dt_step), n_anchors, dtype=int))

    # Map needed absolute source frames for a single sequential read (avoiding GOP seek drift)
    needed_seq_pos = sorted(set(int(p) for p in anchor_pos) | set(int(p + dt_step) for p in anchor_pos))
    needed_abs = {frame_list[p]: p for p in needed_seq_pos}
    target_w = 360
    scale_x = target_w / max(w_orig, 1)
    target_h = max(24, int(round(h_orig * scale_x)))
    scale_y = target_h / max(h_orig, 1)

    seq_grays: Dict[int, np.ndarray] = {}
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_list[needed_seq_pos[0]])
    for abs_f in range(frame_list[needed_seq_pos[0]], frame_list[needed_seq_pos[-1]] + 1):
        ok, frame = cap.read()
        if not ok or frame is None:
            break
        seq_p = needed_abs.get(abs_f)
        if seq_p is not None:
            g = cv2.cvtColor(cv2.resize(frame, (target_w, target_h), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
            seq_grays[seq_p] = g
    cap.release()

    if len(seq_grays) < 4:
        return False, 0.0, {"pan_x_frac": 0.0, "tilt_y_frac": 0.0, "zoom_frac": 0.0}

    # Build static letterbox + bright-watermark exclusion mask across sampled frames
    stack = np.stack([seq_grays[p] for p in sorted(seq_grays)], axis=0).astype(np.float32)
    med_img = np.median(stack, axis=0)
    std_img = np.std(stack, axis=0)
    non_letterbox = med_img > 18.0
    bright_static_overlay = (med_img > 230.0) & (std_img < 1.2)
    scene_med_std = float(np.median(std_img[non_letterbox])) if np.any(non_letterbox) else 0.0
    if scene_med_std > 6.0:
        valid_bg = non_letterbox & (std_img > 1.5) & (~bright_static_overlay)
    else:
        valid_bg = non_letterbox & (~bright_static_overlay)

    tx_rates: List[float] = []
    ty_rates: List[float] = []
    log_s_rates: List[float] = []
    cx, cy = 0.5 * target_w, 0.5 * target_h

    for p in anchor_pos:
        p0, p1 = int(p), int(p + dt_step)
        if p0 not in seq_grays or p1 not in seq_grays:
            continue
        g0, g1 = seq_grays[p0], seq_grays[p1]
        mask = valid_bg.copy()
        if bowler_boxes_xyxy is not None and p0 < len(bowler_boxes_xyxy):
            bx0, by0, bx1, by1 = bowler_boxes_xyxy[p0]
            x0 = max(0, int(bx0 * scale_x) - 20)
            y0 = max(0, int(by0 * scale_y) - 20)
            x1 = min(target_w, int(bx1 * scale_x) + 20)
            y1 = min(target_h, int(by1 * scale_y) + 20)
            mask[y0:y1, x0:x1] = False

        mask_u8 = (mask.astype(np.uint8) * 255)
        pts0 = cv2.goodFeaturesToTrack(
            g0, maxCorners=260, qualityLevel=0.015, minDistance=8, mask=mask_u8, blockSize=5
        )
        tx_step, ty_step, log_s_step = 0.0, 0.0, 0.0
        solved_klt = False

        if pts0 is not None and len(pts0) >= 12:
            pts1, st, _ = cv2.calcOpticalFlowPyrLK(
                g0, g1, pts0, None, winSize=(21, 21), maxLevel=3,
                criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01),
            )
            # Forward-backward consistency filter rejects foreground/occlusion outliers
            pts0_back, st_b, _ = cv2.calcOpticalFlowPyrLK(
                g1, g0, pts1, None, winSize=(21, 21), maxLevel=3,
                criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01),
            )
            fb_err = np.linalg.norm((pts0 - pts0_back).reshape(-1, 2), axis=1)
            ok_m = (st.reshape(-1) == 1) & (st_b.reshape(-1) == 1) & (fb_err < 1.2)
            p_src = pts0.reshape(-1, 2)[ok_m]
            p_dst = pts1.reshape(-1, 2)[ok_m]
            if len(p_src) >= 8:
                M, inliers = cv2.estimateAffinePartial2D(
                    p_src, p_dst, method=cv2.RANSAC, ransacReprojThreshold=1.5, maxIters=1500
                )
                if M is not None and inliers is not None and int(inliers.sum()) >= 6:
                    # Evaluate pure translation at frame center (decoupled from scale around center!)
                    a, b, tx_raw = float(M[0, 0]), float(M[0, 1]), float(M[0, 2])
                    c, d, ty_raw = float(M[1, 0]), float(M[1, 1]), float(M[1, 2])
                    sc_step = float(np.clip(math.hypot(a, b), 0.75, 1.35))
                    dst_cx = a * cx + b * cy + tx_raw
                    dst_cy = c * cx + d * cy + ty_raw
                    tx_step = dst_cx - cx
                    ty_step = dst_cy - cy
                    log_s_step = math.log(sc_step)
                    solved_klt = True

        if not solved_klt:
            # Dense Farneback fallback on low-corner scenes
            flow = cv2.calcOpticalFlowFarneback(
                g0, g1, None, pyr_scale=0.5, levels=3, winsize=15, iterations=3, poly_n=5, poly_sigma=1.2, flags=0
            )
            g0_f = g0.astype(np.float32)
            tex = np.hypot(cv2.Sobel(g0_f, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(g0_f, cv2.CV_32F, 0, 1, ksize=3)) > 8.0
            m2 = mask & tex
            if int(m2.sum()) < 150:
                m2 = mask
            if int(m2.sum()) >= 50:
                tx_step = float(np.median(flow[..., 0][m2]))
                ty_step = float(np.median(flow[..., 1][m2]))
                log_s_step = 0.0

        # Normalize to per-unique-frame rate
        tx_rates.append(tx_step / dt_step)
        ty_rates.append(ty_step / dt_step)
        log_s_rates.append(log_s_step / dt_step)

    if not tx_rates:
        return False, 0.0, {"pan_x_frac": 0.0, "tilt_y_frac": 0.0, "zoom_frac": 0.0}

    # Integrate per-frame rates across the full clip span `(n_seq - 1)` frames
    span = float(max(n_seq - 1, 1))
    net_tx = float(np.mean(tx_rates)) * span
    net_ty = float(np.mean(ty_rates)) * span
    # Also track peak cumulative excursion (catches pan-then-pan-back!)
    seg_w = span / max(len(tx_rates), 1)
    cum_tx = np.cumsum(np.asarray(tx_rates) * seg_w)
    cum_ty = np.cumsum(np.asarray(ty_rates) * seg_w)
    cum_ls = np.cumsum(np.asarray(log_s_rates) * seg_w)

    exc_x = max(abs(net_tx), float(np.ptp(np.concatenate([[0.0], cum_tx]))))
    exc_y = max(abs(net_ty), float(np.ptp(np.concatenate([[0.0], cum_ty]))))
    pan_x_frac = exc_x / float(target_w)
    tilt_y_frac = exc_y / float(target_h)
    trans_frac = math.hypot(exc_x, exc_y) / float(max(target_w, target_h))

    net_zoom = abs(math.exp(float(np.mean(log_s_rates)) * span) - 1.0)
    exc_zoom = abs(math.exp(float(np.ptp(np.concatenate([[0.0], cum_ls])))) - 1.0)
    zoom_frac = max(net_zoom, exc_zoom)

    # Check coherent directional motion to reject tiny zero-mean jitter
    sign_x = 1.0 if net_tx >= 0.0 else -1.0
    sign_y = 1.0 if net_ty >= 0.0 else -1.0
    coh_x = sum(1 for r in tx_rates if (r * sign_x) >= 0.35)
    coh_y = sum(1 for r in ty_rates if (r * sign_y) >= 0.35)
    min_coh = max(3, int(0.40 * len(tx_rates)))

    is_moving = (
        trans_frac >= 0.065
        or pan_x_frac >= 0.075
        or tilt_y_frac >= 0.075
        or zoom_frac >= 0.06
        or (coh_x >= min_coh and pan_x_frac >= 0.045)
        or (coh_y >= min_coh and tilt_y_frac >= 0.045)
    )
    total_frac = round(max(trans_frac, pan_x_frac, tilt_y_frac, zoom_frac), 4)
    metrics = {
        "pan_x_frac": round(pan_x_frac, 4),
        "tilt_y_frac": round(tilt_y_frac, 4),
        "zoom_frac": round(zoom_frac, 4),
        "trans_frac": round(trans_frac, 4),
    }
    return bool(is_moving), total_frac, metrics


def detect_camera_panning(
    video_path: str | Path,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    bowler_boxes_xyxy: Optional[np.ndarray] = None,
    source_frame_indices: Optional[List[int]] = None,
    fps_hint: float = 30.0,
) -> Tuple[bool, float]:
    """Backward-compatible 2-tuple wrapper around `detect_camera_motion` (pan, tilt, and zoom)."""
    is_moving, total_frac, _ = detect_camera_motion(
        video_path=video_path,
        start_frame=start_frame,
        end_frame=end_frame,
        bowler_boxes_xyxy=bowler_boxes_xyxy,
        source_frame_indices=source_frame_indices,
        fps_hint=fps_hint,
    )
    return is_moving, total_frac
