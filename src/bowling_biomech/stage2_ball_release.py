"""Ball release: optical release speed (M2D) and the physical ball-hand separation release (N9).

Optical release speed
---------------------
Hard-gated to:
  1. `cal.is_metric_calibrated` and a static camera (`not cal.is_panning_camera`);
  2. `audit.fps >= 115` (120 to 240 fps) and a reliable timebase;
  3. a complete overhead delivery;
  4. a near-side-on view (`|sin(azimuth)| >= 0.70`).
Ball candidates come from frame differencing in a down-pitch region of interest projected from the wrist at
release. The background is a masked temporal median (N25) that leaves out the bowler (the whole 2D skeleton
box, padded) and, in a second pass, the ball candidates found in the first pass, so neither the follow-through
nor the ball itself leaks into the background. Candidates are cast onto the calibrated delivery plane and a
gravity-compensated line is fitted by exhaustive-pair RANSAC; frame times come from the video's per-frame
timestamps when present.

Drag (N25): a cricket ball loses speed to quadratic drag, dv/ds = -k v with k = rho Cd A / (2 m). The fitted
slope is the speed at the track's time centroid, so the release speed is v0 = v_fit exp(k s_mid), with s_mid
the distance flown from release to that centroid. Cd is taken as 0.4 to 0.5 (smooth to seam-dominated ball
at fast-bowling speeds), carried as a uniform range: sigma_drag = v0 s_mid (k_hi - k_lo) / (2 sqrt(3)).
Ball mass 0.1594 kg and diameter 0.0721 m are the midpoints of the Law 4 men's ranges (155.9 to 163 g,
22.4 to 22.9 cm circumference); air density 1.225 kg/m^3 (ISA sea level).

Sigma terms: OLS slope standard error, release-plane depth (wrist depth sigma over camera distance),
cross-pitch azimuth parallax, and the drag range; Stage 4 adds the literature floor.

Ball-hand separation release
----------------------------
The lab definition of ball release (Worthington et al. 2013, Felton et al. 2018, Alway et al. 2021) is the
first frame where the ball marker moves more than 20 mm further from the wrist-marker midpoint.
`detect_ball_hand_separation` applies it to ball detections near the hand: candidates in the shape returned by
`GET /api/deliveries/{id}/ball/suggest` (`[{frame, x, y, score}]`, processed-frame index and pixels, from
`stage2_ball_flight`). The in-hand ball-to-wrist distance is the baseline; release is the first frame where the
distance exceeds the baseline by 20 mm and keeps growing. Image distances are converted to metres at the
wrist's depth (depth / focal length); the depth component of the separation is not seen, so the 2D distance is
a lower bound and the detected release can only be late, never early, by that effect.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
import warnings
from pathlib import Path
from typing import Dict, List, Mapping, Optional, Sequence, Tuple

import cv2
import numpy as np

from .constants import JOINT_IDX
from .schemas import BowlingArm, DeliveryEvents, MetricEstimate, ObservabilityGrade, PitchCalibration, VideoAudit
from .stage0_audit import processed_frame_times
from .stage4_uncertainty import apply_accuracy_floor, grade_for_sigma, uncertainty_fields

_GRAVITY_MPS2 = 9.81
AIR_DENSITY_KG_M3 = 1.225
BALL_MASS_KG = 0.1594
BALL_DIAMETER_M = 0.0721
BALL_CD_RANGE = (0.40, 0.50)
# Lab release definition: ball more than 20 mm further from the wrist than while held.
BALL_HAND_SEPARATION_MM = 20.0
# Ball localisation error in the image for separation timing (px)
BALL_CENTROID_SIGMA_PX = 2.0
SPEED_SUPPRESS_SIGMA_KMH = 8.0


def drag_coefficient_k(cd: float) -> float:
    """Quadratic drag constant k = rho Cd A / (2 m) in 1/m for a cricket ball."""
    area = math.pi * (0.5 * BALL_DIAMETER_M) ** 2
    return AIR_DENSITY_KG_M3 * cd * area / (2.0 * BALL_MASS_KG)


def drag_corrected_release_speed(v_fit_mps: float, s_mid_m: float) -> Tuple[float, float]:
    """Release speed from a fitted mid-track speed under quadratic drag, and the 1-sigma from the Cd range."""
    k_lo, k_hi = drag_coefficient_k(BALL_CD_RANGE[0]), drag_coefficient_k(BALL_CD_RANGE[1])
    k_mid = 0.5 * (k_lo + k_hi)
    s = max(float(s_mid_m), 0.0)
    v0 = float(v_fit_mps) * math.exp(k_mid * s)
    return v0, v0 * s * (k_hi - k_lo) / (2.0 * math.sqrt(3.0))


@dataclass
class OpticalBallSpeedResult:
    """Result of calibrated wrist-ROI ballistic release speed estimation."""

    metric: MetricEstimate
    optical_br_frame: Optional[float] = None
    inlier_points_world_m: List[Tuple[float, float, float, float]] = field(default_factory=list)  # (t_s, x, y, z)
    ransac_inliers: int = 0
    fit_residual_m: Optional[float] = None


@dataclass
class BallHandSeparation:
    """Physical release from ball detections near the hand."""

    frame_float: float
    sigma_ms: float
    baseline_mm: float
    n_frames_used: int


def detect_ball_hand_separation(
    ball_candidates: Sequence[Mapping[str, float]],
    wrist_px: np.ndarray,
    metres_per_px: np.ndarray,
    br_guess_frame: float,
    fps: float,
    min_score: float = 0.0,
    window_before_s: float = 0.12,
    window_after_s: float = 0.08,
) -> Optional[BallHandSeparation]:
    """Release as the first frame where the ball is more than 20 mm further from the wrist than while held.

    `ball_candidates`: `[{frame, x, y, score}]` (processed-frame index, pixels), e.g. from
    `stage2_ball_flight` / the `/ball/suggest` endpoint; the best-scoring candidate per frame is used.
    `wrist_px` (T, 2) is the bowling wrist in pixels; `metres_per_px` (T,) is the wrist depth over the focal
    length. Returns None when there are not at least two in-hand frames and one separated frame.
    The sigma combines frame quantisation (1/fps/sqrt(12)) with the threshold ambiguity
    (ball localisation in metres over the separation speed).
    """
    n = len(wrist_px)
    lo = int(math.floor(br_guess_frame - window_before_s * fps))
    hi = int(math.ceil(br_guess_frame + window_after_s * fps))
    best: Dict[int, Tuple[float, float, float]] = {}
    for c in ball_candidates:
        f = int(round(float(c["frame"])))
        sc = float(c.get("score", 1.0))
        if f < max(lo, 0) or f > min(hi, n - 1) or sc < min_score:
            continue
        if f not in best or sc > best[f][2]:
            best[f] = (float(c["x"]), float(c["y"]), sc)
    frames = sorted(best)
    if len(frames) < 3:
        return None
    d_mm = []
    for f in frames:
        w = wrist_px[f]
        if not np.all(np.isfinite(w)):
            d_mm.append(float("nan"))
            continue
        d_mm.append(1000.0 * math.hypot(best[f][0] - float(w[0]), best[f][1] - float(w[1])) * float(metres_per_px[f]))
    d = np.asarray(d_mm, dtype=np.float64)
    held = [i for i, f in enumerate(frames) if f < br_guess_frame - 1.0 and np.isfinite(d[i])]
    if len(held) < 2:
        return None
    baseline = float(np.median(d[held]))
    excess = d - baseline - BALL_HAND_SEPARATION_MM
    for i in range(1, len(frames)):
        if not (np.isfinite(excess[i]) and np.isfinite(excess[i - 1])):
            continue
        growing = i == len(frames) - 1 or (np.isfinite(d[i + 1]) and d[i + 1] > d[i])
        if excess[i] > 0.0 and excess[i - 1] <= 0.0 and growing and frames[i] - frames[i - 1] <= 2:
            frac = float(np.clip(-excess[i - 1] / max(excess[i] - excess[i - 1], 1e-9), 0.0, 1.0))
            ff = frames[i - 1] + frac * (frames[i] - frames[i - 1])
            speed_mm_s = max((d[i] - d[i - 1]) / max(frames[i] - frames[i - 1], 1) * fps, 1e-3)
            loc_mm = 1000.0 * BALL_CENTROID_SIGMA_PX * math.sqrt(2.0) * float(metres_per_px[frames[i]])
            sigma_ms = 1000.0 * math.hypot(1.0 / (fps * math.sqrt(12.0)), loc_mm / speed_mm_s)
            return BallHandSeparation(frame_float=ff, sigma_ms=sigma_ms, baseline_mm=baseline, n_frames_used=len(frames))
    return None


def fit_ballistic_speed_ransac(
    times_s: np.ndarray,
    pts_world_xy: np.ndarray,
    inlier_thresh_m: float = 0.08,
    min_inliers: int = 4,
    depth_rel_sigma: float = 0.025,
    azimuth_rel_sigma: float = 0.0,
) -> Tuple[Optional[float], Optional[float], int, Optional[float], np.ndarray]:
    """Fit a gravity-compensated straight track `(x(t), y(t))` via exhaustive-pair RANSAC.

    In Pitch World (+X down pitch, +Y up):
      x(t) = x0 + vx * dt
      y(t) + 0.5 * g * dt^2 = y0 + vy * dt
    The slope is the speed at the inliers' time centroid (drag is corrected by the caller).
    Returns `(speed_kph, sigma_kph, n_inliers, rmse_m, inlier_mask)`.
    """
    n = len(times_s)
    if n < min_inliers or pts_world_xy.shape[0] != n:
        return None, None, 0, None, np.zeros(n, dtype=bool)

    t0 = float(times_s[0])
    dt = np.asarray(times_s, dtype=np.float64) - t0
    x = np.asarray(pts_world_xy[:, 0], dtype=np.float64)
    y_corr = np.asarray(pts_world_xy[:, 1], dtype=np.float64) + 0.5 * _GRAVITY_MPS2 * (dt**2)

    best_mask = np.zeros(n, dtype=bool)
    best_cnt = 0
    best_res = 999.0

    for i in range(n):
        for j in range(i + 1, n):
            ddt = dt[j] - dt[i]
            if ddt < 0.004:
                continue
            vx = (x[j] - x[i]) / ddt
            vy = (y_corr[j] - y_corr[i]) / ddt
            spd = math.hypot(vx, vy)
            # Physical cricket delivery speed bounds: 43 km/h (12 m/s) to 180 km/h (50 m/s)
            if vx < 10.0 or spd < 12.0 or spd > 50.0:
                continue
            x_pred = x[i] + vx * (dt - dt[i])
            y_pred = y_corr[i] + vy * (dt - dt[i])
            err = np.hypot(x - x_pred, y_corr - y_pred)
            inl = err <= inlier_thresh_m
            cnt = int(inl.sum())
            if cnt > best_cnt or (cnt == best_cnt and cnt > 0 and float(np.median(err[inl])) < best_res):
                best_cnt = cnt
                best_mask = inl
                best_res = float(np.median(err[inl])) if cnt > 0 else 999.0

    if best_cnt < min_inliers:
        return None, None, best_cnt, None, best_mask

    dt_i = dt[best_mask]
    x_i = x[best_mask]
    y_i = y_corr[best_mask]
    dt_mean = float(np.mean(dt_i))
    s_tt = float(np.sum((dt_i - dt_mean) ** 2))
    if s_tt < 1e-7:
        return None, None, best_cnt, None, best_mask

    vx_hat = float(np.sum((dt_i - dt_mean) * (x_i - np.mean(x_i))) / s_tt)
    vy_hat = float(np.sum((dt_i - dt_mean) * (y_i - np.mean(y_i))) / s_tt)
    x0_hat = float(np.mean(x_i) - vx_hat * dt_mean)
    y0_hat = float(np.mean(y_i) - vy_hat * dt_mean)

    res_x = x_i - (x0_hat + vx_hat * dt_i)
    res_y = y_i - (y0_hat + vy_hat * dt_i)
    dof = max(best_cnt - 2, 1)
    s2_x = float(np.sum(res_x**2) / dof)
    s2_y = float(np.sum(res_y**2) / dof)
    rmse_m = math.sqrt(0.5 * (float(np.mean(res_x**2)) + float(np.mean(res_y**2))))

    speed_mps = math.hypot(vx_hat, vy_hat)
    if speed_mps < 12.0 or speed_mps > 50.0:
        return None, None, best_cnt, rmse_m, best_mask

    var_vx = s2_x / s_tt
    var_vy = s2_y / s_tt
    var_v = ((vx_hat**2) * var_vx + (vy_hat**2) * var_vy) / max(speed_mps**2, 1e-6)
    rel_sys = math.hypot(max(float(depth_rel_sigma), 0.02), max(float(azimuth_rel_sigma), 0.0))
    sig_mps = math.hypot(math.sqrt(max(var_v, 0.0)), rel_sys * speed_mps)
    return speed_mps * 3.6, sig_mps * 3.6, best_cnt, rmse_m, best_mask


def _ray_to_release_plane_world(
    uv: Tuple[float, float],
    K_inv: np.ndarray,
    R: np.ndarray,
    t: np.ndarray,
    z_plane_world: float,
) -> Optional[np.ndarray]:
    """Intersect pixel ray `uv` with the vertical delivery plane `Z_world = z_plane_world`."""
    ray_cam = K_inv @ np.array([uv[0], uv[1], 1.0], dtype=np.float64)
    ray_world = R.T @ ray_cam
    cam_pos = (-R.T @ t).reshape(3)
    if abs(ray_world[2]) < 1e-6:
        return None
    lam = (z_plane_world - cam_pos[2]) / ray_world[2]
    if lam <= 0.1:
        return None
    return cam_pos + lam * ray_world


def _project_world_point(pt_w: np.ndarray, K: np.ndarray, R: np.ndarray, t: np.ndarray) -> Optional[Tuple[float, float]]:
    p_c = R @ np.asarray(pt_w, dtype=np.float64).reshape(3) + t.reshape(3)
    if p_c[2] <= 0.2:
        return None
    uvw = K @ p_c
    return float(uvw[0] / uvw[2]), float(uvw[1] / uvw[2])


_SPEED_DEFINITION = (
    "Release speed from a gravity-compensated straight-line fit to ball positions found after release in a "
    "down-pitch window, cast onto the calibrated delivery plane, then corrected for air drag back to the release point."
)


def _speed_metric(**kw: object) -> MetricEstimate:
    base = dict(
        key="ball_release_speed_kph",
        label="Ball release speed (from video)",
        unit="km/h",
        interval_type="analytical_uncertainty",
        phase="ball",
        plain_label="Ball speed at release",
        joints=[],
        definition_note=_SPEED_DEFINITION,
        empirical_reference="Elite male fast bowlers: about 130 to 150 km/h (36 to 42 m/s).",
        literature_source="Worthington et al. (2013)",
    )
    base.update(kw)
    return MetricEstimate(**base)  # type: ignore[arg-type]


def _suppressed_speed_estimate(reason: str) -> OpticalBallSpeedResult:
    return OpticalBallSpeedResult(
        metric=_speed_metric(
            value=None,
            ci_low=None,
            ci_high=None,
            observability=ObservabilityGrade.UNMEASURABLE,
            suppressed=True,
            suppression_reason=reason,
            interval_basis="Not measured.",
        )
    )


def _gate_reason(audit: VideoAudit, cal: PitchCalibration, events: DeliveryEvents) -> Optional[str]:
    if not events.is_complete_delivery:
        return "No complete overhead release was found in this clip, so ball speed is not measured."
    if audit.timebase_unreliable:
        return f"Video timing is edited, frozen or irregular ({audit.timebase_status}); ball speed needs reliable frame times."
    if audit.fps < 115.0:
        return f"Ball speed needs at least 120 fps; this clip is {audit.fps:.0f} fps."
    if not cal.is_metric_calibrated or cal.is_panning_camera:
        return "Ball speed needs a still camera with the pitch markings or stumps calibrated."
    sin_az = abs(math.sin(math.radians(cal.azimuth_deg)))
    if sin_az < 0.70:
        return (
            f"Ball speed from one camera needs a side-on view (60 to 120 deg); this camera is at {cal.azimuth_deg:.0f} deg. "
            "For a behind-the-bowler phone, mark the bounce in the Ball tab instead."
        )
    return None


def estimate_ball_release_speed_from_world_points(
    times_s: np.ndarray,
    pts_world_xy: np.ndarray,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    wrist_depth_sigma_m: Optional[float] = None,
    t_release_s: Optional[float] = None,
) -> OpticalBallSpeedResult:
    """Gate and fit optical ballistic speed from calibrated release-plane ball positions, then correct for drag.

    `t_release_s` is the release time on the same clock as `times_s` (default: the first ball time).
    """
    reason = _gate_reason(audit, cal, events)
    if reason is not None:
        return _suppressed_speed_estimate(reason)

    az_rad = math.radians(cal.azimuth_deg)
    sin_az = abs(math.sin(az_rad))
    cos_az = abs(math.cos(az_rad))
    cam_pos = np.asarray(cal.camera_position_world_m, dtype=np.float64)
    cam_dist = max(float(np.linalg.norm(cam_pos)), 3.0)
    # Release-plane depth: the ball is assumed to fly in the vertical plane through the wrist at release; the
    # wrist's depth sigma (default 0.22 m for one camera) over the camera distance is the relative scale error.
    sig_z = float(wrist_depth_sigma_m) if wrist_depth_sigma_m is not None else 0.22
    depth_rel_sigma = max(0.02, sig_z / cam_dist)
    # A ball line up to 3.5 deg across the pitch shortens the in-plane track by cot(az) tan(3.5 deg).
    azimuth_rel_sigma = (cos_az / max(sin_az, 1e-4)) * math.tan(math.radians(3.5))

    speed_kph, sig_kph, n_inl, rmse_m, mask = fit_ballistic_speed_ransac(
        times_s,
        pts_world_xy,
        depth_rel_sigma=depth_rel_sigma,
        azimuth_rel_sigma=azimuth_rel_sigma,
    )
    if speed_kph is None or sig_kph is None:
        return _suppressed_speed_estimate(
            f"Only {n_inl} ball positions lined up after release; at least 4 are needed for a speed."
        )
    t_rel = float(times_s[0]) if t_release_s is None else float(t_release_s)
    t_mid = float(np.mean(np.asarray(times_s, dtype=np.float64)[mask]))
    v_fit = speed_kph / 3.6
    v0, sig_drag = drag_corrected_release_speed(v_fit, v_fit * max(t_mid - t_rel, 0.0))
    speed0_kph = v0 * 3.6
    sig_clip = math.hypot(sig_kph * (v0 / max(v_fit, 1e-6)), sig_drag * 3.6)
    if sig_clip > SPEED_SUPPRESS_SIGMA_KMH:
        return _suppressed_speed_estimate(
            f"Ball speed is too uncertain on this clip (about +-{1.96 * sig_clip:.0f} km/h); the limit is "
            f"+-{1.96 * SPEED_SUPPRESS_SIGMA_KMH:.0f} km/h."
        )
    sig_tot, basis = apply_accuracy_floor("ball_release_speed_kph", sig_clip)
    v_r = round(speed0_kph, 1)
    view = ObservabilityGrade.HIGH if sin_az >= 0.9 else ObservabilityGrade.MODERATE
    inlier_pts = [
        (round(float(times_s[i]), 4), round(float(pts_world_xy[i, 0]), 3), round(float(pts_world_xy[i, 1]), 3), 0.0)
        for i in range(len(times_s))
        if mask[i]
    ]
    return OpticalBallSpeedResult(
        metric=_speed_metric(
            value=v_r,
            ci_low=min(round(max(0.0, speed0_kph - 1.96 * sig_tot), 1), v_r),
            ci_high=max(round(speed0_kph + 1.96 * sig_tot, 1), v_r),
            sigma_total=round(sig_tot, 2),
            sigma_floor=uncertainty_fields("ball_release_speed_kph", sig_clip)["sigma_floor"],
            sigma_random=round(sig_clip, 2),
            sigma_calibration=round(sig_kph, 2),
            sigma_epistemic=round(sig_drag * 3.6, 2),
            observability=grade_for_sigma("ball_release_speed_kph", sig_tot, view, audit.blur_grade, "km/h"),
            suppressed=False,
            moment_frame=int(events.br.frame_idx),
            interval_basis=(
                f"{basis}; includes fit scatter, release-plane depth ({100 * depth_rel_sigma:.1f}%), cross-pitch angle "
                f"({100 * azimuth_rel_sigma:.1f}%) and the drag range (Cd 0.4 to 0.5)."
            ),
        ),
        optical_br_frame=events.br.frame_float,
        inlier_points_world_m=inlier_pts,
        ransac_inliers=n_inl,
        fit_residual_m=round(rmse_m, 4) if rmse_m is not None else None,
    )


def _bowler_box(j2: np.ndarray, pad_frac: float = 0.15) -> Optional[Tuple[float, float, float, float]]:
    ok = np.all(np.isfinite(j2), axis=1)
    if int(ok.sum()) < 4:
        return None
    pts = j2[ok]
    x0, y0 = pts.min(axis=0)
    x1, y1 = pts.max(axis=0)
    px, py = pad_frac * (x1 - x0), pad_frac * (y1 - y0)
    return float(x0 - px), float(y0 - py), float(x1 + px), float(y1 + py)


def estimate_ball_release_speed_frames(
    grays: Sequence[np.ndarray],
    frame_indices: Sequence[int],
    joints2d_px: np.ndarray,
    joints_world_m: np.ndarray,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    roi_size: int = 384,
    wrist_unc_m: Optional[float] = None,
) -> OpticalBallSpeedResult:
    """Pixel-level optical speed from decoded greyscale frames (`frame_indices` are processed-frame indices).

    Background: per-pixel temporal median over frames where the pixel is not covered by the bowler's padded
    skeleton box; a second pass also leaves out the first pass's ball candidates. Detection masks the bowling
    forearm and hand capsule so the follow-through arm is never fitted as the ball.
    """
    reason = _gate_reason(audit, cal, events)
    if reason is not None:
        return _suppressed_speed_estimate(reason)
    if len(grays) < 6 or len(grays) != len(frame_indices):
        return _suppressed_speed_estimate("Not enough frames after release to follow the ball.")

    n = joints2d_px.shape[0]
    is_right = bowling_arm == BowlingArm.RIGHT
    wri_i = JOINT_IDX["rwri" if is_right else "lwri"]
    elb_i = JOINT_IDX["relb" if is_right else "lelb"]
    times_all = processed_frame_times(audit) if audit.num_frames == n else np.arange(n) / max(audit.fps, 1.0)

    h_img, w_img = grays[0].shape[:2]
    sx_vid = w_img / float(max(int(audit.width or w_img), 1))
    sy_vid = h_img / float(max(int(audit.height or h_img), 1))

    K = np.asarray(cal.camera_matrix_K, dtype=np.float64).reshape(3, 3)
    K_inv = np.linalg.inv(K)
    R = np.asarray(cal.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
    t = np.asarray(cal.translation_t, dtype=np.float64).reshape(3)
    wri_world_br = joints_world_m[events.br.frame_idx, wri_i]
    z_plane = float(wri_world_br[2])

    uv_start = _project_world_point(wri_world_br, K, R, t)
    uv_end = _project_world_point(wri_world_br + np.array([3.2, -0.35, 0.0], dtype=np.float64), K, R, t)
    if uv_start is None:
        wri_uv = joints2d_px[events.br.frame_idx, wri_i]
        uv_start = (float(wri_uv[0]), float(wri_uv[1]))
    if uv_end is None:
        uv_end = (uv_start[0] + roi_size, uv_start[1])

    u0_v, v0_v = uv_start[0] * sx_vid, uv_start[1] * sy_vid
    u1_v, v1_v = uv_end[0] * sx_vid, uv_end[1] * sy_vid
    pad_x = max(80, int(round(0.22 * roi_size * sx_vid)))
    pad_y = max(120, int(round(0.45 * roi_size * sy_vid)))
    x0 = max(0, int(math.floor(min(u0_v, u1_v) - pad_x)))
    x1 = min(w_img, int(math.ceil(max(u0_v, u1_v) + pad_x)))
    y0 = max(0, int(math.floor(min(v0_v, v1_v) - pad_y)))
    y1 = min(h_img, int(math.ceil(max(v0_v, v1_v) + pad_y)))
    if (x1 - x0) < 64 or (y1 - y0) < 64:
        return _suppressed_speed_estimate("The ball's flight path falls outside the picture.")

    crops = np.stack([g[y0:y1, x0:x1].astype(np.float32) for g in grays], axis=0)
    ch, cw = crops.shape[1:]
    arm_mask_rad = max(20, int(round(0.025 * max(w_img, h_img))))

    # Bowler exclusion for the background (whole padded skeleton box per frame, in crop coordinates)
    bowler_excl = np.zeros(crops.shape, dtype=bool)
    arm_masks: List[Optional[np.ndarray]] = []
    for k_i, rel_f in enumerate(frame_indices):
        rf = min(int(rel_f), n - 1)
        box = _bowler_box(joints2d_px[rf])
        if box is not None:
            bx0 = int(max(0, math.floor(box[0] * sx_vid - x0)))
            by0 = int(max(0, math.floor(box[1] * sy_vid - y0)))
            bx1 = int(min(cw, math.ceil(box[2] * sx_vid - x0)))
            by1 = int(min(ch, math.ceil(box[3] * sy_vid - y0)))
            if bx1 > bx0 and by1 > by0:
                bowler_excl[k_i, by0:by1, bx0:bx1] = True
        w_pt = joints2d_px[rf, wri_i]
        e_pt = joints2d_px[rf, elb_i]
        if np.all(np.isfinite(w_pt)) and np.all(np.isfinite(e_pt)):
            wx = int(round(float(w_pt[0]) * sx_vid - x0))
            wy = int(round(float(w_pt[1]) * sy_vid - y0))
            ex = int(round(float(e_pt[0]) * sx_vid - x0))
            ey = int(round(float(e_pt[1]) * sy_vid - y0))
            hx = int(round(wx + 0.35 * (wx - ex)))
            hy = int(round(wy + 0.35 * (wy - ey)))
            am = np.ones((ch, cw), dtype=np.uint8)
            cv2.line(am, (ex, ey), (hx, hy), 0, thickness=2 * arm_mask_rad)
            cv2.circle(am, (wx, wy), arm_mask_rad + 6, 0, -1)
            arm_masks.append(am)
        else:
            arm_masks.append(None)

    def _background(excl: np.ndarray) -> np.ndarray:
        stack = np.where(excl, np.nan, crops)
        with warnings.catch_warnings():
            # Pixels covered by the bowler in every frame are all-NaN; they fall back to the plain median below.
            warnings.simplefilter("ignore", RuntimeWarning)
            bg = np.nanmedian(stack, axis=0)
        plain = np.median(crops, axis=0)
        return np.where(np.isfinite(bg), bg, plain)

    def _detect(bg: np.ndarray) -> List[Tuple[int, float, float, np.ndarray]]:
        found: List[Tuple[int, float, float, np.ndarray]] = []
        br_k = int(np.searchsorted(np.asarray(frame_indices), events.br.frame_idx))
        for k_i in range(max(br_k, 1), len(crops)):
            diff = np.abs(crops[k_i] - bg)
            if arm_masks[k_i] is not None:
                diff = diff * arm_masks[k_i]
            thresh = max(18.0, float(np.percentile(diff, 99.4)))
            bw = (diff >= thresh).astype(np.uint8) * 255
            n_cc, _, stats, cents = cv2.connectedComponentsWithStats(bw, 8)
            best: Optional[Tuple[float, float, float, np.ndarray]] = None
            best_score = -1.0
            for c_i in range(1, n_cc):
                area = int(stats[c_i, cv2.CC_STAT_AREA])
                bw_c = int(stats[c_i, cv2.CC_STAT_WIDTH])
                bh_c = int(stats[c_i, cv2.CC_STAT_HEIGHT])
                if not (6 <= area <= 900):
                    continue
                aspect = max(bw_c, bh_c) / max(min(bw_c, bh_c), 1)
                if aspect > 5.5:
                    continue
                cx_c, cy_c = float(cents[c_i, 0]), float(cents[c_i, 1])
                u_orig = (x0 + cx_c) / max(sx_vid, 1e-6)
                v_orig = (y0 + cy_c) / max(sy_vid, 1e-6)
                pw = _ray_to_release_plane_world((u_orig, v_orig), K_inv, R, t, z_plane)
                if pw is None or pw[0] < wri_world_br[0] + 0.05:
                    continue
                sc = float(diff[int(cy_c), int(cx_c)]) / max(aspect, 1.0)
                if sc > best_score:
                    best_score = sc
                    best = (cx_c, cy_c, float(np.sqrt(area / math.pi)), pw)
            if best is not None:
                found.append((k_i, best[0], best[1], best[3]))
        return found

    pass1 = _detect(_background(bowler_excl))
    excl2 = bowler_excl.copy()
    yy, xx = np.mgrid[0:ch, 0:cw]
    for k_i, cx_c, cy_c, _ in pass1:
        excl2[k_i] |= (xx - cx_c) ** 2 + (yy - cy_c) ** 2 <= 12.0**2
    dets = _detect(_background(excl2))

    if len(dets) < 4:
        return _suppressed_speed_estimate(
            f"The ball was found in only {len(dets)} frames after release; at least 4 are needed for a speed."
        )
    det_t = np.array([float(times_all[min(int(frame_indices[k_i]), n - 1)]) for k_i, _, _, _ in dets])
    det_xy = np.array([[float(pw[0]), float(pw[1])] for _, _, _, pw in dets])
    t_rel = float(np.interp(events.br.frame_float, np.arange(n, dtype=np.float64), times_all))
    return estimate_ball_release_speed_from_world_points(
        det_t, det_xy, audit, cal, events, wrist_depth_sigma_m=wrist_unc_m, t_release_s=t_rel
    )


def estimate_ball_release_speed_video(
    video_path: str | Path,
    joints2d_px: np.ndarray,
    joints_world_m: np.ndarray,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    roi_size: int = 384,
    wrist_unc_m: Optional[float] = None,
) -> OpticalBallSpeedResult:
    """Decode the frames around release and run `estimate_ball_release_speed_frames`."""
    reason = _gate_reason(audit, cal, events)
    if reason is not None:
        return _suppressed_speed_estimate(reason)

    n = joints2d_px.shape[0]
    src_map = audit.source_frame_indices if (audit.source_frame_indices and len(audit.source_frame_indices) == n) else list(range(n))
    f_start = max(0, events.br.frame_idx - 2)
    f_end = min(n - 1, events.br.frame_idx + 12)
    if f_end - f_start < 5:
        return _suppressed_speed_estimate("Fewer than 5 frames after release; the clip ends too soon to follow the ball.")

    rel_needed = list(range(f_start, f_end + 1))
    abs_needed = [int(src_map[i]) for i in rel_needed]
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return _suppressed_speed_estimate("The video could not be opened to follow the ball.")
    cap.set(cv2.CAP_PROP_POS_FRAMES, abs_needed[0])
    decoded: Dict[int, np.ndarray] = {}
    need_set = set(abs_needed)
    for f_abs in range(abs_needed[0], abs_needed[-1] + 1):
        ok, img = cap.read()
        if not ok or img is None:
            break
        if f_abs in need_set:
            decoded[f_abs] = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    cap.release()

    keep = [(r, a) for r, a in zip(rel_needed, abs_needed) if a in decoded]
    if len(keep) < 6:
        return _suppressed_speed_estimate("The frames after release could not be decoded.")
    return estimate_ball_release_speed_frames(
        [decoded[a] for _, a in keep],
        [r for r, _ in keep],
        joints2d_px,
        joints_world_m,
        audit,
        cal,
        events,
        bowling_arm=bowling_arm,
        roi_size=roi_size,
        wrist_unc_m=wrist_unc_m,
    )
