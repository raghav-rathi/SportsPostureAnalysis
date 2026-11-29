"""Wave-1 review fixes in the studio server (local ReviewWave1: P1-1, P1-2, P2-1 to P2-11)."""

from __future__ import annotations

import asyncio
import io
import json
import sqlite3
import threading
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from bowling_biomech.server import app as app_module
from bowling_biomech.server import store_v6
from bowling_biomech.server import thumbnails
from bowling_biomech.server.app import create_app
from bowling_biomech.server.db import StudioDatabase
from bowling_biomech.server.jobs import JobContext, JobManager
from bowling_biomech.server.security import StudioSecurityMiddleware

from conftest import make_client, wait_for_job
from test_v6_server import FakeWorker, _upload, _write_clip, fake_worker  # noqa: F401  (fixture re-export)

SIDE_B2 = "del_demo_side_b2"
SIDE_B3 = "del_demo_side_b3"
SIDE_B4 = "del_demo_side_b4"
WEBM = b"\x1aE\xdf\xa3" + b"\x00" * 2048


def _voiceover(client: TestClient, did: str, payload: bytes = WEBM) -> Any:
    return client.post(f"/api/deliveries/{did}/voiceover", files={"media": ("lesson.webm", payload, "video/webm")},
                       data={"duration_s": "2.5"})


# ---- P1-1: a deleted voice-over takes its recording with it ----------------------------------------------------

def test_deleted_voiceover_note_removes_file_and_never_exports(studio_client: TestClient, studio_app: Any) -> None:
    db = studio_app.state.db
    note = _voiceover(studio_client, SIDE_B2).json()["note"]
    ddir = Path(db.get_delivery(SIDE_B2)["data_dir"])
    files = list((ddir / "media").glob("vo_*"))
    assert len(files) == 1 and files[0].read_bytes() == WEBM
    assert studio_client.delete(f"/api/deliveries/{SIDE_B2}/notes/{note['id']}").status_code == 200
    assert not files[0].exists()
    assert store_v6.get_note_media(db, note["id"]) is None
    with db._conn() as con:
        assert con.execute("SELECT COUNT(*) FROM v6_note_media WHERE note_id = ?", (note["id"],)).fetchone()[0] == 0
    assert note["id"] not in studio_client.get(f"/api/deliveries/{SIDE_B2}").json()["note_media"]

    # A media row left behind by an older build (note gone, row and file still there) is never listed or zipped.
    kept = _voiceover(studio_client, SIDE_B2).json()["note"]
    stale = _voiceover(studio_client, SIDE_B2).json()["note"]
    assert db.delete_note(SIDE_B2, stale["id"])  # bypasses the route, as the old delete did
    assert set(studio_client.get(f"/api/deliveries/{SIDE_B2}").json()["note_media"]) == {kept["id"]}
    z = studio_client.get("/api/export/bowler/bwl_demo")
    assert z.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(z.content)).namelist()
    media = [n for n in names if "/media/" in n]
    assert len(media) == 1 and Path(media[0]).name == Path(store_v6.get_note_media(db, kept["id"])["rel_path"]).name


# ---- P2-1: body limits ---------------------------------------------------------------------------------------

def test_voiceover_streams_and_stops_at_its_own_cap(studio_client: TestClient, studio_app: Any,
                                                    monkeypatch: pytest.MonkeyPatch) -> None:
    from bowling_biomech.server import routes_v6

    monkeypatch.setattr(routes_v6, "VOICEOVER_LIMIT_BYTES", 1024)
    r = _voiceover(studio_client, SIDE_B2, WEBM + b"\x00" * 4096)
    assert r.status_code == 413 and r.json()["detail"]["code"] == "too_large"
    assert "shorter lesson" in r.json()["detail"]["hint"]
    staging = Path(studio_app.state.staging_root)
    assert not list(staging.glob(".incoming-*"))
    ddir = Path(studio_app.state.db.get_delivery(SIDE_B2)["data_dir"])
    media_dir = ddir / "media"
    assert not media_dir.exists() or not list(media_dir.glob("vo_*"))
    monkeypatch.setattr(routes_v6, "VOICEOVER_LIMIT_BYTES", 200 * 1024 * 1024)
    bad = studio_client.post(f"/api/deliveries/{SIDE_B2}/voiceover", files={"media": ("x.webm", WEBM, "video/webm")},
                             data={"frame_idx": "-3"})
    assert bad.status_code == 422 and not list(staging.glob(".incoming-*"))
    assert not media_dir.exists() or not list(media_dir.glob("vo_*"))


