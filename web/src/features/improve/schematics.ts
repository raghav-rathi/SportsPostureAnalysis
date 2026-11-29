/**
 * Drill schematics: a side-on stick figure driven by keyframed joint angles, plus simple props.
 * One entry per `schematic` id the drills API returns (`GET /api/drills`). Angles are degrees from
 * straight down; positive points forward (towards the batter, +x). The trunk is measured from vertical
 * up, positive leaning forward. Units are SVG px in a 240 x 140 box with the ground at y = 124.
 */

export const GROUND_Y = 124;
export const VIEW_W = 240;
export const VIEW_H = 140;

export interface Pose {
  /** Hip x. */
  x: number;
  /** Trunk lean from vertical, + forward. */
  tr: number;
  /** Front (landing) leg: thigh and shin. */
  fT: number;
  fS: number;
  /** Back leg. */
  bT: number;
  bS: number;
  /** Bowling arm: upper arm and forearm. */
  aU: number;
  aL: number;
  /** Lead (non-bowling) arm. */
  lU: number;
  lL: number;
  /** Raise off the ground (px) for flight phases. */
  air: number;
  /** Ground the hands too (planks, holds). */
  hands: number;
}

export type Prop =
  | { kind: "cone"; x: number; label?: string }
  | { kind: "wall"; x: number }
  | { kind: "crease"; x: number; label?: string }
  | { kind: "band"; x1: number; x2: number; label?: string }
  | { kind: "rungs"; xs: number[] }
  | { kind: "stumps"; x: number }
  | { kind: "target"; x: number; label?: string }
  | { kind: "posts"; x: number; label?: string }
  | { kind: "corridor"; x1: number; x2: number }
  | { kind: "anchor"; x: number; y: number }
  | { kind: "mat"; x1: number; x2: number }
  | { kind: "gauge"; label: string }
  | { kind: "beats"; times: number[] };

export interface BallSpec {
  /** Where the ball sits before release: bowling hand, or both hands (chest pass). */
  hand: "bowl" | "both";
  /** Release time in 0..1. */
  release: number;
  /** Landing point and the time it gets there. */
  to: [number, number];
  arrive: number;
  /** Arc height in px. */
  arc: number;
}

export interface Keyframe {
  t: number;
  pose: Pose;
}

