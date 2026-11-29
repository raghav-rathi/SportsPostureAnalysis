"""Real-world robustness (RealVideoAudit F1 to F8, Q17 to Q24): frame rate from content, repeated frames, 2D foot
contact, any-colour stumps, plausibility gates, honest refusals, CLI and studio parity, and frame-time rescaling."""

from __future__ import annotations

import json
from pathlib import Path
from typing import List

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.robustness_gates import (
    CAMERA_NOT_CALIBRATED_REASON,
    FPS_NOT_CONFIRMED_REASON,
    STATURE_IMPLAUSIBLE_REASON,
    apply_robustness_gates,
    diagnose_refusal,
    gate_metric,
)
from bowling_biomech.schemas import (
    BowlingArm,
    CameraViewClass,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    VideoAudit,
)
from bowling_biomech.stage0_audit import audit_video, infer_capture_fps, retime_audit
from bowling_biomech.stage1_pitch_calibration import (
    align_stride_axis_sign,
    calibrate_from_mcc_landmarks,
    detect_stump_sets,
    pair_wickets,
    pitch_landmarks_m,
)
from bowling_biomech.stage2_event_spotting import _FootPlants2D, detect_delivery_events
from bowling_biomech.stage3_kinematics import extract_fast_bowling_kinematics
from bowling_biomech.stage4_uncertainty import quantify_and_gate_metrics
from bowling_biomech.stage5_evaluator import build_fact_sheet, format_metric_display
from bowling_biomech.synthetic_ground_truth import (
    SyntheticDeliveryParams,
    generate_synthetic_delivery,
    make_virtual_camera,
    project_mcc_landmarks,
    project_world_points,
)


def _audit(fps: float, n: int, **kw) -> VideoAudit:
    base = dict(
        video_path="synthetic:robustness",
        width=1280,
        height=720,
        fps=fps,
        num_frames=n,
        duration_s=n / fps,
        median_laplacian_var=200.0,
        blur_grade="crisp",
        fps_grade="high_speed_240" if fps >= 200 else "standard_30",
        est_arm_deg_per_frame=2300.0 / fps,
        est_ball_m_per_frame=38.89 / fps,
    )
    base.update(kw)
    return VideoAudit(**base)


def _metric(key: str, value: float, lo: float, hi: float, unit: str, grade=ObservabilityGrade.HIGH) -> MetricEstimate:
    return MetricEstimate(
        key=key, label=key, value=value, ci_low=lo, ci_high=hi, unit=unit, sigma_total=(hi - lo) / 3.92,
        sigma_random=(hi - lo) / 3.92, observability=grade, empirical_reference="test", literature_source="test",
    )


def _self_cal(**kw) -> PitchCalibration:
    base = dict(
        method="motion_gravity_self_cal",
        camera_matrix_K=[[1000.0, 0.0, 640.0], [0.0, 1000.0, 360.0], [0.0, 0.0, 1.0]],
        rotation_matrix_R=np.eye(3).tolist(),
        translation_t=[0.0, 0.0, 10.0],
        camera_position_world_m=[0.0, 0.0, -10.0],
        azimuth_deg=0.0,
        elevation_deg=5.0,
        view_class=CameraViewClass.SIDE_ON_LEFT,
        is_metric_calibrated=False,
        is_intrinsics_calibrated=False,
        is_panning_camera=False,
        heading_sigma_deg=5.0,
        gravity_sigma_deg=7.5,
    )
    base.update(kw)
    return PitchCalibration(**base)


# ---------------------------------------------------------------------------------------------------------------
# Frame rate from content (F1, Q17)
# ---------------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("true_fps", [30.0, 120.0, 240.0])
def test_capture_rate_inferred_from_arm_speed_and_tempo(true_fps: float) -> None:
    """A delivery filmed at `true_fps` and played back as a 30 fps file: the bowler's arm speed and the back-foot to
    release time give the capture rate back."""
    joints, _ = generate_synthetic_delivery(SyntheticDeliveryParams(fps=true_fps))

    def probe(fps_c: float):
        ev = detect_delivery_events(joints, fps=fps_c)
        if not ev.is_complete_delivery:
            return None
        clamped = any("boundary_clamped" in e.detection_method for e in (ev.bfc, ev.ffc, ev.br))
        return (ev.br.frame_float - ev.bfc.frame_float) / fps_c, clamped

    est = infer_capture_fps(joints, 30.0, duration_probe=probe)
    assert est["proposed_fps"] == pytest.approx(true_fps)
    assert est["confidence"] >= 0.6
    assert est["slow_motion_suspected"] is (true_fps > 30.0)


