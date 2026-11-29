"""Phase 2 (M2A): Telemetry v2.0 Builder, <35 ms Instant CPU HITL Recompute & Demo Session Seeder.

Exploits the CPU/GPU seam:
  - Raw 3D detections (`raw_nlf.npz`) are cached once from GPU (or fixture).
  - Re-calibrating MCC 4-click landmarks, switching FPS (30/60/120/240), nudging causal events
    (BFC < FFC <= UAH < BR), changing bowling arm, or updating workload context runs strictly
    on local CPU in <35 ms with ZERO GPU round-trip!
  - Flags `needs_gpu_refit_for_K = True` and keeps metric-scale outputs suppressed whenever a new calibration's
    focal length differs by more than 10% from the one originally passed into NLF (Stage 4 K-consistency gate).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple
import uuid

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, minimum_filter1d

from ..constants import JOINT_IDX, MCC_PITCH_LANDMARKS_M, MCC_PITCH_LENGTH_M, SMPL24_JOINTS
from ..robustness_gates import build_capture_check, diagnose_refusal, fps_prompt, fps_rel_sigma, refusal_text
from ..schemas import (
    BiomechanicalFactSheet,
    BowlingArm,
    CameraViewClass,
    DeliveryEvents,
    EventTimestamp,
    ObservabilityGrade,
    PitchCalibration,
    VideoAudit,
    WorkloadContext,
)
from ..stage0_audit import EDITED_DUP_RATIO, EDITED_DUP_RUN, VFR_UNRELIABLE_CV, infer_capture_fps, retime_audit
from ..stage1_pan_tracker import track_camera_rotation_3dof_video, transform_cam_to_pitch_world_per_frame
from ..stage1_pitch_calibration import (
    SELF_CAL_METHODS,
    align_stride_axis_sign,
    calibrate_from_mcc_landmarks,
    solve_two_wicket_calibration,
    transform_cam_to_pitch_world,
)
from ..stage2_ball_release import detect_ball_hand_separation, estimate_ball_release_speed_video
from ..sample_ball_flight import release_ball_centre, simulate_ball_flight
from ..stage2_ball_flight import BALL_MARKS_FILENAME, attach_ball_analysis, save_ball_marks
from ..stage2_dual_sync_fusion import fuse_dual_view_3d_trajectories
from ..stage2_event_spotting import detect_delivery_events
from ..stage2_isb_anatomy import extract_isb_anatomy_kinematics
from ..stage2_nlf_3d import coverage_gate_from_masks
from ..stage3_kinematics import apply_planted_stride, extract_fast_bowling_kinematics
from ..stage3_release_profile import cast_planted_feet, compute_release_profile, refine_foot_contacts
from ..stage3_v5_metrics import (
    compute_3d_com_trajectory,
    extract_and_quantify_v5_biomechanics,
    synthesize_bml_movi_87_from_smpl24,
)
from ..stage4_uncertainty import (
    METRIC_SPECS,
    gate_metrics_on_k_consistency,
    inflate_metric_sigma,
    k_consistent_with_pose,
    quantify_and_gate_metrics,
)
from ..stage5_evaluator import build_fact_sheet, evaluate_repeatability, hydrate_coaching_story
from ..stage6_coach_llm import generate_grounded_report, render_report_markdown
from ..stage6_stroboscopic import build_multi_joint_trails
from ..synthetic_ground_truth import (
    SyntheticDeliveryParams,
    generate_synthetic_delivery,
    make_virtual_camera,
    project_mcc_landmarks,
    project_world_points,
)
from .db import StudioDatabase
from .video_proxy import build_all_intra_scrub_proxy, render_synthetic_proxy_video

_DEMO_SEED_VERSION = "6.2"

# Exact 63 pulldown-deduped frame indices in `uiZN5FHWjJk.mp4` matching `tests/fixtures/steyn_nlf_fixture.npz`
_STEYN_SOURCE_FRAME_INDICES: List[int] = [
    25, 26, 27, 28, 29, 31, 32, 33, 34, 35,
    37, 38, 39, 40, 41, 43, 44, 45, 46, 47,
    49, 50, 51, 52, 53, 55, 56, 57, 58, 59,
    61, 62, 63, 64, 65, 67, 68, 69, 70, 71,
    73, 74, 75, 76, 77, 79, 80, 81, 82, 83,
    85, 86, 87, 88, 89, 91, 92, 93, 94, 95,
    97, 98, 99,
]


def project_mcc_wireframe_2d(cal: PitchCalibration) -> Dict[str, List[float]]:
    """Project all canonical MCC Law 6/7/8 pitch landmarks into 2D image coordinates for live wireframe overlay."""
    K = np.asarray(cal.camera_matrix_K, dtype=np.float64).reshape(3, 3)
    R = np.asarray(cal.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
    t = np.asarray(cal.translation_t, dtype=np.float64).reshape(3)
    out: Dict[str, List[float]] = {}
    for name, pt_w in MCC_PITCH_LANDMARKS_M.items():
        pc = R @ np.asarray(pt_w, dtype=np.float64) + t
        if pc[2] <= 0.2:
            continue
        uv = K @ pc
        out[name] = [round(float(uv[0] / uv[2]), 1), round(float(uv[1] / uv[2]), 1)]
    return out


def apply_causal_event_overrides(
    events: DeliveryEvents,
    overrides: Dict[str, Any],
    fps: float,
    n_frames: int,
    source_frame_indices: Optional[List[int]] = None,
) -> DeliveryEvents:
    """Apply user-nudged event frames with strict causal clamping `0 <= BFC < FFC <= UAH < BR < FT <= n-1`."""
    if not overrides:
        return events

    bfc_f = float(overrides["bfc_frame"]) if overrides.get("bfc_frame") is not None else events.bfc.frame_float
    ffc_f = float(overrides["ffc_frame"]) if overrides.get("ffc_frame") is not None else events.ffc.frame_float
    br_f = float(overrides["br_frame"]) if overrides.get("br_frame") is not None else events.br.frame_float
    uah_f = (
        float(overrides["uah_frame"])
        if overrides.get("uah_frame") is not None
        else (events.uah.frame_float if events.uah is not None else None)
    )
    ft_f = (
        float(overrides["ft_frame"])
        if overrides.get("ft_frame") is not None
        else (events.ft_peak.frame_float if events.ft_peak is not None else None)
    )

    # Strict causal clamp
    max_i = float(max(n_frames - 1, 3))
    br_f = float(np.clip(br_f, 2.0, max_i))
    ffc_f = float(np.clip(ffc_f, 1.0, br_f - 0.5))
    bfc_f = float(np.clip(bfc_f, 0.0, ffc_f - 0.5))
    if uah_f is not None:
        uah_f = float(np.clip(uah_f, ffc_f, br_f - 0.25))
    if ft_f is not None:
        ft_f = float(np.clip(ft_f, br_f + 0.25, max_i))

    def _update_ev(old: EventTimestamp, new_ff: float, was_overridden: bool) -> EventTimestamp:
        if not was_overridden and abs(new_ff - old.frame_float) < 1e-4:
            return old
        idx = int(np.clip(round(new_ff), 0, max(n_frames - 1, 0)))
        src_i = int(source_frame_indices[idx]) if (source_frame_indices and 0 <= idx < len(source_frame_indices)) else idx
        return EventTimestamp(
            frame_float=round(new_ff, 3),
            frame_idx=idx,
            source_frame_idx=src_i,
            timestamp_s=round(new_ff / max(fps, 1.0), 4),
            timing_uncertainty_ms=round(500.0 / max(fps, 1.0), 2),
            confidence=0.98,
            detection_method="human_verified_override" if was_overridden else old.detection_method,
        )

    new_bfc = _update_ev(events.bfc, bfc_f, overrides.get("bfc_frame") is not None)
    new_ffc = _update_ev(events.ffc, ffc_f, overrides.get("ffc_frame") is not None)
    new_br = _update_ev(events.br, br_f, overrides.get("br_frame") is not None)
    new_uah = (
        _update_ev(events.uah or new_ffc, uah_f, overrides.get("uah_frame") is not None)
        if uah_f is not None
        else events.uah
    )
    new_ft = (
        _update_ev(events.ft_peak or new_br, ft_f, overrides.get("ft_frame") is not None)
        if ft_f is not None
        else events.ft_peak
    )

    stride_ms = max((new_ffc.timestamp_s - new_bfc.timestamp_s) * 1000.0, 1.0)
    ffc_br_ms = max((new_br.timestamp_s - new_ffc.timestamp_s) * 1000.0, 1.0)
    # If human explicitly verified BR, mark delivery complete unless explicitly forced incomplete
    is_comp = True if overrides.get("br_frame") is not None else events.is_complete_delivery

    return events.model_copy(
        update={
            "bfc": new_bfc,
            "ffc": new_ffc,
            "uah": new_uah,
            "br": new_br,
            "ft_peak": new_ft,
            "delivery_stride_duration_ms": round(stride_ms, 1),
            "ffc_to_br_duration_ms": round(ffc_br_ms, 1),
            "is_complete_delivery": is_comp,
        }
    )


def build_telemetry_v2(
    joints_world_m: np.ndarray,
    joints2d_px: np.ndarray,
    joint_uncertainties_m: np.ndarray,
    joint_in_frame: np.ndarray,
    kin_series: Dict[str, np.ndarray],
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    proxy_fps: float = 30.0,
    all_tracks: Optional[List[Dict[str, Any]]] = None,
    all_track_boxes: Optional[np.ndarray] = None,
    camera_poses_per_frame: Optional[List[Dict[str, Any]]] = None,
    isb_summary: Optional[Dict[str, Any]] = None,
    needs_gpu_refit_for_K: bool = False,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    com_world_m: Optional[np.ndarray] = None,
    sequence_series: Optional[Dict[str, np.ndarray]] = None,
    wrist_rel_speed_mps: Optional[np.ndarray] = None,
) -> Dict[str, Any]:
    """Build versioned `telemetry.json` (`schema_version = "2.0"`, minor `2.1`) for 60-120 fps browser scrubbing."""
    n = joints_world_m.shape[0]
    src_map = audit.source_frame_indices if (audit.source_frame_indices and len(audit.source_frame_indices) == n) else list(range(n))
    pts_ms = [round(i * 1000.0 / max(proxy_fps, 1.0), 3) for i in range(n)]
    t_rel_ffc_ms = [round((i - events.ffc.frame_float) * 1000.0 / max(audit.fps, 1.0), 2) for i in range(n)]

    is_crease_calibrated = bool(
        cal.method in ("mcc_law7_pnp", "dual_3d_ray_fusion_dual_mcc_pnp")
        and cal.is_metric_calibrated
        and (not cal.is_panning_camera)
    )
    pitch_display_mode = "calibrated_mcc" if is_crease_calibrated else "bowler_centered"

    com_raw = com_world_m if (com_world_m is not None and len(com_world_m) == n) else compute_3d_com_trajectory(joints_world_m)
    foot_idxs = [JOINT_IDX["lank"], JOINT_IDX["rank"], JOINT_IDX["ltoe"], JOINT_IDX["rtoe"]]
    sole_r_m = 0.028

    if n == 0:
        y_ground = 0.0
        jw_render = joints_world_m.copy()
        com_render = com_raw.copy()
        cam_pos_render = [round(float(x), 3) for x in cal.camera_position_world_m]
    elif is_crease_calibrated:
        # True MCC Law 7 crease-calibrated clip: preserve exact Pitch World (X, Z) so popping/return creases
        # and stumps stay metrically truthful; zero only the static ground-sole plane over [BFC, BR].
        i_bfc_g = int(np.clip(events.bfc.frame_idx, 0, n - 1))
        i_br_g = int(np.clip(events.br.frame_idx, 0, n - 1))
        stance_feet_y = (
            np.nanmin(joints_world_m[i_bfc_g : i_br_g + 1, foot_idxs, 1], axis=1)
            if i_br_g >= i_bfc_g
            else np.nanmin(joints_world_m[:, foot_idxs, 1], axis=1)
        )
        y_ground = float(np.nanpercentile(stance_feet_y, 5) - sole_r_m)
        jw_render = joints_world_m.copy()
        jw_render[:, :, 1] -= y_ground
        com_render = com_raw.copy()
        com_render[:, 1] -= y_ground
        cam_pos_render = [round(float(x), 3) for x in cal.camera_position_world_m]
    else:
        # Non-crease-calibrated clip (`two_wicket_geometry`, `self_calibrated`, or panning camera):
        # Stage 3/4/5 scientific metrics are ALREADY computed on raw `joints_world_m`. For visual 3D display:
        # 1) Track rolling lower-envelope ground under feet so grounded steps kiss Y=0 without flattening jumps.
        # 2) Low-pass filter shared monocular root (X, Z) jitter and center FFC pelvis at (0, 0), applying the
        #    EXACT same per-frame rigid translation `shift[t]` to all 24 joints & COM (100% angle-preserving!).
        foot_min_y = np.nanmin(joints_world_m[:, foot_idxs, 1], axis=1)
        win_jump = max(7, int(round(0.45 * max(float(audit.fps), 25.0))))
        # 1D morphological opening (`max(min(y))`) strips airborne bound peaks (<0.45 s) with ZERO downward slope bias!
        floor_open = maximum_filter1d(
            minimum_filter1d(foot_min_y, size=win_jump, mode="nearest"),
            size=win_jump,
            mode="nearest",
        )
        floor_smooth = gaussian_filter1d(floor_open, sigma=max(1.5, 0.06 * max(float(audit.fps), 25.0)), mode="nearest")
        dy_t = np.minimum(floor_smooth, foot_min_y) - sole_r_m

        pelv_xz = joints_world_m[:, JOINT_IDX["pelv"], :][:, [0, 2]]
        sig_root = max(2.2, 0.22 * max(float(audit.fps), 25.0))
        pelv_xz_smooth = gaussian_filter1d(pelv_xz, sigma=sig_root, axis=0, mode="nearest")
        i_anchor = int(np.clip(events.ffc.frame_idx if events.is_complete_delivery else n // 2, 0, n - 1))
        pelv_xz_disp = pelv_xz_smooth - pelv_xz_smooth[i_anchor : i_anchor + 1, :]
        dx_t = pelv_xz[:, 0] - pelv_xz_disp[:, 0]
        dz_t = pelv_xz[:, 1] - pelv_xz_disp[:, 1]
        shift_t = np.stack([dx_t, dy_t, dz_t], axis=1)

        jw_render = joints_world_m - shift_t[:, None, :]
        com_render = com_raw - shift_t
        y_ground = float(dy_t[i_anchor])
        dx_anc = float(pelv_xz_smooth[i_anchor, 0])
        dz_anc = float(pelv_xz_smooth[i_anchor, 1])
        cam_pos_render = [
            round(float(cal.camera_position_world_m[0] - dx_anc), 3),
            round(float(cal.camera_position_world_m[1]), 3),
            round(float(cal.camera_position_world_m[2] - dz_anc), 3),
        ]

    # Project raw 3D COM into 2D camera pixels (camera extrinsics stay locked to raw Pitch World)
    K_mat = np.asarray(cal.camera_matrix_K, dtype=np.float64).reshape(3, 3)
    R_mat = np.asarray(cal.rotation_matrix_R, dtype=np.float64).reshape(3, 3)
    t_vec = np.asarray(cal.translation_t, dtype=np.float64).reshape(3)
    com_cam = (R_mat @ com_raw.T).T + t_vec[None, :]
    com_uvh = (K_mat @ com_cam.T).T
    com_2d_px = com_uvh[:, :2] / np.maximum(com_uvh[:, 2:3], 0.2)

    trails = build_multi_joint_trails(
        joints_world_render_m=jw_render,
        joints2d_px=joints2d_px,
        com_world_render_m=com_render,
        com_2d_px=com_2d_px,
        wrist_rel_speed_mps=wrist_rel_speed_mps,
        events=events,
        fps=audit.fps,
        bowling_arm=bowling_arm,
    )

    # Round floats compactly (3-4 decimals = <=1 mm precision!) to keep telemetry payload crisp & fast
    return {
        "schema_version": "2.0",
        "telemetry_minor_version": "2.1",
        "is_crease_calibrated": is_crease_calibrated,
        "pitch_display_mode": pitch_display_mode,
        "joint_names": list(SMPL24_JOINTS),
        "num_frames": n,
        "analysis_fps": audit.fps,
        "proxy_fps": proxy_fps,
        "source_frame_indices": src_map,
        "frame_pts_ms": pts_ms,
        "time_rel_ffc_ms": t_rel_ffc_ms,
        "width": audit.width,
        "height": audit.height,
        "y_ground_offset_m": round(y_ground, 4),
        "joints3d_world_m": np.round(jw_render, 4).tolist(),
        "joints2d_px": np.round(joints2d_px, 1).tolist(),
        "com_world_m": np.round(com_render, 4).tolist(),
        "com_2d_px": np.round(com_2d_px, 1).tolist(),
        "joint_uncertainties_m": np.round(joint_uncertainties_m, 4).tolist(),
        "joint_in_frame": joint_in_frame.astype(bool).tolist(),
        "kin_series": {k: np.round(np.asarray(v, dtype=np.float64), 2).tolist() for k, v in kin_series.items()},
        "sequence_series": (
            {k: np.round(np.asarray(v, dtype=np.float64), 2).tolist() for k, v in sequence_series.items()}
            if sequence_series
            else {}
        ),
        "trails": trails,
        "mcc_wireframe_2d": project_mcc_wireframe_2d(cal) if is_crease_calibrated else {},
        "camera_position_world_m": cam_pos_render,
        "camera_poses_per_frame": camera_poses_per_frame,
        "all_tracks": all_tracks or [],
        # (K, T, 4) boxes of every tracked person per frame, so the Studio can draw them all; null where absent
        "all_track_boxes": _boxes_to_json(all_track_boxes),
        "isb_anatomy": isb_summary,
        "needs_gpu_refit_for_K": bool(needs_gpu_refit_for_K),
    }


def _boxes_to_json(boxes: Optional[np.ndarray]) -> List[List[Optional[List[float]]]]:
    if boxes is None or boxes.ndim != 3 or boxes.shape[-1] != 4:
        return []
    rounded = np.round(boxes, 1)
    present = np.all(np.isfinite(rounded), axis=-1)
    return [
        [rounded[k, t].tolist() if present[k, t] else None for t in range(rounded.shape[1])]
        for k in range(rounded.shape[0])
    ]


def _tracking_refusal(
    gate: Dict[str, Any],
    valid_mask: np.ndarray,
    long_gap_mask: Optional[np.ndarray],
    events: DeliveryEvents,
    frame_times_s: Optional[np.ndarray],
) -> Optional[Dict[str, Any]]:
    """The refusing gate (`{status, code, message, user_hint, ...}`) when bowler tracking does not cover the delivery
    (the tracking gate, or long gaps over back-foot landing to follow-through), else None."""
    if str(gate.get("status", "")) == "refused":
        return {**gate, "message": str(gate.get("message") or "We could not keep track of the bowler through this delivery.")}
    if long_gap_mask is None:
        return None
    n = len(valid_mask)
    bfc_idx = int(events.bfc.frame_idx)
    ft_idx = int(events.ft_peak.frame_idx) if events.ft_peak is not None else n - 1
    times = frame_times_s if (frame_times_s is not None and len(frame_times_s) == n) else None
    cov = coverage_gate_from_masks(valid_mask, long_gap_mask, bfc_idx, ft_idx, times)
    if str(cov.get("status", "")) == "refused":
        return {**cov, "message": str(cov.get("message") or "We lost the bowler during the delivery.")}
    return None


# An estimated capture rate is adopted (fps_status "estimated") only when slow motion is clear: the proposal is at
# least 1.5x the file's rate, carries this much posterior probability, and event detection found a delivery at it.
ESTIMATE_ADOPT_CONFIDENCE = 0.6


def _estimate_capture_fps(
    j3d_cam: np.ndarray, j3d_world: np.ndarray, audit: VideoAudit, detect: Any
) -> Dict[str, Any]:
    """Capture-rate inference (stage0 `infer_capture_fps`) with a back-foot-landing-to-release probe per rate."""

    def probe(fps_c: float) -> Optional[Tuple[float, bool]]:
        ev = detect(j3d_world, retime_audit(audit, fps_c, "estimated"), rel_sigma=0.0)
        if not ev.is_complete_delivery:
            return None
        clamped = any("boundary_clamped" in e.detection_method for e in (ev.bfc, ev.ffc, ev.br))
        return float(ev.br.timestamp_s - ev.bfc.timestamp_s), clamped

    return infer_capture_fps(j3d_cam, float(audit.fps), duration_probe=probe)


def _adopted_fps(est: Dict[str, Any], base_fps: float) -> Optional[float]:
    proposed = float(est.get("proposed_fps") or 0.0)
    if not est.get("slow_motion_suspected") or proposed < 1.5 * base_fps:
        return None
    if float(est.get("confidence") or 0.0) < ESTIMATE_ADOPT_CONFIDENCE:
        return None
    row = next((r for r in est.get("candidates", []) if abs(float(r.get("fps", 0.0)) - proposed) < 1e-6), None)
    if row is None or row.get("bfc_to_br_ms") is None:
        return None
    return proposed


def _refuse_fact_sheet(fs: BiomechanicalFactSheet, reason: str) -> BiomechanicalFactSheet:
    """Mark the delivery unusable: every metric is withheld with the plain reason (permanent refusals stay as they are)."""

    def _withhold(metrics: Dict[str, Any]) -> Dict[str, Any]:
        out = {}
        for key, m in metrics.items():
            if m.observability == ObservabilityGrade.REFUSED:
                out[key] = m
            else:
                out[key] = m.model_copy(
                    update={
                        "value": None,
                        "ci_low": None,
                        "ci_high": None,
                        "suppressed": True,
                        "suppression_reason": reason,
                        "observability": ObservabilityGrade.UNMEASURABLE,
                        "bound": None,
                        "bound_value": None,
                    }
                )
        return out

    refused = fs.model_copy(
        update={
            "usable": False,
            "unusable_reason": reason,
            "metrics": _withhold(fs.metrics),
            "v5_metrics": _withhold(fs.v5_metrics),
            "v6_metrics": _withhold(fs.v6_metrics),
            "ball": None,
            "strengths": [],
            "limiters": [],
            "corrective_drills": [],
        }
    )
    return refused.model_copy(update={"capture_check": build_capture_check(refused)})


def recompute_delivery_cpu(
    data_dir: str | Path,
    bowler_id: str,
    overrides: Optional[Dict[str, Any]] = None,
    video_path: Optional[str | Path] = None,
    proxy_fps: Optional[float] = None,
) -> Dict[str, Any]:
    """Execute instant (<35 ms) CPU HITL recompute over cached `raw_nlf.npz` + `audit.json`.

    `proxy_fps` defaults to the value stored in `meta.json` (written at ingest or seeding), so the telemetry timebase
    always matches the scrub proxy the browser plays (F-16).
    """
    t0 = time.perf_counter()
    ddir = Path(data_dir)
    npz_path = ddir / "raw_nlf.npz"
    if not npz_path.exists():
        raise FileNotFoundError(f"Cached 3D trajectory not found: {npz_path}")

    ov = dict(overrides or {})
    z = np.load(npz_path, allow_pickle=False)
    j3d_cam = z["joints3d_cam_m"].astype(np.float64)
    j2d = z["joints2d_px"].astype(np.float64)
    j_unc = z["joint_uncertainties_m"].astype(np.float64)
    j_in = z["joint_in_frame"].astype(bool)
    valid_mask = z["valid_mask"].astype(bool)
    boxes = z["bowler_boxes_xyxy"].astype(np.float64) if "bowler_boxes_xyxy" in z else None
    interp_gaps = z["interp_gap_frames"].astype(np.int32) if "interp_gap_frames" in z else None
    held_mask = z["held_frame_mask"].astype(bool) if "held_frame_mask" in z else None
    bml87_cam = z["bml_movi_87_cam_m"].astype(np.float64) if "bml_movi_87_cam_m" in z else None
    bml87_unc = z["bml_movi_87_unc_m"].astype(np.float64) if "bml_movi_87_unc_m" in z else None
    cov_world_fused = z["cov_world_fused"].astype(np.float64) if "cov_world_fused" in z else None
    dual_baseline_sin = float(z["dual_baseline_sin"]) if "dual_baseline_sin" in z else None
    all_tracks = json.loads(str(z["all_tracks_json"])) if "all_tracks_json" in z else []
    long_gap_mask = z["long_gap_mask"].astype(bool) if "long_gap_mask" in z else None
    tracking_gate: Dict[str, Any] = (
        json.loads(str(z["tracking_gate_json"])) if "tracking_gate_json" in z and str(z["tracking_gate_json"]).strip() else {}
    )
    track_frame_times = z["frame_times_s"].astype(np.float64) if "frame_times_s" in z else None
    all_track_boxes = z["all_track_boxes_xyxy"].astype(np.float64) if "all_track_boxes_xyxy" in z else None
    if long_gap_mask is not None and len(long_gap_mask) != len(valid_mask):
        long_gap_mask = None

    audit = VideoAudit.model_validate_json((ddir / "audit.json").read_text(encoding="utf-8"))
    base_cal = PitchCalibration.model_validate_json((ddir / "base_calibration.json").read_text(encoding="utf-8"))
    base_meta = json.loads((ddir / "meta.json").read_text(encoding="utf-8")) if (ddir / "meta.json").exists() else {}
    if dual_baseline_sin is None and "dual_baseline_sin" in base_meta:
        dual_baseline_sin = float(base_meta["dual_baseline_sin"])
    if proxy_fps is None:
        proxy_fps = float(base_meta.get("proxy_fps", 30.0))

    pipeline_mode = str(base_meta.get("pipeline_mode", "single_view_studio"))
    is_synthetic_proxy = (
        pipeline_mode in ("single_view_studio", "real_clip_fixture")
        or str(audit.video_path).startswith(("demo:", "fixture:"))
    )
    is_noiseless_synthetic = bool(base_meta.get("is_noiseless_synthetic", False))

    # 1. Capture rate typed or confirmed by the user (recompute override or confirm-fps). Every frame time is rescaled
    #    with the rate (P1-3) and the status becomes "confirmed". A rate never clears a repeated-frames flag; only an
    #    audit flagged under the older, looser rule that the current rule (8% or a run of 4) would not flag is cleared.
    fps_before = float(audit.fps)
    if ov.get("capture_fps_override") is not None:
        audit = retime_audit(audit, float(ov["capture_fps_override"]), "confirmed")
        if (
            audit.timebase_status == "edited_or_frozen"
            and audit.held_frame_ratio < EDITED_DUP_RATIO
            and audit.longest_held_run_frames < EDITED_DUP_RUN
        ):
            vfr_bad = bool(audit.is_vfr and (audit.frame_interval_cv or 0.0) > VFR_UNRELIABLE_CV)
            audit = audit.model_copy(update={"timebase_status": "user_fps_override", "timebase_unreliable": vfr_bad})

    arm = BowlingArm(ov["bowling_arm"]) if ov.get("bowling_arm") else BowlingArm(base_meta.get("bowling_arm", "right"))

    # 2. Calibration override (4-click MCC PnP or two-wicket pixels), on the pitch length the user gave for these marks
    #    (junior pitches) or the one stored at ingest
    cal = base_cal
    nlf_fx_used = float(base_meta.get("nlf_fx_used", base_cal.camera_matrix_K[0][0]))
    pitch_len = float(ov.get("pitch_length_m") or base_meta.get("pitch_length_m", MCC_PITCH_LENGTH_M))
    if ov.get("mcc_landmarks_px") and len(ov["mcc_landmarks_px"]) >= 4:
        lm_map = {k: (float(v[0]), float(v[1])) for k, v in ov["mcc_landmarks_px"].items()}
        cal = calibrate_from_mcc_landmarks(
            lm_map,
            width=audit.width,
            height=audit.height,
            is_panning_camera=base_cal.is_panning_camera,
            pitch_length_m=pitch_len,
        )
    elif ov.get("two_wickets_px"):
        tw = ov["two_wickets_px"]
        cal = solve_two_wicket_calibration(
            h_near_px=float(tw["h_near_px"]),
            base_near_y_px=float(tw["base_near_y_px"]),
            h_far_px=float(tw["h_far_px"]),
            base_far_y_px=float(tw["base_far_y_px"]),
            width=audit.width,
            height=audit.height,
            is_panning_camera=base_cal.is_panning_camera,
            pitch_length_m=pitch_len,
        )
    # K consistency gate (N1): metric-scale outputs need the calibrated focal length to match the one NLF used.
    k_ok = k_consistent_with_pose(cal, nlf_fx_used)
    needs_gpu_refit_for_K = not k_ok
    cal = cal.model_copy(update={"k_consistent_with_pose": k_ok})

    # 3. Optional 3-DOF Rotational Pan Tracking (M2B) when enabled + MCC calibrated + REAL textured video available (Bug #4)
    pan_summary: Optional[Dict[str, Any]] = None
    pan_res_verified = None
    camera_poses_per_frame: Optional[List[Dict[str, Any]]] = None
    if ov.get("enable_pan_tracking") and is_synthetic_proxy:
        pan_summary = {
            "is_verified": False,
            "median_residual_px": 0.0,
            "p90_residual_px": 0.0,
            "max_pan_deg": 0.0,
            "sigma_pan_deg": 0.0,
            "verification_reason": (
                "3-DOF background pan tracking requires real video footage with background texture "
                "(not applicable to synthetic stick-figure demo or cached fixture proxies)."
            ),
        }
        j3d_world = transform_cam_to_pitch_world(j3d_cam, cal)
    elif ov.get("enable_pan_tracking") and cal.is_intrinsics_calibrated and video_path and Path(video_path).exists():
        src_indices = audit.source_frame_indices or list(range(j3d_cam.shape[0]))
        pan_res = track_camera_rotation_3dof_video(
            video_path=video_path,
            source_frame_indices=src_indices,
            K=np.asarray(cal.camera_matrix_K, dtype=np.float64),
            R_anchor=np.asarray(cal.rotation_matrix_R, dtype=np.float64),
            t_anchor=np.asarray(cal.translation_t, dtype=np.float64),
            anchor_frame=int(ov.get("pan_anchor_frame", len(src_indices) // 2)),
            bowler_boxes_xyxy=boxes,
        )
        pan_summary = {
            "is_verified": pan_res.is_verified,
            "median_residual_px": pan_res.median_residual_px,
            "p90_residual_px": pan_res.p90_residual_px,
            "max_pan_deg": pan_res.max_pan_deg,
            "sigma_pan_deg": pan_res.sigma_pan_deg,
            "verification_reason": pan_res.verification_reason,
        }
        if pan_res.is_verified:
            pan_res_verified = pan_res
            j3d_world = transform_cam_to_pitch_world_per_frame(j3d_cam, pan_res.R_per_frame, pan_res.t_per_frame)
            # Never claim metric calibration if K shifted >15% without a GPU NLF refit OR base cal wasn't metric!
            metric_ok = bool(cal.is_metric_calibrated and not needs_gpu_refit_for_K)
            cal = cal.model_copy(
                update={
                    "is_panning_camera": False,
                    "is_metric_calibrated": metric_ok,
                    "heading_sigma_deg": round(math.hypot(cal.heading_sigma_deg, pan_res.sigma_pan_deg), 2),
                    "calibration_notes": list(cal.calibration_notes) + [pan_res.verification_reason],
                }
            )
            camera_poses_per_frame = [
                {"frame": i, "R": np.round(pan_res.R_per_frame[i], 5).tolist(), "t": np.round(pan_res.t_per_frame[i], 4).tolist()}
                for i in range(len(pan_res.R_per_frame))
            ]
        else:
            j3d_world = transform_cam_to_pitch_world(j3d_cam, cal)
    else:
        j3d_world = transform_cam_to_pitch_world(j3d_cam, cal)

    # 4. Event spotting + optional human causal-clamped event overrides (passes held_frame_mask on edited/frozen clips! Bug #6 / P1-1)
    is_frozen_clip = (
        audit.timebase_status == "edited_or_frozen"
        or audit.held_frame_ratio >= 0.08
        or audit.longest_held_run_frames >= 3
    )
    n_fr = j3d_world.shape[0]
    held_use = held_mask if (held_mask is not None and len(held_mask) == n_fr and is_frozen_clip) else None

    def _detect(
        world: np.ndarray, aud: VideoAudit, ball_release: Optional[Tuple[float, float]] = None, rel_sigma: Optional[float] = None
    ) -> DeliveryEvents:
        return detect_delivery_events(
            world,
            fps=aud.fps,
            bowling_arm=arm,
            joint_in_frame=j_in,
            source_frame_indices=aud.source_frame_indices or None,
            held_frame_mask=held_use,
            frame_times_s=aud.frame_times_s if len(aud.frame_times_s) == n_fr else None,
            ball_release=ball_release,
            joints2d_px=j2d if j2d.shape[:2] == (n_fr, 24) else None,
            camera_moving=bool(cal.is_panning_camera),
            capture_fps_rel_sigma=fps_rel_sigma(aud) if rel_sigma is None else rel_sigma,
        )

    # Capture rate from the bowler's motion (RealVideoAudit F1, Q17), for real video still at the file's playback rate:
    # computed once, cached in audit.json, and adopted as "estimated" only when slow motion is clear. Otherwise a
    # suspected slow motion keeps the file's rate and time-derived metrics are withheld until the rate is confirmed.
    if (
        audit.fps_status == "container"
        and not is_synthetic_proxy
        and pipeline_mode != "dual_3d_ray_fusion"
        and not str(audit.video_path).startswith("dual:")
        and n_fr >= 10
    ):
        est = audit.fps_estimate
        if est is None:
            est = _estimate_capture_fps(j3d_cam, j3d_world, audit, _detect)
            _write_atomic(ddir / "audit.json", audit.model_copy(update={"fps_estimate": est}).model_dump_json(indent=2))
        audit = audit.model_copy(update={"fps_estimate": est})
        adopted = _adopted_fps(est, float(audit.fps))
        if adopted is not None:
            audit = retime_audit(
                audit,
                adopted,
                "estimated",
                note=(
                    f"This looks like slow motion: analysed at about {adopted:.0f} fps, estimated from the bowler's "
                    "motion. Confirm the frame rate it was filmed at to narrow the timing ranges."
                ),
            )
    if track_frame_times is not None and abs(float(audit.fps) - fps_before) > 1e-9:
        track_frame_times = track_frame_times * (fps_before / float(audit.fps))

    events = _detect(j3d_world, audit)
    # Delivery direction from the stride (RealVideoAudit F6): self-calibrations only, then the events again.
    if cal.method in SELF_CAL_METHODS and pan_res_verified is None and events.is_complete_delivery:
        cal_dir = align_stride_axis_sign(
            cal, j3d_cam, events.bfc.frame_float, events.ffc.frame_float, arm == BowlingArm.RIGHT
        )
        if cal_dir is not cal:
            cal = cal_dir
            j3d_world = transform_cam_to_pitch_world(j3d_cam, cal)
            events = _detect(j3d_world, audit)
    # Physical release (N9) from ball detections near the hand, when supplied (CLI `ball_candidates`)
    if ov.get("ball_candidates") and events.is_complete_delivery and not ov.get("event_overrides"):
        wri_i = JOINT_IDX["rwri" if arm == BowlingArm.RIGHT else "lwri"]
        m_per_px = np.maximum(j3d_cam[:, wri_i, 2], 0.5) / max(nlf_fx_used, 1.0)
        sep = detect_ball_hand_separation(ov["ball_candidates"], j2d[:, wri_i], m_per_px, events.br.frame_float, audit.fps)
        if sep is not None:
            events = _detect(j3d_world, audit, ball_release=(sep.frame_float, sep.sigma_ms))
    if ov.get("event_overrides"):
        events = apply_causal_event_overrides(
            events,
            ov["event_overrides"],
            fps=audit.fps,
            n_frames=n_fr,
            source_frame_indices=audit.source_frame_indices or None,
        )

    # 5. Stage 3 kinematics (Bug #2 & P1-2: skip monocular Rician debiasing on noiseless or dual-fused skeletons)
    kin = extract_fast_bowling_kinematics(
        j3d_world,
        events,
        fps=audit.fps,
        bowling_arm=arm,
        joint_uncertainties_m=j_unc,
        joint_in_frame=j_in,
        interp_gap_frames=interp_gaps,
        camera_R_w2c=None if cov_world_fused is not None else np.asarray(cal.rotation_matrix_R, dtype=np.float64),
        debias_near_straight=(not is_noiseless_synthetic) and (cov_world_fused is None),
        long_gap_mask=long_gap_mask,
    )

    # Stage 3 Kinematic panning cross-check (pipeline.py parity! Bug #6)
    if (not cal.is_panning_camera) and (pan_res_verified is None) and (not is_synthetic_proxy):
        pelv_2d_x = j2d[valid_mask, JOINT_IDX["pelv"], 0]
        if len(pelv_2d_x) >= 5:
            x_span_frac = float(np.ptp(pelv_2d_x)) / max(audit.width, 1)
            is_side_ish = cal.view_class in (
                CameraViewClass.SIDE_ON_RIGHT,
                CameraViewClass.SIDE_ON_LEFT,
                CameraViewClass.OPEN_SIDE_45,
            )
            if is_side_ish and x_span_frac < 0.22 and abs(kin.scalars.get("runup_speed_mps", 0.0)) < 1.3:
                cal = cal.model_copy(
                    update={
                        "is_panning_camera": True,
                        "is_metric_calibrated": False,
                        "calibration_notes": list(cal.calibration_notes)
                        + [
                            f"Kinematic pan check: bowler stayed centered (2D X span={x_span_frac:.2f}w, "
                            f"apparent speed={kin.scalars.get('runup_speed_mps', 0.0):.2f} m/s); "
                            "ground-referenced translation suppressed."
                        ],
                    }
                )

    # Ground-plane feet (N15): planted heels cast onto the calibrated pitch (per-frame poses when the pan was verified
    # as rotation only), foot-contact refinement unless the user edited events, and kinematics with ground stride.
    K_pose = np.array(
        [[nlf_fx_used, 0.0, 0.5 * audit.width], [0.0, nlf_fx_used, 0.5 * audit.height], [0.0, 0.0, 1.0]], dtype=np.float64
    )
    feet = cast_planted_feet(
        kin,
        cal,
        events,
        joints2d_px=j2d,
        joints_cam_m=j3d_cam,
        markers87_cam_m=bml87_cam,
        K_pose=K_pose,
        R_per_frame=pan_res_verified.R_per_frame if pan_res_verified is not None else None,
        t_per_frame=pan_res_verified.t_per_frame if pan_res_verified is not None else None,
        pan_verified=pan_res_verified is not None,
    )
    if feet.is_ground_cast:
        events_before = events
        if not ov.get("event_overrides"):
            events = refine_foot_contacts(
                events, feet, audit.fps, audit.frame_times_s if len(audit.frame_times_s) == j3d_world.shape[0] else None
            )
        if events is events_before:
            kin = apply_planted_stride(kin, feet.planted_world())
        else:
            kin = extract_fast_bowling_kinematics(
                j3d_world,
                events,
                fps=audit.fps,
                bowling_arm=arm,
                joint_uncertainties_m=j_unc,
                joint_in_frame=j_in,
                interp_gap_frames=interp_gaps,
                camera_R_w2c=None if cov_world_fused is not None else np.asarray(cal.rotation_matrix_R, dtype=np.float64),
                debias_near_straight=(not is_noiseless_synthetic) and (cov_world_fused is None),
                planted_feet_world=feet.planted_world(),
                long_gap_mask=long_gap_mask,
            )

    isb_obj = None
    bml87_world_use: Optional[np.ndarray] = None
    isb_summary: Optional[Dict[str, Any]] = None
    if bml87_cam is not None and bml87_cam.shape[0] == j3d_cam.shape[0]:
        # De-rotate bml_movi_87 per-frame when 3-DOF pan tracking is verified (P0-2 #4)
        if pan_res_verified is not None:
            bml87_world = transform_cam_to_pitch_world_per_frame(bml87_cam, pan_res_verified.R_per_frame, pan_res_verified.t_per_frame)
        else:
            bml87_world = transform_cam_to_pitch_world(bml87_cam, cal)
        bml87_world_use = bml87_world
        isb = extract_isb_anatomy_kinematics(
            bml87_world,
            events,
            bowling_arm=arm,
            markers_unc_87=bml87_unc,
            cal=cal,
        )
        isb_obj = isb
        isb_summary = {
            "scalars": isb.scalars,
            "metrics": {k: m.model_dump() for k, m in isb.metrics.items()},
            "error_model": isb.error_model,
            "front_foot_strike_mode": isb.front_foot_strike_mode,
        }

    # 6. Stage 4 uncertainty & Stage 5 FactSheet (zero unvalidated 0-100 composites!)
    workload_ctx: Optional[WorkloadContext] = None
    if ov.get("workload"):
        workload_ctx = WorkloadContext.model_validate(ov["workload"])

    cal_overridden = bool(ov.get("mcc_landmarks_px") or ov.get("two_wickets_px"))
    profile_h = base_meta.get("bowler_height_m")
    profile_h = float(profile_h) if profile_h is not None and float(profile_h) > 0.5 else None
    if (
        cov_world_fused is not None
        and cov_world_fused.shape[:2] == (j3d_world.shape[0], 24)
        and (not cal_overridden)
        and pan_res_verified is None
    ):
        metrics = quantify_and_gate_metrics(
            kin, audit, cal, events=events, dual_baseline_sin=float(dual_baseline_sin or 0.0), cov_world=cov_world_fused,
            profile_height_m=profile_h,
        )
    else:
        metrics = quantify_and_gate_metrics(
            kin, audit, cal, events=events, dual_baseline_sin=dual_baseline_sin, profile_height_m=profile_h
        )

    # Propagate 3-DOF rotational pan translational drift D * sigma_pan_rad into world translation metrics (P1-2)
    if pan_res_verified is not None and pan_res_verified.sigma_pan_deg > 0.0:
        cam_pos = np.asarray(cal.camera_position_world_m, dtype=np.float64)
        pelv_mean = np.mean(j3d_world[:, JOINT_IDX["pelv"]], axis=0)
        cam_dist_m = max(float(np.linalg.norm(cam_pos - pelv_mean)), 2.0)
        drift_m = cam_dist_m * math.radians(pan_res_verified.sigma_pan_deg)
        dt_run = max(min(0.22, events.bfc.frame_float / max(audit.fps, 1.0)), 1.0 / max(audit.fps, 1.0))
        pan_extras = {
            "runup_speed_mps": drift_m / max(dt_run, 0.04),
            "stride_length_pct_stature": 100.0 * drift_m / (profile_h or max(kin.estimated_stature_m, 1.0)),
            "follow_through_drift_deg": math.degrees(math.atan2(drift_m, 1.2)),
        }
        for pk, s_extra in pan_extras.items():
            me = metrics.get(pk)
            if me is None:
                continue
            metrics[pk] = inflate_metric_sigma(
                me,
                s_extra,
                sup_thresh=float(METRIC_SPECS[pk][3]),
                reason_label=f"camera-pan drift uncertainty at {cam_dist_m:.1f} m",
            )

    # Wire M2D calibrated side-on wrist-ROI optical ball speed estimator on real video footage (skip stick-figure demos!)
    if video_path and Path(video_path).exists() and (not is_synthetic_proxy) and (not str(audit.video_path).startswith("dual:")):
        wri_i = JOINT_IDX["rwri" if arm == BowlingArm.RIGHT else "lwri"]
        wri_unc_br = float(j_unc[min(events.br.frame_idx, len(j_unc) - 1), wri_i])
        ball_res = estimate_ball_release_speed_video(
            video_path=video_path,
            joints2d_px=j2d,
            joints_world_m=j3d_world,
            audit=audit,
            cal=cal,
            events=events,
            bowling_arm=arm,
            wrist_unc_m=max(wri_unc_br, 0.12),
        )
        metrics["ball_release_speed_kph"] = ball_res.metric
    elif (
        str(audit.video_path).startswith("dual:")
        and events.is_complete_delivery
        and base_meta.get("cached_ball_speed_metric")
        and ov.get("capture_fps_override") is None
        and not (isinstance(ov.get("event_overrides"), dict) and ov["event_overrides"].get("br_frame") is not None)
    ):
        from ..schemas import MetricEstimate

        metrics["ball_release_speed_kph"] = MetricEstimate.model_validate(base_meta["cached_ball_speed_metric"])

    use_fused_cov = (
        cov_world_fused is not None
        and cov_world_fused.shape[:2] == (j3d_world.shape[0], 24)
        and (not cal_overridden)
        and pan_res_verified is None
    )
    v5_bundle = extract_and_quantify_v5_biomechanics(
        kin=kin,
        audit=audit,
        cal=cal,
        events=events,
        workload=workload_ctx,
        isb=isb_obj,
        markers_world_87=bml87_world_use,
        dual_baseline_sin=dual_baseline_sin,
        cov_world_fused=cov_world_fused if use_fused_cov else None,
        planted_feet=feet,
    )
    release_profile = compute_release_profile(
        kin,
        audit,
        cal,
        events,
        feet=feet,
        joints2d_px=j2d,
        R_per_frame=pan_res_verified.R_per_frame if pan_res_verified is not None else None,
        t_per_frame=pan_res_verified.t_per_frame if pan_res_verified is not None else None,
        pan_verified=pan_res_verified is not None,
        profile_height_m=base_meta.get("bowler_height_m"),
        sex=workload_ctx.sex if workload_ctx is not None else "male",
        dual_baseline_sin=dual_baseline_sin,
    )

    metrics = gate_metrics_on_k_consistency(metrics, k_ok)
    v5_bundle.v5_metrics = gate_metrics_on_k_consistency(v5_bundle.v5_metrics, k_ok)
    # Cause-specific refusal (RealVideoAudit F8): lost or too-small bowler, unconfirmed slow motion, repeated frames,
    # a moving camera, no release. Every metric is withheld on a refused ball.
    refusing_gate = _tracking_refusal(tracking_gate, valid_mask, long_gap_mask, events, track_frame_times)
    refusal = diagnose_refusal(audit, cal, events, tracking_gate=refusing_gate)
    fs = build_fact_sheet(
        bowler_id=bowler_id,
        bowling_arm=arm,
        action_class=kin.action_class,
        pose_backend=str(base_meta.get("pipeline_mode", "single_view_studio")),
        audit=audit,
        cal=cal,
        events=events,
        metrics=metrics,
        workload=workload_ctx,
        v5_bundle=v5_bundle,
        v6_metrics=release_profile.v6_metrics,
        metadata={
            "tracking_gate": tracking_gate or None,
            "refusal": refusal,
            "fps_prompt": fps_prompt(audit),
            "profile_height_m": base_meta.get("bowler_height_m"),
            "estimated_stature_m": round(float(kin.estimated_stature_m), 3),
        },
    )
    fs = fs.model_copy(update={"v6_metrics": gate_metrics_on_k_consistency(fs.v6_metrics, k_ok)})
    fs = attach_ball_analysis(ddir, fs, camera_poses_per_frame)
    if refusal is not None:
        fs = _refuse_fact_sheet(fs, refusal_text(refusal))
    has_real_vid = bool(base_meta.get("has_real_video", False))
    s_kind = "real" if (is_synthetic_proxy and has_real_vid) else ("synthetic" if is_synthetic_proxy else None)
    story = hydrate_coaching_story(
        fs,
        delivery_id=ddir.name,
        is_sample=bool(is_synthetic_proxy),
        sample_kind=s_kind,
    )
    fs = fs.model_copy(update={"coaching_story": story})
    report = generate_grounded_report(fs)
    report_md = render_report_markdown(fs, report)

    telemetry = build_telemetry_v2(
        joints_world_m=kin.joints_world_smoothed if kin.joints_world_smoothed is not None else j3d_world,
        joints2d_px=j2d,
        joint_uncertainties_m=j_unc,
        joint_in_frame=j_in,
        kin_series=kin.series,
        audit=audit,
        cal=cal,
        events=events,
        proxy_fps=proxy_fps,
        all_tracks=all_tracks,
        all_track_boxes=all_track_boxes,
        camera_poses_per_frame=camera_poses_per_frame,
        isb_summary=isb_summary,
        needs_gpu_refit_for_K=needs_gpu_refit_for_K,
        bowling_arm=arm,
        com_world_m=v5_bundle.com_world_m,
        sequence_series=v5_bundle.sequence_series,
        wrist_rel_speed_mps=v5_bundle.wrist_rel_speed_mps,
    )

    # Write through temp files and rename, so a concurrent GET never reads a half-written file (F-29)
    _write_atomic(ddir / "fact_sheet.json", fs.model_dump_json(indent=2))
    _write_atomic(ddir / "telemetry.json", json.dumps(telemetry))
    _write_atomic(ddir / "coaching_report.md", report_md)

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return {
        "fact_sheet": fs,
        "story": story,
        "report": report,
        "report_markdown": report_md,
        "telemetry": telemetry,
        "isb_summary": isb_summary,
        "pan_summary": pan_summary,
        "recompute_ms": round(elapsed_ms, 2),
        "needs_gpu_refit_for_K": needs_gpu_refit_for_K,
        "fps_prompt": fps_prompt(audit),
        "refusal": refusal,
        "kin": kin,
        "joints_world_m": j3d_world,
    }


def compute_session_comparison(deliveries: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Wire Pillar 3 `evaluate_repeatability` + FFC-aligned multi-ball spaghetti envelopes & fatigue drift."""
    fact_sheets: List[BiomechanicalFactSheet] = []
    labels: List[str] = []
    curves_by_metric: Dict[str, List[Tuple[str, np.ndarray, np.ndarray]]] = {
        "front_knee_deg": [],
        "thorax_lat_flex_deg": [],
        "trunk_flex_deg": [],
        "shoulder_yaw_deg": [],
    }
    drift_series: Dict[str, List[Dict[str, Any]]] = {
        "front_knee_br_deg": [],
        "thorax_lat_flex_br_deg": [],
        "shoulder_counter_rotation_deg": [],
        "trunk_flexion_delta_deg": [],
    }

    for idx, d in enumerate(deliveries):
        if not d.get("fact_sheet_json"):
            continue
        fs = BiomechanicalFactSheet.model_validate_json(d["fact_sheet_json"])
        if not fs.events.is_complete_delivery:
            continue
        fact_sheets.append(fs)
        lbl = d.get("label") or f"Ball {idx + 1}"
        labels.append(lbl)

        for mk in drift_series:
            me = fs.metrics.get(mk)
            if me and (not me.suppressed) and me.value is not None:
                drift_series[mk].append({"ball_index": idx + 1, "label": lbl, "value": me.value, "ci_low": me.ci_low, "ci_high": me.ci_high})

        tel_path = Path(d["data_dir"]) / "telemetry.json"
        if tel_path.exists():
            tel = json.loads(tel_path.read_text(encoding="utf-8"))
            t_ms = np.asarray(tel.get("time_rel_ffc_ms", []), dtype=np.float64)
            ks = tel.get("kin_series", {})
            for ck in curves_by_metric:
                if ck in ks and len(ks[ck]) == len(t_ms) and len(t_ms) >= 5:
                    curves_by_metric[ck].append((lbl, t_ms, np.asarray(ks[ck], dtype=np.float64)))

    rep_pillar = evaluate_repeatability(fact_sheets) if len(fact_sheets) >= 2 else None

    # Resample multi-ball waveforms onto shared FFC-aligned grid [-300 ms, +220 ms] for mean +- 1 SD spaghetti plot
    t_grid = np.linspace(-300.0, 220.0, 105)
    spaghetti: Dict[str, Any] = {}
    for ck, items in curves_by_metric.items():
        if not items:
            continue
        interp_rows = []
        per_ball = []
        for lbl, t_arr, y_arr in items:
            yi = np.interp(t_grid, t_arr, y_arr, left=np.nan, right=np.nan)
            interp_rows.append(yi)
            per_ball.append({"label": lbl, "values": [None if not math.isfinite(v) else round(float(v), 2) for v in yi]})
        mat = np.asarray(interp_rows, dtype=np.float64)
        with np.errstate(all="ignore"):
            mu = np.nanmean(mat, axis=0)
            sd = np.nanstd(mat, axis=0)
        spaghetti[ck] = {
            "time_ms": [round(float(x), 1) for x in t_grid],
            "mean": [None if not math.isfinite(v) else round(float(v), 2) for v in mu],
            "sd": [None if not math.isfinite(v) else round(float(v), 2) for v in sd],
            "balls": per_ball,
        }

    # Simple linear slope across spell balls for within-spell fatigue drift indicator
    fatigue_slopes: Dict[str, Optional[float]] = {}
    for mk, pts in drift_series.items():
        if len(pts) >= 3:
            xs = np.array([p["ball_index"] for p in pts], dtype=np.float64)
            ys = np.array([p["value"] for p in pts], dtype=np.float64)
            slope = float(np.polyfit(xs, ys, 1)[0])
            fatigue_slopes[mk] = round(slope, 2)
        else:
            fatigue_slopes[mk] = None

    return {
        "completed_deliveries_count": len(fact_sheets),
        "delivery_labels": labels,
        "repeatability": rep_pillar.model_dump() if rep_pillar is not None else None,
        "spaghetti_curves": spaghetti,
        "spell_drift_points": drift_series,
        "spell_drift_slope_per_ball": fatigue_slopes,
    }


