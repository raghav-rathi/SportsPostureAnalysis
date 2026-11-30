"""Studio v7 learn endpoints (spec 6): the action guide, the guided ball review, self-checks ("Your eye"), the next
step and the plan focus origin."""

from __future__ import annotations

import io
import json
import re
import shutil
import sqlite3
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

import pytest
from fastapi.testclient import TestClient

from bowling_biomech import action_guide as guide
from bowling_biomech.drills_library import get_drill
from bowling_biomech.metrics_dictionary import DICTIONARY_KEYS
from bowling_biomech.schemas import BiomechanicalFactSheet
from bowling_biomech.server import store_v6
from bowling_biomech.server.db import StudioDatabase
from bowling_biomech.stage6_coach_copilot import verify_coach_response
from bowling_biomech.workload_acwr import PAIN_REFERRAL_TEXT

from conftest import make_client

ROOT = Path(__file__).resolve().parents[1]
SIDE = "del_demo_side_240"
REAR = "del_demo_rear_240"
SAMPLE_BOWLER = "bwl_demo"
STORY_IDS = {"front_leg_brace", "trunk_whip", "side_bend", "shoulder_alignment", "runup_stride"}
SPEC_CP_FIELDS = {
    "id", "phase_id", "title", "one_liner", "look_for", "common_faults", "self_check_question", "why", "evidence",
    "metric_keys", "best_views", "highlight_joints", "drill_ids",
}
_vocab = (ROOT / "web" / "src" / "lib" / "vocabulary.ts").read_text(encoding="utf-8")
BANNED_WORDS = re.findall(r'"([^"]+)"', re.search(r"BANNED_WORDS\s*=\s*\[(.*?)\]", _vocab, re.S).group(1))  # type: ignore[union-attr]
DASHES = ("\u2013", "\u2014")


@pytest.fixture(scope="module")
def v7(seeded_studio_template: Path, tmp_path_factory: pytest.TempPathFactory) -> Iterator[TestClient]:
    """One seeded copy shared by the read-only tests in this module."""
    from bowling_biomech.server.app import create_app

    dest = tmp_path_factory.mktemp("v7_learn") / "studio"
    shutil.copytree(seeded_studio_template, dest)
    app = create_app(data_root=dest, seed_demo=True)
    yield make_client(app)
    app.state.jobs.shutdown()


def _strings(obj: Any, skip: tuple = ()) -> Iterator[str]:
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k not in skip:
                yield from _strings(v, skip)
    elif isinstance(obj, list):
        for v in obj:
            yield from _strings(v, skip)


def _wording_ok(texts: List[str]) -> None:
    for t in texts:
        low = t.lower()
        assert not any(w in low for w in BANNED_WORDS), f"banned word in: {t}"
        assert not any(d in t for d in DASHES), f"dash in: {t}"


def _guide_prose(g: Dict[str, Any]) -> List[str]:
    """Every teaching string of the guide (citations in `sources` and figure data excluded)."""
    out = [s for p in g["phases"] for s in (p["title"], p["summary"])]
    for c in g["checkpoints"]:
        out += [c["title"], c["one_liner"], c["self_check_question"], c["why"], c["evidence"]["summary"], *c["look_for"]]
        out += [s for f in c["common_faults"] for s in (f["title"], f["looks_like"])]
    return out + list(g["notices"])


def _review_texts(review: Dict[str, Any]) -> List[str]:
    out = [review["summary"]["headline"], review["summary"]["capture_line"], review["summary"]["counts_line"], review["summary"]["lead"]]
    out += [review["next"]["title"], review["next"]["body"]]
    for st in review["steps"]:
        out += [st["sentence"], st["detail"]]
        out += [s["sentence"] for s in st["supporting"] if s["sentence"]]
        if st["unlock"]:
            out.append(st["unlock"]["text"])
    return out


def _step_sentences(review: Dict[str, Any]) -> List[str]:
    out: List[str] = []
    for st in review["steps"]:
        out.append(st["sentence"])
        out += [s["sentence"] for s in st["supporting"] if s["sentence"]]
        if st["unlock"]:
            out.append(st["unlock"]["text"])
    return out


# ---- the guide -------------------------------------------------------------------------------------------------


