/** Home blocks: the next step, the latest ball, the focus, this week, recent balls and the sample cards. */
import { ArrowRight } from "lucide-react";
import { href } from "../../app/router";
import type { CaptureMode } from "../../app/router";
import { formatCount, formatDate } from "../../lib/format";
import { useDrills, useGuide, useReview } from "../../lib/queries";
import type { BallCard, BowlingArm, NextStep, NextStepAction, PlanResponse, WorkloadResponse } from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Card, LinkButton, Skeleton, Steps, Tag, ViewQuality, cx } from "../../ui";
import { BallThumb, useMetricNames } from "../library/ballCards";
import { focusSourceLabel } from "../improve/guide";
import type { SamplePick } from "../../lib/samples";

/** The app link for a backend action (`route` names a router route, `params` its parameters). */
export function actionHref(a: NextStepAction): string {
  const p = a.params;
  switch (a.route) {
    case "ball":
      return p.id ? href.ball(p.id) : href.library();
    case "improve":
      return href.improve();
    case "learn":
      return p.phase ? href.lesson(p.phase) : href.learn();
    case "compare":
      return href.compare({ a: p.a, b: p.b });
    case "workload":
      return href.workload({ log: p.log === "true" });
    case "capture":
      return href.capture({ mode: p.mode as CaptureMode | undefined });
  }
}

/** "SIDE-ON · 240 FPS · 29 NOV" (the eyebrow style uppercases it). */
export function ballStamp(b: Pick<BallCard, "view" | "fps" | "created_at">): string {
  return [VIEW_LABEL[b.view], b.fps ? `${Math.round(b.fps)} fps` : null, formatDate(b.created_at)].filter(Boolean).join(" · ");
}

