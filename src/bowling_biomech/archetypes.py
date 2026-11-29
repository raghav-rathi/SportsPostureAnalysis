"""Illustrative reference models: four synthetic 3D bowling actions (`GET /api/archetypes`).

These are hand-set inputs to the synthetic generator, chosen to illustrate the action types
described in the literature (side-on, semi-open, front-on, and a tall high release). They are not
measured from any bowler, no paper reports per-action-type ranges for these quantities, and no
metric is ever read back from them as evidence (ScienceAudit N18). They exist so a coach can look at
a clean example of an action shape next to a real ball. Optimal technique is individual
(Glazier & Wheat 2014; Felton et al. 2023 simulations), so these are never targets or scores.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Tuple

import numpy as np

from .constants import JOINT_IDX, SMPL24_JOINTS
from .schemas import BowlerActionClass, BowlingArm
from .stage2_event_spotting import detect_delivery_events
from .stage3_kinematics import extract_fast_bowling_kinematics
from .stage3_v5_metrics import compute_3d_com_trajectory
from .synthetic_ground_truth import SyntheticDeliveryParams, generate_synthetic_delivery

ARCHETYPE_DISCLAIMER = (
    "Illustrative reference model: a synthetic 3D action built from hand-set generator inputs to show an action "
    "shape. It is not motion capture of a real player, not a published norm, and not a template to copy: good "
    "technique differs between bowlers (Glazier & Wheat 2014)."
)
MODEL_INPUTS_NOTE = (
    "Generator inputs chosen by hand to illustrate the shape. They are not measurements and not literature ranges."
)


@dataclass(frozen=True)
class ArchetypeSpec:
    id: str
    title: str
    subtitle: str
    action_class: BowlerActionClass
    illustrates: str
    params_kwargs: Dict[str, Any]


_ARCHETYPE_SPECS: Tuple[ArchetypeSpec, ...] = (
    ArchetypeSpec(
        id="side_on_express",
        title="Side-on action (illustrative)",
        subtitle="Shoulders side-on at back-foot landing, little counter-rotation, straight front leg",
        action_class=BowlerActionClass.SIDE_ON,
        illustrates="The side-on action type in the Portus et al. (2004) scheme (shoulder alignment below 210 deg at back-foot landing).",
        params_kwargs={
            "fps": 120.0, "duration_s": 1.05, "runup_speed_mps": 6.10, "bfc_time_s": 0.38, "ffc_time_s": 0.572,
            "br_time_s": 0.676, "stride_length_m": 1.52, "front_knee_ffc_deg": 162.0, "front_knee_br_deg": 173.0,
            "trunk_flexion_ffc_deg": 11.0, "trunk_flexion_br_deg": 46.0, "thorax_lat_flex_ffc_deg": 17.0,
            "thorax_lat_flex_br_deg": 36.0, "pelvis_yaw_bfc_deg": 192.0, "shoulder_yaw_bfc_deg": 188.0,
            "shoulder_counter_rot_deg": 10.0, "delayed_arm_ffc_deg": 152.0, "br_phi_deg": 6.0, "stature_m": 1.86,
        },
    ),
    ArchetypeSpec(
        id="semi_open_all_round",
        title="Semi-open action (illustrative)",
        subtitle="Hips and shoulders on a diagonal at back-foot landing",
        action_class=BowlerActionClass.SEMI_OPEN,
        illustrates="The semi-open action type in the Portus et al. (2004) scheme (210 to 240 deg at back-foot landing).",
        params_kwargs={
            "fps": 120.0, "duration_s": 1.05, "runup_speed_mps": 5.83, "bfc_time_s": 0.38, "ffc_time_s": 0.572,
            "br_time_s": 0.678, "stride_length_m": 1.46, "front_knee_ffc_deg": 160.0, "front_knee_br_deg": 168.0,
            "trunk_flexion_ffc_deg": 12.0, "trunk_flexion_br_deg": 44.0, "thorax_lat_flex_ffc_deg": 18.0,
            "thorax_lat_flex_br_deg": 35.0, "pelvis_yaw_bfc_deg": 224.0, "shoulder_yaw_bfc_deg": 220.0,
            "shoulder_counter_rot_deg": 14.0, "delayed_arm_ffc_deg": 145.0, "br_phi_deg": 7.0, "stature_m": 1.85,
        },
    ),
    ArchetypeSpec(
        id="front_on_power",
        title="Front-on action (illustrative)",
        subtitle="Chest open towards the batter at back-foot landing, little counter-rotation",
        action_class=BowlerActionClass.FRONT_ON,
        illustrates="The front-on action type in the Portus et al. (2004) scheme (above 240 deg at back-foot landing).",
        params_kwargs={
            "fps": 120.0, "duration_s": 1.05, "runup_speed_mps": 5.70, "bfc_time_s": 0.38, "ffc_time_s": 0.566,
            "br_time_s": 0.678, "stride_length_m": 1.42, "front_knee_ffc_deg": 156.0, "front_knee_br_deg": 164.0,
            "trunk_flexion_ffc_deg": 13.0, "trunk_flexion_br_deg": 43.0, "thorax_lat_flex_ffc_deg": 16.0,
            "thorax_lat_flex_br_deg": 34.0, "pelvis_yaw_bfc_deg": 256.0, "shoulder_yaw_bfc_deg": 252.0,
            "shoulder_counter_rot_deg": 12.0, "delayed_arm_ffc_deg": 138.0, "br_phi_deg": 8.0, "stature_m": 1.84,
        },
    ),
    ArchetypeSpec(
        id="high_arm_bounce",
        title="Tall, high release (illustrative)",
        subtitle="Upright trunk at release and a compact stride",
        action_class=BowlerActionClass.SEMI_OPEN,
        illustrates="A tall bowler releasing from high over the top; shown for shape only.",
        params_kwargs={
            "fps": 120.0, "duration_s": 1.05, "runup_speed_mps": 5.55, "bfc_time_s": 0.38, "ffc_time_s": 0.568,
            "br_time_s": 0.672, "stride_length_m": 1.44, "front_knee_ffc_deg": 165.0, "front_knee_br_deg": 174.0,
            "trunk_flexion_ffc_deg": 8.0, "trunk_flexion_br_deg": 36.0, "thorax_lat_flex_ffc_deg": 15.0,
            "thorax_lat_flex_br_deg": 31.0, "pelvis_yaw_bfc_deg": 216.0, "shoulder_yaw_bfc_deg": 212.0,
            "shoulder_counter_rot_deg": 9.0, "delayed_arm_ffc_deg": 142.0, "br_phi_deg": 3.0, "stature_m": 1.95,
        },
    ),
)

_ARCHETYPE_CACHE: Dict[str, List[Dict[str, Any]]] = {}


def get_reference_archetypes(arm: BowlingArm = BowlingArm.RIGHT) -> List[Dict[str, Any]]:
    """Build (and memoise per bowling arm) the four illustrative reference models for display."""
    cache_key = arm.value
    if cache_key in _ARCHETYPE_CACHE:
        return _ARCHETYPE_CACHE[cache_key]

    built: List[Dict[str, Any]] = []
    for spec in _ARCHETYPE_SPECS:
        params = SyntheticDeliveryParams(bowler_arm=arm, **spec.params_kwargs)
        jw, _ = generate_synthetic_delivery(params)
        n = jw.shape[0]
        fps = float(params.fps)
        ev = detect_delivery_events(jw, fps=fps, bowling_arm=arm)
        kin = extract_fast_bowling_kinematics(jw, ev, fps=fps, bowling_arm=arm, debias_near_straight=False)

        foot_idxs = [JOINT_IDX["lank"], JOINT_IDX["rank"], JOINT_IDX["ltoe"], JOINT_IDX["rtoe"]]
        i_bfc = int(np.clip(ev.bfc.frame_idx, 0, max(n - 1, 0)))
        i_br = int(np.clip(ev.br.frame_idx, 0, max(n - 1, 0)))
        stance_feet_y = (
            np.nanmin(jw[i_bfc : i_br + 1, foot_idxs, 1], axis=1)
            if (n > 0 and i_br >= i_bfc)
            else np.nanmin(jw[:, foot_idxs, 1], axis=1)
        )
        y_ground = float(np.nanpercentile(stance_feet_y, 5) - 0.028)
        jw_render = jw.copy()
        jw_render[:, :, 1] -= y_ground
        com_render = compute_3d_com_trajectory(jw_render)
        t_rel_ffc_ms = [round((i - ev.ffc.frame_float) * 1000.0 / fps, 2) for i in range(n)]

        built.append(
            {
                "id": spec.id,
                "title": spec.title,
                "subtitle": spec.subtitle,
                "bowling_arm": arm.value,
                "action_class": spec.action_class.value,
                "is_synthetic_archetype": True,
                "kind": "illustrative_reference_model",
                "provenance_badge": "Illustrative model, not a real player",
                "disclaimer": ARCHETYPE_DISCLAIMER,
                "illustrates": spec.illustrates,
                "model_inputs": dict(spec.params_kwargs),
                "model_inputs_note": MODEL_INPUTS_NOTE,
                "stature_m": params.stature_m,
                "fps": fps,
                "num_frames": n,
                "joint_names": list(SMPL24_JOINTS),
                "events": {
                    "bfc_frame": ev.bfc.frame_idx,
                    "ffc_frame": ev.ffc.frame_idx,
                    "uah_frame": ev.uah.frame_idx if ev.uah is not None else None,
                    "br_frame": ev.br.frame_idx,
                    "bfc_rel_ffc_ms": round((ev.bfc.frame_float - ev.ffc.frame_float) * 1000.0 / fps, 1),
                    "br_rel_ffc_ms": round((ev.br.frame_float - ev.ffc.frame_float) * 1000.0 / fps, 1),
                },
                "time_rel_ffc_ms": t_rel_ffc_ms,
                "joints3d_world_m": np.round(jw_render, 4).tolist(),
                "com_world_m": np.round(com_render, 4).tolist(),
                "kin_series": {k: np.round(np.asarray(v, dtype=np.float64), 2).tolist() for k, v in kin.series.items()},
                "curves_note": "Angle curves of the model, for drawing next to a real ball. They are not evidence about any bowler.",
            }
        )

    _ARCHETYPE_CACHE[cache_key] = built
    return built
