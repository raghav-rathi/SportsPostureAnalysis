"""Stage 3: ground-plane feet (N15) and the v6 release profile metrics (spec 11.2).

Ground-plane feet
-----------------
On a calibrated clip (pitch markings or two sets of stumps, static camera or a pan verified as rotation only),
the 2D heel and toe keypoints are cast along their camera rays onto the pitch plane (Y = 0, or the keypoint's
height above it). A planted foot's position then comes from the image and the calibration, not from the pose
model's absolute depth, which is the weakest part of monocular 3D pose.

Keypoint sources, best first:
  1. The pose model's heel and toe markers (bml_movi_87, camera frame) projected through the intrinsics the
     model ran with. The projection of a camera-frame point is the model's 2D estimate, whatever its depth.
  2. SMPL ankle and toe pixels; the ankle ray meets the plane at ankle height (0.039 x stature, Winter 2009
     anthropometric segment model) and the heel sits HEEL_BEHIND_ANKLE_M behind it along the foot.
  3. No usable pixels: the pose model's own world ankles (the old method), with the full pose covariance, so
     the interval is wider and says why.

Sigma of a cast point combines, as first-order finite differences: pixel noise (the image-plane part of the
pose model's per-joint uncertainty mapped to pixels), the keypoint height above the plane, heading and gravity
error of the calibration, relative focal-length error, and camera-position error.

Release profile (fact sheet `v6_metrics`)
-----------------------------------------
arm_angle_release_deg, release_hand_height_m, release_hand_height_pct_height, release_side_m,
release_extension_m, front_knee_change_ffc_br_deg, runup_speed_mps (refined), bfc_to_ffc_ms, ffc_to_br_ms.
Every metric carries phase, plain_label, moment_frame, joints and interval_basis, and every suppression says
why in plain words. The release point is reconstructed by casting the 2D wrist ray onto a plane anchored at the
ground-cast front heel, using the pose model only for the wrist's offset from the foot along that plane's
normal; the plane is chosen so the ray crosses it steeply (side-on: the vertical plane across the pitch line
through the wrist; behind: the vertical plane across the pitch).
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .constants import (
    FELTON_2019_CITATION,
    FELTON_2019_FEMALE_BFC_FFC_MS,
    FELTON_2019_FEMALE_FFC_BR_MS,
    FELTON_2019_MALE_BFC_FFC_MS,
    FELTON_2019_MALE_FFC_BR_MS,
    JOINT_IDX,
)
from .schemas import (
    BowlingArm,
    CameraViewClass,
    DeliveryEvents,
    EventTimestamp,
    IntervalType,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    VideoAudit,
)
from .stage2_isb_anatomy import BML_MOVI_87_IDX
from .stage3_kinematics import (
    DEPTH_TO_IMAGE_PLANE_ERROR_RATIO,
    PROFILE_HEIGHT_SIGMA_M,
    STATURE_ESTIMATE_REL,
    KinematicsResult,
    _interp_frame,
    _internal_joint_angle_deg,
    joint_world_cov,
)
from .stage3_v5_metrics import (
    HEEL_BEHIND_ANKLE_M,
    HEEL_BEHIND_ANKLE_SIGMA_M,
    NO_REFERENCE_TEXT,
    UNCALIBRATED_SCALE_REL,
    compute_3d_com_trajectory,
)
from .stage4_uncertainty import (
    _fd_grad,
    apply_accuracy_floor,
    gate_metrics_on_k_consistency,
    grade_for_sigma,
    uncertainty_fields,
)

# Ankle joint centre height above the floor as a share of stature (Winter 2009, Biomechanics and Motor Control
# of Human Movement, segment-length figure: 0.039 H).
ANKLE_HEIGHT_FRAC_STATURE = 0.039
# Height of the pose model's heel and toe markers above the sole, and of the SMPL toe joint (m), with 1-sigma.
HEEL_MARKER_HEIGHT_M = (0.03, 0.015)
TOE_POINT_HEIGHT_M = (0.025, 0.015)
ANKLE_HEIGHT_SIGMA_M = 0.015
# Pixel noise never goes below one pixel (keypoint quantisation).
MIN_KEYPOINT_SIGMA_PX = 1.0

PITCH_CAL_METHODS = ("mcc_law7_pnp", "two_wicket_geometry", "dual_3d_ray_fusion_dual_mcc_pnp")
PITCH_GRAVITY_SOURCES = ("mcc_pnp", "two_wickets")

V6_PHYSICAL_BOUNDS: Dict[str, Tuple[float, float]] = {
    "arm_angle_release_deg": (-90.0, 180.0),
    "release_hand_height_m": (0.0, 3.2),
    "release_hand_height_pct_height": (0.0, 170.0),
    "release_side_m": (-3.0, 3.0),
    "release_extension_m": (-1.5, 2.5),
    "front_knee_change_ffc_br_deg": (-90.0, 90.0),
    "runup_speed_mps": (0.0, 12.0),
    "bfc_to_ffc_ms": (0.0, 1000.0),
    "ffc_to_br_ms": (0.0, 1000.0),
}


# ---------------------------------------------------------------------------------------------------------
# Ground-plane casting
# ---------------------------------------------------------------------------------------------------------


def cast_pixel_to_plane(
    uv: Sequence[float],
    K: np.ndarray,
    R: np.ndarray,
    t: np.ndarray,
    normal_axis: int,
    offset: float,
) -> Optional[np.ndarray]:
    """Intersect the camera ray through pixel `uv` with the world plane X[normal_axis] = offset.

    `K` is a zero-skew pinhole matrix. Returns the world point, or None when the ray does not reach the plane
    in front of the camera.
    """
    Kf = np.asarray(K, dtype=np.float64)
    ray_cam = np.array([(float(uv[0]) - Kf[0, 2]) / Kf[0, 0], (float(uv[1]) - Kf[1, 2]) / Kf[1, 1], 1.0])
    Rm = np.asarray(R, dtype=np.float64)
    ray_w = Rm.T @ ray_cam
    C = -Rm.T @ np.asarray(t, dtype=np.float64).reshape(3)
    if abs(ray_w[normal_axis]) < 1e-9:
        return None
    lam = (float(offset) - C[normal_axis]) / ray_w[normal_axis]
    if lam <= 0.05:
        return None
    return C + lam * ray_w


def cast_pixel_to_plane_y(
    uv: Sequence[float],
    K: np.ndarray,
    R: np.ndarray,
    t: np.ndarray,
    plane_y: float = 0.0,
) -> Optional[np.ndarray]:
    """Intersect the camera ray through pixel `uv` with the horizontal plane Y = plane_y (pitch world)."""
    return cast_pixel_to_plane(uv, K, R, t, 1, plane_y)


def _rot_axis(axis: int, rad: float) -> np.ndarray:
    c, s = math.cos(rad), math.sin(rad)
    if axis == 0:
        return np.array([[1.0, 0.0, 0.0], [0.0, c, -s], [0.0, s, c]])
    if axis == 1:
        return np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]])
    return np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])


@dataclass
class _CamPose:
    K: np.ndarray
    R: np.ndarray
    t: np.ndarray


def calibration_pixel_sigma(cal: PitchCalibration) -> float:
    """Equivalent pixel error of the calibration for points near its landmarks.

    A pose solved from pitch landmarks reproduces those landmarks to about their own pixel accuracy, so for
    ground points near the creases or stumps the calibration error acts like an extra pixel error of that size:
    the larger of the solve's mean reprojection error and the landmark localisation (2 px for clicked marks,
    1.5 px for detected stump heights). Rotating the camera freely by its heading or gravity sigma would ignore
    that the solve must still fit the landmarks, and grossly overstates errors along grazing rays.
    """
    if cal.method == "two_wicket_geometry":
        return 1.5
    return max(float(cal.reprojection_error_px or 0.0), 2.0)


def _point_cov_fd(
    fn: Callable[[_CamPose, np.ndarray, float], Optional[np.ndarray]],
    pose: _CamPose,
    uv: np.ndarray,
    sigma_px: float,
    plane_param: float,
    sigma_plane_param: float,
    cal: PitchCalibration,
    include_systematic: bool = True,
) -> Optional[np.ndarray]:
    """3x3 covariance of a cast point (first-order finite differences).

    Terms: keypoint pixel noise and the calibration's equivalent pixel error (both through the pixel Jacobian),
    the plane parameter's error (keypoint height or anchoring offset), and a scale term: the relative focal
    length (or camera distance) error stretches positions away from the pitch origin at the bowling stumps,
    where the landmarks pin the solution.
    """
    p0 = fn(pose, uv, plane_param)
    if p0 is None:
        return None
    cov = np.zeros((3, 3))
    s_px_total = math.hypot(sigma_px, calibration_pixel_sigma(cal)) if include_systematic else sigma_px
    for d_uv in (np.array([1.0, 0.0]), np.array([0.0, 1.0])):
        pp, pm = fn(pose, uv + d_uv, plane_param), fn(pose, uv - d_uv, plane_param)
        if pp is None or pm is None:
            return None
        g = 0.5 * (pp - pm) * s_px_total
        cov += np.outer(g, g)
    if sigma_plane_param > 0.0:
        pp, pm = fn(pose, uv, plane_param + sigma_plane_param), fn(pose, uv, plane_param - sigma_plane_param)
        if pp is None or pm is None:
            return None
        g = 0.5 * (pp - pm)
        cov += np.outer(g, g)
    f_rel = float(cal.focal_sigma_rel or 0.0) if include_systematic else 0.0
    if f_rel > 0.0:
        g = f_rel * np.array([p0[0], 0.0, p0[2]])
        cov += np.outer(g, g)
    return cov


@dataclass
class GroundPlaneFeet:
    """Planted heel positions on the pitch plane and their 1-sigma (pitch X and Z), plus per-frame casts."""

    source: str  # "ground_plane_cast_heel_marker" | "ground_plane_cast_ankle" | "pose_model_world"
    front_heel_ffc: Optional[np.ndarray]
    rear_heel_bfc: Optional[np.ndarray]
    front_heel_sigma_m: np.ndarray
    rear_heel_sigma_m: np.ndarray
    front_heel_series: Optional[np.ndarray] = None  # (T, 3), NaN where no cast
    rear_heel_series: Optional[np.ndarray] = None
    front_heel_sigma_series: Optional[np.ndarray] = None  # (T, 2) 1-sigma along pitch X and Z (m)
    rear_heel_sigma_series: Optional[np.ndarray] = None
    note: str = ""

    @property
    def is_ground_cast(self) -> bool:
        return self.source.startswith("ground_plane_cast")

    def planted_world(self) -> Dict[str, np.ndarray]:
        """Dict for `extract_fast_bowling_kinematics(planted_feet_world=...)`."""
        out: Dict[str, np.ndarray] = {}
        if self.front_heel_ffc is not None:
            out["front_heel_ffc"] = self.front_heel_ffc
        if self.rear_heel_bfc is not None:
            out["rear_heel_bfc"] = self.rear_heel_bfc
        return out


def _per_frame_poses(
    cal: PitchCalibration,
    n: int,
    R_per_frame: Optional[np.ndarray],
    t_per_frame: Optional[np.ndarray],
) -> List[_CamPose]:
    K = np.asarray(cal.camera_matrix_K, dtype=np.float64)
    if R_per_frame is not None and t_per_frame is not None and len(R_per_frame) == n:
        return [_CamPose(K, np.asarray(R_per_frame[i], dtype=np.float64), np.asarray(t_per_frame[i], dtype=np.float64)) for i in range(n)]
    R = np.asarray(cal.rotation_matrix_R, dtype=np.float64)
    t = np.asarray(cal.translation_t, dtype=np.float64)
    return [_CamPose(K, R, t)] * n


def _keypoint_sigma_px(u_j: float, depth_m: float, f_px: float) -> float:
    """Image-plane part of the pose model's per-joint uncertainty, in pixels at the joint's depth."""
    k = DEPTH_TO_IMAGE_PLANE_ERROR_RATIO
    s_plane_m = max(float(u_j), 0.0) / math.sqrt(2.0 + k * k)
    return max(s_plane_m * f_px / max(depth_m, 0.5), MIN_KEYPOINT_SIGMA_PX)


def ground_cast_allowed(cal: PitchCalibration, pan_verified: bool) -> Optional[str]:
    """None when the clip supports ground-plane casting, otherwise the plain reason why not."""
    if cal.method not in PITCH_CAL_METHODS or not cal.is_intrinsics_calibrated:
        return "the pitch is not calibrated (mark the creases or show both sets of stumps)"
    if cal.is_panning_camera and not pan_verified:
        return "the camera moved and the pan was not checked as rotation only"
    return None


def contact_search_frames(fps: float) -> int:
    """Frames searched before a detected foot contact for the stationary-heel refinement (60 ms, at least 2)."""
    return int(math.ceil(max(2.0, 0.06 * fps)))


def cast_planted_feet(
    kin: KinematicsResult,
    cal: PitchCalibration,
    events: DeliveryEvents,
    joints2d_px: Optional[np.ndarray] = None,
    joints_cam_m: Optional[np.ndarray] = None,
    markers87_cam_m: Optional[np.ndarray] = None,
    K_pose: Optional[np.ndarray] = None,
    R_per_frame: Optional[np.ndarray] = None,
    t_per_frame: Optional[np.ndarray] = None,
    pan_verified: bool = False,
) -> GroundPlaneFeet:
    """Planted front heel (FFC to BR) and rear heel (BFC to BFC + 30 ms) on the pitch plane, with sigma.

    Falls back to the pose model's world ankles (with wider, honest sigma) when the clip is not calibrated or
    no 2D foot keypoints exist.
    """
    j = kin.joints_world_smoothed
    assert j is not None
    n = j.shape[0]
    fps = max(float(kin.fps), 1.0)
    is_right = kin.bowling_arm == BowlingArm.RIGHT
    f_side, r_side = ("l", "r") if is_right else ("r", "l")
    f_ank_i, r_ank_i = JOINT_IDX[f_side + "ank"], JOINT_IDX[r_side + "ank"]
    f_toe_i, r_toe_i = JOINT_IDX[f_side + "toe"], JOINT_IDX[r_side + "toe"]
    unc = kin.joint_uncertainties_array if kin.joint_uncertainties_array is not None else np.full((n, 24), 0.035)
    stature = float(kin.estimated_stature_m)

    i_bfc = int(np.clip(round(events.bfc.frame_float), 0, n - 1))
    i_ffc = int(np.clip(round(events.ffc.frame_float), i_bfc, n - 1))
    i_br = int(np.clip(round(events.br.frame_float), i_ffc, n - 1))
    front_win = list(range(i_ffc, max(i_ffc, i_br) + 1))
    rear_win = list(range(i_bfc, min(n - 1, max(i_bfc, int(round(events.bfc.frame_float + 0.03 * fps)))) + 1))
    # Casts are only needed in the planted windows and the contact-search windows before them.
    search = contact_search_frames(fps) + 2
    cast_frames = sorted(
        set(range(max(0, i_ffc - search), i_br + 1)) | set(range(max(0, i_bfc - search), rear_win[-1] + 1))
    )

    blocked = ground_cast_allowed(cal, pan_verified)
    poses = _per_frame_poses(cal, n, R_per_frame, t_per_frame)
    f_cal = float(np.asarray(cal.camera_matrix_K)[0][0])

    def _fallback(reason: str) -> GroundPlaneFeet:
        R_w2c = np.asarray(cal.rotation_matrix_R, dtype=np.float64)

        def _one(ank_i: int, frames: List[int]) -> Tuple[np.ndarray, np.ndarray]:
            pts = np.array([j[i, ank_i] for i in frames])
            p = np.median(pts, axis=0)
            p = np.array([p[0] - HEEL_BEHIND_ANKLE_M, 0.0, p[2]])
            c = joint_world_cov(R_w2c, float(np.median(unc[frames, ank_i])))
            sig = np.sqrt(np.array([c[0, 0], c[2, 2]]) + HEEL_BEHIND_ANKLE_SIGMA_M**2)
            return p, sig

        fh, fs = _one(f_ank_i, front_win)
        rh, rs = _one(r_ank_i, rear_win)
        return GroundPlaneFeet(
            source="pose_model_world",
            front_heel_ffc=fh,
            rear_heel_bfc=rh,
            front_heel_sigma_m=fs,
            rear_heel_sigma_m=rs,
            note=f"Feet placed from the pose model's 3D ankles because {reason}; these depend on the model's depth.",
        )

    if blocked is not None:
        return _fallback(blocked)

    # Choose the keypoint source
    use_markers = (
        markers87_cam_m is not None
        and markers87_cam_m.shape[:2] == (n, 87)
        and np.all(np.isfinite(markers87_cam_m[:, BML_MOVI_87_IDX[f_side + "hee"]]))
    )
    use_smpl2d = joints2d_px is not None and joints2d_px.shape[:2] == (n, 24)
    if not use_markers and not use_smpl2d:
        return _fallback("no 2D foot keypoints were available")
    Kp = np.asarray(K_pose if K_pose is not None else cal.camera_matrix_K, dtype=np.float64)

    def _depth(ji: int, i: int) -> float:
        if joints_cam_m is not None and joints_cam_m.shape[0] == n:
            return float(joints_cam_m[i, ji, 2])
        pose = poses[i]
        return float((pose.R @ j[i, ji] + pose.t)[2])

    def _proj(X: np.ndarray) -> np.ndarray:
        uvw = Kp @ X
        return uvw[:2] / max(uvw[2], 1e-6)

    def _cast_y(pose: _CamPose, uv: np.ndarray, h: float) -> Optional[np.ndarray]:
        return cast_pixel_to_plane_y(uv, pose.K, pose.R, pose.t, h)

    def _heel_series(side: str, ank_i: int, toe_i: int) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Per-frame heel casts, full 1-sigma (X, Z) and the frame-to-frame random part of it (X, Z)."""
        series = np.full((n, 3), np.nan)
        sig_full = np.full((n, 2), np.nan)
        sig_rand = np.full((n, 2), np.nan)
        for i in cast_frames:
            pose = poses[i]
            if use_markers:
                X = markers87_cam_m[i, BML_MOVI_87_IDX[side + "hee"]]
                uv = _proj(X)
                s_px = _keypoint_sigma_px(float(unc[i, ank_i]), float(X[2]), f_cal)
                h, sh = HEEL_MARKER_HEIGHT_M
                extra_var = 0.0
                p = _cast_y(pose, uv, h)
            else:
                uv = np.asarray(joints2d_px[i, ank_i], dtype=np.float64)
                uv_t = np.asarray(joints2d_px[i, toe_i], dtype=np.float64)
                if not (np.all(np.isfinite(uv)) and np.all(np.isfinite(uv_t))):
                    continue
                h, sh = ANKLE_HEIGHT_FRAC_STATURE * stature, ANKLE_HEIGHT_SIGMA_M
                s_px = _keypoint_sigma_px(float(unc[i, ank_i]), _depth(ank_i, i), f_cal)
                extra_var = HEEL_BEHIND_ANKLE_SIGMA_M**2
                pa = _cast_y(pose, uv, h)
                pt = _cast_y(pose, uv_t, TOE_POINT_HEIGHT_M[0])
                if pa is None or pt is None:
                    continue
                foot = np.array([pt[0] - pa[0], 0.0, pt[2] - pa[2]])
                fl = float(np.linalg.norm(foot))
                fdir = foot / fl if fl > 0.05 else np.array([1.0, 0.0, 0.0])
                p = np.array([pa[0], 0.0, pa[2]]) - HEEL_BEHIND_ANKLE_M * fdir
            if p is None:
                continue
            cov = _point_cov_fd(_cast_y, pose, uv, s_px, h, sh, cal)
            cov_r = _point_cov_fd(_cast_y, pose, uv, s_px, h, 0.0, cal, include_systematic=False)
            if cov is None or cov_r is None:
                continue
            series[i] = np.array([p[0], 0.0, p[2]])
            sig_full[i] = np.sqrt(np.array([cov[0, 0], cov[2, 2]]) + extra_var)
            sig_rand[i] = np.sqrt(np.array([cov_r[0, 0], cov_r[2, 2]]))
        return series, sig_full, sig_rand

    f_series, f_sig, f_rand = _heel_series(f_side, f_ank_i, f_toe_i)
    r_series, r_sig, r_rand = _heel_series(r_side, r_ank_i, r_toe_i)

    def _planted(series: np.ndarray, sig: np.ndarray, rand: np.ndarray, frames: List[int]) -> Tuple[Optional[np.ndarray], np.ndarray]:
        ok = [i for i in frames if np.all(np.isfinite(series[i]))]
        if not ok:
            return None, np.array([np.nan, np.nan])
        pts = series[ok]
        p = np.median(pts, axis=0)
        # The systematic part (calibration, keypoint height) is shared by all frames and is not averaged down;
        # the random part is kept at its single-frame size (conservative for correlated pose errors).
        s = np.median(sig[ok], axis=0)
        # A planted heel should not move; if the casts scatter more than their random sigma, widen by the scatter.
        if len(ok) >= 3:
            spread = np.std(pts[:, [0, 2]], axis=0)
            excess = np.sqrt(np.maximum(spread**2 - np.median(rand[ok], axis=0) ** 2, 0.0))
            s = np.sqrt(s**2 + excess**2)
        return p, s

    fh, fs = _planted(f_series, f_sig, f_rand, front_win)
    rh, rs = _planted(r_series, r_sig, r_rand, rear_win)
    if fh is None or rh is None:
        return _fallback("the feet could not be cast onto the pitch in the planted frames")
    src = "ground_plane_cast_heel_marker" if use_markers else "ground_plane_cast_ankle"
    return GroundPlaneFeet(
        source=src,
        front_heel_ffc=fh,
        rear_heel_bfc=rh,
        front_heel_sigma_m=fs,
        rear_heel_sigma_m=rs,
        front_heel_series=f_series,
        rear_heel_series=r_series,
        front_heel_sigma_series=f_rand,
        rear_heel_sigma_series=r_rand,
        note=(
            "Planted heels cast from the image onto the calibrated pitch plane "
            + ("(pose-model heel markers)." if use_markers else "(ankle and toe keypoints with a heel offset).")
        ),
    )


