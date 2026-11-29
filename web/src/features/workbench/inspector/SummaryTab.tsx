/** Summary tab (spec 8.4.1): capture card, the one focus, key numbers, baseline, drill, copilot, read aloud. */
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, CircleAlert, CircleCheck, Crosshair, Dumbbell, TriangleAlert, Volume2, VolumeX } from "lucide-react";
import { href } from "../../../app/router";
import { formatMetric } from "../../../lib/format";
import { usePlaybackControls } from "../../../lib/playback";
import { useUnits, type Units } from "../../../lib/prefs";
import { useBaseline, useDrills } from "../../../lib/queries";
import { baselineInterval, hasInterval } from "../../../lib/stats";
import type { BaselineMetric, MetricEstimate } from "../../../lib/types";
import { VIEW_LABEL } from "../../../lib/vocabulary";
import { Button, ChangeBadge, ErrorState, LinkButton, MetricValue, Skeleton, ViewQuality, cx } from "../../../ui";
import { FpsPrompt, fpsQuestionOf } from "../../capture/shared/FpsPrompt";
import { useWorkbench } from "../WorkbenchContext";
import { Copilot } from "./Copilot";
import { captureSummary, closestCall, focusOf, keyMetrics, metricMap, unlockSectionFor, type FocusInfo } from "./model";
import { Block, Note } from "./parts";

