"""EXP-014 tracking layer: multi-person tracker, stitching, image-space bowler selection, gates, anchor, L/R fix.

All data is synthetic multi-person NLF-like detections (no GPU, no video).
"""

from __future__ import annotations

from typing import Dict, List, Optional

import numpy as np
import pytest

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.stage2_nlf_3d import (
    LOST_BOWLER_HINT,
    TOO_SMALL_MESSAGE,
    BowlerAnchorNotFoundError,
    _associate_tracks,
    _LR_PERM,
    build_tracked_bowler,
    tracking_coverage_gate,
)

W, H = 1280, 720
FOCAL = 1000.0

# Frontal stick figure in body-height units (x right, y down, origin between the feet). The person faces the
# camera, so the anatomical left side is on the image right.
_OFF = {
    "pelv": (0.0, -0.53), "lhip": (0.06, -0.50), "rhip": (-0.06, -0.50),
    "spi1": (0.0, -0.60), "spi2": (0.0, -0.66), "spi3": (0.0, -0.72),
    "lkne": (0.07, -0.28), "rkne": (-0.07, -0.28), "lank": (0.07, -0.04), "rank": (-0.07, -0.04),
    "ltoe": (0.08, 0.0), "rtoe": (-0.08, 0.0), "neck": (0.0, -0.82), "lcla": (0.05, -0.80),
    "rcla": (-0.05, -0.80), "head": (0.0, -0.92), "lsho": (0.11, -0.80), "rsho": (-0.11, -0.80),
}


def _unit(v: np.ndarray) -> np.ndarray:
    return (v / np.linalg.norm(v)).astype(np.float32)


def make_det(
    cx: float,
    foot_y: float,
    h_px: float,
    z_m: float,
    phi: float = 0.0,
    app: Optional[np.ndarray] = None,
    conf: float = 0.9,
    rng: Optional[np.random.Generator] = None,
    px_noise: float = 0.0,
) -> Dict[str, np.ndarray]:
    """One NLF-like detection. `phi` is the right (bowling) arm angle: 0 hanging down, pi straight overhead."""
    j2 = np.zeros((24, 2))
    for name, (ox, oy) in _OFF.items():
        j2[JOINT_IDX[name]] = (cx + ox * h_px, foot_y + oy * h_px)
    d = np.array([-np.sin(phi), np.cos(phi)])
    rs = j2[JOINT_IDX["rsho"]]
    j2[JOINT_IDX["relb"]] = rs + 0.16 * h_px * d
    j2[JOINT_IDX["rwri"]] = rs + 0.31 * h_px * d
    j2[JOINT_IDX["rhan"]] = rs + 0.35 * h_px * d
    ls = j2[JOINT_IDX["lsho"]]
    j2[JOINT_IDX["lelb"]] = ls + (0.02 * h_px, 0.15 * h_px)
    j2[JOINT_IDX["lwri"]] = ls + (0.03 * h_px, 0.30 * h_px)
    j2[JOINT_IDX["lhan"]] = ls + (0.03 * h_px, 0.34 * h_px)
    if rng is not None and px_noise > 0:
        j2 = j2 + rng.normal(0.0, px_noise, j2.shape)
    j3 = np.zeros((24, 3))
    j3[:, 0] = (j2[:, 0] - W / 2) * z_m / FOCAL
    j3[:, 1] = (j2[:, 1] - H / 2) * z_m / FOCAL
    j3[:, 2] = z_m
    x0, y0 = j2[:, 0].min() - 0.08 * h_px, j2[:, 1].min() - 0.08 * h_px
    x1, y1 = j2[:, 0].max() + 0.08 * h_px, j2[:, 1].max() + 0.01 * h_px
    return {
        "joints3d": j3,
        "joints2d": j2,
        "unc": np.full(24, 0.05),
        "box": np.array([x0, y0, x1, y1]),
        "conf": conf,
        "app": app,
    }


def _app(seed: int) -> np.ndarray:
    return _unit(np.abs(np.random.default_rng(seed).normal(size=128)))


