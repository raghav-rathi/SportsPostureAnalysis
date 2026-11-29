/**
 * Readout chips on the overlay canvas (spec 3.2): white paper chips with ink text, a hairline ring and a
 * 6 px radius, placed greedily with collision avoidance. Each chip tries positions around its anchor at
 * growing radii and takes the first that stays inside the stage and clear of chips already placed and of
 * reserved boxes (stage controls). Soft boxes (the bowler) are avoided when any other spot fits. A hairline
 * white leader joins a displaced chip to its anchor.
 */
import { THEME_TOKENS, TYPE } from "../../../ui";
import type { P2 } from "./skeleton";

export interface ChipSpec {
  anchor: P2;
  /**
   * Rows of text. With `value`, the first row is `label` (small) and `value` (mono numbers) and `lines`
   * follow underneath; without it, `lines[0]` is the main row.
   */
  lines: string[];
  /** Short name drawn before `value` on the first row ("Front knee"). */
  label?: string;
  /** The measured value in mono ("158°", "At least 160°"). */
  value?: string;
  /** Higher priority places first and keeps the closest spot. */
  priority?: number;
  /**
   * Unit vector from the body's centre to the anchor. When set, the chip goes on the side of its joint
   * that faces away from the body, with a short leader, before any farther spot is tried.
   */
  away?: P2;
  /** Points the chip must not cover (a drawing's tapped points), in stage px. */
  clearOf?: P2[];
}

export interface ChipTheme {
  bg: string;
  ink: string;
  ink2: string;
  line: string;
  font: string;
  fontSmall: string;
  /** Mono font for values; defaults to `font`. */
  mono?: string;
  radius?: number;
}

