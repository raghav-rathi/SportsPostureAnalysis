"""Canonical anatomical indices, MCC Laws of Cricket (Laws 6, 7, 8) geometry, and literature timing constants.

Decouples production pipeline stages from `synthetic_ground_truth.py` (EXP-007 B23) and fixes
regulation stump center spacing per MCC Law 8 (EXP-007 B24).
"""

from __future__ import annotations

from typing import Dict, List, Tuple

# Canonical 24-joint SMPL skeleton order (matching NLF `detect_smpl_batched` output)
SMPL24_JOINTS: List[str] = [
    "pelv", "lhip", "rhip", "spi1", "lkne", "rkne", "spi2", "lank",
    "rank", "spi3", "ltoe", "rtoe", "neck", "lcla", "rcla", "head",
    "lsho", "rsho", "lelb", "relb", "lwri", "rwri", "lhan", "rhan",
]
JOINT_IDX: Dict[str, int] = {name: i for i, name in enumerate(SMPL24_JOINTS)}

# Left-right symmetric joint index pairs (for horizontal mirror consistency / repeatability sampling)
LR_JOINT_PAIRS: List[Tuple[int, int]] = [
    (JOINT_IDX["l" + name[1:]], JOINT_IDX[name])
    for name in SMPL24_JOINTS
    if name.startswith("r")
]

# MCC Laws of Cricket (2017 Code, 4th Edition):
#   Law 6: Pitch length between bowling creases = 22 yd = 20.12 m
#   Law 7: Popping crease 4 ft (1.22 m) in front of bowling crease; return creases 4 ft 4 in (1.32 m) each side
#   Law 8: Wickets 28 in (0.7112 m) tall, 9 in (0.2286 m) outer width; 3 stumps of diameter ~1.38-1.50 in
#          => outer off-to-leg stump CENTER spacing is 0.191-0.194 m (half-spacing = 0.0960 m)
MCC_PITCH_LENGTH_M: float = 20.12
MCC_POPPING_CREASE_M: float = 1.22
MCC_RETURN_CREASE_HALF_WIDTH_M: float = 1.32
MCC_STUMP_HEIGHT_M: float = 0.7112
MCC_STUMP_OUTER_WIDTH_M: float = 0.2286
MCC_STUMP_CENTER_HALF_SPACING_M: float = 0.0960

# Canonical Pitch World Frame (meters):
#   Origin (0, 0, 0): Base of middle stump on the bowler's bowling crease
#   +X: Down the pitch toward the striker's stumps
#   +Y: Vertical gravity-up
#   +Z: Across the pitch (+X x +Y = bowler's right when facing +X)
MCC_PITCH_LANDMARKS_M: Dict[str, Tuple[float, float, float]] = {
    "stump_middle_base": (0.0, 0.0, 0.0),
    "stump_middle_top": (0.0, MCC_STUMP_HEIGHT_M, 0.0),
    "stump_off_base": (0.0, 0.0, -MCC_STUMP_CENTER_HALF_SPACING_M),
    "stump_off_top": (0.0, MCC_STUMP_HEIGHT_M, -MCC_STUMP_CENTER_HALF_SPACING_M),
    "stump_leg_base": (0.0, 0.0, MCC_STUMP_CENTER_HALF_SPACING_M),
    "stump_leg_top": (0.0, MCC_STUMP_HEIGHT_M, MCC_STUMP_CENTER_HALF_SPACING_M),
    "bowling_crease_off": (0.0, 0.0, -MCC_RETURN_CREASE_HALF_WIDTH_M),
    "bowling_crease_leg": (0.0, 0.0, MCC_RETURN_CREASE_HALF_WIDTH_M),
    "popping_crease_off": (MCC_POPPING_CREASE_M, 0.0, -MCC_RETURN_CREASE_HALF_WIDTH_M),
    "popping_crease_leg": (MCC_POPPING_CREASE_M, 0.0, MCC_RETURN_CREASE_HALF_WIDTH_M),
    "popping_crease_center": (MCC_POPPING_CREASE_M, 0.0, 0.0),
    "return_crease_back_off": (-MCC_POPPING_CREASE_M, 0.0, -MCC_RETURN_CREASE_HALF_WIDTH_M),
    "return_crease_back_leg": (-MCC_POPPING_CREASE_M, 0.0, MCC_RETURN_CREASE_HALF_WIDTH_M),
    "far_popping_crease_off": (MCC_PITCH_LENGTH_M - MCC_POPPING_CREASE_M, 0.0, -MCC_RETURN_CREASE_HALF_WIDTH_M),
    "far_popping_crease_leg": (MCC_PITCH_LENGTH_M - MCC_POPPING_CREASE_M, 0.0, MCC_RETURN_CREASE_HALF_WIDTH_M),
    "far_stump_middle_base": (MCC_PITCH_LENGTH_M, 0.0, 0.0),
    "far_stump_middle_top": (MCC_PITCH_LENGTH_M, MCC_STUMP_HEIGHT_M, 0.0),
}

