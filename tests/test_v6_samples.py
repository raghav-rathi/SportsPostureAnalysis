"""First-run samples: real side-on clips only when downloaded, a measurable synthetic ball, honest labels, render geometry."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Iterator

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.sample_ball_flight import release_ball_centre, simulate_ball_flight
from bowling_biomech.schemas import BallAnalysis, BowlingArm, PitchCalibration
from bowling_biomech.server.db import StudioDatabase
from bowling_biomech.server.recompute import (
    _REAR_CAMERA_AZIMUTH_DEG,
    _REAR_CAMERA_DISTANCE_M,
    _REAR_CAMERA_ELEVATION_DEG,
    _SIDE_CAMERA_DISTANCE_M,
    REAL_SIDE_SAMPLES,
    sample_label,
    seed_demo_session,
)
from bowling_biomech.server.video_proxy import SyntheticProxyScene
from bowling_biomech.stage2_ball_flight import SIMULATED_BALL_NOTE
from bowling_biomech.synthetic_ground_truth import (
    SyntheticDeliveryParams,
    generate_synthetic_delivery,
    make_virtual_camera,
    project_world_points,
)

from conftest import make_client

REPO = Path(__file__).resolve().parents[1]
FIXTURES = REPO / "tests" / "fixtures"
REAR = "del_demo_rear_240"
SIDE = "del_demo_side_240"
BASE_SAMPLE_IDS = (
    "del_demo_side_240", "del_demo_rear_240", "del_demo_side_b2", "del_demo_side_b3", "del_demo_side_b4",
    "del_demo_dual_240", "del_real_steyn", "del_real_indoor", "del_real_mcgrath",
)
# Names of real players and channels behind the public clips; none may appear in any sample-facing text.
REAL_NAMES = ("Steyn", "McGrath", "Ambrose", "Archer", "Bumrah", "Rabada", "Amir", "Singh", "Naseem", "Bhuvi",
              "Gaurav", "Dale", "Glenn", "Fidel", "Samama")


@pytest.fixture(scope="module")
def client(seeded_studio_template: Path, tmp_path_factory: pytest.TempPathFactory) -> Iterator[TestClient]:
    from bowling_biomech.server.app import create_app

    dest = tmp_path_factory.mktemp("v6_samples") / "studio"
    shutil.copytree(seeded_studio_template, dest)
    app = create_app(data_root=dest, seed_demo=True)
    yield make_client(app)
    app.state.jobs.shutdown()


def _fake_clip(path: Path, n_frames: int) -> None:
    """A small stand-in video with the fixture's frame count (seeding only needs the frames to exist)."""
    vw = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 30.0, (320, 180))
    for i in range(n_frames):
        img = np.full((180, 320, 3), 40, dtype=np.uint8)
        cv2.circle(img, (20 + i, 90), 8, (200, 200, 200), -1)
        vw.write(img)
    vw.release()


def _seed_db(root: Path, clips: Path, tombstone: tuple = ()) -> StudioDatabase:
    db = StudioDatabase(root / "studio.db")
    for did in tombstone:
        db.add_sample_tombstone(did)
    seed_demo_session(db, root / "sessions", fixtures_dir=FIXTURES, public_clips_dir=clips)
    return db


# ---- real side-on samples ------------------------------------------------------------------------------------------


def test_real_side_samples_are_seeded_only_when_their_clip_exists(tmp_path: Path):
    did_a, fix_a, clip_a = REAL_SIDE_SAMPLES[0]
    did_b, _, _ = REAL_SIDE_SAMPLES[1]
    meta_a = json.loads(str(np.load(FIXTURES / fix_a)["meta_json"]))
    clips = tmp_path / "clips"
    clips.mkdir()
    _fake_clip(clips / clip_a, len(meta_a["source_frame_indices"]))

    # The synthetic and older samples are tombstoned so only the clip samples are seeded (keeps the test fast).
    db = _seed_db(tmp_path, clips, tombstone=BASE_SAMPLE_IDS)
    rec = db.get_delivery(did_a)
    assert rec is not None and rec["is_sample"] is True
    assert db.get_delivery(did_b) is None, "a real sample must not appear without its clip"
    assert rec["label"] == "Sample: side-on nets, 240 fps (public video), ball 1"
    assert rec["inputs"]["capture_fps"] == 240.0 and rec["inputs"]["pitch_length_m"] == 20.12
    assert rec["inputs"]["bowling_arm"] == "right"
    fs = json.loads(rec["fact_sheet_json"])
    assert fs["audit"]["fps"] == 240.0 and fs["bowling_arm"] == "right"
    assert fs["calibration"]["view_class"] in ("side_on_left", "side_on_right")
    meta = json.loads((Path(rec["data_dir"]) / "meta.json").read_text(encoding="utf-8"))
    assert meta["has_real_video"] is True and "never redistributed" in meta["licence_note"]
    assert Path(rec["video_path"]).name == clip_a and Path(rec["proxy_path"]).exists()

    # Idempotent, keeps a rename, and a deleted sample stays deleted.
    db.rename_delivery(did_a, "My own label")
    seed_demo_session(db, tmp_path / "sessions", fixtures_dir=FIXTURES, public_clips_dir=clips)
    assert db.get_delivery(did_a)["label"] == "My own label"
    assert db.delete_delivery(did_a)
    seed_demo_session(db, tmp_path / "sessions", fixtures_dir=FIXTURES, public_clips_dir=clips)
    assert db.get_delivery(did_a) is None


