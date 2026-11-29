import { useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Video } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href } from "../../app/router";
import { errorMessage } from "../../lib/api";
import { useSampleBowlerIds } from "../../lib/bowler";
import { formatDate, formatDateLong, isoLocalDate } from "../../lib/format";
import { useDictionary, useDrills, useGuide, usePlan, useProgress, useReview, useUpdatePlan, useWorkload } from "../../lib/queries";
import type { ActionGuide, BowlerSummary, Drill, GuideCheckpoint, MetricDictionaryEntry, PlanResponse, ProgressResponse, ReviewStep } from "../../lib/types";
import { isRefusedMetric, VIEW_LABEL, viewTitle } from "../../lib/vocabulary";
import { Button, Card, ChangeBadge, cx, Dialog, ErrorState, Eyebrow, Input, LinkButton, MetricValue, Section, Select, Skeleton, StatusBadge, Tag, toast } from "../../ui";
import { BowlerGate, PageSkeleton } from "../progress/BowlerGate";
import { CheckpointValue } from "../shared/CheckpointValue";
import { EYE_ANSWER_LABEL } from "../shared/EyeCheck";
import { DoneToday } from "./DoneToday";
import { canFocus, checkpointById, checkpointDrills, firstSentence, focusCheckpoint, focusSourceLabel, LEVEL_LABEL, metricDrills, orderedPhases, weekPractice } from "./guide";
import { useSetFocus, type FocusChoice } from "./focus";
import { usePlanDrills } from "./planDrills";
import { WeekPlan } from "./WeekPlan";

export default function PlanPage() {
  usePageMeta({
    title: "Your plan",
    eyebrow: "Improve",
    description: "One thing to work on, the drills that train it, and a retest to see whether it changed.",
  });
  return <BowlerGate what="The plan">{(bowler) => <PlanView bowler={bowler} />}</BowlerGate>;
}

type Deliveries = ProgressResponse["deliveries"];

