"""Ball speed, line and length from two anchors (Studio v6 spec 11.3, the anchor method).

What this module measures, and how:

- Release: time and 3D position come from the pose release event (or a release frame the user
  picks). The ball centre is the bowling wrist plus a hand-to-ball offset with its own sigma.
  The wrist depth along its camera ray is anchored to the ground: the planted front ankle is cast
  onto a plane just above Y=0 with the pitch calibration, and the pose model's depth is rescaled
  to match (monocular pose is weakest in absolute depth; the ground contact fixes it).
- Bounce: the user's tap on the bounce frame, cast onto the plane Y = ball radius (the ball centre
  at contact) with the calibration. The bounce point reported is the contact point below it.
- Average speed: straight-line 3D distance over (t_bounce - t_release), from frame timestamps.
- Release speed: a two-point boundary solve of the flight with gravity and quadratic drag
  (cricket ball 0.156 kg, 72 mm, air 1.2 kg/m^3, Cd 0.4 to 0.5 carried as uncertainty).
- Sigma: every error source is perturbed by its own 1-sigma and pushed through the whole chain
  (frame quantisation at both ends, release timing, tap position through the calibration
  Jacobian, calibration landmark noise and focal length, release position terms, drag range).
  Effects add in quadrature. Speed is suppressed above 8 km/h (1 sigma).

There is deliberately NO 3D trajectory fit through the camera projection over many 2D ball
detections. That is the method claimed in US 11,615,540 B2 (Maiden AI, active to 2042). The two
anchors above are independent measurements, and the classical candidate detector at the bottom of
this file only suggests a bounce for the user to confirm; it never feeds a fit and never
auto-confirms. (Risk note, not legal advice.)
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np

from .constants import JOINT_IDX, MCC_POPPING_CREASE_M, MCC_RETURN_CREASE_HALF_WIDTH_M, MCC_STUMP_HEIGHT_M
from .schemas import (
    BallAnalysis,
    BallAnchors,
    BiomechanicalFactSheet,
    BowlingArm,
    CameraViewClass,
    DeliveryEvents,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    VideoAudit,
)
from .stage3_release_profile import cast_pixel_to_plane_y
from .stage4_uncertainty import K_MISMATCH_REASON, accuracy_floor

# Ball and air (MCC Law 4 men's ball: 155.9 to 163 g, circumference 22.4 to 22.9 cm)
BALL_MASS_KG = 0.156
BALL_DIAMETER_M = 0.072
BALL_RADIUS_M = BALL_DIAMETER_M / 2.0
AIR_DENSITY_KG_M3 = 1.2
CD_LOW, CD_HIGH = 0.40, 0.50
CD_NOMINAL = 0.5 * (CD_LOW + CD_HIGH)
CD_SIGMA = (CD_HIGH - CD_LOW) / math.sqrt(12.0)  # uniform over the range
GRAVITY_M_S2 = 9.81

# Release anchor
HAND_TO_BALL_OFFSET_M = 0.10  # wrist joint centre to ball centre, along the wrist-to-hand direction
HAND_TO_BALL_SIGMA_M = 0.05
ANKLE_PLANE_HEIGHT_M = 0.10  # ankle joint centre above the ground with the front foot planted
ANKLE_PLANE_SIGMA_M = 0.04  # covers heel lift at release
POSE_DEPTH_SIGMA_REL = 0.10  # absolute depth of monocular pose when the ground anchor fails
POSE_UNC_FALLBACK_M = 0.10  # joint uncertainty assumed when the pose model gave a non-finite one
PAN_SIGMA_MIN_DEG = 0.5  # floor on the pan-angle error between frames of a verified panning clip
# Stage 4 literature accuracy-floor keys for the four ball outputs
_FLOOR_KEYS = {"speed": "speed_kmh", "avg": "avg_speed_kmh", "x": "length_from_stumps_m", "z": "line_from_middle_m"}

# Bounce anchor
TAP_SIGMA_BALL_FRACTION = 0.25  # tap precision as a fraction of the ball's diameter in pixels
TAP_SIGMA_MIN_PX = 1.5
LANDMARK_SIGMA_PX = 1.5
DEFAULT_FOCAL_SIGMA_REL = 0.03
DEFAULT_CAMERA_POSITION_SIGMA_M = 0.5
BOUNCE_VERTICAL_RESTITUTION = 0.55
BOUNCE_HORIZONTAL_RETENTION = 0.85

# Reporting limits
MAX_SPEED_SIGMA_KMH = 8.0
PLAUSIBLE_SPEED_KMH = (40.0, 170.0)
MAX_LENGTH_SIGMA_M = 1.5
MAX_LINE_SIGMA_M = 0.5
MAX_LINE_ABS_M = 3.0
SPEED_CI_BOUNDS_KMH = (0.0, 200.0)

# Broadcast convention, labelled as such (spec 11.3): metres from the batter's stumps.
LENGTH_ZONES: Tuple[Tuple[str, float, float], ...] = (
    ("yorker", 0.0, 2.0),
    ("full", 2.0, 6.0),
    ("good", 6.0, 8.0),
    ("short_of_good", 8.0, 10.0),
    ("short", 10.0, math.inf),
)

BALL_VIEWS = {
    CameraViewClass.REAR_BEHIND_BOWLER,
    CameraViewClass.FRONT_BEHIND_BATTER,
    CameraViewClass.BROADCAST_ELEVATED,
}
UNANCHORED_CAL_METHODS = {"motion_gravity_self_cal", "fallback_uncalibrated"}

BALL_METRIC_KEYS = {
    "speed": "ball_speed_kmh",
    "avg": "ball_avg_speed_kmh",
    "length": "ball_length_from_stumps_m",
    "line": "ball_line_from_middle_m",
}
BALL_MARKS_FILENAME = "ball_marks.json"

_EMPIRICAL_REF = "No validated reference yet: this estimate has not been compared with radar or 3D motion capture."
_LITERATURE = (
    "Anchor method (Studio v6 spec 11.3). Drag: quadratic, Cd 0.4 to 0.5, 0.156 kg, 72 mm ball, air 1.2 kg/m3. "
    "Speed suppressed above 8 km/h (1 sigma), as in PocketDRS."
)
_ZONE_SOURCE = (
    "Length zones follow the broadcast convention (yorker 0 to 2 m, full 2 to 6 m, good 6 to 8 m, "
    "short of good 8 to 10 m, short beyond 10 m from the batter's stumps); a convention, not a validated norm."
)
_VIEW_WORDS = {
    CameraViewClass.SIDE_ON_RIGHT: "side-on",
    CameraViewClass.SIDE_ON_LEFT: "side-on",
    CameraViewClass.OPEN_SIDE_45: "an angle (about 45 degrees)",
    CameraViewClass.DUAL_VIEW_FUSED: "two phones (fused)",
    CameraViewClass.UNKNOWN: "an unknown angle",
}


# --------------------------------------------------------------------------------------------
# Camera geometry
# --------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Camera:
    """Pinhole camera in the pitch world frame (+X down the pitch, +Y up, +Z bowler's right)."""

    K: np.ndarray
    R: np.ndarray
    t: np.ndarray

    @classmethod
    def from_calibration(cls, cal: PitchCalibration) -> "Camera":
        return cls(
            K=np.asarray(cal.camera_matrix_K, dtype=np.float64),
            R=np.asarray(cal.rotation_matrix_R, dtype=np.float64),
            t=np.asarray(cal.translation_t, dtype=np.float64).reshape(3),
        )

    @property
    def centre(self) -> np.ndarray:
        return -self.R.T @ self.t

    @property
    def fx(self) -> float:
        return float(self.K[0, 0])

    def to_cam(self, xw: np.ndarray) -> np.ndarray:
        return self.R @ np.asarray(xw, dtype=np.float64) + self.t

    def to_world(self, pc: np.ndarray) -> np.ndarray:
        return self.R.T @ (np.asarray(pc, dtype=np.float64) - self.t)

    def pixel_dir_cam(self, u: float, v: float) -> np.ndarray:
        return np.linalg.solve(self.K, np.array([u, v, 1.0], dtype=np.float64))

    def cast(self, u: float, v: float, plane_y: float) -> Optional[np.ndarray]:
        """Intersect the pixel ray with the horizontal plane Y = plane_y (None when it misses ahead)."""
        return cast_pixel_to_plane_y((u, v), self.K, self.R, self.t, plane_y)

    def project(self, xw: np.ndarray) -> Optional[np.ndarray]:
        pc = self.to_cam(xw)
        if pc[2] <= 1e-6:
            return None
        uvw = self.K @ pc
        return uvw[:2] / uvw[2]


TIMESTAMP_RATE_TOLERANCE = 0.05  # per-frame times must agree with the audited fps within 5%


def timestamps_usable(audit: VideoAudit) -> bool:
    """Per-frame PTS are used only when their median spacing matches `1 / audit.fps`.

    A frame-rate override (slow-motion clip uploaded at container rate, then corrected) rescales `fps` but may
    leave PTS at the old rate; trusting them would scale every flight time by the override ratio."""
    ts = audit.frame_times_s
    if not ts or len(ts) < 2 or not float(audit.fps) > 0.0:
        return False
    d = np.diff(np.asarray(ts, dtype=np.float64))
    if not np.all(np.isfinite(d)) or np.any(d <= 0.0):
        return False
    return abs(float(np.median(d)) * float(audit.fps) - 1.0) <= TIMESTAMP_RATE_TOLERANCE


def frame_time_s(audit: VideoAudit, frame: float) -> float:
    """Time of a (fractional) analysis frame: per-frame PTS when usable, else frame / fps."""
    if timestamps_usable(audit):
        ts = audit.frame_times_s
        n = len(ts)
        if frame <= 0.0:
            return float(ts[0] + frame * (ts[1] - ts[0]))
        if frame >= n - 1:
            return float(ts[-1] + (frame - (n - 1)) * (ts[-1] - ts[-2]))
        i0 = int(math.floor(frame))
        w = frame - i0
        return float((1.0 - w) * ts[i0] + w * ts[i0 + 1])
    return float(frame) / max(float(audit.fps), 1e-6)


def frame_interval_s(audit: VideoAudit, frame: int) -> float:
    return max(frame_time_s(audit, frame + 0.5) - frame_time_s(audit, frame - 0.5), 1e-4)


def length_zone_for_interval(lo: Optional[float], hi: Optional[float]) -> Optional[str]:
    """Zone name only when the whole length interval sits inside one zone."""
    if lo is None or hi is None:
        return None
    for name, z_lo, z_hi in LENGTH_ZONES:
        if z_lo <= lo and hi < z_hi:
            return name
    return None


# --------------------------------------------------------------------------------------------
# Flight model: two-point boundary solve with gravity and quadratic drag
# --------------------------------------------------------------------------------------------


def drag_constant(cd: float) -> float:
    """k in a = -k |v| v (per metre)."""
    area = math.pi * BALL_RADIUS_M**2
    return AIR_DENSITY_KG_M3 * cd * area / (2.0 * BALL_MASS_KG)


def integrate_flight(p0: np.ndarray, v0: np.ndarray, duration_s: float, cd: float, steps: int = 80) -> Tuple[np.ndarray, np.ndarray]:
    """RK4 integration of the ball from (p0, v0) for `duration_s` seconds. Returns (position, velocity)."""
    k = drag_constant(cd)
    h = duration_s / steps
    p = np.asarray(p0, dtype=np.float64).copy()
    v = np.asarray(v0, dtype=np.float64).copy()
    g = np.array([0.0, -GRAVITY_M_S2, 0.0])

    def acc(vel: np.ndarray) -> np.ndarray:
        return -k * float(np.linalg.norm(vel)) * vel + g

    for _ in range(steps):
        a1 = acc(v)
        v2 = v + 0.5 * h * a1
        a2 = acc(v2)
        v3 = v + 0.5 * h * a2
        a3 = acc(v3)
        v4 = v + h * a3
        a4 = acc(v4)
        p = p + (h / 6.0) * (v + 2.0 * v2 + 2.0 * v3 + v4)
        v = v + (h / 6.0) * (a1 + 2.0 * a2 + 2.0 * a3 + a4)
    return p, v


def solve_release_velocity(
    release_m: np.ndarray,
    bounce_m: np.ndarray,
    flight_s: float,
    cd: float,
    jacobian: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Initial velocity that carries the ball from `release_m` to `bounce_m` in `flight_s`.

    Returns (v0, velocity at bounce, Jacobian used). Chord Newton: the Jacobian of the end
    position with respect to v0 is computed once and reused (it barely changes across the small
    perturbations used for sigma).
    """
    r = np.asarray(release_m, dtype=np.float64)
    b = np.asarray(bounce_m, dtype=np.float64)
    v = (b - r) / flight_s + np.array([0.0, 0.5 * GRAVITY_M_S2 * flight_s, 0.0])
    if jacobian is None:
        base, _ = integrate_flight(r, v, flight_s, cd)
        jac = np.zeros((3, 3))
        eps = 1e-3
        for j in range(3):
            dv = np.zeros(3)
            dv[j] = eps
            pj, _ = integrate_flight(r, v + dv, flight_s, cd)
            jac[:, j] = (pj - base) / eps
        jacobian = jac
    v_end = v
    for _ in range(12):
        p_end, v_end = integrate_flight(r, v, flight_s, cd)
        res = p_end - b
        if float(np.linalg.norm(res)) < 1e-5:
            break
        v = v - np.linalg.solve(jacobian, res)
    return v, v_end, jacobian


# --------------------------------------------------------------------------------------------
# Pose track helpers
# --------------------------------------------------------------------------------------------


@dataclass
class PoseTrack:
    joints2d_px: np.ndarray  # (N, 24, 2)
    joints3d_cam_m: np.ndarray  # (N, 24, 3)
    joint_unc_m: np.ndarray  # (N, 24)
    joint_in_frame: Optional[np.ndarray] = None  # (N, 24)

    @property
    def n(self) -> int:
        return int(self.joints2d_px.shape[0])


def _finite_or(x: float, default: float) -> float:
    return x if math.isfinite(x) else default


def _interp(arr: np.ndarray, f: float) -> np.ndarray:
    n = arr.shape[0]
    f = float(np.clip(f, 0.0, n - 1))
    i0 = int(math.floor(f))
    i1 = min(i0 + 1, n - 1)
    w = f - i0
    return (1.0 - w) * arr[i0] + w * arr[i1]


def _arm_joints(arm: BowlingArm) -> Tuple[int, int, int, int]:
    s, o = ("r", "l") if arm == BowlingArm.RIGHT else ("l", "r")
    return JOINT_IDX[f"{s}wri"], JOINT_IDX[f"{s}han"], JOINT_IDX[f"{s}elb"], JOINT_IDX[f"{o}ank"]


@dataclass
class ReleaseAnchor:
    point_m: np.ndarray
    depth_mode: str  # "ground_anchored" | "pose_depth"


def release_ball_point(
    cam: Camera,
    track: PoseTrack,
    arm: BowlingArm,
    release_frame: float,
    plant_frames: Sequence[int],
    pert: Optional[Dict[str, Any]] = None,
    plant_cam: Optional[Callable[[int], Camera]] = None,
) -> Optional[ReleaseAnchor]:
    """Ball centre at release in pitch-world metres (see module docstring for the method).

    `plant_cam(frame)` gives the camera of each planted-foot frame on a verified panning clip; without it the
    release camera is used for them (static camera). Non-finite pose inputs give None, never a NaN position."""
    p = pert or {}
    wri, han, elb, ank = _arm_joints(arm)
    w_px = _interp(track.joints2d_px[:, wri], release_frame) + np.array([p.get("wrist_du", 0.0), p.get("wrist_dv", 0.0)])
    w3 = _interp(track.joints3d_cam_m[:, wri], release_frame)
    h3 = _interp(track.joints3d_cam_m[:, han], release_frame)
    e3 = _interp(track.joints3d_cam_m[:, elb], release_frame)
    if not (np.all(np.isfinite(w_px)) and np.all(np.isfinite(w3))) or w3[2] <= 0.3:
        return None

    scales: List[float] = []
    for fa in plant_frames:
        if fa < 0 or fa >= track.n:
            continue
        a_px = track.joints2d_px[fa, ank] + np.array([p.get("ankle_du", 0.0), p.get("ankle_dv", 0.0)])
        z_pose = float(track.joints3d_cam_m[fa, ank, 2])
        if not math.isfinite(z_pose) or z_pose <= 0.3 or not np.all(np.isfinite(a_px)):
            continue
        cam_a = plant_cam(fa) if plant_cam is not None else cam
        a_w = cam_a.cast(float(a_px[0]), float(a_px[1]), ANKLE_PLANE_HEIGHT_M + p.get("ankle_h", 0.0))
        if a_w is None:
            continue
        z_ground = float(cam_a.to_cam(a_w)[2])
        if math.isfinite(z_ground) and z_ground > 0.0:
            scales.append(z_ground / z_pose)
    scale = float(np.median(scales)) if scales else float("nan")
    if np.isfinite(scale) and 0.5 <= scale <= 2.0:
        mode = "ground_anchored"
    else:
        scale = 1.0 + p.get("depth_scale", 0.0)
        mode = "pose_depth"

    z_wrist = scale * (float(w3[2]) + p.get("rel_depth", 0.0))
    d = cam.pixel_dir_cam(float(w_px[0]), float(w_px[1]))
    wrist_cam = z_wrist * d / d[2]
    hand_dir = h3 - w3
    if not np.all(np.isfinite(hand_dir)) or float(np.linalg.norm(hand_dir)) < 0.02:
        hand_dir = w3 - e3
    if not np.all(np.isfinite(hand_dir)):
        return None
    nrm = float(np.linalg.norm(hand_dir))
    hand_dir = hand_dir / nrm if nrm > 1e-6 else np.zeros(3)
    ball_cam = wrist_cam + HAND_TO_BALL_OFFSET_M * hand_dir
    point = cam.to_world(ball_cam) + np.asarray(p.get("offset", (0.0, 0.0, 0.0)), dtype=np.float64)
    if not np.all(np.isfinite(point)):
        return None
    return ReleaseAnchor(point_m=point, depth_mode=mode)


# --------------------------------------------------------------------------------------------
# Calibration perturbations (landmark noise and focal length, each refitted with PnP)
# --------------------------------------------------------------------------------------------


def _reference_landmarks(cal: PitchCalibration, pitch_length_m: float) -> List[np.ndarray]:
    L = pitch_length_m
    H = MCC_STUMP_HEIGHT_M
    pts = [(0.0, 0.0, 0.0), (0.0, H, 0.0), (L, 0.0, 0.0), (L, H, 0.0)]
    if cal.method.startswith("mcc"):
        c, w = MCC_POPPING_CREASE_M, MCC_RETURN_CREASE_HALF_WIDTH_M
        pts += [(0.0, 0.0, -w), (0.0, 0.0, w), (c, 0.0, -w), (c, 0.0, w), (L - c, 0.0, -w), (L - c, 0.0, w)]
    return [np.array(q, dtype=np.float64) for q in pts]


def calibration_perturbations(
    cal: PitchCalibration,
    cam: Camera,
    width: int,
    height: int,
    pitch_length_m: float,
) -> List[Tuple[str, Camera, Camera]]:
    """(+sigma, -sigma) camera pairs for each calibration error source.

    The landmarks the calibration rests on (stumps at both ends, plus creases for point
    calibrations) are projected, each image coordinate is moved by the landmark sigma, and the
    pose is refitted with PnP. The focal length is moved by its relative sigma with the pose
    refitted to the same landmarks, so every perturbed camera still agrees with the pitch.
    """
    sigma_px = max(LANDMARK_SIGMA_PX, float(cal.reprojection_error_px or 0.0))
    world: List[np.ndarray] = []
    image: List[np.ndarray] = []
    for xw in _reference_landmarks(cal, pitch_length_m):
        uv = cam.project(xw)
        if uv is None or not (-0.05 * width <= uv[0] <= 1.05 * width and -0.05 * height <= uv[1] <= 1.05 * height):
            continue
        world.append(xw)
        image.append(uv)
    out: List[Tuple[str, Camera, Camera]] = []
    if len(world) < 4:
        sig = float(cal.camera_position_sigma_m or DEFAULT_CAMERA_POSITION_SIGMA_M)
        for axis, name in enumerate(("x", "y", "z")):
            pair = []
            for sign in (1.0, -1.0):
                c_new = cam.centre.copy()
                c_new[axis] += sign * sig
                pair.append(Camera(K=cam.K, R=cam.R, t=-cam.R @ c_new))
            out.append((f"camera_position_{name}", pair[0], pair[1]))
        return out

    w_arr = np.asarray(world, dtype=np.float64)
    i_arr = np.asarray(image, dtype=np.float64)
    rvec0, _ = cv2.Rodrigues(cam.R)
    tvec0 = cam.t.reshape(3, 1)

    def refit(img_pts: np.ndarray, K: np.ndarray) -> Optional[Camera]:
        ok, rvec, tvec = cv2.solvePnP(
            w_arr, img_pts, K, None, rvec0.copy(), tvec0.copy(), useExtrinsicGuess=True, flags=cv2.SOLVEPNP_ITERATIVE
        )
        if not ok:
            return None
        R, _ = cv2.Rodrigues(rvec)
        return Camera(K=K, R=R, t=tvec.reshape(3))

    for i in range(len(world)):
        for axis in (0, 1):
            pair: List[Optional[Camera]] = []
            for sign in (1.0, -1.0):
                pts = i_arr.copy()
                pts[i, axis] += sign * sigma_px
                pair.append(refit(pts, cam.K))
            if pair[0] is not None and pair[1] is not None:
                out.append((f"landmark_{i}_{'uv'[axis]}", pair[0], pair[1]))

    f_sig = float(cal.focal_sigma_rel or DEFAULT_FOCAL_SIGMA_REL)
    pair_f: List[Optional[Camera]] = []
    for sign in (1.0, -1.0):
        K2 = cam.K.copy()
        K2[0, 0] *= 1.0 + sign * f_sig
        K2[1, 1] *= 1.0 + sign * f_sig
        pair_f.append(refit(i_arr, K2))
    if pair_f[0] is not None and pair_f[1] is not None:
        out.append(("focal_length", pair_f[0], pair_f[1]))
    return out


# --------------------------------------------------------------------------------------------
# Metric builders
# --------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class _MetricSpec:
    key: str
    label: str
    plain_label: str
    unit: str
    definition: str


_SPECS = {
    "speed": _MetricSpec(
        BALL_METRIC_KEYS["speed"],
        "Ball speed at release",
        "Ball speed at release (drag corrected)",
        "km/h",
        "Release speed from the release-to-bounce flight with gravity and quadratic drag, solved between two anchors: "
        "the ball at the pose release event and the bounce you tapped. No fit through ball detections.",
    ),
    "avg": _MetricSpec(
        BALL_METRIC_KEYS["avg"],
        "Average ball speed to bounce",
        "Average ball speed, release to bounce",
        "km/h",
        "Straight-line 3D distance from the ball at release to the bounce point, divided by the time between "
        "the two frames.",
    ),
    "length": _MetricSpec(
        BALL_METRIC_KEYS["length"],
        "Length",
        "Length: bounce distance from the batter's stumps",
        "m",
        "Distance down the pitch from the bounce point to the batter's stumps (pitch length minus the bounce X).",
    ),
    "line": _MetricSpec(
        BALL_METRIC_KEYS["line"],
        "Line",
        "Line: bounce offset from the middle-stump line (+ is the bowler's right)",
        "m",
        "Sideways offset of the bounce point from the line joining the two middle stumps. Positive is the "
        "bowler's right, looking down the pitch, for every bowler.",
    ),
}


def _suppressed(kind: str, reason: str, *, observability: ObservabilityGrade, moment_frame: Optional[int], joints: List[str]) -> MetricEstimate:
    s = _SPECS[kind]
    return MetricEstimate(
        key=s.key,
        label=s.label,
        unit=s.unit,
        observability=observability,
        suppressed=True,
        suppression_reason=reason,
        definition_note=s.definition,
        empirical_reference=_EMPIRICAL_REF if kind in ("speed", "avg") else _ZONE_SOURCE,
        literature_source=_LITERATURE,
        phase="ball",
        plain_label=s.plain_label,
        moment_frame=moment_frame,
        joints=joints,
        interval_basis="",
    )


def _grade(sigma: float, high: float, moderate: float) -> ObservabilityGrade:
    if sigma <= high:
        return ObservabilityGrade.HIGH
    if sigma <= moderate:
        return ObservabilityGrade.MODERATE
    return ObservabilityGrade.LOW


def _measured(
    kind: str,
    value: float,
    sigmas: Dict[str, float],
    bounds: Tuple[float, float],
    *,
    observability: ObservabilityGrade,
    moment_frame: Optional[int],
    joints: List[str],
    basis: str,
    digits: int,
) -> MetricEstimate:
    s = _SPECS[kind]
    tot = math.sqrt(sum(v * v for v in sigmas.values()))
    lo = max(bounds[0], value - 1.96 * tot)
    hi = min(bounds[1], value + 1.96 * tot)
    v = round(value, digits)
    return MetricEstimate(
        key=s.key,
        label=s.label,
        unit=s.unit,
        value=v,
        ci_low=min(round(lo, digits), v),
        ci_high=max(round(hi, digits), v),
        interval_type="analytical_uncertainty",
        sigma_total=round(tot, 3),
        sigma_temporal=round(sigmas.get("temporal", 0.0), 3),
        sigma_projective=round(sigmas.get("projective", 0.0), 3),
        sigma_calibration=round(sigmas.get("calibration", 0.0), 3),
        sigma_epistemic=round(sigmas.get("epistemic", 0.0), 3),
        sigma_floor=round(sigmas.get("floor", 0.0), 3),
        sigma_random=round(math.sqrt(sum(s2 * s2 for g, s2 in sigmas.items() if g != "floor")), 3),
        observability=observability,
        suppressed=False,
        definition_note=s.definition,
        empirical_reference=_EMPIRICAL_REF if kind in ("speed", "avg") else _ZONE_SOURCE,
        literature_source=_LITERATURE,
        phase="ball",
        plain_label=s.plain_label,
        moment_frame=moment_frame,
        joints=joints,
        interval_basis=basis,
    )


def _refused(
    reason: str,
    hint: str,
    *,
    pitch_length_m: float,
    anchors: Optional[BallAnchors],
    release_frame: Optional[int],
    bounce_frame: Optional[int],
    wrist_name: str,
    observability: ObservabilityGrade = ObservabilityGrade.REFUSED,
) -> BallAnalysis:
    kw = dict(observability=observability)
    return BallAnalysis(
        status="refused",
        refusal_reason=reason,
        unlock_hint=hint,
        anchors=anchors,
        speed_kmh=_suppressed("speed", reason, moment_frame=release_frame, joints=[wrist_name], **kw),
        avg_speed_kmh=_suppressed("avg", reason, moment_frame=release_frame, joints=[wrist_name], **kw),
        bounce_world_m=None,
        length_from_stumps_m=_suppressed("length", reason, moment_frame=bounce_frame, joints=[], **kw),
        line_from_middle_m=_suppressed("line", reason, moment_frame=bounce_frame, joints=[], **kw),
        length_zone=None,
        pitch_length_m=pitch_length_m,
        method_note=_method_note(None, None),
    )


def _method_note(release_source: Optional[str], depth_mode: Optional[str]) -> str:
    rel = "Release from your chosen frame" if release_source == "user" else "Release from pose"
    depth = ""
    if depth_mode == "ground_anchored":
        depth = " Release depth anchored to the planted front foot on the calibrated pitch."
    elif depth_mode == "pose_depth":
        depth = " Release depth from the pose model (front foot could not be placed on the pitch), so the range is wider."
    return (
        f"{rel}, bounce from your tap, flight time from frame times; drag corrected.{depth} "
        "No trajectory is fitted through ball detections."
    )


# --------------------------------------------------------------------------------------------
# Main entry point
# --------------------------------------------------------------------------------------------

_SPEED_HINTS = {
    "temporal": "Film at 120 fps or more so the release and bounce frames sit closer to the true moments.",
    "calibration": "Raise the phone to about 2 m or move it closer behind the stumps, so the pitch is seen less edge-on.",
    "projective": "Keep the bowler's whole body and front foot sharp and in frame at release.",
    "pan": "Keep the phone still on a tripod for the whole ball, so the camera's turn does not have to be tracked.",
    "epistemic": "Nothing to change in filming: the spread comes from the air-drag model.",
}
_SOURCE_WORDS = {
    "temporal": "frame timing",
    "calibration": "where the bounce sits on the pitch",
    "projective": "the release position",
    "pan": "tracking the camera's turn",
    "epistemic": "air drag",
}


def analyse_ball(
    *,
    cal: PitchCalibration,
    audit: VideoAudit,
    events: DeliveryEvents,
    arm: BowlingArm,
    track: Optional[PoseTrack],
    bounce_frame: int,
    bounce_px: Tuple[float, float],
    bounce_source: str = "user",
    release_frame: Optional[float] = None,
    held_mask: Optional[np.ndarray] = None,
    camera_poses: Optional[Dict[int, Tuple[np.ndarray, np.ndarray]]] = None,
) -> BallAnalysis:
    """Measure speed, line and length from the release anchor and the tapped bounce (spec 11.3)."""
    L = float(cal.pitch_length_m or 20.12)
    wri_name = ("r" if arm == BowlingArm.RIGHT else "l") + "wri"
    release_source = "user" if release_frame is not None else "pose_event"
    rel_f = float(release_frame) if release_frame is not None else float(events.br.frame_float)
    rel_idx = int(round(rel_f))
    bounce_frame = int(bounce_frame)
    anchors = BallAnchors(
        release_frame=rel_idx,
        release_source=release_source,  # type: ignore[arg-type]
        bounce_frame=bounce_frame,
        bounce_px=(float(bounce_px[0]), float(bounce_px[1])),
        bounce_source="suggested_confirmed" if bounce_source == "suggested_confirmed" else "user",
    )
    refuse = lambda reason, hint, obs=ObservabilityGrade.REFUSED: _refused(  # noqa: E731
        reason, hint, pitch_length_m=L, anchors=anchors, release_frame=rel_idx, bounce_frame=bounce_frame,
        wrist_name=wri_name, observability=obs,
    )

    # Structural refusals: nothing can be measured
    if release_frame is None and not events.is_complete_delivery:
        return refuse(
            "No ball release was found in this clip.",
            "Check the release moment in Check events, or pick the release frame yourself.",
        )
    if cal.method in UNANCHORED_CAL_METHODS or not cal.is_intrinsics_calibrated:
        return refuse(
            "The pitch is not calibrated, so a tap cannot be placed on the pitch.",
            "Confirm the stumps and creases in the calibration step, or film with both sets of stumps in view.",
        )
    if cal.is_panning_camera:
        return refuse(
            "The camera moved during the clip, so a tap cannot be placed on the pitch.",
            "Fix the phone on a tripod behind the stumps and keep it still for the whole ball.",
        )
    if cal.view_class not in BALL_VIEWS:
        return refuse(
            "Ball speed, line and length need a camera behind the bowler or behind the batter. "
            f"This clip is filmed from {_VIEW_WORDS.get(cal.view_class, 'another angle')}.",
            "Film from behind the bowler's stumps, about 1.5 to 2 m high, with the far stumps in view.",
        )
    if track is None or track.n < 2:
        return refuse(
            "No body tracking is stored for this clip, so the release position is unknown.",
            "Re-run the analysis with the pose engine connected.",
        )
    n_frames = track.n
    if not (0 <= bounce_frame < n_frames) or not (0.0 <= rel_f <= n_frames - 1):
        return refuse("The marked frame is outside this clip.", "Step to a frame inside the clip and tap the ball again.")
    if bounce_frame <= rel_f:
        return refuse(
            "The bounce frame you picked is at or before the release.",
            "Step forward to the frame where the ball hits the pitch and tap it there.",
        )

    # With verified pan tracking the camera pose differs per frame: release uses the pose at the
    # release frame, each planted-foot frame its own pose (P2-21: the release-frame camera would bias the
    # depth anchor by the pan between them), the bounce the pose at the bounce frame. Without poses the
    # camera is static (panning clips were refused above).
    cam0 = Camera.from_calibration(cal)

    def _pose_cam(frame: int) -> Camera:
        if camera_poses and frame in camera_poses:
            R_f, t_f = camera_poses[frame]
            return Camera(K=cam0.K, R=np.asarray(R_f, dtype=np.float64), t=np.asarray(t_f, dtype=np.float64).reshape(3))
        return cam0

    per_frame_cams = bool(camera_poses)
    cam_r0 = _pose_cam(rel_idx)
    cam_b0 = _pose_cam(bounce_frame)

    def _plant_cams(cam_r: Camera, pan_err: Tuple[float, float] = (0.0, 0.0)) -> Optional[Callable[[int], Camera]]:
        """Planted-foot cameras: the tracked motion from the release frame to each frame, applied to `cam_r`
        (so a calibration perturbation of the release camera carries over), plus an optional pan-tracking error
        `pan_err = (tilt_deg, yaw_deg)` about each frame camera's horizontal and vertical axes."""
        if not per_frame_cams:
            return None
        ct, st = math.cos(math.radians(pan_err[0])), math.sin(math.radians(pan_err[0]))
        cy, sy = math.cos(math.radians(pan_err[1])), math.sin(math.radians(pan_err[1]))
        R_err = np.array([[cy, 0.0, sy], [0.0, 1.0, 0.0], [-sy, 0.0, cy]]) @ np.array(
            [[1.0, 0.0, 0.0], [0.0, ct, -st], [0.0, st, ct]]
        )

        def cam_at(frame: int) -> Camera:
            cf0 = _pose_cam(frame)
            Q = cf0.R @ cam_r0.R.T
            dq = cf0.t - Q @ cam_r0.t
            return Camera(K=cam_r.K, R=R_err @ Q @ cam_r.R, t=R_err @ (Q @ cam_r.t + dq))

        return cam_at

    tap = (float(bounce_px[0]), float(bounce_px[1]))
    b_center0 = cam_b0.cast(tap[0], tap[1], BALL_RADIUS_M)
    if b_center0 is None:
        return refuse(
            "Your tap does not land on the pitch surface (it is above the horizon).",
            "Tap the ball itself on the frame where it touches the pitch.",
        )
    if b_center0[0] >= L:
        return refuse(
            "Your tap lands at or behind the batter's stumps, so this ball has no length.",
            "Full tosses cannot be measured this way. Tap where the ball first touches the pitch.",
        )
    if b_center0[0] < 0.0 or abs(b_center0[2]) > MAX_LINE_ABS_M:
        return refuse(
            "Your tap does not land on the pitch between the stumps.",
            "Tap the ball itself on the frame where it touches the pitch.",
        )

    ffc_idx = int(events.ffc.frame_idx)
    plant = list(range(min(ffc_idx, rel_idx), max(ffc_idx, rel_idx) + 1)) if events.ffc is not None else [rel_idx]
    plant = [f for f in plant if 0 <= f < n_frames][-12:] or [min(max(rel_idx, 0), n_frames - 1)]

    rel0 = release_ball_point(cam_r0, track, arm, rel_f, plant, plant_cam=_plant_cams(cam_r0))
    if rel0 is None:
        return refuse(
            "The bowling hand is not tracked at release, so the release position is unknown.",
            "Keep the bowling arm in frame through release, or pick a release frame where the hand is visible.",
        )

    t_b0 = frame_time_s(audit, float(bounce_frame))
    dt_b = frame_interval_s(audit, bounce_frame)

    # Sigma inputs
    wri, han, elb, ank = _arm_joints(arm)
    unc = track.joint_unc_m
    z_w = max(float(_interp(track.joints3d_cam_m[:, wri, 2], rel_f)), 0.5)  # finite: release_ball_point checked it
    z_a = _finite_or(float(track.joints3d_cam_m[plant[-1], ank, 2]), z_w)
    z_a = max(z_a, 0.5)
    u_w = _finite_or(float(_interp(unc[:, wri], rel_f)), POSE_UNC_FALLBACK_M)
    u_a = _finite_or(float(unc[plant[-1], ank]), POSE_UNC_FALLBACK_M)
    wrist_px_sigma = max(2.0, cam_r0.fx * u_w / z_w)
    ankle_px_sigma = max(2.0, cam_r0.fx * u_a / z_a)
    rel_depth_sigma = max(0.05, math.hypot(u_w, u_a))
    depth_b = float(cam_b0.to_cam(b_center0)[2])
    tap_sigma = max(TAP_SIGMA_MIN_PX, TAP_SIGMA_BALL_FRACTION * cam_b0.fx * BALL_DIAMETER_M / max(depth_b, 0.5))
    quant_frames = 1.0 / math.sqrt(12.0)
    if release_source == "pose_event":
        rel_sigma_frames = math.hypot(events.br.timing_uncertainty_ms / 1000.0 * float(audit.fps), quant_frames)
    else:
        rel_sigma_frames = quant_frames
    dt_b_sigma = dt_b / math.sqrt(12.0)

    if per_frame_cams:
        cal_pairs = [("b", p, m) for _, p, m in calibration_perturbations(cal, cam_b0, audit.width, audit.height, L)]
        cal_pairs += [("r", p, m) for _, p, m in calibration_perturbations(cal, cam_r0, audit.width, audit.height, L)]
    else:
        cal_pairs = [("both", p, m) for _, p, m in calibration_perturbations(cal, cam0, audit.width, audit.height, L)]

    jac_cache: Dict[str, np.ndarray] = {}

    def evaluate(pert: Dict[str, Any]) -> Optional[Dict[str, float]]:
        cam_r = pert.get("cam_r", cam_r0)
        cam_b = pert.get("cam_b", cam_b0)
        rf = rel_f + pert.get("rel_frames", 0.0)
        rel = release_ball_point(cam_r, track, arm, rf, plant, pert, plant_cam=_plant_cams(cam_r, pert.get("pan_err", (0.0, 0.0))))
        if rel is None:
            return None
        b_c = cam_b.cast(tap[0] + pert.get("tap_du", 0.0), tap[1] + pert.get("tap_dv", 0.0), BALL_RADIUS_M + pert.get("h_extra", 0.0))
        if b_c is None:
            return None
        b_c = b_c + np.asarray(pert.get("shift", (0.0, 0.0, 0.0)), dtype=np.float64)
        b_c[1] = BALL_RADIUS_M
        t_r = frame_time_s(audit, rf)
        t_b = t_b0 + pert.get("dt_b", 0.0)
        flight = t_b - t_r
        if flight <= 0.05:
            return None
        cd = pert.get("cd", CD_NOMINAL)
        v0, v_end, jac = solve_release_velocity(rel.point_m, b_c, flight, cd, jac_cache.get("j"))
        jac_cache.setdefault("j", jac)
        out = {
            "speed": float(np.linalg.norm(v0)) * 3.6,
            "avg": float(np.linalg.norm(b_c - rel.point_m)) / flight * 3.6,
            "x": float(b_c[0]),
            "z": float(b_c[2]),
            "v_end_x": float(v_end[0]),
            "v_end_y": float(v_end[1]),
            "v_end_z": float(v_end[2]),
            "flight_s": flight,
        }
        # A NaN anywhere (pose, timestamps) is an unusable flight, never a "measured" NaN speed (P2-22).
        return out if all(math.isfinite(v) for v in out.values()) else None

    nominal = evaluate({})
    if nominal is None:
        return refuse(
            "The release and bounce marks do not give a usable flight.",
            "Check the release and bounce frames, then tap the ball again.",
        )

    # Perturbation list: (group, plus, minus)
    perts: List[Tuple[str, Dict[str, Any], Dict[str, Any]]] = []
    perts.append(("temporal", {"rel_frames": rel_sigma_frames}, {"rel_frames": -rel_sigma_frames}))
    v_end = np.array([nominal["v_end_x"], nominal["v_end_y"], nominal["v_end_z"]])
    v_h_vec = np.array([v_end[0], 0.0, v_end[2]])
    v_h = float(np.linalg.norm(v_h_vec))
    dir_h = v_h_vec / v_h if v_h > 1e-6 else np.array([1.0, 0.0, 0.0])
    vy_in = max(-float(v_end[1]), 0.0)
    d = dt_b_sigma
    # True bounce after the tapped frame: ball still descending at the tap, contact further on.
    plus_b = {"dt_b": d, "h_extra": vy_in * d, "shift": tuple(dir_h * v_h * d)}
    # True bounce before the tapped frame: ball already rising after contact.
    minus_b = {
        "dt_b": -d,
        "h_extra": BOUNCE_VERTICAL_RESTITUTION * vy_in * d,
        "shift": tuple(-dir_h * BOUNCE_HORIZONTAL_RETENTION * v_h * d),
    }
    perts.append(("temporal", plus_b, minus_b))
    perts.append(("calibration", {"tap_du": tap_sigma}, {"tap_du": -tap_sigma}))
    perts.append(("calibration", {"tap_dv": tap_sigma}, {"tap_dv": -tap_sigma}))
    for which, c_plus, c_minus in cal_pairs:
        if which == "both":
            perts.append(("calibration", {"cam_r": c_plus, "cam_b": c_plus}, {"cam_r": c_minus, "cam_b": c_minus}))
        else:
            key = "cam_b" if which == "b" else "cam_r"
            perts.append(("calibration", {key: c_plus}, {key: c_minus}))
    perts.append(("projective", {"wrist_du": wrist_px_sigma}, {"wrist_du": -wrist_px_sigma}))
    perts.append(("projective", {"wrist_dv": wrist_px_sigma}, {"wrist_dv": -wrist_px_sigma}))
    perts.append(("projective", {"rel_depth": rel_depth_sigma}, {"rel_depth": -rel_depth_sigma}))
    for axis in range(3):
        off = [0.0, 0.0, 0.0]
        off[axis] = HAND_TO_BALL_SIGMA_M
        perts.append(("projective", {"offset": tuple(off)}, {"offset": tuple(-x for x in off)}))
    if rel0.depth_mode == "ground_anchored":
        perts.append(("projective", {"ankle_h": ANKLE_PLANE_SIGMA_M}, {"ankle_h": -ANKLE_PLANE_SIGMA_M}))
        perts.append(("projective", {"ankle_du": ankle_px_sigma}, {"ankle_du": -ankle_px_sigma}))
        perts.append(("projective", {"ankle_dv": ankle_px_sigma}, {"ankle_dv": -ankle_px_sigma}))
    else:
        perts.append(("projective", {"depth_scale": POSE_DEPTH_SIGMA_REL}, {"depth_scale": -POSE_DEPTH_SIGMA_REL}))
    if per_frame_cams and rel0.depth_mode == "ground_anchored":
        # Pan-angle error between the release frame and the planted-foot frames moves the ground anchor.
        # The calibration heading sigma includes the pan tracker's own sigma, so this errs on the wide side.
        pan_sigma = max(float(cal.heading_sigma_deg), PAN_SIGMA_MIN_DEG)
        perts.append(("pan", {"pan_err": (pan_sigma, 0.0)}, {"pan_err": (-pan_sigma, 0.0)}))
        perts.append(("pan", {"pan_err": (0.0, pan_sigma)}, {"pan_err": (0.0, -pan_sigma)}))
    perts.append(("epistemic", {"cd": CD_NOMINAL + CD_SIGMA}, {"cd": CD_NOMINAL - CD_SIGMA}))

    outs = ("speed", "avg", "x", "z")
    var: Dict[str, Dict[str, float]] = {o: {} for o in outs}
    for group, p_plus, p_minus in perts:
        r_plus, r_minus = evaluate(p_plus), evaluate(p_minus)
        for o in outs:
            deltas = [r[o] - nominal[o] for r in (r_plus, r_minus) if r is not None]
            if not deltas:
                # A 1-sigma move breaks the geometry: the estimate is not stable.
                var[o][group] = var[o].get(group, 0.0) + 1e6
                continue
            eff2 = sum(dv * dv for dv in deltas) / len(deltas)
            var[o][group] = var[o].get(group, 0.0) + eff2
    sig = {o: {g: math.sqrt(v) for g, v in var[o].items()} for o in outs}
    # Literature accuracy floors (stage 4) combined in quadrature: the clip-specific propagation cannot be
    # tighter than the best published single-camera system (Fulltrack: speed bias, line and length SEM).
    floor_desc: Dict[str, str] = {}
    for o in outs:
        fl = accuracy_floor(_FLOOR_KEYS[o])
        if fl is not None:
            sig[o]["floor"] = float(fl.sigma)
            floor_desc[o] = f" Plus literature accuracy floor {fl.describe()}"
    tot = {o: math.sqrt(sum(s * s for s in sig[o].values())) for o in outs}

    basis_speed = (
        "Analytical propagation of frame quantisation at both ends, release timing, tap position through the "
        "calibration Jacobian, calibration landmark and focal-length noise (PnP refits), release position and "
        "the Cd 0.4 to 0.5 drag range; 1-sigma effects added in quadrature."
    )
    basis_avg = basis_speed.replace(" and the Cd 0.4 to 0.5 drag range", "")
    basis_pos = (
        "Analytical propagation of the tap position through the calibration Jacobian, calibration landmark and "
        "focal-length noise (PnP refits) and the ball-height ambiguity within one frame of the bounce."
    )
    hint: Optional[str] = None

    # Speed (and average speed) suppression rules
    speed_reason: Optional[str] = None
    speed_obs = ObservabilityGrade.UNMEASURABLE
    held_in_flight = False
    if held_mask is not None and len(held_mask) == n_frames:
        lo_i = max(int(math.floor(rel_f)), 0)
        held_in_flight = bool(np.any(np.asarray(held_mask[lo_i : bounce_frame + 1], dtype=bool)))
    if not cal.k_consistent_with_pose:
        # The release position comes from the pose wrist, which was solved with a different camera.
        speed_reason = K_MISMATCH_REASON
        hint = "Re-run the analysis with the pose engine connected, so pose uses the calibrated camera."
        speed_obs = ObservabilityGrade.REFUSED
    elif audit.timebase_unreliable or held_in_flight:
        speed_reason = (
            "Some frames between release and bounce are repeated copies, so the flight time cannot be trusted."
        )
        hint = "Film at a true 60 fps or more, with frame interpolation and slow-motion effects switched off."
        speed_obs = ObservabilityGrade.REFUSED
    elif audit.is_vfr and not timestamps_usable(audit):
        speed_reason = "The video has a variable frame rate and no usable frame timestamps, so the flight time is unknown."
        hint = "Film in a fixed frame-rate mode (most phones: turn off auto frame rate)."
        speed_obs = ObservabilityGrade.REFUSED
    elif not (PLAUSIBLE_SPEED_KMH[0] <= nominal["speed"] <= PLAUSIBLE_SPEED_KMH[1]):
        speed_reason = (
            f"The measured speed ({nominal['speed']:.0f} km/h) is outside 40 to 170 km/h, so a mark is probably wrong."
        )
        hint = "Check the release and bounce frames, then tap the ball again."
        speed_obs = ObservabilityGrade.REFUSED
    elif tot["speed"] > MAX_SPEED_SIGMA_KMH:
        top = max(((g, s) for g, s in sig["speed"].items() if g != "floor"), key=lambda kv: kv[1])[0]
        speed_reason = (
            f"Too uncertain to show: the speed spread is {tot['speed']:.1f} km/h (1 sigma), above the 8 km/h limit. "
            f"The largest source is {_SOURCE_WORDS[top]}."
        )
        hint = _SPEED_HINTS[top]
    if speed_reason is not None:
        speed_m = _suppressed("speed", speed_reason, observability=speed_obs, moment_frame=rel_idx, joints=[wri_name])
        avg_m = _suppressed("avg", speed_reason, observability=speed_obs, moment_frame=rel_idx, joints=[wri_name])
    else:
        speed_m = _measured(
            "speed", nominal["speed"], sig["speed"], SPEED_CI_BOUNDS_KMH,
            observability=_grade(tot["speed"], 3.5, 5.5), moment_frame=rel_idx, joints=[wri_name],
            basis=basis_speed + floor_desc.get("speed", ""), digits=1,
        )
        if tot["avg"] > MAX_SPEED_SIGMA_KMH:
            avg_m = _suppressed(
                "avg",
                f"Too uncertain to show: the spread is {tot['avg']:.1f} km/h (1 sigma), above the 8 km/h limit.",
                observability=ObservabilityGrade.UNMEASURABLE, moment_frame=rel_idx, joints=[wri_name],
            )
        else:
            avg_m = _measured(
                "avg", nominal["avg"], sig["avg"], SPEED_CI_BOUNDS_KMH,
                observability=_grade(tot["avg"], 3.5, 5.5), moment_frame=rel_idx, joints=[wri_name],
                basis=basis_avg + floor_desc.get("avg", ""), digits=1,
            )

    # Length and line
    length_val = L - nominal["x"]
    if tot["x"] > MAX_LENGTH_SIGMA_M:
        length_m = _suppressed(
            "length",
            f"Too uncertain to show: the bounce position along the pitch spreads {tot['x']:.1f} m (1 sigma).",
            observability=ObservabilityGrade.UNMEASURABLE, moment_frame=bounce_frame, joints=[],
        )
        hint = hint or _SPEED_HINTS["calibration"]
    else:
        length_m = _measured(
            "length", length_val, sig["x"], (0.0, L),
            observability=_grade(tot["x"], 0.6, 1.0), moment_frame=bounce_frame, joints=[],
            basis=basis_pos + floor_desc.get("x", ""), digits=2,
        )
    if tot["z"] > MAX_LINE_SIGMA_M:
        line_m = _suppressed(
            "line",
            f"Too uncertain to show: the bounce position across the pitch spreads {tot['z']:.2f} m (1 sigma).",
            observability=ObservabilityGrade.UNMEASURABLE, moment_frame=bounce_frame, joints=[],
        )
        hint = hint or _SPEED_HINTS["calibration"]
    else:
        line_m = _measured(
            "line", nominal["z"], sig["z"], (-MAX_LINE_ABS_M, MAX_LINE_ABS_M),
            observability=_grade(tot["z"], 0.08, 0.2), moment_frame=bounce_frame, joints=[],
            basis=basis_pos + floor_desc.get("z", ""), digits=3,
        )

    zone = None if length_m.suppressed else length_zone_for_interval(length_m.ci_low, length_m.ci_high)
    all_suppressed = all(m.suppressed for m in (speed_m, avg_m, length_m, line_m))
    return BallAnalysis(
        status="refused" if all_suppressed else "measured",
        refusal_reason=(speed_reason or length_m.suppression_reason) if all_suppressed else None,
        unlock_hint=hint,
        anchors=anchors,
        speed_kmh=speed_m,
        avg_speed_kmh=avg_m,
        bounce_world_m=(round(nominal["x"], 3), round(nominal["z"], 3)),
        length_from_stumps_m=length_m,
        line_from_middle_m=line_m,
        length_zone=zone,  # type: ignore[arg-type]
        pitch_length_m=L,
        method_note=_method_note(release_source, rel0.depth_mode),
    )


# --------------------------------------------------------------------------------------------
# Persistence of the user's marks and recompute integration
# --------------------------------------------------------------------------------------------


def load_ball_marks(ddir: str | Path) -> Optional[Dict[str, Any]]:
    p = Path(ddir) / BALL_MARKS_FILENAME
    if not p.exists():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and "bounce_frame" in data and "bounce_px" in data else None


def save_ball_marks(ddir: str | Path, marks: Dict[str, Any]) -> None:
    (Path(ddir) / BALL_MARKS_FILENAME).write_text(json.dumps(marks), encoding="utf-8")


def clear_ball_marks(ddir: str | Path) -> None:
    (Path(ddir) / BALL_MARKS_FILENAME).unlink(missing_ok=True)


def load_pose_track(ddir: str | Path) -> Tuple[Optional[PoseTrack], Optional[np.ndarray]]:
    """(track, held_frame_mask) from the cached pose of a delivery (pose uncertainty used at face value)."""
    ddir = Path(ddir)
    npz = ddir / "raw_nlf.npz"
    if not npz.exists():
        return None, None
    z = np.load(npz, allow_pickle=False)
    if "joints2d_px" not in z or "joints3d_cam_m" not in z:
        return None, None
    track = PoseTrack(
        joints2d_px=z["joints2d_px"].astype(np.float64),
        joints3d_cam_m=z["joints3d_cam_m"].astype(np.float64),
        joint_unc_m=z["joint_uncertainties_m"].astype(np.float64) if "joint_uncertainties_m" in z else np.full(z["joints2d_px"].shape[:2], 0.05),
        joint_in_frame=z["joint_in_frame"].astype(bool) if "joint_in_frame" in z else None,
    )
    held = z["held_frame_mask"].astype(bool) if "held_frame_mask" in z else None
    return track, held


def camera_poses_from_list(poses: Optional[List[Dict[str, Any]]]) -> Optional[Dict[int, Tuple[np.ndarray, np.ndarray]]]:
    """`[{frame, R, t}]` (telemetry `camera_poses_per_frame`) to a frame-keyed dict, or None."""
    if not poses:
        return None
    return {int(p["frame"]): (np.asarray(p["R"], dtype=np.float64), np.asarray(p["t"], dtype=np.float64)) for p in poses}


def load_camera_poses(ddir: str | Path) -> Optional[Dict[int, Tuple[np.ndarray, np.ndarray]]]:
    """Per-frame camera poses from verified pan tracking (telemetry.json), or None for a static camera."""
    tel = Path(ddir) / "telemetry.json"
    if not tel.exists():
        return None
    try:
        poses = json.loads(tel.read_text(encoding="utf-8")).get("camera_poses_per_frame")
    except (OSError, ValueError):
        return None
    return camera_poses_from_list(poses)


def analyse_ball_for_delivery(
    ddir: str | Path,
    fs: BiomechanicalFactSheet,
    marks: Dict[str, Any],
    camera_poses: Optional[Dict[int, Tuple[np.ndarray, np.ndarray]]] = None,
) -> BallAnalysis:
    track, held = load_pose_track(ddir)
    rel = marks.get("release_frame")
    ball = analyse_ball(
        cal=fs.calibration,
        audit=fs.audit,
        events=fs.events,
        arm=fs.bowling_arm,
        track=track,
        bounce_frame=int(marks["bounce_frame"]),
        bounce_px=(float(marks["bounce_px"][0]), float(marks["bounce_px"][1])),
        bounce_source=str(marks.get("bounce_source", "user")),
        release_frame=float(rel) if rel is not None else None,
        held_mask=held,
        camera_poses=camera_poses,
    )
    if _has_rendered_ball(ddir):
        ball = ball.model_copy(update={"method_note": f"{SIMULATED_BALL_NOTE} {ball.method_note}"})
    return ball


SIMULATED_BALL_NOTE = (
    "Sample: the ball in this video is simulated (gravity and air drag on a known flight), not filmed, "
    "so this shows how the measurement works rather than a real bowler's speed."
)


def _has_rendered_ball(ddir: str | Path) -> bool:
    """True for a synthetic sample whose video shows a simulated ball (meta.json `has_rendered_ball`)."""
    meta_p = Path(ddir) / "meta.json"
    if not meta_p.exists():
        return False
    try:
        return bool(json.loads(meta_p.read_text(encoding="utf-8")).get("has_rendered_ball"))
    except (OSError, ValueError):
        return False


def attach_ball_analysis(
    ddir: str | Path,
    fs: BiomechanicalFactSheet,
    camera_poses_per_frame: Optional[List[Dict[str, Any]]] = None,
) -> BiomechanicalFactSheet:
    """Recompute hook: re-measure the ball from the stored marks so it follows event and calibration edits."""
    marks = load_ball_marks(ddir)
    if marks is None:
        return fs
    poses = camera_poses_from_list(camera_poses_per_frame)
    return fs.model_copy(update={"ball": analyse_ball_for_delivery(ddir, fs, marks, poses)})


# --------------------------------------------------------------------------------------------
# Suggestion: classical candidate detector plus a constant-velocity chain (never auto-confirms)
# --------------------------------------------------------------------------------------------


@dataclass
class BallCandidate:
    frame: int
    x: float
    y: float
    score: float


def _read_frames(video_path: str | Path, source_indices: Sequence[int]) -> Dict[int, np.ndarray]:
    need = sorted(set(int(i) for i in source_indices))
    out: Dict[int, np.ndarray] = {}
    if not need:
        return out
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return out
    try:
        if need[0] > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, need[0])
        want = set(need)
        for idx in range(need[0], need[-1] + 1):
            ok, img = cap.read()
            if not ok or img is None:
                break
            if idx in want:
                out[idx] = img
    finally:
        cap.release()
    return out


def detect_ball_blobs(
    prev_bgr: np.ndarray,
    cur_bgr: np.ndarray,
    next_bgr: np.ndarray,
    *,
    min_area: float,
    max_area: float,
    diff_threshold: int = 18,
    max_blobs: int = 80,
) -> List[Tuple[float, float, float, float]]:
    """Moving, ball-coloured, ball-shaped blobs in `cur` as (x, y, score, area).

    Motion: the smaller of the differences to both neighbours (only things present in this frame
    survive). Colour: red, pink or white ball hues. Shape: area, aspect (motion blur allowed) and fill.
    """
    g_p = cv2.cvtColor(prev_bgr, cv2.COLOR_BGR2GRAY)
    g_c = cv2.cvtColor(cur_bgr, cv2.COLOR_BGR2GRAY)
    g_n = cv2.cvtColor(next_bgr, cv2.COLOR_BGR2GRAY)
    diff = cv2.min(cv2.absdiff(g_c, g_p), cv2.absdiff(g_c, g_n))
    _, motion = cv2.threshold(diff, diff_threshold, 255, cv2.THRESH_BINARY)
    motion = cv2.morphologyEx(motion, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))

    hsv = cv2.cvtColor(cur_bgr, cv2.COLOR_BGR2HSV)
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    red = (((h <= 10) | (h >= 165)) & (s >= 90) & (v >= 60))
    pink = ((h >= 145) & (h < 165) & (s >= 60) & (v >= 90))
    white = ((s <= 50) & (v >= 200))
    colour = (red | pink | white).astype(np.uint8)
    saturated = (red | pink).astype(np.uint8)

    n, labels, stats, cents = cv2.connectedComponentsWithStats(motion, connectivity=8)
    blobs: List[Tuple[float, float, float, float]] = []
    for i in range(1, n):
        x, y, w, hh, area = stats[i]
        if area < min_area or area > max_area:
            continue
        aspect = w / max(hh, 1)
        if aspect < 0.3 or aspect > 3.3:
            continue
        fill = area / float(max(w * hh, 1))
        if fill < 0.3:
            continue
        mask = labels[y : y + hh, x : x + w] == i
        col = float(colour[y : y + hh, x : x + w][mask].mean()) if mask.any() else 0.0
        score = 0.55 * col + 0.3 * min(fill / 0.75, 1.0) + 0.15 * min(1.0, 2.0 / max(aspect, 1.0 / aspect))
        blobs.append((float(cents[i][0]), float(cents[i][1]), score, float(area)))

    # Ball-coloured pixels that are moving: separates the ball from a moving body it overlaps
    # (in the motion mask alone the ball merges with the bowling arm just after release).
    # White is left out here: white seats, sight screens and clothing are everywhere at the nets.
    moving_colour = (saturated & (cv2.dilate(motion, np.ones((5, 5), np.uint8)) > 0)).astype(np.uint8) * 255
    moving_colour = cv2.morphologyEx(moving_colour, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    n2, labels2, stats2, cents2 = cv2.connectedComponentsWithStats(moving_colour, connectivity=8)
    for i in range(1, n2):
        x, y, w, hh, area = stats2[i]
        if area < min_area or area > max_area:
            continue
        aspect = w / max(hh, 1)
        if aspect < 0.3 or aspect > 3.3:
            continue
        fill = area / float(max(w * hh, 1))
        if fill < 0.35:
            continue
        cx, cy = float(cents2[i][0]), float(cents2[i][1])
        if any(abs(cx - b[0]) < 4.0 and abs(cy - b[1]) < 4.0 for b in blobs):
            continue
        score = 0.55 + 0.3 * min(fill / 0.75, 1.0) + 0.15 * min(1.0, 2.0 / max(aspect, 1.0 / aspect))
        blobs.append((cx, cy, score, float(area)))
    blobs.sort(key=lambda b: -b[2])
    return blobs[:max_blobs]


def chain_candidates(
    per_frame: Dict[int, List[Tuple[float, float, float]]],
    release_frame: float,
    release_px: Tuple[float, float],
    *,
    width: int,
    min_step_px: float = 3.0,
    max_step_px: Optional[float] = None,
    max_misses: int = 2,
) -> List[BallCandidate]:
    """Longest chain of candidates consistent with near-constant image velocity, seeded at the release.

    The chain starts within a few frames after release near the bowling wrist and extends with a
    constant-velocity prediction (velocity smoothed as it goes, so gentle curvature is allowed).
    `min_step_px` and `max_step_px` bound the image speed per frame to what a bowled ball can do,
    which rejects slow movers such as the bowler's clothing.
    """
    frames = sorted(per_frame)
    if not frames:
        return []
    r0 = int(math.floor(release_frame))
    seed_gate = max(160.0, 0.12 * width)
    max_step = float(max_step_px) if max_step_px is not None else 0.2 * width
    best: List[BallCandidate] = []
    best_score = -1.0
    seed_frames = [f for f in frames if r0 <= f <= r0 + 3]
    for k1 in seed_frames:
        for c1 in per_frame[k1]:
            if math.hypot(c1[0] - release_px[0], c1[1] - release_px[1]) > seed_gate:
                continue
            for k2 in (k1 + 1, k1 + 2):
                for c2 in per_frame.get(k2, []):
                    step = math.hypot(c2[0] - c1[0], c2[1] - c1[1]) / (k2 - k1)
                    if step < min_step_px or step > max_step:
                        continue
                    chain = [BallCandidate(k1, c1[0], c1[1], c1[2]), BallCandidate(k2, c2[0], c2[1], c2[2])]
                    vel = np.array([(c2[0] - c1[0]) / (k2 - k1), (c2[1] - c1[1]) / (k2 - k1)])
                    last = chain[-1]
                    misses = 0
                    k = k2 + 1
                    while k <= frames[-1] and misses <= max_misses:
                        gap = k - last.frame
                        pred = np.array([last.x, last.y]) + vel * gap
                        gate = max(8.0, 0.35 * float(np.linalg.norm(vel))) * gap
                        cands = per_frame.get(k, [])
                        pick = None
                        best_d = gate
                        for c in cands:
                            dd = math.hypot(c[0] - pred[0], c[1] - pred[1])
                            if dd <= best_d:
                                best_d, pick = dd, c
                        if pick is None:
                            misses += 1
                        else:
                            new_v = np.array([(pick[0] - last.x) / gap, (pick[1] - last.y) / gap])
                            vel = 0.5 * vel + 0.5 * new_v
                            last = BallCandidate(k, pick[0], pick[1], pick[2])
                            chain.append(last)
                            misses = 0
                        k += 1
                    span = max(chain[-1].frame - chain[0].frame, 1)
                    mean_step = math.hypot(chain[-1].x - chain[0].x, chain[-1].y - chain[0].y) / span
                    score = sum(c.score for c in chain) + 0.5 * len(chain)
                    if len(chain) >= 4 and mean_step >= min_step_px and score > best_score:
                        best, best_score = chain, score
    return best


def _post_bounce_continuation(
    chain: List[BallCandidate], per_frame: Dict[int, List[Tuple[float, float, float]]]
) -> List[BallCandidate]:
    """Points just after the chain where the image-y velocity drops by half or reverses (a bounce kink)."""
    if len(chain) < 3:
        return []
    a, b = chain[-2], chain[-1]
    vx = (b.x - a.x) / max(b.frame - a.frame, 1)
    vy = (b.y - a.y) / max(b.frame - a.frame, 1)
    if vy <= 2.0:
        return []
    speed = math.hypot(vx, vy)
    for k in (b.frame + 1, b.frame + 2):
        gap = k - b.frame
        for c in per_frame.get(k, []):
            dx, dy = (c[0] - b.x) / gap, (c[1] - b.y) / gap
            if abs(dx - vx) > 0.5 * speed + 6.0:
                continue
            if dy < 0.5 * vy and math.hypot(dx, dy) < 1.5 * speed + 6.0:
                return [BallCandidate(k, c[0], c[1], c[2])]
    return []


def _ground_polygon(cal: Optional[PitchCalibration], width: int, height: int) -> Optional[np.ndarray]:
    if cal is None or cal.method in UNANCHORED_CAL_METHODS:
        return None
    cam = Camera.from_calibration(cal)
    L = float(cal.pitch_length_m or 20.12)
    pts = []
    for x, z in ((0.0, -1.6), (L, -1.6), (L, 1.6), (0.0, 1.6)):
        uv = cam.project(np.array([x, 0.0, z]))
        if uv is None:
            return None
        pts.append(uv)
    return np.asarray(pts, dtype=np.float32)

def _expected_step_bounds(cal: Optional[PitchCalibration], width: int, height: int, fps: float) -> Tuple[float, float]:
    """Plausible image speed of a bowled ball in pixels per frame.

    With a calibration: the mean image step of a nominal 130 km/h ball from a 2 m release to a
    good-length bounce, with bounds at 0.3x and 4x (slow balls, other lengths, perspective).
    Without one: a loose bound from the frame width and the frame rate.
    """
    fps = max(float(fps), 1.0)
    loose = (max(3.0, 0.006 * width * 30.0 / fps), 0.2 * width)
    if cal is None or cal.method in UNANCHORED_CAL_METHODS:
        return loose
    cam = Camera.from_calibration(cal)
    L = float(cal.pitch_length_m or 20.12)
    p_rel = np.array([0.5, 2.0, 0.0])
    p_bnc = np.array([L - 7.0, BALL_RADIUS_M, 0.0])
    uv_r, uv_b = cam.project(p_rel), cam.project(p_bnc)
    if uv_r is None or uv_b is None:
        return loose
    n_frames = float(np.linalg.norm(p_bnc - p_rel)) / (130.0 / 3.6) * fps
    step = float(np.linalg.norm(uv_b - uv_r)) / max(n_frames, 1.0)
    return max(2.0, 0.3 * step), max(30.0, 4.0 * step)



def suggest_ball_track(
    video_path: str | Path,
    source_frame_indices: Sequence[int],
    release_frame: float,
    release_px: Tuple[float, float],
    *,
    fps: float,
    cal: Optional[PitchCalibration] = None,
    max_flight_s: float = 1.0,
) -> Dict[str, Any]:
    """Classical ball suggestion after release: `{candidates, suggested_bounce, note}` in source pixels."""
    src = list(source_frame_indices)
    note_confirm = "Suggestion only: step to the frame, check the ball, and tap it to confirm."
    if not src or not Path(video_path).exists():
        return {"candidates": [], "suggested_bounce": None, "note": "No source video is stored for this ball."}
    r0 = max(int(math.floor(release_frame)), 1)
    last = min(len(src) - 2, r0 + int(math.ceil(max_flight_s * max(fps, 1.0))) + 1)
    if last <= r0 + 1:
        return {"candidates": [], "suggested_bounce": None, "note": "The clip ends too soon after release to find the ball."}
    analysis = list(range(r0 - 1, last + 2))
    imgs = _read_frames(video_path, [src[i] for i in analysis])
    frames = {i: imgs.get(src[i]) for i in analysis}
    if any(v is None for v in frames.values()):
        frames = {k: v for k, v in frames.items() if v is not None}
    if len(frames) < 4:
        return {"candidates": [], "suggested_bounce": None, "note": "Could not read the frames after release."}
    h0, w0 = next(iter(frames.values())).shape[:2]
    sc = min(1.0, 1280.0 / float(w0))
    small = {k: (cv2.resize(v, (int(round(w0 * sc)), int(round(h0 * sc))), interpolation=cv2.INTER_AREA) if sc < 1.0 else v) for k, v in frames.items()}
    min_area = max(6.0, 20.0 * sc * sc)
    max_area = 1500.0 * sc * sc
    per_frame: Dict[int, List[Tuple[float, float, float]]] = {}
    for k in range(r0, last + 1):
        if k - 1 not in small or k not in small or k + 1 not in small:
            continue
        blobs = detect_ball_blobs(small[k - 1], small[k], small[k + 1], min_area=min_area, max_area=max_area)
        per_frame[k] = [(x / sc, y / sc, s) for x, y, s, _ in blobs]
    min_step, max_step = _expected_step_bounds(cal, w0, h0, fps)
    chain = chain_candidates(per_frame, release_frame, release_px, width=w0, min_step_px=min_step, max_step_px=max_step)
    if not chain:
        return {
            "candidates": [],
            "suggested_bounce": None,
            "note": "No ball path found after release. Step through the frames and tap the ball where it bounces.",
        }
    cands = [{"frame": c.frame, "x": round(c.x, 1), "y": round(c.y, 1), "score": round(float(min(c.score, 1.0)), 3)} for c in chain]
    kink = _post_bounce_continuation(chain, per_frame)
    suggested: Optional[Dict[str, Any]] = None
    note = note_confirm
    if kink:
        b = chain[-1]
        suggested = {"frame": b.frame, "x": round(b.x, 1), "y": round(b.y, 1), "score": 0.7}
        k = kink[0]
        cands.append({"frame": k.frame, "x": round(k.x, 1), "y": round(k.y, 1), "score": round(float(min(k.score, 1.0)), 3)})
    else:
        poly = _ground_polygon(cal, w0, h0)
        b = chain[-1]
        if poly is not None and cv2.pointPolygonTest(poly.reshape(-1, 1, 2), (float(b.x), float(b.y)), False) >= 0:
            suggested = {"frame": b.frame, "x": round(b.x, 1), "y": round(b.y, 1), "score": 0.35}
            note = "The ball path stops over the pitch; this is a weak bounce guess. " + note_confirm
        else:
            note = "Ball path found, but no clear bounce. Step forward from the last marked frame and tap the bounce. "
            note += note_confirm
    return {"candidates": cands, "suggested_bounce": suggested, "note": note}