def test_guide_content_keys_drills_sources_and_wording(v7: TestClient) -> None:
    r = v7.get("/api/learn/guide")
    assert r.status_code == 200, r.text
    g = r.json()
    assert g["schema_version"] == "action_guide/1" and g["arm"] == "right" and g["latest"] == {}
    assert [p["id"] for p in g["phases"]] == ["runup", "back_foot", "front_foot", "release", "follow_through", "rhythm"]
    ids = [c["id"] for c in g["checkpoints"]]
    assert 12 <= len(ids) <= 15 and len(set(ids)) == len(ids) and STORY_IDS <= set(ids)
    assert sorted(i for p in g["phases"] for i in p["checkpoint_ids"]) == sorted(ids)
    for c in g["checkpoints"]:
        assert SPEC_CP_FIELDS <= set(c), c["id"]
        assert c["metric_keys"] and all(k in DICTIONARY_KEYS for k in c["metric_keys"]), c["id"]
        assert not any(k.lower().startswith("icc_") or "elbow_legality" in k.lower() for k in c["metric_keys"]), c["id"]
        assert all(get_drill(d) is not None for d in c["drill_ids"]), c["id"]
        ev = c["evidence"]
        assert ev["strength"] in ("strong", "mixed", "limited", "convention") and ev["summary"]
        assert ev["sources"] or ev["strength"] == "convention", c["id"]
        assert 2 <= len(c["look_for"]) <= 4 and c["common_faults"] and c["best_views"]
        assert all(0 <= j < 24 for j in c["highlight_joints"])
        # "Why it matters" leads with the point a bowler can act on; the research comes second, in two sentences at most.
        why = [s for s in re.split(r"(?<=[.!?])\s+", c["why"].strip()) if s]
        assert 1 <= len(why) <= 2, c["id"]
        assert not re.match(r"(In |Studies|Lab |A study|Research|Coaches )", why[0]), c["why"]
    for p in g["phases"]:
        fig = p["figure"]
        assert len(fig["joints2d"]) == 24 and len(fig["bones"]) == 23 and 0 < fig["ground_y"] <= 1
        assert all(0.0 <= x <= 1.0 and 0.0 <= y <= 1.0 for x, y in fig["joints2d"])
    assert any("ICC" in n for n in g["notices"]) and any("medical" in n for n in g["notices"])
    _wording_ok(list(_strings(g)))
    # Prose carries no digits apart from frame rates and the ICC sentence: numbers come only from measurements.
    for t in _guide_prose(g):
        assert not re.search(r"\d", re.sub(r"\b\d+ (?:fps|Hz)\b|\b3D\b", "", t)), t


def test_guide_and_review_text_pass_the_verifier(v7: TestClient) -> None:
    g = v7.get(f"/api/learn/guide?bowler_id={SAMPLE_BOWLER}").json()
    lib = v7.get("/api/library?include_samples=true").json()["items"]
    usable = [c["id"] for c in lib if c["usable"]]
    assert SIDE in usable and REAR in usable
    guide_numeric = [t for t in _guide_prose(g) if re.search(r"\d", t)]
    fs_by_id = {did: BiomechanicalFactSheet.model_validate(v7.get(f"/api/deliveries/{did}").json()["fact_sheet"]) for did in usable}
    for did, fs in fs_by_id.items():
        review = v7.get(f"/api/deliveries/{did}/review").json()
        assert review["usable"] is True
        texts = _step_sentences(review) + guide_numeric
        texts += [review["summary"]["capture_line"], review["summary"]["counts_line"], review["summary"]["lead"],
                  review["next"]["body"], review["next"]["title"]]
        for t in texts:
            ok, viols = verify_coach_response(t, fs)
            assert ok, f"{did}: {t} -> {viols}"
        assert not re.search(r"\d", review["summary"]["counts_line"] + review["summary"]["lead"])  # counts in words
        _wording_ok(_review_texts(review))
    # The capture line is grounded at any frame rate, not only the rates the verifier knows by name.
    side = fs_by_id[SIDE]
    for fps in (24.0, 23.976, 48.0, 180.0, 179.6, 240.0):
        fs = side.model_copy(update={"audit": side.audit.model_copy(update={"fps": fps})})
        line = guide.capture_line(fs)
        assert line.startswith("Filmed side-on at ") and "checks" not in line
        ok, viols = verify_coach_response(line, fs)
        assert ok, f"{fps}: {line} -> {viols}"
    edited = side.model_copy(update={"audit": side.audit.model_copy(update={"timebase_unreliable": True})})
    assert guide.capture_line(edited) == (
        "Filmed side-on at 240 fps. This clip has repeated or retimed frames, so timing and speed checks were withheld."
    )
    assert guide.counts_line({"on_track": 2, "uncertain": 5, "not_visible": 1}) == "Two on track, five too uncertain to call, one not measured on this clip."
    leads = {
        "stand_out": guide.review_lead({"watch": 1, "uncertain": 3}),
        "fine": guide.review_lead({"on_track": 2, "uncertain": 3}),
        "own_eye": guide.review_lead({"uncertain": 3, "no_reference": 2, "not_visible": 9}),
    }
    assert "stand out" in leads["stand_out"] and "look fine" in leads["fine"] and "your own eye" in leads["own_eye"]
    assert "normal for one phone" in leads["own_eye"]
    _wording_ok(list(leads.values()))
    for t in leads.values():
        ok, viols = verify_coach_response(t, side)
        assert ok and not re.search(r"\d", t), t
    # With no focus to suggest, "looks fine" is said only when the ball settled a check.
    fine = guide.nothing_flagged_body([{"status": "on_track"}, {"status": "uncertain"}], "this ball")
    unsettled = guide.nothing_flagged_body([{"status": "uncertain"}, {"status": "not_visible"}], "your latest ball")
    assert "look fine" in fine and "look fine" not in unsettled
    assert unsettled.startswith("Your latest ball could not settle any check")
    _wording_ok([fine, unsettled])
    for t in (fine, unsettled):
        ok, viols = verify_coach_response(t, side)
        assert ok, f"{t} -> {viols}"
    for cid, e in g["latest"].items():
        for t in (e["sentence"], (e["unlock"] or {}).get("text")):
            if t:
                ok, viols = verify_coach_response(t, fs_by_id[e["delivery_id"]])
                assert ok, f"latest {cid}: {t} -> {viols}"
        _wording_ok([t for t in (e["sentence"], (e["unlock"] or {}).get("text")) if t])


