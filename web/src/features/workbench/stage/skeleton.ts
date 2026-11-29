/**
 * Body model helpers for the video overlay: SMPL-24 joints, bones coloured by data role, joint-name
 * normalisation, joint angles with propagated intervals, and a per-frame affine camera fit used for the
 * calibrated ruler and plumb line.
 */
import type { DataColourKey } from "../../../ui";

export type P2 = [number, number];

/** Canonical SMPL-24 order (src/bowling_biomech/constants.py SMPL24_JOINTS; telemetry.joint_names). */
export const SMPL24 = [
  "pelv", "lhip", "rhip", "spi1", "lkne", "rkne", "spi2", "lank",
  "rank", "spi3", "ltoe", "rtoe", "neck", "lcla", "rcla", "head",
  "lsho", "rsho", "lelb", "relb", "lwri", "rwri", "lhan", "rhan",
] as const;
export type JointName = (typeof SMPL24)[number];
export const JI = Object.fromEntries(SMPL24.map((n, i) => [n, i])) as Record<JointName, number>;

export const BONES: Array<[number, number]> = [
  [JI.pelv, JI.lhip], [JI.pelv, JI.rhip], [JI.pelv, JI.spi1],
  [JI.lhip, JI.lkne], [JI.rhip, JI.rkne], [JI.spi1, JI.spi2],
  [JI.lkne, JI.lank], [JI.rkne, JI.rank], [JI.spi2, JI.spi3],
  [JI.lank, JI.ltoe], [JI.rank, JI.rtoe], [JI.spi3, JI.neck],
  [JI.spi3, JI.lcla], [JI.spi3, JI.rcla], [JI.neck, JI.head],
  [JI.lcla, JI.lsho], [JI.rcla, JI.rsho], [JI.lsho, JI.lelb],
  [JI.rsho, JI.relb], [JI.lelb, JI.lwri], [JI.relb, JI.rwri],
  [JI.lwri, JI.lhan], [JI.rwri, JI.rhan],
];

/** Layer group a bone belongs to (WorkbenchLayers.segments). Head and neck follow the trunk toggle. */
export type SegmentGroup = "legs" | "trunk" | "arm" | "lead";

const LEG_JOINTS: Record<string, true> = { pelv: true, lhip: true, rhip: true, lkne: true, rkne: true, lank: true, rank: true, ltoe: true, rtoe: true };

/** Data colour role of a bone, coloured by its child joint and the bowling arm. */
export function boneRole(child: number, arm: "right" | "left"): { colour: DataColourKey; group: SegmentGroup } {
  const b = arm === "right" ? "r" : "l";
  const name = SMPL24[child];
  if (LEG_JOINTS[name]) return { colour: "legs", group: "legs" };
  if (name === "head") return { colour: "head", group: "trunk" };
  if (name === `${b}elb` || name === `${b}wri`) return { colour: "arm", group: "arm" };
  if (name === `${b}han`) return { colour: "wrist", group: "arm" };
  if (/(elb|wri|han)$/.test(name)) return { colour: "lead", group: "lead" };
  return { colour: "trunk", group: "trunk" };
}

export function jointRole(idx: number, arm: "right" | "left"): { colour: DataColourKey; group: SegmentGroup } {
  const b = arm === "right" ? "r" : "l";
  const name = SMPL24[idx];
  if (LEG_JOINTS[name]) return { colour: "legs", group: "legs" };
  if (name === "head") return { colour: "head", group: "trunk" };
  if (name === `${b}wri` || name === `${b}han`) return { colour: "wrist", group: "arm" };
  if (name === `${b}elb`) return { colour: "arm", group: "arm" };
  if (/(elb|wri|han)$/.test(name)) return { colour: "lead", group: "lead" };
  return { colour: "trunk", group: "trunk" };
}

const LONG_NAMES: Record<string, JointName> = {
  pelvis: "pelv", spine1: "spi1", spine2: "spi2", spine3: "spi3", neck: "neck", head: "head",
  left_hip: "lhip", right_hip: "rhip", left_knee: "lkne", right_knee: "rkne", left_ankle: "lank", right_ankle: "rank",
  left_foot: "ltoe", right_foot: "rtoe", left_toe: "ltoe", right_toe: "rtoe", left_collar: "lcla", right_collar: "rcla",
  left_shoulder: "lsho", right_shoulder: "rsho", left_elbow: "lelb", right_elbow: "relb", left_wrist: "lwri",
  right_wrist: "rwri", left_hand: "lhan", right_hand: "rhan",
};

/** Accepts short SMPL names ("relb") and long ones ("right_elbow", "R_Elbow", "Right elbow"). */
export function jointIndex(name: string): number | null {
  const raw = name.trim();
  if (raw in JI) return JI[raw as JointName];
  const k = raw.toLowerCase().replace(/[\s-]+/g, "_").replace(/^l_/, "left_").replace(/^r_/, "right_");
  const short = LONG_NAMES[k];
  return short ? JI[short] : null;
}

