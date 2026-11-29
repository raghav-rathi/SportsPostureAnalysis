/**
 * Charts drawer under the timeline (spec 8.6): Angles, Sequence and Phases, all on the one clock.
 * Collapsed it is a 32 px bar of tabs; open it is 220 px. Picking a tab while collapsed opens it.
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { usePlayback } from "../../../lib/playback";
import { persistedStore } from "../../../lib/storage";
import type { EventKey, MetricEstimate } from "../../../lib/types";
import { useVocabulary } from "../../../lib/vocabulary";
import { KinematicLanes, Refusal, StackedPhaseBar, TimeSeries, cx, type ChartEvent, type KinematicLane, type Phase, type PhaseReference, type SeriesColour } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { frameTimesRel, isMeasured, metricMap, nearestFrame } from "../inspector/model";

export interface ChartsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type ChartTab = "angles" | "sequence" | "phases";
const TABS: Array<{ value: ChartTab; label: string }> = [
  { value: "angles", label: "Angles" },
  { value: "sequence", label: "Sequence" },
  { value: "phases", label: "Phases" },
];
const tabStore = persistedStore<ChartTab>("spa.v6.wb.chart", "angles", (raw) => (raw === "sequence" || raw === "phases" ? raw : "angles"), (v) => v);

export function ChartsDrawer({ open, onOpenChange }: ChartsDrawerProps) {
  const tab = tabStore.use();
  const { usable } = useWorkbench();
  return (
    <section aria-label="Charts" className={cx("flex flex-col border-t border-line-1 bg-surface-1", open ? "h-[220px]" : "h-8")}>
      <div className="flex h-8 shrink-0 items-center gap-1 px-2">
        <div role="tablist" aria-label="Chart" className="flex items-center gap-0.5">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={open && tab === t.value}
              onClick={() => {
                tabStore.set(t.value);
                if (!open) onOpenChange(true);
              }}
              className={cx(
                "h-7 rounded-chip px-2.5 text-sm font-medium transition-colors duration-fast ease-std coarse:min-h-target",
                open && tab === t.value ? "bg-surface-4 text-ink-1" : "text-ink-3 hover:text-ink-1"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-expanded={open}
          aria-label={open ? "Hide charts" : "Show charts"}
          className="ml-auto grid h-7 w-7 place-items-center rounded-chip text-ink-3 hover:bg-surface-3 hover:text-ink-1 coarse:min-h-target coarse:min-w-target"
        >
          {open ? <ChevronDown size={16} strokeWidth={1.75} /> : <ChevronUp size={16} strokeWidth={1.75} />}
        </button>
      </div>
      {open ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2" role="tabpanel">
          {!usable ? (
            <p className="py-6 text-center text-sm text-ink-3">No charts: this clip could not be tracked.</p>
          ) : tab === "angles" ? (
            <AnglesChart />
          ) : tab === "sequence" ? (
            <SequenceChart />
          ) : (
            <PhasesChart />
          )}
        </div>
      ) : null}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

/** Shared time axis: real ms from release, event lines and the playhead. */
function useAxis() {
  const { detail, events } = useWorkbench();
  const vocab = useVocabulary();
  const pb = usePlayback();
  const tel = detail.telemetry!;
  const origin = events.br ?? events.ffc;
  const times = useMemo(() => frameTimesRel(tel, origin), [tel, origin]);
  // Event lines always draw; a label is dropped when it would sit within 70 ms of the previous label.
  const evLines: ChartEvent[] = useMemo(() => {
    let lastLabelled = -Infinity;
    return (Object.keys(events) as EventKey[])
      .filter((k) => events[k] !== null)
      .map((k) => ({ x: times[events[k]!], key: k }))
      .sort((a, b) => a.x - b.x)
      .map(({ x, key }) => {
        const show = x - lastLabelled >= 70;
        if (show) lastLabelled = x;
        return { x, label: show ? vocab.eventChip(key) : "" };
      });
  }, [events, times, vocab]);
  const range = useMemo(() => {
    const first = events.bfc ?? events.ffc ?? 0;
    const last = events.ft ?? events.br ?? tel.num_frames - 1;
    const lo = times[first] - 200;
    const hi = times[last] + 150;
    return [Math.max(times[0], lo), Math.min(times[times.length - 1], hi)] as [number, number];
  }, [events, times, tel.num_frames]);
  return {
    tel,
    times,
    events: evLines,
    window: range,
    playhead: times[pb.frame] ?? null,
    seek: (ms: number) => pb.seek(nearestFrame(times, ms)),
    fmt: (v: number) => (Math.round(v) === 0 ? "0" : `${v > 0 ? "+" : ""}${Math.round(v)}`),
    originWord: events.br !== null ? "release" : "front-foot landing",
  };
}

