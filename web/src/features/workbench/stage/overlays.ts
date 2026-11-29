/**
 * Canvas overlay painters for the video stage (spec 3.2 and 8.2): skeleton, sigma-faded trails, calibration
 * wireframe, ball marks, the moment angle chips and the focus label. Every painter takes a `toS` mapping
 * from source-video pixels to stage CSS pixels, so zoom, pan and mirror live in one place. Pass the stage
 * token set (`THEME_TOKENS.stage`): white marks on a dark halo, the bowling arm in stage green.
 */
import type { MetricText } from "../../../lib/format";
import type { BiomechanicalFactSheet, MetricEstimate, TelemetryV2 } from "../../../lib/types";
import { THEME_TOKENS, type ThemeTokens } from "../../../ui";
import type { BallOverlay, WorkbenchLayers } from "../WorkbenchContext";
import { BONES, ELBOW_GUARDRAIL, JI, LEG_SIDE, boneRole, clamp, farLegSide, isP2, jointIndex, jointRole, type P2, type SegmentGroup } from "./skeleton";
import type { ChipSpec } from "./labels";

export type ToS = (x: number, y: number) => P2;

/** Joint sigma (metres) above which a joint is drawn hollow and dashed. */
export const LOW_CONFIDENCE_SIGMA_M = 0.06;
/** Trail sigma (metres) above which trail segments are hidden. */
export const TRAIL_HIDE_SIGMA_M = 0.09;
/** Alpha of the far-side leg and the lead arm. */
const FAR_ALPHA = 0.6;
/** Alpha of an uncertain bone or joint. */
const WEAK_ALPHA = 0.7;
/** Alpha of the halo under an uncertain bone or joint: kept strong so the faint line reads on pale walls. */
const WEAK_HALO_ALPHA = 0.8;
/** The dark halo under trails, which take a colour but no token set. */
const HALO = THEME_TOKENS.stage.overlay.halo;

export function lineScale(stageW: number, stageH: number, zoom: number): number {
  return Math.max(1.5, Math.min(4, (Math.min(stageW, stageH) / 360) * Math.sqrt(zoom)));
}

export interface SkeletonStyle {
  /** One colour for the whole body (Compare: ball A white, ball B stage green). Default: by role. */
  tint?: "white" | "green";
}