def _run_middleware(path: str, headers: Dict[str, str], method: str = "POST") -> List[Dict[str, Any]]:
    async def inner(scope: Any, receive: Any, send: Any) -> None:
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    mw = StudioSecurityMiddleware(inner, token="tok", allowed_hosts={"localhost"}, allowed_origins=set(),
                                  max_upload_bytes=512 * 1024 * 1024)
    sent: List[Dict[str, Any]] = []

    async def receive() -> Dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(msg: Dict[str, Any]) -> None:
        sent.append(msg)

    hdrs = [(k.lower().encode(), v.encode()) for k, v in {"host": "localhost", "x-spa-token": "tok", **headers}.items()]
    asyncio.run(mw({"type": "http", "method": method, "path": path, "headers": hdrs}, receive, send))
    return sent


def test_middleware_size_rules() -> None:
    mb = 1024 * 1024
    vo = "/api/deliveries/del_x/voiceover"
    # The voice-over route has its own 200 MB cap (it used to share the 512 MB clip cap).
    r = _run_middleware(vo, {"content-length": str(300 * mb)})
    assert r[0]["status"] == 413 and b"voice-over" in r[1]["body"] and b"200 MB" in r[1]["body"]
    assert _run_middleware(vo, {"content-length": str(150 * mb)})[0]["status"] == 200
    # Clip uploads keep the clip cap; JSON bodies 5 MB.
    assert _run_middleware("/api/sessions/s/deliveries/upload", {"content-length": str(300 * mb)})[0]["status"] == 200
    assert _run_middleware("/api/bowlers", {"content-length": str(6 * mb)})[0]["status"] == 413
    # A chunked body has no length to check: refused before it reaches a route.
    r = _run_middleware("/api/bowlers", {"transfer-encoding": "chunked"})
    assert r[0]["status"] == 411 and json.loads(r[1]["body"])["detail"]["code"] == "length_required"
    # Bodyless state changes (no length header at all) still pass.
    assert _run_middleware("/api/jobs/x/cancel", {})[0]["status"] == 200


def test_chunked_json_body_is_refused_end_to_end(studio_client: TestClient) -> None:
    def gen():
        yield b'{"name": "Chunk'
        yield b'y"}'

    r = studio_client.post("/api/bowlers", content=gen(), headers={"content-type": "application/json"})
    assert r.status_code == 411


# ---- P2-2, P2-3: job lifecycle ------------------------------------------------------------------------------