def _contact_from_stationary(
    series: np.ndarray,
    sig: np.ndarray,
    planted: np.ndarray,
    frame_guess: float,
    fps: float,
    lo: int,
    hi: int,
) -> Optional[Tuple[float, float]]:
    """First frame from which the cast heel stays within 3 sigma of its planted position, with sub-frame timing.

    Distances are Mahalanobis distances with the per-frame random sigma along pitch X and Z (`sig`, shape
    (T, 2)); systematic calibration error is shared by every frame and cancels against the planted median.
    Returns `(frame_float, sigma_ms)` or None. The contact lies between the last frame outside the 3-sigma
    ellipse and the first frame inside; linear interpolation gives the crossing. Its sigma is the frame
    quantisation (1/fps/sqrt(12)) and the threshold ambiguity (3 sigma / approach rate) in quadrature.
    """
    n = len(series)
    lo = max(1, lo)
    hi = min(n - 1, hi)
    if hi <= lo:
        return None
    s = np.where(np.isfinite(sig), np.maximum(sig, 1e-4), np.inf)
    dm = np.sqrt(np.sum(((series[:, [0, 2]] - planted[[0, 2]]) / s) ** 2, axis=1))
    inside = np.isfinite(dm) & (dm <= 3.0)
    first = None
    for i in range(lo, hi + 1):
        if inside[i] and np.all(inside[i : hi + 1]) and np.isfinite(dm[i - 1]) and not inside[i - 1]:
            first = i
            break
    if first is None:
        return None
    d0, d1 = float(dm[first - 1] - 3.0), float(dm[first] - 3.0)
    frac = float(np.clip(d0 / max(d0 - d1, 1e-9), 0.0, 1.0))
    ff = (first - 1) + frac
    rate = max(float(dm[first - 1] - dm[first]) * fps, 1e-3)  # sigma units per second
    q_s = 1.0 / (fps * math.sqrt(12.0))
    thr_s = 3.0 / rate
    if abs(ff - frame_guess) > max(2.0, 0.05 * fps):
        return None
    return ff, 1000.0 * math.hypot(q_s, thr_s)


