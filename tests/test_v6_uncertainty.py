"""Studio v6 measurement-honesty tests (spec 11.1 items 1, 2, 6 and 12; ScienceAudit N1, N4, N11, N12, N22, N24, N29)."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pytest
from pydantic import ValidationError

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.schemas import (
    BiomechanicalFactSheet,
    BowlingArm,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    ReferenceBand,
    VideoAudit,
)
from bowling_biomech.stage1_pitch_calibration import calibrate_from_mcc_landmarks, transform_cam_to_pitch_world
from bowling_biomech.stage2_dual_sync_fusion import (
    DualFusionRefused,
    DualSyncResult,
    assess_sync_quality,
    fuse_dual_view_3d_trajectories,
)
from bowling_biomech.stage2_event_spotting import detect_delivery_events
from bowling_biomech.stage2_isb_anatomy import BML_MOVI_87_IDX, extract_isb_anatomy_kinematics
from bowling_biomech.stage3_kinematics import extract_fast_bowling_kinematics, joint_world_cov
from bowling_biomech.stage4_uncertainty import (
    ACCURACY_FLOORS,
    K_MISMATCH_REASON,
    K_SCALE_DEPENDENT_METRICS,
    METRIC_SPECS,
    accuracy_floor,
    apply_accuracy_floor,
    cap_grade_for_reference,
    clip_sigma_from_total,
    compute_repeatability_metrics,
    gate_metrics_on_k_consistency,
    change_interval,
    grade_for_sigma,
    k_consistent_with_pose,
    quantify_and_gate_metrics,
)
from bowling_biomech.synthetic_ground_truth import (
    SyntheticDeliveryParams,
    generate_synthetic_delivery,
    make_virtual_camera,
    project_mcc_landmarks,
    project_world_points,
)

LM_KEYS = ["bowling_crease_off", "bowling_crease_leg", "popping_crease_off", "popping_crease_leg", "stump_middle_base", "stump_middle_top"]
FIXTURES = Path(__file__).parent / "fixtures"


def _audit(fps: float, n: int, **kw) -> VideoAudit:
    base = dict(
        video_path="test.mp4", width=1280, height=720, fps=fps, num_frames=n, duration_s=n / fps,
        median_laplacian_var=200.0, blur_grade="crisp", fps_grade="slow_mo_120",
        est_arm_deg_per_frame=2300.0 / fps, est_ball_m_per_frame=38.89 / fps,
    )
    base.update(kw)
    return VideoAudit(**base)


def _side_on_setup(fps: float = 120.0, unc: float = 0.002):
    p = SyntheticDeliveryParams(fps=fps)
    jw, _ = generate_synthetic_delivery(p)
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    ev = detect_delivery_events(jw, fps=fps)
    kin = extract_fast_bowling_kinematics(
        jw, ev, fps=fps, joint_uncertainties_m=np.full((jw.shape[0], 24), unc), camera_R_w2c=np.asarray(cal.rotation_matrix_R)
    )
    return jw, ev, kin, cal


# ---------------------------------------------------------------------------------------------------------
# Schema (N29, spec 10.1)
# ---------------------------------------------------------------------------------------------------------


def _me(**kw) -> dict:
    d = dict(key="k", label="K", unit="deg", observability="moderate", empirical_reference="", literature_source="")
    d.update(kw)
    return d


def test_schema_validator_requires_interval_for_reported_metrics():
    MetricEstimate(**_me(value=10.0, ci_low=5.0, ci_high=15.0))
    MetricEstimate(**_me(suppressed=True, suppression_reason="not visible", observability="unmeasurable"))
    with pytest.raises(ValidationError, match="lacks value/ci_low/ci_high"):
        MetricEstimate(**_me(value=10.0))
    with pytest.raises(ValidationError, match="lacks value/ci_low/ci_high"):
        MetricEstimate(**_me(ci_low=1.0, ci_high=2.0))
    with pytest.raises(ValidationError, match="outside its interval"):
        MetricEstimate(**_me(value=20.0, ci_low=5.0, ci_high=15.0))


def test_schema_v6_fields_default_and_v5_payload_loads():
    me = MetricEstimate(**_me(value=1.0, ci_low=0.0, ci_high=2.0))
    assert me.verdict is None and me.phase is None and me.joints == [] and me.interval_basis == "" and me.moment_frame is None
    me2 = MetricEstimate(
        **_me(value=1.0, ci_low=0.0, ci_high=2.0, phase="release", plain_label="Front knee at release",
              joints=["lkne"], moment_frame=12, interval_basis="x",
              verdict={"status": "uncertain", "reason": "straddles",
                       "reference": {"lo": 1, "hi": 2, "cohort": "c", "source": "s", "definition_match": "close"}})
    )
    assert me2.verdict.reference.definition_match == "close"

    # A stored v5 fact sheet (schema 2.0.0, no v6 fields) still loads.
    _, ev, kin, cal = _side_on_setup()
    from bowling_biomech.stage5_evaluator import build_fact_sheet

    metrics = quantify_and_gate_metrics(kin, _audit(120.0, kin.joints_world_smoothed.shape[0]), cal, events=ev)
    fs = build_fact_sheet("b", BowlingArm.RIGHT, kin.action_class, "test", _audit(120.0, 10), cal, ev, metrics)
    payload = json.loads(fs.model_dump_json())
    payload["schema_version"] = "2.0.0"
    for k in ("v6_metrics", "capture_check", "usable", "unusable_reason", "ball"):
        payload.pop(k, None)
    for k in ("pitch_length_m", "k_consistent_with_pose", "focal_sigma_rel", "camera_position_sigma_m"):
        payload["calibration"].pop(k, None)
    for m in list(payload["metrics"].values()) + list(payload.get("v5_metrics", {}).values()):
        for k in ("verdict", "phase", "plain_label", "moment_frame", "joints", "interval_basis"):
            m.pop(k, None)
    old = BiomechanicalFactSheet.model_validate(payload)
    assert old.calibration.pitch_length_m == pytest.approx(20.12)
    assert old.usable is True and old.v6_metrics == {} and old.ball is None
    assert fs.schema_version == "3.0.0"


# ---------------------------------------------------------------------------------------------------------
# Literature floors (N4, N22, N24)
# ---------------------------------------------------------------------------------------------------------


def test_every_canonical_metric_has_a_cited_floor():
    for key in METRIC_SPECS:
        fl = accuracy_floor(key)
        assert fl is not None, key
        assert fl.sigma > 0 and fl.source and fl.note
    for fl in ACCURACY_FLOORS.values():
        assert fl.evidence in ("measured_multi_camera", "measured_single_camera", "extrapolated", "analytic_error_budget")
    assert accuracy_floor("front_knee_ffc_deg").sigma == pytest.approx(7.87)
    assert accuracy_floor("stride_length_pct_stature").sigma == pytest.approx(5.75)
    assert accuracy_floor("thorax_lat_flex_br_deg").sigma == pytest.approx(9.1)
    assert accuracy_floor("trunk_flexion_br_deg").sigma > 18.06  # bias alone is 18.06 deg
    assert accuracy_floor("icc_elbow_legality_verdict") is None
    total, basis = apply_accuracy_floor("front_knee_br_deg", 3.0)
    assert total == pytest.approx(math.hypot(3.0, 7.87))
    assert "Abraham" in basis and "7.87" in basis
    assert clip_sigma_from_total("front_knee_br_deg", total) == pytest.approx(3.0)


def test_floor_applied_even_on_near_noiseless_input():
    jw, ev, kin, cal = _side_on_setup(unc=0.001)
    m = quantify_and_gate_metrics(kin, _audit(120.0, jw.shape[0]), cal, events=ev)
    for key in ("front_knee_br_deg", "stride_length_pct_stature", "runup_speed_mps"):
        me = m[key]
        assert me.suppressed is False, key
        fl = accuracy_floor(key)
        assert me.sigma_total >= fl.sigma - 0.01
        # Physical clamps (e.g. a knee cannot exceed 180 deg) may cut one side; the other keeps the full floor.
        assert max(me.value - me.ci_low, me.ci_high - me.value) >= 1.96 * fl.sigma - 0.05
        assert fl.source.split(" ")[0] in me.interval_basis
        assert me.phase is not None and me.plain_label and me.moment_frame is not None and me.joints
    # The knee sits near 180 deg; its physical clamp may cut the top, but the half-width below stays >= floor.
    knee = m["front_knee_br_deg"]
    assert knee.value - knee.ci_low >= 1.96 * 7.87 - 0.05


def test_real_video_interval_at_least_as_wide_as_floor():
    z = np.load(FIXTURES / "steyn_nlf_fixture.npz", allow_pickle=False)
    meta = json.loads(str(z["meta_json"]))
    jw = z["joints3d_world_m"].astype(np.float64)
    arm = BowlingArm(meta["bowling_arm"])
    fps = float(meta["fps"])
    cal = PitchCalibration.model_validate(meta["calibration"])
    audit = _audit(fps, jw.shape[0], width=int(meta["width"]), height=int(meta["height"]), fps_grade="low_25")
    ev = detect_delivery_events(jw, fps=fps, bowling_arm=arm, joint_in_frame=z["joint_in_frame"].astype(bool))
    kin = extract_fast_bowling_kinematics(
        jw, ev, fps=fps, bowling_arm=arm, joint_uncertainties_m=z["joint_uncertainties_m"].astype(np.float64),
        joint_in_frame=z["joint_in_frame"].astype(bool),
    )
    m = quantify_and_gate_metrics(kin, audit, cal, events=ev)
    reported = [me for me in m.values() if not me.suppressed]
    assert reported, "Steyn fixture should report at least one metric"
    for me in reported:
        fl = accuracy_floor(me.key)
        assert me.sigma_total >= fl.sigma - 0.01
        half = max(me.value - me.ci_low, me.ci_high - me.value)
        assert half >= 1.96 * fl.sigma - 0.05, me.key
        # 25 fps rear footage cannot be graded high for side bend (sigma >= 9.1 deg floor, plus blur-free cap)
    side = m["thorax_lat_flex_br_deg"]
    if not side.suppressed:
        assert side.sigma_total >= 9.1


def test_model_repeatability_is_labelled_and_never_accuracy():
    jw, ev, kin, cal = _side_on_setup(unc=0.01)
    rng = np.random.default_rng(3)
    ens = [jw, jw + rng.normal(0, 0.003, jw.shape), jw + rng.normal(0, 0.003, jw.shape)]
    m = compute_repeatability_metrics(kin, ens, _audit(120.0, jw.shape[0]), cal, ev, n_mc=24)
    knee = m["front_knee_br_deg"]
    assert knee.interval_type == "model_repeatability"
    assert "precision only, not accuracy" in knee.interval_basis
    assert knee.sigma_total >= 7.87 - 0.01


def test_grades_follow_sigma_and_reference_band():
    assert grade_for_sigma("front_knee_br_deg", 9.0, ObservabilityGrade.HIGH) == ObservabilityGrade.HIGH
    assert grade_for_sigma("front_knee_br_deg", 12.0, ObservabilityGrade.HIGH) == ObservabilityGrade.MODERATE
    assert grade_for_sigma("trunk_flexion_br_deg", 21.5, ObservabilityGrade.HIGH) == ObservabilityGrade.LOW
    assert grade_for_sigma("front_knee_br_deg", 9.0, ObservabilityGrade.HIGH, "severe_blur") == ObservabilityGrade.LOW
    # No published accuracy evidence: never HIGH
    assert grade_for_sigma("seq_whip_gain_arm_over_thorax", 0.01, ObservabilityGrade.HIGH, unit="ratio") == ObservabilityGrade.MODERATE

    me = MetricEstimate(**_me(key="front_knee_br_deg", value=167.0, ci_low=150.0, ci_high=180.0, observability="high"))
    narrow = ReferenceBand(lo=160.0, hi=175.0, cohort="c", source="s", definition_match="close")
    wide = ReferenceBand(mean=167.3, sd=18.8, cohort="c", source="s", definition_match="close")
    assert cap_grade_for_reference(me, narrow).observability == ObservabilityGrade.MODERATE
    assert cap_grade_for_reference(me, wide).observability == ObservabilityGrade.HIGH


def test_no_fitted_constants_remain_in_stage4():
    src = (Path(__file__).parents[1] / "src" / "bowling_biomech" / "stage4_uncertainty.py").read_text(encoding="utf-8")
    for token in ("0.604", "1.450", "0.08)", "unc_scale"):
        assert token not in src, token


def test_floor_split_and_change_interval_same_setup():
    jw, ev, kin, cal = _side_on_setup(unc=0.01)
    m = quantify_and_gate_metrics(kin, _audit(120.0, jw.shape[0]), cal, events=ev)
    knee = m["front_knee_br_deg"]
    assert knee.sigma_floor == pytest.approx(7.87)
    assert knee.sigma_random == pytest.approx(math.sqrt(max(knee.sigma_total**2 - 7.87**2, 0.0)), abs=0.02)

    def ball(v: float, s_rand: float, key: str = "front_knee_br_deg", suppressed: bool = False) -> MetricEstimate:
        s_tot = math.hypot(s_rand, 7.87)
        if suppressed:
            return MetricEstimate(**_me(key=key, suppressed=True, observability="unmeasurable", sigma_total=s_tot))
        return MetricEstimate(**_me(key=key, value=v, ci_low=v - 1.96 * s_tot, ci_high=min(v + 1.96 * s_tot, 180.0),
                                    sigma_total=s_tot, sigma_floor=7.87, sigma_random=s_rand))

    a, b = ball(166.0, 2.0), ball(158.0, 2.0)
    same = change_interval(a, b, same_setup=True)
    assert same["delta"] == pytest.approx(8.0)
    assert same["verdict"] == "changed_up"  # 8 > 1.96 * sqrt(2^2 + 2^2) = 5.54
    assert same["ci_low"] == pytest.approx(8.0 - 1.96 * math.hypot(2.0, 2.0), abs=1e-3)
    cross = change_interval(a, b, same_setup=False)
    assert cross["verdict"] == "no_change"  # floors do not cancel: 1.96 * sqrt(2 * (4 + 61.9)) = 22.5
    assert change_interval(b, a, same_setup=True)["verdict"] == "changed_down"
    assert change_interval(a, ball(165.0, 2.0), same_setup=True)["verdict"] == "no_change"
    assert change_interval(a, ball(0.0, 2.0, suppressed=True), same_setup=True)["verdict"] == "insufficient"
    # Older payloads without sigma_random: recovered from sigma_total and the metric's floor
    old_a = a.model_copy(update={"sigma_random": None, "sigma_floor": None})
    old_b = b.model_copy(update={"sigma_random": None, "sigma_floor": None})
    assert change_interval(old_a, old_b, same_setup=True)["verdict"] == "changed_up"


# ---------------------------------------------------------------------------------------------------------
# K consistency gate (N1)
# ---------------------------------------------------------------------------------------------------------


def test_k_consistency_function():
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0, fov_deg=55.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    fx = float(cal.camera_matrix_K[0][0])
    assert k_consistent_with_pose(cal, np.asarray(cal.camera_matrix_K)) is True
    assert k_consistent_with_pose(cal, fx * 1.09) is True
    assert k_consistent_with_pose(cal, fx * 1.12) is False
    assert k_consistent_with_pose(cal, fx / 1.2) is False
    # None = the pose model's default 55-degree FOV on the larger side; this camera was built with 55 degrees
    assert k_consistent_with_pose(cal, None) is True
    K2, R2, t2, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0, fov_deg=25.0)
    cal_tele = calibrate_from_mcc_landmarks(project_mcc_landmarks(K2, R2, t2, LM_KEYS), 1280, 720, K=K2)
    assert k_consistent_with_pose(cal_tele, None) is False


def test_k_gate_suppresses_metric_scale_outputs():
    jw, ev, kin, cal = _side_on_setup(unc=0.005)
    audit = _audit(120.0, jw.shape[0])
    ok = quantify_and_gate_metrics(kin, audit, cal, events=ev)
    assert ok["runup_speed_mps"].suppressed is False
    bad_cal = cal.model_copy(update={"k_consistent_with_pose": False})
    bad = quantify_and_gate_metrics(kin, audit, bad_cal, events=ev)
    for key in ("runup_speed_mps", "stride_length_pct_stature", "release_height_m", "follow_through_drift_deg"):
        assert bad[key].suppressed is True
        assert bad[key].suppression_reason == K_MISMATCH_REASON
    # Pure angles do not need metric scale and stay reported
    assert bad["front_knee_br_deg"].suppressed is False

    gated = gate_metrics_on_k_consistency(ok, consistent=False)
    assert gated["runup_speed_mps"].suppressed and gated["runup_speed_mps"].suppression_reason == K_MISMATCH_REASON
    assert gated["front_knee_br_deg"].suppressed is False
    assert {"release_side_m", "release_extension_m", "front_heel_crease_margin_cm", "com_ffc_speed_mps"} <= K_SCALE_DEPENDENT_METRICS
    assert gate_metrics_on_k_consistency(ok, consistent=True) == ok


# ---------------------------------------------------------------------------------------------------------
# ISB marker-difference error (N11)
# ---------------------------------------------------------------------------------------------------------


def _isb_markers(n: int) -> np.ndarray:
    m87 = np.zeros((n, 87, 3))
    tilt = math.radians(15.0)
    px = np.array([math.cos(tilt), -math.sin(tilt), 0.0])
    pz = np.array([0.0, 0.0, 1.0])
    pc = np.array([0.0, 0.95, 0.0])
    m87[:, BML_MOVI_87_IDX["lasis"]] = pc + 0.10 * px - 0.12 * pz
    m87[:, BML_MOVI_87_IDX["rasis"]] = pc + 0.10 * px + 0.12 * pz
    m87[:, BML_MOVI_87_IDX["lpsis"]] = pc - 0.10 * px - 0.06 * pz
    m87[:, BML_MOVI_87_IDX["rpsis"]] = pc - 0.10 * px + 0.06 * pz
    inc = math.radians(35.0)
    ty = np.array([math.sin(inc), math.cos(inc), 0.0])
    tx = np.array([math.cos(inc), -math.sin(inc), 0.0])
    tc = np.array([0.1, 1.35, 0.0])
    m87[:, BML_MOVI_87_IDX["backneck"]] = tc + 0.22 * ty - 0.08 * tx
    m87[:, BML_MOVI_87_IDX["upperback"]] = tc - 0.15 * ty - 0.08 * tx
    m87[:, BML_MOVI_87_IDX["clavicle"]] = tc + 0.20 * ty + 0.10 * tx
    m87[:, BML_MOVI_87_IDX["sternum"]] = tc - 0.15 * ty + 0.10 * tx
    m87[:, BML_MOVI_87_IDX["lshom"]] = tc + 0.18 * ty - 0.20 * pz
    m87[:, BML_MOVI_87_IDX["rshom"]] = tc + 0.18 * ty + 0.20 * pz
    m87[:, BML_MOVI_87_IDX["lhee"]] = np.array([1.0, 0.03, -0.1])
    m87[:, BML_MOVI_87_IDX["ltoe"]] = np.array([1.24, 0.03, -0.15])
    m87[:, BML_MOVI_87_IDX["rhee"]] = np.array([0.2, 0.03, 0.1])
    m87[:, BML_MOVI_87_IDX["rtoe"]] = np.array([0.44, 0.03, 0.1])
    return m87


def test_isb_marker_difference_error_matches_monte_carlo_and_common_mode_cancels():
    p = SyntheticDeliveryParams(fps=120.0)
    jw, _ = generate_synthetic_delivery(p)
    ev = detect_delivery_events(jw, fps=120.0)
    n = jw.shape[0]
    m87 = _isb_markers(n)
    K, R, t, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    cal = cal.model_copy(update={"heading_sigma_deg": 0.0, "gravity_sigma_deg": 0.0})
    u = 0.02
    res = extract_isb_anatomy_kinematics(m87, ev, markers_unc_87=np.full((n, 87), u), cal=cal)
    key = "lumbopelvic_angle_ffc_deg"
    assert res.metrics[key].suppressed is False
    analytic = clip_sigma_from_total(key, res.metrics[key].sigma_total)

    # Monte Carlo: independent marker noise with the same covariance, plus a large common-mode offset that
    # is shared by every marker (it must cancel in the marker differences).
    from bowling_biomech.stage2_isb_anatomy import fit_isb_pelvis_frame, fit_isb_thorax_frame, lumbopelvic_flexion_deg

    rng = np.random.default_rng(7)
    cov = joint_world_cov(np.asarray(cal.rotation_matrix_R), u)
    Lc = np.linalg.cholesky(cov)
    fi = int(ev.ffc.frame_idx)
    base = np.repeat(m87[fi : fi + 1], 4000, axis=0)
    noise = rng.standard_normal(base.shape) @ Lc.T
    common = rng.normal(0.0, 0.15, size=(4000, 1, 3))
    vals_ind = lumbopelvic_flexion_deg(fit_isb_pelvis_frame(base + noise), fit_isb_thorax_frame(base + noise))
    vals_cm = lumbopelvic_flexion_deg(fit_isb_pelvis_frame(base + noise + common), fit_isb_thorax_frame(base + noise + common))
    sd_ind = float(np.std(vals_ind))
    sd_cm = float(np.std(vals_cm))
    assert sd_cm == pytest.approx(sd_ind, rel=1e-6)  # common-mode error cancels exactly
    assert analytic == pytest.approx(sd_ind, rel=0.15)  # first-order propagation matches Monte Carlo
    assert res.metrics[key].sigma_calibration == 0.0  # a relative rotation does not depend on heading or gravity
    assert "independent" in res.error_model


def test_isb_lumbopelvic_is_heading_invariant_3d_component():
    p = SyntheticDeliveryParams(fps=120.0)
    jw, _ = generate_synthetic_delivery(p)
    ev = detect_delivery_events(jw, fps=120.0)
    m87 = _isb_markers(jw.shape[0])
    base = extract_isb_anatomy_kinematics(m87, ev).scalars["lumbopelvic_angle_ffc_deg"]
    c, s = math.cos(math.radians(40.0)), math.sin(math.radians(40.0))
    Ry = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    rotated = extract_isb_anatomy_kinematics(m87 @ Ry.T, ev).scalars["lumbopelvic_angle_ffc_deg"]
    assert rotated == pytest.approx(base, abs=1e-6)
    assert base == pytest.approx(20.0, abs=0.5)  # 35 deg thorax incline minus 15 deg pelvic tilt


# ---------------------------------------------------------------------------------------------------------
# Dual-phone fusion (N12)
# ---------------------------------------------------------------------------------------------------------


def _sync(score: float, comp: float | None = None, comp_off: float | None = None, overlap: float = 1.0) -> DualSyncResult:
    return DualSyncResult(
        offset_b_minus_a_s=0.40, sync_score=score, y_vel_ncc=score, omega_ncc=score, audio_ncc=None,
        overlap_start_a_s=0.0, overlap_end_a_s=overlap, overlap_duration_s=overlap,
        competing_peak_score=comp, competing_offset_b_minus_a_s=comp_off,
    )


def test_sync_quality_gate():
    assert assess_sync_quality(_sync(0.85, 0.40, 0.75))[0] is True
    ok, why = assess_sync_quality(_sync(0.35))
    assert ok is False and "match score 0.35" in why
    ok, why = assess_sync_quality(_sync(0.85), step_period_s=0.3)
    assert ok is True
    ok, why = assess_sync_quality(_sync(0.85, 0.82, 0.40 + 0.31), step_period_s=0.30)
    assert ok is False and "one stride apart" in why
    ok, why = assess_sync_quality(_sync(0.85, 0.82, 0.40 + 0.12), step_period_s=0.30)
    assert ok is False and "ambiguous" in why
    ok, why = assess_sync_quality(_sync(0.85, overlap=0.2))
    assert ok is False and "overlap" in why


def _two_views():
    rng = np.random.default_rng(11)
    pa = SyntheticDeliveryParams(fps=120.0, duration_s=1.20, bfc_time_s=0.45, ffc_time_s=0.642, br_time_s=0.750)
    pb = SyntheticDeliveryParams(fps=240.0, duration_s=1.65, bfc_time_s=0.87, ffc_time_s=1.062, br_time_s=1.170)
    jwa, _ = generate_synthetic_delivery(pa)
    jwb, _ = generate_synthetic_delivery(pb)
    Ka, Ra, ta, _ = make_virtual_camera(azimuth_deg=90.0, elevation_deg=5.0, distance_m=12.0)
    Kb, Rb, tb, _ = make_virtual_camera(azimuth_deg=0.0, elevation_deg=6.0, distance_m=12.0)
    _, jca = project_world_points(jwa, Ka, Ra, ta)
    _, jcb = project_world_points(jwb, Kb, Rb, tb)
    cal_a = calibrate_from_mcc_landmarks(project_mcc_landmarks(Ka, Ra, ta, LM_KEYS, 0.8, rng), 1280, 720, K=Ka)
    cal_b = calibrate_from_mcc_landmarks(project_mcc_landmarks(Kb, Rb, tb, LM_KEYS, 0.8, rng), 1280, 720, K=Kb)
    jwa_e = transform_cam_to_pitch_world(jca + rng.normal(0, [0.01, 0.01, 0.03], jca.shape), cal_a)
    jwb_e = transform_cam_to_pitch_world(jcb + rng.normal(0, [0.01, 0.01, 0.03], jcb.shape), cal_b)
    return jwa_e, cal_a, _audit(120.0, jwa.shape[0]), jwb_e, cal_b, _audit(240.0, jwb.shape[0])


def test_fusion_merges_flags_pessimistically_and_inflates_interpolated_view():
    jwa, cal_a, aud_a, jwb, cal_b, aud_b = _two_views()
    aud_a = aud_a.model_copy(update={"timebase_unreliable": True, "timebase_status": "edited_or_frozen", "blur_grade": "crisp"})
    aud_b = aud_b.model_copy(update={"blur_grade": "severe_blur"})
    cal_b = cal_b.model_copy(update={"is_panning_camera": True})
    unc = 0.03
    fused = fuse_dual_view_3d_trajectories(
        "Dual", BowlingArm.RIGHT, jwa, cal_a, aud_a, jwb, cal_b, aud_b,
        unc_a=np.full((jwa.shape[0], 24), unc), unc_b=np.full((jwb.shape[0], 24), unc),
    )
    fs = fused.fact_sheet
    assert fs.audit.timebase_unreliable is True
    assert fs.audit.blur_grade == "severe_blur"
    assert fs.calibration.is_panning_camera is True
    assert fs.calibration.is_metric_calibrated is False
    assert fs.metrics["runup_speed_mps"].suppressed is True  # unreliable timebase in one view
    # View A (120 fps) is interpolated onto 240 fps: its covariance is doubled before fusion, so the fused
    # covariance equals the information sum with r_a = 2, r_b = 1.
    t_i, j_i = fused.joints_world_fused.shape[0] // 2, JOINT_IDX["lkne"]
    Ca = 2.0 * joint_world_cov(np.asarray(cal_a.rotation_matrix_R), unc)
    Cb = joint_world_cov(np.asarray(cal_b.rotation_matrix_R), unc)
    expected = np.linalg.inv(np.linalg.inv(Ca) + np.linalg.inv(Cb))
    assert np.allclose(fused.cov_world_fused[t_i, j_i], expected, rtol=1e-6, atol=1e-12)
    assert fused.joint_uncertainties_fused[t_i, j_i] == pytest.approx(math.sqrt(float(np.trace(expected))))


def test_fusion_refuses_collinear_cameras_and_failed_sync():
    jwa, cal_a, aud_a, jwb, cal_b, aud_b = _two_views()
    with pytest.raises(DualFusionRefused, match="degrees apart"):
        fuse_dual_view_3d_trajectories("Dual", BowlingArm.RIGHT, jwa, cal_a, aud_a, jwa.copy(), cal_a, aud_a)
    # Unrelated motion in view B: the sync gate refuses it
    rng = np.random.default_rng(5)
    junk = jwb + np.cumsum(rng.normal(0, 0.02, jwb.shape), axis=0)
    junk[:, :, 1] = jwb[::-1, :, 1]
    with pytest.raises(DualFusionRefused):
        fuse_dual_view_3d_trajectories("Dual", BowlingArm.RIGHT, jwa, cal_a, aud_a, junk, cal_b, aud_b)


# ---------------------------------------------------------------------------------------------------------
# Wave-1 review fixes (P1-4, P1-5, P2-14, P2-15, P2-19, P2-20)
# ---------------------------------------------------------------------------------------------------------


def _inside(me: MetricEstimate, bounds) -> bool:
    lo_b, hi_b = bounds
    return (lo_b is None or me.ci_low >= lo_b - 1e-9) and (hi_b is None or me.ci_high <= hi_b + 1e-9)


def test_every_metric_interval_stays_inside_its_physical_range():
    from bowling_biomech.stage4_uncertainty import CIRCULAR_ANGLE_METRICS, PHYSICAL_CI_BOUNDS, finalize_interval, uncertainty_fields

    # Every canonical metric has a range, or is an unwrapped circular angle with no physical end.
    assert set(METRIC_SPECS) <= set(PHYSICAL_CI_BOUNDS) | CIRCULAR_ANGLE_METRICS
    for key in ("trunk_flexion_ffc_deg", "trunk_flexion_br_deg", "non_bowling_arm_elev_ffc_deg", "pelvic_drop_ffc_deg", "follow_through_drift_deg"):
        assert PHYSICAL_CI_BOUNDS[key] == (-90.0, 90.0), key
    assert PHYSICAL_CI_BOUNDS["front_knee_change_deg"] == PHYSICAL_CI_BOUNDS["trunk_flexion_delta_deg"] == (-180.0, 180.0)
    # Values across each range with the literature floor plus a wide clip sigma never leave it (review reproduction:
    # trunk lean 60 deg, front arm 70 deg, pelvic drop -80 deg).
    for key, (lo_b, hi_b) in PHYSICAL_CI_BOUNDS.items():
        span = hi_b - lo_b
        for frac in (0.0, 0.05, 0.5, 0.95, 1.0):
            v = lo_b + frac * span
            sig = float(uncertainty_fields(key, 0.15 * span)["sigma_total"])
            lo, hi = finalize_interval(key, v, sig)
            assert lo_b <= lo <= v <= hi <= hi_b, (key, v, lo, hi)
    # And end to end on a synthetic clip.
    jw, ev, kin, cal = _side_on_setup(unc=0.03)
    m = quantify_and_gate_metrics(kin, _audit(120.0, jw.shape[0]), cal, events=ev)
    for key, me in m.items():
        if not me.suppressed and key in PHYSICAL_CI_BOUNDS:
            assert _inside(me, PHYSICAL_CI_BOUNDS[key]), (key, me.ci_low, me.ci_high)


def test_inflated_sigma_regrades_the_metric():
    from bowling_biomech.stage4_uncertainty import inflate_metric_sigma, uncertainty_fields

    f = uncertainty_fields("runup_speed_mps", 0.10)
    assert grade_for_sigma("runup_speed_mps", float(f["sigma_total"]), ObservabilityGrade.HIGH) == ObservabilityGrade.HIGH
    me = MetricEstimate(**_me(key="runup_speed_mps", unit="m/s", value=6.0, ci_low=5.4, ci_high=6.6, observability="high", **f))
    out = inflate_metric_sigma(me, 0.24, sup_thresh=1.0, reason_label="camera pan drift")
    assert out.sigma_total > 0.35 and out.observability == ObservabilityGrade.MODERATE
    # Never raises a grade that view or blur had already capped.
    low = me.model_copy(update={"observability": ObservabilityGrade.LOW})
    assert inflate_metric_sigma(low, 0.01, sup_thresh=1.0, reason_label="x").observability == ObservabilityGrade.LOW


def test_ball_metric_keys_get_their_accuracy_floor():
    from bowling_biomech.metrics_dictionary import metric_dictionary

    ball = ("ball_speed_kmh", "ball_avg_speed_kmh", "ball_length_from_stumps_m", "ball_line_from_middle_m")
    for key in ball:
        assert accuracy_floor(key) is not None, key
    assert accuracy_floor("ball_speed_kmh").sigma == accuracy_floor("speed_kmh").sigma
    by_key = {e["key"]: e for e in metric_dictionary()}
    for key in ball:
        assert by_key[key]["accuracy_floor"], key


def test_high_velocity_gate_is_100_fps():
    jw, ev, kin, cal = _side_on_setup(fps=95.0)
    arm = quantify_and_gate_metrics(kin, _audit(95.0, jw.shape[0]), cal, events=ev)["peak_arm_angular_vel_dps"]
    assert arm.suppressed and ">=100 fps" in arm.suppression_reason


def test_schema_rejects_non_finite_numbers_and_inconsistent_bounds():
    for bad in (dict(value=math.inf, ci_low=0.0, ci_high=math.inf), dict(value=1.0, ci_low=-math.inf, ci_high=2.0),
                dict(value=1.0, ci_low=0.0, ci_high=2.0, sigma_total=math.nan)):
        with pytest.raises(ValidationError, match="non-finite"):
            MetricEstimate(**_me(**bad))
    MetricEstimate(**_me(value=165.0, ci_low=165.0, ci_high=180.0, bound="lower", bound_value=165.0))
    with pytest.raises(ValidationError, match="bound_value"):
        MetricEstimate(**_me(value=165.0, ci_low=165.0, ci_high=180.0, bound="lower", bound_value=180.0))
    with pytest.raises(ValidationError, match="only one of bound"):
        MetricEstimate(**_me(value=165.0, ci_low=165.0, ci_high=180.0, bound="lower"))
    # Suppressed metrics carry no numbers to check.
    MetricEstimate(**_me(suppressed=True, suppression_reason="x", observability="unmeasurable", sigma_total=math.nan))


def test_value_pinned_on_a_physical_limit_is_reported_one_sided():
    from bowling_biomech.robustness_gates import gate_metric
    from bowling_biomech.stage4_uncertainty import finalize_interval

    _, _, _, cal = _side_on_setup()
    lo, hi = finalize_interval("front_knee_br_deg", 180.0, 8.0)
    assert hi == 180.0
    me = MetricEstimate(**_me(key="front_knee_br_deg", value=180.0, ci_low=lo, ci_high=hi, observability="moderate"))
    out = gate_metric(me, _audit(120.0, 100), cal, None, False)
    assert out.bound == "lower" and out.bound_value == lo and out.value == lo
    assert out.observability == ObservabilityGrade.LOW
    MetricEstimate.model_validate(out.model_dump())  # the stored payload passes the schema