def test_guide_latest_uses_samples_when_the_bowler_has_no_balls(v7: TestClient) -> None:
    g = v7.get(f"/api/learn/guide?bowler_id={SAMPLE_BOWLER}").json()
    assert set(g["latest"]) == {c["id"] for c in g["checkpoints"]}
    brace = g["latest"]["front_leg_brace"]
    assert brace["state"] == "measured" and brace["is_sample"] is True and brace["delivery_id"]
    assert brace["metric"]["ci_low"] is not None and brace["metric"]["ci_high"] is not None
    assert brace["sentence"] and "likely" in brace["sentence"]
    assert brace["frame_url"].startswith(f"/api/deliveries/{brace['delivery_id']}/frame/")
    for e in g["latest"].values():
        assert e["state"] in ("measured", "not_visible")
        if e["state"] == "not_visible":
            assert e["unlock"]["text"] and e["unlock"]["film_guide_section"]
    assert v7.get("/api/learn/guide?bowler_id=bwl_nope").status_code == 404
    assert v7.get("/api/learn/guide?arm=sideways").status_code == 422


def test_not_measured_reasons_fit_the_clips_own_view(v7: TestClient) -> None:
    """A not-measured step never blames a view the clip was not filmed from, and never tells the user to film
    from the view they already used unless the advice is about frame rate, timing or framing."""
    seen_from = {"side_on": "from side-on", "behind": "from behind the bowler", "front_on": "from in front"}
    film_from = {"side_on": "Film side-on", "behind": "Film from behind the bowler", "front_on": "Film from in front"}
    lib = v7.get("/api/library?include_samples=true").json()["items"]
    checked = 0
    for card in (c for c in lib if c["usable"]):
        view = card["view"]
        for st in v7.get(f"/api/deliveries/{card['id']}/review").json()["steps"]:
            if st["state"] != "not_visible":
                continue
            checked += 1
            named = [v for v, phrase in seen_from.items() if f"cannot be seen clearly {phrase}" in st["sentence"]]
            assert not named or named == [view], (card["id"], st["checkpoint"]["id"], st["sentence"])
            assert "behind or in front" not in st["sentence"] or view not in ("side_on", "oblique"), st["sentence"]
            if named:
                assert view not in st["checkpoint"]["best_views"], (card["id"], st["checkpoint"]["id"])
            u = st["unlock"]
            if u and view in film_from and film_from[view] in u["text"]:
                assert u["film_guide_section"] in ("fps", "framing"), (card["id"], st["checkpoint"]["id"], u)
    assert checked


def test_metric_dictionary_marks_superseded_duplicates(v7: TestClient) -> None:
    entries = v7.get("/api/metrics/dictionary").json()
    by_key = {e["key"]: e for e in entries}
    live = [e for e in entries if not e.get("superseded_by")]
    labels = [e["plain_label"] for e in live]
    assert len(labels) == len(set(labels)), sorted(l for l in labels if labels.count(l) > 1)
    sup = {e["key"]: e["superseded_by"] for e in entries if e.get("superseded_by")}
    assert sup == {
        "front_knee_change_ffc_br_deg": "front_knee_change_deg", "release_hand_height_m": "release_height_m",
        "tempo_stride_duration_ms": "bfc_to_ffc_ms", "tempo_braking_to_br_ms": "ffc_to_br_ms",
    }
    for old, new in sup.items():
        assert new in by_key and not by_key[new].get("superseded_by") and by_key[new]["unit"] == by_key[old]["unit"]
    # The guide uses the surviving keys only.
    guide_keys = {k for c in guide.CHECKPOINTS for k in c["metric_keys"]}
    assert not guide_keys & set(sup)


def test_workload_text_spells_out_the_ecb_on_first_mention() -> None:
    from bowling_biomech.workload_acwr import compute_bowler_workload_analytics, workload_guidance

    today = datetime(2026, 11, 29).date()
    logs = [{"log_date": (today - timedelta(days=d)).isoformat(), "deliveries_count": 60, "session_type": "net",
             "max_spell_balls": 30, "rpe": None, "pain_when_bowling": d == 0} for d in (0, 1, 2, 3)]
    outputs: List[Any] = [
        compute_bowler_workload_analytics({"age_band": "u13", "growth_spurt": True}, logs, ref_date=today),
        compute_bowler_workload_analytics({"age_band": "u15"}, logs[1:], ref_date=today),
        compute_bowler_workload_analytics({"age_band": "adult"}, logs, ref_date=today),
        workload_guidance(14, 300, growth_spurt=True).model_dump(),  # type: ignore[union-attr]
        workload_guidance(30, 100).model_dump(),  # type: ignore[union-attr]
    ]

    def lines(obj: Any) -> Iterator[str]:
        if isinstance(obj, dict):
            if "document" in obj:  # a source record: the official document title
                return
            for k, v in obj.items():
                if not (k in ("source", "sources") and not isinstance(v, dict)):
                    yield from lines(v)
        elif isinstance(obj, list):
            for v in obj:
                yield from lines(v)
        elif isinstance(obj, str):
            yield obj

    hits = [t for o in outputs for t in lines(o) if "ECB" in t]
    assert hits
    for t in hits:
        assert t.index("ECB") > 0 and t[: t.index("ECB")].endswith("England and Wales Cricket Board ("), t


