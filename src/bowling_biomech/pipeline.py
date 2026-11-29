"""End-to-End Fast-Bowling Biomechanics Pipeline & Multi-Angle Fusion Orchestrator.

CLI and studio parity (RealVideoAudit Q24): `analyze_delivery_video` runs the studio's own analysis. It audits the
clip, calibrates before the pose model where it can, runs NLF locally, writes the same cache the studio keeps for
each delivery (`raw_nlf.npz`, `audit.json`, `base_calibration.json`, `meta.json`; `finalize_pose_cache` is shared
with the studio ingest) and then calls `server.recompute.recompute_delivery_cpu`, the function behind every studio
analysis. The CLI therefore gets the v5 and v6 metrics, the capture check, the verdicts, the robustness gates
(frame rate, uncalibrated telephoto, stature, physical bounds), cause-specific refusals and the K-consistency gate
on every metric set (P1-8) exactly as the studio does.

Fixes EXP-007 and the v6 science audit:
  - B2 / N23: Stage 0 timebase audit with deduplication of repeated frames, per-frame timestamps and VFR detection.
  - B3 / B16: Pitch-marking PnP or two-wicket calibration (yellow stumps, stumps of any colour by shape, or white
    creases) BEFORE NLF so calibrated `intrinsic_matrix` and `world_up_vector` feed the pose model.
  - B4: Never discards `is_panning_camera` on landmark calibration paths.
  - N9: Physical ball-hand separation release when ball candidates near the hand are supplied.
  - B19: In dual-view fusion a timing mismatch between the views suppresses every fused metric (not just a
    warning); flags merge pessimistically and merged sigmas keep the shared literature floor un-shrunk.
  - B23 / B26: Uses `constants.JOINT_IDX` and records pinned NLF checkpoint SHA-256 hash.
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple
import uuid

import numpy as np

from .constants import JOINT_IDX, MCC_PITCH_LENGTH_M
from .gpu_worker.npz_contract import tracking_npz_fields
from .schemas import (
    BiomechanicalFactSheet,
    BowlerActionClass,
    BowlingArm,
    CameraViewClass,
    CoachingReport,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    VideoAudit,
    WorkloadContext,
)
from .server.recompute import recompute_delivery_cpu
from .stage0_audit import (
    analyze_frame_cadence,
    audit_video,
    detect_camera_motion,
    measure_bowler_roi_blur,
    refine_timebase_on_bowler_roi,
)
from .stage1_pitch_calibration import (
    auto_detect_two_wickets,
    calibrate_from_3d_motion_and_gravity,
    calibrate_from_mcc_landmarks,
    solve_two_wicket_calibration,
    world_up_from_calibration,
)
from .stage2_nlf_3d import extract_bml_movi_87_for_boxes, extract_bowler_3d_nlf
from .stage3_kinematics import classify_action_portus
from .stage4_uncertainty import (
    apply_accuracy_floor,
    clip_sigma_from_total,
    finalize_interval,
    uncertainty_fields,
)
from .stage5_evaluator import build_fact_sheet
from .stage6_visualizer import (
    render_annotated_freeze_video,
    render_biomechanics_dashboard,
    render_keyframe_panel,
)

PIPELINE_MODE_CLI = "cli_local_nlf"
# Telemetry timebase for CLI runs (the studio's scrub-proxy rate; the CLI makes no proxy video).
CLI_TELEMETRY_FPS = 30.0


def finalize_pose_cache(
    video_path: str | Path,
    ddir: str | Path,
    audit: VideoAudit,
    src_indices: List[int],
    bowling_arm: Optional[str],
    cal_pre: Optional[PitchCalibration],
    pipeline_mode: str,
    pitch_length_m: float,
    proxy_fps: float,
    profile_height_m: Optional[float] = None,
) -> Tuple[VideoAudit, PitchCalibration, str]:
    """Post-pose steps shared by the studio ingest and the CLI, over a delivery folder holding `raw_nlf.npz`.

    Bowler-ROI sharpness, repeated frames re-measured on the bowler (a still scoreboard or background does not mark
    the clip edited), the bowler-masked camera-motion check and the final calibration (the pre-pose calibration or
    the pose model's own auto two-wicket solve, else motion and gravity self-calibration). Writes `audit.json`,
    `base_calibration.json` and `meta.json`, and returns `(audit, calibration, bowling_arm)`.
    """
    ddir = Path(ddir)
    z = np.load(ddir / "raw_nlf.npz", allow_pickle=False)
    det_arm = str(z["detected_bowling_arm"]) if "detected_bowling_arm" in z else (bowling_arm or "right")
    if bowling_arm in ("right", "left"):
        det_arm = bowling_arm
    fx_used = float(z["nlf_fx_used"]) if "nlf_fx_used" in z else 0.0
    boxes = z["bowler_boxes_xyxy"].astype(np.float64) if "bowler_boxes_xyxy" in z else None

    if boxes is not None and len(boxes) == len(src_indices):
        roi_lap, roi_blur = measure_bowler_roi_blur(video_path, src_indices, boxes)
        if roi_lap > 0.0:
            refreshed = [w for w in audit.warnings if "Low interior sharpness" not in w and "motion blur inside bowler ROI" not in w]
            if roi_blur == "severe_blur":
                refreshed.append(
                    f"Severe motion blur on the bowler (sharpness {roi_lap:.1f}); 3D landmark ranges are widened "
                    "and low-signal metrics are withheld."
                )
            elif roi_blur == "moderate_blur":
                refreshed.append(f"Moderate motion blur on the bowler (sharpness {roi_lap:.1f}); 3D ranges are widened.")
            audit = audit.model_copy(
                update={"median_laplacian_var": roi_lap, "blur_grade": roi_blur, "blur_roi_method": "bowler_roi",
                        "warnings": refreshed}
            )
        audit = refine_timebase_on_bowler_roi(audit, video_path, boxes)

    is_panning, _, motion_metrics = detect_camera_motion(
        video_path=video_path, bowler_boxes_xyxy=boxes, source_frame_indices=src_indices, fps_hint=audit.fps
    )
    if cal_pre is None and "auto_cal_json" in z and str(z["auto_cal_json"]).strip():
        cal_pre = PitchCalibration.model_validate_json(str(z["auto_cal_json"]))
    if cal_pre is not None:
        cal_final = cal_pre.model_copy(
            update={
                "is_panning_camera": bool(is_panning),
                "is_metric_calibrated": bool(cal_pre.is_intrinsics_calibrated and (not is_panning)),
                "camera_motion_metrics": motion_metrics,
            }
        )
    else:
        j_cam = z["joints3d_cam_m"].astype(np.float64)
        bg_up_list = (
            [np.asarray(v, dtype=np.float64) for v in z["background_upright_vectors"]]
            if ("background_upright_vectors" in z and z["background_upright_vectors"].size > 0)
            else None
        )
        cal_final = calibrate_from_3d_motion_and_gravity(
            pelvis_traj_cam_m=j_cam[:, JOINT_IDX["pelv"]],
            up_vectors_cam=j_cam[:, JOINT_IDX["neck"]] - j_cam[:, JOINT_IDX["pelv"]],
            width=audit.width,
            height=audit.height,
            joints3d_cam_m=j_cam,
            joint_in_frame=z["joint_in_frame"].astype(bool),
            joint_uncertainties_m=z["joint_uncertainties_m"].astype(np.float64),
            valid_mask=z["valid_mask"].astype(bool),
            bowling_arm_is_right=(det_arm == "right"),
            is_panning_camera=is_panning,
            background_upright_vectors=bg_up_list,
        ).model_copy(update={"camera_motion_metrics": motion_metrics})

    meta: Dict[str, Any] = {
        "bowling_arm": det_arm,
        "pipeline_mode": pipeline_mode,
        "nlf_fx_used": fx_used if fx_used > 0 else float(cal_final.camera_matrix_K[0][0]),
        "is_noiseless_synthetic": False,
        "has_real_video": True,
        "proxy_fps": float(proxy_fps),
        "pitch_length_m": float(pitch_length_m),
    }
    if profile_height_m is not None:
        meta["bowler_height_m"] = float(profile_height_m)
    for name, text in (
        ("audit.json", audit.model_dump_json(indent=2)),
        ("base_calibration.json", cal_final.model_dump_json(indent=2)),
        ("meta.json", json.dumps(meta)),
    ):
        tmp = ddir / f".{name}.{uuid.uuid4().hex[:8]}.tmp"
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, ddir / name)
    return audit, cal_final, det_arm


def analyze_delivery_video(
    video_path: str | Path,
    bowler_id: str,
    nlf_model_path: str | Path,
    output_dir: str | Path,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    bowling_arm: Optional[BowlingArm] = None,
    mcc_landmarks_px: Optional[Dict[str, Tuple[float, float]]] = None,
    two_wickets_px: Optional[Dict[str, float]] = None,
    auto_two_wickets: bool = True,
    anchor_xy_norm: Optional[Tuple[float, float]] = None,
    anchor_source_frame: Optional[int] = None,
    workload: Optional[WorkloadContext] = None,
    capture_fps_override: Optional[float] = None,
    num_aug: int = 1,
    device: str = "cuda",
    pitch_length_m: float = MCC_PITCH_LENGTH_M,
    profile_height_m: Optional[float] = None,
    ball_candidates: Optional[Sequence[Mapping[str, float]]] = None,
) -> Tuple[BiomechanicalFactSheet, CoachingReport, Dict[str, Path]]:
    """Analyse one clip exactly as the studio does (see the module docstring); `output_dir` becomes the delivery folder.

    `capture_fps_override`: the rate the clip was filmed at, typed by the user (status "confirmed"); without it a
    capture-rate tag in the file is used ("metadata"), else the rate is inferred from the bowler's motion.
    `pitch_length_m`: pitch length for junior pitches (16 to 22 yd; default 20.12 m) used by the calibration.
    `profile_height_m`: the bowler's height from the profile, for hand height and stride length as a share of height.
    `ball_candidates`: optional ball detections near the hand, `[{frame, x, y, score}]` in processed frames
    and pixels (the `/ball/suggest` shape from `stage2_ball_flight`), for the physical release definition.
    """
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # Stage 0: time base (repeated frames, PTS, capture-rate tag) and the pre-pose camera-motion check
    audit = audit_video(
        video_path,
        start_frame=start_frame,
        end_frame=end_frame,
        capture_fps_override=capture_fps_override,
        dedup_regular_pulldown=True,
        fps_status="confirmed" if capture_fps_override else None,
    )
    src_indices = audit.source_frame_indices or list(range(start_frame, start_frame + audit.num_frames))
    # A tap on the bowler at a source-file frame maps to the nearest processed frame
    anchor_frame_idx: Optional[int] = None
    if anchor_source_frame is not None:
        anchor_frame_idx = int(np.argmin(np.abs(np.asarray(src_indices) - int(anchor_source_frame))))
    is_panning_pre, _, _ = detect_camera_motion(video_path=video_path, source_frame_indices=src_indices, fps_hint=audit.fps)

    # Stage 1A: calibration before the pose model (pitch marks, two wickets, or the automatic stump/crease search)
    cal_pre: Optional[PitchCalibration] = None
    if mcc_landmarks_px is not None and len(mcc_landmarks_px) >= 4:
        cal_pre = calibrate_from_mcc_landmarks(
            image_landmarks_px=mcc_landmarks_px,
            width=audit.width,
            height=audit.height,
            is_panning_camera=is_panning_pre,
            pitch_length_m=pitch_length_m,
        )
    elif two_wickets_px is not None:
        cal_pre = solve_two_wicket_calibration(
            h_near_px=float(two_wickets_px["h_near_px"]),
            base_near_y_px=float(two_wickets_px["base_near_y_px"]),
            h_far_px=float(two_wickets_px["h_far_px"]),
            base_far_y_px=float(two_wickets_px["base_far_y_px"]),
            width=audit.width,
            height=audit.height,
            roll_deg=float(two_wickets_px.get("roll_deg", 0.0)),
            near_x_px=two_wickets_px.get("near_x_px"),
            far_x_px=two_wickets_px.get("far_x_px"),
            is_panning_camera=is_panning_pre,
            from_front=bool(two_wickets_px.get("from_front", False)),
            pitch_length_m=pitch_length_m,
        )
    elif auto_two_wickets:
        cal_pre = auto_detect_two_wickets(
            video_path=video_path,
            source_frame_indices=src_indices,
            is_panning_camera=is_panning_pre,
            pitch_length_m=pitch_length_m,
        )
    K_nlf = np.asarray(cal_pre.camera_matrix_K, dtype=np.float64) if cal_pre is not None else None
    up_nlf = world_up_from_calibration(cal_pre) if cal_pre is not None else None

    # Stage 2: 3D pose (the studio's local path: SMPL-24 track plus the 87 ISB markers on the bowler's boxes)
    tracked = extract_bowler_3d_nlf(
        video_path=video_path,
        model_path=nlf_model_path,
        source_frame_indices=src_indices,
        num_aug=num_aug,
        intrinsic_matrix=K_nlf,
        world_up_vector=up_nlf,
        bowling_arm_override=bowling_arm,
        anchor_xy_norm=anchor_xy_norm,
        anchor_frame_idx=anchor_frame_idx,
        device=device,
    )
    bml_cam, bml_unc = tracked.bml_movi_87_cam_m, tracked.bml_movi_87_unc_m
    if bml_cam is None or bml_unc is None:
        bml_cam, bml_unc = extract_bml_movi_87_for_boxes(
            video_path=video_path,
            model_path=nlf_model_path,
            source_frame_indices=src_indices,
            bowler_boxes_xyxy=tracked.bowler_boxes_xyxy,
            intrinsic_matrix=K_nlf,
            world_up_vector=up_nlf,
            device=device,
        )
    held_mask = np.zeros(len(tracked.valid_mask), dtype=np.bool_)
    if audit.timebase_status == "edited_or_frozen":
        hm = analyze_frame_cadence(video_path, start_frame=start_frame, end_frame=end_frame).get("held_mask")
        if hm is not None and len(hm) == len(held_mask):
            held_mask = np.asarray(hm, dtype=np.bool_)
    bg_up = (
        np.asarray(tracked.background_upright_vectors, dtype=np.float32).reshape(-1, 3)
        if tracked.background_upright_vectors
        else np.zeros((0, 3), dtype=np.float32)
    )
    np.savez_compressed(
        out_dir / "raw_nlf.npz",
        joints3d_cam_m=tracked.joints3d_cam_m.astype(np.float32),
        joints2d_px=tracked.joints2d_px.astype(np.float32),
        joint_uncertainties_m=tracked.joint_uncertainties_m.astype(np.float32),
        joint_in_frame=tracked.joint_in_frame.astype(np.bool_),
        valid_mask=tracked.valid_mask.astype(np.bool_),
        interp_gap_frames=tracked.interp_gap_frames.astype(np.int32),
        bowler_boxes_xyxy=tracked.bowler_boxes_xyxy.astype(np.float32),
        background_upright_vectors=bg_up,
        held_frame_mask=held_mask,
        all_tracks_json=np.array(json.dumps(tracked.all_tracks_snapshot)),
        audit_json=np.array(audit.model_dump_json()),
        detected_bowling_arm=np.array(tracked.detected_bowling_arm.value),
        model_sha256=np.array(tracked.model_sha256),
        nlf_fx_used=np.array(float(K_nlf[0, 0]) if K_nlf is not None else 0.0, dtype=np.float64),
        auto_cal_json=np.array(""),
        bml_movi_87_cam_m=np.asarray(bml_cam, dtype=np.float32),
        bml_movi_87_unc_m=np.asarray(bml_unc, dtype=np.float32),
        **tracking_npz_fields(tracked),
    )

    # Stage 0C/1B: bowler-ROI checks and final calibration, then the studio's analysis
    audit, _, _ = finalize_pose_cache(
        video_path,
        out_dir,
        audit,
        src_indices,
        bowling_arm.value if bowling_arm is not None else None,
        cal_pre,
        PIPELINE_MODE_CLI,
        pitch_length_m,
        CLI_TELEMETRY_FPS,
        profile_height_m=profile_height_m,
    )
    overrides: Dict[str, Any] = {}
    if workload is not None:
        overrides["workload"] = workload.model_dump(mode="json")
    if ball_candidates:
        overrides["ball_candidates"] = [dict(c) for c in ball_candidates]
    res = recompute_delivery_cpu(out_dir, bowler_id=bowler_id, overrides=overrides, video_path=video_path)
    fact_sheet: BiomechanicalFactSheet = res["fact_sheet"]
    joints_world = np.asarray(res["joints_world_m"], dtype=np.float64)
    kin = res["kin"]

    # Trajectory file read by the validation harnesses, then the visuals
    traj_path = out_dir / "trajectory_3d.npz"
    npz_payload: Dict[str, Any] = {
        "joints3d_cam_m": tracked.joints3d_cam_m,
        "joints3d_world_m": joints_world,
        "joints2d_px": tracked.joints2d_px,
        "joint_uncertainties_m": tracked.joint_uncertainties_m,
        "joint_in_frame": tracked.joint_in_frame,
        "valid_mask": tracked.valid_mask,
        "interp_gap_frames": tracked.interp_gap_frames,
        "source_frame_indices": np.asarray(src_indices, dtype=np.int32),
        "frame_times_s": np.asarray(tracked.frame_times_s if tracked.frame_times_s is not None else [], dtype=np.float64),
        "tracking_gate_json": json.dumps(tracked.tracking_gate or {}),
    }
    if tracked.filled_frame_mask is not None:
        npz_payload["filled_frame_mask"] = tracked.filled_frame_mask
    if tracked.long_gap_mask is not None:
        npz_payload["long_gap_mask"] = tracked.long_gap_mask
    for s_key, s_arr in kin.series.items():
        npz_payload[f"series_{s_key}"] = np.asarray(s_arr, dtype=np.float32)
    np.savez_compressed(traj_path, **npz_payload)

    keyframe_path = out_dir / "keyframes_annotated.jpg"
    dashboard_path = out_dir / "biomechanics_dashboard.png"
    annotated_video_path = out_dir / "annotated_freeze_analysis.mp4"
    render_keyframe_panel(
        video_path=video_path,
        start_frame=start_frame,
        joints2d_px=tracked.joints2d_px,
        fact_sheet=fact_sheet,
        out_path=keyframe_path,
        source_frame_indices=src_indices,
    )
    render_biomechanics_dashboard(joints_world=joints_world, kin=kin, fact_sheet=fact_sheet, out_path=dashboard_path)
    render_annotated_freeze_video(
        video_path=video_path,
        start_frame=start_frame,
        joints2d_px=tracked.joints2d_px,
        fact_sheet=fact_sheet,
        out_path=annotated_video_path,
        source_frame_indices=src_indices,
    )

    artifacts = {
        "fact_sheet": out_dir / "fact_sheet.json",
        "report_md": out_dir / "coaching_report.md",
        "telemetry_json": out_dir / "telemetry.json",
        "trajectory_npz": traj_path,
        "keyframes_jpg": keyframe_path,
        "dashboard_png": dashboard_path,
        "annotated_video_mp4": annotated_video_path,
    }
    return fact_sheet, res["report"], artifacts


def fuse_dual_view_fact_sheets(
    side_fs: BiomechanicalFactSheet,
    rear_fs: BiomechanicalFactSheet,
    bowler_id: Optional[str] = None,
) -> BiomechanicalFactSheet:
    """Select/fuse complementary metrics from two views with delivery-timing check & physical CI clamping (B19)."""
    if side_fs.bowling_arm != rear_fs.bowling_arm:
        raise ValueError(
            f"Cannot fuse clips with mismatched bowling arms: side={side_fs.bowling_arm.value} "
            f"vs rear={rear_fs.bowling_arm.value}."
        )

    # Check camera baseline separation (prevents collinear views masquerading as orthogonal dual-view!)
    az_diff_rad = math.radians(side_fs.calibration.azimuth_deg - rear_fs.calibration.azimuth_deg)
    baseline_sin = abs(math.sin(az_diff_rad))
    fusion_notes = [
        f"Metric-level dual-view selection/fusion (camera azimuth separation={abs(side_fs.calibration.azimuth_deg - rear_fs.calibration.azimuth_deg):.1f} deg, |sin(d_az)|={baseline_sin:.2f})."
    ]
    if baseline_sin < 0.35:
        fusion_notes.append(
            "Warning: camera views are nearly collinear (|sin(d_az)| < 0.35); complementary plane observability is limited."
        )

    # Timing compatibility (B19): a mismatch beyond the threshold means the clips are probably not the same ball,
    # so every fused metric is withheld. The threshold is the larger of the fixed limits (80 ms stride, 55 ms
    # front-foot to release) and 1.96 x the combined event-timing sigma of the two views.
    timing_block: Optional[str] = None
    if side_fs.events.is_complete_delivery and rear_fs.events.is_complete_delivery:
        es, er = side_fs.events, rear_fs.events
        d_stride = abs(es.delivery_stride_duration_ms - er.delivery_stride_duration_ms)
        d_ffc_br = abs(es.ffc_to_br_duration_ms - er.ffc_to_br_duration_ms)
        s_stride = math.sqrt(sum(float(e.timing_uncertainty_ms) ** 2 for e in (es.bfc, es.ffc, er.bfc, er.ffc)))
        s_brake = math.sqrt(sum(float(e.timing_uncertainty_ms) ** 2 for e in (es.ffc, es.br, er.ffc, er.br)))
        lim_stride = max(80.0, 1.96 * s_stride)
        lim_brake = max(55.0, 1.96 * s_brake)
        if d_stride > lim_stride or d_ffc_br > lim_brake:
            timing_block = (
                f"The two videos do not look like the same ball: their phase times differ by {d_stride:.0f} ms "
                f"(back-foot to front-foot) and {d_ffc_br:.0f} ms (front-foot to release), more than the "
                f"{lim_stride:.0f} ms and {lim_brake:.0f} ms allowed. Combined numbers are withheld."
            )
            fusion_notes.append(timing_block)

    obs_rank = {
        ObservabilityGrade.HIGH: 4,
        ObservabilityGrade.MODERATE: 3,
        ObservabilityGrade.LOW: 2,
        ObservabilityGrade.UNMEASURABLE: 1,
        ObservabilityGrade.REFUSED: 0,
    }

    def _withheld(me: MetricEstimate, reason: str) -> MetricEstimate:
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

    def _fuse(src_a: Dict[str, MetricEstimate], src_b: Dict[str, MetricEstimate]) -> Dict[str, MetricEstimate]:
        out: Dict[str, MetricEstimate] = {}
        for k in dict.fromkeys(list(src_a.keys()) + list(src_b.keys())):
            m1, m2 = src_a.get(k), src_b.get(k)
            if m1 is None or m2 is None:
                pick = m1 if m1 is not None else m2
            elif m1.observability == ObservabilityGrade.REFUSED or m2.observability == ObservabilityGrade.REFUSED:
                pick = m1 if m1.observability == ObservabilityGrade.REFUSED else m2
            elif not m1.suppressed and m2.suppressed:
                pick = m1
            elif m1.suppressed and not m2.suppressed:
                pick = m2
            elif m1.suppressed and m2.suppressed:
                pick = m1
            elif obs_rank[m1.observability] != obs_rank[m2.observability]:
                pick = m1 if obs_rank[m1.observability] > obs_rank[m2.observability] else m2
            else:
                # Inverse-variance merge of the clip-specific sigmas only; the literature floor is shared by both
                # views, so it is added once afterwards instead of being shrunk by the merge.
                c1 = max(clip_sigma_from_total(k, float(m1.sigma_total or 0.0)), 1e-6)
                c2 = max(clip_sigma_from_total(k, float(m2.sigma_total or 0.0)), 1e-6)
                w1, w2 = 1.0 / (c1 * c1), 1.0 / (c2 * c2)
                v_fused = (w1 * float(m1.value) + w2 * float(m2.value)) / (w1 + w2)  # type: ignore[arg-type]
                c_fused = math.sqrt(1.0 / (w1 + w2))
                u = uncertainty_fields(k, c_fused)
                s_fused = apply_accuracy_floor(k, c_fused)[0]
                ci_lo, ci_hi = finalize_interval(k, v_fused, s_fused)
                pick = m1.model_copy(
                    update={
                        **u,
                        "value": round(float(v_fused), 2),
                        "ci_low": ci_lo,
                        "ci_high": ci_hi,
                        "interval_basis": f"{u['interval_basis']} Merged from two views by inverse variance of the clip-specific part.",
                    }
                )
            assert pick is not None
            if timing_block is not None and not pick.suppressed and pick.observability != ObservabilityGrade.REFUSED:
                pick = _withheld(pick, timing_block)
            out[k] = pick
        return out

    fused_metrics = _fuse(side_fs.metrics, rear_fs.metrics)
    fused_v6 = _fuse(side_fs.v6_metrics, rear_fs.v6_metrics)

    sc, rc = side_fs.calibration, rear_fs.calibration
    fused_cal = sc.model_copy(
        update={
            "view_class": CameraViewClass.DUAL_VIEW_FUSED,
            # Pessimistic merge: a fused flag is only as good as the weaker view.
            "is_metric_calibrated": sc.is_metric_calibrated and rc.is_metric_calibrated,
            "is_intrinsics_calibrated": sc.is_intrinsics_calibrated and rc.is_intrinsics_calibrated,
            "is_panning_camera": sc.is_panning_camera or rc.is_panning_camera,
            "k_consistent_with_pose": sc.k_consistent_with_pose and rc.k_consistent_with_pose,
            "calibration_notes": sc.calibration_notes + rc.calibration_notes + fusion_notes,
        }
    )

    sho_m = fused_metrics.get("shoulder_alignment_bfc_deg")
    pelv_m = fused_metrics.get("pelvis_alignment_bfc_deg")
    scr_m = fused_metrics.get("shoulder_counter_rotation_deg")
    if sho_m and not sho_m.suppressed and sho_m.value is not None and scr_m and not scr_m.suppressed and scr_m.value is not None:
        p_val = pelv_m.value if (pelv_m and not pelv_m.suppressed and pelv_m.value is not None) else sho_m.value
        fused_action = classify_action_portus(sho_m.value, p_val, scr_m.value)
    else:
        fused_action = BowlerActionClass.UNKNOWN

    fused_audit = side_fs.audit if side_fs.audit.fps >= rear_fs.audit.fps else rear_fs.audit
    fused_audit = fused_audit.model_copy(
        update={"timebase_unreliable": side_fs.audit.timebase_unreliable or rear_fs.audit.timebase_unreliable}
    )
    fused_events = side_fs.events if side_fs.events.is_complete_delivery else rear_fs.events

    return build_fact_sheet(
        bowler_id=bowler_id or side_fs.bowler_id,
        bowling_arm=side_fs.bowling_arm,
        action_class=fused_action,
        pose_backend=f"{side_fs.pose_backend}+metric_level_dual_fusion",
        audit=fused_audit,
        cal=fused_cal,
        events=fused_events,
        metrics=fused_metrics,
        workload=side_fs.workload_context,
        interval_type=side_fs.interval_type,
        v6_metrics=fused_v6,
        metadata={
            "fused_from": [side_fs.bowler_id, rear_fs.bowler_id],
            "side_fps": side_fs.audit.fps,
            "rear_fps": rear_fs.audit.fps,
            "azimuth_baseline_sin": round(baseline_sin, 3),
            "timing_mismatch": timing_block is not None,
        },
    )
