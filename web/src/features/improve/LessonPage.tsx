import { useMemo } from "react";
import { ArrowLeft, ArrowRight, Crosshair } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useRoute } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { formatDate } from "../../lib/format";
import { useDrills, useGuide, usePlan, useProgress } from "../../lib/queries";
import type { ActionGuide, BowlerSummary, Drill, GuideCheckpoint, GuideFigure, GuideLatest, GuidePhase, PlanResponse } from "../../lib/types";
import { Button, Card, Disclosure, EmptyState, ErrorState, Eyebrow, LinkButton, Skeleton, Tag } from "../../ui";
import { ActionFigure } from "../shared/ActionFigure";
import { CheckpointValue } from "../shared/CheckpointValue";
import { EyeCheck } from "../shared/EyeCheck";
import { DrillTile, drillLine } from "./DrillTile";
import { FrameCrop } from "./FrameCrop";
import { canFocus, checkpointDrills, drillLinks, focusCheckpoint, orderedPhases, phaseCheckpoints, STRENGTH_WORDS, type DrillLinks } from "./guide";
import { choiceFromLatest, roleStore, useSetFocus } from "./focus";

/** One lesson (spec 5.3): the reference figure beside your own frame, then one block per checkpoint. */
export default function LessonPage() {
  const phaseId = useRoute().params.phase ?? "";
  const { bowler, isLoading: bowlerLoading } = useCurrentBowler();
  const guide = useGuide(bowler?.id ?? null, bowler?.bowling_arm ?? null);
  const phases = guide.data ? orderedPhases(guide.data) : [];
  const index = phases.findIndex((p) => p.id === phaseId);
  const phase = index >= 0 ? phases[index] : null;

  usePageMeta({
    title: phase?.title ?? "Lesson",
    eyebrow: phase ? `Lesson ${index + 1} of ${phases.length}` : "Learn the action",
    description: phase?.summary,
    crumbs: [{ label: "Learn the action", href: href.learn() }],
  });

  if (bowlerLoading || guide.isLoading) {
    return (
      <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading">
        <Skeleton height={420} className="rounded-card" />
        <Skeleton height={320} className="rounded-card" />
      </div>
    );
  }
  if (guide.error || !guide.data) return <ErrorState error={guide.error} onRetry={() => guide.refetch()} />;
  if (!phase) {
    return (
      <EmptyState
        title="There is no lesson with that name"
        body="The action has six lessons, from the run-up to rhythm."
        action={
          <LinkButton href={href.learn()} variant="primary">
            See all lessons
          </LinkButton>
        }
      />
    );
  }
  return <LessonView guide={guide.data} phase={phase} prev={phases[index - 1] ?? null} next={phases[index + 1] ?? null} bowler={bowler} />;
}

function LessonView({ guide, phase, prev, next, bowler }: { guide: ActionGuide; phase: GuidePhase; prev: GuidePhase | null; next: GuidePhase | null; bowler: BowlerSummary | null }) {
  const drills = useDrills();
  const plan = usePlan(bowler?.id);
  const progress = useProgress(bowler?.id, { limit: 500 });
  const checkpoints = phaseCheckpoints(guide, phase);
  const ownBalls = useMemo(() => new Set((progress.data?.deliveries ?? []).map((d) => d.id)), [progress.data]);
  const links = useMemo(() => drillLinks(guide), [guide]);
  const focusId = plan.data?.focus ? focusCheckpoint(guide, plan.data.focus)?.id ?? null : null;

  return (
    <div className="flex flex-col gap-12">
      <div className="grid gap-4 md:grid-cols-2">
        <figure className="card-surface relative flex min-w-0 flex-col gap-3 p-5">
          <Eyebrow as="span">Reference model</Eyebrow>
          <div className="flex h-[300px] min-w-0 items-center justify-center sm:h-[380px]">
            <div className="aspect-square h-full max-w-full">
              <ActionFigure figure={phase.figure} label={`${phase.title}, reference figure`} />
            </div>
          </div>
          <figcaption className="text-sm text-ink-3">Reference model, not a template to copy.</figcaption>
        </figure>
        <YouPanel guide={guide} phase={phase} checkpoints={checkpoints} />
      </div>

      {checkpoints.map((cp, i) => (
        <CheckpointBlock
          key={cp.id}
          cp={cp}
          figure={phase.figure}
          index={i}
          total={checkpoints.length}
          latest={guide.latest[cp.id]}
          drills={checkpointDrills(cp, drills.data ?? [])}
          links={links}
          bowler={bowler}
          plan={plan.data}
          isFocus={cp.id === focusId}
          ownBalls={ownBalls}
        />
      ))}

      <nav aria-label="Other lessons" className="grid gap-3 border-t border-line-1 pt-8 sm:grid-cols-2">
        {prev ? (
          <a href={href.lesson(prev.id)} className="card-surface group flex flex-col gap-1 p-4 transition-shadow duration-fast hover:shadow-hover">
            <span className="flex items-center gap-1 text-label text-ink-3">
              <ArrowLeft size={14} strokeWidth={1.5} aria-hidden /> Previous lesson
            </span>
            <span className="text-lg text-ink-1 group-hover:underline group-hover:underline-offset-4">{prev.title}</span>
          </a>
        ) : (
          <a href={href.learn()} className="card-surface group flex flex-col gap-1 p-4 transition-shadow duration-fast hover:shadow-hover">
            <span className="flex items-center gap-1 text-label text-ink-3">
              <ArrowLeft size={14} strokeWidth={1.5} aria-hidden /> All lessons
            </span>
            <span className="text-lg text-ink-1 group-hover:underline group-hover:underline-offset-4">Learn the action</span>
          </a>
        )}
        {next ? (
          <a href={href.lesson(next.id)} className="card-surface group flex flex-col items-end gap-1 p-4 text-right transition-shadow duration-fast hover:shadow-hover">
            <span className="flex items-center gap-1 text-label text-ink-3">
              Next lesson <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
            </span>
            <span className="text-lg text-ink-1 group-hover:underline group-hover:underline-offset-4">{next.title}</span>
          </a>
        ) : (
          <a href={href.improve()} className="card-surface group flex flex-col items-end gap-1 p-4 text-right transition-shadow duration-fast hover:shadow-hover">
            <span className="flex items-center gap-1 text-label text-ink-3">
              Your plan <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
            </span>
            <span className="text-lg text-ink-1 group-hover:underline group-hover:underline-offset-4">Pick one thing to work on</span>
          </a>
        )}
      </nav>

      <footer className="flex flex-col gap-2 border-t border-line-1 pt-6">
        {guide.notices.map((n) => (
          <p key={n} className="text-sm text-ink-3">
            {n}
          </p>
        ))}
      </footer>
    </div>
  );
}

