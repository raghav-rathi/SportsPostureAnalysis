/**
 * Numbers tab (v7 spec 5.2): "Key numbers" and "Against your usual" (the v6 Summary blocks), then every metric
 * by phase (the v6 Metrics tab). Each row: plain label, value with its range, the range bar and the backend's
 * status pill. View quality, method and sources sit behind the row's info popover.
 */
import { useMemo } from "react";
import { Info, Play, ShieldOff } from "lucide-react";
import { href } from "../../../app/router";
import { formatMetric } from "../../../lib/format";
import { dropSuperseded } from "../../../lib/metrics";
import { useUnits } from "../../../lib/prefs";
import { useBaseline, useDictionary } from "../../../lib/queries";
import { baselineInterval, hasInterval } from "../../../lib/stats";
import type { BaselineMetric, MetricDictionaryEntry, MetricEstimate } from "../../../lib/types";
import { ARM_LABEL, ICC_ELBOW_SENTENCE, VIEW_LABEL } from "../../../lib/vocabulary";
import { ChangeBadge, ErrorState, IconButton, IntervalBar, MetricValue, Popover, Skeleton, StatusBadge, ViewQuality, cx } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { focusOf, groupByPhase, isMeasured, keyMetrics, mergedMetrics, plainLabel, relLabel, unlockSectionFor } from "./model";
import { Block, Note } from "./parts";

export function NumbersTab() {
  const { detail, researchView } = useWorkbench();
  const dictQ = useDictionary();
  const dict = useMemo(() => {
    const map: Record<string, MetricDictionaryEntry> = {};
    for (const e of dictQ.data ?? []) map[e.key] = e;
    return map;
  }, [dictQ.data]);
  const keys = useMemo(() => keyMetrics(detail, focusOf(detail)?.metricKey ?? null, 6, dictQ.data), [detail, dictQ.data]);
  const groups = useMemo(
    () => groupByPhase(dropSuperseded(mergedMetrics(detail), dictQ.data, (m) => m.key, isMeasured), dict),
    [detail, dict, dictQ.data]
  );
  const measured = groups.reduce((n, g) => n + g.metrics.filter(isMeasured).length, 0);
  const total = groups.reduce((n, g) => n + g.metrics.length, 0);
  const floorSet = groups.reduce((n, g) => n + g.metrics.filter((m) => isMeasured(m) && floorDominates(m)).length, 0);

  return (
    <div className="flex flex-col gap-10">
      <KeyNumbers metrics={keys} />
      <BaselineBlock />
      <Block title="Every number">
        <div className="flex flex-col gap-2">
          <p className="text-sm text-ink-3">
            <span className="tabular text-ink-1">{measured}</span> of <span className="tabular">{total}</span> measured on this ball. Each range is where the true value likely sits.
          </p>
          {floorSet > 0 ? (
            <p className="text-sm text-ink-3">
              On <span className="tabular text-ink-1">{floorSet}</span> of them, most of the range is the known accuracy limit of phone video, not this clip.{" "}
              <a href={href.help("honesty")} className="text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1">
                Why
              </a>
            </p>
          ) : null}
        </div>
        {groups.map((g) => (
          <section key={g.phase} aria-labelledby={`ph-${g.phase}`} className="flex flex-col">
            <h4 id={`ph-${g.phase}`} className="sticky top-0 z-[1] -mx-1 bg-surface-1 px-1 py-2 text-label text-ink-3">
              {g.label}
            </h4>
            <ul className="flex flex-col divide-y divide-line-1">
              {g.metrics.map((m) => (
                <MetricRow key={m.key} m={m} entry={dict[m.key]} research={researchView} />
              ))}
            </ul>
          </section>
        ))}
        <section aria-label="Elbow legality" className="flex items-start gap-3 border-t border-line-1 pt-4">
          <ShieldOff size={16} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
          <p className="text-sm text-ink-2">{ICC_ELBOW_SENTENCE}</p>
        </section>
      </Block>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function KeyNumbers({ metrics }: { metrics: MetricEstimate[] }) {
  const wb = useWorkbench();
  if (metrics.length === 0) {
    return (
      <Block title="Key numbers">
        <Note>No measurement on this ball has a range narrow enough to show. "Capture details" in the Review tab says what to change when you film again.</Note>
      </Block>
    );
  }
  return (
    <Block title="Key numbers">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card bg-line-1 shadow-card">
        {metrics.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => wb.focusMetric(m.key)}
            aria-label={`${m.plain_label || m.label}: show this moment`}
            className={cx("flex min-h-target flex-col bg-surface-2 p-3 text-left transition-colors duration-fast ease-std hover:bg-surface-4", wb.focus?.metricKey === m.key && "bg-surface-4")}
          >
            <MetricValue metric={m} variant="tile" />
          </button>
        ))}
      </div>
      <Note>Tap a number to see its moment on the video.</Note>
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
        <span className="w-16 shrink-0 text-caption text-ink-3">{label}</span>
        <div className="relative h-4 flex-1">
          <div className="absolute inset-x-0 top-1/2 h-px bg-line-1" />
          <div
            className={cx("absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full", strong ? "bg-ink-1" : "bg-line-3")}
            style={{ left: `${pct(iv.ci_low)}%`, width: `${Math.max(1, pct(iv.ci_high) - pct(iv.ci_low))}%` }}
          />
          <div className="absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 bg-ink-1" style={{ left: `${pct(iv.value)}%` }} />
        </div>
      </div>
    ) : null;
  return (
    <div className="flex flex-col gap-1" aria-hidden="true">
      {row("This ball", cur, true)}
      {row("Your usual", base, false)}
    </div>
  );
}

