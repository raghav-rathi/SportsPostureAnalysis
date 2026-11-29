"""Phase 2 (M2B): 1-Frame MCC PnP + 3-DOF Rotational Background Pan Tracking.

Unlocks world-grounded run-up speed, stride length, and front-foot crease margin on tripod/handheld
panning cameras without grazing-angle 6-DOF planar homography blowups:
  - Anchors on a single-frame MCC PnP pose (R_0, t_0, K) at `anchor_frame`.
  - Tracks bowler-masked background KLT features between consecutive frames with forward-backward checks.
  - Fits an exact 3-DOF camera rotation dR_t in SO(3) (calibrated bearing vectors + Kabsch RANSAC,
    det(dR_t) = +1, fixed optical centre C_0 = -R_0^T t_0).
  - Verification (N8) means "the camera only rotated":
      1. Residuals of the rotation model are measured over ALL tracked background points, not only the
         RANSAC inliers (inliers are below the inlier threshold by construction, so their median says nothing).
      2. The inlier ratio must stay high on every step, so a scene where most points disagree fails.
      3. A translation-parallax test tracks points across multi-frame windows and checks that one rotation
         explains every point. A moving camera makes near and far background move by different amounts,
         which no rotation can reproduce.
    A camera that translates while seeing only very distant background shows no parallax and cannot be
    told apart from a rotating one; the reason text says the check is a parallax test.
  - Frames are streamed one at a time (N32): only the previous grey frame and the window's point tracks are
    kept in memory.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from pathlib import Path
from typing import Iterable, Iterator, List, Optional, Sequence, Tuple

import cv2
import numpy as np

_LK_PARAMS = dict(
    winSize=(21, 21),
    maxLevel=3,
    criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01),
)
# RANSAC inlier threshold for the rotation model (px)
_ROT_INLIER_PX = 2.2


@dataclass
class PanTrackingResult:
    """Per-frame 3-DOF rotational extrinsics anchored to 1-frame MCC PnP."""

    R_per_frame: np.ndarray  # (T, 3, 3) world-to-camera rotations
    t_per_frame: np.ndarray  # (T, 3) world-to-camera translations (fixed C_0 = -R_t.T @ t_t)
    anchor_frame: int
    median_residual_px: float  # median over steps of the median rotation-model error over ALL tracked points
    p90_residual_px: float  # median over steps of the 90th-percentile error over ALL tracked points
    min_inlier_count: int
    mean_inlier_ratio: float
    min_inlier_ratio: float
    max_pan_deg: float
    sigma_pan_deg: float
    parallax_residual_px: float  # worst multi-frame window median error over all tracked points
    translation_detected: bool
    is_verified: bool
    verification_reason: str
    per_frame_residual_px: List[float] = field(default_factory=list)


def _kabsch_rotation_3dof(u_src: np.ndarray, u_dst: np.ndarray) -> np.ndarray:
    """Solve exact SO(3) rotation dR mapping unit bearing vectors u_src -> u_dst (N, 3)."""
    H = u_src.T @ u_dst
    U, _, Vt = np.linalg.svd(H)
    dR = Vt.T @ U.T
    if np.linalg.det(dR) < 0.0:
        Vt[-1, :] *= -1.0
        dR = Vt.T @ U.T
    return dR


def _bearings(pts: np.ndarray, K_inv: np.ndarray) -> np.ndarray:
    hom = np.column_stack([pts, np.ones(len(pts), dtype=np.float64)])
    u = (K_inv @ hom.T).T
    return u / np.maximum(np.linalg.norm(u, axis=1, keepdims=True), 1e-9)


def _rotation_errors(dR: np.ndarray, u_prev: np.ndarray, pts_curr: np.ndarray, K: np.ndarray) -> np.ndarray:
    proj = (K @ (dR @ u_prev.T)).T
    z = np.maximum(proj[:, 2:3], 1e-6)
    return np.linalg.norm(proj[:, :2] / z - pts_curr, axis=1)


def _fit_rotation_ransac(
    pts_prev: np.ndarray,
    pts_curr: np.ndarray,
    K: np.ndarray,
    reproj_thresh_px: float = _ROT_INLIER_PX,
    n_iters: int = 80,
    seed: int = 42,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """RANSAC pure 3-DOF rotation dR minimising pixel error of K dR K^-1 p_prev against p_curr.

    Returns `(dR, inlier_mask, errors_all_points_px)`; the errors cover every input point.
    """
    n = len(pts_prev)
    if n < 3:
        return np.eye(3, dtype=np.float64), np.zeros(n, dtype=bool), np.full(n, 99.0)

    K_inv = np.linalg.inv(K)
    u_prev = _bearings(pts_prev, K_inv)
    u_curr = _bearings(pts_curr, K_inv)

    rng = np.random.default_rng(seed)
    best_dR = np.eye(3, dtype=np.float64)
    err_id = _rotation_errors(best_dR, u_prev, pts_curr, K)
    best_inl = err_id <= reproj_thresh_px
    best_cnt = int(best_inl.sum())
    best_med = float(np.median(err_id[best_inl])) if best_cnt > 0 else float(np.median(err_id))

    for _ in range(n_iters):
        idx = rng.choice(n, size=3, replace=False)
        cand = _kabsch_rotation_3dof(u_prev[idx], u_curr[idx])
        errs = _rotation_errors(cand, u_prev, pts_curr, K)
        inl = errs <= reproj_thresh_px
        cnt = int(inl.sum())
        if cnt > best_cnt or (cnt == best_cnt and cnt > 0 and float(np.median(errs[inl])) < best_med):
            best_cnt, best_inl, best_dR = cnt, inl, cand
            best_med = float(np.median(errs[inl])) if cnt > 0 else float(np.median(errs))

    if best_cnt >= 3:
        best_dR = _kabsch_rotation_3dof(u_prev[best_inl], u_curr[best_inl])
    errs_all = _rotation_errors(best_dR, u_prev, pts_curr, K)
    return best_dR, errs_all <= reproj_thresh_px, errs_all


def _build_background_mask(
    h: int,
    w: int,
    boxes_xyxy: Optional[Sequence[Sequence[float]]] = None,
    pad_frac: float = 0.14,
) -> np.ndarray:
    """Create uint8 mask (255 = valid background, 0 = excluded people/overlays/borders)."""
    mask = np.full((h, w), 255, dtype=np.uint8)
    # Exclude thin top/bottom letterbox & broadcast scorebug bands (6% top, 8% bottom)
    mask[: max(4, int(0.06 * h)), :] = 0
    mask[min(h - 4, int(0.92 * h)) :, :] = 0
    if boxes_xyxy:
        for b in boxes_xyxy:
            if b is None or len(b) < 4:
                continue
            x0, y0, x1, y1 = [float(v) for v in b[:4]]
            if not all(math.isfinite(v) for v in (x0, y0, x1, y1)) or x1 <= x0 or y1 <= y0:
                continue
            px = pad_frac * (x1 - x0)
            py = pad_frac * (y1 - y0)
            ix0 = max(0, int(math.floor(x0 - px)))
            iy0 = max(0, int(math.floor(y0 - py)))
            ix1 = min(w, int(math.ceil(x1 + px)))
            iy1 = min(h, int(math.ceil(y1 + py)))
            mask[iy0:iy1, ix0:ix1] = 0
    return mask


def _track_fb(g0: np.ndarray, g1: np.ndarray, pts0: np.ndarray, fb_max_px: float = 1.5) -> Tuple[np.ndarray, np.ndarray]:
    """KLT track `pts0` (N, 1, 2) float32 from g0 to g1 with a forward-backward check. Returns (pts1, ok)."""
    pts1, st1, _ = cv2.calcOpticalFlowPyrLK(g0, g1, pts0, None, **_LK_PARAMS)
    if pts1 is None:
        return pts0, np.zeros(len(pts0), dtype=bool)
    back, st2, _ = cv2.calcOpticalFlowPyrLK(g1, g0, pts1, None, **_LK_PARAMS)
    if back is None:
        return pts1, np.zeros(len(pts0), dtype=bool)
    fb = np.linalg.norm((pts0 - back).reshape(-1, 2), axis=1)
    ok = (st1.reshape(-1) == 1) & (st2.reshape(-1) == 1) & (fb <= fb_max_px)
    return pts1, ok


def _inside_mask(mask: np.ndarray, pts: np.ndarray) -> np.ndarray:
    h, w = mask.shape[:2]
    ix = np.clip(np.round(pts[:, 0]).astype(int), 0, w - 1)
    iy = np.clip(np.round(pts[:, 1]).astype(int), 0, h - 1)
    return mask[iy, ix] > 0


@dataclass
class _StepStats:
    dR: np.ndarray
    med_all: float
    p90_all: float
    inlier_count: int
    inlier_ratio: float
    rms_inlier_px: float


def _step_rotation(
    g0: np.ndarray,
    g1: np.ndarray,
    K: np.ndarray,
    mask0: np.ndarray,
    mask1: np.ndarray,
    seed: int,
) -> _StepStats:
    pts0 = cv2.goodFeaturesToTrack(g0, maxCorners=260, qualityLevel=0.015, minDistance=12, mask=mask0)
    if pts0 is None or len(pts0) < 10:
        return _StepStats(np.eye(3), 9.9, 9.9, 0, 0.0, 9.9)
    pts1, ok = _track_fb(g0, g1, pts0)
    p0 = pts0.reshape(-1, 2)[ok].astype(np.float64)
    p1 = pts1.reshape(-1, 2)[ok].astype(np.float64)
    keep = _inside_mask(mask1, p1)
    p0, p1 = p0[keep], p1[keep]
    if len(p0) < 8:
        return _StepStats(np.eye(3), 9.9, 9.9, int(len(p0)), 0.0, 9.9)
    dR, inl, errs = _fit_rotation_ransac(p0, p1, K, seed=seed)
    cnt = int(inl.sum())
    rms_in = float(np.sqrt(np.mean(errs[inl] ** 2))) if cnt > 0 else 9.9
    return _StepStats(
        dR=dR,
        med_all=float(np.median(errs)),
        p90_all=float(np.percentile(errs, 90)),
        inlier_count=cnt,
        inlier_ratio=cnt / max(len(p0), 1),
        rms_inlier_px=rms_in,
    )


def _window_parallax_px(p_start: np.ndarray, p_end: np.ndarray, K: np.ndarray, seed: int) -> Optional[float]:
    """Median error over all window tracks of the best single rotation mapping start to end positions.

    One rotation maps every background point under pure camera rotation, whatever its depth. Translation
    moves near and far points by different amounts, so the best rotation leaves a large error.
    """
    if len(p_start) < 12:
        return None
    _, _, errs = _fit_rotation_ransac(p_start, p_end, K, seed=seed, n_iters=120)
    return float(np.median(errs))


def track_camera_rotation_3dof_frames(
    gray_frames: Iterable[np.ndarray],
    K: np.ndarray,
    R_anchor: np.ndarray,
    t_anchor: np.ndarray,
    anchor_frame: int = 0,
    per_frame_exclude_boxes: Optional[Sequence[Sequence[Sequence[float]]]] = None,
    residual_gate_px: float = 2.5,
    min_inlier_ratio: float = 0.45,
    parallax_window_frames: int = 10,
    parallax_gate_px: float = 2.0,
) -> PanTrackingResult:
    """Track per-frame 3-DOF camera rotation (R_t, t_t) relative to `anchor_frame` from a frame stream.

    `gray_frames` may be any iterable (list or generator); each frame is used once and only the previous
    frame is kept. Every consecutive pair gives dR_i (frame i -> i+1); frames after the anchor compose
    R_{i+1} = dR_i R_i and frames before it use R_i = dR_i^T R_{i+1}. The optical centre stays
    `C_0 = -R_anchor.T @ t_anchor`, so `t_t = R_t R_anchor^T t_anchor`.
    """
    K64 = np.asarray(K, dtype=np.float64).reshape(3, 3)
    R0 = np.asarray(R_anchor, dtype=np.float64).reshape(3, 3)
    t0 = np.asarray(t_anchor, dtype=np.float64).reshape(3)
    f_px = float(max(K64[0, 0], K64[1, 1], 100.0))

    steps: List[_StepStats] = []
    window_parallax: List[float] = []
    prev: Optional[np.ndarray] = None
    prev_mask: Optional[np.ndarray] = None
    win_start_pts: Optional[np.ndarray] = None
    win_cur_pts: Optional[np.ndarray] = None
    win_len = 0
    n = 0

    def _mask_for(i: int, shape: Tuple[int, int]) -> np.ndarray:
        boxes = per_frame_exclude_boxes[i] if (per_frame_exclude_boxes is not None and i < len(per_frame_exclude_boxes)) else None
        return _build_background_mask(shape[0], shape[1], boxes)

    for i, g in enumerate(gray_frames):
        n = i + 1
        mask_i = _mask_for(i, g.shape[:2])
        if prev is None:
            prev, prev_mask = g, mask_i
            continue
        assert prev_mask is not None
        steps.append(_step_rotation(prev, g, K64, prev_mask, mask_i, seed=42 + 2 * i))

        # Multi-frame parallax window: track the window's points from the previous frame to this one
        if win_start_pts is None:
            seeds = cv2.goodFeaturesToTrack(prev, maxCorners=300, qualityLevel=0.015, minDistance=10, mask=prev_mask)
            if seeds is not None and len(seeds) >= 12:
                win_start_pts = seeds.reshape(-1, 2).astype(np.float64)
                win_cur_pts = seeds.astype(np.float32)
                win_len = 0
        if win_start_pts is not None and win_cur_pts is not None:
            nxt, ok = _track_fb(prev, g, win_cur_pts)
            ok &= _inside_mask(mask_i, nxt.reshape(-1, 2))
            win_start_pts = win_start_pts[ok]
            win_cur_pts = nxt[ok]
            win_len += 1
            if len(win_start_pts) < 12:
                win_start_pts, win_cur_pts = None, None
            elif win_len >= parallax_window_frames:
                px = _window_parallax_px(win_start_pts, win_cur_pts.reshape(-1, 2).astype(np.float64), K64, seed=7 + i)
                if px is not None:
                    window_parallax.append(px)
                win_start_pts, win_cur_pts = None, None
        prev, prev_mask = g, mask_i

    if n == 0:
        raise ValueError("Cannot run 3-DOF pan tracking on empty frame sequence.")
    if win_start_pts is not None and win_cur_pts is not None and win_len >= max(3, parallax_window_frames // 2):
        px = _window_parallax_px(win_start_pts, win_cur_pts.reshape(-1, 2).astype(np.float64), K64, seed=11)
        if px is not None:
            window_parallax.append(px)

    anc = int(np.clip(anchor_frame, 0, n - 1))
    R_all = np.zeros((n, 3, 3), dtype=np.float64)
    R_all[anc] = R0
    for i in range(anc, n - 1):
        R_all[i + 1] = steps[i].dR @ R_all[i]
    for i in range(anc - 1, -1, -1):
        R_all[i] = steps[i].dR.T @ R_all[i + 1]
    t_all = np.einsum("tij,j->ti", R_all @ R0.T, t0)

    res_list = np.zeros(n, dtype=np.float64)
    for i, st in enumerate(steps):
        res_list[i + 1 if i >= anc else i] = st.med_all

    pan_angles = []
    for i in range(n):
        tr = float(np.clip(0.5 * (np.trace(R_all[i] @ R0.T) - 1.0), -1.0, 1.0))
        pan_angles.append(math.degrees(math.acos(tr)))
    max_pan = float(max(pan_angles)) if pan_angles else 0.0

    if steps:
        med_res = float(np.median([s.med_all for s in steps]))
        p90_res = float(np.median([s.p90_all for s in steps]))
        min_inl = int(min(s.inlier_count for s in steps))
        mean_ratio = float(np.mean([s.inlier_ratio for s in steps]))
        min_ratio = float(min(s.inlier_ratio for s in steps))
    else:
        med_res, p90_res, min_inl, mean_ratio, min_ratio = 0.0, 0.0, 0, 1.0, 1.0

    # Rotation sigma: a least-squares rotation from N bearing pairs with per-point error s/f (rad) has a
    # per-axis error of about (s/f) * sqrt(2/N) (two image coordinates per point). Steps chain as a random
    # walk from the anchor, so variances add over the longest run of steps on either side.
    def _step_var(st: _StepStats) -> float:
        return ((st.rms_inlier_px / f_px) ** 2) * 2.0 / max(st.inlier_count, 3)

    var_fwd = sum(_step_var(steps[i]) for i in range(anc, n - 1))
    var_bwd = sum(_step_var(steps[i]) for i in range(0, anc))
    sigma_pan_deg = math.degrees(math.sqrt(max(var_fwd, var_bwd, 0.0)))

    parallax_px = float(max(window_parallax)) if window_parallax else 0.0
    translation_detected = parallax_px > parallax_gate_px

    checks_ok = (
        bool(steps)
        and med_res <= residual_gate_px
        and p90_res <= 2.0 * residual_gate_px
        and min_inl >= 8
        and mean_ratio >= min_inlier_ratio
        and min_ratio >= 0.5 * min_inlier_ratio
    )
    is_verified = checks_ok and not translation_detected
    if is_verified:
        reason = (
            f"Pan checked as rotation only: rotation fits all tracked background points (median error "
            f"{med_res:.2f} px, 90th percentile {p90_res:.2f} px), {mean_ratio:.0%} of points agree on average, "
            f"and no parallax over {parallax_window_frames}-frame windows (worst {parallax_px:.2f} px). "
            f"Pan up to {max_pan:.1f} deg, rotation uncertainty {sigma_pan_deg:.2f} deg."
        )
    elif translation_detected:
        reason = (
            f"The camera appears to move, not just turn: near and far background shifted by different amounts "
            f"(parallax {parallax_px:.1f} px over {parallax_window_frames} frames). Ground distances stay hidden; "
            "use a tripod and only pan the camera."
        )
    else:
        reason = (
            f"Pan could not be checked as rotation only (median error over all tracked points {med_res:.2f} px, "
            f"90th percentile {p90_res:.2f} px, points agreeing {mean_ratio:.0%} on average and {min_ratio:.0%} at "
            f"worst, fewest agreeing points {min_inl}). Ground distances stay hidden."
        )

    return PanTrackingResult(
        R_per_frame=R_all,
        t_per_frame=t_all,
        anchor_frame=anc,
        median_residual_px=round(med_res, 3),
        p90_residual_px=round(p90_res, 3),
        min_inlier_count=min_inl,
        mean_inlier_ratio=round(mean_ratio, 3),
        min_inlier_ratio=round(min_ratio, 3),
        max_pan_deg=round(max_pan, 2),
        sigma_pan_deg=round(sigma_pan_deg, 3),
        parallax_residual_px=round(parallax_px, 3),
        translation_detected=bool(translation_detected),
        is_verified=bool(is_verified),
        verification_reason=reason,
        per_frame_residual_px=[round(float(r), 3) for r in res_list],
    )


def _iter_gray_frames(video_path: str | Path, source_frame_indices: Sequence[int]) -> Iterator[np.ndarray]:
    """Decode the requested frames sequentially and yield them as greyscale, one at a time."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video for 3-DOF pan tracking: {video_path}")
    try:
        wanted = [int(i) for i in source_frame_indices]
        pos = min(wanted)
        if pos > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, pos)
        for target in wanted:
            if target < pos:
                raise RuntimeError("source_frame_indices must be increasing for streamed pan tracking.")
            while pos < target:
                if not cap.grab():
                    raise RuntimeError(f"Video ended before frame {target} during 3-DOF pan tracking.")
                pos += 1
            ok, frame = cap.read()
            if not ok or frame is None:
                raise RuntimeError(f"Could not decode frame {target} for 3-DOF pan tracking.")
            pos += 1
            yield cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    finally:
        cap.release()


