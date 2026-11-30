"""Studio v6 API (spec 10.3): library, sessions, baseline, event edits, ball marking, thumbnails, dictionary and
drills, training plan, bowler profile, squad, share links, exports, voice-over media, soft delete and restore,
radar field log. Studio v7 (spec 6) adds the action guide, the guided ball review, self-checks and the next step.

Everything reads shared state from `request.app.state` (db, data roots, story resolver, detail assembly and
recompute) so this router has no import-time coupling to `app.py`. Errors are `api_error(...)` so every 4xx is
`{detail: {code, message, hint}}`.
"""

from __future__ import annotations

import base64
import csv
import io
import json
import math
import statistics
import tempfile
import uuid
import zipfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Literal, Optional, Tuple

from fastapi import APIRouter, Query, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.background import BackgroundTask

from .. import __version__ as ENGINE_VERSION
from .. import action_guide as guide
from ..drills_library import get_drill, list_drills
from ..metrics_dictionary import metric_dictionary
from ..schemas import SCHEMA_VERSION, BiomechanicalFactSheet, MetricEstimate
from ..spell_analytics import per_ball_sigma, session_summary
from ..stage2_ball_flight import (
    analyse_ball_for_delivery,
    clear_ball_marks,
    load_ball_marks,
    load_camera_poses,
    load_pose_track,
    save_ball_marks,
    suggest_ball_track,
)
from ..stage4_uncertainty import accuracy_floor, change_interval
from ..workload_acwr import PAIN_REFERRAL_TEXT, check_local_date, resolve_today, week_status
from . import store_v6 as store
from .errors import api_error, parse_form, sanitize_label
from .security import VOICEOVER_LIMIT_BYTES
from .thumbnails import bowler_crop_box, bowler_thumbnail_jpeg
from .uploads import receive_multipart_upload

API_VERSION = "3.0.0"
EVENT_KEYS = ("bfc", "ffc", "uah", "br", "ft")
EVENT_OVERRIDE_KEYS = {"bfc": "bfc_frame", "ffc": "ffc_frame", "uah": "uah_frame", "br": "br_frame", "ft": "ft_frame"}
EVENT_LABELS = {
    "bfc": "back-foot landing",
    "ffc": "front-foot landing",
    "uah": "arm horizontal",
    "br": "release",
    "ft": "follow-through",
}
DeliveryType = Literal["stock", "bouncer", "yorker", "slower", "other"]
TagContext = Literal["nets", "match"]
GRADES = ("clear", "fair", "rough", "unusable")
VIEWS = ("side_on", "behind", "front_on", "oblique", "fused", "unknown")
_STORY_GRADE = {"great": "clear", "partial": "fair", "limited": "rough", "unusable": "unusable"}
_STORY_VIEW = {"side_on": "side_on", "rear_on": "behind", "front_on": "front_on", "oblique": "oblique", "dual_fused": "fused"}
HEADLINE_PRIORITY = (
    "front_knee_br_deg",
    "arm_angle_release_deg",
    "shoulder_counter_rotation_deg",
    "thorax_lat_flex_br_deg",
    "release_hand_height_m",
    "release_height_m",
    "runup_speed_mps",
    "hip_shoulder_sep_bfc_deg",
    "front_knee_ffc_deg",
    "trunk_flexion_br_deg",
)
SQUAD_TREND_KEYS = 4
_MEDIA_TYPES = {"video/webm": ".webm", "audio/webm": ".webm", "video/mp4": ".mp4", "audio/mp4": ".m4a"}
_MEDIA_SUFFIXES = {s: "a WebM or MP4 recording" for s in (".webm", ".mp4", ".m4a")}


# ---------------------------------------------------------------------------------------------------------------
# Pure helpers (also used by app.py)
# ---------------------------------------------------------------------------------------------------------------


def _refused_focus_key(key: str) -> bool:
    """The ICC elbow verdict is permanently refused (AGENTS.md 1.2): never a focus, drill target or chart."""
    k = key.lower()
    return k.startswith("icc_") or "elbow_legality" in k


def _shown_focus(db: Any, bowler_id: str) -> Optional[Dict[str, Any]]:
    """The stored focus, hidden when it is a refused key (one saved before the plan route refused them)."""
    focus = store.get_focus(db, bowler_id)
    return None if focus and _refused_focus_key(focus["metric_key"]) else focus


_FOCUS_FIELDS = ("metric_key", "delivery_id", "frame", "set_at", "retest_due", "source", "checkpoint_id")