# Published fast-bowling phase durations, verified in the full text (accepted manuscript) of:
# Felton, Lister, Worthington & King, "Comparison of biomechanical characteristics between male and
# female elite fast bowlers", Journal of Sports Sciences, published online 22 Sep 2018, print issue
# 2019 37(6):665-670, doi:10.1080/02640414.2018.1522700. "Felton 2018" and "Felton 2019" in older
# notes are this one paper (online year vs print year); we cite it as Felton et al. (2018/2019).
# Elite male n=20 and elite female n=20 (the male group is the same Loughborough cohort as
# Worthington 2013a/b, King 2016 and Glazier & Worthington 2014).
FELTON_2019_CITATION: str = (
    "Felton, Lister, Worthington & King (2018/2019), Comparison of biomechanical characteristics between male and "
    "female elite fast bowlers, J Sports Sci 37(6):665-670 (online 22 Sep 2018), doi:10.1080/02640414.2018.1522700"
)
FELTON_2019_MALE_BFC_FFC_MS: Tuple[float, float] = (191.9, 31.3)
FELTON_2019_MALE_FFC_BR_MS: Tuple[float, float] = (103.3, 11.2)
FELTON_2019_FEMALE_BFC_FFC_MS: Tuple[float, float] = (172.3, 27.6)
FELTON_2019_FEMALE_FFC_BR_MS: Tuple[float, float] = (127.7, 11.0)

# Search priors used only by the event spotter to choose between touchdown candidates. They are
# repo-chosen values, not published means: 192 ms is the rounded male BFC->FFC mean above, and
# 108 ms sits between the male (103.3 ms) and female (127.7 ms) FFC->BR means, closer to the male
# value (the midpoint would be 115.5 ms). The 14 ms spread is likewise a repo choice.
EVENT_PRIOR_STRIDE_MS: float = 192.0
EVENT_PRIOR_STRIDE_SD_MS: float = 31.3
EVENT_PRIOR_FFC_BR_MS: float = 108.0
EVENT_PRIOR_FFC_BR_SD_MS: float = 14.0

# Nominal reference velocities for frame-rate temporal-aliasing diagnostics
NOMINAL_FAST_ARM_DPS: float = 2300.0
NOMINAL_FAST_BALL_MPS: float = 38.89  # 140 km/h


# ---------------------------------------------------------------------------------------------
# Junior fast-bowling workload rules, copied from the governing-body documents.
# Every rule carries its document, URL and date. Adults: neither body publishes numeric caps.
# ---------------------------------------------------------------------------------------------

# Age-band codes used across the app. ECB groups ages in years: 11 and under, 12-13, 14-15,
# 16-17, 18-19. Cricket Australia uses "under X" groups; we map the same code to the CA row
# with the same "U" label and say so in the notes (CA under-13 covers ages 11-12, ECB 12-13 covers
# ages 12 and 13, so the two bodies' groups are offset by up to a year).
AGE_BAND_CODES: Tuple[str, ...] = ("u11", "u13", "u15", "u17", "u19", "adult")
AGE_BAND_LABELS: Dict[str, str] = {
    "u11": "11 and under",
    "u13": "12 and 13",
    "u15": "14 and 15",
    "u17": "16 and 17",
    "u19": "18 and 19",
    "adult": "Adult (20 and over)",
}