# ---- figures ---------------------------------------------------------------------------------------------------


def test_left_arm_figures_mirror_the_right_arm_ones(v7: TestClient) -> None:
    right = v7.get("/api/learn/guide?arm=right").json()
    left = v7.get("/api/learn/guide?arm=left").json()
    assert left["arm"] == "left"
    mirror = guide._MIRROR_IDX
    for pr, pl in zip(right["phases"], left["phases"]):
        jr, jl = pr["figure"]["joints2d"], pl["figure"]["joints2d"]
        for i in range(24):
            assert jl[i][0] == pytest.approx(1.0 - jr[mirror[i]][0], abs=1e-4)
            assert jl[i][1] == pytest.approx(jr[mirror[i]][1], abs=1e-9)
        assert pl["figure"]["bones"] == pr["figure"]["bones"]
    for cr, cl in zip(right["checkpoints"], left["checkpoints"]):
        assert sorted(cl["highlight_joints"]) == sorted(mirror[j] for j in cr["highlight_joints"])
    # The front leg of a right-arm bowler is the left leg.
    brace = next(c for c in right["checkpoints"] if c["id"] == "front_leg_brace")
    assert 4 in brace["highlight_joints"]  # lkne


# ---- the ball review -------------------------------------------------------------------------------------------


def test_review_of_the_side_on_sample_is_in_time_order(v7: TestClient) -> None:
    detail = v7.get(f"/api/deliveries/{SIDE}").json()
    n = detail["fact_sheet"]["audit"]["num_frames"]
    all_m = {**detail["fact_sheet"]["metrics"], **(detail["fact_sheet"].get("v5_metrics") or {}), **(detail["fact_sheet"].get("v6_metrics") or {})}
    r = v7.get(f"/api/deliveries/{SIDE}/review")
    assert r.status_code == 200, r.text
    rv = r.json()
    assert rv["usable"] is True and rv["refusal"] is None and rv["delivery_id"] == SIDE
    steps = rv["steps"]
    assert len(steps) == len(guide.CHECKPOINTS)
    frames = [s["moment"]["frame_idx"] for s in steps]
    assert all(isinstance(f, int) and 0 <= f < n for f in frames) and frames == sorted(frames)
    assert sum(rv["summary"]["counts"].values()) == len(steps)
    assert rv["summary"]["capture_line"] == "Filmed side-on at 240 fps." and rv["summary"]["counts_line"].endswith(".")
    assert rv["summary"]["lead"]
    for s in steps:
        assert s["phase"]["id"] == s["checkpoint"]["phase_id"] and s["moment"]["label"]
        assert s["frame_url"] == f"/api/deliveries/{SIDE}/frame/{s['moment']['frame_idx']}.jpg"
        if s["focus_box"] is not None:
            x0, y0, x1, y1 = s["focus_box"]
            assert 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1
        assert all(get_drill(d["id"]) is not None and d["title"] for d in s["drills"])
        if s["state"] == "measured":
            m = s["metric"]
            assert m["ci_low"] is not None and m["ci_high"] is not None and "likely" in s["sentence"]
            assert s["status"] == all_m[m["key"]]["verdict"]["status"]  # the backend verdict, never re-derived
        else:
            assert s["status"] == "not_visible" and s["metric"] is None and s["sentence"]
    assert any(s["focus_box"] for s in steps)
    side_bend = next(s for s in steps if s["checkpoint"]["id"] == "side_bend")
    assert side_bend["state"] == "not_visible" and side_bend["unlock"]["film_guide_section"] == "behind"
    # A sample ball belongs to the demo bowler: its next step is the generic card, never the demo bowler's plan.
    assert rv["next"]["kind"] == "set_focus" and rv["next"]["checkpoint_id"] is None and rv["next"]["title"] == "Pick one thing to work on"
    assert v7.get("/api/deliveries/del_nope/review").status_code == 404


# ---- constructed bowlers and balls -----------------------------------------------------------------------------


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds")


def _make_ball(app: Any, bowler_id: str, src_id: str, created_at: Optional[datetime] = None, fs_update: Optional[Dict[str, Any]] = None) -> str:
    """A ball of the bowler's own (not a sample): a copy of a seeded ball in its own data folder."""
    db: StudioDatabase = app.state.db
    src = db.get_delivery(src_id)
    assert src is not None
    ses = next((s for s in db.list_sessions() if s["bowler_id"] == bowler_id), None) or db.create_session(bowler_id, "Nets")
    did = f"del_t_{uuid.uuid4().hex[:8]}"
    ddir = Path(app.state.sessions_root) / ses["id"] / did
    shutil.copytree(src["data_dir"], ddir)

    def moved(p: str) -> str:
        return str(ddir / Path(p).relative_to(src["data_dir"])) if p and Path(p).is_relative_to(src["data_dir"]) else p

    fs_json = src["fact_sheet_json"]
    if fs_update:
        fs_json = BiomechanicalFactSheet.model_validate_json(fs_json).model_copy(update=fs_update).model_dump_json()
    db.upsert_delivery(did, ses["id"], f"Ball {did[-4:]}", ddir, video_path=moved(src["video_path"]), proxy_path=moved(src["proxy_path"]),
                       pipeline_mode="single_view", fact_sheet_json=fs_json, is_sample=False)
    if created_at is not None:
        with db._conn() as con:
            con.execute("UPDATE deliveries SET created_at = ? WHERE id = ?", (_iso(created_at), did))
    return did


