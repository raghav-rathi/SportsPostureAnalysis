"""Session analytics: release cloud, ball-to-ball spread and drift for ONE session and ONE camera view.

Spec 10.2 / 10.3 and ScienceAudit N3, N13, N30:
- Scope: one session (session_id required) and one camera view; balls from another view are left
  out and named in `notes`.
- Drift: a random-effects linear trend over ball order. Each ball's per-ball measurement variance is
  known (the shared calibration part is removed because it is identical for every ball and cannot
  create a trend); ball-to-ball variance tau^2 is estimated by the DerSimonian-Laird moment method
  for meta-regression, and the slope interval uses the Knapp-Hartung t-distribution with n - 2
  degrees of freedom (variance factor floored at 1). Across metrics, p-values are Holm-corrected
  before any drift is called real.
- Release ellipses use the 2D 95% factor sqrt(chi2_2(0.95)) = 2.4477, not 1.96.
- Spread at or below measurement noise is reported one-sided ("at most X cm").
- No CV% (most angles have an arbitrary zero). No "fatigue" labels: within-spell technique is
  generally maintained in 5 to 12 over spells (Maunder 2017 review).
"""

from __future__ import annotations

import json
import math
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np
from scipy import stats

from .constants import MCC_STUMP_CENTER_HALF_SPACING_M, MCC_STUMP_HEIGHT_M, MCC_STUMP_OUTER_WIDTH_M
from .schemas import BiomechanicalFactSheet, MetricEstimate

ELLIPSE_95_2D = 2.4477  # sqrt of the chi-square(2 df) 95% quantile
MIN_BALLS_FOR_TREND = 4
MIN_BALLS_FOR_SPREAD = 3

# (metric keys, plain label, unit): one entry per quantity. Where two keys measure the same quantity (the v6
# release profile and the older stage), the keys are alternatives, never mixed across balls: the key measured on
# the most balls is used (ties go to the first listed).
DRIFT_METRICS: Tuple[Tuple[Tuple[str, ...], str, str], ...] = (
    (("runup_speed_mps",), "Run-up speed", "m/s"),
    (("front_knee_ffc_deg",), "Front knee at front-foot landing", "deg"),
    (("front_knee_br_deg",), "Front knee at ball release", "deg"),
    (("trunk_flexion_br_deg",), "Whole-trunk forward lean at release", "deg"),
    (("thorax_lat_flex_br_deg",), "Trunk side bend at release", "deg"),
    (("shoulder_counter_rotation_deg",), "Shoulder counter-rotation", "deg"),
    (("arm_angle_release_deg",), "Arm angle at release", "deg"),
    (("release_hand_height_m", "release_height_m"), "Bowling-hand height at release (wrist)", "m"),
    (("release_side_m",), "Release point across the pitch", "m"),
    (("peak_arm_angular_vel_dps",), "Peak bowling-arm swing speed", "deg/s"),
    (("ffc_to_br_ms", "tempo_braking_to_br_ms"), "Front-foot landing to release time", "ms"),
)


def per_ball_sigma(m: MetricEstimate) -> float:
    """Per-ball 1-sigma for comparisons within one session and one camera view.

    The literature accuracy floor is shared by every ball from the same setup and cancels in differences and
    trends, so only the clip-specific part (`sigma_random`) is used. Older payloads recover it from sigma_total
    minus the key's floor (Stage 4 `clip_sigma_from_total`).
    """
    from .stage4_uncertainty import clip_sigma_from_total

    if m.sigma_random is not None and m.sigma_random > 0:
        return float(m.sigma_random)
    total = float(m.sigma_total) if m.sigma_total else (float(m.ci_high) - float(m.ci_low)) / 2.0 / 1.96  # type: ignore[arg-type]
    return max(clip_sigma_from_total(m.key, total), 1e-6)


def _measured(m: Optional[MetricEstimate]) -> bool:
    return m is not None and not m.suppressed and m.value is not None and m.ci_low is not None and m.ci_high is not None


