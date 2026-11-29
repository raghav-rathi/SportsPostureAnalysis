import type { BowlingArm } from "../lib/types";
import { cx } from "./cx";

/** "R" or "L" in a small mono stamp, with the full words for screen readers. */
export function ArmBadge({ arm, className }: { arm: BowlingArm; className?: string }) {
  return (
    <span
      title={arm === "right" ? "Right-arm bowler" : "Left-arm bowler"}
      className={cx(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-chip border border-line-1 px-1 font-mono text-[11px] leading-none text-ink-3",
        className
      )}
    >
      <span aria-hidden="true">{arm === "right" ? "R" : "L"}</span>
      <span className="sr-only">{arm === "right" ? "Right-arm" : "Left-arm"}</span>
    </span>
  );
}