def test_cancelled_queued_job_runs_its_abort_cleanup_and_done_job_stays_done(studio_data_dir: Path) -> None:
    db = StudioDatabase(studio_data_dir / "studio.db")
    jm = JobManager(db, max_workers=1)
    gate = threading.Event()
    ran: List[str] = []
    aborted: List[str] = []
    try:
        def blocker(ctx: JobContext) -> Dict[str, Any]:
            gate.wait(10)
            ran.append("first")
            return {}

        def second(ctx: JobContext) -> Dict[str, Any]:
            ran.append("second")
            return {}

        j1 = jm.submit("t", blocker, on_abort=lambda: aborted.append("first"))
        j2 = jm.submit("t", second, on_abort=lambda: aborted.append("second"))
        assert jm.cancel(j2)["status"] == "cancelled"
        gate.set()
        deadline = time.monotonic() + 10
        while (jm.get(j1)["status"] != "done" or aborted != ["second"]) and time.monotonic() < deadline:
            time.sleep(0.02)
        assert ran == ["first"] and aborted == ["second"]
        assert jm.get(j2)["status"] == "cancelled"

        # P2-3: a cancel that arrives while `fn` commits its work does not relabel the finished job "cancelled".
        started, release = threading.Event(), threading.Event()

        def committing(ctx: JobContext) -> Dict[str, Any]:
            started.set()
            release.wait(10)
            ctx.add_delivery("del_committed")
            return {"delivery_id": "del_committed"}

        j3 = jm.submit("t", committing)
        assert started.wait(10)
        jm.cancel(j3)
        release.set()
        deadline = time.monotonic() + 10
        while jm.get(j3)["status"] not in ("done", "cancelled", "failed") and time.monotonic() < deadline:
            time.sleep(0.02)
        assert jm.get(j3)["status"] == "done" and jm.get(j3)["delivery_ids"] == ["del_committed"]
    finally:
        gate.set()
        jm.shutdown()


def _delivery_dirs(root: Path, session_id: str) -> set[str]:
    return {p.name for p in (root / "sessions" / session_id).glob("del_*")}


def test_cancelled_queued_upload_deletes_its_video(studio_data_dir: Path, fake_worker: FakeWorker,  # noqa: F811
                                                   tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import httpx

    monkeypatch.setenv("STUDIO_JOB_WORKERS", "1")
    app = create_app(data_root=studio_data_dir, seed_demo=True, gpu_worker_url="http://fake-worker")
    client = make_client(app)
    gate = threading.Event()
    real_post = fake_worker.post
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (gate.wait(30), real_post(*a, **k))[1])
    try:
        before = _delivery_dirs(studio_data_dir, "ses_demo")
        clip = _write_clip(tmp_path / "ball.mp4", n_frames=30)
        first = _upload(client, clip).json()["job_id"]
        second = _upload(client, clip).json()["job_id"]
        assert client.post(f"/api/jobs/{second}/cancel").json()["status"] == "cancelled"
        gate.set()
        assert wait_for_job(client, first)["status"] == "done"
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            dirs = _delivery_dirs(studio_data_dir, "ses_demo") - before
            if len(dirs) == 1:
                break
            time.sleep(0.05)
        new_dirs = _delivery_dirs(studio_data_dir, "ses_demo") - before
        assert new_dirs == set(wait_for_job(client, first)["delivery_ids"])  # the cancelled upload left nothing
    finally:
        gate.set()
        app.state.jobs.shutdown()


# ---- P1-2, P2-4: re-track keeps user edits, writes analysis columns only, aborts on deletion -----------------

def _uploaded_ball(client: TestClient, tmp_path: Path) -> str:
    job = wait_for_job(client, _upload(client, _write_clip(tmp_path / "ball.mp4", n_frames=40), label="Ball A").json()["job_id"])
    assert job["status"] == "done", job
    return job["delivery_ids"][0]


@pytest.fixture
def gated_worker(studio_data_dir: Path, fake_worker: FakeWorker, monkeypatch: pytest.MonkeyPatch):  # noqa: F811
    import httpx

    app = create_app(data_root=studio_data_dir, seed_demo=True, gpu_worker_url="http://fake-worker")
    client = make_client(app)
    state = {"gate": None, "entered": threading.Event()}
    real_post = fake_worker.post

    def post(*a: Any, **k: Any) -> Any:
        gate = state["gate"]
        if gate is not None:
            state["entered"].set()
            gate.wait(30)
        return real_post(*a, **k)

    monkeypatch.setattr(httpx, "post", post)
    yield app, client, state
    if state["gate"] is not None:
        state["gate"].set()
    app.state.jobs.shutdown()