def test_new_fixtures_match_the_existing_fixture_format():
    keys = set(np.load(FIXTURES / "indoor_nlf_fixture.npz").files)
    for _, fname, _ in REAL_SIDE_SAMPLES:
        p = FIXTURES / fname
        assert p.stat().st_size < 200_000
        z = np.load(p)
        assert set(z.files) == keys
        meta = json.loads(str(z["meta_json"]))
        assert meta["fps"] == 240.0 and meta["bowling_arm"] == "right" and meta["width"] == 1280
        assert len(meta["source_frame_indices"]) == z["joints3d_cam_m"].shape[0]
        assert not any(name in json.dumps(meta) for name in REAL_NAMES)
        PitchCalibration.model_validate(meta["calibration"])


# ---- sample names and labels ---------------------------------------------------------------------------------------


def test_sample_labels_bowler_and_session_are_honest(client: TestClient):
    db = client.app.state.db
    samples = [d for d in db.list_session_deliveries("ses_demo") if d["is_sample"]]
    assert len(samples) >= len(BASE_SAMPLE_IDS)
    for d in samples:
        assert d["label"].startswith("Sample"), d["label"]
        assert not any(name in d["label"] for name in REAL_NAMES), d["label"]
        assert "\u2014" not in d["label"] and "\u2013" not in d["label"]
        if d["id"].startswith("del_demo_"):
            assert "synthetic" in d["label"]
    assert db.get_bowler("bwl_demo")["name"] == "Sample bowler"
    ses = db.get_session("ses_demo")
    for text in (ses["title"], ses["notes"]):
        assert "\u2014" not in text and "\u2013" not in text and "v5" not in text
        assert not any(name in text for name in REAL_NAMES)
    for did, _, _ in REAL_SIDE_SAMPLES:
        assert sample_label(did, True).startswith("Sample: side-on nets, 240 fps (public video)")


def test_old_default_names_are_renamed_but_user_names_survive(tmp_path: Path):
    all_ids = BASE_SAMPLE_IDS + tuple(did for did, _, _ in REAL_SIDE_SAMPLES)
    old = StudioDatabase(tmp_path / "old" / "studio.db")
    old.create_bowler("Demo Pace Bowler (Studio Showcase)", bowler_id="bwl_demo")
    old.create_session("bwl_demo", "Studio v5 Showcase \u2014 4-Ball 240 fps Spell & Real Net Footage", session_id="ses_demo")
    for did in all_ids:
        old.add_sample_tombstone(did)
    seed_demo_session(old, tmp_path / "old" / "sessions", fixtures_dir=FIXTURES, public_clips_dir=tmp_path)
    assert old.get_bowler("bwl_demo")["name"] == "Sample bowler"
    assert old.get_session("ses_demo")["title"].startswith("Sample session:")

    mine = StudioDatabase(tmp_path / "mine" / "studio.db")
    mine.create_bowler("Coach's pick", bowler_id="bwl_demo")
    mine.create_session("bwl_demo", "Tuesday nets", notes="my notes", session_id="ses_demo")
    for did in all_ids:
        mine.add_sample_tombstone(did)
    seed_demo_session(mine, tmp_path / "mine" / "sessions", fixtures_dir=FIXTURES, public_clips_dir=tmp_path)
    assert mine.get_bowler("bwl_demo")["name"] == "Coach's pick"
    assert mine.get_session("ses_demo")["title"] == "Tuesday nets"
    assert mine.get_session("ses_demo")["notes"] == "my notes"


# ---- synthetic behind-the-bowler ball ----------------------------------------------------------------------------


