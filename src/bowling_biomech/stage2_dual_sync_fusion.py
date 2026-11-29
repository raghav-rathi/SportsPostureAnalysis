"""Phase 2 (M2C): unsynchronised dual-phone sub-frame sync and per-joint 3D fusion.

1. Sync. Both trajectories are resampled to 1000 Hz and aligned by the weighted normalised cross-correlation
   of view-invariant signals (+Y_world vertical velocities of five joints, the 3D bowling-arm swing envelope,
   and an optional audio envelope). The result keeps the best and the strongest competing correlation peak,
   so `assess_sync_quality` can refuse a weak match or a lock that is one stride off (run-up strides are
   periodic, so the correlation has a peak every step).
2. Alignment. With MCC PnP in both views the shared Pitch World frame is used (`dual_mcc_pnp`). Otherwise
   view B is aligned to view A by a similarity Procrustes fit (Umeyama 1991: rotation, translation and one
   scale), because the two monocular reconstructions have different metric scales; the fitted scale is
   reported and metric outputs stay gated (`skeleton_similarity_relative`).
3. Fusion. Each view's joint covariance comes from `joint_world_cov` (the same per-joint model as Stage 4),
   rotated into the fused frame, and the information sum gives
       Sigma_fused = (Lambda_a + Lambda_b)^-1,  x_fused = Sigma_fused (Lambda_a x_a + Lambda_b x_b),
   which is exact for independent Gaussian errors. A view filmed at a lower frame rate is linearly
   interpolated onto the fused grid; its samples are then not independent, so its covariance is inflated by
   the interpolation factor r = fused_fps / view_fps (N_eff = N / r) before fusion.
4. Flags merge pessimistically: the fused clip has an unreliable timebase if either view has one, is panning
   if either view pans, and takes the worse blur grade.
5. Refusals (`DualFusionRefused`, a ValueError): failed sync quality, too little overlap, or cameras closer
   than `DUAL_MIN_BASELINE_SIN` (spec 10.2).

`icc_elbow_legality_verdict` remains permanently REFUSED.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

import numpy as np
from scipy.interpolate import CubicSpline

from .constants import JOINT_IDX
from .schemas import (
    BiomechanicalFactSheet,
    BowlingArm,
    CameraViewClass,
    DeliveryEvents,
    PitchCalibration,
    VideoAudit,
)
from .stage2_event_spotting import detect_delivery_events, smooth_trajectory
from .stage3_kinematics import KinematicsResult, extract_fast_bowling_kinematics, joint_world_cov
from .stage3_v5_metrics import extract_and_quantify_v5_biomechanics
from .stage4_uncertainty import quantify_and_gate_metrics
from .stage5_evaluator import build_fact_sheet

# Sync-quality decision thresholds (not fitted). A combined NCC below 0.5 means the two motion signals share
# less than a quarter of their variance, too little to trust a sub-frame lock. A competing peak within 10% of
# the best one means the lock is ambiguous. A competing peak whose offset is within a quarter step of one or
# two step periods away indicates a lock that may be one stride off.
SYNC_MIN_SCORE = 0.50
SYNC_COMPETING_PEAK_RATIO = 0.90
SYNC_STRIDE_TOLERANCE_FRAC = 0.25
SYNC_MIN_OVERLAP_S = 0.35
# Spec 10.2: cameras closer than this in azimuth (|sin(d_az)| < 0.45, about 27 degrees) are refused.
DUAL_MIN_BASELINE_SIN = 0.45
# Plausible running step period of a bowler's approach, used only to search the autocorrelation.
STEP_PERIOD_SEARCH_S = (0.20, 0.60)
# Numerical guard so a zero predicted uncertainty cannot make the information matrix singular.
_MIN_JOINT_UNC_M = 1e-6


class DualFusionRefused(ValueError):
    """The two clips cannot be fused; the message is a plain-language reason."""


@dataclass
class DualSyncResult:
    """Sub-frame temporal alignment between View A and View B."""

    offset_b_minus_a_s: float   # Time shift such that t_B = t_A + offset_b_minus_a_s
    sync_score: float           # Combined weighted NCC peak in [-1, 1]
    y_vel_ncc: float
    omega_ncc: float
    audio_ncc: Optional[float]
    overlap_start_a_s: float
    overlap_end_a_s: float
    overlap_duration_s: float
    competing_peak_score: Optional[float] = None         # strongest other local maximum of the NCC curve
    competing_offset_b_minus_a_s: Optional[float] = None


@dataclass
class DualFusionResult:
    """Unified 3D fused trajectory, per-joint world covariances, and verified FactSheet."""

    sync: DualSyncResult
    alignment_method: str                 # "dual_mcc_pnp" | "skeleton_similarity_relative"
    baseline_angle_deg: float             # Azimuth separation |az_a - az_b| folded to [0, 180]
    baseline_sin: float                   # |sin(az_a - az_b)|
    fused_fps: float
    joints_world_fused: np.ndarray        # (T, 24, 3)
    cov_world_fused: np.ndarray           # (T, 24, 3, 3) fused covariances
    joint_uncertainties_fused: np.ndarray # (T, 24) RMS 3D error sqrt(trace(Sigma)), same meaning as pose-model input
    joint_in_frame_fused: np.ndarray      # (T, 24) bool (visible in at least one view)
    events: DeliveryEvents
    kinematics: KinematicsResult
    fact_sheet: BiomechanicalFactSheet
    v5_bundle: Optional[object] = None
    alignment_scale_b_to_a: float = 1.0
    step_period_s: Optional[float] = None
    notes: List[str] = field(default_factory=list)


def _zscore(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    sd = float(np.std(x))
    if sd < 1e-8:
        return np.zeros_like(x)
    return (x - float(np.mean(x))) / sd


def _extract_sync_signals_1khz(
    joints_world: np.ndarray,
    fps: float,
    bowling_arm: BowlingArm,
    joint_uncertainties_m: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (t_1khz, y_vel_matrix (M, 5), omega_arm_1khz (M,)) on a uniform 1000 Hz grid."""
    n = joints_world.shape[0]
    t_raw = np.arange(n, dtype=np.float64) / max(fps, 1.0)
    j_sm = smooth_trajectory(joints_world, fps=fps, cutoff_hz=min(14.0, 0.35 * fps))

    is_right = bowling_arm == BowlingArm.RIGHT
    b_wri = JOINT_IDX["rwri" if is_right else "lwri"]
    nb_wri = JOINT_IDX["lwri" if is_right else "rwri"]
    b_sho = JOINT_IDX["rsho" if is_right else "lsho"]
    f_ank = JOINT_IDX["lank" if is_right else "rank"]
    r_ank = JOINT_IDX["rank" if is_right else "lank"]
    pelv = JOINT_IDX["pelv"]

    sync_joints = [b_wri, nb_wri, f_ank, r_ank, pelv]
    y_vel_raw = np.column_stack([np.gradient(j_sm[:, ji, 1], t_raw) for ji in sync_joints])

    arm_v = j_sm[:, b_wri] - j_sm[:, b_sho]
    arm_hat = arm_v / np.maximum(np.linalg.norm(arm_v, axis=1, keepdims=True), 1e-4)
    d_arm = np.gradient(arm_hat, t_raw, axis=0)
    omega_raw = np.linalg.norm(d_arm, axis=1)
    if joint_uncertainties_m is not None and joint_uncertainties_m.shape[0] == n:
        # Down-weight the arm envelope where the wrist is poorly localised (weight proportional to 1/sigma).
        # Non-finite sigmas get the median weight; with none finite the envelope stays unweighted (P2-22).
        raw_unc = np.asarray(joint_uncertainties_m[:, b_wri], dtype=np.float64)
        finite = np.isfinite(raw_unc)
        if np.any(finite):
            w_unc = np.maximum(np.where(finite, raw_unc, float(np.median(raw_unc[finite]))), _MIN_JOINT_UNC_M)
            omega_raw = omega_raw * (float(np.median(w_unc)) / w_unc)

    m_1k = max(2, int(round(t_raw[-1] * 1000.0)) + 1)
    t_1k = np.arange(m_1k, dtype=np.float64) / 1000.0
    y_vel_1k = np.column_stack([CubicSpline(t_raw, y_vel_raw[:, c])(t_1k) for c in range(len(sync_joints))])
    omega_1k = CubicSpline(t_raw, omega_raw)(t_1k)
    return t_1k, y_vel_1k, omega_1k


