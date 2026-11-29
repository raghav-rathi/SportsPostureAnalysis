import { useMemo, type ReactNode } from "react";
import { href, type FilmGuideSection } from "../../app/router";
import { formatDate, useFormat } from "../../lib/format";
import { useResearchView } from "../../lib/prefs";
import { useBaseline } from "../../lib/queries";
import type { BallView, MetricPhase } from "../../lib/types";
import { PHASE_LABEL, PHASE_ORDER, VIEW_LABEL, viewTitle } from "../../lib/vocabulary";
import { ChangeBadge, Combobox, Disclosure, MetricValue, Refusal, Skeleton } from "../../ui";
import { TrackDots, type MetricTrack } from "./TrackDots";

const UNLOCK_FOR_VIEW: Partial<Record<BallView, FilmGuideSection>> = { side_on: "side_on", behind: "behind", front_on: "front_on", fused: "dual" };

/** The published reference band of a track, when its definition matches. */
export function referenceOf(track: MetricTrack) {
  const r = track.dict?.reference;
  return r && r.definition_match !== "different" && r.lo !== null && r.hi !== null ? r : null;
}

/** The metric picker, grouped by phase. */
export function MetricPicker({ track, tracks, onPick }: { track: MetricTrack | null; tracks: MetricTrack[]; onPick: (key: string) => void }) {
  const options = useMemo(
    () =>
      [...tracks]
        .sort((a, b) => phaseRank(a.dict?.phase ?? a.series.phase) - phaseRank(b.dict?.phase ?? b.series.phase) || a.label.localeCompare(b.label))
        .map((t) => ({
          value: t.series.metric_key,
          label: t.label,
          group: PHASE_LABEL[(t.dict?.phase ?? t.series.phase ?? "session") as MetricPhase] ?? "Other",
          description: t.points.length ? `${t.points.length} ball${t.points.length === 1 ? "" : "s"} measured` : "Not measured from this view",
        })),
    [tracks]
  );
  return <Combobox label="Number" placeholder="Search the numbers" options={options} value={track?.series.metric_key ?? null} onChange={(v) => v && onPick(v)} className="min-w-0 flex-1" />;
}

/**
 * One number over time: the latest value with its range, the chart, one sentence from the backend's change
 * verdict for the latest ball, and "About this number".
 */
