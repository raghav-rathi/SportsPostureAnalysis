"""Front-foot contact timing on heel-first landings (FFCFix, 2026-11-29).

On the real side-on 240 fps net clips the front foot lands heel first with the toe raised by about 25 deg and rolls
flat over the next 15 to 25 ms. The ankle joint keeps dropping by about 2 cm during that roll, so a touchdown read
from the ankle height alone fired when the foot was flat, 11 to 15 ms after the heel touched. FFC is now read from
the lowest point of a rigid foot (`foot_sole_height`). The synthetic profile below reproduces that landing.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import cv2
import numpy as np
import pytest

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.schemas import BowlingArm
from bowling_biomech.server.db import StudioDatabase
from bowling_biomech.server.recompute import REAL_SIDE_SAMPLES, recompute_delivery_cpu, seed_demo_session
from bowling_biomech.stage2_event_spotting import detect_delivery_events, foot_sole_height
from bowling_biomech.synthetic_ground_truth import SyntheticDeliveryParams, generate_synthetic_delivery

FIXTURES = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
# Heel-first landing geometry, deliberately not the detector's own constants (both 0.5 of the foot length).
HEEL_BACK_M = 0.07
ANKLE_HEIGHT_M = 0.08
TOE_UP_DEG = 25.0
ROLL_MS = 25.0


def _rot(vx: float, vy: float, phi: float) -> np.ndarray:
    """Rotate a sagittal (forward, up) vector by `phi` radians, toe up positive."""
    return np.array([vx * math.cos(phi) - vy * math.sin(phi), vx * math.sin(phi) + vy * math.cos(phi)])


def _heel_first_landing(fps: float, roll: bool = True) -> tuple[np.ndarray, float]:
    """Synthetic delivery whose front foot lands heel first at the oracle FFC and then rolls flat.

    Before contact the whole foot is pitched toe up and the heel follows the generator's ankle path shifted down
    by the heel depth, so the heel touches the ground exactly at FFC. During the roll the heel stays put and the
    foot turns flat about it, which lowers the ankle and the toe. With `roll=False` the toe joint is kept at the
    flat pitch (the ankle path is unchanged), so the foot reads as flat and the sole height equals the ankle
    height: the detector then sees what the ankle-only touchdown used to see.
    """
    p = SyntheticDeliveryParams(fps=fps)
    jw, _ = generate_synthetic_delivery(p)
    jw = jw.copy()
    ffc = p.ffc_time_s * fps
    ank_i, toe_i = JOINT_IDX["lank"], JOINT_IDX["ltoe"]
    foot_len = float(np.linalg.norm(jw[0, toe_i] - jw[0, ank_i]))
    heel_off = np.array([-HEEL_BACK_M, -ANKLE_HEIGHT_M])  # heel bottom relative to the ankle, foot flat
    phi0 = math.radians(TOE_UP_DEG)
    roll_frames = ROLL_MS / 1000.0 * fps
    for t in range(jw.shape[0]):
        if t >= ffc + roll_frames:
            continue
        phi = phi0 if t <= ffc else phi0 * (1.0 - (t - ffc) / roll_frames)
        ank = jw[t, ank_i]
        if t <= ffc:
            # Heel on the generator's ankle path, lowered by the flat ankle height, so it lands at FFC.
            heel = np.array([ank[0], ank[1]]) + heel_off
        else:
            heel = np.array([jw[int(math.ceil(ffc)), ank_i, 0], 0.0]) + heel_off
        new_ank = heel - _rot(heel_off[0], heel_off[1], phi)
        jw[t, ank_i, 0], jw[t, ank_i, 1] = new_ank[0], new_ank[1]
        toe = new_ank + _rot(foot_len, 0.0, phi if roll else 0.0)
        jw[t, toe_i, 0], jw[t, toe_i, 1] = toe[0], toe[1]
    return jw, ffc


@pytest.mark.parametrize("fps", [120.0, 240.0])
def test_heel_first_landing_is_timed_at_heel_contact(fps: float):
    jw, ffc_true = _heel_first_landing(fps)
    ev = detect_delivery_events(jw, fps=fps, bowling_arm=BowlingArm.RIGHT)
    assert ev.is_complete_delivery
    err_ms = (ev.ffc.frame_float - ffc_true) / fps * 1000.0
    assert ev.ffc.detection_method == "front_foot_ground_touchdown"
    assert abs(err_ms) <= 6.0, f"FFC {err_ms:+.1f} ms from heel contact"


@pytest.mark.parametrize("fps", [120.0, 240.0])
def test_ankle_only_reading_of_the_same_landing_is_late(fps: float):
    """The lateness mechanism: the ankle reaches its planted height only when the foot is flat."""
    jw, ffc_true = _heel_first_landing(fps, roll=False)
    ev = detect_delivery_events(jw, fps=fps, bowling_arm=BowlingArm.RIGHT)
    late_ms = (ev.ffc.frame_float - ffc_true) / fps * 1000.0
    assert late_ms >= 9.0, f"ankle-only FFC only {late_ms:+.1f} ms late"
    jw_roll, _ = _heel_first_landing(fps)
    ev_roll = detect_delivery_events(jw_roll, fps=fps, bowling_arm=BowlingArm.RIGHT)
    assert ev_roll.ffc.frame_float < ev.ffc.frame_float - 0.006 * fps


def test_sole_height_equals_ankle_height_for_a_flat_foot():
    t = np.arange(40, dtype=np.float64)
    ank = np.stack([0.01 * t, 0.3 - 0.005 * t, np.zeros_like(t)], axis=1)
    toe = ank + np.array([0.14, -0.04, 0.0])
    np.testing.assert_allclose(foot_sole_height(ank, toe, 30, 40), ank[:, 1], atol=1e-12)


def test_sole_height_uses_the_heel_when_toe_up_and_the_ball_when_toe_down():
    flat = np.array([0.14, 0.0, 0.0])
    ank = np.zeros((30, 3))
    toe = np.repeat(flat[None], 30, axis=0)
    up, down = math.radians(20.0), math.radians(-20.0)
    toe[0] = [0.14 * math.cos(up), 0.14 * math.sin(up), 0.0]
    toe[1] = [0.14 * math.cos(down), 0.14 * math.sin(down), 0.0]
    sole = foot_sole_height(ank, toe, 10, 30)
    heel_drop = 0.5 * 0.14 * math.sin(up) + 0.5 * 0.14 * (math.cos(up) - 1.0)
    ball_drop = 0.14 * math.sin(-down) + 0.5 * 0.14 * (math.cos(down) - 1.0)
    assert sole[0] == pytest.approx(-heel_drop) and sole[0] < -0.015
    assert sole[1] == pytest.approx(-ball_drop) and sole[1] < sole[0]


def test_keypoint_noise_on_a_flat_foot_does_not_pull_the_sole_down():
    """Independent noise on the ankle and toe tilts the foot at random; the lower-of-two sole would then always
    sit below the ankle. The rigid-length noise gauge shrinks those tilts away."""
    rng = np.random.default_rng(3)
    n = 400
    ank = np.zeros((n, 3))
    toe = np.repeat(np.array([[0.14, -0.04, 0.0]]), n, axis=0) + rng.normal(0.0, 0.012, size=(n, 3))
    depth = ank[:, 1] - foot_sole_height(ank, toe, 0, n)
    assert float(np.mean(depth)) < 0.002
    # The same noise on a 25 deg toe-up landing still leaves most of the heel drop.
    up = math.radians(25.0)
    toe[:50] = np.array([0.145 * math.cos(up - 0.28), 0.145 * math.sin(up - 0.28), 0.0]) + rng.normal(0.0, 0.012, size=(50, 3))
    depth_up = ank[:50, 1] - foot_sole_height(ank, toe, 100, n)[:50]
    assert float(np.median(depth_up)) > 0.01


def test_sole_height_falls_back_to_the_ankle_without_a_usable_toe():
    ank = np.random.default_rng(0).normal(size=(20, 3))
    toe = np.full((20, 3), np.nan)
    np.testing.assert_allclose(foot_sole_height(ank, toe, 10, 20), ank[:, 1])


# ---- real clips through the studio sample path ----------------------------------------------------------------------


def _fake_clip(path: Path, n_frames: int) -> None:
    vw = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 30.0, (160, 90))
    for _ in range(n_frames):
        vw.write(np.full((90, 160, 3), 40, dtype=np.uint8))
    vw.release()


@pytest.fixture(scope="module")
def real_samples(tmp_path_factory: pytest.TempPathFactory) -> dict:
    root = tmp_path_factory.mktemp("ffc_real")
    clips = root / "clips"
    clips.mkdir()
    for _, fname, clip in REAL_SIDE_SAMPLES:
        meta = json.loads(str(np.load(FIXTURES / fname)["meta_json"]))
        _fake_clip(clips / clip, len(meta["source_frame_indices"]))
    db = StudioDatabase(root / "studio.db")
    for did in ("del_demo_side_240", "del_demo_rear_240", "del_demo_side_b2", "del_demo_side_b3", "del_demo_side_b4",
                "del_demo_dual_240", "del_real_indoor", "del_real_mcgrath"):
        db.add_sample_tombstone(did)
    seed_demo_session(db, root / "sessions", fixtures_dir=FIXTURES, public_clips_dir=clips)
    return {did: Path(db.get_delivery(did)["data_dir"]) for did in ("del_real_side_240a", "del_real_side_240b", "del_real_steyn")}


@pytest.mark.parametrize(
    "did, fname",
    [("del_real_side_240a", "side_nets_240a_nlf_fixture.npz"), ("del_real_side_240b", "side_nets_240b_nlf_fixture.npz")],
)
def test_real_side_clip_ffc_matches_the_measured_heel_contact(real_samples: dict, did: str, fname: str):
    meta = json.loads(str(np.load(FIXTURES / fname)["meta_json"]))
    assert "expected_ffc_frame_previous" in meta, "the corrected heel-contact label must keep its provenance"
    ev = recompute_delivery_cpu(real_samples[did], bowler_id=did, overrides={})["fact_sheet"].events
    assert ev.is_complete_delivery and ev.ffc.detection_method == "front_foot_ground_touchdown"
    err_ms = (ev.ffc.frame_float - float(meta["expected_ffc_frame"])) / float(meta["fps"]) * 1000.0
    assert abs(err_ms) <= 8.0, f"FFC {err_ms:+.1f} ms from the measured heel contact"


def test_steyn_ffc_is_unchanged(real_samples: dict):
    meta = json.loads(str(np.load(FIXTURES / "steyn_nlf_fixture.npz")["meta_json"]))
    ev = recompute_delivery_cpu(real_samples["del_real_steyn"], bowler_id="steyn", overrides={})["fact_sheet"].events
    assert abs(ev.ffc.frame_float - float(meta["expected_ffc_frame"])) <= 0.25
