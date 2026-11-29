"""The action guide (Studio v7 spec 6.1 and 6.2): teaching content for the fast-bowling action, and the functions
that join it to one analysed ball.

Content rules:
- Six phases and fourteen checkpoints. Every metric key exists in the metric dictionary and every drill id in the
  drill library (tests enforce both). No checkpoint uses a refused key: the ICC elbow verdict is never taught,
  charted or set as a focus.
- Text is written from the repo's own sources (the research report, the v6 research landscape, the metric
  dictionary, the drill library evidence and the Stage 5 `why_it_matters` lines). Where studies disagree or found no
  link, the text says so. `strength: "convention"` marks coaching practice with no study behind it.
- Prose holds no digits, so it can never carry an ungrounded number. Numbers come only from a ball's measurements,
  formatted the way the copilot verifier accepts.

Status words are never decided here: every status is the Stage 5 verdict stored on the metric.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional, Tuple

import numpy as np

from .constants import FELTON_2019_CITATION, JOINT_IDX, SMPL24_JOINTS
from .drills_library import get_drill
from .metrics_dictionary import (
    ABRAHAM_2025,
    ALWAY_2021,
    BAYNE_2016,
    BHANDURGE_2024,
    FELTON_2015,
    FEROS_2024_SEX,
    KIELY_2021,
    KING_2016,
    LYONS_2023,
    PORTUS_2004,
    SCHAEFER_2020,
    SPRATFORD_2016,
    WORTHINGTON_2013A,
    ZHANG_2011,
    entry,
    reference_band,
)
from .robustness_gates import slow_motion_unconfirmed
from .schemas import BiomechanicalFactSheet, MetricEstimate
from .stage5_evaluator import (
    VerdictContext,
    format_metric_display,
    metric_status,
    rule_for,
)

SCHEMA_VERSION = "action_guide/1"

FELTON_2023 = "Felton et al. (2023), individual optimal technique in fast bowling (computer simulation), PubMed 37579606"
GLAZIER_WHEAT_2014 = "Glazier & Wheat (2014), individual fast-bowling technique and motor control (Sports Medicine)"

ICC_SENTENCE = "Elbow legality: not assessed. ICC rules need accredited 3D lab testing (at least 250 Hz optical motion capture)."
MEDICAL_SENTENCE = (
    "This guide describes movement, not a medical assessment. See a physiotherapist or doctor if you have pain."
)
NOTICES = [ICC_SENTENCE, MEDICAL_SENTENCE]

SELF_CHECK_ANSWERS = ("looks_right", "needs_work", "unsure")

EVENT_LABELS = {
    "runup": "Run-up",
    "bfc": "Back-foot landing",
    "ffc": "Front-foot landing",
    "br": "Release",
    "ft": "Follow-through",
}

# The SMPL-24 bone list the video overlay draws (web/src/features/workbench/stage/skeleton.ts).
_BONE_NAMES: Tuple[Tuple[str, str], ...] = (
    ("pelv", "lhip"), ("pelv", "rhip"), ("pelv", "spi1"), ("lhip", "lkne"), ("rhip", "rkne"), ("spi1", "spi2"),
    ("lkne", "lank"), ("rkne", "rank"), ("spi2", "spi3"), ("lank", "ltoe"), ("rank", "rtoe"), ("spi3", "neck"),
    ("spi3", "lcla"), ("spi3", "rcla"), ("neck", "head"), ("lcla", "lsho"), ("rcla", "rsho"), ("lsho", "lelb"),
    ("rsho", "relb"), ("lelb", "lwri"), ("relb", "rwri"), ("lwri", "lhan"), ("rwri", "rhan"),
)
BONES: List[List[int]] = [[JOINT_IDX[a], JOINT_IDX[b]] for a, b in _BONE_NAMES]
_LR_SWAP = {"l": "r", "r": "l"}
# Index of each joint's left/right partner (itself for centre joints such as the pelvis and spine).
_MIRROR_IDX: List[int] = [JOINT_IDX.get(_LR_SWAP.get(n[0], "") + n[1:], i) for i, n in enumerate(SMPL24_JOINTS)]

# ---------------------------------------------------------------------------------------------------------------
# Content
# ---------------------------------------------------------------------------------------------------------------

PHASES: Tuple[Dict[str, Any], ...] = (
    {"id": "runup", "order": 1, "title": "Run-up", "event": "runup",
     "summary": "The run-up builds the speed that the rest of the action uses."},
    {"id": "back_foot", "order": 2, "title": "Back-foot landing", "event": "bfc",
     "summary": "The back foot lands and the body lines up for the delivery stride."},
    {"id": "front_foot", "order": 3, "title": "Front-foot landing", "event": "ffc",
     "summary": "The front foot plants and starts to slow the body, so it can rotate over the front leg."},
    {"id": "release", "order": 4, "title": "Release", "event": "br",
     "summary": "The body rotates over a firm front leg and the ball leaves the hand."},
    {"id": "follow_through", "order": 5, "title": "Follow-through", "event": "ft",
     "summary": "After release the body keeps moving towards the target and slows down under control."},
    {"id": "rhythm", "order": 6, "title": "Rhythm", "event": "br",
     "summary": "The timing that links each moment, and the order in which the hips, chest and arm turn."},
)
_PHASE_BY_ID: Dict[str, Dict[str, Any]] = {p["id"]: p for p in PHASES}


def _cp(
    id: str,
    phase_id: str,
    event: str,
    title: str,
    one_liner: str,
    look_for: List[str],
    common_faults: List[Tuple[str, str]],
    self_check_question: str,
    why: str,
    strength: str,
    summary: str,
    sources: List[str],
    metric_keys: List[str],
    best_views: List[str],
    joint_roles: List[str],
    drill_ids: List[str],
) -> Dict[str, Any]:
    return {
        "id": id,
        "phase_id": phase_id,
        "event": event,
        "title": title,
        "one_liner": one_liner,
        "look_for": look_for,
        "common_faults": [{"title": t, "looks_like": l} for t, l in common_faults],
        "self_check_question": self_check_question,
        "why": why,
        "evidence": {"strength": strength, "summary": summary, "sources": sources},
        "metric_keys": metric_keys,
        "best_views": best_views,
        "joint_roles": joint_roles,
        "drill_ids": drill_ids,
    }


# Joint roles resolve per bowling arm: f_ front (non-bowling side) leg, r_ rear leg, b_ bowling arm, n_ other arm.
CHECKPOINTS: Tuple[Dict[str, Any], ...] = (
    _cp("runup_stride", "runup", "runup", "Run up with building speed",
        "A smooth run-up that gets quicker towards the crease and carries that speed into the delivery stride.",
        ["Speed builds through the run-up instead of a sprint from the start.",
         "The last few strides are the quickest.",
         "No stutter or chop just before the crease.",
         "The same start mark and stride count every ball."],
        [("Slowing into the crease", "The last strides get shorter and the body brakes before the jump."),
         ("Sprinting from the start", "Full speed early, then fading by the time you reach the crease.")],
        "Are you moving faster over your last few strides than at the start of your run-up?",
        "Build your speed through the run-up so you reach the crease at your quickest controlled pace. "
        "In the research a faster run-up went with faster balls more clearly than anything else, but each bowler has their own best speed.",
        "strong",
        "Run-up speed is the best-supported speed factor in elite male and female groups. Computer simulations "
        "point to a best speed for each bowler, and no trial has tested run-up drills.",
        [WORTHINGTON_2013A, BHANDURGE_2024, LYONS_2023, FELTON_2023],
        ["runup_speed_mps", "com_ffc_speed_mps"], ["side_on"],
        ["pelv", "r_kne", "f_kne", "r_ank", "f_ank"],
        ["runup_build_markers", "runup_rhythm_count", "runup_short_to_full"]),
    _cp("shoulder_alignment", "back_foot", "bfc", "Hips and shoulders in line",
        "At back-foot landing the hips and shoulders point the same way, then turn towards the batter together.",
        ["At back-foot landing the hips and shoulders point in the same direction.",
         "The shoulders do not twist back away from the batter after landing.",
         "The hips and chest turn towards the batter together."],
        [("Shoulders twist back", "After back-foot landing the chest turns away from the batter, then swings back."),
         ("Hips and shoulders split", "The hips face the batter while the shoulders stay side-on, or the other way round.")],
        "At back-foot landing, do your hips and shoulders point the same way?",
        "Keep your hips and shoulders pointing the same way at back-foot landing, then turn them together. "
        "A big twist back of the shoulders was once linked with back stress injuries, but a later study that followed "
        "elite bowlers found no link, so this describes your action and is not a warning.",
        "mixed",
        "An early study linked a mixed action with back stress fractures. A later study that followed elite bowlers "
        "found no link with shoulder counter-rotation, and published cut-offs disagree. Coaching changed "
        "counter-rotation by a few degrees in small studies; no trial shows fewer injuries.",
        [PORTUS_2004, ALWAY_2021, FEROS_2024_SEX, SCHAEFER_2020],
        ["shoulder_counter_rotation_deg", "shoulder_alignment_bfc_deg", "pelvis_alignment_bfc_deg", "hip_shoulder_sep_bfc_deg"],
        ["behind", "front_on"],
        ["lsho", "rsho", "lhip", "rhip"],
        ["alignment_back_foot_landing", "alignment_corridor_walkthrough", "alignment_short_pitch"]),
    _cp("front_arm_gather", "back_foot", "bfc", "Reach with the front arm",
        "The front arm reaches up towards the target in the gather, then pulls down as the bowling arm comes over.",
        ["The front arm reaches high towards the target before front-foot landing.",
         "It stays up until the front foot lands, rather than dropping early.",
         "It pulls down close to the body as the bowling arm comes over."],
        [("Front arm drops early", "The arm falls to the side before the front foot lands."),
         ("Front arm flies wide", "The arm swings out away from the body instead of pulling down.")],
        "Does your front arm reach towards the target and stay up until your front foot lands?",
        "Reach your front arm towards the target and keep it up until your front foot lands. "
        "This is coaching practice: no cricket study has tested whether the front arm changes speed, accuracy or injuries.",
        "convention",
        "Coaching practice. Lab work suggests the front arm steadies the body rather than acting as a pulling "
        "lever, but no cricket test of front-arm cues was found.",
        [],
        ["lead_arm_gather_peak_elev_deg", "non_bowling_arm_elev_ffc_deg", "lead_arm_early_drop_pre_ffc_deg"],
        ["side_on"],
        ["n_sho", "n_elb", "n_wri"],
        ["front_arm_target_pull"]),
    _cp("stride_length", "front_foot", "ffc", "A repeatable stride",
        "The distance from the back foot to the front foot in the delivery stride, kept the same ball after ball.",
        ["The front foot lands in about the same spot every ball.",
         "The stride feels balanced, not stretched or cramped.",
         "The front heel lands behind the popping crease."],
        [("Over-striding", "A very long last stride that leaves the body low and behind the front foot."),
         ("A different stride every ball", "The front foot lands in a new place each time.")],
        "Does your front foot land in about the same place each ball?",
        "Aim for the same stride every ball, not a longer one. "
        "Longer strides did not make bowlers faster in the research, and very long ones went with less accurate bowling.",
        "strong",
        "Stride length was not related to ball speed in six of seven studies. In one large group, longer strides "
        "went with lower accuracy.",
        [BHANDURGE_2024, SPRATFORD_2016, FELTON_2019_CITATION],
        ["stride_length_pct_stature", "foot_plant_corridor_offset_cm", "front_heel_crease_margin_cm"],
        ["side_on"],
        ["r_ank", "f_ank", "r_toe", "f_toe"],
        ["stride_marker_repeat", "crease_landing_practice"]),
    _cp("front_leg_landing", "front_foot", "ffc", "Front leg at landing",
        "How straight the front leg is, and how far ahead of the body it plants, as the front foot lands.",
        ["The front leg is fairly straight as the foot lands.",
         "The foot plants out in front of the body, not underneath it.",
         "The knee points down the pitch instead of caving inwards."],
        [("Landing on a bent knee", "The knee is already well bent as the foot touches down."),
         ("Foot lands under the body", "The front foot plants close in, so there is little to push against.")],
        "As your front foot lands, is your front leg fairly straight and planted out in front?",
        "Land with your front leg fairly straight and planted out in front of you. "
        "A straighter knee at landing went with faster balls in male studies and in one female study; the link for "
        "planting further ahead comes from one elite male group.",
        "limited",
        "A straighter knee at landing went with speed in a review of male studies and in one female study. The "
        "plant-angle link comes from one elite male group.",
        [BHANDURGE_2024, LYONS_2023, KING_2016, FELTON_2019_CITATION],
        ["front_knee_ffc_deg", "front_leg_plant_angle_ffc_deg"],
        ["side_on"],
        ["f_hip", "f_kne", "f_ank"],
        ["front_leg_wall_block", "front_leg_eccentric_split"]),
    _cp("stay_tall", "front_foot", "ffc", "Stay tall at landing",
        "The head and body stay up as the front foot lands, instead of sinking into the front leg.",
        ["The head stays at about the same height from landing to release.",
         "The body rises over the front leg rather than dropping into it.",
         "The eyes stay level and on the target."],
        [("Sinking into the front leg", "The hips and head drop as the front foot lands."),
         ("Head falling away", "The head tips off to the side before release.")],
        "From front-foot landing to release, does your head stay up rather than dropping?",
        "Stay tall as your front foot lands, so your body can turn over a firm front leg. "
        "This is coaching practice: no cricket study has tested head height as a speed or injury factor.",
        "convention",
        "Coaching practice. The research reviewed for this app found no cricket test of head height or head "
        "stability.",
        [],
        ["head_vertical_drop_ffc_to_br_pct_stature", "com_vertical_sink_pct_stature"],
        ["side_on"],
        ["head", "neck", "pelv"],
        ["front_leg_step_in_bowl"]),
    _cp("bowling_arm_back", "front_foot", "ffc", "Bowling arm still back at landing",
        "When the front foot lands, the bowling arm is still behind the body, ready to come over late.",
        ["At front-foot landing the bowling hand is still low and behind you.",
         "The arm comes over after the chest has started to turn.",
         "The arm swing is one smooth loop, with no pause at the top."],
        [("Arm early", "The bowling arm is already high at front-foot landing, so it comes over before the body turns.")],
        "When your front foot lands, is your bowling arm still behind you?",
        "Keep your bowling arm back as your front foot lands, so it comes over after your chest turns. "
        "One elite male group bowled faster with the arm further back but one female group showed the opposite, so "
        "treat it as something to look at, not a rule.",
        "mixed",
        "The arm-back link to speed comes from one elite male group and was reversed in one female group. Labs "
        "measure the arm against the trunk; this app measures it against vertical, which is not the same.",
        [WORTHINGTON_2013A, FELTON_2019_CITATION, FELTON_2015],
        ["delayed_arm_ffc_deg"],
        ["side_on"],
        ["b_sho", "b_elb", "b_wri"],
        ["bowling_arm_late_whip"]),
    _cp("front_leg_brace", "release", "br", "Brace the front leg",
        "The front leg stays firm and close to straight from landing to release.",
        ["At release the front leg is firm and close to straight.",
         "The knee does not keep bending after the foot lands.",
         "The body rotates over the front leg, which works like a post."],
        [("Collapsing knee", "The front knee keeps bending after landing, so the body sinks before release."),
         ("Running past the front leg", "The body carries on past the front foot before the ball is released.")],
        "At release, does your front leg stay firm and nearly straight?",
        "Keep your front leg firm and nearly straight from landing to release. "
        "A straighter front knee went with faster balls in elite men, results in women are mixed, and whether it "
        "changes the load on your back is not known.",
        "mixed",
        "A straighter front knee at release went with faster balls in elite males, with mixed results in females. "
        "The front leg mainly works by slowing the body, so knee strength work alone is unlikely to create a "
        "brace. No drill trial exists.",
        [WORTHINGTON_2013A, FELTON_2019_CITATION, FELTON_2015, LYONS_2023, PORTUS_2004],
        ["front_knee_br_deg", "front_knee_change_deg"],
        ["side_on"],
        ["f_hip", "f_kne", "f_ank"],
        ["front_leg_wall_block", "front_leg_step_in_bowl", "front_leg_full_runup_finish"]),
    _cp("trunk_whip", "release", "br", "Drive the chest forward",
        "The trunk bends forward over the front leg between front-foot landing and release.",
        ["The chest moves forward and down over the front knee.",
         "At release the trunk leans towards the batter, not upright or back.",
         "The chest finishes pointing at the target."],
        [("Staying upright", "The trunk stays tall and straight through release."),
         ("Leaning back", "The upper body leans away from the batter at release.")],
        "Between front-foot landing and release, does your chest drive forward over your front leg?",
        "Drive your chest forward and down over your front leg as you release. "
        "More forward bend went with faster balls in elite men but not in one female group.",
        "mixed",
        "Trunk bend over the front leg went with speed in males but not in one female group. A cue to bend the "
        "lower trunk raised speed with a small cost in accuracy in a small lab study. Markerless systems read "
        "trunk bend at release lower than lab markers, so the range on video is wide.",
        [WORTHINGTON_2013A, LYONS_2023, ZHANG_2011, ABRAHAM_2025],
        ["trunk_flexion_br_deg", "trunk_flexion_delta_deg", "trunk_flexion_ffc_deg"],
        ["side_on"],
        ["pelv", "spi2", "neck"],
        ["trunk_chest_drive_medball", "trunk_target_bowl_low"]),
    _cp("side_bend", "release", "br", "Side bend at release",
        "How far the trunk bends sideways, away from the bowling arm, as the ball is released.",
        ["The trunk tilts away from the bowling arm so the arm can come over high.",
         "The head stays close to above the front foot.",
         "The tilt looks controlled, not a sudden fall away."],
        [("Falling away", "The head and trunk drop sideways well outside the front foot.")],
        "At release, does your trunk tilt sideways in a controlled way, without falling away?",
        "Let your trunk tilt away from your bowling arm in a controlled way, so your arm can come over the top. "
        "Studies disagree on whether more or less bend matters for the back, so this is a description, not a risk measure.",
        "mixed",
        "Elite groups show a clear sideways bend at release. One study that followed adults found injured bowlers "
        "were less side-bent low in the spine; an adolescent study found injured bowlers more bent at the chest. "
        "Do not try to bowl with an upright spine.",
        [FEROS_2024_SEX, ALWAY_2021, BAYNE_2016],
        ["thorax_lat_flex_br_deg", "thorax_lat_flex_ffc_deg"],
        ["behind", "front_on"],
        ["lhip", "rhip", "pelv", "spi2", "neck"],
        ["trunk_side_control_plank"]),
    _cp("arm_path", "release", "br", "Arm path and release height",
        "The bowling arm swings up and over, and the ball leaves the hand high above the front foot.",
        ["The bowling arm comes over in one smooth arc.",
         "The hand is high at release, above or just outside the head.",
         "The release happens over a firm front leg."],
        [("Slinging round", "The arm comes round low and wide instead of up and over, when that is not your chosen style.")],
        "Does your arm come up and over, with the ball leaving your hand high?",
        "Let your arm swing up and over in one smooth arc; your release height mostly follows from your run-up, "
        "front leg and trunk. Arm angle differs a lot between good bowlers, so there is no single right height.",
        "limited",
        "Shoulder angle at release went with speed in elite groups, but it is a result of technique rather than "
        "something to coach on its own. This app measures the wrist, not the ball, so lab ball-height values do "
        "not apply. Good technique differs between bowlers.",
        [FELTON_2019_CITATION, GLAZIER_WHEAT_2014],
        ["release_height_m", "release_hand_height_pct_height", "arm_angle_release_deg"],
        ["behind", "side_on"],
        ["b_sho", "b_elb", "b_wri", "b_han"],
        []),
    _cp("follow_through_line", "follow_through", "ft", "Follow through towards the target",
        "After release the body keeps moving straight down the pitch towards the target.",
        ["The first steps after release go towards the target.",
         "The bowling arm finishes across the body.",
         "You stay balanced and run off the pitch, clear of the danger area."],
        [("Drifting sideways", "The body falls away to one side straight after release."),
         ("Stopping dead", "The body stops abruptly at release instead of following through.")],
        "Do your first steps after release go straight towards the target?",
        "Let your first steps after release carry you straight towards the target. "
        "This is coaching practice: no study in this app's research has tested follow-through direction.",
        "convention",
        "Coaching practice; no controlled cricket study has tested follow-through direction.",
        [],
        ["follow_through_drift_deg"],
        ["side_on"],
        ["pelv", "f_ank", "r_ank"],
        ["follow_through_gate"]),
    _cp("tempo", "rhythm", "ffc", "Steady tempo",
        "The time from back-foot landing to front-foot landing, and from front-foot landing to release.",
        ["The jump into the crease and the delivery stride feel like one rhythm.",
         "No pause or hang time at back-foot landing.",
         "The same rhythm ball after ball."],
        [("Hanging at the crease", "A pause at back-foot landing before the front leg comes through.")],
        "Does your action feel like one smooth rhythm from back-foot landing to release?",
        "Keep the same rhythm from back-foot landing to release, ball after ball. "
        "Elite men and women differ in these times, and no study shows a best tempo for one bowler.",
        "limited",
        "Elite phase times come from one male and one female lab group. A study of junior state bowlers looked at "
        "action time and ball speed. Timing needs slow-motion video at 120 fps or more.",
        [FELTON_2019_CITATION, KIELY_2021],
        ["bfc_to_ffc_ms", "ffc_to_br_ms"],
        ["side_on"],
        ["lank", "rank"],
        ["rhythm_metronome", "rhythm_70_percent", "runup_rhythm_count"]),
    _cp("sequence", "rhythm", "br", "Hips, then chest, then arm",
        "The hips turn first, then the chest, then the bowling arm whips over.",
        ["The hips start turning towards the batter before the chest.",
         "The chest turns before the arm comes over.",
         "The arm comes last, like the end of a whip."],
        [("Arm first", "The arm swings over before the hips and chest have turned."),
         ("Everything at once", "Hips, chest and arm all turn together, with no lead from the hips.")],
        "Do your hips turn first, then your chest, with your arm coming over last?",
        "Let your hips turn first, then your chest, with your arm coming over last. "
        "Lab studies report this order, but video cannot time body parts to the millisecond, so the app reports "
        "the order only when it is clear.",
        "limited",
        "One small lab study reported a hips, then chest, then arm order in fast bowlers. No normal timing gaps "
        "exist for fast bowling, so the app never reports the gaps themselves.",
        [ZHANG_2011],
        ["seq_pelvis_to_thorax_lag_ms", "seq_thorax_to_arm_lag_ms"],
        ["side_on"],
        ["lhip", "rhip", "lsho", "rsho", "b_elb", "b_wri"],
        ["bowling_arm_late_whip"]),
)
_CP_BY_ID: Dict[str, Dict[str, Any]] = {c["id"]: c for c in CHECKPOINTS}

# Short sentence subjects ("Your <subject> was ..."). Keys not listed use the dictionary's plain label.
SENTENCE_SUBJECTS: Dict[str, str] = {
    "runup_speed_mps": "run-up speed",
    "com_ffc_speed_mps": "body speed at front-foot landing",
    "shoulder_counter_rotation_deg": "shoulder counter-rotation",
    "shoulder_alignment_bfc_deg": "shoulder direction at back-foot landing",
    "pelvis_alignment_bfc_deg": "hip direction at back-foot landing",
    "hip_shoulder_sep_bfc_deg": "hip-to-shoulder twist at back-foot landing",
    "lead_arm_gather_peak_elev_deg": "front arm height in the gather",
    "non_bowling_arm_elev_ffc_deg": "front arm height at front-foot landing",
    "lead_arm_early_drop_pre_ffc_deg": "front arm drop before front-foot landing",
    "stride_length_pct_stature": "delivery stride",
    "foot_plant_corridor_offset_cm": "sideways gap between your landing spots",
    "front_heel_crease_margin_cm": "front heel gap to the popping crease",
    "front_knee_ffc_deg": "front knee at front-foot landing",
    "front_leg_plant_angle_ffc_deg": "front-leg plant angle",
    "head_vertical_drop_ffc_to_br_pct_stature": "head drop from landing to release",
    "com_vertical_sink_pct_stature": "body drop into the front leg",
    "delayed_arm_ffc_deg": "bowling arm behind vertical at front-foot landing",
    "front_knee_br_deg": "front knee at release",
    "front_knee_change_deg": "change in front knee angle from landing to release",
    "trunk_flexion_br_deg": "forward trunk lean at release",
    "trunk_flexion_delta_deg": "extra forward lean from landing to release",
    "trunk_flexion_ffc_deg": "forward trunk lean at front-foot landing",
    "thorax_lat_flex_br_deg": "side bend at release",
    "thorax_lat_flex_ffc_deg": "side bend at front-foot landing",
    "release_height_m": "wrist height at release",
    "release_hand_height_pct_height": "wrist height at release",
    "arm_angle_release_deg": "arm angle at release",
    "follow_through_drift_deg": "follow-through line",
    "bfc_to_ffc_ms": "time from back-foot to front-foot landing",
    "ffc_to_br_ms": "time from front-foot landing to release",
    "seq_pelvis_to_thorax_lag_ms": "gap from hip turn to chest turn",
    "seq_thorax_to_arm_lag_ms": "gap from chest turn to arm swing",
}

_STATUS_COUNT_WORDS: Dict[str, Tuple[str, str]] = {
    "strong": ("strong", "strong"),
    "on_track": ("on track", "on track"),
    "watch": ("to watch", "to watch"),
    "focus": ("needs focus", "need focus"),
    "uncertain": ("too uncertain to call", "too uncertain to call"),
    "no_reference": ("measured with no reference", "measured with no reference"),
    "not_visible": ("not measured on this clip", "not measured on this clip"),
}
STATUS_ORDER = ("strong", "on_track", "watch", "focus", "uncertain", "no_reference", "not_visible")

_SECTION_FOR_VIEW = {"side_on": "side_on", "behind": "behind", "front_on": "front_on", "fused": "dual"}
_VIEW_PHRASE = {"side_on": "side-on", "behind": "from behind the bowler", "front_on": "from in front", "fused": "with two phones"}


# ---------------------------------------------------------------------------------------------------------------
# Lookups
# ---------------------------------------------------------------------------------------------------------------


def get_checkpoint(checkpoint_id: str) -> Optional[Dict[str, Any]]:
    return _CP_BY_ID.get(checkpoint_id)


def get_phase(phase_id: str) -> Optional[Dict[str, Any]]:
    return _PHASE_BY_ID.get(phase_id)


def checkpoint_ids() -> List[str]:
    return [c["id"] for c in CHECKPOINTS]


def _resolve_roles(roles: List[str], right_arm: bool) -> List[int]:
    front, rear = ("l", "r") if right_arm else ("r", "l")
    bowl, other = ("r", "l") if right_arm else ("l", "r")
    out: List[int] = []
    for role in roles:
        prefix, rest = role[:2], role[2:]
        name = {"f_": front + rest, "r_": rear + rest, "b_": bowl + rest, "n_": other + rest}.get(prefix, role)
        idx = JOINT_IDX[name]
        if idx not in out:
            out.append(idx)
    return out


def checkpoint_payload(cp: Dict[str, Any], right_arm: bool) -> Dict[str, Any]:
    """The public checkpoint shape (spec 6.1): joint roles resolved to joint indices for this bowling arm."""
    out = {k: v for k, v in cp.items() if k != "joint_roles"}
    out["look_for"] = list(cp["look_for"])
    out["common_faults"] = [dict(f) for f in cp["common_faults"]]
    out["evidence"] = {**cp["evidence"], "sources": list(cp["evidence"]["sources"])}
    out["metric_keys"] = list(cp["metric_keys"])
    out["best_views"] = list(cp["best_views"])
    out["drill_ids"] = list(cp["drill_ids"])
    out["highlight_joints"] = _resolve_roles(cp["joint_roles"], right_arm)
    return out


def drill_cards(cp: Dict[str, Any]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for did in cp["drill_ids"]:
        d = get_drill(did)
        if d is not None:
            out.append({"id": d["id"], "title": d["title"], "level": d["level"], "body_area": d["body_area"]})
    return out


# ---------------------------------------------------------------------------------------------------------------
# Figures: the side-on reference archetype at each phase, as a 2D line drawing
# ---------------------------------------------------------------------------------------------------------------

_FIGURE_GROUND_Y = 0.94
_FIGURE_CACHE: Dict[str, Dict[str, Dict[str, Any]]] = {}


def _right_arm_figures() -> Dict[str, Dict[str, Any]]:
    from .archetypes import get_reference_archetypes
    from .schemas import BowlingArm

    model = next(a for a in get_reference_archetypes(BowlingArm.RIGHT) if a["id"] == "side_on_express")
    jw = np.asarray(model["joints3d_world_m"], dtype=np.float64)  # ground at y = 0, +x towards the batter
    n, fps, ev = int(model["num_frames"]), float(model["fps"]), model["events"]
    br = int(ev["br_frame"])
    frames = {
        "runup": int(ev["bfc_frame"]) - int(round(0.1 * fps)),
        "back_foot": int(ev["bfc_frame"]),
        "front_foot": int(ev["ffc_frame"]),
        "release": br,
        "follow_through": br + int(round(0.2 * fps)),
        "rhythm": br,
    }
    frames = {k: int(np.clip(v, 0, n - 1)) for k, v in frames.items()}
    poses = {k: jw[f, :, :2] for k, f in frames.items()}  # side-on: x along the pitch, y up
    max_h = max(float(np.nanmax(p[:, 1])) for p in poses.values())
    max_w = max(float(np.nanmax(p[:, 0]) - np.nanmin(p[:, 0])) for p in poses.values())
    scale = min((_FIGURE_GROUND_Y - 0.04) / max_h, 0.92 / max_w)
    out: Dict[str, Dict[str, Any]] = {}
    for pid, p in poses.items():
        cx = 0.5 * (float(np.nanmin(p[:, 0])) + float(np.nanmax(p[:, 0])))
        x = np.clip(0.5 + (p[:, 0] - cx) * scale, 0.0, 1.0)
        y = np.clip(_FIGURE_GROUND_Y - p[:, 1] * scale, 0.0, 1.0)
        out[pid] = {
            "joints2d": [[round(float(a), 4), round(float(b), 4)] for a, b in zip(x, y)],
            "bones": [list(b) for b in BONES],
            "ground_y": _FIGURE_GROUND_Y,
        }
    return out


def mirror_figure(fig: Dict[str, Any]) -> Dict[str, Any]:
    """Mirror left to right: x becomes 1 - x and every joint swaps with its left/right partner."""
    pts = fig["joints2d"]
    return {
        "joints2d": [[round(1.0 - pts[_MIRROR_IDX[i]][0], 4), pts[_MIRROR_IDX[i]][1]] for i in range(len(pts))],
        "bones": [list(b) for b in fig["bones"]],
        "ground_y": fig["ground_y"],
    }


def phase_figures(arm: str) -> Dict[str, Dict[str, Any]]:
    """One figure per phase for this bowling arm (memoised). Left-arm figures mirror the right-arm ones."""
    key = "left" if arm == "left" else "right"
    if key not in _FIGURE_CACHE:
        right = _FIGURE_CACHE.get("right") or _right_arm_figures()
        _FIGURE_CACHE["right"] = right
        if key == "left":
            _FIGURE_CACHE["left"] = {pid: mirror_figure(f) for pid, f in right.items()}
    return _FIGURE_CACHE[key]


def guide_content(arm: str) -> Dict[str, Any]:
    """The static guide (spec 6.1) without `latest`."""
    right_arm = arm != "left"
    figs = phase_figures(arm)
    phases = [
        {
            "id": p["id"], "order": p["order"], "title": p["title"], "summary": p["summary"], "event": p["event"],
            "figure": figs[p["id"]],
            "checkpoint_ids": [c["id"] for c in CHECKPOINTS if c["phase_id"] == p["id"]],
        }
        for p in PHASES
    ]
    return {
        "schema_version": SCHEMA_VERSION,
        "arm": "left" if arm == "left" else "right",
        "phases": phases,
        "checkpoints": [checkpoint_payload(c, right_arm) for c in CHECKPOINTS],
        "notices": list(NOTICES),
    }


# ---------------------------------------------------------------------------------------------------------------
# Joining the guide to one ball
# ---------------------------------------------------------------------------------------------------------------


def _measured(m: Optional[MetricEstimate]) -> bool:
    return m is not None and not m.suppressed and m.value is not None and m.ci_low is not None and m.ci_high is not None


def event_frame(fs: BiomechanicalFactSheet, event: str) -> Optional[int]:
    """Analysis frame of a guide event on this ball, inside the clip (None when the delivery is incomplete)."""
    ev = fs.events
    if not ev.is_complete_delivery:
        return None
    n = max(int(fs.audit.num_frames), 1)
    fps = max(float(fs.audit.fps), 1.0)
    bfc, br = int(ev.bfc.frame_idx), int(ev.br.frame_idx)
    if event == "runup":
        f = bfc - int(round(0.1 * fps))
        if ev.runup_start_frame is not None:
            f = max(f, int(ev.runup_start_frame))
    elif event == "bfc":
        f = bfc
    elif event == "ffc":
        f = int(ev.ffc.frame_idx)
    elif event == "br":
        f = br
    elif event == "ft":
        f = int(ev.ft_peak.frame_idx) if ev.ft_peak is not None else br + int(round(0.2 * fps))
    else:
        return None
    return int(min(max(f, 0), n - 1))


def _subject(key: str, m: MetricEstimate) -> str:
    s = SENTENCE_SUBJECTS.get(key)
    if s:
        return s
    label = m.plain_label or m.label or key
    return label[:1].lower() + label[1:]


def metric_sentence(key: str, m: Optional[MetricEstimate], fs: BiomechanicalFactSheet) -> Optional[str]:
    """Short plain sentence for a measured metric: value, likely range, and what the backend verdict means.

    Returns None when the metric is not measured. Cohort names and citations are left for `metric_detail`.
    """
    if not _measured(m):
        return None
    assert m is not None
    v = metric_status(m, fs)
    vt, rt = format_metric_display(m)
    if v.status == "not_visible" or vt is None or rt is None:
        return None
    lead = f"Your {_subject(key, m)} was {vt} (likely {rt})."
    rule = rule_for(key, VerdictContext())
    ref = v.reference
    if v.status == "strong":
        meaning = "That is past the typical range for elite bowlers, on the side that went with faster balls."
    elif v.status == "on_track":
        meaning = "That is inside the typical range for elite bowlers."
    elif v.status == "watch":
        below = ref is not None and ref.lo is not None and m.ci_high is not None and float(m.ci_high) < float(ref.lo)
        meaning = f"That is {'below' if below else 'above'} the typical range for elite bowlers. It describes a difference, not a fault."
    elif v.status == "focus":
        meaning = "That is well outside the typical range for elite bowlers, on the side that went with slower balls."
    elif v.status == "uncertain":
        if rule.sign_test:
            meaning = "The likely range includes no change, so it cannot be called either way."
        elif rule.min_fps is not None and float(fs.audit.fps) < rule.min_fps:
            meaning = "The frame rate of this clip is too low to call this timing."
        else:
            meaning = "The likely range crosses an edge of the typical range, so it is too uncertain to call."
    elif rule.sign_test:
        word = rule.positive_text if float(m.ci_low) > 0.0 else rule.negative_text  # type: ignore[arg-type]
        meaning = f"The whole likely range points one way: {word}. There is no published range to compare with."
    elif rule.outcome:
        meaning = "This is a result, not a technique check, so it gets no status."
    elif ref is not None and ref.definition_match == "different":
        meaning = "Published values measure something slightly different, so there is no status."
    elif reference_band(key, "male", None) is not None:
        meaning = "No checked reference range applies to you for this, so it is a measurement only."
    else:
        meaning = "No checked reference range exists for this, so it is a measurement only."
    return f"{lead} {meaning}"


def metric_detail(m: Optional[MetricEstimate], fs: BiomechanicalFactSheet) -> str:
    """The long reason behind "Evidence": the verdict reason with the cohort, and the source."""
    v = metric_status(m, fs)
    txt = v.reason
    if v.reference is not None and v.reference.source:
        txt = f"{txt} Source: {v.reference.source.rstrip('.')}."
    return txt


_VIEW_CLASS_TO_VIEW = {
    "side_on_right": "side_on", "side_on_left": "side_on", "rear_behind_bowler": "behind", "front_behind_batter": "front_on",
    "dual_view_fused": "fused", "open_side_45": "oblique", "broadcast_elevated": "oblique",
}
_SEEN_FROM = {
    "side_on": "from side-on", "behind": "from behind the bowler", "front_on": "from in front",
    "oblique": "from this angle", "unknown": "from this camera angle",
}
_FILM_FROM = {
    "side_on": "Film side-on, square to the popping crease.",
    "behind": "Film from behind the bowler, in line with the stumps.",
    "front_on": "Film from in front, in line with the stumps.",
}
_UNLOCK_TIMING = (
    "Edited slow motion or repeated frames made timing unreliable on this clip.",
    "Upload the original camera-roll clip without app slow-motion or freeze effects.",
)
_UNLOCK_SLOW = (
    "Normal-speed video moves too far between frames for this check.",
    "Switch the phone camera to slow motion (120 to 240 fps) in good light.",
)


def ball_view(fs: BiomechanicalFactSheet) -> str:
    """The clip's camera view: side_on, behind, front_on, oblique, fused or unknown."""
    return _VIEW_CLASS_TO_VIEW.get(fs.calibration.view_class.value, "unknown")