/** "You, at this moment": the bowler's own frame from the newest ball that measured this lesson. */
function YouPanel({ guide, phase, checkpoints }: { guide: ActionGuide; phase: GuidePhase; checkpoints: GuideCheckpoint[] }) {
  const shown = checkpoints
    .map((c) => guide.latest[c.id])
    .filter((l): l is GuideLatest => !!l && !!l.frame_url && !!l.delivery_id)
    .sort((a, b) => Number(b.state === "measured") - Number(a.state === "measured") || (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0];

  if (!shown) {
    return (
      <Card className="flex min-w-0 flex-col gap-3">
        <Eyebrow as="span">You, at this moment</Eyebrow>
        <div className="flex h-[300px] flex-col items-center justify-center gap-3 rounded-card bg-surface-1 px-6 text-center sm:h-[380px]">
          <p className="max-w-[36ch] text-base text-ink-2">Film one ball side-on and your own {phase.title.toLowerCase()} shows here, next to the reference.</p>
          <LinkButton href={href.capture()} variant="primary">
            Analyse a ball
          </LinkButton>
        </div>
      </Card>
    );
  }
  return (
    <figure className="card-surface relative flex min-w-0 flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <Eyebrow as="span">You, at this moment</Eyebrow>
        {shown.is_sample ? <Tag tone="sample">Sample ball</Tag> : null}
      </div>
      <div className="flex h-[300px] min-w-0 items-center justify-center sm:h-[380px]">
        <FrameCrop src={shown.frame_url!} box={shown.focus_box} alt={`${shown.delivery_label ?? "Your ball"} at ${phase.title.toLowerCase()}`} />
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-ink-3">
        <span className="min-w-0 truncate">
          {shown.delivery_label ?? "Your ball"}
          {shown.created_at ? `, ${formatDate(shown.created_at)}` : ""}
        </span>
        <a
          href={href.ball(shown.delivery_id!, { step: phase.id })}
          className="inline-flex min-h-target shrink-0 items-center gap-1 text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
        >
          Open the ball at this moment
          <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
        </a>
      </figcaption>
    </figure>
  );
}

function CheckpointBlock({
  cp,
  figure,
  index,
  total,
  latest,
  drills,
  links,
  bowler,
  plan,
  isFocus,
  ownBalls,
}: {
  cp: GuideCheckpoint;
  figure: GuideFigure;
  index: number;
  total: number;
  latest: GuideLatest | undefined;
  drills: Drill[];
  links: DrillLinks;
  bowler: BowlerSummary | null;
  plan: PlanResponse | undefined;
  isFocus: boolean;
  ownBalls: Set<string>;
}) {
  const deliveryId = latest && latest.state !== "no_balls" ? latest.delivery_id : null;
  const eye = latest?.self_check && latest.self_check.delivery_id === deliveryId ? latest.self_check : null;
  const assigned = new Set((plan?.drills ?? []).map((d) => d.drill_id));

  return (
    <section id={cp.id} aria-labelledby={`cp-${cp.id}`} className="scroll-mt-24 border-t border-line-1 pt-10">
      <Eyebrow>
        Check {index + 1} of {total}
      </Eyebrow>
      <h2 id={`cp-${cp.id}`} className="mt-3 text-headline text-ink-1">
        {cp.title}
      </h2>
      <p className="mt-2 max-w-[66ch] text-lg text-ink-2">{cp.one_liner}</p>

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-8">
          <div className="flex gap-4 sm:gap-6">
            <div className="w-[96px] shrink-0 sm:w-[120px]">
              <ActionFigure figure={figure} highlight={cp.highlight_joints} label={`${cp.title}: the parts to watch, marked in green`} />
            </div>
            <div className="min-w-0">
              <h3 className="text-label text-ink-3">What to look for</h3>
              <ul className="mt-3 flex flex-col gap-2">
                {cp.look_for.map((s) => (
                  <li key={s} className="flex gap-3 text-base text-ink-2">
                    <span aria-hidden className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-1" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {cp.common_faults.length ? (
            <div>
              <h3 className="text-label text-ink-3">Common faults</h3>
              <dl className="mt-3 flex flex-col gap-3">
                {cp.common_faults.map((f) => (
                  <div key={f.title}>
                    <dt className="text-base text-ink-1">{f.title}</dt>
                    <dd className="text-base text-ink-3">{f.looks_like}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
          <div>
            <h3 className="text-label text-ink-3">Why it matters</h3>
            <p className="mt-3 text-base text-ink-2">{cp.why}</p>
            <Disclosure label="Evidence" className="mt-2">
              <p className="text-ink-1">{STRENGTH_WORDS[cp.evidence.strength]}</p>
              <p className="mt-2">{cp.evidence.summary}</p>
              {cp.evidence.sources.length ? (
                <ul className="mt-3 flex flex-col gap-1.5">
                  {cp.evidence.sources.map((s) => (
                    <li key={s} className="text-sm text-ink-3">
                      {s}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Disclosure>
          </div>
        </div>

        <Card className="flex min-w-0 flex-col gap-6 self-start">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-label text-ink-3">Your latest</h3>
              {latest?.is_sample && latest.state !== "no_balls" ? <Tag tone="sample">Sample ball</Tag> : null}
            </div>
            <div className="mt-3">
              {!latest || latest.state === "no_balls" ? (
                <p className="text-base text-ink-2">
                  Not filmed yet.{" "}
                  <a href={href.capture()} className="text-ink-1 underline decoration-line-2 underline-offset-4">
                    Analyse a ball
                  </a>{" "}
                  to see your own number here.
                </p>
              ) : (
                <CheckpointValue metric={latest.state === "measured" ? latest.metric : null} status={latest.status} sentence={latest.sentence} unlock={latest.unlock} />
              )}
            </div>
            {deliveryId ? (
              <a
                href={href.ball(deliveryId, { check: cp.id })}
                className="mt-3 inline-flex min-h-target items-center gap-1 text-sm text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink-1"
              >
                {latest?.delivery_label ?? "Open the ball"}
                <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
              </a>
            ) : null}
          </div>
          <div className="border-t border-line-1 pt-5">
            <EyeCheck deliveryId={deliveryId} checkpointId={cp.id} question={cp.self_check_question} value={eye} />
          </div>
        </Card>
      </div>

      <div className="mt-8">
        <h3 className="text-label text-ink-3">Drills</h3>
        {drills.length ? (
          <ul className="mt-3 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(220px, 100%), 1fr))" }}>
            {drills.map((d) => (
              <li key={d.id}>
                <DrillTile drill={d} line={drillLine(d, (links.get(d.id)?.checkpoints ?? []).map((c) => c.title))} thisWeek={assigned.has(d.id)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-base text-ink-2">
            No drill aims at this one yet. Use{" "}
            <a href={href.drills({ lesson: "general" })} className="text-ink-1 underline decoration-line-2 underline-offset-4">
              the general drills
            </a>{" "}
            and watch for the points above when you film.
          </p>
        )}
      </div>

      <MakeFocus cp={cp} latest={latest} bowler={bowler} isFocus={isFocus} ownBalls={ownBalls} />
    </section>
  );
}

function MakeFocus({ cp, latest, bowler, isFocus, ownBalls }: { cp: GuideCheckpoint; latest: GuideLatest | undefined; bowler: BowlerSummary | null; isFocus: boolean; ownBalls: Set<string> }) {
  const role = roleStore.use();
  const { setFocus, pending } = useSetFocus(bowler?.id ?? "");
  if (!canFocus(cp)) return null;
  if (isFocus) {
    return (
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Tag tone="accent" icon={<Crosshair size={12} strokeWidth={1.5} aria-hidden />}>
          Your focus
        </Tag>
        <a href={href.improve()} className="text-base text-ink-1 underline decoration-line-2 underline-offset-4">
          Open the plan
        </a>
      </div>
    );
  }
  if (!bowler) {
    return (
      <p className="mt-8 text-base text-ink-2">
        <a href={href.capture()} className="text-ink-1 underline decoration-line-2 underline-offset-4">
          Analyse a ball
        </a>{" "}
        first to start a plan and make this your focus.
      </p>
    );
  }
  return (
    <div className="mt-8">
      <Button variant="secondary" icon={<Crosshair size={16} strokeWidth={1.5} />} loading={pending} onClick={() => setFocus(choiceFromLatest(cp, latest, ownBalls, role))}>
        Make this my focus
      </Button>
    </div>
  );
}
