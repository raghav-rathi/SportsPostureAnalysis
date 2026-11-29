"""v6 geometry and kinematics tests (spec 11.1 items 3, 4, 5, 7, 8, 9, 10, 13 and 11.2).

Where possible the truth comes from explicit geometry built inside the test (rendered scenes, analytic rotating
frames, hand-placed points), not from the extractor's own formulas.
"""

from __future__ import annotations

import math
from pathlib import Path
import subprocess

import cv2
import numpy as np
import pytest

from bowling_biomech.constants import JOINT_IDX, MCC_STUMP_HEIGHT_M
from bowling_biomech.schemas import BowlingArm, VideoAudit
from bowling_biomech.stage0_audit import audit_video, frame_interval_stats
from bowling_biomech.stage1_pan_tracker import track_camera_rotation_3dof_frames
from bowling_biomech.stage1_pitch_calibration import (
    calibrate_from_mcc_landmarks,
    default_camera_matrix,
    pitch_landmarks_m,
    solve_two_wicket_calibration,
    transform_cam_to_pitch_world,
)
from bowling_biomech.stage2_ball_release import (
    detect_ball_hand_separation,
    drag_coefficient_k,
    drag_corrected_release_speed,
    estimate_ball_release_speed_frames,
)
from bowling_biomech.stage2_event_spotting import detect_delivery_events
from bowling_biomech.stage2_isb_anatomy import BML_MOVI_87_IDX
from bowling_biomech.stage3_kinematics import (
    chord_swing_rate_dps,
    extract_fast_bowling_kinematics,
    segment_long_axis_angular_velocity_dps,
    trunk_side_bend_rel_pelvis_deg,
)
from bowling_biomech.stage3_release_profile import (
    cast_pixel_to_plane_y,
    cast_planted_feet,
    compute_release_profile,
    refine_foot_contacts,
)
from bowling_biomech.synthetic_ground_truth import (
    SyntheticDeliveryParams,
    generate_synthetic_delivery,
    make_virtual_camera,
    project_mcc_landmarks,
    project_world_points,
)

LM_KEYS = [
    "bowling_crease_off", "bowling_crease_leg", "popping_crease_off", "popping_crease_leg",
    "stump_middle_base", "stump_middle_top",
]


def _audit(fps: float, n: int, **kw: object) -> VideoAudit:
    base = dict(
        video_path="synthetic.mp4", width=1280, height=720, fps=fps, num_frames=n, duration_s=n / fps,
        median_laplacian_var=250.0, blur_grade="crisp", fps_grade="test",
        est_arm_deg_per_frame=2300.0 / fps, est_ball_m_per_frame=38.9 / fps,
    )
    base.update(kw)
    return VideoAudit(**base)  # type: ignore[arg-type]


def _rot(axis: np.ndarray, deg: float) -> np.ndarray:
    a = np.asarray(axis, dtype=np.float64) / np.linalg.norm(axis)
    r = math.radians(deg)
    K = np.array([[0.0, -a[2], a[1]], [a[2], 0.0, -a[0]], [-a[1], a[0], 0.0]])
    return np.eye(3) + math.sin(r) * K + (1.0 - math.cos(r)) * (K @ K)


# ---------------------------------------------------------------------------------------------------------
# N8: pan check must reject camera translation
# ---------------------------------------------------------------------------------------------------------


def _render_two_depth_scene(n_frames: int, motion) -> list:
    """Render textured blobs on a near (7 m) and a far (35 m) layer for a moving camera."""
    w, h = 640, 360
    K = default_camera_matrix(w, h, 55.0)
    rng = np.random.default_rng(3)
    n_pts = 500
    depth = np.where(rng.random(n_pts) < 0.5, 7.0, 35.0)
    pts = np.column_stack([rng.uniform(-1.3, 1.3, n_pts) * depth * 0.55, rng.uniform(-0.5, 0.5, n_pts) * depth * 0.55, depth])
    rad = rng.integers(3, 7, n_pts)
    col = rng.integers(80, 250, n_pts)
    frames = []
    for i in range(n_frames):
        Rc, C = motion(i)
        img = np.full((h, w), 30, np.uint8)
        pc = (Rc @ (pts - C).T).T
        for k in np.argsort(-pc[:, 2]):
            if pc[k, 2] < 0.5:
                continue
            u = K @ pc[k]
            u = u[:2] / u[2]
            r = max(2, int(round(rad[k] * 7.0 / pc[k, 2] * 1.6)))
            cv2.circle(img, (int(round(u[0])), int(round(u[1]))), r, int(col[k]), -1, lineType=cv2.LINE_AA)
        frames.append(cv2.GaussianBlur(img, (3, 3), 0.7))
    return frames, K


