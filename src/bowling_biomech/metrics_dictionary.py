"""Metric dictionary and reference bands for every metric the backend can emit (spec 10.3, 11.5).

One entry per metric key: what it measures, its sign convention, which camera views can measure it,
how its interval is formed, the literature accuracy floor (from Stage 4), when it is withheld, the
reference band (if a verified, definition-matched one exists), and citations. Stage 5 reads the
reference bands from here, so the dictionary served to the UI and the verdicts always agree.

Reference rules:
- Bands are mean plus or minus one SD of the cited cohort, copied from the paper's table.
- The male elite norm base is largely ONE cohort: Worthington 2013a/b, King 2016, Glazier &
  Worthington 2014 and the Felton 2018/2019 male group share the same 20 Loughborough bowlers.
  Bands that say "Felton 2018/2019" or "Worthington 2013" are that one group, not separate studies.
  (Felton 2018/2019 is one paper: J Sports Sci, online 2018, print 2019, 37(6):665-670.)
- Adult elite cohorts are never applied to juniors (no junior norm table with spreads by age band
  exists) and male cohorts are never applied to female bowlers.
- definition_match is "different" when our measurement is not the lab quantity; Stage 5 then
  returns no_reference, and the band is shown for context only.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from .constants import (
    COM_BRAKING_MIN_FPS,
    FELTON_2019_CITATION,
    FELTON_2019_FEMALE_BFC_FFC_MS,
    FELTON_2019_FEMALE_FFC_BR_MS,
    FELTON_2019_MALE_BFC_FFC_MS,
    FELTON_2019_MALE_FFC_BR_MS,
    HIGH_VELOCITY_MIN_FPS,
    STANDARD_VIDEO_MIN_FPS,
)
from .schemas import ReferenceBand

WORTHINGTON_2013A = (
    "Worthington, King & Ranson (2013), Relationships between fast bowling technique and ball release speed in "
    "cricket, Journal of Applied Biomechanics 29(1):78-84"
)
FEROS_2024_SEX = (
    "Feros et al. (2024), comparison of male and female elite pace bowling kinematics (Cricket Australia data), "
    "International Journal of Sports Science & Coaching, doi:10.1177/17479541241249814"
)
ALWAY_2021 = (
    "Alway, Felton, Brooke-Wavell, Peirce & King (2021), Cricket fast bowling technique and lumbar bone stress "
    "injury, Medicine & Science in Sports & Exercise 53(3):581-589"
)
ABRAHAM_2025 = (
    "Abraham, Feros & Fox (2025), Exploring the accuracy of OpenCap for three-dimensional analysis of cricket "
    "bowling, International Journal of Sports Science & Coaching 20(6)"
)
PORTUS_2004 = (
    "Portus, Mason, Elliott, Pfitzner & Done (2004), Technique factors related to ball release speed and trunk "
    "injuries in high performance cricket fast bowlers, Sports Biomechanics 3(2):263-284"
)
SCHAEFER_2020 = "Schaefer et al. (2020), action types and kinetics in junior fast bowlers (n=60), PubMed 32281483"
BAYNE_2016 = "Bayne et al. (2016), Journal of Science and Medicine in Sport 19(2) (adolescents, n=25)"
KING_2016 = "King, Worthington & Ranson (2016), Journal of Sports Sciences (front-foot plant and impulse), PubMed 26186222"
ZHANG_2011 = "Zhang et al. (2011), kinematic sequence in fast bowling (n=8), PubMed 21751857"
KIELY_2021 = "Kiely et al. (2021), action duration and ball speed in state U17/U19 bowlers (n=20), PubMed 34096462"
FELTON_2015 = "Felton et al. (2015), technique and ball release speed in female fast bowling (abstract)"
LYONS_2023 = "Lyons et al. (2023), female pace bowling kinematics and ball release speed (n=11)"
SPRATFORD_2016 = "Spratford et al. (2016), stride length and accuracy (n=69), via Bhandurge et al. (2024) review"
BHANDURGE_2024 = "Bhandurge et al. (2024), Applied Sciences 14(15):6752, doi:10.3390/app14156752"
WU_ISB = "Wu et al. (2002, 2005), ISB joint coordinate system recommendations, Journal of Biomechanics"
DE_LEVA_1996 = "de Leva (1996), Adjustments to Zatsiorsky-Seluyanov's segment inertia parameters, Journal of Biomechanics 29(9)"
STATCAST_ARM_ANGLE = "MLB Statcast arm angle convention (0 = horizontal, 90 = straight over the top)"
FULLTRACK_2024 = "Fulltrack AI line and length validation against 3D capture (836 deliveries), PubMed 39081093"
MCC_LAWS = "MCC Laws of Cricket (2017 Code), Laws 6 to 8"

MALE_COHORT_NOTE = (
    "Elite male, n=20, Loughborough (one cohort shared by Worthington 2013a/b, King 2016, Glazier & Worthington "
    "2014 and Felton 2018/2019)"
)


def _band(mean: float, sd: float, cohort: str, n: Optional[int], source: str, match: str) -> ReferenceBand:
    return ReferenceBand(
        lo=round(mean - sd, 2),
        hi=round(mean + sd, 2),
        mean=mean,
        sd=sd,
        cohort=cohort,
        n=n,
        source=source,
        definition_match=match,  # type: ignore[arg-type]
    )


# (male band, female band). Values copied from the source tables (Felton 2018/2019 Tables 1 and 2;
# Worthington 2013a Table 1; Feros 2024). See module docstring for the matching rules.
_REFERENCES: Dict[str, Tuple[Optional[ReferenceBand], Optional[ReferenceBand]]] = {
    "runup_speed_mps": (
        _band(5.79, 0.58, MALE_COHORT_NOTE + ", mean horizontal centre-of-mass speed over 60 ms before back-foot landing", 20, WORTHINGTON_2013A, "close"),
        _band(5.31, 0.46, "Elite female, n=20, horizontal centre-of-mass speed at back-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "front_knee_ffc_deg": (
        _band(164.1, 6.1, MALE_COHORT_NOTE + ", knee angle at front-foot landing", 20, FELTON_2019_CITATION, "close"),
        _band(166.7, 7.0, "Elite female, n=20, knee angle at front-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "front_knee_br_deg": (
        _band(167.3, 18.8, MALE_COHORT_NOTE + ", knee angle at ball release (range 120 to 186)", 20, FELTON_2019_CITATION, "close"),
        _band(172.5, 24.9, "Elite female, n=20, knee angle at ball release (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "stride_length_pct_stature": (
        _band(78.5, 7.2, MALE_COHORT_NOTE + ", ankle-to-ankle distance at front-foot landing, % of standing height", 20, FELTON_2019_CITATION, "close"),
        _band(76.3, 7.8, "Elite female, n=20, ankle-to-ankle distance at front-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "trunk_flexion_ffc_deg": (
        _band(-4.4, 4.59, MALE_COHORT_NOTE + ", whole-trunk orientation to vertical at front-foot landing (negative = leaning back)", 20, FELTON_2019_CITATION, "close"),
        _band(-2.05, 5.79, "Elite female, n=20, whole-trunk orientation at front-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "trunk_flexion_br_deg": (
        _band(41.7, 4.7, MALE_COHORT_NOTE + ", whole-trunk orientation to vertical at ball release", 20, FELTON_2019_CITATION, "close"),
        _band(43.0, 8.6, "Elite female, n=20, whole-trunk orientation at ball release (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "trunk_flexion_delta_deg": (
        _band(31.0, 8.3, MALE_COHORT_NOTE + ", upper-trunk flexion relative to the lower trunk from front-foot landing to release (a joint angle, not our whole-trunk tilt change)", 20, FELTON_2019_CITATION, "different"),
        _band(35.5, 7.3, "Elite female, n=20, upper-trunk flexion relative to the lower trunk (Felton 2018/2019; not our measure)", 20, FELTON_2019_CITATION, "different"),
    ),
    "thorax_lat_flex_br_deg": (
        _band(34.0, 7.9, "Elite male, n=54, Cricket Australia, thorax side bend relative to the pelvis at ball release", 54, FEROS_2024_SEX, "close"),
        _band(31.2, 10.0, "Elite female, n=19, Cricket Australia, thorax side bend relative to the pelvis at ball release", 19, FEROS_2024_SEX, "close"),
    ),
    "thorax_lat_flex_ffc_deg": (
        _band(7.4, 9.4, "Elite male, n=54, Cricket Australia, thorax side bend relative to the pelvis at front-foot FLAT (a later instant than front-foot landing)", 54, FEROS_2024_SEX, "different"),
        _band(-1.3, 7.8, "Elite female, n=19, Cricket Australia, at front-foot flat (a later instant than front-foot landing)", 19, FEROS_2024_SEX, "different"),
    ),
    "shoulder_alignment_bfc_deg": (
        _band(231.5, 13.7, MALE_COHORT_NOTE + ", shoulder orientation at back-foot landing (180 = side-on, 270 = front-on)", 20, FELTON_2019_CITATION, "close"),
        _band(233.5, 19.6, "Elite female, n=20, shoulder orientation at back-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "pelvis_alignment_bfc_deg": (
        _band(219.3, 14.9, MALE_COHORT_NOTE + ", pelvis orientation at back-foot landing (180 = side-on, 270 = front-on)", 20, FELTON_2019_CITATION, "close"),
        _band(219.6, 14.3, "Elite female, n=20, pelvis orientation at back-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "shoulder_counter_rotation_deg": (
        _band(36.4, 14.3, "Elite male, n=55, Cricket Australia, shoulder counter-rotation from back-foot landing to front-foot flat", 55, FEROS_2024_SEX, "close"),
        _band(27.5, 11.9, "Elite female, n=18, Cricket Australia, shoulder counter-rotation", 18, FEROS_2024_SEX, "close"),
    ),
    "hip_shoulder_sep_bfc_deg": (
        _band(12.2, 12.5, MALE_COHORT_NOTE + ", shoulder minus pelvis orientation at back-foot landing (our metric is pelvis minus shoulder, the opposite sign)", 20, FELTON_2019_CITATION, "different"),
        _band(13.9, 19.0, "Elite female, n=20 (Felton 2018/2019; opposite sign to our metric)", 20, FELTON_2019_CITATION, "different"),
    ),
    "max_hip_shoulder_sep_deg": (
        _band(39.6, 9.6, MALE_COHORT_NOTE + ", minimum pelvis-shoulder separation from front-foot landing to release (sign convention differs from our peak pelvis-minus-shoulder value)", 20, FELTON_2019_CITATION, "different"),
        _band(45.1, 13.4, "Elite female, n=20 (Felton 2018/2019; sign convention differs)", 20, FELTON_2019_CITATION, "different"),
    ),
    "delayed_arm_ffc_deg": (
        _band(331.2, 22.1, MALE_COHORT_NOTE + ", bowling shoulder angle (humerus relative to the trunk) at front-foot landing; our metric is the arm relative to vertical", 20, FELTON_2019_CITATION, "different"),
        _band(337.5, 17.2, "Elite female, n=20, bowling shoulder angle (humerus relative to the trunk; not our measure)", 20, FELTON_2019_CITATION, "different"),
    ),
    "rear_hip_bfc_deg": (
        _band(148.2, 11.9, MALE_COHORT_NOTE + ", 3D pelvis-to-thigh angle at back-foot landing; our metric is trunk-to-thigh", 20, FELTON_2019_CITATION, "different"),
        _band(146.8, 13.5, "Elite female, n=20, 3D pelvis-to-thigh angle (not our measure)", 20, FELTON_2019_CITATION, "different"),
    ),
    "front_leg_plant_angle_ffc_deg": (
        _band(33.8, 3.2, MALE_COHORT_NOTE + ", angle between vertical and the centre-of-mass to front-ankle line at front-foot landing (printed as -33.8 in the paper; we report the size)", 20, FELTON_2019_CITATION, "close"),
        _band(37.4, 2.8, "Elite female, n=20, centre-of-mass to front-ankle plant angle (Felton 2018/2019)", 20, FELTON_2019_CITATION, "close"),
    ),
    "com_ffc_speed_mps": (
        _band(5.23, 0.54, MALE_COHORT_NOTE + ", horizontal centre-of-mass speed at front-foot landing", 20, FELTON_2019_CITATION, "close"),
        _band(4.93, 0.48, "Elite female, n=20, horizontal centre-of-mass speed at front-foot landing", 20, FELTON_2019_CITATION, "close"),
    ),
    "com_br_speed_mps": (
        _band(3.69, 0.40, MALE_COHORT_NOTE + ", horizontal centre-of-mass speed at ball release", 20, FELTON_2019_CITATION, "close"),
        _band(3.36, 0.52, "Elite female, n=20, horizontal centre-of-mass speed at ball release", 20, FELTON_2019_CITATION, "close"),
    ),
}
for _k in ("tempo_stride_duration_ms", "bfc_to_ffc_ms"):
    _REFERENCES[_k] = (
        _band(FELTON_2019_MALE_BFC_FFC_MS[0], FELTON_2019_MALE_BFC_FFC_MS[1], MALE_COHORT_NOTE + ", back-foot landing to front-foot landing", 20, FELTON_2019_CITATION, "exact"),
        _band(FELTON_2019_FEMALE_BFC_FFC_MS[0], FELTON_2019_FEMALE_BFC_FFC_MS[1], "Elite female, n=20, back-foot landing to front-foot landing (Felton 2018/2019)", 20, FELTON_2019_CITATION, "exact"),
    )
for _k in ("tempo_braking_to_br_ms", "ffc_to_br_ms"):
    _REFERENCES[_k] = (
        _band(FELTON_2019_MALE_FFC_BR_MS[0], FELTON_2019_MALE_FFC_BR_MS[1], MALE_COHORT_NOTE + ", front-foot landing to ball release", 20, FELTON_2019_CITATION, "exact"),
        _band(FELTON_2019_FEMALE_FFC_BR_MS[0], FELTON_2019_FEMALE_FFC_BR_MS[1], "Elite female, n=20, front-foot landing to ball release (Felton 2018/2019)", 20, FELTON_2019_CITATION, "exact"),
    )

# Sourced direction for speed (+1: higher values went with faster ball speed in the cited cohort;
# -1: lower values; 0: no sourced direction). Used only to name "strong" and "focus" in the band
# rule; everything else is described relative to the band.
_SPEED_DIRECTION: Dict[str, Tuple[int, int]] = {
    "runup_speed_mps": (1, 1),  # Worthington 2013a (male); Lyons 2023, r = 0.75 (female)
    "front_knee_br_deg": (1, 0),  # Worthington 2013a (male); females conflict (Felton 2015 vs Lyons 2023)
    "front_knee_ffc_deg": (1, 1),  # Bhandurge 2024 review (male); Lyons 2023 (female, controlling for height)
}

# Minimum frame rate for a band verdict on timing metrics (spec 11.2: 120 fps or more).
VERDICT_MIN_FPS: Dict[str, float] = {
    "tempo_stride_duration_ms": 120.0,
    "tempo_braking_to_br_ms": 120.0,
    "bfc_to_ffc_ms": 120.0,
    "ffc_to_br_ms": 120.0,
}

# Keys whose value is an outcome rather than technique: a reference is shown for context only.
OUTCOME_KEYS = frozenset(
    {"ball_release_speed_kph", "ball_speed_kmh", "ball_avg_speed_kmh", "ball_length_from_stumps_m", "ball_line_from_middle_m"}
)


def reference_band(key: str, sex: str = "male", age_years: Optional[int] = None) -> Optional[ReferenceBand]:
    """Return the cohort band for this bowler, or None when no applicable band exists.

    Juniors (under 18) get None: the bands are adult elite cohorts. Female bowlers get the female
    band or None (male bands are never applied to women).
    """
    if age_years is not None and age_years < 18:
        return None
    pair = _REFERENCES.get(key)
    if pair is None:
        return None
    return pair[1] if str(sex or "male").lower().startswith("f") else pair[0]


def speed_direction(key: str, sex: str = "male") -> int:
    pair = _SPEED_DIRECTION.get(key)
    if pair is None:
        return 0
    return pair[1] if str(sex or "male").lower().startswith("f") else pair[0]


# ---------------------------------------------------------------------------------------------
# Dictionary entries
# ---------------------------------------------------------------------------------------------

_VIEWS_BY_PLANE: Dict[str, List[str]] = {
    "sagittal": ["side_on", "oblique", "fused"],
    "coronal": ["behind", "front_on", "fused"],
    "transverse": ["behind", "front_on", "oblique", "fused"],
    "metric_scale": ["side_on", "oblique", "fused"],
    "velocity_high": ["side_on", "oblique", "fused"],
    "release_plane": ["behind", "front_on", "fused"],
    "any_calibrated": ["side_on", "behind", "front_on", "oblique", "fused"],
    "ball": ["behind", "front_on"],
    "none": [],
}

_PHONE_NOTE_BY_PLANE: Dict[str, str] = {
    "sagittal": "Film side-on, square to the popping crease, about 8 to 12 m away, with the whole body in frame.",
    "coronal": "Film from directly behind the bowler, in line with the stumps, at about waist height.",
    "transverse": "A phone sees this twist only in projection. Behind or front-on views are best; even then expect wide ranges. An overhead view is what labs use.",
    "metric_scale": "Needs a steady tripod and a calibrated pitch: both sets of stumps or the creases visible, and no panning.",
    "velocity_high": "Needs slow motion (120 to 240 fps) from a steady side-on or angled tripod.",
    "release_plane": "Film from behind the bowler or from in front, in line with the stumps.",
    "any_calibrated": "Needs a calibrated pitch (stumps or creases visible) from a steady tripod.",
    "ball": "Film from behind the bowler with the far stumps visible; tap the bounce frame to place the ball.",
    "none": "Not measurable from phone video.",
}

_STD_SUPPRESSION = [
    "Withheld when the clip has no complete delivery (no clear overhead release).",
    "Withheld when the joints it needs leave the frame or are hidden.",
    "Withheld when the 95% range is too wide to be useful.",
]
_ANGLE_RULE = "Withheld when the camera angle cannot see this plane of movement."
_TIMEBASE_RULE = "Withheld when the video has repeated, retimed or variable-rate frames that make timing unreliable."
_SCALE_RULE = (
    "Withheld when the pitch is not calibrated, the camera pans, or the calibrated focal length disagrees with the "
    "pose model's focal length by more than 10%."
)
_FPS_RULE = "Withheld below about 100 fps, where the arm moves too far between frames."
_LAG_WITHHELD_RULE = (
    "Always withheld: timing between body segments can't be measured to the millisecond from video. "
    "Only the order of the peaks is reported, and only when their time ranges don't overlap."
)

SAME_SETUP_NOTE = (
    " Comparisons between balls from the same session and camera view use only the clip-specific part "
    "(sigma_random), because the shared accuracy floor cancels; absolute statements and cross-setup comparisons "
    "use the full interval."
)
INTERVAL_STAGE4 = (
    "Analytical propagation of pose, timing and calibration uncertainty, combined in quadrature with the "
    "literature accuracy floor for this metric family." + SAME_SETUP_NOTE
)
INTERVAL_V5 = INTERVAL_STAGE4
INTERVAL_V6 = "Set per metric by the geometry stage (see interval_basis on each value), including the accuracy floor." + SAME_SETUP_NOTE
INTERVAL_ISB = "Propagated from the marker-cluster position uncertainty on segment-defining marker differences." + SAME_SETUP_NOTE
INTERVAL_BALL = (
    "Frame quantisation at release and bounce (half a frame each), release timing, bounce ground resolution from "
    "the calibration, release position, and the range of drag coefficients (0.4 to 0.5)."
)
INTERVAL_REFUSED = "No interval: this check is permanently refused."

# Arm conventions shared by several entries.
CONV_ALIGN = (
    "180 = side-on, 270 = front-on (Worthington 2013a / Felton 2018/2019 convention). Left-arm bowlers are mirrored so "
    "both arms read on the same scale."
)
CONV_KNEE = "180 = straight leg; smaller = more bent. Front leg = left leg for right-arm bowlers, right leg for left-arm bowlers."
CONV_SIDE_BEND = "Positive = trunk bending towards the non-bowling side, for both arms."


def _e(
    key: str,
    label: str,
    plain_label: str,
    unit: str,
    phase: str,
    definition: str,
    convention: str,
    plane: str,
    min_fps: float,
    interval_method: str,
    suppression_extra: List[str],
    citations: List[str],
    moment: Optional[str],
    joints: Tuple[str, ...],
    phone_note: Optional[str] = None,
) -> Dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "plain_label": plain_label,
        "unit": unit,
        "phase": phase,
        "definition": definition,
        "convention": convention,
        "plane": plane,
        "views": list(_VIEWS_BY_PLANE[plane]),
        "min_fps": min_fps,
        "interval_method": interval_method,
        "suppression_rules": list(_STD_SUPPRESSION) + suppression_extra if plane != "none" else ["Always refused."],
        "citations": citations,
        "moment": moment,
        "joint_roles": list(joints),
        "phone_note": phone_note or _PHONE_NOTE_BY_PLANE[plane],
    }


# Joint roles (resolved per bowling arm by `joints_for`): f_ = front (non-bowling-side) leg,
# b_ = bowling-side arm, n_ = non-bowling arm, r_ = rear leg.
_ENTRIES: List[Dict[str, Any]] = [
    # ---- run-up ----
    _e("runup_speed_mps", "Run-up speed", "Run-up speed into the crease", "m/s", "runup",
       "Mean horizontal speed of the pelvis (or centre of mass on the refined v6 path) down the pitch over the last part of the run-up before back-foot landing.",
       "Positive = towards the batter.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_SCALE_RULE, _TIMEBASE_RULE], [WORTHINGTON_2013A, FELTON_2019_CITATION, BHANDURGE_2024], "bfc", ("pelv",)),
    _e("stride_length_pct_stature", "Delivery stride length", "Delivery stride length (% of height)", "% stature", "ffc",
       "Distance along the pitch from the back ankle at back-foot landing to the front ankle at front-foot landing, divided by standing height.",
       "Always positive.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_SCALE_RULE], [FELTON_2019_CITATION, BHANDURGE_2024, SPRATFORD_2016], "ffc", ("r_ank", "f_ank")),
    # ---- front leg ----
    _e("front_knee_ffc_deg", "Front knee at front-foot landing", "Front knee at front-foot landing", "deg", "ffc",
       "3D angle between thigh and shank of the front leg (hip, knee, ankle) at front-foot landing.",
       CONV_KNEE, "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_ANGLE_RULE], [FELTON_2019_CITATION, ABRAHAM_2025], "ffc", ("f_hip", "f_kne", "f_ank")),
    _e("front_knee_br_deg", "Front knee at release", "Front knee at ball release", "deg", "release",
       "3D angle between thigh and shank of the front leg (hip, knee, ankle) at ball release.",
       CONV_KNEE, "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_ANGLE_RULE], [FELTON_2019_CITATION, WORTHINGTON_2013A, ABRAHAM_2025], "br", ("f_hip", "f_kne", "f_ank")),
    _e("front_knee_change_deg", "Front knee change", "Front knee change, landing to release", "deg", "release",
       "Front knee angle at release minus front knee angle at front-foot landing.",
       "Positive = the knee straightened; negative = it bent. " + CONV_KNEE, "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FELTON_2019_CITATION, PORTUS_2004], "br", ("f_hip", "f_kne", "f_ank")),
    _e("front_knee_change_ffc_br_deg", "Front knee change (v6)", "Front knee change, landing to release", "deg", "release",
       "Knee angle at release minus knee angle at front-foot landing. Described as straightened or bent only when the interval excludes zero, otherwise held (no detectable change). No knee-technique category names are used until their thresholds are verified.",
       "Positive = straightened. " + CONV_KNEE, "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6,
       [_ANGLE_RULE], [FELTON_2019_CITATION, PORTUS_2004], "br", ("f_hip", "f_kne", "f_ank")),
    _e("front_leg_plant_angle_ffc_deg", "Front-leg plant angle", "Front-leg plant angle at landing", "deg", "ffc",
       "Angle between vertical and the line from the whole-body centre of mass to the front ankle, in the vertical plane along the pitch, at front-foot landing.",
       "Reported as a positive size (Felton 2018/2019 prints the same angle as negative). Alway 2021 uses a hip-to-ankle line instead (39 +/- 3 deg), which is a different definition.",
       "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [FELTON_2019_CITATION, ALWAY_2021, KING_2016], "ffc", ("f_hip", "f_kne", "f_ank")),
    # ---- trunk ----
    _e("trunk_flexion_ffc_deg", "Trunk forward lean at landing", "Whole-trunk forward lean at front-foot landing", "deg", "ffc",
       "Angle to vertical of the line from the hip centre to the neck, in the vertical plane along the pitch, at front-foot landing.",
       "Positive = leaning forward towards the batter; negative = leaning back.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FELTON_2019_CITATION, ABRAHAM_2025], "ffc", ("pelv", "spi2", "neck")),
    _e("trunk_flexion_br_deg", "Trunk forward lean at release", "Whole-trunk forward lean at ball release", "deg", "release",
       "Angle to vertical of the hip-centre to neck line, in the vertical plane along the pitch, at ball release. Three-camera markerless systems under-read trunk flexion at release by about 18 deg (Abraham 2025).",
       "Positive = leaning forward.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FELTON_2019_CITATION, ABRAHAM_2025], "br", ("pelv", "spi2", "neck")),
    _e("trunk_flexion_delta_deg", "Trunk forward lean change", "Change in whole-trunk forward lean, landing to release", "deg", "release",
       "Whole-trunk forward lean at release minus at front-foot landing. Labs report upper-trunk flexion relative to the lower trunk instead, which is a different quantity.",
       "Positive = more forward lean at release.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FELTON_2019_CITATION, WORTHINGTON_2013A, ABRAHAM_2025], "br", ("pelv", "spi2", "neck")),
    _e("thorax_lat_flex_ffc_deg", "Trunk side bend at landing", "Trunk side bend relative to the pelvis at front-foot landing", "deg", "ffc",
       "Sideways bend of the trunk relative to the pelvis frame at front-foot landing (joint-style angle).",
       CONV_SIDE_BEND, "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FEROS_2024_SEX, ALWAY_2021, ABRAHAM_2025], "ffc", ("lhip", "rhip", "pelv", "spi2", "neck")),
    _e("thorax_lat_flex_br_deg", "Trunk side bend at release", "Trunk side bend relative to the pelvis at ball release", "deg", "release",
       "Sideways bend of the trunk relative to the pelvis frame at ball release (joint-style angle). Not lumbar side flexion: Alway 2021 found injured adults were less side-flexed at the thoracolumbar level, while an adolescent study (Bayne 2016) found the opposite for whole-thorax tilt.",
       CONV_SIDE_BEND, "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FEROS_2024_SEX, ALWAY_2021, BAYNE_2016, ABRAHAM_2025], "br", ("lhip", "rhip", "pelv", "spi2", "neck")),
    _e("pelvic_drop_ffc_deg", "Pelvis tilt sideways at landing", "Hip line tilt at front-foot landing", "deg", "ffc",
       "Angle of the hip line to horizontal in the frontal plane at front-foot landing.",
       "Positive = rear hip higher than front hip.", "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_ANGLE_RULE], [], "ffc", ("lhip", "rhip", "pelv")),
    _e("rear_hip_bfc_deg", "Rear hip angle at back-foot landing", "Back-leg hip angle at back-foot landing (trunk to thigh)", "deg", "bfc",
       "3D angle between the trunk line and the rear thigh at back-foot landing. Labs measure the pelvis-to-thigh angle, which a phone cannot.",
       "180 = straight; smaller = more flexed.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [ALWAY_2021, FELTON_2019_CITATION], "bfc", ("r_hip", "r_kne", "neck")),
    # ---- alignment ----
    _e("shoulder_alignment_bfc_deg", "Shoulder alignment at back-foot landing", "Shoulder direction at back-foot landing", "deg", "bfc",
       "Direction of the line between the shoulders, projected onto the ground, at back-foot landing.",
       CONV_ALIGN, "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_ANGLE_RULE], [FELTON_2019_CITATION, FEROS_2024_SEX, SCHAEFER_2020], "bfc", ("lsho", "rsho")),
    _e("pelvis_alignment_bfc_deg", "Pelvis alignment at back-foot landing", "Hip direction at back-foot landing", "deg", "bfc",
       "Direction of the line between the hip joints, projected onto the ground, at back-foot landing.",
       CONV_ALIGN, "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_ANGLE_RULE], [FELTON_2019_CITATION], "bfc", ("lhip", "rhip")),
    _e("shoulder_counter_rotation_deg", "Shoulder counter-rotation", "Shoulder counter-rotation, back-foot to front-foot landing", "deg", "ffc",
       "Shoulder direction at back-foot landing minus the most side-on shoulder direction before front-foot landing. Descriptive only: no prospective link to back injury was found (Alway 2021), and published cut-offs for a 'mixed' action disagree (20, 30 or 40 deg).",
       "Positive = shoulders turned back towards side-on.", "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FEROS_2024_SEX, ALWAY_2021, PORTUS_2004, SCHAEFER_2020], "bfc", ("lsho", "rsho", "lhip", "rhip")),
    _e("hip_shoulder_sep_bfc_deg", "Hip-shoulder separation at back-foot landing", "Hip-to-shoulder twist at back-foot landing", "deg", "bfc",
       "Pelvis direction minus shoulder direction at back-foot landing.",
       "Positive = pelvis more open than the shoulders. Felton 2018/2019 reports shoulder minus pelvis (opposite sign).", "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FELTON_2019_CITATION, PORTUS_2004], "bfc", ("lsho", "rsho", "lhip", "rhip")),
    _e("max_hip_shoulder_sep_deg", "Peak hip-shoulder separation", "Largest hip-to-shoulder twist, back-foot landing to release", "deg", "ffc",
       "Largest pelvis-minus-shoulder direction difference between back-foot landing and release (10 Hz filtered).",
       "Positive = pelvis ahead of the shoulders.", "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE], [FELTON_2019_CITATION], "ffc", ("lsho", "rsho", "lhip", "rhip")),
    # ---- arms ----
    _e("delayed_arm_ffc_deg", "Bowling arm at front-foot landing", "Bowling arm behind vertical at front-foot landing", "deg", "ffc",
       "Angle of the bowling upper arm behind vertical at front-foot landing. Labs measure the humerus relative to the trunk instead.",
       "Larger = arm further back. Same scale for both arms.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_STAGE4,
       [_ANGLE_RULE, _TIMEBASE_RULE, _FPS_RULE], [WORTHINGTON_2013A, FELTON_2019_CITATION], "ffc", ("b_sho", "b_elb")),
    _e("non_bowling_arm_elev_ffc_deg", "Front arm height at landing", "Front (non-bowling) arm height at front-foot landing", "deg", "ffc",
       "Elevation of the non-bowling upper arm above horizontal at front-foot landing.",
       "Positive = above horizontal.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_ANGLE_RULE], [], "ffc", ("n_sho", "n_elb")),
    _e("peak_arm_angular_vel_dps", "Peak bowling-arm speed", "Peak bowling-arm swing speed", "deg/s", "release",
       "Peak 3D swing rate of the bowling upper arm between front-foot landing and release.",
       "Always positive.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_STAGE4,
       [_TIMEBASE_RULE, _FPS_RULE], [], "br", ("b_sho", "b_elb", "b_wri")),
    _e("arm_angle_release_deg", "Arm angle at release", "Arm angle at ball release", "deg", "release",
       "Angle between horizontal and the bowling shoulder-to-wrist line at release, in the plane facing the camera's line of sight down the pitch.",
       "0 = horizontal, 90 = vertical over the top (Statcast convention). Same scale for both arms.", "release_plane", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6,
       ["Withheld side-on: the release plane is seen edge-on."], [STATCAST_ARM_ANGLE], "br", ("b_sho", "b_elb", "b_wri")),
    # ---- release point ----
    _e("release_height_m", "Bowling-hand height at release (wrist)", "Bowling-hand height at release (wrist)", "m", "release",
       "Height of the bowling wrist above the local ground under the front foot at release. This is the wrist, not the ball, so ball-height norms do not apply.",
       "Metres above the ground.", "any_calibrated", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4, [_SCALE_RULE], [], "br", ("b_wri",)),
    _e("release_height_pct_stature", "Bowling-hand height at release (% of height)", "Bowling-hand height at release (wrist, % of height)", "% stature", "release",
       "Wrist height at release divided by estimated standing height. Wrist, not ball, so the 112.8% ball-height figure in Felton 2018/2019 does not apply.",
       "Percent of standing height.", "any_calibrated", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE], [], "br", ("b_wri",)),
    _e("release_hand_height_m", "Bowling-hand height at release (v6)", "Bowling-hand height at release (wrist)", "m", "release",
       "Bowling wrist height above the ground plane at release, from the calibrated pitch.",
       "Metres above the ground.", "any_calibrated", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6, [_SCALE_RULE], [], "br", ("b_wri",)),
    _e("release_hand_height_pct_height", "Bowling-hand height at release, % of height (v6)", "Bowling-hand height at release (% of height)", "% stature", "release",
       "Wrist height at release divided by the bowler's height from the profile, or an estimated height (the value says which).",
       "Percent of standing height.", "any_calibrated", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6, [_SCALE_RULE], [], "br", ("b_wri",)),
    _e("release_side_m", "Release side offset", "Release point across the pitch", "m", "release",
       "Sideways offset of the bowling wrist at release from the middle-stump line.",
       "Positive = bowler's right, looking down the pitch (same for both arms).", "release_plane", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6,
       [_SCALE_RULE], [], "br", ("b_wri",)),
    _e("release_extension_m", "Release extension", "Release point ahead of the front heel", "m", "release",
       "Distance along the pitch from the front heel (cast onto the ground) to the bowling wrist at release.",
       "Positive = wrist ahead of the heel.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6, [_SCALE_RULE], [], "br", ("f_ank", "b_wri")),
    _e("release_lateral_from_ankle_m", "Release width from front ankle", "Release point sideways from the front foot", "m", "release",
       "Sideways distance of the bowling hand from the front ankle at release.",
       "Positive = towards the bowling-arm side.", "release_plane", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [], [], "br", ("f_ank", "b_wri")),
    _e("release_lateral_from_stump_m", "Release offset from middle stump", "Release point across the pitch (v5)", "m", "release",
       "Sideways coordinate of the bowling hand at release from the middle stump.",
       "Positive = bowler's right looking down the pitch.", "release_plane", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE], [], "br", ("b_wri",)),
    _e("release_extension_past_crease_m", "Release ahead of popping crease", "Release point ahead of the popping crease", "m", "release",
       "Distance along the pitch of the bowling hand at release beyond the popping crease (1.22 m from the stumps).",
       "Positive = in front of the crease.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE], [MCC_LAWS], "br", ("b_wri",)),
    # ---- feet ----
    _e("front_heel_crease_margin_cm", "Front heel to popping crease", "Front heel behind the popping crease (practice estimate)", "cm", "ffc",
       "Distance from the front heel at landing back to the popping crease. A practice estimate, never an umpire's call.",
       "Positive = heel behind the line.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE], [MCC_LAWS], "ffc", ("f_ank", "f_toe")),
    _e("foot_plant_corridor_offset_cm", "Foot corridor", "Sideways gap between back-foot and front-foot landing spots", "cm", "ffc",
       "Sideways offset of the front foot at landing from the back foot at back-foot landing.",
       "Positive = front foot lands wider towards the non-bowling side ('open'); negative = across the back foot.", "release_plane", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5,
       [_SCALE_RULE], [], "ffc", ("lank", "rank")),
    _e("stride_alignment_angle_deg", "Stride direction", "Direction of the delivery stride", "deg", "ffc",
       "Angle of the back-ankle to front-ankle line relative to the pitch axis.",
       "Positive = towards the open side.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE], [], "ffc", ("lank", "rank")),
    _e("follow_through_drift_deg", "Follow-through direction", "Follow-through line down the pitch", "deg", "follow_through",
       "Angle of the pelvis path to the pitch axis over the first 250 ms after release.",
       "Positive = drifting towards the bowling-arm side.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_STAGE4,
       [_SCALE_RULE], [], "br", ("pelv",)),
    # ---- centre of mass ----
    _e("com_ffc_speed_mps", "Centre-of-mass speed at landing", "Body speed at front-foot landing", "m/s", "ffc",
       "Horizontal speed down the pitch of the whole-body centre of mass (14-segment model) at front-foot landing.",
       "Positive = towards the batter.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE, _TIMEBASE_RULE], [FELTON_2019_CITATION, DE_LEVA_1996], "ffc", ("pelv",)),
    _e("com_br_speed_mps", "Centre-of-mass speed at release", "Body speed at ball release", "m/s", "release",
       "Horizontal speed down the pitch of the whole-body centre of mass at release.",
       "Positive = towards the batter.", "metric_scale", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_SCALE_RULE, _TIMEBASE_RULE], [FELTON_2019_CITATION, DE_LEVA_1996], "br", ("pelv",)),
    _e("com_braking_delta_vx_mps", "Centre-of-mass slow-down", "Body slow-down from front-foot landing to release", "m/s", "release",
       "Centre-of-mass horizontal speed at front-foot landing minus at release. Physically a momentum change, not a force on the spine.",
       "Positive = slowed down.", "metric_scale", COM_BRAKING_MIN_FPS, INTERVAL_V5, [_SCALE_RULE, _TIMEBASE_RULE], [FELTON_2019_CITATION, KING_2016], "br", ("pelv", "f_ank")),
    _e("com_braking_efficiency_pct", "Centre-of-mass slow-down (%)", "Body slow-down as a share of landing speed", "%", "release",
       "Centre-of-mass slow-down divided by its speed at front-foot landing.",
       "Percent.", "metric_scale", COM_BRAKING_MIN_FPS, INTERVAL_V5, [_SCALE_RULE, _TIMEBASE_RULE], [], "br", ("pelv", "f_ank")),
    _e("com_vertical_sink_pct_stature", "Centre-of-mass drop", "Body drop from back-foot landing into the front-leg block", "% stature", "ffc",
       "Drop in centre-of-mass height from back-foot landing to its lowest point between front-foot landing and release, as % of height.",
       "Positive = lower.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [DE_LEVA_1996], "ffc", ("pelv",)),
    # ---- head ----
    _e("head_coronal_angle_br_deg", "Head-spine tilt at release", "Head and spine sideways tilt at ball release", "deg", "release",
       "Frontal-plane tilt of the pelvis-to-head line at release.",
       "Positive = towards the non-bowling side.", "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "br", ("pelv", "neck", "head")),
    _e("head_fall_away_ffc_to_br_deg", "Head sideways movement", "Extra sideways head tilt from landing to release", "deg", "release",
       "Change in the head-spine sideways tilt between front-foot landing and release.",
       "Positive = towards the non-bowling side.", "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "br", ("pelv", "neck", "head")),
    _e("head_lateral_offset_from_ankle_br_pct_stature", "Head offset from front foot (% of height)", "Head sideways from the front foot at release (% of height)", "% stature", "release",
       "Sideways distance of the head from the vertical line through the front ankle at release, as % of height.",
       "Positive = towards the non-bowling side.", "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "br", ("head", "f_ank")),
    _e("head_lateral_offset_from_ankle_br_cm", "Head offset from front foot (cm)", "Head sideways from the front foot at release", "cm", "release",
       "Sideways distance of the head from the vertical line through the front ankle at release.",
       "Positive = towards the non-bowling side.", "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE, _SCALE_RULE], [], "br", ("head", "f_ank")),
    _e("head_vertical_drop_ffc_to_br_pct_stature", "Head drop", "Head height drop from landing to release (% of height)", "% stature", "release",
       "Fall in head height between front-foot landing and release, as % of height.",
       "Positive = lower at release.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "br", ("head",)),
    # ---- lead arm ----
    _e("lead_arm_gather_peak_elev_deg", "Front arm peak height", "Front arm highest point in the gather", "deg", "bfc",
       "Highest elevation of the non-bowling upper arm above horizontal from just before back-foot landing to front-foot landing.",
       "90 = straight up.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "bfc", ("n_sho", "n_elb")),
    _e("lead_arm_early_drop_pre_ffc_deg", "Front arm drop before landing", "Front arm drop before front-foot landing", "deg", "ffc",
       "Drop in front-arm elevation from its gather peak to front-foot landing.",
       "Positive = arm lower at landing.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "ffc", ("n_sho", "n_elb")),
    _e("lead_arm_pulldown_peak_vel_dps", "Front arm pull-down speed", "Front arm pull-down speed", "deg/s", "release",
       "Peak downward swing rate of the non-bowling arm between front-foot landing and release.",
       "Always positive.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [], "br", ("n_sho", "n_elb")),
    _e("lead_elbow_ribcage_flare_br_pct_stature", "Front elbow width at release", "Front elbow away from the ribs at release (% of height)", "% stature", "release",
       "Sideways distance of the front elbow outside the shoulder-hip line at release, as % of height.",
       "Positive = outside the body line.", "coronal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_ANGLE_RULE], [], "br", ("n_sho", "n_elb")),
    # ---- kinematic sequence ----
    _e("seq_pelvis_peak_dps", "Peak pelvis turn speed", "Peak hip turn speed", "deg/s", "timing",
       "Peak 3D angular speed of the pelvis segment about its own long axis between back-foot landing and release.",
       "Always positive.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [ZHANG_2011], "ffc", ("lhip", "rhip", "pelv")),
    _e("seq_thorax_peak_dps", "Peak thorax turn speed", "Peak chest turn speed", "deg/s", "timing",
       "Peak 3D angular speed of the thorax segment about its own long axis between back-foot landing and release.",
       "Always positive.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [ZHANG_2011], "ffc", ("lsho", "rsho", "spi3")),
    _e("seq_arm_peak_dps", "Peak upper-arm swing speed", "Peak upper-arm swing speed", "deg/s", "timing",
       "Peak 3D swing rate of the bowling upper arm between front-foot landing and release.",
       "Always positive.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [ZHANG_2011], "br", ("b_sho", "b_elb")),
    _e("seq_wrist_whip_peak_dps", "Hand speed about the shoulder (peak)", "Hand speed about the shoulder (peak)", "deg/s", "timing",
       "Peak angular speed of the shoulder-to-hand line. With a straight arm this is the same lever as the upper arm.",
       "Always positive.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [], "br", ("b_sho", "b_wri", "b_han")),
    _e("seq_pelvis_to_thorax_lag_ms", "Hip-to-chest peak gap", "Time from peak hip turn to peak chest turn", "ms", "timing",
       "Time of peak thorax turn speed minus time of peak pelvis turn speed.",
       "Positive = hips peak first. No published normal values with spreads exist for fast bowling.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5,
       [_LAG_WITHHELD_RULE, _TIMEBASE_RULE, _FPS_RULE], [ZHANG_2011], "ffc", ("lhip", "rhip", "lsho", "rsho")),
    _e("seq_thorax_to_arm_lag_ms", "Chest-to-arm peak gap", "Time from peak chest turn to peak arm swing", "ms", "timing",
       "Time of peak upper-arm swing speed minus time of peak thorax turn speed.",
       "Positive = chest peaks first.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_LAG_WITHHELD_RULE, _TIMEBASE_RULE, _FPS_RULE], [ZHANG_2011], "br", ("lsho", "rsho", "b_elb")),
    _e("seq_arm_to_wrist_lag_ms", "Arm-to-hand peak gap", "Time from peak arm swing to peak hand speed", "ms", "timing",
       "Time of peak hand speed about the shoulder minus time of peak upper-arm swing.",
       "Positive = arm peaks first.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5,
       [_LAG_WITHHELD_RULE, _TIMEBASE_RULE, _FPS_RULE], [], "br", ("b_elb", "b_wri")),
    _e("seq_whip_gain_arm_over_thorax", "Arm-over-chest speed ratio", "Peak arm swing speed divided by peak chest turn speed", "ratio", "timing",
       "Peak upper-arm swing speed divided by peak thorax turn speed.",
       "Unitless.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [], "br", ("lsho", "rsho", "b_elb")),
    _e("seq_pelvis_braking_decel_pct", "Hip turn slow-down before release", "Hip turn slow-down from its peak to release", "%", "timing",
       "Drop in pelvis turn speed from its peak to release, as a percentage of the peak.",
       "Percent.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [], "br", ("lhip", "rhip", "pelv")),
    # ---- phase timing ----
    _e("tempo_stride_duration_ms", "Back-foot to front-foot time", "Time from back-foot landing to front-foot landing", "ms", "timing",
       "Elapsed time between back-foot landing and front-foot landing.",
       "Milliseconds.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE], [FELTON_2019_CITATION], "bfc", ("lank", "rank")),
    _e("tempo_braking_to_br_ms", "Front-foot to release time", "Time from front-foot landing to ball release", "ms", "timing",
       "Elapsed time between front-foot landing and ball release.",
       "Milliseconds.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE], [FELTON_2019_CITATION, KIELY_2021], "ffc", ("f_ank", "b_wri")),
    _e("tempo_uah_to_br_whip_ms", "Arm-horizontal to release time", "Time from bowling arm horizontal to release", "ms", "timing",
       "Elapsed time from the bowling upper arm passing horizontal to ball release.",
       "Milliseconds.", "velocity_high", HIGH_VELOCITY_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE, _FPS_RULE], [], "br", ("b_sho", "b_elb")),
    _e("tempo_gather_to_whip_ratio", "Stride-to-release time ratio", "Back-foot-to-front-foot time divided by front-foot-to-release time", "ratio", "timing",
       "Stride duration divided by the front-foot-to-release duration. No published spread exists for this ratio (Felton 2018/2019 reports only the two durations).",
       "Unitless.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V5, [_TIMEBASE_RULE], [FELTON_2019_CITATION], "ffc", ("lank", "rank")),
    _e("bfc_to_ffc_ms", "Back-foot to front-foot time (v6)", "Time from back-foot landing to front-foot landing", "ms", "timing",
       "Elapsed time between back-foot landing and front-foot landing, from per-frame timestamps when available.",
       "Milliseconds.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6, [_TIMEBASE_RULE], [FELTON_2019_CITATION], "bfc", ("lank", "rank")),
    _e("ffc_to_br_ms", "Front-foot to release time (v6)", "Time from front-foot landing to ball release", "ms", "timing",
       "Elapsed time between front-foot landing and ball release, from per-frame timestamps when available.",
       "Milliseconds.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_V6, [_TIMEBASE_RULE], [FELTON_2019_CITATION, KIELY_2021], "ffc", ("f_ank", "b_wri")),
    # ---- ball ----
    _e("ball_release_speed_kph", "Ball release speed (optical, side-on)", "Ball speed just after release (side-on tracking)", "km/h", "ball",
       "Ball speed from the first frames after release, tracked in a calibrated side-on slow-motion view near the bowling hand.",
       "Kilometres per hour.", "metric_scale", 115.0, "Propagated pixel, timing and calibration error; withheld above about 8.5 km/h sigma.",
       [_SCALE_RULE, "Withheld below about 115 fps or when the camera is not side-on."], [FELTON_2019_CITATION], "br", ("b_wri", "b_han")),
    _e("ball_speed_kmh", "Ball release speed", "Ball speed at release (drag-corrected)", "km/h", "ball",
       "Average speed from release to bounce, corrected for air drag back to the release instant. Release from the pose event, bounce from your tap.",
       "Kilometres per hour.", "ball", STANDARD_VIDEO_MIN_FPS, INTERVAL_BALL,
       ["Withheld when uncalibrated, when the view is not behind or front-on, when frames are held, or when sigma exceeds 8 km/h."],
       [FELTON_2019_CITATION], "br", ("b_wri",)),
    _e("ball_avg_speed_kmh", "Ball average speed", "Ball average speed, release to bounce", "km/h", "ball",
       "3D distance from the release point to the bounce point divided by the time between them.",
       "Kilometres per hour.", "ball", STANDARD_VIDEO_MIN_FPS, INTERVAL_BALL,
       ["Withheld when uncalibrated, when the view is not behind or front-on, or when frames are held."], [], "br", ("b_wri",)),
    _e("ball_length_from_stumps_m", "Length", "Where the ball bounced, measured from the batter's stumps", "m", "ball",
       "Distance along the pitch from the batter's stumps to the bounce point. Zones (broadcast convention): yorker 0 to 2 m, full 2 to 6 m, good 6 to 8 m, short of good 8 to 10 m, short beyond 10 m.",
       "Metres from the batter's stumps.", "ball", STANDARD_VIDEO_MIN_FPS, INTERVAL_BALL,
       ["Withheld when uncalibrated or the bounce was not marked."], [FULLTRACK_2024], None, ()),
    _e("ball_line_from_middle_m", "Line", "Where the ball bounced across the pitch", "m", "ball",
       "Sideways distance of the bounce point from the middle-stump line.",
       "Positive = bowler's right looking down the pitch.", "ball", STANDARD_VIDEO_MIN_FPS, INTERVAL_BALL,
       ["Withheld when uncalibrated or the bounce was not marked."], [FULLTRACK_2024], None, ()),
    # ---- ISB marker-cluster anatomy (telemetry) ----
    _e("pelvis_alignment_bfc_isb_deg", "Pelvis alignment at back-foot landing (marker frame)", "Hip direction at back-foot landing (marker-based)", "deg", "bfc",
       "Pelvis direction at back-foot landing from a rigid marker-cluster segment frame.",
       CONV_ALIGN, "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB], "bfc", ("lhip", "rhip")),
    _e("thorax_alignment_bfc_isb_deg", "Thorax alignment at back-foot landing (marker frame)", "Chest direction at back-foot landing (marker-based)", "deg", "bfc",
       "Thorax direction at back-foot landing from a rigid marker-cluster segment frame.",
       CONV_ALIGN, "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB], "bfc", ("lsho", "rsho")),
    _e("shoulder_counter_rotation_isb_deg", "Shoulder counter-rotation (marker frame)", "Shoulder counter-rotation (marker-based)", "deg", "ffc",
       "Shoulder counter-rotation from the marker-cluster thorax frame. Descriptive only (no prospective injury link, Alway 2021).",
       "Positive = turned back towards side-on.", "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB, ALWAY_2021], "bfc", ("lsho", "rsho")),
    _e("anterior_pelvic_tilt_ffc_deg", "Pelvis forward tilt at landing (marker frame)", "Pelvis forward tilt at front-foot landing (marker-based)", "deg", "ffc",
       "Forward tilt of the marker-cluster pelvis frame at front-foot landing.",
       "Positive = tilted forward.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB, ALWAY_2021], "ffc", ("lhip", "rhip", "pelv")),
    _e("lumbopelvic_angle_ffc_deg", "Trunk-pelvis bend at landing (marker frame)", "Trunk bend relative to the pelvis at front-foot landing (marker-based, 2D projection)", "deg", "ffc",
       "Thorax up-axis projected onto the pelvis frame's sagittal plane at front-foot landing. A 2D projection, not Alway 2021's 3D lumbopelvic angle.",
       "Positive = flexed.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB, ALWAY_2021], "ffc", ("pelv", "spi1", "spi2")),
    _e("lumbopelvic_angle_br_deg", "Trunk-pelvis bend at release (marker frame)", "Trunk bend relative to the pelvis at ball release (marker-based, 2D projection)", "deg", "release",
       "Thorax up-axis projected onto the pelvis frame's sagittal plane at release.",
       "Positive = flexed.", "sagittal", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB], "br", ("pelv", "spi1", "spi2")),
    _e("front_foot_angle_ffc_deg", "Front foot angle at landing (marker frame)", "Front foot direction at front-foot landing (marker-based)", "deg", "ffc",
       "Direction of the front foot's marker frame relative to the pitch at front-foot landing. Feet are often blurred or hidden on phone video.",
       "Positive = toes turned out.", "transverse", STANDARD_VIDEO_MIN_FPS, INTERVAL_ISB, [_ANGLE_RULE], [WU_ISB], "ffc", ("f_ank", "f_toe")),
    # ---- refused ----
    _e("icc_elbow_legality_verdict", "ICC elbow rule", "Elbow straightening against the ICC 15 degree rule", "deg", "release",
       "Permanently refused. The ICC test needs accredited 3D motion capture at 250 Hz or more; even three synchronised 240 Hz iPads give 22.7 deg elbow error (Abraham 2025).",
       "Not reported.", "none", 250.0, INTERVAL_REFUSED, [], [ABRAHAM_2025], None, ()),
]

_ENTRY_BY_KEY: Dict[str, Dict[str, Any]] = {e["key"]: e for e in _ENTRIES}
DICTIONARY_KEYS: Tuple[str, ...] = tuple(_ENTRY_BY_KEY)

# Pairs that measure the same thing under one plain label (an older and a newer computation). Both are still
# computed and stored; lists show the key the coaching story and the action guide use, and `superseded_by` points the
# other one at it.
SUPERSEDED_BY: Dict[str, str] = {
    "front_knee_change_ffc_br_deg": "front_knee_change_deg",
    "release_hand_height_m": "release_height_m",
    "tempo_stride_duration_ms": "bfc_to_ffc_ms",
    "tempo_braking_to_br_ms": "ffc_to_br_ms",
}


def entry(key: str) -> Optional[Dict[str, Any]]:
    return _ENTRY_BY_KEY.get(key)


def plain_label(key: str) -> Optional[str]:
    e = _ENTRY_BY_KEY.get(key)
    return e["plain_label"] if e else None


_PHASE_FOR_DICT = {"bfc", "ffc", "release", "follow_through", "ball", "timing", "session", "runup"}


def phase_for(key: str) -> Optional[str]:
    e = _ENTRY_BY_KEY.get(key)
    return e["phase"] if e and e["phase"] in _PHASE_FOR_DICT else None


def moment_event_for(key: str) -> Optional[str]:
    e = _ENTRY_BY_KEY.get(key)
    return e["moment"] if e else None


def joints_for(key: str, right_arm: bool) -> List[str]:
    """Resolve the entry's joint roles to SMPL-24 joint names for this bowling arm."""
    e = _ENTRY_BY_KEY.get(key)
    if not e:
        return []
    front, rear = ("l", "r") if right_arm else ("r", "l")
    bowl, non = ("r", "l") if right_arm else ("l", "r")
    out: List[str] = []
    for role in e["joint_roles"]:
        if role.startswith("f_"):
            name = front + role[2:]
        elif role.startswith("r_"):
            name = rear + role[2:]
        elif role.startswith("b_"):
            name = bowl + role[2:]
        elif role.startswith("n_"):
            name = non + role[2:]
        else:
            name = role
        if name not in out:
            out.append(name)
    return out