def refine_foot_contacts(
    events: DeliveryEvents,
    feet: GroundPlaneFeet,
    fps: float,
    frame_times_s: Optional[Sequence[float]] = None,
) -> DeliveryEvents:
    """Refine BFC and FFC from when the ground-cast heel stops moving (N15 foot-contact refinement).

    A refined time replaces the detector's only when its own sigma is smaller (it usually is at 25 to 60 fps,
    where the detector's frame-rate term dominates). Durations are recomputed from frame times.
    """
    if not feet.is_ground_cast or feet.front_heel_series is None or feet.rear_heel_series is None:
        return events
    n = len(feet.front_heel_series)
    times = (
        np.asarray(frame_times_s, dtype=np.float64)
        if frame_times_s is not None and len(frame_times_s) == n
        else np.arange(n, dtype=np.float64) / max(fps, 1.0)
    )

    def _event_at(ev: EventTimestamp, ff: float, sigma_ms: float) -> EventTimestamp:
        idx = int(np.clip(round(ff), 0, n - 1))
        src = ev.source_frame_idx
        if ev.source_frame_idx is not None:
            src = int(ev.source_frame_idx) + (idx - ev.frame_idx)
        return ev.model_copy(
            update={
                "frame_float": round(ff, 3),
                "frame_idx": idx,
                "source_frame_idx": src,
                "timestamp_s": round(float(np.interp(ff, np.arange(n, dtype=np.float64), times)), 4),
                "timing_uncertainty_ms": round(sigma_ms, 2),
                "detection_method": ev.detection_method + "+ground_plane_heel_stationary",
            }
        )

    new_ffc, new_bfc = events.ffc, events.bfc
    win = contact_search_frames(fps)
    if feet.front_heel_ffc is not None and feet.front_heel_sigma_series is not None:
        res = _contact_from_stationary(
            feet.front_heel_series, feet.front_heel_sigma_series, feet.front_heel_ffc,
            events.ffc.frame_float, fps, int(events.ffc.frame_float) - win, int(events.br.frame_float),
        )
        if res is not None and res[1] < events.ffc.timing_uncertainty_ms and res[0] < events.br.frame_float:
            new_ffc = _event_at(events.ffc, res[0], res[1])
    if feet.rear_heel_bfc is not None and feet.rear_heel_sigma_series is not None:
        hi_b = int(round(events.bfc.frame_float + 0.03 * fps))
        res = _contact_from_stationary(
            feet.rear_heel_series, feet.rear_heel_sigma_series, feet.rear_heel_bfc,
            events.bfc.frame_float, fps, int(events.bfc.frame_float) - win, hi_b,
        )
        if res is not None and res[1] < events.bfc.timing_uncertainty_ms and res[0] < new_ffc.frame_float:
            new_bfc = _event_at(events.bfc, res[0], res[1])
    if new_ffc is events.ffc and new_bfc is events.bfc:
        return events
    return events.model_copy(
        update={
            "bfc": new_bfc,
            "ffc": new_ffc,
            "delivery_stride_duration_ms": round(max((new_ffc.timestamp_s - new_bfc.timestamp_s) * 1000.0, 1.0), 1),
            "ffc_to_br_duration_ms": round(max((events.br.timestamp_s - new_ffc.timestamp_s) * 1000.0, 1.0), 1),
        }
    )


