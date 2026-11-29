"""Real-clip regression harness (EXP-014).

Runs the pipeline on the real fast-bowling clips listed in `validation/real_clips_gt.json` (the RealVideoAudit set)
that are present on this machine, and reports per clip:

- tracking (independent of event detection and time base):
  wrong person yes/no, coverage of the GT delivery window, tracking refusal and reason, bowler height, left/right
  swaps fixed, and whether the anchor hard constraint picks the right person;
- events (full CLI pipeline, `default` and `fpsfix` runs):
  BFC/FFC/BR errors in ms of real time, refusal reason, and the share of reported metrics that rest on a refused or
  borderline event.

Video clips are never stored in the repo; point `--clips-dir` at a folder with `<clip id>.mp4` files.

Examples (server):
    python validation/real_clip_regression.py --clips-dir $AUDIT_ROOT/clips/trim --model $NLF_MODEL_PATH \
        --cache-dir $AUDIT_ROOT/v6cache/dets --work-dir $AUDIT_ROOT/v6runs --runs default,fpsfix
    python validation/real_clip_regression.py --clips-dir ... --model ... --cache-dir ... --skip-pipeline
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import pickle
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "src"))

from bowling_biomech.constants import JOINT_IDX  # noqa: E402
from bowling_biomech.stage2_nlf_3d import (  # noqa: E402
    BowlerAnchorNotFoundError,
    _bbox_from_2d,
    _iou,
    build_tracked_bowler,
)

GT_PATH = REPO / "validation" / "real_clips_gt.json"
DEFAULT_OUT = REPO / "docs" / "results" / "v6" / "real_clip_regression.json"
EVENTS = ("bfc", "ffc", "br")


# ---------------------------------------------------------------------------------------------------------------
# Ground truth helpers
# ---------------------------------------------------------------------------------------------------------------


def load_gt(path: Path = GT_PATH) -> Dict[str, Dict]:
    data = json.loads(path.read_text())
    return {c["id"]: c for c in data["clips"]}


def find_clip(clip_id: str, clips_dirs: List[Path]) -> Optional[Path]:
    for d in clips_dirs:
        for ext in (".mp4", ".mov", ".mkv"):
            p = d / f"{clip_id}{ext}"
            if p.exists():
                return p
    return None


def _proc_index(src_idx: np.ndarray, frame_src: float) -> int:
    """Processed-frame index whose source frame is nearest to `frame_src`."""
    return int(np.argmin(np.abs(np.asarray(src_idx, dtype=np.float64) - float(frame_src))))


def person_check(
    joints2d: np.ndarray, valid: np.ndarray, src_idx: np.ndarray, hints: List[Dict]
) -> Dict[str, object]:
    """Is the tracked person the true bowler? Compare the track's 2D box with the GT bowler box at each hint frame.

    A hint matches when the tracked box overlaps the GT box (IoU >= 0.3) or the tracked pelvis lies inside the GT
    box, using the nearest observed frame within +-2 frames. The track is the right person only when every hint
    matches (GT BFC, FFC and BR for deliveries), so a fragment that misses part of the delivery counts as wrong, as
    in the RealVideoAudit "wrong person or fragment" count. Hint frames the track never observed are misses.
    """
    if not hints:
        return {"correct": None, "matched": 0, "n_hints": 0, "details": []}
    details = []
    matched = 0
    for h in hints:
        p = _proc_index(src_idx, h["frame_src"])
        near = [q for q in range(max(0, p - 2), min(len(valid), p + 3)) if valid[q]]
        ok = False
        iou = 0.0
        if near:
            q = min(near, key=lambda k: abs(k - p))
            box = _bbox_from_2d(joints2d[q])
            gt_box = np.asarray(h["box_xyxy"], dtype=np.float64)
            iou = _iou(box, gt_box)
            pel = joints2d[q, JOINT_IDX["pelv"]]
            inside = gt_box[0] <= pel[0] <= gt_box[2] and gt_box[1] <= pel[1] <= gt_box[3]
            ok = iou >= 0.3 or bool(inside)
        matched += int(ok)
        details.append({"frame_src": h["frame_src"], "observed": bool(near), "iou": round(iou, 3), "match": ok})
    return {
        "correct": matched == len(hints),
        "matched": matched,
        "n_hints": len(hints),
        "details": details,
    }


def gt_delivery_window_src(gt_events: Optional[Dict]) -> Optional[Tuple[float, float]]:
    """GT BFC to an approximate follow-through end (BR + half the BFC-to-BR duration), in source frames."""
    if not gt_events or any(gt_events.get(k) is None for k in EVENTS):
        return None
    bfc, br = float(gt_events["bfc"]["frame"]), float(gt_events["br"]["frame"])
    return bfc, br + 0.5 * max(br - bfc, 2.0)


def window_coverage(valid: np.ndarray, long_gap: np.ndarray, src_idx: np.ndarray, win: Tuple[float, float]) -> Dict:
    i0, i1 = _proc_index(src_idx, win[0]), _proc_index(src_idx, win[1])
    seg_valid = np.asarray(valid[i0 : i1 + 1], dtype=bool)
    seg_long = np.asarray(long_gap[i0 : i1 + 1], dtype=bool)
    return {
        "observed": round(float(np.mean(seg_valid)), 3) if len(seg_valid) else None,
        "not_long_gap": round(float(1.0 - np.mean(seg_long)), 3) if len(seg_long) else None,
        "window_proc": [i0, i1],
    }


# ---------------------------------------------------------------------------------------------------------------
# Tracking-only evaluation (NLF detections cached per clip; tracking is re-run from the cache)
# ---------------------------------------------------------------------------------------------------------------


def load_or_detect(video: Path, model: Optional[str], cache_dir: Optional[Path], device: str) -> Dict:
    cache = cache_dir / f"{video.stem}.dets.pkl.gz" if cache_dir is not None else None
    if cache is not None and cache.exists():
        with gzip.open(cache, "rb") as fh:
            return pickle.load(fh)
    if model is None:
        raise RuntimeError(f"No cached detections for {video.stem} and no --model given.")
    from bowling_biomech.stage2_nlf_3d import detect_people_nlf

    t0 = time.perf_counter()
    d = detect_people_nlf(video, model, device=device)
    payload = {
        "per_frame_dets": d.per_frame_dets,
        "img_w": d.img_w,
        "img_h": d.img_h,
        "frame_times_s": d.frame_times_s,
        "model_sha256": d.model_sha256,
        "detect_s": round(time.perf_counter() - t0, 1),
    }
    if cache is not None:
        cache.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache.with_suffix(".tmp")
        with gzip.open(tmp, "wb") as fh:
            pickle.dump(payload, fh, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, cache)
    return payload


def evaluate_tracking(clip: Dict, dets: Dict) -> Dict[str, object]:
    """Track + select on all frames of the trimmed clip (processed index == source frame index)."""
    t0 = time.perf_counter()
    tracked = build_tracked_bowler(
        dets["per_frame_dets"], dets["img_w"], dets["img_h"], frame_times_s=dets["frame_times_s"]
    )
    n = len(tracked.valid_mask)
    src = np.arange(n)
    hints = (clip.get("person_hint") or {}).get("frames", [])
    person = person_check(tracked.joints2d_px, tracked.valid_mask, src, hints)
    win = gt_delivery_window_src(clip.get("gt_events"))
    cov = window_coverage(tracked.valid_mask, tracked.long_gap_mask, src, win) if win else None
    gate = tracked.tracking_gate
    row: Dict[str, object] = {
        "n_frames": n,
        "n_tracks": gate.get("n_tracks"),
        "correct_person": person["correct"],
        "wrong_person": None if person["correct"] is None else not person["correct"],
        "person_check": person,
        "gt_window_coverage": cov,
        "valid_ratio": round(float(np.mean(tracked.valid_mask)), 3),
        "tracking_status": gate.get("status"),
        "tracking_refusal_code": gate.get("code"),
        "tracking_refusal_message": gate.get("message") or None,
        "gate_coverage": gate.get("coverage"),
        "gate_window": gate.get("window"),
        "gate_window_source": gate.get("window_source"),
        "median_height_px": gate.get("median_height_px"),
        "lr_swaps_fixed": gate.get("lr_swaps_fixed"),
        "lr_swap_ranges": gate.get("lr_swap_ranges"),
        "lr_swaps_in_gt_window": (
            sum(max(0, min(b, cov["window_proc"][1]) - max(a, cov["window_proc"][0]) + 1)
                for a, b in gate.get("lr_swap_ranges") or [])
            if cov else None
        ),
        "arm_detected": tracked.detected_bowling_arm.value,
        "arm_correct": (
            None if not clip.get("true_bowling_arm") else tracked.detected_bowling_arm.value == clip["true_bowling_arm"]
        ),
        "candidates": gate.get("candidates"),
        "track_s": round(time.perf_counter() - t0, 2),
    }
    # Anchor hard constraint: tap the GT bowler (pelvis at the BR hint frame) and check the right person is kept.
    if hints:
        h = hints[-1]
        bx = np.asarray(h["box_xyxy"], dtype=np.float64)
        ax = float(0.5 * (bx[0] + bx[2])) / dets["img_w"]
        ay = float(0.5 * (bx[1] + bx[3])) / dets["img_h"]
        try:
            anc = build_tracked_bowler(
                dets["per_frame_dets"],
                dets["img_w"],
                dets["img_h"],
                frame_times_s=dets["frame_times_s"],
                anchor_xy_norm=(ax, ay),
                anchor_frame_idx=int(round(h["frame_src"])),
            )
            anc_person = person_check(anc.joints2d_px, anc.valid_mask, src, hints)
            row["anchor"] = {
                "tap_xy_norm": [round(ax, 4), round(ay, 4)],
                "tap_frame": int(round(h["frame_src"])),
                "correct_person": anc_person["correct"],
                "tracking_status": anc.tracking_gate.get("status"),
                "tracking_refusal_code": anc.tracking_gate.get("code"),
            }
        except BowlerAnchorNotFoundError as exc:
            row["anchor"] = {"correct_person": False, "error": str(exc)}
    return row


# ---------------------------------------------------------------------------------------------------------------
# Full pipeline evaluation (CLI), as a user would run it
# ---------------------------------------------------------------------------------------------------------------


def run_pipeline_cli(video: Path, clip_id: str, out_dir: Path, python: str, capture_fps: Optional[float]) -> Dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [python, "-c", "from bowling_biomech.cli import app; app()", "analyze", str(video), "-b", clip_id,
           "-o", str(out_dir)]
    if capture_fps:
        cmd += ["--capture-fps", str(capture_fps)]
    t0 = time.perf_counter()
    with open(out_dir / "run.log", "w") as log:
        rc = subprocess.call(cmd, stdout=log, stderr=subprocess.STDOUT, env=os.environ.copy())
    meta = {"rc": rc, "runtime_s": round(time.perf_counter() - t0, 1), "capture_fps": capture_fps, "cmd": cmd[3:]}
    (out_dir / "run_meta.json").write_text(json.dumps(meta))
    return meta


def _flatten_gate(raw: Dict) -> Dict:
    """The pipeline saves either one gate dict or {"overall": gate, "delivery_window": gate}; return the deciding
    gate (a refusing one first)."""
    if "status" in raw:
        return raw
    parts = [raw.get("delivery_window"), raw.get("overall")]
    parts = [p for p in parts if isinstance(p, dict)]
    refused = [p for p in parts if p.get("status") == "refused"]
    if refused:
        return refused[0]
    return parts[-1] if parts else {}


def _metric_events(key: str) -> Tuple[str, ...]:
    k = key.lower()
    hits = tuple(e for e in EVENTS if f"_{e}" in k or k.startswith(f"{e}_"))
    return hits or EVENTS


def evaluate_pipeline_output(clip: Dict, out_dir: Path) -> Dict[str, object]:
    fs_path = out_dir / "fact_sheet.json"
    meta = json.loads((out_dir / "run_meta.json").read_text()) if (out_dir / "run_meta.json").exists() else {}
    if not fs_path.exists():
        tail = (out_dir / "run.log").read_text()[-600:] if (out_dir / "run.log").exists() else ""
        return {"ran": False, "rc": meta.get("rc"), "error_tail": tail}
    fs = json.loads(fs_path.read_text())
    ev = fs.get("events") or {}
    complete = bool(ev.get("is_complete_delivery"))
    npz_path = out_dir / "trajectory_3d.npz"
    row: Dict[str, object] = {"ran": True, "rc": meta.get("rc"), "runtime_s": meta.get("runtime_s"), "complete": complete}

    # Refusal reason: the fact sheet's unusable_reason / the tracking gate first, then the event warnings.
    gate = None
    if npz_path.exists():
        z = np.load(npz_path, allow_pickle=True)
        if "tracking_gate_json" in z.files:
            gate = _flatten_gate(json.loads(str(z["tracking_gate_json"])))
    reason = fs.get("unusable_reason") or None
    if reason is None and gate and gate.get("status") == "refused":
        reason = gate.get("message")
    if reason is None and not complete:
        warns = ev.get("event_warnings") or []
        reason = warns[0] if warns else "incomplete delivery"
    row["refusal_reason"] = reason
    ref = (fs.get("metadata") or {}).get("refusal")
    row["refusal_code"] = ref.get("code") if isinstance(ref, dict) else (gate.get("code") if gate else None)
    row["tracking_gate"] = (
        {k: gate.get(k) for k in ("status", "code", "coverage", "median_height_px", "lr_swaps_fixed")} if gate else None
    )

    # Event errors in ms of real time.
    gt_ev = clip.get("gt_events")
    fps_real = clip.get("real_fps_per_container_frame")
    errs: Dict[str, Optional[float]] = {}
    status: Dict[str, str] = {}
    pipe_src: Dict[str, Optional[float]] = {}
    for k in EVENTS:
        e = ev.get(k)
        pipe_src[k] = float(e["source_frame_idx"]) if e else None
        if not gt_ev or gt_ev.get(k) is None or fps_real is None:
            status[k] = "unscored"
            errs[k] = None
            continue
        if not complete or e is None:
            status[k] = "refused"
            errs[k] = None
            continue
        tol = float(gt_ev[k]["tol_frames"])
        d = pipe_src[k] - float(gt_ev[k]["frame"])
        errs[k] = round(1000.0 * d / float(fps_real), 1)
        status[k] = "ok" if abs(d) <= tol else ("borderline" if abs(d) <= 2.0 * tol else "wrong")
    for w in ev.get("event_warnings") or []:
        wl = w.lower()
        for k in EVENTS:
            if status.get(k) == "ok" and k.upper() in w and ("clamp" in wl or "borderline" in wl or "boundary" in wl):
                status[k] = "borderline"
    row["events_src"] = pipe_src
    row["event_err_ms"] = errs
    row["event_status"] = status

    # Reported metrics, and the share resting on a refused / borderline / wrong event.
    reported = [k for k, m in (fs.get("metrics") or {}).items() if not m.get("suppressed") and m.get("value") is not None]
    reported += [f"v5:{k}" for k, m in (fs.get("v5_metrics") or {}).items()
                 if not m.get("suppressed") and m.get("value") is not None]
    bad = [k for k in reported if any(status.get(e) in ("refused", "borderline", "wrong") for e in _metric_events(k))]
    row["n_reported"] = len(reported)
    row["n_reported_on_bad_events"] = len(bad)
    row["share_reported_on_bad_events"] = round(len(bad) / len(reported), 3) if reported else 0.0
    row["arm"] = fs.get("bowling_arm")

    # Wrong person on the pipeline's own track (dedup frames mapped back through source_frame_indices).
    if npz_path.exists():
        z = np.load(npz_path, allow_pickle=True)
        src = z["source_frame_indices"].astype(np.float64)
        hints = (clip.get("person_hint") or {}).get("frames", [])
        person = person_check(z["joints2d_px"], z["valid_mask"].astype(bool), src, hints)
        row["correct_person"] = person["correct"]
        row["wrong_person"] = None if person["correct"] is None else not person["correct"]
    return row


# ---------------------------------------------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------------------------------------------


def _count(rows: Dict[str, Dict], pred) -> int:
    return sum(1 for r in rows.values() if pred(r))


def summarize(gt: Dict[str, Dict], tracking: Dict[str, Dict], pipeline: Dict[str, Dict[str, Dict]]) -> Dict:
    delivery = [c for c, g in gt.items() if g["kind"] == "delivery"]
    out: Dict[str, object] = {}
    if tracking:
        tr_del = {c: tracking[c] for c in delivery if c in tracking}
        out["tracking"] = {
            "n_delivery_clips_evaluated": len(tr_del),
            "correct_person": _count(tr_del, lambda r: r.get("correct_person") is True),
            "wrong_person": _count(tr_del, lambda r: r.get("wrong_person") is True),
            "tracking_refused": _count(tr_del, lambda r: r.get("tracking_status") == "refused"),
            "refused_lost_bowler": _count(tr_del, lambda r: r.get("tracking_refusal_code") == "lost_bowler"),
            "refused_too_small": _count(tr_del, lambda r: r.get("tracking_refusal_code") == "bowler_too_small"),
            "gt_window_not_long_gap_ge_0p9": _count(
                tr_del, lambda r: (r.get("gt_window_coverage") or {}).get("not_long_gap", 0) >= 0.9
            ),
            "arm_correct": _count(tr_del, lambda r: r.get("arm_correct") is True),
            "anchor_correct_person": _count(tr_del, lambda r: (r.get("anchor") or {}).get("correct_person") is True),
            "controls": {c: {k: tracking[c].get(k) for k in ("tracking_status", "tracking_refusal_code",
                                                             "median_height_px", "correct_person")}
                         for c in tracking if c not in delivery},
        }
    out["pipeline"] = {}
    for run, rows in pipeline.items():
        rd = {c: rows[c] for c in delivery if c in rows and rows[c].get("ran")}
        all3 = _count(rd, lambda r: all(r["event_status"].get(k) == "ok" for k in EVENTS))
        rep = sum(r.get("n_reported", 0) for r in rd.values())
        bad = sum(r.get("n_reported_on_bad_events", 0) for r in rd.values())
        out["pipeline"][run] = {
            "n_delivery_clips_evaluated": len(rd),
            "wrong_person": _count(rd, lambda r: r.get("wrong_person") is True),
            "refused": _count(rd, lambda r: not r.get("complete")),
            "refused_by_tracking_gate": _count(rd, lambda r: (r.get("tracking_gate") or {}).get("status") == "refused"),
            "all_three_events_ok": all3,
            **{f"{k}_ok": _count(rd, lambda r, k=k: r["event_status"].get(k) == "ok") for k in EVENTS},
            "reported_metrics": rep,
            "reported_on_refused_or_borderline_events": bad,
            "share_reported_on_bad_events": round(bad / rep, 3) if rep else 0.0,
        }
    base: Dict[str, Dict] = {}
    for run in ("default", "fpsfix"):
        rows = {c: (gt[c].get("baseline") or {}).get(run) for c in delivery}
        rows = {c: r for c, r in rows.items() if r}
        if rows:
            base[run] = {
                "n_delivery_clips": len(rows),
                "wrong_person": _count(rows, lambda r: r.get("wrong_person") is True),
                "refused": _count(rows, lambda r: r.get("refused") is True),
                "all_three_events_ok": _count(rows, lambda r: all(r.get("event_ok", {}).get(k) is True for k in EVENTS)),
                **{f"{k}_ok": _count(rows, lambda r, k=k: r.get("event_ok", {}).get(k) is True) for k in EVENTS},
            }
    out["baseline_realvideoaudit"] = base
    return out


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--clips-dir", action="append", type=Path, required=True)
    ap.add_argument("--model", default=os.environ.get("NLF_MODEL_PATH"))
    ap.add_argument("--device", default="cuda")
    ap.add_argument("--cache-dir", type=Path, default=None, help="cache of raw NLF detections per clip")
    ap.add_argument("--work-dir", type=Path, default=None, help="pipeline outputs: <work-dir>/<run>/<clip>/")
    ap.add_argument("--runs", default="default,fpsfix")
    ap.add_argument("--clips", default="", help="comma-separated subset of clip ids")
    ap.add_argument("--skip-tracking", action="store_true")
    ap.add_argument("--skip-pipeline", action="store_true")
    ap.add_argument("--reuse-pipeline", action="store_true", help="parse existing outputs instead of re-running")
    ap.add_argument("--python", default=sys.executable, help="interpreter used for the pipeline CLI")
    ap.add_argument("--gt", type=Path, default=GT_PATH)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args(argv)

    gt = load_gt(args.gt)
    wanted = [c for c in args.clips.split(",") if c] or list(gt)
    present = {c: find_clip(c, args.clips_dir) for c in wanted}
    missing = [c for c, p in present.items() if p is None]
    present = {c: p for c, p in present.items() if p is not None}
    print(f"clips present: {len(present)}; missing: {missing}", flush=True)

    tracking: Dict[str, Dict] = {}
    if not args.skip_tracking:
        for c, video in present.items():
            dets = load_or_detect(video, args.model, args.cache_dir, args.device)
            tracking[c] = evaluate_tracking(gt[c], dets)
            r = tracking[c]
            print(f"[track] {c:28s} person={r['correct_person']} status={r['tracking_status']} "
                  f"code={r['tracking_refusal_code']} cov={r['gate_coverage']} gtcov={r['gt_window_coverage']} "
                  f"h={r['median_height_px']} swaps={r['lr_swaps_fixed']} arm={r['arm_detected']}/{r['arm_correct']} "
                  f"anchor={(r.get('anchor') or {}).get('correct_person')}", flush=True)

    pipeline: Dict[str, Dict[str, Dict]] = {}
    if not args.skip_pipeline:
        if args.work_dir is None:
            ap.error("--work-dir is required for pipeline runs")
        for run in [r for r in args.runs.split(",") if r]:
            pipeline[run] = {}
            for c, video in present.items():
                out_dir = args.work_dir / run / c
                cap = gt[c].get("capfps_override") if run == "fpsfix" else None
                if run == "fpsfix" and cap is None:
                    continue
                if not (args.reuse_pipeline and (out_dir / "run_meta.json").exists()):
                    run_pipeline_cli(video, c, out_dir, args.python, cap)
                pipeline[run][c] = evaluate_pipeline_output(gt[c], out_dir)
                r = pipeline[run][c]
                print(f"[{run}] {c:28s} complete={r.get('complete')} person={r.get('correct_person')} "
                      f"err_ms={r.get('event_err_ms')} rep={r.get('n_reported')} bad={r.get('n_reported_on_bad_events')} "
                      f"reason={str(r.get('refusal_reason'))[:80]}", flush=True)

    result = {
        "generated_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "gt_file": str(args.gt.relative_to(REPO)) if args.gt.is_relative_to(REPO) else str(args.gt),
        "clips_present": sorted(present),
        "clips_missing": missing,
        "note": "Tracking metrics come from a tracking-only pass over every frame of each trimmed clip and do not "
                "depend on event detection or the time base. Event metrics come from the full CLI pipeline.",
        "summary": summarize(gt, tracking, pipeline),
        "tracking": tracking,
        "pipeline": pipeline,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    # Load-merge: other harnesses add their own top-level keys (e.g. "robustness") to the same file.
    merged = json.loads(args.out.read_text()) if args.out.exists() else {}
    merged.update(result)
    args.out.write_text(json.dumps(merged, indent=1, default=lambda o: o.item() if hasattr(o, "item") else str(o)))
    print(json.dumps(result["summary"], indent=1, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