def random_effects_slope(x: np.ndarray, y: np.ndarray, s: np.ndarray) -> Dict[str, float]:
    """Random-effects linear trend y = a + b x + u + e with known per-point sd s and unknown tau^2.

    DerSimonian-Laird tau^2 for meta-regression, Knapp-Hartung variance (factor floored at 1) and a
    t interval with n - 2 df. Returns slope, se, ci_low, ci_high, p, tau, df.
    """
    n = len(x)
    X = np.column_stack([np.ones(n), x])
    w = 1.0 / np.maximum(s, 1e-9) ** 2
    W = np.diag(w)
    xtwx_inv = np.linalg.inv(X.T @ W @ X)
    beta_fe = xtwx_inv @ X.T @ W @ y
    resid = y - X @ beta_fe
    q = float(np.sum(w * resid ** 2))
    p_par = 2
    denom = float(np.sum(w) - np.trace(xtwx_inv @ (X.T @ np.diag(w ** 2) @ X)))
    tau2 = max(0.0, (q - (n - p_par)) / denom) if denom > 0 else 0.0
    w_re = 1.0 / (s ** 2 + tau2)
    W_re = np.diag(w_re)
    cov = np.linalg.inv(X.T @ W_re @ X)
    beta = cov @ X.T @ W_re @ y
    resid_re = y - X @ beta
    df = n - p_par
    kh = max(1.0, float(np.sum(w_re * resid_re ** 2)) / df) if df > 0 else float("inf")
    se = math.sqrt(kh * float(cov[1, 1]))
    tcrit = float(stats.t.ppf(0.975, df))
    slope = float(beta[1])
    t_stat = slope / se if se > 0 else 0.0
    p = float(2.0 * stats.t.sf(abs(t_stat), df))
    return {"slope": slope, "se": se, "ci_low": slope - tcrit * se, "ci_high": slope + tcrit * se, "p": p, "tau": math.sqrt(tau2), "df": float(df)}


def holm_adjust(pvals: List[float]) -> List[float]:
    """Holm step-down adjusted p-values (monotone, capped at 1)."""
    m = len(pvals)
    order = sorted(range(m), key=lambda i: pvals[i])
    adj = [1.0] * m
    running = 0.0
    for rank, i in enumerate(order):
        running = max(running, min(1.0, (m - rank) * pvals[i]))
        adj[i] = running
    return adj


def _ellipse(cov: np.ndarray) -> Dict[str, float]:
    vals, vecs = np.linalg.eigh(cov)
    vals = np.maximum(vals, 0.0)
    major_i = int(np.argmax(vals))
    ang = math.degrees(math.atan2(float(vecs[1, major_i]), float(vecs[0, major_i])))
    return {
        "semi_major_m": round(ELLIPSE_95_2D * math.sqrt(float(vals[major_i])), 3),
        "semi_minor_m": round(ELLIPSE_95_2D * math.sqrt(float(vals[1 - major_i])), 3),
        "angle_deg": round(ang, 1),
    }


