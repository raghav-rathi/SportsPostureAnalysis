import { CalendarCheck2, MoonStar } from "lucide-react";
import { formatCount, formatDate, isoLocalDate } from "../../lib/format";
import type { WorkloadResponse } from "../../lib/types";
import { Card, Section, Tag, cx } from "../../ui";
import { last7Days, usePlannedDays } from "../train/plannedDays";
import { ruleStatusWord, weekStatusWord } from "./workloadText";

/** This week (spec 7.8): balls per day, spells, bowling days and rest days, with "within" or "over" in plain words. */
export function ThisWeek({ data, bowlerId }: { data: WorkloadResponse; bowlerId: string }) {
  const c = data.counts;
  const status = weekStatusWord(data.week_status);
  const byDate = new Map(data.daily_series_28d.map((d) => [d.date, d]));
  const days = last7Days(new Date(`${data.as_of}T12:00:00`));
  const maxBalls = Math.max(1, ...days.map((d) => byDate.get(d)?.balls ?? 0), data.guidance.max_balls_per_day ?? 0);
  const rest28 = data.daily_series_28d.filter((d) => d.balls === 0 && d.date <= data.as_of).length;
  const [planned] = usePlannedDays(bowlerId);
  const plannedInWindow = days.filter((d) => planned.has(d));
  const keptPlan = plannedInWindow.filter((d) => (byDate.get(d)?.balls ?? 0) > 0).length;
  const restKept = days.filter((d) => !planned.has(d) && (byDate.get(d)?.balls ?? 0) === 0).length;

  return (
    <Section id="week" title="This week" description={`The 7 days to ${formatDate(data.as_of)}`}>
      <Card className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <div className="text-label text-ink-3">Balls bowled</div>
            <div className="mt-1 flex items-baseline gap-3">
              <span className="text-display-xl tabular text-ink-1">{formatCount(c.balls_7d)}</span>
              <span className="text-lg tabular text-ink-2">{c.overs_7d} overs</span>
            </div>
            <p className="mt-2 max-w-[60ch] text-base text-ink-2">{data.week_note}</p>
          </div>
          <Tag tone={status.tone}>{status.word}</Tag>
        </div>

        {data.weekly_band ? <WeeklyBand band={data.weekly_band} /> : null}

        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="text-lg text-ink-1">Balls each day</h3>
            {data.guidance.max_balls_per_day ? (
              <span className="text-caption text-ink-3">Dashed line: the day limit, {data.guidance.max_balls_per_day} balls</span>
            ) : null}
          </div>
          <ol className="grid grid-cols-7 gap-2" aria-label="Balls each day this week">
            {days.map((d) => {
              const balls = byDate.get(d)?.balls ?? 0;
              const isToday = d === data.as_of;
              const dt = new Date(`${d}T12:00:00`);
              const limit = data.guidance.max_balls_per_day;
              return (
                <li key={d} className="flex flex-col items-center gap-1.5">
                  <div className="relative flex h-[132px] w-full flex-col items-center justify-end gap-1">
                    {limit ? (
                      <div aria-hidden className="pointer-events-none absolute inset-x-[-4px] border-t border-dashed border-ink-3/70" style={{ bottom: `${(limit / maxBalls) * 112}px` }} />
                    ) : null}
                    {balls > 0 ? (
                      <>
                        <span className="text-caption font-semibold tabular text-ink-1">{balls}</span>
                        <div
                          className="w-full max-w-10 rounded-t-chip bg-data-legs/80 transition-[height] duration-slow ease-std"
                          style={{ height: `${Math.max(6, (balls / maxBalls) * 112)}px` }}
                        />
                      </>
                    ) : (
                      <div className="flex h-7 w-full max-w-10 items-center justify-center rounded-chip border border-dashed border-positive/50 text-positive" title="Rest day">
                        <MoonStar size={13} aria-hidden />
                      </div>
                    )}
                  </div>
                  <span className={cx("text-caption", isToday ? "font-semibold text-ink-1" : "text-ink-3")} aria-hidden>
                    {dt.toLocaleDateString("en-GB", { weekday: "short" })}
                  </span>
                  <span className="sr-only">
                    {formatDate(d)}: {balls ? `${balls} balls` : "rest day"}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>

        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Bowling days" value={`${c.bowling_days_7d}${data.max_days_per_week ? ` of ${data.max_days_per_week}` : ""}`} />
          <Stat label="Rest days" value={String(c.rest_days_7d)} />
          <Stat label="Longest spell" value={c.longest_spell_overs_7d !== null ? `${c.longest_spell_overs_7d} overs` : "Not logged"} />
          <Stat label="Back-to-back days" value={String(c.consecutive_day_pairs_7d)} />
        </dl>

        {data.rules.length ? (
          <div>
            <h3 className="text-lg text-ink-1">Against the guidance</h3>
            <ul className="mt-2 divide-y divide-line-1 border-y border-line-1">
              {data.rules.map((r) => {
                const s = ruleStatusWord(r.status);
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-base text-ink-1">{r.label_plain}</div>
                      <div className="text-sm text-ink-3">{r.source.body}</div>
                      {r.note ? <div className="mt-0.5 text-sm text-ink-2">{r.note}</div> : null}
                    </div>
                    <span className="text-base tabular text-ink-1">{r.current_text}</span>
                    <Tag tone={s.tone}>{s.word}</Tag>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {!data.nudges_suppressed && data.alerts.length ? (
          <ul className="flex flex-col gap-2">
            {data.alerts.map((a) => (
              <li key={a.kind + a.title} className={cx("rounded-control border p-3", a.severity === "alert" ? "border-warning/40 bg-warning/5" : "border-line-2 bg-surface-1")}>
                <div className="text-base font-medium text-ink-1">{a.title}</div>
                <p className="text-sm text-ink-2">{a.body_plain}</p>
                {a.source ? <p className="mt-1 text-caption text-ink-3">{a.source}</p> : null}
              </li>
            ))}
          </ul>
        ) : null}

        {!data.nudges_suppressed && data.rest_plan ? (
          <p className="text-base text-ink-2">
            Last bowled {formatDate(data.rest_plan.last_bowled)} ({data.rest_plan.last_day_overs} overs):{" "}
            {data.rest_plan.rest_days_needed === 0
              ? "no rest day needed."
              : `${data.rest_plan.rest_days_needed} rest day${data.rest_plan.rest_days_needed > 1 ? "s" : ""} first.`}{" "}
            Next bowling day: <span className="text-ink-1">{data.rest_plan.next_bowling_day <= isoLocalDate() ? "today" : formatDate(data.rest_plan.next_bowling_day)}</span>.
          </p>
        ) : null}

        <div className="flex flex-col gap-3 rounded-control border border-positive/30 bg-positive/5 p-4 sm:flex-row sm:items-center">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-positive/15 text-positive">
            <CalendarCheck2 size={20} strokeWidth={1.75} aria-hidden />
          </span>
          <div className="text-base text-ink-1">
            {c.rest_days_7d > 0 ? (
              <>
                {c.rest_days_7d} rest day{c.rest_days_7d > 1 ? "s" : ""} kept this week, {rest28} in the last 28 days. Rest is when the body adapts to bowling.
              </>
            ) : (
              <>No rest day in the last 7 days. A rest day lets the body adapt to the bowling you have done.</>
            )}
            {plannedInWindow.length ? (
              <span className="block text-sm text-ink-2">
                Plan kept: bowled on {keptPlan} of {plannedInWindow.length} planned day{plannedInWindow.length > 1 ? "s" : ""}, rested on {restKept} unplanned day
                {restKept === 1 ? "" : "s"}.
              </span>
            ) : null}
          </div>
        </div>
      </Card>
    </Section>
  );
}

function WeeklyBand({ band }: { band: NonNullable<WorkloadResponse["weekly_band"]> }) {
  const top = Math.max(band.max_overs * 1.2, band.overs_7d * 1.05, 1);
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const s = ruleStatusWord(band.status);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg text-ink-1">Overs against the weekly band</h3>
        <span className="text-sm text-ink-2">
          {band.overs_7d} overs, {s.word.toLowerCase()}
        </span>
      </div>
      <div className="relative h-8 rounded-chip bg-surface-3" role="img" aria-label={`${band.overs_7d} overs this week. Suggested band ${band.target_overs[0]} to ${band.target_overs[1]}, more than ${band.max_overs} is over.`}>
        <div className="absolute inset-y-0 rounded-chip bg-positive/20 ring-1 ring-inset ring-positive/40" style={{ left: pct(band.target_overs[0]), width: `calc(${pct(band.target_overs[1])} - ${pct(band.target_overs[0])})` }} />
        <div className="absolute inset-y-[-4px] w-px bg-warning" style={{ left: pct(band.max_overs) }} />
        <div className="absolute inset-y-1 w-1.5 -translate-x-1/2 rounded-full bg-ink-1 shadow-card" style={{ left: pct(band.overs_7d) }} />
      </div>
      <div className="relative mt-1 h-4 text-caption tabular text-ink-3">
        <span className="absolute -translate-x-1/2" style={{ left: pct(band.target_overs[0]) }}>
          {band.target_overs[0]}
        </span>
        <span className="absolute -translate-x-1/2" style={{ left: pct(band.target_overs[1]) }}>
          {band.target_overs[1]}
        </span>
        <span className="absolute -translate-x-1/2 text-warning" style={{ left: pct(band.max_overs) }}>
          {band.max_overs}
        </span>
      </div>
      <p className="mt-2 text-sm text-ink-3">{band.note}</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-control bg-surface-1 px-4 py-3">
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-lg tabular text-ink-1">{value}</dd>
    </div>
  );
}
