"""Stage 2A: Metric 3D Multi-Person Pose & Uncertainty Extraction via Neural Localizer Fields (NLF).

Fixes EXP-007:
  - B3 / B16: Passes calibrated `intrinsic_matrix` `(B, 3, 3)` and `world_up_vector` `(3,)` directly into
              `model.detect_smpl_batched(...)` when pitch/two-wicket calibration is available!
  - B2: Decodes exact `source_frame_indices` sequentially (zero drift on pulldown-deduplicated clips).
  - B12: Inflates uncertainty proportionally to gap length on interpolated missing frames.
  - B20: Streams batches directly from `cv2.VideoCapture` instead of buffering 15 GB of raw RGB frames in RAM.
  - B23: Imports `JOINT_IDX` & `LR_JOINT_PAIRS` from `constants.py` (not `synthetic_ground_truth.py`).
  - B26: Computes and records SHA-256 checkpoint prefix on `TrackedBowler3D`.
  - Adds fast anchor-locked perturbation ensemble (`base`, `mirror`, `aug3`) for empirical repeatability intervals.

EXP-014 tracking layer (real-clip audit):
  - IoU + colour-histogram appearance tracker (ByteTrack/BoT-SORT style) with gap bridging and fragment stitching.
  - Bowler selection from image-space evidence normalised by body height (2D arm swing, overhead arm, delivery-window
    coverage, size); no metric 3D path/travel/wrist-step terms that reward depth noise on far, small people.
  - Gates with plain-language refusals: bowler lost in the delivery window, bowler under 120 px tall.
  - Filled frames are marked (`filled_frame_mask`, `long_gap_mask`), never silently trusted downstream.
  - A tapped anchor is a hard constraint; left/right label swaps are corrected; bowling arm from 2D arm turn speed.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

from .constants import JOINT_IDX, LR_JOINT_PAIRS
from .schemas import BowlingArm

_NLF_MODEL_CACHE: Dict[Tuple[str, str], object] = {}
_NLF_HASH_CACHE: Dict[str, str] = {}


@dataclass
class TrackedBowler3D:
    joints3d_cam_m: np.ndarray        # (T, 24, 3) meters in OpenCV camera frame
    joints2d_px: np.ndarray           # (T, 24, 2) pixels in source image
    joint_uncertainties_m: np.ndarray # (T, 24) NLF self-gating uncertainty (m-scaled, inflated on interp gaps)
    joint_in_frame: np.ndarray        # (T, 24) bool: True iff 2D joint lies inside image margins
    valid_mask: np.ndarray            # (T,) bool: True iff bowler detected on frame
    interp_gap_frames: np.ndarray     # (T,) int: distance in frames to nearest real detection (0 if valid)
    bowler_boxes_xyxy: np.ndarray     # (T, 4) [x1, y1, x2, y2] pixels
    detected_bowling_arm: BowlingArm
    track_score: float
    num_tracks_seen: int
    background_upright_vectors: List[np.ndarray] = field(default_factory=list)
    backend_name: str = "nlf_l_multi_torchscript"
    model_sha256: str = ""
    used_calibrated_intrinsics: bool = False
    bml_movi_87_cam_m: Optional[np.ndarray] = None        # (T, 87, 3) optional ISB marker set
    bml_movi_87_unc_m: Optional[np.ndarray] = None        # (T, 87) optional per-marker uncertainties
    all_tracks_snapshot: List[Dict[str, object]] = field(default_factory=list)  # For 1-click bowler anchor override
    # Tracking honesty layer (EXP-014). Filled frames are never silently trusted downstream.
    filled_frame_mask: Optional[np.ndarray] = None    # (T,) bool: pose NOT observed on this frame (interpolated or edge-held)
    long_gap_mask: Optional[np.ndarray] = None        # (T,) bool: filled frame inside a gap > MAX_BRIDGE_GAP_FRAMES
    tracking_gate: Dict[str, object] = field(default_factory=dict)  # status/code/message/user_hint/coverage/window/...
    frame_times_s: Optional[np.ndarray] = None        # (T,) playback time of each processed frame in the source file
    all_track_boxes_xyxy: Optional[np.ndarray] = None  # (K, T, 4) per-frame boxes of the snapshot tracks, NaN if absent


def _file_sha256_prefix(model_path: str, n_chars: int = 16) -> str:
    if model_path in _NLF_HASH_CACHE:
        return _NLF_HASH_CACHE[model_path]
    h = hashlib.sha256()
    with open(model_path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    prefix = h.hexdigest()[:n_chars]
    _NLF_HASH_CACHE[model_path] = prefix
    return prefix


def _load_nlf_cached(model_path: str, device: str):
    import torch
    import torchvision  # noqa: F401 - required to register torchvision::nms before torch.jit.load

    key = (str(model_path), device)
    if key not in _NLF_MODEL_CACHE:
        model = torch.jit.load(str(model_path), map_location=device)
        model.eval()
        _NLF_MODEL_CACHE[key] = model
    return _NLF_MODEL_CACHE[key]


# ---------------------------------------------------------------------------
# Multi-person tracking, fragment stitching and bowler selection (image space)
# ---------------------------------------------------------------------------

MAX_BRIDGE_GAP_FRAMES = 3       # gaps up to this many frames are bridged; longer gaps are marked, never silently trusted
TRACK_MAX_LOST_FRAMES = 8       # a lost track stays open this long for re-association (predicted box)
STITCH_MAX_GAP_FRAMES = 30      # fragments separated by up to this many frames may be stitched
STITCH_MAX_OVERLAP_FRAMES = 3   # stitched fragments may share this many frames when their boxes agree
HIGH_CONF_DET = 0.5             # ByteTrack split: high-confidence detections may open tracks and use appearance
MIN_BOWLER_HEIGHT_PX = 120.0
MIN_DELIVERY_COVERAGE = 0.90
_ARM_LOW_ELEV = -0.15           # wrist this far (in box heights) below the shoulder counts as "arm down"
_SWAP_PRIOR = 0.02              # per-frame cost of relabelling left/right (NLF labels are trusted by default)
_SWAP_SWITCH_COST = 0.2         # extra cost of changing the relabel state between consecutive frames
_SIDE_RULE_MIN_TZ = 0.85        # anatomical side test only when the approach is clearly toward/away from the camera

LOST_BOWLER_HINT = "Tap the bowler to help us track them."
TOO_SMALL_MESSAGE = "The bowler is too small in the frame. Move the camera closer."
TOO_SMALL_HINT = "Move the camera closer so the bowler fills more of the frame."
ANCHOR_NOT_FOUND_MESSAGE = (
    "We could not find a person at the point you tapped. "
    "Tap the middle of the bowler's body on a frame where the bowler is visible."
)

_ARM_JOINTS = {"right": ("rsho", "relb", "rwri"), "left": ("lsho", "lelb", "lwri")}
_LR_PERM = np.arange(24)
for _l, _r in LR_JOINT_PAIRS:
    _LR_PERM[_l], _LR_PERM[_r] = _r, _l
_LR_IDX = [i for pair in LR_JOINT_PAIRS for i in pair]

Track = Dict[int, Dict[str, np.ndarray]]


class BowlerAnchorNotFoundError(RuntimeError):
    """The tapped point is not on any tracked person at the tapped frame."""


def _bbox_from_2d(j2d: np.ndarray) -> np.ndarray:
    finite = np.all(np.isfinite(j2d), axis=1)
    if not np.any(finite):
        return np.array([0.0, 0.0, 0.0, 0.0], dtype=np.float64)
    pts = j2d[finite]
    return np.array([pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max()], dtype=np.float64)


def _det_box(det: Dict[str, np.ndarray]) -> np.ndarray:
    """Detector box (xyxy) when NLF returned one, else the 2D-joint bounding box."""
    box = det.get("box")
    if box is not None:
        b = np.asarray(box, dtype=np.float64)[:4]
        if np.all(np.isfinite(b)) and b[2] > b[0] and b[3] > b[1]:
            return b
    return _bbox_from_2d(det["joints2d"])


def _person_height_px(det: Dict[str, np.ndarray]) -> float:
    """Body height in pixels: the larger of the detector box and the 2D skeleton extent."""
    b = _det_box(det)
    j = _bbox_from_2d(det["joints2d"])
    return max(float(b[3] - b[1]), float(j[3] - j[1]), 1.0)


def _box_center(b: np.ndarray) -> np.ndarray:
    return np.array([0.5 * (b[0] + b[2]), 0.5 * (b[1] + b[3])], dtype=np.float64)


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    if inter <= 0.0:
        return 0.0
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return float(inter / union) if union > 0.0 else 0.0


def _appearance_embedding(rgb: np.ndarray, box_xyxy: np.ndarray) -> Optional[np.ndarray]:
    """Cheap appearance descriptor: HSV colour histogram of the torso band (8x4x4 bins), Hellinger-mapped.

    The returned vector has unit L2 norm, so the dot product of two embeddings is their Bhattacharyya coefficient.
    """
    h_img, w_img = rgb.shape[:2]
    x0, y0, x1, y1 = [float(v) for v in box_xyxy[:4]]
    bw, bh = x1 - x0, y1 - y0
    if bw < 6.0 or bh < 12.0:
        return None
    cx0, cx1 = int(max(0.0, x0 + 0.2 * bw)), int(min(float(w_img), x1 - 0.2 * bw))
    cy0, cy1 = int(max(0.0, y0 + 0.15 * bh)), int(min(float(h_img), y0 + 0.65 * bh))
    if cx1 - cx0 < 3 or cy1 - cy0 < 3:
        return None
    hsv = cv2.cvtColor(np.ascontiguousarray(rgb[cy0:cy1, cx0:cx1]), cv2.COLOR_RGB2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256]).ravel().astype(np.float64)
    total = float(hist.sum())
    if total <= 0.0:
        return None
    return np.sqrt(hist / total).astype(np.float32)


def _appearance_distance(a: Optional[np.ndarray], b: Optional[np.ndarray]) -> Optional[float]:
    """1 - Bhattacharyya coefficient in [0, 1]; None when either side has no embedding."""
    if a is None or b is None:
        return None
    return float(np.clip(1.0 - float(np.dot(a, b)), 0.0, 1.0))


def _mean_embedding(dets: List[Dict[str, np.ndarray]]) -> Optional[np.ndarray]:
    apps = [d["app"] for d in dets if d.get("app") is not None]
    if not apps:
        return None
    m = np.mean(np.stack(apps, axis=0), axis=0)
    nrm = float(np.linalg.norm(m))
    return (m / nrm).astype(np.float32) if nrm > 0.0 else None


def _match_cost(
    pred: np.ndarray,
    box: np.ndarray,
    app_track: Optional[np.ndarray],
    app_det: Optional[np.ndarray],
    gap: int,
    min_iou: Optional[float],
) -> Optional[float]:
    """Association cost (IoU + centre distance + appearance), or None when the pair is gated out."""
    hp = max(float(pred[3] - pred[1]), 1.0)
    hd = max(float(box[3] - box[1]), 1.0)
    ratio = hd / hp
    if ratio < 0.6 or ratio > 1.67:
        return None
    iou = _iou(pred, box)
    if min_iou is not None and iou < min_iou:
        return None
    cd = float(np.linalg.norm(_box_center(pred) - _box_center(box))) / max(hp, hd)
    if iou < 0.1 and cd > 0.35 + 0.1 * (gap - 1):
        return None
    app = _appearance_distance(app_track, app_det)
    if app is not None and app > 0.5:
        return None
    return 0.5 * (1.0 - iou) + 0.3 * min(cd, 1.0) + 0.2 * (app if app is not None else 0.3)


def _associate_tracks(
    per_frame_dets: List[List[Dict[str, np.ndarray]]],
    img_diag: float = 0.0,
    max_gap: int = TRACK_MAX_LOST_FRAMES,
    stitch: bool = True,
) -> List[Track]:
    """IoU + appearance multi-person tracker (ByteTrack/BoT-SORT style) with gap bridging and fragment stitching.

    Stage 1 matches high-confidence detections to open tracks (constant-velocity predicted box, IoU, centre distance,
    colour-histogram appearance) with the Hungarian algorithm. Stage 2 matches the remaining low-confidence detections
    by IoU only. A track survives `max_gap` frames without a detection and is re-associated against its predicted box.
    `img_diag` is accepted for backwards compatibility; all gates are relative to box size.
    """
    from scipy.optimize import linear_sum_assignment

    del img_diag
    tracks: List[Track] = []
    states: List[Dict[str, object]] = []

    def _open(f_idx: int, det: Dict[str, np.ndarray], box: np.ndarray) -> None:
        tracks.append({f_idx: det})
        states.append({"last_f": f_idx, "box": box, "vel": np.zeros(4), "app": det.get("app")})

    for f_idx, dets in enumerate(per_frame_dets):
        if not dets:
            continue
        boxes = [_det_box(d) for d in dets]
        confs = [float(d.get("conf", 1.0)) for d in dets]
        apps = [d.get("app") for d in dets]
        active = [t for t, s in enumerate(states) if 0 < f_idx - int(s["last_f"]) <= max_gap]
        high = [i for i, c in enumerate(confs) if c >= HIGH_CONF_DET]
        low = [i for i, c in enumerate(confs) if c < HIGH_CONF_DET]
        matched_t: set = set()
        matched_d: set = set()
        for stage_dets, use_app, min_iou in ((high, True, None), (low, False, 0.3)):
            cand_t = [t for t in active if t not in matched_t]
            if not stage_dets or not cand_t:
                continue
            cost = np.full((len(cand_t), len(stage_dets)), 1e6)
            for a, t in enumerate(cand_t):
                s = states[t]
                gap = f_idx - int(s["last_f"])
                pred = np.asarray(s["box"]) + np.asarray(s["vel"]) * min(gap, 3)
                for b, i in enumerate(stage_dets):
                    c = _match_cost(pred, boxes[i], s["app"] if use_app else None, apps[i], gap, min_iou)
                    if c is not None:
                        cost[a, b] = c
            rows, cols = linear_sum_assignment(cost)
            for a, b in zip(rows, cols):
                if cost[a, b] >= 1e5:
                    continue
                t, i = cand_t[a], stage_dets[b]
                s = states[t]
                gap = f_idx - int(s["last_f"])
                step = (boxes[i] - np.asarray(s["box"])) / float(gap)
                s["vel"] = step if len(tracks[t]) == 1 else 0.6 * np.asarray(s["vel"]) + 0.4 * step
                s["box"] = boxes[i]
                s["last_f"] = f_idx
                if apps[i] is not None:
                    prev = s["app"]
                    mixed = apps[i] if prev is None else 0.8 * np.asarray(prev) + 0.2 * apps[i]
                    s["app"] = (mixed / max(float(np.linalg.norm(mixed)), 1e-9)).astype(np.float32)
                tracks[t][f_idx] = dets[i]
                matched_t.add(t)
                matched_d.add(i)
        for i in range(len(dets)):
            if i not in matched_d:
                _open(f_idx, dets[i], boxes[i])

    return _stitch_fragments(tracks) if stitch else tracks


def _stitch_fragments(
    tracks: List[Track],
    max_gap: int = STITCH_MAX_GAP_FRAMES,
    max_overlap: int = STITCH_MAX_OVERLAP_FRAMES,
) -> List[Track]:
    """Join track fragments of the same person that do not overlap in time and agree in image space and appearance."""
    tracks = [dict(t) for t in tracks if t]

    def _summary(trk: Track) -> Dict[str, object]:
        f_ids = sorted(trk)
        tail = f_ids[-5:]
        head = f_ids[:5]
        if len(tail) >= 2:
            vel = (_det_box(trk[tail[-1]]) - _det_box(trk[tail[0]])) / float(tail[-1] - tail[0])
        else:
            vel = np.zeros(4)
        return {
            "start": f_ids[0],
            "end": f_ids[-1],
            "frames": set(f_ids),
            "end_box": _det_box(trk[f_ids[-1]]),
            "start_box": _det_box(trk[f_ids[0]]),
            "vel": vel,
            "app_end": _mean_embedding([trk[f] for f in f_ids[-8:]]),
            "app_start": _mean_embedding([trk[f] for f in head + f_ids[5:8]]),
        }

    while True:
        summ = [_summary(t) for t in tracks]
        best: Optional[Tuple[float, int, int]] = None
        for a, sa in enumerate(summ):
            for b, sb in enumerate(summ):
                if a == b or sb["start"] <= sa["start"] or sb["end"] <= sa["end"]:
                    continue
                gap = int(sb["start"]) - int(sa["end"])
                if gap > max_gap:
                    continue
                overlap = sa["frames"] & sb["frames"]
                if len(overlap) > max_overlap:
                    continue
                if overlap and min(_iou(_det_box(tracks[a][f]), _det_box(tracks[b][f])) for f in overlap) < 0.3:
                    continue
                pred = np.asarray(sa["end_box"]) + np.asarray(sa["vel"]) * min(max(gap, 0), 10)
                start_box = np.asarray(sb["start_box"])
                hp = max(float(pred[3] - pred[1]), 1.0)
                hb = max(float(start_box[3] - start_box[1]), 1.0)
                if not 0.67 <= hb / hp <= 1.5:
                    continue
                cd = float(np.linalg.norm(_box_center(pred) - _box_center(start_box))) / (0.5 * (hp + hb))
                allowed = min(0.6 + 0.04 * max(gap, 0), 1.8)
                if cd > allowed:
                    continue
                app = _appearance_distance(sa["app_end"], sb["app_start"])
                if app is not None and app > 0.35:
                    continue
                cost = cd / allowed + (app if app is not None else 0.25) + max(gap, 0) / float(max_gap)
                if best is None or cost < best[0]:
                    best = (cost, a, b)
        if best is None:
            return tracks
        _, a, b = best
        merged = dict(tracks[a])
        for f, det in tracks[b].items():
            merged.setdefault(f, det)
        tracks = [t for k, t in enumerate(tracks) if k not in (a, b)] + [merged]


def _smooth3(x: np.ndarray) -> np.ndarray:
    if len(x) < 3:
        return x.copy()
    y = x.copy()
    y[1:-1] = np.median(np.stack([x[:-2], x[1:-1], x[2:]], axis=0), axis=0)
    return y


def _arm_sweep_2d(f_ids: List[int], j2: np.ndarray, h_ref: float, arm: str) -> Dict[str, object]:
    """Image-space bowling-arm evidence, normalised by body height.

    overhead: wrist height above the shoulder at the top of the swing (box heights).
    sweep_deg: net rotation of the shoulder-to-wrist vector from the last "arm down" frame before the peak to the
    first "arm down" frame after it (a full delivery swing rotates 180-360 deg in one direction; jitter cancels).
    """
    sho_i, _, wri_i = (JOINT_IDX[k] for k in _ARM_JOINTS[arm])
    vec = j2[:, wri_i] - j2[:, sho_i]
    elev = _smooth3(-vec[:, 1] / h_ref)
    k_top = min(2, len(elev))
    overhead = float(np.mean(np.sort(elev)[-k_top:]))
    ip = int(np.argmax(elev))
    ang = np.arctan2(-vec[:, 1], vec[:, 0])
    reach = np.linalg.norm(vec, axis=1) / h_ref

    def _walk(step: int) -> Tuple[float, int, bool]:
        i, total = ip, 0.0
        while True:
            j = i + step
            if j < 0 or j >= len(f_ids) or abs(f_ids[j] - f_ids[i]) > 2:
                return total, f_ids[i], False
            if reach[i] >= 0.1 and reach[j] >= 0.1:
                total += float((ang[j] - ang[i] + np.pi) % (2.0 * np.pi) - np.pi)
            i = j
            if elev[i] <= _ARM_LOW_ELEV:
                return total, f_ids[i], True

    back_rot, f_rise, rise_seen = _walk(-1)
    fwd_rot, f_fall, fall_seen = _walk(+1)
    return {
        "arm": arm,
        "overhead": overhead,
        "sweep_deg": float(np.degrees(abs(fwd_rot - back_rot))),
        "peak_frame": int(f_ids[ip]),
        "rise_frame": int(f_rise),
        "fall_frame": int(f_fall),
        "rise_seen": bool(rise_seen),
        "fall_seen": bool(fall_seen),
    }


def _delivery_window(sweep: Dict[str, object], n_frames: int) -> Optional[Tuple[int, int]]:
    """Approximate back-foot-contact to follow-through window from the 2D arm swing (processed-frame indices).

    The arm rises from "down" to vertical over roughly BFC..BR and comes down shortly after release. When one side of
    the swing is not observed (the track starts or stops mid-swing) it is mirrored from the other side, so a fragment
    that only covers half of the delivery cannot claim full coverage.
    """
    peak = int(sweep["peak_frame"])
    up = peak - int(sweep["rise_frame"]) if sweep["rise_seen"] else None
    down = int(sweep["fall_frame"]) - peak if sweep["fall_seen"] else None
    if up is None and down is None:
        return None
    if up is None:
        up = max(2 * int(down), 2)
    if down is None:
        down = max(int(up) // 2, 2)
    i0 = peak - 2 * int(up)
    i1 = peak + 3 * int(down)
    return max(0, i0), min(n_frames - 1, i1)


def _covered_frames(f_ids: List[int]) -> set:
    """Observed frames plus the frames of bridged gaps (<= MAX_BRIDGE_GAP_FRAMES) between them."""
    covered = set(f_ids)
    for a, b in zip(f_ids[:-1], f_ids[1:]):
        if 1 < b - a <= MAX_BRIDGE_GAP_FRAMES + 1:
            covered.update(range(a + 1, b))
    return covered


def _score_track(trk: Track, n_frames: int, img_w: int, img_h: int) -> Dict[str, object]:
    """Selection score from image-space evidence only (no metric 3D path/travel/wrist-step terms).

    Terms: overhead bowling arm and its net swing about the shoulder (both normalised by body height), coverage of
    the candidate delivery window, body size in the frame, and presence across the clip.
    """
    f_ids = sorted(trk)
    j2 = np.stack([trk[f]["joints2d"] for f in f_ids], axis=0)
    heights = np.array([_person_height_px(trk[f]) for f in f_ids])
    h_med = float(np.median(heights))
    sweeps = [_arm_sweep_2d(f_ids, j2, h_med, arm) for arm in ("right", "left")]
    sw = max(sweeps, key=lambda s: float(s["overhead"]) + float(s["sweep_deg"]) / 360.0)
    has_swing = float(sw["overhead"]) >= 0.05
    window = _delivery_window(sw, n_frames) if has_swing else None
    presence = len(f_ids) / max(n_frames, 1)
    if window is not None:
        cov_set = _covered_frames(f_ids)
        cov = sum(1 for f in range(window[0], window[1] + 1) if f in cov_set) / float(window[1] - window[0] + 1)
    else:
        cov = 0.5 * presence
    terms = {
        "overhead": 3.0 * float(np.clip(float(sw["overhead"]) / 0.30, -1.0, 1.25)),
        "sweep": 1.5 * float(np.clip(float(sw["sweep_deg"]) / 180.0, 0.0, 1.5)) if has_swing else 0.0,
        "coverage": 2.0 * cov,
        "size": 2.5 * min(h_med / max(img_h, 1), 0.6) / 0.6,
        "presence": 1.0 * presence,
    }
    return {
        "score": float(sum(terms.values())),
        "terms": {k: round(v, 3) for k, v in terms.items()},
        "raw": {
            "overhead_h": round(float(sw["overhead"]), 3),
            "sweep_deg": round(float(sw["sweep_deg"]), 1),
            "window_coverage": round(float(cov), 3),
            "median_height_px": round(h_med, 1),
            "presence": round(presence, 3),
        },
        "arm_2d": sw["arm"],
        "sweep": sw,
        "window": window,
        "median_height_px": h_med,
        "first_frame": f_ids[0],
        "last_frame": f_ids[-1],
        "n_frames": len(f_ids),
    }


def _tracks_at_anchor(
    tracks: List[Track],
    anchor_xy_px: Tuple[float, float],
    anchor_frame_idx: Optional[int],
    frame_tol: int = 2,
) -> Dict[int, float]:
    """Tracks whose body box contains the tapped point (at the tapped frame +-frame_tol, or any frame when the frame
    is unknown). Returns {track index: distance from the tap to the box centre, in box heights}."""
    ax, ay = anchor_xy_px
    hits: Dict[int, float] = {}
    for i, trk in enumerate(tracks):
        if anchor_frame_idx is None:
            frames = sorted(trk)
        else:
            near = [f for f in trk if abs(f - anchor_frame_idx) <= frame_tol]
            frames = sorted(near, key=lambda f: abs(f - anchor_frame_idx))
        for f in frames:
            b1 = _det_box(trk[f])
            b2 = _bbox_from_2d(trk[f]["joints2d"])
            box = np.array([min(b1[0], b2[0]), min(b1[1], b2[1]), max(b1[2], b2[2]), max(b1[3], b2[3])])
            h = max(float(box[3] - box[1]), 1.0)
            pad = 0.08 * h
            if box[0] - pad <= ax <= box[2] + pad and box[1] - pad <= ay <= box[3] + pad:
                d = float(np.linalg.norm(_box_center(box) - np.array([ax, ay]))) / h
                hits[i] = min(d, hits.get(i, np.inf))
                if anchor_frame_idx is not None:
                    break
    return hits


def _rank_bowler_tracks(
    tracks: List[Track],
    n_frames: int,
    img_w: int,
    img_h: int,
    anchor_xy_norm: Optional[Tuple[float, float]] = None,
    anchor_frame_idx: Optional[int] = None,
) -> List[Dict[str, object]]:
    """Score every candidate track, best first. With an anchor, only tracks under the tapped point are candidates."""
    if not tracks:
        raise RuntimeError("NLF detected zero human tracks in the video slice.")
    allowed: Optional[Dict[int, float]] = None
    if anchor_xy_norm is not None:
        allowed = _tracks_at_anchor(
            tracks, (anchor_xy_norm[0] * img_w, anchor_xy_norm[1] * img_h), anchor_frame_idx
        )
        if not allowed:
            raise BowlerAnchorNotFoundError(ANCHOR_NOT_FOUND_MESSAGE)
    min_len = max(4, int(0.10 * n_frames))
    idxs = list(allowed) if allowed is not None else [i for i, t in enumerate(tracks) if len(t) >= min_len]
    if not idxs:
        idxs = [i for i, t in enumerate(tracks) if len(t) >= 2] or list(range(len(tracks)))
    ranked = []
    for i in idxs:
        info = _score_track(tracks[i], n_frames, img_w, img_h)
        if allowed is not None:
            info["terms"]["anchor_distance"] = round(-2.0 * allowed[i], 3)
            info["score"] = float(info["score"]) - 2.0 * allowed[i]
        info["track_id"] = i
        ranked.append(info)
    ranked.sort(key=lambda r: -float(r["score"]))
    return ranked


def _select_bowler_track(
    tracks: List[Track],
    n_frames: int,
    img_w: int,
    img_h: int,
    anchor_xy_norm: Optional[Tuple[float, float]] = None,
    anchor_frame_idx: Optional[int] = None,
) -> Tuple[int, float]:
    """Select the active fast bowler (filtering umpires/batters/keepers/fielders) from image-space evidence."""
    best = _rank_bowler_tracks(tracks, n_frames, img_w, img_h, anchor_xy_norm, anchor_frame_idx)[0]
    return int(best["track_id"]), float(best["score"])


def _lock_to_anchor_path(
    per_frame_dets: List[List[Dict[str, np.ndarray]]],
    anchor_path_2d: np.ndarray,
    anchor_valid_mask: Optional[np.ndarray],
) -> Track:
    """Perturbation passes follow the base pass's bowler frame by frame (pelvis within 0.35 body heights)."""
    trk: Track = {}
    for f, dets in enumerate(per_frame_dets):
        if f >= len(anchor_path_2d) or not dets:
            continue
        if anchor_valid_mask is not None and not bool(anchor_valid_mask[f]):
            continue
        best: Optional[Tuple[float, Dict[str, np.ndarray]]] = None
        for d in dets:
            dist = float(np.linalg.norm(d["joints2d"][JOINT_IDX["pelv"]] - anchor_path_2d[f]))
            if dist <= 0.35 * _person_height_px(d) and (best is None or dist < best[0]):
                best = (dist, d)
        if best is not None:
            trk[f] = best[1]
    return trk


