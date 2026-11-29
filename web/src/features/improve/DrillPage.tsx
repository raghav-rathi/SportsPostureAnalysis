import { useMemo } from "react";
import { ArrowRight, CalendarCheck2, CalendarPlus, Check, ShieldAlert } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useRoute } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { formatDate } from "../../lib/format";
import { useDrills, useGuide, usePlan } from "../../lib/queries";
import type { BowlerSummary, Drill, GuideCheckpoint } from "../../lib/types";
import { Button, Card, Disclosure, EmptyState, ErrorState, LinkButton, Skeleton } from "../../ui";
import { DoneToday } from "./DoneToday";
import { DrillSchematic } from "./DrillSchematic";
import { capitalise, drillLinks, LEVEL_LABEL, weekPractice } from "./guide";
import { usePlanDrills } from "./planDrills";

/** A drill (spec 5.3): schematic, steps, cues, limits, when to move on, evidence, and this week's plan. */
export default function DrillPage() {
  const id = useRoute().params.id ?? "";
  const { bowler } = useCurrentBowler();
  const drills = useDrills();
  const guide = useGuide(bowler?.id ?? null, bowler?.bowling_arm ?? null);
  const drill = drills.data?.find((d) => d.id === id) ?? null;
  const links = useMemo(() => drillLinks(guide.data), [guide.data]);
  const checkpoints = drill ? links.get(drill.id)?.checkpoints ?? [] : [];

  usePageMeta({
    title: drill?.title ?? "Drill",
    eyebrow: drill ? `${LEVEL_LABEL[drill.level]} · ${drill.general ? "General drill" : capitalise(drill.body_area)}` : "Drills",
    description: drill ? (checkpoints.length ? `Helps with: ${checkpoints.map((c) => c.title.toLowerCase()).join(", ")}.` : `A general drill for the ${drill.body_area}.`) : undefined,
    crumbs: [{ label: "Drills", href: href.drills() }],
  });

  if (drills.isLoading) {
    return (
      <div className="grid gap-6 lg:grid-cols-2" aria-busy="true" aria-label="Loading">
        <Skeleton height={360} className="rounded-card" />
        <Skeleton height={360} className="rounded-card" />
      </div>
    );
  }
  if (drills.error) return <ErrorState error={drills.error} onRetry={() => drills.refetch()} />;
  if (!drill) {
    return (
      <EmptyState
        title="That drill is not in the library"
        body="It may have been renamed. The library lists every drill by lesson and level."
        action={
          <LinkButton href={href.drills()} variant="primary">
            Open the drill library
          </LinkButton>
        }
      />
    );
  }
  return <DrillView drill={drill} checkpoints={checkpoints} bowler={bowler} />;
}

function DrillView({ drill, checkpoints, bowler }: { drill: Drill; checkpoints: GuideCheckpoint[]; bowler: BowlerSummary | null }) {
  const caution = drill.caution;
  const lessons = [...new Map(checkpoints.map((c) => [c.phase_id, c])).values()];
  const guide = useGuide(bowler?.id ?? null, bowler?.bowling_arm ?? null);
  const phaseTitle = (id: string) => guide.data?.phases.find((p) => p.id === id)?.title ?? capitalise(id.replace(/_/g, " "));

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <DrillSchematic id={drill.schematic} />
        <Card className="flex flex-col gap-2">
          <h2 className="flex items-center gap-2 text-label text-ink-3">
            <Check size={14} strokeWidth={1.5} className="text-positive" aria-hidden />
            Move on when
          </h2>
          <p className="text-lg text-ink-1">{drill.exit_criterion}</p>
        </Card>
        {bowler ? (
          <PlanActions drill={drill} bowler={bowler} />
        ) : (
          <p className="text-base text-ink-2">
            <a href={href.capture()} className="text-ink-1 underline decoration-line-2 underline-offset-4">
              Analyse a ball
            </a>{" "}
            to start a plan, then add this drill to your week.
          </p>
        )}
        <a
          href={href.capture({ mode: "delay" })}
          className="inline-flex min-h-target items-center gap-1 self-start text-base text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
        >
          Watch yourself while you practise with the delay mirror
          <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
        </a>
      </div>

      <div className="flex min-w-0 flex-col gap-8">
        <section aria-labelledby="steps-title">
          <h2 id="steps-title" className="text-label text-ink-3">
            Steps
          </h2>
          <ol className="mt-3 flex flex-col gap-3">
            {drill.steps.map((s, i) => (
              <li key={s} className="flex gap-3 text-base text-ink-2">
                <span className="w-6 shrink-0 pt-0.5 text-label text-ink-1">{String(i + 1).padStart(2, "0")}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
        </section>
        {drill.cues.length ? (
          <section aria-labelledby="cues-title">
            <h2 id="cues-title" className="text-label text-ink-3">
              Cues to say to yourself
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {drill.cues.map((c) => (
                <li key={c} className="text-lg text-ink-1">
                  &ldquo;{c}&rdquo;
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {drill.constraints.length ? (
          <section aria-labelledby="limits-title">
            <h2 id="limits-title" className="text-label text-ink-3">
              Limits
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {drill.constraints.map((c) => (
                <li key={c} className="flex gap-3 text-base text-ink-2">
                  <span aria-hidden className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-1" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {caution ? (
          <p className="flex gap-2 text-base text-ink-1">
            <ShieldAlert size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
            {caution}
          </p>
        ) : null}
        <div className="flex flex-col gap-1 border-t border-line-1 pt-4">
          <Disclosure label="Evidence">
            <p>{drill.evidence}</p>
          </Disclosure>
          {lessons.length ? (
            <p className="text-sm text-ink-3">
              {lessons.length === 1 ? "Lesson: " : "Lessons: "}
              {lessons.map((c, i) => (
                <span key={c.phase_id}>
                  {i ? ", " : ""}
                  <a href={href.lesson(c.phase_id)} className="text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink-1">
                    {phaseTitle(c.phase_id)}
                  </a>
                </span>
              ))}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PlanActions({ drill, bowler }: { drill: Drill; bowler: BowlerSummary }) {
  const plan = usePlan(bowler.id);
  const planDrills = usePlanDrills(bowler.id, plan.data);
  if (!plan.data) return <Skeleton height={88} className="rounded-card" />;
  const inPlan = planDrills.assigned.has(drill.id);
  const week = weekPractice(plan.data.logs, drill.id);
  const recent = plan.data.logs.filter((l) => l.drill_id === drill.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {inPlan ? (
          <>
            <span className="inline-flex h-10 items-center gap-2 text-base text-ink-1">
              <CalendarCheck2 size={16} strokeWidth={1.5} aria-hidden />
              In this week&apos;s plan
            </span>
            <Button variant="ghost" size="sm" loading={planDrills.pending} onClick={() => planDrills.remove(drill.id, drill.title)}>
              Remove
            </Button>
          </>
        ) : (
          <Button variant="primary" icon={<CalendarPlus size={16} strokeWidth={1.5} />} loading={planDrills.pending} onClick={() => planDrills.add(drill)}>
            Add to this week
          </Button>
        )}
        <DoneToday bowlerId={bowler.id} drill={drill} logs={plan.data.logs} size="md" />
      </div>
      <p className="text-sm text-ink-2">{week.text}.</p>
      {recent.length ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Recent sets">
          {recent.map((l) => (
            <li key={l.id} className="text-sm tabular text-ink-3">
              {formatDate(l.date)}: {l.reps} rep{l.reps === 1 ? "" : "s"}
              {l.good_reps ? `, ${l.good_reps} felt right` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
