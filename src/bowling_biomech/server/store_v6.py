"""Studio v6 storage: tags, radar readings, event edit log, share tokens, bowler profile fields, training plans,
voice-over media and soft-delete bookkeeping. Studio v7 adds self-checks ("Your eye") and the reviewed stamp. Same
SQLite file and connection helper as `StudioDatabase`.

`migrate(con)` is called at the end of `StudioDatabase._init_schema`, so these tables always exist next to the
core ones. Soft-delete columns (`deleted_at` on deliveries and sessions) are created by the core migration.
"""

from __future__ import annotations

import secrets
import shutil
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Optional

if TYPE_CHECKING:
    from .db import StudioDatabase

DEFAULT_PITCH_LENGTH_M = 20.12
SHARE_DEFAULT_DAYS = 7
PURGE_AFTER_DAYS = 30
ADULT_AGE_BANDS = {"adult", "open", "senior", ""}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS v6_delivery_tags (
    delivery_id TEXT PRIMARY KEY,
    delivery_type TEXT,
    context TEXT,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS v6_radar_readings (
    delivery_id TEXT PRIMARY KEY,
    radar_kmh REAL NOT NULL,
    device TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS v6_event_edits (
    id TEXT PRIMARY KEY,
    delivery_id TEXT NOT NULL,
    editor TEXT NOT NULL,
    edited_at TEXT NOT NULL,
    event TEXT NOT NULL,
    old_frame REAL,
    new_frame REAL,
    reset INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_v6_event_edits_delivery ON v6_event_edits(delivery_id, edited_at);
CREATE TABLE IF NOT EXISTS v6_shares (
    token TEXT PRIMARY KEY,
    delivery_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    include_notes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_v6_shares_delivery ON v6_shares(delivery_id);
CREATE TABLE IF NOT EXISTS v6_bowler_profiles (
    bowler_id TEXT PRIMARY KEY,
    height_m REAL,
    growth_spurt INTEGER NOT NULL DEFAULT 0,
    pitch_length_m REAL NOT NULL DEFAULT 20.12,
    hide_name_on_share INTEGER,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS v6_plan_focus (
    bowler_id TEXT PRIMARY KEY,
    metric_key TEXT NOT NULL,
    delivery_id TEXT,
    frame INTEGER,
    set_at TEXT NOT NULL,
    retest_due TEXT,
    retest_delivery_id TEXT
);
CREATE TABLE IF NOT EXISTS v6_plan_drills (
    id TEXT PRIMARY KEY,
    bowler_id TEXT NOT NULL,
    drill_id TEXT NOT NULL,
    assigned_by TEXT NOT NULL,
    assigned_at TEXT NOT NULL,
    UNIQUE (bowler_id, drill_id)
);
CREATE TABLE IF NOT EXISTS v6_plan_logs (
    id TEXT PRIMARY KEY,
    bowler_id TEXT NOT NULL,
    log_date TEXT NOT NULL,
    drill_id TEXT NOT NULL,
    reps INTEGER NOT NULL,
    good_reps INTEGER NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_v6_plan_logs_bowler ON v6_plan_logs(bowler_id, log_date);
CREATE TABLE IF NOT EXISTS v6_note_media (
    note_id TEXT PRIMARY KEY,
    delivery_id TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    mime TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    duration_s REAL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS v7_self_checks (
    delivery_id TEXT NOT NULL,
    checkpoint_id TEXT NOT NULL,
    answer TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (delivery_id, checkpoint_id)
);
CREATE TABLE IF NOT EXISTS v7_reviews (
    delivery_id TEXT PRIMARY KEY,
    reviewed_at TEXT NOT NULL
);
"""

_DELIVERY_SCOPED = (
    "v6_delivery_tags", "v6_radar_readings", "v6_event_edits", "v6_shares", "v6_note_media", "v7_self_checks", "v7_reviews",
)
_BOWLER_SCOPED = ("v6_bowler_profiles", "v6_plan_focus", "v6_plan_drills", "v6_plan_logs")
FOCUS_SOURCES = ("measured", "self", "coach")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def utc_now_precise() -> str:
    """Soft-delete stamps: microseconds, so a ball deleted on its own and a session deleted in the same second
    keep different stamps and restoring the session does not bring back the separately deleted ball."""
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def parse_ts(s: Optional[str]) -> Optional[datetime]:
    if not s:
        return None
    dt = datetime.fromisoformat(str(s))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def migrate(con: sqlite3.Connection) -> None:
    """Create the v6 and v7 tables (idempotent) and add the v7 focus columns to an existing plan table.

    A focus saved before v7 gets `source` "measured" when it was set on a ball and "coach" otherwise.
    """
    con.executescript(_SCHEMA)
    cols = {r[1] for r in con.execute("PRAGMA table_info(v6_plan_focus)")}
    if "source" not in cols:
        con.execute("ALTER TABLE v6_plan_focus ADD COLUMN source TEXT NOT NULL DEFAULT 'measured'")
        con.execute("UPDATE v6_plan_focus SET source = 'coach' WHERE delivery_id IS NULL")
    if "checkpoint_id" not in cols:
        con.execute("ALTER TABLE v6_plan_focus ADD COLUMN checkpoint_id TEXT")


# ---- tags ---------------------------------------------------------------------------------------------------


def get_tags(db: "StudioDatabase", delivery_id: str) -> Dict[str, Optional[str]]:
    with db._conn() as con:
        r = con.execute("SELECT delivery_type, context FROM v6_delivery_tags WHERE delivery_id = ?", (delivery_id,)).fetchone()
    return {"delivery_type": r["delivery_type"], "context": r["context"]} if r else {"delivery_type": None, "context": None}


def all_tags(db: "StudioDatabase") -> Dict[str, Dict[str, Optional[str]]]:
    with db._conn() as con:
        rows = con.execute("SELECT delivery_id, delivery_type, context FROM v6_delivery_tags").fetchall()
    return {r["delivery_id"]: {"delivery_type": r["delivery_type"], "context": r["context"]} for r in rows}


def set_tags(db: "StudioDatabase", delivery_id: str, changes: Dict[str, Optional[str]]) -> Dict[str, Optional[str]]:
    """Apply only the keys present in `changes` (a None value clears that tag).

    Read and write run in one `BEGIN IMMEDIATE` transaction, so two quick PATCHes cannot undo each other."""
    with db._conn() as con:
        con.execute("BEGIN IMMEDIATE")
        r = con.execute("SELECT delivery_type, context FROM v6_delivery_tags WHERE delivery_id = ?", (delivery_id,)).fetchone()
        cur: Dict[str, Optional[str]] = (
            {"delivery_type": r["delivery_type"], "context": r["context"]} if r else {"delivery_type": None, "context": None}
        )
        cur.update({k: v for k, v in changes.items() if k in ("delivery_type", "context")})
        con.execute(
            """INSERT INTO v6_delivery_tags (delivery_id, delivery_type, context, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(delivery_id) DO UPDATE SET delivery_type = excluded.delivery_type,
               context = excluded.context, updated_at = excluded.updated_at""",
            (delivery_id, cur["delivery_type"], cur["context"], utc_now()),
        )
    return cur


# ---- radar readings (field validation log; never fed back into our estimate) ----------------------------------


def get_radar(db: "StudioDatabase", delivery_id: str) -> Optional[Dict[str, Any]]:
    with db._conn() as con:
        r = con.execute("SELECT radar_kmh, device, updated_at FROM v6_radar_readings WHERE delivery_id = ?", (delivery_id,)).fetchone()
    return {"radar_kmh": float(r["radar_kmh"]), "device": r["device"], "updated_at": r["updated_at"]} if r else None


def all_radar(db: "StudioDatabase") -> Dict[str, Dict[str, Any]]:
    with db._conn() as con:
        rows = con.execute("SELECT delivery_id, radar_kmh, device, updated_at FROM v6_radar_readings").fetchall()
    return {r["delivery_id"]: {"radar_kmh": float(r["radar_kmh"]), "device": r["device"], "updated_at": r["updated_at"]} for r in rows}


def set_radar(db: "StudioDatabase", delivery_id: str, radar_kmh: Optional[float], device: str = "") -> Optional[Dict[str, Any]]:
    with db._conn() as con:
        if radar_kmh is None:
            con.execute("DELETE FROM v6_radar_readings WHERE delivery_id = ?", (delivery_id,))
            return None
        con.execute(
            """INSERT INTO v6_radar_readings (delivery_id, radar_kmh, device, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(delivery_id) DO UPDATE SET radar_kmh = excluded.radar_kmh, device = excluded.device,
               updated_at = excluded.updated_at""",
            (delivery_id, float(radar_kmh), device, utc_now()),
        )
    return get_radar(db, delivery_id)


# ---- event edit log -----------------------------------------------------------------------------------------


def log_event_edit(
    db: "StudioDatabase", delivery_id: str, editor: str, event: str, old: Optional[float], new: Optional[float], reset: bool
) -> None:
    with db._conn() as con:
        con.execute(
            """INSERT INTO v6_event_edits (id, delivery_id, editor, edited_at, event, old_frame, new_frame, reset)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (f"eve_{uuid.uuid4().hex[:10]}", delivery_id, editor, utc_now(), event, old, new, 1 if reset else 0),
        )


def list_event_edits(db: "StudioDatabase", delivery_id: str) -> List[Dict[str, Any]]:
    with db._conn() as con:
        rows = con.execute(
            "SELECT * FROM v6_event_edits WHERE delivery_id = ? ORDER BY edited_at ASC, rowid ASC", (delivery_id,)
        ).fetchall()
    return [
        {
            "id": r["id"],
            "who": r["editor"],
            "when": r["edited_at"],
            "event": r["event"],
            "old": r["old_frame"],
            "new": r["new_frame"],
            "reset": bool(r["reset"]),
        }
        for r in rows
    ]


# ---- share tokens -------------------------------------------------------------------------------------------


def _share_out(r: sqlite3.Row) -> Dict[str, Any]:
    return {
        "token": r["token"],
        "delivery_id": r["delivery_id"],
        "created_at": r["created_at"],
        "expires_at": r["expires_at"],
        "include_notes": bool(r["include_notes"]),
        "url": f"#/share/{r['token']}",
    }


def create_share(db: "StudioDatabase", delivery_id: str, days: int = SHARE_DEFAULT_DAYS, include_notes: bool = False) -> Dict[str, Any]:
    token = secrets.token_urlsafe(24)
    now = datetime.now(timezone.utc)
    with db._conn() as con:
        con.execute(
            "INSERT INTO v6_shares (token, delivery_id, created_at, expires_at, include_notes) VALUES (?, ?, ?, ?, ?)",
            (
                token,
                delivery_id,
                now.isoformat(timespec="seconds"),
                (now + timedelta(days=int(days))).isoformat(timespec="seconds"),
                1 if include_notes else 0,
            ),
        )
        r = con.execute("SELECT * FROM v6_shares WHERE token = ?", (token,)).fetchone()
    return _share_out(r)


def get_share(db: "StudioDatabase", token: str) -> Optional[Dict[str, Any]]:
    """The share row with `state`: "active" | "expired" | "revoked"."""
    with db._conn() as con:
        r = con.execute("SELECT * FROM v6_shares WHERE token = ?", (token,)).fetchone()
    if not r:
        return None
    out = _share_out(r)
    if r["revoked_at"]:
        out["state"] = "revoked"
    elif (parse_ts(r["expires_at"]) or datetime.now(timezone.utc)) <= datetime.now(timezone.utc):
        out["state"] = "expired"
    else:
        out["state"] = "active"
    return out


def active_share(db: "StudioDatabase", delivery_id: str) -> Optional[Dict[str, Any]]:
    now = utc_now()
    with db._conn() as con:
        r = con.execute(
            """SELECT * FROM v6_shares WHERE delivery_id = ? AND revoked_at IS NULL AND expires_at > ?
               ORDER BY created_at DESC, rowid DESC LIMIT 1""",
            (delivery_id, now),
        ).fetchone()
    return _share_out(r) if r else None


def revoke_share(db: "StudioDatabase", token: str) -> bool:
    with db._conn() as con:
        cur = con.execute("UPDATE v6_shares SET revoked_at = ? WHERE token = ? AND revoked_at IS NULL", (utc_now(), token))
        return cur.rowcount > 0


# ---- bowler profile -----------------------------------------------------------------------------------------


def is_junior(age_band: Optional[str]) -> bool:
    return str(age_band or "adult").strip().lower() not in ADULT_AGE_BANDS


def bowler_profile(db: "StudioDatabase", bowler_id: str) -> Optional[Dict[str, Any]]:
    """Core bowler row merged with the v6 profile fields (defaults when never set)."""
    b = db.get_bowler(bowler_id)
    if not b:
        return None
    with db._conn() as con:
        r = con.execute("SELECT * FROM v6_bowler_profiles WHERE bowler_id = ?", (bowler_id,)).fetchone()
    hide = r["hide_name_on_share"] if r is not None else None
    return {
        "id": b["id"],
        "name": b["name"],
        "bowling_arm": b["bowling_arm"],
        "age_band": b["age_band"],
        "created_at": b["created_at"],
        "height_m": float(r["height_m"]) if r is not None and r["height_m"] is not None else None,
        "growth_spurt": bool(r["growth_spurt"]) if r is not None else False,
        "pitch_length_m": float(r["pitch_length_m"]) if r is not None else DEFAULT_PITCH_LENGTH_M,
        # Names are hidden on shares by default for juniors (spec 7.11, 12).
        "hide_name_on_share": bool(hide) if hide is not None else is_junior(b["age_band"]),
    }


def update_bowler_profile(db: "StudioDatabase", bowler_id: str, changes: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Apply the keys present in `changes`; core fields go to `bowlers`, v6 fields to `v6_bowler_profiles`.

    Read and write run in one `BEGIN IMMEDIATE` transaction, so concurrent PATCHes of different fields both land."""
    core = {k: changes[k] for k in ("name", "bowling_arm", "age_band") if k in changes}
    with db._conn() as con:
        con.execute("BEGIN IMMEDIATE")
        if con.execute("SELECT 1 FROM bowlers WHERE id = ?", (bowler_id,)).fetchone() is None:
            return None
        r = con.execute("SELECT * FROM v6_bowler_profiles WHERE bowler_id = ?", (bowler_id,)).fetchone()
        cur = {
            "height_m": r["height_m"] if r is not None else None,
            "growth_spurt": bool(r["growth_spurt"]) if r is not None else False,
            "pitch_length_m": float(r["pitch_length_m"]) if r is not None else DEFAULT_PITCH_LENGTH_M,
        }
        merged = {**cur, **{k: v for k, v in changes.items() if k in ("height_m", "growth_spurt", "pitch_length_m")}}
        # The share-privacy flag stays unset (age-band default) until the user chooses it explicitly.
        hide_raw = r["hide_name_on_share"] if r is not None else None
        if "hide_name_on_share" in changes:
            hide_raw = 1 if changes["hide_name_on_share"] else 0
        for k, v in core.items():
            con.execute(f"UPDATE bowlers SET {k} = ? WHERE id = ?", (v, bowler_id))  # k is from a fixed allow-list
        con.execute(
            """INSERT INTO v6_bowler_profiles (bowler_id, height_m, growth_spurt, pitch_length_m, hide_name_on_share, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(bowler_id) DO UPDATE SET height_m = excluded.height_m, growth_spurt = excluded.growth_spurt,
               pitch_length_m = excluded.pitch_length_m, hide_name_on_share = excluded.hide_name_on_share,
               updated_at = excluded.updated_at""",
            (
                bowler_id,
                merged["height_m"],
                1 if merged["growth_spurt"] else 0,
                float(merged["pitch_length_m"]),
                hide_raw,
                utc_now(),
            ),
        )
    return bowler_profile(db, bowler_id)


# ---- training plan ------------------------------------------------------------------------------------------


def get_focus(db: "StudioDatabase", bowler_id: str) -> Optional[Dict[str, Any]]:
    with db._conn() as con:
        r = con.execute("SELECT * FROM v6_plan_focus WHERE bowler_id = ?", (bowler_id,)).fetchone()
    if not r:
        return None
    return {
        "metric_key": r["metric_key"],
        "delivery_id": r["delivery_id"],
        "frame": r["frame"],
        "set_at": r["set_at"],
        "retest_due": r["retest_due"],
        "retest_delivery_id": r["retest_delivery_id"],
        "source": r["source"],
        "checkpoint_id": r["checkpoint_id"],
    }


def set_focus(
    db: "StudioDatabase",
    bowler_id: str,
    metric_key: str,
    delivery_id: Optional[str],
    frame: Optional[int],
    retest_due: Optional[str],
    source: str = "measured",
    checkpoint_id: Optional[str] = None,
    set_at: Optional[str] = None,
) -> None:
    """`set_at` (ISO, UTC) restores a cleared focus with its original start time; otherwise the focus starts now."""
    now = datetime.now(timezone.utc)
    due = retest_due or (now.date() + timedelta(days=14)).isoformat()
    with db._conn() as con:
        con.execute(
            """INSERT INTO v6_plan_focus (bowler_id, metric_key, delivery_id, frame, set_at, retest_due, retest_delivery_id, source, checkpoint_id)
               VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
               ON CONFLICT(bowler_id) DO UPDATE SET metric_key = excluded.metric_key, delivery_id = excluded.delivery_id,
               frame = excluded.frame, set_at = excluded.set_at, retest_due = excluded.retest_due, retest_delivery_id = NULL,
               source = excluded.source, checkpoint_id = excluded.checkpoint_id""",
            (bowler_id, metric_key, delivery_id, frame, set_at or now.isoformat(timespec="seconds"), due, source, checkpoint_id),
        )


def set_focus_origin(db: "StudioDatabase", bowler_id: str, source: str, checkpoint_id: Optional[str]) -> None:
    """Change only where the focus came from; the ball, frame, set time and retest stay."""
    with db._conn() as con:
        con.execute("UPDATE v6_plan_focus SET source = ?, checkpoint_id = ? WHERE bowler_id = ?", (source, checkpoint_id, bowler_id))


def clear_focus(db: "StudioDatabase", bowler_id: str) -> None:
    with db._conn() as con:
        con.execute("DELETE FROM v6_plan_focus WHERE bowler_id = ?", (bowler_id,))


def set_focus_retest_due(db: "StudioDatabase", bowler_id: str, retest_due: Optional[str]) -> None:
    """Change only the retest date; the focus ball, frame, set time and any recorded retest stay."""
    due = retest_due or (datetime.now(timezone.utc).date() + timedelta(days=14)).isoformat()
    with db._conn() as con:
        con.execute("UPDATE v6_plan_focus SET retest_due = ? WHERE bowler_id = ?", (due, bowler_id))


def set_retest(db: "StudioDatabase", bowler_id: str, delivery_id: Optional[str]) -> None:
    with db._conn() as con:
        con.execute("UPDATE v6_plan_focus SET retest_delivery_id = ? WHERE bowler_id = ?", (delivery_id, bowler_id))


def list_plan_drills(db: "StudioDatabase", bowler_id: str) -> List[Dict[str, Any]]:
    with db._conn() as con:
        rows = con.execute(
            "SELECT drill_id, assigned_by, assigned_at FROM v6_plan_drills WHERE bowler_id = ? ORDER BY assigned_at, rowid",
            (bowler_id,),
        ).fetchall()
    return [dict(r) for r in rows]


def replace_plan_drills(db: "StudioDatabase", bowler_id: str, drill_ids: List[str], assigned_by: str) -> None:
    """Keep the assignment time of drills that stay; add new ones; drop the rest."""
    keep = set(drill_ids)
    now = utc_now()
    with db._conn() as con:
        existing = {r["drill_id"] for r in con.execute("SELECT drill_id FROM v6_plan_drills WHERE bowler_id = ?", (bowler_id,))}
        for d in existing - keep:
            con.execute("DELETE FROM v6_plan_drills WHERE bowler_id = ? AND drill_id = ?", (bowler_id, d))
        for d in drill_ids:
            if d not in existing:
                con.execute(
                    "INSERT INTO v6_plan_drills (id, bowler_id, drill_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)",
                    (f"pdr_{uuid.uuid4().hex[:10]}", bowler_id, d, assigned_by, now),
                )


def add_plan_log(db: "StudioDatabase", bowler_id: str, log_date: str, drill_id: str, reps: int, good_reps: int) -> Dict[str, Any]:
    lid = f"plg_{uuid.uuid4().hex[:10]}"
    with db._conn() as con:
        con.execute(
            "INSERT INTO v6_plan_logs (id, bowler_id, log_date, drill_id, reps, good_reps, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (lid, bowler_id, log_date, drill_id, int(reps), int(good_reps), utc_now()),
        )
    return {"id": lid, "date": log_date, "drill_id": drill_id, "reps": int(reps), "good_reps": int(good_reps)}


def list_plan_logs(db: "StudioDatabase", bowler_id: str) -> List[Dict[str, Any]]:
    with db._conn() as con:
        rows = con.execute(
            "SELECT id, log_date, drill_id, reps, good_reps FROM v6_plan_logs WHERE bowler_id = ? ORDER BY log_date DESC, created_at DESC",
            (bowler_id,),
        ).fetchall()
    return [{"id": r["id"], "date": r["log_date"], "drill_id": r["drill_id"], "reps": r["reps"], "good_reps": r["good_reps"]} for r in rows]


# ---- self-checks ("Your eye") and the reviewed stamp ----------------------------------------------------------
# A self-check is the user's own observation. It is stored apart from measurements and never feeds a verdict.


def get_self_checks(db: "StudioDatabase", delivery_id: str) -> Dict[str, Dict[str, Any]]:
    """`{checkpoint_id: {answer, updated_at}}` for one ball."""
    with db._conn() as con:
        rows = con.execute(
            "SELECT checkpoint_id, answer, updated_at FROM v7_self_checks WHERE delivery_id = ?", (delivery_id,)
        ).fetchall()
    return {r["checkpoint_id"]: {"answer": r["answer"], "updated_at": r["updated_at"]} for r in rows}


def self_checks_for(db: "StudioDatabase", delivery_ids: List[str]) -> Dict[str, Dict[str, Dict[str, Any]]]:
    """`{delivery_id: {checkpoint_id: {answer, updated_at}}}` for many balls in one query."""
    out: Dict[str, Dict[str, Dict[str, Any]]] = {}
    if not delivery_ids:
        return out
    marks = ",".join("?" for _ in delivery_ids)
    with db._conn() as con:
        rows = con.execute(
            f"SELECT delivery_id, checkpoint_id, answer, updated_at FROM v7_self_checks WHERE delivery_id IN ({marks})",
            list(delivery_ids),
        ).fetchall()
    for r in rows:
        out.setdefault(r["delivery_id"], {})[r["checkpoint_id"]] = {"answer": r["answer"], "updated_at": r["updated_at"]}
    return out


def set_self_check(db: "StudioDatabase", delivery_id: str, checkpoint_id: str, answer: str) -> Dict[str, Any]:
    now = utc_now()
    with db._conn() as con:
        con.execute(
            """INSERT INTO v7_self_checks (delivery_id, checkpoint_id, answer, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(delivery_id, checkpoint_id) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at""",
            (delivery_id, checkpoint_id, answer, now),
        )
    return {"answer": answer, "updated_at": now}


def clear_self_check(db: "StudioDatabase", delivery_id: str, checkpoint_id: str) -> bool:
    with db._conn() as con:
        cur = con.execute("DELETE FROM v7_self_checks WHERE delivery_id = ? AND checkpoint_id = ?", (delivery_id, checkpoint_id))
        return cur.rowcount > 0


def get_reviewed_at(db: "StudioDatabase", delivery_id: str) -> Optional[str]:
    with db._conn() as con:
        r = con.execute("SELECT reviewed_at FROM v7_reviews WHERE delivery_id = ?", (delivery_id,)).fetchone()
    return r["reviewed_at"] if r else None


def mark_reviewed(db: "StudioDatabase", delivery_id: str) -> str:
    now = utc_now()
    with db._conn() as con:
        con.execute(
            "INSERT INTO v7_reviews (delivery_id, reviewed_at) VALUES (?, ?) ON CONFLICT(delivery_id) DO UPDATE SET reviewed_at = excluded.reviewed_at",
            (delivery_id, now),
        )
    return now


# ---- note media ---------------------------------------------------------------------------------------------


def add_note_media(
    db: "StudioDatabase", note_id: str, delivery_id: str, rel_path: str, mime: str, size_bytes: int, duration_s: Optional[float]
) -> None:
    with db._conn() as con:
        con.execute(
            """INSERT INTO v6_note_media (note_id, delivery_id, rel_path, mime, size_bytes, duration_s, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (note_id, delivery_id, rel_path, mime, int(size_bytes), duration_s, utc_now()),
        )


def get_note_media(db: "StudioDatabase", note_id: str) -> Optional[Dict[str, Any]]:
    """Media row joined to a live note (None once the note is deleted)."""
    with db._conn() as con:
        r = con.execute(
            """SELECT m.* FROM v6_note_media m JOIN coach_notes n ON n.id = m.note_id WHERE m.note_id = ?""",
            (note_id,),
        ).fetchone()
    return dict(r) if r else None


def media_note_ids(db: "StudioDatabase", delivery_id: str) -> Dict[str, Dict[str, Any]]:
    """Media rows of the delivery's live notes (a deleted note's recording is never listed or exported)."""
    with db._conn() as con:
        rows = con.execute(
            """SELECT m.* FROM v6_note_media m JOIN coach_notes n ON n.id = m.note_id WHERE m.delivery_id = ?""",
            (delivery_id,),
        ).fetchall()
    return {r["note_id"]: dict(r) for r in rows}


def pop_note_media(db: "StudioDatabase", delivery_id: str, note_id: str) -> Optional[str]:
    """Delete the media row of a note and return its file path relative to the delivery folder (None if none)."""
    with db._conn() as con:
        r = con.execute(
            "SELECT rel_path FROM v6_note_media WHERE note_id = ? AND delivery_id = ?", (note_id, delivery_id)
        ).fetchone()
        if r is None:
            return None
        con.execute("DELETE FROM v6_note_media WHERE note_id = ? AND delivery_id = ?", (note_id, delivery_id))
    return str(r["rel_path"])


# ---- soft delete, restore and purge -------------------------------------------------------------------------


def soft_delete_delivery(db: "StudioDatabase", delivery_id: str) -> Optional[str]:
    now = utc_now_precise()
    with db._conn() as con:
        con.execute("UPDATE deliveries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", (now, delivery_id))
        r = con.execute("SELECT deleted_at FROM deliveries WHERE id = ?", (delivery_id,)).fetchone()
    return r["deleted_at"] if r else None


def soft_delete_session(db: "StudioDatabase", session_id: str) -> Optional[str]:
    """Soft-delete the session and its live balls with the same timestamp (so restore brings them back together)."""
    now = utc_now_precise()
    with db._conn() as con:
        cur = con.execute("UPDATE sessions SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", (now, session_id))
        if cur.rowcount == 0:
            return None
        con.execute("UPDATE deliveries SET deleted_at = ? WHERE session_id = ? AND deleted_at IS NULL", (now, session_id))
    return now


def restore_delivery(db: "StudioDatabase", delivery_id: str) -> bool:
    """Restore one ball; its session comes back too if it was deleted (otherwise the ball would stay hidden)."""
    with db._conn() as con:
        r = con.execute("SELECT session_id, deleted_at FROM deliveries WHERE id = ?", (delivery_id,)).fetchone()
        if not r or r["deleted_at"] is None:
            return False
        con.execute("UPDATE deliveries SET deleted_at = NULL WHERE id = ?", (delivery_id,))
        con.execute("UPDATE sessions SET deleted_at = NULL WHERE id = ?", (r["session_id"],))
    return True


def restore_session(db: "StudioDatabase", session_id: str) -> bool:
    """Restore a session and the balls deleted together with it."""
    with db._conn() as con:
        r = con.execute("SELECT deleted_at FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if not r or r["deleted_at"] is None:
            return False
        con.execute(
            "UPDATE deliveries SET deleted_at = NULL WHERE session_id = ? AND deleted_at = ?", (session_id, r["deleted_at"])
        )
        con.execute("UPDATE sessions SET deleted_at = NULL WHERE id = ?", (session_id,))
    return True


def get_session_row(db: "StudioDatabase", session_id: str) -> Optional[Dict[str, Any]]:
    """Session row including soft-deleted ones, with bowler fields."""
    with db._conn() as con:
        r = con.execute(
            """SELECT s.*, b.name AS bowler_name, b.bowling_arm, b.age_band FROM sessions s
               JOIN bowlers b ON b.id = s.bowler_id WHERE s.id = ?""",
            (session_id,),
        ).fetchone()
    return dict(r) if r else None


def update_session(db: "StudioDatabase", session_id: str, title: Optional[str], notes: Optional[str]) -> None:
    with db._conn() as con:
        if title is not None:
            con.execute("UPDATE sessions SET title = ? WHERE id = ?", (title, session_id))
        if notes is not None:
            con.execute("UPDATE sessions SET notes = ? WHERE id = ?", (notes, session_id))


def purge_at(deleted_at: Optional[str]) -> Optional[str]:
    dt = parse_ts(deleted_at)
    return (dt + timedelta(days=PURGE_AFTER_DAYS)).isoformat(timespec="seconds") if dt else None


def list_deleted(db: "StudioDatabase") -> Dict[str, List[Dict[str, Any]]]:
    with db._conn() as con:
        d_rows = con.execute(
            """SELECT d.id, d.label, d.session_id, d.deleted_at, d.created_at, s.title AS session_title,
                      s.bowler_id, b.name AS bowler_name, s.deleted_at AS session_deleted_at
               FROM deliveries d JOIN sessions s ON s.id = d.session_id JOIN bowlers b ON b.id = s.bowler_id
               WHERE d.deleted_at IS NOT NULL ORDER BY d.deleted_at DESC"""
        ).fetchall()
        s_rows = con.execute(
            """SELECT s.id, s.title, s.bowler_id, s.deleted_at, s.created_at, b.name AS bowler_name,
                      (SELECT COUNT(*) FROM deliveries d WHERE d.session_id = s.id) AS balls
               FROM sessions s JOIN bowlers b ON b.id = s.bowler_id
               WHERE s.deleted_at IS NOT NULL ORDER BY s.deleted_at DESC"""
        ).fetchall()
    deliveries = [
        {
            "id": r["id"],
            "label": r["label"],
            "session_id": r["session_id"],
            "session_title": r["session_title"],
            "bowler_id": r["bowler_id"],
            "bowler_name": r["bowler_name"],
            "created_at": r["created_at"],
            "deleted_at": r["deleted_at"],
            "purge_at": purge_at(r["deleted_at"]),
            "with_session": r["session_deleted_at"] is not None and r["session_deleted_at"] == r["deleted_at"],
            "thumbnail_url": f"/api/deliveries/{r['id']}/thumb.jpg?event=br",
        }
        for r in d_rows
    ]
    sessions = [
        {
            "id": r["id"],
            "title": r["title"],
            "bowler_id": r["bowler_id"],
            "bowler_name": r["bowler_name"],
            "created_at": r["created_at"],
            "deleted_at": r["deleted_at"],
            "purge_at": purge_at(r["deleted_at"]),
            "balls": int(r["balls"]),
        }
        for r in s_rows
    ]
    return {"deliveries": deliveries, "sessions": sessions}


def _rmtree_inside(path: str | Path, root: Path) -> None:
    try:
        p = Path(path).resolve()
        if root.resolve() in p.parents and p.exists():
            shutil.rmtree(p, ignore_errors=True)
    except OSError:
        pass


def delete_delivery_rows(db: "StudioDatabase", delivery_id: str) -> None:
    with db._conn() as con:
        for t in _DELIVERY_SCOPED:
            con.execute(f"DELETE FROM {t} WHERE delivery_id = ?", (delivery_id,))  # t from a fixed tuple


def hard_delete_delivery(db: "StudioDatabase", delivery_id: str, sessions_root: Path) -> bool:
    rec = db.get_delivery(delivery_id)
    if not rec:
        return False
    deleted = db.delete_delivery(delivery_id)
    delete_delivery_rows(db, delivery_id)
    if rec.get("data_dir"):
        _rmtree_inside(rec["data_dir"], sessions_root)
    return deleted


def hard_delete_session(db: "StudioDatabase", session_id: str, sessions_root: Path) -> bool:
    with db._conn() as con:
        ids = [r["id"] for r in con.execute("SELECT id FROM deliveries WHERE session_id = ?", (session_id,))]
    for did in ids:
        hard_delete_delivery(db, did, sessions_root)
    with db._conn() as con:
        cur = con.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
        gone = cur.rowcount > 0
    if session_id == "ses_demo":
        db.add_sample_tombstone(session_id)
    _rmtree_inside(sessions_root / session_id, sessions_root)
    return gone


def hard_delete_bowler(db: "StudioDatabase", bowler_id: str, sessions_root: Path) -> bool:
    with db._conn() as con:
        sids = [r["id"] for r in con.execute("SELECT id FROM sessions WHERE bowler_id = ?", (bowler_id,))]
    for sid in sids:
        hard_delete_session(db, sid, sessions_root)
    with db._conn() as con:
        for t in _BOWLER_SCOPED:
            con.execute(f"DELETE FROM {t} WHERE bowler_id = ?", (bowler_id,))  # t from a fixed tuple
        cur = con.execute("DELETE FROM bowlers WHERE id = ?", (bowler_id,))
        return cur.rowcount > 0


def purge_expired(db: "StudioDatabase", sessions_root: Path, now: Optional[datetime] = None) -> Dict[str, int]:
    """Hard-delete balls and sessions soft-deleted more than 30 days ago (run at startup)."""
    cutoff = ((now or datetime.now(timezone.utc)) - timedelta(days=PURGE_AFTER_DAYS)).isoformat(timespec="microseconds")
    with db._conn() as con:
        sids = [r["id"] for r in con.execute("SELECT id FROM sessions WHERE deleted_at IS NOT NULL AND deleted_at < ?", (cutoff,))]
        dids = [
            r["id"]
            for r in con.execute("SELECT id FROM deliveries WHERE deleted_at IS NOT NULL AND deleted_at < ?", (cutoff,))
        ]
    n_s = sum(1 for sid in sids if hard_delete_session(db, sid, sessions_root))
    n_d = sum(1 for did in dids if hard_delete_delivery(db, did, sessions_root))
    return {"sessions": n_s, "deliveries": n_d}


def update_fact_sheet(db: "StudioDatabase", delivery_id: str, fact_sheet_json: str) -> None:
    """Store an updated fact sheet (ball marking) without touching overrides, notes or soft-delete state."""
    with db._conn() as con:
        con.execute(
            "UPDATE deliveries SET fact_sheet_json = ?, updated_at = ? WHERE id = ?", (fact_sheet_json, utc_now(), delivery_id)
        )