ECB_REGS_2025: Dict[str, str] = {
    "body": "ECB",
    "document": "ECB Fast Bowling Regulations for players aged 19 and below (2025)",
    "url": "https://resources.ecb.co.uk/ecb/document/2025/05/08/5dae7f2d-3b61-434d-94cd-88bed79e22d7/Fast-Bowling-Regulations-for-players-aged-19-and-below-1.pdf",
    "mirror_url": "https://gmcl-static.symphonycommerce.io/uploads/e0453217c4dcce6a769bcb164fd41b5b/Recreational-Cricket-Safety-Regulations-Feb-2025.pdf",
    "date": "2025-05-08",
    "checked": "2026-11-28",
}
ECB_GUIDELINES: Dict[str, str] = {
    "body": "ECB",
    "document": "ECB Recreational Cricket Safety Guidelines (fast bowling section, December 2025 update)",
    "url": "https://resources.ecb.co.uk/ecb/document/2025/12/16/28c76edf-7e04-4193-933d-cb2866010440/Recreational-Cricket-Safety-Guidelines-Dec-2025-Update.pdf",
    "mirror_url": "https://images.secure-club.com/clubs/2539/docs/2026/Membership/ECB-Policies/ECB-Recreational-Cricket-Safety-Guidelines.pdf",
    "date": "2025-12-16",
    "checked": "2026-11-28",
}
CA_GUIDELINES_2026: Dict[str, str] = {
    "body": "Cricket Australia",
    "document": "Cricket Australia Junior Pace Bowling Guidelines (posters dated April 2026)",
    "url": "https://play.cricket.com.au/community/resources/player-safety/junior-bowling-guidelines",
    "mirror_url": "",
    "date": "2026-04",
    "checked": "2026-11-28",
}

# ECB Fast Bowling Regulations 2025: (max overs per spell, max overs per day). Mandatory in
# recreational cricket for players aged 19 and under (Academy and EPP players excluded). After a
# spell, the bowler rests for the same number of overs as the spell, bowled from the same end.
ECB_2025_SPELL_DAY_OVERS: Dict[str, Tuple[int, int]] = {
    "u11": (4, 8),
    "u13": (5, 10),
    "u15": (5, 12),
    "u17": (6, 15),
    "u19": (7, 18),
}

# ECB Recreational Cricket Safety Guidelines: weekly target band (overs; "within these thresholds a
# protective effect against injury is expected"), and the weekly maximum (a breach is more than this).
ECB_WEEKLY_TARGET_OVERS: Dict[str, Tuple[int, int]] = {
    "u11": (12, 16),
    "u13": (16, 20),
    "u15": (20, 24),
    "u17": (22, 26),
    "u19": (24, 28),
}
ECB_WEEKLY_MAX_OVERS: Dict[str, int] = {"u11": 22, "u13": 26, "u15": 30, "u17": 32, "u19": 35}
# After a high week (overs above the target band up to the maximum), the next week's recommended overs.
ECB_HIGH_WEEK_NEXT_WEEK_OVERS: Dict[str, Tuple[int, int]] = {
    "u11": (8, 10),
    "u13": (12, 14),
    "u15": (16, 18),
    "u17": (18, 20),
    "u19": (20, 22),
}
# Minimum rest days after a bowling day: 0 days if overs < first value, 1 day if overs are from the
# first value up to the second value, 2 days if overs exceed the second value.
ECB_REST_DAY_OVERS: Dict[str, Tuple[int, int]] = {
    "u11": (2, 7),
    "u13": (2, 8),
    "u15": (2, 10),
    "u17": (3, 12),
    "u19": (3, 14),
}
ECB_MAX_BOWLING_DAYS_IN_7: int = 4
ECB_MAX_CONSECUTIVE_DAY_PAIRS_IN_7: int = 1
ECB_BREACH_REST_DAYS: int = 7
ECB_BREACH_REST_START_WITHIN_DAYS: int = 14
ECB_LIGHT_WEEK_EVERY_WEEKS: Tuple[int, int] = (4, 5)
ECB_LIGHT_WEEK_FRACTION: float = 0.5
ECB_GROWTH_SPURT_CM_PER_YEAR: float = 7.0
# "Ready to Bowl" return template after a break of two weeks or more (overs per week, bowled across
# 2 to 3 days). Rows in document order: break of 7+ weeks, 6, 5, 4, 3, 2 weeks, then the follow-on
# rows printed under the 2-week row. Start at the row for your break length and move down a row
# each week.
ECB_READY_TO_BOWL_ROWS: Tuple[str, ...] = ("7 or more weeks", "6 weeks", "5 weeks", "4 weeks", "3 weeks", "2 weeks", "follow-on", "follow-on")
ECB_READY_TO_BOWL_OVERS: Dict[str, Tuple[Tuple[int, int], ...]] = {
    "u11": ((4, 6), (6, 8), (6, 8), (8, 10), (10, 12), (12, 14)),
    "u13": ((6, 8), (8, 10), (10, 12), (10, 12), (12, 16), (14, 18)),
    "u15": ((8, 10), (8, 12), (10, 14), (12, 16), (14, 18), (16, 20), (18, 22)),
    "u17": ((8, 10), (10, 12), (12, 16), (16, 20), (16, 20), (18, 22), (18, 22), (20, 24)),
    "u19": ((8, 10), (10, 12), (12, 16), (16, 20), (16, 20), (20, 24), (20, 24), (22, 26)),
}

