import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { isoLocalDate } from "../../lib/format";
import type { WorkloadLog } from "../../lib/types";
import { Card, CardHeader, IconButton, cx } from "../../ui";

/** A light paper ramp so the month reads as a calendar; only the heaviest days are ink. */
const STEPS = ["bg-surface-4", "bg-line-2", "bg-ink-4", "bg-ink-1"] as const;

/** A month calendar heatmap of balls per day (spec 7.8). Rest days read as rest, never as gaps to fill. */
export function MonthHeatmap({ logs, dayLimit }: { logs: WorkloadLog[]; dayLimit: number | null }) {
  const now = new Date();
  const [cursor, setCursor] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const byDate = useMemo(() => {
    const m = new Map<string, { balls: number; pain: boolean }>();
    for (const l of logs) {
      const cur = m.get(l.log_date) ?? { balls: 0, pain: false };
      m.set(l.log_date, { balls: cur.balls + l.deliveries_count, pain: cur.pain || !!l.pain_when_bowling });
    }
    return m;
  }, [logs]);
  const firstLog = useMemo(() => logs.reduce<string | null>((min, l) => (min === null || l.log_date < min ? l.log_date : min), null), [logs]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const today = isoLocalDate();
  const peak = Math.max(1, dayLimit ?? 0, ...[...byDate.values()].map((v) => v.balls));
  const cells = Array.from({ length: daysInMonth }, (_, i) => isoLocalDate(new Date(year, month, i + 1)));
  const monthBalls = cells.reduce((s, d) => s + (byDate.get(d)?.balls ?? 0), 0);
  const bowled = cells.filter((d) => (byDate.get(d)?.balls ?? 0) > 0).length;
  const rested = cells.filter((d) => d <= today && (!firstLog || d >= firstLog) && !(byDate.get(d)?.balls ?? 0)).length;
  const canNext = new Date(year, month + 1, 1) <= now;
  const label = cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  return (
    <Card as="section" aria-labelledby="month-title">
      <CardHeader
        level={2}
        title={<span id="month-title">{label}</span>}
        subtitle={`${monthBalls} balls on ${bowled} day${bowled === 1 ? "" : "s"}, ${rested} rest day${rested === 1 ? "" : "s"} kept`}
        actions={
          <div className="flex gap-1">
            <IconButton aria-label="Previous month" icon={<ChevronLeft size={16} />} onClick={() => setCursor(new Date(year, month - 1, 1))} />
            <IconButton aria-label="Next month" icon={<ChevronRight size={16} />} disabled={!canNext} onClick={() => setCursor(new Date(year, month + 1, 1))} />
          </div>
        }
      />
      <div aria-hidden className="grid grid-cols-7 gap-1.5">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="pb-1 text-center text-caption text-ink-3">
            {d}
          </div>
        ))}
      </div>
      <ol aria-label={`Balls per day in ${label}`} className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: lead }, (_, i) => (
          <li key={`lead-${i}`} aria-hidden />
        ))}
        {cells.map((d, i) => {
          const v = byDate.get(d);
          const balls = v?.balls ?? 0;
          const future = d > today;
          const step = balls > 0 ? STEPS[Math.min(STEPS.length - 1, Math.floor((balls / peak) * STEPS.length))] : null;
          return (
            <li
              key={d}
              className={cx(
                "relative flex h-11 flex-col justify-between rounded-chip p-1.5 text-caption sm:h-14",
                future ? "border border-dashed border-line-1 text-ink-4" : step ?? "bg-surface-2 text-ink-3 ring-1 ring-inset ring-line-1",
                balls > 0 && (step === STEPS[3] ? "text-accent-ink" : "text-ink-1"),
                d === today && "ring-2 ring-inset ring-accent-line",
                v?.pain && "outline outline-2 outline-offset-[-2px] outline-warning"
              )}
            >
              <span className="sr-only">{`${i + 1} ${label}: ${future ? "still to come" : balls ? `${balls} balls${v?.pain ? ", pain reported" : ""}` : "rest day"}`}</span>
              <span aria-hidden className="tabular leading-none">
                {i + 1}
              </span>
              {balls > 0 ? (
                <span aria-hidden className="self-end font-medium tabular leading-none">
                  {balls}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-caption text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          Fewer
          {STEPS.map((s) => (
            <span key={s} className={cx("h-3 w-3 rounded-[3px]", s)} />
          ))}
          More balls
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[3px] bg-surface-2 ring-1 ring-inset ring-line-1" /> Rest day
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-[3px] outline outline-2 outline-offset-[-2px] outline-warning" /> Pain reported
        </span>
      </div>
    </Card>
  );
}
