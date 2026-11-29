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
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-line-2 bg-surface-3 px-1 font-mono text-[12px] leading-none text-ink-2"
        >
          {cap}
        </kbd>
      ))}
    </span>
  );
}