export function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  tel: TelemetryV2,
  frame: number,
  toS: ToS,
  arm: "right" | "left",
  layers: WorkbenchLayers,
  tokens: ThemeTokens,
  highlight: Set<number>,
  style: SkeletonStyle = {}
) {
  const pts = tel.joints2d_px[frame];
  if (!pts) return;
  const o = tokens.overlay;
  const inFr = tel.joint_in_frame?.[frame];
  const sig = tel.joint_uncertainties_m?.[frame];
  const ok = (i: number) => isP2(pts[i]);
  const outside = (i: number) => inFr?.[i] === false;
  const weak = (i: number) => outside(i) || (Number.isFinite(sig?.[i]) && (sig![i] as number) > LOW_CONFIDENCE_SIGMA_M);
  const far = farLegSide(tel, frame);
  const farSet = new Set(far ? LEG_SIDE[far] : []);
  // Colour and alpha of a part: the lead arm and the far-side leg at 60%, the bowling arm green.
  const paint = (group: SegmentGroup, idx: number): { colour: string; alpha: number } => {
    const dim = group === "lead" || farSet.has(idx);
    const colour = style.tint === "green" ? o.accent : style.tint === "white" ? o.joint : group === "arm" ? tokens.data.arm : o.joint;
    return { colour, alpha: dim ? FAR_ALPHA : 1 };
  };
  // Marks scale with the displayed video, so a phone-sized video is not a pile of rings.
  const k = markScale(tel, toS);
  const bw = clamp(o.boneWidth * k, 1.5, 3);
  const weakBw = clamp(1.5 * k, 1, 1.5);
  const halo = 2 * clamp(k, 0.6, 1);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Bones are always solid; an uncertain one is thinner and fainter.
  for (const [a, b] of BONES) {
    if (!ok(a) || !ok(b)) continue;
    const role = boneRole(b, arm);
    if (!layers.segments[role.group]) continue;
    const A = toS(pts[a][0], pts[a][1]);
    const B = toS(pts[b][0], pts[b][1]);
    const faded = weak(a) || weak(b);
    const { colour, alpha } = paint(role.group, b);
    const w = faded ? weakBw : bw;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.globalAlpha = faded ? WEAK_HALO_ALPHA : 1;
    ctx.strokeStyle = o.halo;
    ctx.lineWidth = w + halo;
    ctx.stroke();
    ctx.globalAlpha = alpha * (faded ? WEAK_ALPHA : 1);
    ctx.strokeStyle = colour;
    ctx.lineWidth = w;
    ctx.stroke();
  }
  // Joints: a small solid dot; a plain hollow ring when uncertain; nothing when outside the frame.
  const r = clamp(2.5 * k, 1.25, 3.5);
  for (let i = 0; i < pts.length; i++) {
    if (!ok(i) || outside(i)) continue;
    const role = jointRole(i, arm);
    if (!layers.segments[role.group]) continue;
    const [x, y] = toS(pts[i][0], pts[i][1]);
    const { colour, alpha } = paint(role.group, i);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (weak(i)) {
      ctx.globalAlpha = WEAK_HALO_ALPHA;
      ctx.strokeStyle = o.halo;
      ctx.lineWidth = 1 + halo;
      ctx.stroke();
      ctx.globalAlpha = alpha * WEAK_ALPHA;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      ctx.globalAlpha = 1;
      ctx.lineWidth = halo;
      ctx.strokeStyle = o.halo;
      ctx.stroke();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = colour;
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  // Focus joints: a stage-green ring on a halo.
  for (const i of highlight) {
    if (!ok(i)) continue;
    const [x, y] = toS(pts[i][0], pts[i][1]);
    drawFocusRing(ctx, x, y, focusRingRadius(k), tokens);
  }
  ctx.restore();
}

/** Mark size factor from the displayed video width (1 at about 960 px wide, zoom included). */
export function markScale(tel: { width: number }, toS: ToS): number {
  const vw = Math.abs(toS(tel.width || 1280, 0)[0] - toS(0, 0)[0]);
  return clamp(vw / 960, 0.45, 1.3);
}

/** Radius of the focus ring for a mark scale. */
export const focusRingRadius = (k: number) => 5 + 5 * k;

/** The focus ring: stage green, 2 px, on the dark halo. */
export function drawFocusRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, tokens: ThemeTokens) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = tokens.overlay.halo;
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = tokens.overlay.accent;
  ctx.stroke();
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
    ctx.strokeStyle = HALO;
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

/** Projected stumps and creases (only when the crease is calibrated): white hairlines on the halo. */
export function drawCalibration(ctx: CanvasRenderingContext2D, wire: Record<string, [number, number]>, toS: ToS, tokens: ThemeTokens, lw: number) {
  ctx.save();
  ctx.lineCap = "round";
  for (const [a, b] of WIRE_SEGMENTS) {
    const pa = wire[a], pb = wire[b];
    if (!isP2(pa) || !isP2(pb)) continue;
    const A = toS(pa[0], pa[1]);
    const B = toS(pb[0], pb[1]);
    const w = Math.max(1.5, lw * 0.6);
    ctx.strokeStyle = tokens.overlay.halo;
    ctx.lineWidth = w + 2.5;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.stroke();
    ctx.strokeStyle = tokens.overlay.joint;
    ctx.lineWidth = w;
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
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = tokens.overlay.halo;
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
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.moveTo(x - 16, y);
      ctx.lineTo(x + 16, y);
      ctx.moveTo(x, y - 16);
      ctx.lineTo(x, y + 16);
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = tokens.overlay.halo;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = tokens.data.ball;
      ctx.stroke();
      chips.push({ anchor: [x, y], lines: ["Bounce", `frame ${b.frame}`], priority: 2 });
    }
  }
  if (release && Math.abs(release.frame - frame) <= 2) {
    const [x, y] = toS(release.px[0], release.px[1]);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = tokens.overlay.halo;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = tokens.data.ball;
    ctx.stroke();
    ctx.setLineDash([]);
    chips.push({ anchor: [x, y], lines: ["Release anchor"], priority: 1 });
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

/** The label chip for one measured metric: name and value on the first row, the likely range under it. */
function metricChip(m: MetricEstimate, text: MetricText, anchor: P2): ChipSpec {
  // One-sided readings have no point value: "At least 160°" is the value and there is no second row.
  return { anchor, label: shortLabel(m), value: text.primary, lines: text.secondary ? [text.secondary] : [] };
}

/**
 * Unit vector (stage px) from the centre of the tracked joints to `anchor`, so a label can sit on the
 * side of its joint that faces away from the body. A joint at the centre points sideways.
 */
function awayFromBody(tel: TelemetryV2, frame: number, toS: ToS, anchor: P2): P2 | undefined {
  const pts = tel.joints2d_px[frame];
  const inFr = tel.joint_in_frame?.[frame];
  if (!pts) return undefined;
  let sx = 0, sy = 0, n = 0;
  pts.forEach((p, i) => {
    if (!isP2(p) || inFr?.[i] === false) return;
    const [x, y] = toS(p[0], p[1]);
    sx += x;
    sy += y;
    n++;
  });
  if (!n) return undefined;
  const dx = anchor[0] - sx / n, dy = anchor[1] - sy / n;
  const len = Math.hypot(dx, dy);
  return len < 12 ? [dx >= 0 ? 1 : -1, 0] : [dx / len, dy / len];
}

/** Joint a metric's label is anchored to: its first named joint, else one inferred from the key. */
function metricJoint(m: MetricEstimate, arm: "right" | "left"): number | null {
  const named = (m.joints ?? []).map(jointIndex).find((j): j is number => j !== null);
  return named ?? anchorJointFor(m.key, arm);
}

const isElbowGuarded = (key: string) => /icc|elbow_legality|elbow_ext/.test(key);

/**
 * Angle chips for measured, non-suppressed angle metrics whose moment is within a few hundredths of a
 * second of the current frame: nearest moment first, then the narrowest likely range, then observability,
 * capped at `limit`. Placement priority follows that order. `exclude` skips a metric already labelled.
 */
export function momentChips(
  metrics: Record<string, MetricEstimate>,
  events: Partial<Record<"bfc" | "ffc" | "uah" | "br", number | null>>,
  frame: number,
  tel: TelemetryV2,
  arm: "right" | "left",
  toS: ToS,
  format: (m: MetricEstimate) => MetricText | null,
  limit = 4,
  exclude?: string
): ChipSpec[] {
  const pts = tel.joints2d_px[frame];
  if (!pts) return [];
  const window = Math.max(1, Math.round(0.04 * (tel.analysis_fps || 30)));
  const found: Array<{ chip: ChipSpec; dist: number; width: number; grade: number }> = [];
  for (const m of Object.values(metrics)) {
    if (m.key === exclude || m.suppressed || m.value === null || !isAngleUnit(m.unit)) continue;
    if (isElbowGuarded(m.key)) continue;
    if (m.observability === "unmeasurable" || m.observability === "refused") continue;
    const mf = metricMomentFrame(m, events);
    if (mf === null || Math.abs(mf - frame) > window) continue;
    const text = format(m);
    if (!text) continue;
    const j = metricJoint(m, arm);
    if (j === null || j === undefined || !isP2(pts[j])) continue;
    const anchor = toS(pts[j][0], pts[j][1]);
    found.push({
      chip: { ...metricChip(m, text, anchor), away: awayFromBody(tel, frame, toS, anchor) },
      dist: Math.abs(mf - frame),
      width: intervalWidth(m),
      grade: m.observability === "high" ? 3 : m.observability === "moderate" ? 2 : 1,
    });
  }
  found.sort((a, b) => a.dist - b.dist || a.width - b.width || b.grade - a.grade);
  return found.slice(0, limit).map(({ chip }, i) => ({ ...chip, priority: 3 - i * 0.01 }));
}

export interface FocusSpec {
  joints: string[];
  caption: string | null;
  metricKey?: string;
}

/** Splits a caption into rows of about `max` characters, at most three. */
function wrapCaption(text: string, max = 44): string[] {
  const rows: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    if (cur && (cur + " " + word).length > max) {
      rows.push(cur);
      cur = word;
    } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) rows.push(cur);
  return rows.length > 3 ? [...rows.slice(0, 2), rows.slice(2).join(" ")] : rows;
}

/**
 * The focus label (contract with the ball review): for a focused metric, the chip an angle label would
 * show (value and range), the elbow guardrail for the bowling elbow; otherwise the focus caption. Anchored
 * at the first focus joint on this frame. `floating` is a caption with no joint to anchor to, for the
 * caller to show at the top of the stage.
 */
export function focusChip(
  focus: FocusSpec,
  metrics: Record<string, MetricEstimate>,
  frame: number,
  tel: TelemetryV2 | null,
  arm: "right" | "left",
  toS: ToS,
  format: (m: MetricEstimate) => MetricText | null
): { chip: ChipSpec | null; floating: string | null } {
  const pts = tel?.joints2d_px[frame];
  const m = focus.metricKey ? metrics[focus.metricKey] : undefined;
  const candidates = [...focus.joints.map(jointIndex), m ? metricJoint(m, arm) : null];
  const j = candidates.find((i): i is number => i !== null && i !== undefined && isP2(pts?.[i]));
  const anchor = j !== undefined && pts ? toS(pts[j][0], pts[j][1]) : null;
  const priority = 30;
  const away = anchor && tel ? awayFromBody(tel, frame, toS, anchor) : undefined;
  if (m && anchor) {
    if (isElbowGuarded(m.key)) return { chip: { anchor, lines: [...ELBOW_GUARDRAIL], priority, away }, floating: null };
    const text = m.suppressed || m.value === null ? null : format(m);
    if (text) return { chip: { ...metricChip(m, text, anchor), priority, away }, floating: null };
  }
  if (!focus.caption) return { chip: null, floating: null };
  if (!anchor) return { chip: null, floating: focus.caption };
  return { chip: { anchor, lines: wrapCaption(focus.caption), priority, away }, floating: null };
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