# Cricket Australia Junior Pace Bowling Guidelines 2026: match (max overs per spell, max overs per day).
CA_2026_MATCH_SPELL_DAY_OVERS: Dict[str, Tuple[int, int]] = {
    "u11": (2, 4),
    "u13": (4, 8),
    "u15": (5, 12),
    "u17": (5, 16),
    "u19": (6, 18),
}
# CA training rules: (max bowling days per week, max consecutive bowling days, max overs per spell).
# Under-13 to under-17 follow the under-17 rule (at least one day off after a bowling day, at most
# 3 bowling days a week, at most 5 overs a spell); under-19: at most 2 days in a row, at most 4
# days a week, at most 6 overs a spell. The 2026 page gives no training rule for under-11.
CA_2026_TRAINING_RULES: Dict[str, Tuple[int, int, int]] = {
    "u13": (3, 1, 5),
    "u15": (3, 1, 5),
    "u17": (3, 1, 5),
    "u19": (4, 2, 6),
}
CA_2026_PRESEASON_BUILD_WEEKS: Dict[str, int] = {"u13": 2, "u15": 4, "u17": 6, "u19": 8}
CA_2026_RECOVERY_NOTES: Tuple[str, ...] = (
    "At least 20 minutes between training spells in one session.",
    "In matches, rest for the same number of overs as the spell, from the same end.",
    "A light week every 4 to 6 weeks.",
    "7 to 10 days off every 10 to 12 weeks.",
    "About 3 months off at the end of the season.",
    "Bowlers with a history of low-back bone stress injury, recent rapid growth, or who are taller or faster than their peers may need further changes on medical advice.",
)

# Adults: research anchors only (no governing-body caps exist).
ADULT_RESEARCH_ANCHORS: Tuple[Dict[str, str], ...] = (
    {
        "id": "alway_2019_7day",
        "text": "In English county fast bowlers, a peak 7-day load above 234 deliveries went with higher odds of lumbar stress fracture than a peak below 197 deliveries (case-control within a cohort of 368 bowlers).",
        "source": "Alway et al. (2019), BMJ Open Sport & Exercise Medicine",
        "url": "https://pubmed.ncbi.nlm.nih.gov/31205746",
    },
    {
        "id": "orchard_2015_career",
        "text": "In 235 Australian fast bowlers followed over 15 years, high 3-month workloads and a low career workload (under 1200 overs) both went with more bone stress injuries.",
        "source": "Orchard et al. (2015), British Journal of Sports Medicine",
        "url": "https://doi.org/10.1136/bjsports-2014-093683",
    },
)

# Frame-rate minimums below which a metric is withheld (metric dictionary `min_fps`, enforced in Stage 4 and in
# `stage5_evaluator.withhold_below_min_fps`).
# High-velocity arm metrics: at about 2300 deg/s the arm turns more than 23 deg between frames below 100 fps.
HIGH_VELOCITY_MIN_FPS = 100.0
# Centre-of-mass braking needs the front-foot landing to release window (about 100 ms) to span several frames;
# 55 lets 59.94 fps phone video through (matches the stage 3 v5 gate).
COM_BRAKING_MIN_FPS = 55.0
# Standard video: 23.976, 24, 25 and 30 fps clips are all accepted.
STANDARD_VIDEO_MIN_FPS = 23.9
