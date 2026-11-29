"""Simulated ball flight for the synthetic behind-the-bowler sample.

The sample shows a ball that the anchor method (stage2_ball_flight) can measure, so the studio's
first run has a Ball tab with a real interval. The flight here is the ground truth that measurement
is tested against:

- Release: the ball centre at the release event (wrist plus a hand offset), at a chosen speed.
- Flight: gravity plus quadratic drag for a 0.156 kg, 72 mm ball, Cd 0.45, air 1.2 kg/m^3.
- Bounce: the launch direction is solved so the ball centre comes down to Y = ball radius at a known
  point on a good length. The contact point is directly below it.
- Carry: after the bounce the ball keeps a fixed share of its horizontal speed and rebounds with a
  fixed restitution, then flies on under the same forces.

Pitch frame: +X down the pitch from the bowler's stumps, +Y up, +Z to the bowler's right.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, Optional, Tuple

import numpy as np

BALL_MASS_KG = 0.156
BALL_DIAMETER_M = 0.072
BALL_RADIUS_M = BALL_DIAMETER_M / 2.0
DRAG_COEFFICIENT = 0.45
AIR_DENSITY_KG_M3 = 1.2
GRAVITY_M_S2 = 9.81
# Bounce model of the simulation (its own constants, independent of the measurement's sigma model)
BOUNCE_RESTITUTION = 0.50
BOUNCE_HORIZONTAL_RETENTION = 0.88
STEP_S = 1.0 / 4800.0


def _drag_k() -> float:
    """k in a = -k |v| v (per metre)."""
    return AIR_DENSITY_KG_M3 * DRAG_COEFFICIENT * math.pi * BALL_RADIUS_M**2 / (2.0 * BALL_MASS_KG)


def _rk4_step(p: Tuple[float, float, float], v: Tuple[float, float, float], h: float, k: float):
    def acc(vx: float, vy: float, vz: float) -> Tuple[float, float, float]:
        s = math.sqrt(vx * vx + vy * vy + vz * vz)
        return -k * s * vx, -k * s * vy - GRAVITY_M_S2, -k * s * vz

    vx, vy, vz = v
    a1 = acc(vx, vy, vz)
    v2 = (vx + 0.5 * h * a1[0], vy + 0.5 * h * a1[1], vz + 0.5 * h * a1[2])
    a2 = acc(*v2)
    v3 = (vx + 0.5 * h * a2[0], vy + 0.5 * h * a2[1], vz + 0.5 * h * a2[2])
    a3 = acc(*v3)
    v4 = (vx + h * a3[0], vy + h * a3[1], vz + h * a3[2])
    a4 = acc(*v4)
    p_new = tuple(p[i] + (h / 6.0) * (v[i] + 2.0 * v2[i] + 2.0 * v3[i] + v4[i]) for i in range(3))
    v_new = tuple(v[i] + (h / 6.0) * (a1[i] + 2.0 * a2[i] + 2.0 * a3[i] + a4[i]) for i in range(3))
    return p_new, v_new


def _fly_to_ground(p0: np.ndarray, v0: np.ndarray, max_s: float = 3.0):
    """Integrate until the ball centre reaches Y = radius. Returns (times, positions, contact t, p, v)."""
    k = _drag_k()
    p = tuple(float(x) for x in p0)
    v = tuple(float(x) for x in v0)
    ts, ps = [0.0], [p]
    t = 0.0
    while t < max_s:
        p_n, v_n = _rk4_step(p, v, STEP_S, k)
        if p_n[1] <= BALL_RADIUS_M and v_n[1] < 0.0:
            w = (p[1] - BALL_RADIUS_M) / max(p[1] - p_n[1], 1e-12)
            pc = tuple(p[i] + w * (p_n[i] - p[i]) for i in range(3))
            vc = tuple(v[i] + w * (v_n[i] - v[i]) for i in range(3))
            tc = t + w * STEP_S
            ts.append(tc)
            ps.append(pc)
            return np.asarray(ts), np.asarray(ps), tc, np.asarray(pc), np.asarray(vc)
        p, v, t = p_n, v_n, t + STEP_S
        ts.append(t)
        ps.append(p)
    raise ValueError("The simulated ball never came down to the pitch.")


def _fly_for(p0: np.ndarray, v0: np.ndarray, duration_s: float):
    k = _drag_k()
    p = tuple(float(x) for x in p0)
    v = tuple(float(x) for x in v0)
    ts, ps = [0.0], [p]
    t = 0.0
    while t < duration_s:
        p, v = _rk4_step(p, v, STEP_S, k)
        t += STEP_S
        ts.append(t)
        ps.append(p)
    return np.asarray(ts), np.asarray(ps)


@dataclass(frozen=True)
class SimulatedBall:
    release_point_m: np.ndarray
    release_velocity_mps: np.ndarray
    release_time_s: float
    bounce_centre_m: np.ndarray  # ball centre at contact (Y = radius)
    bounce_time_s: float
    pitch_length_m: float
    times_s: np.ndarray = field(repr=False)  # absolute clip times of the dense samples
    positions_m: np.ndarray = field(repr=False)

    @property
    def release_speed_kmh(self) -> float:
        return float(np.linalg.norm(self.release_velocity_mps)) * 3.6

    @property
    def length_from_stumps_m(self) -> float:
        return self.pitch_length_m - float(self.bounce_centre_m[0])

    @property
    def line_from_middle_m(self) -> float:
        return float(self.bounce_centre_m[2])

    def position_at(self, t_s: float) -> Optional[np.ndarray]:
        """Ball centre at clip time `t_s`, or None before release or after the simulated carry."""
        if t_s < self.release_time_s or t_s > float(self.times_s[-1]):
            return None
        return np.array([np.interp(t_s, self.times_s, self.positions_m[:, i]) for i in range(3)])

    def positions_at_frames(self, fps: float, n_frames: int) -> np.ndarray:
        """(n_frames, 3) ball centre per analysis frame (frame i at i / fps); NaN while the ball is in the hand."""
        out = np.full((n_frames, 3), np.nan, dtype=np.float64)
        for i in range(n_frames):
            p = self.position_at(i / fps)
            if p is not None:
                out[i] = p
        return out

    def bounce_frame(self, fps: float) -> int:
        return int(round(self.bounce_time_s * fps))

    def truth(self, fps: float) -> Dict[str, Any]:
        """The values a correct measurement must cover, for the sample's metadata."""
        return {
            "release_speed_kmh": round(self.release_speed_kmh, 2),
            "release_point_m": [round(float(v), 4) for v in self.release_point_m],
            "release_time_s": round(self.release_time_s, 5),
            "bounce_point_m": [round(float(self.bounce_centre_m[0]), 4), 0.0, round(float(self.bounce_centre_m[2]), 4)],
            "bounce_time_s": round(self.bounce_time_s, 5),
            "bounce_frame": self.bounce_frame(fps),
            "length_from_stumps_m": round(self.length_from_stumps_m, 3),
            "line_from_middle_m": round(self.line_from_middle_m, 3),
            "pitch_length_m": self.pitch_length_m,
            "model": (
                "Gravity plus quadratic drag (0.156 kg, 72 mm, Cd 0.45, air 1.2 kg/m3); bounce with restitution "
                f"{BOUNCE_RESTITUTION} and horizontal retention {BOUNCE_HORIZONTAL_RETENTION}."
            ),
        }