export const isP2 = (p: unknown): p is P2 =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const fin3 = (p: number[] | undefined | null): p is number[] => !!p && p.length >= 3 && p.every((v) => Number.isFinite(v));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Image-plane angle at b, degrees. */
export function angle2d(a: P2, b: P2, c: P2): number {
  const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1];
  const d1 = Math.hypot(ux, uy), d2 = Math.hypot(vx, vy);
  if (d1 < 1e-6 || d2 < 1e-6) return NaN;
  return (Math.acos(clamp((ux * vx + uy * vy) / (d1 * d2), -1, 1)) * 180) / Math.PI;
}

export interface AngleWithInterval {
  deg: number;
  lo: number;
  hi: number;
}

/** 3D angle at B with first-order propagation of the per-joint sigma (metres), clamped to 0 to 180°. */
export function angle3d(A: number[], B: number[], C: number[], sA: number, sB: number, sC: number): AngleWithInterval | null {
  const u = [A[0] - B[0], A[1] - B[1], A[2] - B[2]];
  const v = [C[0] - B[0], C[1] - B[1], C[2] - B[2]];
  const nu = Math.hypot(u[0], u[1], u[2]), nv = Math.hypot(v[0], v[1], v[2]);
  if (nu < 1e-4 || nv < 1e-4) return null;
  const cos = clamp((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (nu * nv), -1, 1);
  const deg = (Math.acos(cos) * 180) / Math.PI;
  const varRad = (sA / nu) ** 2 + (sC / nv) ** 2 + sB ** 2 * (1 / nu + 1 / nv) ** 2;
  const sig = (Math.sqrt(Math.max(0, varRad)) * 180) / Math.PI;
  if (!Number.isFinite(sig) || sig <= 0) return null;
  return { deg, lo: clamp(deg - 1.96 * sig, 0, 180), hi: clamp(deg + 1.96 * sig, 0, 180) };
}

/** 3D angle for a joint triplet at one frame, or null when a joint or its sigma is missing. */
export function angle3dAt(
  joints3d: number[][][],
  sigmas: number[][] | undefined,
  frame: number,
  tri: [number, number, number]
): AngleWithInterval | null {
  const P = joints3d[frame];
  const S = sigmas?.[frame];
  if (!P || !S) return null;
  const [a, b, c] = tri;
  if (!fin3(P[a]) || !fin3(P[b]) || !fin3(P[c])) return null;
  const sa = S[a], sb = S[b], sc = S[c];
  if (![sa, sb, sc].every((s) => Number.isFinite(s))) return null;
  return angle3d(P[a], P[b], P[c], sa, sb, sc);
}

export interface JointAngleDef {
  tri: [number, number, number];
  label: string;
  bowlingElbow: boolean;
}

/** The joint triplet for a tapped joint ("Front knee": hip, knee, ankle). Null for spine and head joints. */
export function jointAngleDef(idx: number, arm: "right" | "left"): JointAngleDef | null {
  const name = SMPL24[idx];
  if (!name || !/^[lr]/.test(name) || name === "lcla" || name === "rcla") return null;
  const b = arm === "right" ? "r" : "l";
  const front = arm === "right" ? "l" : "r";
  const s = name[0] as "l" | "r";
  const part = name.slice(1);
  const j = (n: string) => JI[`${s}${n}` as JointName];
  const leg = s === front ? "Front" : "Back";
  const armWord = s === b ? "Bowling-arm" : "Lead-arm";
  switch (part) {
    case "kne":
      return { tri: [j("hip"), j("kne"), j("ank")], label: `${leg} knee`, bowlingElbow: false };
    case "ank":
    case "toe":
      return { tri: [j("kne"), j("ank"), j("toe")], label: `${leg} ankle`, bowlingElbow: false };
    case "hip":
      return { tri: [j("sho"), j("hip"), j("kne")], label: `${leg} hip`, bowlingElbow: false };
    case "elb":
      return { tri: [j("sho"), j("elb"), j("wri")], label: `${armWord} elbow`, bowlingElbow: s === b };
    case "sho":
      return { tri: [j("elb"), j("sho"), j("hip")], label: `${armWord} shoulder`, bowlingElbow: false };
    case "wri":
    case "han":
      return { tri: [j("elb"), j("wri"), j("han")], label: `${armWord} wrist`, bowlingElbow: false };
    default:
      return null;
  }
}

export const bowlingElbowIndex = (arm: "right" | "left") => (arm === "right" ? JI.relb : JI.lelb);

/** The elbow guardrail sentence (spec 8.2). Never truncated. */
export const ELBOW_GUARDRAIL = [
  "Bowling-arm elbow: not measured from video.",
  "Elbow assessment needs accredited 3D lab testing.",
];

/** Legs on each side, for the far-side fade. */
export const LEG_SIDE: Record<"l" | "r", number[]> = {
  l: [JI.lhip, JI.lkne, JI.lank, JI.ltoe],
  r: [JI.rhip, JI.rkne, JI.rank, JI.rtoe],
};

/**
 * The leg farther from the camera on one frame, from the hips' 3D distance to the reconstructed camera.
 * Null when the camera position is missing or implausible, or the hips are nearly level with the camera.
 */
export function farLegSide(tel: { joints3d_world_m: number[][][]; camera_position_world_m?: number[] | null; y_ground_offset_m?: number }, frame: number): "l" | "r" | null {
  const c = tel.camera_position_world_m;
  const P = tel.joints3d_world_m?.[frame];
  if (!fin3(c) || !P) return null;
  const l = P[JI.lhip], r = P[JI.rhip], pel = P[JI.pelv];
  if (!fin3(l) || !fin3(r) || !fin3(pel)) return null;
  const cy = c[1] - (tel.y_ground_offset_m || 0);
  const dist = (p: number[]) => Math.hypot(p[0] - c[0], p[1] - cy, p[2] - c[2]);
  const dp = dist(pel);
  if (!(dp > 1.5 && dp < 90)) return null;
  const dl = dist(l), dr = dist(r);
  if (Math.abs(dl - dr) < 0.04) return null;
  return dl > dr ? "l" : "r";
}

function solve4(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 4; c++) {
    let piv = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-9) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 5; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[4] / M[i][i]);
}

