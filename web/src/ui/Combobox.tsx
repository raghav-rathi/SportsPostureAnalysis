import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { cx } from "./cx";
import { controlClass, describedBy, FieldShell, type LabelStyle } from "./Field";
import { Spinner } from "./Spinner";
import { useLayer } from "./overlay/layers";
import { useAnchoredPosition } from "./overlay/position";
import { fuzzyFilter } from "../lib/fuzzy";

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  group?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface ComboboxProps {
  label: ReactNode;
  hideLabel?: boolean;
  /** Force the label style (mono eyebrow or sentence); by default it follows the label's length. */
  labelStyle?: LabelStyle;
  options: ComboboxOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  hint?: ReactNode;
  error?: ReactNode;
  /** Shown when nothing matches. */
  emptyText?: string;
  /** Server-side search: called as the user types (options are then shown unfiltered). */
  onQueryChange?: (query: string) => void;
  loading?: boolean;
  className?: string;
}

/** Searchable single-choice picker (ARIA combobox with a listbox popup). */
export function Combobox({
  label,
  hideLabel,
  labelStyle,
  options,
  value,
  onChange,
  placeholder = "Search",
  hint,
  error,
  emptyText = "Nothing matches",
  onQueryChange,
  loading,
  className,
}: ComboboxProps) {
  const id = useId();
  const listId = `${id}-list`;
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find((o) => o.value === value) ?? null;

  const shown = useMemo(
    () => (onQueryChange ? options : fuzzyFilter(options, query, (o) => [o.label, o.description ?? "", o.group ?? ""], 100)),
    [options, query, onQueryChange]
  );
  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);
  const { style } = useAnchoredPosition(anchorRef, listRef, open, { placement: "bottom-start", matchWidth: true });
  useLayer({ open, onDismiss: close, element: listRef, trigger: anchorRef, returnFocus: false });

  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (o: ComboboxOption) => {
    if (o.disabled) return;
    onChange(o.value);
    close();
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(shown.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setActive(shown.length - 1);
    } else if (e.key === "Enter" && open && shown[active]) {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === "Tab") {
      close();
    }
  };

  let lastGroup: string | undefined;
  return (
    <FieldShell id={id} label={label} hideLabel={hideLabel} labelStyle={labelStyle} hint={hint} error={error} className={className}>
      <div ref={anchorRef} className="relative flex items-center">
        <Search size={16} strokeWidth={1.75} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${id}-o${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          autoComplete="off"
          placeholder={selected ? selected.label : placeholder}
          value={open ? query : selected?.label ?? ""}
          onChange={(e) => {
            setQuery(e.target.value);
            onQueryChange?.(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className={controlClass(!!error, "h-10 min-h-target pl-9 pr-9")}
        />
        <span className="pointer-events-none absolute right-3 flex text-ink-3">
          {loading ? <Spinner size={14} /> : <ChevronDown size={16} strokeWidth={1.75} aria-hidden />}
        </span>
      </div>
      {open
        ? createPortal(
            <div
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={typeof label === "string" ? label : undefined}
              style={style}
              className="pop-surface z-layer max-h-[320px] overflow-auto rounded-control p-1"
            >
              {shown.length === 0 ? (
                <div className="px-3 py-3 text-sm text-ink-3">{loading ? "Searching" : emptyText}</div>
              ) : (
                shown.map((o, i) => {
                  const header = o.group && o.group !== lastGroup ? o.group : null;
                  lastGroup = o.group;
                  return (
                    <div key={o.value}>
                      {header ? (
                        <div role="presentation" className="px-3 pb-1 pt-2 text-label text-ink-4">
                          {header}
                        </div>
                      ) : null}
                      <div
                        id={`${id}-o${i}`}
                        role="option"
                        data-index={i}
                        aria-selected={o.value === value}
                        aria-disabled={o.disabled || undefined}
                        onMouseEnter={() => setActive(i)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => choose(o)}
                        className={cx(
                          "flex min-h-target cursor-pointer items-center gap-2.5 rounded-chip px-3 py-2",
                          i === active ? "bg-surface-4" : "",
                          o.disabled && "cursor-not-allowed opacity-40"
                        )}
                      >
                        {o.icon ? <span className="flex shrink-0 text-ink-3">{o.icon}</span> : null}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-base text-ink-1">{o.label}</span>
                          {o.description ? <span className="block truncate text-caption text-ink-3">{o.description}</span> : null}
                        </span>
                        {o.value === value ? <Check size={16} strokeWidth={1.5} className="shrink-0 text-ink-1" aria-hidden /> : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>,
            document.body
          )
        : null}
    </FieldShell>
  );
}
