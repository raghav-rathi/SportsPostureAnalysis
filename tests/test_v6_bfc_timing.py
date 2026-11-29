"""Back-foot contact timing (BFCFix, 2026-11-29).

BFC is the first frame the back foot touches the ground. On real clips the planted back foot's ankle often bobs
back over the 3.5 cm touchdown gate (heel lift, roll, keypoint noise) without returning to swing height, which
makes a second "touchdown" of the same landing. The detector used to keep whichever touchdown lay nearest the
192 ms stride prior, so it could report the re-contact.
"""

from __future__ import annotations

import math

import numpy as np
import pytest

from bowling_biomech.constants import JOINT_IDX
from bowling_biomech.schemas import BowlingArm
from bowling_biomech.stage2_event_spotting import detect_delivery_events
from bowling_biomech.synthetic_ground_truth import SyntheticDeliveryParams, generate_synthetic_delivery

BOB_HEIGHT_M = 0.05  # above the 3.5 cm touchdown gate, below swing height


def _planted_back_foot_with_bob(p: SyntheticDeliveryParams, t_a: float, t_b: float) -> np.ndarray:
    """Synthetic delivery whose rear (right) foot stays planted from BFC to FFC (the generator lifts it 38 ms after
    BFC) except for a bob of BOB_HEIGHT_M between t_a and t_b seconds."""
    jw, _ = generate_synthetic_delivery(p)
    jw = jw.copy()
    fps = p.fps
    i_bfc = int(round(p.bfc_time_s * fps))
    for k in ("rank", "rtoe"):
        ground = float(jw[i_bfc, JOINT_IDX[k], 1])
        for t in range(i_bfc, int(round(p.ffc_time_s * fps)) + 1):
            s = t / fps
            bob = BOB_HEIGHT_M * math.sin(math.pi * (s - t_a) / (t_b - t_a)) ** 2 if t_a <= s <= t_b else 0.0
            jw[t, JOINT_IDX[k], 1] = ground + bob
    return jw


@pytest.mark.parametrize("fps", [120.0, 240.0])
def test_bfc_is_the_first_touchdown_not_a_re_contact_near_the_stride_prior(fps: float):
    """The back foot lands 252 ms before FFC; its ankle bobs 5 cm and drops back 180 ms before FFC, next to the
    192 ms stride prior. BFC stays at the landing."""
    p = SyntheticDeliveryParams(fps=fps, bfc_time_s=0.36, ffc_time_s=0.612, br_time_s=0.72)
    jw = _planted_back_foot_with_bob(p, t_a=0.37, t_b=0.44)
    ev = detect_delivery_events(jw, fps=fps, bowling_arm=BowlingArm.RIGHT)
    assert ev.is_complete_delivery
    assert ev.bfc.detection_method == "rear_foot_ground_touchdown"
    err_ms = (ev.bfc.frame_float / fps - p.bfc_time_s) * 1000.0
    assert abs(err_ms) <= 12.0, f"BFC {err_ms:+.1f} ms from the landing"
