"""Drill library (spec 10.3 `GET /api/drills`, 11.5 drills, UX U12).

One library feeds both the per-ball drill cards and the Train hub. Technique drills are suggested
only for measured limiters: a metric whose Stage 5 verdict is "watch" or "focus", on the side of
the reference band the drill addresses. General warm-up and conditioning drills (`general=True`)
are a separate group and are never presented as a fix for a measurement.

Evidence is stated honestly. Bowling drill evidence is thin (ResearchBowlingScience section 14):
no cricket trial isolates feedback; coaching can reduce shoulder counter-rotation by a few degrees;
a bowling harness gave no retained change; weighted balls add little speed and cost accuracy; no
trial shows any drill reduces back injuries. Cues favour outcomes and external focus, a general
motor-learning finding that has not been tested in fast bowling specifically.
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional, Tuple

EVIDENCE_THIN = (
    "Coaching practice; no controlled cricket trial has tested this drill. Cues use an external focus, which "
    "general motor-learning studies favour but fast-bowling studies have not tested."
)
EVIDENCE_SCR = (
    "Coaching changed shoulder counter-rotation in controlled studies (Ranson 2009, n=14; Elliott & Khangure 2002), "
    "and an 8-week exercise programme reduced it by 3.8 deg (95% CI 0.3 to 7.2) in a cluster trial (2020). A bowling "
    "harness changed it only while worn (Wallis 2002). No trial shows fewer back injuries."
)
EVIDENCE_RUNUP = (
    "Faster run-up speed is the best-supported speed factor (Worthington 2013a; Bhandurge 2024 review), but an "
    "individual best speed exists (Felton simulations) and no trial has tested run-up drills."
)
EVIDENCE_FRONT_LEG = (
    "A straighter front knee at release goes with faster balls in male cohorts (Worthington 2013a); one female "
    "cohort showed the opposite. The front leg works mainly eccentrically, so isolated knee strengthening is "
    "unlikely to create a brace on its own (Sensors 2026, n=18 juniors). No drill trial exists."
)
EVIDENCE_TRUNK = (
    "More upper-trunk flexion from landing to release goes with faster balls in males (Worthington 2013a) but not "
    "in females (Lyons 2023). An instruction to flex the lower trunk raised speed and slightly cost accuracy "
    "(Zhang 2011, n=8)."
)
EVIDENCE_STRIDE = (
    "Stride length is not related to ball speed in 6 of 7 studies, and longer strides went with lower accuracy "
    "(Spratford 2016, n=69). This drill aims at repeatability, not a target length."
)
EVIDENCE_SHORT_PITCH = (
    "Under-11 and under-13 bowlers were more accurate with less counter-rotation on 18 m pitches than on 20.12 m, "
    "with the same speed (Elliott 2005, n=37)."
)
EVIDENCE_INTENSITY = (
    "Bowling at 70 to 85% effort cut ground reaction forces more than it cut ball speed (McGrath 2022, n=20), and "
    "asking for 70% gave near-maximal speed at lower perceived effort (n=14)."
)
EVIDENCE_WARMUP = "General athletic preparation; no fast-bowling-specific trial. Modified-ball warm-ups had no acute effect (n=13)."


def _d(
    id: str,
    title: str,
    body_area: str,
    level: int,
    focus: Dict[str, str],
    steps: List[str],
    constraints: List[str],
    cues: List[str],
    exit_criterion: str,
    schematic: str,
    evidence: str,
    general: bool = False,
    caution: str = "Stop and see a physiotherapist or doctor if you feel pain while bowling, especially in the low back.",
) -> Dict[str, Any]:
    return {
        "id": id,
        "title": title,
        "body_area": body_area,
        "level": level,
        "focus_metric_keys": list(focus),
        "focus_side": dict(focus),
        "steps": steps,
        "constraints": constraints,
        "cues": cues,
        "exit_criterion": exit_criterion,
        "schematic": schematic,
        "evidence": evidence,
        "general": general,
        "caution": caution,
    }


# focus_side: "below" = suggested when the measured interval sits below the reference band,
# "above" = above it, "either" = on either side.
_DRILLS: Tuple[Dict[str, Any], ...] = (
    # ---------------- run-up ----------------
    _d("runup_build_markers", "Run-up build with speed markers", "run-up", 1,
       {"runup_speed_mps": "below", "com_ffc_speed_mps": "below"},
       ["Place three cones at your run-up start, halfway, and 5 m before the crease.",
        "Walk the run-up once, then jog it, then run it at 70% effort.",
        "Each rep, aim to be moving faster at the last cone than at the halfway cone.",
        "Bowl 6 balls at 70% and 6 at 85%, keeping the same start mark."],
       ["Same start mark every rep.", "No more than 12 balls in the set."],
       ["Run tall through the last cone.", "Build speed, do not sprint from the start."],
       "6 runs in a row where you pass the last cone faster than the halfway cone and land in the crease without chopping your stride.",
       "runup_cones", EVIDENCE_RUNUP),
    _d("runup_rhythm_count", "Run-up rhythm count", "run-up", 2,
       {"runup_speed_mps": "either", "tempo_stride_duration_ms": "either"},
       ["Count your run-up strides out loud on three walk-throughs.",
        "Run in with the same count, saying the last four strides.",
        "Film one rep side-on to check the count matches."],
       ["Same number of strides every rep."],
       ["Same count, same rhythm.", "Last four strides quickest."],
       "5 run-ups in a row with the same stride count and the same start mark.",
       "runup_rhythm", EVIDENCE_THIN),
    _d("runup_short_to_full", "Short to full run-up ladder", "run-up", 3,
       {"runup_speed_mps": "below"},
       ["Bowl 3 balls off 5 steps, 3 off half run-up, 3 off full run-up.",
        "Keep the same target and the same landing spot each time.",
        "Repeat the ladder twice."],
       ["9 balls per ladder, 2 ladders maximum.", "Rest 2 minutes between ladders."],
       ["Carry the run-up speed into the crease.", "Arrive at the crease ready to bowl, not braking."],
       "On the full run-up, 4 of 6 balls land in the target zone while you keep your full run-up speed.",
       "runup_ladder", EVIDENCE_RUNUP),
    # ---------------- front leg ----------------
    _d("front_leg_wall_block", "Front-leg block against a wall", "front leg", 1,
       {"front_knee_br_deg": "below", "front_knee_ffc_deg": "below"},
       ["Stand side-on, front foot 30 cm from a wall, bowling arm back.",
        "Step the front foot to a mark and push the front hip up and forward over it, as if bowling.",
        "Hold the finish for 2 seconds with the front leg tall."],
       ["No ball.", "10 slow reps, then 10 at bowling speed."],
       ["Stand tall over the front foot.", "Push the ground away with the front leg."],
       "8 reps in a row holding a tall front-leg finish for 2 seconds without stepping off the mark.",
       "front_leg_wall", EVIDENCE_FRONT_LEG),
    _d("front_leg_step_in_bowl", "Step-in bowling over a firm front leg", "front leg", 2,
       {"front_knee_br_deg": "below", "front_leg_plant_angle_ffc_deg": "either"},
       ["Start with the back foot on its mark and bowl from a single step-in.",
        "Aim at a target at good length.",
        "Film side-on at 120 fps or more every third ball."],
       ["Single step-in only.", "12 balls."],
       ["Land and stand tall.", "Throw the ball at the target past a tall front leg."],
       "6 step-in balls in a row hitting a 2 m target zone while holding your finish balanced for 1 second.",
       "front_leg_step_in", EVIDENCE_FRONT_LEG),
    _d("front_leg_eccentric_split", "Slow lowering split squats", "front leg", 2,
       {"front_knee_br_deg": "below", "front_knee_ffc_deg": "below"},
       ["Split stance, front foot on the floor.",
        "Lower for 3 seconds, pause 1 second, drive up in 1 second.",
        "3 sets of 6 per leg, twice a week, away from heavy bowling days."],
       ["Body weight first; add load only when all reps are smooth."],
       ["Slow down, quick up.", "Front knee over the toes, not caving in."],
       "3 sets of 6 slow reps per leg with no wobble and the front knee tracking over the toes.",
       "split_squat",
       "Strength work supports the eccentric front-leg role, but isolated strengthening is unlikely to change knee technique on its own (Sensors 2026). " + EVIDENCE_THIN),
    _d("front_leg_full_runup_finish", "Full run-up with a held finish", "front leg", 4,
       {"front_knee_br_deg": "below", "front_knee_change_deg": "below", "front_knee_change_ffc_br_deg": "below"},
       ["Bowl from your full run-up at 85% effort.",
        "After each ball, freeze in your finish for 2 seconds.",
        "Film side-on at 120 fps or more and check the front knee at release."],
       ["6 balls, then rest 3 minutes; 2 sets maximum."],
       ["Brace and climb.", "Finish tall, then follow through."],
       "Two filmed sets where the front knee at release reads inside or above the reference band on 4 of 6 balls.",
       "front_leg_full", EVIDENCE_FRONT_LEG),
    # ---------------- stride and landing ----------------
    _d("stride_marker_repeat", "Stride repeat with landing markers", "stride", 1,
       {"stride_length_pct_stature": "either", "front_leg_plant_angle_ffc_deg": "either"},
       ["Mark your usual back-foot spot and a 40 cm wide band where your front foot usually lands.",
        "Bowl 10 balls from a short run-up, aiming to land in the band each time.",
        "Note any balls where the front foot lands outside the band."],
       ["Short run-up.", "Flat markers only, never cones underfoot."],
       ["Land in the band.", "Same stride, same rhythm."],
       "8 of 10 front-foot landings inside the band.",
       "stride_band", EVIDENCE_STRIDE),
    _d("crease_landing_practice", "Front-foot landing behind the line", "stride", 2,
       {"front_heel_crease_margin_cm": "below"},
       ["Bowl from your full run-up with a painted popping crease.",
        "After each ball, a partner calls whether the heel landed behind the line.",
        "Adjust your start mark, not your stride, if you overstep."],
       ["12 balls."],
       ["Start mark sets the landing.", "Same stride every ball."],
       "12 balls in a row with the front heel behind the line, called by a partner.",
       "crease_line", EVIDENCE_THIN),
    # ---------------- trunk ----------------
    _d("trunk_chest_drive_medball", "Chest-drive medicine-ball throw", "trunk", 2,
       {"trunk_flexion_br_deg": "below", "trunk_flexion_ffc_deg": "either"},
       ["Hold a 2 to 3 kg ball overhead in your gather position.",
        "Step onto the front leg and throw the ball down at a target 3 m ahead.",
        "3 sets of 6."],
       ["Light ball only (2 to 3 kg).", "Speed over load."],
       ["Chest over the front knee.", "Throw it into the ground in front of you."],
       "3 sets of 6 throws hitting a 1 m target circle on at least 5 of 6 throws per set.",
       "medball_chest_drive", EVIDENCE_TRUNK),
    _d("trunk_target_bowl_low", "Bowl at a low target", "trunk", 3,
       {"trunk_flexion_br_deg": "below"},
       ["Place a target on the pitch at a good length.",
        "From a medium run-up, bowl aiming to finish with your chest pointing at the target.",
        "Film side-on every third ball."],
       ["12 balls.", "Accuracy matters more than speed."],
       ["Chest to the target.", "Bowl through the ball."],
       "6 balls in a row landing within 1 m of the target with a balanced finish.",
       "target_low", EVIDENCE_TRUNK),
    _d("trunk_side_control_plank", "Side plank with leg lift", "trunk", 1,
       {"thorax_lat_flex_br_deg": "above", "head_coronal_angle_br_deg": "above"},
       ["Side plank on the elbow, hips high.",
        "Lift the top leg slowly, hold 2 seconds, lower.",
        "3 sets of 25 seconds each side."],
       ["Stop if it causes back pain."],
       ["Long line from head to heels.", "Hips stay high."],
       "3 sets of 25 seconds each side with the hips held level, 2 sessions in a row.",
       "side_plank",
       "Builds side-trunk capacity. Fast bowlers naturally bend sideways at release (about 30 to 35 deg relative to the pelvis in elite cohorts); do not try to bowl with an upright spine. " + EVIDENCE_THIN),
    # ---------------- alignment ----------------
    _d("alignment_corridor_walkthrough", "Alignment corridor walk-through", "alignment", 1,
       {"shoulder_counter_rotation_deg": "above", "hip_shoulder_sep_bfc_deg": "either"},
       ["Lay two strips along the crease to make a 60 cm corridor.",
        "Walk through your action, landing the back foot in the corridor.",
        "At back-foot landing, keep hips and shoulders turning together towards the batter."],
       ["Walk-throughs and jog-throughs only.", "10 reps."],
       ["Hips and shoulders turn as one.", "Chest stays on the line to the target."],
       "8 of 10 filmed walk-throughs (from behind) where the shoulders do not turn back away from the batter after back-foot landing.",
       "alignment_corridor", EVIDENCE_SCR),
    _d("alignment_short_pitch", "Shorter pitch target bowling", "alignment", 2,
       {"shoulder_counter_rotation_deg": "above"},
       ["Set the stumps 2 m closer than your usual pitch (or use your age-group pitch length).",
        "Bowl 12 balls at a good-length target from a medium run-up.",
        "Film from behind every third ball."],
       ["12 balls.", "Juniors: use the age-group pitch length."],
       ["Bowl straight at the target.", "Run in, bowl, follow the ball."],
       "8 of 12 balls in the target zone with no extra effort.",
       "short_pitch", EVIDENCE_SHORT_PITCH),
    _d("alignment_back_foot_landing", "Back-foot landing freeze", "alignment", 2,
       {"shoulder_alignment_bfc_deg": "either", "pelvis_alignment_bfc_deg": "either"},
       ["From a short run-up, jump into your back-foot landing and freeze.",
        "A partner behind you checks that hips and shoulders point the same way.",
        "Then bowl from the frozen position."],
       ["10 reps."],
       ["Land balanced.", "Hips and shoulders matched."],
       "8 of 10 freezes where the partner sees hips and shoulders matched.",
       "bfc_freeze", EVIDENCE_SCR),
    # ---------------- arms ----------------
    _d("front_arm_target_pull", "Front arm reach and pull", "front arm", 1,
       {"lead_arm_early_drop_pre_ffc_deg": "above", "non_bowling_arm_elev_ffc_deg": "below"},
       ["From a standing gather, reach the front arm up towards the target.",
        "Pull it down to the hip as the bowling arm comes over.",
        "Progress to walk-throughs, then short run-up."],
       ["10 standing, 10 walking, 6 short run-up."],
       ["Reach high to the target.", "Pull it to your pocket."],
       "6 short run-up balls in a row with the front arm reaching the target line before landing.",
       "front_arm_pull", EVIDENCE_THIN),
    _d("bowling_arm_late_whip", "Hips first walk-through", "bowling arm", 2,
       {},
       ["Walk through your action, pausing at front-foot landing with the bowling hand still low behind the hip.",
        "From the pause, turn the hips, then the chest, then let the arm come over.",
        "Progress to a jog-through without the pause."],
       ["Walk and jog-throughs only.", "10 reps each."],
       ["Hips, chest, then arm.", "Let the arm come last."],
       "8 of 10 jog-throughs where a partner sees the arm come over after the chest turns.",
       "hips_first", "Lab studies report a hips-then-chest-then-arm order (Zhang 2011, n=8); no normal timing gaps exist. "
       "Timing between body segments can't be measured from video, so no measurement suggests this drill; pick it from the library. " + EVIDENCE_THIN,
       general=True),
    # ---------------- rhythm ----------------
    _d("rhythm_metronome", "Landing rhythm with a clap", "rhythm", 2,
       {"tempo_braking_to_br_ms": "either", "ffc_to_br_ms": "either", "bfc_to_ffc_ms": "either"},
       ["A partner claps at your back-foot landing and at release.",
        "Bowl 10 balls from a medium run-up, trying to keep the same gap between claps.",
        "Film at 120 fps or more to check the timing."],
       ["10 balls."],
       ["Same rhythm every ball.", "Land, then bowl."],
       "6 filmed balls in a row whose landing-to-release times fall within 20 ms of each other.",
       "rhythm_clap", EVIDENCE_THIN),
    _d("rhythm_70_percent", "Bowling at 70% effort", "rhythm", 1,
       {"com_br_speed_mps": "either", "com_ffc_speed_mps": "above"},
       ["Bowl 6 balls at a self-rated 70% effort.",
        "Then 6 at 85%.",
        "Compare accuracy and how hard each felt."],
       ["12 balls.", "Counts towards your weekly overs."],
       ["Smooth, not maximal.", "Same action, less effort."],
       "6 balls at 70% effort with 4 or more in the target zone.",
       "effort_70", EVIDENCE_INTENSITY),
    # ---------------- follow-through ----------------
    _d("follow_through_gate", "Follow-through gate", "follow-through", 1,
       {"follow_through_drift_deg": "either"},
       ["Place two flat markers 1 m apart, 2.5 m past the crease, off the danger area.",
        "After release, run through the gate on your first two steps.",
        "12 balls from a medium run-up."],
       ["Flat markers only, well clear of your landing."],
       ["Follow the ball.", "Run through the gate."],
       "10 of 12 follow-throughs through the gate.",
       "follow_gate", EVIDENCE_THIN),
    # ---------------- general warm-up and conditioning ----------------
    _d("warmup_dynamic_bowling", "Dynamic bowling warm-up", "warm-up", 1, {},
       ["5 minutes of jogging and skipping.",
        "Leg swings, walking lunges with a twist, arm circles: 10 each.",
        "3 build-up runs at 60%, 75% and 90%.",
        "6 balls from a short run-up before any full-effort bowling."],
       ["Before every bowling session."],
       ["Warm, then build up.", "No full-effort balls in the first 6."],
       "Complete the whole sequence before the first full run-up ball.",
       "warmup_dynamic", EVIDENCE_WARMUP, general=True),
    _d("warmup_shoulder_bands", "Shoulder band series", "warm-up", 1, {},
       ["Band pull-aparts, external rotations and overhead reaches: 12 each.",
        "Slow arm windmills both directions: 10 each."],
       ["Light band.", "Pain-free range only."],
       ["Slow and controlled."],
       "2 rounds with no pain.",
       "warmup_bands", EVIDENCE_WARMUP, general=True),
    _d("conditioning_hop_stick", "Hop and stick landings", "conditioning", 2, {},
       ["Hop forward on one leg and land holding still for 2 seconds.",
        "3 sets of 5 each leg, twice a week."],
       ["On a soft surface.", "Not on heavy bowling days."],
       ["Land quiet.", "Knee over toes."],
       "3 sets of 5 per leg with every landing held for 2 seconds.",
       "hop_stick", EVIDENCE_WARMUP, general=True),
    _d("conditioning_back_extensor_hold", "Back extensor endurance hold", "conditioning", 2, {},
       ["Lie face down over a bench or on the floor.",
        "Lift the chest slightly and hold with a straight line from head to hips.",
        "3 holds of 20 to 30 seconds."],
       ["Stop if it causes back pain."],
       ["Long spine.", "Breathe."],
       "3 holds of 30 seconds with good form.",
       "back_hold",
       "Low back-extensor endurance went with low back injury in one small adolescent study (Bayne 2016, n=25); no trial shows this exercise prevents injury. " + EVIDENCE_WARMUP,
       general=True),
    _d("conditioning_sprint_runs", "Short sprint runs", "conditioning", 3, {},
       ["4 to 6 sprints of 20 m with a walk back.",
        "Once a week, on a non-bowling day."],
       ["Fully warmed up first."],
       ["Tall and relaxed."],
       "6 sprints with even times (within 0.2 s of each other).",
       "sprints",
       "Faster bowlers had higher relative strength and sprint qualities in elite cohorts (cross-sectional; not a training trial). " + EVIDENCE_WARMUP,
       general=True),
)

_BY_ID: Dict[str, Dict[str, Any]] = {d["id"]: d for d in _DRILLS}


def list_drills() -> List[Dict[str, Any]]:
    """All drills, technique and general, in a stable order (GET /api/drills)."""
    return [dict(d) for d in _DRILLS]


def get_drill(drill_id: str) -> Optional[Dict[str, Any]]:
    d = _BY_ID.get(drill_id)
    return dict(d) if d is not None else None


def general_drills() -> List[Dict[str, Any]]:
    return [dict(d) for d in _DRILLS if d["general"]]


def drills_for_limiters(limiters: Iterable[Tuple[str, str]], max_drills: int = 3) -> List[Dict[str, Any]]:
    """Technique drills for measured limiters.

    `limiters` holds `(metric_key, side)` pairs, where side is "below" or "above" the reference
    band, for metrics whose verdict is watch or focus. Ordered by limiter priority, then drill level.
    """
    out: List[Dict[str, Any]] = []
    seen: set = set()
    for key, side in limiters:
        matches = [
            d for d in _DRILLS
            if not d["general"] and key in d["focus_side"] and d["focus_side"][key] in (side, "either")
        ]
        for d in sorted(matches, key=lambda x: x["level"]):
            if d["id"] in seen:
                continue
            seen.add(d["id"])
            out.append({**d, "for_metric_key": key})
            break
        if len(out) >= max_drills:
            break
    return out
