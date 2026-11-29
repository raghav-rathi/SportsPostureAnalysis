"""v6 calibration fixes: kinematic-sequence timing (lags withheld, order from peak-time sets) and the
stature, stride and wrist-height uncertainty terms."""

from __future__ import annotations

import math

import numpy as np
import pytest

from bowling_biomech.schemas import BowlingArm, VideoAudit
from bowling_biomech.stage1_pitch_calibration import calibrate_from_mcc_landmarks
from bowling_biomech.stage2_event_spotting import detect_delivery_events
from bowling_biomech.stage3_kinematics import (
    PROFILE_HEIGHT_SIGMA_M,
    STATURE_ESTIMATE_REL,
    estimate_stature_m,
    extract_fast_bowling_kinematics,
)
from bowling_biomech.stage3_v5_metrics import (
    SEQUENCE_LAG_REASON,
    _peak_time_confidence_frames,
    extract_and_quantify_v5_biomechanics,
)
from bowling_biomech.stage4_uncertainty import quantify_and_gate_metrics
from bowling_biomech.stage5_evaluator import sequence_from_peaks
from bowling_biomech.synthetic_ground_truth import (
    SyntheticDeliveryParams,
    generate_synthetic_delivery,
    make_virtual_camera,
    project_mcc_landmarks,
)

_LM_KEYS = [
    "bowling_crease_off", "bowling_crease_leg", "popping_crease_off", "popping_crease_leg",
    "stump_middle_base", "stump_middle_top",
]


def _audit(fps: float, n: int) -> VideoAudit:
    return VideoAudit(
        video_path="test:calib", width=1280, height=720, fps=fps, container_fps=fps, num_frames=n, raw_num_frames=n,
        duration_s=round(n / fps, 3), median_laplacian_var=280.0, blur_grade="crisp", blur_roi_method="bowler_roi",
        fps_grade="high_speed_240", est_arm_deg_per_frame=round(2300.0 / fps, 2), est_ball_m_per_frame=round(38.89 / fps, 3),
        timebase_status="verified_native", source_frame_indices=list(range(n)),
    )


def _delivery(arm: BowlingArm = BowlingArm.RIGHT, fps: float = 240.0, az: float = 90.0, unc: float = 0.02):
    jw, _ = generate_synthetic_delivery(SyntheticDeliveryParams(bowler_arm=arm, fps=fps))
    n = len(jw)
    K, R, t, _ = make_virtual_camera(azimuth_deg=az, elevation_deg=6.0, distance_m=9.5, fov_deg=46.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, _LM_KEYS, noise_px=0.2), 1280, 720, K=K)
    ev = detect_delivery_events(jw, fps=fps, bowling_arm=arm)
    kin = extract_fast_bowling_kinematics(jw, ev, fps=fps, bowling_arm=arm, joint_uncertainties_m=np.full((n, 24), unc))
    return kin, _audit(fps, n), cal, ev


# ------------------------------------------------------------------ kinematic sequence


def test_peak_time_set_is_narrow_for_a_sharp_peak_and_spans_rival_humps():
    t = np.arange(200, dtype=np.float64)
    sharp = 1000.0 * np.exp(-0.5 * ((t - 100.0) / 6.0) ** 2)
    cs = _peak_time_confidence_frames(sharp, 40, 160, sigma_omega=10.0, d_lo=1.0, d_hi=1.0)
    assert cs is not None and cs[0] < 100.0 < cs[1] and cs[1] - cs[0] < 10.0
    # Two humps 30 frames apart whose heights differ by less than the noise: either can be the peak.
    double = sharp + 960.0 * np.exp(-0.5 * ((t - 130.0) / 6.0) ** 2)
    cs2 = _peak_time_confidence_frames(double, 40, 160, sigma_omega=30.0, d_lo=1.0, d_hi=1.0)
    assert cs2 is not None and cs2[0] < 100.0 and cs2[1] > 130.0
    # A curve still falling at the window start has its maximum outside the window: not located.
    falling = 1000.0 - 5.0 * t
    assert _peak_time_confidence_frames(falling, 40, 160, sigma_omega=10.0, d_lo=1.0, d_hi=1.0) is None


