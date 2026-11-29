import { ArrowRight } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { formatDate } from "../../lib/format";
import { useGuide } from "../../lib/queries";
import type { ActionGuide, GuideLatest } from "../../lib/types";
import { Card, ErrorState, Skeleton, StatusBadge } from "../../ui";
import { ActionStrip } from "../shared/ActionStrip";
import { orderedPhases, phaseCheckpoints, UNLOCK_SHORT } from "./guide";

/** Learn the action (spec 5.3): the strip of figures is the navigation, then each lesson with its checkpoints. */
export default function LearnPage() {
  usePageMeta({
    title: "The fast-bowling action, one moment at a time",
    eyebrow: "Learn the action",
    description: "Six short lessons. Each one shows a reference figure, your own frame and what to look for.",
  });
  const { bowler, isLoading: bowlerLoading } = useCurrentBowler();
  const guide = useGuide(bowler?.id ?? null, bowler?.bowling_arm ?? null);

  if (bowlerLoading || guide.isLoading) return <LearnSkeleton />;
  if (guide.error || !guide.data) return <ErrorState error={guide.error} onRetry={() => guide.refetch()} />;
  return <LearnView guide={guide.data} />;
}

function LearnSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading">
      <Skeleton height={180} className="rounded-card" />
      <Skeleton height={220} className="rounded-card" />
      <Skeleton height={220} className="rounded-card" />
    </div>
  );
}

function LearnView({ guide }: { guide: ActionGuide }) {
  const phases = orderedPhases(guide);
  const latest = Object.values(guide.latest);
  const anySample = latest.some((l) => l.is_sample && l.state !== "no_balls");
  const anyBall = latest.some((l) => l.state !== "no_balls" && l.delivery_id);

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-6">
        {anyBall ? (
          <div className="flex flex-col gap-1 text-sm text-ink-3">
            <p>Each status comes from your newest ball that measured that check.</p>
            {anySample ? <p>A SAMPLE stamp means the status comes from a sample ball, not one you filmed.</p> : null}
          </div>
        ) : null}
        <ActionStrip phases={phases} hrefFor={href.lesson} />
      </div>
      <div className="flex flex-col gap-6">
        {phases.map((ph) => (
          <Card as="section" key={ph.id} flush aria-labelledby={`phase-${ph.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-5">
              <div className="flex min-w-0 items-baseline gap-3">
                <span className="text-label text-ink-3">{String(ph.order).padStart(2, "0")}</span>
                <h2 id={`phase-${ph.id}`} className="text-title text-ink-1">
                  {ph.title}
                </h2>
              </div>
              <a
                href={href.lesson(ph.id)}
                className="inline-flex min-h-target items-center gap-1 text-base text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
              >
                Open the lesson
                <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
              </a>
            </div>
            <ul className="divide-y divide-line-1 border-t border-line-1">
              {phaseCheckpoints(guide, ph).map((cp) => (
                <li key={cp.id} className="grid gap-x-6 gap-y-1.5 px-5 py-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,16rem)] md:items-center">
                  <a href={href.lesson(ph.id)} className="text-base text-ink-1 hover:underline hover:underline-offset-4">
                    {cp.title}
                  </a>
                  <p className="text-sm text-ink-3">{cp.one_liner}</p>
                  <StateCell latest={guide.latest[cp.id]} />
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

/** The state cell: what the newest ball showed, with that ball's name on hover and its date on wide screens. */
function StateCell({ latest }: { latest: GuideLatest | undefined }) {
  const ball = latest && latest.state !== "no_balls" && latest.delivery_id ? latest : null;
  const date = ball?.created_at ? formatDate(ball.created_at) : null;
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-1 md:justify-self-end"
      title={ball ? `From ${ball.delivery_label ?? "your newest ball"}${date ? `, ${date}` : ""}` : undefined}
    >
      <RowState latest={latest} />
      {ball?.is_sample ? <span className="text-label text-ink-4">Sample</span> : null}
      {date ? <span className="hidden text-label text-ink-4 md:inline">{date}</span> : null}
    </div>
  );
}

/** The bowler's latest state for one checkpoint: the backend's status pill, an unlock hint, or a prompt to film. */
function RowState({ latest }: { latest: GuideLatest | undefined }) {
  if (!latest || latest.state === "no_balls") {
    return (
      <a href={href.capture()} className="text-sm text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink-1">
        Film a ball to see yours
      </a>
    );
  }
  if (latest.state === "measured" && latest.status) return <StatusBadge status={latest.status} reason={latest.sentence} size="sm" />;
  if (latest.unlock) {
    return (
      <a href={href.filmGuide(latest.unlock.film_guide_section)} className="text-sm text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink-1">
        {UNLOCK_SHORT[latest.unlock.film_guide_section]}
      </a>
    );
  }
  return <span className="text-sm text-ink-3">Not filmed yet</span>;
}
