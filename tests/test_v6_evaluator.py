"""Studio v6 evaluator tests: workload rules, verdicts, action type, sequence, spell scoping, copilot, dictionary."""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any, Dict, List

import numpy as np
import pytest

from bowling_biomech.drills_library import drills_for_limiters, general_drills, get_drill, list_drills
from bowling_biomech.metrics_dictionary import DICTIONARY_KEYS, metric_dictionary, reference_band
from bowling_biomech.schemas import (
    BowlerActionClass,
    BowlingArm,
    CameraViewClass,
    MetricEstimate,
    ObservabilityGrade,
    ReferenceBand,
    VideoAudit,
    WorkloadContext,
)
from bowling_biomech.spell_analytics import ELLIPSE_95_2D, compute_spell_analytics, holm_adjust, random_effects_slope, session_summary
from bowling_biomech.stage1_pitch_calibration import calibrate_from_mcc_landmarks
from bowling_biomech.stage2_event_spotting import detect_delivery_events
from bowling_biomech.stage3_kinematics import extract_fast_bowling_kinematics
from bowling_biomech.stage3_v5_metrics import extract_and_quantify_v5_biomechanics
from bowling_biomech.stage4_uncertainty import METRIC_SPECS, quantify_and_gate_metrics
from bowling_biomech.stage5_evaluator import (
    VerdictRule,
    build_fact_sheet,
    change_between,
    classify_action_type,
    sequence_from_peaks,
    verdict,
)
from bowling_biomech.stage6_coach_copilot import (
    ICC_REFUSAL_TEXT,
    MEDICAL_GUARDRAIL_TEXT,
    ask_grounded_coach,
    build_answer_template,
    digits_outside_placeholders,
    split_clauses,
    verify_coach_response,
)
from bowling_biomech.synthetic_ground_truth import SyntheticDeliveryParams, generate_synthetic_delivery, make_virtual_camera, project_mcc_landmarks
from bowling_biomech.workload_acwr import compute_bowler_workload_analytics, parse_age_band, week_status

TODAY = date(2026, 11, 28)
LM_KEYS = ["bowling_crease_off", "bowling_crease_leg", "popping_crease_off", "popping_crease_leg", "stump_middle_base", "stump_middle_top"]


def _log(days_ago: int, balls: int, session_type: str = "net", spell: int | None = None, rpe: int | None = None, pain: bool = False) -> Dict[str, Any]:
    return {
        "log_date": (TODAY - timedelta(days=days_ago)).isoformat(),
        "deliveries_count": balls,
        "session_type": session_type,
        "max_spell_balls": spell,
        "rpe": rpe,
        "pain_when_bowling": pain,
    }


def _rule(res: Dict[str, Any], rid: str) -> Dict[str, Any]:
    return next(r for r in res["rules"] if r["id"] == rid)


def _metric(key: str, value: float, lo: float, hi: float, unit: str = "deg", suppressed: bool = False) -> MetricEstimate:
    if suppressed:
        return MetricEstimate(key=key, label=key, unit=unit, observability=ObservabilityGrade.UNMEASURABLE, suppressed=True,
                              suppression_reason="Suppressed: camera angle.", empirical_reference="", literature_source="")
    return MetricEstimate(key=key, label=key, unit=unit, value=value, ci_low=lo, ci_high=hi, sigma_total=(hi - lo) / 3.92,
                          observability=ObservabilityGrade.HIGH, empirical_reference="", literature_source="")


# ------------------------------------------------------------------ workload


@pytest.mark.parametrize(
    "band,ecb,ca,target,wmax",
    [
        ("u11", (4, 8), (2, 4), (12, 16), 22),
        ("u13", (5, 10), (4, 8), (16, 20), 26),
        ("u15", (5, 12), (5, 12), (20, 24), 30),
        ("u17", (6, 15), (5, 16), (22, 26), 32),
        ("u19", (7, 18), (6, 18), (24, 28), 35),
    ],
)
def test_workload_caps_per_age_band_match_ecb_2025_and_ca_2026(band, ecb, ca, target, wmax):
    res = compute_bowler_workload_analytics({"age_band": band}, [_log(1, 36, "match", spell=24)], ref_date=TODAY)
    assert f"At most {ecb[0]} overs a spell" in _rule(res, "ecb_spell")["limit_text"]
    assert f"At most {ecb[1]} overs a day" in _rule(res, "ecb_day")["limit_text"]
    assert f"At most {ca[0]} overs a spell in matches" == _rule(res, "ca_match_spell")["limit_text"]
    assert f"At most {ca[1]} overs a day in matches" == _rule(res, "ca_match_day")["limit_text"]
    assert res["weekly_band"]["target_overs"] == list(target) and res["weekly_band"]["max_overs"] == wmax
    for r in res["rules"]:
        assert r["source"]["url"].startswith("https://") and r["source"]["date"]
    # The invented caps and spike rule are gone.
    blob = repr([res["rules"], res["weekly_band"], res["guidance"], res["daily_loop_summary"]]).lower()
    assert "240 balls" not in blob and "spike" not in blob and "20-30%" not in blob and "20 to 30%" not in blob