function BaselineBlock() {
  const { id } = useWorkbench();
  const q = useBaseline(id);
  const units = useUnits();
  const title = "Against your usual";
  if (q.isLoading) {
    return (
      <Block title={title}>
        <Skeleton height={96} />
      </Block>
    );
  }
  if (q.isError) {
    return (
      <Block title={title}>
        <ErrorState error={q.error} compact onRetry={() => q.refetch()} retrying={q.isFetching} />
      </Block>
    );
  }
  const data = q.data!;
  const rows = data.metrics.filter((m) => hasInterval(m.this)).slice(0, 4);
  const viewWord = VIEW_LABEL[data.view] ?? "this view";
  return (
    <Block title={title}>
      {rows.length === 0 ? (
        <Note>{data.note || `No earlier usable balls filmed ${viewWord} yet. Film more balls from this camera position to build up your usual.`}</Note>
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-line-1 border-y border-line-1">
            {rows.map((m) => {
              const t = formatMetric({ ...m.this, unit: m.unit }, units);
              return (
                <li key={m.key} className="flex min-w-0 flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 truncate text-base text-ink-1" title={m.label}>
                      {m.label}
                    </span>
                    {t ? <span className="tabular text-sm text-ink-2">{t.sentence}</span> : null}
                  </div>
                  <BaselineMini m={m} />
                  <ChangeBadge change={m.change} unit={m.unit} size="sm" className="self-start" />
                </li>
              );
            })}
          </ul>
          <Note>
            Your usual is the average of your last {data.n_used} usable {data.n_used === 1 ? "ball" : "balls"} filmed {viewWord}. Only balls from the same camera setup count.
          </Note>
        </>
      )}
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

/** Display domain that also clamps the interval to physical bounds. */
function domainFor(m: MetricEstimate): [number, number] {
  const vals = [m.ci_low, m.ci_high, m.value, m.verdict?.reference?.lo, m.verdict?.reference?.hi].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v)
  );
  if (vals.length === 0) return [0, 1];
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.12;
  lo -= pad;
  hi += pad;
  const unit = m.unit.toLowerCase();
  if (unit === "deg" || unit === "°") {
    lo = Math.max(lo, /knee|hip_bfc|elbow/.test(m.key) ? 0 : -180);
    hi = Math.min(hi, 180);
  } else if (["ms", "m/s", "km/h", "dps", "°/s", "s"].includes(unit) && (m.value ?? 0) >= 0) {
    lo = Math.max(0, lo);
  }
  return [lo, hi];
}

