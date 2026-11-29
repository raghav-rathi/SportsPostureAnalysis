import { MoonStar } from "lucide-react";
import { href } from "../../app/router";
import { formatCount, formatDate, isoLocalDate } from "../../lib/format";
import type { WorkloadResponse } from "../../lib/types";
import { Card, Disclosure, Tag, cx } from "../../ui";
import { last7Days, usePlannedDays } from "../improve/plannedDays";
import { boardName, ruleStatusWord, weekStatusWord } from "./workloadText";

/** This week: balls, bowling days, the backend's guidance line and its rules; the rest of the week's detail opens on request. */
export function ThisWeek({ data, bowlerId, sampleBowler }: { data: WorkloadResponse; bowlerId: string; sampleBowler: boolean }) {
  const c = data.counts;
  const status = weekStatusWord(data.week_status);
  const byDate = new Map(data.daily_series_28d.map((d) => [d.date, d]));
  const days = last7Days(new Date(`${data.as_of}T12:00:00`));
  const limit = data.guidance.max_balls_per_day;
  const maxBalls = Math.max(1, ...days.map((d) => byDate.get(d)?.balls ?? 0), limit ?? 0);
  const rest28 = data.daily_series_28d.filter((d) => d.balls === 0 && d.date <= data.as_of).length;
  const [planned] = usePlannedDays(bowlerId);
  const plannedInWindow = days.filter((d) => planned.has(d));
  const keptPlan = plannedInWindow.filter((d) => (byDate.get(d)?.balls ?? 0) > 0).length;
  const restKept = days.filter((d) => !planned.has(d) && (byDate.get(d)?.balls ?? 0) === 0).length;
  const BAR = 88;

  return (
    <Card as="section" aria-labelledby="week-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="week-title" className="text-title text-ink-1">
            This week
          </h2>
          <p className="mt-1 text-label text-ink-3">The 7 days to {formatDate(data.as_of)}</p>
          <p className="mt-2 text-sm text-ink-2">
            Guidance for: <span className="text-ink-1">{data.effective_age_band_label}</span>
            {data.growth_spurt ? ", one band down for a growth spurt" : ""}
            {sampleBowler ? (
              ", the sample bowler's age band. Pick or add your own bowler in the bowler menu to use yours."
            ) : (
              <>
                {" "}
                <a href={href.settings("profile")} className="text-ink-1 underline underline-offset-4 hover:no-underline">
                  Change
                </a>
              </>
            )}
          </p>
        </div>
        {data.week_status !== "unknown" ? <Tag tone={status.tone}>{status.word}</Tag> : null}
      </div>

      <dl className="flex flex-wrap gap-x-12 gap-y-4">
        <div>
          <dt className="text-label text-ink-3">Balls bowled</dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <span className="text-display tabular text-ink-1">{formatCount(c.balls_7d)}</span>
            <span className="text-base tabular text-ink-3">{c.overs_7d} overs</span>
          </dd>
        </div>
        <div>
          <dt className="text-label text-ink-3">Bowling days</dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <span className="text-display tabular text-ink-1">{c.bowling_days_7d}</span>
            {data.max_days_per_week ? <span className="text-base tabular text-ink-3">of {data.max_days_per_week} at most</span> : null}
          </dd>
        </div>
      </dl>
      <p className="max-w-[64ch] text-base text-ink-2">{data.week_note}</p>

      <ol className="grid grid-cols-7 gap-2" aria-label="Balls each day this week">
        {days.map((d) => {
          const balls = byDate.get(d)?.balls ?? 0;
          const isToday = d === data.as_of;
          return (
            <li key={d} className="flex flex-col items-center gap-1.5">
              <div className="relative flex w-full flex-col items-center justify-end gap-1" style={{ height: BAR + 20 }}>
                {limit ? <div aria-hidden className="pointer-events-none absolute inset-x-[-4px] border-t border-dashed border-line-3" style={{ bottom: `${(limit / maxBalls) * BAR}px` }} /> : null}
                {balls > 0 ? (
                  <>
                    <span className="text-label tabular text-ink-1">{balls}</span>
                    <div className="w-full max-w-8 rounded-t-chip bg-ink-1" style={{ height: `${Math.max(4, (balls / maxBalls) * BAR)}px` }} />
                  </>
                ) : (
                  <div className="flex h-6 w-full max-w-8 items-center justify-center rounded-chip border border-dashed border-line-2 text-ink-3" title="Rest day">
                    <MoonStar size={12} strokeWidth={1.5} aria-hidden />
                  </div>
                )}
              </div>
              <span className={cx("text-label", isToday ? "text-ink-1" : "text-ink-3")} aria-hidden>
                {new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short" })}
              </span>
              <span className="sr-only">
                {formatDate(d)}: {balls ? `${balls} balls` : "rest day"}
              </span>
            </li>
          );
        })}
      </ol>
      {limit ? <p className="-mt-3 text-caption text-ink-3">Dashed line: the day limit, {limit} balls.</p> : null}

      {data.rules.length ? (
        <ul className="divide-y divide-line-1 border-y border-line-1">
          {data.rules.map((r, i) => {
            const s = ruleStatusWord(r.status);
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-base text-ink-1">{r.label_plain}</div>
                  <div className="text-sm text-ink-3">
                    {r.limit_text} ({boardName(r.source.body, !data.rules.slice(0, i).some((p) => p.source.body === r.source.body))})
                  </div>
                  {r.note ? <div className="mt-0.5 text-sm text-ink-2">{r.note}</div> : null}
                </div>
                <span className="text-base tabular text-ink-1">{r.current_text}</span>
                <Tag tone={s.tone}>{s.word}</Tag>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!data.nudges_suppressed && data.alerts.length ? (
        <ul className="flex flex-col gap-2">
          {data.alerts.map((a) => (
            <li key={a.kind + a.title} className={cx("rounded-control border p-3", a.severity === "alert" ? "border-ink-1" : "border-line-1")}>
              <div className="text-base font-medium text-ink-1">{a.title}</div>
              <p className="text-sm text-ink-2">{a.body_plain}</p>
              {a.source ? <p className="mt-1 text-caption text-ink-3">{a.source}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}

      <Disclosure label="More about this week">
        <div className="flex flex-col gap-5">
          {data.weekly_band ? <WeeklyBand band={data.weekly_band} /> : null}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            <Stat label="Rest days" value={String(c.rest_days_7d)} />
            <Stat label="Longest spell" value={c.longest_spell_overs_7d !== null ? `${c.longest_spell_overs_7d} overs` : "Not logged"} />
            <Stat label="Back-to-back days" value={String(c.consecutive_day_pairs_7d)} />
          </dl>
          {!data.nudges_suppressed && data.rest_plan ? (
            <p className="text-base text-ink-2">
              Last bowled {formatDate(data.rest_plan.last_bowled)} ({data.rest_plan.last_day_overs} overs):{" "}
              {data.rest_plan.rest_days_needed === 0 ? "no rest day needed." : `${data.rest_plan.rest_days_needed} rest day${data.rest_plan.rest_days_needed > 1 ? "s" : ""} first.`} Next
              bowling day: <span className="text-ink-1">{data.rest_plan.next_bowling_day <= isoLocalDate() ? "today" : formatDate(data.rest_plan.next_bowling_day)}</span>.
            </p>
          ) : null}
          <p className="text-base text-ink-2">
            {c.rest_days_7d > 0
              ? `${c.rest_days_7d} rest day${c.rest_days_7d > 1 ? "s" : ""} kept this week, ${rest28} in the last 28 days. Rest is when the body adapts to bowling.`
              : "No rest day in the last 7 days. A rest day lets the body adapt to the bowling you have done."}
            {plannedInWindow.length
              ? ` Plan kept: bowled on ${keptPlan} of ${plannedInWindow.length} planned day${plannedInWindow.length > 1 ? "s" : ""}, rested on ${restKept} unplanned day${restKept === 1 ? "" : "s"}.`
              : ""}
          </p>
        </div>
      </Disclosure>
    </Card>
  );
}

function WeeklyBand({ band }: { band: NonNullable<WorkloadResponse["weekly_band"]> }) {
  const top = Math.max(band.max_overs * 1.2, band.overs_7d * 1.05, 1);
  const pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const s = ruleStatusWord(band.status);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-medium text-ink-1">Overs against the weekly band</h3>
        <span className="text-sm text-ink-2">
          {band.overs_7d} overs, {s.word.toLowerCase()}
        </span>
      </div>
      <div
        className="relative h-6 rounded-chip bg-surface-4"
        role="img"
        aria-label={`${band.overs_7d} overs this week. Suggested band ${band.target_overs[0]} to ${band.target_overs[1]}, more than ${band.max_overs} is over.`}
      >
        <div className="bg-hatch absolute inset-y-0 rounded-chip ring-1 ring-inset ring-line-2" style={{ left: pct(band.target_overs[0]), width: `calc(${pct(band.target_overs[1])} - ${pct(band.target_overs[0])})` }} />
        <div className="absolute inset-y-[-4px] w-px bg-ink-1" style={{ left: pct(band.max_overs) }} />
        <div className="absolute inset-y-1 w-1.5 -translate-x-1/2 rounded-full bg-ink-1" style={{ left: pct(band.overs_7d) }} />
      </div>
      <div className="relative mt-1 h-4 text-label tabular text-ink-3">
        <span className="absolute -translate-x-1/2" style={{ left: pct(band.target_overs[0]) }}>
          {band.target_overs[0]}
        </span>
        <span className="absolute -translate-x-1/2" style={{ left: pct(band.target_overs[1]) }}>
          {band.target_overs[1]}
        </span>
        <span className="absolute -translate-x-1/2 text-ink-1" style={{ left: pct(band.max_overs) }}>
          {band.max_overs}
        </span>
      </div>
      <p className="mt-2 text-sm text-ink-3">{band.note}</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-label text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-lg tabular text-ink-1">{value}</dd>
    </div>
  );
}
