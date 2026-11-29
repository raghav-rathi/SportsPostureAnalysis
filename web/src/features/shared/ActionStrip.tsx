/**
 * The action as a row of figures, one per lesson (design spec 5.3). It is the navigation of "Learn the action"
 * and the picture on the first-run Home.
 */
import { cx } from "../../ui";
import { ActionFigure, type FigurePose } from "./ActionFigure";

export interface StripPhase {
  id: string;
  order: number;
  title: string;
  figure: FigurePose;
}

export interface ActionStripProps {
  phases: StripPhase[];
  hrefFor: (phaseId: string) => string;
  /** The lesson that is open, if any. */
  activeId?: string;
  /** Joints to mark in green on the active figure. */
  highlight?: number[];
  className?: string;
}

export function ActionStrip({ phases, hrefFor, activeId, highlight, className }: ActionStripProps) {
  const ordered = [...phases].sort((a, b) => a.order - b.order);
  return (
    <nav aria-label="Lessons" className={cx("grid grid-cols-3 gap-px overflow-hidden rounded-card bg-line-1 shadow-card sm:grid-cols-6", className)}>
      {ordered.map((p) => {
        const active = p.id === activeId;
        return (
          <a
            key={p.id}
            href={hrefFor(p.id)}
            aria-current={active ? "page" : undefined}
            data-focus-inset
            className={cx(
              "group flex min-w-0 flex-col gap-2 bg-surface-2 p-3 transition-colors duration-fast ease-std hover:bg-surface-4",
              active && "bg-surface-4"
            )}
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-label text-ink-3">{String(p.order).padStart(2, "0")}</span>
              <span className={cx("text-sm leading-tight", active ? "text-ink-1" : "text-ink-2 group-hover:text-ink-1")}>{p.title}</span>
            </span>
            <ActionFigure figure={p.figure} highlight={active ? highlight : undefined} label={`${p.title}, reference figure`} />
          </a>
        );
      })}
    </nav>
  );
}