def _new_bowler(app: Any, name: str = "Asha") -> str:
    return app.state.db.create_bowler(name, "right")["id"]


def test_unusable_ball_review_refuses_with_no_steps(studio_app: Any) -> None:
    c = make_client(studio_app)
    bid = _new_bowler(studio_app)
    did = _make_ball(studio_app, bid, SIDE, fs_update={"usable": False, "unusable_reason": "No clear overhead release was found."})
    rv = c.get(f"/api/deliveries/{did}/review").json()
    assert rv["usable"] is False and rv["steps"] == []
    assert rv["refusal"]["message"] and rv["next"]["kind"] == "refilm" and rv["next"]["body"]
    assert sum(rv["summary"]["counts"].values()) == 0
    # A slow-motion clip that only waits for its frame rate is never sent back to be filmed again.
    slow = _make_ball(studio_app, bid, SIDE, fs_update={
        "usable": False, "unusable_reason": "This looks like slow motion. What frame rate was it filmed at?",
        "metadata": {"refusal": {"code": "slow_motion_unconfirmed", "message": "This looks like slow motion. What frame rate was it filmed at?", "hint": "Pick the rate."}},
    })
    rv = c.get(f"/api/deliveries/{slow}/review").json()
    assert rv["usable"] is False and rv["next"]["kind"] == "set_fps" and "film it again" in rv["next"]["body"].lower()
    step = c.get(f"/api/bowlers/{bid}/next-step").json()
    assert step["kind"] == "set_fps" and step["cta"] == {"label": "Set the frame rate", "route": "ball", "params": {"id": slow}}
    _wording_ok([rv["next"]["title"], rv["next"]["body"]])


def test_self_check_round_trip_never_changes_a_verdict(studio_app: Any) -> None:
    c = make_client(studio_app)
    before = {s["checkpoint"]["id"]: s for s in c.get(f"/api/deliveries/{SIDE}/review").json()["steps"]}
    url = f"/api/deliveries/{SIDE}/checks/front_leg_brace"
    r = c.put(url, json={"answer": "needs_work"})
    assert r.status_code == 200, r.text
    assert r.json()["self_check"]["answer"] == "needs_work"
    after = {s["checkpoint"]["id"]: s for s in c.get(f"/api/deliveries/{SIDE}/review").json()["steps"]}
    assert after["front_leg_brace"]["self_check"]["answer"] == "needs_work" and after["front_leg_brace"]["self_check"]["updated_at"]
    for cid, s in before.items():
        assert after[cid]["status"] == s["status"] and after[cid]["metric"] == s["metric"] and after[cid]["sentence"] == s["sentence"]
    detail = c.get(f"/api/deliveries/{SIDE}").json()
    assert detail["story"]["checkpoints"][0]["status"] == before["front_leg_brace"]["status"]
    assert c.put(url, json={"answer": "looks_right"}).json()["self_check"]["answer"] == "looks_right"
    # Your eye on a shared sample stays on that ball's review: it never travels into any bowler's guide.
    latest = c.get(f"/api/learn/guide?bowler_id={SAMPLE_BOWLER}").json()["latest"]["front_leg_brace"]
    assert latest["is_sample"] is True and latest["self_check"] is None
    other = _new_bowler(studio_app, "Dev")
    assert c.get(f"/api/learn/guide?bowler_id={other}").json()["latest"]["front_leg_brace"]["self_check"] is None
    assert c.get(f"/api/deliveries/{SIDE}/review").json()["next"]["checkpoint_id"] is None
    own = _make_ball(studio_app, other, SIDE)
    c.put(f"/api/deliveries/{own}/checks/front_leg_brace", json={"answer": "unsure"})
    mine = c.get(f"/api/learn/guide?bowler_id={other}").json()["latest"]["front_leg_brace"]
    assert mine["is_sample"] is False and mine["self_check"] == {**mine["self_check"], "answer": "unsure", "delivery_id": own}
    z = zipfile.ZipFile(io.BytesIO(c.get(f"/api/export/bowler/{SAMPLE_BOWLER}").content))
    ball = json.loads(z.read(f"balls/{SIDE}/ball.json"))
    assert ball["self_checks"]["front_leg_brace"]["answer"] == "looks_right" and "reviewed_at" in ball
    assert c.delete(url).json()["cleared"] is True
    assert {s["checkpoint"]["id"]: s for s in c.get(f"/api/deliveries/{SIDE}/review").json()["steps"]}["front_leg_brace"]["self_check"] is None
    assert c.delete(url).json()["cleared"] is False
    assert c.put(f"/api/deliveries/{SIDE}/checks/nope", json={"answer": "unsure"}).json()["detail"]["code"] == "unknown_checkpoint"
    assert c.put(url, json={"answer": "great"}).status_code == 422
    assert c.put("/api/deliveries/del_nope/checks/front_leg_brace", json={"answer": "unsure"}).status_code == 404