const ANGLE_CHANNELS: Array<{ key: string; label: string; colour: SeriesColour; metrics: string[] }> = [
  { key: "front_knee_deg", label: "Front knee", colour: "legs", metrics: ["front_knee_ffc_deg", "front_knee_br_deg"] },
  { key: "thorax_lat_flex_deg", label: "Trunk side lean", colour: "trunk", metrics: ["thorax_lat_flex_ffc_deg", "thorax_lat_flex_br_deg"] },
  { key: "trunk_flex_deg", label: "Trunk forward lean", colour: "head", metrics: ["trunk_flexion_ffc_deg", "trunk_flexion_br_deg"] },
  { key: "shoulder_yaw_deg", label: "Shoulder alignment", colour: "arm", metrics: ["shoulder_alignment_bfc_deg"] },
  { key: "pelvis_yaw_deg", label: "Hip alignment", colour: "lead", metrics: ["pelvis_alignment_bfc_deg"] },
  { key: "hip_shoulder_sep_deg", label: "Separation", colour: "wrist", metrics: ["hip_shoulder_sep_bfc_deg", "max_hip_shoulder_sep_deg"] },
];

function AnglesChart() {
  const { detail } = useWorkbench();
  const axis = useAxis();
  const metrics = useMemo(() => metricMap(detail), [detail]);
  // A channel is drawn only when this view measured it; its band uses the widest sigma of its measured metrics.
  const channels = useMemo(
    () =>
      ANGLE_CHANNELS.flatMap((c) => {
        const series = axis.tel.kin_series[c.key];
        const measured = c.metrics.map((k) => metrics[k]).filter((m): m is MetricEstimate => isMeasured(m));
        if (!series || measured.length === 0) return [];
        const sigma = Math.max(...measured.map((m) => m.sigma_total ?? 0));
        return [{ ...c, series, sigma }];
      }),
    [axis.tel, metrics]
  );
  const [shown, setShown] = useState<string[] | null>(null);
  const visible = shown ?? channels.slice(0, 2).map((c) => c.key);
  if (channels.length === 0) {
    return <Refusal variant="inline" reason="This view measured none of the angle channels, so there is nothing honest to chart." unlockSection="side_on" />;
  }
  const [lo, hi] = axis.window;
  const lines = channels
    .filter((c) => visible.includes(c.key))
    .map((c) => ({
      id: c.key,
      label: c.label,
      colour: c.colour,
      points: c.series.flatMap((y, i) => {
        const x = axis.times[i];
        return x >= lo && x <= hi ? [{ x, y: Number.isFinite(y) ? y : null, sigma: c.sigma }] : [];
      }),
    }));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1 pt-1" role="group" aria-label="Angle channels">
        {channels.map((c) => {
          const on = visible.includes(c.key);
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={on}
              onClick={() => setShown(on ? visible.filter((k) => k !== c.key) : [...visible, c.key])}
              className={cx("inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-caption coarse:min-h-target", on ? "border-line-3 text-ink-1" : "border-line-1 text-ink-3")}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: `var(--data-${c.colour})` }} />
              {c.label}
            </button>
          );
        })}
      </div>
      {lines.length ? (
        <TimeSeries
          ariaLabel="Joint angles through the ball"
          series={lines}
          height={118}
          unit="°"
          xFormat={axis.fmt}
          events={axis.events}
          playhead={axis.playhead}
          onSeek={axis.seek}
          legend={false}
        />
      ) : (
        <p className="py-6 text-center text-sm text-ink-3">Pick a channel to chart.</p>
      )}
      <p className="text-caption text-ink-3">ms from {axis.originWord}. Shaded: likely range. Only angles this view measured are shown.</p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

const LANE_COLOUR: Record<string, SeriesColour> = { pelvis: "legs", thorax: "trunk", bowling_arm: "arm", wrist_whip: "wrist" };
const LANE_SERIES: Record<string, "pelvis_omega_dps" | "thorax_omega_dps" | "arm_omega_dps" | "wrist_whip_dps"> = {
  pelvis: "pelvis_omega_dps",
  thorax: "thorax_omega_dps",
  bowling_arm: "arm_omega_dps",
  wrist_whip: "wrist_whip_dps",
};