def test_pan_check_verifies_rotation_and_rejects_translation():
    y_axis = np.array([0.0, 1.0, 0.0])
    rot_frames, K = _render_two_depth_scene(16, lambda i: (_rot(y_axis, -0.8 * i), np.zeros(3)))
    R0, t0 = np.eye(3), np.array([0.0, -1.5, 12.0])
    res_rot = track_camera_rotation_3dof_frames(iter(rot_frames), K, R0, t0, anchor_frame=0)
    assert res_rot.is_verified is True
    assert res_rot.translation_detected is False
    assert abs(res_rot.max_pan_deg - 12.0) < 0.8
    for i in range(len(rot_frames)):  # optical centre fixed exactly
        assert np.allclose(-res_rot.R_per_frame[i].T @ res_rot.t_per_frame[i], -R0.T @ t0, atol=1e-6)

    # 0.5 m sideways camera translation with a small pan: per-step inlier ratios stay high (the old gate passed it),
    # but the multi-frame parallax test sees near and far layers move by different amounts.
    tr_frames, _ = _render_two_depth_scene(16, lambda i: (_rot(y_axis, -0.3 * i), np.array([0.035 * i, 0.0, 0.0])))
    res_tr = track_camera_rotation_3dof_frames(iter(tr_frames), K, R0, t0, anchor_frame=0)
    assert res_tr.mean_inlier_ratio > 0.45
    assert res_tr.translation_detected is True
    assert res_tr.is_verified is False
    assert "move" in res_tr.verification_reason

    # Textureless frames are never verified
    blank = [np.full((360, 640), 128, np.uint8) for _ in range(6)]
    assert track_camera_rotation_3dof_frames(iter(blank), K, R0, t0).is_verified is False


# ---------------------------------------------------------------------------------------------------------
# N15: ground-plane casting against known geometry
# ---------------------------------------------------------------------------------------------------------


def test_ground_plane_cast_is_exact_and_independent_of_pose_depth():
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=8.0, distance_m=11.0, fov_deg=50.0)
    p_true = np.array([1.07, 0.03, 0.18])
    uv, _ = project_world_points(p_true[None, :], K, R, t)
    p_cast = cast_pixel_to_plane_y(uv[0], K, R, t, plane_y=0.03)
    assert p_cast is not None and np.allclose(p_cast, p_true, atol=1e-9)

    params = SyntheticDeliveryParams(fps=120.0)
    j_world, _ = generate_synthetic_delivery(params)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    n = j_world.shape[0]
    _, j_cam_true = project_world_points(j_world, K, R, t)
    # Pose model with a 15% depth/scale error: every camera-frame point slides along its own ray
    j_cam = 1.15 * j_cam_true
    j_world_est = transform_cam_to_pitch_world(j_cam, cal)
    ev = detect_delivery_events(j_world, fps=120.0)
    kin = extract_fast_bowling_kinematics(j_world_est, ev, fps=120.0, joint_uncertainties_m=np.full((n, 24), 0.03))

    # Heel markers placed by hand: 5 cm behind each planted ankle, 3 cm above the pitch
    heel_world = {
        "lhee": j_world[:, JOINT_IDX["lank"]] + np.array([-0.05, 0.03, 0.0]),
        "rhee": j_world[:, JOINT_IDX["rank"]] + np.array([-0.05, 0.03, 0.0]),
    }
    m87_cam = np.zeros((n, 87, 3))
    for name, pts in heel_world.items():
        m87_cam[:, BML_MOVI_87_IDX[name]] = 1.15 * ((R @ pts.T).T + t)
    feet = cast_planted_feet(kin, cal, ev, markers87_cam_m=m87_cam, joints_cam_m=j_cam, K_pose=K)
    assert feet.source == "ground_plane_cast_heel_marker"
    i_ffc = int(round(ev.ffc.frame_float))
    truth_x = float(heel_world["lhee"][i_ffc, 0])
    assert abs(float(feet.front_heel_ffc[0]) - truth_x) < 0.005  # exact up to the median over planted frames
    assert float(feet.front_heel_sigma_m[0]) < 0.05

    # The old method (pose-model world ankles) inherits the depth error and says so with a wider sigma
    fallback = cast_planted_feet(kin, cal, ev)
    assert fallback.source == "pose_model_world"
    assert "depend on the model's depth" in fallback.note


