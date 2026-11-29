import { useMemo, type ReactNode } from "react";
import { BookOpen } from "lucide-react";
import { href, type FilmGuideSection } from "../../app/router";
import { formatDate } from "../../lib/format";
import { useResearchView } from "../../lib/prefs";
import type { BallView, MetricPhase } from "../../lib/types";
import { PHASE_LABEL, PHASE_ORDER, VIEW_LABEL, viewTitle } from "../../lib/vocabulary";
import { Card, ChangeBadge, Combobox, MetricValue, Refusal } from "../../ui";
import { TrackDots, type MetricTrack } from "./TrackDots";

const UNLOCK_FOR_VIEW: Partial<Record<BallView, FilmGuideSection>> = { side_on: "side_on", behind: "behind", front_on: "front_on", fused: "dual" };

/** The metric explorer (spec 7.6): any metric as a large chart with its eligibility note, definition and source. */
export function MetricExplorer({
  track,
  tracks,
  view,
  xFormat,
  onPick,
}: {
  track: MetricTrack;
  tracks: MetricTrack[];
  view: BallView | null;
  xFormat: (v: number) => string;
  onPick: (key: string) => void;
  bowlerId: string;
}) {
  const research = useResearchView();
  const d = track.dict;
  const options = useMemo(
    () =>
      [...tracks]
        .sort((a, b) => phaseRank(a.dict?.phase ?? a.series.phase) - phaseRank(b.dict?.phase ?? b.series.phase) || a.label.localeCompare(b.label))
        .map((t) => ({
          value: t.series.metric_key,
          label: t.label,
          group: PHASE_LABEL[(t.dict?.phase ?? t.series.phase ?? "session") as MetricPhase] ?? "Other",
          description: t.points.length ? `${t.points.length} ball${t.points.length === 1 ? "" : "s"} measured` : "Not measured in this view",
        })),
    [tracks]
  );
  const latest = track.points[track.points.length - 1] ?? null;
  const ref = d?.reference && d.reference.definition_match !== "different" && d.reference.lo !== null && d.reference.hi !== null ? d.reference : null;
  const viewWord = view ? VIEW_LABEL[view] : "this view";
  const measurableHere = !d || !view || d.views.includes(view);

  return (
    <Card as="section" aria-labelledby="explorer-title" flush>
      <div className="flex flex-col gap-5 border-b border-line-1 p-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="text-label text-ink-3">Metric explorer</div>
          <h2 id="explorer-title" className="mt-1 text-headline text-ink-1">
            {track.label}
          </h2>
          {research ? <p className="mt-1 font-mono text-caption text-ink-3">{track.series.metric_key}</p> : null}
        </div>
        <Combobox label="Pick a metric" hideLabel placeholder="Search metrics" options={options} value={track.series.metric_key} onChange={(v) => v && onPick(v)} className="w-full lg:w-80" />
      </div>

      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5 p-5">
          {latest ? (
            <div className="flex flex-wrap items-end justify-between gap-4">
              <MetricValue
                variant="hero"
                metric={{ value: latest.value, ci_low: latest.ci_low, ci_high: latest.ci_high, unit: track.series.unit }}
                label={`Latest ball, ${formatDate(latest.created_at)}`}
              />
              <div className="flex flex-col items-start gap-1 sm:items-end">
                <ChangeBadge current={track.base.latest} previous={track.base.baseline} unit={track.series.unit} />
                <span className="text-caption text-ink-3">
                  {track.base.baseline
                    ? `Latest session against the ${track.base.sessionsUsed} before it`
                    : "Needs two earlier balls from this view for a baseline"}
                </span>
              </div>
            </div>
          ) : null}

          {track.points.length ? (
            <TrackDots
              track={track}
              height={300}
              xFormat={xFormat}
              reference={ref ? { lo: ref.lo as number, hi: ref.hi as number, label: `Reference: ${ref.cohort}` } : null}
            />
          ) : (
            <Refusal
              reason={
                measurableHere
                  ? `Not measured on any ${viewWord} ball in this date range.`
                  : `This metric cannot be measured from ${viewWord}. It needs ${d?.views.map((v) => VIEW_LABEL[v]).join(" or ")}.`
              }
              unlockHint={measurableHere ? "Film from the same angle with the whole action in frame." : undefined}
              unlockSection={measurableHere ? (view ? UNLOCK_FOR_VIEW[view] : undefined) : d?.views[0] ? UNLOCK_FOR_VIEW[d.views[0]] : undefined}
            />
          )}

          <p className="rounded-control bg-surface-1 px-4 py-3 text-sm text-ink-2">
            <span className="font-medium text-ink-1">{track.points.length >= 2 ? "Ready to compare. " : "Not enough yet. "}</span>
            {track.points.length >= 2
              ? `${track.points.length} balls from ${viewWord}. ${track.series.eligibility_note}`
              : `Needs 2 measured balls from ${viewWord}${track.points.length === 1 ? "; 1 so far" : ""}.`}{" "}
            Session means are the dashed bars.
          </p>
        </div>

        <aside className="flex flex-col gap-4 border-t border-line-1 p-5 text-sm lg:border-l lg:border-t-0">
          {d ? (
            <>
              <Fact title="What it is">{d.definition}</Fact>
              {d.convention ? <Fact title="Sign and direction">{d.convention}</Fact> : null}
              <Fact title="Views that measure it">
                {d.views.length ? d.views.map((v) => viewTitle(v)).join(", ") : "None from video yet"}
                {d.min_fps ? `, at ${d.min_fps} fps or more` : ""}
              </Fact>
              {ref ? (
                <Fact title="Reference band">
                  {ref.lo} to {ref.hi} ({ref.cohort}){ref.definition_match === "close" ? ". Definition is close, not identical." : ""}
                </Fact>
              ) : (
                <Fact title="Reference band">No validated reference for this definition, so no status is given.</Fact>
              )}
              {d.citations.length ? (
                <Fact title="Source">
                  <ul className="flex flex-col gap-1">
                    {d.citations.slice(0, research ? undefined : 2).map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </Fact>
              ) : null}
              <a href={href.metric(d.key)} className="inline-flex min-h-target items-center gap-1.5 font-medium text-ink-1 hover:underline">
                <BookOpen size={15} strokeWidth={1.75} aria-hidden /> Full dictionary entry
              </a>
            </>
          ) : (
            <p className="text-ink-3">The dictionary has no entry for this metric yet.</p>
          )}
        </aside>
      </div>
    </Card>
  );
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-caption text-ink-3">{title}</div>
      <div className="mt-0.5 text-ink-2">{children}</div>
    </div>
  );
}

function phaseRank(p: MetricPhase | null | undefined): number {
  const i = p ? PHASE_ORDER.indexOf(p) : -1;
  return i < 0 ? PHASE_ORDER.length : i;
}
