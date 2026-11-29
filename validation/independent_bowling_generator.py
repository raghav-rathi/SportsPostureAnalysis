"""Independent parametric fast-bowling generator for `run_independent_benchmark.py` (spec 11.6, N19, N20).

This module shares no code or formulas with the extractor (`stage3_*`, `stage2_event_spotting`) or with
`synthetic_ground_truth.py`. The body is a 24-joint SMPL-ordered skeleton placed by forward kinematics:

  - Segment lengths are fractions of stature (Drillis & Contini 1966 body-segment proportions).
  - The pelvis follows a run-up at constant speed, decelerates through the delivery stride and drifts sideways
    after release. Its height is set by the planted leg (inverse kinematics on a two-link leg), so the knee
    angle of the front leg follows its own parameter trajectory exactly while the foot stays planted.
  - Pelvis and shoulder lines are horizontal unit vectors built from transverse alignment angles (Portus
    convention: 180 = side-on, 270 = front-on); the pelvis line also tilts by the pelvic drop angle.
  - The trunk direction is solved in closed form (a quadratic) so its pitch-frame forward lean and its side
    bend relative to the hip line equal their parameters.
  - The bowling upper arm turns through a circumduction angle trajectory (release arm angle varied from -10 to
    +32 degrees) with a small abduction, then comes down and is raised a second time (appeal or celebration).

Ground truth is computed from the generator's own state at the true event times (the parameter targets, or
closed-form geometry of the noise-free skeleton). The extractor never sees clean joints.

Pose-like errors (applied in `corrupt_like_a_pose_model`): limb-length bias, per-joint camera-frame bias,
anisotropic AR(1) noise with a random depth/image-plane ratio, a depth error common to all joints, occasional
left-right label swaps, and a calibration rotation error. The per-joint uncertainty handed to the pipeline
describes only the random per-frame noise, misstated by a random factor, as a real pose model would.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Tuple

import numpy as np
from scipy.interpolate import PchipInterpolator

JOINTS = [
    "pelv", "lhip", "rhip", "spi1", "lkne", "rkne", "spi2", "lank",
    "rank", "spi3", "ltoe", "rtoe", "neck", "lcla", "rcla", "head",
    "lsho", "rsho", "lelb", "relb", "lwri", "rwri", "lhan", "rhan",
]
J = {name: i for i, name in enumerate(JOINTS)}

# Drillis & Contini (1966) segment lengths as fractions of stature.
THIGH = 0.245
SHANK = 0.246
ANKLE_HEIGHT = 0.039
FOOT = 0.152
HIP_WIDTH = 0.191
SHOULDER_WIDTH = 0.259
UPPER_ARM = 0.186
FOREARM = 0.146
HAND = 0.108
TRUNK = 0.288  # hip-joint centre height 0.530 to shoulder height 0.818
HEAD = 0.130


@dataclass
class TrialParams:
    fps: float
    right_arm: bool
    stature_m: float
    t_bfc: float
    t_ffc: float
    t_br: float
    v_run: float
    v_ffc: float
    v_br: float
    v_ft: float
    drift_deg: float
    rear_plant_offset_m: float
    rear_knee_bfc_flex_deg: float
    plant_angle_deg: float
    knee_flex_ffc_deg: float
    knee_flex_mid_deg: float
    knee_flex_br_deg: float
    pelvis_align_bfc_deg: float
    pelvis_align_br_deg: float
    shoulder_align_bfc_deg: float
    shoulder_align_br_deg: float
    counter_rotation_deg: float
    pelvic_drop_ffc_deg: float
    trunk_lean_ffc_deg: float
    trunk_lean_br_deg: float
    side_bend_ffc_deg: float
    side_bend_br_deg: float
    arm_delay_ffc_deg: float
    arm_bfc_extra_deg: float
    release_arm_angle_deg: float
    arm_abduction_deg: float
    elbow_flex_deg: float
    second_raise_delay_s: float
    nb_arm_elev_ffc_deg: float
    duration_s: float = 0.0


def sample_params(rng: np.random.Generator, fps: float, right_arm: bool) -> TrialParams:
    t_bfc = float(rng.uniform(0.65, 0.80))
    t_ffc = t_bfc + float(rng.uniform(0.16, 0.24))  # Felton et al. 2019: 192 +- 31 ms
    t_br = t_ffc + float(rng.uniform(0.09, 0.125))  # Felton et al. 2019: 103 +- 11 ms
    v_run = float(rng.uniform(4.2, 6.5))
    v_ffc = v_run * float(rng.uniform(0.80, 0.95))
    v_br = v_ffc * float(rng.uniform(0.60, 0.80))
    k_ffc = float(rng.uniform(8.0, 30.0))
    k_br = float(rng.uniform(2.0, 45.0))
    pa_bfc = float(rng.uniform(190.0, 240.0))
    sep_bfc = float(rng.uniform(-10.0, 30.0))
    p = TrialParams(
        fps=fps,
        right_arm=right_arm,
        stature_m=float(rng.uniform(1.70, 1.95)),
        t_bfc=t_bfc,
        t_ffc=t_ffc,
        t_br=t_br,
        v_run=v_run,
        v_ffc=v_ffc,
        v_br=v_br,
        v_ft=v_br * float(rng.uniform(0.7, 0.9)),
        drift_deg=float(rng.uniform(-15.0, 15.0)),
        rear_plant_offset_m=float(rng.uniform(-0.05, 0.10)),
        rear_knee_bfc_flex_deg=float(rng.uniform(25.0, 45.0)),
        plant_angle_deg=float(rng.uniform(24.0, 38.0)),
        knee_flex_ffc_deg=k_ffc,
        knee_flex_mid_deg=max(k_ffc, k_br) + float(rng.uniform(0.0, 15.0)),
        knee_flex_br_deg=k_br,
        pelvis_align_bfc_deg=pa_bfc,
        pelvis_align_br_deg=float(rng.uniform(275.0, 300.0)),
        shoulder_align_bfc_deg=pa_bfc - sep_bfc,
        shoulder_align_br_deg=float(rng.uniform(295.0, 325.0)),
        counter_rotation_deg=float(rng.uniform(5.0, 40.0)),
        pelvic_drop_ffc_deg=float(rng.uniform(-6.0, 12.0)),
        trunk_lean_ffc_deg=float(rng.uniform(-8.0, 10.0)),
        trunk_lean_br_deg=float(rng.uniform(25.0, 55.0)),
        side_bend_ffc_deg=float(rng.uniform(-5.0, 15.0)),
        side_bend_br_deg=float(rng.uniform(20.0, 45.0)),
        arm_delay_ffc_deg=float(rng.uniform(115.0, 150.0)),
        arm_bfc_extra_deg=float(rng.uniform(10.0, 25.0)),
        release_arm_angle_deg=float(rng.uniform(-10.0, 32.0)),
        arm_abduction_deg=float(rng.uniform(5.0, 15.0)),
        elbow_flex_deg=float(rng.uniform(5.0, 20.0)),
        second_raise_delay_s=float(rng.uniform(0.50, 0.70)),
        nb_arm_elev_ffc_deg=float(rng.uniform(20.0, 70.0)),
    )
    p.duration_s = t_br + 1.15
    return p


@dataclass
class GeneratedDelivery:
    params: TrialParams
    times: np.ndarray            # (T,)
    joints_world: np.ndarray     # (T, 24, 3) clean
    truth: Dict[str, float]
    event_frames: Dict[str, float] = field(default_factory=dict)


def _unit(v: np.ndarray) -> np.ndarray:
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def _line_dir(align_deg: np.ndarray, side: float) -> np.ndarray:
    """Horizontal unit vector from the front to the rear hip (or shoulder) for a transverse alignment angle."""
    a = np.radians(np.asarray(align_deg, dtype=np.float64) - 270.0)
    return np.stack([np.sin(a), np.zeros_like(a), side * np.cos(a)], axis=-1)


def _two_link_knee(hip: np.ndarray, ankle: np.ndarray, l1: float, l2: float) -> Tuple[np.ndarray, np.ndarray]:
    """Knee position for a two-link leg (knee pointing forward, +X). Returns (knee, ankle_reachable)."""
    d_vec = ankle - hip
    d = np.linalg.norm(d_vec, axis=-1, keepdims=True)
    d_max = 0.999 * (l1 + l2)
    ankle_r = np.where(d > d_max, hip + d_vec / np.maximum(d, 1e-12) * d_max, ankle)
    d_vec = ankle_r - hip
    d = np.minimum(np.linalg.norm(d_vec, axis=-1, keepdims=True), d_max)
    e = d_vec / np.maximum(d, 1e-12)
    fwd = np.zeros_like(e)
    fwd[..., 0] = 1.0
    n = fwd - np.sum(fwd * e, axis=-1, keepdims=True) * e
    n = _unit(n)
    cos_a = np.clip((l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d), -1.0, 1.0)
    sin_a = np.sqrt(1.0 - cos_a * cos_a)
    knee = hip + l1 * (cos_a * e + sin_a * n)
    return knee, ankle_r


def _knee_internal_deg(d: float, l1: float, l2: float) -> float:
    c = (l1 * l1 + l2 * l2 - d * d) / (2.0 * l1 * l2)
    return float(math.degrees(math.acos(max(-1.0, min(1.0, c)))))


def _trunk_direction(lean_deg: float, bend_deg: float, hip_line: np.ndarray, sign_arm: float) -> np.ndarray:
    """Unit trunk vector with pitch-frame forward lean `lean_deg` and side bend `bend_deg` against `hip_line`.

    `hip_line` is the unit vector from the left to the right hip. Side bend is defined (as published for the
    product metric) as asin(-sign_arm * u . hip_line). Solved in closed form; if the requested bend is not
    reachable at this lean and hip orientation, the closest reachable direction is returned.
    """
    tl = math.tan(math.radians(lean_deg))
    a = hip_line[0] * tl + hip_line[1]
    b = hip_line[2]
    s = -sign_arm * math.sin(math.radians(bend_deg))
    q = tl * tl + 1.0
    # (a + b w)^2 = s^2 (q + w^2) with sign(a + b w) = sign(s)
    A = b * b - s * s
    B = 2.0 * a * b
    C = a * a - s * s * q
    roots: List[float] = []
    if abs(A) < 1e-12:
        if abs(B) > 1e-12:
            roots = [-C / B]
    else:
        disc = B * B - 4.0 * A * C
        if disc >= 0.0:
            r = math.sqrt(disc)
            roots = [(-B + r) / (2.0 * A), (-B - r) / (2.0 * A)]
    good = [w for w in roots if (a + b * w) * s >= 0.0 and abs(w) < 5.0]
    w = min(good, key=abs) if good else 0.0
    return _unit(np.array([tl, 1.0, w]))


def generate_delivery(p: TrialParams) -> GeneratedDelivery:
    H = p.stature_m
    side = 1.0 if p.right_arm else -1.0  # bowling side along +Z (bowler's right for a right-arm bowler)
    l_th, l_sh = THIGH * H, SHANK * H
    ank_h = ANKLE_HEIGHT * H
    n = int(math.floor(p.duration_s * p.fps)) + 1
    t = np.arange(n, dtype=np.float64) / p.fps

    # ---- pelvis horizontal path (fine grid, then sampled) ----
    tf = np.arange(0.0, p.duration_s + 0.002, 0.001)
    speed = np.interp(tf, [0.0, p.t_bfc, p.t_ffc, p.t_br, p.t_br + 0.15], [p.v_run, p.v_run, p.v_ffc, p.v_br, p.v_ft])
    d_rad = math.radians(p.drift_deg)
    dir_x = np.where(tf < p.t_br, 1.0, math.cos(d_rad))
    dir_z = np.where(tf < p.t_br, 0.0, -side * math.sin(d_rad))
    x_f = np.concatenate([[0.0], np.cumsum(0.5 * (speed[1:] * dir_x[1:] + speed[:-1] * dir_x[:-1]) * 0.001)])
    z_f = np.concatenate([[0.0], np.cumsum(0.5 * (speed[1:] * dir_z[1:] + speed[:-1] * dir_z[:-1]) * 0.001)])

    def px(tt):
        return np.interp(tt, tf, x_f)

    def pz(tt):
        return np.interp(tt, tf, z_f)

    # ---- transverse alignments and pelvic drop ----
    def pelvis_align(tt):
        return np.interp(tt, [0.0, p.t_bfc, p.t_br, p.t_br + 0.3, p.duration_s],
                         [p.pelvis_align_bfc_deg, p.pelvis_align_bfc_deg, p.pelvis_align_br_deg,
                          p.pelvis_align_br_deg + 15.0, p.pelvis_align_br_deg + 15.0])

    def shoulder_align(tt):
        tt = np.asarray(tt, dtype=np.float64)
        base = np.interp(tt, [0.0, p.t_ffc, p.t_br, p.t_br + 0.3, p.duration_s],
                         [p.shoulder_align_bfc_deg, p.shoulder_align_bfc_deg, p.shoulder_align_br_deg,
                          p.shoulder_align_br_deg + 20.0, p.shoulder_align_br_deg + 20.0])
        ph = np.clip((tt - p.t_bfc) / (p.t_ffc - p.t_bfc), 0.0, 1.0)
        return base - p.counter_rotation_deg * np.sin(math.pi * ph) ** 2

    def pelvic_drop(tt):
        return np.interp(tt, [0.0, p.t_bfc, p.t_ffc, p.t_br, p.duration_s],
                         [0.0, 0.0, p.pelvic_drop_ffc_deg, 0.5 * p.pelvic_drop_ffc_deg, 0.0])

    def hips_offsets(tt):
        """(front_hip - P, rear_hip - P) for the pelvis frame at times tt."""
        h = _line_dir(pelvis_align(tt), side)
        dr = np.radians(pelvic_drop(tt))[..., None]
        rear = 0.5 * HIP_WIDTH * H * (np.cos(dr) * h + np.sin(dr) * np.array([0.0, 1.0, 0.0]))
        return -rear, rear

    # ---- feet plants (ankle joint positions) ----
    front_off_bfc, rear_off_bfc = hips_offsets(np.array([p.t_bfc]))
    x_rear_hip_bfc = px(p.t_bfc) + rear_off_bfc[0, 0]
    x_r = x_rear_hip_bfc + p.rear_plant_offset_m
    z_r = pz(p.t_bfc) + rear_off_bfc[0, 2]
    d_rear = math.sqrt(l_th**2 + l_sh**2 - 2 * l_th * l_sh * math.cos(math.radians(180.0 - p.rear_knee_bfc_flex_deg)))
    dx_r = x_rear_hip_bfc - x_r
    y_bfc = ank_h + math.sqrt(max(d_rear**2 - dx_r**2, 0.25 * d_rear**2)) - rear_off_bfc[0, 1]

    front_off_ffc, rear_off_ffc = hips_offsets(np.array([p.t_ffc]))
    d_front_ffc = math.sqrt(l_th**2 + l_sh**2 - 2 * l_th * l_sh * math.cos(math.radians(180.0 - p.knee_flex_ffc_deg)))
    gam = math.radians(p.plant_angle_deg)
    x_front_hip_ffc = px(p.t_ffc) + front_off_ffc[0, 0]
    x_f_plant = x_front_hip_ffc + d_front_ffc * math.sin(gam)
    z_f_plant = pz(p.t_ffc) + front_off_ffc[0, 2]
    y_ffc = ank_h + d_front_ffc * math.cos(gam) - front_off_ffc[0, 1]

    # ---- pelvis height ----
    y_run = ank_h + 0.93 * (l_th + l_sh)
    knee_traj = PchipInterpolator(
        [p.t_ffc, 0.5 * (p.t_ffc + p.t_br), p.t_br, p.t_br + 0.3],
        [p.knee_flex_ffc_deg, p.knee_flex_mid_deg, p.knee_flex_br_deg, p.knee_flex_br_deg + 5.0],
    )
    pre = PchipInterpolator(
        [0.0, p.t_bfc - 0.30, p.t_bfc - 0.12, p.t_bfc, p.t_ffc],
        [y_run, y_run, y_run + 0.04, y_bfc, y_ffc],
    )
    t_stance_end = p.t_br + 0.30

    def pelvis_y(tt):
        tt = np.asarray(tt, dtype=np.float64)
        y = pre(np.clip(tt, 0.0, p.t_ffc))
        in_st = (tt >= p.t_ffc) & (tt <= t_stance_end)
        if np.any(in_st):
            ts = tt[in_st]
            fo, _ = hips_offsets(ts)
            hx = px(ts) + fo[:, 0] - x_f_plant
            hz = pz(ts) + fo[:, 2] - z_f_plant
            dk = np.sqrt(l_th**2 + l_sh**2 - 2 * l_th * l_sh * np.cos(np.radians(180.0 - knee_traj(ts))))
            vert = np.sqrt(np.maximum(dk**2 - hx**2 - hz**2, (0.3 * dk) ** 2))
            y[in_st] = ank_h + vert - fo[:, 1]
        after = tt > t_stance_end
        if np.any(after):
            y[after] = pelvis_y(np.array([t_stance_end]))[0]
        return y

    P = np.stack([px(t), pelvis_y(t), pz(t)], axis=-1)
    front_off, rear_off = hips_offsets(t)
    front_hip = P + front_off
    rear_hip = P + rear_off

    # ---- ankle trajectories from plant intervals ----
    def foot_path(plants: List[Tuple[float, float, float, float]]) -> np.ndarray:
        """plants: (t_on, t_off, x, z) in time order. Swing arcs between plants (12 cm clearance)."""
        out = np.zeros((n, 3))
        for i, ti in enumerate(t):
            done = False
            for k, (t_on, t_off, x0, z0) in enumerate(plants):
                if t_on <= ti <= t_off:
                    out[i] = (x0, ank_h, z0)
                    done = True
                    break
                if k + 1 < len(plants) and t_off < ti < plants[k + 1][0]:
                    x1, z1 = plants[k + 1][2], plants[k + 1][3]
                    s = (ti - t_off) / (plants[k + 1][0] - t_off)
                    sm = s * s * (3 - 2 * s)
                    out[i] = (x0 + (x1 - x0) * sm, ank_h + 0.12 * H / 1.8 * math.sin(math.pi * s), z0 + (z1 - z0) * sm)
                    done = True
                    break
            if not done:
                if ti < plants[0][0]:
                    out[i] = (plants[0][2] - (plants[0][0] - ti) * p.v_run * 2.0, ank_h + 0.05, plants[0][3])
                else:
                    out[i] = (plants[-1][2], ank_h, plants[-1][3])
        return out

    step = 0.5 * (p.t_ffc - p.t_bfc) + 0.1
    rear_plants = [
        (p.t_bfc - 2 * step, p.t_bfc - 2 * step + 0.10, px(p.t_bfc - 2 * step) + 0.05, z_r),
        (p.t_bfc, p.t_bfc + 0.07, x_r, z_r),
        (p.t_br + 0.35, p.duration_s + 1.0, x_f_plant + 0.9, z_f_plant + side * 0.2),
    ]
    front_plants = [
        (p.t_bfc - step, p.t_bfc - step + 0.10, px(p.t_bfc - step) + 0.05, z_f_plant),
        (p.t_ffc, t_stance_end, x_f_plant, z_f_plant),
        (t_stance_end + 0.35, p.duration_s + 1.0, x_f_plant + 1.6, z_f_plant - side * 0.1),
    ]
    rear_ank_t = foot_path(rear_plants)
    front_ank_t = foot_path(front_plants)
    front_knee, front_ank = _two_link_knee(front_hip, front_ank_t, l_th, l_sh)
    rear_knee, rear_ank = _two_link_knee(rear_hip, rear_ank_t, l_th, l_sh)
    fwd = np.array([1.0, 0.0, 0.0])
    front_toe = front_ank + FOOT * H * 0.8 * fwd - np.array([0.0, ank_h * 0.9, 0.0])
    rear_toe = rear_ank + FOOT * H * 0.8 * fwd - np.array([0.0, ank_h * 0.9, 0.0])

    # ---- trunk ----
    lean = np.interp(t, [0.0, p.t_bfc, p.t_ffc, p.t_br, p.t_br + 0.3, p.duration_s],
                     [5.0, -5.0, p.trunk_lean_ffc_deg, p.trunk_lean_br_deg, p.trunk_lean_br_deg + 15.0,
                      p.trunk_lean_br_deg + 15.0])
    bend = np.interp(t, [0.0, p.t_bfc, p.t_ffc, p.t_br, p.t_br + 0.3, p.duration_s],
                     [0.0, 0.0, p.side_bend_ffc_deg, p.side_bend_br_deg, p.side_bend_br_deg * 0.6,
                      p.side_bend_br_deg * 0.6])
    lhip = np.where(p.right_arm, front_hip.T, rear_hip.T).T
    rhip = np.where(p.right_arm, rear_hip.T, front_hip.T).T
    hip_line = _unit(rhip - lhip)
    u = np.stack([_trunk_direction(lean[i], bend[i], hip_line[i], side) for i in range(n)])
    neck = P + TRUNK * H * u
    head = neck + HEAD * H * u
    spi = [P + f * TRUNK * H * u for f in (0.25, 0.5, 0.75)]

    sh_line = _line_dir(shoulder_align(t), side)
    sho_base = neck - 0.02 * H * np.array([0.0, 1.0, 0.0])
    rear_sho = sho_base + 0.5 * SHOULDER_WIDTH * H * sh_line  # bowling shoulder
    front_sho = sho_base - 0.5 * SHOULDER_WIDTH * H * sh_line
    rear_cla = neck + 0.2 * SHOULDER_WIDTH * H * sh_line
    front_cla = neck - 0.2 * SHOULDER_WIDTH * H * sh_line

    # ---- bowling arm ----
    phi_bfc = -p.arm_delay_ffc_deg - p.arm_bfc_extra_deg
    t2 = p.t_br + p.second_raise_delay_s
    phi_knots_t = [0.0, p.t_bfc - 0.30, p.t_bfc, p.t_ffc, p.t_br, p.t_br + 0.12, p.t_br + 0.30, t2, t2 + 0.16,
                   p.duration_s + 0.01]
    phi_knots_v = [-140.0, -160.0, phi_bfc, -p.arm_delay_ffc_deg, p.release_arm_angle_deg, 110.0, 172.0, 175.0,
                   -5.0, -8.0]
    phi_fn = PchipInterpolator(phi_knots_t, phi_knots_v)
    dphi_fn = phi_fn.derivative()
    phi = np.radians(phi_fn(t))
    kap = math.radians(p.arm_abduction_deg)
    v_ua = np.stack([math.cos(kap) * np.sin(phi), math.cos(kap) * np.cos(phi), np.full(n, side * math.sin(kap))], axis=-1)
    elbow = rear_sho + UPPER_ARM * H * v_ua
    # Forearm: rotate the upper-arm direction forward by the elbow flexion inside the circumduction plane
    ef = math.radians(p.elbow_flex_deg)
    phi_fa = phi + ef
    v_fa = np.stack([math.cos(kap) * np.sin(phi_fa), math.cos(kap) * np.cos(phi_fa), np.full(n, side * math.sin(kap))], axis=-1)
    wrist = elbow + FOREARM * H * v_fa
    hand = wrist + 0.5 * HAND * H * v_fa

    # ---- non-bowling arm ----
    eps = np.radians(np.interp(t, [0.0, p.t_bfc, p.t_ffc, p.t_br, p.t_br + 0.3, p.duration_s],
                               [-40.0, 30.0, p.nb_arm_elev_ffc_deg, -55.0, -70.0, -70.0]))
    az_nb = math.radians(25.0)
    v_nb = np.stack([np.cos(eps) * math.cos(az_nb), np.sin(eps), -side * np.cos(eps) * math.sin(az_nb)], axis=-1)
    nb_elbow = front_sho + UPPER_ARM * H * v_nb
    nb_wrist = nb_elbow + FOREARM * H * v_nb
    nb_hand = nb_wrist + 0.5 * HAND * H * v_nb

    jw = np.zeros((n, 24, 3))
    left_is_front = p.right_arm
    jw[:, J["pelv"]] = P
    jw[:, J["lhip"]] = lhip
    jw[:, J["rhip"]] = rhip
    jw[:, J["spi1"]], jw[:, J["spi2"]], jw[:, J["spi3"]] = spi
    jw[:, J["neck"]] = neck
    jw[:, J["head"]] = head
    leg_f = (front_knee, front_ank, front_toe)
    leg_r = (rear_knee, rear_ank, rear_toe)
    for (kn, an, to), pre_s in ((leg_f, "l" if left_is_front else "r"), (leg_r, "r" if left_is_front else "l")):
        jw[:, J[pre_s + "kne"]] = kn
        jw[:, J[pre_s + "ank"]] = an
        jw[:, J[pre_s + "toe"]] = to
    b, f = ("r", "l") if p.right_arm else ("l", "r")
    jw[:, J[b + "sho"]], jw[:, J[f + "sho"]] = rear_sho, front_sho
    jw[:, J[b + "cla"]], jw[:, J[f + "cla"]] = rear_cla, front_cla
    jw[:, J[b + "elb"]], jw[:, J[b + "wri"]], jw[:, J[b + "han"]] = elbow, wrist, hand
    jw[:, J[f + "elb"]], jw[:, J[f + "wri"]], jw[:, J[f + "han"]] = nb_elbow, nb_wrist, nb_hand

    # ---- ground truth from the generator's own state at the true event times ----
    def at(arr: np.ndarray, tt: float) -> np.ndarray:
        fi = tt * p.fps
        i0 = int(math.floor(fi))
        a = fi - i0
        i1 = min(i0 + 1, n - 1)
        return (1 - a) * arr[i0] + a * arr[i1]

    def exact_front_knee(tt: float) -> float:
        fo, _ = hips_offsets(np.array([tt]))
        hip = np.array([px(tt) + fo[0, 0], pelvis_y(np.array([tt]))[0] + fo[0, 1], pz(tt) + fo[0, 2]])
        ank = np.array([x_f_plant, ank_h, z_f_plant])
        return _knee_internal_deg(float(np.linalg.norm(hip - ank)), l_th, l_sh)

    def exact_trunk(tt: float) -> Tuple[float, float]:
        fo, ro = hips_offsets(np.array([tt]))
        lh, rh = (fo[0], ro[0]) if p.right_arm else (ro[0], fo[0])
        m = _unit(rh - lh)
        lean_t = float(np.interp(tt, t, lean))
        bend_t = float(np.interp(tt, t, bend))
        uu = _trunk_direction(lean_t, bend_t, m, side)
        return (math.degrees(math.atan2(uu[0], uu[1])), math.degrees(math.asin(np.clip(-side * float(uu @ m), -1, 1))))

    dense = np.linspace(p.t_bfc, p.t_br, 2001)
    knee_ffc = exact_front_knee(p.t_ffc)
    knee_br = exact_front_knee(p.t_br)
    lean_ffc, bend_ffc = exact_trunk(p.t_ffc)
    lean_br, bend_br = exact_trunk(p.t_br)
    sh_dense = shoulder_align(np.linspace(p.t_bfc, p.t_ffc, 2001))
    dense_ffc_br = np.linspace(p.t_ffc, p.t_br + 0.02, 2001)
    omega_dense = math.cos(kap) * np.abs(dphi_fn(dense_ffc_br))

    # rear hip angle at BFC: angle between the trunk (pelvis->neck) and the rear thigh (hip->knee)
    trunk_bfc = at(neck, p.t_bfc) - at(P, p.t_bfc)
    rh_bfc = at(rear_hip, p.t_bfc)
    rk_bfc, _ = _two_link_knee(rh_bfc[None], np.array([[x_r, ank_h, z_r]]), l_th, l_sh)
    thigh_bfc = rk_bfc[0] - rh_bfc
    rear_hip_angle = math.degrees(math.acos(np.clip(float(_unit(trunk_bfc) @ _unit(thigh_bfc)), -1.0, 1.0)))

    sho_vec = _unit(at(v_ua, p.t_br))
    truth = {
        "front_knee_ffc_deg": knee_ffc,
        "front_knee_br_deg": knee_br,
        "front_knee_change_deg": knee_br - knee_ffc,
        "trunk_flexion_ffc_deg": lean_ffc,
        "trunk_flexion_br_deg": lean_br,
        "trunk_flexion_delta_deg": lean_br - lean_ffc,
        "thorax_lat_flex_ffc_deg": bend_ffc,
        "thorax_lat_flex_br_deg": bend_br,
        "pelvis_alignment_bfc_deg": p.pelvis_align_bfc_deg,
        "shoulder_alignment_bfc_deg": p.shoulder_align_bfc_deg,
        "hip_shoulder_sep_bfc_deg": p.pelvis_align_bfc_deg - p.shoulder_align_bfc_deg,
        "shoulder_counter_rotation_deg": float(p.shoulder_align_bfc_deg - np.min(sh_dense)),
        "max_hip_shoulder_sep_deg": float(np.max(pelvis_align(dense) - shoulder_align(dense))),
        "delayed_arm_ffc_deg": p.arm_delay_ffc_deg,
        "rear_hip_bfc_deg": rear_hip_angle,
        "pelvic_drop_ffc_deg": p.pelvic_drop_ffc_deg,
        "non_bowling_arm_elev_ffc_deg": p.nb_arm_elev_ffc_deg,
        "peak_arm_angular_vel_dps": float(np.max(omega_dense)),
        "runup_speed_mps": p.v_run,
        "stride_length_pct_stature": 100.0 * (x_f_plant - x_r) / H,
        "release_height_m": float(at(wrist, p.t_br)[1]),
        "follow_through_drift_deg": p.drift_deg,
        "release_arm_angle_deg": float(math.degrees(math.atan2(sho_vec[0], sho_vec[1]))),
    }
    return GeneratedDelivery(
        params=p,
        times=t,
        joints_world=jw,
        truth=truth,
        event_frames={"bfc": p.t_bfc * p.fps, "ffc": p.t_ffc * p.fps, "br": p.t_br * p.fps},
    )


# ---------------------------------------------------------------------------------------------------------
# Camera and pose-like corruption
# ---------------------------------------------------------------------------------------------------------

LR_PAIRS = [(J["l" + nm[1:]], J[nm]) for nm in JOINTS if nm.startswith("r")]
LEG_PAIRS = [(J["lhip"], J["rhip"]), (J["lkne"], J["rkne"]), (J["lank"], J["rank"]), (J["ltoe"], J["rtoe"])]
CHAINS = [
    ("lhip", "lkne", "lank", "ltoe"), ("rhip", "rkne", "rank", "rtoe"),
    ("lsho", "lelb", "lwri", "lhan"), ("rsho", "relb", "rwri", "rhan"),
]


@dataclass
class Camera:
    R: np.ndarray        # world -> camera rotation (rows: image right, image down, optical axis)
    C: np.ndarray        # camera centre in world (m)
    azimuth_deg: float
    elevation_deg: float
    view: str


def make_camera(rng: np.random.Generator, target: np.ndarray, view: str) -> Camera:
    if view == "side_on":
        az = float(rng.uniform(75.0, 105.0))
    elif view == "rear":
        az = float(rng.uniform(0.0, 20.0))
    else:
        az = float(rng.uniform(35.0, 55.0))
    el = float(rng.uniform(2.0, 10.0))
    dist = float(rng.uniform(10.0, 14.0))
    a, e = math.radians(az), math.radians(el)
    direction = np.array([-math.cos(a) * math.cos(e), math.sin(e), math.sin(a) * math.cos(e)])
    C = target + dist * direction
    f = _unit(target - C)
    right = _unit(np.cross(f, np.array([0.0, 1.0, 0.0])))
    down = np.cross(f, right)
    R = np.stack([right, down, f])
    return Camera(R=R, C=C, azimuth_deg=az, elevation_deg=el, view=view)


def _ar1(n: int, shape: Tuple[int, ...], sigma: float, tau_s: float, fps: float, rng: np.random.Generator) -> np.ndarray:
    rho = math.exp(-1.0 / max(tau_s * fps, 1e-6))
    out = np.zeros((n,) + shape)
    out[0] = rng.normal(0.0, sigma, size=shape)
    innov = sigma * math.sqrt(max(1.0 - rho * rho, 1e-9))
    for i in range(1, n):
        out[i] = rho * out[i - 1] + rng.normal(0.0, innov, size=shape)
    return out


def _rot(axis: str, deg: float) -> np.ndarray:
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    if axis == "x":
        return np.array([[1, 0, 0], [0, c, -s], [0, s, c]], dtype=np.float64)
    if axis == "y":
        return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], dtype=np.float64)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], dtype=np.float64)


@dataclass
class CorruptedObservation:
    joints_world_est: np.ndarray     # (T, 24, 3) what the pipeline sees
    stated_unc_m: np.ndarray         # (T, 24) per-joint uncertainty handed to the pipeline
    R_est: np.ndarray                # world -> camera rotation the pipeline believes
    heading_sigma_deg: float         # stated calibration sigmas
    gravity_sigma_deg: float
    swap_frames: int
    noise_desc: Dict[str, float]


def corrupt_like_a_pose_model(
    jw: np.ndarray, cam: Camera, fps: float, rng: np.random.Generator
) -> CorruptedObservation:
    n = jw.shape[0]
    j = jw.copy()

    # 1. Limb-length bias: each limb chain scaled by its own factor (5% SD), children follow
    for chain in CHAINS:
        fct = 1.0 + float(rng.normal(0.0, 0.05))
        root = j[:, J[chain[0]]].copy()
        orig = [jw[:, J[c]] for c in chain]
        for k in range(1, len(chain)):
            j[:, J[chain[k]]] = j[:, J[chain[k - 1]]] + fct * (orig[k] - orig[k - 1])
        j[:, J[chain[0]]] = root
    trunk_f = 1.0 + float(rng.normal(0.0, 0.04))
    pel = j[:, J["pelv"]][:, None, :]
    upper = [J[k] for k in ("spi1", "spi2", "spi3", "neck", "head", "lcla", "rcla", "lsho", "rsho", "lelb", "relb",
                            "lwri", "rwri", "lhan", "rhan")]
    j[:, upper] = pel + trunk_f * (j[:, upper] - pel)

    # 2. To the camera frame; per-joint bias, anisotropic AR(1) noise, common-mode depth error
    jc = np.einsum("ij,tkj->tki", cam.R, j - cam.C)
    sig_xy = float(rng.uniform(0.008, 0.025))
    k_depth = float(rng.uniform(1.5, 4.0))
    sig_z = k_depth * sig_xy
    tau = float(rng.uniform(0.02, 0.15))
    sig_cm = float(rng.uniform(0.0, 0.05))
    bias = rng.normal(0.0, [0.015, 0.015, 0.04], size=(24, 3))
    noise = np.stack(
        [_ar1(n, (24,), sig_xy, tau, fps, rng), _ar1(n, (24,), sig_xy, tau, fps, rng), _ar1(n, (24,), sig_z, tau, fps, rng)],
        axis=-1,
    )
    cm = _ar1(n, (1,), sig_cm, max(tau, 0.1), fps, rng)  # (T, 1): one depth error shared by all joints
    jc = jc + bias[None] + noise
    jc[:, :, 2] += cm

    # 3. Occasional left-right label swaps (whole body or legs only), bursts of 1 to 3 frames
    swap_frames = 0
    i = 0
    p_start = float(rng.uniform(0.0, 0.02))
    while i < n:
        if rng.random() < p_start:
            ln = int(rng.integers(1, 4))
            pairs = LR_PAIRS if rng.random() < 0.5 else LEG_PAIRS
            for fi in range(i, min(n, i + ln)):
                for a, b in pairs:
                    jc[fi, [a, b]] = jc[fi, [b, a]]
                swap_frames += 1
            i += ln
        else:
            i += 1

    # 4. Calibration error: the pipeline uses a rotation that is off by a heading and a gravity tilt
    h_sig = float(rng.uniform(1.5, 4.0))
    g_sig = float(rng.uniform(1.0, 3.0))
    mis = float(rng.uniform(0.5, 2.0))
    dR = _rot("y", float(rng.normal(0.0, h_sig * mis))) @ _rot("x", float(rng.normal(0.0, g_sig * mis))) @ _rot(
        "z", float(rng.normal(0.0, g_sig * mis))
    )
    R_est = cam.R @ dR
    jw_est = np.einsum("ji,tkj->tki", R_est, jc) + cam.C

    # 5. Stated uncertainty: random per-frame noise only, misstated by a factor in [0.5, 2] (log-uniform)
    misstate = float(math.exp(rng.uniform(math.log(0.5), math.log(2.0))))
    u = math.sqrt(2.0 * sig_xy**2 + sig_z**2) * misstate
    return CorruptedObservation(
        joints_world_est=jw_est,
        stated_unc_m=np.full((n, 24), u),
        R_est=R_est,
        heading_sigma_deg=h_sig,
        gravity_sigma_deg=g_sig,
        swap_frames=swap_frames,
        noise_desc={
            "sigma_xy_m": sig_xy, "depth_ratio": k_depth, "tau_s": tau, "common_depth_sigma_m": sig_cm,
            "stated_unc_misstatement": misstate, "calibration_sigma_misstatement": mis,
        },
    )
