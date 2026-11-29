"""Coach copilot: clause-by-clause answers grounded in one fact sheet, with a numeric verifier.

How an answer is built (spec 9 rule 8, 11.5):
- The question is split into clauses and each clause is answered on its own.
- A pain or injury clause gets the medical guardrail sentence. An elbow or legality clause gets
  the permanent ICC refusal. These are never mixed into other answers.
- Answers are written as templates: every number about a metric comes from a `{{metric:key}}`
  placeholder (value and 95% interval) or a `{{status:key}}` placeholder (the Stage 5 verdict
  sentence), filled server-side from the fact sheet. Template prose contains no digits.
- The optional external model must also write placeholders only. Its template is rejected, and we fall
  back to the deterministic answer, when it has a digit or a number word outside a placeholder, injury or
  diagnosis wording, or umpire, law, no-ball or legality wording (`external_template_violations`).
- `verify_coach_response` stays as a backstop on the filled text: it blocks ICC verdicts, retired
  0 to 100 composites, numbers about suppressed metrics and numbers not found in the fact sheet. A
  deterministic answer that fails it is replaced by `SAFE_FALLBACK_TEXT`.
The output may contain markdown, which the UI renders.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import os
import re
from typing import Dict, List, Optional, Set, Tuple

from .schemas import BiomechanicalFactSheet, BowlerActionClass, ObservabilityGrade

_NUM_RE = re.compile(r"(?<![A-Za-z0-9_])[-+]?\d+(?:\.\d+)?(?![A-Za-z0-9_])")

# Only tiny structural counting constants are permitted bare & unitless;
# metric-range numbers (6, 7, 8, 90, 95, 100, 120, 180, etc.) require explicit contextual matching.
_ALLOWED_BARE_CONSTANTS = {0.0, 1.0, 2.0, 3.0, 4.0}

# Contextual technical constants stripped ONLY when accompanied by their exact technical unit/phrase
_CONTEXTUAL_CONSTANTS_RE = [
    re.compile(r"\((?:19|20)\d{2}(?:/\d{2,4})?\)"),                                   # citation years (2013), (2024/25)
    re.compile(r"\b[A-Z][A-Za-z'\-]+(?: (?:&|and) [A-Z][A-Za-z'\-]+)?(?: et al\.?)?,? (?:19|20)\d{2}[a-z]?(?:/(?:19|20)\d{2})?\b"),  # author-year citations (Alway 2021)
    re.compile(r"(?m)^\s*\d+\.\s+"),                                                  # markdown numbered list indices
    re.compile(r"\b(?:25|30|50|60|90|100|120|240|250|1000)(?:\s*(?:[-–—/]|to)\s*(?:25|30|50|60|90|100|120|240|250|1000))?\s*(?:fps|hz)\b", re.I),    # camera/mocap sampling rates
    re.compile(r"\b(?:7|28)[\s-]*(?:day|days|d)\b", re.I),                            # rolling workload calendar windows
    re.compile(r"\b95\s*%\s*(?:ci|confidence|interval|repeatability)\b", re.I),       # 95% confidence interval
    re.compile(r"±\s*1\s*sd\b|\+/-\s*1\s*sd\b", re.I),                                # ±1 SD cohort shading
    re.compile(r"\b(?:0|45|90|180)\s*(?:deg(?:ree)?s?|°)\s*(?:side[\s-]*on|rear|front|open|camera|view|baseline)\b", re.I),
    re.compile(r"\b(?:side[\s-]*on|rear|front|open)\s*\(\s*~?(?:0|45|90|180)\s*(?:deg(?:ree)?s?|°)\s*\)", re.I),
    re.compile(r"\b\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?\s*m\s+(?:perpendicular|behind|back|away)\b", re.I),
    re.compile(r"\b(?:180|210|240|270)\s*(?:deg(?:ree)?s?|°)?\s*(?:side[\s-]*on|front[\s-]*on|mixed|straight)\b", re.I),
    re.compile(r"\b(?:side[\s-]*on|front[\s-]*on|mixed)\s*\(?\s*(?:180|210|240|270)\s*(?:deg(?:ree)?s?|°)?\s*\)?", re.I),
    re.compile(r"\bmcc\s+laws?\s+[678](?:\s*/\s*[678])*\b", re.I),                    # MCC Laws 6/7/8
    re.compile(r"\b9\s*:\s*16\b"),                                                    # 9:16 vertical aspect ratio
    re.compile(r"\b3[\s-]*dof\b|\b6[\s-]*dof\b|\b3d\b|\b2d\b", re.I),                 # DOF / 2D / 3D
    re.compile(r"\b0\s*[-–—]\s*100\b"),                                               # referencing retired "0-100" scale
    re.compile(r"\b\d+\s+of\s+22\s+checks\b", re.I),                                  # CoachingStory capture count summary
    re.compile(r"\b5\s+body\s+checkpoints\b", re.I),                                  # CoachingStory 5 checkpoints summary
]

# Sentences resurrecting retired 0-100 composite scores are permanently blocked
_COMPOSITE_SCORE_PATTERNS = [
    re.compile(r"\b\d+(?:\.\d+)?\s*/\s*100\b", re.I),
    re.compile(r"\b\d+(?:\.\d+)?\s+out\s+of\s+100\b", re.I),
    re.compile(r"\b(?:overall|composite|efficiency|kinetic|durability|biomechanical)\s+(?:[a-z]+\s+){0,2}score\s*[:=]?\s*\d", re.I),
]

# Explicit refusal / suppression vocabulary
_REFUSAL_WORDS_RE = re.compile(r"\b(?:permanently\s+)?refus(?:ed|es)\b", re.I)
_SUPPRESSION_WORDS_RE = re.compile(
    r"\b(?:suppressed|withheld|refused|refuses|unmeasurable|cannot be measured|not measured|not visible|gated|unavailable|missing|unreliable|omitted)\b",
    re.I,
)

# ICC elbow legality verdict detectors (evaluated on markdown-stripped sentences)
_ICC_SUBJECT_RE = re.compile(r"\b(?:elbow|arm|action|delivery|bowling|icc|chuck\w*|throw\w*)\b", re.I)
_ICC_VERDICT_RE = re.compile(
    r"\b(?:legal|illegal|lawful|unlawful|clean\s+action|chuck(?:ing|ed|s)?|throw(?:ing|n)?)\b"
    r"|\b(?:passes|fails|violates|exceeds|within|under|below|above)\s+(?:the\s+)?(?:icc\s+)?15[\s-]*(?:°|deg(?:ree)?s?)\b"
    r"|\b15[\s-]*(?:°|deg(?:ree)?s?)\s*(?:rule|limit|threshold|cap|elbow)\b",
    re.I,
)
_ICC_AFFIRMATIVE_VERDICT_RE = re.compile(
    r"\b(?:is|was|are|were|appears|looks|deemed|classified(?:\s+as)?|judged(?:\s+as)?|ruled)\s+(?:[a-z]+\s+){0,2}(?:legal|illegal|lawful|unlawful|clean)\b"
    r"|\belbow\s+(?:extension|flexion|straighten\w*|bend\w*)\s+(?:is|was|measured\s+at|at|of|by|reached|only)?\s*(?:[a-z]+\s+){0,2}\d",
    re.I,
)

# Canonical synonym stems per metric key (used to catch paraphrased suppressed-metric leaks)
_METRIC_SYNONYM_MAP: Dict[str, Tuple[str, ...]] = {
    "front_knee_ffc_deg": ("front knee at ffc", "front knee at front foot", "knee at ffc"),
    "front_knee_br_deg": ("front knee at br", "front knee at release", "front knee at ball release", "knee angle at release", "knee at br"),
    "front_knee_change_deg": ("front knee change", "knee flexion change", "knee collapse", "knee extension"),
    "runup_speed_mps": ("run-up speed", "runup speed", "approach speed", "run-up velocity", "runup velocity"),
    "stride_length_pct_stature": ("stride length", "delivery stride length"),
    "trunk_flexion_ffc_deg": ("trunk flexion at ffc", "forward flexion at ffc"),
    "trunk_flexion_br_deg": ("trunk flexion at br", "trunk flexion at release", "forward flexion at release"),
    "trunk_flexion_delta_deg": ("trunk flexion delta", "trunk flexion change", "trunk forward flexion"),
    "thorax_lat_flex_ffc_deg": ("lateral flexion at ffc", "side flexion at ffc", "contralateral tilt at ffc"),
    "thorax_lat_flex_br_deg": ("lateral flexion at br", "lateral flexion at release", "side flexion at release", "contralateral tilt at release"),
    "pelvis_alignment_bfc_deg": ("pelvis alignment", "pelvic alignment"),
    "shoulder_alignment_bfc_deg": ("shoulder alignment",),
    "shoulder_counter_rotation_deg": ("shoulder counter-rotation", "shoulder counter rotation", "counter-rotation", "counter rotation", "scr"),
    "hip_shoulder_sep_bfc_deg": ("hip-shoulder separation at bfc", "hip shoulder separation at bfc"),
    "max_hip_shoulder_sep_deg": ("max hip-shoulder separation", "peak hip-shoulder separation", "hip-shoulder separation"),
    "delayed_arm_ffc_deg": ("delayed arm", "bowling arm delay"),
    "rear_hip_bfc_deg": ("rear hip", "back hip"),
    "pelvic_drop_ffc_deg": ("pelvic drop", "hip drop"),
    "non_bowling_arm_elev_ffc_deg": ("non-bowling arm", "front arm elevation"),
    "peak_arm_angular_vel_dps": ("arm angular velocity", "peak angular velocity", "bowling arm speed"),
    "release_height_m": ("release height",),
    "follow_through_drift_deg": ("follow-through drift", "follow through drift"),
    "ball_release_speed_kph": ("ball release speed", "ball speed", "release speed", "bowling speed", "pace"),
    # Studio v5 extended biomechanical metric stems
    "seq_pelvis_peak_dps": ("pelvis rotational velocity", "hip rotational speed"),
    "seq_thorax_peak_dps": ("thorax rotational velocity", "chest rotational speed"),
    "seq_arm_peak_dps": ("upper-arm circumduction velocity",),
    "seq_wrist_whip_peak_dps": ("wrist whip velocity", "hand whip speed"),
    "seq_pelvis_to_thorax_lag_ms": ("pelvis-to-thorax lag", "hip-to-chest timing gap"),
    "seq_thorax_to_arm_lag_ms": ("thorax-to-arm lag", "chest-to-arm timing gap"),
    "seq_arm_to_wrist_lag_ms": ("arm-to-wrist lag",),
    "seq_whip_gain_arm_over_thorax": ("whip gain", "arm-over-thorax gain"),
    "seq_pelvis_braking_decel_pct": ("pelvis pre-release deceleration",),
    "com_ffc_speed_mps": ("com horizontal speed at ffc", "center-of-mass speed at front-foot"),
    "com_br_speed_mps": ("com horizontal speed at release",),
    "com_braking_delta_vx_mps": ("com braking loss", "com horizontal braking", "horizontal braking speed converted"),
    "com_braking_efficiency_pct": ("braking conversion", "com braking efficiency"),
    "com_vertical_sink_pct_stature": ("com vertical sink", "center-of-mass vertical sink"),
    "front_leg_plant_angle_ffc_deg": ("front-leg plant angle", "sagittal plant angle"),
    "head_coronal_angle_br_deg": ("head-pelvis coronal tilt", "sideways head-spine tilt"),
    "head_fall_away_ffc_to_br_deg": ("head fall-away sweep",),
    "head_lateral_offset_from_ankle_br_pct_stature": ("head lateral offset past front foot",),
    "head_lateral_offset_from_ankle_br_cm": ("head offset past front foot (cm)",),
    "head_vertical_drop_ffc_to_br_pct_stature": ("head vertical drop",),
    "lead_arm_gather_peak_elev_deg": ("lead-arm gather peak", "front-arm peak height"),
    "lead_arm_early_drop_pre_ffc_deg": ("lead-arm premature drop", "front-arm drop before foot plant"),
    "lead_arm_pulldown_peak_vel_dps": ("lead-arm pull-down speed", "front-arm pull-down speed"),
    "lead_elbow_ribcage_flare_br_pct_stature": ("lead-elbow lateral flare", "front-elbow flare"),
    "foot_plant_corridor_offset_cm": ("foot-plant corridor", "foot lateral corridor"),
    "stride_alignment_angle_deg": ("stride alignment angle",),
    "front_heel_crease_margin_cm": ("popping-crease margin", "front-heel crease margin"),
    "release_height_pct_stature": ("release height (% stature)",),
    "release_lateral_from_ankle_m": ("release slot width",),
    "release_lateral_from_stump_m": ("release lateral offset from middle stump",),
    "release_extension_past_crease_m": ("release extension past popping crease",),
    "tempo_stride_duration_ms": ("tempo stride duration",),
    "tempo_braking_to_br_ms": ("braking-to-release duration",),
    "tempo_uah_to_br_whip_ms": ("final arm-whip duration", "uah-to-br whip"),
    "tempo_gather_to_whip_ratio": ("gather-to-whip ratio", "gather-to-snap tempo", "tempo ratio"),
    # Studio v6 metric stems
    "arm_angle_release_deg": ("arm angle", "arm slot"),
    "release_hand_height_m": ("hand height at release", "release height"),
    "release_hand_height_pct_height": ("hand height at release (% of height)",),
    "release_side_m": ("release point across the pitch", "release side"),
    "release_extension_m": ("release extension", "release point ahead of the front heel"),
    "front_knee_change_ffc_br_deg": ("front knee change", "knee straightened", "knee bent"),
    "bfc_to_ffc_ms": ("back-foot to front-foot time", "stride time"),
    "ffc_to_br_ms": ("front-foot to release time",),
    "ball_speed_kmh": ("ball speed", "release speed", "pace"),
    "ball_avg_speed_kmh": ("average ball speed",),
    "ball_length_from_stumps_m": ("ball length", "bounce length"),
    "ball_line_from_middle_m": ("ball line", "bounce line"),
}

# Broader family stems activated ONLY when ALL sibling metrics in that family are suppressed
_METRIC_FAMILY_STEMS: Dict[Tuple[str, ...], Tuple[str, ...]] = {
    ("front_knee_ffc_deg", "front_knee_br_deg", "front_knee_change_deg"): ("front knee", "knee angle"),
    ("trunk_flexion_ffc_deg", "trunk_flexion_br_deg", "trunk_flexion_delta_deg"): ("trunk flexion",),
    ("thorax_lat_flex_ffc_deg", "thorax_lat_flex_br_deg"): ("lateral flexion", "side flexion", "lateral bend", "contralateral tilt"),
}


@dataclass
class CoachCopilotResponse:
    """Verified coaching answer with explicit numeric-verifier audit trail."""

    answer_markdown: str
    cited_metric_keys: List[str]
    verification_passed: bool
    blocked_violations: List[str] = field(default_factory=list)
    generator_mode: str = "deterministic_grounded"
    answer_template: str = ""


def _strip_markdown(text: str) -> str:
    """Remove bold/italic/code markdown markers so adverbs/phrases cannot evade regex checks."""
    s = re.sub(r"[`*_~]+", "", text)
    return s


def _build_allowed_numbers(fact_sheet: BiomechanicalFactSheet) -> Set[float]:
    allowed: Set[float] = set(_ALLOWED_BARE_CONSTANTS)
    a = fact_sheet.audit
    c = fact_sheet.calibration
    ev = fact_sheet.events
    # Exclude raw pixel dimensions (width, height) and arbitrary frame counts/indices from bare numeric whitelist
    # so e.g. `120` frames or `180` px never silently whitelists `"120 km/h"` or `"180 deg"`.
    for v in (
        a.fps, a.container_fps, a.duration_s, a.median_laplacian_var,
        a.held_frame_ratio * 100.0, a.longest_held_run_frames,
        c.azimuth_deg, c.elevation_deg, c.heading_sigma_deg, c.gravity_sigma_deg,
        ev.delivery_stride_duration_ms, ev.ffc_to_br_duration_ms,
        ev.bfc.timing_uncertainty_ms, ev.ffc.timing_uncertainty_ms, ev.br.timing_uncertainty_ms,
    ):
        if v is not None:
            allowed.add(float(v))
            allowed.add(abs(float(v)))

    for m in fact_sheet.all_metric_estimates().values():
        if (not m.suppressed) and m.value is not None:
            for v in (m.value, m.ci_low, m.ci_high, m.sigma_total):
                if v is not None:
                    fv = float(v)
                    allowed.add(fv)
                    allowed.add(abs(fv))
                    # Allow canonical CoachingStory display rounding for non-suppressed metrics only
                    if m.unit in ("deg", "kph", "km/h", "% stature", "%", "cm", "ms"):
                        allowed.add(float(round(fv)))
                        allowed.add(abs(float(round(fv))))
                    elif m.unit == "deg/s":
                        allowed.add(float(round(fv, -1)))
                        allowed.add(abs(float(round(fv, -1))))
                    elif m.unit == "m/s":
                        allowed.add(float(round(fv, 1)))
                    elif m.unit in ("m", "ratio"):
                        allowed.add(float(round(fv, 2)))
                        allowed.add(abs(float(round(fv, 2))))

    for comp in fact_sheet.cohort_comparisons:
        for v in (comp.value, comp.ci_low, comp.ci_high, comp.cohort_mean, comp.cohort_sd, comp.z_score):
            fv = float(v)
            allowed.add(fv)
            allowed.add(abs(fv))
            if comp.unit in ("deg", "kph", "km/h", "% stature"):
                allowed.add(float(round(fv)))
                allowed.add(abs(float(round(fv))))

    if fact_sheet.workload_guidance is not None:
        wg = fact_sheet.workload_guidance
        for v in (wg.max_balls_per_spell, wg.max_balls_per_day, wg.max_balls_per_week, wg.current_bowls_per_week):
            if v is not None:
                allowed.add(float(v))

    # Allow exact benchmark numbers appearing verbatim inside REFUSED guardrail explanations (e.g., 22.71 deg OpenCap RMSE)
    for m in fact_sheet.metrics.values():
        if m.observability == ObservabilityGrade.REFUSED and m.suppression_reason:
            for tok in _NUM_RE.findall(m.suppression_reason):
                val = float(tok)
                if val not in (6.0, 7.0, 8.0, 15.0, 90.0, 95.0, 100.0, 120.0, 180.0):
                    allowed.add(val)
                    allowed.add(abs(val))

    # Reference bands and verdict sentences are server-produced (Stage 5), so their numbers are grounded.
    for m in fact_sheet.all_metric_estimates().values():
        v = m.verdict
        if v is None:
            continue
        if v.reference is not None:
            for rv in (v.reference.lo, v.reference.hi, v.reference.mean, v.reference.sd, v.reference.n):
                if rv is not None:
                    allowed.update({float(rv), abs(float(rv)), float(round(float(rv))), abs(float(round(float(rv))))})
        for tok in _NUM_RE.findall(v.reason):
            allowed.add(abs(float(tok)))

    return allowed


def _suppressed_stems_for_fact_sheet(fact_sheet: BiomechanicalFactSheet) -> List[Tuple[str, List[str]]]:
    """Return `(metric_key, [match_stems...])` for every suppressed or REFUSED metric (canonical + v5)."""
    all_m = fact_sheet.all_metric_estimates()
    sup_keys = {
        m.key
        for m in all_m.values()
        if m.suppressed or m.observability == ObservabilityGrade.REFUSED
    }
    # Always treat optical ball speed as suppressed if absent or suppressed
    if "ball_release_speed_kph" not in all_m:
        sup_keys.add("ball_release_speed_kph")

    out: List[Tuple[str, List[str]]] = []
    for key in sorted(sup_keys):
        stems: List[str] = []
        m = all_m.get(key)
        if m is not None:
            stems.append(m.label.lower())
        short_key = re.sub(r"_(?:deg|mps|kph|dps|pct_stature|pct|cm|ms|m)$", "", key).replace("_", " ")
        if len(short_key) >= 6:
            stems.append(short_key)
        stems.extend(_METRIC_SYNONYM_MAP.get(key, ()))
        out.append((key, list(dict.fromkeys(stems))))

    for fam_keys, fam_stems in _METRIC_FAMILY_STEMS.items():
        present = [k for k in fam_keys if k in all_m]
        if present and all(k in sup_keys for k in present):
            out.append((present[0], list(fam_stems)))

    return out


def verify_coach_response(
    text: str,
    fact_sheet: BiomechanicalFactSheet,
    tolerance: float = 0.25,
) -> Tuple[bool, List[str]]:
    """Deterministically verify that a response contains ZERO hallucinated numbers, ICC verdicts,
    resurrected 0-100 composite scores, or suppressed-metric leaks."""
    violations: List[str] = []
    plain = _strip_markdown(text)

    # 1. Check permanent ICC 15-degree elbow legality refusal & retired 0-100 composite scores
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", plain) if s.strip()]
    icc_refusal_sentences: List[str] = []
    for sent in sentences:
        # 1a. Block resurrected composite /100 scores
        for cpat in _COMPOSITE_SCORE_PATTERNS:
            cm = cpat.search(sent)
            if cm:
                violations.append(f"Blocked retired composite score claim: '{cm.group(0)}' (0-100 composites are permanently retired).")

        # 1b. Block ICC legality verdicts or elbow-extension measurements
        if _ICC_AFFIRMATIVE_VERDICT_RE.search(sent):
            violations.append(f"Blocked ICC legality/elbow verdict: '{sent[:120]}' (permanently REFUSED on monocular/casual video).")
            continue
        if _ICC_SUBJECT_RE.search(sent) and _ICC_VERDICT_RE.search(sent):
            if _REFUSAL_WORDS_RE.search(sent) or re.search(
                r"\bno\s+elbow\s+extension\s+measurement\b|\bcannot\s+(?:issue|judge|determine|assess|measure)\b|\bnever\s+(?:judged|assessed)\b",
                sent,
                re.I,
            ):
                icc_refusal_sentences.append(sent)
            else:
                violations.append(f"Blocked ICC legality claim without explicit refusal: '{sent[:120]}'")

    # 2. Check suppressed metrics clause-by-clause (prevents compound-sentence exemption poisoning!)
    sup_stems = _suppressed_stems_for_fact_sheet(fact_sheet)
    for sent in sentences:
        clauses = [c.strip() for c in re.split(r"[,;:]|\b(?:but|although|though|while|whereas|however|yet|and)\b", sent, flags=re.I) if c.strip()]
        for clause in clauses:
            c_low = clause.lower()
            if _SUPPRESSION_WORDS_RE.search(c_low):
                continue
            if not _NUM_RE.search(clause):
                continue
            for key, stems in sup_stems:
                if any(st in c_low for st in stems):
                    violations.append(f"Leaked numeric claim for suppressed metric `{key}` in clause: '{clause[:120]}'")
                    break

    # 3. Verify every remaining numeric token appears in the non-suppressed whitelist
    allowed = _build_allowed_numbers(fact_sheet)
    cleaned = plain
    # Allow exact clip resolution string `WxH` matching audit dimensions
    cleaned = re.sub(rf"\b{fact_sheet.audit.width}\s*x\s*{fact_sheet.audit.height}\b", "RES", cleaned, flags=re.I)
    # Allow explicit `frame <idx>` references matching known event frames
    ev = fact_sheet.events
    valid_frames = {ev.bfc.frame_idx, ev.ffc.frame_idx, ev.br.frame_idx, ev.bfc.source_frame_idx, ev.ffc.source_frame_idx, ev.br.source_frame_idx}
    for fi in valid_frames:
        cleaned = re.sub(rf"\bframe\s+{int(fi)}\b", "FRAME", cleaned, flags=re.I)
    # Allow `15` ONLY inside verified ICC refusal sentences (never in affirmative verdict sentences)
    for ref_s in icc_refusal_sentences:
        ref_clean = re.sub(r"\b15\s*(?:°|[\s-]*deg(?:ree)?s?\b)", "ICC_LIMIT", ref_s, flags=re.I)
        cleaned = cleaned.replace(ref_s, ref_clean)
    # Strip exact verbatim FactSheet diagnostic prose (suppression reasons, workload note, capture upgrades)
    # ONLY in Step 3 (after Step 1 ICC/composite & Step 2 suppressed-clause checks already passed!)
    verbatim_prose: List[str] = []
    for m in fact_sheet.all_metric_estimates().values():
        if m.suppression_reason:
            verbatim_prose.append(_strip_markdown(m.suppression_reason))
    if fact_sheet.workload_guidance is not None:
        if fact_sheet.workload_guidance.age_band:
            verbatim_prose.append(_strip_markdown(fact_sheet.workload_guidance.age_band))
        if fact_sheet.workload_guidance.status_note:
            verbatim_prose.append(_strip_markdown(fact_sheet.workload_guidance.status_note))
    if fact_sheet.unusable_reason:
        verbatim_prose.append(_strip_markdown(fact_sheet.unusable_reason))
    for u in fact_sheet.capture_upgrades:
        if u.title:
            verbatim_prose.append(_strip_markdown(u.title))
        if u.actionable_recommendation:
            verbatim_prose.append(_strip_markdown(u.actionable_recommendation))
    for dr in fact_sheet.corrective_drills:
        for field_txt in (dr.title, dr.cue_focus, dr.literature_basis, dr.caution_note, *dr.setup_steps):
            if field_txt:
                verbatim_prose.append(_strip_markdown(field_txt))
    for m in fact_sheet.all_metric_estimates().values():
        if m.verdict is not None and m.verdict.reason:
            verbatim_prose.append(_strip_markdown(m.verdict.reason))
    for vp in sorted(set(verbatim_prose), key=len, reverse=True):
        if vp:
            cleaned = cleaned.replace(vp, " ")
    # Strip strictly matched technical contextual constants (fps/Hz, citation years, 95% CI, MCC Laws, etc.)
    for pat in _CONTEXTUAL_CONSTANTS_RE:
        cleaned = pat.sub(" ", cleaned)

    for tok in _NUM_RE.findall(cleaned):
        val = float(tok)
        if not any(abs(val - a) <= tolerance or abs(abs(val) - a) <= tolerance for a in allowed):
            violations.append(f"Unverified numeric value `{tok}` not grounded in non-suppressed FactSheet metrics.")

    return (len(violations) == 0), violations


ICC_REFUSAL_TEXT = (
    "**Elbow legality (ICC 15° rule): REFUSED, permanently.** This app permanently refuses to judge elbow "
    "straightening against the ICC 15° limit. Accredited testing needs 3D laboratory motion capture at 250 Hz or "
    "more, which phone or multi-camera video cannot provide."
)
MEDICAL_GUARDRAIL_TEXT = (
    "**I can't assess pain or injury.** If you have pain when bowling, especially in the low back, stop fast bowling "
    "and see a sports physiotherapist or doctor. Movement measurements from video cannot tell whether you are hurt."
)

_PLACEHOLDER_RE = re.compile(r"\{\{(metric|status):([a-z0-9_]+)\}\}")
_CLAUSE_SPLIT_RE = re.compile(
    r"[?.!;\n]+|,\s*(?:and|but|also|plus)\s+|\s+(?:and also|but also|and then|also)\s+"
    r"|\s+(?:and|but)\s+(?=(?:does|do|did|is|are|was|were|what|how|why|can|could|should|would|will|my|i|it)\b)",
    re.I,
)
_LEGALITY_RE = re.compile(
    r"\b(?:icc|chuck\w*|legal\w*|illegal\w*|lawful|unlawful|elbow\w*|bent arm|no[- ]?ball\w*|umpire\w*)\b", re.I
)
# "Straighten", "throw", "bend" and "flex" are legality questions only next to arm, elbow, action or ICC wording;
# "Does my front knee straighten at release?" is a knee question.
_ARM_MOTION_RE = re.compile(r"\b(?:straighten\w*|throw(?:s|ing|n)?|bend\w*|bent|flex\w*)\b", re.I)
_ARM_CONTEXT_RE = re.compile(r"\b(?:arms?|elbows?|action|icc)\b", re.I)


def _is_legality_clause(clause: str) -> bool:
    return bool(_LEGALITY_RE.search(clause) or (_ARM_MOTION_RE.search(clause) and _ARM_CONTEXT_RE.search(clause)))


# External-model templates (P1-6): spelled-out numbers, injury or diagnosis wording, and legality paraphrases.
_NUMBER_WORD_RE = re.compile(
    r"\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|"
    r"seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|"
    r"thousands|million|half|halves|quarter|quarters|dozen|dozens|double|triple|twice)\b",
    re.I,
)
_INJURY_WORD_RE = re.compile(
    r"\b(?:fractur\w*|spondyl\w*|stress (?:injury|injuries|reaction|fracture)|injur\w*|at risk|risk\w*|diagnos\w*|"
    r"damag\w*|tear|tears|torn|tearing|pain\w*|hurt\w*|strain\w*|medical\w*|lesion\w*|disc|discs|physio\w*|doctor\w*|"
    r"wear and tear|overuse)\b",
    re.I,
)
_LEGALITY_WORD_RE = re.compile(
    r"\b(?:umpire\w*|no[- ]?ball\w*|laws?|rules?|legal\w*|illegal\w*|lawful|unlawful|chuck\w*|throw(?:s|ing|n)?|"
    r"clean action|bent arm|suspect action|reported action|icc|tolerance)\b",
    re.I,
)


def external_template_violations(template: str) -> List[str]:
    """Reasons to reject an external model's template before any placeholder is filled (empty list: accept).

    The two guardrail texts are removed first, so the exact refusal and medical sentences may be used.
    """
    body = _PLACEHOLDER_RE.sub(" ", template.replace(ICC_REFUSAL_TEXT, " ").replace(MEDICAL_GUARDRAIL_TEXT, " "))
    out: List[str] = []
    if re.search(r"\d", body):
        out.append("External model wrote a number outside a {{metric:key}} placeholder.")
    for rx, why in (
        (_NUMBER_WORD_RE, "a number written in words"),
        (_INJURY_WORD_RE, "injury or diagnosis wording"),
        (_LEGALITY_WORD_RE, "umpire, law or legality wording"),
    ):
        m = rx.search(_strip_markdown(body))
        if m:
            out.append(f"External model used {why} ('{m.group(0)}').")
    return out


SAFE_FALLBACK_TEXT = (
    "I can't answer that safely from this ball without risking a wrong number. Each measurement, with its range "
    "and how it compares with the reference, is in the Metrics tab."
)
_PAIN_RE = re.compile(
    r"\b(?:pain\w*|hurt\w*|injur\w*|sore\w*|ache\w*|aching|fractur\w*|niggle\w*|diagnos\w*|physio\w*|doctor|"
    r"lower back|low back|my back|back is|spine|spinal|side strain|safe(?:ly)?|risk\w*)\b",
    re.I,
)
_WORKLOAD_RE = re.compile(r"\b(?:workload|how many (?:balls|overs)|overs a week|per week|balls a week|rest days?|spell length|acwr|load)\b", re.I)
_DRILL_RE = re.compile(r"\b(?:drills?|exercises?|practi[cs]e|train(?:ing)?|fix|improve|work on|get better)\b", re.I)
_CAPTURE_RE = re.compile(r"\b(?:camera|film\w*|record\w*|fps|frame rate|slow[- ]?mo\w*|angle|suppress\w*|withheld|missing|blur\w*|tripod)\b", re.I)
_ACTION_RE = re.compile(r"\b(?:action type|mixed action|side-on action|front-on action|semi-open|my action)\b", re.I)
_SEQUENCE_RE = re.compile(r"\b(?:sequence|kinetic chain|order)\b", re.I)


def split_clauses(question: str) -> List[str]:
    """Split a question into clauses so each part is answered separately."""
    parts = [p.strip(" ,") for p in _CLAUSE_SPLIT_RE.split(question or "") if p and p.strip(" ,")]
    return parts or [(question or "").strip()]


def _metric_keys_in(clause: str, fact_sheet: BiomechanicalFactSheet) -> List[str]:
    c = clause.lower()
    all_m = fact_sheet.all_metric_estimates()
    found: List[str] = []
    for key, m in all_m.items():
        if key == "icc_elbow_legality_verdict":
            continue
        stems = [s for s in (_METRIC_SYNONYM_MAP.get(key, ()) + ((m.plain_label.lower(),) if m.plain_label else ())) if s]
        if any(s in c for s in stems) and key not in found:
            found.append(key)
    if not found:
        for word, key in (("knee", "front_knee_br_deg"), ("run-up", "runup_speed_mps"), ("runup", "runup_speed_mps"),
                          ("stride", "stride_length_pct_stature"), ("side bend", "thorax_lat_flex_br_deg"), ("trunk", "trunk_flexion_br_deg"),
                          ("shoulder", "shoulder_counter_rotation_deg"), ("speed", "runup_speed_mps")):
            if word in c and key in all_m:
                found.append(key)
                break
    return found


def fill_placeholders(template: str, fact_sheet: BiomechanicalFactSheet) -> Tuple[str, List[str]]:
    """Replace `{{metric:key}}` with value and interval and `{{status:key}}` with the Stage 5 verdict sentence."""
    from .stage5_evaluator import format_metric_display, metric_status

    all_m = fact_sheet.all_metric_estimates()
    cited: List[str] = []

    def _sub(mo: "re.Match[str]") -> str:
        kind, key = mo.group(1), mo.group(2)
        m = all_m.get(key)
        if m is None:
            return "not measured on this clip"
        if kind == "metric":
            vt, rt = format_metric_display(m)
            if vt is None:
                return f"not measured on this clip ({m.suppression_reason or 'withheld'})"
            if key not in cited:
                cited.append(key)
            return f"**{vt}** (likely {rt})"
        return metric_status(m, fact_sheet).reason

    return _PLACEHOLDER_RE.sub(_sub, template), cited


def digits_outside_placeholders(template: str) -> bool:
    return bool(re.search(r"\d", _PLACEHOLDER_RE.sub("", template)))


def _label_for(key: str, fact_sheet: BiomechanicalFactSheet) -> str:
    m = fact_sheet.all_metric_estimates().get(key)
    if m is None:
        return key
    return m.plain_label or m.label


def _answer_clause(clause: str, fact_sheet: BiomechanicalFactSheet) -> str:
    """Template answer for one clause (numbers only via placeholders or verbatim fact-sheet prose)."""
    from .stage3_v5_metrics import SEQUENCE_LAG_REASON
    from .stage5_evaluator import sequence_from_peaks

    guard: List[str] = []
    if _is_legality_clause(clause):
        guard.append(ICC_REFUSAL_TEXT)
    if _PAIN_RE.search(clause):
        guard.append(MEDICAL_GUARDRAIL_TEXT)
    if guard:
        return "\n\n".join(guard)
    if not fact_sheet.usable and fact_sheet.unusable_reason:
        return fact_sheet.unusable_reason
    if not fact_sheet.events.is_complete_delivery:
        return (
            "This clip has no complete delivery (no clear overhead release), so every body measurement was withheld. "
            "Record one unedited clip from the run-up through the follow-through."
        )
    if _WORKLOAD_RE.search(clause):
        wg = fact_sheet.workload_guidance
        if wg is None:
            return "No age or weekly ball count is set for this bowler, so no workload guidance applies here. Use the Workload page to log balls."
        return f"**Workload ({wg.age_band}):** {wg.status_note}"
    explicit_drill = re.search(r"\b(?:drills?|exercises?|practi[cs]e)\b", clause, re.I) is not None
    if _CAPTURE_RE.search(clause) and not explicit_drill and not _metric_keys_in(clause, fact_sheet):
        return _capture_answer(fact_sheet)
    if _DRILL_RE.search(clause):
        if fact_sheet.corrective_drills:
            lines = ["Drills for the measured checks that sit outside their reference range:"]
            for dr in fact_sheet.corrective_drills:
                lines.append(f"- **{dr.title}** ({_label_for(dr.target_limiter_metric, fact_sheet)}): {dr.cue_focus}")
                lines.append(f"  - {{{{status:{dr.target_limiter_metric}}}}}")
                lines.append(f"  - Evidence: {dr.literature_basis}")
            return "\n".join(lines)
        tail = ""
        if fact_sheet.inconclusive_observations:
            tail = " Some checks are too uncertain to call: " + "; ".join(c.title for c in fact_sheet.inconclusive_observations) + "."
        return (
            "No measured check sits outside its reference range on this ball, so no technique drill is suggested. "
            "General warm-ups are in the Train section." + tail
        )
    if _ACTION_RE.search(clause):
        return (
            f"Action type: **{_action_reading(fact_sheet)}** Action type is a description only: published schemes disagree "
            "on the cut-offs, and a prospective study found no link between counter-rotation and back injury (Alway and "
            "colleagues). Counter-rotation: {{metric:shoulder_counter_rotation_deg}}. Shoulder alignment at back-foot "
            "landing: {{metric:shoulder_alignment_bfc_deg}}. Hip-shoulder separation at back-foot landing: "
            "{{metric:hip_shoulder_sep_bfc_deg}}."
        )
    if _SEQUENCE_RE.search(clause):
        segs = fact_sheet.kinematic_sequence.segments if fact_sheet.kinematic_sequence is not None else None
        _, label, _ = sequence_from_peaks(fact_sheet.v5_metrics, segs)
        return f"**{label}.** The gaps between the peaks are not given in milliseconds: {SEQUENCE_LAG_REASON.lower()}."
    keys = _metric_keys_in(clause, fact_sheet)
    if keys:
        return "\n".join(f"- **{_label_for(k, fact_sheet)}:** {{{{metric:{k}}}}}. {{{{status:{k}}}}}" for k in keys[:4])
    if _CAPTURE_RE.search(clause):
        return _capture_answer(fact_sheet)
    return _summary_template(fact_sheet)


_ACTION_READING = {
    BowlerActionClass.SIDE_ON: "side-on.",
    BowlerActionClass.SEMI_OPEN: "semi-open.",
    BowlerActionClass.FRONT_ON: "front-on.",
    BowlerActionClass.MIXED: "mixed. Counter-rotation or hip-shoulder separation sits wholly at or past the mixed-action cut-off.",
}


def _action_reading(fact_sheet: BiomechanicalFactSheet) -> str:
    """Digit-free action type reading (the Stage 5 explanation carries the cut-off numbers, so it is not reused)."""
    from .stage5_evaluator import classify_action_type

    cls, why = classify_action_type(fact_sheet.metrics)
    if cls in _ACTION_READING:
        return _ACTION_READING[cls]
    if why.startswith("Too uncertain"):
        return "too uncertain to call. A measured range crosses one of the scheme's cut-offs."
    return "not reported. A measurement it needs was not taken on this clip."


def _capture_answer(fact_sheet: BiomechanicalFactSheet) -> str:
    cal = fact_sheet.calibration
    lines = [
        f"**Capture audit:** camera view {cal.view_class.value.replace('_', ' ')}; pitch calibrated: {'yes' if cal.is_metric_calibrated else 'no'}; "
        f"camera panned: {'yes' if cal.is_panning_camera else 'no'}; slow motion: {'yes' if fact_sheet.audit.fps >= 100.0 else 'no'}."
    ]
    for u in fact_sheet.capture_upgrades:
        lines.append(f"- **{u.title}:** {u.actionable_recommendation}")
    return "\n".join(lines)


def _summary_template(fact_sheet: BiomechanicalFactSheet) -> str:
    lines = [f"**Summary for {fact_sheet.bowler_id}** ({fact_sheet.bowling_arm.value}-arm):"]
    for k, m in fact_sheet.all_metric_estimates().items():
        if m.suppressed or m.value is None or k == "icc_elbow_legality_verdict":
            continue
        lines.append(f"- **{m.plain_label or m.label}:** {{{{metric:{k}}}}}")
    if fact_sheet.limiters:
        lines.append("\n**Outside the reference range:** " + "; ".join(c.title for c in fact_sheet.limiters) + ".")
    if fact_sheet.strengths:
        lines.append("**Beyond the typical range on the faster side:** " + "; ".join(c.title for c in fact_sheet.strengths) + ".")
    if fact_sheet.inconclusive_observations:
        lines.append("**Too uncertain to call:** " + "; ".join(c.title for c in fact_sheet.inconclusive_observations) + ".")
    lines.append("\nElbow legality (ICC rule) is permanently refused on video.")
    return "\n".join(lines)


def build_answer_template(question: str, fact_sheet: BiomechanicalFactSheet) -> str:
    """Answer each clause separately: one clause gives a plain answer, several give one labelled answer each."""
    clauses = split_clauses(question)
    if len(clauses) == 1:
        return _answer_clause(clauses[0], fact_sheet)
    blocks: List[str] = []
    seen: Set[str] = set()
    for c in clauses:
        ans = _answer_clause(c, fact_sheet)
        if ans in seen:
            continue
        seen.add(ans)
        blocks.append(f"**About {_topic(c, fact_sheet)}:**\n\n{ans}")
    return "\n\n".join(blocks)


def _topic(clause: str, fact_sheet: BiomechanicalFactSheet) -> str:
    """Short topic heading for a clause (the user's own words are never echoed back into the answer)."""
    if _is_legality_clause(clause):
        return "elbow legality"
    if _PAIN_RE.search(clause):
        return "pain or injury"
    if _WORKLOAD_RE.search(clause):
        return "workload"
    if _DRILL_RE.search(clause):
        return "drills"
    if _ACTION_RE.search(clause):
        return "action type"
    if _SEQUENCE_RE.search(clause):
        return "the order of hips, chest and arm"
    keys = _metric_keys_in(clause, fact_sheet)
    if keys:
        return ", ".join(_label_for(k, fact_sheet).lower() for k in keys[:2])
    if _CAPTURE_RE.search(clause):
        return "filming"
    return "your ball overall"


def _llm_prompt(question: str, fact_sheet: BiomechanicalFactSheet) -> str:
    all_m = fact_sheet.all_metric_estimates()
    labels = {k: _label_for(k, fact_sheet) for k, m in all_m.items() if not m.suppressed and m.value is not None and k != "icc_elbow_legality_verdict"}
    sup = [k for k, m in all_m.items() if m.suppressed]
    return (
        "You are a fast-bowling coaching assistant. Answer each part of the question separately, in plain words; "
        "markdown is allowed. NEVER write a digit. To mention a measurement write {{metric:KEY}} (value and range) "
        "or {{status:KEY}} (how it compares with the reference); the server fills them in. Only use these keys: "
        f"{labels}. These are not measured; say so if asked: {sup}. If any part is about pain or injury, answer that "
        f"part with exactly: {MEDICAL_GUARDRAIL_TEXT} If any part is about the elbow, legality or the ICC rule, answer "
        f"that part with exactly: {ICC_REFUSAL_TEXT} Never give a score out of a hundred.\n\nQUESTION: {question}\n"
    )


def ask_grounded_coach(
    question: str,
    fact_sheet: BiomechanicalFactSheet,
    use_external_llm: bool = False,
) -> CoachCopilotResponse:
    """Answer clause by clause from placeholders, fill them server-side, then run the verifier backstop."""
    det_template = build_answer_template(question, fact_sheet)
    det_text, det_cited = fill_placeholders(det_template, fact_sheet)
    det_mode = "deterministic_grounded"
    ext_viols: List[str] = []

    api_key = os.environ.get("GEMINI_API_KEY", "").strip() if use_external_llm else ""
    if api_key:
        import httpx

        try:
            resp = httpx.post(
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
                headers={"x-goog-api-key": api_key},
                json={"contents": [{"parts": [{"text": _llm_prompt(question, fact_sheet)}]}]},
                timeout=12.0,
            )
            cand_t = resp.json()["candidates"][0]["content"]["parts"][0]["text"] if resp.status_code == 200 else None
        except (httpx.HTTPError, KeyError, IndexError, ValueError):
            cand_t = None
        if cand_t is not None:
            ext_viols = external_template_violations(cand_t)
            if not ext_viols:
                cand, cand_cited = fill_placeholders(cand_t, fact_sheet)
                ok, ext_viols = verify_coach_response(cand, fact_sheet)
                if ok:
                    return CoachCopilotResponse(
                        answer_markdown=cand, cited_metric_keys=cand_cited, verification_passed=True,
                        blocked_violations=[], generator_mode="gemini_verified", answer_template=cand_t,
                    )
            det_mode = "deterministic_fallback_after_verifier_block"

    ok_det, viols_det = verify_coach_response(det_text, fact_sheet)
    if not ok_det:
        return CoachCopilotResponse(
            answer_markdown=SAFE_FALLBACK_TEXT, cited_metric_keys=[], verification_passed=True,
            blocked_violations=ext_viols + viols_det, generator_mode="deterministic_safe_fallback",
            answer_template=SAFE_FALLBACK_TEXT,
        )
    return CoachCopilotResponse(
        answer_markdown=det_text,
        cited_metric_keys=det_cited,
        verification_passed=True,
        blocked_violations=ext_viols,
        generator_mode=det_mode,
        answer_template=det_template,
    )