def _unlock_for(cp: Dict[str, Any], m: Optional[MetricEstimate], fs: BiomechanicalFactSheet) -> Tuple[str, Dict[str, str]]:
    """(reason sentence, unlock) for a checkpoint this ball did not measure, from the metric's own withheld reason.

    The reason and the advice fit the clip's view: a clip already filmed from one of the checkpoint's best views is
    never told to film from that view again, and a view is named as the problem only when it is not a best view.
    """
    raw = (m.suppression_reason or "").lower() if m is not None else ""
    view = ball_view(fs)
    best = [v for v in cp["best_views"] if v in _FILM_FROM] or ["side_on"]
    in_best = view == "fused" or view in best

    def has(*words: str) -> bool:
        return any(w in raw for w in words)

    if not fs.events.is_complete_delivery:
        reason, how, section = ("No clear overhead release was found in this clip.",
                                "Film the whole action, from three steps before the crease to two steps after release.", "framing")
    elif has("frame rate not confirmed"):
        reason, how, section = ("Timing and speed need the frame rate this slow-motion clip was filmed at.",
                                "Tell us the frame rate it was filmed at.", "fps")
    elif has("timebase", "timing is edited", "frozen", "freeze", "repeated frames", "irregular"):
        reason, how, section = (*_UNLOCK_TIMING, "fps")
    elif not in_best and has("azimuth", "cannot reliably resolve", "side-on camera", "edge-on", "camera angle", "uncertainty",
                             "reliability limit", "too wide"):
        reason, how, section = (f"This check cannot be seen clearly {_SEEN_FROM.get(view, _SEEN_FROM['unknown'])}.",
                                _FILM_FROM[best[0]], _SECTION_FOR_VIEW[best[0]])
    elif has("uncertainty", "reliability limit", "too wide"):
        reason, how, section = ("The likely range on this clip was too wide to be useful.",
                                "Film closer and in good light, from a steady tripod, with the whole body in frame.", "framing")
    elif has("effective rate", "high-velocity", "below about", "fps"):
        reason, how, section = (*_UNLOCK_SLOW, "fps")
    elif has("starts too late", "too late"):
        reason, how, section = ("The clip starts too late to see the run-up.", "Start filming a few strides before the crease.", "framing")
    elif has("anchor event", "cropped", "out of frame", "outside the camera frame", "missing", "visibility", "non-finite",
             "boundary", "not possible for an overhead release"):
        reason, how, section = ("A foot or body point was hidden or cut off at a key moment.",
                                "Step back so head to toe stays in frame from the run-up to the follow-through.", "framing")
    elif has("camera moved", "pan", "static camera", "calibrat", "world-grounded", "focal", "stumps"):
        reason, how, section = ("Distances and speeds need a steady camera and a marked pitch.",
                                "Rest the phone on a steady tripod with the creases and stumps in view.", "calibration")
    elif in_best:
        reason, how, section = ("This check could not be measured on this clip.",
                                "Film closer and in good light, from a steady tripod, with the whole body in frame.", "framing")
    else:
        reason, how, section = (f"This check cannot be seen clearly {_SEEN_FROM.get(view, _SEEN_FROM['unknown'])}.",
                                _FILM_FROM[best[0]], _SECTION_FOR_VIEW[best[0]])
    return reason, {"text": how, "film_guide_section": section}