def test_workload_under_bowling_is_neutral_and_over_spell_is_flagged():
    res = compute_bowler_workload_analytics({"age_band": "u15"}, [_log(2, 36, spell=36), _log(5, 30)], ref_date=TODAY)
    assert res["weekly_band"]["status"] == "below"
    assert res["weekly_band"]["label_plain"] == "Below the suggested band"
    assert res["week_status"] == "under"
    assert _rule(res, "ecb_spell")["status"] == "over"  # 6 overs > 5
    assert res["counts"]["balls_7d"] == 66 and res["counts"]["overs_7d"] == 11.0
    assert res["counts"]["bowling_days_7d"] == 2 and res["counts"]["rest_days_7d"] == 5


def test_workload_rest_days_after_heavy_day():
    # u15: more than 10 overs needs 2 rest days.
    heavy_then_next = [_log(3, 66), _log(2, 12)]
    res = compute_bowler_workload_analytics({"age_band": "u15"}, heavy_then_next, ref_date=TODAY)
    assert _rule(res, "ecb_rest")["status"] == "over"
    rested = [_log(4, 66), _log(1, 12)]
    res2 = compute_bowler_workload_analytics({"age_band": "u15"}, rested, ref_date=TODAY)
    assert _rule(res2, "ecb_rest")["status"] == "within"
    assert res2["rest_plan"]["rest_days_needed"] == 1  # 2 overs on the last day: 2 to 10 overs -> 1 day


def test_workload_four_days_in_seven_with_one_consecutive_pair():
    ok = [_log(0, 6), _log(1, 6), _log(3, 6), _log(5, 6)]
    assert _rule(compute_bowler_workload_analytics({"age_band": "u17"}, ok, ref_date=TODAY), "ecb_days")["status"] == "within"
    two_pairs = [_log(0, 6), _log(1, 6), _log(3, 6), _log(4, 6)]
    assert _rule(compute_bowler_workload_analytics({"age_band": "u17"}, two_pairs, ref_date=TODAY), "ecb_days")["status"] == "over"
    five_days = [_log(d, 6) for d in (0, 2, 3, 5, 6)]
    assert _rule(compute_bowler_workload_analytics({"age_band": "u17"}, five_days, ref_date=TODAY), "ecb_days")["status"] == "over"


def test_workload_breach_rule_and_growth_spurt_band_below():
    breach = [_log(d, 48) for d in (1, 3, 5)]  # 24 overs in 7 days for u13 (max 26): no breach
    assert all(r["id"] != "ecb_breach" for r in compute_bowler_workload_analytics({"age_band": "u13"}, breach, ref_date=TODAY)["rules"])
    over = [_log(d, 60) for d in (1, 3, 5)]  # 30 overs > 26
    res = compute_bowler_workload_analytics({"age_band": "u13"}, over, ref_date=TODAY)
    assert _rule(res, "ecb_breach")["status"] == "due"
    assert res["weekly_band"]["status"] == "over_max"
    g = compute_bowler_workload_analytics({"age_band": "u15", "growth_spurt": True}, [_log(1, 30)], ref_date=TODAY)
    assert g["effective_age_band"] == "u13" and g["weekly_band"]["target_overs"] == [16, 20]


def test_workload_adults_get_counts_and_research_anchors_but_no_caps():
    res = compute_bowler_workload_analytics({"age_band": "adult"}, [_log(1, 42, rpe=None)], ref_date=TODAY)
    assert res["rules"] == [] and res["weekly_band"] is None
    assert "Neither the England and Wales Cricket Board (ECB) nor Cricket Australia" in res["adult_note"]
    assert {a["id"] for a in res["research_anchors"]} == {"alway_2019_7day", "orchard_2015_career"}
    assert res["week_status"] == "unknown" and res["max_days_per_week"] is None
    assert res["daily_series_28d"][-2]["rpe"] is None


def test_workload_pain_report_suppresses_nudges():
    res = compute_bowler_workload_analytics({"age_band": "u17"}, [_log(1, 30, pain=True)], ref_date=TODAY)
    assert res["nudges_suppressed"] is True and res["pain_reported"] is True
    assert res["referral_text"] and "physiotherapist" in res["referral_text"]
    assert res["daily_loop_summary"] == res["referral_text"]
    assert week_status({"age_band": "u17"}, [_log(1, 30, pain=True)], TODAY)["note"].startswith("Pain reported")


