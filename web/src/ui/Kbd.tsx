import { keyCaps } from "../lib/keymap";
import { cx } from "./cx";

export interface KbdProps {
  /** A keymap key spec ("mod+k", "shift+arrowleft", "?"); rendered as platform key caps. */
  keys: string;
  className?: string;
}

/** Key caps for a shortcut. Hidden on coarse pointers where keyboards are unlikely (spec 8.1). */
export function Kbd({ keys, className }: KbdProps) {
  return (
    <span className={cx("kbd-hint inline-flex items-center gap-0.5", className)}>
      {keyCaps(keys).map((cap, i) => (
        <kbd
          key={i}
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-chip border border-line-1 bg-surface-2 px-1 font-mono text-[11px] leading-none text-ink-3"
        >
          {cap}
        </kbd>
      ))}
    </span>
  );
}