_SAMPLE_BOWLER_ID = "bwl_demo"
_SAMPLE_SESSION_ID = "ses_demo"
_SAMPLE_BOWLER_NAME = "Sample bowler"
_SAMPLE_SESSION_TITLE = "Sample session: synthetic 240 fps balls and real public clips"
_SAMPLE_SESSION_NOTES = (
    "Sample data to explore the studio. The synthetic balls are labelled synthetic: four side-on balls, one from "
    "behind the bowler with a simulated ball flight, and the two phones fused in 3D. The clip samples come from "
    "public videos used locally for research only, and each label says whether its video is downloaded."
)
# Defaults older seed versions wrote. Each is replaced only while it is unchanged, so user renames survive.
_LEGACY_BOWLER_NAMES: Tuple[str, ...] = ("Demo Pace Bowler (Studio Showcase)",)
_LEGACY_SESSION_TITLES: Tuple[str, ...] = (
    "Phase 2 Showcase — Calibrated 240 fps Spell & Real-Clip Fixtures",
    "Studio v5 Showcase — 4-Ball 240 fps Spell & Real Net Footage",
    "Samples: synthetic 240 fps spell and public net clips",
)
_LEGACY_SESSION_NOTES: Tuple[str, ...] = (
    "Includes MCC-calibrated 240 fps Side-On & Rear-On views for Dual-Phone 3D Fusion plus verified v4 real-clip fixtures.",
    "Includes real Dale Steyn & Indoor 120 fps videos plus a 4-ball MCC-calibrated 240 fps spell with ISB 87-marker anatomy.",
    "Sample data to explore the studio. Synthetic balls are labelled synthetic; clip samples say whether the video is present.",
)