def _sequence_unlock(fs: BiomechanicalFactSheet) -> Optional[Dict[str, str]]:
    """How to see the order of hips, chest and arm on the next clip (None when this clip showed it)."""
    ks = fs.kinematic_sequence
    if ks is not None and ks.verdict in ("proximal_to_distal", "out_of_order"):
        return None
    if ks is not None and ks.verdict == "order_not_resolvable":
        return {"text": "Film another ball the same way: the order shows only when the peaks are clearly apart.", "film_guide_section": "framing"}
    if fs.audit.timebase_unreliable:
        return {"text": _UNLOCK_TIMING[1], "film_guide_section": "fps"}
    if float(fs.audit.fps) < 100.0:
        return {"text": _UNLOCK_SLOW[1], "film_guide_section": "fps"}
    return {"text": "Film from an angle or with two phones, in slow motion.", "film_guide_section": "dual"}


def no_balls_unlock(cp: Dict[str, Any]) -> Dict[str, str]:
    view = cp["best_views"][0] if cp["best_views"] else "side_on"
    return {"text": f"Film a ball {_VIEW_PHRASE.get(view, 'side-on')} to see this.", "film_guide_section": _SECTION_FOR_VIEW.get(view, "side_on")}


def checkpoint_on_ball(cp: Dict[str, Any], fs: BiomechanicalFactSheet) -> Dict[str, Any]:
    """One checkpoint on one ball: the first measured metric of the checkpoint is the primary one.

    `state` is "measured" or "not_visible"; `status` is the Stage 5 verdict of the primary metric.
    """
    all_m = fs.all_metric_estimates()
    complete = bool(fs.events.is_complete_delivery)
    keys = list(cp["metric_keys"])
    primary = next((k for k in keys if complete and _measured(all_m.get(k))), None)
    supporting: List[Dict[str, Any]] = []
    for k in keys:
        if k == (primary or keys[0]):
            continue
        sm = all_m.get(k)
        if sm is None:
            continue
        ok = complete and _measured(sm)
        vt, rt = format_metric_display(sm) if ok else (None, None)
        supporting.append({
            "key": k,
            "label": sm.plain_label or sm.label,
            "state": "measured" if ok else "not_visible",
            "status": metric_status(sm, fs).status if ok else "not_visible",
            "value_text": vt,
            "range_text": rt,
            "sentence": metric_sentence(k, sm, fs) if ok else None,
        })
    if primary is not None:
        m = all_m[primary]
        return {
            "state": "measured", "status": metric_status(m, fs).status, "metric_key": primary, "metric": m,
            "supporting": supporting, "sentence": metric_sentence(primary, m, fs), "detail": metric_detail(m, fs),
            "unlock": None,
        }
    key0 = keys[0]
    m0 = all_m.get(key0)
    reason, unlock = _unlock_for(cp, m0, fs)
    sentence = f"Not measured on this clip. {reason}"
    detail = (m0.suppression_reason if (m0 is not None and m0.suppression_reason) else "Not measured on this clip.")
    ks = fs.kinematic_sequence
    if cp["id"] == "sequence":
        # The gaps are always withheld; only the order of the peaks is reported, by Stage 3 in its own words.
        sentence = ks.summary_plain if ks is not None else "Not measured on this clip. Video cannot time body parts to the millisecond."
        unlock = _sequence_unlock(fs)
    return {
        "state": "not_visible", "status": "not_visible", "metric_key": key0, "metric": m0, "supporting": supporting,
        "sentence": sentence, "detail": detail, "unlock": unlock,
    }


