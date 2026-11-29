import { CalendarCheck2, X } from "lucide-react";
import { href } from "../../app/router";
import { isoLocalDate } from "../../lib/format";
import { persistedStore } from "../../lib/storage";
import type { Drill, PlanResponse, WorkloadResponse } from "../../lib/types";
import { Card, CardHeader, IconButton, Segmented, Tag, cx } from "../../ui";
import { usePlannedDays, weekOf } from "./plannedDays";

export type PlanRole = "bowler" | "coach";
/** Who is assigning drills on this device: the bowler or their coach (squad mode). */
export const roleStore = persistedStore<PlanRole>("spa.v6.train.role", "bowler", (raw) => (raw === "coach" ? "coach" : "bowler"));

/**
 * This week's plan (spec 7.7): planned bowling days shown as plain counts beside the governing-body day rules
 * the backend sends for this age band (ECB, and Cricket Australia for under-13 to under-19), the assigned
 * drills (with who assigned them) and the sets logged this week. The planned week is not judged here: status
 * words come only from the backend, which checks the logged days on the Workload page.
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
  const plannedThisWeek = week.filter((d) => planned.has(d));
  let pairs = 0;
  let run = 0;
  let longestRun = 0;
  for (let i = 0; i < week.length; i++) {
    run = planned.has(week[i]) ? run + 1 : 0;
    longestRun = Math.max(longestRun, run);
    if (run >= 2) pairs += 1;
  }
  const dayRules = (workload?.rules ?? []).filter((r) => r.id === "ecb_days" || r.id === "ca_training_days");
  const plannedText = plannedThisWeek.length
    ? `Planned: ${plannedThisWeek.length} bowling day${plannedThisWeek.length === 1 ? "" : "s"}, ${pairs} back-to-back pair${pairs === 1 ? "" : "s"}, longest run ${longestRun} day${longestRun === 1 ? "" : "s"}`
    : "Planned: no bowling days";
  const byId = new Map(drills.map((d) => [d.id, d]));
  const weekLogs = plan.logs.filter((l) => l.date >= week[0] && l.date <= week[6]);

  return (
    <Card as="section" aria-labelledby="week-plan-title">
      <CardHeader
        level={2}
        title={<span id="week-plan-title">This week&apos;s plan</span>}
        subtitle="Tap a day to plan bowling on it. Unplanned days are rest days."
        actions={
          <Segmented<PlanRole>
            label="Assigning as"
            size="sm"
            value={role}
            onChange={(v) => roleStore.set(v)}
            options={[
              { value: "bowler", label: "Bowler" },
              { value: "coach", label: "Coach" },
            ]}
          />
        }
      />
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2" role="group" aria-label="Planned bowling days this week">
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
                "flex min-h-[72px] flex-col items-center justify-between rounded-control border px-1 py-2 text-caption transition-colors duration-fast ease-std",
                on ? "border-accent-line/60 bg-accent-soft text-ink-1" : "border-line-1 bg-surface-1 text-ink-3 hover:border-line-2",
                d === today && "ring-1 ring-inset ring-ink-3"
              )}
            >
              <span className="font-medium">{dt.toLocaleDateString("en-GB", { weekday: "short" })}</span>
              <span className="text-lg tabular text-ink-1">{dt.getDate()}</span>
              <span className={cx("tabular", balls ? "text-ink-2" : "")}>{balls ? `${balls} balls` : on ? "Bowl" : "Rest"}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-col gap-2">
        <p className="text-sm tabular text-ink-1">{plannedText}</p>
        {dayRules.length ? (
          <ul className="flex flex-col gap-1">
            {dayRules.map((r) => (
              <li key={r.id} className="text-sm text-ink-2">
                <span className="font-medium text-ink-1">{r.source.body}:</span> {r.limit_text}
              </li>
            ))}
          </ul>
        ) : workload ? (
          <p className="text-sm text-ink-3">No published day limits for this age group, so there is no day rule to set the plan beside.</p>
        ) : null}
        <a href={href.workload()} className="self-start text-sm text-ink-2 underline underline-offset-2 hover:text-ink-1">
          See the guidance and how the logged days compare
        </a>
      </div>

      <div className="mt-6">
        <h3 className="text-lg text-ink-1">Drills this week</h3>
        {plan.drills.length ? (
          <ul className="mt-2 divide-y divide-line-1 border-y border-line-1">
            {plan.drills.map((a) => {
              const drill = byId.get(a.drill_id);
              const sets = weekLogs.filter((l) => l.drill_id === a.drill_id);
              return (
                <li key={a.drill_id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <a href={href.train({ drill: a.drill_id })} className="text-base text-ink-1 hover:underline">
                      {drill?.title ?? a.drill_id}
                    </a>
                    <div className="text-sm text-ink-3">
                      {sets.length ? `${sets.length} set${sets.length > 1 ? "s" : ""} logged, ${sets.reduce((s, l) => s + l.good_reps, 0)} good reps` : "No sets logged this week"}
                    </div>
                  </div>
                  <Tag tone={a.assigned_by === "coach" ? "info" : "neutral"}>{a.assigned_by === "coach" ? "From coach" : "Self-set"}</Tag>
                  <IconButton aria-label={`Remove ${drill?.title ?? "drill"} from this week`} icon={<X size={16} />} disabled={removing} onClick={() => onRemoveDrill(a.drill_id)} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 flex items-center gap-2 text-base text-ink-3">
            <CalendarCheck2 size={16} aria-hidden /> No drills yet. Add one from the drill card or the library.
          </p>
        )}
      </div>
    </Card>
  );
}