function MetricRow({ m, entry, research }: { m: MetricEstimate; entry?: MetricDictionaryEntry; research: boolean }) {
  const wb = useWorkbench();
  const label = plainLabel(m, entry ? { [m.key]: entry } : undefined);
  const measured = isMeasured(m);
  const frame = typeof m.moment_frame === "number" && m.moment_frame >= 0 ? m.moment_frame : null;
  const ref = m.verdict?.reference;
  const refBand = ref && ref.lo !== null && ref.hi !== null ? { lo: ref.lo, hi: ref.hi, cohort: ref.cohort, source: ref.source, n: ref.n } : null;

  const actions = (
    <span className="flex shrink-0 items-center">
      {measured && frame !== null ? (
        <IconButton
          size="sm"
          aria-label={`Show ${label} on the video (${relLabel(wb.detail.telemetry, wb.events, frame)})`}
          icon={<Play size={14} strokeWidth={1.5} />}
          onClick={() => wb.focusMetric(m.key)}
        />
      ) : null}
      <InfoPopover m={m} entry={entry} label={label} />
    </span>
  );

  if (!measured) {
    return (
      <li className="flex flex-col gap-1 py-3">
        <div className="flex items-start gap-2">
          <MetricValue metric={{ ...m, plain_label: label }} variant="row" unlockSection={unlockSectionFor(m.suppression_reason)} unlockHint={null} className="min-w-0 flex-1" />
          {actions}
        </div>
        {research ? <p className="break-all font-mono text-caption text-ink-3">{m.key}</p> : null}
      </li>
    );
  }

  return (
    <li className={cx("flex flex-col gap-2 py-3", wb.focus?.metricKey === m.key && "-mx-2 rounded-control bg-surface-4 px-2")}>
      <div className="flex items-start gap-2">
        <MetricValue metric={{ ...m, plain_label: label }} variant="row" className="min-w-0 flex-1 !min-h-0" />
        {actions}
      </div>
      <IntervalBar
        value={m.value}
        ci_low={m.ci_low}
        ci_high={m.ci_high}
        bound={m.bound}
        bound_value={m.bound_value}
        unit={m.unit}
        domain={domainFor(m)}
        reference={refBand}
        label={label}
        status={m.verdict?.status}
      />
      {m.verdict ? <StatusBadge status={m.verdict.status} reason={m.verdict.reason} size="sm" className="self-start" /> : null}
      {research ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-caption text-ink-3">
          <dt>key</dt>
          <dd className="break-all text-ink-2">{m.key}</dd>
          <dt>interval</dt>
          <dd className="text-ink-2">{m.interval_type}</dd>
          {(
            [
              ["σ total", m.sigma_total],
              ["σ projective", m.sigma_projective],
              ["σ temporal", m.sigma_temporal],
              ["σ epistemic", m.sigma_epistemic],
              ["σ calibration", m.sigma_calibration],
              ["σ floor", m.sigma_floor ?? null],
              ["σ random", m.sigma_random ?? null],
            ] as Array<[string, number | null]>
          )
            .filter(([, v]) => v !== null && v !== undefined)
            .map(([k, v]) => (
              <Sigma key={k} name={k} value={v!} />
            ))}
        </dl>
      ) : null}
    </li>
  );
}

/** True when the shared literature accuracy floor, rather than this clip's own error, sets most of the interval width. */
function floorDominates(m: MetricEstimate): boolean {
  const floor = m.sigma_floor;
  const clip = m.sigma_random;
  return typeof floor === "number" && typeof clip === "number" && floor > 0 && floor > clip;
}

function Sigma({ name, value }: { name: string; value: number }) {
  return (
    <>
      <dt>{name}</dt>
      <dd className="tabular text-ink-2">{value.toFixed(3)}</dd>
    </>
  );
}

function InfoPopover({ m, entry, label }: { m: MetricEstimate; entry?: MetricDictionaryEntry; label: string }) {
  const { arm } = useWorkbench();
  const sources = entry?.citations?.length ? entry.citations : m.literature_source ? [m.literature_source] : [];
  return (
    <Popover
      label={`About ${label}`}
      placement="bottom-end"
      width={340}
      trigger={(p) => <IconButton {...p} size="sm" aria-label={`About ${label}`} icon={<Info size={14} strokeWidth={1.5} />} />}
    >
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="text-base text-ink-1">{label}</p>
        <p className="text-ink-2">{entry?.definition || m.definition_note}</p>
        {m.observability ? (
          <div className="flex items-center gap-2">
            <span className="text-label text-ink-3">View quality</span>
            <ViewQuality grade={m.observability} />
          </div>
        ) : null}
        {entry?.convention ? (
          <p className="text-ink-2">
            <span className="text-ink-1">Convention ({ARM_LABEL[arm].toLowerCase()} bowler): </span>
            {entry.convention}
          </p>
        ) : null}
        <p className="text-ink-2">
          <span className="text-ink-1">How this is measured: </span>
          {m.interval_basis || entry?.interval_method || "The range adds up the pose, timing and calibration uncertainty."}
        </p>
        {entry?.accuracy_floor ? (
          <p className="text-ink-2">
            <span className="text-ink-1">Accuracy limit: </span>
            {entry.accuracy_floor}
          </p>
        ) : null}
        {entry?.views?.length ? (
          <p className="text-ink-2">
            <span className="text-ink-1">Views that can measure it: </span>
            {entry.views.map((v) => VIEW_LABEL[v] ?? v).join(", ")}
            {entry.min_fps ? `, at ${Math.round(entry.min_fps)} fps or more` : ""}
          </p>
        ) : null}
        {m.verdict?.reference || sources.length ? (
          <div className="flex flex-col gap-1 border-t border-line-1 pt-3 text-ink-3">
            <span className="text-label">Evidence</span>
            {m.verdict?.reference ? <span>Compared with: {m.verdict.reference.cohort}</span> : null}
            {sources.length ? <span>{sources.join("; ")}</span> : null}
          </div>
        ) : null}
        <a href={href.metric(m.key)} className="text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1">
          Full dictionary entry
        </a>
      </div>
    </Popover>
  );
}