export interface AffineFit {
  /** u = u0*X + u1*Y + u2*Z + u3 */
  u: number[];
  v: number[];
  rmsPx: number;
}

/** Per-frame weak-perspective (affine) world-to-image fit over the in-frame joints. */
export function fitAffine(J3: number[][] | undefined, J2: number[][] | undefined, inFrame?: boolean[]): AffineFit | null {
  if (!J3 || !J2) return null;
  const AtA = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const Atu = [0, 0, 0, 0];
  const Atv = [0, 0, 0, 0];
  const rows: Array<[number[], number, number]> = [];
  for (let i = 0; i < Math.min(J3.length, J2.length); i++) {
    if (inFrame && inFrame[i] === false) continue;
    const w = J3[i], p = J2[i];
    if (!fin3(w) || !isP2(p)) continue;
    const r = [w[0], w[1], w[2], 1];
    rows.push([r, p[0], p[1]]);
    for (let a = 0; a < 4; a++) {
      Atu[a] += r[a] * p[0];
      Atv[a] += r[a] * p[1];
      for (let c = 0; c < 4; c++) AtA[a][c] += r[a] * r[c];
    }
  }
  if (rows.length < 6) return null;
  const u = solve4(AtA, Atu);
  const v = solve4(AtA, Atv);
  if (!u || !v) return null;
  let ss = 0;
  for (const [r, pu, pv] of rows) {
    const eu = u[0] * r[0] + u[1] * r[1] + u[2] * r[2] + u[3] - pu;
    const ev = v[0] * r[0] + v[1] * r[1] + v[2] * r[2] + v[3] - pv;
    ss += eu * eu + ev * ev;
  }
  return { u, v, rmsPx: Math.sqrt(ss / rows.length) };
}

/** 3D joint-to-joint distance with a 95% half-width from the two joint sigmas. */
export function jointDistance(
  joints3d: number[][][],
  sigmas: number[][] | undefined,
  frame: number,
  a: number,
  b: number
): { m: number; half: number } | null {
  const P = joints3d[frame];
  const S = sigmas?.[frame];
  const pa = P?.[a], pb = P?.[b];
  if (!fin3(pa) || !fin3(pb) || !S || !Number.isFinite(S[a]) || !Number.isFinite(S[b])) return null;
  return { m: Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]), half: 1.96 * Math.hypot(S[a], S[b]) };
}

/** Ground-plane (Y = 0) distance between two image points through the affine fit, with a 95% half-width. */
export function groundDistance(fit: AffineFit, p0: P2, p1: P2): { m: number; half: number } | null {
  const a = fit.u[0], b = fit.u[2], c = fit.v[0], d = fit.v[2];
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-6) return null;
  const inv = (p: P2): P2 => {
    const du = p[0] - fit.u[3], dv = p[1] - fit.v[3];
    return [(d * du - b * dv) / det, (-c * du + a * dv) / det];
  };
  const g0 = inv(p0), g1 = inv(p1);
  const m = Math.hypot(g1[0] - g0[0], g1[1] - g0[1]);
  const pxPerM = Math.sqrt(Math.abs(det));
  // Fit residual in quadrature with a 5% weak-perspective scale term.
  const sig = Math.hypot(Math.SQRT2 * (fit.rmsPx / pxPerM), 0.05 * m);
  return { m, half: 1.96 * sig };
}
