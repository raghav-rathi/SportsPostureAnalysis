import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Film, Upload } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href } from "../../app/router";
import { setCurrentBowlerId, useCurrentBowler } from "../../lib/bowler";
import { persistedStore } from "../../lib/storage";
import { greeting } from "../../lib/format";
import { useDelivery, useLibrary, usePlan, useProgress, useWorkload } from "../../lib/queries";
import { ArmBadge, EmptyState, ErrorState, LinkButton, Section, Skeleton } from "../../ui";
import { ageBandShort } from "../../lib/vocabulary";
import { useMetricNames } from "../library/ballCards";
import {
  BaselineTiles,
  FilmBetterCard,
  FocusCard,
  HeroSkeleton,
  LatestSessionHero,
  RecentCarousel,
  SamplesRow,
  WeekCard,
  baselineTiles,
  filmTip,
} from "./homeCards";
import { Onboarding } from "./Onboarding";
import { useSampleBowlerIds } from "./sampleBowlers";

const NOTHING_TO_FIX = "Nothing clearly needs work in what this view measures";

/** Set once the user chooses to look around the sample balls instead of uploading. */
const exploredSamples = persistedStore<boolean>("spa.v6.exploredSamples", false, (raw) => raw === "1", (v) => (v ? "1" : null));

export default function HomePage() {
  usePageMeta({ title: "Home" });
  const { bowler, isLoading: currentLoading } = useCurrentBowler();
  const kinds = useSampleBowlerIds();
  const explored = exploredSamples.use();
  const realBowlers = kinds.bowlers.filter((b) => !kinds.isSample(b));
  const [onboardingStep, setOnboardingStep] = useState<number | null>(null);
  const balls = bowler?.delivery_count ?? 0;
  const onSample = !!bowler && kinds.isSample(bowler);

  // Onboarding: no real bowler yet (the sample bowler owns the sample balls), or the current real
  // bowler has no balls at all. Choosing to explore the samples skips it for good.
  const ready = !kinds.isLoading && !currentLoading;
  const noBowlers = ready && kinds.bowlers.length === 0;
  const startStep = !ready ? null : noBowlers || (!explored && realBowlers.length === 0) ? 1 : !explored && bowler && !onSample && balls === 0 ? 3 : null;
  useEffect(() => {
    if (startStep !== null && onboardingStep === null) setOnboardingStep(startStep);
  }, [startStep, onboardingStep]);

  // A real bowler exists but Home is on the sample bowler with no explore choice: show the real one.
  useEffect(() => {
    if (ready && onSample && !explored && realBowlers.length && onboardingStep === null) setCurrentBowlerId(realBowlers[0].id);
  }, [ready, onSample, explored, realBowlers, onboardingStep]);

  const finish = (explore: boolean) => {
    if (explore) exploredSamples.set(true);
    setOnboardingStep(null);
  };

  if (kinds.error && !kinds.bowlers.length) return <ErrorState error={kinds.error} />;
  if (onboardingStep !== null) return <Onboarding step={onboardingStep} onStep={setOnboardingStep} onDone={finish} />;
  if (!ready || !bowler || startStep !== null) return <HomeSkeleton />;
  return <Dashboard bowlerId={bowler.id} name={bowler.name} arm={bowler.bowling_arm} ageBand={bowler.age_band} sample={onSample} />;
}