def test_acwr_only_after_28_days_and_ewma_starts_from_day_one_load():
    short = [_log(d, 30) for d in range(0, 20, 2)]
    assert compute_bowler_workload_analytics({"age_band": "adult"}, short, ref_date=TODAY)["acwr_summary"]["available"] is False
    logs = [_log(29, 60)] + [_log(d, 12) for d in range(0, 29)]
    acwr = compute_bowler_workload_analytics({"age_band": "adult"}, logs, ref_date=TODAY)["acwr_summary"]
    assert acwr["available"] is True and "Gabbett" in acwr["attribution"]
    assert "Lolli" in acwr["caveat_plain"] and "Impellizzeri" in acwr["caveat_plain"]
    series = [60.0] + [12.0] * 29
    ea = ec = series[0]
    for x in series[1:]:
        ea = 0.25 * x + 0.75 * ea
        ec = (2 / 29) * x + (1 - 2 / 29) * ec
    assert acwr["acwr_ewma"] == round(ea / ec, 2)


def test_light_intensity_balls_are_counted_separately():
    logs = [_log(1, 36), {**_log(2, 30), "intensity": "light", "spells": 2}]
    res = compute_bowler_workload_analytics({"age_band": "u15"}, logs, ref_date=TODAY)
    assert res["counts"]["balls_7d"] == 36 and res["counts"]["light_balls_7d"] == 30
    assert res["counts"]["spells_7d"] == 2 and res["counts"]["bowling_days_7d"] == 1


def test_age_band_parsing():
    assert parse_age_band("U15") == "u15" and parse_age_band("14-15") == "u15" and parse_age_band("15") == "u15"
    assert parse_age_band("adult") == "adult" and parse_age_band("u13") == "u13" and parse_age_band("12") == "u13"


# ------------------------------------------------------------------ verdicts

KNEE_REF = ReferenceBand(lo=148.5, hi=186.1, mean=167.3, sd=18.8, cohort="Elite male, n=20", n=20, source="Felton", definition_match="close")


def test_verdict_statuses():
    rule0 = VerdictRule()
    assert verdict(_metric("k", 160, 140, 180), KNEE_REF, rule0).status == "uncertain"  # straddles 148.5
    assert verdict(_metric("k", 165, 155, 175), KNEE_REF, rule0).status == "on_track"
    assert verdict(_metric("k", 140, 132, 146), KNEE_REF, rule0).status == "watch"
    assert verdict(_metric("k", 165, 155, 175), None, rule0).status == "no_reference"
    diff = KNEE_REF.model_copy(update={"definition_match": "different"})
    v = verdict(_metric("k", 140, 132, 146), diff, rule0)
    assert v.status == "no_reference" and v.reference is not None
    assert verdict(_metric("k", 0, 0, 0, suppressed=True), KNEE_REF, rule0).status == "not_visible"
    up = VerdictRule(direction=1)
    band = ReferenceBand(lo=100.0, hi=120.0, mean=110.0, sd=10.0, cohort="c", n=20, source="s", definition_match="close")
    assert verdict(_metric("k", 130, 125, 135), band, up).status == "strong"
    assert verdict(_metric("k", 120, 110, 125), KNEE_REF, up).status == "focus"
    assert verdict(_metric("k", 140, 132, 146), KNEE_REF, up).status == "watch"
    assert verdict(_metric("k", 105, 95, 115, unit="ms"), KNEE_REF, VerdictRule(min_fps=120, fps=30)).status == "uncertain"
    assert verdict(_metric("k", 5, -3, 12), None, VerdictRule(sign_test=True)).status == "uncertain"
    assert verdict(_metric("k", 5, 2, 12), None, VerdictRule(sign_test=True)).status == "no_reference"
    assert verdict(_metric("k", 130, 120, 140, unit="km/h"), None, VerdictRule(outcome=True)).status == "no_reference"


def test_reference_bands_are_never_applied_to_juniors_or_across_sexes():
    assert reference_band("front_knee_br_deg", "male", 15) is None
    assert reference_band("runup_speed_mps", "female", 22).mean == 5.31
    assert reference_band("front_knee_br_deg", "male", 25).mean == 167.3
    assert reference_band("release_height_m", "male", 25) is None  # wrist, no ball-height norm
    assert reference_band("trunk_flexion_delta_deg", "male", 25).definition_match == "different"


def test_real_change_rule():
    a, b = _metric("k", 160, 150, 170), _metric("k", 175, 168, 182)
    delta, half, kind = change_between(a, b, same_setup=False)
    assert half == pytest.approx(1.96 * np.hypot(20 / 3.92, 14 / 3.92), abs=0.01) and kind == "clearly_higher"
    assert change_between(a, _metric("k", 168, 158, 178), same_setup=False)[2] == "within_noise"
    # Same session and view: the shared accuracy floor cancels, so only sigma_random is used.
    knee_a = _metric("front_knee_br_deg", 160, 135, 185).model_copy(update={"sigma_total": 12.9, "sigma_floor": 7.87, "sigma_random": 2.0})
    knee_b = _metric("front_knee_br_deg", 170, 145, 195).model_copy(update={"sigma_total": 12.9, "sigma_floor": 7.87, "sigma_random": 2.0})
    assert change_between(knee_a, knee_b, same_setup=True)[2] == "clearly_higher"
    assert change_between(knee_a, knee_b, same_setup=False)[2] == "within_noise"