export function TextLink({ href: to, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={to} className={cx("inline-flex min-h-target items-center gap-1.5 text-base text-ink-1 underline-offset-4 hover:underline", className)}>
      {children}
      <ArrowRight size={16} strokeWidth={1.5} aria-hidden />
    </a>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The next step
// ─────────────────────────────────────────────────────────────────────────────

export function NextStepCard({ step }: { step: NextStep }) {
  // While pain is reported the step is to rest and get checked: no progress row, no practice prompt.
  const rest = step.kind === "rest";
  return (
    <Card as="section" inverted aria-labelledby="next-title" className="flex flex-col gap-6 p-6 md:p-8">
      {rest ? (
        <p className="text-label text-ink-3">Rest first</p>
      ) : (
        <Steps label="Where you are" steps={step.stages.map((s) => ({ id: s.id, label: s.label, done: s.done }))} current={step.stage} />
      )}
      <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0 max-w-2xl">
          <h2 id="next-title" className="text-headline text-ink-1">
            {step.title}
          </h2>
          <p className="mt-3 text-lg text-ink-2">{step.body}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2">
          <LinkButton href={actionHref(step.cta)} variant="primary" size="lg">
            {step.cta.label}
          </LinkButton>
          {step.secondary ? <TextLink href={actionHref(step.secondary)}>{step.secondary.label}</TextLink> : null}
        </div>
      </div>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Latest ball, your focus, this week
// ─────────────────────────────────────────────────────────────────────────────

function HomeCard({ id, title, children, footer }: { id: string; title: string; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <Card as="section" aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <h2 id={id} className="text-label text-ink-3">
        {title}
      </h2>
      <div className="flex min-w-0 flex-1 flex-col gap-3">{children}</div>
      <div>{footer}</div>
    </Card>
  );
}

export function LatestBallCard({ ball, sampleId }: { ball: BallCard | null; sampleId: string | null }) {
  const review = useReview(ball?.id);
  if (!ball) {
    // The next-step card above already offers "Analyse a ball", so this card points at a sample instead.
    return (
      <HomeCard id="latest-title" title="Latest ball" footer={sampleId ? <TextLink href={href.ball(sampleId)}>Open a sample ball</TextLink> : null}>
        <p className="text-title text-ink-1">No ball of your own yet</p>
        <p className="text-base text-ink-2">Film one ball side-on on your phone and its review shows here. Until then, a sample ball shows what a review looks like.</p>
      </HomeCard>
    );
  }
  const headline = ball.usable ? review.data?.summary.headline : ball.unusable_reason || "This clip could not be tracked well enough to measure.";
  return (
    <HomeCard id="latest-title" title="Latest ball" footer={<TextLink href={href.ball(ball.id)}>Open the review</TextLink>}>
      <a href={href.ball(ball.id)} className="block overflow-hidden rounded-card" tabIndex={-1} aria-hidden>
        <BallThumb src={ball.thumbnail_url} alt="" className="aspect-video w-full" eager />
      </a>
      <div className="min-w-0">
        <p className="truncate text-lg text-ink-1" title={ball.label}>
          {ball.label}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-label text-ink-3">{ballStamp(ball)}</span>
          <ViewQuality grade={ball.grade} />
        </div>
      </div>
      {headline ? <p className="text-base text-ink-2">{headline}</p> : review.isLoading ? <Skeleton lines={1} /> : null}
    </HomeCard>
  );
}

export function FocusCard({ plan, step, bowlerId, arm }: { plan: PlanResponse | undefined; step: NextStep | undefined; bowlerId: string; arm: BowlingArm }) {
  const names = useMetricNames();
  // The same guide query the Improve pages use, so the focus label matches the plan.
  const guide = useGuide(bowlerId, arm);
  const drills = useDrills();
  const focus = plan?.focus ?? null;
  const checkpoint = focus?.checkpoint_id ? guide.data?.checkpoints.find((c) => c.id === focus.checkpoint_id) : undefined;
  // No drill is suggested while pain is reported, and none until a focus is chosen.
  const drillId = !focus || step?.kind === "rest" ? null : (step?.drill_id ?? plan?.drills[0]?.drill_id ?? null);
  const drill = drillId ? drills.data?.find((d) => d.id === drillId) : undefined;
  return (
    <HomeCard
      id="focus-title"
      title="Your focus"
      footer={<TextLink href={href.improve()}>{focus ? "Open the plan" : "Pick one thing"}</TextLink>}
    >
      {focus ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 text-title text-ink-1">{checkpoint?.title ?? names(focus.metric_key)}</p>
            <Tag>{focusSourceLabel(focus, guide.data)}</Tag>
          </div>
          {checkpoint ? <p className="text-base text-ink-2">{checkpoint.one_liner}</p> : null}
        </>
      ) : (
        <>
          <p className="text-title text-ink-1">Not chosen yet</p>
          <p className="text-base text-ink-2">Choose one part of your action to work on. Your latest review can suggest one.</p>
        </>
      )}
      {drill ? (
        <div className="mt-auto border-t border-line-1 pt-3">
          <p className="text-label text-ink-3">This week&apos;s drill</p>
          <a href={href.drill(drill.id)} className="mt-1 block truncate text-base text-ink-1 underline-offset-4 hover:underline">
            {drill.title}
          </a>
        </div>
      ) : focus && step?.kind !== "rest" ? (
        <div className="mt-auto border-t border-line-1 pt-3">
          <p className="text-label text-ink-3">This week&apos;s drill</p>
          <p className="mt-1 text-base text-ink-2">None yet. The plan has the drills for this focus.</p>
        </div>
      ) : null}
    </HomeCard>
  );
}

export function WeekCard({ workload }: { workload: WorkloadResponse | undefined }) {
  const c = workload?.counts;
  const guidance = workload?.weekly_band?.label_plain ?? workload?.week_note;
  return (
    <HomeCard id="week-title" title="This week" footer={<TextLink href={href.workload({ log: true })}>Log today</TextLink>}>
      {!c ? (
        <Skeleton lines={3} />
      ) : (
        <>
          <div className="flex items-end gap-8">
            <p className="flex flex-col">
              <span className="text-headline text-ink-1 tabular">{formatCount(c.balls_7d)}</span>
              <span className="mt-1 text-sm text-ink-3">balls bowled</span>
            </p>
            <p className="flex flex-col">
              <span className="text-headline text-ink-1 tabular">
                {c.bowling_days_7d}
                {workload?.max_days_per_week ? <span className="text-ink-4"> of {workload.max_days_per_week}</span> : null}
              </span>
              <span className="mt-1 text-sm text-ink-3">bowling days</span>
            </p>
          </div>
          {guidance ? <p className="line-clamp-3 text-base text-ink-2">{guidance}</p> : null}
        </>
      )}
    </HomeCard>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Recent balls
// ─────────────────────────────────────────────────────────────────────────────

export function RecentBalls({ balls }: { balls: BallCard[] }) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" aria-label="Recent balls">
      {balls.map((b, i) => (
        <li key={b.id} className={cx("min-w-0", i === 3 && "sm:hidden lg:block", i === 4 && "hidden lg:block")}>
          <a href={href.ball(b.id)} className="group flex flex-col gap-2">
            <BallThumb src={b.thumbnail_url} alt="" className="aspect-[4/3] w-full rounded-card shadow-card transition-shadow duration-fast ease-std group-hover:shadow-hover" />
            <span className="truncate text-base text-ink-1 group-hover:underline">{b.label}</span>
            <span className="-mt-1 truncate text-label text-ink-3">{ballStamp(b)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Samples
// ─────────────────────────────────────────────────────────────────────────────

export function SampleCards({ picks, loading }: { picks: SamplePick[]; loading: boolean }) {
  if (loading) {
    return (
      <div className="grid gap-4 md:grid-cols-3" aria-hidden>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} height={260} className="rounded-card" />
        ))}
      </div>
    );
  }
  if (!picks.length) {
    return (
      <p className="text-base text-ink-2">
        The sample balls are not ready yet. They appear here once the studio has finished setting them up.
      </p>
    );
  }
  return (
    <ul className="grid gap-4 md:grid-cols-3">
      {picks.map(({ slot, title, body, ball }) => (
        <li key={slot} className="min-w-0">
          <Card flush interactive className="h-full overflow-hidden">
            <a href={href.ball(ball.card.id)} className="flex h-full flex-col">
              <BallThumb src={ball.frameUrl ?? ball.card.thumbnail_url} alt="" className="aspect-video w-full" />
              <div className="flex flex-1 flex-col gap-2 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Tag tone="sample">Sample</Tag>
                  <span className="text-label text-ink-3">{ball.kind === "real" ? "Real clip" : "Made by computer"}</span>
                </div>
                <h3 className="text-title text-ink-1">{title}</h3>
                <p className="text-base text-ink-2">{body}</p>
                <p className="mt-auto pt-2 text-label text-ink-3">{ballStamp(ball.card)}</p>
              </div>
            </a>
          </Card>
        </li>
      ))}
    </ul>
  );
}