# ---------------------------------------------------------------------------------------------------------
# N10: true 3D angular velocities
# ---------------------------------------------------------------------------------------------------------


def test_segment_angular_velocity_of_known_tilted_rotating_frame():
    fps, n, omega = 240.0, 240, 600.0
    long_axis = _rot(np.array([1.0, 0.0, 0.0]), 40.0) @ np.array([0.0, 1.0, 0.0])  # trunk leaning 40 deg
    lateral0 = np.cross(long_axis, np.array([1.0, 0.0, 0.0]))
    lateral0 /= np.linalg.norm(lateral0)
    t = np.arange(n) / fps
    lat = np.array([_rot(long_axis, omega * ti) @ lateral0 for ti in t])
    sup = np.tile(long_axis, (n, 1))
    w_world, w_long, _ = segment_long_axis_angular_velocity_dps(lat, sup, fps, window_s=0.055)
    mid = slice(20, n - 20)
    assert np.allclose(w_long[mid], omega, rtol=2e-3)
    assert np.allclose(np.linalg.norm(w_world[mid], axis=1), omega, rtol=2e-3)
    # A horizontal-projection yaw rate (the v5 method) misreads this rotation
    yaw = np.degrees(np.unwrap(np.arctan2(lat[:, 0], lat[:, 2])))
    yaw_rate = np.gradient(yaw) * fps
    assert abs(float(np.median(np.abs(yaw_rate[mid]))) - omega) > 0.05 * omega

    # A rod sweeping a tilted plane at 1500 deg/s: the 3D swing rate recovers it
    axis = np.array([0.3, 0.2, 1.0])
    start = np.cross(axis, [0.0, 1.0, 0.0])
    rod = np.array([_rot(axis, 1500.0 * ti) @ start for ti in t])
    rate, _ = chord_swing_rate_dps(np.zeros_like(rod), 0.6 * rod / np.linalg.norm(start), fps, window_s=0.05)
    assert np.allclose(rate[mid], 1500.0, rtol=5e-3)


def test_trunk_side_bend_is_relative_to_pelvis_and_heading_free():
    # Right-arm bowler, hips across the pitch (front-on), trunk leaning 25 deg toward the non-bowling side (-Z)
    lean = math.radians(25.0)
    pelv = np.array([0.0, 1.0, 0.0])
    neck = pelv + 0.5 * np.array([0.0, math.cos(lean), -math.sin(lean)])
    lhip, rhip = pelv + np.array([0.0, -0.08, -0.11]), pelv + np.array([0.0, -0.08, 0.11])
    assert abs(float(trunk_side_bend_rel_pelvis_deg(pelv, neck, lhip, rhip, 1.0)) - 25.0) < 1e-6
    # Mirror for a left-arm bowler (lean toward +Z)
    neck_l = pelv + 0.5 * np.array([0.0, math.cos(lean), math.sin(lean)])
    assert abs(float(trunk_side_bend_rel_pelvis_deg(pelv, neck_l, lhip, rhip, -1.0)) - 25.0) < 1e-6
    # A 15 deg heading error rotates the whole body about vertical: the joint-style angle does not change
    Q = _rot(np.array([0.0, 1.0, 0.0]), 15.0)
    rot = [Q @ p for p in (pelv, neck, lhip, rhip)]
    assert abs(float(trunk_side_bend_rel_pelvis_deg(*rot, 1.0)) - 25.0) < 1e-6
    # Pelvic tilt of 6 deg with the trunk vertical in the world reads as 6 deg of side bend relative to the pelvis
    tilt = _rot(np.array([1.0, 0.0, 0.0]), 6.0)
    lh, rh = pelv + tilt @ np.array([0.0, 0.0, -0.11]), pelv + tilt @ np.array([0.0, 0.0, 0.11])
    upright = pelv + np.array([0.0, 0.5, 0.0])
    assert abs(abs(float(trunk_side_bend_rel_pelvis_deg(pelv, upright, lh, rh, 1.0))) - 6.0) < 1e-6