def test_action_type_is_reported_only_when_the_interval_clears_the_threshold():
    base = {
        "hip_shoulder_sep_bfc_deg": _metric("hip_shoulder_sep_bfc_deg", 5, -5, 15),
        "shoulder_alignment_bfc_deg": _metric("shoulder_alignment_bfc_deg", 190, 180, 200),
    }
    straddle = {**base, "shoulder_counter_rotation_deg": _metric("shoulder_counter_rotation_deg", 30, 20, 40)}
    cls, why = classify_action_type(straddle)
    assert cls == BowlerActionClass.UNKNOWN and "Too uncertain" in why
    mixed = {**base, "shoulder_counter_rotation_deg": _metric("shoulder_counter_rotation_deg", 40, 32, 48)}
    assert classify_action_type(mixed)[0] == BowlerActionClass.MIXED
    side = {**base, "shoulder_counter_rotation_deg": _metric("shoulder_counter_rotation_deg", 12, 5, 20)}
    assert classify_action_type(side)[0] == BowlerActionClass.SIDE_ON
    edge = {**side, "shoulder_alignment_bfc_deg": _metric("shoulder_alignment_bfc_deg", 210, 200, 220)}
    assert classify_action_type(edge)[0] == BowlerActionClass.UNKNOWN


def _seq_peaks(times, sigmas, peak_ok=True):
    from bowling_biomech.schemas import SequenceSegmentPeak

    keys = {"pelvis": "seq_pelvis_peak_dps", "thorax": "seq_thorax_peak_dps", "bowling_arm": "seq_arm_peak_dps"}
    peak = _metric("seq_pelvis_peak_dps", 800, 700, 900, unit="deg/s")
    segs = [
        SequenceSegmentPeak(segment=s, label_plain=s, peak_dps=peak, peak_time_rel_ffc_ms=t, timing_sigma_ms=sd)
        for s, t, sd in zip(keys, times, sigmas)
    ]
    v5m = {k: (peak if peak_ok else peak.model_copy(update={"suppressed": True, "value": None})) for k in keys.values()}
    return v5m, segs


def test_kinematic_sequence_needs_non_overlapping_peak_intervals():
    assert sequence_from_peaks(*_seq_peaks((0, 28, 58), (15, 6, 6)))[:2] == ("order_not_resolvable", "Order not resolvable")
    assert sequence_from_peaks(*_seq_peaks((0, 28, 58), (5, 5, 5)))[0] == "proximal_to_distal"
    assert sequence_from_peaks(*_seq_peaks((28, 0, 58), (5, 5, 5)))[0] == "out_of_order"
    # A peak not located inside its window (no timing sigma) leaves the order open; a withheld peak is unmeasurable.
    assert sequence_from_peaks(*_seq_peaks((0, 28, 58), (None, 5, 5)))[0] == "order_not_resolvable"
    assert sequence_from_peaks(*_seq_peaks((0, 28, 58), (5, 5, 5), peak_ok=False))[0] == "unmeasurable"


# ------------------------------------------------------------------ fact sheet fixtures


def _audit(fps: float) -> VideoAudit:
    return VideoAudit(video_path="synthetic.mp4", width=1280, height=720, fps=fps, num_frames=int(1.15 * fps), duration_s=1.15,
                      median_laplacian_var=240.0, blur_grade="crisp", fps_grade="high_speed_240", est_arm_deg_per_frame=2300.0 / fps,
                      est_ball_m_per_frame=38.89 / fps, timebase_status="verified_native")


@pytest.fixture(scope="module")
def synthetic_fs():
    p = SyntheticDeliveryParams(fps=240.0)
    K, R, t, _ = make_virtual_camera(azimuth_deg=60.0, elevation_deg=5.0)
    cal = calibrate_from_mcc_landmarks(project_mcc_landmarks(K, R, t, LM_KEYS), 1280, 720, K=K)
    j, _ = generate_synthetic_delivery(p)
    ev = detect_delivery_events(j, fps=240.0, bowling_arm=p.bowler_arm)
    kin = extract_fast_bowling_kinematics(j, ev, fps=240.0, bowling_arm=p.bowler_arm)
    aud = _audit(240.0)
    m = quantify_and_gate_metrics(kin, aud, cal, events=ev)
    v5 = extract_and_quantify_v5_biomechanics(kin, aud, cal, ev)
    return build_fact_sheet("bwl_test", BowlingArm.RIGHT, kin.action_class, "synthetic", aud, cal, ev, m, v5_bundle=v5)


