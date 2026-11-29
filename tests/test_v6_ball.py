"""Studio v6 ball analytics (spec 11.3): anchor-method speed, line, length, refusals and the suggestion chain."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Optional, Tuple

import numpy as np
import pytest

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.schemas import (
    BowlingArm,
    CameraViewClass,
    DeliveryEvents,
    EventTimestamp,
    PitchCalibration,
    VideoAudit,
)
from bowling_biomech.stage2_ball_flight import (
    BALL_RADIUS_M,
    CD_NOMINAL,
    HAND_TO_BALL_OFFSET_M,
    ANKLE_PLANE_HEIGHT_M,
    Camera,
    PoseTrack,
    analyse_ball,
    frame_time_s,
    integrate_flight,
    length_zone_for_interval,
    solve_release_velocity,
    suggest_ball_track,
    timestamps_usable,
)

REPO = Path(__file__).resolve().parents[1]
STEYN_CLIP = REPO / "data" / "public_clips" / "uiZN5FHWjJk.mp4"
WIDTH, HEIGHT = 1920, 1080


def _look_at_calibration(
    cam_pos: Tuple[float, float, float],
    target: Tuple[float, float, float],
    *,
    focal: float = 1600.0,
    view: CameraViewClass = CameraViewClass.REAR_BEHIND_BOWLER,
    method: str = "mcc_law7_pnp",
    panning: bool = False,
    pitch_length_m: float = 20.12,
) -> PitchCalibration:
    c = np.asarray(cam_pos, dtype=np.float64)
    fwd = np.asarray(target, dtype=np.float64) - c
    fwd /= np.linalg.norm(fwd)
    up = np.array([0.0, 1.0, 0.0])
    right = np.cross(fwd, up)
    right /= np.linalg.norm(right)
    down = np.cross(fwd, right)
    R = np.vstack([right, down, fwd])  # world -> OpenCV camera (+X right, +Y down, +Z forward)
    t = -R @ c
    K = [[focal, 0.0, WIDTH / 2.0], [0.0, focal, HEIGHT / 2.0], [0.0, 0.0, 1.0]]
    return PitchCalibration(
        method=method,
        camera_matrix_K=K,
        rotation_matrix_R=R.tolist(),
        translation_t=t.tolist(),
        camera_position_world_m=c.tolist(),
        azimuth_deg=0.0,
        elevation_deg=5.0,
        reprojection_error_px=0.8,
        view_class=view,
        is_metric_calibrated=not panning,
        is_intrinsics_calibrated=method not in ("motion_gravity_self_cal", "fallback_uncalibrated"),
        is_panning_camera=panning,
        heading_sigma_deg=1.0,
        gravity_sigma_deg=1.0,
        pitch_length_m=pitch_length_m,
        focal_sigma_rel=0.01,
    )


def _event(frame: float, fps: float, unc_ms: float = 4.0) -> EventTimestamp:
    return EventTimestamp(
        frame_float=frame,
        frame_idx=int(round(frame)),
        timestamp_s=frame / fps,
        timing_uncertainty_ms=unc_ms,
        confidence=0.9,
        detection_method="synthetic",
    )


def _audit(fps: float, n: int, **kw) -> VideoAudit:
    return VideoAudit(
        video_path="synthetic:ball",
        width=WIDTH,
        height=HEIGHT,
        fps=fps,
        num_frames=n,
        duration_s=n / fps,
        median_laplacian_var=200.0,
        blur_grade="crisp",
        fps_grade="slow_mo_120" if fps >= 100 else "medium_60",
        est_arm_deg_per_frame=2300.0 / fps,
        est_ball_m_per_frame=38.89 / fps,
        **kw,
    )


class Flight:
    """An analytic delivery: known release point, velocity, drag, and the bounce it produces."""

    def __init__(
        self,
        *,
        fps: float = 120.0,
        speed_kmh: float = 135.0,
        release_m: Tuple[float, float, float] = (0.6, 2.2, -0.3),
        target_xz: Tuple[float, float] = (13.0, 0.25),
        arm: BowlingArm = BowlingArm.RIGHT,
        bounce_frame: int = 100,
        cal: Optional[PitchCalibration] = None,
        cd: float = CD_NOMINAL,
        pose_depth_scale: float = 1.0,
        pan_deg_per_frame: float = 0.0,
    ) -> None:
        self.fps = fps
        self.arm = arm
        self.cal = cal or _look_at_calibration((-6.0, 2.2, 0.0), (12.0, 0.0, 0.0))
        self.cam = Camera.from_calibration(self.cal)
        # Monocular pose is wrong in absolute depth: the stored 3D pose is the truth times this factor (2D exact).
        self.pose_depth_scale = pose_depth_scale
        # A verified panning camera: frame f is the calibrated camera turned by pan * (f - n/2) degrees.
        self.pan_deg_per_frame = pan_deg_per_frame
        self.release = np.asarray(release_m, dtype=np.float64)
        # Aim: pick the launch so that a drag-free shot would pass over the target; then integrate with drag.
        v = speed_kmh / 3.6
        d = np.array([target_xz[0] - release_m[0], 0.0, target_xz[1] - release_m[2]])
        d_h = d / np.linalg.norm(d)
        elev = -math.radians(4.0)
        self.v0 = v * np.array([d_h[0] * math.cos(elev), math.sin(elev), d_h[2] * math.cos(elev)])
        # Find the time the ball centre reaches Y = radius
        lo, hi = 0.05, 2.0
        for _ in range(60):
            mid = 0.5 * (lo + hi)
            p, _ = integrate_flight(self.release, self.v0, mid, cd)
            if p[1] > BALL_RADIUS_M:
                lo = mid
            else:
                hi = mid
        self.flight_s = 0.5 * (lo + hi)
        self.bounce_center, _ = integrate_flight(self.release, self.v0, self.flight_s, cd)
        self.bounce_frame = bounce_frame
        self.release_frame = bounce_frame - self.flight_s * fps
        self.n = bounce_frame + 20
        self.track = self._track()
        self.events = DeliveryEvents(
            bfc=_event(self.release_frame - 30, fps),
            ffc=_event(self.release_frame - 12, fps),
            br=_event(self.release_frame, fps),
            delivery_stride_duration_ms=150.0,
            ffc_to_br_duration_ms=100.0,
        )

    def cam_at(self, f: int) -> Camera:
        if not self.pan_deg_per_frame:
            return self.cam
        # A phone following the bowler turns and tilts: the pan rotates about a slanted camera axis.
        a = math.radians(self.pan_deg_per_frame * (f - self.n / 2.0))
        axis = np.array([0.6, 0.8, 0.0])
        Kx = np.array([[0.0, -axis[2], axis[1]], [axis[2], 0.0, -axis[0]], [-axis[1], axis[0], 0.0]])
        R_pan = np.eye(3) + math.sin(a) * Kx + (1.0 - math.cos(a)) * (Kx @ Kx)
        return Camera(K=self.cam.K, R=R_pan @ self.cam.R, t=R_pan @ self.cam.t)

    def camera_poses(self):
        if not self.pan_deg_per_frame:
            return None
        return {f: (self.cam_at(f).R, self.cam_at(f).t) for f in range(self.n)}

    def _track(self) -> PoseTrack:
        n = self.n
        j3d_w = np.zeros((n, 24, 3))
        s = "r" if self.arm == BowlingArm.RIGHT else "l"
        o = "l" if self.arm == BowlingArm.RIGHT else "r"
        hand_dir = np.array([0.6, -0.8, 0.0])
        hand_dir /= np.linalg.norm(hand_dir)
        wrist_rel = self.release - HAND_TO_BALL_OFFSET_M * hand_dir
        hand_speed = 20.0  # wrist moves forward through release
        for f in range(n):
            dt = (f - self.release_frame) / self.fps
            wrist = wrist_rel + np.array([hand_speed * dt, 0.0, 0.0])
            j3d_w[f, JOINT_IDX[f"{s}wri"]] = wrist
            j3d_w[f, JOINT_IDX[f"{s}han"]] = wrist + 0.08 * hand_dir
            j3d_w[f, JOINT_IDX[f"{s}elb"]] = wrist - 0.25 * hand_dir
            j3d_w[f, JOINT_IDX[f"{o}ank"]] = np.array([0.4, ANKLE_PLANE_HEIGHT_M, -0.1])
            for j in range(24):
                if not np.any(j3d_w[f, j]):
                    j3d_w[f, j] = np.array([0.0, 1.0, 0.0])
        j3d_c = np.stack([np.einsum("ij,kj->ki", self.cam_at(f).R, j3d_w[f]) + self.cam_at(f).t for f in range(n)])
        uvw = np.einsum("ij,nkj->nki", self.cam.K, j3d_c)
        j2d = uvw[..., :2] / uvw[..., 2:3]
        return PoseTrack(joints2d_px=j2d, joints3d_cam_m=j3d_c * self.pose_depth_scale, joint_unc_m=np.full((n, 24), 0.03))

    @property
    def true_speed_kmh(self) -> float:
        return float(np.linalg.norm(self.v0)) * 3.6

    def tap(self) -> Tuple[float, float]:
        uv = self.cam_at(self.bounce_frame).project(self.bounce_center)
        assert uv is not None
        return float(uv[0]), float(uv[1])

    def analyse(self, **kw):
        args = dict(
            cal=self.cal,
            audit=_audit(self.fps, self.n),
            events=self.events,
            arm=self.arm,
            track=self.track,
            bounce_frame=self.bounce_frame,
            bounce_px=self.tap(),
            camera_poses=self.camera_poses(),
        )
        args.update(kw)
        return analyse_ball(**args)


def test_boundary_solve_recovers_launch_velocity():
    r = np.array([0.5, 2.2, 0.0])
    v0 = np.array([37.0, -1.5, 0.4])
    p, _ = integrate_flight(r, v0, 0.42, 0.45)
    v_hat, _, _ = solve_release_velocity(r, p, 0.42, 0.45)
    assert np.allclose(v_hat, v0, atol=1e-3)


def test_analytic_flight_recovered_within_sigma():
    fl = Flight(fps=120.0, speed_kmh=135.0)
    ball = fl.analyse()
    assert ball.status == "measured"
    sp = ball.speed_kmh
    assert not sp.suppressed
    true = float(np.linalg.norm(fl.v0)) * 3.6
    assert sp.ci_low <= true <= sp.ci_high
    assert abs(sp.value - true) <= 1.96 * sp.sigma_total
    assert sp.sigma_total < 8.0
    # Drag correction: release speed sits above the plain average speed.
    av = ball.avg_speed_kmh
    assert not av.suppressed and av.value < sp.value
    # Length and line from the batter's stumps and the middle-stump line
    L = fl.cal.pitch_length_m
    assert abs(ball.length_from_stumps_m.value - (L - fl.bounce_center[0])) < 0.05
    assert abs(ball.line_from_middle_m.value - fl.bounce_center[2]) < 0.02
    assert ball.bounce_world_m is not None
    assert ball.anchors is not None and ball.anchors.release_source == "pose_event"
    assert "drag corrected" in ball.method_note


def test_analytic_flight_with_off_nominal_drag_stays_inside_interval():
    for cd in (0.40, 0.50):
        fl = Flight(fps=240.0, speed_kmh=120.0, cd=cd, bounce_frame=200)
        sp = fl.analyse().speed_kmh
        true = float(np.linalg.norm(fl.v0)) * 3.6
        assert not sp.suppressed
        assert sp.ci_low <= true <= sp.ci_high


def test_user_release_frame_is_used():
    fl = Flight()
    ball = fl.analyse(release_frame=fl.release_frame)
    assert ball.anchors.release_source == "user"
    assert ball.status == "measured"
    assert "your chosen frame" in ball.method_note


def _assert_refused(ball, words: str) -> None:
    assert ball.status == "refused"
    assert ball.refusal_reason and words in ball.refusal_reason
    assert ball.unlock_hint
    for m in (ball.speed_kmh, ball.avg_speed_kmh, ball.length_from_stumps_m, ball.line_from_middle_m):
        assert m.suppressed and m.value is None and m.suppression_reason


def test_refuses_when_uncalibrated():
    fl = Flight()
    cal = fl.cal.model_copy(update={"method": "motion_gravity_self_cal"})
    _assert_refused(fl.analyse(cal=cal), "not calibrated")


def test_refuses_when_camera_moves():
    fl = Flight()
    cal = fl.cal.model_copy(update={"is_panning_camera": True, "is_metric_calibrated": False})
    _assert_refused(fl.analyse(cal=cal), "camera moved")


def test_refuses_side_on_view():
    fl = Flight()
    cal = fl.cal.model_copy(update={"view_class": CameraViewClass.SIDE_ON_RIGHT})
    _assert_refused(fl.analyse(cal=cal), "behind the bowler or behind the batter")


def test_refuses_bounce_before_release():
    fl = Flight()
    _assert_refused(fl.analyse(bounce_frame=int(fl.release_frame) - 1), "at or before the release")


def test_refuses_tap_behind_batters_stumps_and_above_horizon():
    fl = Flight()
    far = fl.cam.project(np.array([21.5, BALL_RADIUS_M, 0.0]))
    _assert_refused(fl.analyse(bounce_px=(float(far[0]), float(far[1]))), "behind the batter's stumps")
    _assert_refused(fl.analyse(bounce_px=(960.0, 5.0)), "above the horizon")


def test_held_frames_suppress_speed_but_keep_position():
    fl = Flight()
    held = np.zeros(fl.n, dtype=bool)
    held[int(fl.release_frame) + 5] = True
    ball = fl.analyse(held_mask=held)
    assert ball.speed_kmh.suppressed and "repeated copies" in ball.speed_kmh.suppression_reason
    assert ball.avg_speed_kmh.suppressed
    assert not ball.length_from_stumps_m.suppressed
    assert ball.unlock_hint
    ball_tb = fl.analyse(audit=_audit(fl.fps, fl.n, timebase_unreliable=True))
    assert ball_tb.speed_kmh.suppressed


def test_sigma_above_8_kmh_suppresses_speed():
    # 25 fps from a low, distant camera: frame timing and bounce-height ambiguity dominate.
    cal = _look_at_calibration((-25.0, 1.4, 0.0), (12.0, 0.0, 0.0), focal=9000.0)
    fl = Flight(fps=25.0, bounce_frame=40, cal=cal)
    ball = fl.analyse()
    sp = ball.speed_kmh
    assert sp.suppressed and "8 km/h" in sp.suppression_reason
    assert ball.unlock_hint


def test_implausible_speed_suppressed():
    fl = Flight(speed_kmh=135.0)
    # Same tap, but a bounce frame far too soon after release: several hundred km/h.
    fast = fl.analyse(bounce_frame=int(fl.release_frame) + 10)
    assert fast.speed_kmh.suppressed
    assert "outside 40 to 170 km/h" in fast.speed_kmh.suppression_reason
    assert fast.unlock_hint


def test_k_mismatch_refuses_speed_but_keeps_position():
    fl = Flight()
    cal = fl.cal.model_copy(update={"k_consistent_with_pose": False})
    ball = fl.analyse(cal=cal)
    assert ball.speed_kmh.suppressed and ball.avg_speed_kmh.suppressed
    assert not ball.length_from_stumps_m.suppressed and not ball.line_from_middle_m.suppressed
    assert ball.unlock_hint


def test_intervals_include_literature_floor():
    ball = Flight(fps=240.0, bounce_frame=200).analyse()
    assert ball.length_from_stumps_m.sigma_total >= 0.47
    assert ball.line_from_middle_m.sigma_total >= 0.05
    assert ball.speed_kmh.sigma_total >= 2.7
    assert "accuracy floor" in ball.speed_kmh.interval_basis
    assert ball.speed_kmh.sigma_floor == pytest.approx(2.7)
    assert ball.speed_kmh.sigma_random is not None and ball.speed_kmh.sigma_random < ball.speed_kmh.sigma_total


def test_length_zone_only_when_interval_fits_one_zone():
    assert length_zone_for_interval(6.2, 7.6) == "good"
    assert length_zone_for_interval(0.1, 1.9) == "yorker"
    assert length_zone_for_interval(10.5, 14.0) == "short"
    assert length_zone_for_interval(5.5, 6.5) is None
    assert length_zone_for_interval(7.9, 8.2) is None
    assert length_zone_for_interval(None, 3.0) is None
    fl = Flight()
    ball = fl.analyse()
    lm = ball.length_from_stumps_m
    assert ball.length_zone == length_zone_for_interval(lm.ci_low, lm.ci_high)


@pytest.mark.parametrize("arm", [BowlingArm.RIGHT, BowlingArm.LEFT])
def test_line_and_length_signs_do_not_depend_on_bowling_arm(arm):
    # A ball pitching to the bowler's right (+Z) reads positive for both arms; to the left, negative.
    right = Flight(arm=arm, release_m=(0.6, 2.2, 0.3 if arm == BowlingArm.LEFT else -0.3), target_xz=(13.0, 0.4)).analyse()
    left = Flight(arm=arm, release_m=(0.6, 2.2, 0.3 if arm == BowlingArm.LEFT else -0.3), target_xz=(13.0, -0.6)).analyse()
    assert right.line_from_middle_m.value > 0.0
    assert left.line_from_middle_m.value < 0.0
    for b in (right, left):
        assert 0.0 < b.length_from_stumps_m.value < 10.0  # measured from the batter's stumps, not the bowler's
        assert b.speed_kmh.joints == [("r" if arm == BowlingArm.RIGHT else "l") + "wri"]


def test_junior_pitch_length_moves_length():
    cal = _look_at_calibration((-6.0, 2.2, 0.0), (12.0, 0.0, 0.0), pitch_length_m=17.68)
    ball = Flight(cal=cal, target_xz=(11.0, 0.0)).analyse()
    assert ball.pitch_length_m == pytest.approx(17.68)
    assert ball.length_from_stumps_m.value == pytest.approx(17.68 - ball.bounce_world_m[0], abs=0.01)


# ---------------------------------------------------------------------------------------------
# Release anchor and timing path (review P2-28, P2-21, P2-22, P1-3)
# ---------------------------------------------------------------------------------------------


def test_ground_anchor_rescales_wrong_pose_depth_exactly():
    # The pose model's depth is 15% too far. The planted-foot anchor must undo it: on noise-free input the
    # release-speed point estimate is within 0.5 km/h (the literature floor in the interval cannot hide a bias).
    for scale in (1.15, 0.87):
        fl = Flight(fps=120.0, speed_kmh=135.0, pose_depth_scale=scale)
        ball = fl.analyse()
        assert "anchored to the planted front foot" in ball.method_note
        assert abs(ball.speed_kmh.value - fl.true_speed_kmh) < 0.5, (scale, ball.speed_kmh.value, fl.true_speed_kmh)


def test_frame_timestamps_are_used_when_consistent_and_ignored_when_stale():
    fl = Flight(fps=120.0, speed_kmh=135.0)
    good = [i / 120.0 for i in range(fl.n)]
    ball = fl.analyse(audit=_audit(fl.fps, fl.n, frame_times_s=good, timestamps_source="pts"))
    assert abs(ball.speed_kmh.value - fl.true_speed_kmh) < 0.5
    # A slow-motion clip first read at 60 fps, then corrected to 120 fps: PTS still at the old rate.
    stale = [i / 60.0 for i in range(fl.n)]
    audit = _audit(fl.fps, fl.n, frame_times_s=stale, timestamps_source="pts")
    assert not timestamps_usable(audit) and frame_time_s(audit, 12.0) == pytest.approx(0.1)
    ball = fl.analyse(audit=audit)
    assert abs(ball.speed_kmh.value - fl.true_speed_kmh) < 0.5
    # A variable-rate clip whose timestamps cannot be trusted has no flight time at all.
    vfr = fl.analyse(audit=_audit(fl.fps, fl.n, frame_times_s=stale, is_vfr=True))
    assert vfr.speed_kmh.suppressed and "no usable frame timestamps" in vfr.speed_kmh.suppression_reason


def test_panning_camera_uses_each_planted_frame_camera_and_carries_pan_sigma():
    fl = Flight(fps=120.0, speed_kmh=135.0, pose_depth_scale=1.15, pan_deg_per_frame=0.4)
    ball = fl.analyse()
    assert ball.status == "measured" and not ball.speed_kmh.suppressed
    # The planted-foot frames are 12 frames (about 5 degrees of pan) before release: using the release-frame
    # camera for them would bias the depth anchor. With each frame's own camera the estimate stays exact.
    assert abs(ball.speed_kmh.value - fl.true_speed_kmh) < 0.5, (ball.speed_kmh.value, fl.true_speed_kmh)
    # The pan-angle error between frames is a sigma term of its own: it grows with the heading sigma, which
    # nothing else in the ball chain reads, and it is absent on a static camera.
    shaky = fl.analyse(cal=fl.cal.model_copy(update={"heading_sigma_deg": 2.0}))
    assert shaky.speed_kmh.sigma_total > ball.speed_kmh.sigma_total
    very = fl.analyse(cal=fl.cal.model_copy(update={"heading_sigma_deg": 4.0}))
    assert very.speed_kmh.suppressed and "camera's turn" in very.speed_kmh.suppression_reason and very.unlock_hint
    still = Flight(fps=120.0, speed_kmh=135.0, pose_depth_scale=1.15)
    assert still.analyse(cal=still.cal.model_copy(update={"heading_sigma_deg": 4.0})).speed_kmh.sigma_total == pytest.approx(
        still.analyse().speed_kmh.sigma_total)


def test_nan_pose_inputs_refuse_or_stay_finite():
    fl = Flight()
    wri = JOINT_IDX["rwri"]
    r0 = int(math.floor(fl.release_frame))
    bad = fl.track.joints3d_cam_m.copy()
    bad[r0 : r0 + 2, wri, 2] = np.nan
    t_nan = PoseTrack(joints2d_px=fl.track.joints2d_px, joints3d_cam_m=bad, joint_unc_m=fl.track.joint_unc_m)
    _assert_refused(fl.analyse(track=t_nan), "not tracked at release")
    # One NaN ankle depth among the planted frames must not poison the median depth scale; NaN joint
    # uncertainties fall back to a conservative value instead of a NaN or a too-narrow sigma.
    bad2 = fl.track.joints3d_cam_m.copy()
    bad2[int(fl.events.ffc.frame_idx) + 2, JOINT_IDX["lank"], 2] = np.nan
    unc = fl.track.joint_unc_m.copy()
    unc[:, wri] = np.nan
    ball = fl.analyse(track=PoseTrack(joints2d_px=fl.track.joints2d_px, joints3d_cam_m=bad2, joint_unc_m=unc))
    assert ball.status == "measured" and "anchored to the planted front foot" in ball.method_note
    sp = ball.speed_kmh
    assert all(math.isfinite(v) for v in (sp.value, sp.ci_low, sp.ci_high, sp.sigma_total))
    assert abs(sp.value - fl.true_speed_kmh) < 1.0


def test_dual_sync_refuses_nan_score_and_ignores_nan_wrist_sigma():
    import dataclasses

    from bowling_biomech.stage2_dual_sync_fusion import DualSyncResult, _extract_sync_signals_1khz, assess_sync_quality

    ok_sync = DualSyncResult(offset_b_minus_a_s=0.0, sync_score=0.9, y_vel_ncc=0.9, omega_ncc=0.9, audio_ncc=None,
                             overlap_start_a_s=0.0, overlap_end_a_s=1.5, overlap_duration_s=1.5)
    assert assess_sync_quality(ok_sync)[0]
    nan_sync = dataclasses.replace(ok_sync, sync_score=float("nan"))
    ok, reason = assess_sync_quality(nan_sync)
    assert not ok and "could not be compared" in reason
    t = np.arange(60) / 60.0
    joints = np.zeros((60, 24, 3))
    joints[:, :, 0] = np.sin(2 * np.pi * 1.3 * t)[:, None] * np.linspace(0.2, 1.0, 24)[None, :]
    joints[:, :, 1] = 1.0 + np.cos(2 * np.pi * 0.9 * t)[:, None] * np.linspace(0.1, 0.6, 24)[None, :]
    unc = np.full((60, 24), 0.03)
    unc[10, :] = np.nan
    _, yv, om = _extract_sync_signals_1khz(joints, 60.0, BowlingArm.RIGHT, unc)
    assert np.all(np.isfinite(om)) and np.all(np.isfinite(yv))


# ---------------------------------------------------------------------------------------------
# Suggestion chain on the real Steyn clip (raw frames 73 to 85, hand-found centroids)
# ---------------------------------------------------------------------------------------------

STEYN_REFERENCE = {
    73: (1022, 56),
    74: (991, 107),
    75: (959, 156),
    76: (930, 206),
    79: (879, 309),
    80: (856, 360),
    81: (830, 411),
    82: (809, 464),
    83: (785, 516),
    85: (765, 569),
}


@pytest.mark.skipif(not STEYN_CLIP.exists(), reason="Steyn sample clip not present (gitignored)")
def test_candidate_chain_follows_steyn_ball():
    # Stage 0 drops the regular pulldown repeats (every 6th frame from raw 30: 72, 78, 84, ...)
    src = [i for i in range(60, 100) if (i - 30) % 6 != 0]
    rel_raw = 72.3  # pose release (EXP-007 audit); raw 72 is a repeat of 71
    release_frame = src.index(71) + (rel_raw - 71.0) / 2.0
    res = suggest_ball_track(
        STEYN_CLIP,
        src,
        release_frame,
        (1055.0, 100.0),  # bowling wrist at release from the GPU pose run
        fps=25.0,
        cal=None,
    )
    found = {src[c["frame"]]: (c["x"], c["y"]) for c in res["candidates"]}
    matched = [f for f, (x, y) in STEYN_REFERENCE.items() if f in found and math.hypot(found[f][0] - x, found[f][1] - y) <= 12.0]
    assert len(matched) >= 8, (found, matched)
    for f in found:
        assert f >= 73
    sb = res["suggested_bounce"]
    assert sb is not None and src[sb["frame"]] > 85  # the ball is still airborne at raw 85
    assert "confirm" in res["note"]