# ---------------------------------------------------------------------------------------------------------
# Spec 11.2 arm angle: analytic right- and left-arm poses
# ---------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("arm", [BowlingArm.RIGHT, BowlingArm.LEFT])
def test_arm_angle_statcast_convention_for_both_arms(arm: BowlingArm):
    fps = 120.0
    j_world, _ = generate_synthetic_delivery(SyntheticDeliveryParams(bowler_arm=arm, fps=fps))
    n = j_world.shape[0]
    ev = detect_delivery_events(j_world, fps=fps, bowling_arm=arm)
    kin = extract_fast_bowling_kinematics(j_world, ev, fps=fps, bowling_arm=arm, joint_uncertainties_m=np.full((n, 24), 0.02))
    sho_i = JOINT_IDX["rsho" if arm == BowlingArm.RIGHT else "lsho"]
    wri_i = JOINT_IDX["rwri" if arm == BowlingArm.RIGHT else "lwri"]
    outward = 1.0 if arm == BowlingArm.RIGHT else -1.0  # +Z is the bowler's right
    j = kin.joints_world_smoothed.copy()
    # Shoulder-to-wrist line 60 deg above horizontal, pointing outward on the bowling side, tilted 20 deg forward
    d = np.array([math.sin(math.radians(20.0)), math.sin(math.radians(60.0)), outward * math.cos(math.radians(60.0))])
    j[:, wri_i] = j[:, sho_i] + 0.58 * d
    kin.joints_world_smoothed = j
    K, R, t, _ = make_virtual_camera(azimuth_deg=0.0, elevation_deg=5.0, distance_m=14.0)
    cal_rear = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    rp = compute_release_profile(kin, _audit(fps, n), cal_rear, ev)
    aa = rp.v6_metrics["arm_angle_release_deg"]
    assert aa.suppressed is False
    assert abs(float(aa.value) - 60.0) < 0.2
    assert aa.ci_low <= aa.value <= aa.ci_high
    assert aa.phase == "release" and aa.moment_frame == ev.br.frame_idx
    Ks, Rs, ts, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0, distance_m=14.0)
    cal_side = calibrate_from_mcc_landmarks(project_mcc_landmarks(Ks, Rs, ts, LM_KEYS), 1280, 720, K=Ks)
    aa_side = compute_release_profile(kin, _audit(fps, n), cal_side, ev).v6_metrics["arm_angle_release_deg"]
    assert aa_side.suppressed is True
    assert aa_side.suppression_reason == "Arm angle needs a camera behind or in front of the bowler"


# ---------------------------------------------------------------------------------------------------------
# N9 / N20: release definition
# ---------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("fps", [240.0, 120.0])
def test_release_angle_spread_widens_br_sigma_and_covers_varied_true_releases(fps: float):
    for phi in (-20.0, 0.0, 8.0, 20.0, 32.0):
        j_world, gt = generate_synthetic_delivery(SyntheticDeliveryParams(fps=fps, br_phi_deg=phi))
        ev = detect_delivery_events(j_world, fps=fps)
        err_ms = (ev.br.frame_float - gt["br_frame"]) * 1000.0 / fps
        sigma = ev.br.timing_uncertainty_ms
        old_sigma = math.hypot(2.5, 350.0 / fps)
        assert sigma > old_sigma + 3.0  # the 15.3 deg arm-angle spread is now in the sigma
        assert abs(err_ms) <= 1.96 * sigma, f"phi={phi}: error {err_ms:.1f} ms vs sigma {sigma:.1f} ms"


@pytest.mark.parametrize("arm", [BowlingArm.RIGHT, BowlingArm.LEFT])
def test_second_raised_arm_pass_is_not_taken_as_release(arm: BowlingArm):
    p = SyntheticDeliveryParams(bowler_arm=arm, fps=120.0, second_arm_pass=True, duration_s=1.7)
    j_world, gt = generate_synthetic_delivery(p)
    ev = detect_delivery_events(j_world, fps=120.0, bowling_arm=arm)
    assert ev.is_complete_delivery is True
    assert abs(ev.br.frame_float - gt["br_frame"]) < 2.5


