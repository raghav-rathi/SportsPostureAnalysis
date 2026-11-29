import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import { cx } from "./cx";
import { Triangle } from "./Triangle";

export type TerminalLineState = "running" | "done" | "pending" | "failed";

export interface TerminalLine {
  id: string;
  text: ReactNode;
  state: TerminalLineState;
  /** Right-aligned stamp: a time, a count, a percentage. */
  meta?: ReactNode;
}

export interface TerminalProps {
  lines: TerminalLine[];
  /** Mono title row, e.g. "ANALYSIS". */
  title?: ReactNode;
  /** Accessible name of the log. */
  label: string;
  className?: string;
}

const STATE_WORD: Record<TerminalLineState, string> = { running: "running", done: "done", pending: "waiting", failed: "failed" };

/**
 * A white panel of mono lines (spec 3.5): a running line starts with the black triangle, a finished line
 * with a green check, a failed line with a cross. Used for analysis progress and capture checks.
 */
export function Terminal({ lines, title, label, className }: TerminalProps) {
  return (
    <div className={cx("card-surface overflow-hidden font-mono text-[13px] leading-5", className)}>
      {title ? <div className="border-b border-line-1 px-4 py-2.5 text-label text-ink-3">{title}</div> : null}
      <ol role="log" aria-label={label} aria-live="polite" aria-relevant="additions" className="flex flex-col gap-1.5 px-4 py-3">
        {lines.map((l) => (
          <li key={l.id} className="flex items-start gap-3">
            <span className="flex h-5 w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
              {l.state === "running" ? (
                <Triangle size={9} direction="right" className="animate-[spa-blink_1.2s_ease-in-out_infinite]" />
              ) : l.state === "done" ? (
                <Check size={14} strokeWidth={2} className="text-positive" />
              ) : l.state === "failed" ? (
                <X size={14} strokeWidth={2} className="text-ink-1" />
              ) : (
                <span className="h-1 w-1 rounded-full bg-ink-4" />
              )}
            </span>
            <span className="sr-only">{STATE_WORD[l.state]}: </span>
            <span
              className={cx(
                "min-w-0 flex-1 break-words",
                l.state === "pending" ? "text-ink-4" : l.state === "done" ? "text-ink-2" : "text-ink-1",
                l.state === "failed" && "font-medium"
              )}
            >
              {l.text}
            </span>
            {/* The meta ticks (a timer, a percentage): hidden from the live region so it is not re-read every second. */}
            {l.meta !== undefined ? (
              <span aria-hidden="true" className="shrink-0 tabular text-ink-3">
                {l.meta}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
