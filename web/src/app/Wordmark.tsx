import { Triangle, cx } from "../ui";

/** The mark: the black triangle plus "SportsPosture" (spec 4.1). `compact` shows the triangle only. */
export function Wordmark({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2", className)}>
      <Triangle size={18} />
      {compact ? null : <span className="text-[15px] font-medium leading-none tracking-[-0.02em] text-ink-1">SportsPosture</span>}
    </span>
  );
}