# Labels older seed versions wrote. A sample whose label still equals one of these was never renamed by the user,
# so an upgrade may replace it with the honest v6 label; any other label is the user's and is kept.
_LEGACY_SAMPLE_LABELS: Dict[str, Tuple[str, ...]] = {
    "del_demo_side_240": ("Ball 1 — Side-On 240 fps (MCC Calibrated)",),
    "del_demo_rear_240": ("Ball 1 — Rear 240 fps (Dual-Sync Mate)",),
    "del_demo_side_b2": ("Ball 2 — Side-On 240 fps (Mild Fatigue)",),
    "del_demo_side_b3": ("Ball 3 — Side-On 240 fps (Mid-Spell Drift)",),
    "del_demo_side_b4": ("Ball 4 — Side-On 240 fps (Late-Spell Knee Yield)",),
    "del_demo_dual_240": ("Spell Ball 1 — Dual-Phone 240 fps (Full 3D Sequence)",),
    "del_real_steyn": ("Dale Steyn — Real Net Video",),
    "del_real_indoor": ("Indoor Net 120fps — Real Front-On Video",),
    "del_real_mcgrath": ("Glenn McGrath — Incomplete Clip Example",),
}

# Real side-on 240 fps net clips (public videos, local research use only), seeded only when the clip is downloaded
# with scripts/fetch_public_samples.sh: (delivery id, pose fixture, clip file in data/public_clips).
REAL_SIDE_SAMPLES: Tuple[Tuple[str, str, str], ...] = (
    ("del_real_side_240a", "side_nets_240a_nlf_fixture.npz", "kaHTRKZkV8g.mp4"),
    ("del_real_side_240b", "side_nets_240b_nlf_fixture.npz", "AHKo81bfj10.mp4"),
)
PUBLIC_CLIP_NOTE = "Public video, used locally for research only and never redistributed."

