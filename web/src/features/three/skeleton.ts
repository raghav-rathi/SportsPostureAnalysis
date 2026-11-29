/**
 * SMPL-24 skeleton, body-part keys and pure pose helpers shared by the 3D viewer and its hosts.
 * No three.js here: hosts (workbench, compare) may import this module without pulling the 3D chunk.
 *
 * World frame (src/bowling_biomech/constants.py): +X down the pitch toward the striker, +Y up, +Z the
 * bowler's right. `joints3d_world_m` is ground-zeroed by the backend.
 */
import type { BowlingArm, TelemetryV2 } from "../../lib/types";
import type { DiffHeat, PitchGhostData } from "./types";

export const SMPL24_JOINTS = [
  "pelv", "lhip", "rhip", "spi1", "lkne", "rkne", "spi2", "lank",
  "rank", "spi3", "ltoe", "rtoe", "neck", "lcla", "rcla", "head",
  "lsho", "rsho", "lelb", "relb", "lwri", "rwri", "lhan", "rhan",
] as const;
export type JointName = (typeof SMPL24_JOINTS)[number];
export const J = Object.fromEntries(SMPL24_JOINTS.map((n, i) => [n, i])) as Record<JointName, number>;

/** Joint index of each joint's left/right counterpart (itself on the midline). */
const MIRROR_INDEX = SMPL24_JOINTS.map((n) => (n[0] === "l" || n[0] === "r" ? J[`${n[0] === "l" ? "r" : "l"}${n.slice(1)}` as JointName] : J[n]));

/**
 * Mirror a pose across the pitch centre line: negate z and swap each left/right joint pair, so a mirrored
 * left-arm bowler's bowling arm sits on the right-arm indices (and the front and back legs follow).
 */
export function mirrorPose(fr: number[][]): number[][] {
  return swapSides(fr).map((p) => (p ? [p[0], p[1], -p[2]] : p));
}

/** Swap each left/right joint pair of a per-joint array (pose, sigma). */
export function swapSides<T>(fr: T[]): T[] {
  return fr.map((_, i) => fr[MIRROR_INDEX[i] ?? i]);
}

export type Vec3 = [number, number, number];
export type Pose = number[][];

export const finite3 = (p: ArrayLike<number> | null | undefined): p is number[] =>
  !!p && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Side helpers: the bowling arm, and the front leg (opposite side for a conventional action). */
export function sides(arm: BowlingArm) {
  const b = arm === "right" ? "r" : "l";
  const o = arm === "right" ? "l" : "r";
  return { bowl: b, lead: o, front: o, back: b } as const;
}

/**
 * Body segments that carry an angle and can be coloured by the difference heat.
 * `DiffHeat.segmentDeltaDeg` keys may be any of these, or a group key (`arm`, `lead`, `legs`, `trunk`, `head`)
 * which applies to every segment in the group without its own key.
 */
export const DIFF_SEGMENTS = [
  "pelvis",
  "trunk",
  "head",
  "bowling_upper_arm",
  "bowling_forearm",
  "lead_upper_arm",
  "lead_forearm",
  "front_thigh",
  "front_shank",
  "back_thigh",
  "back_shank",
] as const;
export type DiffSegment = (typeof DIFF_SEGMENTS)[number];

export const DIFF_SEGMENT_GROUP: Record<DiffSegment, "trunk" | "head" | "arm" | "lead" | "legs"> = {
  pelvis: "trunk",
  trunk: "trunk",
  head: "head",
  bowling_upper_arm: "arm",
  bowling_forearm: "arm",
  lead_upper_arm: "lead",
  lead_forearm: "lead",
  front_thigh: "legs",
  front_shank: "legs",
  back_thigh: "legs",
  back_shank: "legs",
};

export const DIFF_SEGMENT_LABEL: Record<DiffSegment, string> = {
  pelvis: "Hips",
  trunk: "Trunk",
  head: "Head",
  bowling_upper_arm: "Bowling upper arm",
  bowling_forearm: "Bowling forearm",
  lead_upper_arm: "Front upper arm",
  lead_forearm: "Front forearm",
  front_thigh: "Front thigh",
  front_shank: "Front shin",
  back_thigh: "Back thigh",
  back_shank: "Back shin",
};

