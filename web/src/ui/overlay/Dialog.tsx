import { useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cx } from "../cx";
import { IconButton } from "../IconButton";
import { useFocusTrap, useLayer, usePresence } from "./layers";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Action row, right-aligned. */
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  /** Element to focus on open (default: first focusable control). */
  initialFocus?: RefObject<HTMLElement>;
  /** Element to focus on close (default: whatever had focus when the dialog opened). */
  returnFocus?: RefObject<HTMLElement>;
  /** Block closing by outside press (forms with unsaved input). Escape and the close button still work. */
  dismissOnOutside?: boolean;
  className?: string;
}

const WIDTH = { sm: "max-w-[400px]", md: "max-w-[560px]", lg: "max-w-[800px]" };

/** Modal dialog: traps focus, makes the background inert, closes on Escape, backdrop press or the close button. */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  initialFocus,
  returnFocus,
  dismissOnOutside = true,
  className,
}: DialogProps) {
  const id = useId();
  const layerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { mounted, visible } = usePresence(open, 200);
  useLayer({ open, onDismiss: onClose, element: layerRef, trigger: returnFocus ?? null, modal: true, dismissOnOutside: false });
  useFocusTrap(panelRef, open, initialFocus);

  if (!mounted) return null;
  return createPortal(
    <div ref={layerRef} className="fixed inset-0 z-layer flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div
        aria-hidden="true"
        className={cx("absolute inset-0 bg-scrim transition-opacity duration-base ease-std", visible ? "opacity-100" : "opacity-0")}
        onClick={() => dismissOnOutside && onClose()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={description ? `${id}-d` : undefined}
        tabIndex={-1}
        className={cx(
          "pop-surface relative flex max-h-[min(88dvh,900px)] w-full flex-col rounded-t-sheet sm:rounded-sheet",
          "transition-[opacity,transform] duration-base ease-std",
          visible ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
          WIDTH[size],
          className
        )}
      >
        <div className="flex items-start gap-3 px-5 pb-2 pt-5 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-t`} className="text-title text-ink-1">
              {title}
            </h2>
            {description ? (
              <p id={`${id}-d`} className="mt-1 text-base text-ink-2">
                {description}
              </p>
            ) : null}
          </div>
          <IconButton aria-label="Close" icon={<X size={18} strokeWidth={1.75} />} onClick={onClose} className="-mr-2 -mt-1" />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 pb-5 sm:px-6">{children}</div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-1 px-5 py-4 pb-[calc(16px+var(--safe-bottom))] sm:px-6 sm:pb-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
