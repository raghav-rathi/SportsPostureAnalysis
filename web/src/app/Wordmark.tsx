import { APP_NAME, Logo, cx } from "../ui";

/** The Seam mark plus the name. `compact` shows the mark only. */
export function Wordmark({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2", className)}>
      <Logo size={22} />
      {compact ? null : <span className="text-[17px] font-medium leading-none tracking-[-0.03em] text-ink-1">{APP_NAME}</span>}
    </span>
  );
}
