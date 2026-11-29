"""SQLite store for bowlers, sessions, deliveries, calibrations, workload logs, notes, drawings and jobs.

Rules that keep user data safe:
- Writes to rows that have children use `INSERT ... ON CONFLICT(id) DO UPDATE`, never `INSERT OR REPLACE`.
  REPLACE deletes the old row first, which fires `ON DELETE CASCADE` and silently wipes coach notes and drawings
  (ServerAudit F-01).
- File paths under the data root are stored relative to it, so a data folder can be moved or copied.
- Deleting a sample delivery leaves a tombstone so demo seeding never brings it back (F-02).
"""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
from typing import Any, Dict, Iterator, List, Optional, Tuple
import uuid

from .store_v6 import migrate as _v6_migrate


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


_DELIVERY_SELECT = """
    SELECT d.*, d.rowid AS _rowid, s.bowler_id, s.title AS session_title, s.deleted_at AS session_deleted_at,
           b.name AS bowler_name, b.bowling_arm, b.age_band
    FROM deliveries d
    JOIN sessions s ON s.id = d.session_id
    JOIN bowlers b ON b.id = s.bowler_id
"""


class StudioDatabase:
    """SQLite store (WAL mode, parameterized queries only). One connection per call, safe across threads."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.root = self.db_path.parent.resolve()
        self._init_schema()

    # ---- connection and paths --------------------------------------------------------------------------------
    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        con = sqlite3.connect(str(self.db_path), timeout=15.0)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode=WAL;")
        con.execute("PRAGMA foreign_keys=ON;")
        try:
            yield con
            con.commit()
        finally:
            con.close()

    def _rel(self, p: str | Path | None) -> str:
        """Store paths inside the data root relative to it; keep other paths absolute."""
        if p is None or str(p) == "":
            return ""
        path = Path(p)
        if not path.is_absolute():
            return str(path)
        try:
            return str(path.resolve().relative_to(self.root))
        except ValueError:
            return str(path)

    def _abs(self, s: Optional[str]) -> str:
        if not s:
            return ""
        path = Path(s)
        return str(path if path.is_absolute() else self.root / path)

    def _delivery_from_row(self, r: sqlite3.Row) -> Dict[str, Any]:
        d = dict(r)
        d.pop("_rowid", None)
        d["overrides"] = json.loads(d.pop("overrides_json") or "{}")
        d["inputs"] = json.loads(d.pop("inputs_json", None) or "{}")
        d["isb_summary"] = json.loads(d.pop("isb_summary_json")) if d.get("isb_summary_json") else None
        d["pan_summary"] = json.loads(d.pop("pan_summary_json")) if d.get("pan_summary_json") else None
        d["is_sample"] = bool(d.get("is_sample") or 0)
        for key in ("data_dir", "video_path", "proxy_path"):
            d[key] = self._abs(d.get(key))
        return d

    # ---- schema ----------------------------------------------------------------------------------------------
    def _init_schema(self) -> None:
        with self._conn() as con:
            self._recover_workload_rebuild(con)
            con.executescript(
                """
                CREATE TABLE IF NOT EXISTS bowlers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    bowling_arm TEXT NOT NULL DEFAULT 'right',
                    age_band TEXT NOT NULL DEFAULT 'adult',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    bowler_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (bowler_id) REFERENCES bowlers(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS deliveries (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    label TEXT NOT NULL,
                    pipeline_mode TEXT NOT NULL DEFAULT 'single_view',
                    video_path TEXT NOT NULL DEFAULT '',
                    proxy_path TEXT NOT NULL DEFAULT '',
                    data_dir TEXT NOT NULL,
                    start_frame INTEGER NOT NULL DEFAULT 0,
                    end_frame INTEGER,
                    status TEXT NOT NULL DEFAULT 'ready',
                    fact_sheet_json TEXT,
                    isb_summary_json TEXT,
                    pan_summary_json TEXT,
                    overrides_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS calibration_profiles (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    method TEXT NOT NULL,
                    mcc_landmarks_json TEXT NOT NULL DEFAULT '{}',
                    calibration_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS workload_logs (
                    id TEXT PRIMARY KEY,
                    bowler_id TEXT NOT NULL,
                    log_date TEXT NOT NULL,
                    deliveries_count INTEGER NOT NULL,
                    session_type TEXT NOT NULL DEFAULT 'net',
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (bowler_id) REFERENCES bowlers(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS coach_notes (
                    id TEXT PRIMARY KEY,
                    delivery_id TEXT NOT NULL,
                    frame_idx INTEGER,
                    timestamp_s REAL,
                    ball_tag TEXT NOT NULL DEFAULT '',
                    note_text TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (delivery_id) REFERENCES deliveries(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS delivery_annotations (
                    delivery_id TEXT PRIMARY KEY,
                    annotations_json TEXT NOT NULL DEFAULT '[]',
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (delivery_id) REFERENCES deliveries(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'queued',
                    stage TEXT NOT NULL DEFAULT 'queued',
                    progress REAL NOT NULL DEFAULT 0,
                    message TEXT NOT NULL DEFAULT '',
                    delivery_ids_json TEXT NOT NULL DEFAULT '[]',
                    error_json TEXT,
                    result_json TEXT,
                    params_json TEXT NOT NULL DEFAULT '{}',
                    session_id TEXT,
                    bowler_id TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sample_tombstones (
                    entity_id TEXT PRIMARY KEY,
                    deleted_at TEXT NOT NULL
                );
                """
            )
            cols = {r[1] for r in con.execute("PRAGMA table_info(coach_notes)").fetchall()}
            if "timestamp_s" not in cols:
                con.execute("ALTER TABLE coach_notes ADD COLUMN timestamp_s REAL")

            del_cols = {r[1] for r in con.execute("PRAGMA table_info(deliveries)").fetchall()}
            for col_name, col_def in [
                ("is_sample", "INTEGER NOT NULL DEFAULT 0"),
                ("inputs_json", "TEXT NOT NULL DEFAULT '{}'"),
                ("deleted_at", "TEXT"),
            ]:
                if col_name not in del_cols:
                    con.execute(f"ALTER TABLE deliveries ADD COLUMN {col_name} {col_def}")
            ses_cols = {r[1] for r in con.execute("PRAGMA table_info(sessions)").fetchall()}
            if "deleted_at" not in ses_cols:
                con.execute("ALTER TABLE sessions ADD COLUMN deleted_at TEXT")

            # Workload columns. RPE is optional self-report: NULL when not given, never an invented default (U10).
            wkl_info = {r[1]: r for r in con.execute("PRAGMA table_info(workload_logs)").fetchall()}
            for col_name, col_def in [
                ("rpe", "INTEGER"),
                ("max_spell_balls", "INTEGER"),
                ("soreness_lumbar", "INTEGER"),
                ("fatigue_level", "INTEGER"),
                ("pain_when_bowling", "INTEGER NOT NULL DEFAULT 0"),
                ("spells", "INTEGER"),
                ("intensity", "TEXT"),
            ]:
                if col_name not in wkl_info:
                    con.execute(f"ALTER TABLE workload_logs ADD COLUMN {col_name} {col_def}")
            rpe_info = wkl_info.get("rpe")
            if rpe_info is not None and int(rpe_info[3]) == 1:
                self._rebuild_workload_rpe_nullable(con)

            con.execute("CREATE INDEX IF NOT EXISTS idx_deliveries_session ON deliveries(session_id, created_at)")
            con.execute("CREATE INDEX IF NOT EXISTS idx_deliveries_created ON deliveries(created_at)")
            con.execute("CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at)")
            _v6_migrate(con)

    @staticmethod
    def _recover_workload_rebuild(con: sqlite3.Connection) -> None:
        """Undo a rebuild cut short by a crash in older versions (which ran it outside a transaction)."""
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()}
        if "workload_logs_v6" not in tables:
            return
        if "workload_logs" in tables:
            con.execute("DROP TABLE workload_logs_v6")  # the original still holds every row
        else:
            con.execute("ALTER TABLE workload_logs_v6 RENAME TO workload_logs")  # crashed after the DROP

    @staticmethod
    def _rebuild_workload_rpe_nullable(con: sqlite3.Connection) -> None:
        """Older databases declared `rpe INTEGER NOT NULL DEFAULT 6`; SQLite needs a table rebuild to drop that.

        The whole rebuild is one transaction, so a crash or failure leaves the original table untouched."""
        con.executescript(
            """
            BEGIN IMMEDIATE;
            DROP TABLE IF EXISTS workload_logs_v6;
            CREATE TABLE workload_logs_v6 (
                id TEXT PRIMARY KEY,
                bowler_id TEXT NOT NULL,
                log_date TEXT NOT NULL,
                deliveries_count INTEGER NOT NULL,
                session_type TEXT NOT NULL DEFAULT 'net',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                rpe INTEGER,
                max_spell_balls INTEGER,
                soreness_lumbar INTEGER,
                fatigue_level INTEGER,
                pain_when_bowling INTEGER NOT NULL DEFAULT 0,
                spells INTEGER,
                intensity TEXT,
                FOREIGN KEY (bowler_id) REFERENCES bowlers(id) ON DELETE CASCADE
            );
            INSERT INTO workload_logs_v6 (
                id, bowler_id, log_date, deliveries_count, session_type, notes, created_at,
                rpe, max_spell_balls, soreness_lumbar, fatigue_level, pain_when_bowling, spells, intensity
            )
            SELECT id, bowler_id, log_date, deliveries_count, session_type, notes, created_at,
                   rpe, max_spell_balls, soreness_lumbar, fatigue_level, pain_when_bowling, spells, intensity
            FROM workload_logs;
            DROP TABLE workload_logs;
            ALTER TABLE workload_logs_v6 RENAME TO workload_logs;
            COMMIT;
            """
        )

    # ---- bowlers ---------------------------------------------------------------------------------------------
    def create_bowler(self, name: str, bowling_arm: str = "right", age_band: str = "adult", bowler_id: Optional[str] = None) -> Dict[str, Any]:
        bid = bowler_id or f"bwl_{uuid.uuid4().hex[:10]}"
        now = _utc_now()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO bowlers (id, name, bowling_arm, age_band, created_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name, bowling_arm = excluded.bowling_arm, age_band = excluded.age_band
                """,
                (bid, name, bowling_arm, age_band, now),
            )
        return self.get_bowler(bid) or {"id": bid, "name": name, "bowling_arm": bowling_arm, "age_band": age_band, "created_at": now}

    def list_bowlers(self) -> List[Dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute("SELECT * FROM bowlers ORDER BY created_at DESC").fetchall()
            return [dict(r) for r in rows]

    def list_bowlers_with_stats(self) -> List[Dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                """
                SELECT b.*,
                       (
                           SELECT COUNT(*)
                           FROM deliveries d
                           JOIN sessions s ON s.id = d.session_id
                           WHERE s.bowler_id = b.id AND d.deleted_at IS NULL AND s.deleted_at IS NULL
                       ) AS delivery_count,
                       (
                           SELECT MAX(d.created_at)
                           FROM deliveries d
                           JOIN sessions s ON s.id = d.session_id
                           WHERE s.bowler_id = b.id AND d.deleted_at IS NULL AND s.deleted_at IS NULL
                       ) AS last_delivery_at
                FROM bowlers b
                ORDER BY b.created_at DESC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def get_bowler(self, bowler_id: str) -> Optional[Dict[str, Any]]:
        with self._conn() as con:
            r = con.execute("SELECT * FROM bowlers WHERE id = ?", (bowler_id,)).fetchone()
            return dict(r) if r else None

    # ---- sessions --------------------------------------------------------------------------------------------
    def get_or_create_dated_session(self, bowler_id: str, session_date: Optional[str] = None) -> Dict[str, Any]:
        """Group bowler uploads by date so consumer flows never expose session ids."""
        day_str = session_date or datetime.now(timezone.utc).date().isoformat()
        title = f"Net session, {day_str}"
        with self._conn() as con:
            r = con.execute(
                """
                SELECT * FROM sessions
                WHERE bowler_id = ? AND id != 'ses_demo' AND title = ? AND deleted_at IS NULL
                ORDER BY created_at DESC LIMIT 1
                """,
                (bowler_id, title),
            ).fetchone()
            if r:
                return dict(r)
        return self.create_session(bowler_id=bowler_id, title=title, notes="Created automatically for this day's uploads")

    def create_session(self, bowler_id: str, title: str, notes: str = "", session_id: Optional[str] = None) -> Dict[str, Any]:
        sid = session_id or f"ses_{uuid.uuid4().hex[:10]}"
        now = _utc_now()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO sessions (id, bowler_id, title, notes, created_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET bowler_id = excluded.bowler_id, title = excluded.title, notes = excluded.notes
                """,
                (sid, bowler_id, title, notes, now),
            )
        return {"id": sid, "bowler_id": bowler_id, "title": title, "notes": notes, "created_at": now}

    def list_sessions(self) -> List[Dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                """
                SELECT s.*, b.name AS bowler_name, b.bowling_arm, b.age_band,
                       (SELECT COUNT(*) FROM deliveries d WHERE d.session_id = s.id AND d.deleted_at IS NULL) AS delivery_count
                FROM sessions s
                JOIN bowlers b ON b.id = s.bowler_id
                WHERE s.deleted_at IS NULL
                ORDER BY s.created_at DESC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        with self._conn() as con:
            r = con.execute(
                """
                SELECT s.*, b.name AS bowler_name, b.bowling_arm, b.age_band
                FROM sessions s
                JOIN bowlers b ON b.id = s.bowler_id
                WHERE s.id = ? AND s.deleted_at IS NULL
                """,
                (session_id,),
            ).fetchone()
            if not r:
                return None
            out = dict(r)
            dels = con.execute(
                """
                SELECT id, session_id, label, pipeline_mode, status, start_frame, end_frame, is_sample, created_at, updated_at
                FROM deliveries WHERE session_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, rowid ASC
                """,
                (session_id,),
            ).fetchall()
            out["deliveries"] = [{**dict(d), "is_sample": bool(d["is_sample"])} for d in dels]
            return out

    # ---- deliveries ------------------------------------------------------------------------------------------
    def upsert_delivery(
        self,
        delivery_id: str,
        session_id: str,
        label: str,
        data_dir: str | Path,
        video_path: str | Path = "",
        proxy_path: str | Path = "",
        pipeline_mode: str = "single_view",
        start_frame: int = 0,
        end_frame: Optional[int] = None,
        status: str = "ready",
        fact_sheet_json: Optional[str] = None,
        isb_summary: Optional[Dict[str, Any]] = None,
        pan_summary: Optional[Dict[str, Any]] = None,
        overrides: Optional[Dict[str, Any]] = None,
        inputs: Optional[Dict[str, Any]] = None,
        is_sample: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """Insert or update a delivery in place. `overrides`, `inputs` and `is_sample` left as None keep the stored value.

        Never REPLACE: the update keeps the row (and so its notes and drawings), `created_at` and `deleted_at`.
        A new row in a soft-deleted session is born deleted with the session's timestamp, so a job that finishes
        after its session was deleted cannot add a live ball to it, and restoring the session brings it back.
        """
        now = _utc_now()
        with self._conn() as con:
            existing = con.execute(
                "SELECT overrides_json, inputs_json, is_sample FROM deliveries WHERE id = ?", (delivery_id,)
            ).fetchone()
            ov_json = json.dumps(overrides) if overrides is not None else (existing["overrides_json"] if existing else "{}")
            in_json = json.dumps(inputs) if inputs is not None else (existing["inputs_json"] if existing else "{}")
            sample_int = int(bool(is_sample)) if is_sample is not None else (int(existing["is_sample"]) if existing else 0)
            con.execute(
                """
                INSERT INTO deliveries (
                    id, session_id, label, pipeline_mode, video_path, proxy_path, data_dir,
                    start_frame, end_frame, status, fact_sheet_json, isb_summary_json,
                    pan_summary_json, overrides_json, inputs_json, is_sample, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT deleted_at FROM sessions WHERE id = ?))
                ON CONFLICT(id) DO UPDATE SET
                    session_id = excluded.session_id,
                    label = excluded.label,
                    pipeline_mode = excluded.pipeline_mode,
                    video_path = excluded.video_path,
                    proxy_path = excluded.proxy_path,
                    data_dir = excluded.data_dir,
                    start_frame = excluded.start_frame,
                    end_frame = excluded.end_frame,
                    status = excluded.status,
                    fact_sheet_json = excluded.fact_sheet_json,
                    isb_summary_json = excluded.isb_summary_json,
                    pan_summary_json = excluded.pan_summary_json,
                    overrides_json = excluded.overrides_json,
                    inputs_json = excluded.inputs_json,
                    is_sample = excluded.is_sample,
                    updated_at = excluded.updated_at
                """,
                (
                    delivery_id,
                    session_id,
                    label,
                    pipeline_mode,
                    self._rel(video_path),
                    self._rel(proxy_path),
                    self._rel(data_dir),
                    int(start_frame),
                    int(end_frame) if end_frame is not None else None,
                    status,
                    fact_sheet_json,
                    json.dumps(isb_summary) if isb_summary is not None else None,
                    json.dumps(pan_summary) if pan_summary is not None else None,
                    ov_json,
                    in_json,
                    sample_int,
                    now,
                    now,
                    session_id,
                ),
            )
        return self.get_delivery(delivery_id) or {"id": delivery_id}

    def update_delivery_analysis(
        self,
        delivery_id: str,
        fact_sheet_json: str,
        isb_summary: Optional[Dict[str, Any]] = None,
        pan_summary: Optional[Dict[str, Any]] = None,
        label: Optional[str] = None,
        inputs: Optional[Dict[str, Any]] = None,
        is_sample: Optional[bool] = None,
        video_path: Optional[str | Path] = None,
        proxy_path: Optional[str | Path] = None,
        pipeline_mode: Optional[str] = None,
        overrides: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """Refresh derived analysis columns in place. Notes, drawings and `deleted_at` stay.

        `label`, `overrides` and the other optional fields change only when given. Never inserts: returns False when
        the row is gone (deleted while the caller was working), so a late write cannot resurrect a deleted ball.
        """
        with self._conn() as con:
            cur = con.execute(
                """
                UPDATE deliveries SET fact_sheet_json = ?, isb_summary_json = ?, pan_summary_json = ?,
                       label = COALESCE(?, label), inputs_json = COALESCE(?, inputs_json),
                       is_sample = COALESCE(?, is_sample), video_path = COALESCE(?, video_path),
                       proxy_path = COALESCE(?, proxy_path), pipeline_mode = COALESCE(?, pipeline_mode),
                       overrides_json = COALESCE(?, overrides_json), status = 'ready', updated_at = ?
                WHERE id = ?
                """,
                (
                    fact_sheet_json,
                    json.dumps(isb_summary) if isb_summary is not None else None,
                    json.dumps(pan_summary) if pan_summary is not None else None,
                    label,
                    json.dumps(inputs) if inputs is not None else None,
                    int(bool(is_sample)) if is_sample is not None else None,
                    self._rel(video_path) if video_path is not None else None,
                    self._rel(proxy_path) if proxy_path is not None else None,
                    pipeline_mode,
                    json.dumps(overrides) if overrides is not None else None,
                    _utc_now(),
                    delivery_id,
                ),
            )
            return cur.rowcount > 0

    def update_delivery_inputs(self, delivery_id: str, inputs: Dict[str, Any]) -> None:
        with self._conn() as con:
            con.execute(
                "UPDATE deliveries SET inputs_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(inputs), _utc_now(), delivery_id),
            )

    def row_exists(self, table: str, row_id: str) -> bool:
        """True when a bowler, session or delivery row exists, including soft-deleted rows."""
        if table not in ("bowlers", "sessions", "deliveries"):
            raise ValueError(f"Unknown table {table!r}")
        with self._conn() as con:
            return con.execute(f"SELECT 1 FROM {table} WHERE id = ?", (row_id,)).fetchone() is not None

    def get_delivery(self, delivery_id: str) -> Optional[Dict[str, Any]]:
        with self._conn() as con:
            r = con.execute("SELECT * FROM deliveries WHERE id = ?", (delivery_id,)).fetchone()
            return self._delivery_from_row(r) if r else None

    def list_session_deliveries(self, session_id: str) -> List[Dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT * FROM deliveries WHERE session_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, rowid ASC",
                (session_id,),
            ).fetchall()
            return [self._delivery_from_row(r) for r in rows]

    def count_deliveries(self, bowler_id: Optional[str] = None) -> int:
        with self._conn() as con:
            if bowler_id:
                r = con.execute(
                    """
                    SELECT COUNT(*) FROM deliveries d JOIN sessions s ON s.id = d.session_id
                    WHERE s.bowler_id = ? AND d.deleted_at IS NULL AND s.deleted_at IS NULL
                    """,
                    (bowler_id,),
                ).fetchone()
            else:
                r = con.execute(
                    """
                    SELECT COUNT(*) FROM deliveries d JOIN sessions s ON s.id = d.session_id
                    WHERE d.deleted_at IS NULL AND s.deleted_at IS NULL
                    """
                ).fetchone()
            return int(r[0])

    def page_deliveries(
        self,
        bowler_id: Optional[str] = None,
        limit: int = 50,
        cursor: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], Optional[str]]:
        """Newest first. `cursor` is the opaque `next_cursor` of the previous page (`created_at|rowid`)."""
        where = ["d.deleted_at IS NULL", "s.deleted_at IS NULL"]
        params: List[Any] = []
        if bowler_id:
            where.append("s.bowler_id = ?")
            params.append(bowler_id)
        if cursor:
            c_at, _, c_row = cursor.rpartition("|")
            if not c_at or not c_row.isdigit():
                raise ValueError("Malformed paging cursor.")
            where.append("(d.created_at < ? OR (d.created_at = ? AND d.rowid < ?))")
            params.extend([c_at, c_at, int(c_row)])
        lim = max(1, int(limit))
        with self._conn() as con:
            rows = con.execute(
                f"{_DELIVERY_SELECT} WHERE {' AND '.join(where)} ORDER BY d.created_at DESC, d.rowid DESC LIMIT ?",
                (*params, lim + 1),
            ).fetchall()
        has_more = len(rows) > lim
        rows = rows[:lim]
        next_cursor = f"{rows[-1]['created_at']}|{rows[-1]['_rowid']}" if (has_more and rows) else None
        return [self._delivery_from_row(r) for r in rows], next_cursor

    def list_all_deliveries(self, bowler_id: Optional[str] = None, newest_first: bool = True) -> List[Dict[str, Any]]:
        """Every live delivery (no truncation), ordered by creation time."""
        order = "DESC" if newest_first else "ASC"
        with self._conn() as con:
            if bowler_id:
                rows = con.execute(
                    f"""{_DELIVERY_SELECT}
                    WHERE s.bowler_id = ? AND d.deleted_at IS NULL AND s.deleted_at IS NULL
                    ORDER BY d.created_at {order}, d.rowid {order}""",
                    (bowler_id,),
                ).fetchall()
            else:
                rows = con.execute(
                    f"""{_DELIVERY_SELECT}
                    WHERE d.deleted_at IS NULL AND s.deleted_at IS NULL
                    ORDER BY d.created_at {order}, d.rowid {order}"""
                ).fetchall()
            return [self._delivery_from_row(r) for r in rows]

    def get_delivery_with_bowler(self, delivery_id: str) -> Optional[Dict[str, Any]]:
        with self._conn() as con:
            r = con.execute(f"{_DELIVERY_SELECT} WHERE d.id = ?", (delivery_id,)).fetchone()
            return self._delivery_from_row(r) if r else None

    def rename_delivery(self, delivery_id: str, label: str) -> Optional[Dict[str, Any]]:
        with self._conn() as con:
            cur = con.execute("UPDATE deliveries SET label = ?, updated_at = ? WHERE id = ?", (label, _utc_now(), delivery_id))
            if cur.rowcount == 0:
                return None
        return self.get_delivery_with_bowler(delivery_id)

    def delete_delivery(self, delivery_id: str) -> bool:
        """Hard delete. Sample rows leave a tombstone so seeding never resurrects them."""
        with self._conn() as con:
            r = con.execute("SELECT is_sample FROM deliveries WHERE id = ?", (delivery_id,)).fetchone()
            if r is not None and int(r["is_sample"] or 0):
                con.execute(
                    "INSERT INTO sample_tombstones (entity_id, deleted_at) VALUES (?, ?) ON CONFLICT(entity_id) DO NOTHING",
                    (delivery_id, _utc_now()),
                )
            cur = con.execute("DELETE FROM deliveries WHERE id = ?", (delivery_id,))
            return cur.rowcount > 0

    def known_data_dirs(self) -> set[str]:
        with self._conn() as con:
            rows = con.execute("SELECT data_dir FROM deliveries").fetchall()
        return {str(Path(self._abs(r["data_dir"])).resolve()) for r in rows if r["data_dir"]}

    # ---- sample tombstones -----------------------------------------------------------------------------------
    def add_sample_tombstone(self, entity_id: str) -> None:
        with self._conn() as con:
            con.execute(
                "INSERT INTO sample_tombstones (entity_id, deleted_at) VALUES (?, ?) ON CONFLICT(entity_id) DO NOTHING",
                (entity_id, _utc_now()),
            )

    def is_tombstoned(self, entity_id: str) -> bool:
        with self._conn() as con:
            return con.execute("SELECT 1 FROM sample_tombstones WHERE entity_id = ?", (entity_id,)).fetchone() is not None

    # ---- calibration profiles --------------------------------------------------------------------------------
    def save_calibration_profile(
        self,
        session_id: str,
        name: str,
        method: str,
        mcc_landmarks_px: Dict[str, Any],
        calibration_dict: Dict[str, Any],
    ) -> Dict[str, Any]:
        cid = f"cal_{uuid.uuid4().hex[:10]}"
        now = _utc_now()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO calibration_profiles (id, session_id, name, method, mcc_landmarks_json, calibration_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (cid, session_id, name, method, json.dumps(mcc_landmarks_px), json.dumps(calibration_dict), now),
            )
        return {"id": cid, "session_id": session_id, "name": name, "method": method, "created_at": now}

    # ---- workload --------------------------------------------------------------------------------------------
    def add_workload_log(
        self,
        bowler_id: str,
        log_date: str,
        deliveries_count: int,
        session_type: str = "net",
        notes: str = "",
        rpe: Optional[int] = None,
        max_spell_balls: Optional[int] = None,
        soreness_lumbar: Optional[int] = None,
        fatigue_level: Optional[int] = None,
        pain_when_bowling: bool = False,
        spells: Optional[int] = None,
        intensity: Optional[str] = None,
    ) -> Dict[str, Any]:
        wid = f"wkl_{uuid.uuid4().hex[:10]}"
        now = _utc_now()
        rpe_use = int(max(1, min(10, int(rpe)))) if rpe is not None else None
        spell_use = int(max_spell_balls) if max_spell_balls is not None else None
        sore_use = int(max(0, min(10, int(soreness_lumbar)))) if soreness_lumbar is not None else None
        fat_use = int(max(1, min(10, int(fatigue_level)))) if fatigue_level is not None else None
        pain_int = 1 if pain_when_bowling else 0
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO workload_logs (
                    id, bowler_id, log_date, deliveries_count, session_type, notes,
                    rpe, max_spell_balls, soreness_lumbar, fatigue_level, pain_when_bowling, spells, intensity, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (wid, bowler_id, log_date, int(deliveries_count), session_type, notes,
                 rpe_use, spell_use, sore_use, fat_use, pain_int, spells, intensity, now),
            )
        return {
            "id": wid,
            "bowler_id": bowler_id,
            "log_date": log_date,
            "deliveries_count": int(deliveries_count),
            "session_type": session_type,
            "notes": notes,
            "rpe": rpe_use,
            "max_spell_balls": spell_use,
            "soreness_lumbar": sore_use,
            "fatigue_level": fat_use,
            "pain_when_bowling": bool(pain_int),
            "spells": spells,
            "intensity": intensity,
            "created_at": now,
        }

    def list_workload_logs(self, bowler_id: str) -> List[Dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT * FROM workload_logs WHERE bowler_id = ? ORDER BY log_date DESC, created_at DESC",
                (bowler_id,),
            ).fetchall()
            out: List[Dict[str, Any]] = []
            for r in rows:
                d = dict(r)
                d["pain_when_bowling"] = bool(d.get("pain_when_bowling") or 0)
                out.append(d)
            return out

    def delete_workload_log(self, bowler_id: str, log_id: str) -> bool:
        with self._conn() as con:
            cur = con.execute("DELETE FROM workload_logs WHERE id = ? AND bowler_id = ?", (log_id, bowler_id))
            return cur.rowcount > 0

    # ---- notes and drawings ----------------------------------------------------------------------------------
    def list_notes(self, delivery_id: str) -> List[Dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT * FROM coach_notes WHERE delivery_id = ? ORDER BY created_at DESC",
                (delivery_id,),
            ).fetchall()
            return [
                {
                    "id": d["id"],
                    "delivery_id": d["delivery_id"],
                    "frame_idx": d["frame_idx"],
                    "timestamp_s": d["timestamp_s"],
                    "tag": d["ball_tag"] or "",
                    "body": d["note_text"] or "",
                    "created_at": d["created_at"],
                }
                for d in rows
            ]

    def add_note(
        self,
        delivery_id: str,
        note_text: str,
        frame_idx: Optional[int] = None,
        timestamp_s: Optional[float] = None,
        tag: str = "",
    ) -> Dict[str, Any]:
        nid = f"note_{uuid.uuid4().hex[:10]}"
        now = _utc_now()
        frame_use = int(frame_idx) if frame_idx is not None else None
        ts_use = float(timestamp_s) if timestamp_s is not None else None
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO coach_notes (id, delivery_id, frame_idx, timestamp_s, ball_tag, note_text, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (nid, delivery_id, frame_use, ts_use, tag, note_text, now),
            )
        return {
            "id": nid,
            "delivery_id": delivery_id,
            "frame_idx": frame_use,
            "timestamp_s": ts_use,
            "tag": tag,
            "body": note_text,
            "created_at": now,
        }

    def delete_note(self, delivery_id: str, note_id: str) -> bool:
        with self._conn() as con:
            cur = con.execute("DELETE FROM coach_notes WHERE id = ? AND delivery_id = ?", (note_id, delivery_id))
            return cur.rowcount > 0

    def get_annotations(self, delivery_id: str) -> List[Dict[str, Any]]:
        with self._conn() as con:
            r = con.execute(
                "SELECT annotations_json FROM delivery_annotations WHERE delivery_id = ?",
                (delivery_id,),
            ).fetchone()
            if not r or not r["annotations_json"]:
                return []
            parsed = json.loads(r["annotations_json"])
            return parsed if isinstance(parsed, list) else []

    def save_annotations(self, delivery_id: str, annotations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        now = _utc_now()
        payload = list(annotations or [])
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO delivery_annotations (delivery_id, annotations_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(delivery_id) DO UPDATE SET
                    annotations_json = excluded.annotations_json,
                    updated_at = excluded.updated_at
                """,
                (delivery_id, json.dumps(payload), now),
            )
        return payload

    # ---- jobs ------------------------------------------------------------------------------------------------
    @staticmethod
    def _job_from_row(r: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": r["id"],
            "kind": r["kind"],
            "status": r["status"],
            "stage": r["stage"],
            "progress": float(r["progress"]),
            "message": r["message"],
            "delivery_ids": json.loads(r["delivery_ids_json"] or "[]"),
            "error": json.loads(r["error_json"]) if r["error_json"] else None,
            "result": json.loads(r["result_json"]) if r["result_json"] else None,
            "session_id": r["session_id"],
            "bowler_id": r["bowler_id"],
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }

    def create_job(
        self,
        job_id: str,
        kind: str,
        session_id: Optional[str] = None,
        bowler_id: Optional[str] = None,
        message: str = "",
        params: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        now = _utc_now()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO jobs (id, kind, status, stage, progress, message, params_json, session_id, bowler_id, created_at, updated_at)
                VALUES (?, ?, 'queued', 'queued', 0, ?, ?, ?, ?, ?, ?)
                """,
                (job_id, kind, message, json.dumps(params or {}), session_id, bowler_id, now, now),
            )
        return self.get_job(job_id) or {"id": job_id}

    def update_job(self, job_id: str, **fields: Any) -> None:
        column_map = {
            "status": ("status", lambda v: str(v)),
            "stage": ("stage", lambda v: str(v)),
            "progress": ("progress", lambda v: float(v)),
            "message": ("message", lambda v: str(v)),
            "delivery_ids": ("delivery_ids_json", lambda v: json.dumps(list(v))),
            "error": ("error_json", lambda v: json.dumps(v) if v is not None else None),
            "result": ("result_json", lambda v: json.dumps(v) if v is not None else None),
        }
        sets: List[str] = []
        vals: List[Any] = []
        for key, val in fields.items():
            col, conv = column_map[key]
            sets.append(f"{col} = ?")
            vals.append(conv(val))
        if not sets:
            return
        sets.append("updated_at = ?")
        vals.append(_utc_now())
        with self._conn() as con:
            # A job that already finished never changes again (late progress updates are dropped).
            con.execute(
                f"UPDATE jobs SET {', '.join(sets)} WHERE id = ? AND status NOT IN ('done', 'failed', 'cancelled')",
                (*vals, job_id),
            )

    def get_job(self, job_id: str) -> Optional[Dict[str, Any]]:
        with self._conn() as con:
            r = con.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
            return self._job_from_row(r) if r else None

    def fail_interrupted_jobs(self, keep_days: int = 14) -> None:
        """At startup: jobs left queued or running were cut off by a restart; old finished jobs are purged."""
        err = {
            "code": "interrupted",
            "message": "The studio stopped before this job finished.",
            "hint": "Start the upload or import again.",
        }
        cutoff = (datetime.now(timezone.utc) - timedelta(days=keep_days)).isoformat(timespec="milliseconds")
        with self._conn() as con:
            con.execute(
                """
                UPDATE jobs SET status = 'failed', message = ?, error_json = ?, updated_at = ?
                WHERE status IN ('queued', 'running')
                """,
                (err["message"], json.dumps(err), _utc_now()),
            )
            con.execute("DELETE FROM jobs WHERE created_at < ? AND status IN ('done', 'failed', 'cancelled')", (cutoff,))