def test_estimated_rate_widens_and_unconfirmed_slow_motion_withholds() -> None:
    cal = _self_cal()
    m = _metric("peak_arm_angular_vel_dps", 1800.0, 1700.0, 1900.0, "deg/s")
    est = {"proposed_fps": 240.0, "confidence": 0.8, "slow_motion_suspected": True, "candidates": []}
    widened = gate_metric(m, _audit(240.0, 100, fps_status="estimated", fps_estimate=est), cal, None, False)
    assert widened.ci_low < 1700.0 and widened.ci_high > 1900.0
    assert widened.ci_high <= 4500.0  # never past the physical limit
    assert widened.observability == ObservabilityGrade.LOW
    typed = gate_metric(m, _audit(240.0, 100, fps_status="confirmed"), cal, None, False)
    assert typed.observability == ObservabilityGrade.MODERATE  # never graded high on a typed rate
    held = gate_metric(m, _audit(30.0, 100, fps_status="container", fps_estimate=est), cal, None, False)
    assert held.suppressed and held.value is None and held.suppression_reason == FPS_NOT_CONFIRMED_REASON
    angle = _metric("front_knee_br_deg", 160.0, 150.0, 170.0, "deg")
    assert gate_metric(angle, _audit(30.0, 100, fps_status="container", fps_estimate=est), cal, None, False) == angle


# ---------------------------------------------------------------------------------------------------------------
# Repeated frames (F4, Q18)
# ---------------------------------------------------------------------------------------------------------------


def _write_frames(path: Path, order: List[int], fps: float = 30.0) -> Path:
    rng = np.random.default_rng(1)
    tiles = [
        cv2.resize(rng.integers(0, 255, (24, 32, 3), dtype=np.uint8), (320, 240), interpolation=cv2.INTER_NEAREST)
        for _ in range(max(order) + 1)
    ]
    vw = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (320, 240))
    for i in order:
        vw.write(tiles[i])
    vw.release()
    return path


def test_irregular_repeats_are_dropped_and_frame_indices_kept(tmp_path: Path) -> None:
    order: List[int] = []
    for i in range(60):
        order.append(i)
        if i in (7, 23, 41):
            order.append(i)  # three isolated repeats at no regular cadence
    audit = audit_video(_write_frames(tmp_path / "irregular.mp4", order))
    assert audit.raw_num_frames == 63 and audit.num_frames == 60
    dropped = sorted(set(range(63)) - set(audit.source_frame_indices))
    assert dropped == [8, 25, 44]
    assert audit.timebase_status == "deduped_repeats" and audit.timebase_unreliable is False


def test_fps_override_never_clears_an_edited_time_base(tmp_path: Path) -> None:
    order = list(range(30)) + [29] * 5 + list(range(30, 60))  # a held run of 5 frames
    clip = _write_frames(tmp_path / "held.mp4", order)
    audit = audit_video(clip)
    assert audit.timebase_status == "edited_or_frozen" and audit.timebase_unreliable is True
    over = audit_video(clip, capture_fps_override=120.0)
    assert over.timebase_unreliable is True and over.timebase_status == "edited_or_frozen"
    assert over.fps == pytest.approx(120.0) and over.fps_status == "confirmed"
    retimed = retime_audit(audit, 240.0, "confirmed")
    assert retimed.timebase_unreliable is True and retimed.timebase_status == "edited_or_frozen"