def _rear_truth(client: TestClient) -> tuple[dict, dict, Path]:
    rec = client.app.state.db.get_delivery(REAR)
    meta = json.loads((Path(rec["data_dir"]) / "meta.json").read_text(encoding="utf-8"))
    return rec, meta, Path(rec["data_dir"])


def test_rear_sample_ball_measurement_covers_the_simulated_truth(client: TestClient):
    rec, meta, _ = _rear_truth(client)
    assert meta["has_rendered_ball"] is True and meta["has_real_video"] is False
    truth = meta["sample_ball_truth"]
    d = client.get(f"/api/deliveries/{REAR}").json()
    ball = BallAnalysis.model_validate(d["fact_sheet"]["ball"])
    assert d["fact_sheet"]["calibration"]["view_class"] == "rear_behind_bowler"
    assert d["fact_sheet"]["calibration"]["is_panning_camera"] is False
    assert ball.status == "measured", ball.refusal_reason
    sp, ln, li = ball.speed_kmh, ball.length_from_stumps_m, ball.line_from_middle_m
    assert not sp.suppressed and sp.ci_low <= truth["release_speed_kmh"] <= sp.ci_high, (sp.value, sp.ci_low, sp.ci_high, truth)
    assert not ln.suppressed and ln.ci_low <= truth["length_from_stumps_m"] <= ln.ci_high, (ln.value, ln.ci_low, ln.ci_high, truth)
    assert li.suppressed or li.ci_low <= truth["line_from_middle_m"] <= li.ci_high
    assert ball.anchors is not None and ball.anchors.bounce_frame == truth["bounce_frame"]
    assert ball.method_note.startswith(SIMULATED_BALL_NOTE)
    assert "simulated" in rec["label"] and "synthetic" in rec["label"]


def _rear_camera() -> tuple:
    """The camera the rear sample's video was rendered with (the seed's own, not the fitted calibration)."""
    K, R, t, _ = make_virtual_camera(azimuth_deg=_REAR_CAMERA_AZIMUTH_DEG, elevation_deg=_REAR_CAMERA_ELEVATION_DEG,
                                     distance_m=_REAR_CAMERA_DISTANCE_M, fov_deg=46.0)
    return K, R, t


def test_rear_sample_suggest_finds_the_rendered_ball(client: TestClient):
    _, meta, _ = _rear_truth(client)
    truth = meta["sample_ball_truth"]
    s = client.get(f"/api/deliveries/{REAR}/ball/suggest").json()
    cands = s["candidates"]
    assert len(cands) >= 8, s["note"]
    sim = simulate_ball_flight(
        np.asarray(truth["release_point_m"]), truth["release_time_s"], truth["release_speed_kmh"],
        truth["bounce_point_m"][0], truth["bounce_point_m"][2], pitch_length_m=truth["pitch_length_m"],
    )
    errs = []
    for c in cands:
        p = sim.position_at(c["frame"] / 240.0)
        if p is None:
            continue
        uv, _ = project_world_points(p[None, :], *_rear_camera())
        errs.append(float(np.hypot(uv[0, 0] - c["x"], uv[0, 1] - c["y"])))
    assert len(errs) >= 8 and float(np.median(errs)) < 2.0, errs


def test_samples_without_a_ball_in_the_video_still_refuse_a_mark(client: TestClient):
    for did in (SIDE, "del_real_mcgrath"):
        r = client.post(f"/api/deliveries/{did}/ball", json={"bounce_frame": 10, "bounce_px": [10, 10]})
        assert r.status_code == 409 and r.json()["detail"]["code"] == "no_ball_video", r.text