def test_retrack_keeps_rename_and_overrides_made_while_it_runs(gated_worker: Any, tmp_path: Path,
                                                               monkeypatch: pytest.MonkeyPatch) -> None:
    app, client, state = gated_worker
    did = _uploaded_ball(client, tmp_path)
    replaced: List[str] = []
    real_replace = app_module.os.replace
    monkeypatch.setattr(app_module.os, "replace", lambda s, d: (replaced.append(Path(s).name), real_replace(s, d))[1])

    state["gate"] = threading.Event()
    job_id = client.post(f"/api/deliveries/{did}/retrack-bowler", json={"anchor_xy_norm": [0.5, 0.5]}).json()["job_id"]
    assert state["entered"].wait(30)
    assert client.patch(f"/api/deliveries/{did}", json={"label": "Renamed during re-track"}).status_code == 200
    assert client.post(f"/api/deliveries/{did}/recompute", json={"bowling_arm": "left"}).status_code == 200
    state["gate"].set()
    job = wait_for_job(client, job_id)
    assert job["status"] == "done", job
    det = client.get(f"/api/deliveries/{did}").json()["delivery"]
    assert det["label"] == "Renamed during re-track"
    assert det["overrides"].get("bowling_arm") == "left"
    assert det["inputs"].get("retracked_at")
    # P2-4: the re-tracked pose went through a temp file named after this job only.
    assert f"raw_nlf.retrack.{job_id}.npz" in replaced
    assert not list(Path(app.state.db.get_delivery(did)["data_dir"]).glob("raw_nlf.retrack*"))


def test_retrack_aborts_when_the_ball_is_deleted_meanwhile(gated_worker: Any, tmp_path: Path) -> None:
    app, client, state = gated_worker
    did = _uploaded_ball(client, tmp_path)
    ddir = Path(app.state.db.get_delivery(did)["data_dir"])
    state["gate"] = threading.Event()
    job_id = client.post(f"/api/deliveries/{did}/retrack-bowler", json={"anchor_xy_norm": [0.5, 0.5]}).json()["job_id"]
    assert state["entered"].wait(30)
    assert client.delete(f"/api/deliveries/{did}", params={"hard": "true"}).status_code == 200
    state["gate"].set()
    job = wait_for_job(client, job_id)
    assert job["status"] == "failed" and job["error"]["code"] == "ball_deleted"
    assert app.state.db.get_delivery(did) is None  # never resurrected
    assert not ddir.exists()


# ---- P2-5: concurrent PATCHes of different fields both land ------------------------------------------------