function Dashboard({ bowlerId, name, arm, ageBand, sample }: { bowlerId: string; name: string; arm: "right" | "left"; ageBand: string; sample: boolean }) {
  const names = useMetricNames();
  const library = useLibrary({ bowler_id: bowlerId, limit: 24, sort: "newest", include_samples: sample });
  const items = library.data?.items ?? [];
  const latest = items[0] ?? null;
  const session = latest ? library.data?.sessions.find((s) => s.id === latest.session_id) ?? null : null;
  const sessionBalls = useMemo(() => (latest ? items.filter((b) => b.session_id === latest.session_id) : []), [items, latest]);
  const plan = usePlan(bowlerId);
  const workload = useWorkload(bowlerId);
  const progress = useProgress(bowlerId, { limit: 200 });
  const detail = useDelivery(latest?.id);
  const tiles = useMemo(() => baselineTiles(progress.data), [progress.data]);

  const takeaway = detail.data?.story?.top_takeaway;
  const focusText = plan.data?.focus
    ? names(plan.data.focus.metric_key)
    : takeaway && (takeaway.kind === "focus" || takeaway.kind === "watch")
      ? takeaway.title
      : NOTHING_TO_FIX;
  const focusHref = plan.data?.focus
    ? plan.data.focus.delivery_id
      ? href.ball(plan.data.focus.delivery_id, { t: plan.data.focus.frame ?? undefined })
      : href.train()
    : takeaway && (takeaway.kind === "focus" || takeaway.kind === "watch") && latest
      ? href.ball(latest.id, { t: takeaway.frame_idx ?? undefined })
      : null;

  const first = sample ? name : name.split(/\s+/)[0];

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-headline text-ink-1">
            {greeting()}, {first}
          </h2>
          <p className="mt-1 flex items-center gap-2 text-base text-ink-3">
            <ArmBadge arm={arm} />
            {ageBandShort(ageBand)}
          </p>
        </div>
        <LinkButton href={href.capture()} variant="secondary" icon={<Film size={16} strokeWidth={1.75} />}>
          New analysis
        </LinkButton>
      </header>

      {library.isError && !library.data ? (
        <ErrorState error={library.error} onRetry={() => library.refetch()} retrying={library.isFetching} />
      ) : library.isLoading ? (
        <HeroSkeleton />
      ) : latest ? (
        <LatestSessionHero
          sessionId={latest.session_id}
          title={session?.title ?? "Session"}
          date={session?.date ?? latest.created_at}
          balls={sessionBalls}
          ballCount={session?.balls ?? sessionBalls.length}
          focusText={focusText}
          focusHref={focusHref}
        />
      ) : (
        <div className="card-surface">
          <EmptyState
            icon={<Upload size={24} strokeWidth={1.75} />}
            title={`No balls for ${first} yet`}
            body="Upload a clip from the nets. The latest session shows here with its best clip, the one focus and the key numbers with their ranges."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <LinkButton href={href.capture({ mode: "upload" })} variant="primary" icon={<Upload size={16} strokeWidth={1.75} />}>
                  Upload clips
                </LinkButton>
                <LinkButton href={href.filmGuide()} variant="ghost">
                  How to film
                </LinkButton>
              </div>
            }
          />
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <WeekCard workload={workload.data} loading={workload.isLoading} />
        <FocusCard plan={plan.data} loading={plan.isLoading} />
        <FilmBetterCard tip={filmTip(detail.data)} label={latest && detail.data ? latest.label : null} />
      </div>

      {items.length > 1 ? (
        <Section
          id="recent"
          title="Recent balls"
          actions={
            <LinkButton href={href.library({ view: "balls" })} variant="ghost" size="sm" iconAfter={<ArrowRight size={14} strokeWidth={2} />}>
              Library
            </LinkButton>
          }
        >
          <RecentCarousel balls={items.slice(0, 12)} />
        </Section>
      ) : null}

      {progress.isLoading ? (
        <Skeleton height={160} className="rounded-card" />
      ) : tiles.length ? (
        <Section
          id="baseline"
          title="Your baseline"
          description="Your latest ball against your own previous 30 days from the same view. It says changed only when the gap is bigger than both ranges."
          actions={
            <LinkButton href={href.progress()} variant="ghost" size="sm" iconAfter={<ArrowRight size={14} strokeWidth={2} />}>
              Progress
            </LinkButton>
          }
        >
          <BaselineTiles tiles={tiles} />
        </Section>
      ) : null}

      {sample ? null : <SamplesRow description="Clips that ship with the studio. They never count toward your numbers." />}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading Home">
      <Skeleton width={280} height={32} />
      <HeroSkeleton />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton height={220} className="rounded-card" />
        <Skeleton height={220} className="rounded-card" />
        <Skeleton height={220} className="rounded-card" />
      </div>
    </div>
  );
}