/** The chip theme for drawings over video: paper chips whatever the surrounding token scope. */
export function overlayChipTheme(compact: boolean): ChipTheme {
  const o = THEME_TOKENS.stage.overlay;
  return {
    bg: o.labelBg,
    ink: o.labelInk,
    ink2: THEME_TOKENS.paper.ink2,
    line: o.labelRing,
    font: `500 ${compact ? 12 : 13}px ${TYPE.sans}`,
    fontSmall: `400 12px ${TYPE.sans}`,
    mono: `500 ${compact ? 12 : 13}px ${TYPE.mono}`,
    radius: o.labelRadius,
  };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Chip box metrics. `compact` is for narrow stages and coarse pointers. */
interface ChipMetrics {
  padX: number;
  padY: number;
  lineH: number;
  gap: number;
}
const REGULAR: ChipMetrics = { padX: 8, padY: 4, lineH: 17, gap: 6 };
const COMPACT: ChipMetrics = { padX: 6, padY: 3, lineH: 15, gap: 5 };
const GAP = 6;
const EDGE = 4;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w + GAP && a.x + a.w + GAP > b.x && a.y < b.y + b.h + GAP && a.y + a.h + GAP > b.y;
/** Area of `b` that lies inside `a`. */
const coverArea = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Directions tried around the anchor, nearest first: up-right, up-left, right, left, down-right, down-left, up, down. */
const DIRS: P2[] = [
  [1, -1], [-1, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [0, -1], [0, 1],
];
const RADII = [14, 30, 52, 80, 120, 170];
/** Radii and the longest leader for a chip placed on the away side of its joint. */
const NEAR_RADII = [14, 30, 52, 80, 100, 120, 140];
const MAX_LEADER = 140;

export interface ChipPlacement {
  /** Hard keep-out boxes (stage controls, caption). Chips never go here unless no spot is left at all. */
  reserved?: Rect[];
  /** Soft keep-out boxes (the bowler): avoided first, used only when nothing else fits. */
  avoid?: Rect[];
  compact?: boolean;
}

interface Row {
  parts: Array<{ text: string; font: string; ink: string }>;
  width: number;
}

function chipRows(ctx: CanvasRenderingContext2D, chip: ChipSpec, theme: ChipTheme, mx: ChipMetrics): Row[] {
  const measure = (text: string, font: string) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const row = (parts: Row["parts"]): Row => ({
    parts,
    width: parts.reduce((w, p, i) => w + measure(p.text, p.font) + (i ? mx.gap : 0), 0),
  });
  const rows: Row[] = [];
  if (chip.value !== undefined) {
    const first: Row["parts"] = [];
    if (chip.label) first.push({ text: chip.label, font: theme.fontSmall, ink: theme.ink2 });
    first.push({ text: chip.value, font: theme.mono ?? theme.font, ink: theme.ink });
    rows.push(row(first));
    for (const l of chip.lines) rows.push(row([{ text: l, font: theme.fontSmall, ink: theme.ink2 }]));
  } else {
    chip.lines.forEach((l, i) => rows.push(row([{ text: l, font: i === 0 ? theme.font : theme.fontSmall, ink: i === 0 ? theme.ink : theme.ink2 }])));
  }
  return rows;
}

export function placeAndDrawChips(
  ctx: CanvasRenderingContext2D,
  chips: ChipSpec[],
  bounds: { w: number; h: number },
  theme: ChipTheme,
  { reserved = [], avoid = [], compact = false }: ChipPlacement = {}
): void {
  const mx = compact ? COMPACT : REGULAR;
  const placed: Rect[] = [...reserved];
  const inside = (r: Rect) => r.x >= EDGE && r.y >= EDGE && r.x + r.w <= bounds.w - EDGE && r.y + r.h <= bounds.h - EDGE;
  const ordered = [...chips].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  for (const chip of ordered) {
    const rows = chipRows(ctx, chip, theme, mx);
    if (!rows.length) continue;
    const w = Math.ceil(Math.max(...rows.map((r) => r.width)) + mx.padX * 2);
    const h = rows.length * mx.lineH + mx.padY * 2;
    const [ax, ay] = chip.anchor;
    const clear = chip.clearOf ?? [];
    const coversPoint = (r: Rect) => clear.some(([px, py]) => px > r.x - 14 && px < r.x + r.w + 14 && py > r.y - 14 && py < r.y + r.h + 14);
    const free = (r: Rect, soft: boolean) =>
      inside(r) && !coversPoint(r) && !placed.some((p) => overlaps(p, r)) && !(soft && avoid.some((p) => overlaps(p, r)));
    const leader = (r: Rect) => Math.hypot(Math.min(Math.max(ax, r.x), r.x + r.w) - ax, Math.min(Math.max(ay, r.y), r.y + r.h) - ay);
    const ringOf = (dirs: P2[], radii: number[], soft: boolean, maxLeader = Infinity): Rect | null => {
      for (const r of radii) {
        for (const [dx, dy] of dirs) {
          const cx = ax + dx * r;
          const cy = ay + dy * r;
          const rect = { x: dx > 0 ? cx : dx < 0 ? cx - w : cx - w / 2, y: dy > 0 ? cy : dy < 0 ? cy - h : cy - h / 2, w, h };
          if (leader(rect) <= maxLeader && free(rect, soft)) return rect;
        }
      }
      return null;
    };
    const ring = (soft: boolean) => ringOf(DIRS, RADII, soft);
    // Away from the body first: the facing directions, nearest radius first, clear of the bowler, then
    // over the bowler's edge if needed, so the leader stays short and never crosses the body.
    const awayRing = (): Rect | null => {
      const a = chip.away;
      if (!a) return null;
      const facing = DIRS.map((d) => ({ d, dot: (d[0] * a[0] + d[1] * a[1]) / Math.hypot(d[0], d[1]) }))
        .filter((x) => x.dot > 0.2)
        .sort((p, q) => q.dot - p.dot)
        .map((x) => x.d);
      return ringOf(facing, NEAR_RADII, true, MAX_LEADER) ?? ringOf(facing, NEAR_RADII, false, MAX_LEADER) ?? ringOf(DIRS, NEAR_RADII, false, MAX_LEADER);
    };
    // Coarse scan of the whole stage for the spot nearest the anchor. Strict: clear of the soft boxes too.
    // Otherwise soft-box cover counts against a spot, so the chip covers as little of the bowler as it can.
    const scan = (strict: boolean): Rect | null => {
      let best: Rect | null = null;
      let bestScore = Number.POSITIVE_INFINITY;
      const step = 10;
      for (let y = EDGE; y + h <= bounds.h - EDGE; y += step) {
        for (let x = EDGE; x + w <= bounds.w - EDGE; x += step) {
          const rect = { x, y, w, h };
          const d = Math.hypot(Math.min(Math.max(ax, x), x + w) - ax, Math.min(Math.max(ay, y), y + h) - ay);
          const score = strict ? d : d + (3 * avoid.reduce((s, a) => s + coverArea(a, rect), 0)) / h;
          if (score < bestScore && free(rect, strict)) {
            best = rect;
            bestScore = score;
          }
        }
      }
      return best;
    };
    const best: Rect = (awayRing() ?? (avoid.length ? ring(true) ?? scan(true) ?? scan(false) : ring(false) ?? scan(false))) ?? {
      // No free spot: clamp next to the anchor so the reading is never lost.
      x: Math.min(Math.max(EDGE, ax + 14), bounds.w - w - EDGE),
      y: Math.min(Math.max(EDGE, ay - h - 14), bounds.h - h - EDGE),
      w,
      h,
    };
    placed.push(best);
    drawChip(ctx, best, chip.anchor, rows, theme, mx);
  }
}

function drawChip(ctx: CanvasRenderingContext2D, r: Rect, anchor: P2, rows: Row[], theme: ChipTheme, mx: ChipMetrics) {
  const halo = THEME_TOKENS.stage.overlay.halo;
  // Hairline white leader from the anchor to the nearest chip edge, on a thin halo.
  const nx = Math.min(Math.max(anchor[0], r.x), r.x + r.w);
  const ny = Math.min(Math.max(anchor[1], r.y), r.y + r.h);
  if (Math.hypot(nx - anchor[0], ny - anchor[1]) > 6) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(anchor[0], anchor[1]);
    ctx.lineTo(nx, ny);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = theme.bg;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  const radius = theme.radius ?? 6;
  ctx.save();
  ctx.fillStyle = theme.bg;
  roundRect(ctx, r.x, r.y, r.w, r.h, radius);
  ctx.fill();
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 1;
  roundRect(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
  ctx.stroke();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  rows.forEach((row, i) => {
    let x = r.x + mx.padX;
    const y = r.y + mx.padY + mx.lineH * i + mx.lineH / 2 + 0.5;
    row.parts.forEach((p, k) => {
      ctx.font = p.font;
      ctx.fillStyle = p.ink;
      ctx.fillText(p.text, x, y);
      x += ctx.measureText(p.text).width + (k < row.parts.length - 1 ? mx.gap : 0);
    });
  });
  ctx.restore();
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