def test_rear_upgrade_moves_untouched_seed_marks_to_the_new_camera(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    from bowling_biomech.server import recompute
    from bowling_biomech.stage2_ball_flight import load_ball_marks, save_ball_marks

    others = tuple(d for d in BASE_SAMPLE_IDS if d != REAR)
    # Seed 6.1 filmed the rear sample from straight behind the stumps.
    with monkeypatch.context() as m:
        m.setattr(recompute, "_REAR_CAMERA_AZIMUTH_DEG", 0.0)
        m.setattr(recompute, "_LEGACY_REAR_CAMERAS", ())
        m.setattr(recompute, "_DEMO_SEED_VERSION", "6.1")
        db = _seed_db(tmp_path, tmp_path, tombstone=others)
    ddir = Path(db.get_delivery(REAR)["data_dir"])
    old_marks, old_ov = load_ball_marks(ddir), db.get_delivery(REAR)["overrides"]

    seed_demo_session(db, tmp_path / "sessions", fixtures_dir=FIXTURES, public_clips_dir=tmp_path)
    new_marks, rec = load_ball_marks(ddir), db.get_delivery(REAR)
    assert new_marks["bounce_frame"] == old_marks["bounce_frame"] and new_marks["bounce_px"] != old_marks["bounce_px"]
    assert rec["overrides"]["mcc_landmarks_px"] != old_ov["mcc_landmarks_px"]
    truth = json.loads((ddir / "meta.json").read_text(encoding="utf-8"))["sample_ball_truth"]
    fs = json.loads(rec["fact_sheet_json"])
    bounce = np.array([[truth["bounce_point_m"][0], 0.036, truth["bounce_point_m"][2]]])
    uv, _ = project_world_points(bounce, *_rear_camera())
    assert float(np.hypot(uv[0, 0] - new_marks["bounce_px"][0], uv[0, 1] - new_marks["bounce_px"][1])) < 0.1
    assert BallAnalysis.model_validate(fs["ball"]).status == "measured"

    # A mark the user placed is never replaced by an upgrade.
    mine = {**new_marks, "bounce_px": [600.0, 400.0]}
    save_ball_marks(ddir, mine)
    (tmp_path / "sessions" / "ses_demo" / ".demo_seed_version").write_text("6.1", encoding="utf-8")
    seed_demo_session(db, tmp_path / "sessions", fixtures_dir=FIXTURES, public_clips_dir=tmp_path)
    assert load_ball_marks(ddir) == mine


# ---- render geometry ------------------------------------------------------------------------------------------------


def _synthetic(rear: bool):
    """A synthetic ball-1 delivery seen by the seed's behind-the-bowler or side-on camera."""
    jw, gt = generate_synthetic_delivery(SyntheticDeliveryParams(bowler_arm=BowlingArm.RIGHT, fps=240.0))
    jw[:, :, 2] += 0.58
    K, R, t, _ = make_virtual_camera(
        azimuth_deg=_REAR_CAMERA_AZIMUTH_DEG if rear else 90.0, elevation_deg=_REAR_CAMERA_ELEVATION_DEG if rear else 5.0,
        distance_m=_REAR_CAMERA_DISTANCE_M if rear else _SIDE_CAMERA_DISTANCE_M, fov_deg=46.0,
    )
    j2d, _ = project_world_points(jw, K, R, t)
    return jw, gt, (K, R, t), j2d


@pytest.mark.parametrize("rear,with_camera", [(False, True), (True, True), (False, False)])
def test_projected_joints_land_inside_the_rendered_body(rear: bool, with_camera: bool):
    jw, gt, cam, j2d = _synthetic(rear)
    kw = dict(camera=cam, joints_world_m=jw) if with_camera else {}
    scene = SyntheticProxyScene(j2d, 1280, 720, bowling_arm="right", br_frame_idx=int(gt["br_frame"]), **kw)
    body = [j for j in range(24) if j not in (JOINT_IDX["rhan"], JOINT_IDX["lhan"])]
    for i in (0, int(gt["bfc_frame"]), int(gt["ffc_frame"]), int(gt["br_frame"]), len(jw) - 1):
        img = scene.frame(i).astype(np.int32)
        drawn = np.abs(img - scene.base.astype(np.int32)).sum(axis=2) > 24
        for j in body:
            u, v = int(round(j2d[i, j, 0])), int(round(j2d[i, j, 1]))
            if 0 <= u < 1280 and 0 <= v < 720:
                assert drawn[v, u], f"joint {j} at frame {i} is not on the rendered body"


def test_rendered_ball_sits_on_the_projected_flight():
    jw, gt, cam, j2d = _synthetic(True)
    n, br = len(jw), float(gt["br_frame"])
    sim = simulate_ball_flight(release_ball_centre(jw, br, JOINT_IDX["rwri"], JOINT_IDX["rhan"]), br / 240.0, 132.0,
                               13.12, 0.10, end_time_s=n / 240.0)
    ball = sim.positions_at_frames(240.0, n)
    scene = SyntheticProxyScene(j2d, 1280, 720, bowling_arm="right", br_frame_idx=int(br), camera=cam,
                                joints_world_m=jw, ball_world_m=ball)
    # The rear camera sees the whole flight: the ball is never hidden behind the bowler's follow-through.
    for i in [*range(int(br) + 4, n, 8), sim.bounce_frame(240.0)]:
        uv, _ = project_world_points(ball[i][None, :], *cam)
        u, v = int(round(uv[0, 0])), int(round(uv[0, 1]))
        b, g, r = scene.frame(i)[v, u].astype(int)
        assert r > g + 40 and r > b + 40, (i, (b, g, r))
