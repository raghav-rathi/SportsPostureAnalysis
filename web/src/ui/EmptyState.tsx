import type { ReactNode } from "react";
import { cx } from "./cx";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  /** One action (a Button or LinkButton). Every empty state names the next step. */
  action?: ReactNode;
  /** Compact variant for inside cards. */
  compact?: boolean;
  className?: string;
}

/** Icon, title, body and one action. Every data view designs its empty state with this. */
export function EmptyState({ icon, title, body, action, compact, className }: EmptyStateProps) {
  return (
    <div className={cx("flex flex-col items-center text-center", compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-16", className)}>
      {icon ? (
        <div className={cx("mb-1 flex items-center justify-center rounded-card bg-surface-2 text-ink-1 shadow-card", compact ? "h-10 w-10" : "h-12 w-12")}>
          {icon}
        </div>
      ) : null}
      <h2 className={cx("text-ink-1", compact ? "text-lg font-medium" : "text-title")}>{title}</h2>
      {body ? <p className="max-w-[46ch] text-base text-ink-3">{body}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