export interface Schematic {
  durationMs: number;
  frames: Keyframe[];
  props: Prop[];
  ball?: BallSpec;
  /** An elastic band from an anchor prop to a hand. */
  bandTo?: { anchor: [number, number]; hand: "bowl" | "lead" };
  /** Alt text: what the animation shows. */
  alt: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Base poses (x is set per keyframe)
// ─────────────────────────────────────────────────────────────────────────────

const base = (p: Partial<Pose>): Pose => ({ x: 0, tr: 0, fT: 0, fS: 0, bT: 0, bS: 0, aU: 6, aL: 6, lU: -6, lL: -6, air: 0, hands: 0, ...p });

const STAND = base({});
const READY = base({ tr: 6, fT: 8, fS: -4, bT: -6, bS: -8, aU: 20, aL: 70, lU: 20, lL: 70 });
const RUN_A = base({ tr: 12, fT: 38, fS: -2, bT: -28, bS: -70, aU: -35, aL: 15, lU: 40, lL: 95, air: 2 });
const RUN_B = base({ tr: 12, fT: -28, fS: -70, bT: 38, bS: -2, aU: 40, aL: 95, lU: -35, lL: 15, air: 2 });
const SPRINT_A = base({ tr: 20, fT: 60, fS: 0, bT: -35, bS: -95, aU: -55, aL: 20, lU: 60, lL: 110, air: 4 });
const SPRINT_B = base({ tr: 20, fT: -35, fS: -95, bT: 60, bS: 0, aU: 60, aL: 110, lU: -55, lL: 20, air: 4 });
const GATHER = base({ tr: -4, fT: 75, fS: 5, bT: 4, bS: -8, aU: -30, aL: -10, lU: 150, lL: 165, air: 6 });
const BFC = base({ tr: -8, fT: 55, fS: 10, bT: 12, bS: -6, aU: -60, aL: -40, lU: 155, lL: 170 });
const FFC = base({ tr: 4, fT: 36, fS: 30, bT: -36, bS: -24, aU: -110, aL: -125, lU: 145, lL: 120 });
const RELEASE = base({ tr: 28, fT: 24, fS: 24, bT: -44, bS: -78, aU: 178, aL: 172, lU: -25, lL: -15 });
const FOLLOW = base({ tr: 55, fT: 42, fS: 8, bT: 5, bS: -80, aU: 30, aL: 45, lU: -45, lL: -30 });
const FOLLOW_END = base({ tr: 25, fT: 20, fS: 0, bT: 60, bS: 10, aU: 10, aL: 20, lU: -20, lL: -10 });
const SPLIT_DOWN = base({ tr: 2, fT: 85, fS: 0, bT: -15, bS: -95, aU: 25, aL: -70, lU: 25, lL: -70 });
const SPLIT_UP = base({ tr: 2, fT: 30, fS: 2, bT: -22, bS: -34, aU: 25, aL: -70, lU: 25, lL: -70 });
const CROUCH = base({ tr: 30, fT: 60, fS: -20, bT: 55, bS: -25, aU: -40, aL: -30, lU: -40, lL: -30 });
const HOP_AIR = base({ tr: 10, fT: 20, fS: -10, bT: 70, bS: 0, aU: 120, aL: 140, lU: 120, lL: 140, air: 26 });
const LAND_STICK = base({ tr: 25, fT: 50, fS: -15, bT: 80, bS: -20, aU: 60, aL: 80, lU: 60, lL: 80 });
const SIDE_PLANK = base({ tr: 70, fT: -105, fS: -105, bT: -105, bS: -105, aU: 120, aL: 160, lU: 20, lL: 95, hands: 1 });
const SIDE_PLANK_UP = base({ tr: 76, fT: -100, fS: -100, bT: -100, bS: -100, aU: 175, aL: 175, lU: 20, lL: 95, hands: 1 });
const PRONE = base({ tr: 92, fT: -92, fS: -92, bT: -92, bS: -92, aU: 80, aL: 100, lU: 80, lL: 100, hands: 1 });
const PRONE_LIFT = base({ tr: 72, fT: -96, fS: -96, bT: -96, bS: -96, aU: 120, aL: 150, lU: 120, lL: 150, hands: 0 });
const CHEST = base({ tr: -2, fT: 30, fS: 20, bT: -30, bS: -20, aU: 40, aL: 140, lU: 40, lL: 140 });
const CHEST_PUSH = base({ tr: 22, fT: 26, fS: 22, bT: -40, bS: -60, aU: 95, aL: 95, lU: 92, lL: 92 });
const BAND_FWD = base({ tr: 4, fT: 15, fS: 10, bT: -15, bS: -10, aU: 95, aL: 92, lU: -10, lL: -10 });
const BAND_PULL = base({ tr: 4, fT: 15, fS: 10, bT: -15, bS: -10, aU: -20, aL: -15, lU: -10, lL: -10 });
const CLAP = base({ aU: 70, aL: 120, lU: 70, lL: 120 });

const at = (pose: Pose, x: number, extra: Partial<Pose> = {}): Pose => ({ ...pose, ...extra, x });

/** A run-up: alternating strides from x0 to x1 over [t0, t1]. */
function run(x0: number, x1: number, t0: number, t1: number, strides: number, a = RUN_A, b = RUN_B): Keyframe[] {
  return Array.from({ length: strides + 1 }, (_, i) => ({
    t: t0 + ((t1 - t0) * i) / strides,
    pose: at(i % 2 ? b : a, x0 + ((x1 - x0) * i) / strides),
  }));
}

/** The delivery stride: gather, back-foot landing, front-foot landing, release, follow-through. */
function action(x: number, t0: number, t1: number, opts: { hold?: number; release?: Partial<Pose> } = {}): Keyframe[] {
  const d = t1 - t0;
  const hold = opts.hold ?? 0;
  return [
    { t: t0, pose: at(GATHER, x) },
    { t: t0 + d * 0.22, pose: at(BFC, x + 12) },
    { t: t0 + d * 0.42, pose: at(FFC, x + 30) },
    { t: t0 + d * 0.56, pose: at(RELEASE, x + 38, opts.release) },
    ...(hold ? [{ t: t0 + d * 0.56 + hold, pose: at(RELEASE, x + 38, opts.release) }] : []),
    { t: t0 + d * 0.78, pose: at(FOLLOW, x + 52) },
    { t: t1, pose: at(FOLLOW_END, x + 62) },
  ];
}

const ACTION_DEFAULT: Schematic = {
  durationMs: 2600,
  frames: [...run(30, 92, 0, 0.42, 4), ...action(100, 0.42, 0.9), { t: 1, pose: at(FOLLOW_END, 162) }],
  props: [{ kind: "stumps", x: 226 }],
  ball: { hand: "bowl", release: 0.665, to: [226, 112], arrive: 0.8, arc: 10 },
  alt: "A bowler runs in, lands, releases the ball and follows through.",
};

export const SCHEMATICS: Record<string, Schematic> = {
  runup_cones: {
    durationMs: 3000,
    frames: [...run(14, 150, 0, 0.62, 7), ...action(158, 0.62, 1)],
    props: [
      { kind: "cone", x: 20, label: "Start" },
      { kind: "cone", x: 80, label: "Halfway" },
      { kind: "cone", x: 140, label: "Last cone" },
      { kind: "crease", x: 196 },
    ],
    alt: "The bowler starts at a cone, builds speed past the halfway cone and is quickest at the last cone before the crease.",
  },
  runup_rhythm: {
    durationMs: 2800,
    frames: [...run(18, 150, 0, 0.66, 8), ...action(156, 0.66, 1)],
    props: [{ kind: "beats", times: [0, 0.165, 0.33, 0.495, 0.66] }, { kind: "crease", x: 194 }],
    alt: "The bowler runs in counting a steady beat on every second stride, then bowls.",
  },
  runup_ladder: {
    durationMs: 3000,
    frames: [...run(10, 150, 0, 0.62, 7), ...action(156, 0.62, 1)],
    props: [{ kind: "rungs", xs: [24, 40, 60, 84, 112, 144] }, { kind: "crease", x: 194 }],
    alt: "Ground markers get further apart so each stride lengthens as the bowler speeds up.",
  },
  front_leg_wall: {
    durationMs: 2400,
    frames: [{ t: 0, pose: at(STAND, 60) }, ...run(60, 96, 0.08, 0.3, 2), ...action(100, 0.3, 0.92, { hold: 0.06 }), { t: 1, pose: at(FOLLOW_END, 158) }],
    props: [{ kind: "wall", x: 214 }],
    ball: { hand: "bowl", release: 0.65, to: [212, 92], arrive: 0.74, arc: 4 },
    alt: "From a short walk-in the bowler plants a straight front leg, holds it firm, and bowls into a wall.",
  },
  front_leg_step_in: {
    durationMs: 2400,
    frames: [{ t: 0, pose: at(READY, 70) }, { t: 0.14, pose: at(RUN_A, 84) }, ...action(96, 0.22, 0.92), { t: 1, pose: at(FOLLOW_END, 158) }],
    props: [{ kind: "stumps", x: 226 }],
    ball: { hand: "bowl", release: 0.612, to: [226, 112], arrive: 0.74, arc: 10 },
    alt: "One step in, then a firm front leg through release.",
  },
  split_squat: {
    durationMs: 3200,
    frames: [
      { t: 0, pose: at(SPLIT_UP, 118) },
      { t: 0.38, pose: at(SPLIT_DOWN, 118) },
      { t: 0.52, pose: at(SPLIT_DOWN, 118) },
      { t: 0.8, pose: at(SPLIT_UP, 118) },
      { t: 1, pose: at(SPLIT_UP, 118) },
    ],
    props: [{ kind: "mat", x1: 70, x2: 170 }],
    alt: "A split squat: lower slowly over three seconds, pause, then stand up.",
  },
  front_leg_full: {
    durationMs: 3000,
    frames: [...run(14, 112, 0, 0.5, 6), ...action(118, 0.5, 0.94, { hold: 0.05 }), { t: 1, pose: at(FOLLOW_END, 182) }],
    props: [{ kind: "crease", x: 150 }, { kind: "stumps", x: 230 }],
    ball: { hand: "bowl", release: 0.7, to: [230, 112], arrive: 0.8, arc: 10 },
    alt: "Full run-up and a straight, firm front leg from landing through release.",
  },
  stride_band: {
    durationMs: 2700,
    frames: [...run(20, 98, 0, 0.45, 4), ...action(104, 0.45, 1)],
    props: [{ kind: "band", x1: 146, x2: 170, label: "Landing zone" }],
    alt: "The front foot lands inside a marked zone at the same stride length each ball.",
  },
  crease_line: {
    durationMs: 2700,
    frames: [...run(20, 98, 0, 0.45, 4), ...action(104, 0.45, 1)],
    props: [{ kind: "crease", x: 160, label: "Popping crease" }, { kind: "stumps", x: 230 }],
    ball: { hand: "bowl", release: 0.70, to: [230, 112], arrive: 0.82, arc: 10 },
    alt: "The front heel lands behind the line every ball.",
  },
  medball_chest_drive: {
    durationMs: 2200,
    frames: [
      { t: 0, pose: at(CHEST, 90) },
      { t: 0.3, pose: at(CHEST, 90, { tr: -8 }) },
      { t: 0.5, pose: at(CHEST_PUSH, 104) },
      { t: 0.62, pose: at(CHEST_PUSH, 106) },
      { t: 1, pose: at(CHEST, 90) },
    ],
    props: [{ kind: "wall", x: 220 }],
    ball: { hand: "both", release: 0.5, to: [216, 70], arrive: 0.68, arc: 4 },
    alt: "Drive the chest forward over a braced front leg and push a medicine ball into a wall.",
  },
  target_low: {
    ...ACTION_DEFAULT,
    frames: [...run(30, 92, 0, 0.42, 4), ...action(100, 0.42, 0.9, { release: { tr: 40 } }), { t: 1, pose: at(FOLLOW_END, 162) }],
    props: [{ kind: "target", x: 214, label: "Low target" }],
    ball: { hand: "bowl", release: 0.665, to: [214, 122], arrive: 0.8, arc: 6 },
    alt: "Bowl at a low target so the chest keeps driving down through release.",
  },
  side_plank: {
    durationMs: 3600,
    frames: [
      { t: 0, pose: at(SIDE_PLANK, 118) },
      { t: 0.35, pose: at(SIDE_PLANK_UP, 118) },
      { t: 0.7, pose: at(SIDE_PLANK_UP, 118) },
      { t: 1, pose: at(SIDE_PLANK, 118) },
    ],
    props: [{ kind: "mat", x1: 60, x2: 190 }],
    alt: "A side plank on the forearm, hips high in a straight line, top arm reaching up, held.",
  },
  alignment_corridor: {
    durationMs: 3400,
    frames: [{ t: 0, pose: at(STAND, 40) }, ...run(40, 96, 0.08, 0.4, 3), ...action(100, 0.4, 1)],
    props: [{ kind: "corridor", x1: 40, x2: 210 }],
    alt: "A slow walk-through inside a marked corridor: feet, hips and shoulders stay in line towards the target.",
  },
  short_pitch: {
    durationMs: 2400,
    frames: [{ t: 0, pose: at(READY, 60) }, ...run(60, 92, 0.08, 0.3, 2), ...action(96, 0.3, 0.92), { t: 1, pose: at(FOLLOW_END, 158) }],
    props: [{ kind: "stumps", x: 200 }],
    ball: { hand: "bowl", release: 0.647, to: [200, 112], arrive: 0.72, arc: 8 },
    alt: "A shortened pitch: a few steps and bowl at close stumps, keeping the same alignment.",
  },
  bfc_freeze: {
    durationMs: 3000,
    frames: [...run(20, 100, 0, 0.42, 4), { t: 0.5, pose: at(GATHER, 108) }, { t: 0.6, pose: at(BFC, 120) }, { t: 0.9, pose: at(BFC, 120) }, { t: 1, pose: at(STAND, 124) }],
    props: [{ kind: "crease", x: 160 }],
    alt: "Run in and freeze at back-foot landing to check the shoulders and hips are lined up.",
  },
  front_arm_pull: {
    durationMs: 2400,
    frames: [
      { t: 0, pose: at(FFC, 120) },
      { t: 0.25, pose: at(FFC, 120) },
      { t: 0.55, pose: at(RELEASE, 128) },
      { t: 0.8, pose: at(RELEASE, 128) },
      { t: 1, pose: at(FFC, 120) },
    ],
    props: [{ kind: "target", x: 214, label: "Target" }],
    alt: "From front-foot landing the front arm points at the target, then pulls down hard to the side as the bowling arm comes over.",
  },
  hips_first: {
    durationMs: 2600,
    frames: [
      { t: 0, pose: at(FFC, 116) },
      { t: 0.2, pose: at(FFC, 116) },
      { t: 0.45, pose: at(FFC, 120, { tr: 14, aU: -140, aL: -150, lU: 60, lL: 40 }) },
      { t: 0.62, pose: at(RELEASE, 124) },
      { t: 0.85, pose: at(FOLLOW, 136) },
      { t: 1, pose: at(FFC, 116) },
    ],
    props: [{ kind: "stumps", x: 226 }],
    ball: { hand: "bowl", release: 0.62, to: [226, 112], arrive: 0.76, arc: 8 },
    alt: "Hips turn first, then the chest, and the bowling arm comes over last.",
  },
  rhythm_clap: {
    durationMs: 2800,
    frames: [...run(18, 104, 0, 0.5, 5), ...action(108, 0.5, 1)],
    props: [{ kind: "beats", times: [0.5, 0.6, 0.71, 0.78] }, { kind: "stumps", x: 230 }],
    ball: { hand: "bowl", release: 0.78, to: [230, 112], arrive: 0.9, arc: 10 },
    alt: "A coach claps a steady beat for back-foot landing, front-foot landing and release.",
  },
  effort_70: {
    ...ACTION_DEFAULT,
    durationMs: 3200,
    props: [{ kind: "gauge", label: "70%" }, { kind: "stumps", x: 226 }],
    alt: "The same action at about 70% effort, staying smooth and balanced.",
  },
  follow_gate: {
    durationMs: 2600,
    frames: [...run(20, 80, 0, 0.36, 3), ...action(86, 0.36, 0.86), { t: 1, pose: at(FOLLOW_END, 168) }],
    props: [{ kind: "posts", x: 172, label: "Gate" }],
    alt: "Follow through straight through a gate of two cones in line with the target.",
  },
  warmup_dynamic: {
    durationMs: 3200,
    frames: [
      { t: 0, pose: at(STAND, 60, { aU: 0, aL: 0 }) },
      { t: 0.25, pose: at(RUN_A, 90, { aU: 90, aL: 90, air: 0 }) },
      { t: 0.5, pose: at(RUN_B, 120, { aU: 180, aL: 180, air: 0 }) },
      { t: 0.75, pose: at(RUN_A, 150, { aU: 270, aL: 270, air: 0 }) },
      { t: 1, pose: at(STAND, 180, { aU: 360, aL: 360 }) },
    ],
    props: [],
    alt: "Walking arm circles: big, easy circles of the bowling arm while walking forward.",
  },
  warmup_bands: {
    durationMs: 2600,
    frames: [
      { t: 0, pose: at(BAND_FWD, 92) },
      { t: 0.45, pose: at(BAND_PULL, 92) },
      { t: 0.6, pose: at(BAND_PULL, 92) },
      { t: 1, pose: at(BAND_FWD, 92) },
    ],
    props: [{ kind: "anchor", x: 200, y: 66 }],
    bandTo: { anchor: [200, 66], hand: "bowl" },
    alt: "A light band anchored in front: pull the straight arm down and back, then let it return slowly.",
  },
  hop_stick: {
    durationMs: 2600,
    frames: [
      { t: 0, pose: at(STAND, 70) },
      { t: 0.2, pose: at(CROUCH, 74) },
      { t: 0.4, pose: at(HOP_AIR, 110) },
      { t: 0.55, pose: at(LAND_STICK, 140) },
      { t: 0.9, pose: at(LAND_STICK, 140) },
      { t: 1, pose: at(STAND, 140) },
    ],
    props: [{ kind: "mat", x1: 50, x2: 190 }],
    alt: "Hop forward on one leg and stick the landing, knee over the toes, for two seconds.",
  },
  back_hold: {
    durationMs: 3600,
    frames: [
      { t: 0, pose: at(PRONE, 120) },
      { t: 0.35, pose: at(PRONE_LIFT, 120) },
      { t: 0.75, pose: at(PRONE_LIFT, 120) },
      { t: 1, pose: at(PRONE, 120) },
    ],
    props: [{ kind: "mat", x1: 50, x2: 200 }],
    alt: "Lying face down, lift the chest a little and hold, then lower slowly.",
  },
  sprints: {
    durationMs: 1800,
    frames: run(10, 220, 0, 1, 9, SPRINT_A, SPRINT_B),
    props: [{ kind: "cone", x: 14, label: "Start" }, { kind: "cone", x: 214, label: "20 m" }],
    alt: "Short sprints between two cones, full recovery between runs.",
  },
};

/** The schematic for an id; unknown ids fall back to the full bowling action. */
export function schematicFor(id: string): Schematic {
  return SCHEMATICS[id] ?? ACTION_DEFAULT;
}

// ─────────────────────────────────────────────────────────────────────────────
// Kinematics
// ─────────────────────────────────────────────────────────────────────────────

export type Pt = [number, number];

export interface Joints {
  hip: Pt;
  shoulder: Pt;
  neck: Pt;
  head: Pt;
  fKnee: Pt;
  fAnkle: Pt;
  fToe: Pt;
  bKnee: Pt;
  bAnkle: Pt;
  bToe: Pt;
  aElbow: Pt;
  aWrist: Pt;
  lElbow: Pt;
  lWrist: Pt;
}

const RAD = Math.PI / 180;
const limb = (o: Pt, angle: number, len: number): Pt => [o[0] + len * Math.sin(angle * RAD), o[1] + len * Math.cos(angle * RAD)];
const up = (o: Pt, angle: number, len: number): Pt => [o[0] + len * Math.sin(angle * RAD), o[1] - len * Math.cos(angle * RAD)];

const L = { trunk: 32, neck: 6, head: 8, thigh: 23, shin: 23, upper: 17, fore: 16, foot: 6 };

/** Joint positions for a pose, grounded so the lowest foot (or hand) touches the ground. */
export function solve(p: Pose): Joints {
  const hip: Pt = [p.x, 0];
  const shoulder = up(hip, p.tr, L.trunk);
  const neck = up(hip, p.tr, L.trunk + L.neck * 0.5);
  const head = up(hip, p.tr, L.trunk + L.neck + L.head);
  const fKnee = limb(hip, p.fT, L.thigh);
  const fAnkle = limb(fKnee, p.fS, L.shin);
  const bKnee = limb(hip, p.bT, L.thigh);
  const bAnkle = limb(bKnee, p.bS, L.shin);
  const aElbow = limb(shoulder, p.aU, L.upper);
  const aWrist = limb(aElbow, p.aL, L.fore);
  const lElbow = limb(shoulder, p.lU, L.upper);
  const lWrist = limb(lElbow, p.lL, L.fore);
  const fToe: Pt = [fAnkle[0] + L.foot, fAnkle[1]];
  const bToe: Pt = [bAnkle[0] + L.foot, bAnkle[1]];
  const contacts = [fAnkle[1], bAnkle[1]];
  if (p.hands > 0.5) contacts.push(lElbow[1], lWrist[1], aWrist[1]);
  const shift = GROUND_Y - 2 - Math.max(...contacts) - p.air;
  const mv = (q: Pt): Pt => [q[0], q[1] + shift];
  return {
    hip: mv(hip),
    shoulder: mv(shoulder),
    neck: mv(neck),
    head: mv(head),
    fKnee: mv(fKnee),
    fAnkle: mv(fAnkle),
    fToe: mv(fToe),
    bKnee: mv(bKnee),
    bAnkle: mv(bAnkle),
    bToe: mv(bToe),
    aElbow: mv(aElbow),
    aWrist: mv(aWrist),
    lElbow: mv(lElbow),
    lWrist: mv(lWrist),
  };
}

const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

/** The interpolated pose at time t in 0..1. */
export function poseAt(s: Schematic, t: number): Pose {
  const f = s.frames;
  if (t <= f[0].t) return f[0].pose;
  for (let i = 1; i < f.length; i++) {
    if (t <= f[i].t) {
      const a = f[i - 1];
      const b = f[i];
      const k = ease((t - a.t) / Math.max(1e-6, b.t - a.t));
      const out = { ...a.pose };
      for (const key of Object.keys(out) as Array<keyof Pose>) out[key] = a.pose[key] + (b.pose[key] - a.pose[key]) * k;
      return out;
    }
  }
  return f[f.length - 1].pose;
}

/** Ball position at time t, or null when it is not in play. */
export function ballAt(s: Schematic, t: number, j: Joints): Pt | null {
  const b = s.ball;
  if (!b) return null;
  const hand = (jj: Joints): Pt => (b.hand === "both" ? [(jj.aWrist[0] + jj.lWrist[0]) / 2 + 3, (jj.aWrist[1] + jj.lWrist[1]) / 2] : [jj.aWrist[0], jj.aWrist[1] - 2]);
  if (t < b.release) return hand(j);
  const k = (t - b.release) / Math.max(1e-6, b.arrive - b.release);
  if (k > 1.6) return null;
  const from = hand(solve(poseAt(s, b.release)));
  const kk = Math.min(1, k);
  return [from[0] + (b.to[0] - from[0]) * kk, from[1] + (b.to[1] - from[1]) * kk - b.arc * 4 * kk * (1 - kk)];
}