/** The two joints whose direction defines each segment. */
export function segmentJoints(arm: BowlingArm): Record<DiffSegment, [number, number]> {
  const s = sides(arm);
  const j = (n: string) => J[n as JointName];
  return {
    pelvis: [J.lhip, J.rhip],
    trunk: [J.pelv, J.neck],
    head: [J.neck, J.head],
    bowling_upper_arm: [j(`${s.bowl}sho`), j(`${s.bowl}elb`)],
    bowling_forearm: [j(`${s.bowl}elb`), j(`${s.bowl}wri`)],
    lead_upper_arm: [j(`${s.lead}sho`), j(`${s.lead}elb`)],
    lead_forearm: [j(`${s.lead}elb`), j(`${s.lead}wri`)],
    front_thigh: [j(`${s.front}hip`), j(`${s.front}kne`)],
    front_shank: [j(`${s.front}kne`), j(`${s.front}ank`)],
    back_thigh: [j(`${s.back}hip`), j(`${s.back}kne`)],
    back_shank: [j(`${s.back}kne`), j(`${s.back}ank`)],
  };
}

/** Looks up a segment's value in a heat record: its own key first, then its group key. */
export function heatValue(rec: Record<string, number>, seg: DiffSegment): number | undefined {
  const own = rec[seg];
  if (Number.isFinite(own)) return own;
  const g = rec[DIFF_SEGMENT_GROUP[seg]];
  return Number.isFinite(g) ? g : undefined;
}

/** Index of the frame nearest t = 0 (front-foot landing) in a time-relative-to-FFC series. */
export function nearestZeroIndex(times: ArrayLike<number> | null | undefined, n: number): number {
  if (!times || times.length === 0) return Math.max(0, Math.floor(n / 2));
  let best = 0;
  let bestAbs = Infinity;
  for (let i = 0; i < times.length; i++) {
    const a = Math.abs(times[i]);
    if (Number.isFinite(a) && a < bestAbs) {
      bestAbs = a;
      best = i;
    }
  }
  return best;
}

/** Front-foot landing frame: the event if given, else the frame nearest t = 0. */
export function ffcFrameOf(telemetry: TelemetryV2, ffc: number | null | undefined): number {
  const n = telemetry.joints3d_world_m?.length ?? 0;
  if (ffc != null && Number.isFinite(ffc)) return clamp(Math.round(ffc), 0, Math.max(0, n - 1));
  return clamp(nearestZeroIndex(telemetry.time_rel_ffc_ms, n), 0, Math.max(0, n - 1));
}

export interface AlignedGhost {
  /** Ghost pose at the primary frame, or null outside the ghost's time range. */
  poseAt: (frame: number) => Pose | null;
  /** The ghost's own frame nearest the pose shown at the primary frame (for its per-frame noise). */
  sourceFrameAt: (frame: number) => number | null;
  /** Horizontal offset applied to the ghost (metres). */
  offset: { dx: number; dz: number };
}

/**
 * Aligns a ghost to the primary clip: in time by `time_rel_ffc_ms` (linear interpolation of `ghost.t`, hidden
 * outside its range) and in space at the pelvis at front-foot landing (horizontal only). `mirror` flips the
 * ghost across the pitch centre line before alignment. `hold` pins the ghost to one of its own frames.
 */
