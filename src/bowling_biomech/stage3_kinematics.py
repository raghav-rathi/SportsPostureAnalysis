"""Stage 3: Anatomically Grounded 3D Fast-Bowling Kinematics Extractor.

Fixes EXP-007 and the v6 science audit:
  - B5: Local front-foot ground reference `[FFC, BR]` for `release_height_m` (bowling-hand height at release,
        measured at the wrist) + explicit `ft_disp_x_m` travel diagnostic.
  - B10: Rician/Jensen out-of-plane debiasing for near-180 deg straight knees (`front_knee_*`) using the exact
         relation E[phi_meas^2] = phi^2 + sigma_oop^2 (no tuning factor), and 10 Hz filtering on transverse
         pelvis/shoulder yaw.
  - N10: `peak_arm_angular_vel_dps` is the 3D swing rate of the humerus direction |u x du/dt|, not a planar
         projection. `segment_long_axis_angular_velocity_dps` gives pelvis and thorax angular velocity about
         their own long axes from full 3D segment frames.
  - N16 / B13: `thorax_lat_flex_*` is a joint-style angle of the trunk relative to the pelvis (hip line), so a
         pitch-heading error does not enter it.
  - N15: Stride length uses ground-plane casts of the planted heels when the caller supplies them.
  - Stature: `estimate_stature_m` returns the skeleton stature with its 1-sigma (body proportions plus the
         noise inflation of segment lengths), so ratios to it can carry the stature uncertainty.
  - B18: Anchors `shoulder_yaw_deg` at BFC to the nearest 360-deg branch of `pelvis_yaw_deg` so
         lines straddling 90 deg never produce `-354 deg` hip-shoulder separation.
  - Section 6: `classify_action_portus` uses the AIS cutoffs (`<210` side-on, `210-240` semi-open,
               `>240` front-on, `>=30` SCR or BFC separation = mixed).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from typing import Dict, List, Optional, Tuple

import numpy as np
from scipy.signal import savgol_filter

from .constants import JOINT_IDX
from .schemas import BowlerActionClass, BowlingArm, DeliveryEvents
from .stage2_event_spotting import smooth_trajectory

# Relative 1-sigma of the skeleton-estimated stature from the pose model's body-proportion (limb-length) error.
# A proportion error is scale-free, so it does not cancel in a ratio to the same skeleton. 5% is the limb-length
# stress level of the v6 science audit (N4). It agrees with Thakkar & Farid (2021), "On the Feasibility of 3D
# Model-Based Forensic Height and Weight Estimation", CVPR Workshops, Fig. 4d: with scale removed by point
# registration, the height error of a fitted SMPL-X body in action poses reaches a mean absolute 3.7% at camera
# elevations up to 36 deg, which is sigma = sqrt(pi / 2) * 3.7% = 4.6% for a normal error.
STATURE_ESTIMATE_REL = 0.05
# Vertex above the head joint plus ankle joint above the sole, added to the summed joint-centre segments (m).
_STATURE_HEAD_FOOT_M = 0.25
# Self-reported body height error (1-sigma, m) when the bowler's profile height is used instead of the estimate.
PROFILE_HEIGHT_SIGMA_M = 0.01


@dataclass
class KinematicsResult:
    scalars: Dict[str, float]
    local_rates_per_sec: Dict[str, float]
    metric_joint_uncertainties_m: Dict[str, Tuple[float, ...]]
    metric_joints_in_frame: Dict[str, bool]
    action_class: BowlerActionClass
    series: Dict[str, np.ndarray]
    estimated_stature_m: float
    # 1-sigma of the skeleton-estimated stature (m), see `estimate_stature_m`
    estimated_stature_sigma_m: float
    # Full trajectory context passed to Stage 4 for exact Jacobian, timing, & calibration propagation
    joints_world_smoothed: Optional[np.ndarray] = None
    joint_uncertainties_array: Optional[np.ndarray] = None
    interp_gap_frames: Optional[np.ndarray] = None
    bowling_arm: BowlingArm = BowlingArm.RIGHT
    fps: float = 120.0
    events: Optional[DeliveryEvents] = None
    ft_disp_x_m: float = 0.0
    savgol_window_s: float = 0.05
    joint_uncertainties_m: Dict[str, float] = field(default_factory=dict)
    # "ground_plane_cast" when stride came from heels cast onto the calibrated pitch plane, else "pose_model_joints"
    planted_feet_source: str = "pose_model_joints"
    # True for a metric when one of its event frames (+-1) lies in a long tracking gap (pose filled in, not seen)
    metric_long_gap: Dict[str, bool] = field(default_factory=dict)
    long_gap_mask: Optional[np.ndarray] = None


def _interp_frame(arr: np.ndarray, frame_float: float) -> np.ndarray:
    """Linearly interpolate a (T, ...) array at fractional frame index."""
    n = arr.shape[0]
    f = float(np.clip(frame_float, 0.0, max(n - 1, 0)))
    i0 = int(math.floor(f))
    i1 = min(i0 + 1, n - 1)
    alpha = f - i0
    return (1.0 - alpha) * arr[i0] + alpha * arr[i1]


def _internal_joint_angle_deg(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> np.ndarray:
    """Compute internal 3D angle ABC in degrees (180 = fully straight limb)."""
    v1 = a - b
    v2 = c - b
    n1 = np.linalg.norm(v1, axis=-1, keepdims=True)
    n2 = np.linalg.norm(v2, axis=-1, keepdims=True)
    cos_ang = np.sum(v1 * v2, axis=-1) / np.maximum((n1 * n2).squeeze(-1), 1e-8)
    return np.degrees(np.arccos(np.clip(cos_ang, -1.0, 1.0)))


def _angle_between_vectors_deg(v1: np.ndarray, v2: np.ndarray) -> np.ndarray:
    """Compute 3D angle between vector sequences v1 and v2 (180 = aligned straight)."""
    n1 = np.linalg.norm(v1, axis=-1, keepdims=True)
    n2 = np.linalg.norm(v2, axis=-1, keepdims=True)
    cos_ang = np.sum(v1 * v2, axis=-1) / np.maximum((n1 * n2).squeeze(-1), 1e-8)
    return np.degrees(np.arccos(np.clip(cos_ang, -1.0, 1.0)))


def _debias_near_straight_angle_deg(
    theta_meas_deg: float,
    pa: np.ndarray,
    pb: np.ndarray,
    pc: np.ndarray,
    cov_a: np.ndarray,
    cov_b: np.ndarray,
    cov_c: np.ndarray,
) -> float:
    """Rician/Jensen out-of-plane debiasing for 3-point internal angles near 180 deg (EXP-007 B10).

    In 3D, out-of-plane noise perpendicular to the flexion plane strictly adds in quadrature to the
    supplement phi = 180 - theta: E[phi_meas^2] ~= phi_true^2 + sigma_oop^2.
    """
    u = pa - pb
    w = pc - pb
    l1 = max(float(np.linalg.norm(u)), 0.15)
    l2 = max(float(np.linalg.norm(w)), 0.15)
    u_hat = u / l1
    w_hat = w / l2
    n_vec = np.cross(u_hat, w_hat)
    n_norm = float(np.linalg.norm(n_vec))
    if n_norm < 1e-4:
        # Almost collinear: pick arbitrary unit vector orthogonal to u_hat (camera depth direction dominates)
        ref = np.array([0.0, 0.0, 1.0]) if abs(u_hat[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
        n_hat = np.cross(u_hat, ref)
        n_hat /= max(float(np.linalg.norm(n_hat)), 1e-6)
    else:
        n_hat = n_vec / n_norm

    g_a = -n_hat / l1
    g_b = (1.0 / l1 + 1.0 / l2) * n_hat
    g_c = -n_hat / l2
    var_rad = float(g_a @ cov_a @ g_a + g_b @ cov_b @ g_b + g_c @ cov_c @ g_c)
    sigma_oop_deg = min(math.degrees(math.sqrt(max(var_rad, 0.0))), 12.0)

    phi_meas = max(0.0, 180.0 - theta_meas_deg)
    # E[phi_meas^2] ~= phi_true^2 + sigma_oop^2 for a 2-D out-of-plane error (Rice distribution second moment),
    # so the unbiased estimate of phi^2 subtracts the full sigma_oop^2.
    phi_corr = math.sqrt(max(phi_meas * phi_meas - sigma_oop_deg * sigma_oop_deg, 0.0))
    return float(np.clip(180.0 - phi_corr, 0.0, 180.0))


def estimate_stature_m(j: np.ndarray, unc: np.ndarray) -> Tuple[float, float]:
    """Bowler stature from median SMPL-24 segment lengths, and its 1-sigma (m).

    Stature = pelvis-to-mid-hip gap + thigh + shank + pelvis-to-neck + neck-to-head + 0.25 m, clipped to
    [1.40, 2.20] m. `unc` (T, 24) is the stated per-joint RMS 3D error. The 1-sigma combines in quadrature:
      - body proportions: STATURE_ESTIMATE_REL * stature;
      - noise inflation of the segment lengths: a length between two noisy joints is biased long, because
        E|d + e|^2 = |d|^2 + tr(C_a + C_b) and tr(C) = u^2 when u is a joint's RMS 3D error. A segment of median
        measured length L then reads long by L - sqrt(max(L^2 - u_a^2 - u_b^2, 0)), u being the median over
        frames (the mid-hip takes the mean u^2 of the two hips, the fully correlated bound). The inflations share
        one sign, so they add linearly. Smoothing removes part of white noise but not noise correlated over the
        filter span, so the full stated u gives an upper bound, which is carried as one sigma.
    """
    def _u2(name: str) -> float:
        return float(np.median(unc[:, JOINT_IDX[name]])) ** 2

    mid_hip = 0.5 * (j[:, JOINT_IDX["lhip"]] + j[:, JOINT_IDX["rhip"]])
    u2_mid = 0.5 * (_u2("lhip") + _u2("rhip"))
    segments = (
        (j[:, JOINT_IDX["pelv"]] - mid_hip, _u2("pelv") + u2_mid),
        (j[:, JOINT_IDX["lhip"]] - j[:, JOINT_IDX["lkne"]], _u2("lhip") + _u2("lkne")),
        (j[:, JOINT_IDX["lkne"]] - j[:, JOINT_IDX["lank"]], _u2("lkne") + _u2("lank")),
        (j[:, JOINT_IDX["neck"]] - j[:, JOINT_IDX["pelv"]], _u2("neck") + _u2("pelv")),
        (j[:, JOINT_IDX["head"]] - j[:, JOINT_IDX["neck"]], _u2("head") + _u2("neck")),
    )
    raw = _STATURE_HEAD_FOOT_M
    inflation = 0.0
    for d, u2 in segments:
        length = float(np.median(np.linalg.norm(d, axis=1)))
        raw += length
        inflation += length - math.sqrt(max(length * length - u2, 0.0))
    stature = float(np.clip(raw, 1.40, 2.20))
    return stature, math.hypot(STATURE_ESTIMATE_REL * stature, inflation)


def _transverse_alignment_deg(
    left_pt: np.ndarray,
    right_pt: np.ndarray,
    is_right_arm: bool,
    ref_idx: int = 0,
    anchor_target_deg: Optional[float] = None,
) -> np.ndarray:
    """Compute unwrapped Portus (2001/2004) / AIS transverse alignment in degrees relative to +X pitch axis.

    Right-handed Pitch World (+X down pitch, +Y up, +Z = bowler's right when facing +X):
      - Front-On (270 deg): chest faces +X => lr = right - left = (0, 0, +w)
      - Right-arm Side-On (180 deg): left shoulder points +X => lr = (-w, 0, 0)
      - Left-arm Side-On (180 deg): right shoulder points +X => lr = (+w, 0, 0)
    If `anchor_target_deg` is provided, anchors `deg[ref_idx]` to the nearest 360-deg branch around
    `anchor_target_deg` (fixes EXP-007 B18 `-354 deg` pelvis-shoulder wrap straddle!).
    """
    sign_arm = 1.0 if is_right_arm else -1.0
    lr = right_pt - left_pt
    rad_raw = np.arctan2(sign_arm * lr[:, 0], lr[:, 2])
    rad_unwrapped = np.unwrap(rad_raw)
    deg = 270.0 + np.degrees(rad_unwrapped)
    idx_safe = int(np.clip(ref_idx, 0, len(deg) - 1))
    if anchor_target_deg is not None:
        shift = 360.0 * round((float(deg[idx_safe]) - float(anchor_target_deg)) / 360.0)
    else:
        # Branch cut at [60, 420) deg (centered on 240 deg, midpoint of cricket [150, 330] actions)
        shift = 360.0 * math.floor((float(deg[idx_safe]) - 60.0) / 360.0)
    return deg - shift


def classify_action_portus(
    shoulder_bfc_deg: float,
    pelvis_bfc_deg: float,
    scr_deg: float,
) -> BowlerActionClass:
    """Published Portus et al. (2001/2004) / AIS fast-bowling action classification.

    Cutoffs from Portus et al. (2001) ISBS / AIS convention:
      - Mixed: SCR >= 30 deg OR |shoulder_bfc - pelvis_bfc| >= 30 deg (wrapped mod 360)
      - Side-On: shoulder_bfc < 210 deg
      - Semi-Open: 210 deg <= shoulder_bfc <= 240 deg
      - Front-On: shoulder_bfc > 240 deg
    """
    sep_bfc = abs(((pelvis_bfc_deg - shoulder_bfc_deg + 180.0) % 360.0) - 180.0)
    if scr_deg >= 30.0 or sep_bfc >= 30.0:
        return BowlerActionClass.MIXED
    if shoulder_bfc_deg < 210.0:
        return BowlerActionClass.SIDE_ON
    if shoulder_bfc_deg <= 240.0:
        return BowlerActionClass.SEMI_OPEN
    return BowlerActionClass.FRONT_ON


# Monocular depth error relative to image-plane error. "The mean absolute depth error is approximately two to
# three times greater than the mean absolute horizontal and vertical errors for all pose estimators
# investigated" (Assessment of monocular human pose estimation models for clinical movement analysis,
# Scientific Reports 2025, https://pmc.ncbi.nlm.nih.gov/articles/PMC12589393/). We use the midpoint, 2.5.
DEPTH_TO_IMAGE_PLANE_ERROR_RATIO = 2.5


def joint_world_cov(R_w2c: np.ndarray, u_j: float, is_dual_orthogonal: bool = False) -> np.ndarray:
    """3x3 Pitch World covariance of one joint position from the pose model's per-joint uncertainty.

    `u_j` is read as the RMS 3D position error in metres (the pose model's per-joint uncertainty output;
    interpolated-gap inflation is already applied upstream in Stage 2). It is split into two image-plane
    axes and the camera ray with sigma_ray = DEPTH_TO_IMAGE_PLANE_ERROR_RATIO * sigma_plane, so that
    2 * sigma_plane^2 + sigma_ray^2 = u_j^2. Two orthogonal views remove the depth excess, so the fused
    case is isotropic with the same total, u_j / sqrt(3) per axis. No scale or blur factor is applied:
    the scale of `u_j` itself is unvalidated on bowling video, which is why Stage 4 adds literature
    accuracy floors in quadrature.
    """
    u = max(float(u_j), 0.0)
    if is_dual_orthogonal:
        s = u / math.sqrt(3.0)
        return np.eye(3) * (s * s)
    k = DEPTH_TO_IMAGE_PLANE_ERROR_RATIO
    s_plane = u / math.sqrt(2.0 + k * k)
    s_ray = k * s_plane
    cov_cam = np.diag([s_plane * s_plane, s_plane * s_plane, s_ray * s_ray])
    return R_w2c.T @ cov_cam @ R_w2c


def trunk_side_bend_rel_pelvis_deg(
    pelv: np.ndarray,
    neck: np.ndarray,
    lhip: np.ndarray,
    rhip: np.ndarray,
    sign_arm: float,
) -> np.ndarray:
    """Trunk side bend relative to the pelvis (joint-style coronal angle), in degrees.

    The angle between the pelvis-to-neck line and the plane perpendicular to the hip line:
    asin(s . m / (|s| |m|)) with s = neck - pelv and m = rhip - lhip. Positive means the trunk leans toward
    the non-bowling side. It uses only body points, so a pitch-heading or gravity error does not enter it,
    and trunk flexion or axial rotation about the hip line leaves it unchanged. Works on single points
    (shape (3,)) or sequences (shape (T, 3)).
    """
    s = np.asarray(neck, dtype=np.float64) - np.asarray(pelv, dtype=np.float64)
    m = np.asarray(rhip, dtype=np.float64) - np.asarray(lhip, dtype=np.float64)
    num = np.sum(s * m, axis=-1)
    den = np.maximum(np.linalg.norm(s, axis=-1) * np.linalg.norm(m, axis=-1), 1e-9)
    return np.degrees(np.arcsin(np.clip(-float(sign_arm) * num / den, -1.0, 1.0)))


def savgol_window_frames(window_s: float, fps: float, n: int) -> int:
    """Odd quadratic Savitzky-Golay window length (frames) spanning about `window_s`, limited to the series length."""
    win = max(5, 2 * int(round(0.5 * window_s * fps)) + 1)
    if win > n:
        win = n if (n % 2 == 1) else max(3, n - 1)
    return win


def savgol_derivative(arr: np.ndarray, fps: float, window_s: float = 0.05) -> Tuple[np.ndarray, float]:
    """First time derivative along axis 0 with a quadratic Savitzky-Golay filter.

    Returns `(derivative, effective_window_s)`. Falls back to central differences on very short series.
    """
    a = np.asarray(arr, dtype=np.float64)
    n = a.shape[0]
    win = savgol_window_frames(window_s, fps, n)
    if win >= 5 and n >= win:
        out = savgol_filter(a, window_length=win, polyorder=2, deriv=1, delta=1.0 / max(fps, 1.0), axis=0)
        return out, float(win - 1) / max(fps, 1.0)
    return np.gradient(a, axis=0) * max(fps, 1.0), 2.0 / max(fps, 1.0)


def savgol_derivative_noise_gain(window_s: float, fps: float) -> float:
    """Noise gain of the quadratic Savitzky-Golay first derivative (1/s per unit of input noise).

    For a window of 2m+1 samples spaced dt, the derivative estimate is sum_k k*y_k / (dt * sum_k k^2), so
    independent per-sample noise sigma gives sigma / (dt * sqrt(sum_k k^2)), with
    sum_{k=-m}^{m} k^2 = m (m + 1) (2m + 1) / 3. Positive frame-to-frame error correlation lowers the
    variance of a difference-weighted sum, so this independent-noise gain is an upper bound for it and
    needs no fitted correlation time.
    """
    m = max(1, int(round(0.5 * float(window_s) * float(fps))))
    sum_k2 = m * (m + 1) * (2 * m + 1) / 3.0
    return float(fps) / math.sqrt(sum_k2)


def _savgol_smooth(arr: np.ndarray, fps: float, window_s: float) -> Tuple[np.ndarray, float]:
    """Quadratic Savitzky-Golay smoothing along axis 0 (no differentiation). Returns `(smoothed, window_s)`."""
    a = np.asarray(arr, dtype=np.float64)
    n = a.shape[0]
    win = savgol_window_frames(window_s, fps, n)
    if win >= 5 and n >= win:
        return savgol_filter(a, window_length=win, polyorder=2, deriv=0, axis=0), float(win - 1) / max(fps, 1.0)
    return a.copy(), 2.0 / max(fps, 1.0)


def angular_rate_noise_gain(window_s: float, fps: float) -> float:
    """White-noise gain (1/s) of the angular-rate estimator used for segments and lines.

    The rate at frame i is the rotation between frames i-1 and i+1 divided by 2 dt, then smoothed with quadratic
    Savitzky-Golay coefficients s_k. That is a linear filter on the angle with coefficients
    g_j = (fps / 2) (s_{j-1} - s_{j+1}); independent per-frame angle noise sigma gives sigma * sqrt(sum g_j^2).
    Positive frame-to-frame correlation of the errors lowers this, so it is an upper bound for them.
    """
    from scipy.signal import savgol_coeffs

    win = savgol_window_frames(window_s, fps, 10**6)
    s = savgol_coeffs(win, 2) if win >= 5 else np.array([1.0])
    m = (len(s) - 1) // 2
    padded = np.concatenate([[0.0, 0.0], s, [0.0, 0.0]])  # index k + m + 2 holds s_k
    g = [0.5 * float(fps) * (padded[j + m + 1] - padded[j + m + 3]) for j in range(-m - 1, m + 2)]
    return math.sqrt(sum(v * v for v in g))


def _rotvec_from_matrices(Rd: np.ndarray) -> np.ndarray:
    """Axis-angle vectors (rad) of a stack of rotation matrices (T, 3, 3)."""
    tr = np.clip(0.5 * (np.trace(Rd, axis1=1, axis2=2) - 1.0), -1.0, 1.0)
    theta = np.arccos(tr)
    skew = 0.5 * np.stack([Rd[:, 2, 1] - Rd[:, 1, 2], Rd[:, 0, 2] - Rd[:, 2, 0], Rd[:, 1, 0] - Rd[:, 0, 1]], axis=1)
    s = np.sin(theta)
    scale = np.where(s > 1e-9, theta / np.maximum(s, 1e-12), 1.0)
    return skew * scale[:, None]


def chord_swing_rate_dps(prox: np.ndarray, dist: np.ndarray, fps: float, window_s: float = 0.05) -> Tuple[np.ndarray, float]:
    """3D swing rate (deg/s) of the line from `prox` to `dist` (the angular velocity perpendicular to it).

    The rotation of the unit direction from frame i-1 to i+1 (angle and axis u_{i-1} x u_{i+1}) over 2 dt gives an
    angular-velocity vector that is exact for a steady swing; it is then smoothed with quadratic Savitzky-Golay
    weights over about `window_s` and its length returned. Rotation about the line's own axis cannot be seen
    from two points and is not included. Translation of the whole body cancels (differences only). An
    uncompensated camera rotation still adds directly to it. Returns `(rate_dps, effective_window_s)`.
    """
    d = np.asarray(dist, dtype=np.float64) - np.asarray(prox, dtype=np.float64)
    u = d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
    n = u.shape[0]
    if n < 3:
        return np.zeros(n), 2.0 / max(fps, 1.0)
    a, b = np.vstack([u[:1], u[:-2], u[-2:-1]]), np.vstack([u[1:2], u[2:], u[-1:]])
    steps = np.array([1.0] + [2.0] * (n - 2) + [1.0])
    c = np.cross(a, b)
    s = np.linalg.norm(c, axis=1)
    ang = np.arctan2(s, np.sum(a * b, axis=1))
    w = c / np.maximum(s, 1e-12)[:, None] * (ang * fps / steps)[:, None]
    w_s, span = _savgol_smooth(w, fps, window_s)
    return np.degrees(np.linalg.norm(w_s, axis=1)), span


def segment_long_axis_angular_velocity_dps(
    lateral: np.ndarray,
    superior: np.ndarray,
    fps: float,
    window_s: float = 0.055,
) -> Tuple[np.ndarray, np.ndarray, float]:
    """Angular velocity of a 3D segment frame, and its component about the segment's own long axis.

    The frame is z = unit(lateral), y = superior made orthogonal to z, x = y cross z, with columns
    R(t) = [x y z] (segment to world). The world angular velocity at frame i is the axis-angle vector of
    R_{i+1} R_{i-1}^T over 2 dt (exact for a steady rotation), smoothed with quadratic Savitzky-Golay weights.
    Returns `(omega_world_dps (T, 3), omega_about_long_axis_dps (T,), effective_window_s)`, where the long-axis
    component is omega . y. For the pitch frame (+Y up) a positive long-axis value is a counter-clockwise
    turn seen from above.
    """
    z = np.asarray(lateral, dtype=np.float64)
    z = z / np.maximum(np.linalg.norm(z, axis=1, keepdims=True), 1e-9)
    y = np.asarray(superior, dtype=np.float64)
    y = y - np.sum(y * z, axis=1, keepdims=True) * z
    y = y / np.maximum(np.linalg.norm(y, axis=1, keepdims=True), 1e-9)
    x = np.cross(y, z)
    R = np.stack([x, y, z], axis=2)  # (T, 3, 3), columns are the segment axes in world coordinates
    n = R.shape[0]
    if n < 3:
        return np.zeros((n, 3)), np.zeros(n), 2.0 / max(fps, 1.0)
    Ra = np.concatenate([R[:1], R[:-2], R[-2:-1]])
    Rb = np.concatenate([R[1:2], R[2:], R[-1:]])
    steps = np.array([1.0] + [2.0] * (n - 2) + [1.0])
    omega = _rotvec_from_matrices(np.einsum("tij,tkj->tik", Rb, Ra)) * (fps / steps)[:, None]
    omega_s, span = _savgol_smooth(omega, fps, window_s)
    omega_dps = np.degrees(omega_s)
    return omega_dps, np.sum(omega_dps * y, axis=1), span


def apply_planted_stride(kin: KinematicsResult, planted_feet_world: Dict[str, np.ndarray]) -> KinematicsResult:
    """Copy of `kin` with stride taken from ground-plane heel casts, without re-running the kinematics.

    Use when the events are unchanged; with changed events re-run `extract_fast_bowling_kinematics` with
    `planted_feet_world` instead.
    """
    if planted_feet_world.get("rear_heel_bfc") is None or planted_feet_world.get("front_heel_ffc") is None:
        return kin
    stride = float(planted_feet_world["front_heel_ffc"][0] - planted_feet_world["rear_heel_bfc"][0])
    scalars = dict(kin.scalars)
    scalars["stride_length_m"] = stride
    scalars["stride_length_pct_stature"] = 100.0 * stride / max(kin.estimated_stature_m, 1.0)
    return replace(kin, scalars=scalars, planted_feet_source="ground_plane_cast")


def extract_fast_bowling_kinematics(
    joints_world: np.ndarray,
    events: DeliveryEvents,
    fps: float,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    joint_uncertainties_m: Optional[np.ndarray] = None,
    joint_in_frame: Optional[np.ndarray] = None,
    interp_gap_frames: Optional[np.ndarray] = None,
    camera_R_w2c: Optional[np.ndarray] = None,
    debias_near_straight: bool = True,
    planted_feet_world: Optional[Dict[str, np.ndarray]] = None,
    long_gap_mask: Optional[np.ndarray] = None,
) -> KinematicsResult:
    """Extract 3D fast-bowling kinematics with debiasing, local ground reference, & Jacobian context.

    `planted_feet_world` may carry `rear_heel_bfc` and `front_heel_ffc` (pitch-world points from the
    ground-plane cast in `stage3_release_profile`); when both are present the stride uses them instead of
    the pose model's ankle joints. `long_gap_mask` (T,) marks frames filled in across a long tracking gap;
    metrics whose event frames (+-1) touch one are flagged in `metric_long_gap`.
    """
    j = smooth_trajectory(joints_world, fps, cutoff_hz=min(16.0, 0.36 * fps))
    # Lower-bandwidth 10 Hz filtered copy strictly for pelvis/thorax transverse rotation (reduces extremum uplift)
    j_trans = smooth_trajectory(joints_world, fps, cutoff_hz=min(10.0, 0.30 * fps))
    n = j.shape[0]
    is_right = bowling_arm == BowlingArm.RIGHT
    sign_arm = 1.0 if is_right else -1.0

    f_hip_i = JOINT_IDX["lhip" if is_right else "rhip"]
    f_kne_i = JOINT_IDX["lkne" if is_right else "rkne"]
    f_ank_i = JOINT_IDX["lank" if is_right else "rank"]
    r_hip_i = JOINT_IDX["rhip" if is_right else "lhip"]
    r_kne_i = JOINT_IDX["rkne" if is_right else "lkne"]
    r_ank_i = JOINT_IDX["rank" if is_right else "lank"]
    b_sho_i = JOINT_IDX["rsho" if is_right else "lsho"]
    b_elb_i = JOINT_IDX["relb" if is_right else "lelb"]
    b_wri_i = JOINT_IDX["rwri" if is_right else "lwri"]
    nb_sho_i = JOINT_IDX["lsho" if is_right else "rsho"]
    nb_elb_i = JOINT_IDX["lelb" if is_right else "relb"]

    pelv = j[:, JOINT_IDX["pelv"]]
    lhip, rhip = j[:, JOINT_IDX["lhip"]], j[:, JOINT_IDX["rhip"]]
    neck = j[:, JOINT_IDX["neck"]]

    f_hip, f_kne, f_ank = j[:, f_hip_i], j[:, f_kne_i], j[:, f_ank_i]
    r_hip, r_kne, r_ank = j[:, r_hip_i], j[:, r_kne_i], j[:, r_ank_i]
    b_sho, b_elb, b_wri = j[:, b_sho_i], j[:, b_elb_i], j[:, b_wri_i]
    nb_sho, nb_elb = j[:, nb_sho_i], j[:, nb_elb_i]

    bfc_f = events.bfc.frame_float
    ffc_f = events.ffc.frame_float
    br_f = events.br.frame_float
    i_bfc = int(np.clip(round(bfc_f), 0, n - 1))
    i_ffc = int(np.clip(round(ffc_f), i_bfc, n - 1))
    i_br = int(np.clip(round(br_f), i_ffc, n - 1))

    # Continuous kinematic time-series
    front_knee_deg = _internal_joint_angle_deg(f_hip, f_kne, f_ank)
    # Note: trunk-to-thigh vector proxy (NOT 3D pelvis-to-thigh segment angle from Alway 2021)
    rear_hip_deg = _angle_between_vectors_deg(neck - pelv, r_kne - r_hip)
    bowling_elbow_deg = _internal_joint_angle_deg(b_sho, b_elb, b_wri)
    # Trunk forward inclination stays a pitch-frame angle (atan2 of the pelvis->neck line in the X-Y plane).
    spine_vec = neck - pelv
    trunk_flex_deg = np.degrees(np.arctan2(spine_vec[:, 0], np.maximum(spine_vec[:, 1], 1e-4)))
    # Trunk side bend relative to the pelvis (joint-style; heading-independent, N16 / B13)
    thorax_lat_flex_deg = trunk_side_bend_rel_pelvis_deg(pelv, neck, lhip, rhip, sign_arm)

    # Continuously unwrapped transverse alignments anchored TOGETHER at BFC (fixes B18 `-354 deg` wrap!)
    pelvis_yaw_deg = _transverse_alignment_deg(
        j_trans[:, JOINT_IDX["lhip"]], j_trans[:, JOINT_IDX["rhip"]], is_right, ref_idx=i_bfc
    )
    shoulder_yaw_deg = _transverse_alignment_deg(
        j_trans[:, JOINT_IDX["lsho"]],
        j_trans[:, JOINT_IDX["rsho"]],
        is_right,
        ref_idx=i_bfc,
        anchor_target_deg=float(pelvis_yaw_deg[i_bfc]),
    )
    hip_shoulder_sep_deg = pelvis_yaw_deg - shoulder_yaw_deg

    # Ipsilateral pelvic drop (front hip lower than rear hip in +Y -> positive drop)
    hip_lr = f_hip - r_hip
    pelvic_drop_deg = np.degrees(
        np.arctan2(r_hip[:, 1] - f_hip[:, 1], np.maximum(np.hypot(hip_lr[:, 0], hip_lr[:, 2]), 1e-4))
    )

    # Continuously unwrapped bowling-arm circumduction angle anchored at BR in [-45, +90]
    b_arm_vec = b_elb - b_sho
    b_arm_phi_raw = np.degrees(np.arctan2(b_arm_vec[:, 0], b_arm_vec[:, 1]))
    b_arm_phi_unwrap = np.degrees(np.unwrap(np.radians(b_arm_phi_raw)))
    br_phi = float(_interp_frame(b_arm_phi_unwrap, br_f))
    br_shift = 360.0 * math.floor((br_phi + 45.0) / 360.0)
    b_arm_phi_anchored = b_arm_phi_unwrap - br_shift

    # 3D humerus swing rate |u x du/dt| with a quadratic Savitzky-Golay derivative over ~50 ms (N10).
    b_arm_omega_dps, savgol_window_s = chord_swing_rate_dps(b_sho, b_elb, fps, window_s=0.05)

    # Non-bowling arm elevation above horizontal (+90 = straight up, 0 = horizontal)
    nb_arm_vec = nb_elb - nb_sho
    nb_arm_elev_deg = np.degrees(
        np.arctan2(nb_arm_vec[:, 1], np.maximum(np.hypot(nb_arm_vec[:, 0], nb_arm_vec[:, 2]), 1e-4))
    )

    # Local derivatives for diagnostics
    d_front_knee = np.abs(np.gradient(front_knee_deg) * fps)
    d_trunk_flex = np.abs(np.gradient(trunk_flex_deg) * fps)
    d_lat_flex = np.abs(np.gradient(thorax_lat_flex_deg) * fps)
    d_pelvis_yaw = np.abs(np.gradient(pelvis_yaw_deg) * fps)
    d_shoulder_yaw = np.abs(np.gradient(shoulder_yaw_deg) * fps)
    d_sep = np.abs(np.gradient(hip_shoulder_sep_deg) * fps)
    d_arm = np.abs(np.gradient(b_arm_phi_anchored) * fps)
    d_rear_hip = np.abs(np.gradient(rear_hip_deg) * fps)
    d_pelvic_drop = np.abs(np.gradient(pelvic_drop_deg) * fps)

    # Run-up speed: linear horizontal velocity across [BFC - 220 ms, BFC]
    r_start = max(0, int(math.floor(bfc_f - 0.22 * fps)))
    r_end = max(r_start + 1, min(n - 1, int(math.ceil(bfc_f))))
    if r_end > r_start:
        dt_run = (r_end - r_start) / max(fps, 1.0)
        runup_speed_mps = float((pelv[r_end, 0] - pelv[r_start, 0]) / max(dt_run, 1e-4))
    else:
        v_pelv_x = np.gradient(pelv[:, 0]) * fps
        runup_speed_mps = float(v_pelv_x[i_bfc])

    # Stride length: X_front(FFC) - X_rear(BFC), from ground-plane heel casts when supplied (N15)
    r_ank_bfc = _interp_frame(r_ank, bfc_f)
    f_ank_ffc = _interp_frame(f_ank, ffc_f)
    planted_src = "pose_model_joints"
    if (
        planted_feet_world is not None
        and planted_feet_world.get("rear_heel_bfc") is not None
        and planted_feet_world.get("front_heel_ffc") is not None
    ):
        stride_length_m = float(planted_feet_world["front_heel_ffc"][0] - planted_feet_world["rear_heel_bfc"][0])
        planted_src = "ground_plane_cast"
    else:
        stride_length_m = float(f_ank_ffc[0] - r_ank_bfc[0])

    # Key event scalar extractions (+ optional Rician out-of-plane debiasing on straight knees)
    fk_ffc = float(_interp_frame(front_knee_deg, ffc_f))
    fk_br = float(_interp_frame(front_knee_deg, br_f))
    unc_arr = (
        joint_uncertainties_m
        if (joint_uncertainties_m is not None and joint_uncertainties_m.shape[0] == n)
        else np.full((n, 24), 0.035, dtype=np.float64)
    )
    stature_m, stature_sigma_m = estimate_stature_m(j, unc_arr)
    stride_pct_stature = 100.0 * stride_length_m / max(stature_m, 1.0)
    if debias_near_straight and camera_R_w2c is not None and joint_uncertainties_m is not None:
        R_use = np.asarray(camera_R_w2c, dtype=np.float64)
        fk_ffc = _debias_near_straight_angle_deg(
            fk_ffc,
            _interp_frame(f_hip, ffc_f),
            _interp_frame(f_kne, ffc_f),
            _interp_frame(f_ank, ffc_f),
            joint_world_cov(R_use, float(_interp_frame(unc_arr[:, f_hip_i], ffc_f))),
            joint_world_cov(R_use, float(_interp_frame(unc_arr[:, f_kne_i], ffc_f))),
            joint_world_cov(R_use, float(_interp_frame(unc_arr[:, f_ank_i], ffc_f))),
        )
        fk_br = _debias_near_straight_angle_deg(
            fk_br,
            _interp_frame(f_hip, br_f),
            _interp_frame(f_kne, br_f),
            _interp_frame(f_ank, br_f),
            joint_world_cov(R_use, float(_interp_frame(unc_arr[:, f_hip_i], br_f))),
            joint_world_cov(R_use, float(_interp_frame(unc_arr[:, f_kne_i], br_f))),
            joint_world_cov(R_use, float(_interp_frame(unc_arr[:, f_ank_i], br_f))),
        )
    fk_change = fk_br - fk_ffc

    tf_ffc = float(_interp_frame(trunk_flex_deg, ffc_f))
    tf_br = float(_interp_frame(trunk_flex_deg, br_f))
    tf_delta = tf_br - tf_ffc

    lf_ffc = float(_interp_frame(thorax_lat_flex_deg, ffc_f))
    lf_br = float(_interp_frame(thorax_lat_flex_deg, br_f))

    pelv_bfc = float(_interp_frame(pelvis_yaw_deg, bfc_f))
    sho_bfc = float(_interp_frame(shoulder_yaw_deg, bfc_f))
    sep_bfc = float(_interp_frame(hip_shoulder_sep_deg, bfc_f))

    min_sho_stride = float(np.min(shoulder_yaw_deg[i_bfc : i_ffc + 1]))
    scr_deg = max(0.0, sho_bfc - min_sho_stride)
    max_sep_deg = float(np.max(hip_shoulder_sep_deg[i_bfc : i_br + 1]))

    delayed_arm_ffc = float(np.clip(-_interp_frame(b_arm_phi_anchored, ffc_f), 0.0, 260.0))

    rear_hip_bfc = float(_interp_frame(rear_hip_deg, bfc_f))
    pelvic_drop_ffc = float(_interp_frame(pelvic_drop_deg, ffc_f))
    nb_arm_elev_ffc = float(_interp_frame(nb_arm_elev_deg, ffc_f))

    i_br_post = min(n - 1, int(math.ceil(br_f + 0.02 * fps)))
    peak_arm_omega = float(np.max(np.abs(b_arm_omega_dps[i_ffc : i_br_post + 1])))

    ft_end = min(n - 1, int(math.ceil(br_f + 0.25 * fps)))
    ft_disp_x = 0.0
    if ft_end > i_br + 1:
        ft_disp = pelv[ft_end] - pelv[i_br]
        ft_disp_x = float(ft_disp[0])
        ft_drift_deg = float(math.degrees(math.atan2(-sign_arm * ft_disp[2], max(ft_disp[0], 0.05))))
    else:
        ft_drift_deg = 0.0

    # Local front-foot ground reference during [FFC, BR] (fixes EXP-007 B5 / S6 0-6% release-height coverage!)
    local_f_ank_y = f_ank[i_ffc : i_br + 1, 1]
    ground_y_local = float(np.percentile(local_f_ank_y, 10)) if len(local_f_ank_y) > 0 else float(f_ank[i_br, 1])
    release_height_m = float(_interp_frame(b_wri[:, 1], br_f) - ground_y_local)

    action_class = classify_action_portus(sho_bfc, pelv_bfc, scr_deg)

    scalars = {
        "runup_speed_mps": runup_speed_mps,
        "stride_length_m": stride_length_m,
        "stride_length_pct_stature": stride_pct_stature,
        "front_knee_ffc_deg": fk_ffc,
        "front_knee_br_deg": fk_br,
        "front_knee_change_deg": fk_change,
        "trunk_flexion_ffc_deg": tf_ffc,
        "trunk_flexion_br_deg": tf_br,
        "trunk_flexion_delta_deg": tf_delta,
        "thorax_lat_flex_ffc_deg": lf_ffc,
        "thorax_lat_flex_br_deg": lf_br,
        "pelvis_alignment_bfc_deg": pelv_bfc,
        "shoulder_alignment_bfc_deg": sho_bfc,
        "shoulder_counter_rotation_deg": scr_deg,
        "hip_shoulder_sep_bfc_deg": sep_bfc,
        "max_hip_shoulder_sep_deg": max_sep_deg,
        "delayed_arm_ffc_deg": delayed_arm_ffc,
        "rear_hip_bfc_deg": rear_hip_bfc,
        "pelvic_drop_ffc_deg": pelvic_drop_ffc,
        "non_bowling_arm_elev_ffc_deg": nb_arm_elev_ffc,
        "peak_arm_angular_vel_dps": peak_arm_omega,
        "release_height_m": release_height_m,
        "follow_through_drift_deg": ft_drift_deg,
    }

    # Measured local rates (per second) used by Stage 4 to turn event-timing sigma into value sigma.
    def _runup_at(bfc_shift: float) -> float:
        b = bfc_f + bfc_shift
        lo = max(0, int(math.floor(b - 0.22 * fps)))
        hi = max(lo + 1, min(n - 1, int(math.ceil(b))))
        return float((pelv[hi, 0] - pelv[lo, 0]) / max((hi - lo) / max(fps, 1.0), 1e-4))

    def _peak_arm_at(br_shift_fr: float) -> float:
        hi = min(n - 1, max(i_ffc, int(math.ceil(br_f + br_shift_fr + 0.02 * fps))))
        return float(np.max(np.abs(b_arm_omega_dps[i_ffc : hi + 1])))

    def _drift_at(ft_shift: int) -> float:
        e = int(np.clip(ft_end + ft_shift, i_br + 2, n - 1))
        dd = pelv[e] - pelv[i_br]
        return float(math.degrees(math.atan2(-sign_arm * dd[2], max(dd[0], 0.05))))

    f_ank_vx = np.gradient(f_ank[:, 0]) * fps
    r_ank_vx = np.gradient(r_ank[:, 0]) * fps
    stride_rate = float(math.hypot(_interp_frame(f_ank_vx, ffc_f), _interp_frame(r_ank_vx, bfc_f)))
    wri_vy = np.gradient(b_wri[:, 1]) * fps
    half_fps = 0.5 * max(fps, 1.0)
    local_rates = {
        "runup_speed_mps": abs(_runup_at(1.0) - _runup_at(-1.0)) * half_fps,
        "stride_length_m": stride_rate,
        "stride_length_pct_stature": 100.0 * stride_rate / max(stature_m, 1.0),
        "front_knee_ffc_deg": float(_interp_frame(d_front_knee, ffc_f)),
        "front_knee_br_deg": float(_interp_frame(d_front_knee, br_f)),
        "front_knee_change_deg": float(math.hypot(_interp_frame(d_front_knee, ffc_f), _interp_frame(d_front_knee, br_f))),
        "trunk_flexion_ffc_deg": float(_interp_frame(d_trunk_flex, ffc_f)),
        "trunk_flexion_br_deg": float(_interp_frame(d_trunk_flex, br_f)),
        "trunk_flexion_delta_deg": float(math.hypot(_interp_frame(d_trunk_flex, ffc_f), _interp_frame(d_trunk_flex, br_f))),
        "thorax_lat_flex_ffc_deg": float(_interp_frame(d_lat_flex, ffc_f)),
        "thorax_lat_flex_br_deg": float(_interp_frame(d_lat_flex, br_f)),
        "pelvis_alignment_bfc_deg": float(_interp_frame(d_pelvis_yaw, bfc_f)),
        "shoulder_alignment_bfc_deg": float(_interp_frame(d_shoulder_yaw, bfc_f)),
        "shoulder_counter_rotation_deg": float(np.max(d_shoulder_yaw[i_bfc : i_ffc + 1])),
        "hip_shoulder_sep_bfc_deg": float(_interp_frame(d_sep, bfc_f)),
        "max_hip_shoulder_sep_deg": float(np.max(d_sep[i_bfc : i_br + 1])),
        "delayed_arm_ffc_deg": float(_interp_frame(d_arm, ffc_f)),
        "rear_hip_bfc_deg": float(_interp_frame(d_rear_hip, bfc_f)),
        "pelvic_drop_ffc_deg": float(_interp_frame(d_pelvic_drop, ffc_f)),
        "non_bowling_arm_elev_ffc_deg": float(abs(_interp_frame(np.gradient(nb_arm_elev_deg) * fps, ffc_f))),
        "peak_arm_angular_vel_dps": abs(_peak_arm_at(1.0) - _peak_arm_at(-1.0)) * half_fps,
        "release_height_m": float(abs(_interp_frame(wri_vy, br_f))),
        "follow_through_drift_deg": (abs(_drift_at(1) - _drift_at(-1)) * half_fps) if ft_end > i_br + 2 else 0.0,
    }

    pelv_i, neck_i = JOINT_IDX["pelv"], JOINT_IDX["neck"]
    lhip_i, rhip_i = JOINT_IDX["lhip"], JOINT_IDX["rhip"]
    lsho_i, rsho_i = JOINT_IDX["lsho"], JOINT_IDX["rsho"]

    req_spec: Dict[str, List[Tuple[int, List[int]]]] = {
        "runup_speed_mps": [(i_bfc, [pelv_i])],
        "stride_length_pct_stature": [(i_bfc, [r_ank_i]), (i_ffc, [f_ank_i])],
        "front_knee_ffc_deg": [(i_ffc, [f_hip_i, f_kne_i, f_ank_i])],
        "front_knee_br_deg": [(i_br, [f_hip_i, f_kne_i, f_ank_i])],
        "front_knee_change_deg": [(i_ffc, [f_hip_i, f_kne_i, f_ank_i]), (i_br, [f_hip_i, f_kne_i, f_ank_i])],
        "trunk_flexion_ffc_deg": [(i_ffc, [pelv_i, neck_i])],
        "trunk_flexion_br_deg": [(i_br, [pelv_i, neck_i])],
        "trunk_flexion_delta_deg": [(i_ffc, [pelv_i, neck_i]), (i_br, [pelv_i, neck_i])],
        "thorax_lat_flex_ffc_deg": [(i_ffc, [pelv_i, neck_i, lhip_i, rhip_i])],
        "thorax_lat_flex_br_deg": [(i_br, [pelv_i, neck_i, lhip_i, rhip_i])],
        "pelvis_alignment_bfc_deg": [(i_bfc, [lhip_i, rhip_i])],
        "shoulder_alignment_bfc_deg": [(i_bfc, [lsho_i, rsho_i])],
        "shoulder_counter_rotation_deg": [(i_bfc, [lsho_i, rsho_i]), (i_ffc, [lsho_i, rsho_i])],
        "hip_shoulder_sep_bfc_deg": [(i_bfc, [lhip_i, rhip_i, lsho_i, rsho_i])],
        "max_hip_shoulder_sep_deg": [(i_bfc, [lhip_i, rhip_i, lsho_i, rsho_i]), (i_ffc, [lhip_i, rhip_i, lsho_i, rsho_i])],
        "delayed_arm_ffc_deg": [(i_ffc, [b_sho_i, b_elb_i])],
        "rear_hip_bfc_deg": [(i_bfc, [neck_i, pelv_i, r_hip_i, r_kne_i])],
        "pelvic_drop_ffc_deg": [(i_ffc, [lhip_i, rhip_i])],
        "non_bowling_arm_elev_ffc_deg": [(i_ffc, [nb_sho_i, nb_elb_i])],
        "peak_arm_angular_vel_dps": [(i_br, [b_sho_i, b_elb_i, b_wri_i])],
        "release_height_m": [(i_ffc, [f_ank_i]), (i_br, [b_wri_i, f_ank_i])],
        "follow_through_drift_deg": [(i_br, [pelv_i]), (ft_end, [pelv_i])],
    }

    vis_arr = (
        joint_in_frame
        if (joint_in_frame is not None and joint_in_frame.shape[0] == n)
        else np.ones((n, 24), dtype=bool)
    )

    metric_joint_unc: Dict[str, Tuple[float, ...]] = {}
    metric_in_frame: Dict[str, bool] = {}
    metric_long_gap: Dict[str, bool] = {}

    for m_key, frame_joint_pairs in req_spec.items():
        all_vis = True
        uncs: List[float] = []
        for f_i, j_list in frame_joint_pairs:
            lo = max(0, f_i - 1)
            hi = min(n, f_i + 2)
            for ji in j_list:
                if not bool(vis_arr[f_i, ji]) and float(np.mean(vis_arr[lo:hi, ji])) < 0.65:
                    all_vis = False
                uncs.append(float(np.median(unc_arr[lo:hi, ji])))
        metric_in_frame[m_key] = all_vis
        metric_joint_unc[m_key] = tuple(uncs)
        if long_gap_mask is not None and len(long_gap_mask) == n:
            metric_long_gap[m_key] = any(
                bool(np.any(long_gap_mask[max(0, f_i - 1) : min(n, f_i + 2)])) for f_i, _ in frame_joint_pairs
            )

    series = {
        "front_knee_deg": front_knee_deg,
        "trunk_flex_deg": trunk_flex_deg,
        "thorax_lat_flex_deg": thorax_lat_flex_deg,
        "pelvis_yaw_deg": pelvis_yaw_deg,
        "shoulder_yaw_deg": shoulder_yaw_deg,
        "hip_shoulder_sep_deg": hip_shoulder_sep_deg,
        "pelvic_drop_deg": pelvic_drop_deg,
        "rear_hip_deg": rear_hip_deg,
        "nb_arm_elev_deg": nb_arm_elev_deg,
        "bowling_arm_phi_deg": b_arm_phi_anchored,
        "bowling_arm_omega_dps": b_arm_omega_dps,
        "bowling_elbow_deg": bowling_elbow_deg,
    }

    return KinematicsResult(
        scalars=scalars,
        local_rates_per_sec=local_rates,
        metric_joint_uncertainties_m=metric_joint_unc,
        metric_joints_in_frame=metric_in_frame,
        action_class=action_class,
        series=series,
        estimated_stature_m=stature_m,
        estimated_stature_sigma_m=stature_sigma_m,
        joints_world_smoothed=j,
        joint_uncertainties_array=unc_arr,
        interp_gap_frames=interp_gap_frames,
        bowling_arm=bowling_arm,
        fps=fps,
        events=events,
        ft_disp_x_m=ft_disp_x,
        savgol_window_s=savgol_window_s,
        planted_feet_source=planted_src,
        metric_long_gap=metric_long_gap,
        long_gap_mask=long_gap_mask if (long_gap_mask is not None and len(long_gap_mask) == n) else None,
    )