def test_retime_rescales_frame_times() -> None:
    audit = _audit(30.0, 10, frame_times_s=[i / 30.0 for i in range(10)])
    out = retime_audit(audit, 240.0, "confirmed")
    assert out.frame_times_s[-1] == pytest.approx(9 / 240.0)
    assert out.duration_s == pytest.approx(10 / 240.0, abs=1e-3)


# ---------------------------------------------------------------------------------------------------------------
# Foot contact in image space (F3, Q19)
# ---------------------------------------------------------------------------------------------------------------


def _foot_track(n: int, swings, ground: float = 500.0) -> np.ndarray:
    """2D foot path: arcs during each `(t0, t1, x0, x1)` swing, planted (still) between swings."""
    xy = np.zeros((n, 2))
    x = swings[0][2]
    for t in range(n):
        y = ground
        for t0, t1, x0, x1 in swings:
            if t0 <= t < t1:
                u = (t - t0) / (t1 - t0)
                x, y = x0 + (x1 - x0) * u, ground - 60.0 * np.sin(np.pi * u)
                break
            if t >= t1:
                x = x1
        xy[t] = (x, y)
    return xy


@pytest.mark.parametrize("camera_moving", [False, True])
def test_foot_plants_from_2d_keypoints(camera_moving: bool) -> None:
    fps, n = 240.0, 240
    j2 = np.full((n, 24, 2), 300.0)
    j2[:, JOINT_IDX["head"]] = (300.0, 100.0)
    rear = _foot_track(n, [(20, 60, 100, 220), (130, 200, 220, 420)])  # back foot lands at frame 60
    front = _foot_track(n, [(0, 20, 60, 100), (90, 150, 100, 380)])  # front foot lands at frame 150
    for key, track in (("rank", rear), ("rtoe", rear + (25, 5)), ("lank", front), ("ltoe", front + (25, 5))):
        j2[:, JOINT_IDX[key]] = track
    plants = _FootPlants2D(j2, fps, is_right=True, image_motion=camera_moving)
    tol = 0.02 * fps  # 20 ms
    ffc = plants.front_plant_onset(190.0, lo=190.0 - 0.40 * fps, hi=183.0)
    bfc = plants.rear_plant_onset(150.0, lo=150.0 - 0.45 * fps, hi=150.0 - 0.05 * fps)
    assert ffc is not None and abs(ffc - 150.0) <= tol
    assert bfc is not None and abs(bfc - 60.0) <= tol


# ---------------------------------------------------------------------------------------------------------------
# Calibration beyond yellow stumps (F5, F6, Q20)
# ---------------------------------------------------------------------------------------------------------------


def _render_wickets(color) -> np.ndarray:
    rng = np.random.default_rng(0)
    img = np.clip(np.full((360, 640, 3), (60, 120, 70)) + rng.integers(-8, 8, (360, 640, 3)), 0, 255).astype(np.uint8)
    for xc, base, h, w in ((320, 300, 120, 4), (330, 150, 50, 3)):  # near and far wicket
        span = 0.27 * h  # Law 8 outer spacing over stump height
        for dx in (-span / 2.0, 0.0, span / 2.0):
            x0 = int(round(xc + dx - w / 2.0))
            cv2.rectangle(img, (x0, base - h), (x0 + w - 1, base), color, -1)
    return img


@pytest.mark.parametrize("color", [(40, 40, 200), (235, 235, 235)], ids=["red", "white"])
def test_stump_triplets_found_by_shape_in_any_colour(color) -> None:
    sets = detect_stump_sets(_render_wickets(color))
    pair = pair_wickets(sets, 640)
    assert pair is not None
    near, far = pair
    assert near["n_posts"] == 3 and abs(near["h_px"] - 120.0) <= 3.0 and abs(near["base_y_px"] - 300.0) <= 3.0
    assert abs(far["h_px"] - 50.0) <= 3.0 and abs(far["x_px"] - 330.0) <= 3.0


def test_fence_posts_are_not_stumps() -> None:
    img = np.full((360, 640, 3), (60, 120, 70), dtype=np.uint8)
    for x in range(100, 560, 16):  # a long run of equally spaced posts
        cv2.rectangle(img, (x, 180), (x + 3, 300), (235, 235, 235), -1)
    sets = detect_stump_sets(img)
    assert all(s["n_posts"] < 3 for s in sets)
    assert pair_wickets(sets, 640) is None


