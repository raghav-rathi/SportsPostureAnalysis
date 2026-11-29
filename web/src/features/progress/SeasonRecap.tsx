import { CalendarDays, Dumbbell, Film, MoonStar } from "lucide-react";
import type { ReactNode } from "react";
import { href } from "../../app/router";
import { formatCount, isoLocalDate } from "../../lib/format";
import { usePlan, useWorkload } from "../../lib/queries";
import type { BowlerSummary, ProgressResponse } from "../../lib/types";
import { Card, CardHeader } from "../../ui";

/** Season recap (spec 7.6): process stats only, never scores. */
export function SeasonRecap({
  bowler,
  deliveries,
  cutoff,
  rangeLabel,
}: {
  bowler: BowlerSummary;
  deliveries: ProgressResponse["deliveries"];
  cutoff: number | null;
  rangeLabel: string;
}) {
  const wl = useWorkload(bowler.id);
  const plan = usePlan(bowler.id);
  const inRange = (iso: string) => cutoff === null || Date.parse(iso.length === 10 ? `${iso}T12:00:00` : iso) >= cutoff;

  const balls = deliveries.filter((d) => inRange(d.created_at));
  const sessions = new Set(balls.map((d) => d.session_id)).size;

  const logs = (wl.data?.logs ?? []).filter((l) => inRange(l.log_date));
  const bowledDays = new Set(logs.filter((l) => l.deliveries_count > 0).map((l) => l.log_date));
  const firstLog = (wl.data?.logs ?? []).reduce<string | null>((m, l) => (m === null || l.log_date < m ? l.log_date : m), null);
  let restDays: number | null = null;
  if (firstLog) {
    const start = cutoff !== null && isoLocalDate(cutoff) > firstLog ? isoLocalDate(cutoff) : firstLog;
    const [y, m, d] = start.split("-").map(Number);
    const today = isoLocalDate();
    restDays = 0;
    for (let t = new Date(y, m - 1, d); isoLocalDate(t) <= today; t.setDate(t.getDate() + 1)) {
      if (!bowledDays.has(isoLocalDate(t))) restDays += 1;
    }
  }
  const drillLogs = (plan.data?.logs ?? []).filter((l) => inRange(l.date));
  const reps = drillLogs.reduce((s, l) => s + l.reps, 0);

  return (
    <Card as="section" aria-labelledby="recap-title">
      <CardHeader level={2} title={<span id="recap-title">Season recap</span>} subtitle={`${rangeLabel}. What was done, not how well.`} />
      <dl className="grid grid-cols-2 gap-3">
        <Stat icon={<CalendarDays size={18} />} label="Sessions filmed" value={formatCount(sessions)} />
        <Stat icon={<Film size={18} />} label="Balls analysed" value={formatCount(balls.length)} />
        <Stat
          icon={<MoonStar size={18} />}
          label="Rest days kept"
          value={restDays !== null ? formatCount(restDays) : "Not logged"}
          note={restDays === null ? <a href={href.workload({ log: true })} className="underline underline-offset-2 hover:text-ink-1">Log days in Bowling load</a> : "Days with no bowling logged"}
        />
        <Stat
          icon={<Dumbbell size={18} />}
          label="Drills logged"
          value={formatCount(drillLogs.length)}
          note={drillLogs.length ? `${formatCount(reps)} reps in total` : <a href={href.improve()} className="underline underline-offset-2 hover:text-ink-1">Open the plan</a>}
        />
      </dl>
    </Card>
  );
}

function Stat({ icon, label, value, note }: { icon: ReactNode; label: string; value: string; note?: ReactNode }) {
  return (
    <div className="rounded-control bg-surface-1 p-4">
      <dt className="flex items-center gap-2 text-caption text-ink-3">
        <span className="text-ink-3" aria-hidden>
          {icon}
        </span>
        {label}
      </dt>
      <dd className="mt-2 text-headline tabular text-ink-1">{value}</dd>
      {note ? <dd className="mt-1 text-caption text-ink-3">{note}</dd> : null}
    </div>
  );
}
