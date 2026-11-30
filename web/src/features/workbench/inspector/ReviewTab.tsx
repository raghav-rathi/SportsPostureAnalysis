/**
 * Review tab (v7 spec 5.2): the guided lesson for one ball from `GET /api/deliveries/{id}/review`.
 * "At a glance", then one step per moment of the action (the review's checkpoints grouped by phase, in phase
 * order), then "What next". The URL carries `step=<phase id>` (or `next`) and `check=<checkpoint id>`; a link with
 * only `check` opens its moment. N and P move between steps. Entering a moment seeks the video there and pauses;
 * opening a checkpoint sets the stage focus (its joints and the one label for its number). An unusable ball shows
 * the refusal and the backend's refilm card instead of steps; seeing either "What next" or that card marks the
 * review done.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Crosshair } from "lucide-react";
import { href, setQuery, useLocation } from "../../../app/router";
import { errorMessage } from "../../../lib/api";
import { useCurrentBowler } from "../../../lib/bowler";
import { useKeymap } from "../../../lib/keymap";
import { usePlaybackControls } from "../../../lib/playback";
import { useGuide, usePlan, useReview, useReviewDone, useUpdatePlan } from "../../../lib/queries";
import type { BallReview, GuidePhase, GuidePhaseId, ReviewStep, VerdictStatus } from "../../../lib/types";
import { Button, Disclosure, ErrorState, Eyebrow, LinkButton, STATUS_STYLE, Skeleton, StatusBadge, Tag, cx, toast } from "../../../ui";
import { ActionFigure } from "../../shared/ActionFigure";
import { CheckpointValue } from "../../shared/CheckpointValue";
import { EYE_ANSWER_LABEL, EyeCheck } from "../../shared/EyeCheck";
import { useWorkbenchActions } from "../actions";
import { SMPL24 } from "../stage/skeleton";
import { UnusablePanel } from "../stage/UnusablePanel";
import { useWorkbench, type WorkbenchFocus } from "../WorkbenchContext";
import { CaptureDetails, FpsBlock } from "./CaptureDetails";
import { ReadAloud } from "./ReadAloud";

const PHASE_ORDER: GuidePhaseId[] = ["runup", "back_foot", "front_foot", "release", "follow_through", "rhythm"];

interface Moment {
  id: GuidePhaseId;
  title: string;
  steps: ReviewStep[];
}

type StepKey = "glance" | GuidePhaseId | "next";

function momentsOf(review: BallReview): Moment[] {
  const by = new Map<GuidePhaseId, Moment>();
  for (const s of review.steps) {
    const m = by.get(s.phase.id) ?? { id: s.phase.id, title: s.phase.title, steps: [] };
    m.steps.push(s);
    by.set(s.phase.id, m);
  }
  return [...by.values()].sort((a, b) => PHASE_ORDER.indexOf(a.id) - PHASE_ORDER.indexOf(b.id));
}

function isMeasuredStep(s: ReviewStep): boolean {
  return s.state === "measured" && !!s.metric && !s.metric.suppressed;
}

/** The stage focus for one checkpoint: its metric's joints (or the guide's), its moment, and its number's label. */
function focusFor(s: ReviewStep): WorkbenchFocus {
  const joints = s.metric?.joints?.length ? s.metric.joints : s.checkpoint.highlight_joints.map((i) => SMPL24[i]).filter((j): j is (typeof SMPL24)[number] => !!j);
  return {
    joints: [...joints],
    caption: s.checkpoint.title,
    frame: s.moment.frame_idx,
    metricKey: isMeasuredStep(s) ? s.metric!.key : undefined,
  };
}

export function ReviewTab() {
  const wb = useWorkbench();
  const q = useReview(wb.id);
  if (q.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton width={160} height={16} />
        <Skeleton height={56} />
        <Skeleton height={20} />
        <Skeleton height={120} />
      </div>
    );
  }
  if (q.isError) return <ErrorState error={q.error} compact onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  if (!q.data.usable || !wb.usable) return <UnusableReview review={q.data} />;
  return <Lesson review={q.data} />;
}

