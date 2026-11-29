import type { ReactNode } from "react";
import { cx } from "./cx";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  /** One action (a Button or LinkButton). */
  action?: ReactNode;
  /** Compact variant for inside cards. */
  compact?: boolean;
  className?: string;
}

/** Icon, title, body and one action. Every data view designs its empty state with this. */
export function EmptyState({ icon, title, body, action, compact, className }: EmptyStateProps) {
  return (
    <div className={cx("flex flex-col items-center text-center", compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-14", className)}>
      {icon ? (
        <div className={cx("flex items-center justify-center rounded-full bg-surface-3 text-ink-2", compact ? "h-10 w-10" : "h-14 w-14")}>
          {icon}
        </div>
      ) : null}
      <h2 className={cx("text-ink-1", compact ? "text-lg" : "text-title")}>{title}</h2>
      {body ? <p className="max-w-[46ch] text-base text-ink-2">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