# ---------------------------------------------------------------------------------------------------------
# Release profile metrics
# ---------------------------------------------------------------------------------------------------------


@dataclass
class ReleaseProfileResult:
    v6_metrics: Dict[str, MetricEstimate]
    release_point_world: Optional[np.ndarray] = None  # wrist at release, pitch world (m)
    release_point_method: str = "none"
    notes: List[str] = field(default_factory=list)


def _view_axes(cal: PitchCalibration) -> Tuple[float, float, bool]:
    az = abs(cal.azimuth_deg) % 360.0
    az = 360.0 - az if az > 180.0 else az
    return abs(math.sin(math.radians(az))), abs(math.cos(math.radians(az))), cal.view_class == CameraViewClass.DUAL_VIEW_FUSED


def compute_release_profile(
    kin: KinematicsResult,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    feet: Optional[GroundPlaneFeet] = None,
    joints2d_px: Optional[np.ndarray] = None,
    R_per_frame: Optional[np.ndarray] = None,
    t_per_frame: Optional[np.ndarray] = None,
    pan_verified: bool = False,
    profile_height_m: Optional[float] = None,
    sex: str = "male",
    interval_type: IntervalType = "analytical_uncertainty",
    dual_baseline_sin: Optional[float] = None,
) -> ReleaseProfileResult:
    """Compute the spec 11.2 release profile metrics with intervals or plain-language suppressions."""
    j = kin.joints_world_smoothed
    assert j is not None
    n = j.shape[0]
    fps = max(float(audit.fps), 1.0)
    is_right = kin.bowling_arm == BowlingArm.RIGHT
    sign_arm = 1.0 if is_right else -1.0
    b, nb = ("r", "l") if is_right else ("l", "r")
    f_side = "l" if is_right else "r"
    b_sho_i, b_wri_i = JOINT_IDX[b + "sho"], JOINT_IDX[b + "wri"]
    f_hip_i, f_kne_i, f_ank_i = JOINT_IDX[f_side + "hip"], JOINT_IDX[f_side + "kne"], JOINT_IDX[f_side + "ank"]
    R_w2c = np.asarray(cal.rotation_matrix_R, dtype=np.float64)
    sin_side, cos_rear, is_dual = _view_axes(cal)
    is_dual_orth = is_dual and (dual_baseline_sin is None or dual_baseline_sin >= 0.45)
    unc = kin.joint_uncertainties_array if kin.joint_uncertainties_array is not None else np.full((n, 24), 0.035)
    frames_idx = np.arange(n, dtype=np.float64)
    times = np.asarray(audit.frame_times_s, dtype=np.float64) if len(audit.frame_times_s) == n else frames_idx / fps
    s_bfc = float(events.bfc.timing_uncertainty_ms) / 1000.0
    s_ffc = float(events.ffc.timing_uncertainty_ms) / 1000.0
    s_br = float(events.br.timing_uncertainty_ms) / 1000.0
    br_f, ffc_f, bfc_f = events.br.frame_float, events.ffc.frame_float, events.bfc.frame_float
    heading_rad = math.radians(max(float(cal.heading_sigma_deg), 0.0))
    gravity_rad = math.radians(max(float(cal.gravity_sigma_deg), 0.0))
    notes: List[str] = []

    def _at(series: np.ndarray, f_fl: float) -> float:
        return float(np.interp(f_fl, frames_idx, series))

    def _rate(series: np.ndarray, f_fl: float) -> float:
        return abs(_at(np.gradient(np.asarray(series, dtype=np.float64)) * fps, f_fl))

    def _cov(ji: int, f_fl: float) -> np.ndarray:
        return joint_world_cov(R_w2c, float(_interp_frame(unc[:, ji], f_fl)), is_dual_orth)

    def _pt(ji: int, f_fl: float) -> np.ndarray:
        return _interp_frame(j[:, ji], f_fl)

    def _var_fn(func: Callable[[np.ndarray], float], j_ids: List[int], f_fl: float) -> float:
        pts = np.stack([_pt(ji, f_fl) for ji in j_ids], axis=0)
        g = _fd_grad(func, pts)
        return max(sum(float(g[k] @ _cov(ji, f_fl) @ g[k]) for k, ji in enumerate(j_ids)), 0.0)

    base_block: Optional[str] = None
    if not events.is_complete_delivery:
        base_block = "No complete release was found in this clip, so release measurements are not shown."

    def _est(
        key: str,
        label: str,
        plain_label: str,
        unit: str,
        phase: str,
        anchor: str,
        joints: List[str],
        value: Optional[float],
        sig_parts: Dict[str, float],
        sup_thresh: float,
        view_grade: ObservabilityGrade,
        definition: str,
        reference: str,
        source: str,
        block: Optional[str] = None,
        anchors_conf: Tuple[str, ...] = ("br",),
    ) -> MetricEstimate:
        ev_map = {"bfc": events.bfc, "ffc": events.ffc, "br": events.br}
        moment = int(ev_map[anchor].frame_idx) if anchor in ev_map else None
        sig_clip = math.sqrt(sum(max(v, 0.0) ** 2 for v in sig_parts.values()))
        sig_tot = apply_accuracy_floor(key, sig_clip)[0]
        reason = base_block or block
        min_conf = min(ev_map[a].confidence for a in anchors_conf)
        lo_b, hi_b = V6_PHYSICAL_BOUNDS[key]
        if reason is None and (value is None or not math.isfinite(value)):
            reason = "The body points needed for this were not found in the frames that matter."
        if reason is None and min_conf < 0.30:
            reason = "The moment this is measured at could not be found reliably (a foot was cropped or the event hit the clip edge)."
        if reason is None and kin.long_gap_mask is not None and any(
            bool(np.any(kin.long_gap_mask[max(0, ev_map[a].frame_idx - 1) : min(n, ev_map[a].frame_idx + 2)]))
            for a in anchors_conf
        ):
            reason = "The bowler was not tracked around this moment (the pose was filled in across a long gap)."
        if reason is None and sig_clip > sup_thresh:
            reason = (
                f"Too uncertain to show: about +-{1.96 * sig_clip:.2f} {unit} on this clip, more than the "
                f"+-{1.96 * sup_thresh:.2f} {unit} limit for a useful reading."
            )
        if reason is None and not (lo_b <= float(value) <= hi_b):
            reason = "The reading came out physically impossible, so the pose is not reliable at this moment."
        common = dict(
            key=key,
            label=label,
            unit=unit,
            interval_type=interval_type,
            **uncertainty_fields(key, sig_clip),
            sigma_temporal=round(sig_parts.get("timing", 0.0), 3),
            sigma_epistemic=round(sig_parts.get("pose", 0.0), 3),
            sigma_calibration=round(sig_parts.get("calibration", 0.0), 3),
            sigma_projective=round(sig_parts.get("depth", 0.0), 3),
            definition_note=definition,
            empirical_reference=reference,
            literature_source=source,
            phase=phase,
            plain_label=plain_label,
            moment_frame=moment,
            joints=joints,
        )
        if reason is not None:
            return MetricEstimate(
                value=None, ci_low=None, ci_high=None, observability=ObservabilityGrade.UNMEASURABLE,
                suppressed=True, suppression_reason=reason, **common,
            )
        v = float(value)
        lo, hi = max(lo_b, v - 1.96 * sig_tot), min(hi_b, v + 1.96 * sig_tot)
        vr = round(v, 3)
        return MetricEstimate(
            value=vr, ci_low=min(round(lo, 3), vr), ci_high=max(round(hi, 3), vr),
            observability=grade_for_sigma(key, sig_tot, view_grade, audit.blur_grade, unit),
            suppressed=False, suppression_reason=None, **common,
        )

    out: Dict[str, MetricEstimate] = {}
    behind_like = is_dual or cos_rear >= math.cos(math.radians(30.0))
    side_like = is_dual or sin_side >= math.cos(math.radians(30.0))
    metric_ok = cal.is_metric_calibrated or (pan_verified and cal.is_intrinsics_calibrated)
    pitch_gravity = cal.gravity_source in PITCH_GRAVITY_SOURCES
    pan_block = (
        "The camera moved during the clip and the pan was not checked as rotation only; use a tripod or let the "
        "app verify the pan."
        if (cal.is_panning_camera and not pan_verified)
        else None
    )

    # 1. Arm angle at release (Statcast convention) -------------------------------------------------------
    def _fn_arm_angle(p: np.ndarray) -> float:
        d = p[1] - p[0]
        return float(math.degrees(math.atan2(d[1], sign_arm * d[2])))

    arm_series = np.degrees(np.arctan2(j[:, b_wri_i, 1] - j[:, b_sho_i, 1], sign_arm * (j[:, b_wri_i, 2] - j[:, b_sho_i, 2])))
    arm_val = _at(arm_series, br_f)
    d_sw = _pt(b_wri_i, br_f) - _pt(b_sho_i, br_f)

    def _arm_angle_rot(Q: np.ndarray) -> float:
        dq = Q @ d_sw
        return float(math.degrees(math.atan2(dq[1], sign_arm * dq[2])))

    arm_cal_heading = 0.5 * abs(_arm_angle_rot(_rot_axis(1, heading_rad)) - _arm_angle_rot(_rot_axis(1, -heading_rad)))
    out["arm_angle_release_deg"] = _est(
        "arm_angle_release_deg",
        "Arm angle at release",
        "Arm angle at release (0 = flat out to the side, 90 = straight up)",
        "deg", "release", "br", [b + "sho", b + "wri"], arm_val,
        {
            "pose": math.sqrt(_var_fn(_fn_arm_angle, [b_sho_i, b_wri_i], br_f)),
            "timing": _rate(arm_series, br_f) * s_br,
            # Gravity error tilts the plane facing down the pitch one for one; heading error mixes in the
            # along-pitch part of the arm.
            "calibration": math.hypot(float(cal.gravity_sigma_deg), arm_cal_heading),
        },
        15.0,
        ObservabilityGrade.HIGH if (is_dual or cos_rear >= 0.94) else ObservabilityGrade.MODERATE,
        "Angle between horizontal and the bowling shoulder-to-wrist line at release, measured in the plane facing "
        "down the pitch (Statcast convention: 0 deg horizontal, 90 deg vertical over the top; above 90 means the hand "
        "crossed over the head).",
        NO_REFERENCE_TEXT,
        "Statcast arm-angle convention (MLB, 2024), applied to bowling",
        block=None if behind_like else "Arm angle needs a camera behind or in front of the bowler",
    )

    # 2. Release point: anchored reconstruction of the wrist at release --------------------------------------
    wri_nlf = _pt(b_wri_i, br_f)
    ank_nlf = _pt(f_ank_i, br_f)
    rel_point: Optional[np.ndarray] = None
    rel_cov: Optional[np.ndarray] = None
    rel_method = "pose_model_world"
    cast_block = ground_cast_allowed(cal, pan_verified)
    if (
        cast_block is None
        and feet is not None
        and feet.is_ground_cast
        and feet.front_heel_ffc is not None
        and joints2d_px is not None
        and joints2d_px.shape[:2] == (n, 24)
    ):
        poses = _per_frame_poses(cal, n, R_per_frame, t_per_frame)
        pose_br = poses[int(np.clip(round(br_f), 0, n - 1))]
        uv_w = np.array(_interp_frame(joints2d_px[:, b_wri_i], br_f), dtype=np.float64)
        heel_nlf = np.array([ank_nlf[0] - HEEL_BEHIND_ANKLE_M, 0.0, ank_nlf[2]])
        delta = wri_nlf - heel_nlf
        axis = 2 if sin_side >= cos_rear else 0  # plane normal: Z for side-on views, X for behind/front views
        offset = float(feet.front_heel_ffc[axis] + delta[axis])
        c_rel = _cov(b_wri_i, br_f) + _cov(f_ank_i, br_f)
        sig_offset = math.sqrt(float(c_rel[axis, axis]) + float(feet.front_heel_sigma_m[0 if axis == 0 else 1]) ** 2)
        depth_w = float((pose_br.R @ wri_nlf + pose_br.t)[2])
        s_px = _keypoint_sigma_px(float(_interp_frame(unc[:, b_wri_i], br_f)), depth_w, float(pose_br.K[0, 0]))

        def _cast_plane(pose: _CamPose, uv: np.ndarray, off: float) -> Optional[np.ndarray]:
            return cast_pixel_to_plane(uv, pose.K, pose.R, pose.t, axis, off)

        if np.all(np.isfinite(uv_w)):
            rel_point = _cast_plane(pose_br, uv_w, offset)
            if rel_point is not None:
                rel_cov = _point_cov_fd(_cast_plane, pose_br, uv_w, s_px, offset, sig_offset, cal)
                rel_method = "ground_anchored_ray"
    if rel_point is None or rel_cov is None:
        rel_point = wri_nlf.copy()
        rel_cov = _cov(b_wri_i, br_f)
        rel_method = "pose_model_world"
    notes.append(
        "Release point from the wrist ray cast onto a plane anchored at the ground-cast front heel."
        if rel_method == "ground_anchored_ray"
        else "Release point from the pose model's 3D wrist (depends on the model's depth)."
    )

    # Hand height above the ground at release
    if rel_method == "ground_anchored_ray":
        h_val = float(rel_point[1])
        h_parts = {"pose": math.sqrt(max(float(rel_cov[1, 1]), 0.0)), "timing": _rate(j[:, b_wri_i, 1], br_f) * s_br}
        h_def_src = "the wrist ray cast onto a plane anchored at the ground-cast front heel"
    else:
        h_val = float(kin.scalars.get("release_height_m", float("nan")))
        c_wa = _cov(b_wri_i, br_f) + _cov(f_ank_i, br_f)
        d_h = float(np.linalg.norm((wri_nlf - ank_nlf)[[0, 2]]))
        h_parts = {
            "pose": math.sqrt(max(float(c_wa[1, 1]), 0.0)),
            "timing": _rate(j[:, b_wri_i, 1], br_f) * s_br,
            "calibration": d_h * gravity_rad,
            "scale": (float(cal.focal_sigma_rel or 0.0) if cal.is_metric_calibrated else UNCALIBRATED_SCALE_REL) * abs(h_val if math.isfinite(h_val) else 0.0),
            # The pose model's wrist height is a chain of its own segment lengths; calibrating the camera does not
            # fix limb proportions, so the same skeleton-proportion term as release_height_m applies (stage 4).
            "proportion": STATURE_ESTIMATE_REL * abs(h_val if math.isfinite(h_val) else 0.0),
        }
        h_def_src = "the pose model's 3D wrist above the front-foot ground level"
    h_block = pan_block
    if h_block is None and not (cal.is_intrinsics_calibrated and pitch_gravity):
        h_block = "Hand height in metres needs the pitch calibrated: mark the creases or show both sets of stumps."
    out["release_hand_height_m"] = _est(
        "release_hand_height_m",
        "Bowling-hand height at release (wrist)",
        "Hand height at release (wrist, above the ground)",
        "m", "release", "br", [b + "wri"], h_val, h_parts, 0.20,
        ObservabilityGrade.HIGH if (side_like or is_dual) else ObservabilityGrade.MODERATE,
        f"Height of the bowling wrist above the pitch at release, from {h_def_src}. This is the wrist, not the ball.",
        "No published norm for wrist height at release; ball-release heights are not comparable.",
        "Wrist height (descriptive)",
        block=h_block,
        anchors_conf=("ffc", "br"),
    )

    # Hand height as a share of body height
    if profile_height_m is not None and profile_height_m > 0.5:
        H, sH, h_src = float(profile_height_m), PROFILE_HEIGHT_SIGMA_M, "your profile height"
    else:
        H, sH, h_src = float(kin.estimated_stature_m), float(kin.estimated_stature_sigma_m), "height estimated from the video"
    pct_block = pan_block
    if cal.is_intrinsics_calibrated and pitch_gravity:
        pct_val = 100.0 * h_val / max(H, 1.0) if math.isfinite(h_val) else float("nan")
        pct_parts = {k: 100.0 * v / max(H, 1.0) for k, v in h_parts.items()}
        pct_parts["height"] = abs(pct_val) * sH / max(H, 1.0) if math.isfinite(pct_val) else 0.0
    elif profile_height_m is None:
        # Uncalibrated: the pose model's own height and wrist height share its scale, so the ratio cancels it.
        rh = float(kin.scalars.get("release_height_m", float("nan")))
        pct_val = 100.0 * rh / max(H, 1.0)
        c_wa = _cov(b_wri_i, br_f) + _cov(f_ank_i, br_f)
        d_h = float(np.linalg.norm((wri_nlf - ank_nlf)[[0, 2]]))
        pct_parts = {
            "pose": 100.0 * math.sqrt(max(float(c_wa[1, 1]), 0.0)) / max(H, 1.0),
            "timing": 100.0 * _rate(j[:, b_wri_i, 1], br_f) * s_br / max(H, 1.0),
            "calibration": 100.0 * d_h * gravity_rad / max(H, 1.0),
            "height": abs(pct_val) * sH / max(H, 1.0) if math.isfinite(pct_val) else 0.0,
        }
        if pct_block is None and float(cal.gravity_sigma_deg) > 5.5:
            pct_block = "The pitch is not calibrated and the vertical direction from the body alone is too uncertain for hand height."
    else:
        pct_val = float("nan")
        pct_parts = {}
        pct_block = pct_block or "Using your profile height needs hand height in metres, which needs the pitch calibrated."
    out["release_hand_height_pct_height"] = _est(
        "release_hand_height_pct_height",
        "Bowling-hand height at release (% of height)",
        f"Hand height at release as a % of {h_src}",
        "% stature", "release", "br", [b + "wri"], pct_val, pct_parts, 11.0,
        ObservabilityGrade.HIGH if (side_like or is_dual) else ObservabilityGrade.MODERATE,
        f"Bowling wrist height above the ground at release divided by {h_src}. This is the wrist, not the ball.",
        "No published norm for wrist height at release; ball-release heights are not comparable.",
        "Wrist height (descriptive)",
        block=pct_block,
        anchors_conf=("ffc", "br"),
    )

    # Hand sideways from the middle-stump line (behind or fused)
    side_block = pan_block
    if side_block is None and not behind_like:
        side_block = "Hand position sideways needs a camera behind or in front of the bowler."
    if side_block is None and (cal.method not in PITCH_CAL_METHODS or not metric_ok):
        side_block = "Hand position from the stumps needs the stumps or creases calibrated on a still camera."
    side_parts = {
        "pose": math.sqrt(max(float(rel_cov[2, 2]), 0.0)),
        "timing": _rate(j[:, b_wri_i, 2], br_f) * s_br,
    }
    if rel_method != "ground_anchored_ray":
        side_parts["calibration"] = math.hypot(
            calibration_pixel_sigma(cal) / max(float(cal.px_per_meter_at_crease or 180.0), 60.0),
            abs(float(rel_point[0])) * heading_rad,
        )
    out["release_side_m"] = _est(
        "release_side_m",
        "Hand sideways from the middle stump at release",
        "Hand sideways from the middle-stump line at release (+ = bowler's right)",
        "m", "release", "br", [b + "wri"], float(rel_point[2]), side_parts, 0.25,
        ObservabilityGrade.HIGH if (is_dual or cos_rear >= 0.94) else ObservabilityGrade.MODERATE,
        "Lateral distance of the bowling wrist at release from the line through the middle stumps (pitch +Z, "
        "positive to the bowler's right looking down the pitch).",
        NO_REFERENCE_TEXT,
        "Pitch frame (MCC Law 8 stump line)",
        block=side_block,
    )

    # Release extension ahead of the front heel (side-on or fused)
    ext_block = pan_block
    if ext_block is None and not side_like:
        ext_block = "How far ahead you let go needs a side-on camera."
    if ext_block is None and (cal.method not in PITCH_CAL_METHODS or not metric_ok):
        ext_block = "How far ahead you let go needs the creases or stumps calibrated on a still camera."
    if feet is not None and feet.front_heel_ffc is not None:
        heel_x = float(feet.front_heel_ffc[0])
        heel_sig = float(feet.front_heel_sigma_m[0])
        heel_src = "the ground-cast front heel" if feet.is_ground_cast else "the pose model's front ankle with a heel offset"
    else:
        heel_x = float(ank_nlf[0]) - HEEL_BEHIND_ANKLE_M
        heel_sig = math.hypot(math.sqrt(max(float(_cov(f_ank_i, ffc_f)[0, 0]), 0.0)), HEEL_BEHIND_ANKLE_SIGMA_M)
        heel_src = "the pose model's front ankle with a heel offset"
    out["release_extension_m"] = _est(
        "release_extension_m",
        "Release extension ahead of the front heel",
        "How far ahead of your front heel you let go (wrist)",
        "m", "release", "br", [b + "wri", f_side + "ank"], float(rel_point[0]) - heel_x,
        {
            "pose": math.hypot(math.sqrt(max(float(rel_cov[0, 0]), 0.0)), heel_sig),
            "timing": _rate(j[:, b_wri_i, 0], br_f) * s_br,
        },
        0.28,
        ObservabilityGrade.HIGH if (is_dual or sin_side >= 0.94) else ObservabilityGrade.MODERATE,
        f"Distance along the pitch from {heel_src} to the bowling wrist at release; positive means ahead of the heel.",
        NO_REFERENCE_TEXT,
        "Pitch frame (descriptive)",
        block=ext_block,
        anchors_conf=("ffc", "br"),
    )

    # 3. Front knee change from landing to release -------------------------------------------------------
    def _fn_knee(p: np.ndarray) -> float:
        return float(_internal_joint_angle_deg(p[0], p[1], p[2]))

    knee_series = np.asarray(kin.series.get("front_knee_deg"), dtype=np.float64)
    kc_val = float(kin.scalars.get("front_knee_change_deg", float("nan")))
    kj = [f_hip_i, f_kne_i, f_ank_i]
    kc_parts = {
        # Errors at the two instants are taken as uncorrelated (conservative).
        "pose": math.sqrt(_var_fn(_fn_knee, kj, ffc_f) + _var_fn(_fn_knee, kj, br_f)),
        "timing": math.hypot(_rate(knee_series, ffc_f) * s_ffc, _rate(knee_series, br_f) * s_br),
    }
    kc_block = None if (side_like or sin_side >= 0.5) else "The change in knee bend needs a side-on camera."
    kc = _est(
        "front_knee_change_ffc_br_deg",
        "Front knee change from landing to release",
        "Front knee change from landing to release",
        "deg", "release", "br", [f_side + "hip", f_side + "kne", f_side + "ank"], kc_val, kc_parts, 13.0,
        ObservabilityGrade.HIGH if (is_dual or sin_side >= 0.78) else ObservabilityGrade.MODERATE,
        "Front knee angle at release minus front knee angle at front-foot landing (180 deg = straight); positive "
        "means the knee straightened.",
        NO_REFERENCE_TEXT,
        "Knee angle change (descriptive; no category names until thresholds are verified)",
        block=kc_block,
        anchors_conf=("ffc", "br"),
    )
    if not kc.suppressed and kc.ci_low is not None and kc.ci_high is not None:
        word = "straightened" if kc.ci_low > 0.0 else ("bent" if kc.ci_high < 0.0 else "held (no detectable change)")
        kc = kc.model_copy(update={"plain_label": f"Front knee from landing to release: {word}"})
    out["front_knee_change_ffc_br_deg"] = kc

    # 4. Run-up speed over the last two strides before back-foot landing --------------------------------
    com = compute_3d_com_trajectory(j, sex=sex)
    i_bfc = int(np.clip(round(bfc_f), 0, n - 1))
    markers, marker_kind = _step_markers(j, com, is_right, i_bfc, fps)
    ru_block = pan_block
    if ru_block is None and audit.timebase_unreliable:
        ru_block = "Video timing is edited, frozen or irregular, so speeds are not reliable."
    if ru_block is None and not side_like:
        ru_block = "Run-up speed needs a side-on camera."
    if ru_block is None and not metric_ok:
        ru_block = "Run-up speed in metres per second needs the pitch calibrated on a still camera."
    if ru_block is None and len(markers) < 2:
        ru_block = "The clip starts too late to see the last two strides before the back foot lands."
    ru_val = float("nan")
    ru_parts: Dict[str, float] = {}
    if len(markers) >= 2:
        f0 = float(markers[-2])
        t0, t1 = _at(times, f0), _at(times, bfc_f)
        dt = max(t1 - t0, 1e-3)
        disp = _interp_frame(com, bfc_f) - _interp_frame(com, f0)
        ru_val = float(np.hypot(disp[0], disp[2])) / dt
        alpha_unc = np.sqrt(np.mean(unc ** 2, axis=1))
        c0 = joint_world_cov(R_w2c, float(np.interp(f0, frames_idx, alpha_unc)), is_dual_orth)
        c1 = joint_world_cov(R_w2c, float(np.interp(bfc_f, frames_idx, alpha_unc)), is_dual_orth)
        u_h = np.array([disp[0], 0.0, disp[2]]) / max(float(np.hypot(disp[0], disp[2])), 1e-6)
        # Centre of mass error is bounded by the joint error (fully correlated bound); the two ends are
        # treated as uncorrelated (conservative).
        ru_parts["pose"] = math.sqrt(float(u_h @ c0 @ u_h) + float(u_h @ c1 @ u_h)) / dt
        q_s = 1.0 / (fps * math.sqrt(12.0))
        ru_parts["timing"] = ru_val * math.hypot(s_bfc, q_s) / dt
        ru_parts["scale"] = float(cal.focal_sigma_rel or 0.0) * ru_val
        if marker_kind == "com_minimum" and len(markers) >= 3:
            f_alt = float(markers[-3])
            disp2 = _interp_frame(com, bfc_f) - _interp_frame(com, f_alt)
            v_alt = float(np.hypot(disp2[0], disp2[2])) / max(t1 - _at(times, f_alt), 1e-3)
            ru_parts["phase"] = 0.5 * abs(v_alt - ru_val)
    out["runup_speed_mps"] = _est(
        "runup_speed_mps",
        "Run-up speed",
        "Run-up speed over the last two strides",
        "m/s", "runup", "bfc", ["pelv"], ru_val, ru_parts, 0.6,
        ObservabilityGrade.HIGH if (is_dual or sin_side >= 0.94) else ObservabilityGrade.MODERATE,
        "Mean horizontal speed of the de Leva (1996) whole-body centre of mass over the last two strides before "
        "back-foot landing, from frame timestamps. "
        + ("Strides found from foot contacts." if marker_kind == "foot_contact" else "Strides found from the low points of the body's bounce."),
        NO_REFERENCE_TEXT,
        "de Leva (1996) centre of mass; stride definition per spec 11.2",
        block=ru_block,
        anchors_conf=("bfc",),
    )

    # 5. Phase durations ----------------------------------------------------------------------------------
    q_ms = 1000.0 / (fps * math.sqrt(12.0))
    tb_block = "Video timing is edited, frozen or irregular, so phase times are not reliable." if audit.timebase_unreliable else None
    vfr_extra = (
        float(audit.frame_interval_cv or 0.0) if (audit.is_vfr and audit.timestamps_source != "pts") else 0.0
    )
    stride_ms = float(events.delivery_stride_duration_ms)
    brake_ms = float(events.ffc_to_br_duration_ms)
    m_st, f_st = FELTON_2019_MALE_BFC_FFC_MS, FELTON_2019_FEMALE_BFC_FFC_MS
    m_br, f_br = FELTON_2019_MALE_FFC_BR_MS, FELTON_2019_FEMALE_FFC_BR_MS
    out["bfc_to_ffc_ms"] = _est(
        "bfc_to_ffc_ms",
        "Back-foot to front-foot landing time",
        "Time from back-foot landing to front-foot landing",
        "ms", "timing", "ffc", [], stride_ms,
        {
            "timing": math.sqrt(float(events.bfc.timing_uncertainty_ms) ** 2 + float(events.ffc.timing_uncertainty_ms) ** 2 + 2.0 * q_ms**2),
            "frame_rate": vfr_extra * stride_ms,
        },
        65.0,
        ObservabilityGrade.HIGH,
        "Elapsed time between the back-foot and front-foot contact events, from frame timestamps.",
        f"Felton et al.: {m_st[0]} +- {m_st[1]} ms (elite male, n=20), {f_st[0]} +- {f_st[1]} ms (elite female, n=20).",
        FELTON_2019_CITATION,
        block=tb_block,
        anchors_conf=("bfc", "ffc"),
    )
    out["ffc_to_br_ms"] = _est(
        "ffc_to_br_ms",
        "Front-foot landing to release time",
        "Time from front-foot landing to ball release",
        "ms", "timing", "br", [], brake_ms,
        {
            "timing": math.sqrt(float(events.ffc.timing_uncertainty_ms) ** 2 + float(events.br.timing_uncertainty_ms) ** 2 + 2.0 * q_ms**2),
            "frame_rate": vfr_extra * brake_ms,
        },
        48.0,
        ObservabilityGrade.HIGH,
        "Elapsed time between the front-foot contact and ball release events, from frame timestamps.",
        f"Felton et al.: {m_br[0]} +- {m_br[1]} ms (elite male, n=20), {f_br[0]} +- {f_br[1]} ms (elite female, n=20).",
        FELTON_2019_CITATION,
        block=tb_block,
        anchors_conf=("ffc", "br"),
    )

    out = gate_metrics_on_k_consistency(out, bool(cal.k_consistent_with_pose))
    return ReleaseProfileResult(
        v6_metrics=out,
        release_point_world=None if rel_point is None else np.round(rel_point, 4),
        release_point_method=rel_method,
        notes=notes,
    )


