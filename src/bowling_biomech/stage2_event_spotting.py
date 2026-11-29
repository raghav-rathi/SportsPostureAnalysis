"""Stage 2B: Multi-Cue Sub-Frame Temporal Event Spotting for Cricket Fast Bowling.

Fixes EXP-007:
  - B1: Strict Ball Release sanity gates (coronal abduction reach `r_cor` supporting slingy bowlers,
        vertical-window OR 25fps bracketing crossing, pre-release backswing <= -70 deg, forward angular
        velocity >= 220 deg/s, non-frozen check, peak-omega pass selection eliminating 30fps second-pass
        traps, and removal of weak fallback). Truncated/frozen clips (McGrath, Ambrose) cleanly return
        `is_complete_delivery=False`.
  - B7: Realistic method- & visibility-dependent `timing_uncertainty_ms` (replacing hardcoded 500/fps),
        explicit `_boundary_clamped` method tagging & confidence drop when clamping fires, and source
        video frame mapping (`source_frame_idx`).
  - B23: Imports `JOINT_IDX` and the repo-chosen event search priors (`192 ms` stride, `108 ms` FFC->BR; not
         published means) from `constants.py`.
  - N9: Release stays the overhead arm-angle crossing when no ball is visible, but its timing sigma now carries
        the spread of the true release arm angle between bowlers (SD 15.3 deg, Worthington et al. 2013 shoulder
        angle at BR, n=20) mapped through the measured arm angular velocity. When ball positions near the hand
        are available, `stage2_ball_release.detect_ball_hand_separation` gives the physical release (ball more
        than 20 mm from the wrist, the lab definition of Worthington 2013, Felton 2018 and Alway 2021) and
        `ball_release` overrides the arm-angle estimate.
  - N23: Event timestamps come from per-frame presentation times (`frame_times_s`) when supplied, so durations
         stay correct on variable-frame-rate phone video.
  - B27: True Winter (2009) dual-pass 2nd-order Butterworth with cutoff correction `C = 1.2465`.
  - FFCFix (2026-11-29): front-foot touchdown is read from the lowest point of a rigid foot built from the ankle
        and toe joints (`foot_sole_height`), not from the ankle joint, so a heel-first landing is timed at the
        heel strike instead of when the foot has rolled flat.
  - BFCFix (2026-11-29): back-foot touchdowns are grouped into landings (a new landing needs the foot back in
        swing, at least FOOT_SWING_RISE_M above the ground, in between). The 192 ms stride prior only chooses
        between landings, and BFC is the first touchdown of the chosen landing: a planted foot whose ankle bobs
        back over the 3.5 cm gate no longer moves BFC to the re-contact nearest the prior.
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from scipy.signal import butter, filtfilt

from .constants import EVENT_PRIOR_FFC_BR_MS, EVENT_PRIOR_STRIDE_MS, JOINT_IDX
from .stage0_audit import fastest_quarter_turn_frames
from .schemas import BowlingArm, DeliveryEvents, EventTimestamp

# Between-bowler spread of the bowling-shoulder angle at ball release: 219.4 +- 15.3 deg (elite male, n=20,
# Worthington, King & Ranson 2013, J Appl Biomech). The arm-angle release prior cannot know where in that
# spread a given bowler lets go, so its timing sigma includes RELEASE_ARM_ANGLE_SD_DEG / arm angular velocity.
RELEASE_ARM_ANGLE_SD_DEG = 15.3
# Highest forward arm speed counted when ranking overhead passes (deg/s). Real fast bowlers peak near 2,000 to
# 2,500 deg/s, so anything above 3,000 comes from a keypoint jump and must not win the ranking.
RELEASE_PASS_OMEGA_CAP_DPS = 3000.0
# Tempo factor for the event search windows and priors: TEMPO_REF_ARM_DPS / (this clip's mean arm speed over its
# fastest quarter turn, `stage0_audit.fastest_quarter_turn_frames`), allowed to move within the frame-rate
# uncertainty (+-2 sigma). The reference is the centre of the capture-rate inference prior, so a rate that is off
# by that much moves the windows in seconds by the same factor and leaves them in place in frames. On the audit
# clips at their true rates, free tempo scaling lost more events (arm-speed noise) than it gained.
TEMPO_REF_ARM_DPS = 1750.0
# Winter (2009) dual-pass cutoff correction factor for 2nd-order Butterworth passed through filtfilt:
# C = (2^(1/2) - 1)^(-1/4) ~= 1.24650 -> effective 4th-order zero-lag with exact -3 dB at cutoff_hz!
_WINTER_DUALPASS_CORR = 1.24650


def smooth_trajectory(joints: np.ndarray, fps: float, cutoff_hz: float = 15.0) -> np.ndarray:
    """Zero-lag 4th-order effective Butterworth filter (Winter 2nd-order dual-pass with cutoff correction)."""
    n = joints.shape[0]
    if n < 10:
        return joints.copy()
    nyq = 0.5 * max(fps, 1.0)
    wn = min((cutoff_hz * _WINTER_DUALPASS_CORR) / max(nyq, 1e-3), 0.90)
    if wn <= 0.02 or wn >= 0.99:
        return joints.copy()
    b, a = butter(2, wn, btype="low")
    out = joints.copy()
    flat = out.reshape(n, -1)
    padlen = min(3 * max(len(a), len(b)), n - 1)
    for col in range(flat.shape[1]):
        if np.all(np.isfinite(flat[:, col])):
            flat[:, col] = filtfilt(b, a, flat[:, col], padlen=padlen)
    return flat.reshape(joints.shape)


def _median_despike_3(arr: np.ndarray) -> np.ndarray:
    """3-frame sliding median to strip single-frame keypoint glitches without shrinking circular arcs."""
    n = arr.shape[0]
    if n < 3:
        return arr.copy()
    out = arr.copy()
    out[1:-1] = np.median(np.stack([arr[:-2], arr[1:-1], arr[2:]], axis=0), axis=0)
    return out


def _parabolic_peak(series: np.ndarray, idx: int) -> float:
    """Quadratic sub-frame refinement around a local extremum."""
    if idx <= 0 or idx >= len(series) - 1:
        return float(idx)
    y0, y1, y2 = float(series[idx - 1]), float(series[idx]), float(series[idx + 1])
    denom = y0 - 2.0 * y1 + y2
    if abs(denom) < 1e-9:
        return float(idx)
    delta = float(np.clip(0.5 * (y0 - y2) / denom, -0.5, 0.5))
    return float(idx) + delta


def _linear_zero_crossing(series: np.ndarray, idx_before: int) -> float:
    """Linear sub-frame interpolation where `series` crosses zero between idx_before and idx_before+1."""
    if idx_before < 0 or idx_before >= len(series) - 1:
        return float(max(0, min(idx_before, len(series) - 1)))
    y0, y1 = float(series[idx_before]), float(series[idx_before + 1])
    if abs(y1 - y0) < 1e-9:
        return float(idx_before)
    frac = float(np.clip(-y0 / (y1 - y0), 0.0, 1.0))
    return float(idx_before) + frac


def _interp_frame_1d(series: np.ndarray, frame_float: float) -> float:
    """Linear interpolation of a 1-D per-frame series at a fractional frame index."""
    return float(np.interp(float(frame_float), np.arange(len(series), dtype=np.float64), series))


def _make_event(
    frame_float: float,
    fps: float,
    n_frames: int,
    confidence: float,
    method: str,
    timing_unc_ms: float,
    source_frame_indices: Optional[List[int]] = None,
    frame_times_s: Optional[np.ndarray] = None,
) -> EventTimestamp:
    ff = float(np.clip(frame_float, 0.0, max(n_frames - 1, 0)))
    idx = int(np.clip(round(ff), 0, max(n_frames - 1, 0)))
    src_idx = (
        int(source_frame_indices[idx])
        if (source_frame_indices is not None and 0 <= idx < len(source_frame_indices))
        else idx
    )
    if frame_times_s is not None and len(frame_times_s) == n_frames and n_frames >= 2:
        ts = float(np.interp(ff, np.arange(n_frames, dtype=np.float64), frame_times_s))
    else:
        ts = ff / max(fps, 1.0)
    return EventTimestamp(
        frame_float=round(ff, 3),
        frame_idx=idx,
        source_frame_idx=src_idx,
        timestamp_s=round(ts, 4),
        timing_uncertainty_ms=round(float(timing_unc_ms), 2),
        confidence=round(float(np.clip(confidence, 0.0, 0.99)), 3),
        detection_method=method,
    )


class _FootPlants2D:
    """Foot plants from 2D image keypoints (RealVideoAudit F3, Q19).

    The ankle (heel) and the toe of each foot are followed separately, because the first part to touch the ground
    marks the landing (heel strikers, toe strikers). Speeds are in body heights per second after a zero-lag low-pass
    at min(10 Hz, 0.4 x fps), so thresholds do not depend on resolution or zoom. A plant is a run of frames where the
    part is still (speed below max(0.25, 2.5 x its own 15th-percentile speed)) entered from clear motion (at least
    3x the still threshold within the preceding 80 ms). The landing instant is where the speed falls through 30% of
    that pre-landing peak, the end of the descent rather than the moment the foot has fully settled. With a moving
    camera only the vertical image speed is used.
    """

    def __init__(self, joints2d_px: np.ndarray, fps: float, is_right: bool, image_motion: bool) -> None:
        self.fps = float(fps)
        n = joints2d_px.shape[0]
        self.n = n
        feet = {"front": ("lank", "ltoe") if is_right else ("rank", "rtoe"), "rear": ("rank", "rtoe") if is_right else ("lank", "ltoe")}
        head_y = joints2d_px[:, JOINT_IDX["head"], 1]
        with np.errstate(all="ignore"):
            feet_y = np.nanmax(joints2d_px[:, [JOINT_IDX[k] for pair in feet.values() for k in pair], 1], axis=1)
        heights = feet_y - head_y
        heights = heights[np.isfinite(heights) & (heights > 10.0)]
        self.body_px = float(np.median(heights)) if heights.size else float("nan")
        self.ok = bool(np.isfinite(self.body_px) and self.body_px >= 40.0 and n >= 8)
        self.speed: Dict[Tuple[str, str], np.ndarray] = {}
        self.still_thr: Dict[Tuple[str, str], float] = {}
        self.vy: Dict[Tuple[str, str], np.ndarray] = {}
        if not self.ok:
            return
        cutoff = min(10.0, 0.4 * self.fps)
        for foot, pair in feet.items():
            for part, joint in zip(("heel", "toe"), pair):
                p = joints2d_px[:, JOINT_IDX[joint]]
                if int(np.sum(np.all(np.isfinite(p), axis=1))) < 8:
                    self.ok = False
                    return
                p = _fill_and_lowpass(p, self.fps, cutoff)
                vel = np.gradient(p, axis=0) * self.fps / self.body_px
                spd = np.abs(vel[:, 1]) if image_motion else np.hypot(vel[:, 0], vel[:, 1])
                self.speed[(foot, part)] = spd
                self.vy[(foot, part)] = vel[:, 1]
                self.still_thr[(foot, part)] = max(0.25, 2.5 * float(np.percentile(spd, 15)))

    def _plants(self, key: Tuple[str, str], lo: float, hi: float) -> List[Tuple[float, int, int]]:
        """(landing_frame_float, start, end) for plants whose first still frame lies in [lo, hi]."""
        spd = self.speed[key]
        thr = self.still_thr[key]
        still = spd < thr
        pre = max(2, int(round(0.08 * self.fps)))
        out: List[Tuple[float, int, int]] = []
        t = 1
        while t < self.n:
            if not (still[t] and not still[t - 1]):
                t += 1
                continue
            s = t
            while t < self.n and still[t]:
                t += 1
            e = t - 1
            peak = float(np.max(spd[max(0, s - pre) : s]))
            if lo <= s <= hi and peak >= 3.0 * thr:
                # Landing = end of the vertical descent just before the plant (image y grows downwards); the foot
                # often slides forward a little after touching down, so the full 2D speed settles later.
                vy = self.vy[key]
                lo_k = max(1, s - 2 * pre)
                down_peak = float(np.max(vy[lo_k : s + 1]))
                if down_peak >= 0.5:
                    sig, level = vy, 0.3 * down_peak
                    k_peak = lo_k + int(np.argmax(vy[lo_k : s + 1]))
                else:
                    sig, level = spd, max(thr, 0.3 * peak)
                    k_peak = max(1, s - pre)
                k = min(s, self.n - 1)
                while k > k_peak + 1 and sig[k - 1] < level:
                    k -= 1
                y0, y1 = float(sig[k - 1]), float(sig[k])
                frac = (y0 - level) / max(y0 - y1, 1e-9)
                out.append((float(k - 1) + float(np.clip(frac, 0.0, 1.0)), s, e))
        return out

    def front_plant_onset(self, br_ff: float, lo: float, hi: float) -> Optional[float]:
        """Front-foot landing: the first heel or toe plant starting in [lo, hi] that holds through most of the time
        up to release."""
        if not self.ok:
            return None
        best: Optional[float] = None
        for part in ("heel", "toe"):
            for onset, s, e in self._plants(("front", part), lo, hi):
                span = max(br_ff - s, 1.0)
                covered = min(e, br_ff) - s + 1.0
                if covered >= 0.7 * span and (best is None or onset < best):
                    best = onset
        return best

    def rear_plant_onset(self, ffc_ff: float, lo: float, hi: float) -> Optional[float]:
        """Back-foot landing: the latest heel or toe plant starting in [lo, hi] lasting at least 40 ms (2 frames);
        when heel and toe land together (within 80 ms) the first touch counts."""
        if not self.ok:
            return None
        min_len = max(2, int(round(0.04 * self.fps)))
        latest: List[float] = []
        for part in ("heel", "toe"):
            c = [onset for onset, s, e in self._plants(("rear", part), lo, hi) if e - s + 1 >= min_len and s < ffc_ff]
            if c:
                latest.append(max(c))
        if not latest:
            return None
        last = max(latest)
        return min(v for v in latest if last - v <= 0.08 * self.fps)


def _fill_and_lowpass(x: np.ndarray, fps: float, cutoff_hz: float) -> np.ndarray:
    """Fill non-finite samples linearly, then a zero-lag 2nd-order Butterworth low-pass along axis 0."""
    out = np.asarray(x, dtype=np.float64).copy()
    n = out.shape[0]
    idx = np.arange(n)
    for c in range(out.shape[1]):
        fin = np.isfinite(out[:, c])
        if fin.sum() >= 2 and not fin.all():
            out[:, c] = np.interp(idx, idx[fin], out[fin, c])
    wn = cutoff_hz / (0.5 * max(fps, 1e-6))
    if n >= 10 and wn < 0.95:
        b, a = butter(2, max(wn, 1e-3), btype="low")
        out = filtfilt(b, a, out, axis=0, padlen=min(9, n - 1))
    return out


# Rigid-foot sole geometry as fractions of the ankle-to-toe joint distance L. The ankle joint centre sits about
# 0.039 x stature above the sole and about a quarter of the foot length (0.152 x stature / 4 = 0.038 x stature) in
# front of the back of the heel (Winter 2009, segment dimensions). The SMPL ankle-to-toe distance is about
# 0.077 x stature, so both offsets are close to half of L.
FOOT_ANKLE_HEIGHT_PER_L = 0.5
FOOT_HEEL_BACK_PER_L = 0.5
# Foot pitch changes smaller than this many noise SDs are treated as keypoint noise and ignored (soft threshold).
FOOT_PITCH_NOISE_SDS = 2.0
# A foot at least this high above the ground is in the air (swing), not planted. A back-foot touchdown must come
# down from this height, and two touchdowns belong to different landings only if the foot was this high between.
FOOT_SWING_RISE_M = 0.065


def foot_sole_height(ankle: np.ndarray, toe: np.ndarray, flat_lo: int, flat_hi: int) -> np.ndarray:
    """Height of the lowest point of one foot's sole (world y, metres), from its ankle and toe joints (T, 3).

    A front foot usually lands heel first with the toe raised 20 to 30 deg and then rolls flat. While it rolls,
    the ankle joint keeps dropping by about 2 cm although the heel is already on the ground, so a touchdown read
    from the ankle height alone marks the moment the foot is flat, 10 to 15 ms after first contact. Here the foot
    is rigid: its pitch, relative to the flat pitch it has over frames [flat_lo, flat_hi) (planted, just before
    release), turns a heel point (half of L behind and below the ankle) and a ball point (under the toe joint)
    about the ankle, and the lower of the two is the sole. The result equals the ankle height whenever the foot
    is at its flat pitch, so the ground thresholds keep their meaning. Toe-first landings use the ball point.

    Keypoint noise on the two joints would also tilt the foot and, through the lower-of-two choice, always pull
    the sole down. A rigid foot keeps a constant ankle-to-toe length, so the robust spread of that length over the
    clip, divided by L, measures the pitch noise (radians). Pitch changes are shrunk by FOOT_PITCH_NOISE_SDS of
    it: a real heel strike (20 to 30 deg against about 1 deg of noise on real pose tracks) passes almost whole,
    while a noisy track with no clear foot rotation falls back to the ankle height.
    """
    ank = np.asarray(ankle, dtype=np.float64)
    seg = np.asarray(toe, dtype=np.float64) - ank
    with np.errstate(all="ignore"):
        seg_len = np.linalg.norm(seg, axis=1)
        pitch = np.arctan2(seg[:, 1], np.hypot(seg[:, 0], seg[:, 2]))
    n = ank.shape[0]
    lo, hi = max(0, int(flat_lo)), min(n, int(flat_hi))
    flat_win = pitch[lo:hi] if hi > lo else pitch
    fin_len = seg_len[np.isfinite(seg_len)]
    fin_flat = flat_win[np.isfinite(flat_win)]
    foot_len = float(np.median(fin_len)) if fin_len.size else float("nan")
    if not (np.isfinite(foot_len) and foot_len > 0.03) or fin_flat.size == 0:
        return ank[:, 1].copy()
    pitch_sd = 1.4826 * float(np.median(np.abs(fin_len - foot_len))) / foot_len
    flat = float(np.median(fin_flat))
    phi_raw = pitch - flat
    phi = np.sign(phi_raw) * np.maximum(np.abs(phi_raw) - FOOT_PITCH_NOISE_SDS * pitch_sd, 0.0)
    heel_drop = FOOT_HEEL_BACK_PER_L * foot_len * np.sin(phi)
    ball_drop = -foot_len * math.cos(flat) * np.sin(phi)
    depth = np.maximum(heel_drop, ball_drop) + FOOT_ANKLE_HEIGHT_PER_L * foot_len * (np.cos(phi) - 1.0)
    out = ank[:, 1] - depth
    bad = ~np.isfinite(out)
    out[bad] = ank[bad, 1]
    return out


def detect_delivery_events(
    joints_world: np.ndarray,
    fps: float,
    bowling_arm: BowlingArm = BowlingArm.RIGHT,
    joint_in_frame: Optional[np.ndarray] = None,
    source_frame_indices: Optional[List[int]] = None,
    held_frame_mask: Optional[np.ndarray] = None,
    frame_times_s: Optional[Sequence[float]] = None,
    ball_release: Optional[Tuple[float, float]] = None,
    joints2d_px: Optional[np.ndarray] = None,
    camera_moving: bool = False,
    capture_fps_rel_sigma: float = 0.0,
) -> DeliveryEvents:
    """Detect BFC, FFC, UAH, BR, and FT with strict release sanity gates and repo search priors.

    `frame_times_s`: per processed frame presentation time (s); used for event timestamps and durations.
    `ball_release`: `(frame_float, sigma_ms)` from a physical ball-hand separation; replaces the arm-angle
    release when it lies within the detected overhead pass (otherwise a warning is added and the arm-angle
    estimate is kept).
    `joints2d_px`: SMPL-24 image keypoints (T, 24, 2). When given, back-foot and front-foot landing also come
    from the 2D foot keypoints (vertical velocity plus a stationarity test, no gravity or field of view needed);
    they replace the weak 3D fallbacks when the 3D ankle-height touchdown does not fire. `camera_moving`: the
    camera pans or zooms, so only the vertical image motion of the foot is used for the stationarity test.
    `capture_fps_rel_sigma`: relative 1-sigma error of `fps` (about 0.13 for an estimated slow-motion rate). The
    search windows then follow this clip's own tempo (its arm speed) within +-2 sigma, which keeps them in place in
    frames when the rate is off; with a known rate (0) they stay at the published phase durations.
    """
    ft_arr = (
        np.asarray(frame_times_s, dtype=np.float64)
        if (frame_times_s is not None and len(frame_times_s) == joints_world.shape[0])
        else None
    )
    n = joints_world.shape[0]
    if n < 6:
        raise ValueError(f"Delivery clip too short for event spotting ({n} frames).")

    # Smooth trajectory for derivatives/foot-strike; use 3-frame median-despiked raw joints only at >=100 fps
    # so Butterworth filtering doesn't shrink circular arm chord length, while preserving narrow overhead peaks
    # at 25-60 fps where 38-90 deg/frame sweeps cause a 3-frame median to chop off the overhead release peak!
    j = smooth_trajectory(joints_world, fps, cutoff_hz=min(18.0, 0.36 * fps))
    j_raw = _median_despike_3(joints_world) if fps >= 100.0 else joints_world.copy()
    warnings: List[str] = []
    is_complete = True

    is_right = bowling_arm == BowlingArm.RIGHT
    sign_arm = 1.0 if is_right else -1.0
    b_sho_idx = JOINT_IDX["rsho" if is_right else "lsho"]
    b_elb_idx = JOINT_IDX["relb" if is_right else "lelb"]
    b_wri_idx = JOINT_IDX["rwri" if is_right else "lwri"]
    nb_wri_idx = JOINT_IDX["lwri" if is_right else "rwri"]
    f_ank_idx = JOINT_IDX["lank" if is_right else "rank"]
    r_ank_idx = JOINT_IDX["rank" if is_right else "lank"]

    b_sho, b_elb, b_wri = j[:, b_sho_idx], j[:, b_elb_idx], j[:, b_wri_idx]
    b_sho_r, b_elb_r, b_wri_r = j_raw[:, b_sho_idx], j_raw[:, b_elb_idx], j_raw[:, b_wri_idx]
    nb_wri_r = j_raw[:, nb_wri_idx]
    pelv = j[:, JOINT_IDX["pelv"]]
    f_ank = j[:, f_ank_idx]
    f_toe = j[:, JOINT_IDX["ltoe" if is_right else "rtoe"]]
    r_ank = j[:, r_ank_idx]

    # 1. BALL RELEASE (BR) WITH STRICT SANITY GATES (EXP-007 B1)
    # Coronal abduction reach supports both orthodox high-arm AND slingy round-arm fast bowlers,
    # while rejecting across-body gathers (sign_arm * a_z < 0) and sub-shoulder poses!
    arm_r = b_wri_r - b_sho_r
    arm_len_r = np.linalg.norm(arm_r, axis=1)
    hand_sep_r = np.linalg.norm(b_wri_r - nb_wri_r, axis=1)

    u_r = b_sho_r - b_elb_r
    f_r = b_wri_r - b_elb_r
    # Noise-robust anatomical arm-length reference via median segment sum (avoids 95th-pct depth-noise inflation)
    max_arm_len = max(
        float(np.median(np.linalg.norm(u_r, axis=1)) + np.median(np.linalg.norm(f_r, axis=1))),
        0.42,
    )
    cos_elb_r = np.sum(u_r * f_r, axis=1) / np.maximum(
        np.linalg.norm(u_r, axis=1) * np.linalg.norm(f_r, axis=1), 1e-6
    )
    elbow_deg_r = np.degrees(np.arccos(np.clip(cos_elb_r, -1.0, 1.0)))

    # Coronal reach & sagittal circumduction angle (using raw despiked arm for 25fps fidelity, smoothed for omega)
    outward_z_r = np.maximum(sign_arm * arm_r[:, 2], 0.0)
    up_y_r = np.maximum(arm_r[:, 1], 0.0)
    r_cor_r = np.hypot(up_y_r, outward_z_r)
    # Full 360-deg sagittal circumduction angle phi in [-180, 180]: 0 = overhead/coronal peak, -90 = behind, +90 = front
    phi_cor_r = np.degrees(np.arctan2(arm_r[:, 0], np.where(arm_r[:, 1] >= -0.05, np.maximum(r_cor_r, 1e-4), arm_r[:, 1])))

    arm_s = b_wri - b_sho
    phi_s_raw = np.degrees(np.arctan2(arm_s[:, 0], arm_s[:, 1]))
    phi_s_unwrap = np.degrees(np.unwrap(np.radians(phi_s_raw)))
    # Use raw despiked unwrap for 25-35 fps so heavy smoothing doesn't damp peak omega
    phi_use_unwrap = np.degrees(np.unwrap(np.radians(phi_cor_r))) if fps < 45.0 else phi_s_unwrap
    arm_omega_dps = np.gradient(phi_use_unwrap) * fps

    # Per-frame 3D wrist motion magnitude (rejects freeze-frame graphic stills!)
    wri_step_m = np.zeros(n, dtype=np.float64)
    wri_step_m[1:] = np.linalg.norm(np.diff(b_wri_r, axis=0), axis=1)
    # Neighborhood wrist motion across +-1 frame
    wri_local_motion = np.zeros(n, dtype=np.float64)
    for t in range(n):
        lo_m, hi_m = max(0, t - 1), min(n - 1, t + 1)
        wri_local_motion[t] = float(np.linalg.norm(b_wri_r[hi_m] - b_wri_r[lo_m]))

    def _is_frozen_around(t_idx: int) -> bool:
        if held_frame_mask is not None and len(held_frame_mask) == n:
            lo_h = max(0, t_idx - 1)
            hi_h = min(n, t_idx + 2)
            # If current AND adjacent frame are held repeats, it's inside a freeze run
            if int(np.sum(held_frame_mask[lo_h:hi_h])) >= 2:
                return True
        return wri_local_motion[t_idx] < 0.055

    def _has_pre_backswing(t_idx: int) -> bool:
        # True bowling circumduction passes behind the shoulder (phi <= -65 deg) within ~260 ms before BR!
        win_lo = max(0, int(math.floor(t_idx - max(3.0, 0.28 * fps))))
        if win_lo >= t_idx:
            return False
        # Check unwrapped drop behind current overhead position (handles slingy & orthodox equally)
        pre_drop = float(phi_use_unwrap[t_idx] - np.min(phi_use_unwrap[win_lo:t_idx]))
        min_phi = float(np.min(phi_cor_r[win_lo:t_idx]))
        return (min_phi <= -60.0) or (pre_drop >= 75.0)

    def _limb_extended_overhead(t_idx: int) -> bool:
        # Rejects McGrath (-46 deg, 0.68 arm_len) and Ambrose (+56 deg, 0.44 arm_len) while passing slingy bowlers
        if arm_r[t_idx, 1] < 0.06:
            return False
        if r_cor_r[t_idx] < max(0.36, 0.72 * max_arm_len):
            return False
        # For orthodox (non-slingy) arm paths, wrist itself must be genuinely overhead (>=0.32 m above shoulder)
        if outward_z_r[t_idx] < 0.34 and arm_r[t_idx, 1] < max(0.32, 0.70 * max_arm_len):
            return False
        if elbow_deg_r[t_idx] < 120.0 or hand_sep_r[t_idx] < 0.24:
            return False
        return True

    def _bracket_extended_overhead(t_idx: int, dphi_pair: float) -> bool:
        # Supports wide 25-30 fps straddles (>+-44 deg) using 3D limb extension + arc-restored midpoint coronal reach
        if _limb_extended_overhead(t_idx) or _limb_extended_overhead(t_idx + 1):
            return True
        ext_ok = any(
            arm_len_r[k] >= 0.75 * max_arm_len and elbow_deg_r[k] >= 120.0 and hand_sep_r[k] >= 0.24
            for k in (t_idx, t_idx + 1)
        )
        if not ext_ok:
            return False
        mid_y = max(0.5 * (float(arm_r[t_idx, 1]) + float(arm_r[t_idx + 1, 1])), 0.0)
        mid_z = max(0.5 * sign_arm * (float(arm_r[t_idx, 2]) + float(arm_r[t_idx + 1, 2])), 0.0)
        cos_half = max(math.cos(math.radians(0.5 * min(dphi_pair, 110.0))), 0.55)
        arc_r_cor = math.hypot(mid_y, mid_z) / cos_half
        return (mid_y >= 0.06) and (arc_r_cor >= max(0.36, 0.72 * max_arm_len))

    # Minimum frames needed before BR so FFC is observable (at least ~45 ms or 2 frames)
    min_br_idx = max(2, int(math.ceil(0.045 * fps)))
    valid_candidates: List[tuple] = []  # (peak_omega, score, br_ff, br_idx, is_crossing)

    # Check both integer frames inside [-28, +32] deg AND 25-30fps bracketing crossings across +8 deg
    for t in range(min_br_idx, n - 1):
        if _is_frozen_around(t):
            continue
        # Case A: Integer frame inside overhead release corridor [-28, +32] deg
        in_corridor = (-28.0 <= phi_cor_r[t] <= 32.0) and _limb_extended_overhead(t)
        # Case B: Fast 25–30 fps sweep straddling +8 deg between t and t+1
        dphi_pair = float(phi_use_unwrap[t + 1] - phi_use_unwrap[t])
        is_bracket = (
            (phi_cor_r[t] <= 8.0 <= phi_cor_r[t + 1])
            and (8.0 <= dphi_pair <= 135.0)
            and _bracket_extended_overhead(t, dphi_pair)
            and (not _is_frozen_around(t + 1))
        )
        if not (in_corridor or is_bracket):
            continue

        # Require genuine forward bowling circumduction speed + pre-release backswing
        local_omega = float(max(arm_omega_dps[t], arm_omega_dps[min(t + 1, n - 1)]))
        if local_omega < 220.0:
            continue
        if not _has_pre_backswing(t + (1 if is_bracket and not in_corridor else 0)):
            continue

        if is_bracket:
            br_ff_c = _linear_zero_crossing(phi_cor_r - 8.0, t)
            prox = 1.0
        else:
            br_ff_c = float(t)
            prox = math.exp(-0.5 * ((phi_cor_r[t] - 8.0) / 16.0) ** 2)

        # Rank valid passes primarily by peak forward circumduction speed (kills 30fps second-pass/celebration trap!)
        vel_norm = min(local_omega / 1200.0, 2.5)
        ext_norm = min(r_cor_r[t] / max_arm_len, 1.0)
        sc = 2.0 * vel_norm + 1.4 * prox + 0.8 * ext_norm
        valid_candidates.append((local_omega, sc, br_ff_c, t, is_bracket))

    if valid_candidates:
        # Group adjacent candidate frames into contiguous overhead passes
        valid_candidates.sort(key=lambda x: x[3])
        passes: List[List[tuple]] = [[valid_candidates[0]]]
        for item in valid_candidates[1:]:
            if item[3] - passes[-1][-1][3] <= max(3, int(round(0.06 * fps))):
                passes[-1].append(item)
            else:
                passes.append([item])

        # Release is the EARLIEST strong pass (RealVideoAudit Q19; independent benchmark: 5% of releases locked onto
        # a second raised arm after the follow-through). A pass is strong when its peak forward speed, capped at a
        # physically possible 3,000 deg/s so a keypoint jump cannot dominate, reaches 40% of the fastest pass and
        # 800 deg/s. Ties within a pass break by the composite score.
        def _peak(p_list: List[tuple]) -> float:
            return min(max(x[0] for x in p_list), RELEASE_PASS_OMEGA_CAP_DPS)

        top_peak = max(_peak(p_list) for p_list in passes)
        strong = [p_list for p_list in passes if _peak(p_list) >= max(800.0, 0.40 * top_peak)] or passes
        best_pass = min(strong, key=lambda p_list: p_list[0][3])
        best_item = max(best_pass, key=lambda x: (1 if x[4] else 0, x[1]))
        _, _, br_ff, br_idx, is_cross = best_item

        if (not is_cross) and 1 <= br_idx < n - 1:
            shifted = phi_cor_r - 8.0
            if shifted[br_idx - 1] <= 0.0 <= shifted[br_idx]:
                br_ff = _linear_zero_crossing(shifted, br_idx - 1)
                is_cross = True
            elif shifted[br_idx] <= 0.0 <= shifted[br_idx + 1]:
                br_ff = _linear_zero_crossing(shifted, br_idx)
                is_cross = True
            else:
                # Parabolic peak on wrist overhead height
                br_ff = _parabolic_peak(r_cor_r, br_idx)

        br_unc_base_ms = math.hypot(2.5 if is_cross else 4.5, (350.0 if is_cross else 500.0) / max(fps, 1.0))
        # Definition spread: the true release can sit anywhere in a 15.3 deg (1 SD) band of arm angle, which the
        # arm sweeps through in RELEASE_ARM_ANGLE_SD_DEG / omega seconds (omega measured here, floored at the
        # 220 deg/s gate so a slow arm never gives an infinite or negative value).
        omega_br = max(abs(float(_interp_frame_1d(arm_omega_dps, br_ff))), 220.0)
        br_def_ms = 1000.0 * RELEASE_ARM_ANGLE_SD_DEG / omega_br
        br_unc_ms = math.hypot(br_unc_base_ms, br_def_ms)
        br_conf = 0.88 if fps >= 100.0 else (0.76 if fps >= 48.0 else 0.62)
        br_method = "overhead_circumduction_crossing" if is_cross else "overhead_circumduction_peak"
        if ball_release is not None:
            sep_ff, sep_sigma_ms = float(ball_release[0]), float(ball_release[1])
            pass_lo = min(x[3] for x in best_pass) - max(2.0, 0.04 * fps)
            pass_hi = max(x[3] for x in best_pass) + max(2.0, 0.06 * fps)
            if pass_lo <= sep_ff <= pass_hi and 0.0 <= sep_ff <= n - 1:
                br_ff = sep_ff
                br_unc_ms = sep_sigma_ms
                br_method = "ball_hand_separation"
                br_conf = 0.9
            else:
                warnings.append(
                    f"Ball separation from the hand (frame {sep_ff:.1f}) did not fall inside the overhead arm "
                    "pass, so release was kept at the arm-angle estimate."
                )
    else:
        # Strict refusal: NO weak fallback! Clip lacks a valid overhead delivery release.
        is_complete = False
        br_idx = max(1, n - 1)
        br_ff = float(br_idx)
        br_conf = 0.0
        br_unc_ms = max(40.0, 1500.0 / max(fps, 1.0))
        br_method = "incomplete_clip_no_overhead_release"
        warnings.append(
            "Incomplete delivery: no valid high-speed overhead bowling-arm release passed sanity gates "
            "(requires extended arm near vertical with pre-release backswing and non-frozen motion). "
            "Delivery metrics and coaching cues are suppressed."
        )

    br_ev = _make_event(br_ff, fps, n, br_conf, br_method, br_unc_ms, source_frame_indices, ft_arr)

    # Tempo (RealVideoAudit Q19): with an uncertain frame rate, search windows and priors follow how fast this arm
    # swung relative to a typical fast bowler, within +-2 sigma of the rate's uncertainty. The measured arm speed
    # scales with the rate used, so the windows stay put in frames when an estimated rate is off.
    tempo = 1.0
    rel = max(float(capture_fps_rel_sigma), 0.0)
    if rel > 0.0 and is_complete:
        q_frames = fastest_quarter_turn_frames(joints_world, smooth_fps=fps)
        if q_frames:
            raw_tempo = TEMPO_REF_ARM_DPS * q_frames / (90.0 * max(fps, 1.0))
            tempo = float(np.clip(raw_tempo, 1.0 / (1.0 + 2.0 * rel), 1.0 + 2.0 * rel))

    # Image-space foot plants (RealVideoAudit F3): 2D foot keypoints need no gravity or field of view.
    plants_2d: Optional[_FootPlants2D] = None
    if joints2d_px is not None and np.asarray(joints2d_px).shape[:2] == (n, 24):
        plants_2d = _FootPlants2D(np.asarray(joints2d_px, dtype=np.float64), fps, is_right, image_motion=camera_moving)

    # 2. FRONT FOOT CONTACT (FFC): repo search prior 108 ms before BR, window [BR - 210 ms, BR - 45 ms] x tempo
    ffc_min = max(1, int(math.floor(br_ff - 0.21 * tempo * fps)))
    ffc_max = max(ffc_min + 1, min(int(math.floor(br_ff - max(1.0, 0.045 * tempo * fps))), n - 2))
    if ffc_max <= ffc_min:
        ffc_min = max(0, int(br_ff) - 3)
        ffc_max = max(ffc_min + 1, int(br_ff) - 1)

    # Front-foot height is the lowest point of the sole, not the ankle joint: on a heel-first landing the ankle
    # reaches its planted height only once the foot has rolled flat (`foot_sole_height`). The flat pitch comes from
    # the 80 ms before release, when the front foot is planted.
    f_y = foot_sole_height(f_ank, f_toe, int(math.floor(br_ff - max(1.0, 0.08 * fps))), int(math.floor(br_ff)) + 1)
    f_vy = np.gradient(f_y) * fps
    f_ay = np.gradient(f_vy) * fps
    f_reach_x = f_ank[:, 0] - pelv[:, 0]

    f_ank_vis_ratio = 1.0
    if joint_in_frame is not None and joint_in_frame.shape[0] == n:
        f_ank_vis_ratio = float(np.mean(joint_in_frame[ffc_min : min(ffc_max + 2, n), f_ank_idx]))
        if f_ank_vis_ratio < 0.40:
            warnings.append(
                f"Front ankle cropped out of frame during FFC window (visibility={f_ank_vis_ratio:.0%}); "
                "FFC timestamp confidence reduced and lower-limb kinematics gated."
            )

    ground_y = float(np.percentile(f_y[ffc_min : min(int(br_ff) + 1, n)], 10))
    thresh_hi = ground_y + 0.035
    thresh_lo = ground_y + 0.010
    candidates = []
    for t in range(ffc_min, min(ffc_max, n - 1)):
        if f_y[t] > thresh_hi >= f_y[t + 1] and f_reach_x[t + 1] > 0.02:
            c_hi = _linear_zero_crossing(f_y - thresh_hi, t)
            # Advance from 3.5 cm descent gate to true ground contact (~1.0 cm) so smooth continuous
            # foot landings aren't biased ~13 ms early (EXP-007 S2/S3)
            c_td = None
            t_search_end = min(ffc_max, t + max(2, int(round(0.035 * fps))))
            for t2 in range(t, min(t_search_end, n - 1)):
                if f_y[t2] > thresh_lo >= f_y[t2 + 1]:
                    c_td = _linear_zero_crossing(f_y - thresh_lo, t2)
                    break
            if c_td is None:
                v_down = max(-float(f_vy[t + 1]), 0.6)
                c_td = min(float(ffc_max), c_hi + min(0.025 / v_down, 0.020) * fps)
            candidates.append(c_td)

    ffc_prior_s = tempo * EVENT_PRIOR_FFC_BR_MS / 1000.0
    ffc_2d = (
        plants_2d.front_plant_onset(br_ff, lo=br_ff - 0.40 * tempo * fps, hi=br_ff - max(1.0, 0.03 * tempo * fps))
        if (plants_2d is not None and is_complete)
        else None
    )
    # The 3D touchdown crossing stays first where it fires (it matched hand-marked landings best on the audit
    # clips); the 2D plant replaces the weak deceleration-peak fallback.
    if candidates:
        target_ffc = br_ff - ffc_prior_s * fps
        ffc_ff = min(candidates, key=lambda c: abs(c - target_ffc))
        ffc_method = "front_foot_ground_touchdown"
        ffc_conf = 0.85 if f_ank_vis_ratio >= 0.40 else 0.28
        ffc_unc_ms = math.hypot(6.5, 600.0 / max(fps, 1.0))
    elif ffc_2d is not None:
        ffc_ff = ffc_2d
        ffc_method = "front_foot_2d_plant_onset"
        ffc_conf = 0.80 if f_ank_vis_ratio >= 0.40 else 0.28
        ffc_unc_ms = math.hypot(8.0, 600.0 / max(fps, 1.0))
    else:
        win = np.arange(ffc_min, min(ffc_max + 1, n))
        h_penalty = np.maximum(f_y[win] - ground_y, 0.0) / 0.10
        decel_bonus = np.maximum(f_ay[win], 0.0) / max(float(np.max(np.abs(f_ay[win]))), 1.0)
        reach_bonus = np.clip(f_reach_x[win] / 0.40, -1.0, 1.5)
        score = decel_bonus + 0.8 * reach_bonus - 1.5 * h_penalty
        best_idx = int(win[int(np.argmax(score))])
        ffc_ff = _parabolic_peak(f_ay, best_idx)
        ffc_method = "front_foot_deceleration_peak"
        ffc_conf = 0.65 if f_ank_vis_ratio >= 0.40 else 0.24
        ffc_unc_ms = math.hypot(11.0, 750.0 / max(fps, 1.0))

    if f_ank_vis_ratio < 0.40:
        ffc_unc_ms *= 1.8

    # Honest boundary / causality clamp flagging (EXP-007 B7)
    ffc_clamped = False
    if ffc_ff >= br_ff - 0.5:
        ffc_ff = max(0.0, br_ff - max(1.0, 0.08 * tempo * fps))
        ffc_clamped = True
    elif ffc_ff <= ffc_min + 0.25 and not candidates and ffc_2d is None:
        ffc_clamped = True

    if ffc_clamped:
        ffc_method += "_boundary_clamped"
        ffc_conf = min(ffc_conf, 0.24)
        ffc_unc_ms = max(ffc_unc_ms * 1.9, 20.0)
        warnings.append(
            f"FFC hit search-window or causality boundary (frame {ffc_ff:.1f}); "
            "FFC-dependent metrics carry degraded confidence."
        )
    if not is_complete:
        ffc_conf = min(ffc_conf, 0.20)
    ffc_ev = _make_event(ffc_ff, fps, n, ffc_conf, ffc_method, ffc_unc_ms, source_frame_indices, ft_arr)

    # 3. UPPER ARM HORIZONTAL (UAH) — strictly inside [FFC, BR)
    uarm_vec = b_elb - b_sho
    uah_start = max(0, int(math.floor(ffc_ff)))
    uah_end = max(uah_start, min(n - 2, int(math.floor(br_ff - 0.25))))
    uah_ev: Optional[EventTimestamp] = None
    if is_complete and uah_end > uah_start:
        for t in range(uah_end, uah_start - 1, -1):
            if uarm_vec[t, 0] < 0.0 and uarm_vec[t, 1] <= 0.0 <= uarm_vec[t + 1, 1]:
                uah_ff = _linear_zero_crossing(uarm_vec[:, 1], t)
                if ffc_ff - 0.25 <= uah_ff < br_ff:
                    uah_ff = max(ffc_ff, uah_ff)
                    uah_ev = _make_event(
                        uah_ff,
                        fps,
                        n,
                        0.85 if fps >= 100.0 else 0.60,
                        "humerus_horizontal_crossing",
                        math.hypot(4.0, 450.0 / max(fps, 1.0)),
                        source_frame_indices,
                        ft_arr,
                    )
                    break
        if uah_ev is None:
            win_slice = slice(uah_start, min(uah_end + 1, n))
            sub_dy = np.abs(uarm_vec[win_slice, 1]) + np.where(uarm_vec[win_slice, 0] < 0.0, 0.0, 0.4)
            if len(sub_dy) > 0 and float(np.min(sub_dy)) < 0.20:
                best_rel = int(np.argmin(sub_dy))
                uah_ff = max(ffc_ff, min(float(uah_start + best_rel), br_ff - 0.25))
                uah_ev = _make_event(
                    uah_ff,
                    fps,
                    n,
                    0.48,
                    "humerus_horizontal_nearest_in_ffc_br",
                    math.hypot(7.0, 600.0 / max(fps, 1.0)),
                    source_frame_indices,
                    ft_arr,
                )

    # 4. BACK FOOT CONTACT (BFC): repo search prior 192 ms before FFC, window [FFC - 360 ms, FFC - 90 ms] x tempo
    bfc_min = max(0, int(math.floor(ffc_ff - 0.36 * tempo * fps)))
    bfc_max = max(bfc_min + 1, min(int(math.floor(ffc_ff - max(1.0, 0.09 * tempo * fps))), n - 2))
    if bfc_max >= int(ffc_ff):
        bfc_max = max(0, int(ffc_ff) - 1)
        bfc_min = max(0, min(bfc_min, bfc_max))

    r_y = r_ank[:, 1]
    r_vy = np.gradient(r_y) * fps
    r_ay = np.gradient(r_vy) * fps

    r_ank_vis_ratio = 1.0
    if joint_in_frame is not None and joint_in_frame.shape[0] == n:
        r_ank_vis_ratio = float(np.mean(joint_in_frame[bfc_min : min(bfc_max + 2, n), r_ank_idx]))
        if r_ank_vis_ratio < 0.40:
            warnings.append(
                f"Rear ankle cropped out of frame during BFC window (visibility={r_ank_vis_ratio:.0%}); "
                "BFC timestamp confidence reduced."
            )

    win_b = np.arange(bfc_min, min(max(bfc_min + 1, bfc_max + 1), n))
    r_ground = float(np.percentile(r_y[win_b], 10))
    r_thresh = r_ground + 0.035
    r_thresh_lo = r_ground + 0.010
    bfc_candidates = []
    for t in range(bfc_min, min(bfc_max, n - 1)):
        if r_y[t] > r_thresh >= r_y[t + 1]:
            # Require genuine aerial descent (foot in swing within 160 ms prior) so ground-level noise can't trigger BFC
            pre_lo = max(0, t - max(2, int(round(0.16 * fps))))
            if float(np.max(r_y[pre_lo : t + 1])) < r_ground + FOOT_SWING_RISE_M:
                continue
            c_hi = _linear_zero_crossing(r_y - r_thresh, t)
            c_td = None
            t_search_end = min(bfc_max, t + max(2, int(round(0.035 * fps))))
            for t2 in range(t, min(t_search_end, n - 1)):
                if r_y[t2] > r_thresh_lo >= r_y[t2 + 1]:
                    c_td = _linear_zero_crossing(r_y - r_thresh_lo, t2)
                    break
            if c_td is None:
                v_down = max(-float(r_vy[t + 1]), 0.6)
                c_td = min(float(bfc_max), c_hi + min(0.025 / v_down, 0.020) * fps)
            bfc_candidates.append(c_td)

    stride_prior_s = tempo * EVENT_PRIOR_STRIDE_MS / 1000.0
    bfc_2d = (
        plants_2d.rear_plant_onset(ffc_ff, lo=ffc_ff - 0.45 * tempo * fps, hi=ffc_ff - max(1.0, 0.05 * tempo * fps))
        if (plants_2d is not None and is_complete)
        else None
    )
    if bfc_candidates:
        # BFC is the first frame the back foot touches the ground. A planted foot whose ankle bobs back over the 3.5 cm
        # gate (heel lift, roll, keypoint noise) makes later touchdowns of the same landing; only a return to swing
        # height starts a new landing. The stride prior chooses between landings, and BFC is the landing's first
        # touchdown.
        landings: List[List[float]] = [[bfc_candidates[0]]]
        for c_td in bfc_candidates[1:]:
            a, b = int(math.ceil(landings[-1][-1])), int(math.floor(c_td))
            if b > a and float(np.max(r_y[a : b + 1])) >= r_ground + FOOT_SWING_RISE_M:
                landings.append([c_td])
            else:
                landings[-1].append(c_td)
        target_bfc = ffc_ff - stride_prior_s * fps
        bfc_ff = min((landing[0] for landing in landings), key=lambda c: abs(c - target_bfc))
        bfc_conf = 0.85 if r_ank_vis_ratio >= 0.40 else 0.28
        bfc_method = "rear_foot_ground_touchdown"
        bfc_unc_ms = math.hypot(10.5, 700.0 / max(fps, 1.0))
    elif bfc_2d is not None:
        bfc_ff = bfc_2d
        bfc_conf = 0.80 if r_ank_vis_ratio >= 0.40 else 0.28
        bfc_method = "rear_foot_2d_plant_onset"
        bfc_unc_ms = math.hypot(10.0, 650.0 / max(fps, 1.0))
    else:
        b_height_score = -((r_y[win_b] - r_ground) / 0.06)
        b_vel_score = -np.abs(r_vy[win_b]) / max(float(np.max(np.abs(r_vy[win_b]))), 0.5)
        b_decel_score = np.maximum(r_ay[win_b], 0.0) / max(float(np.max(np.abs(r_ay[win_b]))), 1.0)
        b_total = 2.0 * b_height_score + 0.6 * b_vel_score + 0.5 * b_decel_score
        bfc_best = int(win_b[int(np.argmax(b_total))])
        bfc_ff = _parabolic_peak(-r_y, bfc_best)
        bfc_conf = (0.76 if (r_y[bfc_best] - ground_y) < 0.08 else 0.52) if r_ank_vis_ratio >= 0.40 else 0.24
        bfc_method = "rear_ankle_ground_minimum"
        bfc_unc_ms = math.hypot(14.5, 850.0 / max(fps, 1.0))

    if r_ank_vis_ratio < 0.40:
        bfc_unc_ms *= 1.8

    bfc_clamped = False
    if bfc_ff >= ffc_ff - 0.5:
        bfc_ff = max(0.0, ffc_ff - 1.0)
        bfc_clamped = True
    elif (bfc_ff <= bfc_min + 0.25 or bfc_ff >= bfc_max - 0.25) and not bfc_candidates and bfc_2d is None:
        bfc_clamped = True
    if bfc_clamped:
        bfc_method += "_boundary_clamped"
        bfc_conf = min(bfc_conf, 0.24)
        bfc_unc_ms = max(bfc_unc_ms * 1.9, 25.0)
        warnings.append(
            f"BFC landed on search-window boundary (frame {bfc_ff:.1f}); "
            "BFC-dependent metrics carry degraded confidence."
        )
    if not is_complete:
        bfc_conf = min(bfc_conf, 0.20)
    bfc_ev = _make_event(bfc_ff, fps, n, bfc_conf, bfc_method, bfc_unc_ms, source_frame_indices, ft_arr)

    # 5. FOLLOW-THROUGH PEAK (FT)
    ft_start = min(n - 1, int(math.ceil(br_ff + max(1.0, 0.04 * fps))))
    ft_end = min(n - 1, int(math.ceil(br_ff + 0.25 * fps)))
    ft_ev: Optional[EventTimestamp] = None
    if is_complete and ft_end > ft_start:
        neck = j[:, JOINT_IDX["neck"]]
        trunk_fwd_x = neck[ft_start : ft_end + 1, 0] - pelv[ft_start : ft_end + 1, 0]
        ft_idx = ft_start + int(np.argmax(trunk_fwd_x))
        ft_ev = _make_event(
            float(ft_idx),
            fps,
            n,
            0.72,
            "post_release_trunk_flexion_peak",
            math.hypot(8.0, 600.0 / max(fps, 1.0)),
            source_frame_indices,
            ft_arr,
        )

    stride_ms = max((ffc_ev.timestamp_s - bfc_ev.timestamp_s) * 1000.0, 1.0)
    ffc_br_ms = max((br_ev.timestamp_s - ffc_ev.timestamp_s) * 1000.0, 1.0)

    # Tightened kinematic time-scale sanity check aligned with Felton et al. (2019): 192+-31 ms, 103+-11 ms
    if is_complete and (ffc_br_ms > 180.0 or stride_ms > 340.0):
        warnings.append(
            f"Atypical delivery duration (stride={stride_ms:.0f} ms, FFC->BR={ffc_br_ms:.0f} ms vs "
            "Felton 2019 means 192/103 ms) suggests clip may be slow-motion playback; pass --capture-fps."
        )
    elif is_complete and (ffc_br_ms < 50.0 or stride_ms < 85.0):
        warnings.append(
            f"Unusually compressed delivery duration (stride={stride_ms:.0f} ms, FFC->BR={ffc_br_ms:.0f} ms); "
            "verify --capture-fps is not overestimated."
        )

    return DeliveryEvents(
        runup_start_frame=max(0, bfc_ev.frame_idx - int(round(0.35 * fps))),
        bfc=bfc_ev,
        ffc=ffc_ev,
        uah=uah_ev,
        br=br_ev,
        ft_peak=ft_ev,
        delivery_stride_duration_ms=round(stride_ms, 1),
        ffc_to_br_duration_ms=round(ffc_br_ms, 1),
        is_complete_delivery=is_complete,
        event_warnings=warnings,
    )
