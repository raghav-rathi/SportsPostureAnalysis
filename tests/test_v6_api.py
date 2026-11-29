"""Studio v6 API endpoints (spec 10.3): happy path and 4xx path for each, on a studio seeded once per session."""

from __future__ import annotations

import csv
import io
import shutil
import sqlite3
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from bowling_biomech.schemas import BallAnalysis, BiomechanicalFactSheet, MetricEstimate, ObservabilityGrade
from bowling_biomech.server import store_v6
from bowling_biomech.server.recompute import REAL_SIDE_SAMPLES
from bowling_biomech.server.routes_v6 import metric_change

from conftest import make_client

# Nine samples always; the real side-on 240 fps clips add one each when downloaded (scripts/fetch_public_samples.sh).
_CLIPS = Path(__file__).resolve().parents[1] / "data" / "public_clips"
N_SAMPLES = 9 + sum((_CLIPS / clip).exists() for _, _, clip in REAL_SIDE_SAMPLES)
SIDE = "del_demo_side_240"
SIDE_B2 = "del_demo_side_b2"
SIDE_B3 = "del_demo_side_b3"
SIDE_B4 = "del_demo_side_b4"
REAR = "del_demo_rear_240"
STEYN = "del_real_steyn"
BOWLER = "bwl_demo"
SESSION = "ses_demo"


@pytest.fixture(scope="module")
def v6(seeded_studio_template: Path, tmp_path_factory: pytest.TempPathFactory) -> Iterator[TestClient]:
    """One seeded copy shared by the non-destructive tests in this module."""
    from bowling_biomech.server.app import create_app

    dest = tmp_path_factory.mktemp("v6_api") / "studio"
    shutil.copytree(seeded_studio_template, dest)
    app = create_app(data_root=dest, seed_demo=True)
    yield make_client(app)
    app.state.jobs.shutdown()


def _err(r: Any, status: int, code: str | None = None) -> dict:
    assert r.status_code == status, r.text
    d = r.json()["detail"]
    assert {"code", "message", "hint"} <= set(d)
    if code:
        assert d["code"] == code
    return d


# ---- change rule ----------------------------------------------------------------------------------------------


def _est(value: float, random: float, floor: float) -> MetricEstimate:
    tot = float(np.hypot(random, floor))
    return MetricEstimate(key="front_knee_br_deg", label="knee", unit="deg", value=value, ci_low=value - 1.96 * tot,
                          ci_high=value + 1.96 * tot, sigma_total=tot, sigma_random=random, sigma_floor=floor,
                          observability=ObservabilityGrade.MODERATE, empirical_reference="test", literature_source="test")


def test_change_uses_clip_sigma_only_within_one_setup():
    a, b = _est(170.0, 2.0, 7.9), _est(160.0, 2.0, 7.9)
    same = metric_change(a, b, True)
    other = metric_change(a, b, False)
    assert same["same_setup"] is True and same["verdict"] == "changed_up"  # floor cancels: 10 > 1.96 * sqrt(8)
    assert other["same_setup"] is False and other["verdict"] == "no_change"  # full sigma on both sides
    assert same["delta"] == pytest.approx(10.0) and other["ci_high"] - other["ci_low"] > same["ci_high"] - same["ci_low"]
    assert metric_change(None, b, True)["verdict"] == "insufficient"


# ---- library --------------------------------------------------------------------------------------------------


