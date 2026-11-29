/**
 * User drawings on the video stage (spec 8.2): paint, readout chips and hit testing.
 * Points live in source-video pixels. Points snapped to a joint (snap_joints[k] >= 0) follow that joint
 * on every frame the drawing shows. Readouts are honest: drawn image angles say "drawn", the 3D angle
 * carries its interval, the ruler gives calibrated metres with a range, the plumb line uses calibrated
 * gravity with its sigma, and the bowling-arm elbow never gets a number.
 */
import { formatMetric, formatNumber } from "../../../lib/format";
import type { Units } from "../../../lib/prefs";
import type { TelemetryV2, TelestratorShape } from "../../../lib/types";
import type { ThemeTokens } from "../../../ui";
import type { ChipSpec } from "./labels";
import type { ToS } from "./overlays";
import {
  ELBOW_GUARDRAIL,
  angle2d,
  angle3dAt,
  bowlingElbowIndex,
  groundDistance,
  isP2,
  jointDistance,
  type AffineFit,
  type P2,
} from "./skeleton";

export interface ShapeEnv {
  tel: TelemetryV2 | null;
  frame: number;
  /** Body tracking usable: false hides every joint-derived number. */
  body: boolean;
  arm: "right" | "left";
  toS: ToS;
  /** Stage px per source px (zoom included). */
  scale: number;
  tokens: ThemeTokens;
  units: Units;
  metric: boolean;
  affineAt: (frame: number) => AffineFit | null;
  /** Image-space up direction from calibrated gravity, with its sigma in degrees. */
  verticalAt: (frame: number) => { dir: P2; sigmaDeg: number } | null;
  /** Paints the source image region (for the magnifier). */
  paintSource: (ctx: CanvasRenderingContext2D) => void;
}

export function visibleOnFrame(s: TelestratorShape, frame: number): boolean {
  return !!s.pinned_all_frames || s.frame === frame;
}

/** Live points: snapped points follow their joint on this frame. */
export function livePoints(s: TelestratorShape, tel: TelemetryV2 | null, frame: number): P2[] {
  return s.points.map((p, k) => {
    const j = s.snap_joints?.[k];
    if (tel && typeof j === "number" && j >= 0) {
      const q = tel.joints2d_px[frame]?.[j];
      if (isP2(q)) return [q[0], q[1]];
    }
    return [p[0], p[1]];
  });
}

const deg = (r: number) => (r * 180) / Math.PI;

function halo(ctx: CanvasRenderingContext2D, env: ShapeEnv, width: number, path: () => void, dashed = false) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash(dashed ? [8, 6] : []);
  path();
  ctx.strokeStyle = env.tokens.overlay.halo;
  ctx.lineWidth = width + 3;
  ctx.stroke();
  ctx.strokeStyle = env.tokens.data.draw;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

function arrowHead(ctx: CanvasRenderingContext2D, a: P2, b: P2, size: number) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  ctx.moveTo(b[0], b[1]);
  ctx.lineTo(b[0] - size * Math.cos(ang - 0.45), b[1] - size * Math.sin(ang - 0.45));
  ctx.moveTo(b[0], b[1]);
  ctx.lineTo(b[0] - size * Math.cos(ang + 0.45), b[1] - size * Math.sin(ang + 0.45));
}

/** Points snapped to joints: index list for the shape (-1 = free). */
const snapAt = (s: TelestratorShape, k: number) => (typeof s.snap_joints?.[k] === "number" ? s.snap_joints![k] : -1);

/** Stage px around the bowling-arm elbow inside which an angle vertex is refused a number. */
const ELBOW_GUARD_PX = 22;

/** A drawing's readout: an optional named value (mono) and rows of text, as a label chip shows them. */
export type ShapeReadout = Pick<ChipSpec, "label" | "value" | "lines">;

