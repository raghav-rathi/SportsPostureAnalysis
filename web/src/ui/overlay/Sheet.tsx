import { useId, useRef, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cx } from "../cx";
import { IconButton } from "../IconButton";
import { useFocusTrap, useLayer, usePresence } from "./layers";

export type SheetSide = "bottom" | "right" | "left";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Hide the visible title row (the title stays as the accessible name). */
  hideTitle?: boolean;
  side?: SheetSide;
  children: ReactNode;
  footer?: ReactNode;
  initialFocus?: RefObject<HTMLElement>;
  returnFocus?: RefObject<HTMLElement>;
  /** Width for side sheets. */
  width?: number;
  className?: string;
}

const HIDDEN: Record<SheetSide, string> = {
  bottom: "translate-y-full",
  right: "translate-x-full",
  left: "-translate-x-full",
};

/**
 * Modal sheet from the bottom (phones) or a side (inspector on tablets). Traps focus, inert background,
 * Escape and backdrop press close it; bottom sheets also close when dragged down by the handle.
 */
export function Sheet({ open, onClose, title, hideTitle, side = "bottom", children, footer, initialFocus, returnFocus, width = 400, className }: SheetProps) {
  const id = useId();
  const layerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const { mounted, visible } = usePresence(open, 320);
  useLayer({ open, onDismiss: onClose, element: layerRef, trigger: returnFocus ?? null, modal: true, dismissOnOutside: false });
  useFocusTrap(panelRef, open, initialFocus);

  const onHandleDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onHandleMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !panelRef.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y);
    panelRef.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const onHandleUp = () => {
    if (!drag.current || !panelRef.current) return;
    const { dy } = drag.current;
    drag.current = null;
    panelRef.current.style.transform = "";
    if (dy > 80) onClose();
  };

  if (!mounted) return null;
  const isBottom = side === "bottom";
  return createPortal(
    <div ref={layerRef} className={cx("fixed inset-0 z-layer flex", isBottom ? "items-end" : side === "right" ? "justify-end" : "justify-start")}>
      <div
        aria-hidden="true"
        className={cx("absolute inset-0 bg-scrim transition-opacity duration-slow ease-std", visible ? "opacity-100" : "opacity-0")}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        tabIndex={-1}
        style={isBottom ? undefined : { width: `min(${width}px, 100vw)` }}
        className={cx(
          "pop-surface relative flex flex-col transition-transform duration-slow ease-std",
          isBottom ? "max-h-[88dvh] w-full rounded-t-sheet pb-[var(--safe-bottom)]" : "h-full",
          side === "right" && "rounded-l-sheet",
          side === "left" && "rounded-r-sheet",
          visible ? "translate-x-0 translate-y-0" : HIDDEN[side],
          className
        )}
      >
        {isBottom ? (
          <div
            className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center"
            onPointerDown={onHandleDown}
            onPointerMove={onHandleMove}
            onPointerUp={onHandleUp}
            onPointerCancel={onHandleUp}
            aria-hidden="true"
          >
            <span className="h-1 w-10 rounded-full bg-line-3" />
          </div>
        ) : null}
        <div className={cx("flex items-center gap-3 px-5", isBottom ? "pb-2" : "py-4", hideTitle && "sr-only")}>
          <h2 id={`${id}-t`} className="min-w-0 flex-1 truncate text-lg text-ink-1">
            {title}
          </h2>
          <IconButton aria-label="Close" icon={<X size={18} strokeWidth={1.75} />} onClick={onClose} className="-mr-2" />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 pb-5">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-1 px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
}