def test_guide_latest_names_the_newest_measuring_ball(studio_app: Any) -> None:
    c = make_client(studio_app)
    bid = _new_bowler(studio_app, "Gus")
    now = datetime.now(timezone.utc)
    side = _make_ball(studio_app, bid, SIDE, created_at=now - timedelta(minutes=2))
    rear = _make_ball(studio_app, bid, REAR, created_at=now - timedelta(minutes=1))
    order = [rear, side]  # newest first
    states = {did: {s["checkpoint"]["id"]: s["state"] for s in c.get(f"/api/deliveries/{did}/review").json()["steps"]} for did in order}
    labels = {did: studio_app.state.db.get_delivery(did)["label"] for did in order}
    latest = c.get(f"/api/learn/guide?bowler_id={bid}").json()["latest"]
    for cid, e in latest.items():
        measuring = [d for d in order if states[d][cid] == "measured"]
        want = measuring[0] if measuring else order[0]
        assert e["state"] == ("measured" if measuring else "not_visible"), cid
        assert e["delivery_id"] == want and e["delivery_label"] == labels[want] and e["created_at"] and e["is_sample"] is False, cid
    # The side-on ball is older but the only one that sees the front knee; the newer rear ball is used where it measures.
    assert latest["front_leg_brace"]["delivery_id"] == side


def test_self_checks_go_when_the_ball_or_bowler_is_deleted(studio_app: Any) -> None:
    c = make_client(studio_app)
    db = studio_app.state.db
    bid = _new_bowler(studio_app, "Ben")
    a, b = _make_ball(studio_app, bid, SIDE), _make_ball(studio_app, bid, SIDE)
    for did in (a, b):
        assert c.put(f"/api/deliveries/{did}/checks/stay_tall", json={"answer": "unsure"}).status_code == 200
        assert c.post(f"/api/deliveries/{did}/review/done").status_code == 200
    assert c.delete(f"/api/deliveries/{a}?hard=true").json()["deleted"] is True
    assert store_v6.get_self_checks(db, a) == {} and store_v6.get_reviewed_at(db, a) is None
    assert store_v6.get_self_checks(db, b) != {}
    assert c.delete(f"/api/bowlers/{bid}?confirm=Ben").json()["deleted"] is True
    assert store_v6.get_self_checks(db, b) == {} and store_v6.get_reviewed_at(db, b) is None


# ---- next step -------------------------------------------------------------------------------------------------