/** Readout for one drawing, or null when the drawing carries no number or label. */
export function shapeReadout(s: TelestratorShape, pts: P2[], env: ShapeEnv): ShapeReadout | null {
  const text = (...lines: string[]): ShapeReadout => ({ lines });
  const { frame, units } = env;
  const tel = env.body ? env.tel : null;
  switch (s.type) {
    case "angle": {
      if (pts.length < 3) return null;
      // No joint angles at all on an unusable clip.
      if (!env.body) return s.label ? text(s.label) : null;
      const elbow = bowlingElbowIndex(env.arm);
      if (snapAt(s, 1) === elbow) return text(...ELBOW_GUARDRAIL);
      // A free vertex on or near the bowling elbow (snapped or not, in frame or not) is refused too.
      const e = env.tel?.joints2d_px[frame]?.[elbow];
      if (isP2(e)) {
        const [ex, ey] = env.toS(e[0], e[1]);
        const [vx, vy] = env.toS(pts[1][0], pts[1][1]);
        if (Math.hypot(ex - vx, ey - vy) <= ELBOW_GUARD_PX) return text(...ELBOW_GUARDRAIL);
      }
      // Two short lines that say which number is which: the angle as drawn, then the 3D angle with its range.
      const lines = [`${formatNumber(angle2d(pts[0], pts[1], pts[2]), 0)}° drawn`];
      const tri: [number, number, number] = [snapAt(s, 0), snapAt(s, 1), snapAt(s, 2)];
      const a = tel && tri.every((j) => j >= 0) ? angle3dAt(tel.joints3d_world_m, tel.joint_uncertainties_m, frame, tri) : null;
      if (a) lines.push(`3D ${formatNumber(a.deg, 0)}°, likely ${formatNumber(a.lo, 0)} to ${formatNumber(a.hi, 0)}°`);
      return s.label ? text(s.label, ...lines) : text(...lines);
    }
    case "line": {
      if (pts.length < 2) return null;
      let a = deg(Math.atan2(-(pts[1][1] - pts[0][1]), pts[1][0] - pts[0][0]));
      if (a > 90) a -= 180;
      if (a < -90) a += 180;
      const line = `${formatNumber(Math.abs(a), 0)}° from horizontal, drawn`;
      return s.label ? text(s.label, line) : text(line);
    }
    case "ruler": {
      if (pts.length < 2 || !env.metric) return null;
      let d: { m: number; half: number } | null = null;
      let basis = "on the pitch plane";
      const j0 = snapAt(s, 0), j1 = snapAt(s, 1);
      if (tel && j0 >= 0 && j1 >= 0) {
        d = jointDistance(tel.joints3d_world_m, tel.joint_uncertainties_m, frame, j0, j1);
        basis = "joint to joint in 3D";
      }
      if (!d) {
        const fit = env.affineAt(frame);
        d = fit ? groundDistance(fit, pts[0], pts[1]) : null;
        basis = "on the pitch plane";
      }
      if (!d) return text("Distance not available on this frame");
      const m = formatMetric({ value: d.m, ci_low: Math.max(0, d.m - d.half), ci_high: d.m + d.half, unit: "m" }, units);
      return m ? { label: "Distance", value: m.valueWithUnit, lines: [m.interval, basis] } : null;
    }
    case "plumb": {
      if (pts.length < 2) return null;
      const v = env.verticalAt(frame);
      if (!v) return null;
      const dx = pts[1][0] - pts[0][0], dy = pts[1][1] - pts[0][1];
      const L = Math.hypot(dx, dy);
      if (L < 1) return null;
      const cos = (dx * v.dir[0] + dy * v.dir[1]) / L;
      let lean = deg(Math.acos(Math.max(-1, Math.min(1, cos))));
      if (lean > 90) lean = 180 - lean;
      const half = 1.96 * v.sigmaDeg;
      return {
        label: "Lean from vertical",
        value: `${formatNumber(lean, 0)}°`,
        lines: [`likely ${formatNumber(Math.max(0, lean - half), 0)} to ${formatNumber(Math.min(90, lean + half), 0)}°`, "drawn on calibrated vertical"],
      };
    }
    default:
      return s.label ? text(s.label) : null;
  }
}