def _step_markers(j: np.ndarray, com: np.ndarray, is_right: bool, i_bfc: int, fps: float) -> Tuple[List[float], str]:
    """Frames of the step events before back-foot contact, oldest first, and their kind.

    Foot contacts are minima of either ankle's height over a +-0.12 s window that lie within 3.5 cm of that
    ankle's lowest point before BFC. When fewer than two are visible, minima of the centre of mass height over a
    +-0.12 s window with at least 1 cm of rise on the window (one per running step) are used instead.
    """
    end = max(0, i_bfc - int(round(0.08 * fps)))
    min_gap = max(2, int(round(0.12 * fps)))

    def _window_minima(y: np.ndarray, extra: Callable[[int, np.ndarray], bool]) -> List[int]:
        found: List[int] = []
        for i in range(1, len(y) - 1):
            lo, hi = max(0, i - min_gap), min(len(y), i + min_gap + 1)
            win = y[lo:hi]
            if y[i] <= float(np.min(win)) and y[i] < y[i + 1] and extra(i, win):
                if not found or i - found[-1] >= min_gap:
                    found.append(i)
        return found

    contacts: List[int] = []
    for ank in (JOINT_IDX["lank"], JOINT_IDX["rank"]):
        y_a = j[: end + 1, ank, 1]
        if len(y_a) < 5:
            continue
        ground = float(np.min(y_a))
        contacts.extend(_window_minima(y_a, lambda i, win, y_a=y_a, g=ground: bool(y_a[i] <= g + 0.035)))
    merged: List[int] = []
    for c in sorted(set(contacts)):
        if not merged or c - merged[-1] >= min_gap:
            merged.append(c)
    if len(merged) >= 2:
        return [float(c) for c in merged], "foot_contact"
    y_c = com[: end + 1, 1]
    mins = _window_minima(y_c, lambda i, win: bool(float(np.max(win)) - float(y_c[i]) >= 0.01))
    return [float(m) for m in mins], "com_minimum"
