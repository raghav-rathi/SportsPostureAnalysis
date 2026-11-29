import type { ReactNode } from "react";
import { cx } from "../cx";

export interface SmallMultiplePanel {
  id: string;
  title: ReactNode;
  /** Right side of the panel header (a ChangeBadge, a value). */
  aside?: ReactNode;
  /** Line under the title (unit, eligibility note). */
  subtitle?: ReactNode;
  content: ReactNode;
  /** Makes the title a link (e.g. to the metric explorer). */
  href?: string;
}

export interface SmallMultiplesProps {
  panels: SmallMultiplePanel[];
  /** Minimum panel width in px; the grid fits as many columns as there is room for. */
  minPanelWidth?: number;
  className?: string;
}

/** A responsive grid of equally sized chart panels for comparing metrics side by side. */
export function SmallMultiples({ panels, minPanelWidth = 260, className }: SmallMultiplesProps) {
  return (
    <div className={cx("grid gap-3", className)} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${minPanelWidth}px, 100%), 1fr))` }}>
      {panels.map((p) => (
        <section key={p.id} className="card-surface flex min-w-0 flex-col p-4" aria-label={typeof p.title === "string" ? p.title : undefined}>
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-base font-medium text-ink-1">
                {p.href ? (
                  <a href={p.href} className="hover:underline">
                    {p.title}
                  </a>
                ) : (
                  p.title
                )}
              </h3>
              {p.subtitle ? <p className="truncate text-caption text-ink-3">{p.subtitle}</p> : null}
            </div>
            {p.aside ? <div className="shrink-0">{p.aside}</div> : null}
          </div>
          <div className="min-w-0 flex-1">{p.content}</div>
        </section>
      ))}
    </div>
  );
}
