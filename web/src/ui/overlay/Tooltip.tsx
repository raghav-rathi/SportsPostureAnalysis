import { cloneElement, isValidElement, useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { setRef } from "../refs";
import { createPortal } from "react-dom";
import { cx } from "../cx";
import { useLayer } from "./layers";
import { useAnchoredPosition, type Placement } from "./position";

export interface TooltipProps {
  content: ReactNode;
  /** One focusable element that forwards its ref (Button, IconButton, a, button). */
  children: ReactElement;
  placement?: Placement;
  /** Hover delay in ms. */
  delay?: number;
  className?: string;
}

type ChildProps = {
  ref?: Ref<HTMLElement>;
  onMouseEnter?: (e: unknown) => void;
  onMouseLeave?: (e: unknown) => void;
  onFocus?: (e: unknown) => void;
  onBlur?: (e: unknown) => void;
  "aria-describedby"?: string;
};

/**
 * Short supplementary text on hover and keyboard focus. Escape and any press close it. Never put
 * information here that exists nowhere else on a touch screen.
 */
export function Tooltip({ content, children, placement = "top", delay = 350, className }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const anchorRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const { style } = useAnchoredPosition(anchorRef, tipRef, open, { placement, offset: 8 });
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
  }, []);
  useLayer({ open, onDismiss: hide, element: tipRef, transient: true });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!isValidElement(children)) return children;
  const child = children as ReactElement<ChildProps> & { ref?: Ref<HTMLElement> };
  const childRef = child.ref;
  const show = (immediate: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), immediate ? 0 : delay);
  };

  const trigger = cloneElement(child, {
    ref: (el: HTMLElement | null) => {
      anchorRef.current = el;
      setRef(childRef, el);
    },
    onMouseEnter: (e: unknown) => {
      child.props.onMouseEnter?.(e);
      show(false);
    },
    onMouseLeave: (e: unknown) => {
      child.props.onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: unknown) => {
      child.props.onFocus?.(e);
      if (anchorRef.current?.matches(":focus-visible")) show(true);
    },
    onBlur: (e: unknown) => {
      child.props.onBlur?.(e);
      hide();
    },
    "aria-describedby": open ? cx(child.props["aria-describedby"], id) : child.props["aria-describedby"],
  });

  return (
    <>
      {trigger}
      {open
        ? createPortal(
            <div
              ref={tipRef}
              id={id}
              role="tooltip"
              style={style}
              className={cx(
                "pointer-events-none z-toast max-w-[280px] rounded-chip border border-line-2 bg-surface-4 px-2.5 py-1.5 text-caption text-ink-1 shadow-pop",
                className
              )}
            >
              {content}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
