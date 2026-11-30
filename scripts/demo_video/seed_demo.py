#!/usr/bin/env python3
"""Seed a scratch studio with the balls the demo film shows.

Run it against a studio started on its own data folder (never your real one):

    STUDIO_DATA_DIR=/tmp/seam/studio GPU_WORKER_URL=http://127.0.0.1:8090 \
        bowling-biomech serve-studio --port 8100
    python scripts/demo_video/seed_demo.py --studio http://127.0.0.1:8100 \
        --data-dir /tmp/seam/studio --clips /tmp/seam/clips --out /tmp/seam/seed.json --stage-dates

It reads clips.json, creates the two bowlers, uploads the clips through the normal upload API, waits for each
analysis and logs four weeks of bowling for the club bowler. The measurements are whatever the pipeline
returns. Two things are staged and nothing else: the club bowler's name is made up, and --stage-dates moves
the first net session back a week in the scratch database so Progress has two dates to show.
The last clip in clips.json ("live") is left for the capture step, which uploads it through the page.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import httpx

HERE = Path(__file__).resolve().parent

# Four weeks of net sessions for the club bowler: (days ago, balls, effort out of 10).
WORKLOAD = [(26, 24, 5), (24, 30, 6), (21, 36, 6), (19, 30, 5), (17, 36, 7), (14, 42, 7),
            (12, 30, 6), (10, 36, 6), (7, 42, 7), (5, 30, 5), (3, 36, 6), (2, 30, 6)]


class Studio:
    def __init__(self, base: str, data_dir: Path) -> None:
        token = (data_dir / "install_token").read_text().strip()
        self.http = httpx.Client(base_url=base, headers={"X-SPA-Token": token, "Origin": base}, timeout=120.0)

    def call(self, method: str, path: str, **kw: Any) -> Dict[str, Any]:
        r = self.http.request(method, path, **kw)
        if r.status_code >= 400:
            raise RuntimeError(f"{method} {path} -> {r.status_code}: {r.text[:400]}")
        return r.json()

    def bowler(self, name: str, arm: str = "right", height_m: Optional[float] = None) -> str:
        for b in self.call("GET", "/api/bowlers")["bowlers"]:
            if b["name"] == name:
                return b["id"]
        body: Dict[str, Any] = {"name": name, "bowling_arm": arm, "age_band": "adult"}
        if height_m:
            body["height_m"] = height_m
        got = self.call("POST", "/api/bowlers", json=body)
        return (got.get("bowler") or got)["id"]

    def session(self, bowler_id: str, title: str) -> str:
        for s in self.call("GET", "/api/sessions")["sessions"]:
            if s["bowler_id"] == bowler_id and s["title"] == title:
                return s["id"]
        return self.call("POST", "/api/sessions", json={"bowler_id": bowler_id, "title": title})["session"]["id"]

    def upload(self, session_id: str, clip: Path, label: str, fields: Dict[str, str]) -> Dict[str, Any]:
        with clip.open("rb") as fh:
            got = self.call(
                "POST", f"/api/sessions/{session_id}/deliveries/upload",
                files={"video": (clip.name, fh, "video/mp4")}, data={"label": label, **fields},
            )
        job_id = got["job_id"]
        t0 = time.time()
        while True:
            job = self.call("GET", f"/api/jobs/{job_id}")
            job = job.get("job", job)
            if job["status"] in ("done", "failed", "cancelled"):
                break
            time.sleep(2.0)
        ids = job.get("delivery_ids") or []
        result = job.get("result") or {}
        return {"clip": clip.name, "label": label, "status": job["status"], "seconds": round(time.time() - t0, 1),
                "delivery_id": (ids[0] if ids else result.get("delivery_id")), "error": job.get("error")}


def stage_dates(data_dir: Path, session_id: str, days_back: int) -> None:
    """Demo staging only: move one session and its balls back in time in the scratch database."""
    dbs = sorted(data_dir.glob("*.db")) + sorted(data_dir.glob("*.sqlite*"))
    if not dbs:
        raise RuntimeError(f"no database under {data_dir}")
    con = sqlite3.connect(dbs[0])
    try:
        def shift(ts: str) -> str:
            t = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            return (t - timedelta(days=days_back)).astimezone(timezone.utc).isoformat(timespec="seconds")
        row = con.execute("SELECT created_at FROM sessions WHERE id = ?", (session_id,)).fetchone()
        con.execute("UPDATE sessions SET created_at = ? WHERE id = ?", (shift(row[0]), session_id))
        for did, ts, up in con.execute("SELECT id, created_at, updated_at FROM deliveries WHERE session_id = ?", (session_id,)).fetchall():
            con.execute("UPDATE deliveries SET created_at = ?, updated_at = ? WHERE id = ?", (shift(ts), shift(up or ts), did))
        con.commit()
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--studio", default="http://127.0.0.1:8100")
    ap.add_argument("--data-dir", type=Path, required=True)
    ap.add_argument("--clips", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--manifest", type=Path, default=HERE / "clips.json")
    ap.add_argument("--stage-dates", action="store_true")
    args = ap.parse_args()

    manifest = json.loads(args.manifest.read_text())
    pro_cfg, club_cfg = manifest["pro"], manifest["club"]
    st = Studio(args.studio, args.data_dir)
    out: Dict[str, Any] = {"bowlers": {}, "sessions": {}, "balls": []}

    def save() -> None:
        args.out.write_text(json.dumps(out, indent=2))

    def add(bowler: str, session_id: str, stem: str, label: str, fields: Dict[str, str]) -> None:
        res = st.upload(session_id, args.clips / f"{stem}.mp4", label, fields)
        if res["status"] != "done" or not res["delivery_id"]:
            raise RuntimeError(f"{stem}: analysis {res['status']}: {res['error']}")
        out["balls"].append({**res, "bowler": bowler, "session": session_id})
        print(json.dumps(res), flush=True)
        save()

    pro = st.bowler(pro_cfg["bowler"], height_m=pro_cfg.get("height_m"))
    club = st.bowler(club_cfg["bowler"])
    out["bowlers"] = {"pro": pro, "club": club}

    # The pro clip goes in as it is. The capture step answers its slow-motion question through the page.
    out["sessions"]["pro"] = st.session(pro, pro_cfg["session"])
    for clip in pro_cfg["clips"]:
        add("pro", out["sessions"]["pro"], clip["stem"], clip["label"], {})

    n = 0
    fields = {"view_hint": "side_on", "capture_fps_override": str(club_cfg["capture_fps"])}
    for i, session in enumerate(club_cfg["sessions"]):
        sid = st.session(club, session["title"])
        out["sessions"][f"club_{i}"] = sid
        for clip in session["clips"]:
            n += 1
            add("club", sid, clip["stem"], f"Ball {n}", fields)

    today = date.today()
    for days_ago, balls, rpe in WORKLOAD:
        st.call("POST", f"/api/bowlers/{club}/workload", json={
            "log_date": (today - timedelta(days=days_ago)).isoformat(), "deliveries_count": balls,
            "session_type": "net", "rpe": rpe, "intensity": "medium" if rpe < 7 else "hard",
        })

    if args.stage_dates:
        stage_dates(args.data_dir, out["sessions"]["club_0"], 7)
        out["staged"] = {"session": out["sessions"]["club_0"], "days_back": 7}
    save()
    print("seeded", len(out["balls"]), "balls", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