@pytest.mark.parametrize("arm", [BowlingArm.RIGHT, BowlingArm.LEFT])
def test_lags_are_always_withheld_and_stage5_verdict_matches_stage3(arm: BowlingArm):
    kin, audit, cal, ev = _delivery(arm=arm, az=45.0 if arm == BowlingArm.RIGHT else -45.0)
    v5 = extract_and_quantify_v5_biomechanics(kin=kin, audit=audit, cal=cal, events=ev)
    ks = v5.kinematic_sequence
    for key in ("seq_pelvis_to_thorax_lag_ms", "seq_thorax_to_arm_lag_ms", "seq_arm_to_wrist_lag_ms"):
        m = v5.v5_metrics[key]
        assert m.suppressed and m.value is None and m.ci_low is None
        assert m.suppression_reason == SEQUENCE_LAG_REASON + "."
    assert sequence_from_peaks(v5.v5_metrics, ks.segments)[0] == ks.verdict
    # No millisecond gap leaks into the summary text.
    assert " ms " not in ks.summary_plain


# ------------------------------------------------------------------ stature, stride, wrist height


def test_stature_sigma_is_proportion_term_plus_noise_inflation():
    kin, _, _, _ = _delivery()
    j = kin.joints_world_smoothed
    n = j.shape[0]
    h0, s0 = estimate_stature_m(j, np.full((n, 24), 1e-6))
    assert s0 == pytest.approx(STATURE_ESTIMATE_REL * h0, rel=1e-6)
    h1, s1 = estimate_stature_m(j, np.full((n, 24), 0.05))
    assert h1 == pytest.approx(h0)  # the estimate itself is unchanged; only its sigma grows
    assert s1 > s0
    # Upper bound of the inflation: every segment can read long by at most sqrt(u_a^2 + u_b^2).
    assert math.sqrt(max(s1**2 - s0**2, 0.0)) <= 5 * math.sqrt(2.0) * 0.05 + 1e-9


def test_stride_uses_profile_height_when_given_and_carries_the_stature_term_when_not():
    kin, audit, cal, ev = _delivery(az=90.0)
    est_h = float(kin.estimated_stature_m)
    m_est = quantify_and_gate_metrics(kin, audit, cal, events=ev)["stride_length_pct_stature"]
    assert not m_est.suppressed
    assert "height estimated from the video" in (m_est.interval_basis or "")
    stature_term = abs(float(m_est.value)) * float(kin.estimated_stature_sigma_m) / est_h
    assert float(m_est.sigma_random) >= stature_term - 0.01

    # Profile height equal to the estimate: same value, but no stature-estimation term.
    m_same = quantify_and_gate_metrics(kin, audit, cal, events=ev, profile_height_m=est_h)["stride_length_pct_stature"]
    assert float(m_same.value) == pytest.approx(float(m_est.value), abs=0.01)
    assert "your profile height" in (m_same.interval_basis or "")
    assert float(m_same.sigma_random) < float(m_est.sigma_random)
    # The profile path keeps the profile-height error and the calibration's focal-length error.
    prof_term = abs(float(m_same.value)) * math.hypot(float(cal.focal_sigma_rel or 0.0), PROFILE_HEIGHT_SIGMA_M / est_h)
    assert float(m_same.sigma_random) >= prof_term - 0.01

    # A taller profile height gives a proportionally smaller share.
    m_tall = quantify_and_gate_metrics(kin, audit, cal, events=ev, profile_height_m=1.25 * est_h)["stride_length_pct_stature"]
    assert float(m_tall.value) == pytest.approx(float(m_est.value) / 1.25, abs=0.02)


def test_wrist_height_carries_the_skeleton_proportion_term():
    kin, audit, cal, ev = _delivery(az=90.0)
    m = quantify_and_gate_metrics(kin, audit, cal, events=ev)["release_height_m"]
    assert not m.suppressed
    assert float(m.sigma_random) >= STATURE_ESTIMATE_REL * abs(float(m.value)) - 0.01
