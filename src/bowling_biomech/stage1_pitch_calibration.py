"""Stage 1: Cricket Pitch Geometry Calibration & Camera View Estimation.

Fixes EXP-007:
  - B3 / B16: Larger-side FOV intrinsic convention matching NLF (`max(width, height)`), plus
              closed-form Two-Wicket Geometry calibration (`auto_detect_two_wickets` with strict
              Law 8 stump-triplet ratio invariants + explicit two-wicket pixel coordinates) to supply
              calibrated `K` and `world_up_vector` BEFORE NLF inference!
  - B4: Never discards `is_panning_camera` on landmark/two-wicket calibration paths.
  - B6: Reports explicit `heading_sigma_deg`, `gravity_sigma_deg`, and `gravity_source`.
  - B15: Removes underground clamps that corrupted upward-looking ground-level phones and desynced
         `camera_position_world_m` from `(R, t)`.
  - B24: Regulation MCC Law 6 (20.12 m pitch), Law 7 (creases), and Law 8 (0.7112 m stumps,
         off/leg centers at +-0.0960 m).
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

from .constants import (
    MCC_PITCH_LANDMARKS_M,
    MCC_PITCH_LENGTH_M,
    MCC_STUMP_HEIGHT_M,
)
from .schemas import CameraViewClass, PitchCalibration

# Backward-compatible export name pointing to corrected MCC Laws 6/7/8 landmarks
MCC_LAW7_LANDMARKS_M: Dict[str, Tuple[float, float, float]] = MCC_PITCH_LANDMARKS_M


def default_camera_matrix(width: int, height: int, fov_deg: float = 55.0) -> np.ndarray:
    """Estimate pinhole intrinsic matrix K applying `fov_deg` to the LARGER image side (matches NLF)."""
    focal = 0.5 * float(max(width, height)) / math.tan(math.radians(fov_deg) / 2.0)
    return np.array(
        [[focal, 0.0, width / 2.0], [0.0, focal, height / 2.0], [0.0, 0.0, 1.0]],
        dtype=np.float64,
    )


def classify_camera_view(azimuth_deg: float, elevation_deg: float) -> CameraViewClass:
    """Classify canonical camera viewing angle from azimuth (0=behind bowler, 90=side-on, 180=behind batter)."""
    az = abs(azimuth_deg) % 360.0
    if az > 180.0:
        az = 360.0 - az

    if elevation_deg >= 18.0 and (az <= 30.0 or az >= 150.0):
        return CameraViewClass.BROADCAST_ELEVATED
    if az <= 22.0:
        return CameraViewClass.REAR_BEHIND_BOWLER
    if az >= 158.0:
        return CameraViewClass.FRONT_BEHIND_BATTER
    if 68.0 <= az <= 112.0:
        return (
            CameraViewClass.SIDE_ON_RIGHT
            if (azimuth_deg % 360.0) <= 180.0
            else CameraViewClass.SIDE_ON_LEFT
        )
    if 22.0 < az < 68.0 or 112.0 < az < 158.0:
        return CameraViewClass.OPEN_SIDE_45
    return CameraViewClass.UNKNOWN


def _angles_from_camera_position(cam_pos: np.ndarray, look_target: np.ndarray) -> Tuple[float, float]:
    """Compute camera azimuth (deg from -X behind bowler) and elevation (deg above horizontal)."""
    v = cam_pos - look_target
    dx = -v[0]
    dz = v[2]
    dy = v[1]
    horiz_dist = max(float(math.hypot(dx, dz)), 1e-6)
    azimuth_deg = math.degrees(math.atan2(dz, dx))
    elevation_deg = math.degrees(math.atan2(dy, horiz_dist))
    return float(azimuth_deg), float(elevation_deg)


def world_up_from_calibration(cal: PitchCalibration) -> np.ndarray:
    """Return unit world-UP (+Y_world) expressed in OpenCV camera coordinates (+X right, +Y down, +Z forward)."""
    R = np.asarray(cal.rotation_matrix_R, dtype=np.float64)
    up = R[:, 1].copy()
    nrm = float(np.linalg.norm(up))
    if nrm < 1e-6:
        return np.array([0.0, -1.0, 0.0], dtype=np.float64)
    up /= nrm
    # Sanity orientation: in upright camera video, world-UP has negative OpenCV Y component
    if up[1] > 0.0:
        up = -up
    return up


def pitch_landmarks_m(pitch_length_m: float = MCC_PITCH_LENGTH_M) -> Dict[str, Tuple[float, float, float]]:
    """MCC Law 6/7/8 landmarks with the far-end positions placed for the given pitch length (junior pitches)."""
    L = float(pitch_length_m)
    lm = dict(MCC_PITCH_LANDMARKS_M)
    for key, (x, y, z) in MCC_PITCH_LANDMARKS_M.items():
        if key.startswith("far_"):
            lm[key] = (x - MCC_PITCH_LENGTH_M + L, y, z)
    return lm


# Default 1-sigma click/detection error for pitch landmarks (px). A human click on a crease corner or stump
# base lands within a couple of pixels on 720p-1080p video; this sets the scale of the focal-length profile.
LANDMARK_CLICK_SIGMA_PX = 2.0


def _solve_pnp_for_K(
    obj_pts: np.ndarray,
    img_pts: np.ndarray,
    cand_K: np.ndarray,
    is_coplanar: bool,
) -> Optional[Tuple[float, np.ndarray, np.ndarray, np.ndarray, float]]:
    """Best above-ground PnP pose for one K: `(mean_err_px, R, t, cam_pos, sum_sq_err_px2)` or None."""
    dist_coeffs = np.zeros((4, 1), dtype=np.float64)
    raw_solutions: List[Tuple[np.ndarray, np.ndarray]] = []
    if is_coplanar:
        try:
            n_sol, rvecs, tvecs, _ = cv2.solvePnPGeneric(obj_pts, img_pts, cand_K, dist_coeffs, flags=cv2.SOLVEPNP_IPPE)
            for s_i in range(n_sol):
                raw_solutions.append((rvecs[s_i], tvecs[s_i]))
        except cv2.error:
            pass
    else:
        try:
            ok, rvec, tvec = cv2.solvePnP(obj_pts, img_pts, cand_K, dist_coeffs, flags=cv2.SOLVEPNP_EPNP)
            if ok:
                raw_solutions.append((rvec, tvec))
        except cv2.error:
            pass
    if not raw_solutions:
        try:
            ok, rvec, tvec = cv2.solvePnP(obj_pts, img_pts, cand_K, dist_coeffs, flags=cv2.SOLVEPNP_ITERATIVE)
            if ok:
                raw_solutions.append((rvec, tvec))
        except cv2.error:
            return None

    best: Optional[Tuple[float, np.ndarray, np.ndarray, np.ndarray, float]] = None
    for rvec0, tvec0 in raw_solutions:
        try:
            rvec, tvec = cv2.solvePnPRefineLM(obj_pts, img_pts, cand_K, dist_coeffs, rvec0, tvec0)
        except cv2.error:
            rvec, tvec = rvec0, tvec0
        R, _ = cv2.Rodrigues(rvec)
        pts_cam = (R @ obj_pts.T).T + tvec.reshape(1, 3)
        if np.any(pts_cam[:, 2] <= 0.2):
            continue
        cam_pos = (-R.T @ tvec).reshape(3)
        # Physical camera height must be strictly above pitch surface (>0.05 m; allows ground-level phones!)
        if cam_pos[1] < 0.05:
            continue
        proj, _ = cv2.projectPoints(obj_pts, rvec, tvec, cand_K, dist_coeffs)
        res = np.linalg.norm(proj.reshape(-1, 2) - img_pts, axis=1)
        err = float(np.mean(res))
        if best is None or err < best[0]:
            best = (err, R, tvec.reshape(3), cam_pos, float(np.sum(res**2)))
    return best


def calibrate_from_mcc_landmarks(
    image_landmarks_px: Dict[str, Tuple[float, float]],
    width: int,
    height: int,
    K: Optional[np.ndarray] = None,
    is_panning_camera: bool = False,
    pitch_length_m: float = MCC_PITCH_LENGTH_M,
    click_sigma_px: float = LANDMARK_CLICK_SIGMA_PX,
) -> PitchCalibration:
    """Solve PnP camera extrinsics (and the focal length when K is unknown) from >=4 named pitch landmarks.

    Handles both 3D (creases + stumps) and coplanar (Y=0 creases) configurations via
    `solvePnPGeneric(SOLVEPNP_IPPE)` with cheirality and above-ground checks.
    Preserves `is_panning_camera` (EXP-007 B4): single-frame landmarks calibrate lens intrinsics `K`,
    but world ground translation remains uncalibrated if the camera pans.

    Focal length (N21), when K is not given:
      - A coarse search over 36 log-spaced fields of view from 2.5 to 90 deg, then a golden-section refinement
        in log focal length, so a 6 deg and a 10 deg lens are told apart instead of both landing on one grid value.
      - Its 1-sigma relative uncertainty comes from the profile of the summed squared reprojection error,
        chi2(f) = sum(r^2) / click_sigma_px^2: a parabola in log f fitted at +-5% gives the curvature a, and
        sigma_log_f = 1/sqrt(a) (the delta-chi2 = 1 rule). Weak-perspective views where f and distance trade off
        give a flat profile and therefore a large sigma, honestly.
      - The camera position sigma scales the camera-to-crease distance by the same relative focal sigma
        (distance and focal length trade off one for one under weak perspective).
    Intrinsics count as calibrated only when the mean reprojection error is at most 0.5% of the larger image
    side and the relative focal sigma is at most 10% (or K was supplied).
    """
    landmarks = pitch_landmarks_m(pitch_length_m)
    valid_keys = [k for k in image_landmarks_px if k in landmarks]
    if len(valid_keys) < 4:
        raise ValueError(
            f"At least 4 valid MCC pitch landmarks required for PnP; got {len(valid_keys)}."
        )

    obj_pts = np.array([landmarks[k] for k in valid_keys], dtype=np.float64)
    img_pts = np.array([image_landmarks_px[k] for k in valid_keys], dtype=np.float64)
    dist_coeffs = np.zeros((4, 1), dtype=np.float64)
    is_coplanar = bool(np.ptp(obj_pts[:, 1]) < 1e-3)
    big_side = float(max(width, height))

    def _K_for_focal(f_px: float) -> np.ndarray:
        return np.array([[f_px, 0.0, width / 2.0], [0.0, f_px, height / 2.0], [0.0, 0.0, 1.0]], dtype=np.float64)

    def _sse(log_f: float) -> float:
        sol = _solve_pnp_for_K(obj_pts, img_pts, _K_for_focal(math.exp(log_f)), is_coplanar)
        return sol[4] if sol is not None else float("inf")

    focal_sigma_rel = 0.0
    if K is not None:
        best_K = np.asarray(K, dtype=np.float64)
        sol = _solve_pnp_for_K(obj_pts, img_pts, best_K, is_coplanar)
    else:
        fovs = np.geomspace(2.5, 90.0, 36)
        log_fs = [math.log(0.5 * big_side / math.tan(math.radians(fv) / 2.0)) for fv in fovs]
        sses = [_sse(lf) for lf in log_fs]
        i_best = int(np.argmin(sses))
        if not math.isfinite(sses[i_best]):
            raise RuntimeError("PnP solver failed to find a valid above-ground camera pose.")
        lo = log_fs[min(i_best + 1, len(log_fs) - 1)]  # larger FOV = smaller focal
        hi = log_fs[max(i_best - 1, 0)]
        gr = (math.sqrt(5.0) - 1.0) / 2.0
        a, b = min(lo, hi), max(lo, hi)
        c, d = b - gr * (b - a), a + gr * (b - a)
        fc, fd = _sse(c), _sse(d)
        for _ in range(28):
            if fc < fd:
                b, d, fd = d, c, fc
                c = b - gr * (b - a)
                fc = _sse(c)
            else:
                a, c, fc = c, d, fd
                d = a + gr * (b - a)
                fd = _sse(d)
        log_f_best = 0.5 * (a + b)
        best_K = _K_for_focal(math.exp(log_f_best))
        sol = _solve_pnp_for_K(obj_pts, img_pts, best_K, is_coplanar)
        # Profile curvature in log f (delta-chi2 = 1 rule) with chi2 = SSE / click_sigma^2
        h_step = math.log(1.05)
        s0 = sol[4] if sol is not None else float("inf")
        s_plus, s_minus = _sse(log_f_best + h_step), _sse(log_f_best - h_step)
        curv = (s_plus + s_minus - 2.0 * s0) / (h_step * h_step) / max(click_sigma_px**2, 1e-9)
        a_coef = 0.5 * curv
        focal_sigma_rel = float(min(1.0 / math.sqrt(a_coef), 1.0)) if (math.isfinite(a_coef) and a_coef > 1e-9) else 1.0

    if sol is None:
        raise RuntimeError("PnP solver failed to find a valid above-ground camera pose.")
    best_err, R, tvec, cam_pos, _ = sol
    crease_pelvis_ref = np.array([0.61, 1.0, 0.0], dtype=np.float64)
    az_deg, el_deg = _angles_from_camera_position(cam_pos, crease_pelvis_ref)

    p0, _ = cv2.projectPoints(
        np.array([[1.22, 0.0, 0.0], [1.22, 1.0, 0.0]], dtype=np.float64),
        cv2.Rodrigues(R)[0],
        tvec.reshape(3, 1),
        best_K,
        dist_coeffs,
    )
    px_per_m = float(np.linalg.norm(p0[1, 0] - p0[0, 0]))
    view_class = classify_camera_view(az_deg, el_deg)
    reproj_gate_px = 0.005 * big_side
    reproj_ok = best_err <= reproj_gate_px
    focal_ok = (K is not None) or focal_sigma_rel <= 0.10
    intrinsics_ok = reproj_ok and focal_ok
    cam_dist = float(np.linalg.norm(cam_pos - crease_pelvis_ref))
    fov_deg = 2.0 * math.degrees(math.atan(0.5 * big_side / max(float(best_K[0, 0]), 1.0)))

    notes = [
        f"Calibrated via pitch-marking PnP ({'coplanar IPPE' if is_coplanar else '3D EPNP+LM'}) "
        f"using {len(valid_keys)} landmarks (mean reprojection error {best_err:.2f} px, "
        f"field of view {fov_deg:.1f} deg"
        + (f", focal length uncertainty {100.0 * focal_sigma_rel:.1f}%" if K is None else ", lens supplied")
        + f", pitch length {float(pitch_length_m):.2f} m)."
    ]
    if not reproj_ok:
        notes.append(
            f"The marked points do not fit one camera well (mean error {best_err:.1f} px, limit {reproj_gate_px:.1f} px); "
            "re-mark the crease corners and stump bases."
        )
    if not focal_ok:
        notes.append(
            f"Lens zoom is poorly pinned down by these marks (focal length uncertainty {100.0 * focal_sigma_rel:.0f}%); "
            "add marks at both ends of the pitch or the stump tops."
        )
    if is_panning_camera:
        notes.append(
            "Camera motion/pan detected: single-frame pitch PnP supplies calibrated intrinsics K, "
            "but ground-referenced translation metrics remain gated."
        )

    return PitchCalibration(
        method="mcc_law7_pnp",
        camera_matrix_K=best_K.tolist(),
        rotation_matrix_R=R.tolist(),
        translation_t=tvec.tolist(),
        camera_position_world_m=cam_pos.tolist(),
        azimuth_deg=round(az_deg, 2),
        elevation_deg=round(el_deg, 2),
        px_per_meter_at_crease=round(px_per_m, 2),
        reprojection_error_px=round(best_err, 3),
        view_class=view_class,
        is_metric_calibrated=(not is_panning_camera) and intrinsics_ok,
        is_intrinsics_calibrated=intrinsics_ok,
        is_panning_camera=bool(is_panning_camera),
        heading_sigma_deg=1.5 if not is_panning_camera else 3.5,
        gravity_sigma_deg=1.0 if not is_panning_camera else 2.0,
        gravity_source="mcc_pnp",
        calibration_notes=notes,
        pitch_length_m=round(float(pitch_length_m), 3),
        focal_sigma_rel=round(focal_sigma_rel, 4),
        camera_position_sigma_m=round(cam_dist * focal_sigma_rel, 3),
    )


def solve_two_wicket_calibration(
    h_near_px: float,
    base_near_y_px: float,
    h_far_px: float,
    base_far_y_px: float,
    width: int,
    height: int,
    roll_deg: float = 0.0,
    near_x_px: Optional[float] = None,
    far_x_px: Optional[float] = None,
    is_panning_camera: bool = False,
    from_front: bool = False,
    pitch_length_m: float = MCC_PITCH_LENGTH_M,
    stump_height_sigma_px: float = 1.5,
) -> Optional[PitchCalibration]:
    """Closed-form camera intrinsics & extrinsics from two visible wickets `pitch_length_m` apart.

    Uses Law 8 stump height H = 0.7112 m and the pitch length L (Law 6: 20.12 m; junior pitches 16 to 22 yd
    come from the bowler profile or the upload):
      Z_near = L / (h_near / h_far - 1),   f = h_near * Z_near / H = L h_n h_f / (H (h_n - h_f))
    Recovers focal length, camera distance, camera height, downward pitch, and Pitch World R, t.

    Uncertainty (N21): each measured stump height carries `stump_height_sigma_px` (top and base edges each
    localise to about one pixel, so about 1.5 px for the height), propagated analytically:
      df/dh_n = -L h_f^2 / (H d^2),  df/dh_f = L h_n^2 / (H d^2),  dZ/dh_n = -L h_f / d^2,  dZ/dh_f = L h_n / d^2,
    with d = h_n - h_f. Telephoto views (small d) give large sigmas, as they should.
    """
    if h_near_px <= 15.0 or h_far_px <= 10.0:
        return None
    height_ratio = h_near_px / h_far_px
    if not (1.15 <= height_ratio <= 5.0):
        return None

    L = float(pitch_length_m)
    H = MCC_STUMP_HEIGHT_M
    z_near = L / (height_ratio - 1.0)
    focal = h_near_px * z_near / H
    fov_max_deg = 2.0 * math.degrees(math.atan(0.5 * float(max(width, height)) / max(focal, 1.0)))
    if not (3.5 <= fov_max_deg <= 80.0 and 4.0 <= z_near <= 95.0):
        return None
    d_h = h_near_px - h_far_px
    s_h = float(stump_height_sigma_px)
    sig_f = s_h * (L / (H * d_h * d_h)) * math.hypot(h_far_px * h_far_px, h_near_px * h_near_px)
    sig_z = s_h * (L / (d_h * d_h)) * math.hypot(h_far_px, h_near_px)
    focal_sigma_rel = sig_f / max(focal, 1.0)

    ratio_z = (z_near + L) / z_near
    horizon_y = (ratio_z * base_far_y_px - base_near_y_px) / max(ratio_z - 1.0, 1e-6)
    cam_h = (base_near_y_px - horizon_y) * z_near / max(focal, 1.0)
    # Positive pitch_down_rad = camera tilted downward (horizon lies above image center cy)
    cy = 0.5 * height
    cx = 0.5 * width
    pitch_down_rad = math.atan((cy - horizon_y) / max(focal, 1.0))
    pitch_down_deg = math.degrees(pitch_down_rad)
    if not (0.20 <= cam_h <= 22.0 and abs(pitch_down_deg) <= 30.0):
        return None

    # Optional horizontal yaw offset from wicket line
    yaw_rad = 0.0
    if near_x_px is not None and far_x_px is not None:
        vp_x = (ratio_z * far_x_px - near_x_px) / max(ratio_z - 1.0, 1e-6)
        yaw_rad = float(np.clip(math.atan((vp_x - cx) / max(focal, 1.0)), -math.radians(22.0), math.radians(22.0)))

    roll_rad = math.radians(roll_deg)
    # Build world (+X down pitch, +Y gravity-up, +Z bowler's right) -> OpenCV camera (+X right, +Y down, +Z forward)
    # For a camera behind the bowler looking along +X (yaw=0, pitch=0, roll=0):
    #   X_w -> +Z_c,  Y_w -> -Y_c,  Z_w -> +X_c
    # Then tilt down by pitch_down (a horizontal forward direction must image ABOVE the centre, y_c < 0), yaw so the
    # pitch line's vanishing point lands at vp_x (x_c / z_c = tan(yaw)), and roll about the optical axis.
    cp, sp = math.cos(pitch_down_rad), math.sin(pitch_down_rad)
    cr, sr = math.cos(roll_rad), math.sin(roll_rad)
    cyw, syw = math.cos(yaw_rad), math.sin(yaw_rad)

    R_roll = np.array([[cr, -sr, 0.0], [sr, cr, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    R_pitch = np.array([[1.0, 0.0, 0.0], [0.0, cp, -sp], [0.0, sp, cp]], dtype=np.float64)
    R_yaw = np.array([[cyw, 0.0, syw], [0.0, 1.0, 0.0], [-syw, 0.0, cyw]], dtype=np.float64)

    if not from_front:
        # Behind bowler: X_w -> +Z_c, Y_w -> -Y_c, Z_w -> +X_c
        R_base = np.array([[0.0, 0.0, 1.0], [0.0, -1.0, 0.0], [1.0, 0.0, 0.0]], dtype=np.float64)
    else:
        # Behind batter looking toward bowler (-X): X_w -> -Z_c, Y_w -> -Y_c, Z_w -> -X_c
        R_base = np.array([[0.0, 0.0, -1.0], [0.0, -1.0, 0.0], [-1.0, 0.0, 0.0]], dtype=np.float64)

    R = R_roll @ R_pitch @ R_yaw @ R_base
    if near_x_px is not None:
        # Anchor near wicket base explicitly to its detected pixel ray so horizontal yaw never shifts
        # the bowler's wicket laterally off Z = 0, while keeping `cam_pos_world == -R.T @ t` exact (EXP-007 B15).
        tx_cam = (float(near_x_px) - cx) * z_near / max(focal, 1.0)
        ty_cam = (float(base_near_y_px) - cy) * z_near / max(focal, 1.0)
        p_near_cam = np.array([tx_cam, ty_cam, z_near], dtype=np.float64)
        if not from_front:
            tvec = p_near_cam
        else:
            tvec = (p_near_cam - R @ np.array([L, 0.0, 0.0], dtype=np.float64)).reshape(3)
        cam_pos_world = (-R.T @ tvec).reshape(3)
    else:
        if not from_front:
            cam_pos_world = np.array([-z_near, cam_h, 0.0], dtype=np.float64)
        else:
            cam_pos_world = np.array([L + z_near, cam_h, 0.0], dtype=np.float64)
        tvec = (-R @ cam_pos_world).reshape(3)

    K = np.array([[focal, 0.0, cx], [0.0, focal, cy], [0.0, 0.0, 1.0]], dtype=np.float64)
    crease_pelvis_ref = np.array([0.61, 1.0, 0.0], dtype=np.float64)
    az_deg, el_deg = _angles_from_camera_position(cam_pos_world, crease_pelvis_ref)
    view_class = classify_camera_view(az_deg, el_deg)
    px_per_m = focal / max(z_near, 1.0)

    intrinsics_ok = focal_sigma_rel <= 0.10
    notes = [
        f"Closed-form two-wicket calibration (pitch length {L:.2f} m, stump height {H:.4f} m): f={focal:.0f} px "
        f"(+-{100.0 * focal_sigma_rel:.1f}%, FOV_max={fov_max_deg:.1f} deg), Z_near={z_near:.1f} m (+-{sig_z:.1f} m), "
        f"cam_height={cam_h:.2f} m, pitch={-pitch_down_deg:.2f} deg, roll={roll_deg:.2f} deg."
    ]
    if not intrinsics_ok:
        notes.append(
            f"The two sets of stumps look almost the same size, so the lens zoom is uncertain by "
            f"{100.0 * focal_sigma_rel:.0f}%; distances in metres stay hidden. Stand closer to the near stumps."
        )
    if is_panning_camera:
        notes.append(
            "Camera motion/pan detected: Two-Wicket focal length K and vertical gravity are calibrated "
            "(passed directly into NLF), while ground-referenced translation metrics remain gated."
        )

    return PitchCalibration(
        method="two_wicket_geometry",
        camera_matrix_K=K.tolist(),
        rotation_matrix_R=R.tolist(),
        translation_t=tvec.tolist(),
        camera_position_world_m=cam_pos_world.tolist(),
        azimuth_deg=round(az_deg, 2),
        elevation_deg=round(el_deg, 2),
        px_per_meter_at_crease=round(px_per_m, 2),
        reprojection_error_px=None,
        view_class=view_class,
        is_metric_calibrated=(not is_panning_camera) and intrinsics_ok,
        is_intrinsics_calibrated=intrinsics_ok,
        is_panning_camera=bool(is_panning_camera),
        heading_sigma_deg=2.2 if not is_panning_camera else 3.8,
        gravity_sigma_deg=1.4,
        gravity_source="two_wickets",
        calibration_notes=notes,
        pitch_length_m=round(L, 3),
        focal_sigma_rel=round(focal_sigma_rel, 4),
        camera_position_sigma_m=round(sig_z, 3),
    )


def auto_detect_two_wickets(
    video_path: str | Path,
    source_frame_indices: Optional[List[int]] = None,
    start_frame: int = 0,
    end_frame: Optional[int] = None,
    is_panning_camera: bool = False,
    pitch_length_m: float = MCC_PITCH_LENGTH_M,
) -> Optional[PitchCalibration]:
    """Conservatively auto-detect two regulation wickets (near + far) with strict Law 8 invariants.

    Yellow training stumps are found by colour first. Otherwise (RealVideoAudit F5: red, orange and white stumps
    defeated the colour test on 18 of 19 clips) stumps of any colour are found by shape (`detect_stump_sets`), and
    failing that the white crease lines give four crease corners for the pitch-marking solve.

    Guards against false positives on yellow shirts/banners via:
      1. Multi-frame stationarity across 7–9 sampled frames (IQR(h)/med(h) <= 0.08)
      2. Tall vertical post geometry (h/w in [4.5, 45], fill >= 0.40)
      3. Dimensionless MCC Law 8 stump-spacing ratio (0.192 / 0.7112 = 0.270 outer pair; 0.135 adjacent)
      4. Perspective consistency (h_near/h_far in [1.18, 4.50], y_base_near > y_base_far + 10 px)
    """
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    if source_frame_indices and len(source_frame_indices) >= 3:
        pool = source_frame_indices
    else:
        sf = max(0, int(start_frame))
        ef = min(total, int(end_frame)) if end_frame is not None else total
        pool = list(range(sf, max(sf + 1, ef)))

    # Sample up to 9 evenly spaced frames across the clip (focusing on late frames too when bowler clears stumps)
    pick_pos = np.unique(np.linspace(0, len(pool) - 1, min(9, len(pool)), dtype=int))
    pick_abs = [int(pool[int(p)]) for p in pick_pos]
    pick_set = set(pick_abs)

    cap.set(cv2.CAP_PROP_POS_FRAMES, pick_abs[0])
    per_frame_sols: List[Tuple[float, float, float, float, float, float]] = []
    shape_sols: List[Tuple[float, float, float, float, float, float]] = []
    crease_sols: List[Dict[str, Tuple[float, float]]] = []

    def _shape_and_crease(frame: np.ndarray) -> None:
        pair = pair_wickets(detect_stump_sets(frame), w)
        if pair is not None:
            near, far = pair
            shape_sols.append((near["h_px"], near["base_y_px"], far["h_px"], far["base_y_px"], near["x_px"], far["x_px"]))
        corners = detect_crease_corners(frame)
        if corners is not None:
            crease_sols.append(corners)

    for abs_f in range(pick_abs[0], pick_abs[-1] + 1):
        ok, img = cap.read()
        if not ok or img is None:
            break
        if abs_f not in pick_set:
            continue
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        # Saturated yellow/orange-yellow training stumps
        mask = cv2.inRange(hsv, (18, 120, 120), (36, 255, 255))
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        n_cc, _, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
        posts = []
        for i in range(1, n_cc):
            x_c, y_c, bw, bh, area = (int(stats[i][k]) for k in range(5))
            if bh < 55 or bw < 2:
                continue
            aspect = bh / max(bw, 1)
            fill = area / max(bw * bh, 1)
            if 4.0 <= aspect <= 48.0 and fill >= 0.40 and area >= 260:
                posts.append((x_c, y_c, bw, bh))

        if len(posts) < 3:
            _shape_and_crease(img)
            continue

        # Cluster posts into near vs far wickets by largest height jump
        posts.sort(key=lambda p: p[3])
        h_vals = np.array([p[3] for p in posts], dtype=np.float64)
        split = int(np.argmax(np.diff(h_vals))) + 1
        far_posts, near_posts = posts[:split], posts[split:]
        if not far_posts or not near_posts:
            _shape_and_crease(img)
            continue

        def _valid_wicket_cluster(cl: List[Tuple[int, int, int, int]]) -> Tuple[bool, bool, float, float, float]:
            # Returns (is_valid_cluster, passes_law8_spacing, h_rep, y_base, x_center)
            h_rep = float(max(p[3] for p in cl))
            # Filter outliers inconsistent in base-y or height
            base_med = float(np.median([p[1] + p[3] for p in cl]))
            clean = [
                p for p in cl
                if abs((p[1] + p[3]) - base_med) <= max(6.0, 0.05 * h_rep)
                and (p[3] / h_rep) >= 0.80
            ]
            if not clean:
                return False, False, 0.0, 0.0, 0.0
            h_clean = float(max(p[3] for p in clean))
            y_base = float(np.mean([p[1] + p[3] for p in clean]))
            xs = sorted(p[0] + 0.5 * p[2] for p in clean)
            x_ctr = float(np.mean(xs))
            law8_ok = False
            if 2 <= len(clean) <= 3:
                span_ratio = (xs[-1] - xs[0]) / max(h_clean, 1.0)
                # MCC Law 8: outer off-to-leg spacing/height = 0.192/0.7112 = 0.270; adjacent = 0.135
                if (0.21 <= span_ratio <= 0.315) or (len(clean) == 2 and 0.105 <= span_ratio <= 0.165):
                    law8_ok = True
            return True, law8_ok, h_clean, y_base, x_ctr

        ok_n, law8_n, h_n, yb_n, xc_n = _valid_wicket_cluster(near_posts)
        ok_f, law8_f, h_f, yb_f, xc_f = _valid_wicket_cluster(far_posts)
        if not (ok_n and ok_f and (law8_n or law8_f)) or not (1.18 <= (h_n / max(h_f, 1.0)) <= 4.50 and yb_n > yb_f + 10.0):
            _shape_and_crease(img)
            continue
        per_frame_sols.append((h_n, yb_n, h_f, yb_f, xc_n, xc_f))
    cap.release()

    # Yellow training stumps first (EXP-007); otherwise stumps of any colour by shape, then white creases (Q20).
    method_note = None
    if len(per_frame_sols) < min(3, len(pick_abs)) and len(shape_sols) >= min(3, len(pick_abs)):
        per_frame_sols = shape_sols
        method_note = "Stumps found by shape (thin vertical posts at Law 8 spacing, any colour) at both ends."
    if len(per_frame_sols) < min(3, len(pick_abs)):
        return _calibrate_from_detected_creases(crease_sols, w, h, len(pick_abs), is_panning_camera, pitch_length_m)

    # Require multi-frame stationarity across >=3 frames (rejects transient yellow jerseys/foreground flashes!)

    arr = np.asarray(per_frame_sols, dtype=np.float64)
    hn_med = float(np.median(arr[:, 0]))
    hf_med = float(np.median(arr[:, 2]))
    iqr_n = float(np.percentile(arr[:, 0], 75) - np.percentile(arr[:, 0], 25))
    iqr_f = float(np.percentile(arr[:, 2], 75) - np.percentile(arr[:, 2], 25))
    if (iqr_n / max(hn_med, 1.0)) > 0.08 or (iqr_f / max(hf_med, 1.0)) > 0.08:
        return None

    cal = solve_two_wicket_calibration(
        h_near_px=hn_med,
        base_near_y_px=float(np.median(arr[:, 1])),
        h_far_px=hf_med,
        base_far_y_px=float(np.median(arr[:, 3])),
        width=w,
        height=h,
        roll_deg=0.0,
        near_x_px=float(np.median(arr[:, 4])),
        far_x_px=float(np.median(arr[:, 5])),
        is_panning_camera=is_panning_camera,
        pitch_length_m=pitch_length_m,
    )
    if cal is not None and method_note:
        cal = cal.model_copy(update={"calibration_notes": list(cal.calibration_notes) + [method_note]})
    return cal


def _calibrate_from_detected_creases(
    crease_sols: List[Dict[str, Tuple[float, float]]],
    width: int,
    height: int,
    n_frames: int,
    is_panning_camera: bool,
    pitch_length_m: float,
) -> Optional[PitchCalibration]:
    """Pitch-marking solve from crease corners seen consistently (median over at least 3 frames, corners within 2%
    of the frame width of their median). Kept only when the solve passes its reprojection and focal gates."""
    need = min(3, n_frames)
    if len(crease_sols) < need:
        return None
    med = {k: (float(np.median([c[k][0] for c in crease_sols])), float(np.median([c[k][1] for c in crease_sols]))) for k in crease_sols[0]}
    tol = 0.02 * float(max(width, height))
    stable = [c for c in crease_sols if all(math.hypot(c[k][0] - med[k][0], c[k][1] - med[k][1]) <= tol for k in med)]
    if len(stable) < need:
        return None
    try:
        cal = calibrate_from_mcc_landmarks(med, width, height, is_panning_camera=is_panning_camera, pitch_length_m=pitch_length_m)
    except (ValueError, RuntimeError):
        return None
    if not cal.is_intrinsics_calibrated:
        return None
    return cal.model_copy(
        update={"calibration_notes": list(cal.calibration_notes) + ["Crease corners found from the white crease lines."]}
    )


def _estimate_gravity_up_in_cam(
    up_vectors_cam: np.ndarray,
    valid_mask: np.ndarray,
    background_upright_vectors: Optional[List[np.ndarray]] = None,
) -> Tuple[np.ndarray, str, str, float]:
    """Estimate world gravity-up (+Y_world) in OpenCV camera frame without silent underground clamping.

    Returns:
        (unit_up_cam, description, gravity_source, gravity_sigma_deg)
    """
    cam_neg_y = np.array([0.0, -1.0, 0.0], dtype=np.float64)

    if background_upright_vectors and len(background_upright_vectors) >= 3:
        arr = np.asarray(background_upright_vectors, dtype=np.float64)
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        arr = arr / np.maximum(norms, 1e-6)
        arr = np.where(arr[:, 1:2] > 0, -arr, arr)
        g = np.median(arr, axis=0)
        g /= max(float(np.linalg.norm(g)), 1e-6)
        return (
            g,
            f"gravity from {len(background_upright_vectors)} standing upright background pose frames",
            "standing_bg_bodies",
            3.5,
        )

    valid_ups = up_vectors_cam[valid_mask]
    norms = np.linalg.norm(valid_ups, axis=1, keepdims=True)
    unit_ups = valid_ups / np.maximum(norms, 1e-6)
    unit_ups = np.where(unit_ups[:, 1:2] > 0, -unit_ups, unit_ups)

    n_pre = max(3, int(0.45 * len(unit_ups)))
    pre_ups = unit_ups[:n_pre]
    align = pre_ups @ cam_neg_y
    keep_k = max(2, len(pre_ups) // 2)
    top_idx = np.argsort(align)[-keep_k:]
    g = np.median(pre_ups[top_idx], axis=0)
    g /= max(float(np.linalg.norm(g)), 1e-6)
    return (
        g,
        "pre-delivery upright bowler torso gravity (uncalibrated body proxy; carries ~7.5 deg lean uncertainty)",
        "upright_bowler_torso",
        7.5,
    )


def calibrate_from_3d_motion_and_gravity(
    pelvis_traj_cam_m: np.ndarray,
    up_vectors_cam: np.ndarray,
    width: int,
    height: int,
    fov_deg: float = 55.0,
    joints3d_cam_m: Optional[np.ndarray] = None,
    joint_in_frame: Optional[np.ndarray] = None,
    joint_uncertainties_m: Optional[np.ndarray] = None,
    valid_mask: Optional[np.ndarray] = None,
    bowling_arm_is_right: bool = True,
    is_panning_camera: bool = False,
    background_upright_vectors: Optional[List[np.ndarray]] = None,
    K_override: Optional[np.ndarray] = None,
) -> PitchCalibration:
    """Zero-annotation Motion + Anatomy Gravity Self-Calibration from 3D poses.

    Always marks `is_metric_calibrated=False` and propagates honest `heading_sigma_deg` and
    `gravity_sigma_deg` into Stage 4. Keeps `camera_position_world_m = -R.T @ t` strictly consistent (B15).
    """
    finite_mask = np.all(np.isfinite(pelvis_traj_cam_m), axis=1) & np.all(np.isfinite(up_vectors_cam), axis=1)
    if valid_mask is not None and len(valid_mask) == len(finite_mask):
        valid = finite_mask & valid_mask
        if valid.sum() < 5:
            valid = finite_mask
    else:
        valid = finite_mask

    K = K_override.copy() if K_override is not None else default_camera_matrix(width, height, fov_deg)

    if valid.sum() < 5:
        R_id = np.eye(3, dtype=np.float64)
        t_fb = np.array([0.0, 0.0, 10.0], dtype=np.float64)
        return PitchCalibration(
            method="fallback_uncalibrated",
            camera_matrix_K=K.tolist(),
            rotation_matrix_R=R_id.tolist(),
            translation_t=t_fb.tolist(),
            camera_position_world_m=(-R_id.T @ t_fb).tolist(),
            azimuth_deg=90.0,
            elevation_deg=5.0,
            view_class=CameraViewClass.UNKNOWN,
            is_metric_calibrated=False,
            is_intrinsics_calibrated=(K_override is not None),
            is_panning_camera=is_panning_camera,
            heading_sigma_deg=15.0,
            gravity_sigma_deg=10.0,
            gravity_source="fallback",
            calibration_notes=["Insufficient 3D trajectory frames for motion-gravity self-calibration."],
        )

    pts = pelvis_traj_cam_m[valid]
    notes: List[str] = []

    y_world_in_cam, grav_note, grav_src, grav_sig = _estimate_gravity_up_in_cam(
        up_vectors_cam, valid, background_upright_vectors=background_upright_vectors
    )
    notes.append(f"Gravity axis: {grav_note}.")

    n = len(pts)
    k = max(1, n // 5)
    p_start = np.median(pts[:k], axis=0)
    p_end = np.median(pts[-k:], axis=0)
    disp = p_end - p_start
    disp_horiz = disp - np.dot(disp, y_world_in_cam) * y_world_in_cam
    horiz_norm = float(np.linalg.norm(disp_horiz))

    stride_axis_cam: Optional[np.ndarray] = None
    stride_spread_m = 0.0
    chest_forward_cam: Optional[np.ndarray] = None

    if joints3d_cam_m is not None and joints3d_cam_m.shape[0] == len(finite_mask) and joints3d_cam_m.shape[1] >= 18:
        f_idx = 7 if bowling_arm_is_right else 8
        r_idx = 8 if bowling_arm_is_right else 7

        lsho = joints3d_cam_m[valid, 16]
        rsho = joints3d_cam_m[valid, 17]
        lr_sh = rsho - lsho
        chest_vecs = np.cross(np.broadcast_to(y_world_in_cam, lr_sh.shape), lr_sh)
        chest_h = chest_vecs - np.outer(chest_vecs @ y_world_in_cam, y_world_in_cam)
        late_chest = np.median(chest_h[len(chest_h) // 2 :], axis=0)
        if float(np.linalg.norm(late_chest)) > 0.08:
            chest_forward_cam = late_chest / float(np.linalg.norm(late_chest))

        ankle_ok = valid.copy()
        if joint_in_frame is not None and joint_in_frame.shape[0] == len(finite_mask):
            ankle_ok &= joint_in_frame[:, f_idx] & joint_in_frame[:, r_idx]
        if joint_uncertainties_m is not None and joint_uncertainties_m.shape[0] == len(finite_mask):
            ankle_ok &= (joint_uncertainties_m[:, f_idx] < 0.14) & (joint_uncertainties_m[:, r_idx] < 0.14)

        if int(ankle_ok.sum()) >= 3:
            f_ank = joints3d_cam_m[ankle_ok, f_idx]
            r_ank = joints3d_cam_m[ankle_ok, r_idx]
            foot_diff = f_ank - r_ank
            foot_horiz = foot_diff - np.outer(foot_diff @ y_world_in_cam, y_world_in_cam)
            spreads = np.linalg.norm(foot_horiz, axis=1)
            top_k = max(1, min(5, len(spreads) // 8))
            top_idxs = np.argsort(spreads)[-top_k:]
            stride_spread_m = float(np.median(spreads[top_idxs]))
            if stride_spread_m >= 0.45:
                cand = np.median(foot_horiz[top_idxs], axis=0)
                cand_norm = float(np.linalg.norm(cand))
                if cand_norm > 0.25:
                    cand_unit = cand / cand_norm
                    if chest_forward_cam is not None and float(np.dot(cand_unit, chest_forward_cam)) < -0.25:
                        cand_unit = -cand_unit
                    stride_axis_cam = cand_unit

    disp_unit = (disp_horiz / horiz_norm) if horiz_norm > 1e-4 else None
    pan_inferred = bool(is_panning_camera)
    if (
        not pan_inferred
        and stride_axis_cam is not None
        and disp_unit is not None
        and horiz_norm < 2.2
        and abs(float(np.dot(disp_unit, stride_axis_cam))) < 0.55
    ):
        pan_inferred = True
        notes.append(
            f"Geometric pan override: pelvis camera displacement ({horiz_norm:.2f} m) is nearly orthogonal "
            f"to in-frame anatomical stride (spread={stride_spread_m:.2f} m); locking +X to stride axis."
        )

    heading_sig = 7.5
    if pan_inferred and stride_axis_cam is not None:
        x_world_in_cam = stride_axis_cam
        heading_sig = 9.0
        notes.append(
            f"Panning camera detected: calibrated +X delivery axis from in-frame anatomical stride "
            f"(spread={stride_spread_m:.2f} m)."
        )
    elif (not pan_inferred) and horiz_norm >= 0.90:
        x_world_in_cam = disp_horiz / horiz_norm
        if stride_axis_cam is not None and float(np.dot(x_world_in_cam, stride_axis_cam)) > 0.55:
            x_world_in_cam = 0.72 * x_world_in_cam + 0.28 * stride_axis_cam
            x_world_in_cam /= max(float(np.linalg.norm(x_world_in_cam)), 1e-6)
        heading_sig = 6.5
        notes.append(f"Static camera: calibrated +X delivery axis from {horiz_norm:.2f} m 3D pelvis travel.")
    elif stride_axis_cam is not None:
        x_world_in_cam = stride_axis_cam
        heading_sig = 8.5
        notes.append(
            f"Calibrated +X delivery axis from in-frame anatomical stride (spread={stride_spread_m:.2f} m; "
            f"pelvis travel={horiz_norm:.2f} m)."
        )
    elif horiz_norm >= 0.25:
        x_world_in_cam = disp_horiz / horiz_norm
        heading_sig = 9.5
        notes.append(f"Calibrated +X delivery axis from {horiz_norm:.2f} m 3D pelvis travel.")
    else:
        centered = pts - np.mean(pts, axis=0)
        centered_h = centered - np.outer(centered @ y_world_in_cam, y_world_in_cam)
        _, _, vt = np.linalg.svd(centered_h, full_matrices=False)
        x_world_in_cam = vt[0]
        ref_dir = chest_forward_cam if chest_forward_cam is not None else disp_horiz
        if float(np.linalg.norm(ref_dir)) > 1e-4 and float(np.dot(x_world_in_cam, ref_dir)) < 0.0:
            x_world_in_cam = -x_world_in_cam
        heading_sig = 12.0
        notes.append("Small pelvis displacement and occluded ankles: estimated +X via sign-disambiguated PCA.")

    is_panning_camera = pan_inferred

    # When gravity was inferred only from the running bowler's own torso (`upright_bowler_torso`),
    # a 10-18 deg forward sprint lean biases y_world_in_cam along +X_pitch. Because the cricket
    # pitch is flat (pelvis travel during early run-up is horizontal), removing the torso's
    # sagittal projection onto the early horizontal run-up vector cancels forward sprint lean.
    if grav_src == "upright_bowler_torso" and not is_panning_camera and n >= 10:
        end_early = max(4, int(0.42 * n))
        k_early = max(1, end_early // 4)
        disp_early = np.median(pts[end_early - k_early : end_early], axis=0) - np.median(pts[:k_early], axis=0)
        early_norm = float(np.linalg.norm(disp_early))
        if early_norm < 0.80:
            half_n = max(4, n // 2)
            k_h = max(1, half_n // 4)
            disp_early = np.median(pts[half_n - k_h : half_n], axis=0) - np.median(pts[:k_h], axis=0)
            early_norm = float(np.linalg.norm(disp_early))
        if early_norm >= 0.80:
            x_flat = disp_early / early_norm
            y_proj = y_world_in_cam - float(np.dot(y_world_in_cam, x_flat)) * x_flat
            y_proj_norm = float(np.linalg.norm(y_proj))
            if y_proj_norm > 0.70:
                y_cand = y_proj / y_proj_norm
                lean_corr_deg = math.degrees(
                    math.acos(float(np.clip(np.dot(y_cand, y_world_in_cam), -1.0, 1.0)))
                )
                if lean_corr_deg <= 22.0 and y_cand[1] < -0.5:
                    y_world_in_cam = y_cand
                    grav_src = "bowler_torso_deleaned"
                    grav_sig = 4.5
                    notes.append(
                        f"Sagittal sprint-lean correction: orthogonalized torso gravity against "
                        f"{early_norm:.2f} m early run-up plane ({lean_corr_deg:.1f} deg forward lean removed)."
                    )

    z_world_in_cam = np.cross(x_world_in_cam, y_world_in_cam)
    z_norm = float(np.linalg.norm(z_world_in_cam))
    if z_norm < 1e-6:
        z_world_in_cam = np.array([0.0, 0.0, 1.0], dtype=np.float64)
    else:
        z_world_in_cam = z_world_in_cam / z_norm
    x_world_in_cam = np.cross(y_world_in_cam, z_world_in_cam)
    x_world_in_cam /= max(float(np.linalg.norm(x_world_in_cam)), 1e-6)

    R = np.column_stack([x_world_in_cam, y_world_in_cam, z_world_in_cam])

    mid_pelvis_cam = np.median(pts, axis=0)
    origin_cam = mid_pelvis_cam - 0.95 * y_world_in_cam
    tvec = origin_cam
    # Strict consistency: cam_pos_world ALWAYS equals -R.T @ t (no silent desyncing clamp, EXP-007 B15)
    cam_pos_world = (-R.T @ tvec).reshape(3)

    if cam_pos_world[1] < 0.0:
        notes.append(
            f"Warning: body-estimated gravity placed camera height at {cam_pos_world[1]:.2f} m "
            "(likely pre-delivery sprint lean); supply pitch landmarks/wickets for calibrated gravity."
        )
        grav_sig = max(grav_sig, 9.0)

    az_deg, el_deg = _angles_from_camera_position(cam_pos_world, np.array([0.0, 0.95, 0.0], dtype=np.float64))
    dist_m = max(float(np.linalg.norm(mid_pelvis_cam)), 1.0)
    px_per_m = float(K[0, 0] / dist_m)
    view_class = classify_camera_view(az_deg, el_deg)

    return PitchCalibration(
        method="motion_gravity_self_cal",
        camera_matrix_K=K.tolist(),
        rotation_matrix_R=R.tolist(),
        translation_t=tvec.tolist(),
        camera_position_world_m=cam_pos_world.tolist(),
        azimuth_deg=round(az_deg, 2),
        elevation_deg=round(el_deg, 2),
        px_per_meter_at_crease=round(px_per_m, 2),
        reprojection_error_px=None,
        view_class=view_class,
        is_metric_calibrated=False,
        is_intrinsics_calibrated=(K_override is not None),
        is_panning_camera=is_panning_camera,
        heading_sigma_deg=heading_sig,
        gravity_sigma_deg=grav_sig,
        gravity_source=grav_src,
        calibration_notes=notes,
    )


SELF_CAL_METHODS = ("motion_gravity_self_cal", "fallback_uncalibrated")


def align_stride_axis_sign(
    cal: PitchCalibration,
    joints3d_cam_m: np.ndarray,
    bfc_frame: float,
    ffc_frame: float,
    bowling_arm_is_right: bool,
    min_stride_m: float = 0.30,
) -> PitchCalibration:
    """Point +X (down the pitch) along the delivery stride: rear ankle at back-foot landing to front ankle at
    front-foot landing (RealVideoAudit F6).

    The self-calibration takes the sign of its delivery axis from pelvis travel or, under a pan, from the late-clip
    chest direction, which turns through the follow-through and flipped two audit clips by 180 deg. The stride from
    the back foot to the front foot always points down the pitch. Only self-calibrations are changed (pitch-marking
    and two-wicket solves take the axis from the pitch); a flip rotates the world 180 deg about the vertical.
    """
    if cal.method not in SELF_CAL_METHODS:
        return cal
    j = np.asarray(joints3d_cam_m, dtype=np.float64)
    n = j.shape[0]
    f_i = 7 if bowling_arm_is_right else 8  # front ankle: lank for right-arm bowlers
    r_i = 8 if bowling_arm_is_right else 7
    i_b = int(np.clip(round(float(bfc_frame)), 0, n - 1))
    i_f = int(np.clip(round(float(ffc_frame)), 0, n - 1))
    if i_f <= i_b:
        return cal
    d = j[i_f, f_i] - j[i_b, r_i]
    R = np.asarray(cal.rotation_matrix_R, dtype=np.float64)
    up = R[:, 1]
    d_h = d - float(np.dot(d, up)) * up
    if not np.all(np.isfinite(d_h)) or float(np.linalg.norm(d_h)) < min_stride_m:
        return cal
    if float(np.dot(d_h, R[:, 0])) >= 0.0:
        return cal
    R_new = R @ np.diag([-1.0, 1.0, -1.0])
    t = np.asarray(cal.translation_t, dtype=np.float64)
    cam_pos = (-R_new.T @ t).reshape(3)
    az, el = _angles_from_camera_position(cam_pos, np.array([0.0, 0.95, 0.0], dtype=np.float64))
    return cal.model_copy(
        update={
            "rotation_matrix_R": R_new.tolist(),
            "camera_position_world_m": cam_pos.tolist(),
            "azimuth_deg": round(az, 2),
            "elevation_deg": round(el, 2),
            "view_class": classify_camera_view(az, el),
            "calibration_notes": list(cal.calibration_notes)
            + [
                f"Delivery direction taken from the stride (rear ankle at back-foot landing to front ankle at "
                f"front-foot landing, {float(np.linalg.norm(d_h)):.2f} m); the self-calibrated axis pointed the other way and was turned round."
            ],
        }
    )


# ---------------------------------------------------------------------------------------------------------------
# Any-colour stumps and white creases (RealVideoAudit F5, Q20)
# ---------------------------------------------------------------------------------------------------------------

# Law 8: outer stump spacing / stump height = 0.192 / 0.7112 = 0.270; adjacent = 0.135.
_STUMP_SPAN_RATIO = 2.0 * 0.0960 / MCC_STUMP_HEIGHT_M


def _thin_bar_masks(img_bgr: np.ndarray, bar_px: int) -> List[np.ndarray]:
    """Thin vertical bars of any colour: one mask per channel (grey, saturation, Lab a and b) and polarity (white and
    black top-hat with a horizontal structuring element a few bars wide).

    Polarities stay apart because the gaps between stumps are themselves thin bars of the opposite polarity; mixed
    into one response they would join the three stumps into one blob.
    """
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    lab = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2LAB)
    k = cv2.getStructuringElement(cv2.MORPH_RECT, (max(5, 3 * bar_px) | 1, 1))
    masks: List[np.ndarray] = []
    for ch in (gray, hsv[:, :, 1], lab[:, :, 1], lab[:, :, 2]):
        for op in (cv2.MORPH_TOPHAT, cv2.MORPH_BLACKHAT):
            resp = cv2.morphologyEx(ch, op, k).astype(np.float32)
            thr = max(22.0, float(np.percentile(resp, 99.0)) * 0.6)
            masks.append((resp >= thr).astype(np.uint8) * 255)
    return masks


def _stump_sets_from_posts(posts: List[Tuple[float, float, float, float]]) -> List[Dict[str, float]]:
    """Groups of 2 or 3 posts `(x_center, top, base, width)` of equal height on one base line at Law 8 spacing,
    standing alone: a matching post within 1.5 spacings on either side (a fence, railings, window bars) rejects it."""
    posts = sorted(posts, key=lambda p: p[0])
    sets: List[Dict[str, float]] = []
    used: set = set()
    for i, p in enumerate(posts):
        hp = p[2] - p[1]
        group = [i]
        for j in range(i + 1, len(posts)):
            q = posts[j]
            hq = q[2] - q[1]
            if q[0] - p[0] > 0.40 * hp:
                break
            if abs(q[2] - p[2]) <= max(4.0, 0.06 * hp) and 0.80 <= hq / hp <= 1.25:
                group.append(j)
        if len(group) < 2:
            continue
        group = group[:3]
        xs = [posts[g][0] for g in group]
        hs = [posts[g][2] - posts[g][1] for g in group]
        h_rep = float(np.median(hs))
        span = (xs[-1] - xs[0]) / max(h_rep, 1.0)
        if len(group) == 3:
            gaps = np.diff(xs)
            ok = (0.20 <= span <= 0.34) and 0.6 <= gaps[0] / max(gaps[1], 1e-6) <= 1.6
        else:
            ok = 0.10 <= span <= 0.17
        if ok:
            gap = (xs[-1] - xs[0]) / (len(group) - 1)
            base = float(np.mean([posts[g][2] for g in group]))
            ok = not any(
                k not in group
                and abs(q[2] - base) <= max(4.0, 0.06 * h_rep)
                and 0.80 <= (q[2] - q[1]) / h_rep <= 1.25
                and (xs[0] - 1.5 * gap <= q[0] < xs[0] or xs[-1] < q[0] <= xs[-1] + 1.5 * gap)
                for k, q in enumerate(posts)
            )
        if not ok or any(g in used for g in group):
            continue
        used.update(group)
        sets.append({
            "h_px": h_rep,
            "base_y_px": float(np.mean([posts[g][2] for g in group])),
            "x_px": float(np.mean(xs)),
            "n_posts": float(len(group)),
            "score": float(len(group)) + 1.0 - abs(span - (_STUMP_SPAN_RATIO if len(group) == 3 else 0.5 * _STUMP_SPAN_RATIO)) * 5.0,
        })
    return sets


def detect_stump_sets(img_bgr: np.ndarray, min_height_px: int = 18) -> List[Dict[str, float]]:
    """Stump sets of any colour in one frame: 2 or 3 thin vertical posts of equal height on one base line, with
    the Law 8 spacing (outer span 0.27 x height for three posts, 0.135 x height for two adjacent posts).

    Each bar mask is searched on its own; where sets from different masks overlap (the stumps in one mask, the gaps
    between them in another) the one with more posts, then the better spacing, is kept.
    Returns dicts `{h_px, base_y_px, x_px, n_posts, score}`, tallest first.
    """
    h, w = img_bgr.shape[:2]
    bar_px = max(3, int(round(w / 160.0)))
    v_len = max(6, min_height_px // 2)
    open_k = cv2.getStructuringElement(cv2.MORPH_RECT, (1, v_len))
    close_k = cv2.getStructuringElement(cv2.MORPH_RECT, (1, 5))
    candidates: List[Dict[str, float]] = []
    for mask in _thin_bar_masks(img_bgr, bar_px):
        mask = cv2.morphologyEx(cv2.morphologyEx(mask, cv2.MORPH_OPEN, open_k), cv2.MORPH_CLOSE, close_k)
        n_cc, _, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
        posts: List[Tuple[float, float, float, float]] = []
        for i in range(1, n_cc):
            x0, y0, bw, bh, area = (int(stats[i][c]) for c in range(5))
            if bh < min_height_px or bw > 3 * bar_px + 4 or bh / max(bw, 1) < 4.0:
                continue
            if area / max(bw * bh, 1) < 0.35:
                continue
            posts.append((x0 + 0.5 * bw, float(y0), float(y0 + bh), float(bw)))
        candidates.extend(_stump_sets_from_posts(posts))
    candidates.sort(key=lambda s: (-s["n_posts"], -s["score"]))
    sets: List[Dict[str, float]] = []
    for s in candidates:
        if any(
            abs(s["x_px"] - k["x_px"]) < 0.3 * k["h_px"] and abs(s["base_y_px"] - k["base_y_px"]) < 0.1 * k["h_px"]
            for k in sets
        ):
            continue
        sets.append(s)
    sets.sort(key=lambda s: -s["h_px"])
    return sets


def pair_wickets(sets: List[Dict[str, float]], width: int) -> Optional[Tuple[Dict[str, float], Dict[str, float]]]:
    """Near and far wicket from candidate stump sets: the near set shows all three stumps and is taller and lower in
    the frame, with a perspective height ratio of 1.18 to 4.5, both roughly on one line down the pitch."""
    best: Optional[Tuple[float, Dict[str, float], Dict[str, float]]] = None
    for a in sets:
        for b in sets:
            if a is b or a["n_posts"] < 3:
                continue
            ratio = a["h_px"] / max(b["h_px"], 1.0)
            if not (1.18 <= ratio <= 4.5 and a["base_y_px"] > b["base_y_px"] + 10.0):
                continue
            if abs(a["x_px"] - b["x_px"]) > 0.35 * width:
                continue
            sc = a["score"] + b["score"]
            if best is None or sc > best[0]:
                best = (sc, a, b)
    return (best[1], best[2]) if best is not None else None


def detect_crease_corners(img_bgr: np.ndarray) -> Optional[Dict[str, Tuple[float, float]]]:
    """Bowling-end crease corners from white lines on the pitch, for a camera behind or in front of the bowler.

    White paint is bright and unsaturated. Near-horizontal line segments are grouped into crease lines and steep
    segments into the two return creases; their four crossings are the bowling-crease and popping-crease corners.
    The lower (nearer) horizontal line is the bowling crease when filmed from behind. Returns the four named
    landmarks, or None when the lines are not found cleanly. The pitch-marking solve then checks them (reprojection
    and focal-length uncertainty gates), so a wrong guess does not calibrate.
    """
    h, w = img_bgr.shape[:2]
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    v_thr = max(170.0, float(np.percentile(hsv[:, :, 2], 97.0)))
    mask = ((hsv[:, :, 2] >= v_thr) & (hsv[:, :, 1] <= 60)).astype(np.uint8) * 255
    mask[: int(0.25 * h)] = 0
    lines = cv2.HoughLinesP(mask, 1, np.pi / 360.0, threshold=40, minLineLength=max(30, w // 12), maxLineGap=max(6, w // 160))
    if lines is None:
        return None
    horiz: List[Tuple[float, float, float, float]] = []
    steep: List[Tuple[float, float, float, float]] = []
    for x1, y1, x2, y2 in np.asarray(lines, dtype=np.float64).reshape(-1, 4):
        ang = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180.0
        if ang <= 12.0 or ang >= 168.0:
            horiz.append((x1, y1, x2, y2))
        elif 25.0 <= ang <= 155.0:
            steep.append((x1, y1, x2, y2))

    def _cluster_y(segs: List[Tuple[float, float, float, float]]) -> List[float]:
        ys = sorted(0.5 * (s[1] + s[3]) for s in segs)
        groups: List[List[float]] = []
        for y in ys:
            if groups and y - groups[-1][-1] <= max(4.0, 0.012 * h):
                groups[-1].append(y)
            else:
                groups.append([y])
        return [float(np.mean(g)) for g in groups if len(g) >= 1]

    rows = _cluster_y(horiz)
    if len(rows) < 2 or len(steep) < 2:
        return None
    y_near, y_far = rows[-1], rows[-2]
    if y_near - y_far < 0.02 * h:
        return None
    mid_x = 0.5 * w
    left = [s for s in steep if 0.5 * (s[0] + s[2]) < mid_x]
    right = [s for s in steep if 0.5 * (s[0] + s[2]) >= mid_x]
    if not left or not right:
        return None

    def _longest(segs: List[Tuple[float, float, float, float]]) -> Tuple[float, float, float, float]:
        return max(segs, key=lambda s: math.hypot(s[2] - s[0], s[3] - s[1]))

    def _x_at(seg: Tuple[float, float, float, float], y: float) -> float:
        x1, y1, x2, y2 = seg
        if abs(y2 - y1) < 1e-6:
            return 0.5 * (x1 + x2)
        return x1 + (y - y1) * (x2 - x1) / (y2 - y1)

    sl, sr = _longest(left), _longest(right)
    pts = {
        "bowling_crease_off": (_x_at(sl, y_near), y_near),
        "bowling_crease_leg": (_x_at(sr, y_near), y_near),
        "popping_crease_off": (_x_at(sl, y_far), y_far),
        "popping_crease_leg": (_x_at(sr, y_far), y_far),
    }
    if not all(0.0 <= p[0] < w for p in pts.values()):
        return None
    return pts


def transform_cam_to_pitch_world(
    points_cam_m: np.ndarray,
    calibration: PitchCalibration,
) -> np.ndarray:
    """Transform (..., 3) points from OpenCV camera coordinates (m) to canonical Pitch World Frame (m)."""
    R = np.asarray(calibration.rotation_matrix_R, dtype=np.float64)
    t = np.asarray(calibration.translation_t, dtype=np.float64)
    pts = np.asarray(points_cam_m, dtype=np.float64)
    return (pts - t) @ R
