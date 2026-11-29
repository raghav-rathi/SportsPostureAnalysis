import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx } from "../cx";
import { focusableIn, useLayer, usePresence } from "./layers";
import { useAnchoredPosition, type Placement } from "./position";

export interface TriggerProps {
  ref: RefObject<HTMLButtonElement>;
  onClick: () => void;
  "aria-expanded": boolean;
  "aria-controls": string;
  "aria-haspopup": "dialog" | "menu" | "listbox";
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}

export interface PopoverProps {
  /** Render the trigger with the given props spread onto a button (Button, IconButton, or a plain button). */
  trigger: (props: TriggerProps) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Accessible name for the popover panel. */
  label: string;
  placement?: Placement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  /** Panel width in px; default fits content up to 360. */
  width?: number;
}

/** A non-modal floating panel anchored to a trigger (info popovers, filter menus with fields). */
export function Popover({ trigger, children, label, placement = "bottom-start", open: openProp, onOpenChange, className, width }: PopoverProps) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback(
    (v: boolean) => {
      if (openProp === undefined) setOpenState(v);
      onOpenChange?.(v);
    },
    [openProp, onOpenChange]
  );
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { mounted, visible } = usePresence(open, 200);
  const { style } = useAnchoredPosition(triggerRef, panelRef, mounted, { placement });
  const close = useCallback(() => setOpen(false), [setOpen]);

  useLayer({ open, onDismiss: close, element: panelRef, trigger: triggerRef });

  // Move focus into the panel on open (first control, else the panel), unless a child already took it (autoFocus).
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !mounted || !panel || panel.contains(document.activeElement)) return;
    (focusableIn(panel)[0] ?? panel).focus({ preventScroll: true });
  }, [open, mounted]);

  return (
    <>
      {trigger({
        ref: triggerRef,
        onClick: () => setOpen(!open),
        "aria-expanded": open,
        "aria-controls": id,
        "aria-haspopup": "dialog",
      })}
      {mounted
        ? createPortal(
            <div
              ref={panelRef}
              id={id}
              role="dialog"
              aria-label={label}
              tabIndex={-1}
              style={{ ...style, width }}
              className={cx(
                "pop-surface z-layer max-w-[min(360px,calc(100vw-16px))] overflow-auto rounded-card p-4 text-base text-ink-1",
                "transition-[opacity,transform] duration-base ease-std",
                visible ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
                className
              )}
            >
              {typeof children === "function" ? children(close) : children}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