export function MetricExplorer({ track, view, xFormat }: { track: MetricTrack; view: BallView | null; xFormat: (v: number) => string }) {
  const research = useResearchView();
  const fmt = useFormat();
  const refText = (r: { lo: number | null; hi: number | null }) => `${fmt.value(r.lo as number, track.series.unit)} to ${fmt.value(r.hi as number, track.series.unit)}`;
  const d = track.dict;
  const latest = track.points[track.points.length - 1] ?? null;
  const ref = referenceOf(track);
  const viewWord = view ? VIEW_LABEL[view] : "this view";
  const measurableHere = !d || !view || d.views.includes(view);

  return (
    <section aria-labelledby="explorer-title" className="flex flex-col gap-6">
      <h2 id="explorer-title" className="sr-only">
        {track.label}
      </h2>
      {research ? <p className="font-mono text-caption text-ink-3">{track.series.metric_key}</p> : null}

      {latest ? (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <MetricValue
            variant="hero"
            metric={{ value: latest.value, ci_low: latest.ci_low, ci_high: latest.ci_high, unit: track.series.unit }}
            label={`Latest ball, ${formatDate(latest.created_at)}`}
          />
          {ref ? (
            <p className="text-sm text-ink-3">
              Published range {refText(ref)}
            </p>
          ) : null}
        </div>
      ) : null}

      {track.points.length ? (
        <TrackDots track={track} height={300} xFormat={xFormat} reference={ref ? { lo: ref.lo as number, hi: ref.hi as number, label: "Published range" } : null} />
      ) : (
        <Refusal
          reason={
            measurableHere
              ? `Not measured on any ${viewWord} ball in these dates.`
              : `This number cannot be measured from ${viewWord}. It needs ${d?.views.map((v) => VIEW_LABEL[v]).join(" or ")}.`
          }
          unlockHint={measurableHere ? "Film from the same spot with the whole action in frame." : undefined}
          unlockSection={measurableHere ? (view ? UNLOCK_FOR_VIEW[view] : undefined) : d?.views[0] ? UNLOCK_FOR_VIEW[d.views[0]] : undefined}
        />
      )}

      {latest ? <ChangeSentence track={track} deliveryId={latest.delivery_id} viewWord={viewWord} /> : null}

      <Disclosure label="About this number">
        {d ? (
          <dl className="flex max-w-[72ch] flex-col gap-4 text-sm">
            <Fact title="What it is">{d.definition}</Fact>
            <Fact title="How to read it">
              {d.convention ? `${d.convention} ` : ""}Each dot is one ball with its likely range. The dashed bars are session averages and the shaded band is your own recent baseline. {track.series.eligibility_note}
            </Fact>
            <Fact title="Views that measure it">
              {d.views.length ? d.views.map((v) => viewTitle(v)).join(", ") : "None from video yet"}
              {d.min_fps ? `, at ${d.min_fps} fps or more` : ""}. Only balls from the same view are compared.
            </Fact>
            <Fact title="Reference">
              {ref
                ? `${refText(ref)} (${ref.cohort})${ref.definition_match === "close" ? ". The definition is close, not identical." : "."}`
                : "No published reference for this definition, so no status is given."}
            </Fact>
            {d.citations.length ? (
              <Fact title="Sources">
                <ul className="flex flex-col gap-1">
                  {d.citations.slice(0, research ? undefined : 3).map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </Fact>
            ) : null}
            <a href={href.metric(d.key)} className="self-start text-base text-ink-1 underline-offset-4 hover:underline">
              Full entry in Help
            </a>
          </dl>
        ) : (
          <p className="text-sm text-ink-3">Help has no entry for this number yet.</p>
        )}
      </Disclosure>
    </section>
  );
}

/** One plain sentence from the backend's change verdict: the latest ball against the bowler's earlier balls from the same view. */
function ChangeSentence({ track, deliveryId, viewWord }: { track: MetricTrack; deliveryId: string; viewWord: string }) {
  const fmt = useFormat();
  const q = useBaseline(deliveryId);
  if (q.isLoading) return <Skeleton width={420} height={24} />;
  if (q.isError || !q.data) return <p className="text-lg text-ink-3">Could not load the change for this number. Reload the page to try again.</p>;
  const m = q.data.metrics.find((x) => x.key === track.series.metric_key);
  const n = m?.baseline.n ?? q.data.n_used;
  const against = `your last ${n} ball${n === 1 ? "" : "s"} from ${viewWord}`;
  let text: ReactNode;
  if (!m) text = q.data.note ?? `The latest ball has no baseline for this number yet. It needs earlier balls from ${viewWord}.`;
  else if ((m.change.verdict === "changed_up" || m.change.verdict === "changed_down") && m.change.delta !== null) {
    const range = fmt.interval({ value: m.change.delta, ci_low: m.change.ci_low, ci_high: m.change.ci_high, unit: m.unit });
    text = `Changed: the latest ball is ${fmt.delta(m.change.delta, m.unit)} on ${against}${range ? ` (${range})` : ""}.`;
  } else if (m.change.verdict === "no_change") text = `No clear change yet. The latest ball is within the measurement noise of ${against}.`;
  else text = q.data.note ?? `Not enough earlier balls from ${viewWord} to call a change yet.`;
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="max-w-[64ch] text-lg text-ink-1">{text}</p>
    </div>
  );
}

/** The backend's change verdict for a track's latest measured ball against its earlier same-view balls; nothing when the backend gives none. */
export function BackendChangeBadge({ track, className }: { track: MetricTrack; className?: string }) {
  const latest = track.points[track.points.length - 1];
  const q = useBaseline(latest?.delivery_id ?? null);
  const m = q.data?.metrics.find((x) => x.key === track.series.metric_key);
  return m ? <ChangeBadge size="sm" change={m.change} unit={m.unit} className={className} /> : null;
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-label text-ink-3">{title}</dt>
      <dd className="mt-1 text-ink-2">{children}</dd>
    </div>
  );
}

function phaseRank(p: MetricPhase | null | undefined): number {
  const i = p ? PHASE_ORDER.indexOf(p) : -1;
  return i < 0 ? PHASE_ORDER.length : i;
}