_NUMBER_WORDS = (
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
)


def number_word(n: int) -> str:
    return _NUMBER_WORDS[n] if 0 <= n < len(_NUMBER_WORDS) else str(n)


def counts_line(counts: Dict[str, int]) -> str:
    """Status counts written out in words, in status order ("Two on track, five too uncertain to call.")."""
    parts = [f"{number_word(n)} {_STATUS_COUNT_WORDS[s][0 if n == 1 else 1]}" for s in STATUS_ORDER if (n := counts.get(s, 0))]
    if not parts:
        return "Nothing was measured on this clip."
    line = ", ".join(parts) + "."
    return line[:1].upper() + line[1:]


_FILMED = {
    "side_on": "Filmed side-on", "behind": "Filmed from behind the bowler", "front_on": "Filmed from in front",
    "oblique": "Filmed from an angle", "fused": "Filmed with two phones", "unknown": "Filmed from an unclear angle",
}


def review_lead(counts: Dict[str, int], usable: bool = True) -> str:
    """The plain opening of the review, built only from the backend counts (no digits): a short first sentence the
    UI sets as the headline, then one more that says what to do with the review."""
    if not usable:
        return "This clip could not be analysed. The review has no checks to show."
    if counts.get("focus", 0) + counts.get("watch", 0) > 0:
        return "Some checks stand out on this ball. The review shows you which, one moment at a time."
    if counts.get("strong", 0) + counts.get("on_track", 0) > 0:
        return "The checks this clip could settle look fine. The rest need your own eye or a better clip."
    return (
        "This clip cannot settle any check on its own. That is normal for one phone clip, so use the review to "
        "judge each moment with your own eye."
    )


