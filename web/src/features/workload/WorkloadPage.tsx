import { useEffect, useRef } from "react";
import { HeartPulse } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { useRoute } from "../../app/router";
import { useWorkload } from "../../lib/queries";
import type { AcwrSummary, BowlerSummary } from "../../lib/types";
import { Card, Disclosure, ErrorState } from "../../ui";
import { useSampleBowlerIds } from "../../lib/bowler";
import { BowlerGate, PageSkeleton } from "../progress/BowlerGate";
import { Guidance, ResearchFindings } from "./Guidance";
import { MonthHeatmap } from "./MonthHeatmap";
import { RecentLogs } from "./RecentLogs";
import { ThisWeek } from "./ThisWeek";
import { WorkloadLogger } from "./WorkloadLogger";

export default function WorkloadPage() {
  usePageMeta({ title: "Bowling load", description: "How many balls you bowl each day and week, checked against the published guidance for your age." });
  return <BowlerGate what="Bowling load">{(bowler) => <WorkloadView bowler={bowler} />}</BowlerGate>;
}

function WorkloadView({ bowler }: { bowler: BowlerSummary }) {
  const q = useWorkload(bowler.id);
  const sampleBowler = useSampleBowlerIds().isSample(bowler);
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
  const acwr = data.acwr_summary;

  return (
    <div className="flex flex-col gap-10">
      {data.pain_reported ? (
        <Card inverted role="status" className="flex gap-4">
          <HeartPulse size={20} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
          <div>
            <h2 className="text-lg">Pain when bowling was reported this week</h2>
            <p className="mt-1 max-w-[70ch] text-base opacity-80">{data.referral_text}</p>
          </div>
        </Card>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <ThisWeek data={data} bowlerId={bowler.id} sampleBowler={sampleBowler} />
        <WorkloadLogger ref={loggerRef} bowlerId={bowler.id} referralText={data.referral_text} />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <MonthHeatmap logs={data.logs} dayLimit={data.guidance.max_balls_per_day} />
        <RecentLogs bowlerId={bowler.id} logs={data.logs} />
      </div>

      <Guidance data={data} />

      <Disclosure label="Evidence">
        <div className="flex max-w-[80ch] flex-col gap-6">
          <ResearchFindings anchors={data.research_anchors} />
          <AcwrDetail acwr={acwr} />
        </div>
      </Disclosure>

      <p className="max-w-[80ch] text-sm text-ink-3">{data.medical_disclaimer}</p>
    </div>
  );
}

/** The acute to chronic ratio: shown only after four weeks of logs, always with its caveats. */
function AcwrDetail({ acwr }: { acwr: AcwrSummary }) {
  return (
    <div className="flex flex-col gap-3 text-base text-ink-2">
      <h3 className="text-base font-medium text-ink-1">This week against the last four weeks</h3>
      {acwr.available ? (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <Ratio label="Smoothed" value={acwr.acwr_ewma} />
          <Ratio label="Coupled" value={acwr.acwr_coupled} />
          <Ratio label="Uncoupled" value={acwr.acwr_uncoupled} />
          <div>
            <dt className="text-label text-ink-3">This week</dt>
            <dd className="text-lg tabular text-ink-1">{acwr.acute_7d ?? 0} balls</dd>
          </div>
        </dl>
      ) : null}
      <p className="text-ink-1">
        {acwr.zone_label_plain}
        {acwr.available ? "" : ". The ratio needs four full weeks of logs so the longer average means something."}
      </p>
      {acwr.attribution ? <p>{acwr.attribution}</p> : null}
      {acwr.caveat_plain ? <p>{acwr.caveat_plain}</p> : null}
      {acwr.sources?.length ? (
        <ul className="list-disc pl-5 text-sm text-ink-3">
          {acwr.sources.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Ratio({ label, value }: { label: string; value: number | null }) {
  return (
    <div>
      <dt className="text-label text-ink-3">{label}</dt>
      <dd className="text-lg tabular text-ink-1">{value !== null ? value.toFixed(2) : "Not enough data"}</dd>
    </div>
  );
}