export function alignGhost(telemetry: TelemetryV2, ghost: PitchGhostData, ffcFrame: number): AlignedGhost | null {
  const raw = ghost.joints;
  if (!raw || raw.length === 0) return null;
  const G = ghost.mirror ? raw.map(mirrorPose) : raw;
  const gT = ghost.t && ghost.t.length === G.length ? ghost.t : null;
  const times = telemetry.time_rel_ffc_ms ?? [];
  const gFfc = gT ? nearestZeroIndex(gT, G.length) : clamp(ffcFrame, 0, G.length - 1);
  const ours = telemetry.joints3d_world_m?.[ffcFrame]?.[J.pelv];
  const theirs = G[gFfc]?.[J.pelv];
  const dx = finite3(ours) && finite3(theirs) ? ours[0] - theirs[0] : 0;
  const dz = finite3(ours) && finite3(theirs) ? ours[2] - theirs[2] : 0;
  const cache = new Map<number, Pose | null>();
  /** Unlinked compare: one fixed ghost frame whatever the primary frame. */
  const hold = typeof ghost.hold === "number" && Number.isFinite(ghost.hold) ? clamp(Math.round(ghost.hold), 0, G.length - 1) : null;

  /** Ghost frames bracketing the primary frame and the blend between them, or null outside the ghost's range. */
  const locate = (frame: number): { i0: number; i1: number; alpha: number } | null => {
    if (hold !== null) return { i0: hold, i1: hold, alpha: 0 };
    if (gT) {
      const t = times[frame];
      const m = gT.length;
      if (!Number.isFinite(t) || t < gT[0] || t > gT[m - 1]) return null;
      let lo = 0;
      let hi = m - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (gT[mid] <= t) lo = mid;
        else hi = mid;
      }
      const span = gT[hi] - gT[lo];
      return { i0: lo, i1: hi, alpha: span > 1e-6 ? clamp((t - gT[lo]) / span, 0, 1) : 0 };
    }
    return frame < 0 || frame >= G.length ? null : { i0: frame, i1: frame, alpha: 0 };
  };

  const poseAt = (frame: number): Pose | null => {
    const hit = cache.get(frame);
    if (hit !== undefined) return hit;
    const loc = locate(frame);
    let pose: Pose | null = null;
    if (loc) {
      const { alpha } = loc;
      const A = G[loc.i0];
      const B = G[loc.i1];
      if (A && B && A.length >= 24 && B.length >= 24) {
        pose = new Array(24);
        for (let j = 0; j < 24; j++) {
          const a = A[j];
          const b = B[j];
          pose[j] =
            finite3(a) && finite3(b)
              ? [a[0] + (b[0] - a[0]) * alpha + dx, a[1] + (b[1] - a[1]) * alpha, a[2] + (b[2] - a[2]) * alpha + dz]
              : [NaN, NaN, NaN];
        }
      }
    }
    if (cache.size > 2048) cache.clear();
    cache.set(frame, pose);
    return pose;
  };
  const sourceFrameAt = (frame: number): number | null => {
    const loc = locate(frame);
    return loc ? (loc.alpha < 0.5 ? loc.i0 : loc.i1) : null;
  };
  return { poseAt, sourceFrameAt, offset: { dx, dz } };
}

const RAD = 180 / Math.PI;

/**
 * Segment-by-segment difference between two poses for `PitchViewer.diffHeat`: the 3D angle between each
 * segment's direction in A and in B, and its noise floor (95%, 1.96 x the combined direction uncertainty
 * from the per-joint sigmas; B's sigmas default to A's when unknown).
 */
export function computeDiffHeat(
  arm: BowlingArm,
  a: Pose | null | undefined,
  b: Pose | null | undefined,
  sigmaA: ArrayLike<number> | null | undefined,
  sigmaB?: ArrayLike<number> | null
): DiffHeat | null {
  if (!a || !b) return null;
  const segs = segmentJoints(arm);
  const segmentDeltaDeg: Record<string, number> = {};
  const noiseDeg: Record<string, number> = {};
  for (const key of DIFF_SEGMENTS) {
    const [p, c] = segs[key];
    const a0 = a[p];
    const a1 = a[c];
    const b0 = b[p];
    const b1 = b[c];
    if (!finite3(a0) || !finite3(a1) || !finite3(b0) || !finite3(b1)) continue;
    const ax = a1[0] - a0[0], ay = a1[1] - a0[1], az = a1[2] - a0[2];
    const bx = b1[0] - b0[0], by = b1[1] - b0[1], bz = b1[2] - b0[2];
    const la = Math.hypot(ax, ay, az);
    const lb = Math.hypot(bx, by, bz);
    if (la < 1e-3 || lb < 1e-3) continue;
    const cos = clamp((ax * bx + ay * by + az * bz) / (la * lb), -1, 1);
    segmentDeltaDeg[key] = Math.acos(cos) * RAD;
    const sa = Math.hypot(Number(sigmaA?.[p]) || 0, Number(sigmaA?.[c]) || 0);
    const sbP = sigmaB ? Number(sigmaB[p]) || 0 : Number(sigmaA?.[p]) || 0;
    const sbC = sigmaB ? Number(sigmaB[c]) || 0 : Number(sigmaA?.[c]) || 0;
    const sb = Math.hypot(sbP, sbC);
    const angA = Math.atan2(sa, la);
    const angB = Math.atan2(sb, lb);
    noiseDeg[key] = 1.96 * Math.hypot(angA, angB) * RAD;
  }
  return Object.keys(segmentDeltaDeg).length ? { segmentDeltaDeg, noiseDeg } : null;
}