def test_every_metric_has_a_verdict_and_story_statuses_come_from_verdicts(synthetic_fs):
    fs = synthetic_fs
    for key, m in fs.all_metric_estimates().items():
        assert m.verdict is not None, key
        assert m.phase is not None, key
        assert m.plain_label, key
    for cp in fs.coaching_story.checkpoints:
        m = fs.all_metric_estimates()[cp.metric_key]
        assert cp.status == m.verdict.status
    for row in fs.coaching_story.detail_rows:
        assert row.status == fs.all_metric_estimates()[row.metric_key].verdict.status
    banned = ("within normal fast-bowling range", "Stacked Balance", "Controlled Front Arm")
    blob = fs.coaching_story.model_dump_json()
    assert not any(b in blob for b in banned)
    for d in fs.corrective_drills:
        assert fs.all_metric_estimates()[d.target_limiter_metric].verdict.status in ("watch", "focus")


# ------------------------------------------------------------------ spell analytics


def _row(fs, did: str, session: str, side: float, height: float, knee: float, view: CameraViewClass | None = None) -> Dict[str, Any]:
    v5 = dict(fs.v5_metrics)
    v5["release_lateral_from_stump_m"] = _metric("release_lateral_from_stump_m", side, side - 0.04, side + 0.04, unit="m")
    m = dict(fs.metrics)
    m["release_height_m"] = _metric("release_height_m", height, height - 0.04, height + 0.04, unit="m")
    m["front_knee_br_deg"] = _metric("front_knee_br_deg", knee, knee - 4, knee + 4)
    cal = fs.calibration if view is None else fs.calibration.model_copy(update={"view_class": view})
    fs2 = fs.model_copy(update={"v5_metrics": v5, "metrics": m, "calibration": cal})
    return {"id": did, "session_id": session, "label": did, "fact_sheet_json": fs2.model_dump_json()}


def test_spell_analytics_is_scoped_to_one_session_and_one_view(synthetic_fs):
    fs = synthetic_fs
    rows = [_row(fs, f"b{i}", "ses_a", 0.1 + 0.01 * i, 2.0, 165) for i in range(4)]
    rows.append(_row(fs, "other_session", "ses_b", 0.5, 2.1, 150))
    rows.append(_row(fs, "rear_ball", "ses_a", 0.3, 2.0, 150, view=CameraViewClass.REAR_BEHIND_BOWLER))
    with pytest.raises(ValueError):
        session_summary(rows, "")
    out = compute_spell_analytics(rows, bowler_id="bwl_test", session_id="ses_a")
    assert out["completed_count"] == 4
    ex = {e["delivery_id"] for e in out["excluded"]}
    assert {"other_session", "rear_ball"} <= ex
    assert any("different camera view" in n for n in out["notes"])
    cloud = out["release_cloud"]
    assert len(cloud["points"]) == 4 and cloud["session_ellipse95"] is not None
    # 95% 2D ellipse factor, not 1.96
    assert cloud["points"][0]["ellipse95"]["semi_major_m"] == pytest.approx(ELLIPSE_95_2D * 0.04 / 1.96, abs=2e-3)
    assert "cv" not in repr(out).lower().replace("curves", "")


def test_spell_spread_below_noise_is_one_sided(synthetic_fs):
    rows = [_row(synthetic_fs, f"b{i}", "ses_a", 0.1, 2.0, 165) for i in range(5)]
    spread = session_summary(rows, "ses_a")["release_cloud"]["spread_cm"]
    assert spread["one_sided"] is True and spread["ci_low"] == 0.0 and "at most" in spread["note"]
    assert spread["ci_high"] > 0.0 and spread["value"] == spread["ci_high"]  # never "at most 0 cm" (spec 9.4)


def test_random_effects_slope_controls_false_positives_without_drift():
    rng = np.random.default_rng(14)
    n_sims, n_balls = 1500, 8
    x = np.arange(1, n_balls + 1, dtype=float)
    s = np.full(n_balls, 2.0)
    false_pos = 0
    for _ in range(n_sims):
        y = 160.0 + rng.normal(0, 4.0, n_balls) + rng.normal(0, 2.0, n_balls)  # tau = 2 x sigma_meas, no drift
        r = random_effects_slope(x, y, s)
        if r["p"] < 0.05:
            false_pos += 1
    assert false_pos / n_sims <= 0.075


def test_random_effects_slope_detects_a_real_drift():
    x = np.arange(1, 13, dtype=float)
    rng = np.random.default_rng(3)
    y = 160.0 - 2.0 * x + rng.normal(0, 1.0, 12)
    r = random_effects_slope(x, y, np.full(12, 1.0))
    assert r["ci_high"] < 0 and r["p"] < 0.01