function PlanView({ bowler }: { bowler: BowlerSummary }) {
  const plan = usePlan(bowler.id);
  const guide = useGuide(bowler.id, bowler.bowling_arm);
  const drills = useDrills();
  const progress = useProgress(bowler.id, { limit: 500 });
  const workload = useWorkload(bowler.id);
  const dictQ = useDictionary();
  const planDrills = usePlanDrills(bowler.id, plan.data);
  // For the sample bowler the sample balls are their own balls; for anyone else a sample is never "yours".
  const sampleBowler = useSampleBowlerIds().isSample(bowler);
  const dict = useMemo(() => new Map((dictQ.data ?? []).map((d) => [d.key, d])), [dictQ.data]);

  if (plan.isLoading || guide.isLoading || drills.isLoading) return <PageSkeleton />;
  if (plan.error || !plan.data) return <ErrorState error={plan.error} onRetry={() => plan.refetch()} />;
  if (guide.error || !guide.data) return <ErrorState error={guide.error} onRetry={() => guide.refetch()} />;
  if (drills.error) return <ErrorState error={drills.error} onRetry={() => drills.refetch()} />;
  const p = plan.data;
  const g = guide.data;
  const all = drills.data ?? [];
  const deliveries = progress.data?.deliveries ?? [];

  const week = (
    <WeekPlan
      bowlerId={bowler.id}
      plan={p}
      drills={all}
      workload={workload.data}
      removing={planDrills.pending}
      onRemoveDrill={(id) => planDrills.remove(id, all.find((d) => d.id === id)?.title)}
    />
  );

  if (!p.focus) {
    return (
      <div className="flex flex-col gap-12">
        <Section id="pick" title="Pick one thing to work on" description="One thing at a time is easier to practise and easier to retest.">
          <PickFocus bowler={bowler} guide={g} deliveries={deliveries} />
        </Section>
        <div className="max-w-[560px]">{week}</div>
      </div>
    );
  }

  const cp = focusCheckpoint(g, p.focus);
  const ladder = cp ? checkpointDrills(cp, all) : metricDrills(p.focus.metric_key, all);
  return (
    <div className="flex flex-col gap-12">
      <FocusCard bowler={bowler} plan={p} guide={g} cp={cp} dict={dict} progress={progress.data} sampleBowler={sampleBowler} />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Practise bowlerId={bowler.id} plan={p} cp={cp} ladder={ladder} assigned={planDrills.assigned} onAdd={planDrills.add} adding={planDrills.pending} />
        <div className="flex flex-col gap-8">
          <Retest bowlerId={bowler.id} plan={p} cp={cp} progress={progress.data} sampleBowler={sampleBowler} unit={dict.get(p.focus.metric_key)?.unit ?? ""} />
          {week}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// No focus: pick one thing
// ─────────────────────────────────────────────────────────────────────────────

/** The bowler's newest own ball, else the newest sample when they have none (as the guide does). */
function latestBall(deliveries: Deliveries) {
  return deliveries.find((d) => !d.is_sample) ?? (deliveries.every((d) => d.is_sample) ? deliveries[0] : undefined) ?? null;
}

/** A Focus or Watch step on the latest ball, Focus first. Refused metrics never appear. */
function reviewChoice(steps: ReviewStep[] | undefined, exclude: string | null): ReviewStep | null {
  const ok = (steps ?? []).filter(
    (s) => s.state === "measured" && (s.status === "focus" || s.status === "watch") && s.metric && !isRefusedMetric(s.metric.key) && s.checkpoint.id !== exclude && canFocus(s.checkpoint)
  );
  return ok.find((s) => s.status === "focus") ?? ok[0] ?? null;
}

/** The newest "Needs work" answer from Your eye. */
function eyeChoice(guide: ActionGuide, exclude: string | null): { cp: GuideCheckpoint; deliveryId: string; label: string | null } | null {
  let best: { cp: GuideCheckpoint; deliveryId: string; label: string | null; at: string } | null = null;
  for (const [id, l] of Object.entries(guide.latest)) {
    const cp = checkpointById(guide, id);
    if (!cp || id === exclude || !canFocus(cp) || l.self_check?.answer !== "needs_work") continue;
    if (!best || l.self_check.updated_at > best.at) {
      best = { cp, deliveryId: l.self_check.delivery_id, label: l.self_check.delivery_id === l.delivery_id ? l.delivery_label : null, at: l.self_check.updated_at };
    }
  }
  return best;
}

function PickFocus({ bowler, guide, deliveries, exclude = null, onDone }: { bowler: BowlerSummary; guide: ActionGuide; deliveries: Deliveries; exclude?: string | null; onDone?: () => void }) {
  const latest = latestBall(deliveries);
  const review = useReview(latest?.id);
  const { setFocus, pending } = useSetFocus(bowler.id);
  const own = new Set(deliveries.map((d) => d.id));
  const fromBall = reviewChoice(review.data?.steps, exclude);
  const fromEye = eyeChoice(guide, exclude);
  const phases = orderedPhases(guide);

  if (latest && review.isLoading) return <Skeleton height={180} className="rounded-card" />;

  // Inside the Change focus dialog the list sits on the dialog's own surface: no card inside a card.
  const frame = (children: ReactNode) =>
    onDone ? <div className="border-y border-line-1 [&>div]:px-0 [&>ol_a]:px-0 [&>ul>li]:px-0">{children}</div> : <Card flush>{children}</Card>;
  const make = (c: FocusChoice, primary: boolean) => (
    <Button variant={primary ? "primary" : "secondary"} loading={pending} onClick={() => setFocus(c, { onDone })}>
      Make this my focus
    </Button>
  );

  if (!fromBall && !fromEye) {
    return frame(
      <>
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 max-w-[62ch]">
            <h3 className="text-lg font-medium text-ink-1">Start with Learn the action</h3>
            <p className="mt-1 text-base text-ink-2">
              Nothing on your latest ball clearly needs work, and your eye has not marked anything as Needs work. Read a lesson, then choose the part you want to practise.
            </p>
          </div>
          {onDone ? (
            <LinkButton href={href.learn()} variant="secondary" className="shrink-0">
              Learn the action
            </LinkButton>
          ) : (
            <LinkButton href={href.learn()} variant="primary" className="shrink-0">
              Learn the action
            </LinkButton>
          )}
        </div>
        <ol className="divide-y divide-line-1 border-t border-line-1">
          {phases.map((ph) => (
            <li key={ph.id}>
              <a href={href.lesson(ph.id)} className="group flex items-center gap-4 px-5 py-3 transition-colors duration-fast ease-std hover:bg-surface-4" data-focus-inset>
                <span className="w-6 shrink-0 text-label text-ink-3">{String(ph.order).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base text-ink-1">{ph.title}</span>
                  <span className="block text-sm text-ink-3">{ph.summary}</span>
                </span>
                <ArrowRight size={16} strokeWidth={1.5} className="shrink-0 text-ink-3 group-hover:text-ink-1" aria-hidden />
              </a>
            </li>
          ))}
        </ol>
      </>
    );
  }

  return frame(
    <>
      <ul className="divide-y divide-line-1">
        {fromBall ? (
          <Choice
            eyebrow={latest?.is_sample ? "From the sample ball" : "From your latest ball"}
            title={fromBall.checkpoint.title}
            detail={
              <>
                <StatusBadge status={fromBall.status} size="sm" className="mt-2" />
                <p className="mt-2 text-base text-ink-2">{fromBall.sentence}</p>
              </>
            }
            actions={
              <>
                {make(
                  {
                    checkpoint: fromBall.checkpoint,
                    source: "measured",
                    metricKey: fromBall.metric?.key,
                    deliveryId: own.has(review.data!.delivery_id) ? review.data!.delivery_id : null,
                    frame: fromBall.moment.frame_idx,
                  },
                  !onDone
                )}
                <LinkButton href={href.ball(review.data!.delivery_id, { check: fromBall.checkpoint.id })} variant="ghost">
                  See it on the ball
                </LinkButton>
              </>
            }
          />
        ) : null}
        {fromEye ? (
          <Choice
            eyebrow="From your eye"
            title={fromEye.cp.title}
            detail={
              <p className="mt-2 text-base text-ink-2">
                You marked this &ldquo;{EYE_ANSWER_LABEL.needs_work}&rdquo;
                {fromEye.label ? ` on ${fromEye.label}` : ""}. That is your own view, not a measurement.
              </p>
            }
            actions={
              <>
                {make({ checkpoint: fromEye.cp, source: "self", deliveryId: own.has(fromEye.deliveryId) ? fromEye.deliveryId : null }, !onDone && !fromBall)}
                <LinkButton href={href.lesson(fromEye.cp.phase_id)} variant="ghost">
                  Open the lesson
                </LinkButton>
              </>
            }
          />
        ) : null}
        <Choice
          eyebrow="Browse"
          title="Learn the action"
          detail={<p className="mt-2 text-base text-ink-2">Six short lessons. Pick the part you want to work on.</p>}
          actions={
            <LinkButton href={href.learn()} variant="secondary">
              Learn the action
            </LinkButton>
          }
        />
      </ul>
    </>
  );
}

function Choice({ eyebrow, title, detail, actions }: { eyebrow: string; title: string; detail: ReactNode; actions: ReactNode }) {
  return (
    <li className="flex flex-col gap-4 p-5 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0 max-w-[62ch]">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h3 className="mt-2 text-lg font-medium text-ink-1">{title}</h3>
        {detail}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </li>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Your focus
// ─────────────────────────────────────────────────────────────────────────────

function FocusCard({
  bowler,
  plan,
  guide,
  cp,
  dict,
  progress,
  sampleBowler,
}: {
  bowler: BowlerSummary;
  plan: PlanResponse;
  guide: ActionGuide;
  cp: GuideCheckpoint | null;
  dict: Map<string, MetricDictionaryEntry>;
  progress: ProgressResponse | undefined;
  sampleBowler: boolean;
}) {
  const f = plan.focus!;
  const [changing, setChanging] = useState(false);
  const { clearFocus, pending } = useSetFocus(bowler.id);
  const d = dict.get(f.metric_key);
  const title = cp?.title ?? d?.plain_label ?? d?.label ?? f.metric_key.replace(/_/g, " ");
  const latest = cp ? guide.latest[cp.id] : undefined;
  const phase = cp ? guide.phases.find((ph) => ph.id === cp.phase_id) : undefined;
  const balls = new Map((progress?.deliveries ?? []).map((x) => [x.id, x]));
  const focusBall = (f.delivery_id ? balls.get(f.delivery_id) : undefined) ?? null;
  // "Yours": the bowler's own balls. For the sample bowler that includes the sample balls (tagged as samples); for
  // anyone else a sample is never shown as their latest or linked as their ball.
  const mine = (b: { is_sample: boolean } | null | undefined) => !!b && (sampleBowler || !b.is_sample);
  const ownLatest = latest && latest.state !== "no_balls" && (sampleBowler || !latest.is_sample) ? latest : undefined;
  const seeBall = (mine(focusBall) ? focusBall!.id : null) ?? (ownLatest?.state === "measured" ? ownLatest.delivery_id : null);
  // The newest own measured point of the focus metric, when the guide's latest is a different measurement.
  const series = progress?.series.find((s) => s.metric_key === f.metric_key);
  const point = series?.points.find((pt) => pt.value !== null && mine(balls.get(pt.delivery_id))) ?? null;
  const guideMatches = ownLatest?.state === "measured" && ownLatest.metric?.key === f.metric_key;
  const shownIsSample = guideMatches ? ownLatest!.is_sample : point ? balls.get(point.delivery_id)?.is_sample === true : ownLatest?.is_sample === true;

  return (
    <Card as="section" aria-labelledby="focus-title" className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Eyebrow>Your focus</Eyebrow>
            <Tag>{focusSourceLabel(f, guide)}</Tag>
          </div>
          <h2 id="focus-title" className="mt-3 text-headline text-ink-1">
            {title}
          </h2>
          <p className="mt-2 text-sm text-ink-3">
            Chosen {formatDate(f.set_at)}
            {focusBall ? ` from ${focusBall.label || "a ball"}` : ""}
            {phase ? (
              <>
                {". Part of "}
                <a href={href.lesson(phase.id)} className="text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink-1">
                  {phase.title}
                </a>
              </>
            ) : null}
            .
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {seeBall ? (
            <LinkButton href={href.ball(seeBall, cp ? { check: cp.id } : { t: f.frame ?? undefined })} variant="primary">
              See it on your ball
            </LinkButton>
          ) : null}
          <Button variant="secondary" onClick={() => setChanging(true)}>
            Change focus
          </Button>
        </div>
      </div>

      <div className="grid gap-6 border-t border-line-1 pt-6 md:grid-cols-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-label text-ink-3">Your latest</h3>
            {shownIsSample ? <Tag tone="sample">Sample ball</Tag> : null}
          </div>
          <div className="mt-3">
            {guideMatches ? (
              <CheckpointValue metric={ownLatest!.metric} status={ownLatest!.status} sentence={ownLatest!.sentence} />
            ) : point ? (
              <div className="flex flex-col gap-2">
                <MetricValue variant="row" metric={{ value: point.value, ci_low: point.ci_low, ci_high: point.ci_high, unit: series!.unit }} label={formatDate(point.created_at)} />
                {point.verdict ? <StatusBadge status={point.verdict.status} reason={point.verdict.reason} size="sm" className="self-start" /> : null}
              </div>
            ) : ownLatest ? (
              <CheckpointValue metric={null} status={null} sentence={ownLatest.sentence} unlock={ownLatest.unlock} size="md" />
            ) : (
              <div className="flex flex-col items-start gap-3">
                <p className="text-base text-ink-2">No ball of your own has measured this yet.</p>
                <LinkButton href={href.capture()} variant="secondary" size="sm">
                  Analyse a ball
                </LinkButton>
              </div>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="text-label text-ink-3">Why it matters</h3>
          <p className="mt-3 text-base text-ink-2">{cp ? firstSentence(cp.why) : d?.definition ?? ""}</p>
          {cp ? (
            <a href={href.lesson(cp.phase_id)} className="mt-2 inline-flex min-h-target items-center gap-1 text-base text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1">
              Open the lesson
              <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
            </a>
          ) : null}
        </div>
      </div>

      <Dialog
        open={changing}
        onClose={() => setChanging(false)}
        title="Change your focus"
        description="Pick something else to work on, or clear the focus and choose later."
        size="lg"
        footer={
          <Button variant="danger" loading={pending} onClick={() => clearFocus(plan, { onDone: () => setChanging(false) })}>
            Clear the focus
          </Button>
        }
      >
        <ChangeFocusBody bowler={bowler} guide={guide} exclude={cp?.id ?? null} onDone={() => setChanging(false)} />
      </Dialog>
    </Card>
  );
}

function ChangeFocusBody({ bowler, guide, exclude, onDone }: { bowler: BowlerSummary; guide: ActionGuide; exclude: string | null; onDone: () => void }) {
  const progress = useProgress(bowler.id, { limit: 500 });
  return <PickFocus bowler={bowler} guide={guide} deliveries={progress.data?.deliveries ?? []} exclude={exclude} onDone={onDone} />;
}

// ─────────────────────────────────────────────────────────────────────────────
// Practise: the drill ladder
// ─────────────────────────────────────────────────────────────────────────────

function Practise({
  bowlerId,
  plan,
  cp,
  ladder,
  assigned,
  onAdd,
  adding,
}: {
  bowlerId: string;
  plan: PlanResponse;
  cp: GuideCheckpoint | null;
  ladder: Drill[];
  assigned: Set<string>;
  onAdd: (d: Drill) => void;
  adding: boolean;
}) {
  const current = ladder.find((d) => assigned.has(d.id)) ?? ladder[0] ?? null;
  return (
    <Section id="practise" title="Practise" description="Start at the lowest level. Move up when you can do what its Move on when line says.">
      {ladder.length ? (
        <Card flush>
          <ol className="divide-y divide-line-1">
            {ladder.map((d) => {
              const isCurrent = d.id === current?.id;
              const week = weekPractice(plan.logs, d.id);
              return (
                <li key={d.id} className="relative flex min-h-[44px] items-start gap-3 p-4 sm:gap-4">
                  <span className={cx("hidden w-16 shrink-0 pt-0.5 text-label sm:block", isCurrent ? "text-ink-1" : "text-ink-3")}>{LEVEL_LABEL[d.level]}</span>
                  <div className="min-w-0 flex-1">
                    <span className={cx("mb-1 block text-label sm:hidden", isCurrent ? "text-ink-1" : "text-ink-3")}>{LEVEL_LABEL[d.level]}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      {/* The whole row opens the drill (a 44 px target on touch); the buttons sit above that layer. */}
                      <a
                        href={href.drill(d.id)}
                        className="text-base font-medium text-ink-1 after:absolute after:inset-0 after:content-[''] hover:underline hover:underline-offset-4"
                      >
                        {d.title}
                      </a>
                      {isCurrent ? <Tag tone="accent">This week</Tag> : null}
                    </div>
                    <p className="mt-0.5 text-sm text-ink-3">{d.steps[0]}</p>
                    {isCurrent ? (
                      <div className="relative z-10 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                        <DoneToday bowlerId={bowlerId} drill={d} logs={plan.logs} />
                        {!assigned.has(d.id) ? (
                          <Button size="sm" variant="ghost" loading={adding} onClick={() => onAdd(d)}>
                            Add to this week
                          </Button>
                        ) : null}
                        <span className="text-sm text-ink-2">{week.text}.</span>
                      </div>
                    ) : null}
                  </div>
                  <LinkButton href={href.drill(d.id)} size="sm" variant={isCurrent ? "secondary" : "ghost"} className="relative z-10 shrink-0 self-start" tabIndex={-1} aria-hidden>
                    Open
                  </LinkButton>
                </li>
              );
            })}
          </ol>
        </Card>
      ) : (
        <Card>
          <h3 className="text-lg font-medium text-ink-1">No drill for this one yet</h3>
          <p className="mt-1 text-base text-ink-2">
            The library has no drill aimed at this part of the action. Read its lesson for what to look for, and use the general drills to warm up.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {cp ? (
              <LinkButton href={href.lesson(cp.phase_id)} variant="secondary">
                Open the lesson
              </LinkButton>
            ) : null}
            <LinkButton href={href.drills({ lesson: "general" })} variant="ghost">
              General drills
            </LinkButton>
          </div>
        </Card>
      )}
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Retest
// ─────────────────────────────────────────────────────────────────────────────

function Retest({
  bowlerId,
  plan,
  cp,
  progress,
  sampleBowler,
  unit,
}: {
  bowlerId: string;
  plan: PlanResponse;
  cp: GuideCheckpoint | null;
  progress: ProgressResponse | undefined;
  sampleBowler: boolean;
  unit: string;
}) {
  const f = plan.focus!;
  const update = useUpdatePlan(bowlerId);
  const [pick, setPick] = useState("");
  const [due, setDue] = useState(f.retest_due ?? "");
  const sentDue = useRef<string | null>(null);
  const [syncedDue, setSyncedDue] = useState(f.retest_due);
  if (syncedDue !== f.retest_due) {
    setSyncedDue(f.retest_due);
    setDue(f.retest_due ?? "");
  }
  const focusBall = progress?.deliveries.find((x) => x.id === f.delivery_id) ?? null;
  // Film from where the focus ball was filmed; a focus without a ball uses the checkpoint's best view.
  const view = focusBall?.view ?? cp?.best_views[0] ?? null;
  const overdue = f.retest_due !== null && f.retest_due < isoLocalDate();
  const series = progress?.series.find((s) => s.metric_key === f.metric_key);
  const valueOn = (id: string | null | undefined) => (id ? series?.points.find((pt) => pt.delivery_id === id) ?? null : null);
  const options = (progress?.deliveries ?? []).filter(
    (x) => x.id !== f.delivery_id && (sampleBowler || !x.is_sample) && focusBall && x.view === focusBall.view && x.created_at >= focusBall.created_at
  );
  const retestBall = plan.retest ? progress?.deliveries.find((x) => x.id === plan.retest!.delivery_id) ?? null : null;

  /** Commit on blur or Enter (a date input fires change per typed segment). Only the date is sent. A commit is never
   * skipped because another save is running; the ref only stops blur after Enter sending the same date twice. */
  const commitDue = () => {
    if (due === (f.retest_due ?? "") || due === sentDue.current) return;
    sentDue.current = due;
    update.mutate(
      { focus: { metric_key: f.metric_key, retest_due: due || null } },
      {
        onSettled: () => {
          sentDue.current = null;
        },
        onError: (err) => {
          setDue(f.retest_due ?? "");
          toast({ title: "Could not change the date", description: errorMessage(err), tone: "error" });
        },
      }
    );
  };

  const before = valueOn(f.delivery_id);
  const after = valueOn(plan.retest?.delivery_id);

  return (
    <Card as="section" aria-labelledby="retest-title" className="flex flex-col gap-4">
      <div>
        <h2 id="retest-title" className="text-title text-ink-1">
          Retest
        </h2>
        <p className="mt-1 text-base text-ink-2">
          {focusBall ? "Film again from the same spot" : "Film a ball"}
          {view ? ` (${VIEW_LABEL[view]})` : ""}
          {overdue ? ". It is due now." : f.retest_due ? ` by ${formatDateLong(f.retest_due)}.` : "."}
        </p>
      </div>
      <Input
        label="Retest by"
        type="date"
        value={due}
        min={isoLocalDate()}
        onChange={(e) => setDue(e.target.value)}
        onBlur={commitDue}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitDue();
        }}
        containerClassName="w-44"
      />
      {plan.retest ? (
        <div className="flex flex-col gap-3 border-t border-line-1 pt-4">
          <div className="grid grid-cols-2 gap-4">
            {before && before.value !== null ? (
              <MetricValue variant="row" metric={{ value: before.value, ci_low: before.ci_low, ci_high: before.ci_high, unit }} label="Before" />
            ) : (
              <p className="text-sm text-ink-3">Before: not measured.</p>
            )}
            {after && after.value !== null ? (
              <MetricValue variant="row" metric={{ value: after.value, ci_low: after.ci_low, ci_high: after.ci_high, unit }} label="After" />
            ) : (
              <p className="text-sm text-ink-3">After: not measured.</p>
            )}
          </div>
          <ChangeBadge change={plan.retest.change} unit={unit} className="self-start" />
          <p className="text-sm text-ink-3">
            After is{" "}
            <a href={href.ball(plan.retest.delivery_id)} className="text-ink-1 underline decoration-line-2 underline-offset-4">
              {retestBall?.label || "the retest ball"}
            </a>
            {retestBall ? `, ${formatDate(retestBall.created_at)}` : ""}.
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                { retest_delivery_id: null },
                { onError: (e) => toast({ title: "Could not clear the retest ball", description: errorMessage(e), tone: "error" }) }
              )
            }
          >
            Pick a different ball
          </Button>
        </div>
      ) : f.delivery_id && options.length ? (
        <div className="flex flex-col gap-2 border-t border-line-1 pt-4">
          <p className="text-sm text-ink-2">A newer ball from the same spot is ready. Compare it with the ball the focus started from.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Select
              label="Newer ball"
              placeholder="Pick a ball"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              options={options.map((o) => ({ value: o.id, label: `${o.label || "Ball"}, ${formatDate(o.created_at)}` }))}
              containerClassName="min-w-0 flex-1"
            />
            <Button
              variant="secondary"
              disabled={!pick}
              loading={update.isPending}
              onClick={() =>
                update.mutate(
                  { retest_delivery_id: pick },
                  {
                    onSuccess: () => toast({ title: "Retest compared", tone: "success" }),
                    onError: (e) => toast({ title: "Could not compare the retest", description: errorMessage(e), tone: "error" }),
                  }
                )
              }
            >
              Compare
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2 border-t border-line-1 pt-4">
          <p className="text-sm text-ink-2">
            {f.delivery_id
              ? "When you film a new ball from the same spot, it shows up here to compare."
              : "This focus did not start from one of your balls. Film a ball, then make this your focus from its review, so the next ball can be compared with it."}
          </p>
          <LinkButton href={href.capture()} variant="secondary" size="sm" icon={<Video size={14} strokeWidth={1.5} />}>
            {view ? `Film ${viewTitle(view).toLowerCase()}` : "Analyse a ball"}
          </LinkButton>
        </div>
      )}
    </Card>
  );
}