export function SummaryTab() {
  const wb = useWorkbench();
  const { detail } = wb;
  const focus = useMemo(() => focusOf(detail), [detail]);
  const metrics = useMemo(() => metricMap(detail), [detail]);
  const keys = useMemo(() => keyMetrics(detail, focus?.metricKey ?? null), [detail, focus]);

  return (
    <div className="flex flex-col gap-8">
      <CaptureCard />
      <FocusBlock focus={focus} metric={focus?.metricKey ? metrics[focus.metricKey] ?? null : null} keys={keys} />
      <KeyNumbers metrics={keys} />
      <BaselineBlock />
      <DrillBlock focusKey={focus?.metricKey ?? null} drillId={focus?.drillId ?? null} hasFocus={!!focus} />
      <Copilot />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function CaptureCard() {
  const { detail, id } = useWorkbench();
  const cap = useMemo(() => captureSummary(detail), [detail]);
  const [manualFps, setManualFps] = useState(false);
  const fpsQuestion = fpsQuestionOf(detail.fact_sheet);
  const audit = detail.fact_sheet?.audit;
  // A rate read from the file's playback speed or the motion can hide slow motion the model did not spot (3x replays
  // in 25 or 30 fps files), so at 60 fps or less the user can always set it. A rate from the file's metadata is trusted.
  const canSetFps =
    !fpsQuestion && (audit?.fps_status === "container" || audit?.fps_status === "estimated") && (audit?.fps ?? Infinity) <= 60;
  const fpsPrompt = fpsQuestion ? (
    <FpsPrompt deliveryId={id} question={fpsQuestion} />
  ) : canSetFps && manualFps ? (
    <FpsPrompt
      deliveryId={id}
      question={{ message: "What frame rate was it filmed at?", choices: [60, 120, 240], likely: [], analysedAt: audit?.fps ?? null }}
    />
  ) : canSetFps ? (
    <button type="button" onClick={() => setManualFps(true)} className="self-start text-sm font-medium text-accent-line underline-offset-4 hover:underline">
      Filmed in slow motion? Set the frame rate
    </button>
  ) : null;
  if (!cap) {
    return (
      <Block title="Capture">
        {fpsPrompt}
        <Note>This ball has no capture check yet. It appears once the analysis finishes.</Note>
      </Block>
    );
  }
  const { check } = cap;
  const issues = check.checks.filter((c) => c.status !== "pass");
  const passes = check.checks.filter((c) => c.status === "pass");
  return (
    <section aria-labelledby="cap-h" className="card-surface flex flex-col gap-4 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="cap-h" className="text-lg text-ink-1">
            Capture
          </h3>
          <p className="text-sm text-ink-3">
            {[cap.viewLabel, cap.fpsLabel].filter(Boolean).join(" · ")}
          </p>
        </div>
        <ViewQuality grade={cap.grade} legend />
      </div>
      {fpsPrompt}
      <p className="text-base text-ink-1">
        This view measures{" "}
        <span className="tabular font-semibold">
          {check.measured} of {check.total}
        </span>{" "}
        checks.
      </p>
      {issues.length > 0 ? (
        <ul className="flex flex-col gap-2.5">
          {issues.map((c) => {
            const Icon = c.status === "fail" ? CircleAlert : TriangleAlert;
            return (
              <li key={c.id} className="flex items-start gap-2.5">
                <Icon size={16} strokeWidth={1.75} aria-hidden className={cx("mt-0.5 shrink-0", c.status === "fail" ? "text-negative" : "text-warning")} />
                <div className="min-w-0 text-sm">
                  <p className="text-ink-1">{c.label}</p>
                  {c.detail ? <p className="text-ink-3">{c.detail}</p> : null}
                  {c.fix ? <p className="text-ink-2">Fix: {c.fix}</p> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {passes.length > 0 ? (
        <p className="flex items-start gap-2 text-sm text-ink-3">
          <CircleCheck size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-positive" />
          {passes.map((c) => c.label).join(", ")}
        </p>
      ) : null}
      {check.unlocks.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-line-1 pt-3">
          <p className="text-label text-ink-3">Refilm to unlock</p>
          <ul className="flex flex-col gap-1.5">
            {check.unlocks.map((u, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="text-ink-2">
                  <span className="text-ink-1">{u.label}:</span> {u.how}
                </span>
                <a
                  href={href.filmGuide(unlockSectionFor(`${u.label} ${u.how}`))}
                  className="inline-flex min-h-target items-center gap-1 font-medium text-accent-line underline-offset-4 hover:underline"
                >
                  How to film it
                  <ArrowRight size={14} strokeWidth={1.75} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function speechText(focusText: string, metrics: MetricEstimate[], units: Units): string {
  const spoken = (s: string) =>
    s
      .replace(/°\/s/g, " degrees per second")
      .replace(/°/g, " degrees")
      .replace(/km\/h/g, "kilometres per hour")
      .replace(/m\/s/g, "metres per second")
      .replace(/(\d) ms\b/g, "$1 milliseconds")
      .replace(/(\d) m\b/g, "$1 metres")
      .replace(/(\d) cm\b/g, "$1 centimetres")
      .replace(/%/g, " percent")
      .replace(/-(\d)/g, "minus $1");
  const parts = [focusText];
  for (const m of metrics) {
    const t = formatMetric(m, units);
    if (t) parts.push(`${m.plain_label || m.label}: ${spoken(t.sentence)}.`);
  }
  return parts.join(" ");
}

function ReadAloud({ text }: { text: string }) {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => {
    if (supported) window.speechSynthesis.cancel();
  }, [supported]);
  if (!supported) return null;
  const toggle = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-GB";
    u.rate = 0.95;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  };
  return (
    <Button size="sm" variant="ghost" onClick={toggle} icon={speaking ? <VolumeX size={16} strokeWidth={1.75} /> : <Volume2 size={16} strokeWidth={1.75} />} aria-pressed={speaking}>
      {speaking ? "Stop reading" : "Read aloud"}
    </Button>
  );
}

const NO_FOCUS = "Nothing clearly needs work in what this view can measure.";

function FocusBlock({ focus, metric, keys }: { focus: FocusInfo | null; metric: MetricEstimate | null; keys: MetricEstimate[] }) {
  const wb = useWorkbench();
  const units = useUnits();
  const close = useMemo(() => closestCall(wb.detail), [wb.detail]);
  const focusText = focus ? `Your focus: ${focus.title}. ${focus.whatToTry}` : NO_FOCUS;
  const controls = usePlaybackControls();
  const seeIt = () => {
    if (focus?.metricKey && metric) wb.focusMetric(focus.metricKey);
    else if (focus?.frame !== null && focus?.frame !== undefined) {
      controls.seek(focus.frame);
      wb.setFocus({ joints: [], caption: focus.title, frame: focus.frame });
    }
  };
  return (
    <Block title="Your focus" aside={<ReadAloud text={speechText(focusText, keys, units)} />}>
      {focus ? (
        <div className="flex flex-col gap-3 rounded-card border border-status-focus/35 bg-status-focus/5 p-4">
          <div className="flex items-start gap-3">
            <Crosshair size={20} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-status-focus" />
            <div className="min-w-0">
              <p className="text-lg text-ink-1">{focus.title}</p>
              <p className="mt-1 text-base text-ink-2">{focus.explanation}</p>
            </div>
          </div>
          {focus.whatToTry ? <p className="text-base text-ink-1">Try this: {focus.whatToTry}</p> : null}
          {focus.metricKey || focus.frame !== null ? (
            <div>
              <Button size="sm" variant="secondary" onClick={seeIt} icon={<Crosshair size={16} strokeWidth={1.75} />}>
                See it
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-card border border-line-1 bg-surface-2 p-4">
          <p className="text-base text-ink-1">{NO_FOCUS}</p>
          {close ? (
            <p className="text-sm text-ink-3">
              Closest call: {close.title}. {close.whatToTry}
            </p>
          ) : null}
        </div>
      )}
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function KeyNumbers({ metrics }: { metrics: MetricEstimate[] }) {
  const wb = useWorkbench();
  if (metrics.length === 0) {
    return (
      <Block title="Key numbers">
        <Note>No measurement on this ball has a range narrow enough to show. The capture card says what to change.</Note>
      </Block>
    );
  }
  return (
    <Block title="Key numbers">
      <div className="grid grid-cols-2 gap-2">
        {metrics.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => wb.focusMetric(m.key)}
            aria-label={`${m.plain_label || m.label}: show this moment`}
            className={cx(
              "card-surface flex min-h-target flex-col p-3 text-left transition-colors duration-fast ease-std hover:border-line-3",
              wb.focus?.metricKey === m.key && "border-accent-line"
            )}
          >
            <MetricValue metric={m} variant="tile" />
          </button>
        ))}
      </div>
      <Note>Tap a number to jump to its moment.</Note>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function BaselineMini({ m }: { m: BaselineMetric }) {
  const base = baselineInterval(m.baseline.mean, m.baseline.se);
  const cur = m.this;
  const vals = [cur.ci_low, cur.ci_high, base.ci_low, base.ci_high].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (vals.length < 2) return null;
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = (hi - lo || 1) * 0.15;
  lo -= pad;
  hi += pad;
  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const row = (label: string, iv: { value: number | null | undefined; ci_low: number | null | undefined; ci_high: number | null | undefined }, strong: boolean) =>
    hasInterval(iv) ? (
      <div className="flex items-center gap-2">
        <span className="w-14 shrink-0 text-caption text-ink-3">{label}</span>
        <div className="relative h-4 flex-1">
          <div className="absolute inset-x-0 top-1/2 h-px bg-line-2" />
          <div
            className={cx("absolute top-1/2 h-2 -translate-y-1/2 rounded-full", strong ? "bg-accent-line/40" : "bg-ink-3/35")}
            style={{ left: `${pct(iv.ci_low)}%`, width: `${Math.max(1, pct(iv.ci_high) - pct(iv.ci_low))}%` }}
          />
          <div className={cx("absolute top-1/2 h-3 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full", strong ? "bg-ink-1" : "bg-ink-2")} style={{ left: `${pct(iv.value)}%` }} />
        </div>
      </div>
    ) : null;
  return (
    <div className="flex flex-col gap-1" aria-hidden="true">
      {row("This ball", cur, true)}
      {row("Baseline", base, false)}
    </div>
  );
}

function BaselineBlock() {
  const { id } = useWorkbench();
  const q = useBaseline(id);
  const units = useUnits();
  if (q.isLoading) {
    return (
      <Block title="Against your baseline">
        <Skeleton height={96} />
      </Block>
    );
  }
  if (q.isError) {
    return (
      <Block title="Against your baseline">
        <ErrorState error={q.error} compact onRetry={() => q.refetch()} retrying={q.isFetching} />
      </Block>
    );
  }
  const data = q.data!;
  const rows = data.metrics.filter((m) => hasInterval(m.this)).slice(0, 4);
  const viewWord = VIEW_LABEL[data.view] ?? "this view";
  return (
    <Block title="Against your baseline">
      {rows.length === 0 ? (
        <Note>{data.note || `No earlier usable balls filmed ${viewWord} yet. Film more balls from this camera position to build a baseline.`}</Note>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-2 min-[440px]:grid-cols-2">
            {rows.map((m) => {
              const t = formatMetric({ ...m.this, unit: m.unit }, units);
              return (
                <li key={m.key} className="card-surface flex min-w-0 flex-col gap-2 p-3">
                  <p className="truncate text-sm text-ink-2" title={m.label}>
                    {m.label}
                  </p>
                  {t ? <p className="tabular text-base text-ink-1">{t.sentence}</p> : null}
                  <BaselineMini m={m} />
                  <ChangeBadge change={m.change} unit={m.unit} size="sm" className="self-start" />
                </li>
              );
            })}
          </ul>
          <Note>
            Compared with the average of your last {data.n_used} usable {data.n_used === 1 ? "ball" : "balls"} filmed {viewWord}. Only balls from the same camera setup count, because a different view
            changes what can be measured and how precisely.
          </Note>
        </>
      )}
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function DrillBlock({ focusKey, drillId, hasFocus }: { focusKey: string | null; drillId: string | null; hasFocus: boolean }) {
  const { detail } = useWorkbench();
  const drills = useDrills();
  const storyDrill = detail.story?.drills[0] ?? null;
  const libDrill = useMemo(() => {
    const list = drills.data ?? [];
    return (drillId ? list.find((d) => d.id === drillId) : undefined) ?? (focusKey ? list.find((d) => !d.general && d.focus_metric_keys.includes(focusKey)) : undefined) ?? null;
  }, [drills.data, drillId, focusKey]);

  if (!hasFocus && !storyDrill) {
    return (
      <Block title="Drill">
        <Note>Drills are suggested only for a clear focus. This ball has none, so there is no drill to add.</Note>
      </Block>
    );
  }
  const title = libDrill?.title ?? storyDrill?.title;
  const id = libDrill?.id ?? storyDrill?.id;
  const why = storyDrill?.why_plain ?? libDrill?.cues[0] ?? "";
  const cue = storyDrill?.cue ?? libDrill?.cues[0] ?? null;
  if (!title || !id) {
    if (drills.isLoading) return <Skeleton height={72} />;
    return (
      <Block title="Drill">
        <Note>No drill in the library targets this focus yet.</Note>
      </Block>
    );
  }
  return (
    <Block title="Drill">
      <div className="card-surface flex items-start gap-3 p-4">
        <Dumbbell size={20} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-accent-line" />
        <div className="min-w-0 flex-1">
          <p className="text-lg text-ink-1">{title}</p>
          {why ? <p className="mt-1 text-sm text-ink-2">{why}</p> : null}
          {cue && cue !== why ? <p className="mt-1 text-sm text-ink-3">Cue: {cue}</p> : null}
          {libDrill?.exit_criterion ? <p className="mt-1 text-sm text-ink-3">Done when: {libDrill.exit_criterion}</p> : null}
          <LinkButton href={href.train({ drill: id })} size="sm" variant="secondary" className="mt-3" iconAfter={<ArrowRight size={16} strokeWidth={1.75} />}>
            Open drill
          </LinkButton>
        </div>
      </div>
    </Block>
  );
}