def _load_session(delivery_rows: List[Dict[str, Any]], session_id: str) -> Tuple[List[Tuple[Dict[str, Any], BiomechanicalFactSheet]], List[Dict[str, str]], List[str], Optional[str]]:
    excluded: List[Dict[str, str]] = []
    notes: List[str] = []
    superseded: Set[str] = set()
    present = {str(r.get("id", "")) for r in delivery_rows}
    for row in delivery_rows:
        if str(row.get("pipeline_mode", "")) == "dual_3d_ray_fusion" and row.get("data_dir"):
            meta_p = Path(str(row["data_dir"])) / "meta.json"
            if meta_p.exists():
                try:
                    meta = json.loads(meta_p.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    meta = {}
                for src in meta.get("source_delivery_ids") or []:
                    if str(src) in present:
                        superseded.add(str(src))
    loaded: List[Tuple[Dict[str, Any], BiomechanicalFactSheet]] = []
    for row in delivery_rows:
        did = str(row.get("id", ""))
        lbl = str(row.get("label") or did)
        if row.get("session_id") is not None and str(row.get("session_id")) != session_id:
            excluded.append({"delivery_id": did, "label": lbl, "reason_plain": "From a different session."})
            continue
        if not row.get("fact_sheet_json"):
            excluded.append({"delivery_id": did, "label": lbl, "reason_plain": "Analysis not ready."})
            continue
        try:
            fs = BiomechanicalFactSheet.model_validate_json(row["fact_sheet_json"])
        except ValueError:
            excluded.append({"delivery_id": did, "label": lbl, "reason_plain": "Stored analysis could not be read."})
            continue
        if not fs.events.is_complete_delivery or not fs.usable:
            excluded.append({"delivery_id": did, "label": lbl, "reason_plain": "No complete delivery in this clip."})
            continue
        loaded.append((row, fs))
    if not loaded:
        return [], excluded, notes, None
    # One camera view. A fused 3D ball and its two source clips are the same delivery: if the fused view
    # wins, its sources are dropped; otherwise the fused ball is left out and its matching source stays.
    fused_ids = {str(r.get("id")) for r, fs in loaded if fs.calibration.view_class.value == "dual_view_fused"}
    singles = Counter(fs.calibration.view_class.value for r, fs in loaded if str(r.get("id")) not in fused_ids)
    best_single = singles.most_common(1)[0] if singles else (None, 0)
    view = "dual_view_fused" if len(fused_ids) > best_single[1] else str(best_single[0])
    kept: List[Tuple[Dict[str, Any], BiomechanicalFactSheet]] = []
    for row, fs in loaded:
        did = str(row.get("id"))
        lbl = str(row.get("label") or did)
        if view == "dual_view_fused" and did in superseded:
            excluded.append({"delivery_id": did, "label": lbl, "reason_plain": "Combined into the dual-phone 3D ball."})
        elif fs.calibration.view_class.value != view:
            excluded.append({"delivery_id": did, "label": lbl, "reason_plain": f"Filmed from a different camera view ({fs.calibration.view_class.value})."})
            notes.append(f"{lbl} was left out: it was filmed from a different camera view, and balls are only compared within one view.")
        else:
            kept.append((row, fs))
    return kept, excluded, notes, view


def _spread(points: List[Tuple[float, float, float, float]]) -> Optional[Dict[str, Any]]:
    """Debiased radial spread (cm) of (side, height, s_side, s_height) points with a chi-square interval."""
    n = len(points)
    if n < MIN_BALLS_FOR_SPREAD:
        return None
    arr = np.array(points, dtype=np.float64)
    obs = float(np.var(arr[:, 0], ddof=1) + np.var(arr[:, 1], ddof=1))
    noise = float(np.mean(arr[:, 2] ** 2) + np.mean(arr[:, 3] ** 2))
    df = 2 * (n - 1)
    var_lo = obs * df / float(stats.chi2.ppf(0.975, df))
    var_hi = obs * df / float(stats.chi2.ppf(0.025, df))
    est = obs - noise
    hi_cm = 100.0 * math.sqrt(max(var_hi - noise, 0.0))
    if est <= 0.0:
        # Spec 9.4: never report zero. The spread cannot be resolved below the per-ball measurement noise,
        # so the one-sided bound is at least the noise level itself.
        bound_cm = max(hi_cm, 100.0 * math.sqrt(noise), 0.1)
        return {"value": round(bound_cm, 1), "ci_low": 0.0, "ci_high": round(bound_cm, 1), "one_sided": True,
                "note": f"Spread is at or below measurement noise: at most {bound_cm:.1f} cm."}
    return {"value": round(100.0 * math.sqrt(est), 1), "ci_low": round(100.0 * math.sqrt(max(var_lo - noise, 0.0)), 1),
            "ci_high": round(hi_cm, 1), "one_sided": False, "note": ""}


def _release_cloud(balls: List[Tuple[Dict[str, Any], BiomechanicalFactSheet]]) -> Tuple[Dict[str, Any], List[Dict[str, str]]]:
    pts: List[Dict[str, Any]] = []
    raw: List[Tuple[float, float, float, float]] = []
    skipped: List[Dict[str, str]] = []
    side_key = height_key = None
    # Pick one key pair for the whole session (never mix definitions across balls).
    for sk, hk in (("release_side_m", "release_hand_height_m"), ("release_lateral_from_stump_m", "release_height_m")):
        if sum(1 for _, fs in balls if _measured(fs.all_metric_estimates().get(sk)) and _measured(fs.all_metric_estimates().get(hk))) >= 1:
            side_key, height_key = sk, hk
            break
    for row, fs in balls:
        did = str(row.get("id"))
        am = fs.all_metric_estimates()
        side = am.get(side_key) if side_key else None
        hgt = am.get(height_key) if height_key else None
        if not (_measured(side) and _measured(hgt)):
            skipped.append({"delivery_id": did, "label": str(row.get("label") or did), "reason_plain": "Release point not measured (needs a calibrated behind-the-bowler or fused view)."})
            continue
        # Point ellipses describe absolute position, so they use the full sigma (floor included);
        # the spread below compares balls within one setup, so it removes only the per-ball noise.
        t_z = float(side.sigma_total) if side.sigma_total else (float(side.ci_high) - float(side.ci_low)) / 3.92  # type: ignore[union-attr,arg-type]
        t_y = float(hgt.sigma_total) if hgt.sigma_total else (float(hgt.ci_high) - float(hgt.ci_low)) / 3.92  # type: ignore[union-attr,arg-type]
        pts.append({
            "delivery_id": did,
            "side_m": round(float(side.value), 3),  # type: ignore[union-attr,arg-type]
            "height_m": round(float(hgt.value), 3),  # type: ignore[union-attr,arg-type]
            "ellipse95": _ellipse(np.diag([t_z ** 2, t_y ** 2])),
        })
        raw.append((float(side.value), float(hgt.value), per_ball_sigma(side), per_ball_sigma(hgt)))  # type: ignore[union-attr,arg-type]
    session_ellipse = None
    if len(raw) >= MIN_BALLS_FOR_SPREAD:
        arr = np.array(raw)
        session_ellipse = _ellipse(np.cov(arr[:, :2].T, ddof=1))
    centroid = {"side_m": round(float(np.mean([p[0] for p in raw])), 3), "height_m": round(float(np.mean([p[1] for p in raw])), 3)} if raw else None
    return {
        "points": pts,
        "session_ellipse95": session_ellipse,
        "centroid": centroid,
        "spread_cm": _spread(raw),
        "keys": {"side": side_key, "height": height_key},
        "stump_dims_m": {"height": MCC_STUMP_HEIGHT_M, "outer_width": MCC_STUMP_OUTER_WIDTH_M, "center_half_spacing": MCC_STUMP_CENTER_HALF_SPACING_M},
    }, skipped


def _drift_and_spread(balls: List[Tuple[Dict[str, Any], BiomechanicalFactSheet]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    drift: List[Dict[str, Any]] = []
    spread_rows: List[Dict[str, Any]] = []
    tested: List[int] = []
    for keys, label, unit in DRIFT_METRICS:
        per_key = {k: [(order, row, fs.all_metric_estimates().get(k)) for order, (row, fs) in enumerate(balls, start=1)] for k in keys}
        key = max(keys, key=lambda k: (sum(_measured(m) for _, _, m in per_key[k]), -keys.index(k)))
        pts: List[Dict[str, Any]] = []
        for order, row, m in per_key[key]:
            if not _measured(m):
                continue
            pts.append({"delivery_id": str(row.get("id")), "order": order, "value": round(float(m.value), 3),  # type: ignore[union-attr,arg-type]
                        "ci_low": round(float(m.ci_low), 3), "ci_high": round(float(m.ci_high), 3), "_s": per_ball_sigma(m)})  # type: ignore[union-attr,arg-type]
        if len(pts) < 2:
            continue
        vals = np.array([p["value"] for p in pts])
        sig = np.array([p["_s"] for p in pts])
        obs_var = float(np.var(vals, ddof=1))
        noise_var = float(np.mean(sig ** 2))
        debiased = obs_var - noise_var
        spread_rows.append({
            "metric_key": key, "label": label, "unit": unit, "n_balls": len(pts), "mean": round(float(np.mean(vals)), 3),
            "raw_sd": round(math.sqrt(obs_var), 3), "measurement_sd": round(math.sqrt(noise_var), 3),
            "ball_to_ball_sd": round(math.sqrt(debiased), 3) if debiased > 0 else None,
            "one_sided": debiased <= 0,
            "plain": (f"Ball-to-ball spread is below measurement noise: at most {math.sqrt(noise_var):.2f} {unit}." if debiased <= 0
                      else f"Ball-to-ball spread about {math.sqrt(debiased):.2f} {unit} after removing measurement noise."),
        })
        trend: Dict[str, Any] = {"slope_per_ball": None, "ci_low": None, "ci_high": None, "verdict": "insufficient", "p_holm": None, "tau": None}
        if len(pts) >= MIN_BALLS_FOR_TREND:
            x = np.array([float(p["order"]) for p in pts])
            r = random_effects_slope(x, vals, sig)
            trend = {"slope_per_ball": round(r["slope"], 4), "ci_low": round(r["ci_low"], 4), "ci_high": round(r["ci_high"], 4),
                     "verdict": "pending", "p": r["p"], "p_holm": None, "tau": round(r["tau"], 4), "df": int(r["df"])}
            tested.append(len(drift))
        drift.append({"metric_key": key, "label": label, "unit": unit,
                      "points": [{k: v for k, v in p.items() if k != "_s"} for p in pts], "trend": trend})
    adj = holm_adjust([drift[i]["trend"]["p"] for i in tested]) if tested else []
    for i, p_h in zip(tested, adj):
        t = drift[i]["trend"]
        t["p_holm"] = round(p_h, 4)
        t["verdict"] = "real_drift" if p_h < 0.05 else "no_detectable_drift"
        t.pop("p", None)
        u = drift[i]["unit"]
        if t["verdict"] == "real_drift":
            t["plain"] = f"Changed by {t['slope_per_ball']:+.3g} {u} per ball across the session, beyond ball-to-ball variation and measurement noise (Holm-corrected across {len(tested)} metrics)."
        else:
            t["plain"] = "No detectable drift across the session once ball-to-ball variation and measurement noise are allowed for."
    for d in drift:
        if d["trend"]["verdict"] == "insufficient":
            d["trend"]["plain"] = f"Needs at least {MIN_BALLS_FOR_TREND} balls with this metric measured."
    return drift, spread_rows


def session_summary(delivery_rows: List[Dict[str, Any]], session_id: str) -> Dict[str, Any]:
    """Release cloud, crease margins and drift for one session, one view (GET /api/sessions/{id}/summary)."""
    if not session_id:
        raise ValueError("session_id is required: analytics are limited to one session.")
    balls, excluded, notes, view = _load_session(delivery_rows, session_id)
    cloud, skipped = _release_cloud(balls)
    drift, _ = _drift_and_spread(balls)
    crease: List[Dict[str, Any]] = []
    for row, fs in balls:
        m = fs.all_metric_estimates().get("front_heel_crease_margin_cm")
        if _measured(m):
            crease.append({"delivery_id": str(row.get("id")), "margin_cm": round(float(m.value), 1),  # type: ignore[union-attr,arg-type]
                           "ci_low": round(float(m.ci_low), 1), "ci_high": round(float(m.ci_high), 1)})  # type: ignore[union-attr,arg-type]
    if cloud["spread_cm"] is None and len(cloud["points"]) > 0:
        notes.append(f"Release spread needs at least {MIN_BALLS_FOR_SPREAD} balls with a measured release point.")
    return {
        "view": view,
        "release_cloud": cloud,
        "crease": crease,
        "drift": drift,
        "notes": notes,
        "excluded": excluded + skipped,
    }


def compute_spell_analytics(
    delivery_rows: List[Dict[str, Any]],
    bowler_id: str,
    session_id: str,
) -> Dict[str, Any]:
    """Session summary plus the ball-to-ball spread table (GET /api/bowlers/{id}/spell-analytics)."""
    if not session_id:
        raise ValueError("session_id is required: analytics are limited to one session.")
    summ = session_summary(delivery_rows, session_id)
    balls, _, _, _ = _load_session(delivery_rows, session_id)
    _, spread_rows = _drift_and_spread(balls)
    return {
        "bowler_id": bowler_id,
        "session_id": session_id,
        "completed_count": len(balls),
        **summ,
        "spread_table": spread_rows,
        "method_note": (
            "One session and one camera view. Drift uses a random-effects trend (ball-to-ball variation allowed for), "
            "t-based 95% intervals and Holm correction across metrics. Ellipses cover 95% in two dimensions (factor 2.4477)."
        ),
    }