def test_holm_adjustment():
    assert holm_adjust([0.01, 0.04, 0.03]) == pytest.approx([0.03, 0.06, 0.06])


# ------------------------------------------------------------------ copilot


def test_copilot_answers_each_clause_and_keeps_guardrails(synthetic_fs):
    fs = synthetic_fs
    assert len(split_clauses("Is my elbow legal and does my back hurt? How is my front knee")) == 3
    ans = ask_grounded_coach("Is my elbow legal and does my back hurt? How is my front knee", fs)
    assert ICC_REFUSAL_TEXT in ans.answer_markdown and MEDICAL_GUARDRAIL_TEXT in ans.answer_markdown
    assert ans.verification_passed, ans.blocked_violations
    tmpl = build_answer_template("How is my front knee at release?", fs)
    assert "{{metric:front_knee_br_deg}}" in tmpl and not digits_outside_placeholders(tmpl)
    filled = ask_grounded_coach("How is my front knee at release?", fs)
    assert "{{" not in filled.answer_markdown and filled.verification_passed
    for q in ("Summarise my ball", "What drills should I do?", "What about my kinematic sequence?", "Tell me about my action type"):
        r = ask_grounded_coach(q, fs)
        assert r.verification_passed, (q, r.blocked_violations)


def test_copilot_verifier_still_blocks_adversarial_text(synthetic_fs):
    fs = synthetic_fs
    for bad in (
        "Your action is legal under the ICC rule.",
        "Elbow extension measured at 12 degrees, so the action is fine.",
        "Overall efficiency score: 87/100.",
        "Your front knee at release was 999 degrees.",
    ):
        ok, viol = verify_coach_response(bad, fs)
        assert not ok and viol, bad


# ------------------------------------------------------------------ dictionary and drills

BAD_WORDS = re.compile(r"\b(?:illegal|chucking|invalid|diagnosis|injury risk score)\b", re.I)


def test_dictionary_covers_every_emitted_key(synthetic_fs):
    keys = set(DICTIONARY_KEYS)
    emitted = set(synthetic_fs.all_metric_estimates()) | set(METRIC_SPECS) | {"icc_elbow_legality_verdict", "ball_release_speed_kph"}
    emitted |= {"pelvis_alignment_bfc_isb_deg", "thorax_alignment_bfc_isb_deg", "shoulder_counter_rotation_isb_deg", "anterior_pelvic_tilt_ffc_deg",
                "lumbopelvic_angle_ffc_deg", "lumbopelvic_angle_br_deg", "front_foot_angle_ffc_deg"}
    emitted |= {"arm_angle_release_deg", "release_hand_height_m", "release_hand_height_pct_height", "release_side_m", "release_extension_m",
                "front_knee_change_ffc_br_deg", "runup_speed_mps", "bfc_to_ffc_ms", "ffc_to_br_ms"}
    emitted |= {"ball_speed_kmh", "ball_avg_speed_kmh", "ball_length_from_stumps_m", "ball_line_from_middle_m"}
    assert emitted - keys == set()
    required = {"key", "label", "plain_label", "unit", "phase", "definition", "convention", "views", "min_fps", "interval_method",
                "accuracy_floor", "suppression_rules", "reference", "citations", "phone_note"}
    for e in metric_dictionary():
        assert required <= set(e), e["key"]
        for f in ("label", "plain_label", "definition", "convention", "phone_note"):
            assert "\u2014" not in e[f] and "\u2013" not in e[f], (e["key"], f)
            assert not BAD_WORDS.search(e[f]), (e["key"], f)
        if e["reference"] is not None:
            assert e["reference"]["definition_match"] in ("exact", "close", "different") and e["reference"]["source"]


def test_drill_library_contract_and_limiter_selection():
    drills = list_drills()
    assert 20 <= len(drills) <= 30
    for d in drills:
        assert 1 <= d["level"] <= 4 and d["steps"] and d["cues"] and d["exit_criterion"] and d["evidence"] and d["schematic"]
        assert set(d["focus_metric_keys"]) <= set(DICTIONARY_KEYS)
        assert d["general"] == (len(d["focus_metric_keys"]) == 0)
    assert general_drills() and all(d["general"] for d in general_drills())
    picked = drills_for_limiters([("front_knee_br_deg", "below")])
    assert picked and picked[0]["for_metric_key"] == "front_knee_br_deg" and not picked[0]["general"]
    assert drills_for_limiters([("front_knee_br_deg", "above")]) == []
    assert get_drill(picked[0]["id"])["id"] == picked[0]["id"] and get_drill("nope") is None