def metric_dictionary() -> List[Dict[str, Any]]:
    """Every metric key the backend can emit, with plain-language definitions and sources (GET /api/metrics/dictionary)."""
    from .stage4_uncertainty import accuracy_floor  # Stage 4 owns the floor table; imported here to keep this module light

    out: List[Dict[str, Any]] = []
    for e in _ENTRIES:
        key = e["key"]
        floor = accuracy_floor(key)
        male, female = _REFERENCES.get(key, (None, None))
        other_refs = [b.model_dump() for b in (female,) if b is not None]
        citations = list(dict.fromkeys(
            e["citations"]
            + ([male.source] if male is not None else [])
            + ([female.source] if female is not None else [])
            + ([floor.source] if floor is not None else [])
        ))
        if key in OUTCOME_KEYS:
            ref_note = "Outcome measure: elite cohort values are context, not a target, and no status is given."
        elif male is None:
            ref_note = "No verified reference band that matches this definition."
        elif male.definition_match == "different":
            ref_note = "The closest published band measures something different, so it is shown for context and no status is given."
        else:
            ref_note = "Adult elite band. Not applied to juniors (no junior norms with spreads exist) or across sexes."
        out.append(
            {
                "key": key,
                "label": e["label"],
                "plain_label": e["plain_label"],
                "unit": e["unit"],
                "phase": e["phase"],
                "definition": e["definition"],
                "convention": e["convention"],
                "views": e["views"],
                "min_fps": e["min_fps"],
                "interval_method": e["interval_method"],
                "accuracy_floor": floor.describe() if floor is not None else None,
                "suppression_rules": e["suppression_rules"],
                "reference": male.model_dump() if male is not None else None,
                "other_references": other_refs,
                "reference_note": ref_note,
                "verdict_min_fps": VERDICT_MIN_FPS.get(key),
                "citations": citations,
                "phone_note": e["phone_note"],
                "superseded_by": SUPERSEDED_BY.get(key),
            }
        )
    return out
