/** Metrics tab (spec 8.4.2): every metric grouped by phase, with range, view quality, backend verdict, seek and info. */
import { useMemo } from "react";
import { Info, Play, ShieldOff } from "lucide-react";
import { href } from "../../../app/router";
import { useDictionary } from "../../../lib/queries";
import type { MetricDictionaryEntry, MetricEstimate } from "../../../lib/types";
import { ARM_LABEL, ICC_ELBOW_SENTENCE, VIEW_LABEL } from "../../../lib/vocabulary";
import { IconButton, IntervalBar, MetricValue, Popover, StatusBadge, ViewQuality, cx } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { groupByPhase, isMeasured, mergedMetrics, plainLabel, relLabel, unlockSectionFor } from "./model";

export function MetricsTab() {
  const { detail, researchView } = useWorkbench();
  const dictQ = useDictionary();
  const dict = useMemo(() => {
    const map: Record<string, MetricDictionaryEntry> = {};
    for (const e of dictQ.data ?? []) map[e.key] = e;
    return map;
  }, [dictQ.data]);
  const groups = useMemo(() => groupByPhase(mergedMetrics(detail), dict), [detail, dict]);
  const measured = groups.reduce((n, g) => n + g.metrics.filter(isMeasured).length, 0);
  const total = groups.reduce((n, g) => n + g.metrics.length, 0);
  const floorSet = groups.reduce((n, g) => n + g.metrics.filter((m) => isMeasured(m) && floorDominates(m)).length, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p className="text-sm text-ink-3">
          <span className="tabular text-ink-1">{measured}</span> of <span className="tabular">{total}</span> measured on this ball. Each range is where the true value likely sits.
        </p>
        {floorSet > 0 ? (
          <p className="text-sm text-ink-3">
            On <span className="tabular text-ink-1">{floorSet}</span> of them, most of the range is the known accuracy limit of phone video, not this clip.
            Comparisons between your own balls from the same session use the smaller clip-only range.{" "}
            <a href={href.help("honesty")} className="font-medium text-accent-line underline-offset-4 hover:underline">
              Why
            </a>
          </p>
        ) : null}
      </div>
      {groups.map((g) => (
        <section key={g.phase} aria-labelledby={`ph-${g.phase}`} className="flex flex-col">
          <h3 id={`ph-${g.phase}`} className="sticky top-0 z-[1] -mx-1 bg-surface-1/95 px-1 py-2 text-label text-ink-3 backdrop-blur">
            {g.label}
          </h3>
          <ul className="flex flex-col divide-y divide-line-1">
            {g.metrics.map((m) => (
              <MetricRow key={m.key} m={m} entry={dict[m.key]} research={researchView} />
            ))}
          </ul>
        </section>
      ))}
      <section aria-label="Elbow legality" className="flex items-start gap-3 rounded-card border border-line-2 bg-surface-2 p-4">
        <ShieldOff size={18} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
        <p className="text-base text-ink-1">{ICC_ELBOW_SENTENCE}</p>
      </section>
    </div>
  );
}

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
  const refBand =
    ref && ref.lo !== null && ref.hi !== null ? { lo: ref.lo, hi: ref.hi, cohort: ref.cohort, source: ref.source, n: ref.n } : null;
  const view = wb.detail.card?.view_label;

  const actions = (
    <span className="flex shrink-0 items-center">
      {measured && frame !== null ? (
        <IconButton
          size="sm"
          aria-label={`Show ${label} on the video (${relLabel(wb.detail.telemetry, wb.events, frame)})`}
          icon={<Play size={14} strokeWidth={1.75} />}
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
          <MetricValue
            metric={{ ...m, plain_label: label }}
            variant="row"
            unlockSection={unlockSectionFor(m.suppression_reason)}
            unlockHint={null}
            className="min-w-0 flex-1"
          />
          {actions}
        </div>
        {research ? <p className="break-all pl-7 font-mono text-caption text-ink-3">{m.key}</p> : null}
      </li>
    );
  }

  return (
    <li className={cx("flex flex-col gap-2 py-3", wb.focus?.metricKey === m.key && "-mx-2 rounded-control bg-accent-soft px-2")}>
      <div className="flex items-start gap-2">
        <MetricValue metric={{ ...m, plain_label: label }} variant="row" className="min-w-0 flex-1 !min-h-0" />
        {actions}
      </div>
      <IntervalBar value={m.value} ci_low={m.ci_low} ci_high={m.ci_high} bound={m.bound} bound_value={m.bound_value} unit={m.unit} domain={domainFor(m)} reference={refBand} label={label} />
      <div className="flex flex-wrap items-center gap-2">
        <ViewQuality grade={m.observability} />
        {m.verdict ? <StatusBadge status={m.verdict.status} reason={m.verdict.reason} size="sm" /> : null}
      </div>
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
      {view ? <span className="sr-only">Filmed {view}</span> : null}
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
      trigger={(p) => <IconButton {...p} size="sm" aria-label={`About ${label}`} icon={<Info size={14} strokeWidth={1.75} />} />}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-lg text-ink-1">{label}</p>
        <p className="text-ink-2">{entry?.definition || m.definition_note}</p>
        {entry?.convention ? (
          <p className="text-ink-2">
            <span className="text-ink-1">Convention ({ARM_LABEL[arm].toLowerCase()} bowler): </span>
            {entry.convention}
          </p>
        ) : null}
        <p className="text-ink-2">
          <span className="text-ink-1">How the range is worked out: </span>
          {m.interval_basis || entry?.interval_method || "Analytical propagation of pose, timing and calibration uncertainty."}
        </p>
        {entry?.accuracy_floor ? (
          <p className="text-ink-2">
            <span className="text-ink-1">Accuracy floor: </span>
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
        {m.verdict?.reference ? (
          <p className="text-ink-2">
            <span className="text-ink-1">Reference: </span>
            {m.verdict.reference.cohort}
          </p>
        ) : null}
        {sources.length ? (
          <div className="text-ink-3">
            <span className="text-ink-1">Source: </span>
            {sources.join("; ")}
          </div>
        ) : null}
        <a href={href.metric(m.key)} className="font-medium text-accent-line underline-offset-4 hover:underline">
          Full dictionary entry
        </a>
      </div>
    </Popover>
  );
}