def test_tap_to_calibrate_uses_junior_pitch_length() -> None:
    keys = ["bowling_crease_off", "bowling_crease_leg", "popping_crease_off", "far_stump_middle_base", "far_stump_middle_top"]
    K, R, t, _ = make_virtual_camera(azimuth_deg=0.0, elevation_deg=8.0, distance_m=8.0)
    lm = pitch_landmarks_m(18.0)  # the far wicket where it stands on an 18 m junior pitch
    pts = np.array([lm[k] for k in keys])
    uv, _ = project_world_points(pts, K, R, t)
    taps = {k: (float(uv[i, 0]), float(uv[i, 1])) for i, k in enumerate(keys)}
    junior = calibrate_from_mcc_landmarks(taps, 1280, 720, pitch_length_m=18.0)
    full = calibrate_from_mcc_landmarks(taps, 1280, 720)
    assert junior.pitch_length_m == pytest.approx(18.0)
    assert junior.reprojection_error_px < 0.5
    assert full.reprojection_error_px > junior.reprojection_error_px


def test_stride_axis_sign_turns_a_flipped_self_calibration() -> None:
    joints, truth = generate_synthetic_delivery(SyntheticDeliveryParams(fps=240.0))
    # The camera frame equals the world, but the self-calibration put its +X backwards (180 deg about the vertical).
    flip = np.diag([-1.0, 1.0, -1.0])
    cal = _self_cal(rotation_matrix_R=flip.tolist(), translation_t=[0.0, 0.0, 0.0])
    cam = joints
    fixed = align_stride_axis_sign(cal, cam, truth["bfc_frame"], truth["ffc_frame"], bowling_arm_is_right=True)
    assert fixed is not cal
    assert np.allclose(np.asarray(fixed.rotation_matrix_R), np.eye(3))
    assert align_stride_axis_sign(fixed, cam, truth["bfc_frame"], truth["ffc_frame"], True) is fixed


# ---------------------------------------------------------------------------------------------------------------
# Plausibility gates (F7, Q21)
# ---------------------------------------------------------------------------------------------------------------


def test_value_on_a_physical_limit_is_reported_one_sided() -> None:
    knee = _metric("front_knee_br_deg", 180.0, 168.4, 180.0, "deg")
    out = gate_metric(knee, _audit(240.0, 100), _self_cal(), None, False)
    assert out.bound == "lower" and out.bound_value == pytest.approx(168.4) and out.value == pytest.approx(168.4)
    assert out.observability == ObservabilityGrade.LOW
    value_text, _ = format_metric_display(out)
    assert value_text is not None and value_text.startswith("at least")
    inside = _metric("front_knee_br_deg", 172.0, 165.0, 179.0, "deg")
    assert gate_metric(inside, _audit(240.0, 100), _self_cal(), None, False).bound is None


def test_release_height_below_stature_is_refused() -> None:
    audit, cal = _audit(240.0, 100), _self_cal()
    v6 = {
        "release_hand_height_m": _metric("release_hand_height_m", 1.62, 1.50, 1.74, "m"),
        "release_hand_height_pct_height": _metric("release_hand_height_pct_height", 92.0, 85.0, 99.0, "% height"),
    }
    _, _, g6 = apply_robustness_gates({}, {}, v6, audit, cal, stature_m=1.85)
    for key in v6:
        assert g6[key].suppressed and g6[key].value is None and g6[key].suppression_reason == STATURE_IMPLAUSIBLE_REASON
    ok = {"release_hand_height_m": _metric("release_hand_height_m", 2.25, 2.15, 2.35, "m")}
    _, _, g_ok = apply_robustness_gates({}, {}, ok, audit, cal, stature_m=1.85)
    assert not g_ok["release_hand_height_m"].suppressed