def track_camera_rotation_3dof_video(
    video_path: str | Path,
    source_frame_indices: List[int],
    K: np.ndarray,
    R_anchor: np.ndarray,
    t_anchor: np.ndarray,
    anchor_frame: int = 0,
    bowler_boxes_xyxy: Optional[np.ndarray] = None,
    residual_gate_px: float = 2.5,
) -> PanTrackingResult:
    """Stream `source_frame_indices` from the video and run 3-DOF rotational background pan tracking."""
    if not source_frame_indices:
        raise ValueError("source_frame_indices must be non-empty.")
    exclude_boxes: Optional[List[List[Tuple[float, ...]]]] = None
    if bowler_boxes_xyxy is not None and len(bowler_boxes_xyxy) == len(source_frame_indices):
        exclude_boxes = [[tuple(float(x) for x in bowler_boxes_xyxy[i][:4])] for i in range(len(source_frame_indices))]
    return track_camera_rotation_3dof_frames(
        gray_frames=_iter_gray_frames(video_path, source_frame_indices),
        K=K,
        R_anchor=R_anchor,
        t_anchor=t_anchor,
        anchor_frame=anchor_frame,
        per_frame_exclude_boxes=exclude_boxes,
        residual_gate_px=residual_gate_px,
    )


def transform_cam_to_pitch_world_per_frame(
    joints_cam_m: np.ndarray,
    R_per_frame: np.ndarray,
    t_per_frame: np.ndarray,
) -> np.ndarray:
    """Transform `(T, J, 3)` camera-frame 3D joints into Pitch World Frame using per-frame `(R_t, t_t)`."""
    n = joints_cam_m.shape[0]
    out = np.empty_like(joints_cam_m, dtype=np.float64)
    for i in range(n):
        # X_world = R_t^T @ (X_cam - t_t)
        shifted = joints_cam_m[i] - t_per_frame[i][None, :]
        out[i] = shifted @ R_per_frame[i]
    return out
