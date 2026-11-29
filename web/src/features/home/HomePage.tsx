/**
 * Home answers one question: what do I do next? (v7 spec 5.1). Until the bowler has done something of their own (a ball,
 * a focus or a logged bowling day) it shows the first-run page; after that, the backend's next step, the latest ball,
 * the focus and this week.
 */
import { useEffect } from "react";
import { usePageMeta } from "../../app/pageMeta";
import { href } from "../../app/router";
import { currentBowlerStore, setCurrentBowlerId, useCurrentBowler } from "../../lib/bowler";
import { useLibrary, useNextStep, useOverview, usePlan, useWorkload } from "../../lib/queries";
import { Disclosure, ErrorState, Section, Skeleton } from "../../ui";
import { FirstRun } from "./FirstRun";
import { FocusCard, LatestBallCard, NextStepCard, RecentBalls, SampleCards, TextLink, WeekCard } from "./homeCards";
import { useSampleBalls } from "../../lib/samples";
import { useSampleBowlerIds } from "../../lib/bowler";
import type { BowlingArm, PlanResponse, WorkloadResponse } from "../../lib/types";

export default function HomePage() {
  const overview = useOverview();
  const { bowler, bowlers, isLoading, error } = useCurrentBowler();
  const stored = currentBowlerStore.use();
  const kinds = useSampleBowlerIds();
  const sampleBowler = !!bowler && kinds.isSample(bowler);
  const ready = !isLoading && !kinds.isLoading && !overview.isLoading;

  // Nobody picked a bowler yet and the default is the sample bowler: show the user's own bowler instead.
  useEffect(() => {
    if (!ready || stored || !sampleBowler) return;
    const own = bowlers.filter((b) => !kinds.isSample(b));
    const pick = own.find((b) => (b.delivery_count ?? 0) > 0) ?? own[0];
    if (pick) setCurrentBowlerId(pick.id);
  }, [ready, stored, sampleBowler, bowlers, kinds]);

  // First run ends for a real bowler with a ball, a focus or any logged bowling day. The sample bowler's balls are
  // samples and its bowling log is seeded, so for it only a focus ends first run.
  const plan = usePlan(bowler?.id);
  const workload = useWorkload(bowler?.id);
  const ownWork = !!bowler && !sampleBowler && ((bowler.delivery_count ?? 0) > 0 || (workload.data?.logs.length ?? 0) > 0);
  const firstRun = !bowler || (!ownWork && !plan.data?.focus);
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
  usePageMeta(
    firstRun || !bowler
      ? { title: "Home", hideHeader: true }
      : { title: "Your next step", eyebrow: `${today} · ${sampleBowler ? bowler.name : bowler.name.split(/\s+/)[0]}`, documentTitle: "Home" }
  );

  if (error && !bowlers.length) return <ErrorState error={error} />;
  if (!ready || (bowler && (plan.isLoading || workload.isLoading))) return <HomeSkeleton />;
  if (firstRun || !bowler) return <FirstRun />;
  return <Returning bowlerId={bowler.id} arm={bowler.bowling_arm} plan={plan.data} workload={workload.data} />;
}

function Returning({ bowlerId, arm, plan, workload }: { bowlerId: string; arm: BowlingArm; plan: PlanResponse | undefined; workload: WorkloadResponse | undefined }) {
  const step = useNextStep(bowlerId);
  const library = useLibrary({ bowler_id: bowlerId, limit: 5, sort: "newest", include_samples: false });
  const samples = useSampleBalls();
  const balls = library.data?.items ?? [];

  return (
    <div className="flex flex-col gap-12 md:gap-16">
      <div className="flex flex-col gap-4">
        {step.isError ? (
          <ErrorState error={step.error} onRetry={() => step.refetch()} retrying={step.isFetching} />
        ) : step.data ? (
          <NextStepCard step={step.data} />
        ) : (
          <Skeleton height={220} className="rounded-card" />
        )}
        <div className="grid gap-4 md:grid-cols-3">
          {library.isLoading ? <Skeleton height={320} className="rounded-card" /> : <LatestBallCard ball={balls[0] ?? null} sampleId={samples.reviewId} />}
          <FocusCard plan={plan} step={step.data} bowlerId={bowlerId} arm={arm} />
          <WeekCard workload={workload} />
        </div>
      </div>

      {balls.length > 1 ? (
        <Section id="recent" title="Recent balls" actions={<TextLink href={href.library({ view: "balls" })}>All balls</TextLink>}>
          <RecentBalls balls={balls} />
        </Section>
      ) : null}

      <Disclosure label="Sample balls">
        <div className="flex flex-col gap-4 pt-2">
          <p className="text-base text-ink-2">Balls that come with the studio. They are labelled as samples and never count toward your numbers.</p>
          <SampleCards picks={samples.picks} loading={samples.isLoading} />
        </div>
      </Disclosure>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading Home">
      <Skeleton width={280} height={32} />
      <Skeleton height={220} className="rounded-card" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton height={320} className="rounded-card" />
        <Skeleton height={320} className="rounded-card" />
        <Skeleton height={320} className="rounded-card" />
      </div>
    </div>
  );
}