def test_metric_scale_withheld_on_uncalibrated_telephoto() -> None:
    cal = _self_cal(view_class=CameraViewClass.BROADCAST_ELEVATED)
    stride = _metric("stride_length_m", 1.5, 1.3, 1.7, "m")
    out = gate_metric(stride, _audit(240.0, 100), cal, None, False)
    assert out.suppressed and out.suppression_reason == CAMERA_NOT_CALIBRATED_REASON


def _limiter_sheet(ffc_confidence: float):
    p = SyntheticDeliveryParams(fps=240.0, front_knee_ffc_deg=160.0, front_knee_br_deg=135.0)
    jw, _ = generate_synthetic_delivery(p)
    ev = detect_delivery_events(jw, fps=240.0)
    ev = ev.model_copy(update={"ffc": ev.ffc.model_copy(update={"confidence": ffc_confidence})})
    keys = ["bowling_crease_off", "bowling_crease_leg", "popping_crease_off", "popping_crease_leg", "stump_middle_base", "stump_middle_top"]
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, keys), 1280, 720, K=K)
    kin = extract_fast_bowling_kinematics(jw, ev, fps=240.0, camera_R_w2c=R, debias_near_straight=False)
    audit = _audit(240.0, len(jw), fps_status="metadata")
    met = quantify_and_gate_metrics(kin, audit, cal, events=ev)
    met["front_knee_br_deg"] = met["front_knee_br_deg"].model_copy(
        update={"value": 100.0, "ci_low": 90.0, "ci_high": 110.0, "suppressed": False, "suppression_reason": None,
                "observability": ObservabilityGrade.HIGH}
    )
    return build_fact_sheet("Limiter", BowlingArm.RIGHT, kin.action_class, "test", audit, cal, ev, met)


def test_limiters_and_drills_blocked_on_a_borderline_event() -> None:
    clear = _limiter_sheet(0.9)
    assert clear.metrics["front_knee_br_deg"].verdict.status == "focus"
    assert clear.limiters and clear.corrective_drills
    weak = _limiter_sheet(0.3)
    assert weak.limiters == [] and weak.corrective_drills == []
    assert "front-foot landing" in weak.metadata["limiters_blocked"]
    notices = {n.id for n in weak.coaching_story.notices.extra}
    assert "drills_withheld" in notices


# ---------------------------------------------------------------------------------------------------------------
# Honest refusals (F8, Q22)
# ---------------------------------------------------------------------------------------------------------------


def test_refusal_names_the_real_cause() -> None:
    jw, _ = generate_synthetic_delivery(SyntheticDeliveryParams(fps=240.0))
    ev = detect_delivery_events(jw, fps=240.0)
    incomplete = ev.model_copy(update={"is_complete_delivery": False})
    cal = _self_cal()
    slow = _audit(30.0, 100, fps_status="container", fps_estimate={"slow_motion_suspected": True, "proposed_fps": 240.0})
    assert diagnose_refusal(slow, cal, incomplete)["message"] == "This looks like slow motion. What frame rate was it filmed at?"
    edited = _audit(30.0, 100, timebase_status="edited_or_frozen", timebase_unreliable=True)
    assert diagnose_refusal(edited, cal, incomplete)["message"] == "This file repeats frames: export the original video."
    moved = cal.model_copy(update={"is_panning_camera": True, "camera_motion_metrics": {"pan_x_frac": 0.4}})
    assert diagnose_refusal(_audit(240.0, 100), moved, incomplete)["message"] == "The camera moved: use a tripod."
    assert diagnose_refusal(_audit(240.0, 100), cal, incomplete)["message"].startswith("We couldn't find the release")
    small = {"status": "refused", "code": "bowler_too_small", "message": "x"}
    assert diagnose_refusal(_audit(240.0, 100), cal, ev, tracking_gate=small)["message"] == "The bowler is too small: move closer."
    lost = {"status": "refused", "code": "lost_bowler", "message": "We lost the bowler at 1.2 s: tap the bowler.", "user_hint": "Tap them."}
    r = diagnose_refusal(_audit(240.0, 100), cal, ev, tracking_gate=lost)
    assert r == {"code": "lost_bowler", "message": "We lost the bowler at 1.2 s: tap the bowler.", "hint": "Tap them."}
    assert diagnose_refusal(_audit(240.0, 100), cal, ev) is None