# Synthetic cameras (distance in m from the crease look-at point, angles in degrees). The behind-the-bowler phone
# stands closer than the side-on one and a step to the off side of the stumps line, as a tripod behind the stumps
# would, so the ball stays large enough to follow after release and is never hidden by the bowler's follow-through.
_SIDE_CAMERA_DISTANCE_M = 9.8
_REAR_CAMERA_DISTANCE_M = 7.8
_REAR_CAMERA_ELEVATION_DEG = 6.0
_REAR_CAMERA_AZIMUTH_DEG = -7.0
# Rear cameras of older seeds as (distance, elevation, azimuth): seed 6.0 and older, then 6.1. Their landmark taps and
# bounce mark are swapped for the current ones on upgrade while the user has not changed them.
_LEGACY_REAR_CAMERAS: Tuple[Tuple[float, float, float], ...] = ((9.8, 6.0, 0.0), (7.8, 6.0, 0.0))


def sample_label(delivery_id: str, has_real_video: bool) -> str:
    """Honest sample labels (U3): always start with "Sample", never name a real player, say what is real."""
    if delivery_id == "del_real_steyn":
        return (
            "Sample: net session from behind the bowler (real clip, 25 fps)"
            if has_real_video
            else "Sample: net session from behind the bowler (pose only, clip not downloaded)"
        )
    if delivery_id == "del_real_indoor":
        return (
            "Sample: indoor nets, front-on (real clip, 120 fps slow motion)"
            if has_real_video
            else "Sample: indoor nets, front-on (pose only, clip not downloaded)"
        )
    if delivery_id == "del_real_mcgrath":
        return "Sample: incomplete clip (release not found)"
    if delivery_id in ("del_real_side_240a", "del_real_side_240b"):
        return f"Sample: side-on nets, 240 fps (public video), ball {1 if delivery_id.endswith('a') else 2}"
    return {
        "del_demo_side_240": "Sample: ball 1, side-on 240 fps (synthetic)",
        "del_demo_rear_240": "Sample: ball 1, behind the bowler 240 fps (synthetic, simulated ball)",
        "del_demo_side_b2": "Sample: ball 2, side-on 240 fps (synthetic)",
        "del_demo_side_b3": "Sample: ball 3, side-on 240 fps (synthetic)",
        "del_demo_side_b4": "Sample: ball 4, side-on 240 fps (synthetic)",
        "del_demo_dual_240": "Sample: ball 1, two phones fused in 3D (synthetic)",
    }.get(delivery_id, "Sample")