/** Paints one drawing and pushes its readout chip. */
export function paintShape(
  ctx: CanvasRenderingContext2D,
  s: TelestratorShape,
  env: ShapeEnv,
  chips: ChipSpec[],
  selected: boolean
) {
  const ptsV = livePoints(s, env.tel, env.frame);
  if (!ptsV.length) return;
  const P = ptsV.map((p) => env.toS(p[0], p[1]));
  const colour = env.tokens.data.draw;
  const w = 2;
  let anchor: P2 = P[P.length - 1];
  switch (s.type) {
    case "line":
    case "ruler":
      if (P.length < 2) return;
      halo(ctx, env, w, () => {
        ctx.beginPath();
        ctx.moveTo(P[0][0], P[0][1]);
        ctx.lineTo(P[1][0], P[1][1]);
      });
      if (s.type === "ruler") {
        // End ticks.
        const ang = Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]) + Math.PI / 2;
        halo(ctx, env, 1.5, () => {
          ctx.beginPath();
          for (const p of [P[0], P[1]]) {
            ctx.moveTo(p[0] - 7 * Math.cos(ang), p[1] - 7 * Math.sin(ang));
            ctx.lineTo(p[0] + 7 * Math.cos(ang), p[1] + 7 * Math.sin(ang));
          }
        });
      }
      anchor = [(P[0][0] + P[1][0]) / 2, (P[0][1] + P[1][1]) / 2];
      break;
    case "arrow":
      if (P.length < 2) return;
      halo(ctx, env, w, () => {
        ctx.beginPath();
        ctx.moveTo(P[0][0], P[0][1]);
        ctx.lineTo(P[1][0], P[1][1]);
        arrowHead(ctx, P[0], P[1], 16);
      });
      anchor = P[1];
      break;
    case "angle": {
      halo(ctx, env, w, () => {
        ctx.beginPath();
        ctx.moveTo(P[0][0], P[0][1]);
        ctx.lineTo(P[1][0], P[1][1]);
        if (P[2]) ctx.lineTo(P[2][0], P[2][1]);
      });
      if (P.length >= 3) {
        const a0 = Math.atan2(P[0][1] - P[1][1], P[0][0] - P[1][0]);
        const a2 = Math.atan2(P[2][1] - P[1][1], P[2][0] - P[1][0]);
        let d = a2 - a0;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        halo(ctx, env, 1.5, () => {
          ctx.beginPath();
          ctx.arc(P[1][0], P[1][1], 26, a0, a0 + d, d < 0);
        });
      }
      anchor = P[1];
      break;
    }
    case "circle": {
      if (P.length < 2) return;
      const r = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]);
      halo(ctx, env, w, () => {
        ctx.beginPath();
        ctx.arc(P[0][0], P[0][1], r, 0, Math.PI * 2);
      });
      anchor = [P[0][0] + r * 0.7, P[0][1] - r * 0.7];
      break;
    }
    case "freehand":
      halo(ctx, env, w, () => {
        ctx.beginPath();
        P.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      });
      break;
    case "text":
      anchor = P[0];
      ctx.save();
      ctx.beginPath();
      ctx.arc(P[0][0], P[0][1], 3.5, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = env.tokens.overlay.halo;
      ctx.stroke();
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.restore();
      break;
    case "spotlight": {
      if (P.length < 2) return;
      const r = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]);
      ctx.save();
      ctx.beginPath();
      ctx.rect(-10, -10, ctx.canvas.width + 20, ctx.canvas.height + 20);
      ctx.arc(P[0][0], P[0][1], r, 0, Math.PI * 2, true);
      ctx.fillStyle = env.tokens.overlay.spotlight;
      ctx.fill("evenodd");
      ctx.restore();
      halo(ctx, env, 1.5, () => {
        ctx.beginPath();
        ctx.arc(P[0][0], P[0][1], r, 0, Math.PI * 2);
      });
      anchor = [P[0][0] + r * 0.7, P[0][1] - r * 0.7];
      break;
    }
    case "magnifier": {
      if (P.length < 2) return;
      const r = Math.max(24, Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]));
      paintLoupe(ctx, P[0], r, 2, env.paintSource, colour, env.tokens.overlay.halo);
      anchor = [P[0][0] + r * 0.7, P[0][1] - r * 0.7];
      break;
    }
    case "plumb": {
      const v = env.verticalAt(env.frame);
      if (v) {
        const len = 2000;
        const a = P[0];
        const dirS = env.toS(ptsV[0][0] + v.dir[0] * 100, ptsV[0][1] + v.dir[1] * 100);
        const ux = dirS[0] - a[0], uy = dirS[1] - a[1];
        const L = Math.hypot(ux, uy) || 1;
        halo(
          ctx,
          env,
          1.5,
          () => {
            ctx.beginPath();
            ctx.moveTo(a[0] - (ux / L) * len, a[1] - (uy / L) * len);
            ctx.lineTo(a[0] + (ux / L) * len, a[1] + (uy / L) * len);
          },
          true
        );
      }
      if (P.length >= 2) {
        halo(ctx, env, w, () => {
          ctx.beginPath();
          ctx.moveTo(P[0][0], P[0][1]);
          ctx.lineTo(P[1][0], P[1][1]);
        });
      }
      anchor = P[P.length - 1];
      break;
    }
  }
  if (selected) {
    // Small square handles: white on the halo.
    ctx.save();
    const hs = 7;
    for (const p of P.slice(0, s.type === "freehand" ? 1 : P.length)) {
      ctx.fillStyle = env.tokens.overlay.halo;
      ctx.fillRect(p[0] - hs / 2 - 1.5, p[1] - hs / 2 - 1.5, hs + 3, hs + 3);
      ctx.fillStyle = colour;
      ctx.fillRect(p[0] - hs / 2, p[1] - hs / 2, hs, hs);
    }
    ctx.restore();
  }
  const readout = shapeReadout(s, ptsV, env);
  if (!readout) return;
  // Keep the label off the tapped points; an angle's label goes on the far side of its vertex from the arms.
  const clearOf = s.type === "freehand" ? [P[0], P[P.length - 1]] : P;
  let away: P2 | undefined;
  if (s.type === "angle" && P.length >= 3) {
    const dx = P[1][0] - (P[0][0] + P[2][0]) / 2, dy = P[1][1] - (P[0][1] + P[2][1]) / 2;
    const len = Math.hypot(dx, dy);
    away = len > 1 ? [dx / len, dy / len] : [0, -1];
  }
  chips.push({ anchor, ...readout, clearOf, away, priority: selected ? 10 : 5 });
}