def test_library_filters_paging_and_samples(v6: TestClient):
    assert v6.get("/api/library").json()["total"] == 0  # samples are opt-in
    full = v6.get("/api/library?include_samples=true").json()
    assert full["total"] == N_SAMPLES and len(full["items"]) == N_SAMPLES
    card = full["items"][0]
    assert {"id", "session_id", "bowler_id", "label", "created_at", "thumbnail_url", "view", "fps", "grade", "usable",
            "tags", "is_sample", "headline", "speed_kmh", "refusal", "unusable_reason"} <= set(card)
    unusable = [c for c in full["items"] if not c["usable"]]
    assert unusable and all(c["refusal"] and c["refusal"]["message"] and c["unusable_reason"] for c in unusable)
    assert all(c["refusal"] is None and c["unusable_reason"] is None for c in full["items"] if c["usable"])
    assert all(isinstance(c["top_takeaway_title"], str) and c["top_takeaway_title"] for c in full["items"])
    assert full["sessions"][0]["balls"] == N_SAMPLES and {"id", "title", "date", "bowler_id", "view", "fps"} <= set(full["sessions"][0])
    seen, cursor = [], None
    while True:
        page = v6.get("/api/library", params={"include_samples": "true", "limit": 4, **({"cursor": cursor} if cursor else {})}).json()
        assert page["total"] == N_SAMPLES
        seen += [c["id"] for c in page["items"]]
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert seen == [c["id"] for c in full["items"]]
    side = v6.get("/api/library?include_samples=true&view=side_on").json()
    assert side["total"] >= 4 and all(c["view"] == "side_on" for c in side["items"])
    assert v6.get("/api/library?include_samples=true&q=indoor").json()["total"] == 1
    speed = v6.get("/api/library?include_samples=true&has_speed=true").json()
    assert [c["id"] for c in speed["items"]] == [REAR]  # only the simulated ball sample has a measured speed
    oldest = v6.get("/api/library?include_samples=true&sort=oldest").json()["items"]
    assert [c["id"] for c in oldest] == list(reversed([c["id"] for c in full["items"]]))
    _err(v6.get("/api/library?cursor=garbage!"), 422, "bad_cursor")
    _err(v6.get("/api/library?view=sideways"), 422)