def test_next_step_rules_in_order(studio_app: Any) -> None:
    c = make_client(studio_app)
    db = studio_app.state.db
    side_fs = BiomechanicalFactSheet.model_validate(c.get(f"/api/deliveries/{SIDE}").json()["fact_sheet"])
    bodies: List[str] = []

    def step(bid: str) -> Dict[str, Any]:
        r = c.get(f"/api/bowlers/{bid}/next-step")
        assert r.status_code == 200, r.text
        bodies.extend([r.json()["title"], r.json()["body"]])
        return r.json()

    # Samples never count as the bowler's own balls.
    assert step(SAMPLE_BOWLER)["kind"] == "film_first"
    bid = _new_bowler(studio_app)
    # 2. No balls: film the first one (with a sample review as the second action).
    s = step(bid)
    assert s["kind"] == "film_first" and s["stage"] == "film" and s["cta"]["route"] == "capture"
    assert s["secondary"]["route"] == "ball" and [x["done"] for x in s["stages"]] == [False] * 4
    # 3. The latest ball is not reviewed.
    a = _make_ball(studio_app, bid, SIDE)
    s = step(bid)
    assert s["kind"] == "review_latest" and s["stage"] == "review" and s["cta"] == {"label": "Open the review", "route": "ball", "params": {"id": a}}
    assert c.get(f"/api/deliveries/{a}/review").json()["reviewed_at"] is None
    done = c.post(f"/api/deliveries/{a}/review/done").json()
    assert done["reviewed_at"] and c.get(f"/api/deliveries/{a}/review").json()["reviewed_at"] == done["reviewed_at"]
    # 4. No focus: pick one; named from a "Needs work" self-check when no verdict is Focus or Watch.
    s = step(bid)
    assert s["kind"] == "pick_focus" and s["stage"] == "practise" and s["checkpoint_id"] is None
    assert c.put(f"/api/deliveries/{a}/checks/stay_tall", json={"answer": "needs_work"}).status_code == 200
    s = step(bid)
    assert s["kind"] == "pick_focus" and s["checkpoint_id"] == "stay_tall" and s["drill_id"] == "front_leg_step_in_bowl"
    review_next = c.get(f"/api/deliveries/{a}/review").json()["next"]
    assert review_next["kind"] == "set_focus" and review_next["checkpoint_id"] == "stay_tall"
    # 5. A focus and no newer ball from the same view: practise, with a retest as the second action.
    plan = c.post(f"/api/bowlers/{bid}/plan", json={"focus": {"checkpoint_id": "stay_tall", "source": "self", "delivery_id": a}}).json()
    assert plan["focus"]["source"] == "self" and plan["focus"]["checkpoint_id"] == "stay_tall"
    s = step(bid)
    assert s["kind"] == "practise" and s["secondary"]["label"] == "Film a retest" and s["drill_id"] == "front_leg_step_in_bowl"
    assert [x["done"] for x in s["stages"]] == [True, True, False, False]
    set_at = datetime.fromisoformat(plan["focus"]["set_at"])
    rear = _make_ball(studio_app, bid, REAR, created_at=set_at + timedelta(seconds=5))
    assert step(bid)["kind"] == "review_latest"
    c.post(f"/api/deliveries/{rear}/review/done")
    assert step(bid)["kind"] == "practise"  # a ball from another view is not a retest
    # 6. A newer comparable ball: see what changed.
    b = _make_ball(studio_app, bid, SIDE, created_at=set_at + timedelta(seconds=10))
    assert step(bid)["cta"]["params"] == {"id": b}
    c.post(f"/api/deliveries/{b}/review/done")
    s = step(bid)
    assert s["kind"] == "see_change" and s["stage"] == "retest" and s["cta"] == {"label": "Compare the balls", "route": "compare", "params": {"a": a, "b": b}}
    assert c.get(f"/api/deliveries/{b}/review").json()["next"]["kind"] == "retest"
    # Undo of "Clear the focus": restoring with the original start time keeps the newer ball a retest.
    focus = c.get(f"/api/bowlers/{bid}/plan").json()["focus"]
    c.post(f"/api/bowlers/{bid}/plan", json={"focus": None})
    assert step(bid)["kind"] == "pick_focus"
    restore = {k: focus[k] for k in ("metric_key", "checkpoint_id", "source", "delivery_id", "frame", "retest_due", "set_at")}
    restored = c.post(f"/api/bowlers/{bid}/plan", json={"focus": restore}).json()["focus"]
    assert restored == focus
    assert step(bid)["kind"] == "see_change"
    future = _iso(datetime.now(timezone.utc) + timedelta(days=1))
    r = c.post(f"/api/bowlers/{bid}/plan", json={"focus": {**restore, "metric_key": "front_knee_br_deg", "checkpoint_id": None, "set_at": future}})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "future_date"
    assert c.get(f"/api/bowlers/{bid}/plan").json()["focus"] == focus
    # 1. Pain in the latest workload log wins over everything, with no drill.
    db.add_workload_log(bid, (datetime.now(timezone.utc).date()).isoformat(), 12, pain_when_bowling=True)
    s = step(bid)
    assert s["kind"] == "rest" and s["body"] == PAIN_REFERRAL_TEXT and s["drill_id"] is None and s["secondary"] is None
    assert c.get("/api/bowlers/bwl_nope/next-step").status_code == 404
    for t in bodies:
        ok, viols = verify_coach_response(t, side_fs)
        assert ok, f"{t} -> {viols}"


def test_next_step_refilms_an_unusable_latest_ball(studio_app: Any) -> None:
    c = make_client(studio_app)
    bid = _new_bowler(studio_app, "Eli")
    now = datetime.now(timezone.utc)
    a = _make_ball(studio_app, bid, SIDE, created_at=now - timedelta(minutes=3))
    c.post(f"/api/deliveries/{a}/review/done")
    bad = _make_ball(studio_app, bid, SIDE, created_at=now - timedelta(minutes=2),
                     fs_update={"usable": False, "unusable_reason": "No clear overhead release was found."})
    c.put(f"/api/deliveries/{bad}/checks/stay_tall", json={"answer": "needs_work"})
    s = c.get(f"/api/bowlers/{bid}/next-step").json()
    assert s["kind"] == "refilm" and s["stage"] == "film" and s["title"] == "Film this ball again"
    assert s["body"] == "No clear overhead release was found." and s["cta"]["route"] == "capture"
    assert s["secondary"] == {"label": "See what went wrong", "route": "ball", "params": {"id": bad}}
    # Even after visiting it, the unusable ball keeps asking to be filmed again, never to be reviewed.
    c.post(f"/api/deliveries/{bad}/review/done")
    assert c.get(f"/api/bowlers/{bid}/next-step").json()["kind"] == "refilm"
    # A newer usable ball moves on; rule 4 never names a checkpoint from the unusable ball.
    b = _make_ball(studio_app, bid, SIDE, created_at=now - timedelta(minutes=1))
    assert c.get(f"/api/bowlers/{bid}/next-step").json()["cta"]["params"] == {"id": b}
    c.post(f"/api/deliveries/{b}/review/done")
    s = c.get(f"/api/bowlers/{bid}/next-step").json()
    assert s["kind"] == "pick_focus" and s["checkpoint_id"] is None