def capture_line(fs: BiomechanicalFactSheet) -> str:
    """How the ball was filmed, in plain words ("Filmed side-on at 240 fps."), plus one clause when the timing is
    edited or the slow-motion rate is unconfirmed (the story's own capture wording). The check count is left to the
    capture details. The rate is printed close enough to the clip's own (whole when within 0.2, else to one
    decimal) for the copilot verifier to ground it."""
    a = fs.audit
    f = float(a.fps)
    rate = f"{int(round(f))}" if abs(f - round(f)) <= 0.2 else f"{f:.1f}"
    if a.fps_status == "estimated":
        rate = f"about {rate}"
    line = f"{_FILMED[ball_view(fs)]} at {rate} fps."
    if a.timebase_unreliable:
        line += " This clip has repeated or retimed frames, so timing and speed checks were withheld."
    elif slow_motion_unconfirmed(a):
        line += " Timing and speed need the frame rate this slow-motion clip was filmed at."
    return line


def review_steps(
    fs: BiomechanicalFactSheet,
    right_arm: bool,
    frame_url_for: Callable[[int], Optional[str]],
    box_for: Callable[[int], Optional[List[float]]],
    self_checks: Dict[str, Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """One step per checkpoint, in the order the moments happen (ties keep the phase order)."""
    steps: List[Tuple[Tuple[int, int, int], Dict[str, Any]]] = []
    for i, cp in enumerate(CHECKPOINTS):
        ph = _PHASE_BY_ID[cp["phase_id"]]
        frame = event_frame(fs, cp["event"])
        res = checkpoint_on_ball(cp, fs)
        m: Optional[MetricEstimate] = res["metric"]
        step = {
            "checkpoint": checkpoint_payload(cp, right_arm),
            "phase": {"id": ph["id"], "title": ph["title"]},
            "moment": {"event": cp["event"], "label": EVENT_LABELS[cp["event"]], "frame_idx": frame},
            "state": res["state"],
            "status": res["status"],
            "metric": m.model_dump(mode="json") if (m is not None and res["state"] == "measured") else None,
            "supporting": res["supporting"],
            "sentence": res["sentence"],
            "detail": res["detail"],
            "unlock": res["unlock"],
            "frame_url": frame_url_for(frame) if frame is not None else None,
            "focus_box": box_for(frame) if frame is not None else None,
            "drills": drill_cards(cp),
            "self_check": self_checks.get(cp["id"]),
        }
        steps.append(((frame if frame is not None else 1 << 30, ph["order"], i), step))
    steps.sort(key=lambda t: t[0])
    return [s for _, s in steps]


def summary_counts(steps: List[Dict[str, Any]]) -> Dict[str, int]:
    counts = {s: 0 for s in STATUS_ORDER}
    for st in steps:
        counts[st["status"]] = counts.get(st["status"], 0) + 1
    return counts


def candidate_focus(steps: List[Dict[str, Any]]) -> Optional[Tuple[str, str]]:
    """(checkpoint_id, why) to suggest as a focus: a Focus verdict, then a Watch verdict, then a "Needs work" eye."""
    for status, why in (("focus", "measured_focus"), ("watch", "measured_watch")):
        for st in steps:
            if st["status"] == status:
                return st["checkpoint"]["id"], why
    for st in steps:
        sc = st.get("self_check") or {}
        if sc.get("answer") == "needs_work":
            return st["checkpoint"]["id"], "self_needs_work"
    return None


def nothing_flagged_body(steps: List[Dict[str, Any]], ball: str) -> str:
    """What to say when no check points to a focus. "Looks fine" is said only when the ball settled at least one
    check; a ball that settled none says so, because a wide range does not mean the action is fine.
    `ball` names the ball inside the sentence ("this ball", "your latest ball")."""
    choose = "Choose one part of the action to practise from Learn the action."
    if any(st["status"] in ("strong", "on_track") for st in steps):
        return f"The checks {ball} could settle look fine. {choose}"
    return f"{ball[:1].upper()}{ball[1:]} could not settle any check, so nothing is flagged. {choose}"