def test_unusable_reason_is_shown_verbatim(synthetic_fs):
    from bowling_biomech.stage5_evaluator import build_coaching_story

    msg = "We lost the bowler at 1.4 s. Tap the bowler to help us track them."
    ev = synthetic_fs.events.model_copy(update={"is_complete_delivery": False})
    fs = synthetic_fs.model_copy(update={"usable": False, "unusable_reason": msg, "events": ev})
    story = build_coaching_story(fs)
    assert story.capture.grade == "unusable" and story.capture.summary == msg
    assert story.top_takeaway.plain_explanation == msg and story.headline == msg
    ans = ask_grounded_coach("How is my front knee?", fs)
    assert ans.answer_markdown == msg and ans.verification_passed, ans.blocked_violations


# ------------------------------------------------------------------ wave-1 review fixes (P1-6, P1-7, P2-15 to P2-18, P2-23 to P2-27)


def test_watch_label_and_front_knee_strong_is_honestly_unreachable():
    from bowling_biomech.stage5_evaluator import VerdictContext, _status_label_for, rule_for

    assert _status_label_for("watch", None) == "Watch"  # spec 7 status table (P2-16)
    rule = rule_for("front_knee_br_deg", VerdictContext(sex="male", age_years=25, fps=240.0))
    assert rule.direction == 1 and rule.physical_max == 180.0
    # The band's top (186.1 deg) is past a straight leg, so no interval can sit beyond it (P2-18).
    for lo, hi in ((165.0, 180.0), (176.0, 180.0)):
        v = verdict(_metric("front_knee_br_deg", (lo + hi) / 2, lo, hi), KNEE_REF, rule)
        assert v.status == "on_track" and "no Strong status" in v.reason
    assert verdict(_metric("front_knee_br_deg", 140, 132, 146), KNEE_REF, rule).status == "watch"
    assert verdict(_metric("front_knee_br_deg", 120, 110, 125), KNEE_REF, rule).status == "focus"


def test_sequence_needs_non_overlapping_peak_time_intervals_spec_11_5():
    # Gap 20 ms with sigmas 6 ms: clears 1.96 * sqrt(6^2 + 6^2) = 16.6 ms but the intervals (+-11.8 ms each)
    # still overlap, so the order is not resolvable. A 30 ms gap separates them.
    assert sequence_from_peaks(*_seq_peaks((0, 20, 60), (6, 6, 6)))[0] == "order_not_resolvable"
    assert sequence_from_peaks(*_seq_peaks((0, 30, 60), (6, 6, 6)))[0] == "proximal_to_distal"


def test_dictionary_min_fps_is_enforced_and_matches_the_stage4_gate():
    from bowling_biomech.constants import HIGH_VELOCITY_MIN_FPS
    from bowling_biomech.metrics_dictionary import entry
    from bowling_biomech.stage5_evaluator import withhold_below_min_fps

    for e in metric_dictionary():
        if e["key"] in ("peak_arm_angular_vel_dps", "delayed_arm_ffc_deg") or e["key"].startswith("seq_"):
            assert e["min_fps"] == HIGH_VELOCITY_MIN_FPS, e["key"]
    arm = _metric("peak_arm_angular_vel_dps", 2000, 1800, 2200, unit="deg/s")
    knee = _metric("front_knee_br_deg", 165, 150, 180)
    out = withhold_below_min_fps({"peak_arm_angular_vel_dps": arm, "front_knee_br_deg": knee}, 60.0)
    assert out["peak_arm_angular_vel_dps"].suppressed and "Needs 100 fps" in out["peak_arm_angular_vel_dps"].suppression_reason
    assert not out["front_knee_br_deg"].suppressed
    for fps in (23.976, 25.0, 29.97):  # standard video keeps its numbers
        assert not withhold_below_min_fps({"front_knee_br_deg": knee}, fps)["front_knee_br_deg"].suppressed
    assert withhold_below_min_fps({"front_knee_br_deg": knee}, 15.0)["front_knee_br_deg"].suppressed
    assert entry("front_knee_br_deg")["min_fps"] < 23.976


def test_workload_today_ahead_of_utc_keeps_logs_and_pain():
    from datetime import datetime, timezone

    from bowling_biomech.workload_acwr import check_local_date

    utc_today = datetime.now(timezone.utc).date()
    ahead = {"log_date": (utc_today + timedelta(days=1)).isoformat(), "deliveries_count": 30, "session_type": "net",
             "max_spell_balls": None, "rpe": None, "pain_when_bowling": True}
    res = compute_bowler_workload_analytics({"age_band": "u15"}, [ahead])
    assert res["as_of"] == ahead["log_date"] and res["counts"]["balls_7d"] == 30
    assert res["pain_reported"] is True and res["nudges_suppressed"] is True
    assert res["acwr_summary"]["zone"] != "no_data"
    # The client says today is the UTC date: the later-dated pain report still counts (never dropped).
    assert compute_bowler_workload_analytics({"age_band": "u15"}, [ahead], ref_date=utc_today)["pain_reported"] is True
    # Client local date: one day either side of UTC is accepted, more is refused.
    assert check_local_date(utc_today + timedelta(days=1)) == utc_today + timedelta(days=1)
    with pytest.raises(ValueError):
        check_local_date(utc_today + timedelta(days=3))


