/**
 * Canvas overlay painters for the video stage (spec 8.2): skeleton, sigma-faded trails, calibration
 * wireframe, ball marks and the moment angle chips. Every painter takes a `toS` mapping from source-video
 * pixels to stage CSS pixels, so zoom, pan and mirror live in one place.
 */
import type { MetricText } from "../../../lib/format";
import type { BiomechanicalFactSheet, MetricEstimate, TelemetryV2 } from "../../../lib/types";
import type { ThemeTokens } from "../../../ui";
import type { BallOverlay, WorkbenchLayers } from "../WorkbenchContext";
import { BONES, JI, boneRole, isP2, jointIndex, jointRole, type P2 } from "./skeleton";
import type { ChipSpec } from "./labels";

export type ToS = (x: number, y: number) => P2;

/** Joint sigma (metres) above which a joint is drawn faded and dashed. */
export const LOW_CONFIDENCE_SIGMA_M = 0.06;
/** Trail sigma (metres) above which trail segments are hidden. */
export const TRAIL_HIDE_SIGMA_M = 0.09;

const OUTLINE = "rgba(0,0,0,0.6)";

export function lineScale(stageW: number, stageH: number, zoom: number): number {
  return Math.max(1.5, Math.min(4, (Math.min(stageW, stageH) / 360) * Math.sqrt(zoom)));
}

