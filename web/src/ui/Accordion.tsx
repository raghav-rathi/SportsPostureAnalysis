import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "./cx";

export interface AccordionItem {
  id: string;
  title: ReactNode;
  /** Right side of the header, e.g. a count or status. */
  meta?: ReactNode;
  content: ReactNode;
}

export interface AccordionProps {
  items: AccordionItem[];
  /** Ids open at first render. */
  defaultOpen?: string[];
  /** Only one item open at a time. */
  single?: boolean;
  className?: string;
}

/** Disclosure list: each header is a button with aria-expanded controlling its region. */
export function Accordion({ items, defaultOpen = [], single = false, className }: AccordionProps) {
  const base = useId();
  const [open, setOpen] = useState<string[]>(defaultOpen);
  const toggle = (id: string) =>
    setOpen((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : single ? [id] : [...cur, id]));

  return (
    <div className={cx("divide-y divide-line-1 rounded-card border border-line-1", className)}>
      {items.map((item) => {
        const expanded = open.includes(item.id);
        return (
          <div key={item.id}>
            <h3>
              <button
                type="button"
                id={`${base}-${item.id}-h`}
                aria-expanded={expanded}
                aria-controls={`${base}-${item.id}-r`}
                onClick={() => toggle(item.id)}
                data-focus-inset
                className="flex min-h-target w-full items-center gap-3 px-4 py-3 text-left text-base font-medium text-ink-1 hover:bg-surface-3"
              >
                <span className="min-w-0 flex-1">{item.title}</span>
                {item.meta ? <span className="text-sm text-ink-3">{item.meta}</span> : null}
                <ChevronDown
                  size={16}
                  strokeWidth={1.75}
                  aria-hidden
                  className={cx("shrink-0 text-ink-3 transition-transform duration-base ease-std", expanded && "rotate-180")}
                />
              </button>
            </h3>
            <div
              id={`${base}-${item.id}-r`}
              role="region"
              aria-labelledby={`${base}-${item.id}-h`}
              hidden={!expanded}
              className="px-4 pb-4 text-base text-ink-2"
            >
              {item.content}
            </div>
          </div>
        );
      })}
    </div>
  );
}
