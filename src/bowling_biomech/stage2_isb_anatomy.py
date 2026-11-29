"""Phase 2 (M2B): NLF `bml_movi_87` ISB rigid-body pelvis, thorax and foot anatomy.

Uses NLF's built-in 87-marker anatomical head (`bml_movi_87`, no extra weights) to fit ISB segment frames:
  - Pelvis (Wu et al. 2002): z = unit(RASIS - LASIS) (right), x in the plane of the two ASIS and the PSIS
    midpoint, perpendicular to z (anterior), y = z x x (superior).
  - Thorax (Wu et al. 2005): y = unit(midpoint(IJ, C7) - midpoint(PX, T8)) (superior), z normal to the plane
    through IJ, C7 and midpoint(PX, T8) (pointing right), x = y x z (anterior). Approximation: bml_movi_87
    has no T8 marker, so its `upperback` marker (T10 level) stands in for T8. The acromion markers only pick
    the sign of z; they do not change its direction.
  - Front foot (`lhee`/`ltoe` or `rhee`/`rtoe`): unclamped heel-to-toe angle against +X and a heel-versus-
    forefoot strike indicator.

Lumbopelvic angle. The thorax-relative-to-pelvis rotation R_rel = R_pelvis^T R_thorax (columns = segment axes in
the world frame) is decomposed with the Z-X-Y Cardan sequence that ISB recommends for the trunk (flexion
about the pelvis medio-lateral axis first). The reported value is the first angle, flexion (+) / extension
(-): flexion = atan2(R_rel[0, 1], R_rel[1, 1]). It is a full 3D relative-rotation component, so it does not
depend on the pitch heading or on the body's yaw.

Uncertainty. Segment angles are functions of marker differences, so an error shared by all markers of a
segment (common mode, such as the monocular depth offset of the whole body) cancels exactly: the Jacobian of a
translation-invariant angle sums to zero over its markers. Only the marker-specific part propagates. The
share of common-mode error is not known for this model, so each marker's full predicted uncertainty is
propagated as if independent (via `joint_world_cov` and a finite-difference Jacobian of the exact angle
function). That is an upper bound on the pose term; no marker correlation is assumed. Calibration heading and
gravity sigma enter only where the angle is measured against the pitch frame. Stage 4 then adds the
literature accuracy floor in quadrature, grades by sigma, and suppression gates act on the clip-specific sigma.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np

from .schemas import BowlingArm, CameraViewClass, DeliveryEvents, MetricEstimate, ObservabilityGrade, PitchCalibration
from .stage3_kinematics import joint_world_cov
from .stage4_uncertainty import (
    _fd_grad,
    _view_grade_from_geometry,
    accuracy_floor,
    apply_accuracy_floor,
    finalize_interval,
    grade_for_sigma,
)

# Verified indices from `nlf_l_multi.torchscript` -> `m.per_skeleton_joint_names["bml_movi_87"]`
BML_MOVI_87_IDX: Dict[str, int] = {
    "backneck": 0,   # C7
    "upperback": 1,  # T10 / mid-thoracic spine (used in place of T8)
    "clavicle": 2,   # IJ / suprasternal notch
    "sternum": 3,    # PX / xiphoid process
    "umbilicus": 4,
    "lshom": 8,
    "lasis": 15,
    "lpsis": 16,
    "lhee": 21,
    "lfifthmetatarsal": 22,
    "ltoe": 23,
    "lfirstmetatarsal": 32,
    "lscapula": 34,
    "rshom": 39,
    "rasis": 46,
    "rpsis": 47,
    "rhee": 52,
    "rfifthmetatarsal": 53,
    "rtoe": 54,
    "rfirstmetatarsal": 63,
    "rscapula": 65,
}

_PELVIS_MARKERS = ("lasis", "rasis", "lpsis", "rpsis")
_THORAX_MARKERS = ("backneck", "upperback", "clavicle", "sternum", "lshom", "rshom")
# Default per-marker uncertainty (RMS 3D, m) when the pose model gives none for the 87 markers.
_DEFAULT_MARKER_UNC_M = 0.045
_ISB_SOURCE = "Wu et al. (2002, 2005) ISB segment frames; Alway et al. (2021)"


@dataclass
class ISBAnatomyResult:
    """Rigid-body ISB kinematics derived from `bml_movi_87` markers."""

    pelvis_yaw_isb_deg: np.ndarray        # (T,) unwrapped ISB pelvis transverse alignment
    thorax_yaw_isb_deg: np.ndarray        # (T,) unwrapped ISB thorax transverse alignment
    pelvic_tilt_sagittal_deg: np.ndarray  # (T,) anterior (+) / posterior (-) pelvic tilt
    lumbopelvic_angle_deg: np.ndarray     # (T,) Z-X-Y Cardan flexion of thorax relative to pelvis (+ = flexion)
    front_foot_angle_deg: np.ndarray      # (T,) heel->toe angle vs +X (0=straight, +=externally rotated/open, -=closed)
    scalars: Dict[str, float] = field(default_factory=dict)
    metrics: Dict[str, MetricEstimate] = field(default_factory=dict)
    front_foot_strike_mode: str = "unknown"  # heel_first | flat_foot | forefoot_first | suppressed
    error_model: str = (
        "Per-marker errors propagated as independent; a common-mode error shared by a segment's markers cancels "
        "in the marker differences, so this is an upper bound. No marker correlation is assumed."
    )


def _normalize(v: np.ndarray, eps: float = 1e-8) -> np.ndarray:
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, eps)


def _unwrap_portus_branch(rad_raw: np.ndarray, ref_idx: int, anchor_target_deg: Optional[float] = None) -> np.ndarray:
    deg = 270.0 + np.degrees(np.unwrap(rad_raw))
    idx_safe = int(np.clip(ref_idx, 0, len(deg) - 1))
    if anchor_target_deg is not None:
        shift = 360.0 * round((float(deg[idx_safe]) - float(anchor_target_deg)) / 360.0)
    else:
        shift = 360.0 * math.floor((float(deg[idx_safe]) - 60.0) / 360.0)
    return deg - shift


def _pelvis_axes(lasis: np.ndarray, rasis: np.ndarray, lpsis: np.ndarray, rpsis: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Wu et al. (2002) pelvis frame from (..., 3) marker arrays: returns (x_fwd, y_up, z_right)."""
    z_right = _normalize(rasis - lasis)
    x_raw = 0.5 * (lasis + rasis) - 0.5 * (lpsis + rpsis)
    y_up = _normalize(np.cross(z_right, x_raw))
    x_fwd = _normalize(np.cross(y_up, z_right))
    return x_fwd, y_up, z_right


