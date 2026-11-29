"""Stage 5: verdicts, reference comparisons, drills, coaching story and compare story (spec 11.5).

Every status in the product comes from one function, `verdict(metric, reference, rule)`:
- `not_visible` when the metric is suppressed or missing;
- `no_reference` when no verified, definition-matched reference band applies to this bowler
  (juniors, cross-sex, different definitions, outcome measures);
- `uncertain` when the 95% interval straddles a band edge (or, for sign checks, zero);
- otherwise the band status: `on_track` inside the cohort band (mean plus or minus one SD),
  `watch` outside it, and, only where the cited cohort showed a direction with ball speed,
  `strong` beyond the band on the faster side and `focus` more than two SD on the slower side.

Nothing here is a medical assessment; elbow legality is permanently refused upstream (Stage 4).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np

from .drills_library import drills_for_limiters
from .metrics_dictionary import (
    OUTCOME_KEYS,
    VERDICT_MIN_FPS,
    entry,
    joints_for,
    moment_event_for,
    phase_for,
    plain_label,
    reference_band,
    speed_direction,
)
from .schemas import (
    ActionStyleSummary,
    BiomechanicalFactSheet,
    BodyCheckpoint,
    BodyZone,
    BowlerActionClass,
    BowlingArm,
    CannotSeeItem,
    CaptureGrade,
    CaptureQuality,
    CaptureViewKind,
    CheckpointId,
    CheckpointReference,
    CheckpointStatus,
    CheckpointStatusLabel,
    CoachingStory,
    CohortComparison,
    CompareCheckpointRow,
    CompareExtendedRow,
    CompareSideCell,
    CompareStory,
    CorrectiveDrill,
    DeliveryCardSummary,
    DeliveryEvents,
    DrillCard,
    HeadlineStat,
    IntervalType,
    KeyMoment,
    MetricEstimate,
    MetricVerdict,
    MomentId,
    ObservabilityGrade,
    PillarScore,
    PitchCalibration,
    PrioritizedCue,
    QuadrantPlacement,
    ReferenceBand,
    SequenceSegmentPeak,
    StoryMetricRow,
    StoryNotice,
    StoryNotices,
    StoryTakeaway,
    SupportingMetricItem,
    UnlockReason,
    V5InsightCard,
    VideoAudit,
    ViewClarity,
    WorkloadContext,
    WorkloadGuidance,
)
from .stage3_v5_metrics import SEQUENCE_PEAK_KEYS, V5DeepBiomechBundle, peak_order_verdict
from .spell_analytics import per_ball_sigma
from .stage4_uncertainty import PHYSICAL_CI_BOUNDS, change_interval
from .workload_acwr import workload_guidance
from .robustness_gates import (
    apply_robustness_gates,
    build_capture_check,
    limiter_block_reason,
    robustness_notices,
)

# ---------------------------------------------------------------------------------------------
# The verdict function
# ---------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class VerdictRule:
    """How a metric is judged against its reference band.

    direction: +1 when higher values went with faster balls in the cited cohort, -1 when lower
        values did, 0 when no direction is sourced (then only on_track or watch are possible).
    min_fps / fps: band verdicts need at least `min_fps` (timing metrics need 120 fps).
    outcome: outcome measures (ball speed, line, length) get no status.
    sign_test: judge only whether the interval excludes zero (order or direction checks with no
        published band), giving `uncertain` or `no_reference` with a descriptive reason.
    no_reference_reason: explanation used when `reference` is None.
    positive_text / negative_text: descriptive words for sign tests.
    physical_min / physical_max: the metric's physical range. When the band's faster-side edge sits at or
        past it, no measurement can sit beyond the band, so `strong` is not offered and the reason says so.
    """

    direction: int = 0
    min_fps: Optional[float] = None
    fps: Optional[float] = None
    outcome: bool = False
    sign_test: bool = False
    no_reference_reason: str = "No verified reference band matches this measurement."
    positive_text: str = "positive"
    negative_text: str = "negative"
    physical_min: Optional[float] = None
    physical_max: Optional[float] = None


def _fmt(v: float, unit: str) -> str:
    if unit in ("deg", "deg/s", "ms", "cm", "%", "% stature"):
        return f"{v:.0f}"
    if unit in ("m/s", "km/h", "kph"):
        return f"{v:.1f}"
    return f"{v:.2f}"


def _unit_word(unit: str) -> str:
    return {"deg": "deg", "% stature": "% of height", "deg/s": "deg/s"}.get(unit, unit)


def verdict(metric: Optional[MetricEstimate], reference: Optional[ReferenceBand], rule: VerdictRule) -> MetricVerdict:
    """The only place a status is decided (spec 11.5)."""
    if metric is None or metric.suppressed or metric.value is None or metric.ci_low is None or metric.ci_high is None:
        reason = (metric.suppression_reason if metric is not None and metric.suppression_reason else "Not measured on this clip.")
        return MetricVerdict(status="not_visible", reason=reason, reference=None)

    lo, hi, u = float(metric.ci_low), float(metric.ci_high), metric.unit
    rng = f"{_fmt(lo, u)} to {_fmt(hi, u)} {_unit_word(u)}"

    if rule.sign_test:
        if lo <= 0.0 <= hi:
            return MetricVerdict(status="uncertain", reason=f"The range ({rng}) includes zero, so this cannot be called either way.", reference=None)
        word = rule.positive_text if lo > 0.0 else rule.negative_text
        return MetricVerdict(status="no_reference", reason=f"The whole range ({rng}) is {word}. No published reference values exist for this.", reference=None)

    if rule.outcome:
        return MetricVerdict(
            status="no_reference",
            reason="This is an outcome, not a technique check, so no status is given against elite cohorts.",
            reference=None,
        )
    if reference is None:
        return MetricVerdict(status="no_reference", reason=rule.no_reference_reason, reference=None)
    if reference.definition_match == "different":
        return MetricVerdict(
            status="no_reference",
            reason=f"The closest published values ({reference.cohort}) measure something different, so they are context only.",
            reference=reference,
        )
    if reference.lo is None or reference.hi is None:
        return MetricVerdict(status="no_reference", reason="The source gives no spread for this value, so there is no band to compare with.", reference=reference)
    if rule.min_fps is not None and rule.fps is not None and rule.fps < rule.min_fps:
        frame_ms = 1000.0 / max(rule.fps, 1.0)
        return MetricVerdict(
            status="uncertain",
            reason=f"Needs {rule.min_fps:.0f} fps or more for a verdict: at {rule.fps:.0f} fps one frame is {frame_ms:.0f} ms.",
            reference=reference,
        )

    b_lo, b_hi = float(reference.lo), float(reference.hi)
    band_txt = f"{_fmt(b_lo, u)} to {_fmt(b_hi, u)} {_unit_word(u)}"
    sd = float(reference.sd) if reference.sd is not None else (b_hi - b_lo) / 2.0
    mean = float(reference.mean) if reference.mean is not None else (b_lo + b_hi) / 2.0

    # Region edges (ascending) and the status of each region.
    no_strong_note = ""
    if rule.direction > 0:
        edges = [mean - 2.0 * sd, b_lo, b_hi]
        statuses = ["focus", "watch", "on_track", "strong"]
        if rule.physical_max is not None and b_hi >= rule.physical_max:
            edges, statuses = edges[:2], statuses[:3]
            no_strong_note = (
                f" The top of the typical range is at or past the physical limit ({_fmt(rule.physical_max, u)} {_unit_word(u)}), "
                "so no measurement can sit beyond it and this check has no Strong status."
            )
    elif rule.direction < 0:
        edges = [b_lo, b_hi, mean + 2.0 * sd]
        statuses = ["strong", "on_track", "watch", "focus"]
        if rule.physical_min is not None and b_lo <= rule.physical_min:
            edges, statuses = edges[1:], statuses[1:]
            no_strong_note = (
                f" The bottom of the typical range is at or past the physical limit ({_fmt(rule.physical_min, u)} {_unit_word(u)}), "
                "so no measurement can sit beyond it and this check has no Strong status."
            )
    else:
        edges = [b_lo, b_hi]
        statuses = ["watch", "on_track", "watch"]

    def _region(x: float) -> int:
        for i, e in enumerate(edges):
            if x < e:
                return i
        return len(edges)

    r_lo, r_hi = _region(lo), _region(hi)
    if r_lo != r_hi:
        straddled = [e for e in edges if lo < e <= hi]
        edge_txt = ", ".join(_fmt(e, u) for e in straddled)
        return MetricVerdict(
            status="uncertain",
            reason=f"Too uncertain to call: your range ({rng}) crosses {edge_txt} {_unit_word(u)}, an edge of the typical range ({band_txt}) of {reference.cohort}.",
            reference=reference,
        )
    status = statuses[r_lo]
    if status == "on_track":
        txt = f"Your range ({rng}) sits within the typical range ({band_txt}) of {reference.cohort}.{no_strong_note}"
    elif status == "strong":
        txt = f"Your range ({rng}) sits beyond the typical range ({band_txt}) on the side that went with faster balls in {reference.cohort}."
    elif status == "focus":
        txt = f"Your range ({rng}) sits more than two spreads from the average of {reference.cohort}, on the side that went with slower balls."
    else:
        side = "below" if hi < b_lo else "above"
        txt = f"Your range ({rng}) sits {side} the typical range ({band_txt}) of {reference.cohort}. This describes a difference, not a fault."
    return MetricVerdict(status=status, reason=txt, reference=reference)  # type: ignore[arg-type]


# Sign-test rules for metrics with a meaningful zero but no published band.
_SIGN_RULES: Dict[str, Tuple[str, str]] = {
    "front_knee_change_ffc_br_deg": ("straightened (knee extended from landing to release)", "bent (knee flexed from landing to release)"),
    "front_knee_change_deg": ("straightened from landing to release", "bent from landing to release"),
    "seq_pelvis_to_thorax_lag_ms": ("positive: hips peaked before the chest", "negative: chest peaked before the hips"),
    "seq_thorax_to_arm_lag_ms": ("positive: chest peaked before the arm", "negative: arm peaked before the chest"),
}


@dataclass(frozen=True)
class VerdictContext:
    sex: str = "male"
    age_years: Optional[int] = None
    fps: float = 30.0
    right_arm: bool = True

    @property
    def is_junior(self) -> bool:
        return self.age_years is not None and self.age_years < 18


def rule_for(key: str, ctx: VerdictContext) -> VerdictRule:
    if key in _SIGN_RULES:
        pos, neg = _SIGN_RULES[key]
        return VerdictRule(sign_test=True, positive_text=pos, negative_text=neg)
    if ctx.is_junior:
        why = "No junior reference with spreads by age band exists, and adult elite values do not apply to juniors."
    elif str(ctx.sex).lower().startswith("f"):
        why = "No verified female reference band matches this measurement."
    else:
        why = "No verified reference band matches this measurement."
    phys_lo, phys_hi = PHYSICAL_CI_BOUNDS.get(key, (None, None))
    return VerdictRule(
        direction=speed_direction(key, ctx.sex),
        min_fps=VERDICT_MIN_FPS.get(key),
        fps=ctx.fps,
        outcome=key in OUTCOME_KEYS,
        no_reference_reason=why,
        physical_min=phys_lo,
        physical_max=phys_hi,
    )


def evaluate_metric(m: MetricEstimate, ctx: VerdictContext) -> MetricVerdict:
    return verdict(m, reference_band(m.key, ctx.sex, ctx.age_years), rule_for(m.key, ctx))


def _moment_frame(key: str, events: DeliveryEvents) -> Optional[int]:
    if not events.is_complete_delivery:
        return None
    ev = moment_event_for(key)
    if ev == "bfc":
        return int(events.bfc.frame_idx)
    if ev == "ffc":
        return int(events.ffc.frame_idx)
    if ev == "br":
        return int(events.br.frame_idx)
    if ev == "uah" and events.uah is not None:
        return int(events.uah.frame_idx)
    return None


def apply_verdicts(metrics: Dict[str, MetricEstimate], ctx: VerdictContext, events: DeliveryEvents) -> Dict[str, MetricEstimate]:
    """Attach a verdict to every metric and fill phase, plain_label, moment_frame and joints where empty."""
    from .stage4_uncertainty import cap_grade_for_reference

    out: Dict[str, MetricEstimate] = {}
    for key, m in metrics.items():
        v = evaluate_metric(m, ctx)
        upd: Dict[str, object] = {"verdict": v}
        if m.phase is None:
            upd["phase"] = phase_for(key)
        if not m.plain_label:
            upd["plain_label"] = plain_label(key) or m.label
        if m.moment_frame is None:
            upd["moment_frame"] = _moment_frame(key, events)
        if not m.joints:
            upd["joints"] = joints_for(key, ctx.right_arm)
        new_m = m.model_copy(update=upd)
        if v.reference is not None and v.reference.definition_match != "different" and not new_m.suppressed:
            new_m = cap_grade_for_reference(new_m, v.reference).model_copy(update={"verdict": v})
        out[key] = new_m
    return out


def _context_for(fs: BiomechanicalFactSheet) -> VerdictContext:
    wk = fs.workload_context
    return VerdictContext(
        sex=wk.sex,
        age_years=wk.age_years,
        fps=float(fs.audit.fps),
        right_arm=fs.bowling_arm == BowlingArm.RIGHT,
    )


def metric_status(m: Optional[MetricEstimate], fs: BiomechanicalFactSheet) -> MetricVerdict:
    """Verdict of a metric already in a fact sheet (stored verdict, or computed for v5 payloads)."""
    if m is not None and m.verdict is not None:
        return m.verdict
    if m is None:
        return verdict(None, None, VerdictRule())
    return evaluate_metric(m, _context_for(fs))


# ---------------------------------------------------------------------------------------------
# Cohort comparisons, action type, kinematic sequence
# ---------------------------------------------------------------------------------------------


def _normal_cdf_pct(z: float) -> float:
    return round(50.0 * (1.0 + math.erf(z / math.sqrt(2.0))), 1)


def build_cohort_comparisons(metrics: Dict[str, MetricEstimate]) -> List[CohortComparison]:
    """Comparisons for metrics whose verdict carries a definition-matched reference. Percentiles use the interval."""
    comps: List[CohortComparison] = []
    for key, m in metrics.items():
        v = m.verdict
        if v is None or v.reference is None or m.suppressed or m.value is None or m.ci_low is None or m.ci_high is None:
            continue
        ref = v.reference
        if ref.definition_match == "different" or ref.mean is None or ref.sd is None or ref.sd <= 0:
            continue
        z = (m.value - ref.mean) / ref.sd
        comps.append(
            CohortComparison(
                metric_key=key,
                label=m.label,
                value=m.value,
                ci_low=m.ci_low,
                ci_high=m.ci_high,
                unit=m.unit,
                cohort_name=ref.cohort,
                cohort_mean=ref.mean,
                cohort_sd=ref.sd,
                z_score=round(z, 2),
                percentile_approx=_normal_cdf_pct(z),
                definition_match=ref.definition_match,
                definition_note=m.definition_note,
                source=ref.source,
                cohort_n=ref.n,
                percentile_ci_low=_normal_cdf_pct((m.ci_low - ref.mean) / ref.sd),
                percentile_ci_high=_normal_cdf_pct((m.ci_high - ref.mean) / ref.sd),
            )
        )
    return comps


ACTION_SCHEME_NOTE = (
    "Scheme used: Portus et al. (2004): side-on below 210 deg shoulder alignment at back-foot landing, semi-open "
    "210 to 240, front-on above 240, mixed when shoulder counter-rotation or hip-shoulder separation is 30 deg or more. "
    "Published schemes disagree (mixed-action cut-offs of 20, 30 and 40 deg are all in use). Action type is a "
    "description only: a prospective study found no link between counter-rotation and back injury (Alway 2021)."
)
_SCR_CUT = 30.0
_SEP_CUT = 30.0


def _measured(m: Optional[MetricEstimate]) -> bool:
    return m is not None and not m.suppressed and m.value is not None and m.ci_low is not None and m.ci_high is not None


def classify_action_type(metrics: Dict[str, MetricEstimate]) -> Tuple[BowlerActionClass, str]:
    """Interval-gated Portus (2004) action type. Returns (class, plain explanation)."""
    scr = metrics.get("shoulder_counter_rotation_deg")
    sep = metrics.get("hip_shoulder_sep_bfc_deg")
    sho = metrics.get("shoulder_alignment_bfc_deg")
    if not _measured(scr):
        return BowlerActionClass.UNKNOWN, "Shoulder counter-rotation was not measured on this clip, so action type is not reported."
    assert scr is not None
    if scr.ci_low >= _SCR_CUT:  # type: ignore[operator]
        return BowlerActionClass.MIXED, f"Shoulder counter-rotation range ({scr.ci_low:.0f} to {scr.ci_high:.0f} deg) sits wholly at or above {_SCR_CUT:.0f} deg."
    if _measured(sep) and min(abs(sep.ci_low), abs(sep.ci_high)) >= _SEP_CUT and not (sep.ci_low <= 0.0 <= sep.ci_high):  # type: ignore[union-attr,operator,arg-type]
        return BowlerActionClass.MIXED, f"Hip-shoulder separation range sits wholly at or beyond {_SEP_CUT:.0f} deg."
    if scr.ci_high >= _SCR_CUT:  # type: ignore[operator]
        return BowlerActionClass.UNKNOWN, f"Too uncertain to call: the counter-rotation range ({scr.ci_low:.0f} to {scr.ci_high:.0f} deg) crosses {_SCR_CUT:.0f} deg."
    if not _measured(sep):
        return BowlerActionClass.UNKNOWN, "Hip-shoulder separation was not measured, so a mixed action cannot be ruled out."
    assert sep is not None
    if max(abs(sep.ci_low), abs(sep.ci_high)) >= _SEP_CUT:  # type: ignore[arg-type]
        return BowlerActionClass.UNKNOWN, f"Too uncertain to call: the hip-shoulder separation range crosses {_SEP_CUT:.0f} deg."
    if not _measured(sho):
        return BowlerActionClass.UNKNOWN, "Shoulder alignment at back-foot landing was not measured."
    assert sho is not None
    lo, hi = float(sho.ci_low), float(sho.ci_high)  # type: ignore[arg-type]
    if hi < 210.0:
        return BowlerActionClass.SIDE_ON, f"Shoulder alignment range ({lo:.0f} to {hi:.0f} deg) sits wholly below 210 deg, and counter-rotation stays below {_SCR_CUT:.0f} deg."
    if lo >= 210.0 and hi <= 240.0:
        return BowlerActionClass.SEMI_OPEN, f"Shoulder alignment range ({lo:.0f} to {hi:.0f} deg) sits wholly within 210 to 240 deg, and counter-rotation stays below {_SCR_CUT:.0f} deg."
    if lo > 240.0:
        return BowlerActionClass.FRONT_ON, f"Shoulder alignment range ({lo:.0f} to {hi:.0f} deg) sits wholly above 240 deg, and counter-rotation stays below {_SCR_CUT:.0f} deg."
    return BowlerActionClass.UNKNOWN, f"Too uncertain to call: the shoulder alignment range ({lo:.0f} to {hi:.0f} deg) crosses a scheme boundary (210 or 240 deg)."


_SEQUENCE_LABEL_STATUS: Dict[str, Tuple[str, CheckpointStatus]] = {
    "unmeasurable": ("Sequence not measured on this clip", "not_visible"),
    "order_not_resolvable": ("Order not resolvable", "uncertain"),
    "proximal_to_distal": ("Hips, then chest, then arm", "no_reference"),
    "out_of_order": ("Measured order differs from hips, chest, arm", "no_reference"),
}


def sequence_from_peaks(
    v5m: Dict[str, MetricEstimate], segments: Optional[Sequence[SequenceSegmentPeak]],
) -> Tuple[str, str, CheckpointStatus]:
    """Kinematic-sequence verdict from the hips, chest and arm peak-time intervals.

    Returns (SequenceVerdict, plain label, status). The rule is `stage3_v5_metrics.peak_order_verdict`: the order
    is called only where the peak-time 95% intervals do not overlap (spec 11.5). The peak metrics are taken from
    `v5m`, so a peak withheld by a later gate (frame rate, robustness) makes the sequence unmeasurable. The
    millisecond gaps are never reported (`SEQUENCE_LAG_REASON`).
    """
    peaks = [
        s.model_copy(update={"peak_dps": v5m.get(SEQUENCE_PEAK_KEYS[s.segment], s.peak_dps)}) for s in (segments or [])
    ]
    sv = peak_order_verdict(peaks)
    label, status = _SEQUENCE_LABEL_STATUS[sv]
    return sv, label, status


# ---------------------------------------------------------------------------------------------
# Cues, drills, workload
# ---------------------------------------------------------------------------------------------


def build_workload_guidance(workload: WorkloadContext) -> Optional[WorkloadGuidance]:
    """Published ECB 2025 / CA 2026 caps for this age (no adult caps exist; no risk score)."""
    return workload_guidance(workload.age_years, workload.bowls_per_week, bool(workload.recent_growth_spurt))


def _all_with_verdicts(metrics: Dict[str, MetricEstimate], v5: Dict[str, MetricEstimate], v6: Dict[str, MetricEstimate]) -> Dict[str, MetricEstimate]:
    return {**v6, **v5, **metrics}


_STATUS_PRIORITY = {"focus": 0, "watch": 1}


def _limiters(all_m: Dict[str, MetricEstimate]) -> List[Tuple[str, str, MetricEstimate]]:
    """(key, side, metric) for watch/focus verdicts, focus first, then by distance from the band."""
    out: List[Tuple[float, int, str, str, MetricEstimate]] = []
    for k, m in all_m.items():
        v = m.verdict
        if v is None or v.status not in _STATUS_PRIORITY or v.reference is None or m.value is None:
            continue
        ref = v.reference
        mean = ref.mean if ref.mean is not None else ((ref.lo or 0.0) + (ref.hi or 0.0)) / 2.0
        sd = ref.sd if ref.sd else 1.0
        side = "below" if m.value < mean else "above"
        out.append((-abs(m.value - mean) / sd, _STATUS_PRIORITY[v.status], k, side, m))
    out.sort(key=lambda x: (x[1], x[0]))
    return [(k, side, m) for _, _, k, side, m in out]


def _cues_from_verdicts(all_m: Dict[str, MetricEstimate]) -> Tuple[List[PrioritizedCue], List[PrioritizedCue], List[PrioritizedCue]]:
    strengths: List[PrioritizedCue] = []
    limiters: List[PrioritizedCue] = []
    uncertain: List[PrioritizedCue] = []
    for k, side, m in _limiters(all_m):
        assert m.verdict is not None
        limiters.append(PrioritizedCue(
            category="limiter",
            title=f"{m.plain_label or m.label}: {side} the reference range",
            evidence_metrics=[k],
            biomechanical_mechanism=m.verdict.reason,
            actionable_recommendation="See the suggested drill, then re-film from the same view to check for a real change.",
        ))
    for k, m in all_m.items():
        v = m.verdict
        if v is None:
            continue
        if v.status == "strong":
            strengths.append(PrioritizedCue(
                category="strength", title=f"{m.plain_label or m.label}: beyond the typical range on the faster side",
                evidence_metrics=[k], biomechanical_mechanism=v.reason, actionable_recommendation="Keep doing what you are doing.",
            ))
        elif v.status == "uncertain" and v.reference is not None:
            uncertain.append(PrioritizedCue(
                category="inconclusive", title=f"{m.plain_label or m.label}: too uncertain to call",
                evidence_metrics=[k], biomechanical_mechanism=v.reason,
                actionable_recommendation="Film at 120 to 240 fps from a steady tripod in the view this metric needs to narrow the range.",
            ))
    return strengths[:3], limiters[:4], uncertain[:6]


def build_corrective_drills(all_m: Dict[str, MetricEstimate]) -> List[CorrectiveDrill]:
    """Drills only for measured limiters (verdict watch or focus), from the shared drill library (U12)."""
    pairs = [(k, side) for k, side, _ in _limiters(all_m)]
    out: List[CorrectiveDrill] = []
    for d in drills_for_limiters(pairs):
        out.append(CorrectiveDrill(
            id=d["id"],
            target_limiter_metric=d["for_metric_key"],
            title=d["title"],
            cue_focus=d["cues"][0] if d["cues"] else d["title"],
            setup_steps=list(d["steps"]) + [f"Move on when: {d['exit_criterion']}"],
            literature_basis=d["evidence"],
            caution_note=d["caution"],
        ))
    return out


def _capture_upgrades(metrics: Dict[str, MetricEstimate], audit: VideoAudit, cal: PitchCalibration, events: DeliveryEvents) -> List[PrioritizedCue]:
    upgrades: List[PrioritizedCue] = []
    if not events.is_complete_delivery:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Record the whole delivery through the follow-through",
            evidence_metrics=["front_knee_br_deg", "thorax_lat_flex_br_deg"],
            biomechanical_mechanism="No clear overhead ball release was seen (the clip was cut short, gather only, or frozen).",
            actionable_recommendation="Record one unedited clip from three steps before back-foot landing to three steps after release.",
        ))
    if audit.timebase_unreliable:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Use the original slow-motion file (no retimed exports)",
            evidence_metrics=["runup_speed_mps", "peak_arm_angular_vel_dps"],
            biomechanical_mechanism=f"Clip timing is {audit.timebase_status} ({audit.held_frame_ratio:.0%} repeated frames).",
            actionable_recommendation="Share the original 120 or 240 fps camera-roll file, without app slow-motion effects or freeze frames.",
        ))
    if audit.fps < 100.0:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Switch the phone to slow motion (120 to 240 fps)",
            evidence_metrics=["peak_arm_angular_vel_dps", "delayed_arm_ffc_deg"],
            biomechanical_mechanism=f"Effective rate is {audit.fps:.1f} fps (about {audit.est_arm_deg_per_frame:.0f} deg of arm travel per frame).",
            actionable_recommendation="Record outdoors in 1080p at 240 fps slow motion.",
        ))
    if cal.is_intrinsics_calibrated and cal.is_panning_camera:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Lock the camera on a tripod (no panning)",
            evidence_metrics=["runup_speed_mps", "stride_length_pct_stature", "follow_through_drift_deg"],
            biomechanical_mechanism="The pitch was calibrated, but the camera panned, so ground distances and speeds cannot be measured.",
            actionable_recommendation="Lock the tripod head during the delivery so the stumps stay still in the frame.",
        ))
    elif cal.is_panning_camera or not cal.is_metric_calibrated:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Use a steady tripod with both sets of stumps or the creases in view",
            evidence_metrics=["runup_speed_mps", "stride_length_pct_stature", "follow_through_drift_deg"],
            biomechanical_mechanism="Calibrating the camera from the creases or stumps unlocks run-up speed, stride and release position.",
            actionable_recommendation="Mount the phone on a steady tripod with the creases and stumps visible.",
        ))
    suppressed_coronal = any(metrics[k].suppressed for k in ("thorax_lat_flex_br_deg", "pelvic_drop_ffc_deg") if k in metrics)
    suppressed_sagittal = any(metrics[k].suppressed for k in ("front_knee_br_deg", "trunk_flexion_delta_deg") if k in metrics)
    az_abs = abs(cal.azimuth_deg) % 360.0
    az_abs = 360.0 - az_abs if az_abs > 180.0 else az_abs
    if suppressed_coronal and abs(math.cos(math.radians(az_abs))) < 0.65:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Add a camera behind the bowler",
            evidence_metrics=["thorax_lat_flex_br_deg", "pelvic_drop_ffc_deg"],
            biomechanical_mechanism="A side-on camera cannot see sideways trunk bend or hip tilt.",
            actionable_recommendation="Place a phone at waist height behind the bowler, in line with middle stump.",
        ))
    if suppressed_sagittal and abs(math.sin(math.radians(az_abs))) < 0.65:
        upgrades.append(PrioritizedCue(
            category="capture_upgrade", title="Add a side-on camera",
            evidence_metrics=["front_knee_br_deg", "trunk_flexion_delta_deg", "delayed_arm_ffc_deg"],
            biomechanical_mechanism="Behind or front-on cameras cannot see the front knee or forward trunk lean clearly.",
            actionable_recommendation="Place a phone 8 to 12 m away, square to the popping crease, with the whole body in frame.",
        ))
    return upgrades[:4]


def evaluate_repeatability(fact_sheets: List[BiomechanicalFactSheet]) -> Optional[PillarScore]:
    """Ball-to-ball spread after removing per-ball measurement noise.

    The literature accuracy floor is shared by every ball from one setup and cannot create ball-to-ball
    spread, so only the clip-specific part of each ball's sigma (`sigma_random`) is removed (N13).
    """
    if len(fact_sheets) < 3:
        return None
    tracked_keys = ["front_knee_br_deg", "trunk_flexion_delta_deg", "thorax_lat_flex_br_deg", "stride_length_pct_stature", "release_height_m"]
    used: List[str] = []
    for k in tracked_keys:
        entries = [fs.metrics[k] for fs in fact_sheets if k in fs.metrics and not fs.metrics[k].suppressed and fs.metrics[k].value is not None]
        if len(entries) >= 3:
            vals = np.array([e.value for e in entries], dtype=np.float64)
            per_ball = np.array([per_ball_sigma(e) ** 2 for e in entries], dtype=np.float64)
            obs_var = float(np.var(vals, ddof=1))
            true_sd = math.sqrt(max(obs_var - float(np.mean(per_ball)), 0.0))
            noise_sd = math.sqrt(float(np.mean(per_ball)))
            if true_sd <= 0.0:
                used.append(f"{k} (spread below measurement noise: at most {noise_sd:.2f})")
            else:
                used.append(f"{k} (raw SD {math.sqrt(obs_var):.2f}, after per-ball noise {true_sd:.2f})")
    if not used:
        return None
    return PillarScore(
        name="Ball-to-ball spread",
        score=None,
        ci_half_width=None,
        status_label="Descriptive spread after removing per-ball measurement noise",
        contributing_metrics=used,
        missing_or_suppressed_metrics=[],
        summary=f"Across {len(fact_sheets)} balls, spread computed for {len(used)} metrics ({'; '.join(used)}).",
    )


def _retired_pillar(name: str, metrics: Dict[str, MetricEstimate], tracked_keys: List[str]) -> PillarScore:
    used = [k for k in tracked_keys if k in metrics and not metrics[k].suppressed and metrics[k].value is not None]
    missing = [k for k in tracked_keys if k not in used]
    return PillarScore(
        name=name,
        score=None,
        ci_half_width=None,
        status_label="Retired: unvalidated composite (see the individual metrics)",
        contributing_metrics=used,
        missing_or_suppressed_metrics=missing,
        summary=f"0 to 100 composite scores are retired until validated against outside measurements ({len(used)} of {len(tracked_keys)} underlying metrics measured).",
    )


def _retired_quadrant() -> QuadrantPlacement:
    return QuadrantPlacement(
        quadrant_label="Retired (see the individual metrics)",
        interpretation="The two-axis composite placement is switched off until its inputs are validated against outside measurements.",
    )


def withhold_below_min_fps(metrics: Dict[str, MetricEstimate], fps: float) -> Dict[str, MetricEstimate]:
    """Withhold every reported metric whose dictionary `min_fps` is above the clip's frame rate.

    The dictionary tells the user "at least N fps for a number to be shown", so this is where that promise is kept.
    """
    out: Dict[str, MetricEstimate] = {}
    for k, m in metrics.items():
        e = entry(k)
        need = float(e["min_fps"]) if e is not None and e.get("min_fps") else None
        if m.suppressed or need is None or fps >= need:
            out[k] = m
            continue
        out[k] = m.model_copy(update={
            "value": None, "ci_low": None, "ci_high": None, "bound": None, "bound_value": None,
            "suppressed": True, "observability": ObservabilityGrade.UNMEASURABLE,
            "suppression_reason": (
                f"Needs {need:.0f} fps or more: this clip is {fps:.0f} fps, so the movement between frames is too large "
                "to measure this. "
                + ("Film in slow motion (120 to 240 fps)." if need > 60.0 else "Film at 30 fps or more.")
            ),
        })
    return out


def build_fact_sheet(
    bowler_id: str,
    bowling_arm: BowlingArm,
    action_class: BowlerActionClass,
    pose_backend: str,
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    metrics: Dict[str, MetricEstimate],
    workload: Optional[WorkloadContext] = None,
    metadata: Optional[Dict] = None,
    interval_type: IntervalType = "analytical_uncertainty",
    v5_bundle: Optional[V5DeepBiomechBundle] = None,
    v6_metrics: Optional[Dict[str, MetricEstimate]] = None,
) -> BiomechanicalFactSheet:
    """Assemble the fact sheet with a verdict on every metric (canonical, v5 and v6).

    `action_class` from the kinematics stage is ignored: the action type is re-derived here from
    the metric intervals (N7).
    """
    wk = workload if workload is not None else WorkloadContext()
    ctx = VerdictContext(sex=wk.sex, age_years=wk.age_years, fps=float(audit.fps), right_arm=bowling_arm == BowlingArm.RIGHT)
    meta = dict(metadata or {})
    # Dictionary frame-rate minimum, then the robustness gates, before any verdict (frame rate, uncalibrated
    # telephoto, stature, physical bounds; RealVideoAudit)
    stature = meta.get("profile_height_m") or meta.get("estimated_stature_m")
    fps = float(audit.fps)
    g_m, g_v5, g_v6 = apply_robustness_gates(
        withhold_below_min_fps(metrics, fps),
        withhold_below_min_fps(dict(v5_bundle.v5_metrics) if v5_bundle is not None else {}, fps),
        withhold_below_min_fps(dict(v6_metrics or {}), fps),
        audit,
        cal,
        stature_m=float(stature) if stature else None,
    )
    m_v = apply_verdicts(g_m, ctx, events)
    v5_v = apply_verdicts(g_v5, ctx, events)
    v6_v = apply_verdicts(g_v6, ctx, events)
    all_m = _all_with_verdicts(m_v, v5_v, v6_v)

    gated_action, _ = classify_action_type(m_v) if events.is_complete_delivery else (BowlerActionClass.UNKNOWN, "")
    strengths, limiters, inconclusive = _cues_from_verdicts(all_m)
    upgrades = _capture_upgrades(m_v, audit, cal, events)
    drills = build_corrective_drills(all_m)
    # No limiters or drills on a borderline anchor event or an unreliable time base (RealVideoAudit F7)
    block = limiter_block_reason(audit, events) if events.is_complete_delivery else None
    if block is not None:
        limiters, drills = [], []
        meta["limiters_blocked"] = block

    ks = v5_bundle.kinematic_sequence if v5_bundle is not None else None
    if ks is not None:
        sv, slabel, _ = sequence_from_peaks(v5_v, ks.segments)
        ks = ks.model_copy(update={"verdict": sv, "verdict_label_plain": slabel, "summary_plain": _sequence_summary(sv, v5_v)})

    fs = BiomechanicalFactSheet(
        bowler_id=bowler_id,
        bowling_arm=bowling_arm,
        action_class=gated_action,
        pose_backend=pose_backend,
        interval_type=interval_type,
        audit=audit,
        calibration=cal,
        events=events,
        workload_context=wk,
        workload_guidance=build_workload_guidance(wk),
        metrics=m_v,
        v5_metrics=v5_v,
        v6_metrics=v6_v,
        cohort_comparisons=build_cohort_comparisons(all_m),
        kinetic_efficiency=_retired_pillar("Kinetic and pace efficiency", m_v, ["front_knee_br_deg", "front_knee_change_deg", "trunk_flexion_delta_deg", "delayed_arm_ffc_deg", "runup_speed_mps"]),
        lumbar_load_screening=_retired_pillar("Load screening", m_v, ["thorax_lat_flex_br_deg", "thorax_lat_flex_ffc_deg", "shoulder_counter_rotation_deg", "pelvic_drop_ffc_deg", "rear_hip_bfc_deg"]),
        repeatability=None,
        quadrant=_retired_quadrant(),
        strengths=strengths,
        limiters=limiters,
        inconclusive_observations=inconclusive,
        capture_upgrades=upgrades,
        corrective_drills=drills,
        kinematic_sequence=ks,
        com_braking=v5_bundle.com_braking if v5_bundle is not None else None,
        head_stability=v5_bundle.head_stability if v5_bundle is not None else None,
        lead_arm=v5_bundle.lead_arm if v5_bundle is not None else None,
        crease_tunnel=v5_bundle.crease_tunnel if v5_bundle is not None else None,
        tempo_rhythm=v5_bundle.tempo_rhythm if v5_bundle is not None else None,
        metadata=meta,
    )
    fs = fs.model_copy(update={"capture_check": build_capture_check(fs)})
    return fs.model_copy(update={"coaching_story": build_coaching_story(fs)})


def _sequence_summary(sv: str, v5m: Dict[str, MetricEstimate]) -> str:
    if sv == "unmeasurable":
        return "The turn speeds of hips, chest and arm could not all be measured on this clip, so their order is not reported."
    if sv == "order_not_resolvable":
        return (
            "The timing ranges of the hip, chest and arm peaks overlap, or a peak sat at the edge of the searched time "
            "window, so their order cannot be told apart on this clip."
        )
    if sv == "proximal_to_distal":
        return "Hips peaked first, then the chest, then the arm, with timing ranges that do not overlap. Lab studies report this order; no normal timing gaps have been published."
    return "The peaks are clearly separated but not in hips, chest, arm order. No normal values exist to judge this."


# ---------------------------------------------------------------------------------------------
# Coaching story (deterministic plain-language layer over the verdicts)
# ---------------------------------------------------------------------------------------------

_CANONICAL_22_KEYS: Tuple[str, ...] = (
    "front_knee_br_deg", "front_knee_ffc_deg", "front_knee_change_deg", "trunk_flexion_delta_deg", "trunk_flexion_br_deg",
    "trunk_flexion_ffc_deg", "delayed_arm_ffc_deg", "thorax_lat_flex_br_deg", "thorax_lat_flex_ffc_deg", "pelvic_drop_ffc_deg",
    "shoulder_counter_rotation_deg", "shoulder_alignment_bfc_deg", "pelvis_alignment_bfc_deg", "hip_shoulder_sep_bfc_deg",
    "max_hip_shoulder_sep_deg", "stride_length_pct_stature", "runup_speed_mps", "follow_through_drift_deg", "rear_hip_bfc_deg",
    "non_bowling_arm_elev_ffc_deg", "peak_arm_angular_vel_dps", "release_height_m",
)

_METRIC_GROUP_MAP: Dict[str, str] = {
    "front_knee_br_deg": "front_leg_brace", "front_knee_ffc_deg": "front_leg_brace", "front_knee_change_deg": "front_leg_brace",
    "trunk_flexion_delta_deg": "trunk_whip", "trunk_flexion_br_deg": "trunk_whip", "trunk_flexion_ffc_deg": "trunk_whip",
    "delayed_arm_ffc_deg": "trunk_whip", "thorax_lat_flex_br_deg": "side_bend", "thorax_lat_flex_ffc_deg": "side_bend",
    "pelvic_drop_ffc_deg": "side_bend", "shoulder_counter_rotation_deg": "shoulder_alignment", "shoulder_alignment_bfc_deg": "shoulder_alignment",
    "pelvis_alignment_bfc_deg": "shoulder_alignment", "hip_shoulder_sep_bfc_deg": "shoulder_alignment", "max_hip_shoulder_sep_deg": "shoulder_alignment",
    "stride_length_pct_stature": "runup_stride", "runup_speed_mps": "runup_stride", "follow_through_drift_deg": "runup_stride",
    "rear_hip_bfc_deg": "other", "non_bowling_arm_elev_ffc_deg": "other", "peak_arm_angular_vel_dps": "other", "release_height_m": "other",
    "ball_release_speed_kph": "other",
}

_V5_GROUP_FOR_KEY: Dict[str, Tuple[str, str]] = {
    "seq_pelvis_peak_dps": ("kinematic_sequence", "transverse"), "seq_thorax_peak_dps": ("kinematic_sequence", "transverse"),
    "seq_arm_peak_dps": ("kinematic_sequence", "sagittal"), "seq_wrist_whip_peak_dps": ("kinematic_sequence", "sagittal"),
    "seq_pelvis_to_thorax_lag_ms": ("kinematic_sequence", "transverse"), "seq_thorax_to_arm_lag_ms": ("kinematic_sequence", "sagittal"),
    "seq_arm_to_wrist_lag_ms": ("kinematic_sequence", "sagittal"), "seq_whip_gain_arm_over_thorax": ("kinematic_sequence", "sagittal"),
    "seq_pelvis_braking_decel_pct": ("kinematic_sequence", "transverse"), "com_ffc_speed_mps": ("com_braking", "metric_scale"),
    "com_br_speed_mps": ("com_braking", "metric_scale"), "com_braking_delta_vx_mps": ("com_braking", "metric_scale"),
    "com_braking_efficiency_pct": ("com_braking", "sagittal"), "com_vertical_sink_pct_stature": ("com_braking", "sagittal"),
    "front_leg_plant_angle_ffc_deg": ("com_braking", "sagittal"), "head_coronal_angle_br_deg": ("head_stability", "coronal"),
    "head_fall_away_ffc_to_br_deg": ("head_stability", "coronal"), "head_lateral_offset_from_ankle_br_pct_stature": ("head_stability", "coronal"),
    "head_lateral_offset_from_ankle_br_cm": ("head_stability", "coronal"), "head_vertical_drop_ffc_to_br_pct_stature": ("head_stability", "sagittal"),
    "lead_arm_gather_peak_elev_deg": ("lead_arm", "sagittal"), "lead_arm_early_drop_pre_ffc_deg": ("lead_arm", "sagittal"),
    "lead_arm_pulldown_peak_vel_dps": ("lead_arm", "sagittal"), "lead_elbow_ribcage_flare_br_pct_stature": ("lead_arm", "coronal"),
    "foot_plant_corridor_offset_cm": ("crease_tunnel", "metric_scale"), "stride_alignment_angle_deg": ("crease_tunnel", "metric_scale"),
    "front_heel_crease_margin_cm": ("crease_tunnel", "metric_scale"), "release_height_pct_stature": ("crease_tunnel", "sagittal"),
    "release_lateral_from_ankle_m": ("crease_tunnel", "coronal"), "release_lateral_from_stump_m": ("crease_tunnel", "metric_scale"),
    "release_extension_past_crease_m": ("crease_tunnel", "metric_scale"), "tempo_stride_duration_ms": ("tempo_rhythm", "sagittal"),
    "tempo_braking_to_br_ms": ("tempo_rhythm", "sagittal"), "tempo_uah_to_br_whip_ms": ("tempo_rhythm", "sagittal"),
    "tempo_gather_to_whip_ratio": ("tempo_rhythm", "sagittal"),
}


def _label(key: str, m: Optional[MetricEstimate]) -> str:
    if m is not None and m.plain_label:
        return m.plain_label
    return plain_label(key) or (m.label if m is not None else key)


def _humanize_coaching_copy(text: str) -> str:
    """Replace biomechanics acronyms with everyday cricket words."""
    out = text
    for pat, rep in [
        (r"\bBFC\s*->\s*FFC\b", "back-foot landing to front-foot landing"),
        (r"\bFFC\s*->\s*BR\b", "front-foot landing to ball release"),
        (r"\bBFC\b", "back-foot landing"),
        (r"\bFFC\b", "front-foot landing"),
        (r"\bUAH\b", "arm-horizontal point"),
        (r"\bBR\b", "ball release"),
        (r"\bSCR\b", "shoulder counter-rotation"),
    ]:
        out = re.sub(pat, rep, out)
    return out


def format_metric_display(m: Optional[MetricEstimate]) -> Tuple[Optional[str], Optional[str]]:
    """`(value_text, range_text)` with the same rounding the copilot verifier accepts.

    A one-sided metric (value on a physical limit, `bound` set) reads "at least X" / "at most X", where X is its
    `bound_value` (one of its own interval ends) with the unit's usual rounding.
    """
    vt, rt = _format_point_display(m)
    if vt is not None and m is not None and m.bound is not None and m.bound_value is not None:
        bt, _ = _format_point_display(m.model_copy(update={"value": m.bound_value}))
        vt = f"{'at least' if m.bound == 'lower' else 'at most'} {bt}"
    return vt, rt


def _format_point_display(m: Optional[MetricEstimate]) -> Tuple[Optional[str], Optional[str]]:
    if m is None or m.suppressed or m.value is None or m.ci_low is None or m.ci_high is None:
        return None, None
    u = m.unit
    if u in ("deg", "kph", "km/h", "% stature", "%", "cm", "ms"):
        v, lo, hi = int(round(m.value)), int(round(m.ci_low)), int(round(m.ci_high))
        sfx = {"deg": "°", "kph": " km/h", "km/h": " km/h", "% stature": "% of height", "%": "%", "cm": " cm", "ms": " ms"}[u]
        if u == "deg":
            return f"{v}°", f"{lo}° to {hi}°"
        if u == "% stature":
            return f"{v}% of height", f"{lo}% to {hi}%"
        if u == "%":
            return f"{v}%", f"{lo}% to {hi}%"
        return f"{v}{sfx}", f"{lo} to {hi}{sfx}"
    if u == "ratio":
        return f"{m.value:.2f}×", f"{m.ci_low:.2f} to {m.ci_high:.2f}×"
    if u == "m":
        return f"{m.value:.2f} m", f"{m.ci_low:.2f} to {m.ci_high:.2f} m"
    if u == "m/s":
        return f"{m.value:.1f} m/s", f"{m.ci_low:.1f} to {m.ci_high:.1f} m/s"
    if u == "deg/s":
        return f"{int(round(m.value, -1))} °/s", f"{int(round(m.ci_low, -1))} to {int(round(m.ci_high, -1))} °/s"
    return f"{m.value:.1f} {u}", f"{m.ci_low:.1f} to {m.ci_high:.1f} {u}"


def _view_clarity_for(obs: ObservabilityGrade) -> Optional[ViewClarity]:
    return {ObservabilityGrade.HIGH: "clear", ObservabilityGrade.MODERATE: "fair", ObservabilityGrade.LOW: "rough"}.get(obs)  # type: ignore[return-value]


def _status_label_for(status: CheckpointStatus, unlock_reason: Optional[UnlockReason]) -> CheckpointStatusLabel:
    if status == "strong":
        return "Strong"
    if status == "on_track":
        return "On Track"
    if status == "watch":
        return "Watch"
    if status == "focus":
        return "Needs Focus"
    if status == "no_reference":
        return "Measured, no validated reference"
    if status == "uncertain":
        return "Too uncertain to call"
    if unlock_reason in ("angle", "frame_rate"):
        return "Needs Better Angle"
    return "Not Visible"


def _classify_unlock_reason(m: Optional[MetricEstimate], plane_hint: str, audit: VideoAudit, events: DeliveryEvents) -> Tuple[UnlockReason, str, str]:
    """`(unlock_reason, reason_plain, how_to_unlock)` with no numbers or acronyms."""
    if not events.is_complete_delivery:
        return ("incomplete_delivery", "No clear overhead release was found in this clip.",
                "Film the whole action, from three steps before the crease to two steps after release.")
    raw = (m.suppression_reason or "").lower() if m is not None else ""
    if "frame rate not confirmed" in raw:
        return ("frame_rate", "Timing and speed need the frame rate this slow-motion clip was filmed at.",
                "Tell us the frame rate it was filmed at.")
    if "not possible for an overhead release" in raw:
        return ("out_of_frame", "The pose at release did not fit the bowler's height on this clip.",
                "Film side-on with the whole body and the overhead reach in frame.")
    if "timebase" in raw or "freeze" in raw or "repeated frames" in raw or (audit.timebase_unreliable and "fps" in raw):
        return ("timing_unreliable", "Edited slow motion or repeated frames made timing unreliable.",
                "Upload the original camera-roll clip without app slow-motion or freeze effects.")
    if any(w in raw for w in ("cropped", "out of frame", "outside the camera frame", "missing", "visibility", "non-finite")):
        return ("out_of_frame", "Key body points left the camera frame.", "Step back so head to toe and the overhead reach stay in frame.")
    if "fps" in raw or "high-velocity" in raw:
        return ("frame_rate", "Normal-speed video moves too far between frames for this check.",
                "Switch the phone camera to slow motion (120 to 240 fps) in good light.")
    if any(w in raw for w in ("world-grounded translation", "pan", "calibrat", "uncalibrated fov", "focal")):
        return ("calibration", "Needs a steady tripod camera with the creases or stumps in view.",
                "Rest the phone on a steady tripod with the creases and stumps in frame.")
    if plane_hint == "sagittal":
        return ("angle", "Knee and forward trunk movement cannot be seen clearly from behind or in front.",
                "Film side-on, square to the popping crease.")
    if plane_hint == "coronal":
        return ("angle", "Sideways trunk and hip tilt cannot be seen clearly from side-on.",
                "Film from behind the bowler, in line with the stumps.")
    if plane_hint == "transverse":
        return ("angle", "Shoulder and hip turn were too uncertain from this camera angle and distance.",
                "Film from behind the bowler in 120 to 240 fps slow motion.")
    return ("angle", "This camera angle could not measure this movement with a narrow enough range.",
            "Film from a steady side-on or behind-the-bowler tripod.")


def _map_capture_view(cal: PitchCalibration) -> Tuple[CaptureViewKind, str]:
    vc = cal.view_class.value
    if vc == "dual_view_fused":
        return "dual_fused", "Dual-camera 3D"
    if vc in ("side_on_right", "side_on_left"):
        return "side_on", "Side-on"
    if vc == "rear_behind_bowler":
        return "rear_on", "Filmed from behind"
    if vc == "front_behind_batter":
        return "front_on", "Filmed from front"
    if vc in ("open_side_45", "broadcast_elevated"):
        return "oblique", "Angled view"
    return "unknown", "Camera angle unclear"


def _format_fps_label(fps: float, timebase_unreliable: bool, fps_status: Optional[str] = None) -> str:
    f_int = int(round(fps))
    if timebase_unreliable:
        return f"{f_int} fps (edited timing)"
    if fps_status == "estimated":
        return f"about {f_int} fps (estimated)"
    if fps >= 100.0:
        return f"{f_int} fps slow-mo"
    if fps >= 50.0:
        return f"{f_int} fps"
    return f"{f_int} fps (normal speed)"


def _reference_for_story(v: MetricVerdict, unit: str) -> Optional[CheckpointReference]:
    ref = v.reference
    if ref is None or ref.mean is None or ref.sd is None:
        return None
    if unit == "deg":
        txt = f"{ref.cohort}: average {ref.mean:.0f}° (typical spread ±{ref.sd:.0f}°)"
    elif unit == "m/s":
        txt = f"{ref.cohort}: average {ref.mean:.1f} m/s (typical spread ±{ref.sd:.1f} m/s)"
    else:
        txt = f"{ref.cohort}: average {ref.mean:.1f} {unit} (typical spread ±{ref.sd:.1f} {unit})"
    return CheckpointReference(text=txt, source=ref.source, definition_match=ref.definition_match)


def _build_action_style(fs: BiomechanicalFactSheet) -> Optional[ActionStyleSummary]:
    cls, why = classify_action_type(fs.metrics)
    if not fs.events.is_complete_delivery or not _measured(fs.metrics.get("shoulder_counter_rotation_deg")):
        return None
    labels = {
        BowlerActionClass.SIDE_ON: "Side-on action",
        BowlerActionClass.SEMI_OPEN: "Semi-open action",
        BowlerActionClass.FRONT_ON: "Front-on action",
        BowlerActionClass.MIXED: "Mixed action",
        BowlerActionClass.UNKNOWN: "Action type: too uncertain to call",
    }
    return ActionStyleSummary(code=cls.value, label=labels.get(cls, "Action type: too uncertain to call"), plain_summary=f"{why} {ACTION_SCHEME_NOTE}")


def _plain_meaning(m: MetricEstimate, v: MetricVerdict) -> str:
    vt, rt = format_metric_display(m)
    return f"Measured {vt} (likely {rt}). {v.reason}"


def build_coaching_story(
    fs: BiomechanicalFactSheet,
    delivery_id: str = "",
    is_sample: bool = False,
    sample_kind: Optional[str] = None,
) -> CoachingStory:
    """Plain-language story whose every status is a metric verdict."""
    metrics = fs.metrics
    ev = fs.events
    audit = fs.audit
    cal = fs.calibration
    is_right = fs.bowling_arm == BowlingArm.RIGHT
    all_m = fs.all_metric_estimates()

    f_hip, f_kne, f_ank, f_toe = ("lhip", "lkne", "lank", "ltoe") if is_right else ("rhip", "rkne", "rank", "rtoe")
    r_ank, r_toe = ("rank", "rtoe") if is_right else ("lank", "ltoe")
    b_sho, b_elb = ("rsho", "relb") if is_right else ("lsho", "lelb")

    def _v(key: str) -> MetricVerdict:
        if not ev.is_complete_delivery:
            return MetricVerdict(status="not_visible", reason="No complete delivery on this clip.", reference=None)
        return metric_status(all_m.get(key), fs)

    def _supporting_items(keys: List[str]) -> List[SupportingMetricItem]:
        items: List[SupportingMetricItem] = []
        for sk in keys:
            sm = all_m.get(sk)
            if sm is None:
                continue
            vt, rt = format_metric_display(sm)
            items.append(SupportingMetricItem(
                metric_key=sk, label_plain=_label(sk, sm), value_text=vt, range_text=rt,
                suppressed=bool(sm.suppressed or sm.value is None or (not ev.is_complete_delivery)),
            ))
        return items

    bfc_idx = int(ev.bfc.frame_idx) if ev.is_complete_delivery else None
    ffc_idx = int(ev.ffc.frame_idx) if ev.is_complete_delivery else None
    br_idx = int(ev.br.frame_idx) if ev.is_complete_delivery else None

    stride_m = all_m.get("stride_length_pct_stature")
    if ev.is_complete_delivery and not _measured(stride_m) and _measured(all_m.get("runup_speed_mps")):
        cp5_primary, cp5_supporting = "runup_speed_mps", ["stride_length_pct_stature", "follow_through_drift_deg"]
    else:
        cp5_primary, cp5_supporting = "stride_length_pct_stature", ["runup_speed_mps", "follow_through_drift_deg"]

    cp_specs: List[Tuple[CheckpointId, BodyZone, str, Optional[MomentId], str, Optional[int], str, str, List[str], Optional[Tuple[str, str, str]], List[str], str]] = [
        ("front_leg_brace", "knee", "Front leg", "ball_release" if ev.is_complete_delivery else None, "At ball release", br_idx,
         "front_knee_br_deg", "sagittal", [f_hip, f_kne, f_ank], (f_hip, f_kne, f_ank), ["front_knee_ffc_deg", "front_knee_change_deg"],
         "In male elite cohorts a straighter front knee at release went with faster balls (Worthington 2013a); one female cohort showed the opposite."),
        ("trunk_whip", "trunk", "Trunk lean", "ball_release" if ev.is_complete_delivery else None, "Front foot lands to ball release", br_idx,
         "trunk_flexion_br_deg", "sagittal", ["pelv", "spi2", "neck", b_sho, b_elb], ("neck", "pelv", f_hip), ["trunk_flexion_ffc_deg", "trunk_flexion_delta_deg", "delayed_arm_ffc_deg"],
         "How far the trunk leans forward over the front leg by release."),
        ("side_bend", "spine", "Side bend", "ball_release" if ev.is_complete_delivery else None, "At ball release", br_idx,
         "thorax_lat_flex_br_deg", "coronal", ["lhip", "rhip", "pelv", "spi2", "neck", "head"], ("neck", "pelv", f_hip), ["pelvic_drop_ffc_deg"],
         "Fast bowlers naturally bend sideways at release. It is shown as a description, not a risk measure."),
        ("shoulder_alignment", "shoulders", "Shoulder alignment", "back_foot_land" if ev.is_complete_delivery else None, "Back foot to front foot", bfc_idx,
         "shoulder_counter_rotation_deg", "transverse", ["lsho", "rsho", "lhip", "rhip"], None,
         ["shoulder_alignment_bfc_deg", "pelvis_alignment_bfc_deg", "hip_shoulder_sep_bfc_deg", "max_hip_shoulder_sep_deg"],
         "How much the shoulders turn back towards side-on during the delivery stride. A description only: no prospective link to back injury has been found (Alway 2021)."),
        ("runup_stride", "approach", "Run-up and stride", "front_foot_plant" if ev.is_complete_delivery else None, "At front-foot landing", ffc_idx,
         cp5_primary, "metric_scale", [r_ank, f_ank, "pelv", r_toe, f_toe], None, cp5_supporting,
         "Run-up speed is the best-supported speed factor; stride length is not related to speed in most studies."),
    ]

    checkpoints: List[BodyCheckpoint] = []
    cannot_see: List[CannotSeeItem] = []
    can_see: List[CheckpointId] = []
    for cid, zone, title, mom_id, mom_lbl, f_idx, p_key, plane_hint, hl_joints, ang_joints, sup_keys, why_txt in cp_specs:
        pm = all_m.get(p_key)
        v = _v(p_key)
        if v.status == "not_visible" or not _measured(pm):
            ureason, uplain, how_txt = _classify_unlock_reason(pm, plane_hint, audit, ev)
            cannot_see.append(CannotSeeItem(checkpoint_id=cid, reason=ureason, reason_plain=uplain))
            checkpoints.append(BodyCheckpoint(
                id=cid, body_zone=zone, title=title, moment_id=mom_id, moment_label=mom_lbl, frame_idx=f_idx,
                status="not_visible", status_label=_status_label_for("not_visible", ureason), unlock_reason=ureason,
                metric_key=p_key, unit=pm.unit if pm is not None else "deg", plain_meaning=f"Withheld on this clip: {uplain}",
                why_it_matters=why_txt, how_to_unlock=how_txt, highlight_joints=hl_joints, angle_joints=ang_joints,
                supporting=_supporting_items(sup_keys),
            ))
            continue
        assert pm is not None
        can_see.append(cid)
        vt, rt = format_metric_display(pm)
        checkpoints.append(BodyCheckpoint(
            id=cid, body_zone=zone, title=title, moment_id=mom_id, moment_label=mom_lbl, frame_idx=f_idx,
            status=v.status, status_label=_status_label_for(v.status, None), metric_key=p_key,  # type: ignore[arg-type]
            value=pm.value, ci_low=pm.ci_low, ci_high=pm.ci_high, unit=pm.unit, view_clarity=_view_clarity_for(pm.observability),
            value_text=vt, range_text=rt, reference=_reference_for_story(v, pm.unit), plain_meaning=_plain_meaning(pm, v),
            why_it_matters=why_txt, highlight_joints=hl_joints, angle_joints=ang_joints, supporting=_supporting_items(sup_keys),
        ))

    measured_22 = sum(1 for k in _CANONICAL_22_KEYS if ev.is_complete_delivery and _measured(metrics.get(k)))
    view_kind, view_lbl = _map_capture_view(cal)
    fps_lbl = _format_fps_label(audit.fps, audit.timebase_unreliable, audit.fps_status)
    unusable_reason = fs.unusable_reason if (not fs.usable and fs.unusable_reason) else None
    if not ev.is_complete_delivery or not fs.usable:
        cap_grade: CaptureGrade = "unusable"
        cap_lbl = "Couldn't analyse"
        cap_sum = unusable_reason or "No complete overhead bowling release was visible, so body measurements were withheld."
    elif audit.timebase_unreliable or measured_22 <= 5:
        cap_grade, cap_lbl = "limited", "Limited view"
        cap_sum = f"{view_lbl} clip measured {measured_22} of 22 checks; timing or framing limits hid the rest."
    elif measured_22 >= 14 and audit.fps >= 100.0:
        cap_grade, cap_lbl = "great", "Great view"
        cap_sum = f"{fps_lbl} {view_lbl.lower()} view measured {measured_22} of 22 checks."
    else:
        cap_grade, cap_lbl = "partial", "Partial view"
        seen = ", ".join(cp.title.lower() for cp in checkpoints if cp.status != "not_visible") or "a few checks"
        cap_sum = f"{view_lbl} view measured {seen}; other checks need another camera angle."
    next_tip = _humanize_coaching_copy(fs.capture_upgrades[0].actionable_recommendation) if fs.capture_upgrades else None
    capture = CaptureQuality(
        grade=cap_grade, label=cap_lbl, summary=cap_sum, view=view_kind, view_label=view_lbl,
        camera_azimuth_deg=round(float(cal.azimuth_deg), 1) if ev.is_complete_delivery else None,
        fps=round(float(audit.fps), 1), fps_label=fps_lbl, measured_count=measured_22, total_count=22,
        can_see=can_see, cannot_see=cannot_see, next_clip_tip=next_tip,
    )

    cp_by_id: Dict[CheckpointId, BodyCheckpoint] = {cp.id: cp for cp in checkpoints}
    drills: List[DrillCard] = []
    for dr in fs.corrective_drills[:2]:
        grp = _METRIC_GROUP_MAP.get(dr.target_limiter_metric) or _V5_GROUP_FOR_KEY.get(dr.target_limiter_metric, ("other", ""))[0]
        for_cp: Optional[CheckpointId] = grp if grp in cp_by_id else None  # type: ignore[assignment]
        cp_match = cp_by_id.get(for_cp) if for_cp else None
        tm = all_m.get(dr.target_limiter_metric)
        why = (tm.verdict.reason if tm is not None and tm.verdict is not None else "Suggested for a measured limiter.")
        drills.append(DrillCard(
            id=dr.id, title=dr.title, for_checkpoint_id=for_cp, why_plain=why, cue=dr.cue_focus, steps=list(dr.setup_steps),
            caution=dr.caution_note, source=dr.literature_basis,
            moment_id=cp_match.moment_id if cp_match else None, frame_idx=cp_match.frame_idx if cp_match else None,
        ))

    headline, takeaway = _build_headline_and_takeaway(checkpoints, drills, capture, ev, unusable_reason)

    key_moments: List[KeyMoment] = []
    if ev.is_complete_delivery:
        thumb_prefix = f"/api/deliveries/{delivery_id}/frame" if delivery_id else None

        def _km(mid: MomentId, label: str, e, tip: str, look: str, cps: List[CheckpointId]) -> KeyMoment:
            return KeyMoment(
                id=mid, label=label, frame_idx=int(e.frame_idx),
                source_frame_idx=int(e.source_frame_idx if e.source_frame_idx is not None else e.frame_idx),
                time_s=round(float(e.timestamp_s), 3), timing_uncertainty_ms=round(float(e.timing_uncertainty_ms), 1),
                plain_tip=tip, what_to_look_for=look, checkpoint_ids=cps,
                thumbnail_url=f"{thumb_prefix}/{int(e.frame_idx)}.jpg?w=480" if thumb_prefix else None,
            )

        key_moments.append(_km("back_foot_land", "Back foot lands", ev.bfc, "Back foot lands: watch how hips and shoulders line up.",
                               "Posture over the back leg and where hips and shoulders point.", ["shoulder_alignment"]))
        key_moments.append(_km("front_foot_plant", "Front foot lands", ev.ffc, "Front foot lands: the start of the braking phase.",
                               "Stride length, front-foot landing spot and front knee.", ["runup_stride"]))
        if ev.uah is not None:
            key_moments.append(_km("arm_horizontal", "Arm level", ev.uah, "Bowling arm passes shoulder height.",
                                   "Trunk position over the front leg as the arm comes through.", ["trunk_whip"]))
        key_moments.append(_km("ball_release", "Ball release", ev.br, "Ball release.",
                               "Front knee, trunk lean and side bend at the moment the ball leaves the hand.", ["front_leg_brace", "trunk_whip", "side_bend"]))

    headline_stats: List[HeadlineStat] = []
    for hk, hlbl in [("ball_release_speed_kph", "Release speed"), ("release_height_m", "Bowling-hand height at release (wrist)")]:
        hm = all_m.get(hk)
        if ev.is_complete_delivery and _measured(hm):
            hvt, hrt = format_metric_display(hm)
            if hvt and hrt:
                headline_stats.append(HeadlineStat(metric_key=hk, label=hlbl, value_text=hvt, range_text=hrt,
                                                   view_clarity=_view_clarity_for(hm.observability) or "rough"))  # type: ignore[union-attr]

    detail_keys = list(_CANONICAL_22_KEYS) + (["ball_release_speed_kph"] if "ball_release_speed_kph" in metrics else [])
    detail_rows = [_story_row(dk, metrics[dk], _METRIC_GROUP_MAP.get(dk, "other"), _plane_for_group(_METRIC_GROUP_MAP.get(dk, "other")), fs) for dk in detail_keys if dk in metrics]

    extra_notices: List[StoryNotice] = []
    if audit.timebase_unreliable:
        extra_notices.append(StoryNotice(id="timing_caveat", title="Edited or repeated video frames detected",
                                         body="This clip has repeated or retimed frames, so timing and speed checks were withheld. Share the original slow-motion file for full timing."))
    if cal.is_panning_camera and ev.is_complete_delivery:
        extra_notices.append(StoryNotice(id="panning_caveat", title="Camera movement detected",
                                         body="The camera panned during the run-up, so ground distances and speeds (run-up speed, stride, follow-through) were withheld rather than guessed."))
    notices = StoryNotices(
        icc=StoryNotice(
            id="icc",
            title="Elbow legality (ICC 15° rule): never judged from video",
            body=(
                "This app permanently refuses to judge elbow straightening against the ICC 15° limit. Accredited "
                "testing needs 3D laboratory motion capture at 250 Hz or more, which phone or multi-camera video "
                "cannot provide."
            ),
        ),
        medical=StoryNotice(
            id="medical",
            title="Not medical advice",
            body=(
                "These are movement measurements from one delivery, not a medical assessment. Weekly bowling load, "
                "age and growth, recovery and conditioning all matter. See a physiotherapist or doctor if you have pain."
            ),
        ),
        extra=extra_notices + robustness_notices(fs),
    )

    arm_lbl = "Right-arm" if is_right else "Left-arm"
    v5_insights, v5_detail_rows = _build_v5_story_extensions(fs)
    return CoachingStory(
        schema_version="coaching_story/1",
        delivery_id=delivery_id,
        headline=headline[:120],
        subhead=f"{arm_lbl} · {view_lbl} · {fps_lbl}",
        is_complete_delivery=bool(ev.is_complete_delivery),
        is_sample=bool(is_sample),
        sample_kind=sample_kind if sample_kind in ("real", "synthetic") else None,  # type: ignore[arg-type]
        action_style=_build_action_style(fs),
        capture=capture,
        top_takeaway=takeaway,
        checkpoints=checkpoints,
        key_moments=key_moments,
        headline_stats=headline_stats,
        drills=drills,
        detail_rows=detail_rows,
        v5_insights=v5_insights,
        v5_detail_rows=v5_detail_rows,
        stroboscopic_url=f"/api/deliveries/{delivery_id}/stroboscopic.jpg" if (delivery_id and ev.is_complete_delivery) else None,
        notices=notices,
    )


def _plane_for_group(grp: str) -> str:
    return {"side_bend": "coronal", "shoulder_alignment": "transverse", "runup_stride": "metric_scale"}.get(grp, "sagittal")


def _story_row(key: str, m: MetricEstimate, group: str, plane: str, fs: BiomechanicalFactSheet) -> StoryMetricRow:
    v = metric_status(m, fs) if fs.events.is_complete_delivery else MetricVerdict(status="not_visible", reason="No complete delivery.", reference=None)
    if v.status == "not_visible" or not _measured(m):
        ur, u_plain, _ = _classify_unlock_reason(m, plane, fs.audit, fs.events)
        return StoryMetricRow(
            metric_key=key, group=group, label_plain=_label(key, m), status="not_visible",  # type: ignore[arg-type]
            status_label=_status_label_for("not_visible", ur), suppressed=True, suppression_plain=u_plain, plain_note=u_plain,
            definition_note=_humanize_coaching_copy(m.definition_note), literature_source=m.literature_source,
        )
    vt, rt = format_metric_display(m)
    return StoryMetricRow(
        metric_key=key, group=group, label_plain=_label(key, m), value_text=vt, range_text=rt,  # type: ignore[arg-type]
        view_clarity=_view_clarity_for(m.observability), status=v.status, status_label=_status_label_for(v.status, None),  # type: ignore[arg-type]
        suppressed=False, plain_note=_plain_meaning(m, v), definition_note=_humanize_coaching_copy(m.definition_note),
        literature_source=m.literature_source,
    )


def _build_headline_and_takeaway(
    checkpoints: List[BodyCheckpoint],
    drills: List[DrillCard],
    capture: CaptureQuality,
    events: DeliveryEvents,
    unusable_reason: Optional[str] = None,
) -> Tuple[str, StoryTakeaway]:
    if unusable_reason:
        # Shown verbatim (a tracking refusal from the pose stage, or a cause-specific refusal: slow motion, repeated
        # frames, camera moved, no release), each of which says what the user can do.
        head = unusable_reason if len(unusable_reason) <= 120 else unusable_reason[:120].rsplit(". ", 1)[0].rstrip(".") + "."
        return (head[:120], StoryTakeaway(
            kind="capture", title="This clip could not be analysed", plain_explanation=unusable_reason,
            what_to_try=unusable_reason,
        ))
    if not events.is_complete_delivery:
        return ("We couldn't find the release: film the whole action from the run-up to the follow-through.", StoryTakeaway(
            kind="capture", title="Film the whole action, run-up to follow-through",
            plain_explanation="No clear overhead release was found in this clip, so body measurements were withheld.",
            what_to_try="Start recording three steps before the crease and stop two steps after the ball leaves the hand.",
        ))
    by = {s: [c for c in checkpoints if c.status == s] for s in ("focus", "watch", "uncertain", "strong", "on_track", "no_reference")}
    drill_by_cp = {d.for_checkpoint_id: d for d in drills if d.for_checkpoint_id is not None}
    slowmo = capture.fps >= 120.0

    for kind in ("focus", "watch"):
        if by[kind]:
            c = by[kind][0]
            dr = drill_by_cp.get(c.id) or (drills[0] if drills else None)
            hl = (f"{c.title} sits outside the reference range on this ball." if kind == "watch"
                  else f"{c.title} is your clearest area to work on from this ball.")
            return (hl, StoryTakeaway(
                kind=kind, title=f"{c.title}: {c.status_label.lower()}", plain_explanation=c.plain_meaning,  # type: ignore[arg-type]
                what_to_try=dr.cue if dr is not None else "Check it again on two or three more balls from the same camera position before changing anything.",
                checkpoint_id=c.id, moment_id=c.moment_id, frame_idx=c.frame_idx, linked_drill_id=dr.id if dr is not None else None,
            ))
    if by["uncertain"]:
        c = by["uncertain"][0]
        tip = ("Film two or three more balls, or add a second camera angle, to narrow the range."
               if slowmo else "Film in 120 to 240 fps slow motion from a steady tripod to narrow the range.")
        return (f"{c.title} is too uncertain to call on this clip.", StoryTakeaway(
            kind="uncertain", title=f"{c.title}: too uncertain to call", plain_explanation=c.plain_meaning,
            what_to_try=capture.next_clip_tip or tip, checkpoint_id=c.id, moment_id=c.moment_id, frame_idx=c.frame_idx,
        ))
    angle_blocked = [item for item in capture.cannot_see if item.reason in ("angle", "frame_rate")]
    if capture.measured_count / max(capture.total_count, 1) < 0.4 or (angle_blocked and not by["strong"]):
        return ("This camera setup only captured part of your bowling action.", StoryTakeaway(
            kind="capture", title="Unlock the remaining checks", plain_explanation=capture.summary,
            what_to_try=capture.next_clip_tip or "Film from side-on or behind on a steady tripod in 120 to 240 fps slow motion.",
            checkpoint_id=angle_blocked[0].checkpoint_id if angle_blocked else None,
        ))
    if by["strong"]:
        c = by["strong"][0]
        return (f"{c.title} sits beyond the typical range on the faster side.", StoryTakeaway(
            kind="strength", title=f"{c.title}: strong", plain_explanation=c.plain_meaning,
            what_to_try="Keep it consistent across a full spell and compare balls from the same camera position.",
            checkpoint_id=c.id, moment_id=c.moment_id, frame_idx=c.frame_idx,
        ))
    if by["on_track"]:
        c = by["on_track"][0]
        return ("Measured checks with a reference sit within their typical ranges.", StoryTakeaway(
            kind="all_clear", title="Nothing outside the reference ranges", plain_explanation=c.plain_meaning,
            what_to_try="Compare another ball from the same session to check consistency.",
            checkpoint_id=c.id, moment_id=c.moment_id, frame_idx=c.frame_idx,
        ))
    first = by["no_reference"][0] if by["no_reference"] else None
    return ("Measured, with no validated reference to compare against.", StoryTakeaway(
        kind="all_clear", title="Measured, nothing flagged",
        plain_explanation="The visible checks were measured, but none has a published reference that applies to you, so no status is given.",
        what_to_try="Use these numbers to compare your own balls over time.",
        checkpoint_id=first.id if first else None, moment_id=first.moment_id if first else None, frame_idx=first.frame_idx if first else None,
    ))


def _card(id_: str, title: str, primary: Optional[MetricEstimate], fs: BiomechanicalFactSheet, summary: str,
          unlock: str, moment: Optional[MomentId], frame: Optional[int], status_override: Optional[Tuple[CheckpointStatus, str]] = None) -> V5InsightCard:
    v = metric_status(primary, fs) if fs.events.is_complete_delivery else MetricVerdict(status="not_visible", reason="", reference=None)
    status: CheckpointStatus = v.status  # type: ignore[assignment]
    badge = _status_label_for(status, None) if status != "not_visible" else "Not visible"
    if status_override is not None:
        status, badge = status_override
    vt, rt = format_metric_display(primary)
    return V5InsightCard(
        id=id_, title=title, badge_label=badge, status=status, headline_value_text=vt, headline_range_text=rt,  # type: ignore[arg-type]
        plain_summary=_humanize_coaching_copy(summary), unlock_tip=unlock if status == "not_visible" else None,
        moment_id=moment if fs.events.is_complete_delivery else None, frame_idx=frame,
    )


def _first_measured(*ms: Optional[MetricEstimate]) -> Optional[MetricEstimate]:
    for m in ms:
        if _measured(m):
            return m
    return ms[0] if ms else None


def _build_v5_story_extensions(fs: BiomechanicalFactSheet) -> Tuple[List[V5InsightCard], List[StoryMetricRow]]:
    """v5 detail rows and the six insight cards; every status is a metric verdict."""
    ev = fs.events
    v5m = fs.v5_metrics
    if not v5m:
        return [], []
    bfc_idx = int(ev.bfc.frame_idx) if ev.is_complete_delivery else None
    ffc_idx = int(ev.ffc.frame_idx) if ev.is_complete_delivery else None
    br_idx = int(ev.br.frame_idx) if ev.is_complete_delivery else None

    rows = [_story_row(k, v5m[k], grp, plane, fs) for k, (grp, plane) in _V5_GROUP_FOR_KEY.items() if k in v5m]
    cards: List[V5InsightCard] = []

    if fs.kinematic_sequence is not None:
        sv, slabel, sst = (
            sequence_from_peaks(v5m, fs.kinematic_sequence.segments) if ev.is_complete_delivery
            else ("unmeasurable", "Sequence not measured", "not_visible")
        )
        lag = v5m.get("seq_pelvis_to_thorax_lag_ms")
        badge = slabel if sst != "not_visible" else "Not visible"
        cards.append(_card(
            "kinematic_sequence", "Hips, chest, arm order", lag, fs, _sequence_summary(sv, v5m),
            "Film in 120 to 240 fps slow motion from an angled or dual-phone view to time all three segments.",
            "ball_release", br_idx, status_override=(sst, badge),
        ))
    if fs.com_braking is not None:
        prim = _first_measured(v5m.get("front_leg_plant_angle_ffc_deg"), v5m.get("com_ffc_speed_mps"), v5m.get("com_braking_delta_vx_mps"))
        cards.append(_card("com_braking", "Body speed and front-leg plant", prim, fs, fs.com_braking.summary_plain,
                           "Use a steady side-on tripod with the creases in view.", "front_foot_plant", ffc_idx))
    if fs.head_stability is not None:
        prim = _first_measured(v5m.get("head_lateral_offset_from_ankle_br_pct_stature"), v5m.get("head_coronal_angle_br_deg"))
        cards.append(_card("head_stability", "Head position", prim, fs, fs.head_stability.summary_plain,
                           "Film from behind or in front of the stumps to track sideways head position.", "ball_release", br_idx))
    if fs.lead_arm is not None:
        prim = _first_measured(v5m.get("lead_arm_early_drop_pre_ffc_deg"), v5m.get("lead_elbow_ribcage_flare_br_pct_stature"))
        cards.append(_card("lead_arm", "Front arm", prim, fs, fs.lead_arm.summary_plain,
                           "Film side-on so the front arm stays visible.", "front_foot_plant", ffc_idx))
    if fs.crease_tunnel is not None:
        prim = _first_measured(v5m.get("foot_plant_corridor_offset_cm"), v5m.get("front_heel_crease_margin_cm"), v5m.get("release_height_pct_stature"))
        cards.append(_card("crease_tunnel", "Feet and release point", prim, fs, fs.crease_tunnel.summary_plain,
                           "Calibrate the pitch (creases or stumps in view) on a static tripod.", "front_foot_plant", ffc_idx))
    if fs.tempo_rhythm is not None:
        prim = _first_measured(fs.v6_metrics.get("ffc_to_br_ms"), v5m.get("tempo_braking_to_br_ms"), v5m.get("tempo_stride_duration_ms"))
        cards.append(_card("tempo_rhythm", "Phase timing", prim, fs, fs.tempo_rhythm.summary_plain,
                           "Upload the original camera-roll slow-motion file for millisecond timing.", "back_foot_land", bfc_idx))
    return cards, rows


def hydrate_coaching_story(
    fs: BiomechanicalFactSheet,
    delivery_id: str,
    is_sample: bool = False,
    sample_kind: Optional[str] = None,
) -> CoachingStory:
    """Story with runtime delivery id, thumbnails and sample flags."""
    return build_coaching_story(fs, delivery_id=delivery_id, is_sample=is_sample, sample_kind=sample_kind)


# ---------------------------------------------------------------------------------------------
# Compare story (real-change rule, spec section 9)
# ---------------------------------------------------------------------------------------------


_CHANGE_KIND = {"changed_up": "clearly_higher", "changed_down": "clearly_lower", "no_change": "within_noise"}


def change_between(ma: MetricEstimate, mb: MetricEstimate, same_setup: bool) -> Tuple[float, float, str]:
    """(delta = b - a, half-width, kind) with the section 9 rule via Stage 4 `change_interval`.

    Same session and same camera view: the shared literature floor cancels, so only the clip-specific
    sigma_random is used. Otherwise the full sigma_total is used.
    """
    ci = change_interval(mb, ma, same_setup)
    if ci["verdict"] == "insufficient":
        return 0.0, float("inf"), "not_comparable"
    delta = float(ci["delta"])  # type: ignore[arg-type]
    return delta, delta - float(ci["ci_low"]), _CHANGE_KIND[str(ci["verdict"])]  # type: ignore[arg-type]


def _same_setup(card_a: DeliveryCardSummary, fs_a: BiomechanicalFactSheet, card_b: DeliveryCardSummary, fs_b: BiomechanicalFactSheet) -> bool:
    return card_a.session_id == card_b.session_id and fs_a.calibration.view_class == fs_b.calibration.view_class


def _delta_text(delta: float, unit: str) -> str:
    if unit == "deg":
        return f"{int(round(delta)):+d}°"
    if unit == "m":
        return f"{delta:+.2f} m"
    if unit in ("cm", "ms"):
        return f"{int(round(delta)):+d} {unit}"
    if unit == "% stature":
        return f"{int(round(delta)):+d}%"
    if unit == "deg/s":
        return f"{int(round(delta, -1)):+d} °/s"
    return f"{delta:+.2f} {unit}"


def build_compare_story(
    card_a: DeliveryCardSummary,
    fs_a: BiomechanicalFactSheet,
    story_a: CoachingStory,
    card_b: DeliveryCardSummary,
    fs_b: BiomechanicalFactSheet,
    story_b: CoachingStory,
) -> CompareStory:
    """Compare two balls checkpoint by checkpoint with the real-change rule."""
    sync_a = int(fs_a.events.ffc.frame_idx) if fs_a.events.is_complete_delivery else None
    sync_b = int(fs_b.events.ffc.frame_idx) if fs_b.events.is_complete_delivery else None
    cp_map_a = {c.id: c for c in story_a.checkpoints}
    cp_map_b = {c.id: c for c in story_b.checkpoints}
    all_a = fs_a.all_metric_estimates()
    all_b = fs_b.all_metric_estimates()
    rows: List[CompareCheckpointRow] = []
    comparable_count = 0
    same_setup = _same_setup(card_a, fs_a, card_b, fs_b)
    clear_changes: List[str] = []

    for cid in ("front_leg_brace", "trunk_whip", "side_bend", "shoulder_alignment", "runup_stride"):
        ca, cb = cp_map_a.get(cid), cp_map_b.get(cid)
        if ca is None or cb is None:
            continue
        cell_a = CompareSideCell(status=ca.status, status_label=ca.status_label, value_text=ca.value_text, range_text=ca.range_text,
                                 value=ca.value, ci_low=ca.ci_low, ci_high=ca.ci_high)
        cell_b = CompareSideCell(status=cb.status, status_label=cb.status_label, value_text=cb.value_text, range_text=cb.range_text,
                                 value=cb.value, ci_low=cb.ci_low, ci_high=cb.ci_high)
        ma, mb = all_a.get(ca.metric_key), all_b.get(cb.metric_key)
        if ca.status == "not_visible" or cb.status == "not_visible" or ca.metric_key != cb.metric_key or not _measured(ma) or not _measured(mb):
            rows.append(CompareCheckpointRow(checkpoint_id=cid, title=ca.title, a=cell_a, b=cell_b, difference="not_comparable",  # type: ignore[arg-type]
                                             difference_plain="Can't compare (not measured in both clips)"))
            continue
        comparable_count += 1
        _, _, kind = change_between(ma, mb, same_setup)  # type: ignore[arg-type]
        if kind == "not_comparable":
            comparable_count -= 1
            rows.append(CompareCheckpointRow(checkpoint_id=cid, title=ca.title, a=cell_a, b=cell_b, difference="not_comparable",  # type: ignore[arg-type]
                                             difference_plain="Can't compare (no uncertainty recorded for one clip)"))
            continue
        if kind == "clearly_higher":
            txt = f"Higher in the second ball ({ca.value_text} to {cb.value_text})"
            clear_changes.append(f"{ca.title.lower()} up ({ca.value_text} to {cb.value_text})")
        elif kind == "clearly_lower":
            txt = f"Lower in the second ball ({ca.value_text} to {cb.value_text})"
            clear_changes.append(f"{ca.title.lower()} down ({ca.value_text} to {cb.value_text})")
        else:
            txt = "No detectable change"
        rows.append(CompareCheckpointRow(checkpoint_id=cid, title=ca.title, a=cell_a, b=cell_b, difference=kind, difference_plain=txt))  # type: ignore[arg-type]

    caveats: List[str] = []
    if not fs_a.events.is_complete_delivery or not fs_b.events.is_complete_delivery:
        caveats.append("At least one clip did not contain a complete overhead release.")
    elif story_a.capture.view != story_b.capture.view:
        caveats.append(f"The first clip was {story_a.capture.view_label.lower()} and the second {story_b.capture.view_label.lower()}, so {comparable_count} of 5 checkpoints could be compared.")
    elif abs(story_a.capture.fps - story_b.capture.fps) >= 45.0:
        caveats.append(f"Frame rates differ ({story_a.capture.fps_label} and {story_b.capture.fps_label}), which widens the range on the slower clip.")

    if comparable_count == 0:
        summary = "These two clips do not share any measured checkpoints from matching camera angles."
    elif clear_changes:
        summary = "Real change beyond measurement noise: " + "; ".join(clear_changes) + "."
    else:
        summary = f"Across {comparable_count} comparable checkpoints, no detectable change."

    ext_specs = [
        ("release_height_m", "crease_tunnel"), ("peak_arm_angular_vel_dps", "kinematic_sequence"),
        ("seq_pelvis_to_thorax_lag_ms", "kinematic_sequence"), ("seq_thorax_to_arm_lag_ms", "kinematic_sequence"),
        ("front_leg_plant_angle_ffc_deg", "com_braking"), ("com_braking_delta_vx_mps", "com_braking"),
        ("com_vertical_sink_pct_stature", "com_braking"), ("head_coronal_angle_br_deg", "head_stability"),
        ("head_lateral_offset_from_ankle_br_pct_stature", "head_stability"), ("lead_arm_early_drop_pre_ffc_deg", "lead_arm"),
        ("lead_elbow_ribcage_flare_br_pct_stature", "lead_arm"), ("foot_plant_corridor_offset_cm", "crease_tunnel"),
        ("tempo_stride_duration_ms", "tempo_rhythm"), ("tempo_braking_to_br_ms", "tempo_rhythm"),
        ("arm_angle_release_deg", "crease_tunnel"), ("release_side_m", "crease_tunnel"), ("release_extension_m", "crease_tunnel"),
        ("bfc_to_ffc_ms", "tempo_rhythm"), ("ffc_to_br_ms", "tempo_rhythm"),
    ]
    ext_rows: List[CompareExtendedRow] = []
    for mk, grp in ext_specs:
        ma, mb = all_a.get(mk), all_b.get(mk)
        if ma is None and mb is None:
            continue
        ok_a = bool(fs_a.events.is_complete_delivery and _measured(ma))
        ok_b = bool(fs_b.events.is_complete_delivery and _measured(mb))

        def _cell(m: Optional[MetricEstimate], ok: bool, fs: BiomechanicalFactSheet) -> CompareSideCell:
            v = metric_status(m, fs) if ok else MetricVerdict(status="not_visible", reason="", reference=None)
            vt, rt = format_metric_display(m) if ok else (None, None)
            return CompareSideCell(status=v.status, status_label=_status_label_for(v.status, None) if ok else "Not Visible",  # type: ignore[arg-type]
                                   value_text=vt, range_text=rt, value=m.value if (ok and m) else None,
                                   ci_low=m.ci_low if (ok and m) else None, ci_high=m.ci_high if (ok and m) else None)

        cell_ma, cell_mb = _cell(ma, ok_a, fs_a), _cell(mb, ok_b, fs_b)
        title = _label(mk, ma or mb)
        unit = (ma or mb).unit  # type: ignore[union-attr]
        delta, half, kind = change_between(ma, mb, same_setup) if (ok_a and ok_b) else (0.0, 0.0, "not_comparable")  # type: ignore[arg-type]
        if kind == "not_comparable":
            ext_rows.append(CompareExtendedRow(metric_key=mk, group=grp, title=title, a=cell_ma, b=cell_mb, unit=unit,
                                               difference="not_comparable", difference_plain="Not measured in both clips"))
            continue
        plain = {"clearly_higher": f"Higher in the second ball ({cell_ma.value_text} to {cell_mb.value_text})",
                 "clearly_lower": f"Lower in the second ball ({cell_ma.value_text} to {cell_mb.value_text})",
                 "within_noise": "No detectable change"}[kind]
        ext_rows.append(CompareExtendedRow(
            metric_key=mk, group=grp, title=title, a=cell_ma, b=cell_mb, delta_value=round(delta, 2), delta_ci_half=round(half, 2),
            delta_text=_delta_text(delta, unit), unit=unit, difference=kind, difference_plain=plain,  # type: ignore[arg-type]
        ))

    return CompareStory(
        a=card_a, b=card_b, sync_moment="front_foot_plant", sync_frames={"a": sync_a, "b": sync_b},
        comparable=comparable_count > 0, summary=summary, caveat_plain=" ".join(caveats) if caveats else None,
        rows=rows, extended_rows=ext_rows,
    )


__all__: Sequence[str] = (
    "VerdictRule", "VerdictContext", "verdict", "rule_for", "evaluate_metric", "apply_verdicts", "metric_status",
    "build_cohort_comparisons", "classify_action_type", "sequence_from_peaks", "build_workload_guidance",
    "build_corrective_drills", "evaluate_repeatability", "build_fact_sheet", "build_coaching_story",
    "hydrate_coaching_story", "build_compare_story", "change_between", "format_metric_display",
)