def _noisy_app(base: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    return _unit(np.abs(base + rng.normal(0.0, 0.01, base.shape)))


def bowler_phi(f: int, t0: int, t1: int) -> float:
    """Run-up arm swing, then one full overhead circle of the bowling arm between frames t0 and t1."""
    if f < t0:
        return 0.25 * np.sin(0.5 * f)
    if f <= t1:
        return 2.0 * np.pi * (f - t0) / float(t1 - t0)
    return 0.1


def bowler_det(f: int, n: int, rng, *, t0=60, t1=90, h0=300.0, h1=420.0, app=None, scale=1.0, x0=520.0):
    s = f / float(n - 1)
    h = (h0 + (h1 - h0) * s) * scale
    z = (12.0 - 4.0 * s) / scale
    return make_det(x0 + 120.0 * s, 690.0, h, z, bowler_phi(f, t0, t1), app=_noisy_app(app, rng), rng=rng,
                    px_noise=0.8)


def _bowler_track_frames(tracked) -> float:
    """Median 2D body height of the chosen track (bowler ~ 300-420 px, fielder ~ 60 px)."""
    j2 = tracked.joints2d_px[tracked.valid_mask]
    return float(np.median(j2[:, :, 1].max(axis=1) - j2[:, :, 1].min(axis=1)))


def test_far_small_fielder_with_depth_noise_loses_to_near_bowler():
    rng = np.random.default_rng(0)
    n = 120
    app_b, app_f, app_u = _app(1), _app(2), _app(3)
    dets: List[List[Dict]] = []
    for f in range(n):
        frame = [bowler_det(f, n, rng, app=app_b)]
        # Far fielder (22 m, 60 px): NLF depth noise of several metres per frame and noisy wrists. The old score
        # (metric 3D path, travel and wrist step) rewarded exactly this.
        fd = make_det(1120.0, 300.0, 60.0, 22.0 + rng.normal(0.0, 4.0), rng.normal(0.0, 0.6), app=_noisy_app(app_f, rng),
                      rng=rng, px_noise=2.0)
        fd["joints3d"] = fd["joints3d"] + rng.normal(0.0, 0.5, fd["joints3d"].shape)
        frame.append(fd)
        # Standing umpire, mid-size, arms down.
        frame.append(make_det(200.0, 600.0, 220.0, 14.0, 0.0, app=_noisy_app(app_u, rng), rng=rng, px_noise=0.8))
        dets.append(frame)
    tracked = build_tracked_bowler(dets, W, H, frame_times_s=np.arange(n) / 30.0)
    assert tracked.valid_mask.mean() > 0.95
    assert _bowler_track_frames(tracked) > 250.0
    assert tracked.tracking_gate["status"] == "ok"
    assert tracked.detected_bowling_arm.value == "right"
    top = tracked.tracking_gate["candidates"][0]
    assert top["raw"]["overhead_h"] > 0.25


def test_split_fragments_are_stitched():
    rng = np.random.default_rng(1)
    n = 140
    app_b = _app(11)
    dets: List[List[Dict]] = []
    for f in range(n):
        # The detector misses the bowler for 12 frames (longer than the tracker keeps a lost track open).
        dets.append([] if 50 <= f < 62 else [bowler_det(f, n, rng, t0=80, t1=110, app=app_b)])
    raw = _associate_tracks(dets, stitch=False)
    assert len(raw) == 2
    stitched = _associate_tracks(dets)
    assert len(stitched) == 1
    assert min(stitched[0]) == 0 and max(stitched[0]) == n - 1
    tracked = build_tracked_bowler(dets, W, H)
    assert tracked.valid_mask[:50].all() and tracked.valid_mask[62:].all()
    # The 12-frame hole is filled for the arrays but marked, never silently trusted.
    assert tracked.filled_frame_mask[50:62].all() and tracked.long_gap_mask[50:62].all()
    assert not tracked.long_gap_mask[:50].any()


def test_short_gaps_are_bridged_and_not_long():
    rng = np.random.default_rng(2)
    n = 100
    app_b = _app(21)
    dets = [[] if f in (30, 31) else [bowler_det(f, n, rng, t0=50, t1=80, app=app_b)] for f in range(n)]
    assert len(_associate_tracks(dets, stitch=False)) == 1
    tracked = build_tracked_bowler(dets, W, H)
    assert tracked.filled_frame_mask[30] and tracked.filled_frame_mask[31]
    assert not tracked.long_gap_mask.any()


def test_coverage_gate_refuses_when_bowler_lost_in_delivery_window():
    rng = np.random.default_rng(3)
    n = 130
    app_b = _app(31)
    # Arm circle over frames 60-90; the bowler is lost for frames 76-85, just after the arm passes overhead.
    dets = [[] if 76 <= f <= 85 else [bowler_det(f, n, rng, t0=60, t1=90, app=app_b)] for f in range(n)]
    times = np.arange(n) / 25.0
    tracked = build_tracked_bowler(dets, W, H, frame_times_s=times)
    gate = tracked.tracking_gate
    assert gate["status"] == "refused"
    assert gate["code"] == "lost_bowler"
    assert gate["coverage"] < 0.9
    assert gate["lost_at_frame"] == 76
    assert gate["message"] == f"We lost the bowler at {76 / 25.0:.1f} s. {LOST_BOWLER_HINT}"
    assert gate["user_hint"] == "Tap the bowler to help us track them."
    # Once events are known the pipeline re-checks BFC..FT with the same rule.
    late = tracking_coverage_gate(tracked, 62, 100)
    assert late["status"] == "refused" and late["lost_at_frame"] == 76
    early = tracking_coverage_gate(tracked, 0, 70)
    assert early["status"] == "ok"


def test_size_gate_refuses_small_bowler():
    rng = np.random.default_rng(4)
    n = 120
    app_b = _app(41)
    dets = [[bowler_det(f, n, rng, app=app_b, scale=0.22, x0=600.0)] for f in range(n)]
    tracked = build_tracked_bowler(dets, W, H)
    gate = tracked.tracking_gate
    assert gate["median_height_px"] < 120.0
    assert gate["status"] == "refused"
    assert gate["code"] == "bowler_too_small"
    assert gate["message"] == TOO_SMALL_MESSAGE == "The bowler is too small in the frame. Move the camera closer."


def test_anchor_is_a_hard_constraint():
    rng = np.random.default_rng(5)
    n = 120
    app_b, app_u = _app(51), _app(52)
    dets = []
    for f in range(n):
        dets.append([
            bowler_det(f, n, rng, app=app_b),
            make_det(1000.0, 600.0, 250.0, 13.0, 0.0, app=_noisy_app(app_u, rng), rng=rng, px_noise=0.8),
        ])
    free = build_tracked_bowler(dets, W, H)
    assert free.joints2d_px[60, JOINT_IDX["pelv"], 0] < 800.0  # the bowler wins without an anchor
    # Tap the umpire at frame 60: the umpire must be tracked even though the bowler scores higher.
    umpire_xy = (1000.0 / W, (600.0 - 0.5 * 250.0) / H)
    anchored = build_tracked_bowler(dets, W, H, anchor_xy_norm=umpire_xy, anchor_frame_idx=60)
    assert abs(anchored.joints2d_px[60, JOINT_IDX["pelv"], 0] - 1000.0) < 20.0
    assert anchored.tracking_gate["anchor_used"] is True
    # Without a frame index the point must still lie on the chosen person at some frame.
    anchored_any = build_tracked_bowler(dets, W, H, anchor_xy_norm=umpire_xy)
    assert abs(anchored_any.joints2d_px[60, JOINT_IDX["pelv"], 0] - 1000.0) < 20.0
    # A tap on empty ground fails clearly instead of falling back to another person.
    with pytest.raises(BowlerAnchorNotFoundError, match="could not find a person at the point you tapped"):
        build_tracked_bowler(dets, W, H, anchor_xy_norm=(0.97, 0.05), anchor_frame_idx=60)
    # A tap on the umpire's spot at a frame where only empty ground is there also fails.
    dets_gone = [d[:1] if f >= 40 else d for f, d in enumerate(dets)]
    with pytest.raises(BowlerAnchorNotFoundError):
        build_tracked_bowler(dets_gone, W, H, anchor_xy_norm=umpire_xy, anchor_frame_idx=80)


def test_left_right_swaps_are_corrected():
    rng = np.random.default_rng(6)
    n = 120
    app_b = _app(61)
    clean = [[bowler_det(f, n, rng, app=app_b)] for f in range(n)]
    swapped_frames = range(100, 105)  # follow-through
    dets = []
    for f, frame in enumerate(clean):
        det = dict(frame[0])
        if f in swapped_frames:
            det["joints2d"] = det["joints2d"][_LR_PERM]
            det["joints3d"] = det["joints3d"][_LR_PERM]
            det["unc"] = det["unc"][_LR_PERM]
        dets.append([det])
    tracked = build_tracked_bowler(dets, W, H)
    assert tracked.tracking_gate["lr_swaps_fixed"] == len(swapped_frames)
    for f in swapped_frames:
        np.testing.assert_allclose(tracked.joints2d_px[f], clean[f][0]["joints2d"])
        assert tracked.joints2d_px[f, JOINT_IDX["lhip"], 0] > tracked.joints2d_px[f, JOINT_IDX["rhip"], 0]
    # Clean data is left alone.
    assert build_tracked_bowler(clean, W, H).tracking_gate["lr_swaps_fixed"] == 0


def test_whole_track_mislabelled_is_flipped_by_travel_direction():
    """NLF labelling a whole short track mirrored: the anatomical facing (backwards relative to the approach toward
    the camera) decides, since there is no temporal evidence either way."""
    rng = np.random.default_rng(7)
    n = 60
    app_b = _app(71)
    dets = []
    for f in range(n):
        det = bowler_det(f, n, rng, t0=20, t1=45, app=app_b, h0=200.0, h1=420.0)
        det["joints2d"] = det["joints2d"][_LR_PERM]
        det["joints3d"] = det["joints3d"][_LR_PERM]
        det["unc"] = det["unc"][_LR_PERM]
        dets.append([det])
    tracked = build_tracked_bowler(dets, W, H)
    assert tracked.tracking_gate["lr_swaps_fixed"] == n
    assert tracked.detected_bowling_arm.value == "right"


def _mirror_det(det: Dict, width: int) -> Dict:
    """What NLF returns on the horizontally flipped frame: mirrored pixels/X, anatomical labels swapped."""
    out = dict(det)
    j2 = det["joints2d"][_LR_PERM].copy()
    j2[:, 0] = (width - 1.0) - j2[:, 0]
    j3 = det["joints3d"][_LR_PERM].copy()
    j3[:, 0] *= -1.0
    b = det["box"]
    out.update(joints2d=j2, joints3d=j3, unc=det["unc"][_LR_PERM],
               box=np.array([(width - 1.0) - b[2], b[1], (width - 1.0) - b[0], b[3]]))
    return out


def test_flipped_perturbation_pass_locks_to_base_bowler():
    rng = np.random.default_rng(8)
    n = 120
    app_b, app_u = _app(81), _app(82)
    dets = [[bowler_det(f, n, rng, app=app_b),
             make_det(1000.0, 600.0, 250.0, 13.0, 0.0, app=_noisy_app(app_u, rng), rng=rng, px_noise=0.8)]
            for f in range(n)]
    base = build_tracked_bowler(dets, W, H)
    flipped_dets = [[_mirror_det(d, W) for d in frame] for frame in dets]
    flipped = build_tracked_bowler(
        flipped_dets, W, H, horizontal_flip=True, bowling_arm_override=base.detected_bowling_arm,
        anchor_path_2d=base.joints2d_px[:, JOINT_IDX["pelv"]], anchor_valid_mask=base.valid_mask,
    )
    np.testing.assert_allclose(flipped.joints2d_px[base.valid_mask], base.joints2d_px[base.valid_mask], atol=1e-6)
    assert flipped.detected_bowling_arm == base.detected_bowling_arm
    assert flipped.long_gap_mask is not None and not flipped.long_gap_mask.any()