def _thorax_axes(
    c7: np.ndarray, t8: np.ndarray, ij: np.ndarray, px: np.ndarray, lsho: np.ndarray, rsho: np.ndarray
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Wu et al. (2005) thorax frame from (..., 3) marker arrays: returns (x_fwd, y_up, z_right)."""
    mid_low = 0.5 * (px + t8)
    y_up = _normalize(0.5 * (ij + c7) - mid_low)
    z_raw = _normalize(np.cross(c7 - ij, mid_low - ij))
    # The plane normal is defined up to sign; choose the one pointing to the bowler's right.
    sign = np.sign(np.sum(z_raw * (rsho - lsho), axis=-1, keepdims=True))
    sign = np.where(sign == 0.0, 1.0, sign)
    z_right = z_raw * sign
    x_fwd = _normalize(np.cross(y_up, z_right))
    z_right = _normalize(np.cross(x_fwd, y_up))
    return x_fwd, y_up, z_right


def fit_isb_pelvis_frame(markers_world: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Fit the right-handed Wu et al. (2002) pelvis frame (x_fwd, y_up, z_right) from (T, 87, 3) markers."""
    m = [markers_world[:, BML_MOVI_87_IDX[k]] for k in _PELVIS_MARKERS]
    return _pelvis_axes(*m)


def fit_isb_thorax_frame(markers_world: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Fit the right-handed Wu et al. (2005) thorax frame (x_fwd, y_up, z_right) from (T, 87, 3) markers."""
    m = [markers_world[:, BML_MOVI_87_IDX[k]] for k in _THORAX_MARKERS]
    return _thorax_axes(*m)


def lumbopelvic_flexion_deg(
    p_axes: Tuple[np.ndarray, np.ndarray, np.ndarray], t_axes: Tuple[np.ndarray, np.ndarray, np.ndarray]
) -> np.ndarray:
    """First (flexion) angle of the Z-X-Y Cardan decomposition of R_rel = R_pelvis^T R_thorax."""
    R_p = np.stack(p_axes, axis=-1)  # (..., 3, 3), columns x, y, z
    R_t = np.stack(t_axes, axis=-1)
    R_rel = np.einsum("...ji,...jk->...ik", R_p, R_t)
    return np.degrees(np.arctan2(R_rel[..., 0, 1], R_rel[..., 1, 1]))


def _transverse_rad(z_right: np.ndarray, sign_arm: float) -> np.ndarray:
    return np.arctan2(sign_arm * z_right[..., 0], z_right[..., 2])


def _suppressed_isb(key: str, label: str, reason: str, sig_est: float = 0.0) -> MetricEstimate:
    return MetricEstimate(
        key=key,
        label=label,
        value=None,
        unit="deg",
        ci_low=None,
        ci_high=None,
        sigma_total=round(float(sig_est), 2),
        observability=ObservabilityGrade.UNMEASURABLE,
        interval_type="analytical_uncertainty",
        suppressed=True,
        suppression_reason=reason,
        empirical_reference="ISB rigid-body segment anatomy (bml_movi_87 marker clusters).",
        literature_source=_ISB_SOURCE,
    )


def extract_isb_anatomy_kinematics(
    markers_world_87: np.ndarray,
    events: DeliveryEvents,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    markers_unc_87: Optional[np.ndarray] = None,
    cal: Optional[PitchCalibration] = None,
) -> ISBAnatomyResult:
    """Extract ISB rigid-body pelvis, thorax and front-foot kinematics with propagated uncertainty."""
    n = markers_world_87.shape[0]
    is_right = bowling_arm == BowlingArm.RIGHT
    sign_arm = 1.0 if is_right else -1.0

    p_axes = fit_isb_pelvis_frame(markers_world_87)
    t_axes = fit_isb_thorax_frame(markers_world_87)
    p_xfwd = p_axes[0]

    i_bfc = int(np.clip(events.bfc.frame_idx, 0, n - 1))
    i_ffc = int(np.clip(events.ffc.frame_idx, i_bfc, n - 1))
    i_br = int(np.clip(events.br.frame_idx, i_ffc, n - 1))

    # Portus (2001/2004) transverse alignment from the segment +Z_right axes (same sign convention as Stage 3)
    pelv_yaw = _unwrap_portus_branch(_transverse_rad(p_axes[2], sign_arm), ref_idx=i_bfc)
    thor_yaw = _unwrap_portus_branch(
        _transverse_rad(t_axes[2], sign_arm), ref_idx=i_bfc, anchor_target_deg=float(pelv_yaw[i_bfc])
    )

    # Sagittal anterior pelvic tilt (+ = anterior): pelvis anterior axis against the world horizontal
    pelvic_tilt_deg = np.degrees(np.arctan2(-p_xfwd[:, 1], np.maximum(np.hypot(p_xfwd[:, 0], p_xfwd[:, 2]), 1e-6)))
    lumbopelvic_deg = lumbopelvic_flexion_deg(p_axes, t_axes)

    # Front-foot alignment relative to +X down-pitch axis (unclamped (-180, 180]):
    #   0 = toe straight down the pitch, + = externally rotated / open, - = closed across the body
    hee_i = BML_MOVI_87_IDX["lhee" if is_right else "rhee"]
    toe_i = BML_MOVI_87_IDX["ltoe" if is_right else "rtoe"]
    f_vec = markers_world_87[:, toe_i] - markers_world_87[:, hee_i]
    front_foot_angle_deg = np.degrees(np.arctan2(-sign_arm * f_vec[:, 2], f_vec[:, 0]))

    # Heel-versus-forefoot strike at FFC (2.5 cm heel-toe height difference as the flat-foot band)
    dy_strike = float(markers_world_87[i_ffc, toe_i, 1] - markers_world_87[i_ffc, hee_i, 1])
    if not events.is_complete_delivery:
        strike_mode = "suppressed"
    elif dy_strike > 0.025:
        strike_mode = "heel_first"
    elif dy_strike < -0.025:
        strike_mode = "forefoot_first"
    else:
        strike_mode = "flat_foot"

    scr_isb = float(max(0.0, float(thor_yaw[i_bfc]) - float(np.min(thor_yaw[i_bfc : i_ffc + 1]))))
    i_scr_min = i_bfc + int(np.argmin(thor_yaw[i_bfc : i_ffc + 1]))
    scalars = {
        "pelvis_alignment_bfc_isb_deg": round(float(pelv_yaw[i_bfc]), 2),
        "thorax_alignment_bfc_isb_deg": round(float(thor_yaw[i_bfc]), 2),
        "shoulder_counter_rotation_isb_deg": round(scr_isb, 2),
        "anterior_pelvic_tilt_ffc_deg": round(float(pelvic_tilt_deg[i_ffc]), 2),
        "lumbopelvic_angle_ffc_deg": round(float(lumbopelvic_deg[i_ffc]), 2),
        "front_foot_angle_ffc_deg": round(float(front_foot_angle_deg[i_ffc]), 2),
        "lumbopelvic_angle_br_deg": round(float(lumbopelvic_deg[i_br]), 2),
    }

    unc = (
        markers_unc_87
        if (markers_unc_87 is not None and markers_unc_87.shape[:2] == (n, 87))
        else np.full((n, 87), _DEFAULT_MARKER_UNC_M, dtype=np.float64)
    )
    is_dual = cal is not None and cal.view_class == CameraViewClass.DUAL_VIEW_FUSED
    R_w2c = np.asarray(cal.rotation_matrix_R, dtype=np.float64).reshape(3, 3) if cal is not None else None
    sig_grav = float(cal.gravity_sigma_deg) if cal is not None else 0.0
    sig_head = float(cal.heading_sigma_deg) if cal is not None else 0.0
    blur_grade = "crisp"

    def _marker_cov(fi: int, mi: int) -> np.ndarray:
        u = float(unc[fi, mi])
        if R_w2c is not None:
            return joint_world_cov(R_w2c, u, is_dual)
        # Camera direction unknown: use the depth-axis sigma on every axis (conservative).
        cam = joint_world_cov(np.eye(3), u)
        return np.eye(3) * float(np.max(np.diag(cam)))

    def _sigma(func: Callable[[np.ndarray], float], names: List[int], frames: List[int]) -> float:
        """Pose sigma of an angle function of markers `names` at one or more frames (frames independent)."""
        var = 0.0
        for fi in frames:
            pts = markers_world_87[fi, names]
            g = _fd_grad(func, pts)
            var += sum(float(g[k] @ _marker_cov(fi, mi) @ g[k]) for k, mi in enumerate(names))
        return math.sqrt(max(var, 0.0))

    p_ids = [BML_MOVI_87_IDX[k] for k in _PELVIS_MARKERS]
    t_ids = [BML_MOVI_87_IDX[k] for k in _THORAX_MARKERS]
    f_ids = [hee_i, toe_i]

    def _f_pelvis_yaw(p: np.ndarray) -> float:
        return float(np.degrees(_transverse_rad(_pelvis_axes(*p)[2], sign_arm)))

    def _f_thorax_yaw(p: np.ndarray) -> float:
        return float(np.degrees(_transverse_rad(_thorax_axes(*p)[2], sign_arm)))

    def _f_pelvic_tilt(p: np.ndarray) -> float:
        x = _pelvis_axes(*p)[0]
        return float(math.degrees(math.atan2(-x[1], max(math.hypot(x[0], x[2]), 1e-6))))

    def _f_lumbo(p: np.ndarray) -> float:
        return float(lumbopelvic_flexion_deg(_pelvis_axes(*p[:4]), _thorax_axes(*p[4:])))

    def _f_foot(p: np.ndarray) -> float:
        v = p[1] - p[0]
        return float(math.degrees(math.atan2(-sign_arm * v[2], v[0])))

    # (key, label, frame, plane, clip-sigma reliability limit, physical bounds, pose sigma, calibration sigma)
    def _specs() -> List[Tuple[str, str, int, str, float, Tuple[float, float], float, float]]:
        return [
            ("pelvis_alignment_bfc_isb_deg", "ISB Pelvis Alignment at BFC", i_bfc, "transverse", 24.0, (60.0, 420.0),
             _sigma(_f_pelvis_yaw, p_ids, [i_bfc]), sig_head),
            ("thorax_alignment_bfc_isb_deg", "ISB Thorax Alignment at BFC", i_bfc, "transverse", 24.0, (60.0, 420.0),
             _sigma(_f_thorax_yaw, t_ids, [i_bfc]), sig_head),
            # A change within one clip: the constant heading error cancels.
            ("shoulder_counter_rotation_isb_deg", "ISB Shoulder Counter-Rotation", i_scr_min, "transverse", 22.0,
             (0.0, 180.0), _sigma(_f_thorax_yaw, t_ids, [i_bfc, i_scr_min]), 0.0),
            ("anterior_pelvic_tilt_ffc_deg", "ISB Anterior Pelvic Tilt at FFC", i_ffc, "sagittal", 20.0, (-60.0, 90.0),
             _sigma(_f_pelvic_tilt, p_ids, [i_ffc]), sig_grav),
            # Relative rotation: heading and gravity errors cancel.
            ("lumbopelvic_angle_ffc_deg", "ISB Lumbopelvic Flexion at FFC", i_ffc, "sagittal", 22.0, (-90.0, 120.0),
             _sigma(_f_lumbo, p_ids + t_ids, [i_ffc]), 0.0),
            ("lumbopelvic_angle_br_deg", "ISB Lumbopelvic Flexion at BR", i_br, "sagittal", 22.0, (-90.0, 120.0),
             _sigma(_f_lumbo, p_ids + t_ids, [i_br]), 0.0),
            ("front_foot_angle_ffc_deg", "ISB Front-Foot Angle at FFC", i_ffc, "transverse", 25.0, (-180.0, 180.0),
             _sigma(_f_foot, f_ids, [i_ffc]), sig_head),
        ]

    az = cal.azimuth_deg if cal is not None else 90.0
    el = cal.elevation_deg if cal is not None else 0.0
    is_metric = bool(cal.is_metric_calibrated) if cal is not None else False

    metrics: Dict[str, MetricEstimate] = {}
    if not events.is_complete_delivery:
        for key, label in (
            ("pelvis_alignment_bfc_isb_deg", "ISB Pelvis Alignment at BFC"),
            ("thorax_alignment_bfc_isb_deg", "ISB Thorax Alignment at BFC"),
            ("shoulder_counter_rotation_isb_deg", "ISB Shoulder Counter-Rotation"),
            ("anterior_pelvic_tilt_ffc_deg", "ISB Anterior Pelvic Tilt at FFC"),
            ("lumbopelvic_angle_ffc_deg", "ISB Lumbopelvic Flexion at FFC"),
            ("lumbopelvic_angle_br_deg", "ISB Lumbopelvic Flexion at BR"),
            ("front_foot_angle_ffc_deg", "ISB Front-Foot Angle at FFC"),
        ):
            metrics[key] = _suppressed_isb(key, label, "Suppressed: incomplete delivery failed overhead ball-release sanity gates.")
    else:
        for key, label, fi, plane, sup_cut, bounds, s_pose, s_cal in _specs():
            val = float(scalars[key])
            sig_clip = math.hypot(s_pose, s_cal)
            sig_tot, basis = apply_accuracy_floor(key, sig_clip)
            view_grade = _view_grade_from_geometry(plane, az, el, is_dual, is_metric)
            if view_grade == ObservabilityGrade.UNMEASURABLE:
                metrics[key] = _suppressed_isb(
                    key, label,
                    f"Suppressed: the camera angle ({az:.0f} deg) cannot resolve the {plane} plane for this segment angle; "
                    "film side-on, at 45 degrees, or with two phones.",
                    sig_est=sig_tot,
                )
                continue
            if not math.isfinite(val) or not (bounds[0] <= val <= bounds[1]):
                metrics[key] = _suppressed_isb(key, label, "Suppressed: the marker geometry gave a non-physical angle.", sig_tot)
                continue
            if sig_clip > sup_cut:
                metrics[key] = _suppressed_isb(
                    key, label,
                    f"Suppressed: this clip's marker uncertainty gives +-{sig_clip:.1f} deg (before the literature floor), "
                    f"beyond the {sup_cut:.0f} deg reliability limit.",
                    sig_est=sig_tot,
                )
                continue
            lo, hi = finalize_interval(key, val, sig_tot)
            lo, hi = max(bounds[0], lo), min(bounds[1], hi)
            metrics[key] = MetricEstimate(
                key=key,
                label=label,
                value=round(val, 2),
                unit="deg",
                ci_low=round(min(lo, val), 2),
                ci_high=round(max(hi, val), 2),
                sigma_total=round(sig_tot, 2),
                sigma_calibration=round(s_cal, 2),
                sigma_floor=round(accuracy_floor(key).sigma, 2),
                sigma_random=round(sig_clip, 2),
                observability=grade_for_sigma(key, sig_tot, view_grade, blur_grade, "deg"),
                interval_type="analytical_uncertainty",
                suppressed=False,
                empirical_reference="ISB rigid-body segment anatomy (bml_movi_87 marker clusters).",
                literature_source=_ISB_SOURCE,
                interval_basis=basis,
                moment_frame=int(fi),
            )

    return ISBAnatomyResult(
        pelvis_yaw_isb_deg=pelv_yaw,
        thorax_yaw_isb_deg=thor_yaw,
        pelvic_tilt_sagittal_deg=pelvic_tilt_deg,
        lumbopelvic_angle_deg=lumbopelvic_deg,
        front_foot_angle_deg=front_foot_angle_deg,
        scalars=scalars,
        metrics=metrics,
        front_foot_strike_mode=strike_mode,
    )