def _travel_direction_cam(trk: Track) -> Optional[np.ndarray]:
    """Image-space travel direction as a camera-frame (x, 0, z) unit vector, or None when the person barely moves.

    x comes from the horizontal pelvis displacement in body heights; z comes from the change of apparent body size
    (growing = approaching the camera), scaled by the median NLF depth, so no metric 3D path is trusted.
    """
    f_ids = sorted(trk)
    if len(f_ids) < 6:
        return None
    pel = np.array([trk[f]["joints2d"][JOINT_IDX["pelv"]] for f in f_ids])
    hs = np.array([_person_height_px(trk[f]) for f in f_ids])
    h_med = float(np.median(hs))
    k = min(3, len(f_ids) // 2)
    dx = (float(np.median(pel[-k:, 0])) - float(np.median(pel[:k, 0]))) / h_med
    dlogh = float(np.log(np.median(hs[-k:]) / np.median(hs[:k])))
    z_med = float(np.clip(np.median([trk[f]["joints3d"][JOINT_IDX["pelv"], 2] for f in f_ids]), 2.0, 60.0))
    dz = -dlogh * z_med / 1.8
    v = np.array([dx, 0.0, dz])
    nrm = float(np.linalg.norm(v))
    return v / nrm if nrm >= 0.5 else None


def _lateral_order_2d(j2: np.ndarray, h_ref: float) -> float:
    """Signed image-x order of the left side relative to the right (hips + shoulders), in body heights."""
    sep = (j2[JOINT_IDX["lhip"], 0] - j2[JOINT_IDX["rhip"], 0]) + (j2[JOINT_IDX["lsho"], 0] - j2[JOINT_IDX["rsho"], 0])
    return float(sep) / max(h_ref, 1.0)


def _fix_left_right_swaps(trk: Track, h_ref: float) -> Tuple[Track, int]:
    """Detect and undo left/right label swaps on one person's track (Viterbi over swap/no-swap per frame).

    Transition cost: displacement of the left/right joints between consecutive observed frames (2D in body heights,
    plus a light pelvis-relative 3D term), comparing "labels kept" against "labels swapped". Unary cost: a small
    prior that keeps NLF's labels, plus the anatomical side relative to the image-space travel direction: a person
    running toward the camera shows the left side on the image right, one running away shows it on the image left.
    Only image-space evidence is used for the side test, because monocular 3D often flips front and back without
    swapping labels. Gaps longer than MAX_BRIDGE_GAP_FRAMES carry no temporal evidence.
    """
    f_ids = sorted(trk)
    n = len(f_ids)
    if n < 3:
        return trk, 0
    j2 = np.stack([trk[f]["joints2d"] for f in f_ids], axis=0)
    j3 = np.stack([trk[f]["joints3d"] for f in f_ids], axis=0)
    j3r = j3 - j3[:, JOINT_IDX["pelv"] : JOINT_IDX["pelv"] + 1]
    lr = _LR_IDX
    h_ref = max(float(h_ref), 1.0)

    def _cost(i: int, j: int, swap: bool) -> float:
        p2 = j2[j][_LR_PERM] if swap else j2[j]
        p3 = j3r[j][_LR_PERM] if swap else j3r[j]
        d2 = float(np.mean(np.linalg.norm(p2[lr] - j2[i][lr], axis=1))) / h_ref
        d3 = float(np.mean(np.linalg.norm(p3[lr] - j3r[i][lr], axis=1))) / 0.5
        return d2 + 0.25 * d3

    unary = np.zeros((n, 2))
    unary[:, 1] = _SWAP_PRIOR
    travel = _travel_direction_cam(trk)
    if travel is not None and abs(float(travel[2])) >= _SIDE_RULE_MIN_TZ:
        expected = 1.0 if travel[2] < 0.0 else -1.0  # toward the camera: left side on the image right
        w = abs(float(travel[2]))
        for i in range(n):
            sep = expected * _lateral_order_2d(j2[i], h_ref)
            unary[i, 0] += w * max(0.0, -sep - 0.06)
            unary[i, 1] += w * max(0.0, sep - 0.06)

    acc = unary[0].copy()
    back = np.zeros((n, 2), dtype=np.int64)
    for k in range(1, n):
        if f_ids[k] - f_ids[k - 1] > MAX_BRIDGE_GAP_FRAMES + 1:
            same = diff = 0.0
        else:
            same, diff = _cost(k - 1, k, False), _cost(k - 1, k, True)
        new = np.zeros(2)
        for b in (0, 1):
            # A relabel between two frames must be paid for by clear temporal evidence (diff well below same).
            cands = [acc[a] + (same if a == b else diff + _SWAP_SWITCH_COST) for a in (0, 1)]
            back[k, b] = int(np.argmin(cands))
            new[b] = min(cands) + unary[k, b]
        acc = new
    states = np.zeros(n, dtype=np.int64)
    states[-1] = int(np.argmin(acc))
    for k in range(n - 1, 0, -1):
        states[k - 1] = back[k, states[k]]

    if not np.any(states):
        return trk, 0
    fixed: Track = dict(trk)
    for k in np.where(states == 1)[0]:
        det = dict(trk[f_ids[k]])
        det["joints2d"] = det["joints2d"][_LR_PERM]
        det["joints3d"] = det["joints3d"][_LR_PERM]
        det["unc"] = det["unc"][_LR_PERM]
        fixed[f_ids[k]] = det
    return fixed, int(np.sum(states))


def _angle3_deg(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> float:
    v1 = a - b
    v2 = c - b
    n1 = float(np.linalg.norm(v1))
    n2 = float(np.linalg.norm(v2))
    if n1 < 1e-6 or n2 < 1e-6:
        return 0.0
    cos_a = float(np.clip(np.dot(v1, v2) / (n1 * n2), -1.0, 1.0))
    return float(np.degrees(np.arccos(cos_a)))


def _extract_standing_background_gravity(
    tracks: List[Dict[int, Dict[str, np.ndarray]]],
    bowler_tid: int,
    img_w: int,
    img_h: int,
) -> List[np.ndarray]:
    """Extract upright torso vectors ONLY from verified standing-straight non-bowler people."""
    upright_vecs: List[np.ndarray] = []
    for tid, trk in enumerate(tracks):
        if tid == bowler_tid or len(trk) < 3:
            continue
        f_ids = sorted(trk.keys())
        pelv_seq = np.stack([trk[f]["joints3d"][JOINT_IDX["pelv"]] for f in f_ids], axis=0)
        if float(np.linalg.norm(pelv_seq[-1] - pelv_seq[0])) > 1.2:
            continue
        for f in f_ids:
            j3 = trk[f]["joints3d"]
            j2 = trk[f]["joints2d"]
            unc = trk[f]["unc"]
            req_i = [
                JOINT_IDX["pelv"], JOINT_IDX["neck"],
                JOINT_IDX["lhip"], JOINT_IDX["lkne"], JOINT_IDX["lank"],
                JOINT_IDX["rhip"], JOINT_IDX["rkne"], JOINT_IDX["rank"],
            ]
            pts2 = j2[req_i]
            if np.any(pts2[:, 0] < 10) or np.any(pts2[:, 0] > img_w - 10):
                continue
            if np.any(pts2[:, 1] < 10) or np.any(pts2[:, 1] > img_h - 10):
                continue
            if float(np.max(unc[req_i])) > 0.11:
                continue

            l_knee = _angle3_deg(j3[JOINT_IDX["lhip"]], j3[JOINT_IDX["lkne"]], j3[JOINT_IDX["lank"]])
            r_knee = _angle3_deg(j3[JOINT_IDX["rhip"]], j3[JOINT_IDX["rkne"]], j3[JOINT_IDX["rank"]])
            torso = j3[JOINT_IDX["neck"]] - j3[JOINT_IDX["pelv"]]
            l_thigh = j3[JOINT_IDX["lkne"]] - j3[JOINT_IDX["lhip"]]
            r_thigh = j3[JOINT_IDX["rkne"]] - j3[JOINT_IDX["rhip"]]
            l_hip_trunk = _angle3_deg(j3[JOINT_IDX["neck"]], j3[JOINT_IDX["pelv"]], j3[JOINT_IDX["pelv"]] + l_thigh)
            r_hip_trunk = _angle3_deg(j3[JOINT_IDX["neck"]], j3[JOINT_IDX["pelv"]], j3[JOINT_IDX["pelv"]] + r_thigh)

            if l_knee > 155.0 and r_knee > 155.0 and l_hip_trunk > 155.0 and r_hip_trunk > 155.0:
                mid_ank = 0.5 * (j3[JOINT_IDX["lank"]] + j3[JOINT_IDX["rank"]])
                vec = j3[JOINT_IDX["neck"]] - mid_ank
                nrm = float(np.linalg.norm(vec))
                if nrm > 1.0:
                    upright_vecs.append(vec / nrm)
    return upright_vecs


def _infer_bowling_arm(trk: Track, h_ref: float) -> BowlingArm:
    """Bowling arm = the arm whose shoulder-to-wrist vector turns fastest in the image.

    The delivery swing turns the bowling arm through a full circle in a few frames, about twice as fast as the front
    arm's pull, in every camera view. Uses the mean of the three largest per-frame turns of the 2D arm vector over
    consecutive observed frames, only where the arm is extended (reach >= 0.12 body heights), so a front arm reaching
    high or a gap in the track does not decide it.
    """
    f_ids = sorted(trk)
    j2 = np.stack([trk[f]["joints2d"] for f in f_ids], axis=0)
    consecutive = np.diff(np.asarray(f_ids)) == 1
    h_ref = max(float(h_ref), 1.0)

    def _turn_speed(arm: str) -> float:
        sho_i, _, wri_i = (JOINT_IDX[k] for k in _ARM_JOINTS[arm])
        vec = j2[:, wri_i] - j2[:, sho_i]
        ang = np.arctan2(-vec[:, 1], vec[:, 0])
        reach = np.linalg.norm(vec, axis=1) / h_ref
        turn = np.abs((ang[1:] - ang[:-1] + np.pi) % (2.0 * np.pi) - np.pi)
        ok = consecutive & (reach[1:] >= 0.12) & (reach[:-1] >= 0.12)
        steps = np.sort(turn[ok])
        return float(np.mean(steps[-3:])) if len(steps) else 0.0

    return BowlingArm.RIGHT if _turn_speed("right") >= _turn_speed("left") else BowlingArm.LEFT


def _interpolate_missing_frames(arr: np.ndarray, valid_mask: np.ndarray) -> np.ndarray:
    """Linearly interpolate missing frames along axis 0, holding boundary values."""
    out = arr.copy()
    n = arr.shape[0]
    valid_idx = np.where(valid_mask)[0]
    if len(valid_idx) == 0 or len(valid_idx) == n:
        return out
    flat = out.reshape(n, -1)
    x_all = np.arange(n, dtype=np.float64)
    for col in range(flat.shape[1]):
        flat[:, col] = np.interp(x_all, valid_idx.astype(np.float64), flat[valid_idx, col])
    return flat.reshape(arr.shape)


def _compute_interp_gap_frames(valid_mask: np.ndarray) -> np.ndarray:
    """Compute distance in frames to the nearest real detection for every frame (0 when valid)."""
    n = len(valid_mask)
    valid_idx = np.where(valid_mask)[0]
    if len(valid_idx) == 0:
        return np.full(n, n, dtype=np.int32)
    if len(valid_idx) == n:
        return np.zeros(n, dtype=np.int32)
    gaps = np.zeros(n, dtype=np.int32)
    for t in range(n):
        if not valid_mask[t]:
            gaps[t] = int(np.min(np.abs(valid_idx - t)))
    return gaps


def mirror_tracked_bowler(tracked: TrackedBowler3D, img_w: int) -> TrackedBowler3D:
    """Undo horizontal image flip: negate camera X, mirror pixel x, swap anatomical left/right joints."""
    j3 = tracked.joints3d_cam_m.copy()
    j2 = tracked.joints2d_px.copy()
    unc = tracked.joint_uncertainties_m.copy()
    in_f = tracked.joint_in_frame.copy()
    boxes = tracked.bowler_boxes_xyxy.copy()

    j3[..., 0] *= -1.0
    j2[..., 0] = (img_w - 1.0) - j2[..., 0]
    x0_new = (img_w - 1.0) - boxes[:, 2]
    x1_new = (img_w - 1.0) - boxes[:, 0]
    boxes[:, 0], boxes[:, 2] = x0_new, x1_new

    for l_i, r_i in LR_JOINT_PAIRS:
        j3[:, [l_i, r_i]] = j3[:, [r_i, l_i]]
        j2[:, [l_i, r_i]] = j2[:, [r_i, l_i]]
        unc[:, [l_i, r_i]] = unc[:, [r_i, l_i]]
        in_f[:, [l_i, r_i]] = in_f[:, [r_i, l_i]]

    bg = [v * np.array([-1.0, 1.0, 1.0]) for v in tracked.background_upright_vectors]
    arm = BowlingArm.LEFT if tracked.detected_bowling_arm == BowlingArm.RIGHT else BowlingArm.RIGHT

    all_boxes = None
    if tracked.all_track_boxes_xyxy is not None:
        all_boxes = tracked.all_track_boxes_xyxy.copy()
        x0_all = (img_w - 1.0) - all_boxes[..., 2]
        x1_all = (img_w - 1.0) - all_boxes[..., 0]
        all_boxes[..., 0], all_boxes[..., 2] = x0_all, x1_all

    return TrackedBowler3D(
        joints3d_cam_m=j3,
        joints2d_px=j2,
        joint_uncertainties_m=unc,
        joint_in_frame=in_f,
        valid_mask=tracked.valid_mask.copy(),
        interp_gap_frames=tracked.interp_gap_frames.copy(),
        bowler_boxes_xyxy=boxes,
        detected_bowling_arm=arm,
        track_score=tracked.track_score,
        num_tracks_seen=tracked.num_tracks_seen,
        background_upright_vectors=bg,
        backend_name=tracked.backend_name,
        model_sha256=tracked.model_sha256,
        used_calibrated_intrinsics=tracked.used_calibrated_intrinsics,
        all_tracks_snapshot=list(tracked.all_tracks_snapshot),
        filled_frame_mask=None if tracked.filled_frame_mask is None else tracked.filled_frame_mask.copy(),
        long_gap_mask=None if tracked.long_gap_mask is None else tracked.long_gap_mask.copy(),
        tracking_gate=dict(tracked.tracking_gate),
        frame_times_s=None if tracked.frame_times_s is None else tracked.frame_times_s.copy(),
        all_track_boxes_xyxy=all_boxes,
    )


def _long_gap_mask(valid_mask: np.ndarray) -> np.ndarray:
    """True on unobserved frames that belong to a run of more than MAX_BRIDGE_GAP_FRAMES missing frames."""
    valid = np.asarray(valid_mask, dtype=bool)
    n = len(valid)
    out = np.zeros(n, dtype=bool)
    i = 0
    while i < n:
        if valid[i]:
            i += 1
            continue
        j = i
        while j < n and not valid[j]:
            j += 1
        if j - i > MAX_BRIDGE_GAP_FRAMES:
            out[i:j] = True
        i = j
    return out


def coverage_gate_from_masks(
    valid_mask: np.ndarray,
    long_gap_mask: np.ndarray,
    start_idx: int,
    end_idx: int,
    frame_times_s: Optional[np.ndarray] = None,
) -> Dict[str, object]:
    """Coverage of the delivery window [start_idx, end_idx] (processed-frame indices) by the bowler track.

    Frames inside long gaps count as lost; bridged short gaps count as covered. Refuses below MIN_DELIVERY_COVERAGE
    with "We lost the bowler at X s. Tap the bowler to help us track them."
    """
    n = len(valid_mask)
    i0 = int(np.clip(int(start_idx), 0, max(n - 1, 0)))
    i1 = int(np.clip(int(end_idx), i0, max(n - 1, 0)))
    lost = np.asarray(long_gap_mask, dtype=bool)[i0 : i1 + 1]
    coverage = float(1.0 - np.mean(lost)) if len(lost) else 0.0
    gate: Dict[str, object] = {
        "status": "ok",
        "code": None,
        "message": "",
        "user_hint": "",
        "coverage": round(coverage, 3),
        "window": [i0, i1],
        "lost_at_frame": None,
        "lost_at_s": None,
    }
    if coverage >= MIN_DELIVERY_COVERAGE:
        return gate
    # Report where the longest lost stretch inside the window begins.
    best_start, best_len, k = i0, 0, 0
    while k < len(lost):
        if not lost[k]:
            k += 1
            continue
        s = k
        while k < len(lost) and lost[k]:
            k += 1
        if k - s > best_len:
            best_start, best_len = i0 + s, k - s
    lost_s = None
    if frame_times_s is not None and best_start < len(frame_times_s) and np.isfinite(frame_times_s[best_start]):
        lost_s = round(float(frame_times_s[best_start]), 2)
    where = f"{lost_s:.1f} s" if lost_s is not None else f"frame {best_start}"
    gate.update(
        status="refused",
        code="lost_bowler",
        message=f"We lost the bowler at {where}. {LOST_BOWLER_HINT}",
        user_hint=LOST_BOWLER_HINT,
        lost_at_frame=int(best_start),
        lost_at_s=lost_s,
    )
    return gate


def tracking_coverage_gate(tracked: TrackedBowler3D, start_idx: int, end_idx: int) -> Dict[str, object]:
    """Coverage gate over a known delivery window (call with BFC and FT once events are detected)."""
    long_gap = tracked.long_gap_mask if tracked.long_gap_mask is not None else _long_gap_mask(tracked.valid_mask)
    gate = coverage_gate_from_masks(tracked.valid_mask, long_gap, start_idx, end_idx, tracked.frame_times_s)
    gate["median_height_px"] = tracked.tracking_gate.get("median_height_px")
    return gate


@dataclass
class NlfDetections:
    """Raw per-frame NLF people detections for one clip pass (input to the tracker)."""

    per_frame_dets: List[List[Dict[str, np.ndarray]]]  # keys: joints3d, joints2d, unc, box (xyxy), conf, app
    img_w: int
    img_h: int
    frame_times_s: np.ndarray  # (T,) playback time in the source file (NaN when the container fps is unknown)
    model_sha256: str


def detect_people_nlf(
    video_path: str | Path,
    model_path: str | Path,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    source_frame_indices: Optional[List[int]] = None,
    batch_size: int = 16,
    num_aug: int = 1,
    fov_deg: float = 55.0,
    intrinsic_matrix: Optional[np.ndarray] = None,
    world_up_vector: Optional[np.ndarray] = None,
    horizontal_flip: bool = False,
    device: str = "cuda",
) -> NlfDetections:
    """Stream video frames through NLF (`nlf_l_multi.torchscript`) and return every person on every frame, with
    detector boxes, confidences and a colour-histogram appearance embedding for the tracker."""
    import torch

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video: {video_path}")
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    img_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    img_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    container_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)

    if source_frame_indices and len(source_frame_indices) > 0:
        target_indices = [int(i) for i in source_frame_indices]
    else:
        sf = max(0, int(start_frame))
        ef = min(total_frames, int(end_frame)) if end_frame is not None else total_frames
        target_indices = list(range(sf, ef))

    if not target_indices:
        cap.release()
        raise RuntimeError(f"No frames requested from {video_path}.")

    model_str = str(model_path)
    model_sha = _file_sha256_prefix(model_str)
    model = _load_nlf_cached(model_str, device)

    # Prepare calibrated intrinsic_matrix & world_up_vector tensors (mirroring cleanly if horizontal_flip=True!)
    K_t_base = None
    if intrinsic_matrix is not None:
        K_use = np.asarray(intrinsic_matrix, dtype=np.float32).copy()
        if horizontal_flip:
            K_use[0, 2] = float(img_w - 1) - K_use[0, 2]
        K_t_base = torch.from_numpy(K_use).to(device=device, dtype=torch.float32)

    up_t = None
    if world_up_vector is not None:
        up_use = np.asarray(world_up_vector, dtype=np.float32).reshape(3).copy()
        if horizontal_flip:
            up_use[0] *= -1.0
        up_t = torch.from_numpy(up_use).to(device=device, dtype=torch.float32)

    per_frame_dets: List[List[Dict[str, np.ndarray]]] = []
    batch_buf: List[np.ndarray] = []

    def _flush_batch() -> None:
        if not batch_buf:
            return
        b_len = len(batch_buf)
        batch_np = np.stack(batch_buf, axis=0)
        batch_t = torch.from_numpy(batch_np).permute(0, 3, 1, 2).contiguous().to(device)
        kwargs: Dict[str, object] = {
            "default_fov_degrees": float(fov_deg),
            "num_aug": int(num_aug),
            "detector_threshold": 0.30,
            "max_detections": 12,
            "suppress_implausible_poses": True,
        }
        if K_t_base is not None:
            kwargs["intrinsic_matrix"] = K_t_base.unsqueeze(0).expand(b_len, 3, 3).contiguous()
        if up_t is not None:
            kwargs["world_up_vector"] = up_t
        out = model.detect_smpl_batched(batch_t, **kwargs)

        j3d_list = out["joints3d"]
        j2d_list = out["joints2d"]
        unc_list = out["joint_uncertainties"]
        box_list = out["boxes"] if "boxes" in out else None
        for i in range(len(j3d_list)):
            dets_i: List[Dict[str, np.ndarray]] = []
            n_det = int(j3d_list[i].shape[0])
            if n_det > 0:
                j3d_np = j3d_list[i].detach().cpu().numpy().astype(np.float64)
                j2d_np = j2d_list[i].detach().cpu().numpy().astype(np.float64)
                unc_np = unc_list[i].detach().cpu().numpy().astype(np.float64)
                box_np = box_list[i].detach().cpu().numpy().astype(np.float64) if box_list is not None else None
                torso_lens = np.linalg.norm(
                    j3d_np[:, JOINT_IDX["neck"]] - j3d_np[:, JOINT_IDX["pelv"]], axis=-1
                )
                if float(np.median(torso_lens)) > 2.0:
                    j3d_np = j3d_np / 1000.0
                if float(np.median(unc_np)) > 2.0:
                    unc_np = unc_np / 1000.0
                for p in range(n_det):
                    if box_np is not None and box_np.shape[-1] >= 4:
                        bx, by, bw, bh = box_np[p, :4]
                        box = np.array([bx, by, bx + bw, by + bh], dtype=np.float64)
                        conf = float(box_np[p, 4]) if box_np.shape[-1] >= 5 else 1.0
                    else:
                        box = _bbox_from_2d(j2d_np[p])
                        conf = 1.0
                    dets_i.append(
                        {
                            "joints3d": j3d_np[p],
                            "joints2d": j2d_np[p],
                            "unc": unc_np[p],
                            "box": box,
                            "conf": conf,
                            "app": _appearance_embedding(batch_buf[i], box),
                        }
                    )
            per_frame_dets.append(dets_i)
        batch_buf.clear()

    # Stream sequentially through VideoCapture (avoids 15 GB RAM spikes & GOP seek bugs, EXP-007 B20)
    target_set = set(target_indices)
    first_f, last_f = target_indices[0], target_indices[-1]
    cap.set(cv2.CAP_PROP_POS_FRAMES, first_f)
    with torch.inference_mode():
        for abs_f in range(first_f, last_f + 1):
            ok, frame_bgr = cap.read()
            if not ok or frame_bgr is None:
                break
            if abs_f not in target_set:
                continue
            rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
            if horizontal_flip:
                rgb = np.ascontiguousarray(rgb[:, ::-1])
            batch_buf.append(rgb)
            if len(batch_buf) >= batch_size:
                _flush_batch()
        _flush_batch()
    cap.release()

    n_frames = len(per_frame_dets)
    if n_frames == 0:
        raise RuntimeError(f"No frames extracted from {video_path} [{first_f}:{last_f}].")
    times = (
        np.asarray(target_indices[:n_frames], dtype=np.float64) / container_fps
        if container_fps > 0.0
        else np.full(n_frames, np.nan)
    )
    return NlfDetections(per_frame_dets, img_w, img_h, times, model_sha)


def build_tracked_bowler(
    per_frame_dets: List[List[Dict[str, np.ndarray]]],
    img_w: int,
    img_h: int,
    frame_times_s: Optional[np.ndarray] = None,
    horizontal_flip: bool = False,
    in_frame_margin_px: float = 12.0,
    bowling_arm_override: Optional[BowlingArm] = None,
    anchor_xy_norm: Optional[Tuple[float, float]] = None,
    anchor_frame_idx: Optional[int] = None,
    anchor_path_2d: Optional[np.ndarray] = None,
    anchor_valid_mask: Optional[np.ndarray] = None,
    backend_name: str = "nlf_l_multi_torchscript",
    model_sha256: str = "",
    used_calibrated_intrinsics: bool = False,
) -> TrackedBowler3D:
    """Track every person, choose the bowler, fix left/right swaps, fill and mark gaps, and apply the tracking gates.

    Pure function of the per-frame detections (no GPU). Detections from a horizontally flipped pass are tracked in
    flipped coordinates and mirrored back at the end.

    Raises BowlerAnchorNotFoundError when an anchor is given and no tracked person contains it.
    """
    n_frames = len(per_frame_dets)
    if n_frames == 0:
        raise RuntimeError("No frames to track.")

    anchor_path_use = anchor_path_2d
    if horizontal_flip and anchor_path_use is not None:
        anchor_path_use = np.asarray(anchor_path_use, dtype=np.float64).copy()
        anchor_path_use[:, 0] = (img_w - 1.0) - anchor_path_use[:, 0]
    anchor_xy_use = anchor_xy_norm
    if horizontal_flip and anchor_xy_use is not None:
        anchor_xy_use = (1.0 - anchor_xy_use[0], anchor_xy_use[1])

    tracks = _associate_tracks(per_frame_dets)
    ranked: List[Dict[str, object]] = []
    best_tid = -1
    chosen: Track = {}
    if anchor_path_use is not None and len(anchor_path_use) == n_frames:
        chosen = _lock_to_anchor_path(per_frame_dets, anchor_path_use, anchor_valid_mask)
    if len(chosen) < 3:
        ranked = _rank_bowler_tracks(tracks, n_frames, img_w, img_h, anchor_xy_use, anchor_frame_idx)
        best_tid = int(ranked[0]["track_id"])
        chosen = tracks[best_tid]
        best_score = float(ranked[0]["score"])
    else:
        best_score = float(len(chosen)) / n_frames
    bg_upright = _extract_standing_background_gravity(tracks, best_tid, img_w, img_h)

    f_obs = sorted(chosen)
    heights_obs = {f: _person_height_px(chosen[f]) for f in f_obs}
    h_med_all = float(np.median(list(heights_obs.values())))
    unfixed = chosen
    chosen, n_swaps = _fix_left_right_swaps(chosen, h_med_all)
    swap_ranges: List[List[int]] = []
    for f in f_obs:
        if chosen[f] is not unfixed[f]:
            if swap_ranges and f - swap_ranges[-1][1] <= MAX_BRIDGE_GAP_FRAMES + 1:
                swap_ranges[-1][1] = f
            else:
                swap_ranges.append([f, f])

    j3d_full = np.zeros((n_frames, 24, 3), dtype=np.float64)
    j2d_full = np.zeros((n_frames, 24, 2), dtype=np.float64)
    unc_full = np.full((n_frames, 24), 0.14, dtype=np.float64)
    in_frame = np.zeros((n_frames, 24), dtype=bool)
    valid_mask = np.zeros(n_frames, dtype=bool)
    boxes = np.zeros((n_frames, 4), dtype=np.float64)

    for f_idx, det in chosen.items():
        j3d_full[f_idx] = det["joints3d"]
        j2d_full[f_idx] = det["joints2d"]
        unc_full[f_idx] = det["unc"]
        valid_mask[f_idx] = True
        boxes[f_idx] = _bbox_from_2d(det["joints2d"])
        xs = det["joints2d"][:, 0]
        ys = det["joints2d"][:, 1]
        in_frame[f_idx] = (
            np.isfinite(xs)
            & np.isfinite(ys)
            & (xs >= in_frame_margin_px)
            & (xs <= img_w - in_frame_margin_px)
            & (ys >= in_frame_margin_px)
            & (ys <= img_h - in_frame_margin_px)
        )

    filled = ~valid_mask
    long_gap = _long_gap_mask(valid_mask)
    interp_gaps = _compute_interp_gap_frames(valid_mask)
    j3d_full = _interpolate_missing_frames(j3d_full, valid_mask)
    j2d_full = _interpolate_missing_frames(j2d_full, valid_mask)
    unc_full = _interpolate_missing_frames(unc_full, valid_mask)
    boxes = _interpolate_missing_frames(boxes, valid_mask)
    # Inflate uncertainty on interpolated frames (EXP-007 B12); long gaps sit at the cap and are masked downstream.
    if np.any(interp_gaps > 0):
        gap_mult = (1.0 + 0.35 * interp_gaps.astype(np.float64))[:, None]
        unc_full = np.minimum(unc_full * gap_mult, 0.25)
        unc_full[long_gap] = 0.25

    # ---- Tracking gates: bowler size and delivery-window coverage -------------------------------------------
    times = None if frame_times_s is None else np.asarray(frame_times_s, dtype=np.float64)[:n_frames]
    sel = next((r for r in ranked if int(r["track_id"]) == best_tid), None) if ranked else None
    window = sel["window"] if sel is not None else None
    window_source = "arm_sweep" if window is not None else "track_span"
    if window is None:
        window = (f_obs[0], f_obs[-1])
    cov_gate = coverage_gate_from_masks(valid_mask, long_gap, window[0], window[1], times)
    win_heights = [heights_obs[f] for f in f_obs if window[0] <= f <= window[1]] or list(heights_obs.values())
    med_h_px = float(np.median(win_heights))
    gate: Dict[str, object] = dict(cov_gate)
    gate.update(
        median_height_px=round(med_h_px, 1),
        window_source=window_source,
        lr_swaps_fixed=int(n_swaps),
        lr_swap_ranges=swap_ranges,
        n_tracks=len(tracks),
        anchor_used=anchor_xy_use is not None,
        selected_track_id=best_tid,
        candidates=[
            {
                "track_id": int(r["track_id"]),
                "score": round(float(r["score"]), 3),
                "terms": r["terms"],
                "raw": r["raw"],
                "first_frame": int(r["first_frame"]),
                "last_frame": int(r["last_frame"]),
            }
            for r in ranked[:5]
        ],
    )
    if med_h_px < MIN_BOWLER_HEIGHT_PX:
        gate.update(status="refused", code="bowler_too_small", message=TOO_SMALL_MESSAGE, user_hint=TOO_SMALL_HINT)

    eff_override = bowling_arm_override
    if horizontal_flip and eff_override is not None:
        eff_override = BowlingArm.LEFT if eff_override == BowlingArm.RIGHT else BowlingArm.RIGHT
    detected_arm = eff_override if eff_override is not None else _infer_bowling_arm(chosen, h_med_all)

    # Track summary + per-frame boxes for 1-tap bowler re-selection in the Studio (zero GPU re-run).
    all_tracks_snap: List[Dict[str, object]] = []
    all_boxes = None
    if not horizontal_flip:
        kept = [(tid, tr) for tid, tr in enumerate(tracks) if len(tr) >= 3]
        all_boxes = np.full((len(kept), n_frames, 4), np.nan, dtype=np.float32)
        for k, (tid, tr) in enumerate(kept):
            f_sorted = sorted(tr)
            for f in f_sorted:
                all_boxes[k, f] = _det_box(tr[f])
            mid_f = f_sorted[len(f_sorted) // 2]
            box_mid = _bbox_from_2d(tr[mid_f]["joints2d"])
            cx_n = float(0.5 * (box_mid[0] + box_mid[2]) / max(img_w, 1))
            cy_n = float(0.5 * (box_mid[1] + box_mid[3]) / max(img_h, 1))
            all_tracks_snap.append(
                {
                    "track_id": tid,
                    "is_selected": bool(tid == best_tid),
                    "n_frames": int(len(tr)),
                    "mid_frame": int(mid_f),
                    "first_frame": int(f_sorted[0]),
                    "last_frame": int(f_sorted[-1]),
                    "box_xyxy": [round(float(v), 1) for v in box_mid],
                    "anchor_xy_norm": [round(cx_n, 4), round(cy_n, 4)],
                }
            )

    tracked = TrackedBowler3D(
        joints3d_cam_m=j3d_full,
        joints2d_px=j2d_full,
        joint_uncertainties_m=unc_full,
        joint_in_frame=in_frame,
        valid_mask=valid_mask,
        interp_gap_frames=interp_gaps,
        bowler_boxes_xyxy=boxes,
        detected_bowling_arm=detected_arm,
        track_score=best_score,
        num_tracks_seen=len(tracks),
        background_upright_vectors=bg_upright,
        backend_name=backend_name,
        model_sha256=model_sha256,
        used_calibrated_intrinsics=used_calibrated_intrinsics,
        all_tracks_snapshot=all_tracks_snap,
        filled_frame_mask=filled,
        long_gap_mask=long_gap,
        tracking_gate=gate,
        frame_times_s=times if times is not None else np.full(n_frames, np.nan),
        all_track_boxes_xyxy=all_boxes,
    )
    if horizontal_flip:
        tracked = mirror_tracked_bowler(tracked, img_w=img_w)
    return tracked


def extract_bowler_3d_nlf(
    video_path: str | Path,
    model_path: str | Path,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    source_frame_indices: Optional[List[int]] = None,
    batch_size: int = 16,
    num_aug: int = 1,
    fov_deg: float = 55.0,
    intrinsic_matrix: Optional[np.ndarray] = None,
    world_up_vector: Optional[np.ndarray] = None,
    horizontal_flip: bool = False,
    in_frame_margin_px: float = 12.0,
    bowling_arm_override: Optional[BowlingArm] = None,
    anchor_xy_norm: Optional[Tuple[float, float]] = None,
    anchor_path_2d: Optional[np.ndarray] = None,
    device: str = "cuda",
    anchor_frame_idx: Optional[int] = None,
    anchor_valid_mask: Optional[np.ndarray] = None,
) -> TrackedBowler3D:
    """Run NLF on the clip, then track, select and gate the bowler (see `build_tracked_bowler`).

    `anchor_xy_norm` (+ optional `anchor_frame_idx`, a processed-frame index) is a hard constraint: only people whose
    box contains the tapped point at that frame can be chosen; BowlerAnchorNotFoundError otherwise.
    """
    dets = detect_people_nlf(
        video_path=video_path,
        model_path=model_path,
        start_frame=start_frame,
        end_frame=end_frame,
        source_frame_indices=source_frame_indices,
        batch_size=batch_size,
        num_aug=num_aug,
        fov_deg=fov_deg,
        intrinsic_matrix=intrinsic_matrix,
        world_up_vector=world_up_vector,
        horizontal_flip=horizontal_flip,
        device=device,
    )
    return build_tracked_bowler(
        dets.per_frame_dets,
        dets.img_w,
        dets.img_h,
        frame_times_s=dets.frame_times_s,
        horizontal_flip=horizontal_flip,
        in_frame_margin_px=in_frame_margin_px,
        bowling_arm_override=bowling_arm_override,
        anchor_xy_norm=anchor_xy_norm,
        anchor_frame_idx=anchor_frame_idx,
        anchor_path_2d=anchor_path_2d,
        anchor_valid_mask=anchor_valid_mask,
        backend_name=f"nlf_l_multi_torchscript@{dets.model_sha256}",
        model_sha256=dets.model_sha256,
        used_calibrated_intrinsics=(intrinsic_matrix is not None),
    )


def extract_bml_movi_87_for_boxes(
    video_path: str | Path,
    model_path: str | Path,
    source_frame_indices: List[int],
    bowler_boxes_xyxy: np.ndarray,
    batch_size: int = 16,
    fov_deg: float = 55.0,
    intrinsic_matrix: Optional[np.ndarray] = None,
    world_up_vector: Optional[np.ndarray] = None,
    device: str = "cuda",
) -> Tuple[np.ndarray, np.ndarray]:
    """Run NLF's native 87-marker ISB head (`bml_movi_87`) strictly on the tracked bowler's boxes.

    Zero extra model weights required; executes in <0.4 s on RTX 4090 because only 1 box/frame is evaluated.
    Returns `(markers3d_cam_m (T, 87, 3), markers_unc_m (T, 87))`.
    """
    import torch

    n = len(source_frame_indices)
    if n == 0 or len(bowler_boxes_xyxy) != n:
        raise ValueError("source_frame_indices and bowler_boxes_xyxy must have matching non-zero length.")

    model = _load_nlf_cached(str(model_path), device)
    c_locs = model.crop_model.canonical_locs()
    idx_87 = model.per_skeleton_indices["bml_movi_87"].long()
    weights_87 = model.get_weights_for_canonical_points(c_locs[idx_87])

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video for bml_movi_87 extraction: {video_path}")

    min_f, max_f = min(source_frame_indices), max(source_frame_indices)
    need_set = set(int(i) for i in source_frame_indices)
    if min_f > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, min_f)
    decoded: Dict[int, np.ndarray] = {}
    for f_abs in range(min_f, max_f + 1):
        ok, img = cap.read()
        if not ok or img is None:
            break
        if f_abs in need_set:
            decoded[f_abs] = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    cap.release()

    markers_cam = np.zeros((n, 87, 3), dtype=np.float64)
    markers_unc = np.full((n, 87), 0.05, dtype=np.float64)

    K_t = None
    if intrinsic_matrix is not None:
        K_t = torch.as_tensor(np.asarray(intrinsic_matrix, dtype=np.float32), device=device)
    up_t = None
    if world_up_vector is not None:
        up_t = torch.as_tensor(np.asarray(world_up_vector, dtype=np.float32), device=device)

    with torch.inference_mode():
        for b0 in range(0, n, batch_size):
            b1 = min(n, b0 + batch_size)
            imgs = [decoded[int(source_frame_indices[i])] for i in range(b0, b1)]
            batch_t = torch.from_numpy(np.stack(imgs, axis=0)).permute(0, 3, 1, 2).to(device)
            boxes_list = []
            for i in range(b0, b1):
                x0, y0, x1, y1 = [float(v) for v in bowler_boxes_xyxy[i][:4]]
                bw, bh = max(x1 - x0, 16.0), max(y1 - y0, 16.0)
                boxes_list.append(torch.tensor([[x0, y0, bw, bh, 0.99]], dtype=torch.float32, device=device))
            K_b = K_t.unsqueeze(0).expand(b1 - b0, -1, -1) if K_t is not None else None
            out = model.estimate_poses_batched(
                batch_t,
                boxes=boxes_list,
                weights=weights_87,
                intrinsic_matrix=K_b,
                world_up_vector=up_t,
                default_fov_degrees=float(fov_deg),
                num_aug=1,
            )
            for k_i in range(b1 - b0):
                p3 = out["poses3d"][k_i]
                u3 = out["uncertainties"][k_i]
                if p3.shape[0] > 0:
                    p_arr = p3[0].detach().cpu().numpy().astype(np.float64)
                    u_arr = u3[0].detach().cpu().numpy().astype(np.float64)
                    if float(np.median(np.linalg.norm(p_arr - np.mean(p_arr, axis=0, keepdims=True), axis=-1))) > 2.0:
                        p_arr = p_arr / 1000.0
                    if float(np.median(u_arr)) > 2.0:
                        u_arr = u_arr / 1000.0
                    markers_cam[b0 + k_i] = p_arr
                    markers_unc[b0 + k_i] = u_arr

    return markers_cam, markers_unc


def extract_bowler_3d_nlf_ensemble(
    video_path: str | Path,
    model_path: str | Path,
    source_frame_indices: List[int],
    batch_size: int = 16,
    fov_deg: float = 55.0,
    intrinsic_matrix: Optional[np.ndarray] = None,
    world_up_vector: Optional[np.ndarray] = None,
    bowling_arm_override: Optional[BowlingArm] = None,
    anchor_xy_norm: Optional[Tuple[float, float]] = None,
    device: str = "cuda",
    anchor_frame_idx: Optional[int] = None,
) -> Tuple[TrackedBowler3D, List[TrackedBowler3D]]:
    """Run anchor-locked (base, horizontal_flip, num_aug=3) NLF passes for empirical repeatability intervals."""
    base = extract_bowler_3d_nlf(
        video_path=video_path,
        model_path=model_path,
        source_frame_indices=source_frame_indices,
        batch_size=batch_size,
        num_aug=1,
        fov_deg=fov_deg,
        intrinsic_matrix=intrinsic_matrix,
        world_up_vector=world_up_vector,
        horizontal_flip=False,
        bowling_arm_override=bowling_arm_override,
        anchor_xy_norm=anchor_xy_norm,
        anchor_frame_idx=anchor_frame_idx,
        device=device,
    )
    anchor_path = base.joints2d_px[:, JOINT_IDX["pelv"]]
    arm_locked = base.detected_bowling_arm

    flipped = extract_bowler_3d_nlf(
        video_path=video_path,
        model_path=model_path,
        source_frame_indices=source_frame_indices,
        batch_size=batch_size,
        num_aug=1,
        fov_deg=fov_deg,
        intrinsic_matrix=intrinsic_matrix,
        world_up_vector=world_up_vector,
        horizontal_flip=True,
        bowling_arm_override=arm_locked,
        anchor_path_2d=anchor_path,
        anchor_valid_mask=base.valid_mask,
        device=device,
    )
    aug3 = extract_bowler_3d_nlf(
        video_path=video_path,
        model_path=model_path,
        source_frame_indices=source_frame_indices,
        batch_size=batch_size,
        num_aug=3,
        fov_deg=fov_deg,
        intrinsic_matrix=intrinsic_matrix,
        world_up_vector=world_up_vector,
        horizontal_flip=False,
        bowling_arm_override=arm_locked,
        anchor_path_2d=anchor_path,
        anchor_valid_mask=base.valid_mask,
        device=device,
    )
    return base, [base, flipped, aug3]
