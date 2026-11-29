import { X } from "lucide-react";
import { href } from "../../app/router";
import { isoLocalDate } from "../../lib/format";
import type { Drill, PlanResponse, WorkloadResponse } from "../../lib/types";
import { Card, IconButton, Segmented, Tag, cx } from "../../ui";
import { roleStore, type PlanRole } from "./focus";
import { usePlannedDays, weekOf } from "./plannedDays";

/**
 * This week (spec 5.3): planned bowling days beside the day rules the backend sends for this age group, and the
 * drills assigned this week. The planned week is not judged here: status words come only from the backend, which
 * checks the logged days on the Bowling load page.
 */
export function WeekPlan({
  bowlerId,
  plan,
  drills,
  workload,
  onRemoveDrill,
  removing,
}: {
  bowlerId: string;
  plan: PlanResponse;
  drills: Drill[];
  workload: WorkloadResponse | undefined;
  onRemoveDrill: (id: string) => void;
  removing: boolean;
}) {
  const role = roleStore.use();
  const [planned, toggle] = usePlannedDays(bowlerId);
  const week = weekOf();
  const today = isoLocalDate();
  const bowled = new Map((workload?.daily_series_28d ?? []).map((d) => [d.date, d.balls]));
  const plannedThisWeek = week.filter((d) => planned.has(d)).length;
  let pairs = 0;
  let run = 0;
  for (const d of week) {
    run = planned.has(d) ? run + 1 : 0;
    if (run >= 2) pairs += 1;
  }
  const dayRules = (workload?.rules ?? []).filter((r) => r.id === "ecb_days" || r.id === "ca_training_days");
  const byId = new Map(drills.map((d) => [d.id, d]));
  const weekLogs = plan.logs.filter((l) => l.date >= week[0] && l.date <= week[6]);

  return (
    <Card as="section" aria-labelledby="week-plan-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="week-plan-title" className="text-title text-ink-1">
            This week
          </h2>
          <p className="mt-1 text-sm text-ink-3">Tap a day to plan bowling on it. Other days are rest days.</p>
        </div>
        <Segmented<PlanRole>
          label="Planning as"
          size="sm"
          value={role}
          onChange={(v) => roleStore.set(v)}
          options={[
            { value: "bowler", label: "Bowler" },
            { value: "coach", label: "Coach" },
          ]}
        />
      </div>
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="Planned bowling days this week">
        {week.map((d) => {
          const on = planned.has(d);
          const balls = bowled.get(d) ?? 0;
          const dt = new Date(`${d}T12:00:00`);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={`${dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}: ${on ? "bowling planned" : "rest"}${balls ? `, ${balls} balls logged` : ""}`}
              onClick={() => toggle(d)}
              className={cx(
                "flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-control px-0.5 py-1.5 transition-colors duration-fast ease-std",
                on ? "bg-accent text-accent-ink" : "text-ink-3 shadow-ghost hover:bg-surface-4 hover:text-ink-1",
                d === today && !on && "shadow-[0_0_0_1px_var(--ink-1)]"
              )}
            >
              <span className="text-label">{dt.toLocaleDateString("en-GB", { weekday: "narrow" })}</span>
              <span className="tabular text-base">{dt.getDate()}</span>
              <span className="truncate text-caption">{balls ? `${balls} balls` : on ? "Bowl" : "Rest"}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm tabular text-ink-1">
          {plannedThisWeek
            ? `Planned: ${plannedThisWeek} bowling day${plannedThisWeek === 1 ? "" : "s"}, ${pairs} back-to-back pair${pairs === 1 ? "" : "s"}.`
            : "Planned: no bowling days yet."}
        </p>
        {dayRules.map((r) => (
          <p key={r.id} className="text-sm text-ink-2">
            <span className="text-ink-1">{r.source.body}:</span> {r.limit_text}
          </p>
        ))}
        {workload && !dayRules.length ? <p className="text-sm text-ink-3">There is no published day limit for this age group.</p> : null}
        <a href={href.workload()} className="inline-flex min-h-target items-center self-start text-sm text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink-1">
          Bowling load and the full guidance
        </a>
      </div>
      {plan.drills.length ? (
        <div>
          <h3 className="text-label text-ink-3">Drills this week</h3>
          <ul className="mt-1 divide-y divide-line-1">
            {plan.drills.map((a) => {
              const drill = byId.get(a.drill_id);
              const sets = weekLogs.filter((l) => l.drill_id === a.drill_id);
              return (
                <li key={a.drill_id} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <a href={href.drill(a.drill_id)} className="block truncate text-base text-ink-1 hover:underline">
                      {drill?.title ?? a.drill_id}
                    </a>
                    <div className="text-sm text-ink-3">{sets.length ? `${sets.length} set${sets.length > 1 ? "s" : ""} this week` : "Not done yet this week"}</div>
                  </div>
                  {a.assigned_by === "coach" ? <Tag>From coach</Tag> : null}
                  <IconButton aria-label={`Remove ${drill?.title ?? "drill"} from this week`} icon={<X size={16} />} disabled={removing} onClick={() => onRemoveDrill(a.drill_id)} />
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