def _proxy_input_hash(*parts: Any) -> str:
    h = hashlib.sha1()
    for part in parts:
        if isinstance(part, np.ndarray):
            h.update(np.ascontiguousarray(part).tobytes())
        else:
            h.update(json.dumps(part, sort_keys=True, default=str).encode("utf-8"))
    return h.hexdigest()[:16]


def _write_atomic(path: Path, payload: Any) -> None:
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    tmp.write_text(json.dumps(payload) if not isinstance(payload, str) else payload, encoding="utf-8")
    tmp.replace(path)


def _read_json(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _sample_ball_world(
    jw: np.ndarray, br_frame: float, fps: float, speed_kmh: float, length_m: float, line_m: float, pitch_length_m: float = 20.12
) -> Tuple[np.ndarray, Any]:
    """Per-frame ball centre for a right-arm synthetic ball: in the hand until release, then the simulated flight."""
    wri, han = JOINT_IDX["rwri"], JOINT_IDX["rhan"]
    n = jw.shape[0]
    sim = simulate_ball_flight(
        release_ball_centre(jw, br_frame, wri, han), br_frame / fps, speed_kmh, pitch_length_m - length_m, line_m,
        pitch_length_m=pitch_length_m, end_time_s=n / fps,
    )
    ball = sim.positions_at_frames(fps, n)
    d = jw[:, han] - jw[:, wri]
    in_hand = jw[:, wri] + 0.10 * d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6)
    held = ~np.isfinite(ball[:, 0])
    ball[held] = in_hand[held]
    return ball, sim


