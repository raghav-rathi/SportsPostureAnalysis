"""Stage 4: measurement uncertainty, literature accuracy floors, grades and suppression gates.

Interval model (Studio v6, EXP-014; ScienceAudit N4, N22, N24, N1):

  sigma_clip^2  = sigma_pose^2 + sigma_temporal^2 + sigma_calibration^2 + sigma_scale^2
  sigma_total^2 = sigma_clip^2 + floor(metric)^2
  95% interval  = value +- 1.96 * sigma_total, clamped to physical bounds

  - sigma_pose: first-order (finite-difference Jacobian) propagation of the pose model's per-joint
    uncertainty through the exact Stage 3 definition. Each joint's covariance comes from
    `stage3_kinematics.joint_world_cov` (depth error 2.5x the image-plane error, cited there). Errors of
    different joints, and of one joint at two instants, are treated as independent: with no measured error
    autocorrelation for the pose model on bowling video this is the conservative choice for the angle
    differences, changes and rates used here (a shared error cancels in them). sigma_pose splits exactly
    into sigma_epistemic (isotropic part) and sigma_projective (directional depth excess).
  - sigma_temporal: Stage 2B per-event timing sigma times the local sensitivity of the metric.
  - sigma_calibration: heading and gravity sigma propagated by rotating the skeleton and re-running Stage 3.
  - floor(metric): the published accuracy of markerless motion capture for that metric family
    (`ACCURACY_FLOORS`). Every floor carries its citation, and says when it is an extrapolation. A single
    phone is assumed to be no better than the published three-camera system.

No constant in this module is fitted to a benchmark. The earlier benchmark-fitted in-plane and depth covariance
scales, the "real video" uncertainty multiplier, the AR(1) correlation time and the ad hoc extremum and
smoothing factors are gone (N4). Suppression thresholds act on sigma_clip (what is specific to this clip); the floor is the same
for every clip and shows up in the interval width and the grade instead. Grades follow sigma (N24): a view
grade is capped by per-family sigma limits, by blur, and (in Stage 5) by the width of the reference band.

The pose-model ensemble (three members in the current worker) measures repeatability of one network:
it is labelled `model_repeatability` and is never presented as accuracy (N22).

The ICC 15-degree elbow legality verdict is permanently REFUSED.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable, Dict, Iterable, List, Literal, Mapping, Optional, Sequence, Tuple, Union

import numpy as np

from .constants import HIGH_VELOCITY_MIN_FPS, JOINT_IDX
from .schemas import (
    BowlingArm,
    CameraViewClass,
    DeliveryEvents,
    IntervalType,
    MetricEstimate,
    MetricPhase,
    ObservabilityGrade,
    PitchCalibration,
    ReferenceBand,
    VideoAudit,
)
from .stage3_kinematics import (
    PROFILE_HEIGHT_SIGMA_M,
    STATURE_ESTIMATE_REL,
    KinematicsResult,
    _angle_between_vectors_deg,
    _internal_joint_angle_deg,
    _interp_frame,
    angular_rate_noise_gain,
    extract_fast_bowling_kinematics,
    joint_world_cov,
    trunk_side_bend_rel_pelvis_deg,
)

# ---------------------------------------------------------------------------------------------------------
# 1. Literature accuracy floors (N4, N24; spec 11.1 item 1)
# ---------------------------------------------------------------------------------------------------------

FloorEvidence = Literal["measured_multi_camera", "measured_single_camera", "extrapolated", "analytic_error_budget"]
MetricFamily = Literal[
    "angle", "angular_velocity", "speed", "speed_kmh", "stature_pct", "length_m", "length_cm", "duration_ms"
]

SRC_ABRAHAM_2025 = (
    "Abraham, Feros & Fox (2025), Int J Sports Sci Coach 20(6):2571: OpenCap with three 240 Hz iPads vs a "
    "19-camera Vicon system in cricket bowling "
    "(https://dro.deakin.edu.au/articles/journal_contribution/Exploring_the_accuracy_of_OpenCap_for_three-dimensional_analysis_of_cricket_bowling/29410466)"
)
SRC_DOBOS_2025 = (
    "Dobos et al. (2025), Sports Biomech 24(3):587 (PMID 36409062): pitchAI, one camera vs markers, "
    "baseball pitching, n=10"
)
SRC_MONO_POSE_2025 = (
    "Assessment of monocular human pose estimation models for clinical movement analysis, Sci Rep (2025) "
    "(https://pmc.ncbi.nlm.nih.gov/articles/PMC12589393/): joint error 72 to 122 mm in the image plane"
)
SRC_RUNUP_BUDGET = (
    "Run-up speed error budget for a side-on calibrated camera over whole strides (project research notes, "
    "ResearchCVFeatures section 10.2; Studio v6 spec 11.2)"
)
SRC_SHORTER_2025 = (
    "Shorter et al. (2025), Int J Sports Sci Coach: Fulltrack AI one-phone ball speed vs Stalker radar, "
    "bias +0.72 to +0.77 m/s for pace bowling"
)
SRC_FULLTRACK_LINE_LENGTH = (
    "Fulltrack AI line and length vs 3D motion capture, 836 deliveries (PMID 39081093): SEM 0.47 m length, "
    "0.05 m line"
)
SRC_FOOTNET_2021 = (
    "FootNet (PLOS One 2021): foot-strike timing RMSE 5 ms from kinematics on treadmill running "
    "(partially verified from the abstract)"
)

# Published numbers used below (all from the sources above).
ABRAHAM_KNEE_RMSE_DEG = 7.87
ABRAHAM_ARM_ELEVATION_RMSE_DEG = 17.59
ABRAHAM_MEAN_RMSE_DEG = 17.61
ABRAHAM_TRUNK_LAT_FLEX_RMSE_DEG = 9.1
ABRAHAM_TRUNK_FLEX_BIAS_DEG = -18.06
ABRAHAM_TRUNK_FLEX_LOA_DEG = (-39.8, 3.7)
# Spread of the trunk flexion error from the 95% limits of agreement, and the RMSE implied by bias and spread.
TRUNK_FLEX_ERROR_SD_DEG = (ABRAHAM_TRUNK_FLEX_LOA_DEG[1] - ABRAHAM_TRUNK_FLEX_LOA_DEG[0]) / (2.0 * 1.96)
TRUNK_FLEX_ERROR_RMSE_DEG = math.hypot(ABRAHAM_TRUNK_FLEX_BIAS_DEG, TRUNK_FLEX_ERROR_SD_DEG)
DOBOS_STRIDE_RMSE_PCT_HEIGHT = 5.75
DOBOS_EVENT_TIMING_RMSE_MS = 21.75
MONO_IMAGE_PLANE_JOINT_ERROR_M = 0.072  # best model in SRC_MONO_POSE_2025 (range 72 to 122 mm)
RUNUP_SPEED_BUDGET_MPS = 0.30
# Adult male stature: mean 178.4 cm, SD 7.59 cm (Our World in Data, "Human Height", https://ourworldindata.org/human-height).
# A monocular pose model fixes metric scale through its body-size prior, so its scale error is about this CV.
STATURE_CV = 7.59 / 178.4
SHORTER_BALL_SPEED_BIAS_KMH = 0.75 * 3.6
FULLTRACK_LENGTH_SEM_M = 0.47
FULLTRACK_LINE_SEM_M = 0.05
FOOTNET_FOOT_STRIKE_RMSE_MS = 5.0

# Derived floors (each derivation is stated in the floor's note).
_ONE_POINT_AXIS_M = MONO_IMAGE_PLANE_JOINT_ERROR_M / math.sqrt(2.0)  # one joint, one image-plane axis
_TWO_POINT_AXIS_M = MONO_IMAGE_PLANE_JOINT_ERROR_M  # difference of two joints along one axis
_REFERENCE_STATURE_M = 1.75
_TWO_POINT_PCT_STATURE = 100.0 * _TWO_POINT_AXIS_M / _REFERENCE_STATURE_M
_DERIVATIVE_WINDOW_S = 0.05  # Stage 3 Savitzky-Golay derivative window
_ARM_RATE_FLOOR_DPS = ABRAHAM_ARM_ELEVATION_RMSE_DEG / _DERIVATIVE_WINDOW_S
_SEGMENT_RATE_FLOOR_DPS = ABRAHAM_MEAN_RMSE_DEG / _DERIVATIVE_WINDOW_S
_FT_DRIFT_FLOOR_DEG = math.degrees(math.atan2(_TWO_POINT_AXIS_M, 1.0))
_FOOT_PHASE_FLOOR_MS = math.sqrt(2.0) * FOOTNET_FOOT_STRIKE_RMSE_MS
_FFC_BR_FLOOR_MS = math.hypot(FOOTNET_FOOT_STRIKE_RMSE_MS, DOBOS_EVENT_TIMING_RMSE_MS)
_ARM_EVENT_PAIR_FLOOR_MS = math.sqrt(2.0) * DOBOS_EVENT_TIMING_RMSE_MS

_EVIDENCE_PHRASE: Dict[str, str] = {
    "measured_multi_camera": "measured with three calibrated cameras; one phone is assumed to be no better",
    "measured_single_camera": "measured for a one-camera system",
    "extrapolated": "extrapolated",
    "analytic_error_budget": "an error budget, not a validation study",
}


@dataclass(frozen=True)
class AccuracyFloor:
    """Published (or plainly extrapolated) accuracy limit for one metric, as a 1-sigma in metric units."""

    key: str
    sigma: float
    unit: str
    family: MetricFamily
    source: str
    evidence: FloorEvidence
    note: str

    def describe(self) -> str:
        return f"{self.sigma:.3g} {self.unit} ({_EVIDENCE_PHRASE[self.evidence]}: {self.note} Source: {self.source})"


def _floors(
    keys: Iterable[str], sigma: float, unit: str, family: MetricFamily, source: str, evidence: FloorEvidence, note: str
) -> Dict[str, AccuracyFloor]:
    return {k: AccuracyFloor(k, float(sigma), unit, family, source, evidence, note) for k in keys}


_NOTE_TRANSVERSE = (
    "No published accuracy for pelvis or shoulder alignment from video; the mean joint RMSE of the three-camera "
    "study is used. Axial rotations are among the least accurate markerless quantities."
)
_NOTE_TWO_POINT_LENGTH = (
    "Best image-plane joint error of monocular pose models (72 mm) for a difference of two points along one "
    "axis; no bowling validation exists."
)
_NOTE_ONE_POINT_LENGTH = (
    "Best image-plane joint error of monocular pose models (72 mm, so 51 mm per axis) for one point measured "
    "against a calibrated pitch mark; no bowling validation exists."
)
_NOTE_PCT_STATURE = (
    "72 mm image-plane joint error (two points, one axis) expressed as a share of a 1.75 m stature; no bowling "
    "validation exists."
)

ACCURACY_FLOORS: Dict[str, AccuracyFloor] = {
    # Knee: the best-evidenced joint angle.
    **_floors(
        ["front_knee_ffc_deg", "front_knee_br_deg"], ABRAHAM_KNEE_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025,
        "measured_multi_camera", "Knee angle RMSE.",
    ),
    **_floors(
        ["front_knee_change_deg", "front_knee_change_ffc_br_deg"], ABRAHAM_KNEE_RMSE_DEG, "deg", "angle",
        SRC_ABRAHAM_2025, "extrapolated",
        "The single-instant knee RMSE is used for the change; shared bias cancels in a change but the remaining "
        "error of a change is not published.",
    ),
    **_floors(
        ["front_leg_plant_angle_ffc_deg"], ABRAHAM_KNEE_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated",
        "Knee-level accuracy of sagittal lower-limb geometry; the centre-of-mass model adds error, so this is a "
        "lower bound.",
    ),
    # Trunk forward lean: OpenCap trunk flexion at release had bias -18.06 deg (limits of agreement -39.8 to 3.7).
    **_floors(
        ["trunk_flexion_br_deg"], TRUNK_FLEX_ERROR_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025,
        "measured_multi_camera",
        "RMSE implied by the trunk flexion bias of -18.06 deg and limits of agreement -39.8 to 3.7 deg at release; "
        "the study's trunk angle is defined differently from this pitch-frame lean.",
    ),
    **_floors(
        ["trunk_flexion_ffc_deg"], TRUNK_FLEX_ERROR_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated",
        "Trunk flexion error measured at release, applied at front-foot landing.",
    ),
    **_floors(
        ["trunk_flexion_delta_deg"], TRUNK_FLEX_ERROR_SD_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated",
        "Spread of the trunk flexion error (from limits of agreement -39.8 to 3.7 deg); a constant bias cancels "
        "in a change.",
    ),
    **_floors(
        ["lumbopelvic_angle_br_deg"], TRUNK_FLEX_ERROR_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025,
        "measured_multi_camera", "Trunk flexion relative to the pelvis at release (bias -18.06 deg included).",
    ),
    **_floors(
        ["lumbopelvic_angle_ffc_deg"], TRUNK_FLEX_ERROR_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated",
        "Trunk flexion error measured at release, applied at front-foot landing.",
    ),
    # Trunk side bend.
    **_floors(
        ["thorax_lat_flex_ffc_deg", "thorax_lat_flex_br_deg"], ABRAHAM_TRUNK_LAT_FLEX_RMSE_DEG, "deg", "angle",
        SRC_ABRAHAM_2025, "measured_multi_camera", "Trunk lateral flexion RMSE.",
    ),
    **_floors(
        ["head_coronal_angle_br_deg", "head_fall_away_ffc_to_br_deg"], ABRAHAM_TRUNK_LAT_FLEX_RMSE_DEG, "deg",
        "angle", SRC_ABRAHAM_2025, "extrapolated", "Trunk lateral flexion RMSE applied to a head tilt.",
    ),
    # Transverse alignments and other angles without a direct published value.
    **_floors(
        [
            "pelvis_alignment_bfc_deg", "shoulder_alignment_bfc_deg", "hip_shoulder_sep_bfc_deg",
            "max_hip_shoulder_sep_deg", "shoulder_counter_rotation_deg", "pelvis_alignment_bfc_isb_deg",
            "thorax_alignment_bfc_isb_deg", "shoulder_counter_rotation_isb_deg", "stride_alignment_angle_deg",
            "front_foot_angle_ffc_deg",
        ],
        ABRAHAM_MEAN_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated", _NOTE_TRANSVERSE,
    ),
    **_floors(
        ["rear_hip_bfc_deg"], ABRAHAM_MEAN_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated",
        "Mean joint RMSE of the three-camera study; no hip value is available, and this metric is a "
        "trunk-to-thigh proxy.",
    ),
    **_floors(
        ["pelvic_drop_ffc_deg", "anterior_pelvic_tilt_ffc_deg"], ABRAHAM_MEAN_RMSE_DEG, "deg", "angle",
        SRC_ABRAHAM_2025, "extrapolated", "Mean joint RMSE of the three-camera study; no pelvis value is available.",
    ),
    # Arm angles.
    **_floors(
        [
            "delayed_arm_ffc_deg", "non_bowling_arm_elev_ffc_deg", "lead_arm_early_drop_pre_ffc_deg",
            "lead_arm_gather_peak_elev_deg", "arm_angle_release_deg",
        ],
        ABRAHAM_ARM_ELEVATION_RMSE_DEG, "deg", "angle", SRC_ABRAHAM_2025, "extrapolated",
        "Arm elevation RMSE (relative to the thorax in the study); these metrics are pitch-frame arm angles.",
    ),
    # Angular velocities.
    **_floors(
        ["peak_arm_angular_vel_dps", "lead_arm_pulldown_peak_vel_dps", "seq_arm_peak_dps", "seq_wrist_whip_peak_dps"],
        _ARM_RATE_FLOOR_DPS, "deg/s", "angular_velocity", SRC_ABRAHAM_2025, "extrapolated",
        "No published markerless accuracy for arm angular velocity in cricket; the arm elevation RMSE (17.59 deg) "
        "is spread over the 50 ms derivative window.",
    ),
    **_floors(
        ["seq_pelvis_peak_dps", "seq_thorax_peak_dps"], _SEGMENT_RATE_FLOOR_DPS, "deg/s", "angular_velocity",
        SRC_ABRAHAM_2025, "extrapolated",
        "No published markerless accuracy for pelvis or thorax angular velocity; the mean joint RMSE (17.61 deg) "
        "is spread over the 50 ms derivative window.",
    ),
    # Speeds.
    **_floors(
        ["runup_speed_mps"], RUNUP_SPEED_BUDGET_MPS, "m/s", "speed", SRC_RUNUP_BUDGET, "analytic_error_budget",
        "No published validation of one-phone run-up speed.",
    ),
    **_floors(
        ["com_ffc_speed_mps", "com_br_speed_mps", "com_braking_delta_vx_mps"], RUNUP_SPEED_BUDGET_MPS, "m/s", "speed",
        SRC_RUNUP_BUDGET, "extrapolated", "The run-up speed error budget applied to centre-of-mass speeds.",
    ),
    **_floors(
        ["ball_release_speed_kph", "ball_speed_kmh", "ball_avg_speed_kmh", "speed_kmh", "avg_speed_kmh"],
        SHORTER_BALL_SPEED_BIAS_KMH, "km/h", "speed_kmh",
        SRC_SHORTER_2025, "measured_single_camera",
        "Systematic part only (0.75 m/s); pace-only limits of agreement were not available to us.",
    ),
    # Lengths and positions.
    **_floors(
        ["stride_length_pct_stature"], DOBOS_STRIDE_RMSE_PCT_HEIGHT, "% stature", "stature_pct", SRC_DOBOS_2025,
        "measured_single_camera",
        "Stride RMSE for baseball pitching with one camera; no cricket or three-camera value was found.",
    ),
    **_floors(
        ["release_height_m", "release_hand_height_m"], _TWO_POINT_AXIS_M, "m", "length_m", SRC_MONO_POSE_2025,
        "extrapolated", _NOTE_TWO_POINT_LENGTH,
    ),
    **_floors(
        ["release_extension_m", "release_lateral_from_ankle_m"], _TWO_POINT_AXIS_M, "m", "length_m",
        SRC_MONO_POSE_2025, "extrapolated", _NOTE_TWO_POINT_LENGTH,
    ),
    **_floors(
        ["release_side_m", "release_lateral_from_stump_m", "release_extension_past_crease_m"], _ONE_POINT_AXIS_M, "m",
        "length_m", SRC_MONO_POSE_2025, "extrapolated", _NOTE_ONE_POINT_LENGTH,
    ),
    **_floors(
        ["front_heel_crease_margin_cm"], 100.0 * _ONE_POINT_AXIS_M, "cm", "length_cm", SRC_MONO_POSE_2025,
        "extrapolated", _NOTE_ONE_POINT_LENGTH,
    ),
    **_floors(
        ["foot_plant_corridor_offset_cm", "head_lateral_offset_from_ankle_br_cm"], 100.0 * _TWO_POINT_AXIS_M, "cm",
        "length_cm", SRC_MONO_POSE_2025, "extrapolated", _NOTE_TWO_POINT_LENGTH,
    ),
    **_floors(
        [
            "release_height_pct_stature", "release_hand_height_pct_height", "com_vertical_sink_pct_stature",
            "head_lateral_offset_from_ankle_br_pct_stature", "head_vertical_drop_ffc_to_br_pct_stature",
            "lead_elbow_ribcage_flare_br_pct_stature",
        ],
        _TWO_POINT_PCT_STATURE, "% stature", "stature_pct", SRC_MONO_POSE_2025, "extrapolated", _NOTE_PCT_STATURE,
    ),
    **_floors(
        ["follow_through_drift_deg"], _FT_DRIFT_FLOOR_DEG, "deg", "angle", SRC_MONO_POSE_2025, "extrapolated",
        "72 mm image-plane joint error over about 1 m of forward pelvis travel.",
    ),
    **_floors(
        ["ball_length_from_stumps_m", "length_from_stumps_m"], FULLTRACK_LENGTH_SEM_M, "m", "length_m",
        SRC_FULLTRACK_LINE_LENGTH,
        "measured_single_camera", "Ball length SEM of a one-phone tracker.",
    ),
    **_floors(
        ["ball_line_from_middle_m", "line_from_middle_m"], FULLTRACK_LINE_SEM_M, "m", "length_m",
        SRC_FULLTRACK_LINE_LENGTH,
        "measured_single_camera", "Ball line SEM of a one-phone tracker.",
    ),
    # Durations.
    **_floors(
        ["bfc_to_ffc_ms", "tempo_stride_duration_ms"], _FOOT_PHASE_FLOOR_MS, "ms", "duration_ms", SRC_FOOTNET_2021,
        "extrapolated", "Foot-strike timing RMSE of 5 ms per event (treadmill running), two events combined.",
    ),
    **_floors(
        ["ffc_to_br_ms", "tempo_braking_to_br_ms"], _FFC_BR_FLOOR_MS, "ms", "duration_ms",
        f"{SRC_FOOTNET_2021}; {SRC_DOBOS_2025}", "extrapolated",
        "Foot-strike timing RMSE (5 ms) combined with one-camera release timing RMSE (21.75 ms, ball visible).",
    ),
    **_floors(
        ["tempo_uah_to_br_whip_ms", "seq_pelvis_to_thorax_lag_ms", "seq_thorax_to_arm_lag_ms", "seq_arm_to_wrist_lag_ms"],
        _ARM_EVENT_PAIR_FLOOR_MS, "ms", "duration_ms", SRC_DOBOS_2025, "extrapolated",
        "One-camera event timing RMSE (21.75 ms) for each of two arm or trunk events; no published accuracy for "
        "these intervals.",
    ),
}


def accuracy_floor(metric_key: str) -> Optional[AccuracyFloor]:
    """Literature accuracy floor for `metric_key`, or None when no published evidence applies."""
    return ACCURACY_FLOORS.get(metric_key)


def apply_accuracy_floor(key: str, sigma_analytic: float) -> Tuple[float, str]:
    """Combine a clip-specific (analytical) 1-sigma with the metric's literature floor in quadrature.

    Returns `(sigma_total, interval_basis)`.
    """
    s = max(float(sigma_analytic), 0.0)
    fl = ACCURACY_FLOORS.get(key)
    if fl is None:
        return s, "Analytical propagation (pose, event timing, calibration); no published accuracy is available for this metric."
    return math.hypot(s, fl.sigma), f"Analytical propagation (pose, event timing, calibration) plus literature accuracy floor {fl.describe()}"


def clip_sigma_from_total(key: str, sigma_total: float) -> float:
    """Recover the clip-specific sigma from a floored sigma_total."""
    fl = ACCURACY_FLOORS.get(key)
    f = fl.sigma if fl is not None else 0.0
    return math.sqrt(max(float(sigma_total) ** 2 - f * f, 0.0))


def uncertainty_fields(key: str, sigma_clip: float) -> Dict[str, Union[float, str, None]]:
    """MetricEstimate fields for a clip-specific sigma: sigma_total, sigma_floor, sigma_random, interval_basis.

    Use this wherever a literature floor is applied, so same-setup comparisons (`change_interval`) can drop
    the shared floor while absolute statements keep it.
    """
    total, basis = apply_accuracy_floor(key, sigma_clip)
    fl = ACCURACY_FLOORS.get(key)
    return {
        "sigma_total": round(total, 2),
        "sigma_floor": round(fl.sigma, 2) if fl is not None else None,
        "sigma_random": round(max(float(sigma_clip), 0.0), 2),
        "interval_basis": basis,
    }


ChangeVerdict = Literal["changed_up", "changed_down", "no_change", "insufficient"]


def _sigma_for_change(me: MetricEstimate, same_setup: bool) -> Optional[float]:
    if me.sigma_total is not None:
        total = float(me.sigma_total)
    elif me.ci_low is not None and me.ci_high is not None:
        total = (float(me.ci_high) - float(me.ci_low)) / (2.0 * 1.96)
    else:
        return None
    if not same_setup:
        return total
    if me.sigma_random is not None:
        return float(me.sigma_random)
    if me.sigma_floor is not None:
        return math.sqrt(max(total * total - float(me.sigma_floor) ** 2, 0.0))
    return clip_sigma_from_total(me.key, total)


def change_interval(a: MetricEstimate, b: MetricEstimate, same_setup: bool) -> Dict[str, Union[float, str, bool, None]]:
    """Change of ball `a` (this or newer ball) against `b` (reference or older ball): delta = a - b (spec section 9).

    Rule: with sa, sb the 1-sigma of each ball, the change is real when |delta| > 1.96 * sqrt(sa^2 + sb^2);
    the interval is delta +- 1.96 * sqrt(sa^2 + sb^2).
    - same_setup=True (the caller's definition: same session and same view class): the literature accuracy
      floor is a systematic error shared by both balls and cancels in the difference (GUM, fully correlated
      inputs), so sa and sb are the clip-specific parts `sigma_random`.
    - same_setup=False: the floors do not cancel, so sa and sb are `sigma_total` (or half the 95% interval
      width / 1.96 when sigma_total is missing).
    Payloads without sigma_random recover it from sigma_total and the floor. Returns verdict "insufficient"
    (and no numbers) when either ball is suppressed or lacks a value or a sigma.
    Returns {delta, ci_low, ci_high, verdict, same_setup}.
    """
    out: Dict[str, Union[float, str, bool, None]] = {
        "delta": None, "ci_low": None, "ci_high": None, "verdict": "insufficient", "same_setup": bool(same_setup),
    }
    if a.suppressed or b.suppressed or a.value is None or b.value is None:
        return out
    sa, sb = _sigma_for_change(a, same_setup), _sigma_for_change(b, same_setup)
    if sa is None or sb is None:
        return out
    delta = float(a.value) - float(b.value)
    half = 1.96 * math.hypot(sa, sb)
    verdict: ChangeVerdict = "no_change"
    if abs(delta) > half:
        verdict = "changed_up" if delta > 0 else "changed_down"
    out.update({"delta": round(delta, 3), "ci_low": round(delta - half, 3), "ci_high": round(delta + half, 3), "verdict": verdict})
    return out


# Decision limits on sigma_total per family: (highest sigma that may be graded high, highest for moderate).
# These are product decisions, not fitted values. "High" requires a 95% half-width (1.96 sigma) no wider than
# about one between-bowler SD of elite cohorts for the family (Felton et al. 2018, Worthington et al. 2013:
# joint and segment angle SDs 6 to 20 deg, run-up speed 0.58 m/s, stride 7.2% stature, phase durations 11 to
# 31 ms) and not tighter than the family's best published accuracy (knee 7.9 deg, stride 5.75%, run-up 0.3 m/s).
FAMILY_GRADE_LIMITS: Dict[str, Tuple[float, float]] = {
    "angle": (10.0, 20.0),
    "angular_velocity": (300.0, 600.0),
    "speed": (0.35, 0.70),
    "speed_kmh": (3.0, 8.0),
    "stature_pct": (6.0, 10.0),
    "length_m": (0.08, 0.15),
    "length_cm": (8.0, 15.0),
    "duration_ms": (10.0, 25.0),
}
_UNIT_FAMILY: Dict[str, str] = {
    "deg": "angle",
    "deg/s": "angular_velocity",
    "m/s": "speed",
    "km/h": "speed_kmh",
    "kph": "speed_kmh",
    "% stature": "stature_pct",
    "m": "length_m",
    "cm": "length_cm",
    "ms": "duration_ms",
}
_GRADE_RANK: Dict[ObservabilityGrade, int] = {
    ObservabilityGrade.HIGH: 3,
    ObservabilityGrade.MODERATE: 2,
    ObservabilityGrade.LOW: 1,
    ObservabilityGrade.UNMEASURABLE: 0,
    ObservabilityGrade.REFUSED: -1,
}


def _cap(grade: ObservabilityGrade, ceiling: ObservabilityGrade) -> ObservabilityGrade:
    return grade if _GRADE_RANK[grade] <= _GRADE_RANK[ceiling] else ceiling


def grade_for_sigma(
    key: str,
    sigma_total: float,
    view_grade: ObservabilityGrade,
    blur_grade: str = "crisp",
    unit: Optional[str] = None,
) -> ObservabilityGrade:
    """Cap a geometric view grade by sigma (family limits), by evidence and by blur (N24).

    - sigma above the family's moderate limit gives LOW; above the high limit caps at MODERATE;
    - a metric with no published accuracy evidence cannot be HIGH;
    - severe motion blur caps at LOW and moderate blur at MODERATE (the pose model's uncertainty is
      predicted from the blurred image, so blur does not scale sigma; it limits the grade instead).
    """
    if view_grade in (ObservabilityGrade.UNMEASURABLE, ObservabilityGrade.REFUSED):
        return view_grade
    fl = ACCURACY_FLOORS.get(key)
    family = fl.family if fl is not None else _UNIT_FAMILY.get(unit or "")
    grade = view_grade
    if fl is None:
        grade = _cap(grade, ObservabilityGrade.MODERATE)
    if family is not None:
        hi_lim, mod_lim = FAMILY_GRADE_LIMITS[family]
        if sigma_total > mod_lim:
            grade = _cap(grade, ObservabilityGrade.LOW)
        elif sigma_total > hi_lim:
            grade = _cap(grade, ObservabilityGrade.MODERATE)
    if blur_grade == "severe_blur":
        grade = _cap(grade, ObservabilityGrade.LOW)
    elif blur_grade == "moderate_blur":
        grade = _cap(grade, ObservabilityGrade.MODERATE)
    return grade


def reference_band_width(reference: ReferenceBand) -> Optional[float]:
    if reference.lo is not None and reference.hi is not None:
        return float(reference.hi) - float(reference.lo)
    if reference.sd is not None:
        return 2.0 * float(reference.sd)
    return None


def cap_grade_for_reference(estimate: MetricEstimate, reference: Optional[ReferenceBand]) -> MetricEstimate:
    """An interval wider than its reference band cannot be graded HIGH (spec 11.1 item 1)."""
    if reference is None or estimate.suppressed or estimate.observability != ObservabilityGrade.HIGH:
        return estimate
    width = reference_band_width(reference)
    if width is None or estimate.ci_low is None or estimate.ci_high is None:
        return estimate
    if (estimate.ci_high - estimate.ci_low) > width:
        return estimate.model_copy(update={"observability": ObservabilityGrade.MODERATE})
    return estimate


# ---------------------------------------------------------------------------------------------------------
# 2. K consistency gate (N1; spec 11.1 item 2)
# ---------------------------------------------------------------------------------------------------------

K_MISMATCH_REASON = (
    "Calibration focal length differs from the pose model's by more than 10%; re-run pose analysis with the "
    "calibrated camera"
)
NLF_DEFAULT_FOV_DEG = 55.0  # stage2_nlf_3d default_fov_degrees, applied to the larger image side

# Metrics that need metric scale or ground-plane geometry, which a wrong focal length distorts.
K_SCALE_DEPENDENT_METRICS = frozenset(
    {
        "runup_speed_mps", "stride_length_pct_stature", "release_height_m", "follow_through_drift_deg",
        "com_ffc_speed_mps", "com_br_speed_mps", "com_braking_delta_vx_mps", "com_braking_efficiency_pct",
        "com_vertical_sink_pct_stature", "front_heel_crease_margin_cm", "foot_plant_corridor_offset_cm",
        "release_extension_past_crease_m", "release_lateral_from_stump_m", "release_lateral_from_ankle_m",
        "release_height_pct_stature", "release_hand_height_m", "release_hand_height_pct_height", "release_side_m",
        "release_extension_m", "head_lateral_offset_from_ankle_br_cm", "ball_release_speed_kph",
    }
)


def _focal_pair(K: Union[np.ndarray, Sequence[Sequence[float]]]) -> Tuple[float, float]:
    k = np.asarray(K, dtype=np.float64).reshape(3, 3)
    return float(k[0, 0]), float(k[1, 1])


def k_consistent_with_pose(
    calibration: PitchCalibration,
    pose_K: Union[np.ndarray, Sequence[Sequence[float]], float, None],
    tol: float = 0.10,
) -> bool:
    """True when the calibrated focal length agrees with the focal length the pose model used, within `tol`.

    `pose_K` is the 3x3 intrinsic matrix (or the focal length in pixels) given to the pose model. None means
    the pose model ran with its default 55-degree field of view on the larger image side, which is rebuilt
    from the calibration's principal point (cx, cy are half the image size).
    """
    f_cal_x, f_cal_y = _focal_pair(calibration.camera_matrix_K)
    if pose_K is None:
        k = np.asarray(calibration.camera_matrix_K, dtype=np.float64).reshape(3, 3)
        half_larger = max(float(k[0, 2]), float(k[1, 2]))
        f_pose = half_larger / math.tan(math.radians(NLF_DEFAULT_FOV_DEG) / 2.0)
        f_pose_x = f_pose_y = f_pose
    elif isinstance(pose_K, (int, float)):
        f_pose_x = f_pose_y = float(pose_K)
    else:
        f_pose_x, f_pose_y = _focal_pair(pose_K)
    if min(f_pose_x, f_pose_y) <= 0.0:
        return False
    rel = max(abs(f_cal_x - f_pose_x) / f_pose_x, abs(f_cal_y - f_pose_y) / f_pose_y)
    return bool(rel <= tol)


def _suppressed_copy(me: MetricEstimate, reason: str) -> MetricEstimate:
    return me.model_copy(
        update={
            "value": None,
            "ci_low": None,
            "ci_high": None,
            "observability": ObservabilityGrade.UNMEASURABLE,
            "suppressed": True,
            "suppression_reason": reason,
        }
    )


def gate_metrics_on_k_consistency(metrics: Mapping[str, MetricEstimate], consistent: bool) -> Dict[str, MetricEstimate]:
    """Suppress every metric that needs metric scale when the calibration and pose focal lengths disagree."""
    out = dict(metrics)
    if consistent:
        return out
    for key, me in metrics.items():
        if key in K_SCALE_DEPENDENT_METRICS and not me.suppressed:
            out[key] = _suppressed_copy(me, K_MISMATCH_REASON)
    return out


# ---------------------------------------------------------------------------------------------------------
# 3. Metric registry
# ---------------------------------------------------------------------------------------------------------

PLANE_HUMAN_NAMES: Dict[str, str] = {
    "sagittal": "sagittal (side-on)",
    "coronal": "coronal (front/rear)",
    "transverse": "transverse (top-down rotational)",
    "velocity_high": "high-velocity arm circumduction",
    "metric_scale": "metric world-displacement",
}

# The physically possible range of each metric's definition; intervals are clamped to it (guardrail "CIs
# physically clamped") and a value outside it is suppressed. Angles from atan2(a, hypot(b, c)) or
# atan2(a, max(b, eps)) with b >= 0 lie in [-90, 90]; a change between two such angles or two joint angles lies
# in [-180, 180]. Transverse alignments and hip-shoulder separation are unwrapped circular angles with no
# physical end, so they carry no clamp.
PHYSICAL_CI_BOUNDS: Dict[str, Tuple[Optional[float], Optional[float]]] = {
    "front_knee_ffc_deg": (0.0, 180.0),
    "front_knee_br_deg": (0.0, 180.0),
    "front_knee_change_deg": (-180.0, 180.0),
    "trunk_flexion_ffc_deg": (-90.0, 90.0),
    "trunk_flexion_br_deg": (-90.0, 90.0),
    "trunk_flexion_delta_deg": (-180.0, 180.0),
    "rear_hip_bfc_deg": (0.0, 180.0),
    "thorax_lat_flex_ffc_deg": (-90.0, 90.0),
    "thorax_lat_flex_br_deg": (-90.0, 90.0),
    "pelvic_drop_ffc_deg": (-90.0, 90.0),
    "non_bowling_arm_elev_ffc_deg": (-90.0, 90.0),
    "follow_through_drift_deg": (-90.0, 90.0),
    "shoulder_counter_rotation_deg": (0.0, 180.0),
    "peak_arm_angular_vel_dps": (0.0, 4500.0),
    "delayed_arm_ffc_deg": (0.0, 260.0),
    "runup_speed_mps": (0.0, 12.0),
    "stride_length_pct_stature": (20.0, 140.0),
    "release_height_m": (0.8, 3.0),
}
# Unwrapped circular angles: no physical end, so no clamp (see above).
CIRCULAR_ANGLE_METRICS = frozenset(
    {"pelvis_alignment_bfc_deg", "shoulder_alignment_bfc_deg", "hip_shoulder_sep_bfc_deg", "max_hip_shoulder_sep_deg"}
)

# Metrics gated by unreliable/edited timebase (EXP-007 B2)
TIMEBASE_DEPENDENT_METRICS = {
    "runup_speed_mps",
    "peak_arm_angular_vel_dps",
    "delayed_arm_ffc_deg",
}

# Metrics requiring world-grounded translation (EXP-007 B5)
TRANSLATION_DEPENDENT_METRICS = {
    "runup_speed_mps",
    "stride_length_pct_stature",
    "follow_through_drift_deg",
}

# Which event(s) anchor each metric for confidence & timing propagation (EXP-007 B7)
METRIC_EVENT_ANCHORS: Dict[str, Tuple[str, ...]] = {
    "runup_speed_mps": ("bfc",),
    "stride_length_pct_stature": ("bfc", "ffc"),
    "front_knee_ffc_deg": ("ffc",),
    "front_knee_br_deg": ("br",),
    "front_knee_change_deg": ("ffc", "br"),
    "trunk_flexion_ffc_deg": ("ffc",),
    "trunk_flexion_br_deg": ("br",),
    "trunk_flexion_delta_deg": ("ffc", "br"),
    "thorax_lat_flex_ffc_deg": ("ffc",),
    "thorax_lat_flex_br_deg": ("br",),
    "pelvis_alignment_bfc_deg": ("bfc",),
    "shoulder_alignment_bfc_deg": ("bfc",),
    "shoulder_counter_rotation_deg": ("bfc", "ffc"),
    "hip_shoulder_sep_bfc_deg": ("bfc",),
    "max_hip_shoulder_sep_deg": ("bfc", "ffc"),
    "delayed_arm_ffc_deg": ("ffc", "br"),
    "rear_hip_bfc_deg": ("bfc",),
    "pelvic_drop_ffc_deg": ("ffc",),
    "non_bowling_arm_elev_ffc_deg": ("ffc",),
    "peak_arm_angular_vel_dps": ("ffc", "br"),
    "release_height_m": ("ffc", "br"),
    "follow_through_drift_deg": ("br",),
}

# Metric registry: (label, unit, plane_type, suppress_sigma_thresh, definition_note, ref_text, source).
# suppress_sigma_thresh is a reliability limit on the clip-specific sigma (before the literature floor).
METRIC_SPECS: Dict[str, Tuple[str, str, str, float, str, str, str]] = {
    "runup_speed_mps": (
        "Run-Up Approach Speed",
        "m/s",
        "metric_scale",
        1.25,
        "Mean horizontal pelvis velocity (+X) over [BFC - 220 ms, BFC] in calibrated Pitch World.",
        "Elite male fast bowlers (n=20): 5.83 +- 0.50 m/s (strongest pace predictor: +0.89 m/s ball speed per SD).",
        "Worthington, King, & Ranson (2013), J. Applied Biomechanics; Felton et al. (2019)",
    ),
    "stride_length_pct_stature": (
        "Delivery Stride Length",
        "% stature",
        "metric_scale",
        13.5,
        "Horizontal pitch-axis displacement X_front_ankle(FFC) - X_rear_ankle(BFC) divided by estimated stature.",
        "Published adult fast-bowling stride length: ~75-88% of stature (1.35-1.65 m).",
        "Portus et al. (2004); Worthington et al. (2013)",
    ),
    "front_knee_ffc_deg": (
        "Front Knee Angle at FFC",
        "deg",
        "sagittal",
        11.5,
        "3D internal hip-knee-ankle angle at FFC (180 deg = fully straight; Rician out-of-plane debiased).",
        "Typical adult fast-bowling FFC angle: ~150-170 deg (180 deg = straight).",
        "Portus et al. (2004), Sports Biomechanics",
    ),
    "front_knee_br_deg": (
        "Front Knee Angle at Ball Release",
        "deg",
        "sagittal",
        11.5,
        "3D internal hip-knee-ankle angle at BR (180 deg = fully straight; Rician out-of-plane debiased).",
        "Elite male fast bowlers (n=20): straighter front knee at BR strongly predicts speed (+0.79 m/s per SD).",
        "Worthington, King, & Ranson (2013), J. Applied Biomechanics",
    ),
    "front_knee_change_deg": (
        "Front Knee Bracing Change (FFC->BR)",
        "deg",
        "sagittal",
        13.0,
        "front_knee_br_deg - front_knee_ffc_deg (+ = extending/bracing; <= -10 deg = flexing/collapsing).",
        "Extender/braced patterns generally conserve braking impulse better than collapsing flexors.",
        "Portus et al. (2004), Sports Biomechanics",
    ),
    "trunk_flexion_ffc_deg": (
        "Global Trunk Forward Inclination at FFC",
        "deg",
        "sagittal",
        11.0,
        "Global-vertical sagittal inclination atan2(sx, sy) of pelvis->neck vector (proxy; differs from Worthington inter-segment trunk angle).",
        "Global trunk inclination proxy (not directly interchangeable with Worthington upper-vs-lower trunk angle).",
        "Global Pitch-Frame Proxy (cf. Worthington et al., 2013)",
    ),
    "trunk_flexion_br_deg": (
        "Global Trunk Forward Inclination at BR",
        "deg",
        "sagittal",
        12.0,
        "Global-vertical sagittal inclination atan2(sx, sy) of pelvis->neck vector at BR.",
        "Global trunk inclination proxy at release (not directly interchangeable with inter-segment trunk flexion).",
        "Global Pitch-Frame Proxy (cf. Worthington et al., 2013)",
    ),
    "trunk_flexion_delta_deg": (
        "Global Trunk Forward Flexion Change (FFC->BR)",
        "deg",
        "sagittal",
        13.0,
        "Change in global sagittal trunk inclination from FFC to BR (proxy for Worthington upper-trunk flexion).",
        "Greater forward trunk flexion FFC->BR associates with faster ball speeds (+0.58 m/s per SD in Worthington 2013).",
        "Global Pitch-Frame Proxy (cf. Worthington et al., 2013)",
    ),
    "thorax_lat_flex_ffc_deg": (
        "Trunk side bend relative to the pelvis at FFC",
        "deg",
        "coronal",
        11.5,
        "Angle between the pelvis-to-neck line and the plane perpendicular to the hip line (asin of the trunk "
        "component along the hip axis), positive toward the non-bowling side. Body-referenced, so it does not "
        "depend on the pitch heading.",
        "Whole-trunk side bend at FFC relative to the pelvis (distinct from Alway 2021 thoracolumbar joint angle).",
        "Body-referenced trunk side bend (cf. Feros et al. 2024 thoraco-pelvic lateral flexion)",
    ),
    "thorax_lat_flex_br_deg": (
        "Trunk side bend relative to the pelvis at BR",
        "deg",
        "coronal",
        12.0,
        "Angle between the pelvis-to-neck line and the plane perpendicular to the hip line (asin of the trunk "
        "component along the hip axis), positive toward the non-bowling side. Body-referenced, so it does not "
        "depend on the pitch heading. Note: Bayne (2016) studied 25 adolescents (14-19 y: 50+-6 vs 40+-8 deg); "
        "Alway (2021) elite adults found injured bowlers were LESS side-flexed at BR (thoracolumbar 17 vs 20 deg).",
        "Context-dependent: adolescent cohort (Bayne 2016, n=25) vs elite adult study (Alway 2021, n=50) disagree in direction; interpret alongside workload.",
        "Bayne et al. (2016) [adolescent cohort]; Alway et al. (2021) [elite adults]",
    ),
    "pelvis_alignment_bfc_deg": (
        "Pelvis Alignment at BFC",
        "deg",
        "transverse",
        15.0,
        "Unwrapped horizontal pelvis line angle relative to +X pitch axis (180=side-on, 270=front-on).",
        "AIS convention (Portus et al. 2001): <210 deg side-on, 210-240 deg semi-open, >240 deg front-on.",
        "Portus et al. (2001/2004), ISBS / Sports Biomechanics",
    ),
    "shoulder_alignment_bfc_deg": (
        "Shoulder Alignment at BFC",
        "deg",
        "transverse",
        15.0,
        "Unwrapped horizontal shoulder line angle relative to +X pitch axis (anchored to pelvis branch at BFC).",
        "AIS convention (Portus et al. 2001): <210 deg side-on, 210-240 deg semi-open, >240 deg front-on.",
        "Portus et al. (2001/2004), ISBS / Sports Biomechanics",
    ),
    "shoulder_counter_rotation_deg": (
        "Shoulder Counter-Rotation (SCR, BFC->FFC)",
        "deg",
        "transverse",
        14.5,
        "Maximum backward shoulder recoil (shoulder_bfc - min(shoulder[BFC..FFC])).",
        "AIS mixed-action threshold >=30 deg (Portus 2001/2004 retrospective); note Alway (2021) prospective adult study found no SCR-LBSI link.",
        "Portus et al. (2001/2004) [retrospective]; Alway et al. (2021) [no prospective link]",
    ),
    "hip_shoulder_sep_bfc_deg": (
        "Hip-Shoulder Separation at BFC",
        "deg",
        "transverse",
        15.0,
        "pelvis_alignment_bfc_deg - shoulder_alignment_bfc_deg (branch-locked at BFC).",
        "AIS mixed-action criterion includes |separation at BFC| >= 30 deg.",
        "Portus et al. (2001/2004)",
    ),
    "max_hip_shoulder_sep_deg": (
        "Peak Dynamic Hip-Shoulder Separation",
        "deg",
        "transverse",
        15.5,
        "Peak pelvis-minus-shoulder separation across [BFC, BR] (10 Hz filtered).",
        "Descriptive transverse torso twist measure across the delivery stride.",
        "Portus et al. (2004); Worthington et al. (2013)",
    ),
    "delayed_arm_ffc_deg": (
        "Bowling Arm Behind Global Vertical at FFC",
        "deg",
        "velocity_high",
        16.0,
        "Angle of bowling upper arm behind global vertical (+Y) at FFC (global proxy for Worthington shoulder-to-trunk angle 331+-22 deg).",
        "Larger arm delay at FFC strongly predicts faster pace (+0.62 m/s per SD in Worthington 2013).",
        "Global Pitch-Frame Proxy (cf. Worthington et al., 2013)",
    ),
    "rear_hip_bfc_deg": (
        "Rear Hip Angle Proxy at BFC (Trunk-to-Thigh)",
        "deg",
        "sagittal",
        13.0,
        "3D angle between upward trunk (neck-pelv) and rear thigh (rkne-rhip) at BFC (proxy; Alway 2021 measured 3D pelvis-to-thigh segment angle: 146+-10 deg LBSI vs 156+-9 deg uninjured).",
        "Proxy for Alway (2021) rear-hip predictor (more flexed rear hip at BFC associated with LBSI in 50-bowler study).",
        "Trunk-Thigh Proxy (cf. Alway et al., 2021, MSSE)",
    ),
    "pelvic_drop_ffc_deg": (
        "Frontal Pelvic Tilt at FFC",
        "deg",
        "coronal",
        12.0,
        "Coronal angle of hip line (rear_hip_y - front_hip_y) at FFC.",
        "Frontal-plane pelvic control indicator during front-foot braking.",
        "Fast-bowling frontal-plane kinematics",
    ),
    "non_bowling_arm_elev_ffc_deg": (
        "Non-Bowling (Front) Arm Elevation at FFC",
        "deg",
        "sagittal",
        16.5,
        "Elevation of non-bowling upper arm above horizontal at FFC.",
        "Descriptive front-arm position entering front-foot contact.",
        "Fast-bowling coaching kinematics",
    ),
    "peak_arm_angular_vel_dps": (
        "Peak Bowling Arm Angular Velocity",
        "deg/s",
        "velocity_high",
        450.0,
        "Peak 3D swing rate |u x du/dt| of the bowling upper arm (u = unit shoulder-to-elbow line, quadratic "
        "Savitzky-Golay derivative over ~50 ms) during [FFC, BR].",
        "High-speed kinematic descriptor; requires >=100 fps and verified timebase.",
        "Savitzky-Golay 3D angular velocity",
    ),
    "release_height_m": (
        "Bowling-hand height at release (wrist)",
        "m",
        "metric_scale",
        0.18,
        "Bowling wrist height at release above the front-foot ground level (ground-plane cast of the heel on calibrated clips).",
        "No published norm for wrist height; ball-release heights are not comparable.",
        "Wrist height above local ground (no matched reference)",
    ),
    "follow_through_drift_deg": (
        "Follow-Through Lateral Drift Angle",
        "deg",
        "metric_scale",
        13.0,
        "Lateral-to-forward pelvis travel angle over [BR, BR+250 ms] (requires static calibrated world translation).",
        "Requires calibrated static-camera world translation; suppressed under panning or uncalibrated FOV.",
        "World-frame post-release pelvis trajectory",
    ),
}

# Presentation fields for the canonical metrics (spec 10.1): phase, plain label, the event whose frame the
# value refers to, and the joint roles to highlight. Roles are resolved to SMPL joint codes per bowling arm.
METRIC_PRESENTATION: Dict[str, Tuple[MetricPhase, str, str, Tuple[str, ...]]] = {
    "runup_speed_mps": ("runup", "Run-up speed just before back-foot landing", "bfc", ("pelv",)),
    "stride_length_pct_stature": ("ffc", "Delivery stride length as a share of height", "ffc", ("rear_ank", "front_ank")),
    "front_knee_ffc_deg": ("ffc", "Front knee at front-foot landing", "ffc", ("front_hip", "front_kne", "front_ank")),
    "front_knee_br_deg": ("release", "Front knee at release", "br", ("front_hip", "front_kne", "front_ank")),
    "front_knee_change_deg": ("release", "Front knee change from landing to release", "br", ("front_hip", "front_kne", "front_ank")),
    "trunk_flexion_ffc_deg": ("ffc", "Trunk forward lean at front-foot landing", "ffc", ("pelv", "neck")),
    "trunk_flexion_br_deg": ("release", "Trunk forward lean at release", "br", ("pelv", "neck")),
    "trunk_flexion_delta_deg": ("release", "Trunk forward lean gained from landing to release", "br", ("pelv", "neck")),
    "thorax_lat_flex_ffc_deg": ("ffc", "Trunk side bend from the hips at front-foot landing", "ffc", ("pelv", "neck", "lhip", "rhip")),
    "thorax_lat_flex_br_deg": ("release", "Trunk side bend from the hips at release", "br", ("pelv", "neck", "lhip", "rhip")),
    "pelvis_alignment_bfc_deg": ("bfc", "Hip line direction at back-foot landing", "bfc", ("lhip", "rhip")),
    "shoulder_alignment_bfc_deg": ("bfc", "Shoulder line direction at back-foot landing", "bfc", ("lsho", "rsho")),
    "shoulder_counter_rotation_deg": ("bfc", "Shoulders turning away between back-foot and front-foot landing", "scr_min", ("lsho", "rsho")),
    "hip_shoulder_sep_bfc_deg": ("bfc", "Hip-to-shoulder twist at back-foot landing", "bfc", ("lhip", "rhip", "lsho", "rsho")),
    "max_hip_shoulder_sep_deg": ("ffc", "Largest hip-to-shoulder twist in the delivery stride", "sep_max", ("lhip", "rhip", "lsho", "rsho")),
    "delayed_arm_ffc_deg": ("ffc", "Bowling arm position at front-foot landing", "ffc", ("bowl_sho", "bowl_elb")),
    "rear_hip_bfc_deg": ("bfc", "Back hip bend at back-foot landing", "bfc", ("neck", "pelv", "rear_hip", "rear_kne")),
    "pelvic_drop_ffc_deg": ("ffc", "Hip level at front-foot landing", "ffc", ("front_hip", "rear_hip")),
    "non_bowling_arm_elev_ffc_deg": ("ffc", "Front arm height at front-foot landing", "ffc", ("nb_sho", "nb_elb")),
    "peak_arm_angular_vel_dps": ("release", "Fastest bowling-arm swing before release", "arm_peak", ("bowl_sho", "bowl_elb")),
    "release_height_m": ("release", "Bowling-hand height at release (wrist)", "br", ("bowl_wri", "front_ank")),
    "follow_through_drift_deg": ("follow_through", "Sideways drift after release", "br", ("pelv",)),
}


def _role_joint_codes(roles: Sequence[str], is_right: bool) -> List[str]:
    front, rear = ("l", "r") if is_right else ("r", "l")
    bowl, nb = ("r", "l") if is_right else ("l", "r")
    mapping = {
        "front_hip": front + "hip", "front_kne": front + "kne", "front_ank": front + "ank",
        "rear_hip": rear + "hip", "rear_kne": rear + "kne", "rear_ank": rear + "ank",
        "bowl_sho": bowl + "sho", "bowl_elb": bowl + "elb", "bowl_wri": bowl + "wri",
        "nb_sho": nb + "sho", "nb_elb": nb + "elb",
    }
    return [mapping.get(r, r) for r in roles]


def _view_grade_from_geometry(
    plane_type: str,
    az_deg: float,
    el_deg: float,
    is_dual_fused: bool,
    is_metric_cal: bool,
    dual_baseline_sin: float = 1.0,
) -> ObservabilityGrade:
    """Qualitative geometric view observability (separate from sigma; sigma caps it in `grade_for_sigma`)."""
    if is_dual_fused:
        if dual_baseline_sin >= 0.50:
            return ObservabilityGrade.HIGH
        if dual_baseline_sin >= 0.25:
            return ObservabilityGrade.MODERATE
        return ObservabilityGrade.LOW

    az = abs(az_deg) % 360.0
    if az > 180.0:
        az = 360.0 - az
    sin_side = abs(math.sin(math.radians(az)))
    cos_rear = abs(math.cos(math.radians(az)))

    if plane_type == "sagittal":
        if sin_side >= 0.78 and abs(el_deg) <= 20.0:
            return ObservabilityGrade.HIGH
        if sin_side >= 0.45:
            return ObservabilityGrade.MODERATE
        if sin_side >= 0.28:
            return ObservabilityGrade.LOW
        return ObservabilityGrade.UNMEASURABLE

    if plane_type == "coronal":
        if cos_rear >= 0.78 and abs(el_deg) <= 25.0:
            return ObservabilityGrade.HIGH
        if cos_rear >= 0.45:
            return ObservabilityGrade.MODERATE
        if cos_rear >= 0.28:
            return ObservabilityGrade.LOW
        return ObservabilityGrade.UNMEASURABLE

    if plane_type == "transverse":
        if 0.42 <= sin_side <= 0.88 or cos_rear >= 0.72:
            return ObservabilityGrade.MODERATE
        return ObservabilityGrade.LOW

    if plane_type == "velocity_high":
        if sin_side >= 0.72:
            return ObservabilityGrade.HIGH
        if sin_side >= 0.40:
            return ObservabilityGrade.MODERATE
        return ObservabilityGrade.UNMEASURABLE

    if plane_type == "metric_scale":
        if is_metric_cal and sin_side >= 0.65:
            return ObservabilityGrade.HIGH
        if is_metric_cal:
            return ObservabilityGrade.MODERATE
        return ObservabilityGrade.LOW

    return ObservabilityGrade.LOW


# ---------------------------------------------------------------------------------------------------------
# 4. Pose sigma: exact first-order propagation through the Stage 3 definitions
# ---------------------------------------------------------------------------------------------------------

# A joint covariance split into an isotropic part and a directional (depth) excess: C = C_iso + C_dir.
CovParts = Tuple[np.ndarray, np.ndarray]
CovProvider = Callable[[int, float], CovParts]


def split_covariance(C: np.ndarray) -> CovParts:
    """Split a 3x3 covariance into lambda_min * I (isotropic, epistemic) and the PSD directional excess."""
    sym = 0.5 * (C + C.T)
    lam_min = max(float(np.linalg.eigvalsh(sym)[0]), 0.0)
    iso = np.eye(3) * lam_min
    return iso, sym - iso


def monocular_cov_provider(kin: KinematicsResult, R_w2c: np.ndarray, is_dual_orthogonal: bool) -> CovProvider:
    """Covariance from the pose model's per-joint uncertainty (Stage 3 `joint_world_cov`)."""
    j = kin.joints_world_smoothed
    n = j.shape[0] if j is not None else 1
    unc_arr = kin.joint_uncertainties_array if kin.joint_uncertainties_array is not None else np.full((n, 24), 0.035)

    def _parts(ji: int, f_fl: float) -> CovParts:
        u_val = float(_interp_frame(unc_arr[:, ji], f_fl))
        return split_covariance(joint_world_cov(R_w2c, u_val, is_dual_orthogonal))

    return _parts


def tensor_cov_provider(cov_world: np.ndarray) -> CovProvider:
    """Covariance from a per-frame (T, 24, 3, 3) tensor (dual-view fusion)."""
    n = cov_world.shape[0]

    def _parts(ji: int, f_fl: float) -> CovParts:
        idx = int(np.clip(round(f_fl), 0, n - 1))
        return split_covariance(cov_world[idx, ji])

    return _parts


def _fd_grad(func: Callable[[np.ndarray], float], pts: np.ndarray, eps: float = 1e-4) -> np.ndarray:
    """Central finite-difference gradient of scalar `func(pts)` wrt flat coordinates `(K, 3)`."""
    grad = np.zeros_like(pts, dtype=np.float64)
    for idx in range(pts.shape[0]):
        for axis in range(3):
            p_plus = pts.copy()
            p_minus = pts.copy()
            p_plus[idx, axis] += eps
            p_minus[idx, axis] -= eps
            grad[idx, axis] = (func(p_plus) - func(p_minus)) / (2.0 * eps)
    return grad


@dataclass(frozen=True)
class PoseSigma:
    """1-sigma pose term and its exact split (total^2 = epistemic^2 + projective^2)."""

    total: float
    epistemic: float
    projective: float

    @staticmethod
    def from_vars(v_iso: float, v_dir: float) -> "PoseSigma":
        vi, vd = max(v_iso, 0.0), max(v_dir, 0.0)
        return PoseSigma(math.sqrt(vi + vd), math.sqrt(vi), math.sqrt(vd))

    def scaled(self, k: float) -> "PoseSigma":
        return PoseSigma(self.total * k, self.epistemic * k, self.projective * k)


def pose_sigma(key: str, kin: KinematicsResult, cov: CovProvider) -> Optional[PoseSigma]:
    """First-order pose sigma of a canonical metric; None when trajectory context is missing."""
    j = kin.joints_world_smoothed
    ev = kin.events
    if j is None or ev is None:
        return None

    n = j.shape[0]
    fps = max(kin.fps, 1.0)
    is_right = kin.bowling_arm == BowlingArm.RIGHT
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
    pelv_i, neck_i = JOINT_IDX["pelv"], JOINT_IDX["neck"]
    lhip_i, rhip_i = JOINT_IDX["lhip"], JOINT_IDX["rhip"]
    lsho_i, rsho_i = JOINT_IDX["lsho"], JOINT_IDX["rsho"]

    bfc_f, ffc_f, br_f = ev.bfc.frame_float, ev.ffc.frame_float, ev.br.frame_float
    i_bfc = int(np.clip(round(bfc_f), 0, n - 1))
    i_ffc = int(np.clip(round(ffc_f), i_bfc, n - 1))
    i_br = int(np.clip(round(br_f), i_ffc, n - 1))
    ft_end = min(n - 1, int(math.ceil(br_f + 0.25 * fps)))

    def _pt(ji: int, f_fl: float) -> np.ndarray:
        return _interp_frame(j[:, ji], f_fl)

    def _vars_at(func: Callable[[np.ndarray], float], j_ids: List[int], f_fl: float) -> Tuple[float, float]:
        pts = np.stack([_pt(ji, f_fl) for ji in j_ids], axis=0)
        g = _fd_grad(func, pts)
        v_iso = v_dir = 0.0
        for k_i, ji in enumerate(j_ids):
            c_iso, c_dir = cov(ji, f_fl)
            v_iso += float(g[k_i] @ c_iso @ g[k_i])
            v_dir += float(g[k_i] @ c_dir @ g[k_i])
        return v_iso, v_dir

    def _single(func: Callable[[np.ndarray], float], j_ids: List[int], f_fl: float) -> PoseSigma:
        return PoseSigma.from_vars(*_vars_at(func, j_ids, f_fl))

    def _diff(func: Callable[[np.ndarray], float], j_ids: List[int], f1: float, f2: float) -> PoseSigma:
        # Errors at the two instants treated as independent (conservative for a difference; no fitted tau).
        a = _vars_at(func, j_ids, f1)
        b = _vars_at(func, j_ids, f2)
        return PoseSigma.from_vars(a[0] + b[0], a[1] + b[1])

    def _axis_var(ji: int, f_fl: float, axis: int) -> Tuple[float, float]:
        c_iso, c_dir = cov(ji, f_fl)
        return float(c_iso[axis, axis]), float(c_dir[axis, axis])

    # Scalar evaluators matching the Stage 3 definitions
    def _fn_knee(p: np.ndarray) -> float:
        return float(_internal_joint_angle_deg(p[0], p[1], p[2]))

    def _fn_rear_hip(p: np.ndarray) -> float:
        return float(_angle_between_vectors_deg(p[0] - p[1], p[3] - p[2]))

    def _fn_trunk_flex(p: np.ndarray) -> float:
        s = p[1] - p[0]
        return float(math.degrees(math.atan2(s[0], max(s[1], 1e-4))))

    def _fn_side_bend(p: np.ndarray) -> float:
        return float(trunk_side_bend_rel_pelvis_deg(p[0], p[1], p[2], p[3], sign_arm))

    def _fn_yaw(p: np.ndarray) -> float:
        lr = p[1] - p[0]
        return float(math.degrees(math.atan2(sign_arm * lr[0], lr[2])))

    def _fn_sep(p: np.ndarray) -> float:
        lr_h = p[1] - p[0]
        lr_s = p[3] - p[2]
        ang = math.degrees(math.atan2(sign_arm * lr_h[0], lr_h[2])) - math.degrees(math.atan2(sign_arm * lr_s[0], lr_s[2]))
        return float(((ang + 180.0) % 360.0) - 180.0)

    def _fn_pelvic_drop(p: np.ndarray) -> float:
        lr = p[0] - p[1]
        return float(math.degrees(math.atan2(p[1, 1] - p[0, 1], max(math.hypot(lr[0], lr[2]), 1e-4))))

    def _fn_arm_phi(p: np.ndarray) -> float:
        v = p[1] - p[0]
        return float(math.degrees(math.atan2(v[0], v[1])))

    def _fn_nb_elev(p: np.ndarray) -> float:
        v = p[1] - p[0]
        return float(math.degrees(math.atan2(v[1], max(math.hypot(v[0], v[2]), 1e-4))))

    knee_ids = [f_hip_i, f_kne_i, f_ank_i]
    trunk_ids = [pelv_i, neck_i]
    side_ids = [pelv_i, neck_i, lhip_i, rhip_i]
    sep_ids = [lhip_i, rhip_i, lsho_i, rsho_i]

    if key == "front_knee_ffc_deg":
        return _single(_fn_knee, knee_ids, ffc_f)
    if key == "front_knee_br_deg":
        return _single(_fn_knee, knee_ids, br_f)
    if key == "front_knee_change_deg":
        return _diff(_fn_knee, knee_ids, ffc_f, br_f)
    if key == "rear_hip_bfc_deg":
        return _single(_fn_rear_hip, [neck_i, pelv_i, r_hip_i, r_kne_i], bfc_f)
    if key == "trunk_flexion_ffc_deg":
        return _single(_fn_trunk_flex, trunk_ids, ffc_f)
    if key == "trunk_flexion_br_deg":
        return _single(_fn_trunk_flex, trunk_ids, br_f)
    if key == "trunk_flexion_delta_deg":
        return _diff(_fn_trunk_flex, trunk_ids, ffc_f, br_f)
    if key == "thorax_lat_flex_ffc_deg":
        return _single(_fn_side_bend, side_ids, ffc_f)
    if key == "thorax_lat_flex_br_deg":
        return _single(_fn_side_bend, side_ids, br_f)
    if key == "pelvis_alignment_bfc_deg":
        return _single(_fn_yaw, [lhip_i, rhip_i], bfc_f)
    if key == "shoulder_alignment_bfc_deg":
        return _single(_fn_yaw, [lsho_i, rsho_i], bfc_f)
    if key == "shoulder_counter_rotation_deg":
        i_min_s = i_bfc + int(np.argmin(kin.series["shoulder_yaw_deg"][i_bfc : i_ffc + 1]))
        if i_min_s == i_bfc:
            i_min_s = i_ffc
        return _diff(_fn_yaw, [lsho_i, rsho_i], bfc_f, float(i_min_s))
    if key == "hip_shoulder_sep_bfc_deg":
        return _single(_fn_sep, sep_ids, bfc_f)
    if key == "max_hip_shoulder_sep_deg":
        i_max_s = i_bfc + int(np.argmax(kin.series["hip_shoulder_sep_deg"][i_bfc : i_br + 1]))
        return _single(_fn_sep, sep_ids, float(i_max_s))
    if key == "pelvic_drop_ffc_deg":
        return _single(_fn_pelvic_drop, [f_hip_i, r_hip_i], ffc_f)
    if key == "delayed_arm_ffc_deg":
        return _single(_fn_arm_phi, [b_sho_i, b_elb_i], ffc_f)
    if key == "non_bowling_arm_elev_ffc_deg":
        return _single(_fn_nb_elev, [nb_sho_i, nb_elb_i], ffc_f)
    if key == "runup_speed_mps":
        # Stage 3: (x_pelvis(BFC) - x_pelvis(BFC - 220 ms)) / dt; the two endpoint errors are independent.
        r_start = max(0, int(math.floor(bfc_f - 0.22 * fps)))
        r_end = max(r_start + 1, min(n - 1, int(math.ceil(bfc_f))))
        dt_run = max((r_end - r_start) / fps, 1.0 / fps)
        a_iso, a_dir = _axis_var(pelv_i, float(r_start), 0)
        b_iso, b_dir = _axis_var(pelv_i, float(r_end), 0)
        return PoseSigma.from_vars(a_iso + b_iso, a_dir + b_dir).scaled(1.0 / dt_run)
    if key == "stride_length_pct_stature":
        # Rear ankle at BFC and front ankle at FFC along +X. A global scale error cancels in the ratio to the
        # skeleton's own stature; the stature estimate's own uncertainty is added in `quantify_and_gate_metrics`.
        a_iso, a_dir = _axis_var(r_ank_i, bfc_f, 0)
        b_iso, b_dir = _axis_var(f_ank_i, ffc_f, 0)
        return PoseSigma.from_vars(a_iso + b_iso, a_dir + b_dir).scaled(100.0 / max(kin.estimated_stature_m, 1.0))
    if key == "release_height_m":
        a_iso, a_dir = _axis_var(b_wri_i, br_f, 1)
        b_iso, b_dir = _axis_var(f_ank_i, br_f, 1)
        return PoseSigma.from_vars(a_iso + b_iso, a_dir + b_dir)
    if key == "peak_arm_angular_vel_dps":
        # Swing rate of u = unit(elbow - shoulder): direction noise per perpendicular axis is
        # sqrt(perp var shoulder + perp var elbow) / |elbow - shoulder| (rad), times the white-noise gain of the
        # Stage 3 angular-rate estimator (an upper bound for positively correlated errors).
        i_br_post = min(n - 1, int(math.ceil(br_f + 0.02 * fps)))
        omega = np.abs(kin.series["bowling_arm_omega_dps"])
        i_pk = i_ffc + int(np.argmax(omega[i_ffc : i_br_post + 1]))
        p_s, p_e = _pt(b_sho_i, float(i_pk)), _pt(b_elb_i, float(i_pk))
        arm = p_e - p_s
        length = max(float(np.linalg.norm(arm)), 0.05)
        u = arm / length
        v_iso = v_dir = 0.0
        for ji in (b_sho_i, b_elb_i):
            c_iso, c_dir = cov(ji, float(i_pk))
            v_iso += 0.5 * (float(np.trace(c_iso)) - float(u @ c_iso @ u))
            v_dir += 0.5 * (float(np.trace(c_dir)) - float(u @ c_dir @ u))
        gain = angular_rate_noise_gain(kin.savgol_window_s, fps)
        return PoseSigma.from_vars(v_iso, v_dir).scaled(math.degrees(1.0) * gain / length)
    if key == "follow_through_drift_deg":
        p_br = _pt(pelv_i, br_f)
        p_ft = _pt(pelv_i, float(ft_end))

        def _fn_drift(p: np.ndarray) -> float:
            d = p[1] - p[0]
            return float(math.degrees(math.atan2(-sign_arm * d[2], max(d[0], 0.05))))

        g_pair = _fd_grad(_fn_drift, np.stack([p_br, p_ft], axis=0))
        c_br = cov(pelv_i, br_f)
        c_ft = cov(pelv_i, float(ft_end))
        v_iso = float(g_pair[0] @ c_br[0] @ g_pair[0] + g_pair[1] @ c_ft[0] @ g_pair[1])
        v_dir = float(g_pair[0] @ c_br[1] @ g_pair[0] + g_pair[1] @ c_ft[1] @ g_pair[1])
        return PoseSigma.from_vars(v_iso, v_dir)
    return None


# ---------------------------------------------------------------------------------------------------------
# 5. Temporal and calibration sigma
# ---------------------------------------------------------------------------------------------------------


def _temporal_sigma_from_events(key: str, kin: KinematicsResult, events: DeliveryEvents) -> float:
    """Propagate Stage 2B per-event `timing_uncertainty_ms` through the local sensitivity of each metric."""
    fps = max(kin.fps, 1.0)
    s_bfc = events.bfc.timing_uncertainty_ms / 1000.0
    s_ffc = events.ffc.timing_uncertainty_ms / 1000.0
    s_br = events.br.timing_uncertainty_ms / 1000.0

    def _series_sens(s_name: str, f_fl: float, dt_s: float) -> float:
        arr = kin.series.get(s_name)
        if arr is None or len(arr) < 3:
            return 0.0
        df = max(dt_s * fps, 0.15)
        v_0 = float(_interp_frame(arr, f_fl))
        v_plus = float(_interp_frame(arr, f_fl + df))
        v_minus = float(_interp_frame(arr, f_fl - df))
        # RMS of left/right one-sided shifts keeps the true sensitivity across contact-event kinks (BFC/FFC)
        return math.sqrt(0.5 * ((v_plus - v_0) ** 2 + (v_0 - v_minus) ** 2))

    def _window_extremum_sens(s_name: str, lo_ev: Tuple[float, float], hi_ev: Tuple[float, float], use_max: bool) -> float:
        # An interior extremum does not move with the window edges (zero first-order sensitivity); only an
        # extremum sitting on an edge moves with that edge's timing.
        arr = kin.series.get(s_name)
        if arr is None or len(arr) < 3:
            return 0.0
        i_lo = int(np.clip(round(lo_ev[0]), 0, len(arr) - 1))
        i_hi = int(np.clip(round(hi_ev[0]), i_lo, len(arr) - 1))
        seg = arr[i_lo : i_hi + 1]
        i_ext = int(np.argmax(seg) if use_max else np.argmin(seg))
        if i_ext == 0:
            return _series_sens(s_name, lo_ev[0], lo_ev[1])
        if i_ext == len(seg) - 1:
            return _series_sens(s_name, hi_ev[0], hi_ev[1])
        return 0.0

    bfc = (events.bfc.frame_float, s_bfc)
    ffc = (events.ffc.frame_float, s_ffc)
    br = (events.br.frame_float, s_br)

    if key == "front_knee_ffc_deg":
        return _series_sens("front_knee_deg", *ffc)
    if key == "front_knee_br_deg":
        return _series_sens("front_knee_deg", *br)
    if key == "front_knee_change_deg":
        return math.hypot(_series_sens("front_knee_deg", *ffc), _series_sens("front_knee_deg", *br))
    if key == "trunk_flexion_ffc_deg":
        return _series_sens("trunk_flex_deg", *ffc)
    if key == "trunk_flexion_br_deg":
        return _series_sens("trunk_flex_deg", *br)
    if key == "trunk_flexion_delta_deg":
        return math.hypot(_series_sens("trunk_flex_deg", *ffc), _series_sens("trunk_flex_deg", *br))
    if key == "thorax_lat_flex_ffc_deg":
        return _series_sens("thorax_lat_flex_deg", *ffc)
    if key == "thorax_lat_flex_br_deg":
        return _series_sens("thorax_lat_flex_deg", *br)
    if key == "pelvis_alignment_bfc_deg":
        return _series_sens("pelvis_yaw_deg", *bfc)
    if key == "shoulder_alignment_bfc_deg":
        return _series_sens("shoulder_yaw_deg", *bfc)
    if key == "shoulder_counter_rotation_deg":
        # shoulder(BFC) - min over [BFC, FFC]
        return math.hypot(
            _series_sens("shoulder_yaw_deg", *bfc),
            _window_extremum_sens("shoulder_yaw_deg", bfc, ffc, use_max=False),
        )
    if key == "hip_shoulder_sep_bfc_deg":
        return _series_sens("hip_shoulder_sep_deg", *bfc)
    if key == "max_hip_shoulder_sep_deg":
        return _window_extremum_sens("hip_shoulder_sep_deg", bfc, br, use_max=True)
    if key == "delayed_arm_ffc_deg":
        return _series_sens("bowling_arm_phi_deg", *ffc)
    if key == "rear_hip_bfc_deg":
        return _series_sens("rear_hip_deg", *bfc)
    if key == "pelvic_drop_ffc_deg":
        return _series_sens("pelvic_drop_deg", *ffc)
    if key == "non_bowling_arm_elev_ffc_deg":
        return _series_sens("nb_arm_elev_deg", *ffc)
    if key == "stride_length_pct_stature" and kin.joints_world_smoothed is not None:
        # One-sided RMS horizontal ankle sensitivity at the BFC and FFC contact kinks
        is_right = kin.bowling_arm == BowlingArm.RIGHT
        f_ank_x = kin.joints_world_smoothed[:, JOINT_IDX["lank" if is_right else "rank"], 0]
        r_ank_x = kin.joints_world_smoothed[:, JOINT_IDX["rank" if is_right else "lank"], 0]

        def _one_sided(x: np.ndarray, f0: float, df: float) -> float:
            c = float(_interp_frame(x, f0))
            return math.sqrt(
                0.5 * ((float(_interp_frame(x, f0 + df)) - c) ** 2 + (c - float(_interp_frame(x, f0 - df))) ** 2)
            )

        d_r = _one_sided(r_ank_x, events.bfc.frame_float, max(s_bfc * fps, 0.2))
        d_f = _one_sided(f_ank_x, events.ffc.frame_float, max(s_ffc * fps, 0.2))
        return 100.0 * math.hypot(d_r, d_f) / max(kin.estimated_stature_m, 1.0)

    # First-order propagation: Stage 3 measured local rate (units per second of event shift) times timing sigma
    anchors = METRIC_EVENT_ANCHORS.get(key, ("br",))
    sig_t_s = max({"bfc": s_bfc, "ffc": s_ffc, "br": s_br}[a] for a in anchors)
    return abs(kin.local_rates_per_sec.get(key, 0.0)) * sig_t_s


def _calibration_sigma_fd(kin: KinematicsResult, cal: PitchCalibration) -> Dict[str, float]:
    """Propagate calibration heading (sigma_psi) and gravity (sigma_g) uncertainties via world-frame rotation FD."""
    j = kin.joints_world_smoothed
    ev = kin.events
    if j is None or ev is None:
        return {}

    sig_psi = max(float(cal.heading_sigma_deg), 0.0)
    sig_g = max(float(cal.gravity_sigma_deg), 0.0)
    if sig_psi < 1e-3 and sig_g < 1e-3:
        return {}

    eps_deg = 2.0
    eps = math.radians(eps_deg)
    c, s = math.cos(eps), math.sin(eps)

    def _rot_y(sgn: float) -> np.ndarray:
        return np.array([[c, 0.0, sgn * s], [0.0, 1.0, 0.0], [-sgn * s, 0.0, c]], dtype=np.float64)

    def _rot_x(sgn: float) -> np.ndarray:
        return np.array([[1.0, 0.0, 0.0], [0.0, c, -sgn * s], [0.0, sgn * s, c]], dtype=np.float64)

    def _rot_z(sgn: float) -> np.ndarray:
        return np.array([[c, -sgn * s, 0.0], [sgn * s, c, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)

    # Rotate around pelvis at FFC so lever offsets reflect physical local coordinates
    pivot = j[int(np.clip(round(ev.ffc.frame_float), 0, j.shape[0] - 1)), JOINT_IDX["pelv"]]

    def _eval_rot(R_d: np.ndarray) -> Dict[str, float]:
        j_rot = (j - pivot) @ R_d.T + pivot
        k_rot = extract_fast_bowling_kinematics(j_rot, ev, fps=kin.fps, bowling_arm=kin.bowling_arm)
        return k_rot.scalars

    s_yp, s_ym = _eval_rot(_rot_y(1.0)), _eval_rot(_rot_y(-1.0))
    s_xp, s_xm = _eval_rot(_rot_x(1.0)), _eval_rot(_rot_x(-1.0))
    s_zp, s_zm = _eval_rot(_rot_z(1.0)), _eval_rot(_rot_z(-1.0))

    out: Dict[str, float] = {}
    for k in METRIC_SPECS:
        if k not in s_yp:
            continue
        d_psi = (s_yp[k] - s_ym[k]) / (2.0 * eps_deg)
        d_gx = (s_xp[k] - s_xm[k]) / (2.0 * eps_deg)
        d_gz = (s_zp[k] - s_zm[k]) / (2.0 * eps_deg)
        out[k] = math.sqrt((d_psi * sig_psi) ** 2 + (d_gx * sig_g) ** 2 + (d_gz * sig_g) ** 2)
    return out


def _clamp_ci(key: str, ci_low: float, ci_high: float) -> Tuple[float, float]:
    bounds = PHYSICAL_CI_BOUNDS.get(key)
    if bounds is None:
        return ci_low, ci_high
    lo_b, hi_b = bounds
    if lo_b is not None:
        ci_low = max(lo_b, ci_low)
        ci_high = max(lo_b, ci_high)
    if hi_b is not None:
        ci_low = min(hi_b, ci_low)
        ci_high = min(hi_b, ci_high)
    return ci_low, ci_high


def _outside_physical_bounds(key: str, value: float) -> Optional[str]:
    bounds = PHYSICAL_CI_BOUNDS.get(key)
    if bounds is None:
        return None
    lo_b, hi_b = bounds
    if (lo_b is not None and value < lo_b) or (hi_b is not None and value > hi_b):
        lo_t = "-inf" if lo_b is None else f"{lo_b:g}"
        hi_t = "inf" if hi_b is None else f"{hi_b:g}"
        return (
            f"Suppressed: the measured value ({value:.2f}) lies outside the physically possible range "
            f"[{lo_t}, {hi_t}], so the pose is not reliable at this instant."
        )
    return None


def finalize_interval(key: str, value: float, sigma_total: float) -> Tuple[float, float]:
    """95% interval value +- 1.96 sigma, clamped to physical bounds, rounded so the value stays inside.

    A one-sided report for a value on a physical limit is set later by `robustness_gates._one_sided`.
    """
    lo, hi = _clamp_ci(key, value - 1.96 * sigma_total, value + 1.96 * sigma_total)
    v = round(value, 2)
    return min(round(lo, 2), v), max(round(hi, 2), v)


def inflate_metric_sigma(
    me: MetricEstimate,
    extra_sigma: float,
    sup_thresh: float,
    reason_label: str,
) -> MetricEstimate:
    """Add an extra clip-specific 1-sigma term (e.g. verified-pan drift) to a metric, re-applying the floor
    and the clip-sigma suppression limit consistently with `quantify_and_gate_metrics`."""
    if me.suppressed or me.value is None or me.sigma_total is None:
        return me
    clip = math.hypot(clip_sigma_from_total(me.key, me.sigma_total), extra_sigma)
    fields = uncertainty_fields(me.key, clip)
    total = float(fields["sigma_total"])
    new_cal = math.hypot(float(me.sigma_calibration or 0.0), extra_sigma)
    if clip > sup_thresh:
        return me.model_copy(
            update={
                "value": None,
                "ci_low": None,
                "ci_high": None,
                "sigma_calibration": round(new_cal, 2),
                "sigma_total": fields["sigma_total"],
                "sigma_floor": fields["sigma_floor"],
                "sigma_random": fields["sigma_random"],
                "observability": ObservabilityGrade.UNMEASURABLE,
                "suppressed": True,
                "suppression_reason": (
                    f"Suppressed: {reason_label} raises this clip's uncertainty to +-{clip:.2f} {me.unit}, beyond the "
                    f"reliability limit ({sup_thresh:.2f} {me.unit})."
                ),
            }
        )
    lo, hi = finalize_interval(me.key, float(me.value), total)
    return me.model_copy(
        update={
            "ci_low": lo,
            "ci_high": hi,
            "sigma_calibration": round(new_cal, 2),
            "sigma_total": fields["sigma_total"],
            "sigma_floor": fields["sigma_floor"],
            "sigma_random": fields["sigma_random"],
            # Re-grade on the wider sigma; never raise the grade the metric already had (view, blur, evidence).
            "observability": _cap(me.observability, grade_for_sigma(me.key, total, me.observability, unit=me.unit)),
            "interval_basis": f"{me.interval_basis} Includes {reason_label} (+-{extra_sigma:.2f} {me.unit}).",
        }
    )


# ---------------------------------------------------------------------------------------------------------
# 6. Quantify and gate
# ---------------------------------------------------------------------------------------------------------


def _moment_frame(anchor: str, kin: KinematicsResult, ev: Optional[DeliveryEvents]) -> Optional[int]:
    if ev is None:
        return None
    n = kin.joints_world_smoothed.shape[0] if kin.joints_world_smoothed is not None else None
    if anchor in ("bfc", "ffc", "br"):
        return int({"bfc": ev.bfc, "ffc": ev.ffc, "br": ev.br}[anchor].frame_idx)
    if n is None:
        return None
    i_bfc = int(np.clip(ev.bfc.frame_idx, 0, n - 1))
    i_ffc = int(np.clip(ev.ffc.frame_idx, i_bfc, n - 1))
    i_br = int(np.clip(ev.br.frame_idx, i_ffc, n - 1))
    if anchor == "scr_min" and "shoulder_yaw_deg" in kin.series:
        return i_bfc + int(np.argmin(kin.series["shoulder_yaw_deg"][i_bfc : i_ffc + 1]))
    if anchor == "sep_max" and "hip_shoulder_sep_deg" in kin.series:
        return i_bfc + int(np.argmax(kin.series["hip_shoulder_sep_deg"][i_bfc : i_br + 1]))
    if anchor == "arm_peak" and "bowling_arm_omega_dps" in kin.series:
        i_post = min(n - 1, int(math.ceil(ev.br.frame_float + 0.02 * max(kin.fps, 1.0))))
        return i_ffc + int(np.argmax(np.abs(kin.series["bowling_arm_omega_dps"][i_ffc : i_post + 1])))
    return int(ev.br.frame_idx)


def quantify_and_gate_metrics(
    kin: KinematicsResult,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: Optional[DeliveryEvents] = None,
    interval_type: IntervalType = "analytical_uncertainty",
    dual_baseline_sin: Optional[float] = None,
    cov_world: Optional[np.ndarray] = None,
    model_repeatability_sigmas: Optional[Dict[str, float]] = None,
    ensemble_size: int = 0,
    profile_height_m: Optional[float] = None,
) -> Dict[str, MetricEstimate]:
    """Propagate uncertainty, add literature floors, grade by sigma and apply the scientific gates.

    `cov_world` is an optional per-frame (T, 24, 3, 3) joint covariance (dual-view fusion); otherwise the pose
    model's per-joint uncertainty is used. `model_repeatability_sigmas` holds the spread of a pose-model
    ensemble per metric; the larger of it and the analytical clip sigma is used, and the floor is still added,
    because the spread of one network's re-runs is precision, not accuracy. `profile_height_m` is the bowler's
    height from the profile: when given, `stride_length_pct_stature` is a share of it rather than of the height
    estimated from the skeleton.
    """
    use_profile_height = profile_height_m is not None and float(profile_height_m) > 0.5
    ev = events or kin.events
    is_dual = cal.view_class == CameraViewClass.DUAL_VIEW_FUSED
    b_sin = float(dual_baseline_sin) if dual_baseline_sin is not None else (1.0 if is_dual else 0.0)
    is_dual_orth = is_dual and b_sin >= 0.50
    R_w2c = np.asarray(cal.rotation_matrix_R, dtype=np.float64)
    is_right = kin.bowling_arm == BowlingArm.RIGHT
    cov = (
        tensor_cov_provider(cov_world)
        if (cov_world is not None and kin.joints_world_smoothed is not None and cov_world.shape[:2] == (kin.joints_world_smoothed.shape[0], 24))
        else monocular_cov_provider(kin, R_w2c, is_dual_orth)
    )

    cal_sigmas = _calibration_sigma_fd(kin, cal)
    estimates: Dict[str, MetricEstimate] = {}

    for key, (label, unit, plane_type, sup_thresh, def_note, ref_text, source) in METRIC_SPECS.items():
        phase, plain_label, anchor, roles = METRIC_PRESENTATION[key]
        presentation = {
            "phase": phase,
            "plain_label": plain_label,
            "joints": _role_joint_codes(roles, is_right),
            "moment_frame": _moment_frame(anchor, kin, ev),
        }
        raw_val = kin.scalars.get(key)
        if raw_val is None or not math.isfinite(raw_val):
            estimates[key] = MetricEstimate(
                key=key,
                label=label,
                unit=unit,
                interval_type=interval_type,
                observability=ObservabilityGrade.UNMEASURABLE,
                suppressed=True,
                suppression_reason="Required anatomical landmarks were missing or non-finite.",
                definition_note=def_note,
                empirical_reference=ref_text,
                literature_source=source,
                **presentation,
            )
            continue

        j_in_frame = kin.metric_joints_in_frame.get(key, True)
        j_uncs = kin.metric_joint_uncertainties_m.get(key, (0.04,))
        max_j_unc = max(j_uncs) if j_uncs else 0.04

        view_grade = _view_grade_from_geometry(
            plane_type=plane_type,
            az_deg=cal.azimuth_deg,
            el_deg=cal.elevation_deg,
            is_dual_fused=is_dual,
            is_metric_cal=cal.is_metric_calibrated,
            dual_baseline_sin=b_sin,
        )

        ps = pose_sigma(key, kin, cov) or PoseSigma(0.0, 0.0, 0.0)
        sig_temp = _temporal_sigma_from_events(key, kin, ev) if ev is not None else 0.0
        sig_cal = float(cal_sigmas.get(key, 0.0))
        sig_scale = 0.0
        if key == "release_height_m":
            # The wrist height is a chain of leg, trunk and arm segment lengths taken from the pose model's skeleton,
            # so the skeleton's body-proportion error (STATURE_ESTIMATE_REL, the same term the stature estimate
            # carries) enters it in full even on a calibrated pitch, where the calibration fixes the camera but not
            # the limb lengths (science audit N4: a 5% limb-length bias dropped coverage to 80.6%). Without a metric
            # calibration, the global scale is pinned by the pose model's body-size prior, whose error is the
            # spread of adult stature (STATURE_CV), an independent term.
            scale_cv = 0.0 if cal.is_metric_calibrated else STATURE_CV
            sig_scale = abs(float(raw_val)) * math.hypot(STATURE_ESTIMATE_REL, scale_cv)
        stride_ratio = 1.0
        height_basis = ""
        if key == "stride_length_pct_stature":
            est_h = max(float(kin.estimated_stature_m), 1.0)
            if use_profile_height:
                # Stride in metres over the profile height. The pose, timing and calibration terms were formed as a
                # share of the estimated stature, so they rescale by est_h / H. The metre scale of the stride no
                # longer cancels, so the calibration's focal-length sigma enters (stride needs a metric-calibrated
                # camera), together with the profile height's own error.
                prof_h = float(profile_height_m)  # type: ignore[arg-type]
                stride_ratio = est_h / prof_h
                raw_val = float(raw_val) * stride_ratio
                ps = ps.scaled(stride_ratio)
                sig_temp *= stride_ratio
                sig_cal *= stride_ratio
                sig_scale = abs(raw_val) * math.hypot(float(cal.focal_sigma_rel or 0.0), PROFILE_HEIGHT_SIGMA_M / prof_h)
                height_basis = f" Stride is divided by your profile height ({prof_h:.2f} m)."
            else:
                # Stride over the skeleton-estimated stature H: d(100 s / H) / dH = -value / H, so the stature's
                # 1-sigma (`estimate_stature_m`: body proportions plus segment-length noise inflation) adds
                # |value| * sigma_H / H. It is independent of the stride's own ankle errors.
                sig_h = float(kin.estimated_stature_sigma_m)
                sig_scale = abs(float(raw_val)) * sig_h / est_h
                height_basis = (
                    f" Stride is divided by the height estimated from the video ({est_h:.2f} +- {sig_h:.2f} m), "
                    "and that height's uncertainty is included."
                )
        sig_analytic = math.sqrt(ps.total**2 + sig_temp**2 + sig_cal**2 + sig_scale**2)

        sig_rep = None
        if model_repeatability_sigmas is not None and key in model_repeatability_sigmas:
            sig_rep = float(model_repeatability_sigmas[key]) * stride_ratio
        sig_clip = max(sig_analytic, sig_rep) if sig_rep is not None else sig_analytic
        sig_total, basis = apply_accuracy_floor(key, sig_clip)
        basis += height_basis
        floor = accuracy_floor(key)
        if sig_rep is not None:
            basis = (
                f"Larger of the {ensemble_size}-run pose-model spread (model repeatability +-{sig_rep:.2f} {unit}: "
                f"precision only, not accuracy) and analytical propagation (+-{sig_analytic:.2f} {unit}). " + basis
            )

        obs = view_grade
        suppressed = False
        reason: Optional[str] = None

        # Anchor-event confidence check (EXP-007 B7)
        min_ev_conf = 1.0
        if ev is not None:
            ev_map = {"bfc": ev.bfc, "ffc": ev.ffc, "br": ev.br}
            min_ev_conf = min(ev_map[a].confidence for a in METRIC_EVENT_ANCHORS.get(key, ("br",)))

        bounds_reason = _outside_physical_bounds(key, float(raw_val))

        # Gate 1: Incomplete delivery lacking valid overhead Ball Release (EXP-007 B1)
        if ev is not None and (not ev.is_complete_delivery):
            suppressed = True
            reason = (
                "Suppressed: clip did not contain a verified high-speed overhead ball release "
                "(truncated, gather-only, or frozen clip)."
            )
        # Gate 1B: Unreliable / edited slow-mo / freeze-frame timebase on velocity/time metrics (EXP-007 B2)
        elif audit.timebase_unreliable and key in TIMEBASE_DEPENDENT_METRICS:
            suppressed = True
            reason = (
                f"Suppressed: video timebase is unreliable ({audit.timebase_status}; "
                f"{audit.held_frame_ratio:.0%} repeated frames, max run={audit.longest_held_run_frames}); "
                "velocity/timing metrics require verified frame rate."
            )
        # Gate 1C: Boundary-clamped or very-low-confidence anchor event (EXP-007 B7)
        elif min_ev_conf < 0.30:
            suppressed = True
            reason = (
                f"Suppressed: anchor event detection confidence too low ({min_ev_conf:.2f}; "
                "event hit window boundary or required foot was cropped)."
            )
        # Gate 2: Required anatomical landmarks cropped out of frame or severely occluded
        elif not j_in_frame:
            suppressed = True
            reason = "Suppressed: required anatomical landmarks were cropped outside the camera frame at the event instant."
        elif kin.metric_long_gap.get(key, False):
            suppressed = True
            reason = "The bowler was not tracked around this moment (the pose was filled in across a long gap)."
        elif max_j_unc > 0.165:
            suppressed = True
            reason = f"Suppressed: high 3D joint localization uncertainty ({max_j_unc:.2f} m) due to occlusion or motion blur."
        # Gate 3: K consistency (N1): metric scale from joints inferred with a different focal length
        elif key in K_SCALE_DEPENDENT_METRICS and not cal.k_consistent_with_pose:
            suppressed = True
            reason = K_MISMATCH_REASON
        # Gate 3B: world-translation and uncalibrated scale metrics (EXP-007 B5)
        elif key in TRANSLATION_DEPENDENT_METRICS and (cal.is_panning_camera or not cal.is_metric_calibrated):
            suppressed = True
            reason = (
                "Suppressed: world-grounded translation requires a static camera with calibrated MCC pitch/wicket "
                "geometry; camera pan or uncalibrated FOV distorts depth displacement."
            )
        elif key == "release_height_m" and cal.is_panning_camera:
            suppressed = True
            reason = "Hand height needs a still camera, or a pan that was checked to be rotation only."
        elif key == "follow_through_drift_deg" and kin.ft_disp_x_m < 0.30:
            suppressed = True
            reason = (
                f"Suppressed: post-release forward pelvis travel ({kin.ft_disp_x_m:.2f} m) is too small "
                "to form a stable lateral-drift ratio."
            )
        elif key == "release_height_m" and (not cal.is_intrinsics_calibrated) and cal.gravity_sigma_deg > 5.5:
            suppressed = True
            reason = (
                "Suppressed: uncalibrated intrinsics and torso-only gravity tilt (>5.5 deg) prevent reliable "
                "metric release-height estimation."
            )
        # Gate 4: High-velocity arm metrics require HIGH_VELOCITY_MIN_FPS
        elif plane_type == "velocity_high" and audit.fps < HIGH_VELOCITY_MIN_FPS:
            suppressed = True
            reason = (
                f"Suppressed: effective rate is {audit.fps:.1f} fps (~{audit.est_arm_deg_per_frame:.0f} deg/frame); "
                f"high-velocity arm kinematics require >={HIGH_VELOCITY_MIN_FPS:.0f} fps (ideally 120-240 fps)."
            )
        # Gate 5: View observability
        elif view_grade == ObservabilityGrade.UNMEASURABLE:
            needed = (
                "side-on (~90 deg)" if plane_type in ("sagittal", "velocity_high", "metric_scale")
                else ("behind-the-bowler (~0 deg)" if plane_type == "coronal" else "45 deg open-side or dual-phone")
            )
            plane_label = PLANE_HUMAN_NAMES.get(plane_type, plane_type)
            suppressed = True
            reason = (
                f"Suppressed: camera azimuth ({cal.azimuth_deg:.0f} deg, view={cal.view_class.value}) "
                f"cannot reliably resolve {plane_label} kinematics; film from a {needed} angle."
            )
        elif bounds_reason is not None:
            suppressed = True
            reason = bounds_reason
        # Gate 6: clip-specific uncertainty beyond the reliability limit (the floor is excluded on purpose)
        elif sig_clip > sup_thresh:
            suppressed = True
            reason = (
                f"Suppressed: this clip's measurement uncertainty (+-{sig_clip:.1f} {unit}, before the literature "
                f"accuracy floor) exceeds the reliability limit ({sup_thresh:.1f} {unit}) because of view, frame "
                "rate, calibration or blur."
            )
        else:
            obs = grade_for_sigma(key, sig_total, view_grade, audit.blur_grade, unit)

        if suppressed:
            obs = ObservabilityGrade.UNMEASURABLE
            ci_lo = ci_hi = None
        else:
            ci_lo, ci_hi = finalize_interval(key, float(raw_val), sig_total)

        estimates[key] = MetricEstimate(
            key=key,
            label=label,
            unit=unit,
            value=None if suppressed else round(float(raw_val), 2),
            ci_low=ci_lo,
            ci_high=ci_hi,
            interval_type=interval_type,
            sigma_total=round(sig_total, 2),
            sigma_projective=round(ps.projective, 2),
            sigma_temporal=round(sig_temp, 2),
            sigma_epistemic=round(ps.epistemic, 2),
            sigma_calibration=round(sig_cal, 2),
            sigma_floor=round(floor.sigma, 2) if floor is not None else None,
            sigma_random=round(sig_clip, 2),
            observability=obs,
            suppressed=suppressed,
            suppression_reason=reason,
            definition_note=def_note,
            empirical_reference=ref_text,
            literature_source=source,
            interval_basis=basis,
            **presentation,
        )

    # Permanent hard refusal: ICC 15-degree elbow legality
    estimates["icc_elbow_legality_verdict"] = MetricEstimate(
        key="icc_elbow_legality_verdict",
        label="ICC 15-Degree Elbow Extension Legality",
        unit="deg",
        value=None,
        ci_low=None,
        ci_high=None,
        interval_type=interval_type,
        observability=ObservabilityGrade.REFUSED,
        suppressed=True,
        suppression_reason=(
            "PERMANENTLY REFUSED ON VIDEO: Accredited ICC bowling legality adjudication requires "
            ">=250 Hz multi-camera 3D optical motion capture with anatomical upper-arm/forearm marker "
            "clusters. Abraham, Feros, & Fox (2025, IJSSC) reported 22.71 deg elbow RMSE even on "
            "three calibrated 240 Hz iPads."
        ),
        definition_note="Permanent scientific refusal per ICC testing regulations.",
        empirical_reference="ICC limit: <=15 deg elbow extension from Upper Arm Horizontal (UAH) to Ball Release (BR).",
        literature_source="ICC Illegal Bowling Action Regulations; Abraham, Feros, & Fox (2025), IJSSC 20(6)",
        phase="release",
        plain_label="Elbow legality (not judged from video)",
        interval_basis="Refused: no video method meets the ICC laboratory standard.",
    )
    return estimates


def compute_repeatability_metrics(
    base_kin: KinematicsResult,
    ensemble_world_trajs: List[np.ndarray],
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    n_mc: int = 64,
    seed: int = 2026,
) -> Dict[str, MetricEstimate]:
    """Model-repeatability intervals from a pose-model ensemble plus calibration and event Monte Carlo.

    The ensemble is a few re-runs of one network (base, flipped and augmented in the current worker), so its
    spread is precision. It is reported as `model_repeatability`, combined with the analytical sigma (larger of
    the two) and always with the literature accuracy floor.
    """
    rng = np.random.default_rng(seed)
    n_vars = max(len(ensemble_world_trajs), 1)
    samples: Dict[str, List[float]] = {k: [] for k in METRIC_SPECS}

    sig_psi = math.radians(max(cal.heading_sigma_deg, 0.0))
    sig_g = math.radians(max(cal.gravity_sigma_deg, 0.0))
    fps = max(audit.fps, 1.0)
    s_bfc_f = (events.bfc.timing_uncertainty_ms / 1000.0) * fps
    s_ffc_f = (events.ffc.timing_uncertainty_ms / 1000.0) * fps
    s_br_f = (events.br.timing_uncertainty_ms / 1000.0) * fps

    n_frames = ensemble_world_trajs[0].shape[0]
    pivot_i = int(np.clip(round(events.ffc.frame_float), 0, n_frames - 1))

    for m_i in range(n_mc):
        j_w = ensemble_world_trajs[m_i % n_vars]
        d_psi = float(rng.normal(0.0, sig_psi))
        d_gx = float(rng.normal(0.0, sig_g))
        d_gz = float(rng.normal(0.0, sig_g))

        cy, sy = math.cos(d_psi), math.sin(d_psi)
        cx, sx = math.cos(d_gx), math.sin(d_gx)
        cz, sz = math.cos(d_gz), math.sin(d_gz)
        R_d = (
            np.array([[cy, 0.0, sy], [0.0, 1.0, 0.0], [-sy, 0.0, cy]])
            @ np.array([[1.0, 0.0, 0.0], [0.0, cx, -sx], [0.0, sx, cx]])
            @ np.array([[cz, -sz, 0.0], [sz, cz, 0.0], [0.0, 0.0, 1.0]])
        )
        piv = j_w[pivot_i, JOINT_IDX["pelv"]]
        j_pert = (j_w - piv) @ R_d.T + piv

        bfc_j = float(np.clip(events.bfc.frame_float + rng.normal(0.0, s_bfc_f), 0.0, n_frames - 3.0))
        ffc_j = float(np.clip(events.ffc.frame_float + rng.normal(0.0, s_ffc_f), bfc_j + 0.5, n_frames - 2.0))
        br_j = float(np.clip(events.br.frame_float + rng.normal(0.0, s_br_f), ffc_j + 0.5, n_frames - 1.0))

        ev_j = events.model_copy(
            update={
                "bfc": events.bfc.model_copy(update={"frame_float": bfc_j, "frame_idx": int(round(bfc_j))}),
                "ffc": events.ffc.model_copy(update={"frame_float": ffc_j, "frame_idx": int(round(ffc_j))}),
                "br": events.br.model_copy(update={"frame_float": br_j, "frame_idx": int(round(br_j))}),
            }
        )
        k_j = extract_fast_bowling_kinematics(j_pert, ev_j, fps=fps, bowling_arm=base_kin.bowling_arm)
        for k in METRIC_SPECS:
            val = k_j.scalars.get(k)
            if val is not None and math.isfinite(val):
                samples[k].append(float(val))

    rep_sigmas: Dict[str, float] = {}
    for k, vals in samples.items():
        if len(vals) >= 10:
            rep_sigmas[k] = float(np.std(np.asarray(vals, dtype=np.float64), ddof=1))

    return quantify_and_gate_metrics(
        kin=base_kin,
        audit=audit,
        cal=cal,
        events=events,
        interval_type="model_repeatability",
        model_repeatability_sigmas=rep_sigmas,
        ensemble_size=len(ensemble_world_trajs),
    )