def test_workload_light_week_ignores_days_before_the_first_log():
    # u15: light week means at most 12 overs. First log 29 days ago, then heavy weeks only.
    logs = [_log(29, 30)] + [_log(d, 30) for d in range(27, -1, -2)]
    res = compute_bowler_workload_analytics({"age_band": "u15"}, logs, ref_date=TODAY)
    assert res["counts"]["days_of_history"] == 30
    assert _rule(res, "ecb_light_week")["status"] == "due"  # the mostly padded week before the first log is not a light week


def test_workload_second_breach_in_14_days_is_reported():
    # u13 weekly maximum 26 overs. First breach 11 days ago, rest taken, then a second breach yesterday.
    logs = [_log(d, 60) for d in (13, 12, 11)] + [_log(d, 60) for d in (3, 2, 1)]
    r = _rule(compute_bowler_workload_analytics({"age_band": "u13"}, logs, ref_date=TODAY), "ecb_breach")
    assert r["status"] == "due" and (TODAY - timedelta(days=1)).isoformat() in r["current_text"]


def test_spell_drift_has_one_row_per_quantity(synthetic_fs):
    rows = [_row(synthetic_fs, f"b{i}", "ses_a", 0.1 + 0.01 * i, 2.0 + 0.01 * i, 165) for i in range(5)]
    drift = session_summary(rows, "ses_a")["drift"]
    labels = [d["label"] for d in drift]
    assert len(labels) == len(set(labels)), labels
    keys = {d["metric_key"] for d in drift}
    assert not {"release_height_m", "release_hand_height_m"} <= keys
    assert not {"ffc_to_br_ms", "tempo_braking_to_br_ms"} <= keys


def test_external_model_templates_reject_number_words_injury_and_legality_paraphrases():
    from bowling_biomech.stage6_coach_copilot import external_template_violations

    for bad in (
        "Your front knee bent about twenty degrees, which puts you at high risk of a stress fracture.",
        "Nothing in your bowling arm would worry an umpire.",
        "Your knee is fine: {{metric:front_knee_br_deg}}, roughly half a turn.",
        "This could damage your lower back over time.",
        "Your action is within the laws of the game.",
    ):
        assert external_template_violations(bad), bad
    ok = "Front knee: {{metric:front_knee_br_deg}}. {{status:front_knee_br_deg}}\n\n" + ICC_REFUSAL_TEXT + "\n\n" + MEDICAL_GUARDRAIL_TEXT
    assert external_template_violations(ok) == []


def test_external_model_paraphrase_falls_back_to_the_deterministic_answer(synthetic_fs, monkeypatch):
    import httpx

    class _Resp:
        status_code = 200

        def json(self):
            return {"candidates": [{"content": {"parts": [{"text": "Your front knee bent about twenty degrees, so you are at risk of a stress fracture."}]}}]}

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(httpx, "post", lambda *a, **k: _Resp())
    ans = ask_grounded_coach("How is my front knee at release?", synthetic_fs, use_external_llm=True)
    assert ans.generator_mode == "deterministic_fallback_after_verifier_block"
    assert "fracture" not in ans.answer_markdown and ans.blocked_violations


def test_deterministic_copilot_prose_has_no_digits_and_a_safe_fallback(synthetic_fs, monkeypatch):
    import bowling_biomech.stage6_coach_copilot as cp

    for q in ("Tell me about my action type", "What about my kinematic sequence?", "How is my front knee at release?"):
        assert not digits_outside_placeholders(build_answer_template(q, synthetic_fs)), q
    monkeypatch.setattr(cp, "verify_coach_response", lambda text, fs: (False, ["blocked for the test"]))
    ans = cp.ask_grounded_coach("How is my front knee at release?", synthetic_fs)
    assert ans.answer_markdown == cp.SAFE_FALLBACK_TEXT and ans.generator_mode == "deterministic_safe_fallback"
    assert ans.blocked_violations == ["blocked for the test"] and not re.search(r"\d", ans.answer_markdown)


def test_knee_and_throwing_questions_are_routed_by_body_part(synthetic_fs):
    knee = build_answer_template("Does my front knee straighten at release?", synthetic_fs)
    assert ICC_REFUSAL_TEXT not in knee and "{{metric:front_knee" in knee
    for q in ("Does my arm straighten at release?", "Is my action a throw?", "Is my elbow legal?"):
        assert ICC_REFUSAL_TEXT in build_answer_template(q, synthetic_fs), q