def _ncc_curve_fft(a: np.ndarray, b: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Normalised cross-correlation over integer lags `lag = idx_b - idx_a` via FFT.

    For lag L, correlates a[t] with b[t + L] over their valid overlapping support.
    """
    na, nb = len(a), len(b)
    n_fft = 1 << int(math.ceil(math.log2(na + nb)))
    fa = np.fft.rfft(a, n=n_fft)
    fb = np.fft.rfft(b, n=n_fft)
    corr_full = np.fft.irfft(fb * np.conj(fa), n=n_fft)

    lags = np.arange(-(na - 1), nb, dtype=np.int64)
    vals = corr_full[lags % n_fft]

    # Normalise by overlap energy so short-overlap edges cannot dominate
    a_sq = np.cumsum(np.concatenate([[0.0], a * a]))
    b_sq = np.cumsum(np.concatenate([[0.0], b * b]))
    ncc = np.full(len(lags), -1.0, dtype=np.float64)
    # Search constraint: a candidate lag must overlap at least 35% of the shorter signal (and 150 ms).
    min_ov = max(150, int(0.35 * min(na, nb)))
    for i, lag in enumerate(lags):
        a0 = max(0, -int(lag))
        a1 = min(na, nb - int(lag))
        ov = a1 - a0
        if ov < min_ov:
            continue
        b0 = a0 + int(lag)
        b1 = a1 + int(lag)
        ea = a_sq[a1] - a_sq[a0]
        eb = b_sq[b1] - b_sq[b0]
        ncc[i] = vals[i] / math.sqrt(max(ea * eb, 1e-12))
    return lags, ncc


def synchronize_dual_view_trajectories(
    joints_world_a: np.ndarray,
    fps_a: float,
    joints_world_b: np.ndarray,
    fps_b: float,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    unc_a: Optional[np.ndarray] = None,
    unc_b: Optional[np.ndarray] = None,
    audio_env_a_1khz: Optional[np.ndarray] = None,
    audio_env_b_1khz: Optional[np.ndarray] = None,
    max_offset_s: float = 10.0,
) -> DualSyncResult:
    """View-invariant `+Y_world`-led 1000 Hz sub-frame synchronisation for unsynchronised dual-phone clips."""
    t_a, yv_a, om_a = _extract_sync_signals_1khz(joints_world_a, fps_a, bowling_arm, unc_a)
    t_b, yv_b, om_b = _extract_sync_signals_1khz(joints_world_b, fps_b, bowling_arm, unc_b)

    # Joint weights: emphasise fast-moving wrists and ankles along gravity-up +Y_world
    j_weights = np.array([0.34, 0.20, 0.20, 0.16, 0.10], dtype=np.float64)
    lags = None
    y_ncc_total = None
    for c in range(yv_a.shape[1]):
        l_c, ncc_c = _ncc_curve_fft(_zscore(yv_a[:, c]), _zscore(yv_b[:, c]))
        if y_ncc_total is None:
            lags = l_c
            y_ncc_total = j_weights[c] * ncc_c
        else:
            y_ncc_total += j_weights[c] * ncc_c

    _, om_ncc = _ncc_curve_fft(_zscore(om_a), _zscore(om_b))

    use_audio = (
        audio_env_a_1khz is not None
        and audio_env_b_1khz is not None
        and len(audio_env_a_1khz) == len(t_a)
        and len(audio_env_b_1khz) == len(t_b)
        and float(np.std(audio_env_a_1khz)) > 1e-6
        and float(np.std(audio_env_b_1khz)) > 1e-6
    )
    if use_audio:
        _, aud_ncc = _ncc_curve_fft(_zscore(audio_env_a_1khz), _zscore(audio_env_b_1khz))
        combined = 0.65 * y_ncc_total + 0.20 * om_ncc + 0.15 * aud_ncc
    else:
        aud_ncc = None
        combined = (0.65 / 0.85) * y_ncc_total + (0.20 / 0.85) * om_ncc
    # A NaN in any input signal must not win the argmax or pass the score gate (P2-22): treat it as no match.
    combined = np.where(np.isfinite(combined), combined, -2.0)

    assert lags is not None
    max_lag_ms = int(round(max_offset_s * 1000.0))
    valid_mask = np.abs(lags) <= max_lag_ms
    if not np.any(valid_mask):
        valid_mask = np.ones_like(lags, dtype=bool)

    masked_comb = np.where(valid_mask, combined, -2.0)
    best_idx = int(np.argmax(masked_comb))
    best_lag_ms = float(lags[best_idx])

    # Parabolic sub-millisecond refinement around the discrete 1 ms peak
    if 0 < best_idx < len(combined) - 1 and combined[best_idx - 1] > -1.0 and combined[best_idx + 1] > -1.0:
        y0, y1, y2 = float(combined[best_idx - 1]), float(combined[best_idx]), float(combined[best_idx + 1])
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-10:
            best_lag_ms += float(np.clip(0.5 * (y0 - y2) / denom, -0.5, 0.5))

    # Strongest competing local maximum (a separate correlation peak, not the main lobe)
    inner = masked_comb[1:-1]
    is_peak = (inner > masked_comb[:-2]) & (inner >= masked_comb[2:]) & (inner > -1.0)
    peak_idx = np.nonzero(is_peak)[0] + 1
    peak_idx = peak_idx[peak_idx != best_idx]
    comp_score: Optional[float] = None
    comp_offset: Optional[float] = None
    if len(peak_idx) > 0:
        k = int(peak_idx[np.argmax(masked_comb[peak_idx])])
        comp_score = round(float(masked_comb[k]), 4)
        comp_offset = round(float(lags[k]) / 1000.0, 5)

    offset_s = best_lag_ms / 1000.0
    ov_start_a = max(0.0, -offset_s)
    ov_end_a = min(float(t_a[-1]), float(t_b[-1]) - offset_s)
    ov_dur = max(0.0, ov_end_a - ov_start_a)

    return DualSyncResult(
        offset_b_minus_a_s=round(offset_s, 5),
        sync_score=round(float(combined[best_idx]), 4),
        y_vel_ncc=round(float(y_ncc_total[best_idx]), 4),
        omega_ncc=round(float(om_ncc[best_idx]), 4),
        audio_ncc=round(float(aud_ncc[best_idx]), 4) if aud_ncc is not None else None,
        overlap_start_a_s=round(ov_start_a, 4),
        overlap_end_a_s=round(ov_end_a, 4),
        overlap_duration_s=round(ov_dur, 4),
        competing_peak_score=comp_score,
        competing_offset_b_minus_a_s=comp_offset,
    )


def estimate_step_period_s(joints_world: np.ndarray, fps: float) -> Optional[float]:
    """Run-up step period from the autocorrelation of the pelvis vertical velocity (one bounce per step).

    Returns the lag of the strongest autocorrelation peak inside `STEP_PERIOD_SEARCH_S`, or None when the clip
    is too short or shows no periodic bounce.
    """
    n = joints_world.shape[0]
    lo = int(math.ceil(STEP_PERIOD_SEARCH_S[0] * fps))
    hi = int(math.floor(STEP_PERIOD_SEARCH_S[1] * fps))
    if n < 2 * hi + 3 or hi <= lo + 1:
        return None
    j_sm = smooth_trajectory(joints_world, fps=fps, cutoff_hz=min(14.0, 0.35 * fps))
    vy = _zscore(np.gradient(j_sm[:, JOINT_IDX["pelv"], 1]))
    ac = np.array([float(np.mean(vy[: n - k] * vy[k:])) for k in range(hi + 2)])
    seg = ac[lo : hi + 1]
    local = [i for i in range(1, len(seg) - 1) if seg[i] > seg[i - 1] and seg[i] >= seg[i + 1] and seg[i] > 0.0]
    if not local:
        return None
    best = max(local, key=lambda i: seg[i])
    return float((lo + best) / fps)


def assess_sync_quality(sync: DualSyncResult, step_period_s: Optional[float] = None) -> Tuple[bool, str]:
    """Decide whether a sync lock is good enough to fuse. Returns (ok, plain-language reason)."""
    if not (math.isfinite(sync.sync_score) and math.isfinite(sync.overlap_duration_s)):
        return False, "The movement in the two clips could not be compared (a tracked joint has no value), so they cannot be lined up."
    if sync.overlap_duration_s < SYNC_MIN_OVERLAP_S:
        return False, (
            f"The two clips overlap by only {sync.overlap_duration_s:.2f} s after lining them up; both clips must "
            "show the same ball."
        )
    if sync.sync_score < SYNC_MIN_SCORE:
        return False, (
            f"The movement in the two clips does not line up well enough (match score {sync.sync_score:.2f}, "
            f"needs at least {SYNC_MIN_SCORE:.2f}); check that both clips show the same ball."
        )
    if sync.competing_peak_score is not None and sync.competing_peak_score >= SYNC_COMPETING_PEAK_RATIO * sync.sync_score:
        d_off = abs(float(sync.competing_offset_b_minus_a_s or 0.0) - sync.offset_b_minus_a_s)
        if step_period_s is not None and step_period_s > 0.0:
            for k in (1, 2):
                if abs(d_off - k * step_period_s) <= SYNC_STRIDE_TOLERANCE_FRAC * step_period_s:
                    return False, (
                        f"The clips could be lined up one stride apart ({d_off:.2f} s, step period "
                        f"{step_period_s:.2f} s), so the timing is ambiguous; trim both clips closer to the delivery."
                    )
        return False, (
            f"Two different time offsets match almost equally well ({sync.sync_score:.2f} and "
            f"{sync.competing_peak_score:.2f}, {d_off:.2f} s apart), so the timing is ambiguous."
        )
    return True, f"Sync accepted (match score {sync.sync_score:.2f}, overlap {sync.overlap_duration_s:.2f} s)."


def _procrustes_similarity(pts_src: np.ndarray, pts_dst: np.ndarray) -> Tuple[float, np.ndarray, np.ndarray]:
    """Similarity alignment (s, R, t) minimising ||s R pts_src + t - pts_dst||^2 (Umeyama 1991)."""
    mu_s = np.mean(pts_src, axis=0)
    mu_d = np.mean(pts_dst, axis=0)
    cs = pts_src - mu_s
    cd = pts_dst - mu_d
    cov = cd.T @ cs / len(pts_src)
    U, D, Vt = np.linalg.svd(cov)
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0.0:
        S[2, 2] = -1.0
    R = U @ S @ Vt
    var_s = float(np.mean(np.sum(cs * cs, axis=1)))
    s = float(np.trace(np.diag(D) @ S) / max(var_s, 1e-12))
    t = mu_d - s * (R @ mu_s)
    return s, R, t


_BLUR_ORDER = {"crisp": 0, "moderate_blur": 1, "severe_blur": 2}


def _worse_blur(a: str, b: str) -> str:
    return a if _BLUR_ORDER.get(a, 1) >= _BLUR_ORDER.get(b, 1) else b


def fuse_dual_view_3d_trajectories(
    bowler_id: str,
    bowling_arm: BowlingArm,
    joints_world_a: np.ndarray,
    cal_a: PitchCalibration,
    audit_a: VideoAudit,
    joints_world_b: np.ndarray,
    cal_b: PitchCalibration,
    audit_b: VideoAudit,
    unc_a: Optional[np.ndarray] = None,
    unc_b: Optional[np.ndarray] = None,
    in_frame_a: Optional[np.ndarray] = None,
    in_frame_b: Optional[np.ndarray] = None,
    audio_env_a_1khz: Optional[np.ndarray] = None,
    audio_env_b_1khz: Optional[np.ndarray] = None,
) -> DualFusionResult:
    """Synchronise, align and fuse two unsynchronised camera views into one 3D skeleton.

    Raises `DualFusionRefused` when the cameras are too close in azimuth or the sync lock fails the quality gate.
    """
    notes: List[str] = []
    na, nb = joints_world_a.shape[0], joints_world_b.shape[0]
    default_u = 0.035
    ua = unc_a if unc_a is not None else np.full((na, 24), default_u, dtype=np.float64)
    ub = unc_b if unc_b is not None else np.full((nb, 24), default_u, dtype=np.float64)
    ifa = in_frame_a if in_frame_a is not None else np.ones((na, 24), dtype=bool)
    ifb = in_frame_b if in_frame_b is not None else np.ones((nb, 24), dtype=bool)

    # 0. Baseline geometry (spec 10.2: near-collinear cameras are refused)
    d_az = abs((cal_a.azimuth_deg - cal_b.azimuth_deg + 180.0) % 360.0 - 180.0)
    baseline_sin = abs(math.sin(math.radians(d_az)))
    if baseline_sin < DUAL_MIN_BASELINE_SIN:
        raise DualFusionRefused(
            f"The two cameras are only {d_az:.0f} degrees apart (|sin| = {baseline_sin:.2f}, needs at least "
            f"{DUAL_MIN_BASELINE_SIN:.2f}); a second view from nearly the same angle adds no depth information."
        )

    # 1. Sync and sync-quality gate (N12)
    sync = synchronize_dual_view_trajectories(
        joints_world_a, audit_a.fps, joints_world_b, audit_b.fps,
        bowling_arm=bowling_arm, unc_a=ua, unc_b=ub,
        audio_env_a_1khz=audio_env_a_1khz, audio_env_b_1khz=audio_env_b_1khz,
    )
    if audit_a.fps >= audit_b.fps:
        step_period = estimate_step_period_s(joints_world_a, audit_a.fps)
    else:
        step_period = estimate_step_period_s(joints_world_b, audit_b.fps)
    ok, reason = assess_sync_quality(sync, step_period)
    if not ok:
        raise DualFusionRefused(reason)
    notes.append(reason)

    # 2. Resample both synchronised trajectories onto the higher native frame rate over their shared overlap
    fused_fps = float(max(audit_a.fps, audit_b.fps))
    n_fused = max(10, int(math.floor(sync.overlap_duration_s * fused_fps)) + 1)
    t_grid_a = sync.overlap_start_a_s + np.arange(n_fused, dtype=np.float64) / fused_fps
    t_grid_b = t_grid_a + sync.offset_b_minus_a_s

    t_raw_a = np.arange(na, dtype=np.float64) / max(audit_a.fps, 1.0)
    t_raw_b = np.arange(nb, dtype=np.float64) / max(audit_b.fps, 1.0)

    def _resample(arr: np.ndarray, t_src: np.ndarray, t_dst: np.ndarray) -> np.ndarray:
        flat = arr.reshape(arr.shape[0], -1).astype(np.float64)
        out = np.empty((len(t_dst), flat.shape[1]), dtype=np.float64)
        for c in range(flat.shape[1]):
            out[:, c] = np.interp(t_dst, t_src, flat[:, c])
        return out.reshape((len(t_dst),) + arr.shape[1:])

    ja_sync = _resample(joints_world_a, t_raw_a, t_grid_a)
    jb_sync = _resample(joints_world_b, t_raw_b, t_grid_b)
    ua_sync = _resample(ua, t_raw_a, t_grid_a)
    ub_sync = _resample(ub, t_raw_b, t_grid_b)
    ifa_sync = _resample(ifa, t_raw_a, t_grid_a) >= 0.5
    ifb_sync = _resample(ifb, t_raw_b, t_grid_b) >= 0.5

    # Interpolated samples are not independent: inflate each view's variance by its interpolation factor.
    r_a = max(fused_fps / max(audit_a.fps, 1.0), 1.0)
    r_b = max(fused_fps / max(audit_b.fps, 1.0), 1.0)
    if r_a > 1.0 or r_b > 1.0:
        notes.append(
            f"Lower-rate view interpolated onto {fused_fps:.0f} fps; its variance is inflated by "
            f"{max(r_a, r_b):.2f} so interpolated samples are not counted as independent."
        )

    # 3. Extrinsics alignment (shared MCC PnP, or similarity Procrustes with scale)
    Ra = np.asarray(cal_a.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
    Rb = np.asarray(cal_b.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
    both_mcc = bool(cal_a.is_metric_calibrated and cal_b.is_metric_calibrated)
    scale_b = 1.0
    if both_mcc:
        alignment_method = "dual_mcc_pnp"
        Rb_in_a = Rb
        notes.append("Shared Pitch World frame from independent MCC PnP calibration in both views.")
    else:
        alignment_method = "skeleton_similarity_relative"
        both_vis = ifa_sync & ifb_sync
        if int(both_vis.sum()) < 24:
            raise DualFusionRefused(
                "Too few body points are visible in both clips at the same time to line up the two views."
            )
        scale_b, R_sim, t_sim = _procrustes_similarity(jb_sync[both_vis], ja_sync[both_vis])
        jb_sync = scale_b * np.einsum("ij,tkj->tki", R_sim, jb_sync) + t_sim[None, None, :]
        ub_sync = ub_sync * scale_b
        # x_cam_b = Rb (R_sim^T (x_a - t_sim) / s) + tb, so B's camera axes in A's frame are Rb @ R_sim^T
        Rb_in_a = Rb @ R_sim.T
        notes.append(
            f"View B aligned to view A by similarity Procrustes (rotation, translation and scale {scale_b:.3f}); "
            "the views' monocular scales differ, so metric scale and translation stay gated until both cameras "
            "have MCC PnP calibration."
        )

    # 4. Per-joint information-sum fusion
    j_fused = np.zeros((n_fused, 24, 3), dtype=np.float64)
    cov_fused = np.zeros((n_fused, 24, 3, 3), dtype=np.float64)
    unc_fused = np.zeros((n_fused, 24), dtype=np.float64)
    in_frame_fused = ifa_sync | ifb_sync

    for t_i in range(n_fused):
        for j_i in range(24):
            Ca = r_a * joint_world_cov(Ra, max(float(ua_sync[t_i, j_i]), _MIN_JOINT_UNC_M))
            Cb = r_b * joint_world_cov(Rb_in_a, max(float(ub_sync[t_i, j_i]), _MIN_JOINT_UNC_M))
            vis_a, vis_b = bool(ifa_sync[t_i, j_i]), bool(ifb_sync[t_i, j_i])
            if vis_a or vis_b:
                lam_tot = np.zeros((3, 3), dtype=np.float64)
                rhs = np.zeros(3, dtype=np.float64)
                if vis_a:
                    lam_a = np.linalg.inv(Ca)
                    lam_tot += lam_a
                    rhs += lam_a @ ja_sync[t_i, j_i]
                if vis_b:
                    lam_b = np.linalg.inv(Cb)
                    lam_tot += lam_b
                    rhs += lam_b @ jb_sync[t_i, j_i]
                sig_mat = np.linalg.inv(lam_tot)
                j_fused[t_i, j_i] = sig_mat @ rhs
            else:
                # Not visible in either view: plain mean of two independent estimates (metrics using it are
                # suppressed by the in-frame gate anyway).
                sig_mat = 0.25 * (Ca + Cb)
                j_fused[t_i, j_i] = 0.5 * (ja_sync[t_i, j_i] + jb_sync[t_i, j_i])
            cov_fused[t_i, j_i] = sig_mat
            unc_fused[t_i, j_i] = math.sqrt(float(np.trace(sig_mat)))

    # 5. Fused calibration and audit with pessimistic flag merging (N12)
    any_panning = bool(cal_a.is_panning_camera or cal_b.is_panning_camera)
    fused_cal = PitchCalibration(
        method=f"dual_3d_ray_fusion_{alignment_method}",
        camera_matrix_K=cal_a.camera_matrix_K,
        rotation_matrix_R=cal_a.rotation_matrix_R,
        translation_t=cal_a.translation_t,
        camera_position_world_m=cal_a.camera_position_world_m,
        azimuth_deg=cal_a.azimuth_deg,
        elevation_deg=cal_a.elevation_deg,
        view_class=CameraViewClass.DUAL_VIEW_FUSED,
        reprojection_error_px=max(cal_a.reprojection_error_px or 0.0, cal_b.reprojection_error_px or 0.0) or None,
        is_metric_calibrated=bool(both_mcc and not any_panning),
        is_intrinsics_calibrated=bool(cal_a.is_intrinsics_calibrated and cal_b.is_intrinsics_calibrated),
        is_panning_camera=any_panning,
        heading_sigma_deg=round(max(cal_a.heading_sigma_deg, cal_b.heading_sigma_deg), 2),
        gravity_sigma_deg=round(max(cal_a.gravity_sigma_deg, cal_b.gravity_sigma_deg), 2),
        gravity_source=f"dual:{cal_a.gravity_source}+{cal_b.gravity_source}",
        pitch_length_m=cal_a.pitch_length_m,
        k_consistent_with_pose=bool(cal_a.k_consistent_with_pose and cal_b.k_consistent_with_pose),
        calibration_notes=notes
        + [f"Dual-camera azimuth separation = {d_az:.1f} deg (|sin(d_az)| = {baseline_sin:.2f})."],
    )

    fused_audit = audit_a.model_copy(
        update={
            "video_path": f"dual:{audit_a.video_path}+{audit_b.video_path}",
            "fps": round(fused_fps, 3),
            "num_frames": n_fused,
            "raw_num_frames": n_fused,
            "duration_s": round(n_fused / max(fused_fps, 1.0), 3),
            "timebase_unreliable": bool(audit_a.timebase_unreliable or audit_b.timebase_unreliable),
            "timebase_status": (
                audit_b.timebase_status
                if (audit_b.timebase_unreliable and not audit_a.timebase_unreliable)
                else audit_a.timebase_status
            ),
            "is_vfr": bool(audit_a.is_vfr or audit_b.is_vfr),
            "blur_grade": _worse_blur(audit_a.blur_grade, audit_b.blur_grade),
            "frame_times_s": [],
            "source_frame_indices": [],
            "warnings": list(audit_a.warnings) + [w for w in audit_b.warnings if w not in audit_a.warnings],
        }
    )

    # 6. Event spotting, kinematics, and Stage 4 with the fused covariance tensor
    ev = detect_delivery_events(j_fused, fps=fused_fps, bowling_arm=bowling_arm, joint_in_frame=in_frame_fused)
    kin = extract_fast_bowling_kinematics(
        j_fused, ev, fps=fused_fps, bowling_arm=bowling_arm,
        joint_uncertainties_m=unc_fused, joint_in_frame=in_frame_fused,
    )
    base_metrics = quantify_and_gate_metrics(
        kin, fused_audit, fused_cal, events=ev, dual_baseline_sin=baseline_sin, cov_world=cov_fused
    )
    v5_bundle = extract_and_quantify_v5_biomechanics(
        kin=kin,
        audit=fused_audit,
        cal=fused_cal,
        events=ev,
        dual_baseline_sin=baseline_sin,
        cov_world_fused=cov_fused,
    )

    fs = build_fact_sheet(
        bowler_id=bowler_id,
        bowling_arm=bowling_arm,
        action_class=kin.action_class,
        pose_backend="dual_3d_ray_fusion",
        audit=fused_audit,
        cal=fused_cal,
        events=ev,
        metrics=base_metrics,
        v5_bundle=v5_bundle,
    )

    return DualFusionResult(
        sync=sync,
        alignment_method=alignment_method,
        baseline_angle_deg=round(d_az, 2),
        baseline_sin=round(baseline_sin, 3),
        fused_fps=fused_fps,
        joints_world_fused=j_fused,
        cov_world_fused=cov_fused,
        joint_uncertainties_fused=unc_fused,
        joint_in_frame_fused=in_frame_fused,
        events=ev,
        kinematics=kin,
        fact_sheet=fs,
        v5_bundle=v5_bundle,
        alignment_scale_b_to_a=round(scale_b, 4),
        step_period_s=step_period,
        notes=notes,
    )
