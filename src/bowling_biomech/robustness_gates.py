"""Real-world robustness gates applied to every metric before verdicts (RealVideoAudit F1, F5, F7, F8; Q17, Q20 to Q22).

One place, used by the studio recompute, the CLI (which runs the same recompute) and dual-view fusion through
`stage5_evaluator.build_fact_sheet`:

  1. Frame rate (F1, Q17). Time-derived metrics (angular velocities, speeds, durations; units deg/s, m/s, km/h,
     ms, s) scale one to one with the capture rate. When the rate was estimated from the bowler's motion their
     interval is widened by the rate's uncertainty (about +-25%) and the grade is capped at low; when the rate
     was typed or confirmed by the user but not verified, a small rate term is added and the grade is capped at
     moderate; when slow motion is suspected and the rate is still the file's playback rate, they are withheld
     with the reason "Frame rate not confirmed".
  2. Camera not calibrated (F5, Q20). With an unknown lens on a broadcast, zoomed or telephoto view, metric-scale
     quantities (m, cm, m/s, km/h) are withheld: a 55 deg default field of view is 3 to 10 times off there.
  3. Stature (F7, Q21). Bowling-wrist height at release below the bowler's height is not possible for an
     overhead release and is withheld as implausible.
  4. Physical bounds (F7, Q21). A value sitting on a physical limit (its interval was clamped there, e.g. a knee
     pinned at 180 deg after debiasing) is reported one-sided: `bound="lower"`, `bound_value=ci_low` ("at least"),
     or `bound="upper"`, `bound_value=ci_high` ("at most"), graded low.

Refusal and job messages (F8, Q22) name the real cause and the fix: `diagnose_refusal`. The capture check
(`build_capture_check`) summarises the clip for the UI.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Mapping, Optional, Tuple

from .schemas import (
    BiomechanicalFactSheet,
    CameraViewClass,
    CaptureCheck,
    CaptureCheckItem,
    CaptureUnlock,
    DeliveryEvents,
    MetricEstimate,
    ObservabilityGrade,
    PitchCalibration,
    StoryNotice,
    VideoAudit,
)
from .stage0_audit import CONFIRMED_FPS_REL_SIGMA, ESTIMATED_FPS_REL_SIGMA
from .stage3_release_profile import V6_PHYSICAL_BOUNDS
from .stage4_uncertainty import _clamp_ci

TIME_DERIVED_UNITS = {"deg/s", "m/s", "km/h", "kph", "ms", "s", "rad/s"}
METRIC_SCALE_UNITS = {"m", "cm", "m/s", "km/h", "kph"}
# Release hand (wrist) height: metres, and as a share of the bowler's height.
RELEASE_HEIGHT_M_KEYS = ("release_height_m", "release_hand_height_m")
RELEASE_HEIGHT_PCT_KEYS = ("release_height_pct_stature", "release_hand_height_pct_height")
# Bowling-wrist height at release below this share of stature is refused (RealVideoAudit fix 5).
MIN_RELEASE_HEIGHT_STATURE = 1.0
# Anchor events below this confidence, or clamped at a search boundary, are borderline.
BORDERLINE_EVENT_CONFIDENCE = 0.5
# Camera zoom over the clip (stage0 4-DOF motion check) that marks a zoomed view.
ZOOM_FRAC_TELEPHOTO = 0.06

FPS_NOT_CONFIRMED_REASON = (
    "Frame rate not confirmed: this looks like slow motion, and timing and speed depend on the rate it was filmed "
    "at. Tell us the frame rate to unlock this."
)
CAMERA_NOT_CALIBRATED_REASON = (
    "Camera not calibrated: this looks like a zoomed or broadcast view, so distances and speeds in metres cannot be "
    "measured. Mark the creases or stumps to calibrate it."
)
STATURE_IMPLAUSIBLE_REASON = (
    "Hand height at release came out below the bowler's height, which is not possible for an overhead release; the "
    "pose or the scale is off on this clip, so it is withheld."
)

SLOW_MOTION_PROMPT = "This looks like slow motion. What frame rate was it filmed at?"

_GRADE_ORDER = [ObservabilityGrade.HIGH, ObservabilityGrade.MODERATE, ObservabilityGrade.LOW]


def _cap_grade(grade: ObservabilityGrade, ceiling: ObservabilityGrade) -> ObservabilityGrade:
    if grade not in _GRADE_ORDER:
        return grade
    return _GRADE_ORDER[max(_GRADE_ORDER.index(grade), _GRADE_ORDER.index(ceiling))]


def _withhold(m: MetricEstimate, reason: str) -> MetricEstimate:
    return m.model_copy(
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


def is_time_derived(m: MetricEstimate) -> bool:
    return m.unit in TIME_DERIVED_UNITS


def fps_rel_sigma(audit: VideoAudit) -> float:
    """Relative 1-sigma error of the analysis frame rate implied by its provenance."""
    if audit.fps_status == "estimated":
        return ESTIMATED_FPS_REL_SIGMA
    if audit.fps_status == "confirmed":
        return CONFIRMED_FPS_REL_SIGMA
    return 0.0


def slow_motion_unconfirmed(audit: VideoAudit) -> bool:
    """The file plays at its container rate but its motion says it was filmed in slow motion."""
    est = audit.fps_estimate or {}
    return audit.fps_status == "container" and bool(est.get("slow_motion_suspected"))


def telephoto_suspected(cal: PitchCalibration) -> bool:
    """Broadcast, zoomed or long-lens view (the default 55 deg field of view is far off there)."""
    if cal.view_class == CameraViewClass.BROADCAST_ELEVATED:
        return True
    zoom = float((cal.camera_motion_metrics or {}).get("zoom_frac", 0.0) or 0.0)
    if zoom >= ZOOM_FRAC_TELEPHOTO:
        return True
    return bool(cal.is_panning_camera and float(cal.elevation_deg) >= 10.0)


def _widen_for_fps(m: MetricEstimate, rel: float, ceiling: ObservabilityGrade, label: str) -> MetricEstimate:
    assert m.value is not None and m.ci_low is not None and m.ci_high is not None
    v = float(m.value)
    extra = rel * abs(v)
    half_lo = math.hypot(v - float(m.ci_low), 1.96 * extra)
    half_hi = math.hypot(float(m.ci_high) - v, 1.96 * extra)
    lo, hi = v - half_lo, v + half_hi
    if float(m.ci_low) >= 0.0:
        lo = max(lo, 0.0)
    # Widening never passes a physical limit (P1-4): the canonical and v5 limits, then the release-profile limits.
    lo, hi = _clamp_ci(m.key, lo, hi)
    if m.key in V6_PHYSICAL_BOUNDS:
        lo_b, hi_b = V6_PHYSICAL_BOUNDS[m.key]
        lo, hi = min(max(lo, lo_b), hi_b), min(max(hi, lo_b), hi_b)
    lo, hi = min(round(lo, 2), round(v, 2)), max(round(hi, 2), round(v, 2))
    sig_total = math.hypot(float(m.sigma_total or 0.0), extra)
    sig_rand = math.hypot(float(m.sigma_random or 0.0), extra)
    return m.model_copy(
        update={
            "ci_low": lo,
            "ci_high": hi,
            "sigma_total": round(sig_total, 2),
            "sigma_random": round(sig_rand, 2),
            "observability": _cap_grade(m.observability, ceiling),
            "interval_basis": (m.interval_basis + " " if m.interval_basis else "") + label,
        }
    )


def _one_sided(m: MetricEstimate) -> MetricEstimate:
    """Report a value pinned on a physical limit as a one-sided bound."""
    if m.suppressed or m.value is None or m.ci_low is None or m.ci_high is None or m.bound is not None:
        return m
    v, lo, hi = float(m.value), float(m.ci_low), float(m.ci_high)
    tol = 1e-6 * max(1.0, abs(v))
    if hi - lo <= tol:
        return m
    if abs(v - hi) <= tol:
        side, bv = "lower", lo
    elif abs(v - lo) <= tol:
        side, bv = "upper", hi
    else:
        return m
    note = (
        f"The measurement sat on the physical limit ({v:g} {m.unit}), so only a one-sided value is reported: "
        + ("at least" if side == "lower" else "at most")
        + f" {bv:g} {m.unit}."
    )
    return m.model_copy(
        update={
            "value": bv,
            "bound": side,
            "bound_value": bv,
            "observability": _cap_grade(m.observability, ObservabilityGrade.LOW),
            "interval_basis": (m.interval_basis + " " if m.interval_basis else "") + note,
        }
    )


def gate_metric(
    m: MetricEstimate,
    audit: VideoAudit,
    cal: PitchCalibration,
    stature_m: Optional[float],
    pct_release_withheld: bool,
) -> MetricEstimate:
    if m.suppressed or m.value is None or m.observability == ObservabilityGrade.REFUSED:
        return m
    if is_time_derived(m):
        if slow_motion_unconfirmed(audit):
            return _withhold(m, FPS_NOT_CONFIRMED_REASON)
        if audit.fps_status == "estimated":
            est = audit.fps_estimate or {}
            m = _widen_for_fps(
                m,
                ESTIMATED_FPS_REL_SIGMA,
                ObservabilityGrade.LOW,
                f"Includes the frame-rate uncertainty: about {audit.fps:.0f} fps was estimated from the bowler's motion "
                f"(+-25%, confidence {float(est.get('confidence', 0.0)):.0%}); confirm the frame rate to narrow it.",
            )
        elif audit.fps_status == "confirmed":
            m = _widen_for_fps(
                m,
                CONFIRMED_FPS_REL_SIGMA,
                ObservabilityGrade.MODERATE,
                f"Includes a 2% frame-rate term: {audit.fps:.0f} fps was entered by the user and is not stored in the file.",
            )
    if m.unit in METRIC_SCALE_UNITS and (not cal.is_intrinsics_calibrated) and telephoto_suspected(cal):
        return _withhold(m, CAMERA_NOT_CALIBRATED_REASON)
    if m.key in RELEASE_HEIGHT_PCT_KEYS and float(m.value) < 100.0 * MIN_RELEASE_HEIGHT_STATURE:
        return _withhold(m, STATURE_IMPLAUSIBLE_REASON)
    if m.key in RELEASE_HEIGHT_M_KEYS:
        if pct_release_withheld or (stature_m is not None and float(m.value) < MIN_RELEASE_HEIGHT_STATURE * stature_m):
            return _withhold(m, STATURE_IMPLAUSIBLE_REASON)
    return _one_sided(m)


def apply_robustness_gates(
    metrics: Mapping[str, MetricEstimate],
    v5_metrics: Mapping[str, MetricEstimate],
    v6_metrics: Mapping[str, MetricEstimate],
    audit: VideoAudit,
    cal: PitchCalibration,
    stature_m: Optional[float] = None,
) -> Tuple[Dict[str, MetricEstimate], Dict[str, MetricEstimate], Dict[str, MetricEstimate]]:
    """Gate the canonical, v5 and v6 metric sets (see the module docstring)."""
    pct_low = any(
        (m is not None and not m.suppressed and m.value is not None and float(m.value) < 100.0 * MIN_RELEASE_HEIGHT_STATURE)
        for d in (v5_metrics, v6_metrics)
        for k, m in d.items()
        if k in RELEASE_HEIGHT_PCT_KEYS
    )
    out = []
    for d in (metrics, v5_metrics, v6_metrics):
        out.append({k: gate_metric(m, audit, cal, stature_m, pct_low) for k, m in d.items()})
    return out[0], out[1], out[2]


# ---------------------------------------------------------------------------------------------------------------
# Borderline events and limiters
# ---------------------------------------------------------------------------------------------------------------


def borderline_events(events: DeliveryEvents) -> List[str]:
    """Anchor events (back-foot landing, front-foot landing, release) with low confidence or a boundary clamp."""
    names = {"bfc": "back-foot landing", "ffc": "front-foot landing", "br": "release"}
    out = []
    for key in ("bfc", "ffc", "br"):
        ev = getattr(events, key)
        if ev.confidence < BORDERLINE_EVENT_CONFIDENCE or "boundary_clamped" in ev.detection_method:
            out.append(names[key])
    return out


def limiter_block_reason(audit: VideoAudit, events: DeliveryEvents) -> Optional[str]:
    """Plain reason to withhold limiters and drills on this ball, or None."""
    if audit.timebase_unreliable:
        return (
            "No drills from this ball: the video's timing is unreliable (repeated or retimed frames), so nothing here "
            "is solid enough to change your action on. Export the original video and film another ball."
        )
    weak = borderline_events(events)
    if weak:
        return (
            f"No drills from this ball: the {' and '.join(weak)} could not be placed with confidence, so the "
            "measurements tied to it are not solid enough to act on. Film the whole action in clear view."
        )
    return None


# ---------------------------------------------------------------------------------------------------------------
# Cause-specific refusal messages (F8, Q22)
# ---------------------------------------------------------------------------------------------------------------

REFUSAL_COPY: Dict[str, Tuple[str, str]] = {
    "slow_motion_unconfirmed": (
        SLOW_MOTION_PROMPT,
        "Pick the rate the phone recorded at (for example 120 or 240 fps) and we will analyse the clip again.",
    ),
    "repeated_frames": (
        "This file repeats frames: export the original video.",
        "Share the original file from the camera roll, not an edited, slowed-down or screen-recorded copy.",
    ),
    "camera_moved": (
        "The camera moved: use a tripod.",
        "Rest the phone on a tripod or a steady surface and keep it still through the delivery.",
    ),
    "no_release": (
        "We couldn't find the release: film the whole action from the run-up to the follow-through.",
        "Start recording three steps before the crease and stop two steps after the ball leaves the hand.",
    ),
    "bowler_too_small": (
        "The bowler is too small: move closer.",
        "Move the camera closer so the bowler fills at least a third of the frame height.",
    ),
}

# Camera excursion (pan or tilt as a share of the frame, stage0 4-DOF check) large enough to blame for a refusal.
CAMERA_MOVED_FRAC = 0.25


def refusal(code: str, message: Optional[str] = None, hint: Optional[str] = None) -> Dict[str, Optional[str]]:
    base_msg, base_hint = REFUSAL_COPY.get(code, (message or "", hint))
    return {"code": code, "message": message or base_msg, "hint": hint if hint is not None else base_hint}


def diagnose_refusal(
    audit: VideoAudit,
    cal: PitchCalibration,
    events: DeliveryEvents,
    tracking_gate: Optional[Mapping[str, Any]] = None,
    tracking_message: Optional[str] = None,
) -> Optional[Dict[str, Optional[str]]]:
    """`{code, message, hint}` for a ball that cannot be analysed, naming the real cause first, or None.

    Order: the tracking gate (lost bowler, bowler too small), unconfirmed slow motion, repeated frames, a moving
    camera, then no release found.
    """
    gate = dict(tracking_gate or {})
    if str(gate.get("status", "")) == "refused" or tracking_message:
        code = str(gate.get("code") or "lost_bowler")
        msg = str(gate.get("message") or tracking_message or "")
        hint = gate.get("user_hint") or None
        if code == "bowler_too_small":
            return refusal(code)
        return {"code": code, "message": msg or "We lost the bowler during the delivery: tap the bowler.", "hint": hint}
    if events.is_complete_delivery:
        return None
    if slow_motion_unconfirmed(audit):
        return refusal("slow_motion_unconfirmed")
    if audit.timebase_unreliable and audit.timebase_status == "edited_or_frozen":
        return refusal("repeated_frames")
    mm = cal.camera_motion_metrics or {}
    excursion = max(float(mm.get("pan_x_frac", 0.0) or 0.0), float(mm.get("tilt_y_frac", 0.0) or 0.0))
    if cal.is_panning_camera and excursion >= CAMERA_MOVED_FRAC:
        return refusal("camera_moved")
    return refusal("no_release")


def refusal_text(r: Mapping[str, Optional[str]]) -> str:
    msg = str(r.get("message") or "")
    hint = r.get("hint")
    return f"{msg} {hint}" if hint and hint not in msg else msg


def fps_prompt(audit: VideoAudit) -> Optional[Dict[str, Any]]:
    """Ask for the capture rate when slow motion is estimated or suspected and not yet confirmed."""
    est = audit.fps_estimate or {}
    if audit.fps_status == "estimated" or slow_motion_unconfirmed(audit):
        proposed = est.get("proposed_fps")
        cands = [c.get("fps") for c in est.get("candidates", []) if c.get("fps") is not None][:4]
        return {
            "message": SLOW_MOTION_PROMPT,
            "proposed_fps": proposed,
            "confidence": est.get("confidence"),
            "choices": [60, 120, 240, 480, 960],
            "likely": cands,
            "analysed_at_fps": round(float(audit.fps), 1),
            "status": audit.fps_status,
        }
    return None


def robustness_notices(fs: BiomechanicalFactSheet) -> List[StoryNotice]:
    """Story notices for the frame-rate prompt, a refusal cause and withheld drills."""
    out: List[StoryNotice] = []
    audit = fs.audit
    if audit.fps_status == "estimated":
        out.append(StoryNotice(
            id="fps_prompt", title=SLOW_MOTION_PROMPT,
            body=(
                f"We analysed it at about {audit.fps:.0f} fps, estimated from the bowler's motion. Timing and speed "
                "ranges include that uncertainty. Confirm the frame rate to narrow them."
            ),
        ))
    elif slow_motion_unconfirmed(audit):
        out.append(StoryNotice(
            id="fps_prompt", title=SLOW_MOTION_PROMPT,
            body="Timing and speed checks are withheld until you tell us the frame rate it was filmed at.",
        ))
    ref = (fs.metadata or {}).get("refusal")
    if isinstance(ref, dict) and ref.get("message") and ref.get("code") != "slow_motion_unconfirmed":
        out.append(StoryNotice(id=f"refusal_{ref.get('code')}", title=str(ref["message"]), body=str(ref.get("hint") or "")))
    block = (fs.metadata or {}).get("limiters_blocked")
    if isinstance(block, str) and block and fs.events.is_complete_delivery and fs.usable:
        # The stored reason is a standalone sentence that starts with the title; under the title, show only the cause.
        title = "No drills from this ball"
        body = block[len(title) + 2:] if block.startswith(f"{title}: ") else block
        out.append(StoryNotice(id="drills_withheld", title=title, body=body[:1].upper() + body[1:]))
    return out


# ---------------------------------------------------------------------------------------------------------------
# Capture check
# ---------------------------------------------------------------------------------------------------------------


def build_capture_check(fs: BiomechanicalFactSheet) -> CaptureCheck:
    """Per-clip capture check (spec 10.1): frame rate, repeated frames, bowler, camera, calibration, view, sharpness."""
    a, cal, ev = fs.audit, fs.calibration, fs.events
    checks: List[CaptureCheckItem] = []

    if slow_motion_unconfirmed(a):
        checks.append(CaptureCheckItem(id="frame_rate", label="Frame rate", status="fail",
                                       detail="This looks like slow motion, but the file does not say what rate it was filmed at.",
                                       fix=SLOW_MOTION_PROMPT))
    elif a.fps_status == "estimated":
        checks.append(CaptureCheckItem(id="frame_rate", label="Frame rate", status="warn",
                                       detail=f"About {a.fps:.0f} fps, estimated from the bowler's motion.",
                                       fix="Confirm the frame rate it was filmed at."))
    elif a.fps < 100.0:
        checks.append(CaptureCheckItem(id="frame_rate", label="Frame rate", status="warn",
                                       detail=f"{a.fps:.0f} fps: the arm moves too far between frames for timing checks.",
                                       fix="Film in slow motion, 120 to 240 fps."))
    else:
        src = {"metadata": "from the file", "confirmed": "as you entered it", "container": "from the file"}.get(a.fps_status, "")
        checks.append(CaptureCheckItem(id="frame_rate", label="Frame rate", status="pass", detail=f"{a.fps:.0f} fps {src}".strip()))

    if a.timebase_unreliable:
        checks.append(CaptureCheckItem(id="repeated_frames", label="Repeated frames", status="fail",
                                       detail=f"{a.held_frame_ratio:.0%} of frames repeat (longest run {a.longest_held_run_frames}).",
                                       fix=REFUSAL_COPY["repeated_frames"][1]))
    elif a.held_frame_ratio > 0.0:
        checks.append(CaptureCheckItem(id="repeated_frames", label="Repeated frames", status="warn",
                                       detail=f"{a.held_frame_ratio:.0%} repeated frames were dropped before analysis."))
    else:
        checks.append(CaptureCheckItem(id="repeated_frames", label="Repeated frames", status="pass", detail="No repeated frames."))

    gate = (fs.metadata or {}).get("tracking_gate") or {}
    ref = (fs.metadata or {}).get("refusal") or {}
    if ref.get("code") in ("lost_bowler", "bowler_too_small"):
        checks.append(CaptureCheckItem(id="bowler", label="Bowler in view", status="fail", detail=str(ref.get("message") or ""),
                                       fix=ref.get("hint")))
    else:
        h = gate.get("median_height_px") if isinstance(gate, dict) else None
        checks.append(CaptureCheckItem(id="bowler", label="Bowler in view", status="pass",
                                       detail=f"Tracked through the delivery (about {float(h):.0f} px tall)." if h else "Tracked through the delivery."))

    if ev.is_complete_delivery:
        checks.append(CaptureCheckItem(id="release", label="Whole action", status="pass", detail="Back-foot landing to release found."))
    else:
        checks.append(CaptureCheckItem(id="release", label="Whole action", status="fail", detail="No clear release was found.",
                                       fix=REFUSAL_COPY["no_release"][1]))

    if cal.is_panning_camera:
        checks.append(CaptureCheckItem(id="camera_motion", label="Steady camera", status="warn",
                                       detail="The camera moved during the clip, so distances and speeds on the ground are withheld.",
                                       fix=REFUSAL_COPY["camera_moved"][1]))
    else:
        checks.append(CaptureCheckItem(id="camera_motion", label="Steady camera", status="pass", detail="The camera stayed still."))

    if cal.is_metric_calibrated:
        checks.append(CaptureCheckItem(id="calibration", label="Pitch calibration", status="pass", detail="Calibrated from the pitch."))
    elif (not cal.is_intrinsics_calibrated) and telephoto_suspected(cal):
        checks.append(CaptureCheckItem(id="calibration", label="Pitch calibration", status="warn",
                                       detail="Camera not calibrated: a zoomed or broadcast view hides distances in metres.",
                                       fix="Mark four crease corners or stump bases."))
    else:
        checks.append(CaptureCheckItem(id="calibration", label="Pitch calibration", status="warn",
                                       detail="Not calibrated from the pitch; distances and speeds on the ground are withheld.",
                                       fix="Show both sets of stumps, or mark four crease corners or stump bases."))

    if cal.view_class == CameraViewClass.UNKNOWN:
        checks.append(CaptureCheckItem(id="view", label="Camera angle", status="warn", detail="The camera angle could not be worked out.",
                                       fix="Film side-on or from behind the bowler."))
    else:
        checks.append(CaptureCheckItem(id="view", label="Camera angle", status="pass", detail=cal.view_class.value.replace("_", " ")))

    blur_status = {"crisp": "pass", "moderate_blur": "warn"}.get(a.blur_grade, "fail")
    checks.append(CaptureCheckItem(id="sharpness", label="Sharpness", status=blur_status,  # type: ignore[arg-type]
                                   detail={"pass": "Sharp.", "warn": "Some motion blur."}.get(blur_status, "Heavy motion blur."),
                                   fix=None if blur_status == "pass" else "Film in good light so the shutter stays fast."))

    measured = sum(
        1 for k, m in fs.metrics.items()
        if k != "icc_elbow_legality_verdict" and not m.suppressed and m.value is not None
    )
    total = sum(1 for k in fs.metrics if k != "icc_elbow_legality_verdict")
    unlocks = [CaptureUnlock(label=c.title, how=c.actionable_recommendation) for c in fs.capture_upgrades]
    fails = sum(1 for c in checks if c.status == "fail")
    warns = sum(1 for c in checks if c.status == "warn")
    if not fs.usable or not ev.is_complete_delivery:
        grade = "unusable"
    elif fails or warns >= 3:
        grade = "rough"
    elif warns:
        grade = "fair"
    else:
        grade = "clear"
    return CaptureCheck(grade=grade, checks=checks, measured=measured if ev.is_complete_delivery and fs.usable else 0,  # type: ignore[arg-type]
                        total=total, unlocks=unlocks)