function SequenceChart() {
  const { detail } = useWorkbench();
  const axis = useAxis();
  const ks = detail.fact_sheet?.kinematic_sequence;
  const fps = detail.fact_sheet?.audit?.fps ?? axis.tel.analysis_fps;
  const series = axis.tel.sequence_series ?? {};
  const [lo, hi] = axis.window;
  const lanes: KinematicLane[] = useMemo(() => {
    if (!ks) return [];
    const originIsBr = detail.fact_sheet?.events && axis.originWord === "release";
    return ks.segments.map((s) => {
      const peak = originIsBr ? s.peak_time_rel_br_ms : s.peak_time_rel_ffc_ms;
      const sd = s.timing_sigma_ms;
      const raw = series[LANE_SERIES[s.segment]] ?? [];
      const max = Math.max(1e-9, ...raw.map((v) => (v === null ? 0 : Math.abs(v))));
      const curve = raw.flatMap((v, i) => {
        const t = axis.times[i];
        return t >= lo && t <= hi ? [{ t_ms: t, v01: v === null ? null : Math.abs(v) / max }] : [];
      });
      const measured = peak !== null && sd !== null && !s.peak_dps.suppressed;
      return {
        id: s.segment,
        label: s.label_plain,
        colour: LANE_COLOUR[s.segment] ?? "muted",
        peak_ms: measured ? peak : null,
        lo_ms: measured ? peak! - 1.96 * sd! : null,
        hi_ms: measured ? peak! + 1.96 * sd! : null,
        curve,
      };
    });
  }, [ks, series, axis.times, axis.originWord, lo, hi, detail.fact_sheet?.events]);

  if (!ks || lanes.length === 0) {
    return <Refusal variant="inline" reason="This analysis has no peak-speed timing for the hips, chest and arm." unlockSection="side_on" />;
  }
  const orderNote = ks.verdict === "order_not_resolvable" ? "Order not resolvable: the peak-time ranges overlap." : ks.verdict === "unmeasurable" ? ks.summary_plain : null;
  return (
    <div className="flex flex-col gap-1 pt-1">
      <KinematicLanes ariaLabel="When each body segment reached its peak speed" lanes={lanes} xDomain={axis.window} events={axis.events} playhead={axis.playhead} fps={fps} orderNote={orderNote} laneHeight={32} onSeek={axis.seek} />
      <p className="text-caption text-ink-3">
        Peak times in ms from {axis.originWord}, with their likely ranges. {ks.verdict !== "order_not_resolvable" && ks.verdict !== "unmeasurable" ? ks.summary_plain : ""} Not scored.
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function PhasesChart() {
  const { detail } = useWorkbench();
  const metrics = useMemo(() => metricMap(detail), [detail]);
  const tempo = detail.fact_sheet?.tempo_rhythm;
  const stride = metrics.bfc_to_ffc_ms;
  const brace = metrics.ffc_to_br_ms;
  const ft = tempo?.waterfall_phases.find((p) => p.id === "follow_through");

  const phases: Phase[] = [];
  const reference: PhaseReference[] = [];
  const refs: string[] = [];
  const addMetric = (id: string, label: string, m: MetricEstimate | undefined, colour: SeriesColour) => {
    if (!isMeasured(m)) return false;
    phases.push({ id, label, duration_ms: m.value, sigma_ms: m.sigma_total, colour });
    const r = m.verdict?.reference;
    if (r && r.mean !== null && r.sd !== null) {
      reference.push({ id, mean_ms: r.mean, sd_ms: r.sd });
      refs.push(r.source);
    }
    return true;
  };
  const okStride = addMetric("stride", "Back foot to front foot", stride, "legs");
  const okBrace = addMetric("brace", "Front foot to release", brace, "trunk");
  if (okStride && okBrace && ft) phases.push({ id: "ft", label: "Release to follow-through", duration_ms: ft.duration_ms, sigma_ms: ft.uncertainty_ms, colour: "arm" });

  if (!okStride || !okBrace) {
    const reason = (!okStride ? stride?.suppression_reason : brace?.suppression_reason) || "Phase timing needs both foot landings and the release found on a clip filmed at 120 fps or more.";
    return <Refusal variant="inline" reason={reason} unlockSection="fps" />;
  }
  const source = [...new Set(refs)].join("; ");
  const cohort = stride?.verdict?.reference?.cohort.split(",").slice(0, 2).join(",");
  return (
    <div className="pt-2">
      <StackedPhaseBar
        ariaLabel="Phase durations for this ball against the published reference"
        phases={phases}
        reference={reference.length ? reference : undefined}
        referenceLabel={reference.length ? `Reference row: ${cohort ? `${cohort}, ` : ""}${source}. Bars show ± 1 SD from frame timing.` : "No published reference for these phases."}
      />
    </div>
  );
}
