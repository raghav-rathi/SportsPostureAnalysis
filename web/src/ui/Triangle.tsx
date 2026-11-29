import { cx } from "./cx";

export type TriangleDirection = "up" | "right" | "down" | "left";

const ROTATE: Record<TriangleDirection, number> = { up: 0, right: 90, down: 180, left: 270 };

export interface TriangleProps {
  /** Width and height in px. */
  size?: number;
  /** A direction or a rotation in degrees (0 points up). */
  direction?: TriangleDirection | number;
  className?: string;
  /** Accessible name; omit when the triangle is decoration. */
  label?: string;
}

/**
 * The black triangle (spec 3.5): the wordmark icon, the terminal prompt, the playhead, the peak marker and
 * the disclosure marker. Filled, never outlined, in the glyph colour (black on paper, white in a stage scope).
 */
export function Triangle({ size = 12, direction = "up", className, label }: TriangleProps) {
  const deg = typeof direction === "number" ? direction : ROTATE[direction];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx("shrink-0 fill-glyph transition-transform duration-base ease-std", className)}
      style={deg ? { transform: `rotate(${deg}deg)` } : undefined}
    >
      <path d="M6 1 11.5 10.5H.5z" />
    </svg>
  );
}