# ---------------------------------------------------------------------------------------------------------------
# Frame-time rescaling on an fps change (review P1-3) and the confirm-fps endpoint
# ---------------------------------------------------------------------------------------------------------------


def _delivery_dir(root: Path, did: str) -> Path:
    hits = [p for p in root.rglob(did) if p.is_dir() and (p / "audit.json").exists()]
    assert hits, f"{did} not seeded"
    return hits[0]


def test_fps_change_rescales_ball_speed_and_phase_durations(studio_client: TestClient, studio_data_dir: Path) -> None:
    did = "del_demo_rear_240"
    ddir = _delivery_dir(studio_data_dir, did)
    audit = json.loads((ddir / "audit.json").read_text())
    audit["frame_times_s"] = [round(i / float(audit["fps"]), 6) for i in range(int(audit["num_frames"]))]
    (ddir / "audit.json").write_text(json.dumps(audit))
    url = f"/api/deliveries/{did}/recompute"
    base = studio_client.post(url, json={}).json()["fact_sheet"]
    ev = base["events"]
    pinned = {"bfc_frame": ev["bfc"]["frame_float"], "ffc_frame": ev["ffc"]["frame_float"], "br_frame": ev["br"]["frame_float"]}
    at_240 = studio_client.post(url, json={"event_overrides": pinned}).json()["fact_sheet"]
    at_120 = studio_client.post(url, json={"event_overrides": pinned, "capture_fps_override": 120.0}).json()["fact_sheet"]
    assert at_120["audit"]["fps"] == pytest.approx(120.0) and at_120["audit"]["fps_status"] == "confirmed"
    assert at_120["audit"]["frame_times_s"][10] == pytest.approx(2.0 * at_240["audit"]["frame_times_s"][10], rel=1e-4)
    assert at_120["events"]["delivery_stride_duration_ms"] == pytest.approx(2.0 * at_240["events"]["delivery_stride_duration_ms"], rel=0.02)
    assert at_120["events"]["ffc_to_br_duration_ms"] == pytest.approx(2.0 * at_240["events"]["ffc_to_br_duration_ms"], rel=0.02)
    s240, s120 = at_240["ball"]["speed_kmh"]["value"], at_120["ball"]["speed_kmh"]["value"]
    assert s240 is not None and s120 is not None
    assert s120 == pytest.approx(0.5 * s240, rel=0.08)  # flight time doubles; drag makes it not exactly half


def test_confirm_fps_endpoint(studio_client: TestClient) -> None:
    did = "del_demo_side_240"
    bad = studio_client.post(f"/api/deliveries/{did}/confirm-fps", json={"capture_fps": 5})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "invalid_input"
    slower = studio_client.post(f"/api/deliveries/{did}/confirm-fps", json={"capture_fps": 60})
    assert slower.status_code == 422 and "slower" in slower.json()["detail"]["message"]
    ok = studio_client.post(f"/api/deliveries/{did}/confirm-fps", json={"capture_fps": 480})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["overrides"]["capture_fps_override"] == 480.0
    fs = body["fact_sheet"]
    assert fs["audit"]["fps_status"] == "confirmed" and fs["audit"]["fps"] == pytest.approx(480.0)
    timed = [m for g in ("metrics", "v5_metrics", "v6_metrics") for m in fs[g].values() if m["unit"] in ("deg/s", "m/s", "ms")]
    assert timed and all(m["observability"] != "high" for m in timed)
    missing = studio_client.post("/api/deliveries/nope/confirm-fps", json={"capture_fps": 240})
    assert missing.status_code == 404


# ---------------------------------------------------------------------------------------------------------------
# CLI and studio parity (Q24)
# ---------------------------------------------------------------------------------------------------------------