def test_this_weeks_drill_matches_the_plan_and_bodies_hold_no_ungrounded_number(studio_app: Any) -> None:
    c = make_client(studio_app)
    bid = _new_bowler(studio_app, "Fay")
    a = _make_ball(studio_app, bid, SIDE, created_at=datetime.now(timezone.utc) - timedelta(minutes=1))
    c.post(f"/api/deliveries/{a}/review/done")
    url = f"/api/bowlers/{bid}/plan"
    # Nothing assigned: the lowest-level drill of the checkpoint (alignment corridor is level 1, listed second).
    c.post(url, json={"focus": {"checkpoint_id": "shoulder_alignment", "source": "coach"}})
    assert c.get(f"/api/bowlers/{bid}/next-step").json()["drill_id"] == "alignment_corridor_walkthrough"
    # An assigned drill of the focus wins.
    c.post(url, json={"drill_ids": ["alignment_short_pitch"]})
    assert c.get(f"/api/bowlers/{bid}/next-step").json()["drill_id"] == "alignment_short_pitch"
    assert c.get(f"/api/deliveries/{a}/review").json()["next"]["drill_id"] == "alignment_short_pitch"
    # Tempo's bottom rung is "Bowling at 70% effort": named by id, but its number never reaches the body.
    c.post(url, json={"drill_ids": [], "focus": {"checkpoint_id": "tempo", "source": "coach"}})
    s = c.get(f"/api/bowlers/{bid}/next-step").json()
    nxt = c.get(f"/api/deliveries/{a}/review").json()["next"]
    assert s["drill_id"] == nxt["drill_id"] == "rhythm_70_percent"
    assert not re.search(r"\d", s["body"]) and not re.search(r"\d", nxt["body"]) and "in your plan" in s["body"]


# ---- plan focus --------------------------------------------------------------------------------------------------


def test_plan_focus_source_round_trip_and_refusal(studio_app: Any) -> None:
    c = make_client(studio_app)
    bid = _new_bowler(studio_app, "Cara")
    url = f"/api/bowlers/{bid}/plan"
    for body, code in (
        ({"metric_key": "icc_elbow_legality_verdict", "source": "self"}, "refused_metric"),
        ({"metric_key": "bowling_elbow_legality", "checkpoint_id": "arm_path"}, "refused_metric"),
        ({"checkpoint_id": "nope"}, "unknown_checkpoint"),
        ({"checkpoint_id": "front_leg_brace", "metric_key": "trunk_flexion_br_deg"}, "checkpoint_mismatch"),
        ({"source": "coach"}, "invalid_input"),
    ):
        r = c.post(url, json={"focus": body})
        assert r.status_code == 422 and r.json()["detail"]["code"] == code, (body, r.text)
    assert c.post(url, json={"focus": {"metric_key": "x", "source": "elsewhere"}}).status_code == 422
    focus = c.post(url, json={"focus": {"metric_key": "front_knee_br_deg"}}).json()["focus"]
    assert focus["source"] == "coach" and focus["checkpoint_id"] is None
    # Same metric with only the origin sent: the set time stays.
    focus2 = c.post(url, json={"focus": {"metric_key": "front_knee_br_deg", "checkpoint_id": "front_leg_brace", "source": "self"}}).json()["focus"]
    assert focus2 == {**focus, "source": "self", "checkpoint_id": "front_leg_brace"}
    assert c.get(url).json()["focus"] == focus2
    sq = next(row for row in c.get("/api/squad").json() if row["bowler"]["id"] == bid)
    assert sq["focus"]["source"] == "self"
    # A checkpoint alone picks its main measurement.
    focus3 = c.post(url, json={"focus": {"checkpoint_id": "trunk_whip", "source": "measured"}}).json()["focus"]
    assert focus3["metric_key"] == "trunk_flexion_br_deg" and focus3["source"] == "measured"


def test_old_focus_rows_get_an_origin_on_migration(tmp_path: Path) -> None:
    path = tmp_path / "studio.db"
    con = sqlite3.connect(path)
    con.executescript(
        """CREATE TABLE v6_plan_focus (bowler_id TEXT PRIMARY KEY, metric_key TEXT NOT NULL, delivery_id TEXT, frame INTEGER,
           set_at TEXT NOT NULL, retest_due TEXT, retest_delivery_id TEXT);
           INSERT INTO v6_plan_focus VALUES ('b1', 'front_knee_br_deg', 'd1', 10, '2026-01-01T00:00:00+00:00', NULL, NULL);
           INSERT INTO v6_plan_focus VALUES ('b2', 'trunk_flexion_br_deg', NULL, NULL, '2026-01-01T00:00:00+00:00', NULL, NULL);"""
    )
    con.commit()
    con.close()
    db = StudioDatabase(path)
    f1, f2 = store_v6.get_focus(db, "b1"), store_v6.get_focus(db, "b2")
    assert f1 is not None and f1["source"] == "measured" and f1["checkpoint_id"] is None and f1["frame"] == 10
    assert f2 is not None and f2["source"] == "coach"
    StudioDatabase(path)  # a second start leaves the columns and values alone
    assert store_v6.get_focus(db, "b2")["source"] == "coach"  # type: ignore[index]


def test_v7_state_changes_need_the_install_token(v7: TestClient) -> None:
    bare = TestClient(v7.app, base_url="http://localhost")
    assert bare.put(f"/api/deliveries/{SIDE}/checks/front_leg_brace", json={"answer": "unsure"}).status_code == 403
    assert bare.delete(f"/api/deliveries/{SIDE}/checks/front_leg_brace").status_code == 403
    assert bare.post(f"/api/deliveries/{SIDE}/review/done").status_code == 403
