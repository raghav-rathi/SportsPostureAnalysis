import { useId } from "react";
import { cx } from "./cx";

/** The product name. */
export const APP_NAME = "Seam";

/**
 * The Seam mark on a 24 px grid: a ball with four stitches across its seam.
 * The stitches are cut out of the disc, so the mark sits on any background.
 */
export const LOGO_VIEWBOX = 24;
export const LOGO_DISC = { cx: 12, cy: 12, r: 11 } as const;
export const LOGO_STITCH_WIDTH = 2.4;
/** Each stitch as [x1, y1, x2, y2]. */
export const LOGO_STITCHES: ReadonlyArray<readonly [number, number, number, number]> = [
  [12.35, 6.97, 16.37, 5.35],
  [10.83, 11.51, 16.39, 9.26],
  [9.26, 15.4, 14.82, 13.16],
  [7.63, 18.65, 11.65, 17.03],
];
const STITCH_PATH = LOGO_STITCHES.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join("");

export interface LogoProps {
  /** Width and height in px. */
  size?: number;
  className?: string;
  /** Accessible name; omit when the mark sits next to the name. */
  label?: string;
}

/** The Seam mark in the glyph colour (black on paper, white in a stage scope). */
export function Logo({ size = 20, className, label }: LogoProps) {
  const maskId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${LOGO_VIEWBOX} ${LOGO_VIEWBOX}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx("shrink-0 fill-glyph", className)}
    >
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={LOGO_VIEWBOX} height={LOGO_VIEWBOX}>
        <rect width={LOGO_VIEWBOX} height={LOGO_VIEWBOX} fill="#fff" />
        <path d={STITCH_PATH} stroke="#000" strokeWidth={LOGO_STITCH_WIDTH} strokeLinecap="round" fill="none" />
      </mask>
      <circle cx={LOGO_DISC.cx} cy={LOGO_DISC.cy} r={LOGO_DISC.r} mask={`url(#${maskId})`} />
    </svg>
  );
}

/** Draws the mark on a 2D canvas at (x, y) with the given size. `paper` is the colour behind it. */
export function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, ink: string, paper: string): void {
  const k = size / LOGO_VIEWBOX;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(LOGO_DISC.cx, LOGO_DISC.cy, LOGO_DISC.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = paper;
  ctx.lineWidth = LOGO_STITCH_WIDTH;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of LOGO_STITCHES) {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  ctx.restore();
}