def test_patch_delivery_label_and_tags(v6: TestClient):
    r = v6.patch(f"/api/deliveries/{SIDE_B3}", json={"label": "Ball 3\nnets", "tags": {"delivery_type": "yorker", "context": "nets"}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["card"]["label"] == "Ball 3 nets"  # control characters collapsed (F-23)
    assert body["tags"] == {"delivery_type": "yorker", "context": "nets"}
    tagged = v6.get("/api/library?include_samples=true&tag=yorker").json()
    assert [c["id"] for c in tagged["items"]] == [SIDE_B3]
    r = v6.patch(f"/api/deliveries/{SIDE_B3}", json={"tags": {"context": None}})
    assert r.json()["tags"] == {"delivery_type": "yorker", "context": None}
    _err(v6.patch(f"/api/deliveries/{SIDE_B3}", json={"tags": {"delivery_type": "doosra"}}), 422)
    _err(v6.patch(f"/api/deliveries/{SIDE_B3}", json={"label": "   "}), 422)
    _err(v6.patch("/api/deliveries/del_nope", json={"label": "x"}), 404, "not_found")


def test_detail_carries_v6_extras_and_compare_change(v6: TestClient):
    d = v6.get(f"/api/deliveries/{SIDE}").json()
    for key in ("tags", "deleted_at", "share", "event_edits", "radar", "note_media"):
        assert key in d
    assert "ball" in d["fact_sheet"]
    comp = v6.get(f"/api/compare?a={SIDE}&b={SIDE_B4}").json()
    rows = comp["rows"] + comp["extended_rows"]
    assert rows and all("change" in r for r in rows)
    assert {r["change"]["verdict"] for r in rows} <= {"changed_up", "changed_down", "no_change", "insufficient"}
    assert all(r["change"]["same_setup"] is True for r in rows)  # same session, same side-on view class


# ---- sessions -------------------------------------------------------------------------------------------------


def test_session_summary_shape(v6: TestClient):
    s = v6.get(f"/api/sessions/{SESSION}/summary").json()
    for key in ("session", "balls", "release_cloud", "pitch_map", "speeds", "crease", "drift", "view", "fps"):
        assert key in s
    assert len(s["balls"]) == N_SAMPLES
    for dr in s["drift"]:
        assert dr["trend"]["verdict"] in ("real_drift", "no_detectable_drift", "insufficient")
    _err(v6.get("/api/sessions/ses_nope/summary"), 404)


def test_session_patch_export(v6: TestClient):
    r = v6.patch(f"/api/sessions/{SESSION}", json={"title": "Tue nets", "notes": "windy"})
    assert r.status_code == 200 and r.json()["session"]["title"] == "Tue nets"
    _err(v6.patch(f"/api/sessions/{SESSION}", json={"title": ""}), 422)
    _err(v6.patch("/api/sessions/ses_nope", json={"title": "x"}), 404)

    v6.patch(f"/api/deliveries/{SIDE_B4}", json={"label": "=HYPERLINK(1)"})
    r = v6.get(f"/api/sessions/{SESSION}/export?format=csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(r.text)))
    assert rows and {"value", "ci_low", "ci_high", "interval_type", "interval_basis", "suppression_reason", "schema_version",
                     "pose_backend", "calibration_method"} <= set(rows[0])
    labels = {row["label"] for row in rows}
    assert "'=HYPERLINK(1)" in labels and "=HYPERLINK(1)" not in labels  # formula injection neutralised
    assert all(row["value"] == "" for row in rows if row["suppressed"] == "True")
    j = v6.get(f"/api/sessions/{SESSION}/export?format=json").json()
    assert j["provenance"]["schema_version"] and len(j["rows"]) == len(rows)
    _err(v6.get(f"/api/sessions/{SESSION}/export?format=xlsx"), 422)


def test_session_soft_delete_cascade_and_restore(studio_client: TestClient):
    c = studio_client
    r = c.delete(f"/api/sessions/{SESSION}")
    assert r.status_code == 200 and r.json()["soft"] is True
    assert c.get("/api/library?include_samples=true").json()["total"] == 0
    deleted = c.get("/api/deleted").json()
    assert [s["id"] for s in deleted["sessions"]] == [SESSION]
    assert len(deleted["deliveries"]) == N_SAMPLES and all(d["with_session"] for d in deleted["deliveries"])
    _err(c.delete(f"/api/sessions/{SESSION}"), 404)
    assert c.post(f"/api/sessions/{SESSION}/restore").status_code == 200
    assert c.get("/api/library?include_samples=true").json()["total"] == N_SAMPLES
    _err(c.post(f"/api/sessions/{SESSION}/restore"), 409, "not_deleted")


# ---- delete, restore, purge -----------------------------------------------------------------------------------


def test_delivery_soft_delete_restore_hard_delete_and_purge(studio_client: TestClient):
    c = studio_client
    r = c.delete(f"/api/deliveries/{SIDE_B2}")
    assert r.status_code == 200 and r.json()["soft"] is True and r.json()["purge_at"]
    _err(c.get(f"/api/deliveries/{SIDE_B2}"), 404)
    assert [d["id"] for d in c.get("/api/deleted").json()["deliveries"]] == [SIDE_B2]
    assert c.post(f"/api/deliveries/{SIDE_B2}/restore").json() == {"restored": True, "delivery_id": SIDE_B2}
    assert c.get(f"/api/deliveries/{SIDE_B2}").status_code == 200
    _err(c.post(f"/api/deliveries/{SIDE_B2}/restore"), 409)
    _err(c.post("/api/deliveries/del_nope/restore"), 404)

    assert c.delete(f"/api/deliveries/{SIDE_B3}?hard=true").json()["soft"] is False
    _err(c.post(f"/api/deliveries/{SIDE_B3}/restore"), 404)

    # Purge: items soft-deleted more than 30 days ago go for good at startup.
    app = c.app
    db = app.state.db
    c.delete(f"/api/deliveries/{SIDE_B4}")
    old = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat(timespec="seconds")
    with sqlite3.connect(db.db_path) as con:
        con.execute("UPDATE deliveries SET deleted_at = ? WHERE id = ?", (old, SIDE_B4))
    data_dir = Path(db.get_delivery(SIDE_B4)["data_dir"])
    assert store_v6.purge_expired(db, app.state.sessions_root)["deliveries"] == 1
    assert db.get_delivery(SIDE_B4) is None and not data_dir.exists()


def test_hard_deleted_sample_stays_deleted_after_restart(studio_app: Any, studio_data_dir: Path):
    from bowling_biomech.server.app import create_app

    c = make_client(studio_app)
    r = c.patch(f"/api/deliveries/{SIDE_B3}", json={"label": "Renamed"})
    assert set(r.json()) >= {"delivery", "card", "story"} and r.json()["delivery"]["label"] == "Renamed"
    assert c.delete(f"/api/deliveries/{SIDE_B3}?hard=true").json() == {"deleted": True, "delivery_id": SIDE_B3, "soft": False}
    studio_app.state.jobs.shutdown()
    again = create_app(data_root=studio_data_dir, seed_demo=True)  # seeding runs again on boot
    try:
        c2 = make_client(again)
        _err(c2.get(f"/api/deliveries/{SIDE_B3}"), 404)
        assert c2.get("/api/library?include_samples=true").json()["total"] == N_SAMPLES - 1
    finally:
        again.state.jobs.shutdown()


# ---- baseline -------------------------------------------------------------------------------------------------


def test_baseline_same_view(v6: TestClient):
    r = v6.get(f"/api/deliveries/{SIDE_B4}/baseline?n=10")
    assert r.status_code == 200
    b = r.json()
    assert b["view"] == "side_on" and b["n_used"] >= 1
    assert b["metrics"]
    m = b["metrics"][0]
    assert {"key", "label", "unit", "this", "baseline", "change"} <= set(m)
    assert m["baseline"]["n"] >= 1 and m["change"]["verdict"] in ("changed_up", "changed_down", "no_change", "insufficient")
    assert m["change"]["same_setup"] is True
    first = v6.get(f"/api/deliveries/{SIDE}/baseline").json()  # the first side-on ball has nothing before it
    assert first["n_used"] == 0 and first["note"]
    _err(v6.get(f"/api/deliveries/{SIDE_B4}/baseline?n=0"), 422)
    _err(v6.get("/api/deliveries/del_nope/baseline"), 404)


# ---- events ---------------------------------------------------------------------------------------------------


def test_event_override_recomputes_and_logs(studio_client: TestClient):
    c = studio_client
    before = c.get(f"/api/deliveries/{SIDE}").json()["fact_sheet"]["events"]
    br0 = before["br"]["frame_idx"]
    r = c.post(f"/api/deliveries/{SIDE}/events", json={"br": br0 + 2}, headers={"X-SPA-Editor": "Coach Sam"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["fact_sheet"]["events"]["br"]["frame_idx"] == br0 + 2
    assert d["fact_sheet"]["events"]["br"]["detection_method"] == "human_verified_override"
    edit = d["event_edits"][-1]
    assert edit["event"] == "br" and edit["who"] == "Coach Sam" and edit["new"] == br0 + 2 and edit["reset"] is False
    assert d["delivery"]["overrides"]["event_overrides"]["br_frame"] == br0 + 2
    r = c.post(f"/api/deliveries/{SIDE}/events", json={"br": None})
    assert r.status_code == 200
    assert "event_overrides" not in r.json()["delivery"]["overrides"]
    assert r.json()["event_edits"][-1]["reset"] is True
    _err(c.post(f"/api/deliveries/{SIDE}/events", json={}), 422)
    _err(c.post(f"/api/deliveries/{SIDE}/events", json={"ffc": br0 + 5}), 422, "event_order")
    _err(c.post(f"/api/deliveries/{SIDE}/events", json={"br": 99999}), 422, "frame_out_of_range")
    _err(c.post(f"/api/deliveries/{SIDE}/events", json={"bfc": -1}), 422)


# ---- ball -----------------------------------------------------------------------------------------------------


def test_ball_suggest_mark_persist_and_clear(studio_client: TestClient):
    c = studio_client
    sug = c.get(f"/api/deliveries/{STEYN}/ball/suggest")
    assert sug.status_code == 200
    s = sug.json()
    assert {"candidates", "suggested_bounce", "note"} <= set(s)
    steyn_video = Path(c.app.state.db.get_delivery(STEYN)["video_path"])
    if steyn_video.exists():
        assert len(s["candidates"]) >= 8 and s["suggested_bounce"] is not None
    bounce = s["suggested_bounce"] or {"frame": 51, "x": 744.0, "y": 624.0}
    if not steyn_video.exists():
        _err(c.post(f"/api/deliveries/{STEYN}/ball", json={"bounce_frame": bounce["frame"], "bounce_px": [bounce["x"], bounce["y"]]}), 409)
        return
    r = c.post(f"/api/deliveries/{STEYN}/ball", json={"bounce_frame": bounce["frame"], "bounce_px": [bounce["x"], bounce["y"]], "bounce_source": "suggested_confirmed"})
    assert r.status_code == 200, r.text
    ball = BallAnalysis.model_validate(r.json())
    if ball.status == "refused":
        assert ball.refusal_reason and ball.unlock_hint
    assert ball.anchors is not None and ball.anchors.bounce_source == "suggested_confirmed"
    detail = c.get(f"/api/deliveries/{STEYN}").json()
    assert detail["fact_sheet"]["ball"]["anchors"]["bounce_frame"] == bounce["frame"]
    # A recompute (event edit) re-measures the ball from the stored marks instead of dropping it.
    br = detail["fact_sheet"]["events"]["br"]["frame_idx"]
    after = c.post(f"/api/deliveries/{STEYN}/events", json={"br": br}).json()
    assert after["fact_sheet"]["ball"] is not None
    _err(c.post(f"/api/deliveries/{STEYN}/ball", json={"bounce_frame": 51, "bounce_px": [5000, 10]}), 422, "point_out_of_frame")
    _err(c.post(f"/api/deliveries/{STEYN}/ball", json={"bounce_frame": 9999, "bounce_px": [10, 10]}), 422, "frame_out_of_range")
    # A synthetic sample with no ball in its video (no real video, no simulated ball) still refuses a mark.
    _err(c.post(f"/api/deliveries/{SIDE}/ball", json={"bounce_frame": 51, "bounce_px": [10, 10]}), 409, "no_ball_video")
    assert c.delete(f"/api/deliveries/{STEYN}/ball").json()["cleared"] is True
    assert c.get(f"/api/deliveries/{STEYN}").json()["fact_sheet"]["ball"] is None
    assert c.get(f"/api/deliveries/{SIDE}/ball/suggest").json()["candidates"] == []


# ---- thumbnails -----------------------------------------------------------------------------------------------


def test_thumbnail_cropped_and_cached(v6: TestClient):
    r = v6.get(f"/api/deliveries/{SIDE}/thumb.jpg?event=br&w=320")
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    img = cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_COLOR)
    h, w = img.shape[:2]
    assert w == 320 and h > w  # portrait crop around the bowler, not the landscape frame
    etag = r.headers["etag"]
    assert v6.get(f"/api/deliveries/{SIDE}/thumb.jpg?event=br&w=320", headers={"If-None-Match": etag}).status_code == 304
    assert v6.get(f"/api/deliveries/{SIDE}/thumb.jpg?event=ffc&w=320").headers["etag"] != etag
    _err(v6.get(f"/api/deliveries/{SIDE}/thumb.jpg?event=kick"), 422)
    _err(v6.get("/api/deliveries/del_nope/thumb.jpg"), 404)


# ---- dictionary, drills, plan ---------------------------------------------------------------------------------


def test_dictionary_and_drills(v6: TestClient):
    dic = v6.get("/api/metrics/dictionary").json()
    keys = {e["key"] for e in dic}
    assert {"ball_speed_kmh", "ball_length_from_stumps_m", "ball_line_from_middle_m"} <= keys
    assert {"key", "label", "plain_label", "unit", "phase", "definition", "views", "interval_method"} <= set(dic[0])
    drills = v6.get("/api/drills").json()
    assert drills and {"id", "title", "body_area", "level", "steps", "exit_criterion", "general"} <= set(drills[0])
    _err(v6.post("/api/metrics/dictionary", json={}), 405)


def test_plan_focus_drills_logs_retest(v6: TestClient):
    drill = v6.get("/api/drills").json()[0]["id"]
    assert v6.get(f"/api/bowlers/{BOWLER}/plan").json() == {"focus": None, "drills": [], "logs": [], "retest": None}
    r = v6.post(f"/api/bowlers/{BOWLER}/plan", json={"focus": {"metric_key": "front_knee_br_deg", "delivery_id": SIDE}, "drill_ids": [drill]})
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan["focus"]["metric_key"] == "front_knee_br_deg" and plan["focus"]["retest_due"] and plan["focus"]["frame"] is not None
    assert [d["drill_id"] for d in plan["drills"]] == [drill]
    r = v6.post(f"/api/bowlers/{BOWLER}/plan/log", json={"date": "2026-11-20", "drill_id": drill, "reps": 10, "good_reps": 7})
    assert r.status_code == 200 and r.json()["logs"][0]["good_reps"] == 7
    r = v6.post(f"/api/bowlers/{BOWLER}/plan", json={"retest_delivery_id": SIDE_B4})
    retest = r.json()["retest"]
    assert retest["delivery_id"] == SIDE_B4 and retest["change"]["verdict"] in ("changed_up", "changed_down", "no_change", "insufficient")
    assert retest["change"]["same_setup"] is True
    _err(v6.post(f"/api/bowlers/{BOWLER}/plan", json={"focus": {"metric_key": "nope"}}), 422, "unknown_metric")
    _err(v6.post(f"/api/bowlers/{BOWLER}/plan", json={"drill_ids": ["nope"]}), 422, "unknown_drill")
    _err(v6.post(f"/api/bowlers/{BOWLER}/plan", json={"retest_delivery_id": SIDE}), 422, "same_ball")
    _err(v6.post(f"/api/bowlers/{BOWLER}/plan", json={"retest_delivery_id": REAR}), 422, "different_view")
    _err(v6.post(f"/api/bowlers/{BOWLER}/plan/log", json={"date": "2026-11-20", "drill_id": drill, "reps": 3, "good_reps": 5}), 422)
    _err(v6.get("/api/bowlers/bwl_nope/plan"), 404)


def test_plan_refuses_icc_focus_and_keeps_retest_on_date_only_edit(v6: TestClient):
    r = v6.post(f"/api/bowlers/{BOWLER}/plan", json={"focus": {"metric_key": "front_knee_br_deg", "delivery_id": SIDE}})
    focus = r.json()["focus"]
    for key in ("icc_elbow_legality_verdict", "ICC_elbow_x", "bowling_elbow_legality"):
        _err(v6.post(f"/api/bowlers/{BOWLER}/plan", json={"focus": {"metric_key": key}}), 422, "refused_metric")
    assert v6.get(f"/api/bowlers/{BOWLER}/plan").json()["focus"] == focus
    r = v6.post(f"/api/bowlers/{BOWLER}/plan", json={"retest_delivery_id": SIDE_B4})
    assert r.json()["retest"]["delivery_id"] == SIDE_B4
    # Only the retest date changes: the focus ball, frame, set time and recorded retest stay.
    r = v6.post(f"/api/bowlers/{BOWLER}/plan", json={"focus": {"metric_key": "front_knee_br_deg", "retest_due": "2027-01-15"}})
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan["focus"] == {**focus, "retest_due": "2027-01-15"}
    assert plan["retest"]["delivery_id"] == SIDE_B4
    # A different metric starts a new focus and drops the retest.
    plan = v6.post(f"/api/bowlers/{BOWLER}/plan", json={"focus": {"metric_key": "trunk_flexion_br_deg"}}).json()
    assert plan["focus"]["metric_key"] == "trunk_flexion_br_deg" and plan["focus"]["delivery_id"] is None and plan["retest"] is None


# ---- bowler, squad --------------------------------------------------------------------------------------------


def test_bowler_profile_get_patch_delete(studio_client: TestClient):
    c = studio_client
    b = c.get(f"/api/bowlers/{BOWLER}").json()["bowler"]
    assert b["pitch_length_m"] == pytest.approx(20.12) and b["growth_spurt"] is False and b["height_m"] is None
    assert b["delivery_count"] == N_SAMPLES
    r = c.patch(f"/api/bowlers/{BOWLER}", json={"height_m": 1.72, "growth_spurt": True, "pitch_length_m": 19.2, "age_band": "U15"})
    p = r.json()["bowler"]
    assert p["height_m"] == 1.72 and p["growth_spurt"] is True and p["pitch_length_m"] == 19.2 and p["age_band"] == "u15"
    assert p["hide_name_on_share"] is True  # juniors default to hidden names on shares
    _err(c.patch(f"/api/bowlers/{BOWLER}", json={"pitch_length_m": 25}), 422)
    _err(c.patch(f"/api/bowlers/{BOWLER}", json={"bowling_arm": "both"}), 422)
    _err(c.delete(f"/api/bowlers/{BOWLER}"), 422, "confirm_required")
    _err(c.delete(f"/api/bowlers/{BOWLER}?confirm=wrong"), 422, "confirm_required")
    assert c.delete(f"/api/bowlers/{BOWLER}", params={"confirm": "Sample bowler"}).json()["deleted"] is True
    _err(c.get(f"/api/bowlers/{BOWLER}"), 404)
    assert c.get("/api/library?include_samples=true").json()["total"] == 0


def test_squad(v6: TestClient):
    sq = v6.get("/api/squad").json()
    row = next(r for r in sq if r["bowler"]["id"] == BOWLER)
    assert {"bowler", "last_session", "week", "focus", "trends", "pain_flag"} <= set(row)
    assert row["week"]["status"] in ("under", "within", "over", "unknown")
    assert row["last_session"]["id"] == SESSION
    assert all(t["verdict"] in ("changed_up", "changed_down", "no_change", "insufficient") for t in row["trends"])


# ---- sharing --------------------------------------------------------------------------------------------------


def test_share_create_read_revoke(v6: TestClient):
    v6.post(f"/api/deliveries/{SIDE}/notes", json={"body": "private coach note", "frame_idx": 3})
    sh = v6.post(f"/api/deliveries/{SIDE}/share").json()["share"]
    expires = datetime.fromisoformat(sh["expires_at"])
    assert timedelta(days=6, hours=23) < expires - datetime.now(timezone.utc) <= timedelta(days=7)
    assert v6.get(f"/api/deliveries/{SIDE}").json()["share"]["token"] == sh["token"]
    pub = TestClient(v6.app, base_url="http://localhost")  # no install token: read-only link
    body = pub.get(f"/api/share/{sh['token']}").json()
    assert body["notes"] == [] and body["fact_sheet"]["events"]
    assert "report_markdown" not in body and "overrides" not in body["delivery"]
    with_notes = v6.post(f"/api/deliveries/{SIDE}/share", json={"days": 2, "include_notes": True}).json()["share"]
    assert any(n["body"] == "private coach note" for n in pub.get(f"/api/share/{with_notes['token']}").json()["notes"])
    assert v6.delete(f"/api/share/{sh['token']}").json()["revoked"] is True
    _err(pub.get(f"/api/share/{sh['token']}"), 410, "share_revoked")
    _err(pub.get("/api/share/not-a-token"), 404)
    _err(v6.post(f"/api/deliveries/{SIDE}/share", json={"days": 90}), 422)
    _err(pub.delete(f"/api/share/{with_notes['token']}"), 403)  # revoking needs the install token
    expired = v6.post(f"/api/deliveries/{SIDE}/share").json()["share"]["token"]
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(timespec="seconds")
    with sqlite3.connect(v6.app.state.db.db_path) as con:
        con.execute("UPDATE v6_shares SET expires_at = ? WHERE token = ?", (past, expired))
    _err(pub.get(f"/api/share/{expired}"), 410, "share_expired")


# ---- exports --------------------------------------------------------------------------------------------------


def test_bowler_export_zip(v6: TestClient):
    r = v6.get(f"/api/export/bowler/{BOWLER}")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    z = zipfile.ZipFile(io.BytesIO(r.content))
    names = set(z.namelist())
    assert {"README.txt", "bowler.json", "sessions.json", "plan.json", "workload_logs.csv"} <= names
    assert f"balls/{SIDE}/fact_sheet.json" in names and f"balls/{SIDE}/notes.json" in names
    metric_csv = z.read("metrics/front_knee_br_deg.csv").decode()
    rows = list(csv.DictReader(io.StringIO(metric_csv)))
    assert rows and {"value", "ci_low", "ci_high", "interval_basis"} <= set(rows[0])
    assert not any(n.endswith(".mp4") for n in names)  # include_video defaults to false
    _err(v6.get("/api/export/bowler/bwl_nope"), 404)


# ---- voice-over -----------------------------------------------------------------------------------------------


def test_voiceover_upload_and_media(v6: TestClient):
    webm = b"\x1aE\xdf\xa3" + b"\x00" * 512
    r = v6.post(f"/api/deliveries/{SIDE_B2}/voiceover", files={"media": ("lesson.webm", webm, "video/webm")}, data={"frame_idx": "12", "duration_s": "3.5"})
    assert r.status_code == 200, r.text
    note = r.json()["note"]
    assert note["tag"] == "voiceover" and note["media_url"].endswith("/media")
    m = v6.get(note["media_url"])
    assert m.status_code == 200 and m.headers["content-type"] == "video/webm" and m.content == webm
    assert note["id"] in v6.get(f"/api/deliveries/{SIDE_B2}").json()["note_media"]
    _err(v6.post(f"/api/deliveries/{SIDE_B2}/voiceover", files={"media": ("x.webm", b"not a webm file", "video/webm")}), 415)
    _err(v6.post(f"/api/deliveries/{SIDE_B2}/voiceover", files={"media": ("x.txt", webm, "text/plain")}), 415)
    v6.delete(f"/api/deliveries/{SIDE_B2}/notes/{note['id']}")
    _err(v6.get(note["media_url"]), 404)


# ---- radar field log ------------------------------------------------------------------------------------------


def _measured_ball(value: float, half: float) -> BallAnalysis:
    def m(key: str, unit: str, v: float, h: float) -> MetricEstimate:
        return MetricEstimate(key=key, label=key, unit=unit, value=v, ci_low=v - h, ci_high=v + h,
                              observability=ObservabilityGrade.MODERATE, empirical_reference="test", literature_source="test", phase="ball")
    return BallAnalysis(status="measured", speed_kmh=m("ball_speed_kmh", "km/h", value, half),
                        avg_speed_kmh=m("ball_avg_speed_kmh", "km/h", value - 7, half),
                        length_from_stumps_m=m("ball_length_from_stumps_m", "m", 6.5, 0.6),
                        line_from_middle_m=m("ball_line_from_middle_m", "m", 0.1, 0.1), bounce_world_m=(13.6, 0.1))


def test_radar_reading_and_field_log(studio_client: TestClient):
    c = studio_client
    db = c.app.state.db
    for did, ours in ((SIDE, 130.0), (SIDE_B2, 124.0)):
        fs = BiomechanicalFactSheet.model_validate_json(db.get_delivery(did)["fact_sheet_json"])
        store_v6.update_fact_sheet(db, did, fs.model_copy(update={"ball": _measured_ball(ours, 6.0)}).model_dump_json())
    assert c.put(f"/api/deliveries/{SIDE}/radar", json={"radar_kmh": 133.0, "device": "Stalker Pro"}).json()["radar"]["radar_kmh"] == 133.0
    c.put(f"/api/deliveries/{SIDE_B2}/radar", json={"radar_kmh": 135.0})
    c.put(f"/api/deliveries/{SIDE_B3}/radar", json={"radar_kmh": 120.0})  # no measured ball: not in the log
    log = c.get(f"/api/field-log?bowler_id={BOWLER}").json()
    assert log["n"] == 2
    assert log["bias_kmh"] == pytest.approx(((130 - 133) + (124 - 135)) / 2)
    assert log["mae_kmh"] == pytest.approx(7.0) and log["min_kmh"] == pytest.approx(-11.0) and log["max_kmh"] == pytest.approx(-3.0)
    assert log["sd_kmh"] is not None
    within = {r["delivery_id"]: r["within_interval"] for r in log["rows"]}
    assert within == {SIDE: True, SIDE_B2: False}
    # The radar value never feeds back into our estimate.
    d = c.get(f"/api/deliveries/{SIDE}").json()
    assert d["fact_sheet"]["ball"]["speed_kmh"]["value"] == 130.0 and d["radar"]["radar_kmh"] == 133.0
    assert c.put(f"/api/deliveries/{SIDE}/radar", json={"radar_kmh": None}).json()["radar"] is None
    assert c.get(f"/api/field-log?bowler_id={BOWLER}").json()["n"] == 1
    _err(c.put(f"/api/deliveries/{SIDE}/radar", json={"radar_kmh": 400}), 422)
    _err(c.put("/api/deliveries/del_nope/radar", json={"radar_kmh": 120}), 404)
    _err(c.get("/api/field-log?bowler_id=bwl_nope"), 404)


# ---- security -------------------------------------------------------------------------------------------------


def test_state_changing_v6_calls_need_the_install_token(v6: TestClient):
    anon = TestClient(v6.app, base_url="http://localhost")
    _err(anon.patch(f"/api/deliveries/{SIDE}", json={"label": "x"}), 403)
    _err(anon.delete(f"/api/deliveries/{SIDE}"), 403)
    assert anon.get("/api/library?include_samples=true").status_code == 200