def _seed_landmarks(az: float, el: float, distance_m: float, keys: List[str]) -> Tuple[Any, Any, Any, Dict[str, Tuple[float, float]]]:
    K, R, t, _ = make_virtual_camera(azimuth_deg=az, elevation_deg=el, distance_m=distance_m, fov_deg=46.0)
    return K, R, t, project_mcc_landmarks(K, R, t, keys, noise_px=0.5)


def _rounded_landmarks(lm_px: Dict[str, Tuple[float, float]]) -> Dict[str, List[float]]:
    return {k: [round(v[0], 1), round(v[1], 1)] for k, v in lm_px.items()}


class _SampleWriter:
    """Stores one sample delivery without ever overwriting user data (F-02).

    - A tombstoned sample (the user deleted it) is skipped.
    - An existing sample is left alone when the seed version is current.
    - On a version upgrade the sample's analysis is recomputed with the user's own overrides; the label changes only
      if it is still a legacy seed label. Notes, drawings, overrides and soft-delete state are kept, except a seed
      override the user never changed (`legacy_seed_overrides`), which follows the new seed geometry.
    - The proxy video is re-rendered only when its inputs changed (or the file is missing).
    """

    def __init__(self, db: StudioDatabase, session_id: str, is_current: bool) -> None:
        self.db = db
        self.session_id = session_id
        self.is_current = is_current

    def wants(self, did: str) -> bool:
        if self.db.is_tombstoned(did):
            return False
        return not (self.is_current and self.db.row_exists("deliveries", did))

    @staticmethod
    def proxy_is_fresh(ddir: Path, proxy_hash: str) -> bool:
        meta_p = ddir / "meta.json"
        if not (ddir / "scrub_proxy.mp4").exists() or not meta_p.exists():
            return False
        return _read_json(meta_p).get("proxy_input_hash") == proxy_hash

    def store(
        self,
        *,
        did: str,
        ddir: Path,
        label: str,
        meta: Dict[str, Any],
        seed_overrides: Dict[str, Any],
        inputs: Dict[str, Any],
        render_proxy: Any,
        proxy_hash: str,
        pipeline_mode: str,
        video_path: Optional[Path],
        n_frames: int,
        legacy_seed_overrides: Sequence[Dict[str, Any]] = (),
    ) -> None:
        existing = self.db.get_delivery(did)
        overrides_use = dict(existing["overrides"]) if existing else dict(seed_overrides)
        if existing and legacy_seed_overrides:
            swapped = False
            for key in seed_overrides:
                if any(key in old and overrides_use.get(key) == old[key] for old in legacy_seed_overrides):
                    overrides_use[key] = seed_overrides[key]
                    swapped = True
            if swapped:
                with self.db._conn() as con:
                    con.execute("UPDATE deliveries SET overrides_json = ? WHERE id = ?", (json.dumps(overrides_use), did))
        proxy_fresh = self.proxy_is_fresh(ddir, proxy_hash)
        _write_atomic(ddir / "meta.json", {**meta, "proxy_input_hash": proxy_hash if proxy_fresh else ""})
        res = recompute_delivery_cpu(ddir, bowler_id=label, overrides=overrides_use)
        proxy_mp4 = ddir / "scrub_proxy.mp4"
        if not proxy_fresh:
            proxy_mp4 = render_proxy(res)
            frames_cache = ddir / "frames"
            if frames_cache.exists():
                for fp_old in frames_cache.glob("*"):
                    fp_old.unlink(missing_ok=True)
            _write_atomic(ddir / "meta.json", {**meta, "proxy_input_hash": proxy_hash})
        video_use = video_path if video_path is not None else proxy_mp4
        if existing:
            legacy = _LEGACY_SAMPLE_LABELS.get(did, ())
            relabel = label if (existing["label"] in legacy or existing["label"].startswith("Sample:")) else None
            self.db.update_delivery_analysis(
                did,
                res["fact_sheet"].model_dump_json(),
                isb_summary=res["isb_summary"],
                pan_summary=res["pan_summary"],
                label=relabel,
                inputs=inputs,
                is_sample=True,
                video_path=video_use,
                proxy_path=proxy_mp4,
            )
        else:
            self.db.upsert_delivery(
                delivery_id=did,
                session_id=self.session_id,
                label=label,
                data_dir=ddir,
                video_path=video_use,
                proxy_path=proxy_mp4,
                pipeline_mode=pipeline_mode,
                start_frame=0,
                end_frame=n_frames,
                status="ready",
                fact_sheet_json=res["fact_sheet"].model_dump_json(),
                isb_summary=res["isb_summary"],
                pan_summary=res["pan_summary"],
                overrides=overrides_use,
                inputs=inputs,
                is_sample=True,
            )


def _refresh_sample_names(db: StudioDatabase) -> None:
    """Replace the old default bowler name and session title or notes, but only while they are unchanged."""
    with db._conn() as con:
        marks = ",".join("?" * len(_LEGACY_BOWLER_NAMES))
        con.execute(
            f"UPDATE bowlers SET name = ? WHERE id = ? AND name IN ({marks})",
            (_SAMPLE_BOWLER_NAME, _SAMPLE_BOWLER_ID, *_LEGACY_BOWLER_NAMES),
        )
        marks = ",".join("?" * len(_LEGACY_SESSION_TITLES))
        con.execute(
            f"UPDATE sessions SET title = ? WHERE id = ? AND title IN ({marks})",
            (_SAMPLE_SESSION_TITLE, _SAMPLE_SESSION_ID, *_LEGACY_SESSION_TITLES),
        )
        marks = ",".join("?" * len(_LEGACY_SESSION_NOTES))
        con.execute(
            f"UPDATE sessions SET notes = ? WHERE id = ? AND notes IN ({marks})",
            (_SAMPLE_SESSION_NOTES, _SAMPLE_SESSION_ID, *_LEGACY_SESSION_NOTES),
        )


