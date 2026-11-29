"""Studio v5 Deep Biomechanical Analysis Engine (Modules 1-6) with analytical uncertainty propagation.

Modules on top of Stage 3 SMPL-24 (and optional ISB `bml_movi_87`) trajectories:
  - Module 1: Kinematic sequence (Putnam 1993; Ferdinands et al. 2013). Pelvis and thorax angular velocity are
    true 3D segment angular velocities about each segment's own long axis, from full segment frames; the upper
    arm uses the 3D swing rate of the humerus direction; "hand speed about the shoulder" is the swing rate of the
    shoulder-to-hand line (N10). Only the categorical order is reported, from non-overlapping peak-time
    confidence sets (spec 11.5); the millisecond gaps between peaks are always withheld (`SEQUENCE_LAG_REASON`).
  - Module 2: 14-segment de Leva (1996) whole-body centre of mass and braking (trunk row CERV->MIDH, N28).
  - Module 3: Head position over the front foot.
  - Module 4: Lead (non-bowling) arm.
  - Module 5: Crease and release geometry. The front-heel crease margin uses the planted heel cast onto the
    calibrated pitch plane when available (N15).
  - Module 6: Phase timing (Felton et al. 2019).

Uncertainty (N31): no fitted fudge factors. Each metric's clip-specific sigma combines pose, event timing,
calibration and scale terms that are derived in place (comments give the derivation), then Stage 4 adds the
literature accuracy floor in quadrature (`apply_accuracy_floor`) and caps the grade (`grade_for_sigma`).
  - Derivatives use the quadratic Savitzky-Golay noise gain (`savgol_derivative_noise_gain`), an upper bound for
    positively correlated pose errors, so no correlation time is assumed.
  - Differences between two instants use zero error correlation, which is conservative for positively
    correlated errors.
  - The centre-of-mass covariance takes the fully correlated bound (Var of a weighted mean <= (sum w sigma)^2,
    by the triangle inequality); monocular pose errors are dominated by a shared root depth and scale.

Every scalar output obeys AGENTS.md §1.2 Guardrail #3: wrapped in `MetricEstimate` with full
`(value, ci_low, ci_high, sigma_total, observability)` or explicit `suppressed=True` + `suppression_reason`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import TYPE_CHECKING, Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .constants import (
    FELTON_2019_CITATION,
    FELTON_2019_FEMALE_BFC_FFC_MS,
    FELTON_2019_FEMALE_FFC_BR_MS,
    FELTON_2019_MALE_BFC_FFC_MS,
    FELTON_2019_MALE_FFC_BR_MS,
    JOINT_IDX,
    MCC_POPPING_CREASE_M,
)
from .schemas import (
    BowlingArm,
    CameraViewClass,
    COMBrakingAnalysis,
    CreaseReleaseTunnelAnalysis,
    DeliveryEvents,
    HeadStabilityAnalysis,
    IntervalType,
    KinematicSequenceAnalysis,
    LeadArmAnalysis,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    SequenceSegmentPeak,
    SequenceVerdict,
    TempoPhaseSegment,
    TempoRhythmAnalysis,
    VideoAudit,
    WorkloadContext,
)
from .stage2_event_spotting import smooth_trajectory
from .stage2_isb_anatomy import BML_MOVI_87_IDX, ISBAnatomyResult
from .stage3_kinematics import (
    KinematicsResult,
    _interp_frame,
    angular_rate_noise_gain,
    chord_swing_rate_dps,
    joint_world_cov,
    savgol_derivative,
    savgol_derivative_noise_gain,
    segment_long_axis_angular_velocity_dps,
)
from .stage4_uncertainty import (
    _fd_grad,
    _view_grade_from_geometry,
    apply_accuracy_floor,
    grade_for_sigma,
    split_covariance,
    uncertainty_fields,
)

if TYPE_CHECKING:  # imported for type hints only (stage3_release_profile imports this module)
    from .stage3_release_profile import GroundPlaneFeet


# ---------------------------------------------------------------------------
# Module 2: 14-Segment de Leva (1996) Body Segment Parameters
# ---------------------------------------------------------------------------
# Segment tuples: (prox_spec, dist_spec, male_mass, male_com_lambda, female_mass, female_com_lambda)
# Endpoints are dictionaries of {smpl_joint_name: weight} summing to 1.0. CM fractions are measured from the
# proximal endpoint (de Leva 1996, J Biomech 29(9):1223-1230, Table 4).
_DE_LEVA_14_SEGMENTS: List[Tuple[Dict[str, float], Dict[str, float], float, float, float, float]] = [
    # 1. Head + Neck: neck -> vertex (approximated as head + 0.45 * (head - neck) = 1.45*head - 0.45*neck)
    ({"neck": 1.0}, {"head": 1.45, "neck": -0.45}, 0.0694, 0.5002, 0.0668, 0.4841),
    # 2. Trunk: CERV (SMPL neck) -> MIDH (mid-hip). de Leva Table 4 CERV->MIDH row: CM at 51.38% (male) and
    #    49.64% (female) from CERV. The earlier 43.10% / 37.82% belonged to a different endpoint row (N28).
    ({"neck": 1.0}, {"lhip": 0.5, "rhip": 0.5}, 0.4346, 0.5138, 0.4257, 0.4964),
    # 3-4. Left / Right Upper Arm
    ({"lsho": 1.0}, {"lelb": 1.0}, 0.0271, 0.5772, 0.0255, 0.5754),
    ({"rsho": 1.0}, {"relb": 1.0}, 0.0271, 0.5772, 0.0255, 0.5754),
    # 5-6. Left / Right Forearm
    ({"lelb": 1.0}, {"lwri": 1.0}, 0.0162, 0.4574, 0.0138, 0.4559),
    ({"relb": 1.0}, {"rwri": 1.0}, 0.0162, 0.4574, 0.0138, 0.4559),
    # 7-8. Left / Right Hand
    ({"lwri": 1.0}, {"lhan": 1.0}, 0.0061, 0.7900, 0.0056, 0.7474),
    ({"rwri": 1.0}, {"rhan": 1.0}, 0.0061, 0.7900, 0.0056, 0.7474),
    # 9-10. Left / Right Thigh
    ({"lhip": 1.0}, {"lkne": 1.0}, 0.1416, 0.4095, 0.1478, 0.3612),
    ({"rhip": 1.0}, {"rkne": 1.0}, 0.1416, 0.4095, 0.1478, 0.3612),
    # 11-12. Left / Right Shank
    ({"lkne": 1.0}, {"lank": 1.0}, 0.0433, 0.4459, 0.0481, 0.4416),
    ({"rkne": 1.0}, {"rank": 1.0}, 0.0433, 0.4459, 0.0481, 0.4416),
    # 13-14. Left / Right Foot
    ({"lank": 1.0}, {"ltoe": 1.0}, 0.0137, 0.4415, 0.0129, 0.4014),
    ({"rank": 1.0}, {"rtoe": 1.0}, 0.0137, 0.4415, 0.0129, 0.4014),
]

# Relative scale error assumed for metre values from the pose model's own metric scale when no pitch
# calibration fixes the scale: the 5% limb-length bias used as a stress level in the v6 science audit (N4).
# It is an assumption, not a validated figure, and is reported as such in the interval basis.
UNCALIBRATED_SCALE_REL = 0.05
# Horizontal heel-behind-ankle offset used when only the ankle is known (m) and its 1-sigma. Repo estimate for
# an adult shoe (about 0.18 x a 0.27 m foot); carried with a 2 cm sigma.
HEEL_BEHIND_ANKLE_M = 0.045
HEEL_BEHIND_ANKLE_SIGMA_M = 0.02
NO_REFERENCE_TEXT = "No verified reference range for this exact definition; shown as a measurement only."

# The peak-to-peak gaps are never reported. A peak's time error depends on the pose error spectrum in the band
# of the peak's own width (about 50 to 150 ms): white noise is mostly removed by the smoothing, while error
# correlated over that span moves the peak almost unattenuated, and a broad or double-humped curve lets the
# maximum jump between humps. A per-joint sigma does not give that spectrum, so no derived millisecond interval
# is defensible (the v6 benchmark had 45% coverage for the hips-to-chest gap with a linearised sigma). The order
# is still called when the peak-time confidence sets (`_peak_time_confidence_frames`) do not overlap.
SEQUENCE_LAG_REASON = "Timing between body segments can't be measured to the millisecond from video"
# Order chain for the verdict and the matching peak metric keys.
SEQUENCE_ORDER: Tuple[str, ...] = ("pelvis", "thorax", "bowling_arm")
SEQUENCE_PEAK_KEYS: Dict[str, str] = {
    "pelvis": "seq_pelvis_peak_dps",
    "thorax": "seq_thorax_peak_dps",
    "bowling_arm": "seq_arm_peak_dps",
    "wrist_whip": "seq_wrist_whip_peak_dps",
}
SEQUENCE_VERDICT_TEXT: Dict[str, Tuple[str, str]] = {
    "proximal_to_distal": (
        "Hips, then chest, then arm",
        "Hips peaked first, then the chest, then the arm, and their timing ranges do not overlap.",
    ),
    "out_of_order": (
        "Peaks out of order",
        "The peaks were clearly separated but not in hips, chest, arm order; their timing ranges do not overlap.",
    ),
    "order_not_resolvable": (
        "Order not resolvable",
        "The timing ranges of the hip, chest and arm peaks overlap, or a peak fell at the edge of the searched "
        "time window, so the order cannot be called.",
    ),
    "unmeasurable": (
        "Needs slow motion or a second camera",
        "Peak timing of hips, chest and arm needs 120 to 240 fps from a diagonal or two-camera setup.",
    ),
}


def get_de_leva_smpl24_weights(sex: str = "male") -> np.ndarray:
    """Return exact 24-element partition-of-unity weight vector `alpha` (`sum(alpha) == 1.0`) for SMPL-24."""
    is_female = str(sex or "male").strip().lower().startswith("f")
    alpha = np.zeros(24, dtype=np.float64)
    total_mass = sum((seg[4] if is_female else seg[2]) for seg in _DE_LEVA_14_SEGMENTS)
    for prox_map, dist_map, m_m, lam_m, m_f, lam_f in _DE_LEVA_14_SEGMENTS:
        w_s = (m_f if is_female else m_m) / total_mass
        lam = lam_f if is_female else lam_m
        for j_name, coeff in prox_map.items():
            alpha[JOINT_IDX[j_name]] += w_s * (1.0 - lam) * coeff
        for j_name, coeff in dist_map.items():
            alpha[JOINT_IDX[j_name]] += w_s * lam * coeff
    # Normalize to machine precision so COM(P + c) == COM(P) + c holds to 1e-15
    alpha /= float(np.sum(alpha))
    return alpha


def compute_3d_com_trajectory(joints_world: np.ndarray, sex: str = "male") -> np.ndarray:
    """Compute `(T, 3)` 3D whole-body Center of Mass in Pitch World meters via de Leva (1996) 14-segment model."""
    alpha = get_de_leva_smpl24_weights(sex)
    return np.einsum("j,tjc->tc", alpha, np.asarray(joints_world, dtype=np.float64))


V5_PHYSICAL_CI_BOUNDS: Dict[str, Tuple[Optional[float], Optional[float]]] = {
    "seq_pelvis_peak_dps": (0.0, 2200.0),
    "seq_thorax_peak_dps": (0.0, 2800.0),
    "seq_arm_peak_dps": (0.0, 4500.0),
    "seq_wrist_whip_peak_dps": (0.0, 5500.0),
    "seq_pelvis_to_thorax_lag_ms": (-250.0, 250.0),
    "seq_thorax_to_arm_lag_ms": (-250.0, 250.0),
    "seq_arm_to_wrist_lag_ms": (-150.0, 150.0),
    "seq_whip_gain_arm_over_thorax": (0.0, 20.0),
    "seq_pelvis_braking_decel_pct": (0.0, 100.0),
    "com_ffc_speed_mps": (0.0, 12.0),
    "com_br_speed_mps": (0.0, 12.0),
    "com_braking_delta_vx_mps": (-3.0, 8.0),
    "com_braking_efficiency_pct": (-25.0, 100.0),
    "com_vertical_sink_pct_stature": (-15.0, 35.0),
    "front_leg_plant_angle_ffc_deg": (-15.0, 65.0),
    "head_coronal_angle_br_deg": (-45.0, 85.0),
    "head_fall_away_ffc_to_br_deg": (-45.0, 75.0),
    "head_lateral_offset_from_ankle_br_pct_stature": (-30.0, 50.0),
    "head_lateral_offset_from_ankle_br_cm": (-60.0, 95.0),
    "head_vertical_drop_ffc_to_br_pct_stature": (-20.0, 35.0),
    "lead_arm_gather_peak_elev_deg": (-60.0, 90.0),
    "lead_arm_early_drop_pre_ffc_deg": (0.0, 150.0),
    "lead_arm_pulldown_peak_vel_dps": (0.0, 2800.0),
    "lead_elbow_ribcage_flare_br_pct_stature": (0.0, 45.0),
    "foot_plant_corridor_offset_cm": (-80.0, 80.0),
    "stride_alignment_angle_deg": (-45.0, 45.0),
    "front_heel_crease_margin_cm": (-80.0, 120.0),
    "release_height_pct_stature": (60.0, 140.0),
    "release_lateral_from_ankle_m": (-0.60, 1.10),
    "release_lateral_from_stump_m": (-1.80, 1.80),
    "release_extension_past_crease_m": (-1.20, 1.80),
    "tempo_stride_duration_ms": (40.0, 600.0),
    "tempo_braking_to_br_ms": (30.0, 350.0),
    "tempo_uah_to_br_whip_ms": (8.0, 180.0),
    "tempo_gather_to_whip_ratio": (0.3, 4.5),
}


def _clamp_v5_ci(key: str, lo: float, hi: float) -> Tuple[float, float]:
    bounds = V5_PHYSICAL_CI_BOUNDS.get(key)
    if bounds is None:
        return lo, hi
    lo_b, hi_b = bounds
    if lo_b is not None:
        lo = max(lo_b, lo)
        hi = max(lo_b, hi)
    if hi_b is not None:
        lo = min(hi_b, lo)
        hi = min(hi_b, hi)
    return lo, hi


def _outside_v5_bounds(key: str, value: float) -> bool:
    bounds = V5_PHYSICAL_CI_BOUNDS.get(key)
    if bounds is None:
        return False
    lo_b, hi_b = bounds
    return (lo_b is not None and value < lo_b) or (hi_b is not None and value > hi_b)


def _subframe_peak(series: np.ndarray, idx_lo: int, idx_hi: int) -> Tuple[float, float, int]:
    """Return `(peak_val, peak_frame_float, discrete_idx)` with parabolic 3-point vertex refinement."""
    n = len(series)
    lo = int(np.clip(idx_lo, 0, max(n - 1, 0)))
    hi = int(np.clip(idx_hi, lo, max(n - 1, 0)))
    sub = series[lo : hi + 1]
    if len(sub) == 0:
        return 0.0, float(lo), lo
    k_rel = int(np.argmax(sub))
    k = lo + k_rel
    val = float(series[k])
    f_pk = float(k)
    if 0 < k < n - 1:
        y0, y1, y2 = float(series[k - 1]), float(series[k]), float(series[k + 1])
        denom = y0 - 2.0 * y1 + y2
        if denom < -1e-6:
            delta = float(np.clip(0.5 * (y0 - y2) / denom, -0.5, 0.5))
            f_pk = float(k) + delta
            val = y1 - 0.25 * (y0 - y2) * delta
    return val, f_pk, k


def _peak_window_sensitivity(series: np.ndarray, lo: int, hi: int, d_lo: float, d_hi: float) -> float:
    """Largest change of the window peak when the window edges move by their event-timing sigmas (frames)."""
    base = _subframe_peak(series, lo, hi)[0]
    out = 0.0
    for dl in (-d_lo, d_lo):
        for dh in (-d_hi, d_hi):
            lo2 = int(round(lo + dl))
            hi2 = max(lo2, int(round(hi + dh)))
            out = max(out, abs(_subframe_peak(series, lo2, hi2)[0] - base))
    return out


def _peak_time_confidence_frames(
    series: np.ndarray, lo: int, hi: int, sigma_omega: float, d_lo: float, d_hi: float
) -> Optional[Tuple[float, float]]:
    """95% confidence set (first, last frame) for the time of a velocity peak, or None when the peak is not
    located inside the search window.

    A frame t stays a plausible peak time unless its value is significantly below the maximum:
    w_max - w(t) > 1.96 * sqrt(2) * sigma_omega. sqrt(2) * sigma_omega is the noise of a difference of two
    instants taken as uncorrelated, which is conservative for positively correlated pose errors, and no
    correlation time or curve shape is assumed. The hull of the plausible frames is widened by half a frame each
    side (frame quantisation). The window edges move with the event-timing sigmas (frames `d_lo`, `d_hi`), so the
    set is computed over the window widened by 1.96 of those sigmas; a set touching the widened edge means the
    maximum may lie outside the window, and the peak is then not located.
    """
    n = len(series)
    a = max(int(lo) - int(math.ceil(1.96 * max(d_lo, 0.0))), 0)
    b = min(int(hi) + int(math.ceil(1.96 * max(d_hi, 0.0))), n - 1)
    if b - a < 2:
        return None
    seg = np.asarray(series[a : b + 1], dtype=np.float64)
    if not np.all(np.isfinite(seg)):
        return None
    thr = float(np.max(seg)) - 1.96 * math.sqrt(2.0) * max(sigma_omega, 0.0)
    idx = np.nonzero(seg >= thr)[0] + a
    if int(idx[0]) <= a or int(idx[-1]) >= b:
        return None
    return float(idx[0]) - 0.5, float(idx[-1]) + 0.5


def peak_order_verdict(peaks: Sequence[SequenceSegmentPeak]) -> SequenceVerdict:
    """Hips, chest, arm order from the peak-time 95% intervals `peak_time_rel_ffc_ms +- 1.96 * timing_sigma_ms`.

    Spec 11.5: the order is called only where the intervals do not overlap. `unmeasurable` when a peak is
    suppressed; `order_not_resolvable` when a peak was not located in its window (no timing sigma) or a pair
    overlaps without any pair being clearly reversed.
    """
    by_seg = {p.segment: p for p in peaks}
    chain = [by_seg.get(s) for s in SEQUENCE_ORDER]
    if any(p is None or p.peak_dps.suppressed or p.peak_time_rel_ffc_ms is None for p in chain):
        return "unmeasurable"
    if any(p.timing_sigma_ms is None for p in chain):  # type: ignore[union-attr]
        return "order_not_resolvable"
    iv = [
        (float(p.peak_time_rel_ffc_ms) - 1.96 * float(p.timing_sigma_ms), float(p.peak_time_rel_ffc_ms) + 1.96 * float(p.timing_sigma_ms))  # type: ignore[union-attr, arg-type]
        for p in chain
    ]
    pairs = list(zip(iv[:-1], iv[1:]))
    if all(first[1] < second[0] for first, second in pairs):
        return "proximal_to_distal"
    if any(second[1] < first[0] for first, second in pairs):
        return "out_of_order"
    return "order_not_resolvable"


@dataclass
class V5DeepBiomechBundle:
    """Complete output of Studio v5 Modules 1-6 ready for FactSheet, CoachingStory, and Telemetry v2.1."""

    v5_metrics: Dict[str, MetricEstimate]
    kinematic_sequence: KinematicSequenceAnalysis
    com_braking: COMBrakingAnalysis
    head_stability: HeadStabilityAnalysis
    lead_arm: LeadArmAnalysis
    crease_tunnel: CreaseReleaseTunnelAnalysis
    tempo_rhythm: TempoRhythmAnalysis
    com_world_m: np.ndarray
    sequence_series: Dict[str, np.ndarray] = field(default_factory=dict)
    wrist_rel_speed_mps: Optional[np.ndarray] = None


def extract_and_quantify_v5_biomechanics(
    kin: KinematicsResult,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    workload: Optional[WorkloadContext] = None,
    isb: Optional[ISBAnatomyResult] = None,
    markers_world_87: Optional[np.ndarray] = None,
    interval_type: IntervalType = "analytical_uncertainty",
    dual_baseline_sin: Optional[float] = None,
    cov_world_fused: Optional[np.ndarray] = None,
    planted_feet: Optional["GroundPlaneFeet"] = None,
) -> V5DeepBiomechBundle:
    """Compute and uncertainty-gate all Studio v5 deep biomechanical modules (Modules 1-6).

    `planted_feet` (from `stage3_release_profile.cast_planted_feet`) supplies the front heel cast onto the
    calibrated pitch plane; the crease margin then no longer depends on the pose model's absolute depth.
    `isb` is accepted for interface stability; the kinematic sequence now uses SMPL segment frames.
    """
    del isb  # segment angular velocities come from 3D segment frames (N10), not ISB yaw projections
    sex = workload.sex if workload is not None else "male"
    is_female = str(sex).lower().startswith("f")
    j = kin.joints_world_smoothed
    assert j is not None, "KinematicsResult.joints_world_smoothed is required for v5 biomechanics."
    n = j.shape[0]
    fps = max(float(audit.fps), 1.0)
    is_right = kin.bowling_arm == BowlingArm.RIGHT
    sign_arm = 1.0 if is_right else -1.0
    stature_m = max(float(kin.estimated_stature_m), 1.20)

    is_dual = cal.view_class == CameraViewClass.DUAL_VIEW_FUSED
    b_sin = float(dual_baseline_sin) if dual_baseline_sin is not None else (1.0 if is_dual else 0.0)
    is_dual_orth = is_dual and (b_sin >= 0.45)
    R_w2c = np.asarray(cal.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
    unc_arr = kin.joint_uncertainties_array if kin.joint_uncertainties_array is not None else np.full((n, 24), 0.035)
    focal_rel = float(cal.focal_sigma_rel or 0.0)
    # Scale error of metre values: the calibration's focal uncertainty when metric-calibrated, otherwise the
    # pose model's own metric scale with the assumed UNCALIBRATED_SCALE_REL.
    scale_rel = focal_rel if cal.is_metric_calibrated else UNCALIBRATED_SCALE_REL
    heading_rad = math.radians(max(float(cal.heading_sigma_deg), 0.0))
    gravity_rad = math.radians(max(float(cal.gravity_sigma_deg), 0.0))

    az = abs(cal.azimuth_deg) % 360.0
    az = 360.0 - az if az > 180.0 else az
    sin_side = abs(math.sin(math.radians(az)))
    cos_rear = abs(math.cos(math.radians(az)))

    f_hip_i = JOINT_IDX["lhip" if is_right else "rhip"]
    f_ank_i = JOINT_IDX["lank" if is_right else "rank"]
    r_ank_i = JOINT_IDX["rank" if is_right else "lank"]
    b_sho_i = JOINT_IDX["rsho" if is_right else "lsho"]
    b_elb_i = JOINT_IDX["relb" if is_right else "lelb"]
    b_wri_i = JOINT_IDX["rwri" if is_right else "lwri"]
    b_han_i = JOINT_IDX["rhan" if is_right else "lhan"]
    nb_sho_i = JOINT_IDX["lsho" if is_right else "rsho"]
    nb_elb_i = JOINT_IDX["lelb" if is_right else "relb"]
    pelv_i, neck_i, head_i = JOINT_IDX["pelv"], JOINT_IDX["neck"], JOINT_IDX["head"]
    spi1_i, spi2_i = JOINT_IDX["spi1"], JOINT_IDX["spi2"]
    lhip_i, rhip_i = JOINT_IDX["lhip"], JOINT_IDX["rhip"]
    lsho_i, rsho_i = JOINT_IDX["lsho"], JOINT_IDX["rsho"]

    bfc_f, ffc_f, br_f = events.bfc.frame_float, events.ffc.frame_float, events.br.frame_float
    i_bfc = int(np.clip(round(bfc_f), 0, n - 1))
    i_ffc = int(np.clip(round(ffc_f), i_bfc, n - 1))
    i_br = int(np.clip(round(br_f), i_ffc, n - 1))
    s_bfc_s = float(events.bfc.timing_uncertainty_ms) / 1000.0
    s_ffc_s = float(events.ffc.timing_uncertainty_ms) / 1000.0
    s_br_s = float(events.br.timing_uncertainty_ms) / 1000.0
    frames_idx = np.arange(n, dtype=np.float64)

    def _touches_long_gap(anchors: Tuple[str, ...]) -> bool:
        lg = kin.long_gap_mask
        if lg is None:
            return False
        ev_map = {"bfc": events.bfc, "ffc": events.ffc, "br": events.br}
        return any(
            bool(np.any(lg[max(0, ev_map[a].frame_idx - 1) : min(n, ev_map[a].frame_idx + 2)])) for a in anchors if a in ev_map
        )

    def _at(series: np.ndarray, f_fl: float) -> float:
        return float(np.interp(f_fl, frames_idx, series))

    def _rate(series: np.ndarray, f_fl: float) -> float:
        """|d series / dt| at a fractional frame (per second)."""
        return abs(_at(np.gradient(np.asarray(series, dtype=np.float64)) * fps, f_fl))

    def _cov(ji: int, f_fl: float) -> np.ndarray:
        idx = int(np.clip(round(f_fl), 0, n - 1))
        if cov_world_fused is not None and cov_world_fused.shape[:2] == (n, 24):
            return cov_world_fused[idx, ji]
        return joint_world_cov(R_w2c, float(_interp_frame(unc_arr[:, ji], f_fl)), is_dual_orth)

    def _cov_epi(ji: int, f_fl: float) -> np.ndarray:
        # Isotropic (image-plane-like) part of the joint covariance; the remainder is the depth excess.
        return split_covariance(_cov(ji, f_fl))[0]

    def _pt(ji: int, f_fl: float) -> np.ndarray:
        return _interp_frame(j[:, ji], f_fl)

    def _var_fn(func: Callable[[np.ndarray], float], j_ids: List[int], f_fl: float, epi: bool = False) -> float:
        pts = np.stack([_pt(ji, f_fl) for ji in j_ids], axis=0)
        g = _fd_grad(func, pts)
        v = 0.0
        for k_i, ji in enumerate(j_ids):
            c_mat = _cov_epi(ji, f_fl) if epi else _cov(ji, f_fl)
            v += float(g[k_i] @ c_mat @ g[k_i])
        return max(v, 0.0)

    def _var_diff_fn(func: Callable[[np.ndarray], float], j_ids: List[int], f1: float, f2: float, epi: bool = False) -> float:
        # Errors at the two instants are taken as uncorrelated: conservative for positively correlated errors.
        return _var_fn(func, j_ids, f1, epi) + _var_fn(func, j_ids, f2, epi)

    def _psd_sqrt(C: np.ndarray) -> np.ndarray:
        sym = 0.5 * (C + C.T)
        ev_c, evec = np.linalg.eigh(sym)
        return (evec * np.sqrt(np.maximum(ev_c, 0.0))) @ evec.T

    def _make_est(
        key: str,
        label: str,
        unit: str,
        raw_val: Optional[float],
        sig_pose: float,
        sig_epi: float,
        sig_temp: float,
        sig_cal: float,
        sig_scale: float,
        plane_type: str,
        sup_thresh: float,
        def_note: str,
        ref_text: str,
        source: str,
        in_frame_ok: bool = True,
        max_j_unc: float = 0.04,
        anchors: Tuple[str, ...] = ("br",),
        extra_suppress: Optional[str] = None,
    ) -> MetricEstimate:
        sig_proj = math.sqrt(max(sig_pose**2 - sig_epi**2, 0.0))
        # Clip-specific analytical sigma decides suppression; the literature floor is added afterwards.
        sig_clip = math.sqrt(sig_pose**2 + sig_temp**2 + sig_cal**2 + sig_scale**2)
        sig_tot = apply_accuracy_floor(key, sig_clip)[0]
        view_grade = _view_grade_from_geometry(
            plane_type=plane_type,
            az_deg=cal.azimuth_deg,
            el_deg=cal.elevation_deg,
            is_dual_fused=is_dual_orth,
            is_metric_cal=cal.is_metric_calibrated,
            dual_baseline_sin=b_sin if is_dual else 1.0,
        )
        ev_map = {"bfc": events.bfc, "ffc": events.ffc, "br": events.br}
        min_conf = min(ev_map[a].confidence for a in anchors if a in ev_map) if anchors else 1.0

        reason: Optional[str] = None
        if not events.is_complete_delivery:
            reason = "Suppressed: clip did not contain a verified high-speed overhead ball release."
        elif raw_val is None or not math.isfinite(raw_val):
            reason = "Suppressed: required anatomical landmarks were missing or non-finite."
        elif extra_suppress is not None:
            reason = extra_suppress
        elif min_conf < 0.30:
            reason = f"Suppressed: anchor event detection confidence too low ({min_conf:.2f}; required foot cropped or boundary hit)."
        elif not in_frame_ok:
            reason = "Suppressed: required anatomical landmarks stepped outside the camera frame."
        elif _touches_long_gap(anchors):
            reason = "The bowler was not tracked around this moment (the pose was filled in across a long gap)."
        elif max_j_unc > 0.165:
            reason = f"Suppressed: high 3D joint localization uncertainty ({max_j_unc:.2f} m) due to occlusion or blur."
        elif view_grade == ObservabilityGrade.UNMEASURABLE:
            needed = (
                "side-on (~90 deg)" if plane_type in ("sagittal", "velocity_high", "metric_scale")
                else ("behind-the-bowler (~0 deg)" if plane_type == "coronal" else "45 deg open-side or dual-phone")
            )
            reason = f"Suppressed: camera angle ({cal.azimuth_deg:.0f} deg) cannot reliably resolve {plane_type} kinematics; film from a {needed} view."
        elif sig_clip > sup_thresh:
            reason = f"Suppressed: total 1-sigma uncertainty (+-{sig_clip:.1f} {unit}) exceeds reliability limit ({sup_thresh:.1f} {unit})."
        elif _outside_v5_bounds(key, float(raw_val)):
            reason = (
                f"Suppressed: the measured value ({float(raw_val):.2f} {unit}) is outside the physically possible range, "
                "so the pose is not reliable at this instant."
            )

        common = dict(
            key=key,
            label=label,
            unit=unit,
            interval_type=interval_type,
            **uncertainty_fields(key, sig_clip),
            sigma_projective=round(sig_proj, 2),
            sigma_temporal=round(sig_temp, 2),
            sigma_epistemic=round(sig_epi, 2),
            sigma_calibration=round(sig_cal, 2),
            definition_note=def_note,
            empirical_reference=ref_text,
            literature_source=source,
        )
        if reason is not None or raw_val is None:
            return MetricEstimate(
                value=None,
                ci_low=None,
                ci_high=None,
                observability=ObservabilityGrade.UNMEASURABLE,
                suppressed=True,
                suppression_reason=reason,
                **common,
            )

        v = float(raw_val)
        ci_lo, ci_hi = _clamp_v5_ci(key, v - 1.96 * sig_tot, v + 1.96 * sig_tot)
        v_r = round(v, 2)
        return MetricEstimate(
            value=v_r,
            ci_low=min(round(ci_lo, 2), v_r),
            ci_high=max(round(ci_hi, 2), v_r),
            observability=grade_for_sigma(key, sig_tot, view_grade, audit.blur_grade, unit),
            suppressed=False,
            suppression_reason=None,
            **common,
        )

    v5_metrics: Dict[str, MetricEstimate] = {}
    in_fr = kin.metric_joints_in_frame
    ankle_ffc_vis = in_fr.get("front_knee_ffc_deg", True)
    ankle_br_vis = in_fr.get("release_height_m", True)
    stride_vis = in_fr.get("stride_length_pct_stature", True)

    # =========================================================================
    # MODULE 1: Kinematic sequence from true 3D segment angular velocities (N10)
    # =========================================================================
    j_trunk = smooth_trajectory(j, fps=fps, cutoff_hz=min(10.0, 0.30 * fps))
    mid_hip = 0.5 * (j_trunk[:, lhip_i] + j_trunk[:, rhip_i])
    # Pelvis frame: lateral = right hip - left hip, superior = mid-hip -> lowest spine joint.
    _, pelv_long, span_ax = segment_long_axis_angular_velocity_dps(
        j_trunk[:, rhip_i] - j_trunk[:, lhip_i], j_trunk[:, spi1_i] - mid_hip, fps, window_s=0.055
    )
    # Thorax frame: lateral = right shoulder - left shoulder, superior = mid-thorax spine joint -> neck.
    _, thor_long, _ = segment_long_axis_angular_velocity_dps(
        j_trunk[:, rsho_i] - j_trunk[:, lsho_i], j_trunk[:, neck_i] - j_trunk[:, spi2_i], fps, window_s=0.055
    )
    # Positive = turning from side-on toward front-on for this bowling arm.
    pelvis_omega_dps = sign_arm * pelv_long
    thorax_omega_dps = sign_arm * thor_long
    arm_omega_dps = np.asarray(kin.series["bowling_arm_omega_dps"], dtype=np.float64)
    span_arm = max(kin.savgol_window_s, 2.0 / fps)
    # Hand speed about the shoulder: 3D swing rate of the shoulder -> hand line. Differences only, so whole-body
    # translation cancels; an uncompensated camera rotation still adds directly.
    hand_omega_dps, span_hand = chord_swing_rate_dps(j[:, b_sho_i], j[:, b_han_i], fps, window_s=0.05)
    d_hand = j[:, b_han_i] - j[:, b_sho_i]
    d_vel, _ = savgol_derivative(d_hand, fps, 0.05)
    wrist_rel_speed_mps = np.linalg.norm(d_vel, axis=1)

    # Search propulsive uncoiling window [FFC - 45 ms, BR + 15 ms] (avoids counter-rotation wiggles near BFC)
    i_seq_prox_lo = int(np.clip(max(i_bfc + 1, round(ffc_f - 0.045 * fps)), 0, n - 1))
    i_seq_prox_hi = int(np.clip(math.ceil(br_f + 0.015 * fps), i_seq_prox_lo, n - 1))
    i_seq_dist_lo = i_ffc
    i_seq_dist_hi = int(np.clip(math.ceil(br_f + 0.020 * fps), i_seq_dist_lo, n - 1))

    pk_pelv, f_pk_pelv, _ = _subframe_peak(pelvis_omega_dps, i_seq_prox_lo, i_seq_prox_hi)
    pk_thor, f_pk_thor, _ = _subframe_peak(thorax_omega_dps, i_seq_prox_lo, i_seq_prox_hi)
    pk_arm, f_pk_arm, _ = _subframe_peak(arm_omega_dps, i_seq_dist_lo, i_seq_dist_hi)
    pk_wri, f_pk_wri, _ = _subframe_peak(hand_omega_dps, i_seq_dist_lo, i_seq_dist_hi)

    seq_gate_msg: Optional[str] = None
    if audit.timebase_unreliable:
        seq_gate_msg = f"Suppressed: video timebase is unreliable ({audit.timebase_status}); kinematic sequence velocity peaks require verified frame timing."
    elif fps < 90.0:
        seq_gate_msg = f"Suppressed: effective rate is {fps:.1f} fps; telling apart the order of hip, chest and arm peaks needs at least 100 fps slow motion."

    def _axial_angle_sigma_deg(l_i: int, r_i: int, lo_i: int, hi_i: int, f_fl: float, epi: bool = False) -> float:
        """Sigma of a segment's rotation about its long axis, from the two lateral points (FD Jacobian).

        The angle is measured in the segment's transverse plane with a basis frozen at `f_fl`, so only the
        lateral points' errors perpendicular to the long axis enter.
        """
        m = _pt(r_i, f_fl) - _pt(l_i, f_fl)
        s = _pt(hi_i, f_fl) - _pt(lo_i, f_fl)
        z0 = m / max(float(np.linalg.norm(m)), 1e-9)
        y0 = s - float(np.dot(s, z0)) * z0
        y0 = y0 / max(float(np.linalg.norm(y0)), 1e-9)
        x0 = np.cross(y0, z0)

        def _fn(p: np.ndarray) -> float:
            d = p[1] - p[0]
            return float(math.degrees(math.atan2(float(np.dot(d, x0)), float(np.dot(d, z0)))))

        return math.sqrt(_var_fn(_fn, [l_i, r_i], f_fl, epi))

    def _direction_sigma_deg(p_i: int, d_i: int, f_fl: float, epi: bool = False) -> float:
        """Per-axis sigma (deg) of the direction of the line p -> d: errors perpendicular to it over its length."""
        d = _pt(d_i, f_fl) - _pt(p_i, f_fl)
        L = max(float(np.linalg.norm(d)), 0.05)
        u = d / L
        P = np.eye(3) - np.outer(u, u)
        c = (_cov_epi(p_i, f_fl) + _cov_epi(d_i, f_fl)) if epi else (_cov(p_i, f_fl) + _cov(d_i, f_fl))
        return math.degrees(math.sqrt(max(0.5 * float(np.trace(P @ c @ P)), 0.0)) / L)

    g_ax = angular_rate_noise_gain(span_ax, fps)
    g_arm = angular_rate_noise_gain(span_arm, fps)
    g_hand = angular_rate_noise_gain(span_hand, fps)
    sig_pk_pelv = g_ax * _axial_angle_sigma_deg(lhip_i, rhip_i, pelv_i, spi1_i, f_pk_pelv)
    sig_pk_pelv_epi = g_ax * _axial_angle_sigma_deg(lhip_i, rhip_i, pelv_i, spi1_i, f_pk_pelv, epi=True)
    sig_pk_thor = g_ax * _axial_angle_sigma_deg(lsho_i, rsho_i, spi2_i, neck_i, f_pk_thor)
    sig_pk_thor_epi = g_ax * _axial_angle_sigma_deg(lsho_i, rsho_i, spi2_i, neck_i, f_pk_thor, epi=True)
    sig_pk_arm = g_arm * _direction_sigma_deg(b_sho_i, b_elb_i, f_pk_arm)
    sig_pk_arm_epi = g_arm * _direction_sigma_deg(b_sho_i, b_elb_i, f_pk_arm, epi=True)
    sig_pk_wri = g_hand * _direction_sigma_deg(b_sho_i, b_han_i, f_pk_wri)
    sig_pk_wri_epi = g_hand * _direction_sigma_deg(b_sho_i, b_han_i, f_pk_wri, epi=True)
    # Event-timing effect on a peak: the search window edges move with the event sigmas.
    d_ffc_fr, d_br_fr = s_ffc_s * fps, s_br_s * fps
    t_pelv = _peak_window_sensitivity(pelvis_omega_dps, i_seq_prox_lo, i_seq_prox_hi, d_ffc_fr, d_br_fr)
    t_thor = _peak_window_sensitivity(thorax_omega_dps, i_seq_prox_lo, i_seq_prox_hi, d_ffc_fr, d_br_fr)
    t_arm = _peak_window_sensitivity(arm_omega_dps, i_seq_dist_lo, i_seq_dist_hi, d_ffc_fr, d_br_fr)
    t_wri = _peak_window_sensitivity(hand_omega_dps, i_seq_dist_lo, i_seq_dist_hi, d_ffc_fr, d_br_fr)

    me_pelv_pk = _make_est(
        "seq_pelvis_peak_dps", "Peak pelvis rotation speed", "deg/s", pk_pelv,
        sig_pk_pelv, sig_pk_pelv_epi, t_pelv, 0.0, 0.0,
        "transverse", 380.0,
        "Peak angular velocity of the pelvis segment frame about its own long axis (3D segment frame from the hips "
        "and lowest spine joint, Savitzky-Golay ~55 ms) during [FFC - 45 ms, BR + 15 ms], positive toward front-on.",
        NO_REFERENCE_TEXT,
        "Ferdinands et al. (2013); Putnam (1993)",
        in_frame_ok=in_fr.get("pelvis_alignment_bfc_deg", True),
        anchors=("bfc", "ffc"),
        extra_suppress=seq_gate_msg,
    )
    me_thor_pk = _make_est(
        "seq_thorax_peak_dps", "Peak chest rotation speed", "deg/s", pk_thor,
        sig_pk_thor, sig_pk_thor_epi, t_thor, 0.0, 0.0,
        "transverse", 420.0,
        "Peak angular velocity of the thorax segment frame about its own long axis (3D frame from the shoulders, "
        "mid-thorax spine joint and neck) during [FFC - 45 ms, BR + 15 ms], positive toward front-on.",
        NO_REFERENCE_TEXT,
        "Ferdinands et al. (2013); Worthington et al. (2013)",
        in_frame_ok=in_fr.get("shoulder_alignment_bfc_deg", True),
        anchors=("ffc", "br"),
        extra_suppress=seq_gate_msg,
    )
    me_arm_pk = _make_est(
        "seq_arm_peak_dps", "Peak upper-arm swing speed", "deg/s", pk_arm,
        sig_pk_arm, sig_pk_arm_epi, t_arm, 0.0, 0.0,
        "velocity_high", 450.0,
        "Peak 3D swing rate |u x du/dt| of the bowling upper arm (shoulder -> elbow direction) during [FFC, BR + 20 ms].",
        NO_REFERENCE_TEXT,
        "Worthington et al. (2013); Ferdinands et al. (2013)",
        in_frame_ok=in_fr.get("peak_arm_angular_vel_dps", True),
        anchors=("ffc", "br"),
        extra_suppress=seq_gate_msg,
    )
    me_wri_pk = _make_est(
        "seq_wrist_whip_peak_dps", "Hand speed about the shoulder (peak)", "deg/s", pk_wri,
        sig_pk_wri, sig_pk_wri_epi, t_wri, 0.0, 0.0,
        "velocity_high", 580.0,
        "Peak 3D swing rate of the shoulder -> hand line during [FFC, BR + 20 ms]. With a straight arm this is "
        "the same lever as the upper arm, so it is not a separate body segment.",
        NO_REFERENCE_TEXT,
        "Putnam (1993)",
        in_frame_ok=in_fr.get("peak_arm_angular_vel_dps", True),
        anchors=("ffc", "br"),
        extra_suppress=seq_gate_msg,
    )

    times_s = np.asarray(audit.frame_times_s, dtype=np.float64) if len(audit.frame_times_s) == n else frames_idx / fps

    def _t_ms(f_fl: float) -> float:
        return 1000.0 * _at(times_s, f_fl)

    t_pelv_ffc = _t_ms(f_pk_pelv) - _t_ms(ffc_f)
    t_thor_ffc = _t_ms(f_pk_thor) - _t_ms(ffc_f)
    t_arm_ffc = _t_ms(f_pk_arm) - _t_ms(ffc_f)
    t_wri_ffc = _t_ms(f_pk_wri) - _t_ms(ffc_f)
    t_pelv_br = _t_ms(f_pk_pelv) - _t_ms(br_f)
    t_thor_br = _t_ms(f_pk_thor) - _t_ms(br_f)
    t_arm_br = _t_ms(f_pk_arm) - _t_ms(br_f)
    t_wri_br = _t_ms(f_pk_wri) - _t_ms(br_f)

    def _timing_sigma_ms(series: np.ndarray, lo: int, hi: int, sig_omega: float, f_pk: float) -> Optional[float]:
        """Symmetric 1-sigma that makes peak +- 1.96 sigma contain the peak-time confidence set; None when the
        peak is not located inside its window."""
        cs = _peak_time_confidence_frames(series, lo, hi, sig_omega, d_ffc_fr, d_br_fr)
        if cs is None:
            return None
        t_pk = _t_ms(f_pk)
        return max(t_pk - _t_ms(cs[0]), _t_ms(cs[1]) - t_pk, 0.0) / 1.96

    s_t_pelv = _timing_sigma_ms(pelvis_omega_dps, i_seq_prox_lo, i_seq_prox_hi, sig_pk_pelv, f_pk_pelv)
    s_t_thor = _timing_sigma_ms(thorax_omega_dps, i_seq_prox_lo, i_seq_prox_hi, sig_pk_thor, f_pk_thor)
    s_t_arm = _timing_sigma_ms(arm_omega_dps, i_seq_dist_lo, i_seq_dist_hi, sig_pk_arm, f_pk_arm)
    s_t_wri = _timing_sigma_ms(hand_omega_dps, i_seq_dist_lo, i_seq_dist_hi, sig_pk_wri, f_pk_wri)

    def _lag_withheld(key: str, label: str, lag: float, plane: str, def_note: str, source: str) -> MetricEstimate:
        return _make_est(
            key, label, "ms", lag, 0.0, 0.0, 0.0, 0.0, 0.0, plane, 250.0,
            def_note + " Never reported as a number: " + SEQUENCE_LAG_REASON.lower() + ".",
            NO_REFERENCE_TEXT, source, anchors=("ffc", "br"), extra_suppress=SEQUENCE_LAG_REASON + ".",
        )

    me_lag_pt = _lag_withheld(
        "seq_pelvis_to_thorax_lag_ms", "Pelvis-to-chest peak timing gap", t_thor_ffc - t_pelv_ffc, "transverse",
        "Time from peak pelvis rotation speed to peak chest rotation speed (+ = pelvis first).",
        "Ferdinands et al. (2013); Putnam (1993)",
    )
    me_lag_ta = _lag_withheld(
        "seq_thorax_to_arm_lag_ms", "Chest-to-arm peak timing gap", t_arm_ffc - t_thor_ffc, "velocity_high",
        "Time from peak chest rotation speed to peak upper-arm swing speed (+ = chest first).",
        "Worthington et al. (2013); Ferdinands et al. (2013)",
    )
    me_lag_aw = _lag_withheld(
        "seq_arm_to_wrist_lag_ms", "Arm-to-hand peak timing gap", t_wri_ffc - t_arm_ffc, "velocity_high",
        "Time from peak upper-arm swing speed to peak hand speed about the shoulder.",
        "Putnam (1993)",
    )

    whip_gain = pk_arm / max(pk_thor, 1.0)
    sig_gain = abs(whip_gain) * math.hypot(sig_pk_arm / max(pk_arm, 1.0), sig_pk_thor / max(pk_thor, 1.0))
    whip_gain_gate = seq_gate_msg if seq_gate_msg else ("Suppressed: requires both chest rotation and upper-arm swing to be observable." if (me_thor_pk.suppressed or me_arm_pk.suppressed) else None)
    me_whip_gain = _make_est(
        "seq_whip_gain_arm_over_thorax", "Arm-to-chest speed ratio", "ratio", whip_gain,
        sig_gain, sig_gain, 0.0, 0.0, 0.0,
        "velocity_high", 1.35,
        "Peak upper-arm swing speed divided by peak chest rotation speed (both 3D angular velocities).",
        NO_REFERENCE_TEXT,
        "Putnam (1993); Ferdinands et al. (2013)",
        anchors=("ffc", "br"),
        extra_suppress=whip_gain_gate,
    )

    pelv_at_br = _at(pelvis_omega_dps, br_f)
    pelv_decel_pct = float(100.0 * (pk_pelv - pelv_at_br) / max(pk_pelv, 1.0))
    # decel = 100 (1 - w_br / w_pk): sigma^2 = (100 / w_pk)^2 (s_br^2 + (w_br / w_pk)^2 s_pk^2)
    sig_pelv_br = g_ax * _axial_angle_sigma_deg(lhip_i, rhip_i, pelv_i, spi1_i, br_f)
    sig_decel = (100.0 / max(pk_pelv, 1.0)) * math.hypot(sig_pelv_br, (pelv_at_br / max(pk_pelv, 1.0)) * sig_pk_pelv)
    sig_decel_temp = 100.0 * _rate(pelvis_omega_dps, br_f) * s_br_s / max(pk_pelv, 1.0)
    pelv_decel_gate = seq_gate_msg
    if pelv_decel_gate is None and me_pelv_pk.suppressed:
        pelv_decel_gate = "Suppressed: pelvis rotation peak is unobservable from this camera angle."
    me_pelv_decel = _make_est(
        "seq_pelvis_braking_decel_pct", "Pelvis slowing before release", "%", pelv_decel_pct,
        sig_decel, sig_decel, sig_decel_temp, 0.0, 0.0,
        "transverse", 48.0,
        "Percentage drop in pelvis rotation speed (about its own long axis) from its peak to ball release.",
        NO_REFERENCE_TEXT,
        "Putnam (1993); Ferdinands et al. (2013)",
        anchors=("ffc", "br"),
        extra_suppress=pelv_decel_gate,
    )

    seg_peaks = [
        SequenceSegmentPeak(
            segment="pelvis", label_plain="Hips (pelvis)", peak_dps=me_pelv_pk,
            peak_time_rel_ffc_ms=None if me_pelv_pk.suppressed else round(t_pelv_ffc, 1),
            peak_time_rel_br_ms=None if me_pelv_pk.suppressed else round(t_pelv_br, 1),
            timing_sigma_ms=None if s_t_pelv is None else round(s_t_pelv, 1),
        ),
        SequenceSegmentPeak(
            segment="thorax", label_plain="Chest (thorax)", peak_dps=me_thor_pk,
            peak_time_rel_ffc_ms=None if me_thor_pk.suppressed else round(t_thor_ffc, 1),
            peak_time_rel_br_ms=None if me_thor_pk.suppressed else round(t_thor_br, 1),
            timing_sigma_ms=None if s_t_thor is None else round(s_t_thor, 1),
        ),
        SequenceSegmentPeak(
            segment="bowling_arm", label_plain="Upper arm", peak_dps=me_arm_pk,
            peak_time_rel_ffc_ms=None if me_arm_pk.suppressed else round(t_arm_ffc, 1),
            peak_time_rel_br_ms=None if me_arm_pk.suppressed else round(t_arm_br, 1),
            timing_sigma_ms=None if s_t_arm is None else round(s_t_arm, 1),
        ),
        SequenceSegmentPeak(
            segment="wrist_whip", label_plain="Hand about the shoulder", peak_dps=me_wri_pk,
            peak_time_rel_ffc_ms=None if me_wri_pk.suppressed else round(t_wri_ffc, 1),
            peak_time_rel_br_ms=None if me_wri_pk.suppressed else round(t_wri_br, 1),
            timing_sigma_ms=None if s_t_wri is None else round(s_t_wri, 1),
        ),
    ]
    # Order only from non-overlapping peak-time intervals (spec 11.5, N5); the gaps themselves are withheld.
    seq_verdict: SequenceVerdict = (
        "unmeasurable" if (not events.is_complete_delivery or seq_gate_msg is not None) else peak_order_verdict(seg_peaks)
    )
    seq_lbl, seq_sum = SEQUENCE_VERDICT_TEXT[seq_verdict]
    if seq_verdict == "unmeasurable" and not events.is_complete_delivery:
        seq_sum = "No complete overhead release was seen, so the order of peaks was not worked out."

    kin_seq_obj = KinematicSequenceAnalysis(
        verdict=seq_verdict,
        verdict_label_plain=seq_lbl,
        summary_plain=seq_sum,
        segments=seg_peaks,
        pelvis_to_thorax_lag_ms=me_lag_pt,
        thorax_to_arm_lag_ms=me_lag_ta,
        arm_to_wrist_lag_ms=me_lag_aw,
        whip_gain_arm_over_thorax=me_whip_gain,
        pelvis_braking_decel_pct=me_pelv_decel,
    )
    for me in (me_pelv_pk, me_thor_pk, me_arm_pk, me_wri_pk, me_lag_pt, me_lag_ta, me_lag_aw, me_whip_gain, me_pelv_decel):
        v5_metrics[me.key] = me

    # =========================================================================
    # MODULE 2: 3D Center of Mass (COM) & braking
    # =========================================================================
    alpha_com = get_de_leva_smpl24_weights(sex)
    com_raw = compute_3d_com_trajectory(j, sex=sex)
    com_sm = smooth_trajectory(com_raw[:, None, :], fps=fps, cutoff_hz=min(12.0, 0.32 * fps))[:, 0, :]
    com_vx, span_com = savgol_derivative(com_sm[:, 0], fps, 0.065)
    g_com = savgol_derivative_noise_gain(span_com, fps)

    def _com_cov(f_fl: float, epi: bool = False) -> np.ndarray:
        # Fully correlated bound: Var(sum w_j e_j) <= (sum w_j sqrt(C_j))^2, no assumed correlation coefficient.
        sqrt_sum = np.zeros((3, 3), dtype=np.float64)
        for j_i in range(24):
            w_j = float(alpha_com[j_i])
            if abs(w_j) < 1e-9:
                continue
            cj = _cov_epi(j_i, f_fl) if epi else _cov(j_i, f_fl)
            sqrt_sum += w_j * _psd_sqrt(cj)
        return sqrt_sum @ sqrt_sum.T

    c_com_ffc = _com_cov(ffc_f, epi=False)
    c_com_ffc_epi = _com_cov(ffc_f, epi=True)
    c_com_br = _com_cov(br_f, epi=False)
    c_com_br_epi = _com_cov(br_f, epi=True)

    vx_ffc = _at(com_vx, ffc_f)
    vx_br = _at(com_vx, br_f)
    delta_vx = vx_ffc - vx_br
    brake_eff_pct = 100.0 * delta_vx / max(vx_ffc, 1e-3)

    sig_vx_ffc = g_com * math.sqrt(max(float(c_com_ffc[0, 0]), 0.0))
    sig_vx_ffc_epi = g_com * math.sqrt(max(float(c_com_ffc_epi[0, 0]), 0.0))
    sig_vx_br = g_com * math.sqrt(max(float(c_com_br[0, 0]), 0.0))
    sig_vx_br_epi = g_com * math.sqrt(max(float(c_com_br_epi[0, 0]), 0.0))
    sig_dvx = math.hypot(sig_vx_ffc, sig_vx_br)
    sig_dvx_epi = math.hypot(sig_vx_ffc_epi, sig_vx_br_epi)
    temp_vx_ffc = _rate(com_vx, ffc_f) * s_ffc_s
    temp_vx_br = _rate(com_vx, br_f) * s_br_s
    temp_dvx = math.hypot(temp_vx_ffc, temp_vx_br)

    trans_gate_msg: Optional[str] = None
    if audit.timebase_unreliable:
        trans_gate_msg = f"Suppressed: video timebase is unreliable ({audit.timebase_status}); COM velocities require verified timing."
    elif cal.is_panning_camera or not cal.is_metric_calibrated:
        trans_gate_msg = "Suppressed: metric COM horizontal speed requires a static camera with calibrated pitch markings or stumps."

    brake_gate_msg = trans_gate_msg
    if brake_gate_msg is None and fps < 55.0:
        brake_gate_msg = f"Suppressed: effective rate ({fps:.1f} fps) is too slow to resolve FFC->BR COM braking deceleration; record at >=60-240 fps."

    eff_gate_msg: Optional[str] = None
    if audit.timebase_unreliable:
        eff_gate_msg = f"Suppressed: unreliable video timebase ({audit.timebase_status})."
    elif cal.is_panning_camera:
        eff_gate_msg = "Suppressed: camera panning corrupts horizontal COM deceleration ratios."
    elif fps < 55.0:
        eff_gate_msg = f"Suppressed: COM braking efficiency requires >=60 fps (got {fps:.1f} fps)."
    elif vx_ffc < 1.8:
        eff_gate_msg = "Suppressed: forward COM velocity at FFC was too small to compute a meaningful braking percentage."

    me_com_ffc = _make_est(
        "com_ffc_speed_mps", "Body (centre of mass) speed at front-foot landing", "m/s", vx_ffc,
        sig_vx_ffc, sig_vx_ffc_epi, temp_vx_ffc, scale_rel * abs(vx_ffc), 0.0,
        "metric_scale", 1.25,
        "14-segment de Leva (1996) whole-body centre of mass horizontal speed (+X) at front-foot contact.",
        NO_REFERENCE_TEXT,
        "de Leva (1996); Worthington et al. (2013)",
        in_frame_ok=(ankle_ffc_vis and stride_vis),
        anchors=("ffc",),
        extra_suppress=trans_gate_msg,
    )
    me_com_br = _make_est(
        "com_br_speed_mps", "Body (centre of mass) speed at release", "m/s", vx_br,
        sig_vx_br, sig_vx_br_epi, temp_vx_br, scale_rel * abs(vx_br), 0.0,
        "metric_scale", 1.25,
        "14-segment whole-body centre of mass horizontal speed (+X) at ball release.",
        NO_REFERENCE_TEXT,
        "de Leva (1996); King et al. (2016)",
        in_frame_ok=ankle_br_vis,
        anchors=("br",),
        extra_suppress=trans_gate_msg,
    )
    me_com_dvx = _make_est(
        "com_braking_delta_vx_mps", "Body speed lost from front-foot landing to release", "m/s", delta_vx,
        sig_dvx, sig_dvx_epi, temp_dvx, scale_rel * abs(delta_vx), 0.0,
        "metric_scale", 1.35,
        "Horizontal centre of mass velocity change v_x(FFC) - v_x(BR). A velocity change, not an impulse.",
        NO_REFERENCE_TEXT,
        "Worthington et al. (2013); King, Worthington, & Ranson (2016)",
        in_frame_ok=(ankle_ffc_vis and ankle_br_vis),
        anchors=("ffc", "br"),
        extra_suppress=brake_gate_msg,
    )
    # eff = 100 dv / v_ffc; the scale cancels in the ratio, so no calibration term.
    sig_eff = 100.0 * sig_dvx / max(abs(vx_ffc), 1e-3)
    me_com_eff = _make_est(
        "com_braking_efficiency_pct", "Share of body speed checked by the front leg", "%", brake_eff_pct,
        sig_eff, 100.0 * sig_dvx_epi / max(abs(vx_ffc), 1e-3), 100.0 * temp_dvx / max(abs(vx_ffc), 1e-3), 0.0, 0.0,
        "sagittal", 24.0,
        "Percentage of front-foot-landing horizontal centre of mass speed lost between front-foot landing and release.",
        NO_REFERENCE_TEXT,
        "Worthington et al. (2013); King et al. (2016)",
        in_frame_ok=(ankle_ffc_vis and ankle_br_vis),
        anchors=("ffc", "br"),
        extra_suppress=eff_gate_msg,
    )

    # Local-ground dimensionless COM vertical sink (% stature)
    y_g_bfc = _at(j[:, r_ank_i, 1], bfc_f)
    local_f_ank_y = j[i_ffc : i_br + 1, f_ank_i, 1]
    y_g_ffc_br = float(np.percentile(local_f_ank_y, 10)) if len(local_f_ank_y) > 0 else float(j[i_br, f_ank_i, 1])
    h_com_bfc = _at(com_sm[:, 1], bfc_f) - y_g_bfc
    i_trough = i_ffc + int(np.argmin(com_sm[i_ffc : i_br + 1, 1]))
    h_com_min = float(com_sm[i_trough, 1]) - y_g_ffc_br
    com_sink_pct = 100.0 * (h_com_bfc - h_com_min) / stature_m
    sig_sink_pct = 100.0 * math.sqrt(max(float(c_com_ffc[1, 1] + _cov(f_ank_i, ffc_f)[1, 1]), 0.0)) / stature_m
    sig_sink_temp = 100.0 * _rate(com_sm[:, 1], bfc_f) * s_bfc_s / stature_m
    # A gravity-axis error tilts "vertical": a height difference between points d metres apart horizontally
    # changes by about d * sigma_g (rad).
    d_sink_h = float(np.linalg.norm((com_sm[i_trough] - _interp_frame(com_sm, bfc_f))[[0, 2]]))
    sig_sink_cal = 100.0 * d_sink_h * gravity_rad / stature_m
    sink_gate = "Suppressed: uncalibrated torso-only gravity (>6.5 deg) prevents vertical COM sink accuracy." if (not cal.is_intrinsics_calibrated and cal.gravity_sigma_deg > 6.5) else None
    me_com_sink = _make_est(
        "com_vertical_sink_pct_stature", "Body (centre of mass) drop from back-foot landing", "% stature", com_sink_pct,
        sig_sink_pct, 0.0, sig_sink_temp, sig_sink_cal, 0.0,
        "sagittal" if sin_side >= cos_rear else "coronal", 9.5,
        "Centre of mass height drop from BFC into the [FFC, BR] trough, each above the local foot ground level (% of stature).",
        NO_REFERENCE_TEXT,
        "Felton, Worthington, & King (2019/2020)",
        in_frame_ok=(ankle_ffc_vis and stride_vis),
        anchors=("bfc", "ffc"),
        extra_suppress=sink_gate,
    )

    # Sagittal front-leg plant angle at FFC (King, Worthington & Ranson 2016)
    com_pt_ffc = _interp_frame(com_sm, ffc_f)
    f_ank_pt_ffc = _pt(f_ank_i, ffc_f)
    plant_angle_deg = math.degrees(math.atan2(f_ank_pt_ffc[0] - com_pt_ffc[0], max(com_pt_ffc[1] - f_ank_pt_ffc[1], 0.25)))

    def _fn_plant(p: np.ndarray) -> float:
        # p[0] = com, p[1] = f_ank
        return float(math.degrees(math.atan2(p[1, 0] - p[0, 0], max(p[0, 1] - p[1, 1], 0.25))))

    g_pl = _fd_grad(_fn_plant, np.stack([com_pt_ffc, f_ank_pt_ffc], axis=0))
    sig_pl_pose = math.sqrt(max(float(g_pl[0] @ c_com_ffc @ g_pl[0] + g_pl[1] @ _cov(f_ank_i, ffc_f) @ g_pl[1]), 0.0))
    sig_pl_epi = math.sqrt(max(float(g_pl[0] @ c_com_ffc_epi @ g_pl[0] + g_pl[1] @ _cov_epi(f_ank_i, ffc_f) @ g_pl[1]), 0.0))
    plant_ang_series = np.degrees(
        np.arctan2(j[:, f_ank_i, 0] - com_sm[:, 0], np.maximum(com_sm[:, 1] - j[:, f_ank_i, 1], 0.25))
    )
    sig_pl_temp = _rate(plant_ang_series, ffc_f) * s_ffc_s
    me_plant_ang = _make_est(
        "front_leg_plant_angle_ffc_deg", "Front-leg plant angle at front-foot landing", "deg", plant_angle_deg,
        sig_pl_pose, sig_pl_epi, sig_pl_temp, cal.gravity_sigma_deg, 0.0,
        "sagittal", 11.5,
        "Sagittal angle of the centre-of-mass-to-front-ankle line from vertical at FFC (King et al., 2016 style).",
        NO_REFERENCE_TEXT,
        "King, Worthington, & Ranson (2016), J. Sports Sciences",
        in_frame_ok=ankle_ffc_vis,
        anchors=("ffc",),
    )

    if not me_com_dvx.suppressed and me_com_dvx.value is not None and not me_com_eff.suppressed and me_com_eff.value is not None:
        com_sum = (
            f"Your body slowed by {me_com_dvx.value:.1f} m/s ({int(round(me_com_eff.value))}% of its speed) between "
            "front-foot landing and release."
        )
    elif not me_plant_ang.suppressed and me_plant_ang.value is not None:
        com_sum = f"Front leg planted at {int(round(me_plant_ang.value))} deg from vertical; a calibrated still camera unlocks body speed."
    elif not me_com_sink.suppressed and me_com_sink.value is not None:
        com_sum = f"Your body dropped {me_com_sink.value:.0f}% of your height into the front-foot landing; film side-on to measure braking."
    else:
        com_sum = "Body speed and braking need a full-body side-on slow-motion view with visible creases."

    com_obj = COMBrakingAnalysis(
        summary_plain=com_sum,
        com_ffc_speed_mps=me_com_ffc,
        com_br_speed_mps=me_com_br,
        com_braking_delta_vx_mps=me_com_dvx,
        com_braking_efficiency_pct=me_com_eff,
        com_vertical_sink_pct_stature=me_com_sink,
        front_leg_plant_angle_ffc_deg=me_plant_ang,
    )
    for me in (me_com_ffc, me_com_br, me_com_dvx, me_com_eff, me_com_sink, me_plant_ang):
        v5_metrics[me.key] = me

    # =========================================================================
    # MODULE 3: Head position over the front foot
    # =========================================================================
    def _fn_head_cor(p: np.ndarray) -> float:
        # p[0] = pelv, p[1] = head
        v = p[1] - p[0]
        return float(math.degrees(math.atan2(-sign_arm * v[2], math.hypot(v[0], max(v[1], 0.1)))))

    head_vec = j[:, head_i] - j[:, pelv_i]
    head_cor_series = np.degrees(np.arctan2(-sign_arm * head_vec[:, 2], np.hypot(head_vec[:, 0], np.maximum(head_vec[:, 1], 0.1))))
    hc_ffc = _at(head_cor_series, ffc_f)
    hc_br = _at(head_cor_series, br_f)
    hc_delta = hc_br - hc_ffc

    head_br_vis = in_fr.get("thorax_lat_flex_br_deg", True)
    sig_hc_br = math.sqrt(_var_fn(_fn_head_cor, [pelv_i, head_i], br_f))
    sig_hc_br_epi = math.sqrt(_var_fn(_fn_head_cor, [pelv_i, head_i], br_f, epi=True))
    sig_hc_delta = math.sqrt(_var_diff_fn(_fn_head_cor, [pelv_i, head_i], ffc_f, br_f))
    sig_hc_delta_epi = math.sqrt(_var_diff_fn(_fn_head_cor, [pelv_i, head_i], ffc_f, br_f, epi=True))
    t_hc_br = _rate(head_cor_series, br_f) * s_br_s
    t_hc_delta = math.hypot(_rate(head_cor_series, ffc_f) * s_ffc_s, t_hc_br)

    me_head_cor_br = _make_est(
        "head_coronal_angle_br_deg", "Head tilt sideways at release", "deg", hc_br,
        sig_hc_br, sig_hc_br_epi, t_hc_br, cal.gravity_sigma_deg, 0.0,
        "coronal", 12.5,
        "Coronal inclination of the pelvis->head line toward the non-bowling side at ball release (pitch frame).",
        NO_REFERENCE_TEXT,
        "Pitch-frame head inclination (descriptive)",
        in_frame_ok=head_br_vis,
        anchors=("br",),
    )
    # A change between two instants in the same frame: a fixed gravity error cancels.
    me_head_fall_delta = _make_est(
        "head_fall_away_ffc_to_br_deg", "Extra head tilt from landing to release", "deg", hc_delta,
        sig_hc_delta, sig_hc_delta_epi, t_hc_delta, 0.0, 0.0,
        "coronal", 13.5,
        "Additional coronal head tilt toward the non-bowling side between FFC and ball release.",
        NO_REFERENCE_TEXT,
        "Pitch-frame head inclination (descriptive)",
        in_frame_ok=(in_fr.get("thorax_lat_flex_ffc_deg", True) and head_br_vis),
        anchors=("ffc", "br"),
    )

    head_pt_br = _pt(head_i, br_f)
    f_ank_pt_br = _pt(f_ank_i, br_f)
    dz_head_ank_m = -sign_arm * float(head_pt_br[2] - f_ank_pt_br[2])
    dz_head_pct = 100.0 * dz_head_ank_m / stature_m
    dz_head_cm = 100.0 * dz_head_ank_m
    var_dz_ha = float(_cov(head_i, br_f)[2, 2] + _cov(f_ank_i, br_f)[2, 2])
    var_dz_ha_epi = float(_cov_epi(head_i, br_f)[2, 2] + _cov_epi(f_ank_i, br_f)[2, 2])
    sig_dz_m = math.sqrt(max(var_dz_ha, 0.0))
    sig_dz_epi_m = math.sqrt(max(var_dz_ha_epi, 0.0))
    # Heading error swings the head-ankle vector about vertical (dz ~ dx * sigma_psi); gravity error tilts it
    # sideways (dz ~ dy * sigma_g).
    d_ha = head_pt_br - f_ank_pt_br
    sig_dz_cal_m = math.hypot(abs(float(d_ha[0])) * heading_rad, abs(float(d_ha[1])) * gravity_rad)
    t_dz_m = _rate(j[:, head_i, 2] - j[:, f_ank_i, 2], br_f) * s_br_s

    me_head_off_pct = _make_est(
        "head_lateral_offset_from_ankle_br_pct_stature", "Head sideways past the front foot at release", "% stature", dz_head_pct,
        100.0 * sig_dz_m / stature_m, 100.0 * sig_dz_epi_m / stature_m,
        100.0 * t_dz_m / stature_m, 100.0 * sig_dz_cal_m / stature_m, 0.0,
        "coronal", 12.0,
        "Sideways distance of the head past the planted front ankle toward the non-bowling side at BR (% stature).",
        NO_REFERENCE_TEXT,
        "Pitch-frame head offset (descriptive)",
        in_frame_ok=(head_br_vis and ankle_br_vis),
        anchors=("br",),
    )
    cm_scale_gate = None if (cal.is_metric_calibrated or cal.is_intrinsics_calibrated) else "Suppressed: head offset in cm needs a calibrated pitch (see the % of height value instead)."
    me_head_off_cm = _make_est(
        "head_lateral_offset_from_ankle_br_cm", "Head sideways past the front foot at release (cm)", "cm", dz_head_cm,
        100.0 * sig_dz_m, 100.0 * sig_dz_epi_m,
        100.0 * t_dz_m, 100.0 * sig_dz_cal_m, scale_rel * abs(dz_head_cm),
        "coronal", 22.0,
        "Sideways offset of the head past the planted front ankle at BR in cm (+ = toward the non-bowling side).",
        NO_REFERENCE_TEXT,
        "Pitch-frame head offset (descriptive)",
        in_frame_ok=(head_br_vis and ankle_br_vis),
        anchors=("br",),
        extra_suppress=cm_scale_gate,
    )

    h_head_ffc = float(_pt(head_i, ffc_f)[1] - f_ank_pt_ffc[1])
    h_head_br = float(head_pt_br[1] - f_ank_pt_br[1])
    head_vdrop_pct = 100.0 * (h_head_ffc - h_head_br) / stature_m
    sig_hv_pct = 100.0 * math.sqrt(max(float(_cov(head_i, ffc_f)[1, 1] + _cov(head_i, br_f)[1, 1]), 0.0)) / stature_m
    sig_hv_epi = 100.0 * math.sqrt(max(float(_cov_epi(head_i, ffc_f)[1, 1] + _cov_epi(head_i, br_f)[1, 1]), 0.0)) / stature_m
    head_rel_y = j[:, head_i, 1] - j[:, f_ank_i, 1]
    t_hv = 100.0 * math.hypot(_rate(head_rel_y, ffc_f) * s_ffc_s, _rate(head_rel_y, br_f) * s_br_s) / stature_m
    d_head_h = float(np.linalg.norm((head_pt_br - _pt(head_i, ffc_f))[[0, 2]]))
    me_head_vdrop = _make_est(
        "head_vertical_drop_ffc_to_br_pct_stature", "Head drop from landing to release", "% stature", head_vdrop_pct,
        sig_hv_pct, sig_hv_epi, t_hv, 100.0 * d_head_h * gravity_rad / stature_m, 0.0,
        "sagittal" if sin_side >= cos_rear else "coronal", 10.5,
        "Head height above the front ankle at FFC minus the same at BR, as a share of stature.",
        NO_REFERENCE_TEXT,
        "Pitch-frame head height (descriptive)",
        in_frame_ok=(head_br_vis and ankle_ffc_vis and ankle_br_vis),
        anchors=("ffc", "br"),
    )

    if not me_head_off_pct.suppressed and me_head_off_pct.value is not None:
        head_sum = f"Your head finished {me_head_off_pct.value:.0f}% of your height to the side of your front foot at release."
    elif not me_head_cor_br.suppressed and me_head_cor_br.value is not None:
        head_sum = f"Your head and spine tilted {int(round(me_head_cor_br.value))} deg sideways at release (keep both feet in frame to measure the offset)."
    else:
        head_sum = "Film from behind or in front of the bowler to measure sideways head position over the front foot."

    head_obj = HeadStabilityAnalysis(
        summary_plain=head_sum,
        head_coronal_angle_br_deg=me_head_cor_br,
        head_fall_away_ffc_to_br_deg=me_head_fall_delta,
        head_lateral_offset_from_ankle_br_pct_stature=me_head_off_pct,
        head_lateral_offset_from_ankle_br_cm=me_head_off_cm,
        head_vertical_drop_ffc_to_br_pct_stature=me_head_vdrop,
    )
    for me in (me_head_cor_br, me_head_fall_delta, me_head_off_pct, me_head_off_cm, me_head_vdrop):
        v5_metrics[me.key] = me

    # =========================================================================
    # MODULE 4: Lead (non-bowling) arm
    # =========================================================================
    nb_elev_series = np.asarray(kin.series["nb_arm_elev_deg"], dtype=np.float64)
    nb_omega_dps, span_nb = savgol_derivative(nb_elev_series, fps, 0.050)
    i_gather_lo = max(0, int(round(bfc_f - 0.04 * fps)))
    pk_nb_elev, f_pk_nb, _ = _subframe_peak(nb_elev_series, i_gather_lo, i_ffc)
    nb_at_ffc = _at(nb_elev_series, ffc_f)
    nb_early_drop = max(0.0, pk_nb_elev - nb_at_ffc)

    i_pull_lo = max(0, int(round(ffc_f - 0.02 * fps)))
    pk_nb_pull_dps, f_pk_pull, _ = _subframe_peak(-nb_omega_dps, i_pull_lo, i_br)
    pk_nb_pull_dps = max(0.0, pk_nb_pull_dps)

    def _fn_nb_el(p: np.ndarray) -> float:
        v = p[1] - p[0]
        return float(math.degrees(math.atan2(v[1], max(math.hypot(v[0], v[2]), 1e-4))))

    nb_vis = in_fr.get("non_bowling_arm_elev_ffc_deg", True)
    sig_nb_pk = math.sqrt(_var_fn(_fn_nb_el, [nb_sho_i, nb_elb_i], f_pk_nb))
    sig_nb_pk_epi = math.sqrt(_var_fn(_fn_nb_el, [nb_sho_i, nb_elb_i], f_pk_nb, epi=True))
    sig_nb_drop = math.sqrt(_var_diff_fn(_fn_nb_el, [nb_sho_i, nb_elb_i], f_pk_nb, ffc_f))
    sig_nb_drop_epi = math.sqrt(_var_diff_fn(_fn_nb_el, [nb_sho_i, nb_elb_i], f_pk_nb, ffc_f, epi=True))
    sig_nb_pull_ang = math.sqrt(_var_fn(_fn_nb_el, [nb_sho_i, nb_elb_i], f_pk_pull))
    sig_nb_pull_ang_epi = math.sqrt(_var_fn(_fn_nb_el, [nb_sho_i, nb_elb_i], f_pk_pull, epi=True))
    g_nb = savgol_derivative_noise_gain(span_nb, fps)
    t_nb_pk = _peak_window_sensitivity(nb_elev_series, i_gather_lo, i_ffc, s_bfc_s * fps, s_ffc_s * fps)
    t_nb_pull = _peak_window_sensitivity(-nb_omega_dps, i_pull_lo, i_br, s_ffc_s * fps, s_br_s * fps)

    me_nb_peak = _make_est(
        "lead_arm_gather_peak_elev_deg", "Front arm highest point in the gather", "deg", pk_nb_elev,
        sig_nb_pk, sig_nb_pk_epi, t_nb_pk, cal.gravity_sigma_deg, 0.0,
        "sagittal" if sin_side >= 0.45 else "coronal", 16.5,
        "Peak elevation of the non-bowling upper arm above horizontal during [BFC - 40 ms, FFC] (+90 = straight up).",
        NO_REFERENCE_TEXT,
        "Portus et al. (2004); Ferdinands et al. (2010)",
        in_frame_ok=nb_vis,
        anchors=("bfc", "ffc"),
    )
    nb_om_ffc = abs(_at(nb_omega_dps, ffc_f))
    me_nb_drop = _make_est(
        "lead_arm_early_drop_pre_ffc_deg", "Front arm drop before front-foot landing", "deg", nb_early_drop,
        sig_nb_drop, sig_nb_drop_epi, math.hypot(nb_om_ffc * s_ffc_s, t_nb_pk), 0.0, 0.0,
        "sagittal" if sin_side >= 0.45 else "coronal", 20.5,
        "Drop in lead-arm elevation from its gather peak down to FFC (a change in one frame, so gravity error cancels).",
        NO_REFERENCE_TEXT,
        "Portus et al. (2004); Ferdinands et al. (2010)",
        in_frame_ok=nb_vis,
        anchors=("bfc", "ffc"),
    )
    me_nb_pull_vel = _make_est(
        "lead_arm_pulldown_peak_vel_dps", "Front arm pull-down speed (peak)", "deg/s", pk_nb_pull_dps,
        g_nb * sig_nb_pull_ang, g_nb * sig_nb_pull_ang_epi, t_nb_pull, 0.0, 0.0,
        "velocity_high", 420.0,
        "Peak downward Savitzky-Golay (~50 ms) angular speed of the lead upper arm during [FFC, BR].",
        NO_REFERENCE_TEXT,
        "Ferdinands et al. (2010)",
        in_frame_ok=nb_vis,
        anchors=("ffc", "br"),
        extra_suppress=seq_gate_msg,
    )

    nb_elb_br = _pt(nb_elb_i, br_f)
    rib_br = 0.5 * (_pt(nb_sho_i, br_f) + _pt(f_hip_i, br_f))
    flare_m = max(0.0, -sign_arm * float(nb_elb_br[2] - rib_br[2]))
    flare_pct = 100.0 * flare_m / stature_m
    sig_flare_pct = 100.0 * math.sqrt(max(float(_cov(nb_elb_i, br_f)[2, 2] + 0.5 * _cov(nb_sho_i, br_f)[2, 2]), 0.0)) / stature_m
    sig_flare_epi = 100.0 * math.sqrt(max(float(_cov_epi(nb_elb_i, br_f)[2, 2] + 0.5 * _cov_epi(nb_sho_i, br_f)[2, 2]), 0.0)) / stature_m
    d_fl = nb_elb_br - rib_br
    sig_flare_cal = 100.0 * math.hypot(abs(float(d_fl[0])) * heading_rad, abs(float(d_fl[1])) * gravity_rad) / stature_m
    t_flare = 100.0 * _rate(j[:, nb_elb_i, 2], br_f) * s_br_s / stature_m
    me_nb_flare = _make_est(
        "lead_elbow_ribcage_flare_br_pct_stature", "Front elbow out from the body at release", "% stature", flare_pct,
        sig_flare_pct, sig_flare_epi, t_flare, sig_flare_cal, 0.0,
        "coronal", 9.5,
        "Sideways distance of the lead elbow outside the shoulder-hip line at BR (% stature).",
        NO_REFERENCE_TEXT,
        "Portus et al. (2004)",
        in_frame_ok=(nb_vis and head_br_vis),
        anchors=("br",),
    )

    if not me_nb_drop.suppressed and me_nb_drop.value is not None and not me_nb_peak.suppressed and me_nb_peak.value is not None:
        la_sum = f"Front arm rose to {int(round(me_nb_peak.value))} deg in the gather and dropped {int(round(me_nb_drop.value))} deg before landing."
    elif not me_nb_flare.suppressed and me_nb_flare.value is not None:
        la_sum = f"Front elbow sat {me_nb_flare.value:.0f}% of your height out from the body at release."
    else:
        la_sum = "Front-arm measures need the front arm visible in slow motion."

    lead_arm_obj = LeadArmAnalysis(
        summary_plain=la_sum,
        lead_arm_gather_peak_elev_deg=me_nb_peak,
        lead_arm_early_drop_pre_ffc_deg=me_nb_drop,
        lead_arm_pulldown_peak_vel_dps=me_nb_pull_vel,
        lead_elbow_ribcage_flare_br_pct_stature=me_nb_flare,
    )
    for me in (me_nb_peak, me_nb_drop, me_nb_pull_vel, me_nb_flare):
        v5_metrics[me.key] = me

    # =========================================================================
    # MODULE 5: Crease and release geometry
    # =========================================================================
    r_ank_bfc = _pt(r_ank_i, bfc_f)
    f_ank_ffc = _pt(f_ank_i, ffc_f)
    dz_open_m = -sign_arm * float(f_ank_ffc[2] - r_ank_bfc[2])
    corridor_cm = 100.0 * dz_open_m
    dx_stride_m = max(float(f_ank_ffc[0] - r_ank_bfc[0]), 0.35)
    stride_align_deg = math.degrees(math.atan2(dz_open_m, dx_stride_m))

    var_dz_feet = float(_cov(r_ank_i, bfc_f)[2, 2] + _cov(f_ank_i, ffc_f)[2, 2])
    var_dz_feet_epi = float(_cov_epi(r_ank_i, bfc_f)[2, 2] + _cov_epi(f_ank_i, ffc_f)[2, 2])
    sig_corr_cm = 100.0 * math.sqrt(max(var_dz_feet, 0.0))
    sig_corr_epi_cm = 100.0 * math.sqrt(max(var_dz_feet_epi, 0.0))
    # Heading rotation sensitivity: a heading error psi shifts the lateral offset by dx_stride * psi
    sig_corr_cal_cm = 100.0 * dx_stride_m * heading_rad
    t_corr_cm = 100.0 * math.hypot(_rate(j[:, f_ank_i, 2], ffc_f) * s_ffc_s, _rate(j[:, r_ank_i, 2], bfc_f) * s_bfc_s)

    foot_pan_gate: Optional[str] = None
    if cal.is_panning_camera or not cal.is_metric_calibrated:
        foot_pan_gate = "Suppressed: back-to-front foot line needs a still camera with calibrated pitch markings or stumps."

    me_corridor_cm = _make_est(
        "foot_plant_corridor_offset_cm", "Sideways gap between back and front foot", "cm", corridor_cm,
        sig_corr_cm, sig_corr_epi_cm, t_corr_cm, sig_corr_cal_cm, scale_rel * abs(corridor_cm),
        "coronal" if cos_rear >= 0.45 else "metric_scale", 22.0,
        "Lateral offset -sign_arm*(Z_FFC - Z_BFC) of the ankles in cm (+ = front foot planted toward the non-bowling side).",
        NO_REFERENCE_TEXT,
        "Bartlett et al. (1996); Portus et al. (2004)",
        in_frame_ok=stride_vis,
        anchors=("bfc", "ffc"),
        extra_suppress=foot_pan_gate,
    )
    me_stride_ang = _make_est(
        "stride_alignment_angle_deg", "Delivery stride direction", "deg", stride_align_deg,
        math.degrees(math.atan2(sig_corr_cm / 100.0, dx_stride_m)),
        math.degrees(math.atan2(sig_corr_epi_cm / 100.0, dx_stride_m)),
        math.degrees(math.atan2(t_corr_cm / 100.0, dx_stride_m)), cal.heading_sigma_deg, 0.0,
        "metric_scale" if sin_side >= 0.45 else "coronal", 11.5,
        "Horizontal angle of the back-ankle to front-ankle line relative to the pitch line (+ = toward the non-bowling side).",
        NO_REFERENCE_TEXT,
        "Bartlett et al. (1996); Portus et al. (2004)",
        in_frame_ok=stride_vis,
        anchors=("bfc", "ffc"),
        extra_suppress=foot_pan_gate,
    )

    # Front-heel popping-crease margin (practice estimate, not an umpire's call)
    # Calibration error for points near the pitch landmarks: the solve reproduces its landmarks to about their own
    # pixel accuracy (the larger of the mean reprojection error and 2 px for clicked marks, 1.5 px for detected
    # stump heights), converted to metres at the crease. Lens scale error is the separate scale_rel term.
    cal_px = 1.5 if cal.method == "two_wicket_geometry" else max(float(cal.reprojection_error_px or 0.0), 2.0)
    reproj_err_m = cal_px / max(float(cal.px_per_meter_at_crease or 180.0), 60.0)
    foot_vx_arr = np.gradient(j[:, f_ank_i, 0], 1.0 / fps)
    if planted_feet is not None and planted_feet.front_heel_ffc is not None:
        # Ground-plane cast of the planted heel (N15): nearly independent of the pose model's depth.
        x_heel_ffc = float(planted_feet.front_heel_ffc[0])
        sig_crease_pose_cm = 100.0 * float(planted_feet.front_heel_sigma_m[0])
        sig_crease_epi_cm = sig_crease_pose_cm
        sig_crease_cal_cm = 0.0  # the cast sigma already carries pixel noise and calibration
        sig_crease_temp_cm = 0.0  # the heel is stationary on the ground through the planted window
        heel_src = f"front heel cast onto the pitch plane ({planted_feet.source})"
    else:
        if markers_world_87 is not None and markers_world_87.shape[:2] == (n, 87):
            hee_idx = BML_MOVI_87_IDX["lhee" if is_right else "rhee"]
            x_heel_ffc = _at(markers_world_87[:, hee_idx, 0], ffc_f)
            heel_off_sig = 0.0
            heel_src = "pose-model heel marker (depends on the model's depth)"
        else:
            x_heel_ffc = float(f_ank_ffc[0]) - HEEL_BEHIND_ANKLE_M
            heel_off_sig = HEEL_BEHIND_ANKLE_SIGMA_M
            heel_src = "ankle joint minus a heel offset (depends on the model's depth)"
        sig_crease_pose_cm = 100.0 * math.hypot(math.sqrt(max(float(_cov(f_ank_i, ffc_f)[0, 0]), 0.0)), heel_off_sig)
        sig_crease_epi_cm = 100.0 * math.sqrt(max(float(_cov_epi(f_ank_i, ffc_f)[0, 0]), 0.0))
        sig_crease_cal_cm = 100.0 * math.hypot(reproj_err_m, scale_rel * abs(x_heel_ffc))
        sig_crease_temp_cm = 100.0 * abs(_at(foot_vx_arr, ffc_f)) * s_ffc_s
    crease_margin_cm = 100.0 * (MCC_POPPING_CREASE_M - x_heel_ffc)

    crease_gate: Optional[str] = None
    if cal.method not in ("mcc_law7_pnp", "dual_3d_ray_fusion_dual_mcc_pnp") or (not cal.is_metric_calibrated) or cal.is_panning_camera:
        crease_gate = "Suppressed: the front-foot crease margin needs the creases marked on a still camera."
    elif sin_side < 0.50 and not is_dual_orth:
        crease_gate = "Suppressed: the front-foot crease margin needs a side-on (about 90 deg) or two-camera view of the popping crease."

    me_crease_cm = _make_est(
        "front_heel_crease_margin_cm", "Front heel behind the popping crease (practice estimate)", "cm", crease_margin_cm,
        sig_crease_pose_cm, sig_crease_epi_cm, sig_crease_temp_cm, sig_crease_cal_cm, 0.0,
        "metric_scale", 22.0,
        f"Horizontal margin 1.22 m - X_heel at FFC behind the popping crease (+ = behind the line), from the {heel_src}. "
        "A practice estimate, not an umpire's call.",
        NO_REFERENCE_TEXT,
        "MCC Law 7 geometry (practice estimate)",
        in_frame_ok=ankle_ffc_vis,
        anchors=("ffc",),
        extra_suppress=crease_gate,
    )

    # Release geometry at the hand and wrist
    p_rel = _pt(b_han_i, br_f)
    rh_m = float(kin.scalars["release_height_m"])
    rh_pct = 100.0 * rh_m / stature_m
    sig_rh_m = math.sqrt(max(float(_cov(b_wri_i, br_f)[1, 1] + _cov(f_ank_i, br_f)[1, 1]), 0.0))
    sig_rh_epi_m = math.sqrt(max(float(_cov_epi(b_wri_i, br_f)[1, 1] + _cov_epi(f_ank_i, br_f)[1, 1]), 0.0))
    wri_pt_br = _pt(b_wri_i, br_f)
    d_wa_h = float(np.linalg.norm((wri_pt_br - f_ank_pt_br)[[0, 2]]))
    t_rh_m = _rate(j[:, b_wri_i, 1], br_f) * s_br_s
    rh_gate = "Suppressed: uncalibrated lens and gravity from the body alone (more than 5.5 deg uncertain) prevent a reliable hand height." if ((not cal.is_intrinsics_calibrated) and cal.gravity_sigma_deg > 5.5) else None
    if rh_gate is None and cal.is_panning_camera:
        rh_gate = "Suppressed: hand height needs a still camera, or a pan that was checked to be rotation only."
    me_rh_pct = _make_est(
        "release_height_pct_stature", "Bowling-hand height at release (wrist, % of estimated height)", "% stature", rh_pct,
        100.0 * sig_rh_m / stature_m, 100.0 * sig_rh_epi_m / stature_m,
        100.0 * t_rh_m / stature_m, 100.0 * d_wa_h * gravity_rad / stature_m,
        abs(rh_pct) * float(kin.estimated_stature_sigma_m) / stature_m,
        "sagittal" if sin_side >= cos_rear else "coronal", 11.0,
        "Bowling wrist height at release above the local front-foot ground level, divided by the estimated stature. "
        "This is the wrist, not the ball.",
        "No published norm for wrist height at release; ball-release heights are not comparable.",
        "Wrist height (descriptive)",
        in_frame_ok=ankle_br_vis,
        anchors=("ffc", "br"),
        extra_suppress=rh_gate,
    )

    rel_lat_ank_m = sign_arm * float(p_rel[2] - f_ank_pt_br[2])
    sig_rla_m = math.sqrt(max(float(_cov(b_han_i, br_f)[2, 2] + _cov(f_ank_i, br_f)[2, 2]), 0.0))
    sig_rla_epi_m = math.sqrt(max(float(_cov_epi(b_han_i, br_f)[2, 2] + _cov_epi(f_ank_i, br_f)[2, 2]), 0.0))
    d_hand_ank = p_rel - f_ank_pt_br
    sig_rla_cal = math.hypot(abs(float(d_hand_ank[0])) * heading_rad, abs(float(d_hand_ank[1])) * gravity_rad)
    t_rla = _rate(j[:, b_han_i, 2], br_f) * s_br_s
    me_rel_ank = _make_est(
        "release_lateral_from_ankle_m", "Hand sideways from the front ankle at release", "m", rel_lat_ank_m,
        sig_rla_m, sig_rla_epi_m, t_rla, sig_rla_cal, scale_rel * abs(rel_lat_ank_m),
        "coronal", 0.22,
        "Horizontal bowling-hand offset from the planted front ankle at release (+ = toward the bowling-arm side).",
        NO_REFERENCE_TEXT,
        "Pitch-frame release geometry (descriptive)",
        in_frame_ok=(ankle_br_vis and in_fr.get("peak_arm_angular_vel_dps", True)),
        anchors=("br",),
    )

    stump_gate: Optional[str] = None
    if cal.method not in ("mcc_law7_pnp", "two_wicket_geometry", "dual_3d_ray_fusion_dual_mcc_pnp") or cal.is_panning_camera or (not cal.is_metric_calibrated):
        stump_gate = "Suppressed: hand position from the stumps needs a still camera with calibrated stumps or creases."
    rel_stump_z_m = float(p_rel[2])
    sig_rsz = math.sqrt(max(float(_cov(b_han_i, br_f)[2, 2]), 0.0))
    sig_rsz_cal = math.hypot(reproj_err_m, MCC_POPPING_CREASE_M * heading_rad)
    me_rel_stump = _make_est(
        "release_lateral_from_stump_m", "Hand sideways from the middle stump at release", "m", rel_stump_z_m,
        sig_rsz, math.sqrt(max(float(_cov_epi(b_han_i, br_f)[2, 2]), 0.0)), t_rla, sig_rsz_cal, scale_rel * abs(rel_stump_z_m),
        "coronal" if cos_rear >= 0.45 else "metric_scale", 0.25,
        "Pitch-world lateral (+Z) coordinate of the bowling hand at release from the middle stump line, in metres.",
        NO_REFERENCE_TEXT,
        "MCC Law 8 pitch frame",
        in_frame_ok=in_fr.get("peak_arm_angular_vel_dps", True),
        anchors=("br",),
        extra_suppress=stump_gate,
    )

    rel_ext_m = float(p_rel[0]) - MCC_POPPING_CREASE_M
    sig_rext = math.sqrt(max(float(_cov(b_han_i, br_f)[0, 0]), 0.0))
    sig_rext_temp = _rate(j[:, b_han_i, 0], br_f) * s_br_s
    sig_rext_cal = reproj_err_m
    me_rel_ext = _make_est(
        "release_extension_past_crease_m", "Hand ahead of the popping crease at release", "m", rel_ext_m,
        sig_rext, math.sqrt(max(float(_cov_epi(b_han_i, br_f)[0, 0]), 0.0)), sig_rext_temp, sig_rext_cal, scale_rel * abs(rel_ext_m),
        "metric_scale", 0.28,
        "Down-pitch position of the bowling hand at release minus 1.22 m (the popping crease).",
        NO_REFERENCE_TEXT,
        "MCC Law 7 pitch frame",
        in_frame_ok=in_fr.get("peak_arm_angular_vel_dps", True),
        anchors=("br",),
        extra_suppress=crease_gate,
    )

    # Descriptive corridor label only when the whole 95% interval sits on one side of zero.
    if me_corridor_cm.suppressed or me_corridor_cm.value is None or me_corridor_cm.ci_low is None or me_corridor_cm.ci_high is None:
        corr_verdict = "unmeasurable"
        corr_lbl = "Needs a still, calibrated view"
        corr_sum = "Mark the creases on a steady camera to measure where your feet land."
    elif me_corridor_cm.ci_low > 0.0:
        corr_verdict = "train_tracks_open"
        corr_lbl = "Open stance (feet apart sideways)"
        corr_sum = f"Your front foot landed {int(round(me_corridor_cm.value))} cm toward your non-bowling side of the back-foot line."
    elif me_corridor_cm.ci_high < 0.0:
        corr_verdict = "crossed_over"
        corr_lbl = "Front foot across the back-foot line"
        corr_sum = f"Your front foot landed {abs(int(round(me_corridor_cm.value)))} cm across your back-foot line."
    else:
        corr_verdict = "unmeasurable"
        corr_lbl = "In line within measurement uncertainty"
        corr_sum = f"Back and front feet landed {int(round(me_corridor_cm.value))} cm apart sideways, within the measurement uncertainty of zero."

    crease_obj = CreaseReleaseTunnelAnalysis(
        corridor_verdict=corr_verdict,  # type: ignore[arg-type]
        corridor_label_plain=corr_lbl,
        summary_plain=corr_sum,
        foot_plant_corridor_offset_cm=me_corridor_cm,
        stride_alignment_angle_deg=me_stride_ang,
        front_heel_crease_margin_cm=me_crease_cm,
        release_height_pct_stature=me_rh_pct,
        release_lateral_from_ankle_m=me_rel_ank,
        release_lateral_from_stump_m=me_rel_stump,
        release_extension_past_crease_m=me_rel_ext,
    )
    for me in (me_corridor_cm, me_stride_ang, me_crease_cm, me_rh_pct, me_rel_ank, me_rel_stump, me_rel_ext):
        v5_metrics[me.key] = me

    # =========================================================================
    # MODULE 6: Phase timing
    # =========================================================================
    stride_ms = float(events.delivery_stride_duration_ms)
    brake_ms = float(events.ffc_to_br_duration_ms)
    uah_br_ms = float((events.br.timestamp_s - events.uah.timestamp_s) * 1000.0) if events.uah is not None else None
    tempo_ratio = stride_ms / max(brake_ms, 1.0)

    # Event sigmas already include their own frame-resolution terms; frame quantisation of each end
    # (1/fps/sqrt(12)) is added explicitly so durations never read tighter than the frame grid.
    q_ms = 1000.0 / (fps * math.sqrt(12.0))
    s_bfc_ms = math.hypot(float(events.bfc.timing_uncertainty_ms), q_ms)
    s_ffc_ms = math.hypot(float(events.ffc.timing_uncertainty_ms), q_ms)
    s_br_ms = math.hypot(float(events.br.timing_uncertainty_ms), q_ms)
    s_uah_ms = math.hypot(float(events.uah.timing_uncertainty_ms), q_ms) if events.uah is not None else 0.0

    sig_stride_ms = math.hypot(s_bfc_ms, s_ffc_ms)
    sig_brake_ms = math.hypot(s_ffc_ms, s_br_ms)
    sig_whip_ms = math.hypot(s_uah_ms, s_br_ms)
    # Exact shared-t_FFC Jacobian for R = (t_FFC - t_BFC) / (t_BR - t_FFC): dR/dt_FFC = (1 + R) / T_brake
    sig_ratio = (1.0 / max(brake_ms, 1.0)) * math.sqrt(
        s_bfc_ms**2 + ((1.0 + tempo_ratio) * s_ffc_ms) ** 2 + (tempo_ratio * s_br_ms) ** 2
    )

    tb_gate: Optional[str] = None
    if audit.timebase_unreliable:
        tb_gate = f"Suppressed: edited, frozen or irregular video timing ({audit.timebase_status}) makes millisecond phase durations unreliable."

    male_stride, male_brake = FELTON_2019_MALE_BFC_FFC_MS, FELTON_2019_MALE_FFC_BR_MS
    fem_stride, fem_brake = FELTON_2019_FEMALE_BFC_FFC_MS, FELTON_2019_FEMALE_FFC_BR_MS
    me_t_stride = _make_est(
        "tempo_stride_duration_ms", "Back-foot to front-foot landing time", "ms", stride_ms,
        0.0, 0.0, sig_stride_ms, 0.0, 0.0,
        "sagittal" if sin_side >= cos_rear else "coronal", 65.0,
        "Elapsed time from back-foot contact to front-foot contact (frame timestamps).",
        f"Felton et al. (2019): {male_stride[0]} +- {male_stride[1]} ms (elite male), {fem_stride[0]} +- {fem_stride[1]} ms (elite female).",
        FELTON_2019_CITATION,
        anchors=("bfc", "ffc"),
        extra_suppress=tb_gate,
    )
    me_t_brake = _make_est(
        "tempo_braking_to_br_ms", "Front-foot landing to release time", "ms", brake_ms,
        0.0, 0.0, sig_brake_ms, 0.0, 0.0,
        "sagittal" if sin_side >= cos_rear else "coronal", 48.0,
        "Elapsed time from front-foot contact to ball release (frame timestamps).",
        f"Felton et al. (2019): {male_brake[0]} +- {male_brake[1]} ms (elite male), {fem_brake[0]} +- {fem_brake[1]} ms (elite female).",
        FELTON_2019_CITATION,
        anchors=("ffc", "br"),
        extra_suppress=tb_gate,
    )
    whip_gate = tb_gate
    if whip_gate is None and fps < 90.0:
        whip_gate = f"Suppressed: arm-level to release time (about 35 to 55 ms) needs at least 100 fps slow motion (clip is {fps:.1f} fps)."
    if whip_gate is None and uah_br_ms is None:
        whip_gate = "Suppressed: the moment the upper arm passed horizontal was not found."
    me_t_whip = _make_est(
        "tempo_uah_to_br_whip_ms", "Arm level to release time", "ms", uah_br_ms,
        0.0, 0.0, sig_whip_ms, 0.0, 0.0,
        "velocity_high", 28.0,
        "Elapsed time from the upper arm passing horizontal (UAH) to ball release (BR).",
        NO_REFERENCE_TEXT,
        "Portus et al. (2004)",
        anchors=("ffc", "br"),
        extra_suppress=whip_gate,
    )
    me_t_ratio = _make_est(
        "tempo_gather_to_whip_ratio", "Stride time to release time ratio", "ratio", tempo_ratio,
        0.0, 0.0, sig_ratio, 0.0, 0.0,
        "sagittal" if sin_side >= cos_rear else "coronal", 0.95,
        "Back-foot to front-foot time divided by front-foot to release time.",
        "No published spread for this ratio; Felton et al. (2019) report the two durations separately.",
        FELTON_2019_CITATION,
        anchors=("bfc", "ffc", "br"),
        extra_suppress=tb_gate,
    )

    waterfall: List[TempoPhaseSegment] = []
    if events.is_complete_delivery and not audit.timebase_unreliable:
        st_ref = fem_stride if is_female else male_stride
        br_ref = fem_brake if is_female else male_brake
        ref_stride = (round(st_ref[0] - st_ref[1], 1), round(st_ref[0] + st_ref[1], 1))
        ref_brake = (round(br_ref[0] - br_ref[1], 1), round(br_ref[0] + br_ref[1], 1))
        waterfall.append(
            TempoPhaseSegment(
                id="stride_bfc_ffc",
                label_plain="Back-foot landing to front-foot landing",
                start_rel_ffc_ms=round(-stride_ms, 1),
                end_rel_ffc_ms=0.0,
                duration_ms=round(stride_ms, 1),
                uncertainty_ms=round(sig_stride_ms, 1),
                reference_range_ms=ref_stride,
            )
        )
        if events.uah is not None and uah_br_ms is not None and 0.0 < uah_br_ms < brake_ms:
            early_ms = brake_ms - uah_br_ms
            waterfall.append(
                TempoPhaseSegment(
                    id="early_braking_ffc_uah",
                    label_plain="Front-foot landing to arm level",
                    start_rel_ffc_ms=0.0,
                    end_rel_ffc_ms=round(early_ms, 1),
                    duration_ms=round(early_ms, 1),
                    uncertainty_ms=round(math.hypot(s_ffc_ms, s_uah_ms), 1),
                    reference_range_ms=None,
                )
            )
            waterfall.append(
                TempoPhaseSegment(
                    id="whip_uah_br",
                    label_plain="Arm level to ball release",
                    start_rel_ffc_ms=round(early_ms, 1),
                    end_rel_ffc_ms=round(brake_ms, 1),
                    duration_ms=round(uah_br_ms, 1),
                    uncertainty_ms=round(sig_whip_ms, 1),
                    reference_range_ms=None,
                )
            )
        else:
            waterfall.append(
                TempoPhaseSegment(
                    id="braking_ffc_br",
                    label_plain="Front-foot landing to ball release",
                    start_rel_ffc_ms=0.0,
                    end_rel_ffc_ms=round(brake_ms, 1),
                    duration_ms=round(brake_ms, 1),
                    uncertainty_ms=round(sig_brake_ms, 1),
                    reference_range_ms=ref_brake,
                )
            )
        if events.ft_peak is not None and events.ft_peak.timestamp_s > events.br.timestamp_s:
            ft_ms = (events.ft_peak.timestamp_s - events.br.timestamp_s) * 1000.0
            waterfall.append(
                TempoPhaseSegment(
                    id="follow_through",
                    label_plain="Ball release to follow-through",
                    start_rel_ffc_ms=round(brake_ms, 1),
                    end_rel_ffc_ms=round(brake_ms + ft_ms, 1),
                    duration_ms=round(ft_ms, 1),
                    uncertainty_ms=round(events.ft_peak.timing_uncertainty_ms, 1),
                    reference_range_ms=None,
                )
            )

    if not me_t_stride.suppressed and me_t_stride.value is not None and me_t_brake.value is not None and me_t_ratio.value is not None:
        tempo_sum = (
            f"Back-foot to front-foot landing took {int(round(me_t_stride.value))} ms, then {int(round(me_t_brake.value))} ms "
            f"from front-foot landing to release (ratio {me_t_ratio.value:.2f})."
        )
    else:
        tempo_sum = "Phase timing was withheld because this clip has edited, repeated or irregular frames, or no complete release."

    tempo_obj = TempoRhythmAnalysis(
        summary_plain=tempo_sum,
        tempo_stride_duration_ms=me_t_stride,
        tempo_braking_to_br_ms=me_t_brake,
        tempo_uah_to_br_whip_ms=me_t_whip,
        tempo_gather_to_whip_ratio=me_t_ratio,
        waterfall_phases=waterfall,
    )
    for me in (me_t_stride, me_t_brake, me_t_whip, me_t_ratio):
        v5_metrics[me.key] = me

    sequence_series = {
        "pelvis_omega_dps": pelvis_omega_dps,
        "thorax_omega_dps": thorax_omega_dps,
        "arm_omega_dps": arm_omega_dps,
        "wrist_whip_dps": hand_omega_dps,
        "com_vx_mps": com_vx,
    }

    return V5DeepBiomechBundle(
        v5_metrics=v5_metrics,
        kinematic_sequence=kin_seq_obj,
        com_braking=com_obj,
        head_stability=head_obj,
        lead_arm=lead_arm_obj,
        crease_tunnel=crease_obj,
        tempo_rhythm=tempo_obj,
        com_world_m=com_sm,
        sequence_series=sequence_series,
        wrist_rel_speed_mps=wrist_rel_speed_mps,
    )


def synthesize_bml_movi_87_from_smpl24(
    joints_world: np.ndarray,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    anterior_pelvic_tilt_deg: float = 16.0,
    front_foot_splay_deg: float = 12.0,
) -> np.ndarray:
    """Synthesize anatomically consistent `(T, 87, 3)` ISB `bml_movi_87` bony markers from SMPL-24 world joints.

    Used strictly for Studio synthetic demo deliveries (`ses_demo` 4-ball spell) so ISB rigid-body
    pelvis, thorax, lumbopelvic, and foot-strike modules light up cleanly in offline demo mode.
    """
    n = joints_world.shape[0]
    m87 = np.zeros((n, 87, 3), dtype=np.float64)
    is_right = bowling_arm == BowlingArm.RIGHT
    sign_arm = 1.0 if is_right else -1.0

    pelv = joints_world[:, JOINT_IDX["pelv"]]
    lhip = joints_world[:, JOINT_IDX["lhip"]]
    rhip = joints_world[:, JOINT_IDX["rhip"]]
    spi2 = joints_world[:, JOINT_IDX["spi2"]]
    neck = joints_world[:, JOINT_IDX["neck"]]
    lsho = joints_world[:, JOINT_IDX["lsho"]]
    rsho = joints_world[:, JOINT_IDX["rsho"]]

    # Orthonormal pelvis frame from lhip/rhip + sagittal anterior tilt
    z_p = rhip - lhip
    z_p /= np.maximum(np.linalg.norm(z_p, axis=1, keepdims=True), 1e-6)
    up_w = np.broadcast_to(np.array([[0.0, 1.0, 0.0]]), z_p.shape)
    x_p_horiz = np.cross(up_w, z_p)
    x_p_horiz /= np.maximum(np.linalg.norm(x_p_horiz, axis=1, keepdims=True), 1e-6)
    y_p_horiz = np.cross(z_p, x_p_horiz)
    tilt_rad = math.radians(anterior_pelvic_tilt_deg)
    x_p = math.cos(tilt_rad) * x_p_horiz - math.sin(tilt_rad) * y_p_horiz

    m87[:, BML_MOVI_87_IDX["lasis"]] = pelv + 0.10 * x_p - 0.12 * z_p
    m87[:, BML_MOVI_87_IDX["rasis"]] = pelv + 0.10 * x_p + 0.12 * z_p
    m87[:, BML_MOVI_87_IDX["lpsis"]] = pelv - 0.09 * x_p - 0.08 * z_p
    m87[:, BML_MOVI_87_IDX["rpsis"]] = pelv - 0.09 * x_p + 0.08 * z_p

    # Orthonormal thorax frame from neck - spi2 and rsho - lsho
    y_t = neck - pelv
    y_t /= np.maximum(np.linalg.norm(y_t, axis=1, keepdims=True), 1e-6)
    z_t = rsho - lsho
    z_t = z_t - np.sum(z_t * y_t, axis=1, keepdims=True) * y_t
    z_t /= np.maximum(np.linalg.norm(z_t, axis=1, keepdims=True), 1e-6)
    x_t = np.cross(y_t, z_t)

    m87[:, BML_MOVI_87_IDX["backneck"]] = neck - 0.06 * x_t
    m87[:, BML_MOVI_87_IDX["clavicle"]] = neck - 0.03 * y_t + 0.07 * x_t
    m87[:, BML_MOVI_87_IDX["upperback"]] = spi2 - 0.08 * x_t
    m87[:, BML_MOVI_87_IDX["sternum"]] = spi2 + 0.09 * x_t
    m87[:, BML_MOVI_87_IDX["lshom"]] = lsho
    m87[:, BML_MOVI_87_IDX["rshom"]] = rsho

    # Left & right heel/toe markers with realistic heel-first touchdown geometry
    splay_r = math.radians(front_foot_splay_deg)
    f_dir = np.array([math.cos(splay_r), 0.0, -sign_arm * math.sin(splay_r)], dtype=np.float64)
    for side_prefix, is_front in (("l", is_right), ("r", not is_right)):
        ank = joints_world[:, JOINT_IDX[f"{side_prefix}ank"]]
        toe = joints_world[:, JOINT_IDX[f"{side_prefix}toe"]]
        if is_front:
            m87[:, BML_MOVI_87_IDX[f"{side_prefix}hee"]] = ank - 0.05 * f_dir - np.array([0.0, 0.015, 0.0])
            m87[:, BML_MOVI_87_IDX[f"{side_prefix}toe"]] = ank + 0.17 * f_dir + np.array([0.0, 0.018, 0.0])
        else:
            m87[:, BML_MOVI_87_IDX[f"{side_prefix}hee"]] = ank - np.array([0.05, 0.0, 0.0])
            m87[:, BML_MOVI_87_IDX[f"{side_prefix}toe"]] = toe
    return m87