def test_ball_hand_separation_release_and_event_override():
    n, fps = 200, 240.0
    wrist = np.column_stack([np.linspace(400, 900, n), np.full(n, 300.0)])
    m_per_px = np.full(n, 0.002)  # 2 mm per pixel at the wrist
    t_sep = 150.3
    cands = []
    for f in range(130, 170):
        off = 60.0 + max(0.0, f - t_sep) * 25.0  # 120 mm in the hand, then flying away at 25 px/frame
        cands.append({"frame": f, "x": float(wrist[f, 0] + off), "y": 300.0, "score": 0.9})
    sep = detect_ball_hand_separation(cands, wrist, m_per_px, br_guess_frame=152.0, fps=fps)
    assert sep is not None
    # 20 mm = 10 px beyond the in-hand distance: crossing at t_sep + 10 / 25 frames
    # Samples straddle the kink at t_sep, so linear interpolation lands within the stated timing sigma
    assert abs(sep.frame_float - (t_sep + 0.4)) * 1000.0 / fps <= sep.sigma_ms
    assert abs(sep.frame_float - (t_sep + 0.4)) < 0.25
    assert abs(sep.baseline_mm - 120.0) < 1e-6

    j_world, gt = generate_synthetic_delivery(SyntheticDeliveryParams(fps=fps))
    ev0 = detect_delivery_events(j_world, fps=fps)
    ev1 = detect_delivery_events(j_world, fps=fps, ball_release=(ev0.br.frame_float + 1.5, 2.0))
    assert ev1.br.detection_method == "ball_hand_separation"
    assert abs(ev1.br.frame_float - (ev0.br.frame_float + 1.5)) < 1e-6
    ev_far = detect_delivery_events(j_world, fps=fps, ball_release=(5.0, 2.0))
    assert ev_far.br.detection_method != "ball_hand_separation"
    assert any("did not fall inside" in w for w in ev_far.event_warnings)


# ---------------------------------------------------------------------------------------------------------
# N23: timebase from per-frame timestamps and VFR detection
# ---------------------------------------------------------------------------------------------------------


def test_vfr_frame_times_drive_event_timestamps_and_detection():
    rng = np.random.default_rng(5)
    fps = 240.0
    j_world, _ = generate_synthetic_delivery(SyntheticDeliveryParams(fps=fps))
    n = j_world.shape[0]
    dt = (1.0 / fps) * (1.0 + rng.uniform(-0.15, 0.15, n - 1))
    times = np.concatenate([[0.0], np.cumsum(dt)])
    rate, cv, is_vfr = frame_interval_stats(times)
    assert is_vfr is True and cv > 0.05
    assert abs(rate - (n - 1) / times[-1]) < 1e-9
    _, cv_const, vfr_const = frame_interval_stats(np.arange(n) / fps)
    assert vfr_const is False and cv_const < 1e-9

    ev = detect_delivery_events(j_world, fps=rate, frame_times_s=times)
    for e in (ev.bfc, ev.ffc, ev.br):
        assert abs(e.timestamp_s - float(np.interp(e.frame_float, np.arange(n), times))) < 1e-4
    assert abs(ev.ffc_to_br_duration_ms - 1000.0 * (ev.br.timestamp_s - ev.ffc.timestamp_s)) < 0.11


def test_vfr_video_audit_reads_pts(tmp_path: Path):
    def _segment(path: Path, fps: float, start: int) -> None:
        wr = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (320, 240))
        for i in range(12):
            img = np.full((240, 320, 3), 40, np.uint8)
            x = 20 + 8 * (start + i)
            cv2.rectangle(img, (x, 80), (x + 40, 160), (220, 220, 220), -1)
            cv2.putText(img, str(start + i), (10, 230), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (200, 80, 80), 2)
            wr.write(img)
        wr.release()

    seg_a, seg_b = tmp_path / "a.mp4", tmp_path / "b.mp4"
    _segment(seg_a, 30.0, 0)
    _segment(seg_b, 60.0, 12)
    lst = tmp_path / "list.txt"
    lst.write_text(f"file '{seg_a}'\nfile '{seg_b}'\n")
    out = tmp_path / "vfr.mp4"
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(out)],
        capture_output=True, text=True, check=False,
    )
    assert proc.returncode == 0, proc.stderr
    audit = audit_video(out)
    assert audit.timestamps_source == "pts"
    assert audit.is_vfr is True
    assert audit.frame_interval_cv is not None and audit.frame_interval_cv > 0.10
    assert audit.timebase_unreliable is True and audit.timebase_status == "variable_frame_rate"
    d = np.diff(audit.frame_times_s)
    assert abs(float(np.median(d[:8])) - 1.0 / 30.0) < 2e-3 and abs(float(np.median(d[-8:])) - 1.0 / 60.0) < 2e-3

    const = tmp_path / "const.mp4"
    _segment(const, 30.0, 0)
    a2 = audit_video(const)
    assert a2.is_vfr is False and a2.timebase_unreliable is False and a2.timestamps_source == "pts"


