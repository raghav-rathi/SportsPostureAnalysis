import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { cx } from "../cx";
import { useLayer, usePresence } from "./layers";
import { useAnchoredPosition, type Placement } from "./position";
import type { TriggerProps } from "./Popover";

export type MenuItem =
  | {
      type?: "item";
      id: string;
      label: string;
      icon?: ReactNode;
      /** Right-aligned hint such as a shortcut or a count. */
      hint?: ReactNode;
      onSelect?: () => void;
      /** Renders the item as a link. */
      href?: string;
      /** With href: download attribute (file name or true). */
      download?: string | boolean;
      danger?: boolean;
      disabled?: boolean;
      /** Shows a check mark (single-choice menus). */
      checked?: boolean;
    }
  | { type: "separator"; id: string }
  | { type: "label"; id: string; label: string };

export interface MenuProps {
  trigger: (props: TriggerProps) => ReactNode;
  items: MenuItem[];
  /** Accessible name of the menu. */
  label: string;
  placement?: Placement;
  className?: string;
  /** Extra content above the items (e.g. a search field in the bowler switcher). */
  header?: ReactNode;
  footer?: ReactNode;
}

/**
 * Action menu: opens from its trigger, arrow keys and Home/End move, typing a letter jumps, Enter or Space
 * selects, Escape and outside presses close and focus returns to the trigger (U8).
 */
export function Menu({ trigger, items, label, placement = "bottom-end", className, header, footer }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [focusFirst, setFocusFirst] = useState<"first" | "last">("first");
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { mounted, visible } = usePresence(open, 150);
  const { style } = useAnchoredPosition(triggerRef, panelRef, mounted, { placement });
  const close = useCallback(() => setOpen(false), []);
  useLayer({ open, onDismiss: close, element: panelRef, trigger: triggerRef });

  const itemEls = () => Array.from(panelRef.current?.querySelectorAll<HTMLElement>("[role^='menuitem']:not([aria-disabled='true'])") ?? []);

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      if (header && panelRef.current?.querySelector("input")) return;
      const els = itemEls();
      (focusFirst === "first" ? els[0] : els[els.length - 1])?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, focusFirst, header]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const els = itemEls();
    const i = els.indexOf(document.activeElement as HTMLElement);
    const move = (n: number) => {
      e.preventDefault();
      els[(n + els.length) % els.length]?.focus();
    };
    if (e.key === "ArrowDown") move(i + 1);
    else if (e.key === "ArrowUp") move(i < 0 ? els.length - 1 : i - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(els.length - 1);
    else if (e.key === "Tab") close();
    else if (e.key.length === 1 && /\S/.test(e.key) && !(e.target instanceof HTMLInputElement)) {
      const ch = e.key.toLowerCase();
      const start = i + 1;
      const order = [...els.slice(start), ...els.slice(0, start)];
      order.find((el) => (el.textContent ?? "").trim().toLowerCase().startsWith(ch))?.focus();
    }
  };

  const select = (item: Extract<MenuItem, { id: string; label: string }> & { onSelect?: () => void }) => {
    close();
    item.onSelect?.();
  };

  return (
    <>
      {trigger({
        ref: triggerRef,
        onClick: () => {
          setFocusFirst("first");
          setOpen((o) => !o);
        },
        "aria-expanded": open,
        "aria-controls": id,
        "aria-haspopup": "menu",
        onKeyDown: (e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          setFocusFirst(e.key === "ArrowDown" ? "first" : "last");
          setOpen(true);
        },
      })}
      {mounted
        ? createPortal(
            <div
              ref={panelRef}
              style={style}
              onKeyDown={onKeyDown}
              className={cx(
                "pop-surface z-layer flex min-w-[200px] max-w-[min(320px,calc(100vw-16px))] flex-col overflow-hidden rounded-control text-base",
                "transition-[opacity,transform] duration-base ease-std",
                visible ? "scale-100 opacity-100" : "scale-[0.98] opacity-0",
                className
              )}
            >
              {header}
              <div id={id} role="menu" aria-label={label} className="overflow-auto p-1">
                {items.map((item) => {
                  if (item.type === "separator") return <div key={item.id} role="separator" className="my-1 h-px bg-line-1" />;
                  if (item.type === "label")
                    return (
                      <div key={item.id} role="presentation" className="px-3 pb-1 pt-2 text-label text-ink-4">
                        {item.label}
                      </div>
                    );
                  const cls = cx(
                    "flex min-h-target w-full items-center gap-2.5 rounded-chip px-3 py-2 text-left outline-none",
                    "focus-visible:bg-surface-4 hover:bg-surface-4",
                    item.danger ? "text-negative" : "text-ink-1",
                    item.disabled && "pointer-events-none opacity-40"
                  );
                  const content = (
                    <>
                      <span className="flex w-4 shrink-0 justify-center text-ink-3">{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.hint ? <span className="shrink-0 font-mono text-[12px] text-ink-3">{item.hint}</span> : null}
                      {item.checked ? <Check size={16} strokeWidth={1.5} className="shrink-0 text-ink-1" aria-hidden /> : null}
                    </>
                  );
                  const role = item.checked !== undefined ? "menuitemradio" : "menuitem";
                  return item.href ? (
                    <a
                      key={item.id}
                      role={role}
                      aria-checked={item.checked}
                      aria-disabled={item.disabled || undefined}
                      tabIndex={-1}
                      href={item.href}
                      download={item.download === true ? "" : item.download || undefined}
                      className={cls}
                      onClick={() => select(item)}
                    >
                      {content}
                    </a>
                  ) : (
                    <button
                      key={item.id}
                      type="button"
                      role={role}
                      aria-checked={item.checked}
                      aria-disabled={item.disabled || undefined}
                      tabIndex={-1}
                      className={cls}
                      onClick={() => select(item)}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
              {footer}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