def simulate_ball_flight(
    release_point_m: np.ndarray,
    release_time_s: float,
    release_speed_kmh: float,
    bounce_x_m: float,
    bounce_z_m: float,
    pitch_length_m: float = 20.12,
    end_time_s: Optional[float] = None,
) -> SimulatedBall:
    """Solve the launch direction that lands the ball at (bounce_x_m, bounce_z_m) at the given release speed.

    Two unknowns (launch elevation and heading) against two targets (landing X and Z), solved with a
    finite-difference Newton iteration. The carry after the bounce runs until `end_time_s` (clip time).
    """
    r = np.asarray(release_point_m, dtype=np.float64)
    speed = float(release_speed_kmh) / 3.6
    if not (r[1] > BALL_RADIUS_M and bounce_x_m > r[0]):
        raise ValueError("Release must be above the pitch and short of the bounce point.")
    target = np.array([bounce_x_m, bounce_z_m])

    def velocity(angles: np.ndarray) -> np.ndarray:
        el, hd = float(angles[0]), float(angles[1])
        return speed * np.array([math.cos(el) * math.cos(hd), math.sin(el), math.cos(el) * math.sin(hd)])

    def landing(angles: np.ndarray) -> np.ndarray:
        _, _, _, pc, _ = _fly_to_ground(r, velocity(angles))
        return np.array([pc[0], pc[2]])

    dx, dz = bounce_x_m - r[0], bounce_z_m - r[2]
    flat = math.hypot(dx, dz)
    angles = np.array([-math.atan2(r[1], flat) * 0.5, math.atan2(dz, dx)])
    for _ in range(25):
        f0 = landing(angles)
        res = f0 - target
        if float(np.linalg.norm(res)) < 1e-4:
            break
        jac = np.zeros((2, 2))
        for j in range(2):
            d = np.zeros(2)
            d[j] = 1e-5
            jac[:, j] = (landing(angles + d) - f0) / 1e-5
        angles = angles - np.linalg.solve(jac, res)
    else:
        raise ValueError("Could not find a launch direction that reaches the bounce point.")

    v0 = velocity(angles)
    ts1, ps1, tc, pc, vc = _fly_to_ground(r, v0)
    v_after = np.array([vc[0] * BOUNCE_HORIZONTAL_RETENTION, -vc[1] * BOUNCE_RESTITUTION, vc[2] * BOUNCE_HORIZONTAL_RETENTION])
    carry_s = max(0.0, (end_time_s - (release_time_s + tc)) if end_time_s is not None else 0.25) + STEP_S
    ts2, ps2 = _fly_for(pc, v_after, carry_s)
    times = np.concatenate([ts1, tc + ts2[1:]]) + float(release_time_s)
    positions = np.vstack([ps1, ps2[1:]])
    return SimulatedBall(
        release_point_m=r,
        release_velocity_mps=v0,
        release_time_s=float(release_time_s),
        bounce_centre_m=pc,
        bounce_time_s=float(release_time_s) + tc,
        pitch_length_m=float(pitch_length_m),
        times_s=times,
        positions_m=positions,
    )


def release_ball_centre(joints_world_m: np.ndarray, release_frame: float, wrist_idx: int, hand_idx: int, offset_m: float = 0.10) -> np.ndarray:
    """Ball centre at a fractional release frame: wrist plus `offset_m` along the wrist-to-hand direction."""
    n = joints_world_m.shape[0]
    f = float(np.clip(release_frame, 0.0, n - 1))
    i0 = int(math.floor(f))
    i1 = min(i0 + 1, n - 1)
    w = f - i0
    wri = (1.0 - w) * joints_world_m[i0, wrist_idx] + w * joints_world_m[i1, wrist_idx]
    han = (1.0 - w) * joints_world_m[i0, hand_idx] + w * joints_world_m[i1, hand_idx]
    d = han - wri
    nrm = float(np.linalg.norm(d))
    return wri + (offset_m * d / nrm if nrm > 1e-6 else 0.0)
