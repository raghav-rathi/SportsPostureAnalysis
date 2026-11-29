/**
 * Body framing for the camera presets: a smoothed body-centre track (the camera follows it) and the body's
 * bounding-sphere radius over the action window, so every preset frames the whole body.
 */
import type { BowlingArm, TelemetryV2 } from "../../lib/types";
import { J, type JointName, clamp, finite3, sides } from "./skeleton";
import type { PitchEventFrames } from "./types";

export interface BodyTrack {
  n: number;
  /** Smoothed body centre per frame, xyz interleaved. */
  centre: Float32Array;
  /** Bounding-sphere radius (metres) of the whole body over the action window, with a flesh margin. */
  radius: number;
  /** Bowling-shoulder offset from the centre per frame, xyz interleaved (bowling-arm camera target). */
  shoulder: Float32Array;
  /** Bowling-arm reach sphere radius (shoulder to fingertips plus margin). */
  armRadius: number;
}

/** Margin for flesh, head top and hands beyond the joint centres. */
const FLESH_M = 0.16;

export function computeBodyTrack(telemetry: TelemetryV2, arm: BowlingArm, events: PitchEventFrames): BodyTrack {
  const J3 = telemetry.joints3d_world_m ?? [];
  const n = J3.length;
  const raw = new Float32Array(n * 3);
  const valid = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    const P = J3[f];
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    let k = 0;
    for (let j = 0; j < (P?.length ?? 0); j++) {
      const p = P[j];
      if (!finite3(p)) continue;
      k++;
      if (p[0] < x0) x0 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[2] < z0) z0 = p[2];
      if (p[0] > x1) x1 = p[0];
      if (p[1] > y1) y1 = p[1];
      if (p[2] > z1) z1 = p[2];
    }
    if (k >= 8) {
      valid[f] = 1;
      raw[f * 3] = (x0 + x1) / 2;
      raw[f * 3 + 1] = (y0 + y1) / 2;
      raw[f * 3 + 2] = (z0 + z1) / 2;
    }
  }
  // Hold the nearest valid centre across gaps.
  let last = -1;
  for (let f = 0; f < n; f++) {
    if (valid[f]) last = f;
    else if (last >= 0) raw.copyWithin(f * 3, last * 3, last * 3 + 3);
  }
  const firstValid = valid.indexOf(1);
  for (let f = 0; f < firstValid; f++) raw.copyWithin(f * 3, firstValid * 3, firstValid * 3 + 3);

  // Moving average over about 0.12 s so the follow camera does not shake with tracking jitter.
  const fps = telemetry.analysis_fps > 0 ? telemetry.analysis_fps : 30;
  const w = Math.max(1, Math.round(0.06 * fps));
  const centre = new Float32Array(n * 3);
  for (let f = 0; f < n; f++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    for (let i = Math.max(0, f - w); i <= Math.min(n - 1, f + w); i++) {
      sx += raw[i * 3];
      sy += raw[i * 3 + 1];
      sz += raw[i * 3 + 2];
      c++;
    }
    centre[f * 3] = sx / c;
    centre[f * 3 + 1] = sy / c;
    centre[f * 3 + 2] = sz / c;
  }

  // Action window: back-foot landing (minus 0.1 s) to follow-through, else the whole clip.
  const lo = events.bfc != null ? clamp(Math.round(events.bfc - 0.1 * fps), 0, n - 1) : 0;
  const hi = events.ft != null ? clamp(Math.round(events.ft), lo, n - 1) : n - 1;
  const s = sides(arm);
  const sho = J[`${s.bowl}sho` as JointName];
  const wri = J[`${s.bowl}wri` as JointName];
  const han = J[`${s.bowl}han` as JointName];
  let radius = 0;
  let reach = 0;
  const shoulder = new Float32Array(n * 3);
  for (let f = 0; f < n; f++) {
    const P = J3[f];
    const cx = centre[f * 3], cy = centre[f * 3 + 1], cz = centre[f * 3 + 2];
    const sh = P?.[sho];
    if (finite3(sh)) {
      shoulder[f * 3] = sh[0] - cx;
      shoulder[f * 3 + 1] = sh[1] - cy;
      shoulder[f * 3 + 2] = sh[2] - cz;
    } else if (f > 0) {
      shoulder.copyWithin(f * 3, (f - 1) * 3, f * 3);
    }
    if (f < lo || f > hi || !valid[f] || !P) continue;
    for (let j = 0; j < P.length; j++) {
      const p = P[j];
      if (!finite3(p)) continue;
      const d = Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz);
      if (d > radius) radius = d;
    }
    const tip = finite3(P[han]) ? P[han] : P[wri];
    if (finite3(sh) && finite3(tip)) reach = Math.max(reach, Math.hypot(tip[0] - sh[0], tip[1] - sh[1], tip[2] - sh[2]));
  }
  return {
    n,
    centre,
    radius: clamp(radius + FLESH_M, 0.75, 1.8),
    shoulder,
    armRadius: clamp(reach + 0.18, 0.6, 1.1),
  };
}
