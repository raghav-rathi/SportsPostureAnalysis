import { cx } from "../ui";

/** The SPA mark: a ball seam in volt on a dark tile, plus the name. */
export function Wordmark({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" className="shrink-0">
        <rect width="28" height="28" rx="8" fill="var(--ink-1)" />
        <circle cx="14" cy="14" r="7.5" fill="var(--accent)" />
        <path d="M9.2 9.8c2.6 2.4 2.6 6 0 8.4M18.8 9.8c-2.6 2.4-2.6 6 0 8.4" fill="none" stroke="var(--accent-ink)" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      {compact ? null : (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-ink-1">SportsPosture</span>
          <span className="mt-0.5 text-[12px] font-medium text-ink-3">Fast-bowling studio</span>
        </span>
      )}
    </span>
  );
}