/** A circular loupe at `center` (stage px) showing the source image at `factor` times. */
export function paintLoupe(
  ctx: CanvasRenderingContext2D,
  center: P2,
  r: number,
  factor: number,
  paintSource: (ctx: CanvasRenderingContext2D) => void,
  edge: string,
  haloColour: string
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(center[0], center[1], r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(center[0], center[1]);
  ctx.scale(factor, factor);
  ctx.translate(-center[0], -center[1]);
  paintSource(ctx);
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(center[0], center[1], r, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = haloColour;
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = edge;
  ctx.stroke();
  ctx.restore();
}

function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Distance in stage px from a stage point to a drawing. */
export function shapeDistance(s: TelestratorShape, env: ShapeEnv, p: P2): number {
  const P = livePoints(s, env.tel, env.frame).map((q) => env.toS(q[0], q[1]));
  if (!P.length) return Infinity;
  if (s.type === "circle" || s.type === "spotlight" || s.type === "magnifier") {
    if (P.length < 2) return Infinity;
    const r = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]);
    const d = Math.hypot(p[0] - P[0][0], p[1] - P[0][1]);
    return s.type === "circle" ? Math.abs(d - r) : Math.max(0, d - r);
  }
  if (P.length === 1) return Math.hypot(p[0] - P[0][0], p[1] - P[0][1]);
  let best = Infinity;
  for (let i = 1; i < P.length; i++) best = Math.min(best, distToSegment(p, P[i - 1], P[i]));
  return best;
}

/** Index of the drawing point nearest to `p` within `max` stage px. */
export function nearestHandle(s: TelestratorShape, env: ShapeEnv, p: P2, max: number): number | null {
  if (s.type === "freehand") return null;
  const P = livePoints(s, env.tel, env.frame).map((q) => env.toS(q[0], q[1]));
  let best: number | null = null;
  let bd = max;
  P.forEach((q, i) => {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

export function newShapeId(): string {
  return `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
