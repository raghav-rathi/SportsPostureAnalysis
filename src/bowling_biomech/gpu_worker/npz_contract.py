"""Fields of `raw_nlf.npz` shared by the GPU worker and the studio's local pose path."""

from __future__ import annotations

import json
from typing import Any, Dict

import numpy as np

# Bump when the NPZ content changes, so worker cache entries made by older code are never served.
NPZ_OUTPUT_VERSION = 2


def tracking_npz_fields(tracked: Any) -> Dict[str, np.ndarray]:
    """Tracking quality arrays from a `TrackedBowler3D`: filled and long-gap masks, the tracking gate, frame times
    and every tracked person's per-frame box (K x T x 4, NaN where absent; row k matches `all_tracks_json[k]`)."""
    n = len(tracked.valid_mask)
    filled = tracked.filled_frame_mask if tracked.filled_frame_mask is not None else ~np.asarray(tracked.valid_mask, dtype=bool)
    long_gap = tracked.long_gap_mask if tracked.long_gap_mask is not None else np.zeros(n, dtype=bool)
    times = tracked.frame_times_s if tracked.frame_times_s is not None else np.full(n, np.nan)
    boxes = (
        tracked.all_track_boxes_xyxy
        if tracked.all_track_boxes_xyxy is not None
        else np.full((0, n, 4), np.nan)
    )
    return {
        "filled_frame_mask": np.asarray(filled, dtype=np.bool_),
        "long_gap_mask": np.asarray(long_gap, dtype=np.bool_),
        "tracking_gate_json": np.array(json.dumps(tracked.tracking_gate or {})),
        "frame_times_s": np.asarray(times, dtype=np.float64),
        "all_track_boxes_xyxy": np.asarray(boxes, dtype=np.float32),
    }
