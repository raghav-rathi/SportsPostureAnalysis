import { useId, useState, type ReactNode } from "react";
import { cx } from "./cx";
import { Triangle } from "./Triangle";

export interface DisclosureProps {
  /** "Evidence", "How this is measured", "More ways". */
  label: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  /** Controlled state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  /** Class for the region that opens. */
  contentClassName?: string;
}

/** A text button with the triangle marker (right, rotating down) that opens detail in place (spec 3.5). */
export function Disclosure({ label, children, defaultOpen = false, open: openProp, onOpenChange, className, contentClassName }: DisclosureProps) {
  const id = useId();
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const toggle = () => {
    if (openProp === undefined) setOpenState(!open);
    onOpenChange?.(!open);
  };
  return (
    <div className={className}>
      <button
        id={`${id}-b`}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-r`}
        onClick={toggle}
        className="group inline-flex min-h-target items-center gap-2 text-base text-ink-2 transition-colors duration-fast ease-std hover:text-ink-1"
      >
        <Triangle size={8} direction={open ? "down" : "right"} />
        {label}
      </button>
      <div id={`${id}-r`} role="region" aria-labelledby={`${id}-b`} hidden={!open} className={cx("pb-1 pl-4 pt-2 text-base text-ink-2", contentClassName)}>
        {children}
      </div>
    </div>
  );
}