def _focus_out(focus: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    return {k: focus[k] for k in _FOCUS_FIELDS} if focus else None


def _has_digit(text: str) -> bool:
    return any(ch.isdigit() for ch in text)


def _bottom_rung(cp: Dict[str, Any]) -> Optional[str]:
    """The lowest-level drill of a guide checkpoint (ties in list order), as the Plan's drill ladder starts."""
    ladder = sorted((d for d in (get_drill(i) for i in cp.get("drill_ids") or []) if d is not None), key=lambda d: d["level"])
    return ladder[0]["id"] if ladder else None


def _refilm_body(refusal: Dict[str, Any]) -> str:
    """The refusal message (or its hint) when it holds no number, else a plain line: no ungrounded number in a body."""
    for txt in (refusal.get("message"), refusal.get("hint")):
        if txt and not _has_digit(str(txt)):
            return str(txt)
    return "This clip could not be analysed. Open it to see what went wrong, then film the ball again."


def _needs_frame_rate(refusal: Dict[str, Any]) -> bool:
    """The clip is fine and only waits for its frame rate: the fix is one answer on the ball page, not a new clip."""
    return refusal.get("code") == "slow_motion_unconfirmed"


SET_FPS_TITLE = "Set the frame rate"
SET_FPS_BODY = (
    "This clip looks like slow motion. Say what frame rate it was filmed at and the studio analyses it again. "
    "There is no need to film it again."
)


def same_setup(rec_a: Dict[str, Any], fs_a: BiomechanicalFactSheet, rec_b: Dict[str, Any], fs_b: BiomechanicalFactSheet) -> bool:
    """Same session and same camera view class: the shared accuracy floor cancels in a change between them."""
    return rec_a.get("session_id") == rec_b.get("session_id") and fs_a.calibration.view_class == fs_b.calibration.view_class


def metric_change(new: Optional[MetricEstimate], old: Optional[MetricEstimate], same: bool) -> Dict[str, Any]:
    """Real-change test (spec section 9) via stage 4 `change_interval`, with `same_setup` echoed for the UI."""
    if new is None or old is None:
        return {"delta": None, "ci_low": None, "ci_high": None, "verdict": "insufficient", "same_setup": bool(same)}
    out = dict(change_interval(new, old, same))
    out["same_setup"] = bool(same)
    return out


def add_compare_changes(
    compare: Dict[str, Any],
    rec_a: Dict[str, Any],
    fs_a: BiomechanicalFactSheet,
    story_a: Any,
    rec_b: Dict[str, Any],
    fs_b: BiomechanicalFactSheet,
    story_b: Any,
) -> Dict[str, Any]:
    """`GET /api/compare`: give every row a `change` of B relative to A under the real-change rule. A metric counts
    only when it is measured (value and range, not suppressed) on a usable, complete ball, so a row never reads
    "Changed" beside "Not measured in both clips"."""
    same = same_setup(rec_a, fs_a, rec_b, fs_b)

    def measured(fs: BiomechanicalFactSheet) -> Dict[str, MetricEstimate]:
        if fs.usable is False or (fs.events is not None and fs.events.is_complete_delivery is False):
            return {}
        return {k: m for k, m in all_metrics(fs).items() if _measured(m)}

    m_a, m_b = measured(fs_a), measured(fs_b)
    # A's checkpoint keys win: B's story must not re-point a checkpoint the table reads from A.
    cp_key = {cp.id: cp.metric_key for cp in list(story_b.checkpoints) + list(story_a.checkpoints)}
    for row in compare.get("rows") or []:
        k = cp_key.get(row.get("checkpoint_id"))
        row["change"] = metric_change(m_b.get(k) if k else None, m_a.get(k) if k else None, same)
    for row in compare.get("extended_rows") or []:
        k = row.get("metric_key")
        row["change"] = metric_change(m_b.get(k), m_a.get(k), same)
    return compare


def delivery_extras(db: Any, delivery_id: str) -> Dict[str, Any]:
    """Keys merged into `GET /api/deliveries/{id}`: tags, deleted_at, share, event_edits, radar, note_media."""
    rec = db.get_delivery(delivery_id) or {}
    media = store.media_note_ids(db, delivery_id)
    return {
        "tags": store.get_tags(db, delivery_id),
        "deleted_at": rec.get("deleted_at"),
        "share": store.active_share(db, delivery_id),
        "event_edits": store.list_event_edits(db, delivery_id),
        "radar": store.get_radar(db, delivery_id),
        "note_media": {
            nid: {"url": f"/api/notes/{nid}/media", "mime": m["mime"], "duration_s": m["duration_s"], "size_bytes": m["size_bytes"]}
            for nid, m in media.items()
        },
    }


def csv_safe(value: Any) -> Any:
    """Neutralise spreadsheet formula injection: text cells starting with = + - @ tab or CR get a leading quote."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def _csv_bytes(header: List[str], rows: Iterable[Dict[str, Any]]) -> bytes:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=header, extrasaction="ignore", lineterminator="\n")
    w.writeheader()
    for r in rows:
        w.writerow({k: csv_safe("" if r.get(k) is None else r.get(k)) for k in header})
    return buf.getvalue().encode("utf-8")


def _encode_cursor(offset: int) -> str:
    return base64.urlsafe_b64encode(f"o:{offset}".encode()).decode().rstrip("=")


def _decode_cursor(cursor: Optional[str]) -> int:
    if not cursor:
        return 0
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
        tag, _, num = raw.partition(":")
        if tag != "o" or not num.isdigit():
            raise ValueError
        return int(num)
    except (ValueError, UnicodeDecodeError):
        raise api_error(422, "bad_cursor", "The paging cursor is not valid.", "Start again from the first page.")


def _measured(m: Optional[MetricEstimate]) -> bool:
    return m is not None and not m.suppressed and m.value is not None and m.ci_low is not None and m.ci_high is not None


def _metric_label(m: MetricEstimate) -> str:
    return m.plain_label or m.label


def _ball_metrics(fs: BiomechanicalFactSheet) -> Dict[str, MetricEstimate]:
    if fs.ball is None:
        return {}
    b = fs.ball
    return {m.key: m for m in (b.speed_kmh, b.avg_speed_kmh, b.length_from_stumps_m, b.line_from_middle_m)}


def all_metrics(fs: BiomechanicalFactSheet) -> Dict[str, MetricEstimate]:
    return {**fs.all_metric_estimates(), **_ball_metrics(fs)}


def _date_of(ts: Optional[str]) -> Optional[str]:
    return str(ts)[:10] if ts else None


# ---------------------------------------------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------------------------------------------


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TagsIn(_Strict):
    delivery_type: Optional[DeliveryType] = None
    context: Optional[TagContext] = None


class PatchDeliveryIn(_Strict):
    label: Optional[str] = Field(default=None, min_length=1, max_length=200)
    tags: Optional[TagsIn] = None


class PatchSessionIn(_Strict):
    title: Optional[str] = Field(default=None, min_length=1, max_length=160)
    notes: Optional[str] = Field(default=None, max_length=4000)


class EventEditsIn(_Strict):
    bfc: Optional[int] = Field(default=None, ge=0)
    ffc: Optional[int] = Field(default=None, ge=0)
    uah: Optional[int] = Field(default=None, ge=0)
    br: Optional[int] = Field(default=None, ge=0)
    ft: Optional[int] = Field(default=None, ge=0)


class BallMarkIn(_Strict):
    bounce_frame: int = Field(..., ge=0)
    bounce_px: List[float] = Field(..., min_length=2, max_length=2)
    release_frame: Optional[float] = Field(default=None, ge=0)
    bounce_source: Literal["user", "suggested_confirmed"] = "user"

    @field_validator("bounce_px")
    @classmethod
    def _finite(cls, v: List[float]) -> List[float]:
        if not all(math.isfinite(x) for x in v):
            raise ValueError("bounce_px must be two finite numbers")
        return v


class FocusIn(_Strict):
    """A focus names a metric, a guide checkpoint, or both (the metric then defaults to the checkpoint's first)."""

    metric_key: Optional[str] = Field(default=None, min_length=1, max_length=120)
    checkpoint_id: Optional[str] = Field(default=None, min_length=1, max_length=64)
    source: Optional[Literal["measured", "self", "coach"]] = None
    delivery_id: Optional[str] = Field(default=None, max_length=64)
    frame: Optional[int] = Field(default=None, ge=0)
    retest_due: Optional[date] = None
    # Restoring a cleared focus (Undo): the original start time, so balls filmed since still count as retests.
    set_at: Optional[datetime] = None


class PlanIn(_Strict):
    focus: Optional[FocusIn] = None
    drill_ids: Optional[List[str]] = Field(default=None, max_length=12)
    assigned_by: Literal["coach", "bowler"] = "coach"
    retest_delivery_id: Optional[str] = Field(default=None, max_length=64)


class PlanLogIn(_Strict):
    date: date
    drill_id: str = Field(..., min_length=1, max_length=120)
    reps: int = Field(..., ge=1, le=500)
    good_reps: int = Field(..., ge=0, le=500)


class BowlerPatchIn(_Strict):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    bowling_arm: Optional[Literal["right", "left"]] = None
    age_band: Optional[str] = Field(default=None, min_length=1, max_length=32)
    height_m: Optional[float] = Field(default=None, ge=0.9, le=2.3)
    growth_spurt: Optional[bool] = None
    pitch_length_m: Optional[float] = Field(default=None, ge=14.63, le=20.12)  # 16 to 22 yards
    hide_name_on_share: Optional[bool] = None


class ShareIn(_Strict):
    days: int = Field(default=store.SHARE_DEFAULT_DAYS, ge=1, le=30)
    include_notes: bool = False


class RadarIn(_Strict):
    radar_kmh: Optional[float] = Field(..., ge=20.0, le=200.0)
    device: str = Field(default="", max_length=80)


class SelfCheckIn(_Strict):
    answer: Literal["looks_right", "needs_work", "unsure"]


# ---------------------------------------------------------------------------------------------------------------
# Router
# ---------------------------------------------------------------------------------------------------------------


def build_v6_router(db: Any, sessions_root: Path) -> APIRouter:
    """The v6 router. The 30-day purge of soft-deleted items runs in `create_app`, before sample seeding starts."""
    router = APIRouter()
    card_cache: Dict[Tuple[str, str], Dict[str, Any]] = {}

    # ---- shared lookups --------------------------------------------------------------------------------------
    def _st(request: Request) -> Any:
        return request.app.state

    def _live(request: Request, delivery_id: str) -> Dict[str, Any]:
        """A ball that is neither soft-deleted itself nor inside a soft-deleted session."""
        rec = _st(request).db.get_delivery_with_bowler(delivery_id)
        if not rec or rec.get("deleted_at") or rec.get("session_deleted_at"):
            raise api_error(404, "not_found", "This ball was not found.", "It may have been deleted. Check Recently deleted in Settings.")
        return rec

    def _fs(rec: Dict[str, Any]) -> BiomechanicalFactSheet:
        if not rec.get("fact_sheet_json"):
            raise api_error(409, "not_analysed", "This ball has no finished analysis yet.", "Wait for the analysis job to finish.")
        return BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])

    def _bowler(request: Request, bowler_id: str) -> Dict[str, Any]:
        prof = store.bowler_profile(_st(request).db, bowler_id)
        if prof is None:
            raise api_error(404, "not_found", "This bowler was not found.", None)
        return prof

    def _live_session(request: Request, session_id: str) -> Dict[str, Any]:
        ses = store.get_session_row(_st(request).db, session_id)
        if not ses or ses.get("deleted_at"):
            raise api_error(404, "not_found", "This session was not found.", "It may have been deleted. Check Recently deleted in Settings.")
        return ses

    def _card_core(request: Request, rec: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """BallCard without tags (cached per delivery version)."""
        if not rec.get("fact_sheet_json"):
            return None
        key = (str(rec["id"]), str(rec.get("updated_at", "")))
        hit = card_cache.get(key)
        if hit is not None:
            return hit
        fs, story, card = _st(request).resolve_delivery(rec)
        metrics = fs.all_metric_estimates()
        headline: List[Dict[str, Any]] = []
        order = [k for k in HEADLINE_PRIORITY if k in metrics] + sorted(k for k in metrics if k not in HEADLINE_PRIORITY)
        for k in order:
            m = metrics[k]
            if not _measured(m) or "elbow" in k or k.startswith("icc"):
                continue
            headline.append({"key": k, "label": _metric_label(m), "value": m.value, "ci_low": m.ci_low, "ci_high": m.ci_high, "unit": m.unit})
            if len(headline) == 3:
                break
        speed = None
        if fs.ball is not None and _measured(fs.ball.speed_kmh):
            sp = fs.ball.speed_kmh
            speed = {"value": sp.value, "ci_low": sp.ci_low, "ci_high": sp.ci_high}
        grade = fs.capture_check.grade if fs.capture_check is not None else _STORY_GRADE.get(story.capture.grade, "rough")
        if not fs.usable:
            grade = "unusable"
        refusal = fs.metadata.get("refusal") if isinstance(fs.metadata, dict) else None
        out = {
            "id": card.id,
            "session_id": card.session_id,
            "bowler_id": card.bowler_id,
            "label": card.label,
            "created_at": card.created_at,
            "thumbnail_url": f"/api/deliveries/{card.id}/thumb.jpg?event=br",
            "view": _STORY_VIEW.get(story.capture.view, "unknown"),
            "fps": round(float(fs.audit.fps), 3),
            "grade": grade,
            "usable": bool(fs.usable) and grade != "unusable",
            "is_sample": card.kind in ("sample_real", "sample_demo") or bool(rec.get("is_sample")),
            "headline": headline,
            "top_takeaway_title": card.top_takeaway_title,
            "speed_kmh": speed,
            "refusal": refusal if isinstance(refusal, dict) else None,
            "unusable_reason": fs.unusable_reason if not fs.usable else None,
        }
        if len(card_cache) > 4000:
            card_cache.clear()
        card_cache[key] = out
        return out

    def _card(request: Request, rec: Dict[str, Any], tags: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
        core = _card_core(request, rec)
        if core is None:
            return None
        t = tags if tags is not None else store.get_tags(_st(request).db, rec["id"])
        return {**core, "tags": {"delivery_type": t.get("delivery_type"), "context": t.get("context")}}

    def _view_of(request: Request, rec: Dict[str, Any]) -> Optional[str]:
        c = _card_core(request, rec)
        return c["view"] if c else None

    def _baseline_for(
        request: Request, rec: Dict[str, Any], fs: BiomechanicalFactSheet, n: int
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], str]:
        """(metric rows, baseline recs used, view) for one ball against its own last n same-view usable balls."""
        view = _view_of(request, rec) or "unknown"
        prior = [
            r
            for r in _st(request).db.list_all_deliveries(bowler_id=rec["bowler_id"], newest_first=True)
            if r["id"] != rec["id"] and r.get("fact_sheet_json") and str(r.get("created_at", "")) <= str(rec.get("created_at", ""))
        ]
        used: List[Tuple[Dict[str, Any], BiomechanicalFactSheet]] = []
        for r in prior:
            c = _card_core(request, r)
            if not c or c["view"] != view or not c["usable"]:
                continue
            used.append((r, BiomechanicalFactSheet.model_validate_json(r["fact_sheet_json"])))
            if len(used) >= n:
                break
        this_metrics = all_metrics(fs)
        # The floor cancels only when every baseline ball comes from this ball's session and camera view class.
        same = bool(used) and all(same_setup(rec, fs, r, fs_b) for r, fs_b in used)
        rows: List[Dict[str, Any]] = []
        order = [k for k in HEADLINE_PRIORITY if k in this_metrics] + sorted(k for k in this_metrics if k not in HEADLINE_PRIORITY)
        for k in order:
            m = this_metrics[k]
            if not _measured(m) or "elbow" in k or k.startswith("icc"):
                continue
            vals: List[float] = []
            sig1: Optional[float] = None
            for _, fs_b in used:
                mb = all_metrics(fs_b).get(k)
                if _measured(mb):
                    vals.append(float(mb.value))  # type: ignore[union-attr, arg-type]
                    sig1 = per_ball_sigma(mb)  # type: ignore[arg-type]
            if not vals:
                continue
            mean = statistics.fmean(vals)
            # SE of the mean of the last N balls; with one ball, that ball's own clip sigma.
            se = statistics.stdev(vals) / math.sqrt(len(vals)) if len(vals) >= 2 else float(sig1 or 0.0)
            fl = accuracy_floor(k) or accuracy_floor(k.removeprefix("ball_"))
            floor = float(fl.sigma) if fl is not None else 0.0
            tot = math.hypot(se, floor)
            base_est = MetricEstimate(
                key=k,
                label=m.label,
                unit=m.unit,
                value=mean,
                ci_low=mean - 1.96 * tot,
                ci_high=mean + 1.96 * tot,
                sigma_total=tot,
                sigma_floor=floor,
                sigma_random=se,
                observability=m.observability,
                empirical_reference="Mean of this bowler's own earlier balls from the same view.",
                literature_source="",
                interval_basis=f"Standard error of the mean of the last {len(vals)} same-view balls, plus the accuracy floor.",
            )
            rows.append(
                {
                    "key": k,
                    "label": _metric_label(m),
                    "unit": m.unit,
                    "this": {"value": m.value, "ci_low": m.ci_low, "ci_high": m.ci_high, "bound": m.bound, "bound_value": m.bound_value},
                    "baseline": {"mean": round(mean, 4), "se": round(se, 4), "n": len(vals)},
                    "change": metric_change(m, base_est, same),
                }
            )
        return rows, [r for r, _ in used], view

    # ---- library ----------------------------------------------------------------------------------------------
    @router.get("/api/library")
    def api_library(
        request: Request,
        bowler_id: Optional[str] = None,
        session_id: Optional[str] = None,
        view: Optional[Literal["side_on", "behind", "front_on", "oblique", "fused", "unknown"]] = None,
        grade: Optional[Literal["clear", "fair", "rough", "unusable"]] = None,
        tag: Optional[Literal["stock", "bouncer", "yorker", "slower", "other", "nets", "match"]] = None,
        has_speed: Optional[bool] = None,
        q: Optional[str] = Query(default=None, max_length=120),
        sort: Literal["newest", "oldest", "grade"] = "newest",
        cursor: Optional[str] = None,
        limit: int = Query(default=50, ge=1, le=200),
        include_samples: bool = False,
    ) -> Dict[str, Any]:
        db = _st(request).db
        offset = _decode_cursor(cursor)
        tags_all = store.all_tags(db)
        needle = (q or "").strip().lower()
        items: List[Dict[str, Any]] = []
        sess_titles: Dict[str, Dict[str, Any]] = {}
        for rec in db.list_all_deliveries(bowler_id=bowler_id, newest_first=True):
            if session_id and rec["session_id"] != session_id:
                continue
            t = tags_all.get(rec["id"], {"delivery_type": None, "context": None})
            card = _card(request, rec, t)
            if card is None:
                continue
            if not include_samples and card["is_sample"]:
                continue
            if view and card["view"] != view:
                continue
            if grade and card["grade"] != grade:
                continue
            if tag and tag not in (t.get("delivery_type"), t.get("context")):
                continue
            if has_speed is not None and (card["speed_kmh"] is not None) != has_speed:
                continue
            if needle:
                hay = " ".join(
                    str(x or "") for x in (rec["label"], rec.get("session_title"), rec.get("bowler_name"), t.get("delivery_type"), t.get("context"))
                ).lower()
                if needle not in hay:
                    continue
            items.append(card)
            sess_titles.setdefault(rec["session_id"], {"title": rec.get("session_title"), "bowler_id": rec.get("bowler_id")})
        if sort == "oldest":
            items.reverse()
        elif sort == "grade":
            items.sort(key=lambda c: (GRADES.index(c["grade"]), -datetime.fromisoformat(c["created_at"]).timestamp() if c["created_at"] else 0))
        total = len(items)
        page = items[offset : offset + limit]
        next_cursor = _encode_cursor(offset + limit) if offset + limit < total else None
        sessions: List[Dict[str, Any]] = []
        by_session: Dict[str, List[Dict[str, Any]]] = {}
        for c in items:
            by_session.setdefault(c["session_id"], []).append(c)
        for sid, cards in by_session.items():
            ses = store.get_session_row(db, sid) or {}
            views = [c["view"] for c in cards]
            sessions.append(
                {
                    "id": sid,
                    "title": ses.get("title") or sess_titles[sid]["title"],
                    "date": _date_of(ses.get("created_at")),
                    "bowler_id": sess_titles[sid]["bowler_id"],
                    "balls": len(cards),
                    "view": max(set(views), key=views.count),
                    "fps": round(statistics.median(c["fps"] for c in cards), 3),
                }
            )
        sessions.sort(key=lambda s: s["date"] or "", reverse=(sort != "oldest"))
        return {"items": page, "sessions": sessions, "total": total, "next_cursor": next_cursor}

    # ---- sessions ---------------------------------------------------------------------------------------------
    @router.get("/api/sessions/{session_id}/summary")
    def api_session_summary(request: Request, session_id: str) -> Dict[str, Any]:
        db = _st(request).db
        ses = _live_session(request, session_id)
        rows = db.list_session_deliveries(session_id)
        tags_all = store.all_tags(db)
        balls = [c for c in (_card(request, r, tags_all.get(r["id"], {})) for r in rows) if c is not None]
        analysed = [r for r in rows if r.get("fact_sheet_json")]
        summ = session_summary(analysed, session_id) if analysed else {
            "view": None, "release_cloud": {"points": [], "session_ellipse95": None, "spread_cm": None}, "crease": [], "drift": [],
            "notes": ["No analysed balls in this session yet."], "excluded": [],
        }
        pitch_map: List[Dict[str, Any]] = []
        speeds: List[Dict[str, Any]] = []
        for r in analysed:
            fs = BiomechanicalFactSheet.model_validate_json(r["fact_sheet_json"])
            if fs.ball is None:
                continue
            b = fs.ball
            if b.bounce_world_m is not None and not b.length_from_stumps_m.suppressed:
                pitch_map.append({"delivery_id": r["id"], "x_m": b.bounce_world_m[0], "z_m": b.bounce_world_m[1], "length_zone": b.length_zone})
            if _measured(b.speed_kmh):
                speeds.append({"delivery_id": r["id"], "value": b.speed_kmh.value, "ci_low": b.speed_kmh.ci_low, "ci_high": b.speed_kmh.ci_high})
        view = summ.get("view") or (max(set(c["view"] for c in balls), key=[c["view"] for c in balls].count) if balls else None)
        fps_vals = [c["fps"] for c in balls if c["view"] == view] or [c["fps"] for c in balls]
        return {
            "session": {
                "id": ses["id"],
                "title": ses["title"],
                "notes": ses.get("notes", ""),
                "date": _date_of(ses.get("created_at")),
                "created_at": ses.get("created_at"),
                "bowler_id": ses["bowler_id"],
                "bowler_name": ses.get("bowler_name"),
                "bowling_arm": ses.get("bowling_arm"),
                "balls": len(balls),
            },
            "balls": balls,
            "release_cloud": summ.get("release_cloud"),
            "pitch_map": pitch_map,
            "speeds": speeds,
            "crease": summ.get("crease", []),
            "drift": summ.get("drift", []),
            "view": view,
            "fps": round(statistics.median(fps_vals), 3) if fps_vals else None,
            "notes": summ.get("notes", []),
            "excluded": summ.get("excluded", []),
        }

    @router.patch("/api/sessions/{session_id}")
    def api_patch_session(request: Request, session_id: str, req: PatchSessionIn) -> Dict[str, Any]:
        _live_session(request, session_id)
        title = sanitize_label(req.title, 160) if req.title is not None else None
        if title is not None and not title:
            raise api_error(422, "invalid_input", "The session label cannot be empty.", "Type a short label, for example 'Tue nets'.")
        notes = req.notes.replace("\x00", "") if req.notes is not None else None
        store.update_session(_st(request).db, session_id, title, notes)
        ses = store.get_session_row(_st(request).db, session_id) or {}
        return {"session": {"id": ses["id"], "title": ses["title"], "notes": ses.get("notes", ""), "bowler_id": ses["bowler_id"], "created_at": ses.get("created_at")}}

    @router.delete("/api/sessions/{session_id}")
    def api_delete_session(request: Request, session_id: str, hard: bool = False) -> Dict[str, Any]:
        db = _st(request).db
        ses = store.get_session_row(db, session_id)
        if not ses:
            raise api_error(404, "not_found", "This session was not found.", None)
        if hard:
            store.hard_delete_session(db, session_id, _st(request).sessions_root)
            return {"deleted": True, "session_id": session_id, "soft": False}
        if ses.get("deleted_at"):
            raise api_error(404, "not_found", "This session is already deleted.", "Restore it from Recently deleted.")
        when = store.soft_delete_session(db, session_id)
        return {"deleted": True, "session_id": session_id, "soft": True, "deleted_at": when, "purge_at": store.purge_at(when)}

    @router.post("/api/sessions/{session_id}/restore")
    def api_restore_session(request: Request, session_id: str) -> Dict[str, Any]:
        db = _st(request).db
        if not store.get_session_row(db, session_id):
            raise api_error(404, "not_found", "This session was not found.", "Items are removed for good 30 days after deletion.")
        if not store.restore_session(db, session_id):
            raise api_error(409, "not_deleted", "This session is not deleted.", None)
        return {"restored": True, "session_id": session_id}

    # ---- delivery edit, delete, restore -----------------------------------------------------------------------
    @router.patch("/api/deliveries/{delivery_id}")
    def api_patch_delivery(request: Request, delivery_id: str, req: PatchDeliveryIn) -> Dict[str, Any]:
        db = _st(request).db
        rec = _live(request, delivery_id)
        if req.label is not None:
            label = sanitize_label(req.label, 200)
            if not label:
                raise api_error(422, "invalid_input", "The ball label cannot be empty.", "Type a short label, for example 'Ball 3'.")
            rec = db.rename_delivery(delivery_id, label) or rec
        tags = store.get_tags(db, delivery_id)
        if req.tags is not None:
            tags = store.set_tags(db, delivery_id, {k: getattr(req.tags, k) for k in req.tags.model_fields_set})
        if not rec.get("fact_sheet_json"):
            return {"delivery": None, "card": None, "story": None, "tags": tags}
        _, story, card = _st(request).resolve_delivery(rec)
        return {"delivery": card.model_dump(), "card": card.model_dump(), "story": story.model_dump(), "tags": tags}

    @router.delete("/api/deliveries/{delivery_id}")
    def api_delete_delivery(request: Request, delivery_id: str, hard: bool = False) -> Dict[str, Any]:
        db = _st(request).db
        rec = db.get_delivery(delivery_id)
        if not rec:
            raise api_error(404, "not_found", "This ball was not found.", None)
        if hard:
            store.hard_delete_delivery(db, delivery_id, _st(request).sessions_root)
            return {"deleted": True, "delivery_id": delivery_id, "soft": False}
        if rec.get("deleted_at"):
            raise api_error(404, "not_found", "This ball is already deleted.", "Restore it from Recently deleted.")
        when = store.soft_delete_delivery(db, delivery_id)
        return {"deleted": True, "delivery_id": delivery_id, "soft": True, "deleted_at": when, "purge_at": store.purge_at(when)}

    @router.post("/api/deliveries/{delivery_id}/restore")
    def api_restore_delivery(request: Request, delivery_id: str) -> Dict[str, Any]:
        db = _st(request).db
        if not db.get_delivery(delivery_id):
            raise api_error(404, "not_found", "This ball was not found.", "Items are removed for good 30 days after deletion.")
        if not store.restore_delivery(db, delivery_id):
            raise api_error(409, "not_deleted", "This ball is not deleted.", None)
        return {"restored": True, "delivery_id": delivery_id}

    @router.get("/api/deleted")
    def api_deleted(request: Request) -> Dict[str, Any]:
        return {**store.list_deleted(_st(request).db), "purge_after_days": store.PURGE_AFTER_DAYS}

    # ---- baseline ---------------------------------------------------------------------------------------------
    @router.get("/api/deliveries/{delivery_id}/baseline")
    def api_baseline(request: Request, delivery_id: str, n: int = Query(default=10, ge=1, le=50)) -> Dict[str, Any]:
        rec = _live(request, delivery_id)
        fs = _fs(rec)
        if not (_card_core(request, rec) or {}).get("usable"):
            return {"n_used": 0, "view": _view_of(request, rec), "metrics": [], "note": "This clip could not be analysed, so it has no baseline comparison."}
        rows, used, view = _baseline_for(request, rec, fs, n)
        note = None if used else "No earlier usable balls from the same view yet. Film more balls from this camera position."
        return {"n_used": len(used), "view": view, "metrics": rows, "note": note}

    # ---- events -----------------------------------------------------------------------------------------------
    @router.post("/api/deliveries/{delivery_id}/events")
    def api_edit_events(request: Request, delivery_id: str, req: EventEditsIn) -> Dict[str, Any]:
        st = _st(request)
        rec = _live(request, delivery_id)
        fs = _fs(rec)
        given = [k for k in EVENT_KEYS if k in req.model_fields_set]
        if not given:
            raise api_error(422, "invalid_input", "No event was given.", "Send at least one of bfc, ffc, uah, br, ft (a frame number, or null to reset).")
        n = int(fs.audit.num_frames)
        ev = fs.events
        current = {
            "bfc": ev.bfc.frame_float,
            "ffc": ev.ffc.frame_float,
            "uah": ev.uah.frame_float if ev.uah else None,
            "br": ev.br.frame_float,
            "ft": ev.ft_peak.frame_float if ev.ft_peak else None,
        }
        effective = dict(current)
        for k in given:
            v = getattr(req, k)
            if v is not None:
                if v >= n:
                    raise api_error(422, "frame_out_of_range", f"The {EVENT_LABELS[k]} frame ({v}) is outside this clip (0 to {n - 1}).", "Pick a frame inside the clip.")
                effective[k] = float(v)
        order = [k for k in EVENT_KEYS if effective[k] is not None and (k in given and getattr(req, k) is not None)]
        if order:
            seq = [(k, effective[k]) for k in EVENT_KEYS if effective[k] is not None]
            for (k1, f1), (k2, f2) in zip(seq, seq[1:]):
                strict = (k1, k2) in (("bfc", "ffc"), ("uah", "br"), ("ffc", "br"))
                if f2 < f1 or (strict and f2 <= f1):
                    raise api_error(
                        422,
                        "event_order",
                        f"The {EVENT_LABELS[k2]} ({f2:g}) must come after the {EVENT_LABELS[k1]} ({f1:g}).",
                        "Events go in this order: back-foot landing, front-foot landing, arm horizontal, release, follow-through.",
                    )
        overrides = dict(rec.get("overrides") or {})
        ev_ov = dict(overrides.get("event_overrides") or {})
        for k in given:
            v = getattr(req, k)
            if v is None:
                ev_ov.pop(EVENT_OVERRIDE_KEYS[k], None)
            else:
                ev_ov[EVENT_OVERRIDE_KEYS[k]] = int(v)
        if ev_ov:
            overrides["event_overrides"] = ev_ov
        else:
            overrides.pop("event_overrides", None)
        res = st.recompute_and_save(delivery_id, overrides)
        new_ev = res["fact_sheet"]["events"]
        after = {
            "bfc": new_ev["bfc"]["frame_float"],
            "ffc": new_ev["ffc"]["frame_float"],
            "uah": (new_ev.get("uah") or {}).get("frame_float"),
            "br": new_ev["br"]["frame_float"],
            "ft": (new_ev.get("ft_peak") or {}).get("frame_float"),
        }
        editor = sanitize_label(request.headers.get("x-spa-editor", "") or "you", 60) or "you"
        for k in given:
            store.log_event_edit(st.db, delivery_id, editor, k, current[k], after[k], getattr(req, k) is None)
        return st.delivery_detail(delivery_id)

    # ---- ball ---------------------------------------------------------------------------------------------------
    def _has_real_ball_video(rec: Dict[str, Any]) -> bool:
        ddir = Path(rec["data_dir"])
        meta_p = ddir / "meta.json"
        meta = json.loads(meta_p.read_text(encoding="utf-8")) if meta_p.exists() else {}
        vid = Path(rec.get("video_path") or "")
        if not vid.exists():
            return False
        return not rec.get("is_sample") or bool(meta.get("has_real_video") or meta.get("has_rendered_ball"))

    @router.get("/api/deliveries/{delivery_id}/ball/suggest")
    def api_ball_suggest(request: Request, delivery_id: str) -> Dict[str, Any]:
        rec = _live(request, delivery_id)
        fs = _fs(rec)
        if not _has_real_ball_video(rec):
            return {"candidates": [], "suggested_bounce": None, "note": "This ball has no real video of the ball to search, so nothing can be suggested."}
        if not fs.events.is_complete_delivery:
            return {"candidates": [], "suggested_bounce": None, "note": "No release was found, so the search has no starting point. Check the release in Check events."}
        track, _ = load_pose_track(rec["data_dir"])
        if track is None:
            return {"candidates": [], "suggested_bounce": None, "note": "No body tracking is stored for this ball."}
        wri = 21 if fs.bowling_arm.value == "right" else 20
        rf = float(fs.events.br.frame_float)
        i = int(min(max(round(rf), 0), track.n - 1))
        release_px = (float(track.joints2d_px[i, wri, 0]), float(track.joints2d_px[i, wri, 1]))
        src = fs.audit.source_frame_indices or list(range(int(fs.audit.num_frames)))
        return suggest_ball_track(rec["video_path"], src, rf, release_px, fps=float(fs.audit.fps), cal=fs.calibration)

    def _save_fact_sheet(st: Any, rec: Dict[str, Any], fs: BiomechanicalFactSheet) -> None:
        store.update_fact_sheet(st.db, rec["id"], fs.model_dump_json())
        fs_disk = Path(rec["data_dir"]) / "fact_sheet.json"
        if fs_disk.parent.exists():
            fs_disk.write_text(fs.model_dump_json(indent=2), encoding="utf-8")

    @router.post("/api/deliveries/{delivery_id}/ball")
    def api_ball_mark(request: Request, delivery_id: str, req: BallMarkIn) -> Dict[str, Any]:
        st = _st(request)
        rec = _live(request, delivery_id)
        fs = _fs(rec)
        if not _has_real_ball_video(rec):
            raise api_error(409, "no_ball_video", "This sample has no real ball in its video, so a bounce cannot be marked.", "Mark the bounce on one of your own behind-the-bowler clips.")
        n = int(fs.audit.num_frames)
        if req.bounce_frame >= n or (req.release_frame is not None and req.release_frame > n - 1):
            raise api_error(422, "frame_out_of_range", f"The frame is outside this clip (0 to {n - 1}).", "Pick a frame inside the clip.")
        x, y = req.bounce_px
        if not (0.0 <= x <= fs.audit.width and 0.0 <= y <= fs.audit.height):
            raise api_error(422, "point_out_of_frame", f"The tap ({x:.0f}, {y:.0f}) is outside the video frame ({fs.audit.width} by {fs.audit.height}).", "Tap the ball inside the picture. Coordinates are source-video pixels.")
        marks = {"bounce_frame": req.bounce_frame, "bounce_px": [float(x), float(y)], "release_frame": req.release_frame, "bounce_source": req.bounce_source}
        save_ball_marks(rec["data_dir"], marks)
        ball = analyse_ball_for_delivery(rec["data_dir"], fs, marks, load_camera_poses(rec["data_dir"]))
        _save_fact_sheet(st, rec, fs.model_copy(update={"ball": ball}))
        return ball.model_dump()

    @router.delete("/api/deliveries/{delivery_id}/ball")
    def api_ball_clear(request: Request, delivery_id: str) -> Dict[str, Any]:
        st = _st(request)
        rec = _live(request, delivery_id)
        fs = _fs(rec)
        had = load_ball_marks(rec["data_dir"]) is not None or fs.ball is not None
        clear_ball_marks(rec["data_dir"])
        if fs.ball is not None:
            _save_fact_sheet(st, rec, fs.model_copy(update={"ball": None}))
        return {"cleared": had, "delivery_id": delivery_id}

    # ---- radar field log --------------------------------------------------------------------------------------
    @router.put("/api/deliveries/{delivery_id}/radar")
    def api_put_radar(request: Request, delivery_id: str, req: RadarIn) -> Dict[str, Any]:
        _live(request, delivery_id)
        radar = store.set_radar(_st(request).db, delivery_id, req.radar_kmh, sanitize_label(req.device, 80))
        return {"delivery_id": delivery_id, "radar": radar}

    @router.get("/api/field-log")
    def api_field_log(request: Request, bowler_id: Optional[str] = None) -> Dict[str, Any]:
        """Our ball speed against the user's radar, per ball. The radar never feeds back into our estimate."""
        db = _st(request).db
        if bowler_id:
            _bowler(request, bowler_id)
        radar = store.all_radar(db)
        rows: List[Dict[str, Any]] = []
        for rec in db.list_all_deliveries(bowler_id=bowler_id, newest_first=True):
            r = radar.get(rec["id"])
            if r is None or not rec.get("fact_sheet_json"):
                continue
            fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
            if fs.ball is None or not _measured(fs.ball.speed_kmh):
                continue
            sp = fs.ball.speed_kmh
            rows.append(
                {
                    "delivery_id": rec["id"],
                    "label": rec["label"],
                    "created_at": rec.get("created_at"),
                    "ours": {"value": sp.value, "ci_low": sp.ci_low, "ci_high": sp.ci_high},
                    "radar_kmh": r["radar_kmh"],
                    "device": r["device"],
                    "within_interval": bool(sp.ci_low <= r["radar_kmh"] <= sp.ci_high),  # type: ignore[operator]
                }
            )
        diffs = [float(x["ours"]["value"]) - float(x["radar_kmh"]) for x in rows]
        n = len(diffs)
        return {
            "n": n,
            "bias_kmh": round(statistics.fmean(diffs), 2) if n else None,
            "mae_kmh": round(statistics.fmean(abs(d) for d in diffs), 2) if n else None,
            "sd_kmh": round(statistics.stdev(diffs), 2) if n >= 2 else None,
            "min_kmh": round(min(diffs), 2) if n else None,
            "max_kmh": round(max(diffs), 2) if n else None,
            "rows": rows,
        }

    # ---- thumbnail --------------------------------------------------------------------------------------------
    @router.get("/api/deliveries/{delivery_id}/thumb.jpg")
    def api_thumb(
        request: Request,
        delivery_id: str,
        event: Literal["bfc", "ffc", "uah", "br", "ft"] = "br",
        w: int = Query(default=480, ge=96, le=1280),
    ) -> Response:
        # Soft-deleted balls keep their thumbnail: Recently deleted shows it (P2-11). Only a missing row is a 404.
        rec = _st(request).db.get_delivery_with_bowler(delivery_id)
        if not rec:
            raise api_error(404, "not_found", "This ball was not found.", None)
        fs = _fs(rec)
        video = Path(rec.get("proxy_path") or rec.get("video_path") or "")
        if not video.exists():
            raise api_error(404, "not_found", "The playback video for this ball is missing.", None)
        ev = fs.events
        ts = {"bfc": ev.bfc, "ffc": ev.ffc, "uah": ev.uah, "br": ev.br, "ft": ev.ft_peak}[event]
        frame = int(ts.frame_idx) if (ts is not None and ev.is_complete_delivery) else max(0, int(fs.audit.num_frames) // 2)
        track, _ = load_pose_track(rec["data_dir"])
        j2d = inf = None
        if track is not None and 0 <= frame < track.n:
            j2d = track.joints2d_px[frame]
            inf = track.joint_in_frame[frame] if track.joint_in_frame is not None else None
        try:
            data, key = bowler_thumbnail_jpeg(
                video,
                frame,
                joints2d_px=j2d,
                joint_in_frame=inf,
                src_size=(int(fs.audit.width), int(fs.audit.height)),
                cache_dir=Path(rec["data_dir"]) / "thumbs",
                width=w,
            )
        except (RuntimeError, OSError) as exc:
            raise api_error(422, "frame_unreadable", "Could not read that frame of the video.", str(exc)[:200])
        etag = f'"{key}"'
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-cache"})
        return Response(content=data, media_type="image/jpeg", headers={"ETag": etag, "Cache-Control": "no-cache"})

    # ---- dictionary and drills ----------------------------------------------------------------------------------
    @router.get("/api/metrics/dictionary")
    def api_metric_dictionary() -> List[Dict[str, Any]]:
        return metric_dictionary()

    @router.get("/api/drills")
    def api_drills() -> List[Dict[str, Any]]:
        return list_drills()

    # ---- bowler profile -------------------------------------------------------------------------------------------
    @router.get("/api/bowlers/{bowler_id}")
    def api_get_bowler(request: Request, bowler_id: str) -> Dict[str, Any]:
        prof = _bowler(request, bowler_id)
        stats = next((b for b in _st(request).db.list_bowlers_with_stats() if b["id"] == bowler_id), {})
        return {"bowler": {**prof, "delivery_count": int(stats.get("delivery_count") or 0), "last_delivery_at": stats.get("last_delivery_at")}}

    @router.patch("/api/bowlers/{bowler_id}")
    def api_patch_bowler(request: Request, bowler_id: str, req: BowlerPatchIn) -> Dict[str, Any]:
        _bowler(request, bowler_id)
        changes: Dict[str, Any] = {k: getattr(req, k) for k in req.model_fields_set}
        for k in ("bowling_arm", "growth_spurt", "pitch_length_m", "hide_name_on_share", "name", "age_band"):
            if k in changes and changes[k] is None:
                raise api_error(422, "invalid_input", f"{k} cannot be empty.", None)
        if "name" in changes:
            changes["name"] = sanitize_label(changes["name"], 120)
            if not changes["name"]:
                raise api_error(422, "invalid_input", "The bowler's name cannot be empty.", None)
        if "age_band" in changes:
            changes["age_band"] = sanitize_label(changes["age_band"], 32).lower()
        prof = store.update_bowler_profile(_st(request).db, bowler_id, changes)
        return {"bowler": prof}

    @router.delete("/api/bowlers/{bowler_id}")
    def api_delete_bowler(request: Request, bowler_id: str, confirm: Optional[str] = None) -> Dict[str, Any]:
        prof = _bowler(request, bowler_id)
        if confirm is None or confirm.strip() != prof["name"].strip():
            raise api_error(
                422,
                "confirm_required",
                "Deleting a bowler removes every session, ball, note and log for good.",
                f"Repeat the request with ?confirm= set to the bowler's exact name ({prof['name']}).",
            )
        store.hard_delete_bowler(_st(request).db, bowler_id, _st(request).sessions_root)
        return {"deleted": True, "bowler_id": bowler_id}

    # ---- plan -------------------------------------------------------------------------------------------------
    def _plan(request: Request, bowler_id: str) -> Dict[str, Any]:
        db = _st(request).db
        focus = _shown_focus(db, bowler_id)
        retest = None
        if focus and focus.get("retest_delivery_id"):
            change = metric_change(None, None, False)
            r_rec = db.get_delivery_with_bowler(focus["retest_delivery_id"])
            f_rec = db.get_delivery_with_bowler(focus["delivery_id"]) if focus.get("delivery_id") else None
            if r_rec and f_rec and r_rec.get("fact_sheet_json") and f_rec.get("fact_sheet_json"):
                fs_r = BiomechanicalFactSheet.model_validate_json(r_rec["fact_sheet_json"])
                fs_f = BiomechanicalFactSheet.model_validate_json(f_rec["fact_sheet_json"])
                change = metric_change(
                    all_metrics(fs_r).get(focus["metric_key"]),
                    all_metrics(fs_f).get(focus["metric_key"]),
                    same_setup(r_rec, fs_r, f_rec, fs_f),
                )
            retest = {"delivery_id": focus["retest_delivery_id"], "change": change}
        return {"focus": _focus_out(focus), "drills": store.list_plan_drills(db, bowler_id), "logs": store.list_plan_logs(db, bowler_id), "retest": retest}

    def _bowler_delivery(request: Request, bowler_id: str, delivery_id: str) -> Dict[str, Any]:
        rec = _live(request, delivery_id)
        if rec.get("bowler_id") != bowler_id:
            raise api_error(422, "wrong_bowler", "That ball belongs to a different bowler.", "Pick one of this bowler's balls.")
        return rec

    @router.get("/api/bowlers/{bowler_id}/plan")
    def api_get_plan(request: Request, bowler_id: str) -> Dict[str, Any]:
        _bowler(request, bowler_id)
        return _plan(request, bowler_id)

    @router.post("/api/bowlers/{bowler_id}/plan")
    def api_post_plan(request: Request, bowler_id: str, req: PlanIn) -> Dict[str, Any]:
        db = _st(request).db
        _bowler(request, bowler_id)
        fields = req.model_fields_set
        if "focus" in fields:
            if req.focus is None:
                store.clear_focus(db, bowler_id)
            else:
                f = req.focus
                cp = guide.get_checkpoint(f.checkpoint_id) if f.checkpoint_id is not None else None
                if f.checkpoint_id is not None and cp is None:
                    raise api_error(422, "unknown_checkpoint", f"'{f.checkpoint_id}' is not a checkpoint in the action guide.", "Pick a checkpoint from GET /api/learn/guide.")
                metric_key = f.metric_key or (cp["metric_keys"][0] if cp else None)
                if metric_key is None:
                    raise api_error(422, "invalid_input", "A focus needs a metric or a checkpoint.", "Send metric_key, checkpoint_id or both.")
                if _refused_focus_key(metric_key):
                    raise api_error(
                        422,
                        "refused_metric",
                        "The ICC elbow verdict is never given from video, so it cannot be a focus.",
                        "Pick a measured body or ball metric instead.",
                    )
                known = {e["key"] for e in metric_dictionary()}
                if metric_key not in known:
                    raise api_error(422, "unknown_metric", f"'{metric_key}' is not a metric this app measures.", "Pick a metric from the dictionary (GET /api/metrics/dictionary).")
                if cp is not None and metric_key not in cp["metric_keys"]:
                    raise api_error(422, "checkpoint_mismatch", f"'{metric_key}' is not one of the measurements of '{cp['id']}'.", "Leave metric_key out to use the checkpoint's main measurement.")
                source = f.source or ("measured" if f.delivery_id else "coach")
                set_at: Optional[str] = None
                if f.set_at is not None:
                    when = f.set_at if f.set_at.tzinfo else f.set_at.replace(tzinfo=timezone.utc)
                    if when > datetime.now(timezone.utc):
                        raise api_error(422, "future_date", "The focus start time is in the future.", "Send the time the focus was first chosen, or leave set_at out.")
                    set_at = when.astimezone(timezone.utc).isoformat(timespec="seconds")
                sent = f.model_fields_set
                current = store.get_focus(db, bowler_id)
                if current and current["metric_key"] == metric_key and not ({"delivery_id", "frame"} & sent):
                    # Same focus with only the retest date or origin sent: keep the focus ball, frame, set time and recorded retest.
                    if "retest_due" in sent:
                        store.set_focus_retest_due(db, bowler_id, f.retest_due.isoformat() if f.retest_due else None)
                    if {"source", "checkpoint_id"} & sent:
                        store.set_focus_origin(
                            db, bowler_id, f.source or current["source"], f.checkpoint_id if "checkpoint_id" in sent else current["checkpoint_id"]
                        )
                else:
                    frame = f.frame
                    if f.delivery_id:
                        rec = _bowler_delivery(request, bowler_id, f.delivery_id)
                        m = all_metrics(_fs(rec)).get(metric_key)
                        if source == "measured" and not _measured(m):
                            raise api_error(422, "metric_not_measured", "That metric was not measured on this ball, so it cannot be the focus.", "Pick a ball where the metric has a value and range.")
                        if frame is None and m is not None:
                            frame = m.moment_frame
                    store.set_focus(
                        db, bowler_id, metric_key, f.delivery_id, frame, f.retest_due.isoformat() if f.retest_due else None, source, f.checkpoint_id,
                        set_at=set_at,
                    )
        if "drill_ids" in fields and req.drill_ids is not None:
            for d in req.drill_ids:
                if get_drill(d) is None:
                    raise api_error(422, "unknown_drill", f"'{d}' is not a drill in the library.", "Pick a drill from GET /api/drills.")
            store.replace_plan_drills(db, bowler_id, list(dict.fromkeys(req.drill_ids)), req.assigned_by)
        if "retest_delivery_id" in fields:
            focus = store.get_focus(db, bowler_id)
            if req.retest_delivery_id is None:
                if focus:
                    store.set_retest(db, bowler_id, None)
            else:
                if not focus or not focus.get("delivery_id"):
                    raise api_error(409, "no_focus", "Set a focus on a ball before recording a retest.", None)
                r_rec = _bowler_delivery(request, bowler_id, req.retest_delivery_id)
                f_rec = _live(request, focus["delivery_id"])
                if r_rec["id"] == f_rec["id"]:
                    raise api_error(422, "same_ball", "The retest must be a different ball from the focus ball.", "Film a new ball for the retest.")
                if _view_of(request, r_rec) != _view_of(request, f_rec):
                    raise api_error(422, "different_view", "The retest ball was filmed from a different view than the focus ball.", "Retest from the same camera position so the numbers compare.")
                store.set_retest(db, bowler_id, r_rec["id"])
        return _plan(request, bowler_id)

    @router.post("/api/bowlers/{bowler_id}/plan/log")
    def api_plan_log(request: Request, bowler_id: str, req: PlanLogIn) -> Dict[str, Any]:
        _bowler(request, bowler_id)
        if req.good_reps > req.reps:
            raise api_error(422, "invalid_input", "Good reps cannot be more than total reps.", None)
        if get_drill(req.drill_id) is None:
            raise api_error(422, "unknown_drill", f"'{req.drill_id}' is not a drill in the library.", "Pick a drill from GET /api/drills.")
        if req.date > date.today() + timedelta(days=1):
            raise api_error(422, "future_date", "That date is in the future.", "Log reps on or before today.")
        entry = store.add_plan_log(_st(request).db, bowler_id, req.date.isoformat(), req.drill_id, req.reps, req.good_reps)
        return {"log": entry, **_plan(request, bowler_id)}

    # ---- squad ------------------------------------------------------------------------------------------------
    @router.get("/api/squad")
    def api_squad(request: Request, ref_date: Optional[date] = None) -> List[Dict[str, Any]]:
        """`ref_date` is the device's local date (as on the workload routes), so a pain report logged "today" in a
        time zone ahead of UTC raises the flag (P1-7)."""
        db = _st(request).db
        if ref_date is not None:
            try:
                ref_date = check_local_date(ref_date)
            except ValueError as exc:
                raise api_error(422, "invalid_ref_date", str(exc), "Send the device's local date as YYYY-MM-DD.") from exc
        out: List[Dict[str, Any]] = []
        sessions = db.list_sessions()
        for b in db.list_bowlers_with_stats():
            prof = store.bowler_profile(db, b["id"])
            if prof is None:
                continue
            mine = [s for s in sessions if s["bowler_id"] == b["id"] and int(s.get("delivery_count") or 0) > 0]
            last = max(mine, key=lambda s: s["created_at"]) if mine else None
            logs = db.list_workload_logs(b["id"])
            today = resolve_today(ref_date, logs)
            pain = False
            for lg in logs:
                try:
                    d = date.fromisoformat(str(lg.get("log_date", ""))[:10])
                except ValueError:
                    continue
                if 0 <= (today - d).days < 14 and lg.get("pain_when_bowling"):
                    pain = True
            trends: List[Dict[str, Any]] = []
            recs = [r for r in db.list_all_deliveries(bowler_id=b["id"], newest_first=True) if r.get("fact_sheet_json")]
            latest = next((r for r in recs if (_card_core(request, r) or {}).get("usable")), None)
            if latest is not None:
                rows, _, _ = _baseline_for(request, latest, BiomechanicalFactSheet.model_validate_json(latest["fact_sheet_json"]), 10)
                trends = [{"metric_key": r["key"], "verdict": r["change"]["verdict"]} for r in rows[:SQUAD_TREND_KEYS]]
            focus = _shown_focus(db, b["id"])
            out.append(
                {
                    "bowler": prof,
                    "last_session": {"id": last["id"], "date": _date_of(last["created_at"]), "created_at": last["created_at"], "balls": int(last["delivery_count"])} if last else None,
                    "week": week_status(prof, logs, ref_date=today),
                    "focus": _focus_out(focus),
                    "trends": trends,
                    "pain_flag": pain,
                }
            )
        return out

    # ---- share links ----------------------------------------------------------------------------------------------
    @router.post("/api/deliveries/{delivery_id}/share")
    def api_create_share(request: Request, delivery_id: str, req: Optional[ShareIn] = None) -> Dict[str, Any]:
        rec = _live(request, delivery_id)
        _fs(rec)
        body = req or ShareIn()
        return {"share": store.create_share(_st(request).db, delivery_id, body.days, body.include_notes)}

    @router.get("/api/share/{token}")
    def api_read_share(request: Request, token: str) -> Dict[str, Any]:
        st = _st(request)
        sh = store.get_share(st.db, token)
        if sh is None:
            raise api_error(404, "not_found", "This share link does not exist.", "Ask the sender for a new link.")
        if sh["state"] != "active":
            words = "was revoked by the sender" if sh["state"] == "revoked" else "has expired"
            raise api_error(410, f"share_{sh['state']}", f"This share link {words}.", "Ask the sender for a new link.")
        rec = st.db.get_delivery_with_bowler(sh["delivery_id"])
        if not rec or rec.get("deleted_at"):
            raise api_error(410, "share_unavailable", "The shared ball is no longer available.", "Ask the sender for a new link.")
        detail = st.delivery_detail(sh["delivery_id"])
        prof = store.bowler_profile(st.db, rec["bowler_id"]) or {}
        hide = bool(prof.get("hide_name_on_share", True))
        card = dict(detail.get("card") or {})
        if hide:
            card["bowler_name"] = ""
        d = detail["delivery"]
        out: Dict[str, Any] = {
            "share": {"token": token, "expires_at": sh["expires_at"], "include_notes": sh["include_notes"]},
            "bowler": {"name": None if hide else prof.get("name"), "bowling_arm": prof.get("bowling_arm"), "age_band": prof.get("age_band")},
            "delivery": {
                "id": d["id"],
                "label": d["label"],
                "created_at": d.get("created_at"),
                "is_sample": d.get("is_sample", False),
                "video_proxy_url": d["video_proxy_url"],
            },
            "card": card,
            "story": detail.get("story"),
            "fact_sheet": detail.get("fact_sheet"),
            "telemetry": detail.get("telemetry"),
            "tags": store.get_tags(st.db, d["id"]),
            "notes": detail.get("notes", []) if sh["include_notes"] else [],
            "annotations": detail.get("annotations", []) if sh["include_notes"] else [],
        }
        return out

    @router.delete("/api/share/{token}")
    def api_revoke_share(request: Request, token: str) -> Dict[str, Any]:
        db = _st(request).db
        if store.get_share(db, token) is None:
            raise api_error(404, "not_found", "This share link does not exist.", None)
        return {"revoked": store.revoke_share(db, token), "token": token}

    # ---- exports ----------------------------------------------------------------------------------------------
    metric_header = [
        "session_id", "session_title", "delivery_id", "label", "ball_order", "created_at", "bowler_id", "bowling_arm",
        "view", "fps", "grade", "usable", "metric_key", "metric_label", "phase", "unit", "value", "ci_low", "ci_high",
        "observability", "suppressed", "suppression_reason", "interval_type", "interval_basis", "verdict_status",
        "pipeline_mode", "pose_backend", "calibration_method", "pitch_length_m", "schema_version", "engine_version",
    ]

    def _metric_rows(request: Request, rec: Dict[str, Any], order: int) -> List[Dict[str, Any]]:
        fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
        card = _card_core(request, rec) or {}
        base = {
            "session_id": rec["session_id"],
            "session_title": rec.get("session_title"),
            "delivery_id": rec["id"],
            "label": rec["label"],
            "ball_order": order,
            "created_at": rec.get("created_at"),
            "bowler_id": rec.get("bowler_id"),
            "bowling_arm": fs.bowling_arm.value,
            "view": card.get("view"),
            "fps": round(float(fs.audit.fps), 3),
            "grade": card.get("grade"),
            "usable": bool(fs.usable),
            "pipeline_mode": rec.get("pipeline_mode"),
            "pose_backend": fs.pose_backend,
            "calibration_method": fs.calibration.method,
            "pitch_length_m": fs.calibration.pitch_length_m,
            "schema_version": fs.schema_version,
            "engine_version": ENGINE_VERSION,
        }
        rows = []
        for k, m in sorted(all_metrics(fs).items()):
            rows.append(
                {
                    **base,
                    "metric_key": k,
                    "metric_label": _metric_label(m),
                    "phase": m.phase,
                    "unit": m.unit,
                    "value": m.value if not m.suppressed else None,
                    "ci_low": m.ci_low if not m.suppressed else None,
                    "ci_high": m.ci_high if not m.suppressed else None,
                    "observability": m.observability.value,
                    "suppressed": bool(m.suppressed),
                    "suppression_reason": m.suppression_reason,
                    "interval_type": m.interval_type,
                    "interval_basis": m.interval_basis,
                    "verdict_status": m.verdict.status if m.verdict else None,
                }
            )
        return rows

    @router.get("/api/sessions/{session_id}/export")
    def api_session_export(request: Request, session_id: str, format: Literal["csv", "json"] = "csv") -> Response:
        ses = _live_session(request, session_id)
        recs = [r for r in _st(request).db.list_session_deliveries(session_id) if r.get("fact_sheet_json")]
        bowler_rows = {r["id"]: r for r in _st(request).db.list_all_deliveries(bowler_id=ses["bowler_id"])}
        rows: List[Dict[str, Any]] = []
        for i, r in enumerate(recs, start=1):
            rows.extend(_metric_rows(request, bowler_rows.get(r["id"], {**r, "session_title": ses["title"], "bowler_id": ses["bowler_id"]}), i))
        stem = f"spa_session_{session_id}"
        if format == "json":
            body = {
                "session": {"id": ses["id"], "title": ses["title"], "date": _date_of(ses.get("created_at")), "bowler_id": ses["bowler_id"]},
                "provenance": {
                    "exported_at": store.utc_now(),
                    "api_version": API_VERSION,
                    "engine_version": ENGINE_VERSION,
                    "schema_version": SCHEMA_VERSION,
                    "intervals": "95% intervals; see interval_type and interval_basis per row. Suppressed rows carry a reason instead of a value.",
                },
                "rows": rows,
            }
            return Response(
                content=json.dumps(body, indent=2).encode("utf-8"),
                media_type="application/json",
                headers={"Content-Disposition": f'attachment; filename="{stem}.json"'},
            )
        return Response(
            content=_csv_bytes(metric_header, rows),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{stem}.csv"'},
        )

    @router.get("/api/export/bowler/{bowler_id}")
    def api_export_bowler(request: Request, bowler_id: str, include_video: bool = False) -> FileResponse:
        st = _st(request)
        db = st.db
        prof = _bowler(request, bowler_id)
        recs = list(reversed(db.list_all_deliveries(bowler_id=bowler_id, newest_first=True)))
        tmp_dir = Path(st.data_root) / "exports"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        fd = tempfile.NamedTemporaryFile(prefix="export_", suffix=".zip", dir=tmp_dir, delete=False)
        fd.close()
        zpath = Path(fd.name)
        by_metric: Dict[str, List[Dict[str, Any]]] = {}
        try:
            with zipfile.ZipFile(zpath, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr(
                    "README.txt",
                    "Seam data export\n\n"
                    f"Bowler: {prof['name']} ({prof['bowling_arm']}-arm, {prof['age_band']})\nExported: {store.utc_now()}\n"
                    f"Engine {ENGINE_VERSION}, fact sheet schema {SCHEMA_VERSION}, API {API_VERSION}.\n\n"
                    "metrics/<key>.csv: one row per ball with the value, its 95% interval, how the interval was formed and, "
                    "when a value is withheld, the reason.\nballs/<id>/: the full fact sheet, notes, drawings, event edits, "
                    "ball marks, your self-checks (Your eye: your own observations, never measurements) and the date you "
                    "reviewed each ball.\nNo elbow legality verdict, injury diagnosis or composite score is made or stored.\n",
                )
                zf.writestr("bowler.json", json.dumps(prof, indent=2))
                zf.writestr("sessions.json", json.dumps([s for s in db.list_sessions() if s["bowler_id"] == bowler_id], indent=2))
                zf.writestr("plan.json", json.dumps(_plan(request, bowler_id), indent=2))
                logs = db.list_workload_logs(bowler_id)
                wl_header = ["id", "log_date", "deliveries_count", "session_type", "rpe", "max_spell_balls", "soreness_lumbar", "fatigue_level", "pain_when_bowling", "notes", "created_at"]
                zf.writestr("workload_logs.csv", _csv_bytes(wl_header, logs))
                for i, rec in enumerate(recs, start=1):
                    did = rec["id"]
                    folder = f"balls/{did}"
                    extras = delivery_extras(db, did)
                    zf.writestr(
                        f"{folder}/ball.json",
                        json.dumps({
                            "id": did, "label": rec["label"], "session_id": rec["session_id"], "created_at": rec.get("created_at"),
                            **{k: extras[k] for k in ("tags", "radar", "event_edits")},
                            "self_checks": store.get_self_checks(db, did), "reviewed_at": store.get_reviewed_at(db, did),
                        }, indent=2),
                    )
                    if rec.get("fact_sheet_json"):
                        zf.writestr(f"{folder}/fact_sheet.json", rec["fact_sheet_json"])
                        for row in _metric_rows(request, rec, i):
                            by_metric.setdefault(row["metric_key"], []).append(row)
                    zf.writestr(f"{folder}/notes.json", json.dumps(db.list_notes(did), indent=2))
                    zf.writestr(f"{folder}/annotations.json", json.dumps(db.get_annotations(did), indent=2))
                    marks = load_ball_marks(rec["data_dir"])
                    if marks:
                        zf.writestr(f"{folder}/ball_marks.json", json.dumps(marks, indent=2))
                    for nid, m in store.media_note_ids(db, did).items():
                        mp = Path(rec["data_dir"]) / m["rel_path"]
                        if mp.exists():
                            zf.write(mp, f"{folder}/media/{mp.name}")
                    if include_video:
                        for key, name in (("video_path", "source"), ("proxy_path", "playback")):
                            vp = Path(rec.get(key) or "")
                            if vp.is_file():
                                zf.write(vp, f"{folder}/{name}{vp.suffix or '.mp4'}")
                for key, rows in sorted(by_metric.items()):
                    safe = "".join(ch if (ch.isalnum() or ch in "_-") else "_" for ch in key)
                    zf.writestr(f"metrics/{safe}.csv", _csv_bytes(metric_header, rows))
        except Exception:
            zpath.unlink(missing_ok=True)
            raise
        safe_name = "".join(ch if ch.isalnum() else "_" for ch in prof["name"])[:40] or "bowler"
        return FileResponse(
            zpath,
            media_type="application/zip",
            filename=f"spa_export_{safe_name}_{date.today().isoformat()}.zip",
            background=BackgroundTask(lambda: zpath.unlink(missing_ok=True)),
        )

    # ---- voice-over media -------------------------------------------------------------------------------------
    class VoiceoverForm(BaseModel):
        model_config = ConfigDict(extra="forbid")
        frame_idx: Optional[int] = Field(default=None, ge=0)
        duration_s: Optional[float] = Field(default=None, ge=0.0, le=3600.0)
        body: Optional[str] = Field(default=None, max_length=2000)

    @router.post("/api/deliveries/{delivery_id}/voiceover")
    async def api_voiceover(request: Request, delivery_id: str) -> Dict[str, Any]:
        """Multipart `{media, frame_idx?, duration_s?, body?}`. The recording streams to a staging file and stops at
        200 MB, so an oversize body is never spooled whole to the system temp folder (P2-1)."""
        st = _st(request)
        rec = _live(request, delivery_id)
        received = await receive_multipart_upload(
            request,
            staging_dir=st.staging_root,
            max_bytes=VOICEOVER_LIMIT_BYTES,
            reserve_mb=st.min_free_mb,
            file_field="media",
            allowed_suffixes=_MEDIA_SUFFIXES,
            too_large_hint="Record a shorter lesson, or split it in two.",
        )
        assert received.path is not None
        staged = received.path
        try:
            form: VoiceoverForm = parse_form(VoiceoverForm, received.fields)
            ctype = received.content_type
            if ctype not in _MEDIA_TYPES:
                raise api_error(415, "unsupported_media", f"Voice-over files must be WebM or MP4 (got {ctype or 'unknown'}).", "Record in the app, which saves WebM (or MP4 on Safari).")
            with staged.open("rb") as fh:
                head = fh.read(16)
            is_webm = head[:4] == b"\x1aE\xdf\xa3"
            is_mp4 = head[4:8] == b"ftyp"
            if not (is_webm or is_mp4) or (_MEDIA_TYPES[ctype] == ".webm") != is_webm:
                raise api_error(415, "unsupported_media", "The file content is not a WebM or MP4 recording.", "Record the voice-over again in the app.")
            media_dir = Path(rec["data_dir"]) / "media"
            media_dir.mkdir(parents=True, exist_ok=True)
            dest = media_dir / f"vo_{uuid.uuid4().hex[:10]}{_MEDIA_TYPES[ctype]}"
            staged.replace(dest)
        except BaseException:
            staged.unlink(missing_ok=True)
            raise
        size = received.size_bytes
        text = sanitize_label(form.body, 2000) if form.body else "Voice-over lesson"
        ts = None
        if form.frame_idx is not None and rec.get("fact_sheet_json"):
            fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
            ts = round(form.frame_idx / max(float(fs.audit.fps), 1.0), 4)
        note = st.db.add_note(delivery_id, text or "Voice-over lesson", frame_idx=form.frame_idx, timestamp_s=ts, tag="voiceover")
        store.add_note_media(st.db, note["id"], delivery_id, str(dest.relative_to(Path(rec["data_dir"]))), ctype, size, form.duration_s)
        return {"note": {**note, "media_url": f"/api/notes/{note['id']}/media", "mime": ctype, "size_bytes": size, "duration_s": form.duration_s}}

    @router.get("/api/notes/{note_id}/media")
    def api_note_media(request: Request, note_id: str) -> FileResponse:
        db = _st(request).db
        m = store.get_note_media(db, note_id)
        if m is None:
            raise api_error(404, "not_found", "This recording was not found.", None)
        rec = db.get_delivery(m["delivery_id"])
        if not rec or rec.get("deleted_at"):
            raise api_error(404, "not_found", "This recording was not found.", None)
        p = Path(rec["data_dir"]) / m["rel_path"]
        if not p.is_file():
            raise api_error(404, "not_found", "The recording file is missing.", None)
        return FileResponse(p, media_type=m["mime"], headers={"Cache-Control": "private, max-age=3600"})

    # ---- v7: action guide, ball review, self-checks and next step (spec 6) ------------------------------------
    ball_cp_cache: Dict[Tuple[str, str], Dict[str, Dict[str, Any]]] = {}

    def _analysed_balls(request: Request, bowler_id: Optional[str]) -> List[Tuple[Dict[str, Any], Dict[str, Any]]]:
        """(rec, card) for every analysed live ball, newest first (all bowlers when `bowler_id` is None)."""
        out: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
        for rec in _st(request).db.list_all_deliveries(bowler_id=bowler_id, newest_first=True):
            card = _card_core(request, rec)
            if card is not None:
                out.append((rec, card))
        return out

    def _own_balls(request: Request, bowler_id: str) -> List[Tuple[Dict[str, Any], Dict[str, Any]]]:
        """The bowler's own analysed balls, newest first. Samples never count as the bowler's own."""
        return [(r, c) for r, c in _analysed_balls(request, bowler_id) if not c["is_sample"]]

    def _ball_checkpoints(rec: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
        """Every guide checkpoint on one ball, cached per ball version (self-checks are not part of it)."""
        key = (str(rec["id"]), str(rec.get("updated_at", "")))
        hit = ball_cp_cache.get(key)
        if hit is not None:
            return hit
        fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
        out: Dict[str, Dict[str, Any]] = {}
        for cp in guide.CHECKPOINTS:
            res = guide.checkpoint_on_ball(cp, fs)
            m = res["metric"]
            out[cp["id"]] = {
                "state": res["state"],
                "status": res["status"],
                "metric": m.model_dump(mode="json") if (m is not None and res["state"] == "measured") else None,
                "sentence": res["sentence"],
                "unlock": res["unlock"],
                "frame_idx": guide.event_frame(fs, cp["event"]),
            }
        if len(ball_cp_cache) > 4000:
            ball_cp_cache.clear()
        ball_cp_cache[key] = out
        return out

    def _frame_url_fn(rec: Dict[str, Any], fs: BiomechanicalFactSheet) -> Any:
        has_video = Path(rec.get("proxy_path") or rec.get("video_path") or "").is_file()
        n = int(fs.audit.num_frames)

        def url(f: int) -> Optional[str]:
            return f"/api/deliveries/{rec['id']}/frame/{int(f)}.jpg" if has_video and 0 <= f < n else None

        return url

    def _box_fn(rec: Dict[str, Any], fs: BiomechanicalFactSheet) -> Any:
        """The bowler's padded box at a frame as [x0, y0, x1, y1] fractions of the frame, or None."""
        track, _ = load_pose_track(rec["data_dir"])
        w, h = int(fs.audit.width), int(fs.audit.height)

        def box(f: int) -> Optional[List[float]]:
            if track is None or w <= 0 or h <= 0 or not 0 <= f < track.n:
                return None
            inf = track.joint_in_frame[f] if track.joint_in_frame is not None else None
            b = bowler_crop_box(track.joints2d_px[f], inf, w, h)
            if b is None:
                return None
            return [round(b[0] / w, 4), round(b[1] / h, 4), round(b[2] / w, 4), round(b[3] / h, 4)]

        return box

    def _checkpoint_for_metric(key: str) -> Optional[Dict[str, Any]]:
        return next((c for c in guide.CHECKPOINTS if key in c["metric_keys"]), None)

    def _focus_checkpoint(focus: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        cp = guide.get_checkpoint(focus["checkpoint_id"]) if focus.get("checkpoint_id") else None
        return cp or _checkpoint_for_metric(focus["metric_key"])

    def _focus_name(focus: Dict[str, Any], cp: Optional[Dict[str, Any]]) -> str:
        if cp is not None:
            return cp["title"]
        e = next((x for x in metric_dictionary() if x["key"] == focus["metric_key"]), None)
        return e["plain_label"] if e else focus["metric_key"]

    def _focus_drill(bowler_id: str, focus: Dict[str, Any], cp: Optional[Dict[str, Any]], db: Any) -> Optional[Dict[str, Any]]:
        """This week's drill, as the Plan shows it: the focus's drill ladder (the checkpoint's drills, else the
        technique drills for the metric, lowest level first, ties in list order), then the first assigned rung,
        else the bottom rung."""
        if cp is not None:
            ladder = [d for d in (get_drill(i) for i in cp["drill_ids"]) if d is not None]
        else:
            ladder = [d for d in list_drills() if not d["general"] and focus["metric_key"] in d["focus_metric_keys"]]
        ladder.sort(key=lambda d: d["level"])  # stable: ties keep list order
        assigned = {d["drill_id"] for d in store.list_plan_drills(db, bowler_id)}
        return next((d for d in ladder if d["id"] in assigned), ladder[0] if ladder else None)

    def _practise_body(name: str, dr: Optional[Dict[str, Any]]) -> str:
        """Digit-free: a drill title with a number in it ("Bowling at 70% effort") is not quoted, so no ungrounded
        number reaches the user."""
        focus_txt = f'Your focus is "{name}".' if not _has_digit(name) else "You have a focus."
        if dr is None:
            return f"{focus_txt} Practise it, then film a retest from the same spot."
        drill_txt = f'This week\'s drill is "{dr["title"]}".' if not _has_digit(dr["title"]) else "This week's drill is in your plan."
        return f"{focus_txt} {drill_txt} Film a retest from the same spot when it feels natural."

    def _focus_rec(request: Request, focus: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        if not focus.get("delivery_id"):
            return None
        r = _st(request).db.get_delivery_with_bowler(focus["delivery_id"])
        if not r or r.get("deleted_at") or r.get("session_deleted_at") or not r.get("fact_sheet_json"):
            return None
        return r

    def _filmed_after(rec: Dict[str, Any], focus: Dict[str, Any]) -> bool:
        created, set_at = store.parse_ts(rec.get("created_at")), store.parse_ts(focus.get("set_at"))
        return created is not None and set_at is not None and created > set_at

    def _newer_comparable(
        request: Request, focus: Dict[str, Any], balls: List[Tuple[Dict[str, Any], Dict[str, Any]]]
    ) -> Optional[Dict[str, Any]]:
        """Newest usable ball filmed after the focus was set, from the focus ball's view (any view without one)."""
        f_rec = _focus_rec(request, focus)
        view = _view_of(request, f_rec) if f_rec else None
        for rec, card in balls:
            if not card["usable"] or (f_rec is not None and rec["id"] == f_rec["id"]) or not _filmed_after(rec, focus):
                continue
            if view is None or card["view"] == view:
                return rec
        return None

    def _review_next(request: Request, rec: Dict[str, Any], card: Dict[str, Any], steps: List[Dict[str, Any]]) -> Dict[str, Any]:
        db = _st(request).db
        if card.get("is_sample"):
            # A sample belongs to the demo bowler: its plan and shared self-checks never shape the user's next step.
            return {
                "kind": "set_focus", "title": "Pick one thing to work on",
                "body": "This is a sample ball. Choose one part of the action to practise from Learn the action.",
                "checkpoint_id": None, "drill_id": None,
            }
        focus = _shown_focus(db, rec["bowler_id"])
        if focus:
            cp = _focus_checkpoint(focus)
            cid = cp["id"] if cp else None
            name = _focus_name(focus, cp)
            f_rec = _focus_rec(request, focus)
            if f_rec is not None and f_rec["id"] != rec["id"] and _filmed_after(rec, focus) and _view_of(request, f_rec) == _view_of(request, rec):
                return {
                    "kind": "retest", "title": "Compare with your focus ball",
                    "body": "This ball was filmed from the same view after you chose your focus. Compare the two to see what changed.",
                    "checkpoint_id": cid, "drill_id": None,
                }
            dr = _focus_drill(rec["bowler_id"], focus, cp, db)
            return {"kind": "practise", "title": "Practise your focus", "body": _practise_body(name, dr), "checkpoint_id": cid, "drill_id": dr["id"] if dr else None}
        cand = guide.candidate_focus(steps)
        if cand is not None:
            cid, why = cand
            cp = guide.get_checkpoint(cid) or {}
            body = (
                "You marked this as needs work. Set it as your focus to get a drill for this week."
                if why == "self_needs_work"
                else "This is the clearest thing to work on from this ball. Set it as your focus to get a drill for this week."
            )
            return {"kind": "set_focus", "title": cp.get("title", ""), "body": body, "checkpoint_id": cid, "drill_id": _bottom_rung(cp)}
        return {
            "kind": "set_focus", "title": "Pick one thing to work on",
            "body": guide.nothing_flagged_body(steps, "this ball"),
            "checkpoint_id": None, "drill_id": None,
        }

    def _review(request: Request, rec: Dict[str, Any]) -> Dict[str, Any]:
        st = _st(request)
        fs, story, _ = st.resolve_delivery(rec)
        card = _card_core(request, rec) or {}
        cap = story.capture
        capture_line = guide.capture_line(fs)
        base = {"delivery_id": rec["id"], "reviewed_at": store.get_reviewed_at(st.db, rec["id"])}
        if not card.get("usable"):
            refusal = card.get("refusal") or {
                "code": "unusable",
                "message": fs.unusable_reason or cap.summary,
                "hint": cap.next_clip_tip or "Film the whole action, from three steps before the crease to two steps after release.",
            }
            counts = {s: 0 for s in guide.STATUS_ORDER}
            return {
                **base, "usable": False, "refusal": refusal,
                "summary": {"headline": story.headline, "capture_line": capture_line, "counts": counts,
                            "counts_line": guide.counts_line(counts), "lead": guide.review_lead(counts, usable=False)},
                "steps": [],
                "next": (
                    {"kind": "set_fps", "title": SET_FPS_TITLE, "body": SET_FPS_BODY, "checkpoint_id": None, "drill_id": None}
                    if _needs_frame_rate(refusal)
                    else {"kind": "refilm", "title": "Film this ball again", "body": _refilm_body(refusal), "checkpoint_id": None, "drill_id": None}
                ),
            }
        steps = guide.review_steps(
            fs, fs.bowling_arm.value == "right", _frame_url_fn(rec, fs), _box_fn(rec, fs), store.get_self_checks(st.db, rec["id"])
        )
        counts = guide.summary_counts(steps)
        return {
            **base, "usable": True, "refusal": None,
            "summary": {"headline": story.headline, "capture_line": capture_line, "counts": counts,
                        "counts_line": guide.counts_line(counts), "lead": guide.review_lead(counts)},
            "steps": steps,
            "next": _review_next(request, rec, card, steps),
        }

    def _guide_latest(request: Request, bowler_id: str) -> Dict[str, Dict[str, Any]]:
        """Per checkpoint, which ball its status comes from: the newest usable ball that measured it, else the newest
        usable ball (with how to unlock it). Balls are the bowler's own, or the samples when the bowler has none.
        `delivery_label` and `created_at` are always filled for `measured` and `not_visible`, so the page can name
        the ball. Your eye answers come only from the bowler's own balls."""
        db = _st(request).db
        own = [(r, c) for r, c in _own_balls(request, bowler_id) if c["usable"]]
        pool = own or [(r, c) for r, c in _analysed_balls(request, None) if c["is_sample"] and c["usable"]]
        # Your eye travels only from the bowler's own balls: answers on shared sample balls stay on those balls.
        checks = store.self_checks_for(db, [r["id"] for r, _ in own])
        chosen: Dict[str, Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]] = {}
        remaining = set(guide.checkpoint_ids())
        for rec, card in pool:
            if not remaining:
                break
            cps = _ball_checkpoints(rec)
            for cid in [c for c in remaining if cps[c]["state"] == "measured"]:
                chosen[cid] = (rec, card, cps[cid])
                remaining.discard(cid)
        helpers: Dict[str, Tuple[Any, Any]] = {}
        latest: Dict[str, Dict[str, Any]] = {}
        for cp in guide.CHECKPOINTS:
            cid = cp["id"]
            sc = next(({**checks[r["id"]][cid], "delivery_id": r["id"]} for r, _ in pool if cid in checks.get(r["id"], {})), None)
            if cid in chosen:
                rec, card, res = chosen[cid]
            elif pool:
                rec, card = pool[0]
                res = _ball_checkpoints(rec)[cid]
            else:
                latest[cid] = {
                    "state": "no_balls", "delivery_id": None, "delivery_label": None, "created_at": None, "is_sample": False,
                    "frame_idx": None, "frame_url": None, "focus_box": None, "metric": None, "status": None,
                    "sentence": None, "unlock": guide.no_balls_unlock(cp), "self_check": None,
                }
                continue
            if rec["id"] not in helpers:
                fs = BiomechanicalFactSheet.model_validate_json(rec["fact_sheet_json"])
                helpers[rec["id"]] = (_frame_url_fn(rec, fs), _box_fn(rec, fs))
            url_fn, box_fn = helpers[rec["id"]]
            f = res["frame_idx"]
            latest[cid] = {
                "state": res["state"], "delivery_id": rec["id"], "delivery_label": rec["label"], "created_at": rec.get("created_at"),
                "is_sample": bool(card["is_sample"]), "frame_idx": f,
                "frame_url": url_fn(f) if f is not None else None, "focus_box": box_fn(f) if f is not None else None,
                "metric": res["metric"], "status": res["status"], "sentence": res["sentence"], "unlock": res["unlock"],
                "self_check": sc,
            }
        return latest

    @router.get("/api/learn/guide")
    def api_learn_guide(
        request: Request, bowler_id: Optional[str] = None, arm: Optional[Literal["right", "left"]] = None
    ) -> Dict[str, Any]:
        prof = _bowler(request, bowler_id) if bowler_id else None
        use_arm = arm or (prof["bowling_arm"] if prof else "right")
        out = guide.guide_content(use_arm)
        out["latest"] = _guide_latest(request, bowler_id) if bowler_id else {}
        return out

    @router.get("/api/deliveries/{delivery_id}/review")
    def api_review(request: Request, delivery_id: str) -> Dict[str, Any]:
        rec = _live(request, delivery_id)
        _fs(rec)
        return _review(request, rec)

    @router.post("/api/deliveries/{delivery_id}/review/done")
    def api_review_done(request: Request, delivery_id: str) -> Dict[str, Any]:
        rec = _live(request, delivery_id)
        _fs(rec)
        return {"delivery_id": delivery_id, "reviewed_at": store.mark_reviewed(_st(request).db, delivery_id)}

    def _checkpoint_or_404(checkpoint_id: str) -> Dict[str, Any]:
        cp = guide.get_checkpoint(checkpoint_id)
        if cp is None:
            raise api_error(404, "unknown_checkpoint", f"'{checkpoint_id}' is not a checkpoint in the action guide.", "Pick a checkpoint from GET /api/learn/guide.")
        return cp

    @router.put("/api/deliveries/{delivery_id}/checks/{checkpoint_id}")
    def api_put_check(request: Request, delivery_id: str, checkpoint_id: str, req: SelfCheckIn) -> Dict[str, Any]:
        """Your eye: the user's own observation. Stored apart from measurements and never used for a verdict."""
        _live(request, delivery_id)
        _checkpoint_or_404(checkpoint_id)
        sc = store.set_self_check(_st(request).db, delivery_id, checkpoint_id, req.answer)
        return {"delivery_id": delivery_id, "checkpoint_id": checkpoint_id, "self_check": sc}

    @router.delete("/api/deliveries/{delivery_id}/checks/{checkpoint_id}")
    def api_delete_check(request: Request, delivery_id: str, checkpoint_id: str) -> Dict[str, Any]:
        _live(request, delivery_id)
        _checkpoint_or_404(checkpoint_id)
        return {"delivery_id": delivery_id, "checkpoint_id": checkpoint_id, "cleared": store.clear_self_check(_st(request).db, delivery_id, checkpoint_id)}

    _STAGES = (("film", "Film"), ("review", "Review"), ("practise", "Practise"), ("retest", "Retest"))

    def _sample_ball(request: Request) -> Optional[Dict[str, Any]]:
        samples = [(r, c) for r, c in _analysed_balls(request, None) if c["is_sample"] and c["usable"]]
        return next((r for r, c in samples if c["view"] == "side_on"), samples[0][0] if samples else None)

    @router.get("/api/bowlers/{bowler_id}/next-step")
    def api_next_step(request: Request, bowler_id: str) -> Dict[str, Any]:
        """The one next step (spec 6.4). Rules in order, first match wins, on the bowler's own balls only:
        pain reported, no balls, latest ball unusable (film it again), latest usable ball not reviewed, no focus,
        focus with no newer comparable ball, newer ball. Rules from "not reviewed" on use usable balls only."""
        db = _st(request).db
        _bowler(request, bowler_id)
        own = _own_balls(request, bowler_id)
        usable = [(r, c) for r, c in own if c["usable"]]
        focus = _shown_focus(db, bowler_id)
        latest = usable[0][0] if usable else None
        checkpoint_id: Optional[str] = None
        drill_id: Optional[str] = None
        secondary: Optional[Dict[str, Any]] = None
        if not own:
            stage, kind = "film", "film_first"
            title, body = "Film your first ball", "Film one ball side-on on your phone. The studio finds the key moments and shows you what it can measure."
            cta: Dict[str, Any] = {"label": "Analyse a ball", "route": "capture", "params": {}}
            sample = _sample_ball(request)
            if sample is not None:
                secondary = {"label": "Watch a sample review", "route": "ball", "params": {"id": sample["id"]}}
        elif not own[0][1]["usable"]:
            bad_rec, bad = own[0]
            refusal = bad.get("refusal") or {"message": bad.get("unusable_reason") or "", "hint": None}
            if _needs_frame_rate(refusal):
                stage, kind = "film", "set_fps"
                title, body = SET_FPS_TITLE, SET_FPS_BODY
                cta = {"label": SET_FPS_TITLE, "route": "ball", "params": {"id": bad_rec["id"]}}
                secondary = {"label": "Film another ball", "route": "capture", "params": {}}
            else:
                stage, kind = "film", "refilm"
                title, body = "Film this ball again", _refilm_body(refusal)
                cta = {"label": "Analyse a ball", "route": "capture", "params": {}}
                secondary = {"label": "See what went wrong", "route": "ball", "params": {"id": bad_rec["id"]}}
        elif latest is not None and store.get_reviewed_at(db, latest["id"]) is None:
            stage, kind = "review", "review_latest"
            title, body = "Review your latest ball", "Step through your latest ball one moment at a time and see what the camera measured."
            cta = {"label": "Open the review", "route": "ball", "params": {"id": latest["id"]}}
            secondary = {"label": "Film another ball", "route": "capture", "params": {}}
        elif focus is None:
            assert latest is not None
            stage, kind = "practise", "pick_focus"
            cps = _ball_checkpoints(latest)
            checks = store.get_self_checks(db, latest["id"])
            latest_steps = [{"status": cps[c["id"]]["status"], "checkpoint": {"id": c["id"]}, "self_check": checks.get(c["id"])} for c in guide.CHECKPOINTS]
            cand = guide.candidate_focus(latest_steps)
            title = "Pick one thing to work on"
            if cand is not None:
                checkpoint_id, why = cand
                cp = guide.get_checkpoint(checkpoint_id) or {}
                drill_id = _bottom_rung(cp)
                body = (
                    f'You marked "{cp.get("title")}" as needs work on your latest ball. Set it as your focus to get a drill for this week.'
                    if why == "self_needs_work"
                    else f'Your latest ball points to "{cp.get("title")}". Set it as your focus to get a drill for this week.'
                )
            else:
                body = guide.nothing_flagged_body(latest_steps, "your latest ball")
            cta = {"label": "Pick your focus", "route": "improve", "params": {}}
            secondary = {"label": "Learn the action", "route": "learn", "params": {}}
        else:
            cp = _focus_checkpoint(focus)
            checkpoint_id = cp["id"] if cp else None
            name = _focus_name(focus, cp)
            newer = _newer_comparable(request, focus, usable)
            if newer is None:
                stage, kind = "practise", "practise"
                dr = _focus_drill(bowler_id, focus, cp, db)
                drill_id = dr["id"] if dr else None
                title, body = "Practise your focus", _practise_body(name, dr)
                cta = {"label": "Open the plan", "route": "improve", "params": {}}
                secondary = {"label": "Film a retest", "route": "capture", "params": {}}
            else:
                stage, kind = "retest", "see_change"
                title = "See what changed"
                f_rec = _focus_rec(request, focus)
                if f_rec is not None:
                    body = "You filmed a new ball from the same view since you chose your focus. Compare the two to see what changed."
                    cta = {"label": "Compare the balls", "route": "compare", "params": {"a": f_rec["id"], "b": newer["id"]}}
                else:
                    body = "You filmed a new ball since you chose your focus. Open its review to see where you are."
                    cta = {"label": "Open the review", "route": "ball", "params": {"id": newer["id"]}}
                secondary = {"label": "Open the plan", "route": "improve", "params": {}}
        logs = db.list_workload_logs(bowler_id)
        if logs and logs[0].get("pain_when_bowling"):
            # Rule 1 wins over everything: no drill and no filming prompt while pain is reported.
            kind, title, body = "rest", "Rest and get checked", PAIN_REFERRAL_TEXT
            cta = {"label": "Open bowling load", "route": "workload", "params": {}}
            secondary, checkpoint_id, drill_id = None, None, None
        idx = [s for s, _ in _STAGES].index(stage)
        return {
            "stage": stage,
            "stages": [{"id": s, "label": lbl, "done": i < idx} for i, (s, lbl) in enumerate(_STAGES)],
            "kind": kind, "title": title, "body": body, "cta": cta, "secondary": secondary,
            "checkpoint_id": checkpoint_id, "drill_id": drill_id,
        }

    return router