# ---------------------------------------------------------------------------------------------------------
# N21: calibration focal-length search, sigma and junior pitch lengths
# ---------------------------------------------------------------------------------------------------------


def _wicket_pixels(K: np.ndarray, R: np.ndarray, t: np.ndarray, L: float) -> dict:
    def _uv(p):
        pc = R @ np.asarray(p, dtype=np.float64) + t
        q = K @ pc
        return q[:2] / q[2]

    nb, nt = _uv([0.0, 0.0, 0.0]), _uv([0.0, MCC_STUMP_HEIGHT_M, 0.0])
    fb, ft = _uv([L, 0.0, 0.0]), _uv([L, MCC_STUMP_HEIGHT_M, 0.0])
    return dict(
        h_near_px=float(nb[1] - nt[1]), base_near_y_px=float(nb[1]), h_far_px=float(fb[1] - ft[1]),
        base_far_y_px=float(fb[1]), near_x_px=float(nb[0]), far_x_px=float(fb[0]),
    )


@pytest.mark.parametrize("pitch_yards", [16.0, 19.0, 22.0])
def test_two_wicket_solve_uses_junior_pitch_length(pitch_yards: float):
    L = pitch_yards * 0.9144
    W, H = 1920, 1080
    K, R, t, cam = make_virtual_camera(
        azimuth_deg=2.0, elevation_deg=2.5, distance_m=16.0, look_at=(0.0, 0.5, 0.0), width=W, height=H, fov_deg=18.0
    )
    px = _wicket_pixels(K, R, t, L)
    cal = solve_two_wicket_calibration(width=W, height=H, pitch_length_m=L, **px)
    assert cal is not None
    assert cal.pitch_length_m == pytest.approx(L, abs=1e-3)
    f_true = float(K[0, 0])
    assert abs(cal.camera_matrix_K[0][0] - f_true) / f_true < 0.02
    assert abs(float(np.linalg.norm(np.asarray(cal.camera_position_world_m) - cam)) / 16.0) < 0.04
    assert cal.focal_sigma_rel is not None and 0.0 < cal.focal_sigma_rel < 0.10
    # The far wicket base reprojects onto its own pixel (yaw and pitch signs, N21 / two-wicket fix)
    Rc, tc, Kc = np.asarray(cal.rotation_matrix_R), np.asarray(cal.translation_t), np.asarray(cal.camera_matrix_K)
    q = Kc @ (Rc @ np.array([L, 0.0, 0.0]) + tc)
    assert abs(q[0] / q[2] - px["far_x_px"]) < 0.01 * W and abs(q[1] / q[2] - px["base_far_y_px"]) < 0.01 * H
    # Assuming a senior pitch on a junior pitch biases the focal length by about 20.12 / L
    if pitch_yards < 21.0:
        cal_wrong = solve_two_wicket_calibration(width=W, height=H, **px)
        assert cal_wrong is not None
        ratio = cal_wrong.camera_matrix_K[0][0] / cal.camera_matrix_K[0][0]
        assert abs(ratio - 20.12 / L) < 0.02


def test_two_wicket_focal_sigma_is_larger_for_telephoto_views():
    W, H = 1920, 1080
    near = solve_two_wicket_calibration(width=W, height=H, **_wicket_pixels(*make_virtual_camera(
        azimuth_deg=0.0, elevation_deg=2.0, distance_m=10.0, look_at=(0.0, 0.5, 0.0), width=W, height=H, fov_deg=25.0)[:3], 20.12))
    far = solve_two_wicket_calibration(width=W, height=H, **_wicket_pixels(*make_virtual_camera(
        azimuth_deg=0.0, elevation_deg=1.0, distance_m=40.0, look_at=(0.0, 0.5, 0.0), width=W, height=H, fov_deg=7.0)[:3], 20.12))
    assert near is not None and far is not None
    assert far.focal_sigma_rel > near.focal_sigma_rel


