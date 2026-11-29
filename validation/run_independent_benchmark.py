"""Independent synthetic benchmark of the production extractor and its intervals (spec 11.6, N19, N20).

The bowling motion comes from `independent_bowling_generator.py`, which shares no formulas with the extractor
(`stage3_*`, `stage2_event_spotting`) or with `synthetic_ground_truth.py`. Ground truth is read from the
generator's own parameters and noise-free state at the true event times; the extractor never sees clean
joints. Each trial then goes through the production path on pose-like corrupted joints:

    detect_delivery_events -> extract_fast_bowling_kinematics -> quantify_and_gate_metrics

Corruptions: limb-length bias (5% SD per limb), per-joint camera-frame bias, anisotropic AR(1) noise with a
random depth ratio (1.5 to 4) and correlation time (20 to 150 ms), a common depth error, occasional
left-right swaps, release arm angles from -10 to +32 degrees, a second raised arm after the follow-through,
and a calibration rotation error. The stated per-joint uncertainty covers only the random noise and is
misstated by a factor of 0.5 to 2; stated calibration sigmas are misstated the same way.

Reported per metric: n (reported, not suppressed), suppressed count, coverage of the 95% interval, bias,
RMSE and median sigma. Nothing here is tuned to make coverage look good. Synthetic coverage is not
real-video accuracy: the generator's errors are a guess at what a pose model does.

Usage:
    .venv/bin/python validation/run_independent_benchmark.py                       # default 480 trials, under a minute
    .venv/bin/python validation/run_independent_benchmark.py --trials-per-cell 200 # larger run (about 4 minutes)
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path
from typing import Dict, List

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from independent_bowling_generator import (  # noqa: E402
    corrupt_like_a_pose_model,
    generate_delivery,
    make_camera,
    sample_params,
)

from bowling_biomech.schemas import BowlingArm, CameraViewClass, PitchCalibration, VideoAudit  # noqa: E402
from bowling_biomech.stage2_event_spotting import detect_delivery_events  # noqa: E402
from bowling_biomech.stage3_kinematics import extract_fast_bowling_kinematics  # noqa: E402
from bowling_biomech.stage4_uncertainty import METRIC_SPECS, accuracy_floor, quantify_and_gate_metrics  # noqa: E402

VIEW_CLASS = {
    "side_on": CameraViewClass.SIDE_ON_RIGHT,
    "rear": CameraViewClass.REAR_BEHIND_BOWLER,
    "oblique": CameraViewClass.OPEN_SIDE_45,
}


def _audit(fps: float, n: int) -> VideoAudit:
    return VideoAudit(
        video_path="independent_synthetic",
        width=1920,
        height=1080,
        fps=fps,
        num_frames=n,
        duration_s=n / fps,
        median_laplacian_var=200.0,
        blur_grade="crisp",
        fps_grade="high_speed_240" if fps >= 200 else ("slow_mo_120" if fps >= 100 else ("medium_60" if fps >= 50 else "standard_30")),
        est_arm_deg_per_frame=2300.0 / fps,
        est_ball_m_per_frame=38.89 / fps,
    )


def _calibration(cam, obs) -> PitchCalibration:
    f = 0.5 * 1920 / math.tan(math.radians(55.0) / 2.0)
    K = [[f, 0.0, 960.0], [0.0, f, 540.0], [0.0, 0.0, 1.0]]
    t = (-obs.R_est @ cam.C).tolist()
    return PitchCalibration(
        method="independent_benchmark_known_camera",
        camera_matrix_K=K,
        rotation_matrix_R=obs.R_est.tolist(),
        translation_t=t,
        camera_position_world_m=cam.C.tolist(),
        azimuth_deg=cam.azimuth_deg,
        elevation_deg=cam.elevation_deg,
        view_class=VIEW_CLASS[cam.view],
        is_metric_calibrated=True,
        is_intrinsics_calibrated=True,
        heading_sigma_deg=obs.heading_sigma_deg,
        gravity_sigma_deg=obs.gravity_sigma_deg,
        gravity_source="mcc_pnp",
    )


def run(trials_per_cell: int, fps_list: List[float], views: List[str], seed: int) -> Dict:
    rng = np.random.default_rng(seed)
    keys = list(METRIC_SPECS.keys())
    acc: Dict[str, Dict[str, list]] = {k: {"err": [], "sigma": [], "cov": [], "fps": [], "view": []} for k in keys}
    suppressed: Dict[str, int] = {k: 0 for k in keys}
    reasons: Dict[str, Dict[str, int]] = {k: {} for k in keys}
    grades: Dict[str, Dict[str, int]] = {k: {} for k in keys}
    timing: Dict[str, Dict[str, list]] = {}
    n_trials = n_incomplete = 0
    second_pass_locks = 0
    swap_frames = 0

    for fps in fps_list:
        timing[str(int(fps))] = {"bfc": [], "ffc": [], "br": []}
        for view in views:
            for trial in range(trials_per_cell):
                right = bool(trial % 2 == 0)
                arm = BowlingArm.RIGHT if right else BowlingArm.LEFT
                p = sample_params(rng, fps, right)
                g = generate_delivery(p)
                target = np.array([float(np.mean(g.joints_world[:, 0, 0])), 1.0, 0.0])
                cam = make_camera(rng, target, view)
                obs = corrupt_like_a_pose_model(g.joints_world, cam, fps, rng)
                swap_frames += obs.swap_frames
                n_trials += 1

                events = detect_delivery_events(obs.joints_world_est, fps=fps, bowling_arm=arm)
                if not events.is_complete_delivery:
                    n_incomplete += 1
                br_err_ms = (events.br.frame_float - g.event_frames["br"]) / fps * 1000.0
                if br_err_ms > 250.0:
                    second_pass_locks += 1
                for ev_name, ev in (("bfc", events.bfc), ("ffc", events.ffc), ("br", events.br)):
                    timing[str(int(fps))][ev_name].append((ev.frame_float - g.event_frames[ev_name]) / fps * 1000.0)

                kin = extract_fast_bowling_kinematics(
                    obs.joints_world_est,
                    events,
                    fps=fps,
                    bowling_arm=arm,
                    joint_uncertainties_m=obs.stated_unc_m,
                    camera_R_w2c=obs.R_est,
                )
                metrics = quantify_and_gate_metrics(kin, _audit(fps, obs.joints_world_est.shape[0]), _calibration(cam, obs), events=events)
                for k in keys:
                    m = metrics[k]
                    if m.suppressed or m.value is None:
                        suppressed[k] += 1
                        r = (m.suppression_reason or "").split(";")[0][:90]
                        reasons[k][r] = reasons[k].get(r, 0) + 1
                        continue
                    truth = g.truth[k]
                    acc[k]["err"].append(float(m.value) - truth)
                    acc[k]["sigma"].append(float(m.sigma_total or 0.0))
                    acc[k]["cov"].append(bool(m.ci_low <= truth <= m.ci_high))
                    acc[k]["fps"].append(fps)
                    acc[k]["view"].append(view)
                    grades[k][m.observability.value] = grades[k].get(m.observability.value, 0) + 1

    per_metric = {}
    for k in keys:
        e = np.asarray(acc[k]["err"])
        n = int(len(e))
        fl = accuracy_floor(k)
        row = {
            "n": n,
            "suppressed": suppressed[k],
            "coverage_95_pct": round(100.0 * float(np.mean(acc[k]["cov"])), 1) if n else None,
            "bias": round(float(np.mean(e)), 3) if n else None,
            "rmse": round(float(np.sqrt(np.mean(e * e))), 3) if n else None,
            "median_sigma": round(float(np.median(acc[k]["sigma"])), 3) if n else None,
            "unit": METRIC_SPECS[k][1],
            "floor_sigma": round(fl.sigma, 3) if fl else None,
            "grades": grades[k],
            "top_suppression_reasons": dict(sorted(reasons[k].items(), key=lambda kv: -kv[1])[:3]),
            "by_fps": {},
        }
        for fps in fps_list:
            idx = [i for i, f in enumerate(acc[k]["fps"]) if f == fps]
            if idx:
                ef = e[idx]
                row["by_fps"][str(int(fps))] = {
                    "n": len(idx),
                    "coverage_95_pct": round(100.0 * float(np.mean([acc[k]["cov"][i] for i in idx])), 1),
                    "rmse": round(float(np.sqrt(np.mean(ef * ef))), 3),
                }
        per_metric[k] = row

    timing_summary = {
        f: {
            ev: {
                "mae_ms": round(float(np.mean(np.abs(v))), 1),
                "median_abs_ms": round(float(np.median(np.abs(v))), 1),
                "bias_ms": round(float(np.mean(v)), 1),
            }
            for ev, v in d.items()
            if v
        }
        for f, d in timing.items()
    }
    return {
        "benchmark": "independent_synthetic_v6",
        "description": (
            "Independent generator (no shared formulas with the extractor or synthetic_ground_truth.py); ground truth "
            "from generator parameters at true event times; production event detection, kinematics and Stage 4 on "
            "pose-like corrupted joints. Synthetic coverage is not real-video accuracy."
        ),
        "config": {"trials_per_cell": trials_per_cell, "fps": fps_list, "views": views, "seed": seed},
        "trials": n_trials,
        "incomplete_deliveries": n_incomplete,
        "release_locked_on_second_arm_pass": second_pass_locks,
        "left_right_swap_frames": swap_frames,
        "event_timing": timing_summary,
        "per_metric": per_metric,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--trials-per-cell", type=int, default=40, help="trials per (fps, view) cell")
    ap.add_argument("--fps", type=float, nargs="+", default=[30.0, 60.0, 120.0, 240.0])
    ap.add_argument("--views", nargs="+", default=["side_on", "rear", "oblique"])
    ap.add_argument("--seed", type=int, default=20261128)
    ap.add_argument("--out", type=Path, default=Path("docs/results/v6/independent_benchmark.json"))
    args = ap.parse_args()

    t0 = time.time()
    res = run(args.trials_per_cell, args.fps, args.views, args.seed)
    res["runtime_s"] = round(time.time() - t0, 1)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(res, indent=2), encoding="utf-8")

    print(f"Independent benchmark: {res['trials']} trials, {res['incomplete_deliveries']} incomplete, "
          f"{res['release_locked_on_second_arm_pass']} release locks on the second arm pass, {res['runtime_s']} s")
    print(f"{'metric':34s} {'n':>4s} {'supp':>5s} {'cov95':>6s} {'bias':>9s} {'rmse':>9s} {'med_sig':>9s} unit")
    for k, r in res["per_metric"].items():
        cov = "-" if r["coverage_95_pct"] is None else f"{r['coverage_95_pct']:.1f}"
        bias = "-" if r["bias"] is None else f"{r['bias']:+.3f}"
        rmse = "-" if r["rmse"] is None else f"{r['rmse']:.3f}"
        sig = "-" if r["median_sigma"] is None else f"{r['median_sigma']:.3f}"
        print(f"{k:34s} {r['n']:4d} {r['suppressed']:5d} {cov:>6s} {bias:>9s} {rmse:>9s} {sig:>9s} {r['unit']}")
    print(f"Wrote {args.out}")


if __name__ == "__main__":
    main()
