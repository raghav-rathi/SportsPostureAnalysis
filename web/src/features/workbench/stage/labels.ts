/**
 * Solid readout chips on the overlay canvas, placed greedily with collision avoidance: each chip tries
 * positions around its anchor at growing radii and takes the first that stays inside the stage and clear
 * of chips already placed and of reserved boxes (stage controls). Soft boxes (the bowler) are avoided when
 * any other spot fits. A thin leader joins a displaced chip to its anchor.
 */
import type { P2 } from "./skeleton";

export interface ChipSpec {
  anchor: P2;
  lines: string[];
  /** Accent edge colour (a data colour). */
  edge: string;
  /** Higher priority places first and keeps the closest spot. */
  priority?: number;
}

export interface ChipTheme {
  bg: string;
  ink: string;
  ink2: string;
  line: string;
  font: string;
  fontSmall: string;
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
  radius: number;
}
const REGULAR: ChipMetrics = { padX: 8, padY: 5, lineH: 16, radius: 6 };
const COMPACT: ChipMetrics = { padX: 6, padY: 3, lineH: 13, radius: 5 };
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

export interface ChipPlacement {
  /** Hard keep-out boxes (stage controls, caption). Chips never go here unless no spot is left at all. */
  reserved?: Rect[];
  /** Soft keep-out boxes (the bowler): avoided first, used only when nothing else fits. */
  avoid?: Rect[];
  compact?: boolean;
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
    const widths = chip.lines.map((l, i) => {
      ctx.font = i === 0 ? theme.font : theme.fontSmall;
      return ctx.measureText(l).width;
    });
    const w = Math.ceil(Math.max(...widths) + mx.padX * 2);
    const h = chip.lines.length * mx.lineH + mx.padY * 2;
    const [ax, ay] = chip.anchor;
    const free = (r: Rect, soft: boolean) => inside(r) && !placed.some((p) => overlaps(p, r)) && !(soft && avoid.some((p) => overlaps(p, r)));
    const ring = (soft: boolean): Rect | null => {
      for (const r of RADII) {
        for (const [dx, dy] of DIRS) {
          const cx = ax + dx * r;
          const cy = ay + dy * r;
          const rect = { x: dx > 0 ? cx : dx < 0 ? cx - w : cx - w / 2, y: dy > 0 ? cy : dy < 0 ? cy - h : cy - h / 2, w, h };
          if (free(rect, soft)) return rect;
        }
      }
      return null;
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
    const best: Rect = (avoid.length ? ring(true) ?? scan(true) ?? scan(false) : ring(false) ?? scan(false)) ?? {
      // No free spot: clamp next to the anchor so the reading is never lost.
      x: Math.min(Math.max(EDGE, ax + 14), bounds.w - w - EDGE),
      y: Math.min(Math.max(EDGE, ay - h - 14), bounds.h - h - EDGE),
      w,
      h,
    };
    placed.push(best);
    drawChip(ctx, best, chip, theme, mx);
  }
}

function drawChip(ctx: CanvasRenderingContext2D, r: Rect, chip: ChipSpec, theme: ChipTheme, mx: ChipMetrics) {
  // Leader from the anchor to the nearest chip edge.
  const nx = Math.min(Math.max(chip.anchor[0], r.x), r.x + r.w);
  const ny = Math.min(Math.max(chip.anchor[1], r.y), r.y + r.h);
  if (Math.hypot(nx - chip.anchor[0], ny - chip.anchor[1]) > 6) {
    ctx.save();
    ctx.strokeStyle = chip.edge;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(chip.anchor[0], chip.anchor[1]);
    ctx.lineTo(nx, ny);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = theme.bg;
  roundRect(ctx, r.x, r.y, r.w, r.h, mx.radius);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 1;
  roundRect(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, mx.radius);
  ctx.stroke();
  ctx.fillStyle = chip.edge;
  roundRect(ctx, r.x, r.y, 3, r.h, 1.5);
  ctx.fill();
  ctx.textBaseline = "middle";
  chip.lines.forEach((line, i) => {
    ctx.font = i === 0 ? theme.font : theme.fontSmall;
    ctx.fillStyle = i === 0 ? theme.ink : theme.ink2;
    ctx.fillText(line, r.x + mx.padX, r.y + mx.padY + mx.lineH * i + mx.lineH / 2 + 0.5);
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