@pytest.mark.parametrize("fov_deg", [6.0, 10.0])
def test_mcc_focal_search_tells_6_and_10_degree_lenses_apart(fov_deg: float):
    W, H = 1920, 1080
    dist = 6.0 / math.tan(math.radians(fov_deg) / 2.0) / 2.0
    K, R, t, _ = make_virtual_camera(
        azimuth_deg=0.0, elevation_deg=3.0, distance_m=dist, look_at=(10.0, 0.4, 0.0), width=W, height=H, fov_deg=fov_deg
    )
    keys = LM_KEYS + ["far_popping_crease_off", "far_popping_crease_leg", "far_stump_middle_base", "far_stump_middle_top"]
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, keys), W, H)
    f_est = float(cal.camera_matrix_K[0][0])
    assert abs(f_est - float(K[0, 0])) / float(K[0, 0]) < 0.05
    assert cal.focal_sigma_rel is not None and cal.focal_sigma_rel < 0.10
    assert cal.is_intrinsics_calibrated is True


def test_junior_pitch_landmarks_move_the_far_end_only():
    lm = pitch_landmarks_m(16 * 0.9144)
    assert lm["far_stump_middle_base"][0] == pytest.approx(16 * 0.9144)
    assert lm["far_popping_crease_off"][0] == pytest.approx(16 * 0.9144 - 1.22)
    assert lm["popping_crease_off"] == (1.22, 0.0, -1.32)


# ---------------------------------------------------------------------------------------------------------
# N25: drag-corrected optical ball speed through the pixel path
# ---------------------------------------------------------------------------------------------------------


def test_drag_corrected_ball_speed_from_rendered_frames():
    fps, W, H = 240.0, 1920, 1080
    j_world, _ = generate_synthetic_delivery(SyntheticDeliveryParams(fps=fps))
    n = j_world.shape[0]
    ev = detect_delivery_events(j_world, fps=fps)
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=4.0, distance_m=7.0, fov_deg=55.0, width=W, height=H)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), W, H, K=K)
    j2d, _ = project_world_points(j_world, K, R, t)
    wri_br = j_world[ev.br.frame_idx, JOINT_IDX["rwri"]]
    v0 = 145.0 / 3.6
    k_mid = drag_coefficient_k(0.45)  # truth rendered with the mid drag coefficient
    ang = math.radians(-4.0)
    frames, idx = [], []
    for f in range(ev.br.frame_idx - 2, min(n, ev.br.frame_idx + 13)):
        img = np.full((H, W), 24, np.uint8)
        ew, ww = j2d[f, JOINT_IDX["relb"]], j2d[f, JOINT_IDX["rwri"]]
        cv2.line(img, (int(ew[0]), int(ew[1])), (int(ww[0]), int(ww[1])), 230, 10)
        if f >= ev.br.frame_idx:
            dt = (f - ev.br.frame_float) / fps
            s = math.log1p(k_mid * v0 * max(dt, 0.0)) / k_mid  # distance flown under quadratic drag
            pb = wri_br + np.array([s * math.cos(ang), s * math.sin(ang) - 0.5 * 9.81 * dt * dt, 0.0])
            q = K @ (R @ pb + t)
            cv2.circle(img, (int(round(q[0] / q[2])), int(round(q[1] / q[2]))), 6, 255, -1)
        frames.append(img)
        idx.append(f)
    aud = _audit(fps, n, width=W, height=H)
    res = estimate_ball_release_speed_frames(frames, idx, j2d, j_world, aud, cal, ev, BowlingArm.RIGHT, wrist_unc_m=0.12)
    assert res.metric.suppressed is False, res.metric.suppression_reason
    assert abs(float(res.metric.value) - 145.0) < 3.0
    assert res.metric.ci_low <= res.metric.value <= res.metric.ci_high
    assert "drag" in (res.metric.interval_basis or "")
    v_back, s_drag = drag_corrected_release_speed(40.0, 1.0)
    assert v_back > 40.0 and s_drag > 0.0


# ---------------------------------------------------------------------------------------------------------
# Spec 11.2 release profile end to end (side-on calibrated) and foot-contact refinement
# ---------------------------------------------------------------------------------------------------------


