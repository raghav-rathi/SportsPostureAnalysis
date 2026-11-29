/**
 * Printable ball report (spec 7.11), Paper on A4: header, capture, key numbers with ranges, the
 * moments strip, focus and drill, a plain metric table, notes and the guardrail notices once.
 */
import { useMemo } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useRoute } from "../../app/router";
import { api } from "../../lib/api";
import { formatDateLong, formatMetric } from "../../lib/format";
import { dropSuperseded } from "../../lib/metrics";
import { useUnits } from "../../lib/prefs";
import { useBowler, useDelivery, useDictionary, useDrills } from "../../lib/queries";
import type { DeliveryDetail, MetricDictionaryEntry } from "../../lib/types";
import { ARM_LABEL, GRADE_LABEL, ICC_ELBOW_SENTENCE, OBSERVABILITY_LABEL, eventLabel } from "../../lib/vocabulary";
import { Button, EmptyState, ErrorState, LinkButton, MetricValue, STATUS_STYLE, Skeleton } from "../../ui";
import { eventFramesOf } from "../workbench/WorkbenchContext";
import { captureSummary, focusOf, groupByPhase, isMeasured, keyMetrics, mergedMetrics, momentTiles, plainLabel, relLabel } from "../workbench/inspector/model";
import { ShareMenu } from "./ShareMenu";

export default function ReportPage() {
  const route = useRoute();
  const id = route.params.id;
  const q = useDelivery(id);
  const label = q.data?.delivery.label;
  usePageMeta({ title: label ? `Report: ${label}` : "Report", back: id ? { label: "Ball", href: href.ball(id) } : null });

  return (
    <div className="min-h-dvh bg-surface-0 py-6 print:bg-surface-2 print:py-0">
      {q.isLoading ? (
        <div className="mx-auto flex w-full max-w-[210mm] flex-col gap-4 bg-surface-2 p-10">
          <Skeleton height={36} width="60%" />
          <Skeleton lines={6} />
          <Skeleton height={180} />
        </div>
      ) : q.isError ? (
        <div className="mx-auto max-w-xl p-6">
          <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />
        </div>
      ) : !q.data?.fact_sheet ? (
        <div className="mx-auto max-w-xl p-6">
          <EmptyState title="No report yet" body="This ball has no finished analysis, so there is nothing to print." action={id ? <LinkButton href={href.ball(id)}>Back to the ball</LinkButton> : undefined} />
        </div>
      ) : (
        <Report detail={q.data} />
      )}
    </div>
  );
}