/** Stamps `reviewed_at` once when `seen` turns true, so Home's next step moves on. A failed call retries next time. */
function useMarkReviewed(review: BallReview, seen: boolean) {
  const done = useReviewDone(review.delivery_id);
  const marked = useRef(false);
  const { mutate } = done;
  useEffect(() => {
    if (!seen || review.reviewed_at || marked.current) return;
    marked.current = true;
    mutate(undefined, {
      onError: () => {
        marked.current = false;
      },
    });
  }, [seen, review.reviewed_at, mutate]);
}

function UnusableReview({ review }: { review: BallReview }) {
  const { detail } = useWorkbench();
  const { retrack } = useWorkbenchActions();
  useMarkReviewed(review, true);
  return (
    <div className="flex flex-col gap-8 pb-10">
      <UnusablePanel detail={detail} onRetrack={retrack ?? undefined} />
      {/* A clip that only waits for its frame rate has its next step in the panel above. */}
      {review.next.kind === "set_fps" ? null : (
        <section aria-labelledby="unusable-next" className="flex flex-col gap-3 border-t border-line-1 pt-6">
          <Eyebrow strong>What next</Eyebrow>
          <h2 id="unusable-next" className="text-title text-ink-1">
            {review.next.title}
          </h2>
          <p className="text-base text-ink-2">{review.next.body}</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton href={href.capture()} variant="secondary" size="sm">
              Film it again
            </LinkButton>
            <LinkButton href={href.learn()} variant="secondary" size="sm" iconAfter={<ArrowRight size={16} strokeWidth={1.5} />}>
              Learn what to look for
            </LinkButton>
          </div>
        </section>
      )}
    </div>
  );
}

