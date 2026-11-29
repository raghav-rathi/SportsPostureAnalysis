import type { CSSProperties } from "react";
import { cx } from "./cx";

export interface SkeletonProps {
  className?: string;
  width?: number | string;
  height?: number | string;
  /** Pill or circle shape. */
  round?: boolean;
  /** Text-like lines. */
  lines?: number;
}

/** Loading placeholder with a quiet shimmer (static under reduced motion). */
export function Skeleton({ className, width, height = 16, round, lines }: SkeletonProps) {
  const style: CSSProperties = {
    width,
    height,
    backgroundImage: "linear-gradient(90deg, var(--bg-4) 0%, var(--line-1) 50%, var(--bg-4) 100%)",
    backgroundSize: "200% 100%",
    animation: "spa-shimmer 1.4s ease-in-out infinite",
  };
  if (lines && lines > 1) {
    return (
      <div className={cx("flex flex-col gap-2", className)} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <span key={i} className="block rounded-chip" style={{ ...style, width: i === lines - 1 ? "60%" : width ?? "100%" }} />
        ))}
      </div>
    );
  }
  return <span aria-hidden="true" className={cx("block", round ? "rounded-full" : "rounded-chip", className)} style={style} />;
}
