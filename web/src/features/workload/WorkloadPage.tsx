import { useEffect, useRef } from "react";
import { HeartPulse } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { useRoute } from "../../app/router";
import { useWorkload } from "../../lib/queries";
import type { AcwrSummary, BowlerSummary } from "../../lib/types";
import { Accordion, ErrorState } from "../../ui";
import { BowlerGate, PageSkeleton } from "../progress/BowlerGate";
import { Guidance } from "./Guidance";
import { MonthHeatmap } from "./MonthHeatmap";
import { RecentLogs } from "./RecentLogs";
import { ThisWeek } from "./ThisWeek";
import { WorkloadLogger } from "./WorkloadLogger";

export default function WorkloadPage() {
  usePageMeta({ title: "Workload" });
  return <BowlerGate what="Workload">{(bowler) => <WorkloadView bowler={bowler} />}</BowlerGate>;
}

function WorkloadView({ bowler }: { bowler: BowlerSummary }) {
  const q = useWorkload(bowler.id);
  const { location } = useRoute();
  const loggerRef = useRef<HTMLDivElement>(null);
  const wantsLog = location.anchor === "log";
  const ready = !!q.data;

  // `#/workload#log` scrolls to the logger and focuses its first field once the page has data.
  useEffect(() => {
    if (!wantsLog || !ready) return;
    const el = loggerRef.current;
    if (!el) return;
    el.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, [wantsLog, ready]);

  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />;
  const data = q.data;

  return (
    <div className="flex flex-col gap-8">
      {data.pain_reported ? (
        <div role="status" className="flex gap-4 rounded-card border border-warning/40 bg-warning/5 p-5">
          <HeartPulse size={22} strokeWidth={1.75} className="mt-0.5 shrink-0 text-warning" aria-hidden />
          <div>
            <h2 className="text-lg text-ink-1">Pain when bowling was reported this week</h2>
            <p className="mt-1 max-w-[70ch] text-base text-ink-2">{data.referral_text}</p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-8 lg:grid-flow-row-dense lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="lg:col-start-1">
          <Guidance data={data} />
        </div>
        <div className="lg:col-start-1">
          <ThisWeek data={data} bowlerId={bowler.id} />
        </div>
        <div className="lg:col-start-2 lg:row-span-5 lg:row-start-1">
          <div className="lg:sticky lg:top-20">
            <WorkloadLogger ref={loggerRef} bowlerId={bowler.id} referralText={data.referral_text} />
          </div>
        </div>
        <div className="lg:col-start-1">
          <MonthHeatmap logs={data.logs} dayLimit={data.guidance.max_balls_per_day} />
        </div>
        <div className="lg:col-start-1">
          <AcwrPanel acwr={data.acwr_summary} />
        </div>
        <div className="lg:col-start-1">
          <RecentLogs bowlerId={bowler.id} logs={data.logs} />
        </div>
      </div>

      <p className="max-w-[80ch] text-sm text-ink-3">{data.medical_disclaimer}</p>
    </div>
  );
}

/** ACWR is secondary: collapsed, shown only after 28 days of logs, and always with its caveats (spec 7.8, 11.4). */
function AcwrPanel({ acwr }: { acwr: AcwrSummary }) {
  const ratio = acwr.acwr_ewma ?? acwr.acwr_coupled;
  return (
    <div>
      <Accordion
        className="bg-surface-2"
        items={[
          {
            id: "acwr",
            title: "Acute to chronic workload ratio",
            meta: acwr.available && ratio !== null ? `${ratio.toFixed(2)}, ${acwr.zone_label_plain}` : acwr.zone_label_plain,
            content: (
              <div className="flex flex-col gap-3 text-base text-ink-2">
                {acwr.available ? (
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Ratio label="Smoothed (EWMA)" value={acwr.acwr_ewma} />
                    <Ratio label="Coupled" value={acwr.acwr_coupled} />
                    <Ratio label="Uncoupled" value={acwr.acwr_uncoupled} />
                    <div className="rounded-control bg-surface-1 px-3 py-2">
                      <dt className="text-caption text-ink-3">This week</dt>
                      <dd className="text-lg tabular text-ink-1">{acwr.acute_7d ?? 0} balls</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-ink-1">
                    {acwr.zone_label_plain}. The ratio needs four full weeks so the chronic average means something.
                  </p>
                )}
                {acwr.attribution ? <p>{acwr.attribution}</p> : null}
                {acwr.caveat_plain ? <p className="text-ink-1">{acwr.caveat_plain}</p> : null}
                {acwr.sources?.length ? (
                  <ul className="list-disc pl-5 text-sm text-ink-3">
                    {acwr.sources.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

function Ratio({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="rounded-control bg-surface-1 px-3 py-2">
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className="text-lg tabular text-ink-1">{value !== null ? value.toFixed(2) : "Not enough data"}</dd>
    </div>
  );
}
