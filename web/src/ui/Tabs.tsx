import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";

export interface TabItem<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Small count or badge after the label. */
  count?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps<T extends string> {
  /** Accessible name of the tab list. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  items: Array<TabItem<T>>;
  /** Panel content for the current tab. Omit to render panels yourself with `tabPanelProps`. */
  children?: ReactNode;
  /** Stable id prefix when panels are rendered elsewhere. */
  idBase?: string;
  /** Stretch tabs to fill the row (phone segmented tabs). */
  fill?: boolean;
  className?: string;
  panelClassName?: string;
}

/**
 * Tabs with roving tabindex and automatic activation (arrow keys, Home, End). Bind to the URL with
 * `useQueryParam("tab", ...)` from app/router so tabs survive reloads and links.
 */
export function Tabs<T extends string>({ label, value, onChange, items, children, idBase, fill, className, panelClassName }: TabsProps<T>) {
  const auto = useId();
  const base = idBase ?? auto;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = items.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const pos = enabled.indexOf(index);
    let next: number | undefined;
    if (e.key === "ArrowRight") next = enabled[(pos + 1) % enabled.length];
    else if (e.key === "ArrowLeft") next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    onChange(items[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div className={className}>
      <div role="tablist" aria-label={label} className={cx("flex overflow-x-auto border-b border-line-1 scrollbar-none", fill ? "w-full" : "gap-5")}>
        {items.map((t, i) => {
          const selected = t.value === value;
          return (
            <button
              key={t.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              id={`${base}-tab-${t.value}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${base}-panel-${t.value}`}
              tabIndex={selected ? 0 : -1}
              disabled={t.disabled}
              data-focus-inset
              onClick={() => onChange(t.value)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cx(
                "relative -mb-px inline-flex min-h-target items-center justify-center gap-1.5 whitespace-nowrap px-0.5 pb-3 pt-2 text-base coarse:min-w-target",
                "border-b-2 transition-colors duration-base ease-std disabled:opacity-40",
                fill && "flex-1",
                selected ? "border-ink-1 text-ink-1" : "border-transparent text-ink-3 hover:text-ink-1"
              )}
            >
              {t.icon}
              {t.label}
              {t.count !== undefined ? <span className="rounded-full bg-surface-4 px-1.5 text-label text-ink-2">{t.count}</span> : null}
            </button>
          );
        })}
      </div>
      {children !== undefined ? (
        <div {...tabPanelProps(base, value)} className={panelClassName}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Props for a panel rendered outside <Tabs> (use the same idBase). */
export function tabPanelProps(idBase: string, value: string) {
  return {
    id: `${idBase}-panel-${value}`,
    role: "tabpanel" as const,
    "aria-labelledby": `${idBase}-tab-${value}`,
    tabIndex: 0,
  };
}