def test_cli_analyze_runs_the_studio_analysis(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import bowling_biomech.pipeline as pipeline
    from bowling_biomech.cli import app as cli_app
    from bowling_biomech.stage2_nlf_3d import TrackedBowler3D
    from bowling_biomech.stage3_v5_metrics import synthesize_bml_movi_87_from_smpl24

    fps, width, height = 240.0, 1280, 720
    joints, _ = generate_synthetic_delivery(SyntheticDeliveryParams(fps=fps))
    n = joints.shape[0]
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0)
    j2d, jcam = project_world_points(joints, K, R, t)
    j2d, jcam = j2d.reshape(n, 24, 2), jcam.reshape(n, 24, 3)
    markers = synthesize_bml_movi_87_from_smpl24(joints)
    _, mcam = project_world_points(markers, K, R, t)
    boxes = np.concatenate([j2d.min(axis=1) - 10.0, j2d.max(axis=1) + 10.0], axis=1)

    # A real file for the audit: a still textured background, and where the bowler is a patch that changes every
    # frame (so no frame repeats).
    rng = np.random.default_rng(3)
    bg = cv2.resize(rng.integers(0, 255, (45, 80, 3), dtype=np.uint8), (width, height), interpolation=cv2.INTER_NEAREST)
    clip = tmp_path / "ball.mp4"
    vw = cv2.VideoWriter(str(clip), cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height))
    for f in range(n):
        img = bg.copy()
        x0, y0 = max(0, int(boxes[f, 0])), max(0, int(boxes[f, 1]))
        x1, y1 = min(width, int(boxes[f, 2])), min(height, int(boxes[f, 3]))
        patch = cv2.resize(rng.integers(0, 255, (12, 6, 3), dtype=np.uint8), (x1 - x0, y1 - y0), interpolation=cv2.INTER_NEAREST)
        img[y0:y1, x0:x1] = patch
        vw.write(img)
    vw.release()

    def fake_nlf(**kwargs) -> TrackedBowler3D:
        assert len(kwargs["source_frame_indices"]) == n
        return TrackedBowler3D(
            joints3d_cam_m=jcam, joints2d_px=j2d, joint_uncertainties_m=np.full((n, 24), 0.03),
            joint_in_frame=np.ones((n, 24), dtype=bool), valid_mask=np.ones(n, dtype=bool),
            interp_gap_frames=np.zeros(n, dtype=np.int32), bowler_boxes_xyxy=boxes,
            detected_bowling_arm=BowlingArm.RIGHT, track_score=1.0, num_tracks_seen=1,
            bml_movi_87_cam_m=mcam.reshape(n, 87, 3), bml_movi_87_unc_m=np.full((n, 87), 0.03),
            filled_frame_mask=np.zeros(n, dtype=bool), long_gap_mask=np.zeros(n, dtype=bool),
            tracking_gate={"status": "ok", "median_height_px": float(np.median(boxes[:, 3] - boxes[:, 1]))},
            frame_times_s=np.arange(n) / fps,
        )

    monkeypatch.setattr(pipeline, "extract_bowler_3d_nlf", fake_nlf)
    out = tmp_path / "run"
    res = CliRunner().invoke(
        cli_app, ["analyze", str(clip), "-b", "Parity", "-o", str(out), "--device", "cpu", "--no-auto-two-wickets"]
    )
    assert res.exit_code == 0, res.output
    fs = json.loads((out / "fact_sheet.json").read_text())
    assert fs["pose_backend"] == "cli_local_nlf"
    assert fs["events"]["is_complete_delivery"] is True
    assert fs["v6_metrics"] and fs["v5_metrics"] and fs["capture_check"] is not None
    assert fs["audit"]["fps_status"] == "container" and fs["audit"]["fps_estimate"]["proposed_fps"] == pytest.approx(fps)
    measured = [m for g in ("metrics", "v5_metrics", "v6_metrics") for m in fs[g].values() if not m["suppressed"]]
    assert measured and all(m["verdict"] is not None for m in measured)
    for name in ("raw_nlf.npz", "audit.json", "base_calibration.json", "meta.json", "telemetry.json", "trajectory_3d.npz"):
        assert (out / name).exists(), name
    assert "Release profile (v6)" in res.output and "Capture check" in res.output