export function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  tel: TelemetryV2,
  frame: number,
  toS: ToS,
  arm: "right" | "left",
  layers: WorkbenchLayers,
  tokens: ThemeTokens,
  lw: number,
  highlight: Set<number>
) {
  const pts = tel.joints2d_px[frame];
  if (!pts) return;
  const inFr = tel.joint_in_frame?.[frame];
  const sig = tel.joint_uncertainties_m?.[frame];
  const ok = (i: number) => isP2(pts[i]);
  const weak = (i: number) => inFr?.[i] === false || (Number.isFinite(sig?.[i]) && (sig![i] as number) > LOW_CONFIDENCE_SIGMA_M);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [a, b] of BONES) {
    if (!ok(a) || !ok(b)) continue;
    const role = boneRole(b, arm);
    if (!layers.segments[role.group]) continue;
    const A = toS(pts[a][0], pts[a][1]);
    const B = toS(pts[b][0], pts[b][1]);
    const faded = weak(a) || weak(b);
    ctx.globalAlpha = faded ? 0.45 : 1;
    ctx.setLineDash(faded ? [lw * 2.2, lw * 2] : []);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = lw + 2.5;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.stroke();
    ctx.strokeStyle = tokens.data[role.colour];
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (let i = 0; i < pts.length; i++) {
    if (!ok(i)) continue;
    const role = jointRole(i, arm);
    if (!layers.segments[role.group]) continue;
    const [x, y] = toS(pts[i][0], pts[i][1]);
    const faded = weak(i);
    ctx.globalAlpha = faded ? 0.45 : 1;
    ctx.beginPath();
    ctx.arc(x, y, lw * 0.95 + 1, 0, Math.PI * 2);
    ctx.fillStyle = tokens.data[role.colour];
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // Highlighted joints ("See it"): accent ring.
  for (const i of highlight) {
    if (!ok(i)) continue;
    const [x, y] = toS(pts[i][0], pts[i][1]);
    ctx.beginPath();
    ctx.arc(x, y, lw * 3 + 6, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = tokens.accent;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, lw * 3 + 9, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
  ctx.restore();
}

export interface Trail {
  frames: number[];
  pts: Array<P2 | null>;
  sigma: Array<number | null>;
}

export function buildTrail(tel: TelemetryV2, key: "bowling_wrist" | "head" | "com", arm: "right" | "left"): Trail | null {
  const jointIdx = key === "head" ? JI.head : key === "com" ? JI.pelv : arm === "right" ? JI.rwri : JI.lwri;
  const sigmaAt = (f: number) => {
    const s = tel.joint_uncertainties_m?.[f]?.[jointIdx];
    return Number.isFinite(s) ? (s as number) : null;
  };
  const pre = tel.trails?.["2d_px"]?.[key];
  const fi = tel.trails?.frame_indices;
  if (pre && fi && pre.length === fi.length && pre.length > 1) {
    return { frames: fi.slice(), pts: pre.map((p) => (isP2(p) ? [p[0], p[1]] : null)), sigma: fi.map(sigmaAt) };
  }
  if (key === "com") {
    const c = tel.com_2d_px;
    if (!c || c.length < 2) return null;
    return { frames: c.map((_, i) => i), pts: c.map((p) => (isP2(p) ? [p[0], p[1]] : null)), sigma: c.map((_, i) => sigmaAt(i)) };
  }
  const frames: number[] = [];
  const pts: Array<P2 | null> = [];
  const sigma: Array<number | null> = [];
  for (let i = 0; i < tel.joints2d_px.length; i++) {
    const p = tel.joints2d_px[i]?.[jointIdx];
    frames.push(i);
    pts.push(isP2(p) && tel.joint_in_frame?.[i]?.[jointIdx] !== false ? [p[0], p[1]] : null);
    sigma.push(sigmaAt(i));
  }
  return { frames, pts, sigma };
}

/**
 * Draws the trail up to `frame` over a tail of `tail` frames. Segments fade with sigma and vanish past
 * TRAIL_HIDE_SIGMA_M. Returns true when any segment in the tail was hidden for noise.
 */
export function drawTrail(
  ctx: CanvasRenderingContext2D,
  toS: ToS,
  tr: Trail,
  frame: number,
  tail: number,
  colour: string,
  lw: number,
  dashed: boolean
): boolean {
  let hidden = false;
  ctx.save();
  ctx.lineCap = "round";
  ctx.setLineDash(dashed ? [lw * 2, lw * 1.6] : []);
  for (let k = 1; k < tr.frames.length; k++) {
    const f = tr.frames[k];
    if (f > frame || f < frame - tail) continue;
    const a = tr.pts[k - 1], b = tr.pts[k];
    if (!a || !b) continue;
    const s = Math.max(tr.sigma[k - 1] ?? 0, tr.sigma[k] ?? 0);
    if (s > TRAIL_HIDE_SIGMA_M) {
      hidden = true;
      continue;
    }
    const age = (frame - f) / Math.max(1, tail);
    const conf = 1 - Math.min(1, s / TRAIL_HIDE_SIGMA_M) * 0.7;
    const A = toS(a[0], a[1]);
    const B = toS(b[0], b[1]);
    ctx.globalAlpha = Math.max(0.08, (1 - age) * conf);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = lw + 2;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.stroke();
    ctx.strokeStyle = colour;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  ctx.restore();
  return hidden;
}

const WIRE_SEGMENTS: Array<[string, string]> = [
  ["stump_off_base", "stump_off_top"],
  ["stump_middle_base", "stump_middle_top"],
  ["stump_leg_base", "stump_leg_top"],
  ["bowling_crease_off", "bowling_crease_leg"],
  ["popping_crease_off", "popping_crease_leg"],
  ["return_crease_back_off", "popping_crease_off"],
  ["return_crease_back_leg", "popping_crease_leg"],
  ["far_popping_crease_off", "far_popping_crease_leg"],
  ["far_stump_middle_base", "far_stump_middle_top"],
];

/** Projected stumps and creases (only when the crease is calibrated). */
export function drawCalibration(ctx: CanvasRenderingContext2D, wire: Record<string, [number, number]>, toS: ToS, tokens: ThemeTokens, lw: number) {
  ctx.save();
  ctx.lineCap = "round";
  for (const [a, b] of WIRE_SEGMENTS) {
    const pa = wire[a], pb = wire[b];
    if (!isP2(pa) || !isP2(pb)) continue;
    const A = toS(pa[0], pa[1]);
    const B = toS(pb[0], pb[1]);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = lw + 2;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.stroke();
    ctx.strokeStyle = tokens.info;
    ctx.lineWidth = Math.max(1.5, lw * 0.7);
    ctx.stroke();
  }
  ctx.restore();
}

/** Ball marks: candidates near the playhead, the bounce marker and the release anchor. Never a fitted path. */
export function drawBall(
  ctx: CanvasRenderingContext2D,
  overlay: BallOverlay | undefined,
  release: { frame: number; px: P2 } | null,
  frame: number,
  toS: ToS,
  tokens: ThemeTokens,
  chips: ChipSpec[]
) {
  ctx.save();
  if (overlay) {
    for (const c of overlay.candidates) {
      const d = Math.abs(c.frame - frame);
      if (d > 3) continue;
      const [x, y] = toS(c.x, c.y);
      ctx.globalAlpha = d === 0 ? 1 : 0.35;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = OUTLINE;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = tokens.data.ball;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (overlay.bounce) {
      const b = overlay.bounce;
      const [x, y] = toS(b.x, b.y);
      const near = Math.abs(b.frame - frame) <= 1;
      ctx.globalAlpha = near ? 1 : 0.55;
      ctx.shadowColor = tokens.data.ballGlow;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = tokens.data.ball;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.moveTo(x - 16, y);
      ctx.lineTo(x + 16, y);
      ctx.moveTo(x, y - 16);
      ctx.lineTo(x, y + 16);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      chips.push({ anchor: [x, y], lines: ["Bounce", `frame ${b.frame}`], edge: tokens.data.ball, priority: 2 });
    }
  }
  if (release && Math.abs(release.frame - frame) <= 2) {
    const [x, y] = toS(release.px[0], release.px[1]);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = tokens.data.ball;
    ctx.stroke();
    ctx.setLineDash([]);
    chips.push({ anchor: [x, y], lines: ["Release anchor"], edge: tokens.data.ball, priority: 1 });
  }
  ctx.restore();
}

const EVENT_TOKEN: Array<[RegExp, "bfc" | "ffc" | "uah" | "br"]> = [
  [/_bfc(_|$)/, "bfc"],
  [/_ffc(_|$)/, "ffc"],
  [/_uah(_|$)/, "uah"],
  [/_br(_|$)|_release(_|$)/, "br"],
];

/** Fallback anchor joints by metric key, for payloads without `joints`. */
function anchorJointFor(key: string, arm: "right" | "left"): number | null {
  const front = arm === "right" ? "l" : "r";
  const b = arm === "right" ? "r" : "l";
  if (/knee/.test(key)) return JI[`${front}kne`];
  if (/rear_hip/.test(key)) return JI[`${b}hip`];
  if (/plant|front_leg/.test(key)) return JI[`${front}ank`];
  if (/head/.test(key)) return JI.head;
  if (/shoulder|thorax|trunk/.test(key)) return JI.spi3;
  if (/pelvi|hip_shoulder|hip/.test(key)) return JI.pelv;
  if (/non_bowling_arm/.test(key)) return JI[`${front}sho`];
  if (/arm/.test(key)) return JI[`${b}sho`];
  return null;
}

/** Analysis frame a metric refers to: `moment_frame`, else the event named in its key. */
export function metricMomentFrame(m: MetricEstimate, events: Partial<Record<"bfc" | "ffc" | "uah" | "br", number | null>>): number | null {
  if (typeof m.moment_frame === "number" && Number.isFinite(m.moment_frame)) return m.moment_frame;
  for (const [re, ev] of EVENT_TOKEN) {
    if (re.test(m.key)) {
      const f = events[ev];
      return typeof f === "number" ? f : null;
    }
  }
  return null;
}

/** Short chip label: plain label without the trailing "at ..." moment phrase. */
function shortLabel(m: MetricEstimate): string {
  const base = (m.plain_label || m.label || m.key).replace(/\s+(at|during|from)\s.+$/i, "");
  return base.charAt(0).toUpperCase() + base.slice(1);
}

const isAngleUnit = (u: string) => /^(deg|°|degrees?)$/i.test(u.trim());

/** Full width of a metric's likely range, in its unit. One-sided or missing ranges sort last. */
function intervalWidth(m: MetricEstimate): number {
  if (!m.bound && m.ci_low !== null && m.ci_high !== null && Number.isFinite(m.ci_low) && Number.isFinite(m.ci_high)) return Math.abs(m.ci_high - m.ci_low);
  if (m.sigma_total !== null && Number.isFinite(m.sigma_total)) return 3.92 * m.sigma_total;
  return Number.POSITIVE_INFINITY;
}

/**
 * Angle chips for measured, non-suppressed angle metrics whose moment is the current frame, narrowest
 * likely range first (then observability), capped at `limit`. Placement priority follows that order.
 */
export function momentChips(
  metrics: Record<string, MetricEstimate>,
  events: Partial<Record<"bfc" | "ffc" | "uah" | "br", number | null>>,
  frame: number,
  tel: TelemetryV2,
  arm: "right" | "left",
  toS: ToS,
  tokens: ThemeTokens,
  format: (m: MetricEstimate) => MetricText | null,
  limit = 5
): ChipSpec[] {
  const pts = tel.joints2d_px[frame];
  if (!pts) return [];
  const found: Array<{ chip: ChipSpec; width: number; grade: number }> = [];
  for (const m of Object.values(metrics)) {
    if (m.suppressed || m.value === null || !isAngleUnit(m.unit)) continue;
    if (/icc|elbow_legality|elbow_ext/.test(m.key)) continue;
    if (m.observability === "unmeasurable" || m.observability === "refused") continue;
    if (metricMomentFrame(m, events) !== frame) continue;
    const text = format(m);
    if (!text) continue;
    const named = (m.joints ?? []).map(jointIndex).find((j): j is number => j !== null);
    const j = named ?? anchorJointFor(m.key, arm);
    if (j === null || j === undefined || !isP2(pts[j])) continue;
    const role = jointRole(j, arm);
    found.push({
      chip: {
        anchor: toS(pts[j][0], pts[j][1]),
        // One-sided readings have no point value: "Front knee at least 160°" on one line.
        lines: text.secondary ? [`${shortLabel(m)} ${text.primary}`, text.secondary] : [`${shortLabel(m)} ${text.interval}`],
        edge: tokens.data[role.colour],
      },
      width: intervalWidth(m),
      grade: m.observability === "high" ? 3 : m.observability === "moderate" ? 2 : 1,
    });
  }
  found.sort((a, b) => a.width - b.width || b.grade - a.grade);
  return found.slice(0, limit).map(({ chip }, i) => ({ ...chip, priority: 3 - i * 0.01 }));
}

/** Calibrated gravity is available when the clip is metric calibrated or gravity came from the stumps. */
export function gravityCalibrated(fs: BiomechanicalFactSheet | null, tel: TelemetryV2 | null): boolean {
  if (!fs) return false;
  if (fs.calibration?.is_metric_calibrated) return true;
  const src = (fs.calibration?.gravity_source ?? "").toLowerCase();
  if (/wicket|stump|mcc|pnp/.test(src)) return true;
  const w = tel?.mcc_wireframe_2d;
  return !!(w && isP2(w.stump_middle_base) && isP2(w.stump_middle_top));
}