def test_release_profile_side_on_calibrated_end_to_end():
    fps = 240.0
    p = SyntheticDeliveryParams(fps=fps, bfc_time_s=0.9, ffc_time_s=1.092, br_time_s=1.2, duration_s=1.65)
    j_world, gt = generate_synthetic_delivery(p)
    n = j_world.shape[0]
    K, R, t, _ = make_virtual_camera(90.0, 6.0, 14.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    j2d, j_cam = project_world_points(j_world, K, R, t)
    jw = transform_cam_to_pitch_world(j_cam, cal)
    ev = detect_delivery_events(jw, fps)
    kin = extract_fast_bowling_kinematics(jw, ev, fps, joint_uncertainties_m=np.full((n, 24), 0.03), camera_R_w2c=R)
    feet = cast_planted_feet(kin, cal, ev, joints2d_px=j2d, joints_cam_m=j_cam)
    assert feet.is_ground_cast
    rp = compute_release_profile(kin, _audit(fps, n), cal, ev, feet=feet, joints2d_px=j2d)
    m = rp.v6_metrics
    assert rp.release_point_method == "ground_anchored_ray"
    for key in ("release_hand_height_m", "release_extension_m", "runup_speed_mps", "bfc_to_ffc_ms", "front_knee_change_ffc_br_deg"):
        assert m[key].suppressed is False, (key, m[key].suppression_reason)
        assert m[key].ci_low <= m[key].value <= m[key].ci_high
        assert m[key].plain_label and m[key].interval_basis and m[key].phase
    i_br = ev.br.frame_float
    wrist_h_true = float(np.interp(i_br, np.arange(n), j_world[:, JOINT_IDX["rwri"], 1]))
    assert m["release_hand_height_m"].ci_low <= wrist_h_true <= m["release_hand_height_m"].ci_high
    assert m["runup_speed_mps"].ci_low <= gt["runup_speed_mps"] <= m["runup_speed_mps"].ci_high
    assert m["bfc_to_ffc_ms"].ci_low <= 192.0 <= m["bfc_to_ffc_ms"].ci_high
    assert any(w in m["front_knee_change_ffc_br_deg"].plain_label for w in ("straightened", "bent", "held"))
    # Behind-only metrics are refused side-on with plain reasons
    assert m["release_side_m"].suppressed and "behind or in front" in m["release_side_m"].suppression_reason
    assert m["arm_angle_release_deg"].suppressed

    # Hand height % uses the profile height when given and says so
    rp_prof = compute_release_profile(kin, _audit(fps, n), cal, ev, feet=feet, joints2d_px=j2d, profile_height_m=1.85)
    assert "profile height" in rp_prof.v6_metrics["release_hand_height_pct_height"].plain_label

    # Uncalibrated or panning clips refuse metre values with plain reasons
    cal_pan = cal.model_copy(update={"is_panning_camera": True, "is_metric_calibrated": False})
    rp_pan = compute_release_profile(kin, _audit(fps, n), cal_pan, ev, feet=feet, joints2d_px=j2d)
    assert rp_pan.v6_metrics["release_hand_height_m"].suppressed
    assert "rotation only" in rp_pan.v6_metrics["release_hand_height_m"].suppression_reason
    rp_vfr = compute_release_profile(kin, _audit(fps, n, timebase_unreliable=True, timebase_status="variable_frame_rate"), cal, ev)
    assert rp_vfr.v6_metrics["ffc_to_br_ms"].suppressed and "timing" in rp_vfr.v6_metrics["ffc_to_br_ms"].suppression_reason


def test_foot_contact_refinement_at_30fps_is_covered_and_tighter():
    fps = 30.0
    j_world, gt = generate_synthetic_delivery(SyntheticDeliveryParams(fps=fps))
    n = j_world.shape[0]
    K, R, t, _ = make_virtual_camera(90.0, 6.0, 14.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    j2d, j_cam = project_world_points(j_world, K, R, t)
    jw = transform_cam_to_pitch_world(j_cam, cal)
    ev = detect_delivery_events(jw, fps)
    kin = extract_fast_bowling_kinematics(jw, ev, fps, joint_uncertainties_m=np.full((n, 24), 0.03))
    feet = cast_planted_feet(kin, cal, ev, joints2d_px=j2d, joints_cam_m=j_cam)
    ev2 = refine_foot_contacts(ev, feet, fps)
    assert ev2.ffc.timing_uncertainty_ms < ev.ffc.timing_uncertainty_ms
    assert "ground_plane_heel_stationary" in ev2.ffc.detection_method
    err_ms = abs(ev2.ffc.frame_float - gt["ffc_frame"]) * 1000.0 / fps
    assert err_ms <= 1.96 * ev2.ffc.timing_uncertainty_ms
    assert abs(ev2.ffc_to_br_duration_ms - 1000.0 * (ev2.br.timestamp_s - ev2.ffc.timestamp_s)) < 0.11