function Lesson({ review }: { review: BallReview }) {
  const wb = useWorkbench();
  const controls = usePlaybackControls();
  const { checking } = useWorkbenchActions();
  const { query } = useLocation();
  const moments = useMemo(() => momentsOf(review), [review]);
  const keys: StepKey[] = useMemo(() => ["glance", ...moments.map((m) => m.id), "next"], [moments]);
  // Only the figures are needed: the static guide, shared and cached for good.
  const guide = useGuide(null, wb.arm);

  const stepRaw = query.get("step");
  const checkRaw = query.get("check");
  const checkStep = checkRaw ? review.steps.find((s) => s.checkpoint.id === checkRaw) ?? null : null;
  const current: StepKey = checkStep
    ? checkStep.phase.id
    : stepRaw === "next"
      ? "next"
      : moments.some((m) => m.id === stepRaw)
        ? (stepRaw as GuidePhaseId)
        : "glance";
  const index = keys.indexOf(current);
  const moment = moments.find((m) => m.id === current) ?? null;

  const go = useCallback((key: StepKey) => setQuery({ step: key === "glance" ? null : key, check: null }), []);
  const next = index < keys.length - 1 ? () => go(keys[index + 1]) : null;
  const prev = index > 0 ? () => go(keys[index - 1]) : null;

  // N and P work anywhere on the page, also right after pressing a button in the lesson (Evidence, See it). They stay
  // quiet while typing and behind any dialog or sheet that does not hold the lesson itself (the tablet inspector
  // is a sheet, so it counts as holding it).
  const rootRef = useRef<HTMLDivElement>(null);
  const allowed = () => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && (el.isContentEditable || el.matches("input, textarea, select"))) return false;
    const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    const top = modals[modals.length - 1];
    return !top || (!!rootRef.current && top.contains(rootRef.current));
  };
  useKeymap([
    { keys: "n", description: "Next review step", group: "Review", global: true, when: () => !!next && allowed(), run: () => next?.() },
    { keys: "p", description: "Previous review step", group: "Review", global: true, when: () => !!prev && allowed(), run: () => prev?.() },
  ]);

  // The open checkpoint: the one in the URL, else the first measured one of the moment.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(false), [current]);
  const openStep = moment
    ? checkStep && checkStep.phase.id === moment.id
      ? checkStep
      : collapsed
        ? null
        : moment.steps.find(isMeasuredStep) ?? moment.steps[0]
    : null;

  // Entering a moment seeks there and pauses; opening a checkpoint focuses it. Other steps clear the focus.
  const { setFocus } = wb;
  const lastStep = useRef<StepKey | null>(null);
  const openId = openStep?.checkpoint.id ?? null;
  useEffect(() => {
    const entered = lastStep.current !== current;
    lastStep.current = current;
    if (!moment) {
      if (entered) setFocus(null);
      return;
    }
    const s = openStep ?? moment.steps[0];
    const frame = s?.moment.frame_idx ?? moment.steps.find((x) => x.moment.frame_idx !== null)?.moment.frame_idx ?? null;
    if (frame !== null && (entered || frame !== controls.frameRef.current)) controls.seek(frame);
    setFocus(openStep ? focusFor(openStep) : null);
    // openStep is derived from current and openId.
  }, [current, openId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reaching "What next" marks the review done.
  useMarkReviewed(review, current === "next");

  // Every step change lands on the new step's header: under the sticky player on phones, at the panel top elsewhere.
  const settled = useRef(false);
  useEffect(() => {
    if (!settled.current) {
      settled.current = true;
      return;
    }
    const el = rootRef.current;
    if (!el) return;
    const player = document.querySelector<HTMLElement>("[data-sticky-player]");
    if (player) {
      el.style.scrollMarginTop = `${Math.max(0, player.getBoundingClientRect().bottom) + 8}px`;
      el.scrollIntoView({ block: "start" });
    } else {
      const panel = el.closest<HTMLElement>('[role="tabpanel"]');
      if (panel) panel.scrollTop = 0;
    }
  }, [current]);

  const lead = review.summary.lead || review.summary.headline;
  const speech =
    current === "glance"
      ? [lead, review.summary.capture_line].join(" ")
      : current === "next"
        ? `${review.next.title}. ${review.next.body}`
        : moment
          ? [moment.title + ".", ...moment.steps.map((s) => `${s.checkpoint.title}. ${s.sentence}`)].join(" ")
          : "";

  const eyebrow =
    current === "glance" ? "At a glance" : current === "next" ? "What next" : `Step ${index} of ${moments.length} · ${moment?.title ?? ""}`;

  return (
    <div ref={rootRef} className={cx("flex flex-1 flex-col gap-6", current === "glance" && "pb-10")}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <Eyebrow strong>{eyebrow}</Eyebrow>
          <ReadAloud text={speech} />
        </div>
        <StepMarks keys={keys} moments={moments} current={current} />
      </div>

      {current === "glance" ? (
        <Glance review={review} lead={lead} onStart={() => go(keys[1])} />
      ) : current === "next" ? (
        <WhatNext review={review} onFirstMoment={() => go(keys[1])} />
      ) : moment ? (
        <MomentStep
          moment={moment}
          phase={guide.data?.phases.find((p) => p.id === moment.id) ?? null}
          open={openStep}
          onOpen={(s) => {
            setCollapsed(false);
            setQuery({ step: s.phase.id, check: s.checkpoint.id });
          }}
          onClose={() => {
            setCollapsed(true);
            setQuery({ step: moment.id, check: null });
          }}
        />
      ) : null}

      {current !== "glance" ? (
        <nav aria-label="Step navigation" className="sticky bottom-0 z-[1] -mx-4 mt-auto flex items-center justify-between gap-2 border-t border-line-1 bg-surface-1 px-4 py-3">
          <Button size="sm" variant="ghost" icon={<ArrowLeft size={16} strokeWidth={1.5} />} onClick={prev ?? undefined} disabled={!prev}>
            Back
          </Button>
          {next ? (
            <Button size="sm" variant={checking ? "secondary" : "primary"} iconAfter={<ArrowRight size={16} strokeWidth={1.5} />} onClick={next}>
              {keys[index + 1] === "next" ? "What next" : "Next"}
            </Button>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

/** Where you are in the review. Not buttons: Back and Next move you (fewer stops for keyboards and thumbs). */
function StepMarks({ keys, moments, current }: { keys: StepKey[]; moments: Moment[]; current: StepKey }) {
  const at = keys.indexOf(current);
  const name = (k: StepKey) => (k === "glance" ? "At a glance" : k === "next" ? "What next" : moments.find((m) => m.id === k)?.title ?? k);
  return (
    <div role="img" aria-label={`Part ${at + 1} of ${keys.length}: ${name(current)}`} className="flex h-6 items-center gap-1">
      {keys.map((k, i) => (
        <span
          key={k}
          aria-hidden
          title={name(k)}
          className={cx("block h-1 rounded-full transition-all duration-fast ease-std", k === current ? "w-6 bg-ink-1" : i < at ? "w-3 bg-ink-3" : "w-3 bg-line-2")}
        />
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

/** The status groups of the key, in the order a bowler reads them. Words and meanings come from the ui pill. */
const KEY_ORDER: VerdictStatus[] = ["strong", "on_track", "watch", "focus", "uncertain", "no_reference", "not_visible"];

function Glance({ review, lead, onStart }: { review: BallReview; lead: string; onStart: () => void }) {
  const { checkMoments, checking } = useWorkbenchActions();
  const summary = review.summary;
  const rows = KEY_ORDER.filter((s) => (summary.counts[s] ?? 0) > 0);
  // The backend lead is a short first sentence plus one more: the first is the headline.
  const cut = lead.indexOf(". ");
  const head = cut > 0 ? lead.slice(0, cut + 1) : lead;
  const rest = cut > 0 ? lead.slice(cut + 2) : "";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-title text-ink-1">{head}</h2>
        {rest ? <p className="text-base text-ink-2">{rest}</p> : null}
      </div>
      {rows.length ? (
        <section aria-labelledby="glance-key" className="flex flex-col gap-2">
          <h3 id="glance-key" className="text-label text-ink-3">
            The checks on this ball
          </h3>
          <ul className="flex flex-col divide-y divide-line-1 border-y border-line-1">
            {rows.map((s) => (
              <li key={s} className="grid grid-cols-[1.25rem_8.5rem_1fr] items-start gap-x-2 py-2.5">
                <span className="tabular pt-0.5 text-right text-base text-ink-1">{summary.counts[s]}</span>
                <StatusBadge status={s} size="sm" className="justify-self-start" />
                <span className="pt-0.5 text-sm text-ink-2">{STATUS_STYLE[s].meaning}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="flex flex-col gap-1">
        <p className="text-sm text-ink-3">{summary.capture_line}</p>
        <Disclosure label="Capture details" contentClassName="pl-4">
          <CaptureDetails />
        </Disclosure>
      </div>
      <FpsBlock />
      <div className="flex flex-wrap items-center gap-2">
        {/* While "Check the moments" is open its buttons are the primary action. */}
        <Button variant={checking ? "secondary" : "primary"} iconAfter={<ArrowRight size={16} strokeWidth={1.5} />} onClick={onStart}>
          Start the review
        </Button>
        {checkMoments && !checking ? (
          <Button variant="ghost" onClick={checkMoments}>
            Check the moments
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function MomentStep({
  moment,
  phase,
  open,
  onOpen,
  onClose,
}: {
  moment: Moment;
  phase: GuidePhase | null;
  open: ReviewStep | null;
  onOpen: (s: ReviewStep) => void;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-title text-ink-1">{moment.title}</h2>
          {phase?.summary ? <p className="mt-1 text-sm text-ink-3">{phase.summary}</p> : null}
        </div>
        {phase ? (
          <div className="w-[72px] shrink-0 rounded-control bg-surface-2 shadow-card">
            <ActionFigure figure={phase.figure} highlight={open?.checkpoint.highlight_joints} label={`${moment.title}, reference figure`} />
          </div>
        ) : null}
      </div>
      <ul className="flex flex-col border-y border-line-1">
        {moment.steps.map((s) => (
          <CheckpointRow key={s.checkpoint.id} step={s} open={open?.checkpoint.id === s.checkpoint.id} onToggle={() => (open?.checkpoint.id === s.checkpoint.id ? onClose() : onOpen(s))} />
        ))}
      </ul>
    </div>
  );
}

function CheckpointRow({ step, open, onToggle }: { step: ReviewStep; open: boolean; onToggle: () => void }) {
  const wb = useWorkbench();
  const controls = usePlaybackControls();
  const measured = isMeasuredStep(step);
  const cp = step.checkpoint;
  const seeIt = () => {
    if (step.moment.frame_idx !== null) controls.seek(step.moment.frame_idx);
    wb.setFocus(focusFor(step));
  };
  const [firstDrill, ...moreDrills] = step.drills;
  // When the camera cannot settle a check, the row leads with what the user can do (look, then judge it), and
  // what the camera got comes after, smaller. A settled check keeps its number first.
  const settled = step.status !== "uncertain" && step.status !== "no_reference" && step.status !== "not_visible";
  const seeButton =
    step.moment.frame_idx !== null ? (
      <Button size="sm" variant="secondary" className="self-start" icon={<Crosshair size={16} strokeWidth={1.5} />} onClick={seeIt}>
        See it at {step.moment.label.toLowerCase()}
      </Button>
    ) : null;
  const lookFor = cp.look_for.length ? (
    <section aria-label="What to look for" className="flex flex-col gap-2">
      <h3 className="text-label text-ink-3">What to look for</h3>
      <ul className="flex flex-col gap-1.5">
        {cp.look_for.map((l) => (
          <li key={l} className="flex gap-2 text-base text-ink-2">
            <span aria-hidden className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-3" />
            {l}
          </li>
        ))}
      </ul>
    </section>
  ) : null;
  const eye = <EyeCheck deliveryId={wb.id} checkpointId={cp.id} question={cp.self_check_question} value={step.self_check} />;
  const camera = settled ? (
    <p className="text-base text-ink-2">{step.sentence}</p>
  ) : (
    <section aria-label="What the camera got" className="flex flex-col gap-1.5">
      <h3 className="text-label text-ink-3">What the camera got</h3>
      <p className="text-sm text-ink-3">{step.sentence}</p>
      {!measured && step.unlock ? <CheckpointValue metric={null} status={null} unlock={step.unlock} /> : null}
    </section>
  );
  return (
    <li className={cx("border-b border-line-1 last:border-b-0", open && "pb-5")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full flex-col gap-1.5 py-3 text-left transition-colors duration-fast ease-std hover:bg-surface-4/50"
        data-focus-inset
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-base text-ink-1">{cp.title}</span>
          <StatusBadge status={step.status} size="sm" className="shrink-0" />
        </span>
        {measured ? <CheckpointValue metric={step.metric} status={null} size="md" /> : null}
      </button>
      {open ? (
        <div className="flex flex-col gap-5">
          {settled ? (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm text-ink-3">{cp.one_liner}</p>
                {camera}
              </div>
              {seeButton}
              {lookFor}
              {eye}
            </>
          ) : (
            <>
              <p className="text-base text-ink-2">{cp.one_liner}</p>
              {seeButton}
              {lookFor}
              {eye}
              {camera}
            </>
          )}
          {firstDrill ? (
            <section aria-label="How to improve" className="flex flex-col gap-2">
              <h3 className="text-label text-ink-3">How to improve</h3>
              <a href={href.drill(firstDrill.id)} className="group flex items-center justify-between gap-3 rounded-control px-3 py-2.5 shadow-ghost hover:bg-surface-4">
                <span className="min-w-0">
                  <span className="block text-base text-ink-1">{firstDrill.title}</span>
                  <span className="text-label text-ink-3">Level {firstDrill.level} · {firstDrill.body_area}</span>
                </span>
                <ArrowRight size={16} strokeWidth={1.5} aria-hidden className="shrink-0 text-ink-3 group-hover:text-ink-1" />
              </a>
              {moreDrills.length ? (
                <Disclosure label={`More drills (${moreDrills.length})`}>
                  <ul className="flex flex-col gap-1">
                    {moreDrills.map((d) => (
                      <li key={d.id}>
                        <a href={href.drill(d.id)} className="inline-flex min-h-target items-center gap-2 text-base text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1">
                          {d.title}
                          <span className="text-label text-ink-3">Level {d.level}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              ) : null}
            </section>
          ) : null}
          <Disclosure label="Evidence" contentClassName="text-sm">
            <div className="flex flex-col gap-3">
              {step.detail ? <p>{step.detail}</p> : null}
              {cp.why ? <p>{cp.why}</p> : null}
              <p>
                <span className="text-label text-ink-3">{cp.evidence.strength === "convention" ? "Coaching practice" : `${cp.evidence.strength} evidence`}</span>
                <br />
                {cp.evidence.summary}
              </p>
              {cp.evidence.sources.length ? (
                <ul className="flex list-disc flex-col gap-1 pl-4 text-caption text-ink-3">
                  {cp.evidence.sources.map((src) => (
                    <li key={src}>{src}</li>
                  ))}
                </ul>
              ) : null}
              {step.supporting.length ? (
                <div className="flex flex-col gap-2 border-t border-line-1 pt-3">
                  <p className="text-label text-ink-3">Also measured here</p>
                  <ul className="flex flex-col gap-3">
                    {step.supporting.map((x) => (
                      <li key={x.key} className="flex flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-ink-1">{x.label}</span>
                          {x.value_text ? (
                            <span className="tabular text-ink-2">
                              {x.value_text}
                              {x.range_text ? ` (likely ${x.range_text})` : ""}
                            </span>
                          ) : null}
                          <StatusBadge status={x.status} size="sm" />
                        </span>
                        {x.sentence ? <span className="text-ink-3">{x.sentence}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </Disclosure>
        </div>
      ) : null}
    </li>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

interface FocusCandidate {
  step: ReviewStep;
  eye: boolean;
  verdict: boolean;
}

function WhatNext({ review, onFirstMoment }: { review: BallReview; onFirstMoment: () => void }) {
  const wb = useWorkbench();
  const active = useCurrentBowler();
  // A sample ball belongs to the sample bowler. Its focus goes to the bowler the user has chosen in the switcher,
  // as their own pick, without pointing at the sample ball. When the sample bowler is the chosen one, as before.
  const ballBowler = wb.detail.delivery.bowler_id ?? null;
  const forOther = !!wb.detail.delivery.is_sample && active.bowlerId !== ballBowler;
  const bowlerId = forOther ? active.bowlerId : ballBowler;
  const plan = usePlan(bowlerId);
  const update = useUpdatePlan(bowlerId ?? "");
  const [savedId, setSavedId] = useState<string | null>(null);
  const candidates = useMemo<FocusCandidate[]>(() => {
    const out: FocusCandidate[] = [];
    for (const s of review.steps) {
      const eye = s.self_check?.answer === "needs_work";
      const verdict = s.status === "focus" || s.status === "watch";
      if (eye || verdict) out.push({ step: s, eye, verdict });
    }
    // What the user marked first (it is their own call), then the measured verdicts, Focus before Watch.
    const rank = (c: FocusCandidate) => (c.eye ? 0 : c.step.status === "focus" ? 1 : 2);
    return out.sort((a, b) => rank(a) - rank(b));
  }, [review.steps]);
  const currentFocus = plan.data?.focus?.checkpoint_id ?? null;
  const sample = !!wb.detail.delivery.is_sample;
  // The one filled button: on a sample ball, analysing a ball of your own; otherwise the first thing not yet
  // chosen, then filming a retest.
  const firstChoice =
    bowlerId && !sample ? candidates.find((c) => c.step.checkpoint.id !== currentFocus && c.step.checkpoint.id !== savedId)?.step.checkpoint.id ?? null : null;

  const choose = (c: FocusCandidate) => {
    if (!bowlerId) return;
    const s = c.step;
    update.mutate(
      {
        focus: forOther
          ? { ...(isMeasuredStep(s) ? { metric_key: s.metric!.key } : {}), checkpoint_id: s.checkpoint.id, source: "self" }
          : {
              ...(isMeasuredStep(s) ? { metric_key: s.metric!.key } : {}),
              checkpoint_id: s.checkpoint.id,
              source: c.verdict ? "measured" : "self",
              delivery_id: wb.id,
              frame: s.moment.frame_idx,
            },
      },
      {
        onSuccess: () => {
          setSavedId(s.checkpoint.id);
          toast({
            title: forOther && active.bowler ? `Focus saved for ${active.bowler.name}` : "Focus saved",
            description: s.checkpoint.title,
            tone: "success",
            action: { label: "Open the plan", href: href.improve() },
          });
        },
        onError: (err) => toast({ title: "Could not save the focus", description: errorMessage(err), tone: "error" }),
      }
    );
  };

  const linkClass = "inline-flex min-h-target items-center gap-1 text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-title text-ink-1">{review.next.title}</h2>
        <p className="text-base text-ink-2">{review.next.body}</p>
        <p className="flex flex-wrap gap-x-4">
          {review.next.drill_id ? (
            <a href={href.drill(review.next.drill_id)} className={linkClass}>
              Open this week's drill
              <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
            </a>
          ) : null}
          <a href={href.improve()} className={linkClass}>
            Open the plan
            <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
          </a>
        </p>
      </div>
      {candidates.length ? (
        <section aria-labelledby="wn-cands" className="flex flex-col gap-2">
          <h3 id="wn-cands" className="text-label text-ink-3">
            Pick one thing to work on
          </h3>
          <ul className="flex flex-col border-y border-line-1">
            {candidates.map((c) => {
              const id = c.step.checkpoint.id;
              const isFocus = currentFocus === id || savedId === id;
              return (
                <li key={id} className="flex flex-col gap-2 border-b border-line-1 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base text-ink-1">{c.step.checkpoint.title}</span>
                    {c.eye ? <Tag>Your eye: {EYE_ANSWER_LABEL.needs_work}</Tag> : null}
                    {c.verdict ? <StatusBadge status={c.step.status} size="sm" /> : null}
                  </div>
                  {isFocus ? (
                    <p className="text-sm text-ink-2">This is your focus.</p>
                  ) : bowlerId ? (
                    <>
                      {forOther && active.bowler ? <p className="text-sm text-ink-3">Sample ball. This sets the focus for {active.bowler.name}.</p> : null}
                      <Button
                        size="sm"
                        variant={id === firstChoice ? "primary" : "secondary"}
                        className="self-start"
                        loading={update.isPending && update.variables?.focus?.checkpoint_id === id}
                        disabled={update.isPending}
                        onClick={() => choose(c)}
                      >
                        Make this my focus
                      </Button>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <section aria-label="Nothing marked" className="flex flex-col gap-3">
          <p className="text-base text-ink-2">Nothing was marked. Go back and mark what you saw, or pick from the lessons.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<ArrowLeft size={16} strokeWidth={1.5} />} onClick={onFirstMoment}>
              Back to the first moment
            </Button>
            <LinkButton href={href.learn()} variant="secondary" size="sm">
              Learn the action
            </LinkButton>
          </div>
        </section>
      )}
      <div className="flex flex-wrap gap-2 border-t border-line-1 pt-4">
        {sample ? (
          <LinkButton href={href.capture()} variant="primary" size="sm">
            Analyse a ball of your own
          </LinkButton>
        ) : (
          <LinkButton href={href.capture()} variant={firstChoice ? "secondary" : "primary"} size="sm">
            Film a retest
          </LinkButton>
        )}
        <LinkButton href={href.compare({ a: wb.id })} variant="secondary" size="sm">
          Compare with another ball
        </LinkButton>
      </div>
    </div>
  );
}