def test_tag_and_profile_updates_do_not_undo_each_other(studio_app: Any) -> None:
    db = studio_app.state.db
    for i in range(15):
        did = SIDE_B3
        store_v6.set_tags(db, did, {"delivery_type": None, "context": None})
        barrier = threading.Barrier(2)

        def a() -> None:
            barrier.wait()
            store_v6.set_tags(db, did, {"delivery_type": "yorker"})

        def b() -> None:
            barrier.wait()
            store_v6.set_tags(db, did, {"context": "match"})

        ts = [threading.Thread(target=a), threading.Thread(target=b)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        assert store_v6.get_tags(db, did) == {"delivery_type": "yorker", "context": "match"}, i

        store_v6.update_bowler_profile(db, "bwl_demo", {"height_m": None, "growth_spurt": False})
        barrier2 = threading.Barrier(2)

        def c() -> None:
            barrier2.wait()
            store_v6.update_bowler_profile(db, "bwl_demo", {"height_m": 1.82})

        def d() -> None:
            barrier2.wait()
            store_v6.update_bowler_profile(db, "bwl_demo", {"growth_spurt": True})

        ts = [threading.Thread(target=c), threading.Thread(target=d)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        prof = store_v6.bowler_profile(db, "bwl_demo")
        assert prof["height_m"] == pytest.approx(1.82) and prof["growth_spurt"] is True, i


# ---- P2-6, P2-7: thumbnails --------------------------------------------------------------------------------

def test_concurrent_thumbnail_writers_never_share_a_temp_file(tmp_path: Path) -> None:
    clip = _write_clip(tmp_path / "proxy.mp4", n_frames=20)
    cache = tmp_path / "thumbs"
    out: List[bytes] = []
    errors: List[BaseException] = []
    barrier = threading.Barrier(6)

    def work() -> None:
        try:
            barrier.wait()
            out.append(thumbnails.bowler_thumbnail_jpeg(clip, 7, joints2d_px=None, joint_in_frame=None,
                                                        src_size=(640, 360), cache_dir=cache, width=320)[0])
        except BaseException as exc:  # surfaced below
            errors.append(exc)

    ts = [threading.Thread(target=work) for _ in range(6)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert not errors and len(set(out)) == 1
    assert cv2.imdecode(np.frombuffer(out[0], np.uint8), cv2.IMREAD_COLOR) is not None
    assert [p.suffix for p in cache.iterdir()] == [".jpg"]  # no temp files left behind


class _NoSeekCapture:
    """A decoder that cannot seek: `set` fails and reading gives frame 0."""

    def __init__(self, path: str) -> None:
        self.pos = 0

    def isOpened(self) -> bool:
        return True

    def get(self, prop: int) -> float:
        return 20.0 if prop == cv2.CAP_PROP_FRAME_COUNT else 0.0

    def set(self, prop: int, value: float) -> bool:
        return False

    def read(self):
        return True, np.zeros((36, 64, 3), np.uint8)

    def release(self) -> None:
        pass


class _ReadFailsAfterSeek(_NoSeekCapture):
    def set(self, prop: int, value: float) -> bool:
        self.pos = int(value)
        return True

    def read(self):
        return (True, np.zeros((36, 64, 3), np.uint8)) if self.pos == 0 else (False, None)


@pytest.mark.parametrize("fake", [_NoSeekCapture, _ReadFailsAfterSeek])
def test_failed_seek_raises_instead_of_serving_frame_zero(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fake: Any) -> None:
    clip = _write_clip(tmp_path / "proxy.mp4", n_frames=20)
    monkeypatch.setattr(thumbnails.cv2, "VideoCapture", fake)
    with pytest.raises(RuntimeError):
        thumbnails.bowler_thumbnail_jpeg(clip, 9, joints2d_px=None, joint_in_frame=None, src_size=(640, 360),
                                         cache_dir=tmp_path / "thumbs")
    assert not (tmp_path / "thumbs").exists() or not list((tmp_path / "thumbs").iterdir())


def test_thumbnail_route_answers_422_when_the_frame_cannot_be_read(studio_client: TestClient,
                                                                   monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(thumbnails.cv2, "VideoCapture", _ReadFailsAfterSeek)
    r = studio_client.get(f"/api/deliveries/{SIDE_B4}/thumb.jpg", params={"event": "br", "w": 200})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "frame_unreadable"


# ---- P2-11: thumbnails of soft-deleted balls -------------------------------------------------------------------

def test_recently_deleted_thumbnail_is_served(studio_client: TestClient) -> None:
    assert studio_client.delete(f"/api/deliveries/{SIDE_B3}").json()["soft"] is True
    listed = [d for d in studio_client.get("/api/deleted").json()["deliveries"] if d["id"] == SIDE_B3]
    assert listed and listed[0]["thumbnail_url"]
    r = studio_client.get(listed[0]["thumbnail_url"])
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert studio_client.get(f"/api/deliveries/{SIDE_B3}").status_code == 404  # still hidden everywhere else
    assert studio_client.get("/api/deliveries/del_missing/thumb.jpg").status_code == 404


# ---- P2-8: purge runs before seeding -----------------------------------------------------------------------

def test_purge_runs_before_seeding_starts(studio_data_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    old = (datetime.now(timezone.utc) - timedelta(days=40)).isoformat(timespec="seconds")
    db = StudioDatabase(studio_data_dir / "studio.db")
    with db._conn() as con:
        con.execute("UPDATE deliveries SET deleted_at = ? WHERE id = ?", (old, SIDE_B4))
    seen: Dict[str, Any] = {}
    real_seed = app_module.seed_demo_session

    def spy(db_arg: Any, *a: Any, **k: Any) -> Any:
        seen["row_at_seed"] = db_arg.get_delivery(SIDE_B4)
        return real_seed(db_arg, *a, **k)

    monkeypatch.setattr(app_module, "seed_demo_session", spy)
    app = create_app(data_root=studio_data_dir, seed_demo=True)
    try:
        assert "row_at_seed" in seen and seen["row_at_seed"] is None  # purged before the seed looked
        assert app.state.db.get_delivery(SIDE_B4) is None and app.state.db.is_tombstoned(SIDE_B4)
    finally:
        app.state.jobs.shutdown()


# ---- P2-9: soft-delete gaps ----------------------------------------------------------------------------------

def test_ball_finishing_into_a_deleted_session_is_born_deleted(studio_client: TestClient, studio_app: Any) -> None:
    db = studio_app.state.db
    ses = studio_client.post("/api/sessions", json={"title": "Nets", "bowler_id": "bwl_demo"}).json()["session"]
    when = studio_client.delete(f"/api/sessions/{ses['id']}").json()["deleted_at"]
    src = db.get_delivery(SIDE_B2)
    db.upsert_delivery(delivery_id="del_late_job", session_id=ses["id"], label="Late ball", data_dir=src["data_dir"],
                       fact_sheet_json=src["fact_sheet_json"])
    assert db.get_delivery("del_late_job")["deleted_at"] == when
    assert studio_client.get("/api/deliveries/del_late_job").status_code == 404
    assert studio_client.post("/api/deliveries/del_late_job/share", json={}).status_code == 404
    assert studio_client.post(f"/api/sessions/{ses['id']}/restore").status_code == 200
    assert db.get_delivery("del_late_job")["deleted_at"] is None


def test_live_lookup_hides_balls_of_a_deleted_session(studio_client: TestClient, studio_app: Any) -> None:
    db = studio_app.state.db
    with db._conn() as con:  # an older build deleted the session row only
        con.execute("UPDATE sessions SET deleted_at = ? WHERE id = 'ses_demo'", (store_v6.utc_now_precise(),))
    assert studio_client.get(f"/api/deliveries/{SIDE_B2}").status_code == 404
    assert studio_client.get(f"/api/deliveries/{SIDE_B2}/baseline").status_code == 404
    assert studio_client.post(f"/api/deliveries/{SIDE_B2}/notes", json={"body": "x"}).status_code == 404


def test_restoring_a_session_leaves_a_separately_deleted_ball_deleted(studio_client: TestClient) -> None:
    # Both deletes land in the same second; the stamps still differ, so only the session's own balls return.
    assert studio_client.delete(f"/api/deliveries/{SIDE_B3}").status_code == 200
    assert studio_client.delete("/api/sessions/ses_demo").status_code == 200
    assert studio_client.post("/api/sessions/ses_demo/restore").status_code == 200
    assert studio_client.get(f"/api/deliveries/{SIDE_B2}").status_code == 200
    assert studio_client.get(f"/api/deliveries/{SIDE_B3}").status_code == 404


# ---- P2-10: workload table rebuild --------------------------------------------------------------------------

def _old_workload_db(path: Path, *, orphan: bool = False, leftover: bool = False, stranded: bool = False) -> None:
    con = sqlite3.connect(str(path))
    con.executescript(
        """
        CREATE TABLE bowlers (id TEXT PRIMARY KEY, name TEXT NOT NULL, bowling_arm TEXT NOT NULL DEFAULT 'right',
                              age_band TEXT NOT NULL DEFAULT 'adult', created_at TEXT NOT NULL);
        INSERT INTO bowlers VALUES ('b1', 'Sam', 'right', 'adult', '2026-01-01');
        """
    )
    table = "workload_logs_v6" if stranded else "workload_logs"
    con.execute(
        f"""CREATE TABLE {table} (id TEXT PRIMARY KEY, bowler_id TEXT NOT NULL, log_date TEXT NOT NULL,
            deliveries_count INTEGER NOT NULL, session_type TEXT NOT NULL DEFAULT 'net', notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL, rpe INTEGER NOT NULL DEFAULT 6)"""
    )
    con.execute(f"INSERT INTO {table} (id, bowler_id, log_date, deliveries_count, created_at) VALUES ('w1', 'b1', '2026-11-01', 30, 'x')")
    if orphan:
        con.execute(f"INSERT INTO {table} (id, bowler_id, log_date, deliveries_count, created_at) VALUES ('w2', 'gone', '2026-11-02', 12, 'x')")
    if leftover:
        con.execute("CREATE TABLE workload_logs_v6 (id TEXT PRIMARY KEY, junk TEXT)")
    con.commit()
    con.close()


def _tables(path: Path) -> set[str]:
    con = sqlite3.connect(str(path))
    try:
        return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    finally:
        con.close()


def test_workload_rebuild_recovers_and_is_atomic(tmp_path: Path) -> None:
    # A leftover half-built table from an older crash no longer blocks the rebuild.
    p1 = tmp_path / "a" / "studio.db"
    p1.parent.mkdir()
    _old_workload_db(p1, leftover=True)
    db = StudioDatabase(p1)
    logs = db.list_workload_logs("b1")
    assert [w["deliveries_count"] for w in logs] == [30] and "workload_logs_v6" not in _tables(p1)
    db.add_workload_log("b1", log_date="2026-11-03", deliveries_count=10)
    assert db.list_workload_logs("b1")[0]["rpe"] is None or any(w["rpe"] is None for w in db.list_workload_logs("b1"))

    # Logs stranded in workload_logs_v6 by a crash after the DROP are moved back, not lost.
    p2 = tmp_path / "b" / "studio.db"
    p2.parent.mkdir()
    _old_workload_db(p2, stranded=True)
    assert [w["deliveries_count"] for w in StudioDatabase(p2).list_workload_logs("b1")] == [30]

    # A rebuild that fails part-way rolls back as a whole: the original table and its rows stay, nothing half-built.
    p3 = tmp_path / "c" / "studio.db"
    p3.parent.mkdir()
    _old_workload_db(p3, orphan=True)
    with pytest.raises(sqlite3.IntegrityError):
        StudioDatabase(p3)
    con = sqlite3.connect(str(p3))
    try:
        assert con.execute("SELECT COUNT(*) FROM workload_logs").fetchone()[0] == 2
    finally:
        con.close()
    assert "workload_logs_v6" not in _tables(p3)


# ---- P1-7 follow-up: the squad pain flag uses the device's local date ------------------------------------------

def test_squad_pain_flag_counts_a_report_from_a_time_zone_ahead_of_utc(studio_client: TestClient) -> None:
    local_today = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()  # e.g. morning in Sydney
    r = studio_client.post("/api/bowlers/bwl_demo/workload", params={"ref_date": local_today},
                           json={"log_date": local_today, "deliveries_count": 18, "pain_when_bowling": True})
    assert r.status_code == 200, r.text
    for params in ({"ref_date": local_today}, {}):
        squad = studio_client.get("/api/squad", params=params).json()
        demo = next(e for e in squad if e["bowler"]["id"] == "bwl_demo")
        assert demo["pain_flag"] is True, params
    bad = studio_client.get("/api/squad", params={"ref_date": "2001-01-01"})
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "invalid_ref_date"