function Report({ detail }: { detail: DeliveryDetail }) {
  const units = useUnits();
  const id = detail.delivery.id;
  const fs = detail.fact_sheet!;
  const bowlerQ = useBowler(detail.delivery.bowler_id ?? detail.card?.bowler_id);
  const dictQ = useDictionary();
  const drills = useDrills();
  const dict = useMemo(() => {
    const m: Record<string, MetricDictionaryEntry> = {};
    for (const e of dictQ.data ?? []) m[e.key] = e;
    return m;
  }, [dictQ.data]);
  const events = useMemo(() => eventFramesOf(detail), [detail]);
  const cap = useMemo(() => captureSummary(detail), [detail]);
  const focus = useMemo(() => focusOf(detail), [detail]);
  const keys = useMemo(() => keyMetrics(detail, focus?.metricKey ?? null, 6, dictQ.data), [detail, focus, dictQ.data]);
  const groups = useMemo(
    () => groupByPhase(dropSuperseded(mergedMetrics(detail), dictQ.data, (m) => m.key, isMeasured), dict),
    [detail, dict, dictQ.data]
  );
  const tiles = useMemo(() => momentTiles(events), [events]);
  const usable = fs.usable !== false && fs.events?.is_complete_delivery !== false;
  const drill =
    (focus?.drillId ? drills.data?.find((d) => d.id === focus.drillId) : undefined) ??
    (focus?.metricKey ? drills.data?.find((d) => !d.general && d.focus_metric_keys.includes(focus.metricKey!)) : undefined);
  const storyDrill = detail.story?.drills[0];
  const created = detail.delivery.created_at ?? detail.card?.created_at;
  const bowler = bowlerQ.data;
  const textNotes = detail.notes.filter((n) => n.tag !== "voiceover");
  const lessons = detail.notes.filter((n) => n.tag === "voiceover");
  const notices = detail.story?.notices;

  return (
    <>
      <div data-print-hide className="mx-auto mb-4 flex w-full max-w-[210mm] flex-wrap items-center gap-2 px-4 sm:px-0">
        <LinkButton href={href.ball(id)} variant="ghost" size="sm" icon={<ArrowLeft size={16} strokeWidth={1.75} />}>
          Back to the ball
        </LinkButton>
        <div className="ml-auto flex flex-wrap gap-2">
          <ShareMenu detail={detail} includeReport={false} />
          <Button variant="primary" size="sm" onClick={() => window.print()} icon={<Printer size={16} strokeWidth={1.75} />}>
            Print or save as PDF
          </Button>
        </div>
      </div>

      <article className="mx-auto flex w-full max-w-[210mm] flex-col gap-8 bg-surface-2 px-6 py-8 text-ink-1 shadow-card sm:px-12 sm:py-10 print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-col gap-3 border-b border-line-2 pb-6">
          <p className="text-label text-ink-3">Ball report</p>
          <h2 className="text-headline text-ink-1">{detail.delivery.label || "Ball"}</h2>
          <p className="text-base text-ink-2">
            {[bowler?.name, bowler ? ARM_LABEL[bowler.bowling_arm] : null, created ? formatDateLong(created) : null, detail.delivery.is_sample ? "Sample" : null].filter(Boolean).join(" · ")}
          </p>
        </header>

        {cap ? (
          <section aria-labelledby="r-cap" className="flex flex-col gap-2">
            <h3 id="r-cap" className="text-title">
              Capture
            </h3>
            <p className="text-base text-ink-2">
              {[cap.viewLabel, cap.fpsLabel, `${GRADE_LABEL[cap.grade]} view`].filter(Boolean).join(" · ")}. This view measures{" "}
              <span className="tabular font-medium text-ink-1">
                {cap.check.measured} of {cap.check.total}
              </span>{" "}
              checks.
            </p>
            {cap.check.checks.filter((c) => c.status !== "pass").length ? (
              <ul className="list-disc pl-5 text-sm text-ink-2">
                {cap.check.checks
                  .filter((c) => c.status !== "pass")
                  .map((c) => (
                    <li key={c.id}>
                      {c.label}
                      {c.fix ? ` Fix: ${c.fix}` : ""}
                    </li>
                  ))}
              </ul>
            ) : null}
            {cap.check.unlocks.map((u, i) => (
              <p key={i} className="text-sm text-ink-3">
                To unlock {u.label.toLowerCase()}: {u.how}
              </p>
            ))}
          </section>
        ) : null}

        {!usable ? (
          <p className="rounded-card border border-line-2 p-4 text-base text-ink-2">
            {fs.unusable_reason || "This clip could not be fully tracked, so no measurements are reported."}
          </p>
        ) : (
          <>
            <section aria-labelledby="r-key" className="flex flex-col gap-3">
              <h3 id="r-key" className="text-title">
                Key numbers
              </h3>
              {keys.length ? (
                <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
                  {keys.map((m) => (
                    <MetricValue key={m.key} metric={{ ...m, plain_label: plainLabel(m, dict) }} variant="tile" countUp={false} />
                  ))}
                </div>
              ) : (
                <p className="text-base text-ink-2">No measurement on this ball has a range narrow enough to report.</p>
              )}
            </section>

            {tiles.length ? (
              <section aria-labelledby="r-mom" className="flex flex-col gap-3 print:break-inside-avoid">
                <h3 id="r-mom" className="text-title">
                  Key positions
                </h3>
                <ol className="grid grid-cols-5 gap-2">
                  {tiles.map((t) => (
                    <li key={t.frame} className="flex flex-col gap-1">
                      <img src={api.deliveries.thumbUrl(id, t.keys[0])} alt="" className="aspect-[3/4] w-full rounded-control bg-surface-3 object-cover object-[50%_12%]" />
                      <span className="text-caption font-medium text-ink-1">{t.keys.map((k, i) => eventLabel(k, false, i === 0)).join(" and ")}</span>
                      <span className="tabular text-caption text-ink-3">{relLabel(detail.telemetry, events, t.frame)}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}

            <section aria-labelledby="r-focus" className="flex flex-col gap-2 print:break-inside-avoid">
              <h3 id="r-focus" className="text-title">
                Focus and drill
              </h3>
              {focus ? (
                <>
                  <p className="text-lg text-ink-1">{focus.title}</p>
                  <p className="text-base text-ink-2">{focus.explanation}</p>
                  {focus.whatToTry ? <p className="text-base text-ink-2">Try this: {focus.whatToTry}</p> : null}
                  {drill || storyDrill ? (
                    <div className="mt-2 rounded-card border border-line-2 p-4">
                      <p className="text-lg text-ink-1">Drill: {drill?.title ?? storyDrill?.title}</p>
                      {(drill?.steps ?? storyDrill?.steps ?? []).length ? (
                        <ol className="mt-2 list-decimal pl-5 text-sm text-ink-2">
                          {(drill?.steps ?? storyDrill?.steps ?? []).map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ol>
                      ) : null}
                      {drill?.exit_criterion ? <p className="mt-2 text-sm text-ink-3">Done when: {drill.exit_criterion}</p> : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-base text-ink-2">Nothing clearly needs work in what this view can measure, so no drill is set.</p>
              )}
            </section>

            <section aria-labelledby="r-table" className="flex flex-col gap-3">
              <h3 id="r-table" className="text-title">
                All measurements
              </h3>
              <div className="-mx-6 overflow-x-auto px-6 sm:mx-0 sm:px-0 print:mx-0 print:overflow-visible print:px-0">
              <table className="w-full min-w-[600px] table-fixed border-collapse text-left text-sm print:min-w-0">
                <colgroup>
                  <col className="w-[34%]" />
                  <col className="w-[13%]" />
                  <col className="w-[19%]" />
                  <col className="w-[10%]" />
                  <col className="w-[24%]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-line-3 text-label text-ink-3">
                    <th scope="col" className="py-2 pr-3 font-normal">
                      Measure
                    </th>
                    <th scope="col" className="py-2 pr-3 font-normal">
                      Value
                    </th>
                    <th scope="col" className="py-2 pr-3 font-normal">
                      Likely range
                    </th>
                    <th scope="col" className="py-2 pr-3 font-normal">
                      View
                    </th>
                    <th scope="col" className="py-2 font-normal">
                      Status
                    </th>
                  </tr>
                </thead>
                {groups.map((g) => (
                  <tbody key={g.phase} className="print:break-inside-avoid">
                    <tr>
                      <th colSpan={5} scope="colgroup" className="pb-1 pt-4 text-label text-ink-3">
                        {g.label}
                      </th>
                    </tr>
                    {g.metrics.map((m) => {
                      const t = isMeasured(m) ? formatMetric(m, units) : null;
                      return (
                        <tr key={m.key} className="border-b border-line-1 align-top">
                          <td className="py-1.5 pr-3 text-ink-1">{plainLabel(m, dict)}</td>
                          {t ? (
                            <>
                              <td className="tabular py-1.5 pr-3 font-book text-ink-1">{t.primary}</td>
                              <td className="tabular py-1.5 pr-3 text-ink-2">{t.secondary.replace(/^likely /, "")}</td>
                            </>
                          ) : (
                            <td colSpan={2} className="py-1.5 pr-3 text-ink-3">
                              Not measured. {m.suppression_reason || "This view cannot measure it."}
                            </td>
                          )}
                          <td className="py-1.5 pr-3 text-ink-2">{OBSERVABILITY_LABEL[m.observability]}</td>
                          <td className="py-1.5 text-ink-2">{m.verdict ? STATUS_STYLE[m.verdict.status].word : ""}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
              </div>
            </section>
          </>
        )}

        <section aria-labelledby="r-notes" className="flex flex-col gap-2 print:break-inside-avoid">
          <h3 id="r-notes" className="text-title">
            Notes
          </h3>
          {textNotes.length === 0 && lessons.length === 0 ? (
            <p className="text-base text-ink-3">No notes on this ball.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {textNotes.map((n) => (
                <li key={n.id} className="text-base text-ink-1">
                  {n.frame_idx !== null ? <span className="tabular text-sm text-ink-3">{relLabel(detail.telemetry, events, n.frame_idx)}: </span> : null}
                  <span className="whitespace-pre-wrap">{n.body}</span>
                </li>
              ))}
              {lessons.length ? (
                <li className="text-sm text-ink-3">
                  {lessons.length} recorded {lessons.length === 1 ? "lesson" : "lessons"} ({lessons.map((l) => l.body).join(", ")}), playable in the app.
                </li>
              ) : null}
            </ul>
          )}
        </section>

        <footer className="flex flex-col gap-2 border-t border-line-2 pt-5 text-sm text-ink-2 print:break-inside-avoid">
          <p>Every number comes with the range where the true value likely sits. A status word appears only when the range clears a published reference.</p>
          <p>{ICC_ELBOW_SENTENCE}</p>
          {notices ? <p>{notices.medical.body}</p> : <p>These are movement measurements from video, not a medical assessment. See a physiotherapist or doctor if you have pain.</p>}
          {notices?.extra.map((n) => (
            <p key={n.id}>
              {n.title}: {n.body}
            </p>
          ))}
        </footer>
      </article>
    </>
  );
}