def seed_demo_session(
    db: StudioDatabase,
    sessions_root: Path,
    fixtures_dir: Optional[Path] = None,
    public_clips_dir: Optional[Path] = None,
) -> Optional[str]:
    """Seed the sample session, additively and idempotently.

    Contents: a synthetic 4-ball 240 fps spell, a behind-the-bowler mate of ball 1 with a simulated ball flight
    (bounce pre-marked, so the Ball tab shows a measured speed), the two-phone fusion of ball 1, three pose fixtures
    from public clips (bound to the real videos when `data/public_clips` holds them), and two real side-on 240 fps
    net clips that appear only when their videos are downloaded. Samples are flagged `is_sample` and carry neutral
    labels; none names a real player.

    Seeding never deletes notes, never reverts renames, never touches workload logs after the first run and never
    brings back a sample (or the sample bowler or session) the user deleted. Returns the sample session id, or None
    when the user deleted the sample session or bowler.
    """
    if db.is_tombstoned(_SAMPLE_SESSION_ID) or db.is_tombstoned(_SAMPLE_BOWLER_ID):
        return None
    demo_ses_dir = sessions_root / _SAMPLE_SESSION_ID
    marker_file = demo_ses_dir / ".demo_seed_version"
    is_current = marker_file.exists() and marker_file.read_text(encoding="utf-8").strip() == _DEMO_SEED_VERSION

    bowler_is_new = not db.row_exists("bowlers", _SAMPLE_BOWLER_ID)
    if bowler_is_new:
        db.create_bowler(_SAMPLE_BOWLER_NAME, bowling_arm="right", age_band="adult", bowler_id=_SAMPLE_BOWLER_ID)
    if not db.row_exists("sessions", _SAMPLE_SESSION_ID):
        db.create_session(
            bowler_id=_SAMPLE_BOWLER_ID,
            title=_SAMPLE_SESSION_TITLE,
            notes=_SAMPLE_SESSION_NOTES,
            session_id=_SAMPLE_SESSION_ID,
        )
    _refresh_sample_names(db)
    session_id = _SAMPLE_SESSION_ID

    if bowler_is_new:
        today = datetime.now(timezone.utc).date()
        seeded_logs = [
            (26, 30, "net", "Rhythm and crease alignment", 6, 18, 1),
            (24, 42, "match", "Club match, 7 overs", 7, 30, 1),
            (21, 36, "net", "Target bowling", 6, 24, 1),
            (19, 30, "net", "Front-arm gather work", 6, 18, 1),
            (17, 36, "match", "Midweek T20 plus warm-up overs", 7, 24, 2),
            (14, 42, "net", "New-ball spell", 8, 30, 2),
            (12, 24, "net", "Short-run front-leg drill", 5, 18, 1),
            (10, 42, "match", "League match, 7 overs", 8, 30, 2),
            (8, 36, "net", "Yorkers and bouncers", 7, 24, 1),
            (5, 36, "net", "Target bowling", 7, 24, 1),
            (3, 42, "match", "Club match, 7 overs", 8, 30, 2),
            (1, 30, "net", "Front-leg and tempo check", 6, 18, 1),
        ]
        for d_ago, n_balls, s_type, note_txt, rpe_v, max_sp, sore_v in seeded_logs:
            db.add_workload_log(
                _SAMPLE_BOWLER_ID,
                (today - timedelta(days=d_ago)).isoformat(),
                n_balls,
                s_type,
                note_txt,
                rpe=rpe_v,
                max_spell_balls=max_sp,
                soreness_lumbar=sore_v,
                fatigue_level=2,
            )

    writer = _SampleWriter(db, session_id, is_current)
    clips_root = (
        Path(public_clips_dir)
        if public_clips_dir is not None
        else (Path(__file__).resolve().parents[3] / "data" / "public_clips")
    )
    lm_keys = [
        "bowling_crease_off", "bowling_crease_leg", "popping_crease_off",
        "popping_crease_leg", "stump_middle_base", "stump_middle_top",
    ]

    # Synthetic 4-ball 240 fps calibrated spell plus the ball-1 behind-the-bowler mate (generator output, untouched).
    # Columns: id, azimuth, elevation, run-up m/s, knee FFC, knee BR, trunk flexion BR, lateral flexion BR,
    # shoulder counter-rotation, delayed arm, lateral shift m, simulated ball (km/h, length m, line m).
    demo_specs = [
        ("del_demo_side_240", 90.0, 5.0, 5.95, 160.0, 171.0, 45.0, 36.0, 18.0, 149.0, 0.00, (132.0, 7.0, 0.10)),
        ("del_demo_rear_240", _REAR_CAMERA_AZIMUTH_DEG, _REAR_CAMERA_ELEVATION_DEG, 5.95, 160.0, 171.0, 45.0, 36.0, 18.0, 149.0, 0.00, (132.0, 7.0, 0.10)),
        ("del_demo_side_b2", 90.0, 5.0, 5.85, 160.0, 165.0, 43.0, 40.0, 22.0, 144.0, 0.03, (130.0, 6.6, 0.05)),
        ("del_demo_side_b3", 90.0, 5.0, 5.72, 159.0, 157.0, 41.0, 42.0, 25.0, 138.0, 0.06, (128.0, 7.6, 0.16)),
        ("del_demo_side_b4", 90.0, 5.0, 5.55, 159.0, 143.0, 38.0, 45.0, 28.0, 131.0, 0.09, (125.0, 8.4, 0.22)),
    ]
    need_dual = writer.wants("del_demo_dual_240")
    b1_dual_inputs: Dict[str, Dict[str, Any]] = {}
    for did, az, el, v_run, fk_ffc, fk_br, tf_br, lf_br, scr, delay_arm, z_shift_m, ball_spec in demo_specs:
        is_mate = did in ("del_demo_side_240", "del_demo_rear_240")
        is_rear = did == "del_demo_rear_240"
        if not writer.wants(did) and not (need_dual and is_mate):
            continue
        params = SyntheticDeliveryParams(
            bowler_arm=BowlingArm.RIGHT,
            fps=240.0,
            runup_speed_mps=v_run,
            front_knee_ffc_deg=fk_ffc,
            front_knee_br_deg=fk_br,
            trunk_flexion_br_deg=tf_br,
            thorax_lat_flex_br_deg=lf_br,
            shoulder_counter_rot_deg=scr,
            delayed_arm_ffc_deg=delay_arm,
        )
        jw, gt = generate_synthetic_delivery(params)
        # Over-the-wicket stump corridor offset plus a small ball-to-ball lateral spread
        jw[:, :, 2] += 0.58 + z_shift_m
        if did != "del_demo_side_b4":
            jw[:, [JOINT_IDX["lhip"], JOINT_IDX["lkne"], JOINT_IDX["lank"], JOINT_IDX["ltoe"]], 2] -= 0.07

        cam_dist = _REAR_CAMERA_DISTANCE_M if is_rear else _SIDE_CAMERA_DISTANCE_M
        K, R, t, lm_px = _seed_landmarks(az, el, cam_dist, lm_keys)
        j2d, j_cam = project_world_points(jw, K, R, t)
        cal = calibrate_from_mcc_landmarks(lm_px, 1280, 720, K=K)
        n = jw.shape[0]
        j_in_arr = np.ones((n, 24), dtype=np.bool_)
        audit = VideoAudit(
            video_path=f"demo:{did}",
            width=1280,
            height=720,
            fps=240.0,
            container_fps=240.0,
            num_frames=n,
            raw_num_frames=n,
            duration_s=round(n / 240.0, 3),
            median_laplacian_var=320.0,
            blur_grade="crisp",
            blur_roi_method="bowler_roi",
            fps_grade="high_speed_240",
            est_arm_deg_per_frame=round(2300.0 / 240.0, 2),
            est_ball_m_per_frame=round(38.89 / 240.0, 3),
            timebase_status="verified_native",
            source_frame_indices=list(range(n)),
        )
        if is_mate:
            b1_dual_inputs[did] = {
                "jw": transform_cam_to_pitch_world(j_cam, cal),
                "cal": cal,
                "audit": audit,
                "unc": np.full((n, 24), 0.025, dtype=np.float64),
                "in_frame": j_in_arr,
                "K": K,
                "R": R,
                "t": t,
                "ball_spec": ball_spec,
                "br_frame": float(gt["br_frame"]),
            }
        if not writer.wants(did):
            continue

        ddir = sessions_root / session_id / did
        ddir.mkdir(parents=True, exist_ok=True)
        m87_world = synthesize_bml_movi_87_from_smpl24(jw, BowlingArm.RIGHT, anterior_pelvic_tilt_deg=16.0, front_foot_splay_deg=11.0)
        m87_cam = np.einsum("ij,tkj->tki", R, m87_world) + t[None, None, :]
        np.savez_compressed(
            ddir / "raw_nlf.npz",
            joints3d_cam_m=j_cam.astype(np.float32),
            joints2d_px=j2d.astype(np.float32),
            joint_uncertainties_m=np.full((n, 24), 0.025, dtype=np.float32),
            joint_in_frame=j_in_arr,
            valid_mask=np.ones(n, dtype=np.bool_),
            bml_movi_87_cam_m=m87_cam.astype(np.float32),
            bml_movi_87_unc_m=np.full((n, 87), 0.022, dtype=np.float32),
        )
        (ddir / "audit.json").write_text(audit.model_dump_json(indent=2), encoding="utf-8")
        (ddir / "base_calibration.json").write_text(cal.model_dump_json(indent=2), encoding="utf-8")
        lbl = sample_label(did, has_real_video=False)
        wire = project_mcc_wireframe_2d(cal)
        ball_w, sim = _sample_ball_world(jw, float(gt["br_frame"]), 240.0, *ball_spec)

        def _render_side(res: Dict[str, Any], _j2d: np.ndarray = j2d, _ddir: Path = ddir, _wire: Dict[str, Any] = wire,
                         _jin: np.ndarray = j_in_arr, _cam: Tuple[Any, Any, Any] = (K, R, t), _jw: np.ndarray = jw,
                         _ball: np.ndarray = ball_w) -> Path:
            return render_synthetic_proxy_video(
                _j2d, 1280, 720, _ddir / "scrub_proxy.mp4", proxy_fps=30.0, mcc_wireframe_2d=_wire,
                joint_in_frame=_jin, bowling_arm="right", br_frame_idx=int(res["fact_sheet"].events.br.frame_idx),
                camera=_cam, joints_world_m=_jw, ball_world_m=_ball,
            )

        meta = {
            "bowling_arm": "right",
            "pipeline_mode": "single_view_studio",
            "nlf_fx_used": float(K[0, 0]),
            "is_noiseless_synthetic": True,
            "has_real_video": False,
            "proxy_fps": 30.0,
            "sample_ball_truth": sim.truth(240.0),
        }
        legacy_ov: List[Dict[str, Any]] = []
        if is_rear:
            # The simulated ball is what this sample's video shows; the bowler, camera and ball are all synthetic.
            meta["has_rendered_ball"] = True

            def _bounce_marks(Kc: np.ndarray, Rc: np.ndarray, tc: np.ndarray) -> Dict[str, Any]:
                b_uv, _ = project_world_points(sim.bounce_centre_m[None, :], Kc, Rc, tc)
                return {
                    "bounce_frame": sim.bounce_frame(240.0),
                    "bounce_px": [round(float(b_uv[0, 0]), 2), round(float(b_uv[0, 1]), 2)],
                    "release_frame": None,
                    "bounce_source": "user",
                }

            legacy_marks = []
            for old_dist, old_el, old_az in _LEGACY_REAR_CAMERAS:
                Ko, Ro, to, old_lm = _seed_landmarks(old_az, old_el, old_dist, lm_keys)
                legacy_ov.append({"mcc_landmarks_px": _rounded_landmarks(old_lm)})
                legacy_marks.append(_bounce_marks(Ko, Ro, to))
            # Pre-mark the true bounce through the same marks file the Ball tab's POST writes, so the first run shows
            # a measured speed. Never re-mark once this sample has carried a simulated ball (the user may have cleared
            # it), except to move an older seed's untouched mark onto the current camera.
            had_ball = bool(_read_json(ddir / "meta.json").get("has_rendered_ball"))
            marks_now = _read_json(ddir / BALL_MARKS_FILENAME) if (ddir / BALL_MARKS_FILENAME).exists() else None
            if (marks_now is None and not (had_ball and db.row_exists("deliveries", did))) or marks_now in legacy_marks:
                save_ball_marks(ddir, _bounce_marks(K, R, t))

        writer.store(
            did=did,
            ddir=ddir,
            label=lbl,
            meta=meta,
            seed_overrides={"mcc_landmarks_px": _rounded_landmarks(lm_px)},
            inputs={"source": "sample", "bowling_arm": "right", "capture_fps": 240.0, "proxy_fps": 30.0,
                    "start_frame": 0, "end_frame": n, "pitch_length_m": 20.12},
            render_proxy=_render_side,
            proxy_hash=_proxy_input_hash("synthetic_proxy/2", j2d.astype(np.float32), wire, ball_w.astype(np.float32)),
            pipeline_mode="single_view_studio",
            video_path=None,
            n_frames=n,
            legacy_seed_overrides=legacy_ov,
        )

    # Two-phone fusion of the ball-1 mates
    if need_dual and "del_demo_side_240" in b1_dual_inputs and "del_demo_rear_240" in b1_dual_inputs:
        in_a = b1_dual_inputs["del_demo_side_240"]
        in_b = b1_dual_inputs["del_demo_rear_240"]
        dual_did = "del_demo_dual_240"
        dual_lbl = sample_label(dual_did, has_real_video=False)
        ddir_dual = sessions_root / session_id / dual_did
        ddir_dual.mkdir(parents=True, exist_ok=True)
        fused_demo = fuse_dual_view_3d_trajectories(
            bowler_id=dual_lbl,
            bowling_arm=BowlingArm.RIGHT,
            joints_world_a=in_a["jw"],
            cal_a=in_a["cal"],
            audit_a=in_a["audit"],
            joints_world_b=in_b["jw"],
            cal_b=in_b["cal"],
            audit_b=in_b["audit"],
            unc_a=in_a["unc"],
            unc_b=in_b["unc"],
            in_frame_a=in_a["in_frame"],
            in_frame_b=in_b["in_frame"],
        )
        Ka_d, Ra_d, ta_d = in_a["K"], in_a["R"], in_a["t"]
        jw_f = fused_demo.joints_world_fused
        n_f_d = len(jw_f)
        j_cam_f = np.einsum("ij,tkj->tki", Ra_d, jw_f) + ta_d[None, None, :]
        z_safe_f = np.maximum(j_cam_f[:, :, 2:3], 0.2)
        j2d_f = np.einsum("ij,tkj->tki", Ka_d, j_cam_f)[:, :, :2] / z_safe_f
        m87_w_f = synthesize_bml_movi_87_from_smpl24(
            jw_f, BowlingArm.RIGHT, anterior_pelvic_tilt_deg=16.0, front_foot_splay_deg=11.0
        )
        m87_cam_f = np.einsum("ij,tkj->tki", Ra_d, m87_w_f) + ta_d[None, None, :]
        np.savez_compressed(
            ddir_dual / "raw_nlf.npz",
            joints3d_cam_m=j_cam_f.astype(np.float32),
            joints2d_px=j2d_f.astype(np.float32),
            joint_uncertainties_m=fused_demo.joint_uncertainties_fused.astype(np.float32),
            joint_in_frame=fused_demo.joint_in_frame_fused.astype(np.bool_),
            valid_mask=np.ones(n_f_d, dtype=np.bool_),
            cov_world_fused=fused_demo.cov_world_fused.astype(np.float32),
            dual_baseline_sin=np.array(float(fused_demo.baseline_sin), dtype=np.float64),
            bml_movi_87_cam_m=m87_cam_f.astype(np.float32),
            bml_movi_87_unc_m=np.full((n_f_d, 87), 0.016, dtype=np.float32),
        )
        (ddir_dual / "audit.json").write_text(fused_demo.fact_sheet.audit.model_dump_json(indent=2), encoding="utf-8")
        (ddir_dual / "base_calibration.json").write_text(
            fused_demo.fact_sheet.calibration.model_dump_json(indent=2), encoding="utf-8"
        )
        wire_d = project_mcc_wireframe_2d(fused_demo.fact_sheet.calibration)
        jin_f = fused_demo.joint_in_frame_fused
        fused_fps = float(fused_demo.fact_sheet.audit.fps)

        def _render_dual(res: Dict[str, Any]) -> Path:
            # The fused timeline has its own origin, so the ball leaves the hand at the fused release event.
            br_f = float(res["fact_sheet"].events.br.frame_float) if res["fact_sheet"].events.is_complete_delivery else float(n_f_d - 1)
            ball_f, _ = _sample_ball_world(jw_f, min(max(br_f, 0.0), n_f_d - 1.0), fused_fps, *in_a["ball_spec"])
            return render_synthetic_proxy_video(
                j2d_f, 1280, 720, ddir_dual / "scrub_proxy.mp4", proxy_fps=30.0, mcc_wireframe_2d=wire_d,
                joint_in_frame=jin_f, bowling_arm="right", br_frame_idx=int(res["fact_sheet"].events.br.frame_idx),
                camera=(Ka_d, Ra_d, ta_d), joints_world_m=jw_f, ball_world_m=ball_f,
            )

        writer.store(
            did=dual_did,
            ddir=ddir_dual,
            label=dual_lbl,
            meta={
                "bowling_arm": "right",
                "pipeline_mode": "dual_3d_ray_fusion",
                "dual_baseline_sin": float(fused_demo.baseline_sin),
                "nlf_fx_used": float(Ka_d[0, 0]),
                "is_noiseless_synthetic": True,
                "has_real_video": False,
                "source_delivery_ids": ["del_demo_side_240", "del_demo_rear_240"],
                "proxy_fps": 30.0,
            },
            seed_overrides={},
            inputs={"source": "sample", "bowling_arm": "right", "capture_fps": fused_fps,
                    "proxy_fps": 30.0, "start_frame": 0, "end_frame": n_f_d, "pitch_length_m": 20.12},
            render_proxy=_render_dual,
            proxy_hash=_proxy_input_hash("synthetic_proxy/2", j2d_f.astype(np.float32), wire_d, list(in_a["ball_spec"])),
            pipeline_mode="dual_3d_ray_fusion",
            video_path=None,
            n_frames=n_f_d,
        )

    # Pose fixtures from public clips, bound to the real videos when they are present locally. The real side-on
    # 240 fps clips are seeded only when their video is downloaded (they have no pose-only form).
    fixture_specs: List[Tuple[str, str, Optional[str], bool]] = [
        ("del_real_steyn", "steyn_nlf_fixture.npz", "uiZN5FHWjJk.mp4", False),
        ("del_real_indoor", "indoor_nlf_fixture.npz", "ZpBNq8cIRoY.mp4", False),
        ("del_real_mcgrath", "mcgrath_nlf_fixture.npz", None, False),
        *[(did, fname, clip, True) for did, fname, clip in REAL_SIDE_SAMPLES],
    ]
    if fixtures_dir and Path(fixtures_dir).exists():
        for did, fname, clip_name, clip_required in fixture_specs:
            fp = Path(fixtures_dir) / fname
            cand_mp4 = clips_root / clip_name if clip_name else None
            if not fp.exists() or not writer.wants(did):
                continue
            if clip_required and not (cand_mp4 is not None and cand_mp4.exists()):
                continue
            z = np.load(fp, allow_pickle=False)
            fmeta = json.loads(str(z["meta_json"]))
            j_cam = z["joints3d_cam_m"].astype(np.float64)
            n = j_cam.shape[0]

            real_mp4: Optional[Path] = None
            src_indices = list(range(n))
            proxy_fps_use = 25.0
            if did == "del_real_steyn":
                if cand_mp4 is not None and cand_mp4.exists() and len(_STEYN_SOURCE_FRAME_INDICES) == n:
                    real_mp4 = cand_mp4
                    src_indices = list(_STEYN_SOURCE_FRAME_INDICES)
            elif did == "del_real_indoor":
                if cand_mp4 is not None and cand_mp4.exists() and n == 264:
                    real_mp4 = cand_mp4
                    proxy_fps_use = 30.0
            elif clip_required:
                src_meta = [int(v) for v in fmeta.get("source_frame_indices") or []]
                if len(src_meta) != n:
                    continue
                real_mp4 = cand_mp4
                src_indices = src_meta
                proxy_fps_use = 30.0

            ddir = sessions_root / session_id / did
            ddir.mkdir(parents=True, exist_ok=True)
            cal = PitchCalibration.model_validate(fmeta["calibration"])
            K = np.asarray(cal.camera_matrix_K, dtype=np.float64).reshape(3, 3)
            z_safe = np.maximum(j_cam[:, :, 2:3], 0.2)
            j2d = np.einsum("ij,tkj->tki", K, j_cam)[:, :, :2] / z_safe
            fps = float(fmeta["fps"])
            j_in_fix = z["joint_in_frame"].astype(np.bool_)
            lap_var = fmeta.get("median_laplacian_var") or (433.7 if "steyn" in fname else (184.0 if "indoor" in fname else 209.2))
            audit = VideoAudit(
                video_path=f"fixture:{fname}",
                width=int(fmeta["width"]),
                height=int(fmeta["height"]),
                fps=fps,
                container_fps=float(fmeta["container_fps"]),
                num_frames=n,
                raw_num_frames=75 if (did == "del_real_steyn" and real_mp4 is not None) else n,
                duration_s=round(n / max(fps, 1.0), 3),
                median_laplacian_var=float(lap_var),
                blur_grade="crisp",
                blur_roi_method="bowler_roi",
                fps_grade="high_speed_240" if fps >= 200.0 else ("slow_mo_120" if fps >= 100.0 else "low_25"),
                est_arm_deg_per_frame=round(2300.0 / max(fps, 1.0), 2),
                est_ball_m_per_frame=round(38.89 / max(fps, 1.0), 3),
                timebase_status=str(fmeta["timebase_status"]),
                timebase_unreliable=bool(fmeta["timebase_unreliable"]),
                held_frame_ratio=float(fmeta["held_frame_ratio"]),
                longest_held_run_frames=int(fmeta["longest_held_run_frames"]),
                source_frame_indices=src_indices,
            )
            np.savez_compressed(
                ddir / "raw_nlf.npz",
                joints3d_cam_m=j_cam.astype(np.float32),
                joints2d_px=j2d.astype(np.float32),
                joint_uncertainties_m=z["joint_uncertainties_m"].astype(np.float32),
                joint_in_frame=j_in_fix,
                valid_mask=z["valid_mask"].astype(np.bool_),
            )
            (ddir / "audit.json").write_text(audit.model_dump_json(indent=2), encoding="utf-8")
            (ddir / "base_calibration.json").write_text(cal.model_dump_json(indent=2), encoding="utf-8")

            def _render_fixture(
                res: Dict[str, Any],
                _ddir: Path = ddir,
                _real: Optional[Path] = real_mp4,
                _src: List[int] = src_indices,
                _pfps: float = proxy_fps_use,
                _j2d: np.ndarray = j2d,
                _jin: np.ndarray = j_in_fix,
                _fmeta: Dict[str, Any] = fmeta,
            ) -> Path:
                if _real is not None:
                    return build_all_intra_scrub_proxy(_real, _ddir / "scrub_proxy.mp4", source_frame_indices=_src, proxy_fps=_pfps)
                fs_r = res["fact_sheet"]
                return render_synthetic_proxy_video(
                    _j2d, int(_fmeta["width"]), int(_fmeta["height"]), _ddir / "scrub_proxy.mp4", proxy_fps=_pfps,
                    joint_in_frame=_jin, bowling_arm=str(_fmeta["bowling_arm"]),
                    br_frame_idx=int(fs_r.events.br.frame_idx) if fs_r.events.is_complete_delivery else None,
                )

            has_real = real_mp4 is not None
            meta_fix: Dict[str, Any] = {
                "bowling_arm": fmeta["bowling_arm"],
                "pipeline_mode": "real_clip_fixture",
                "nlf_fx_used": float(K[0, 0]),
                "is_noiseless_synthetic": False,
                "has_real_video": has_real,
                "proxy_fps": proxy_fps_use,
            }
            if fmeta.get("source_video"):
                meta_fix["source_video"] = fmeta["source_video"]
                meta_fix["licence_note"] = PUBLIC_CLIP_NOTE
            writer.store(
                did=did,
                ddir=ddir,
                label=sample_label(did, has_real_video=has_real),
                meta=meta_fix,
                seed_overrides={},
                inputs={"source": "sample", "bowling_arm": str(fmeta["bowling_arm"]), "capture_fps": fps,
                        "proxy_fps": proxy_fps_use, "start_frame": 0, "end_frame": n, "pitch_length_m": 20.12},
                render_proxy=_render_fixture,
                proxy_hash=_proxy_input_hash(
                    "fixture_proxy/2", str(real_mp4) if has_real else j2d.astype(np.float32), src_indices, proxy_fps_use
                ),
                pipeline_mode="real_clip_fixture",
                video_path=real_mp4,
                n_frames=n,
            )

    demo_ses_dir.mkdir(parents=True, exist_ok=True)
    marker_file.write_text(_DEMO_SEED_VERSION, encoding="utf-8")
    (demo_ses_dir / ".demo_v5_version").unlink(missing_ok=True)
    return session_id
