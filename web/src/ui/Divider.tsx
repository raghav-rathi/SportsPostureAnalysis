import { cx } from "./cx";

export interface DividerProps {
  vertical?: boolean;
  /** Optional centred label ("or"). */
  label?: string;
  className?: string;
}

export function Divider({ vertical, label, className }: DividerProps) {
  if (vertical) return <div role="separator" aria-orientation="vertical" className={cx("w-px self-stretch bg-line-1", className)} />;
  if (label)
    return (
      <div role="separator" className={cx("flex items-center gap-3 text-caption text-ink-3", className)}>
        <span className="h-px flex-1 bg-line-1" />
        {label}
        <span className="h-px flex-1 bg-line-1" />
      </div>
    );
  return <hr className={cx("border-0 border-t border-line-1", className)} />;
}
