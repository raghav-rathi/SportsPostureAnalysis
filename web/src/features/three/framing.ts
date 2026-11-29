/**
 * Body framing for the camera presets: a smoothed body-centre track (the camera follows it) and the body's
 * bounding-sphere radius over the whole clip, so every preset frames the whole body on every frame,
 * including the raised arm at release and the follow-through.
 */
import type { TelemetryV2 } from "../../lib/types";
import { clamp, finite3 } from "./skeleton";

export interface BodyTrack {
  n: number;
  /** Smoothed body centre per frame, xyz interleaved. */
  centre: Float32Array;
  /** Bounding-sphere radius (metres) of the whole body over the clip, around the centre, with a flesh margin. */
  radius: number;
}

/** Margin for flesh, head top and fingertips beyond the joint centres. */
const FLESH_M = 0.2;
/** A frame whose joints spread farther than this from their centre is a tracking glitch, not a pose. */
const GLITCH_M = 2.4;

export function computeBodyTrack(telemetry: TelemetryV2): BodyTrack {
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

  let radius = 0;
  for (let f = 0; f < n; f++) {
    const P = J3[f];
    if (!valid[f] || !P) continue;
    const cx = centre[f * 3], cy = centre[f * 3 + 1], cz = centre[f * 3 + 2];
    let frameMax = 0;
    for (let j = 0; j < P.length; j++) {
      const p = P[j];
      if (!finite3(p)) continue;
      frameMax = Math.max(frameMax, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz));
    }
    if (frameMax <= GLITCH_M) radius = Math.max(radius, frameMax);
  }
  return { n, centre, radius: clamp(radius + FLESH_M, 0.75, 2.2) };
}
