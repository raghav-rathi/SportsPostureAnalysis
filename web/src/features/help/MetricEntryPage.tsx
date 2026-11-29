/**
 * One number explained (v7 spec 5.7): the plain definition and how to read it, then your latest value, then
 * "Evidence" and "How this is measured" behind disclosures. The ICC elbow entry shows its fixed sentence only.
 */
import { BookOpen } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useRoute, type FilmGuideSection } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { formatDate } from "../../lib/format";
import { useDictionary, useProgress } from "../../lib/queries";
import { useResearchView } from "../../lib/prefs";
import type { BallView, MetricDictionaryEntry } from "../../lib/types";
import { isRefusedMetric, PHASE_LABEL, VIEW_LABEL } from "../../lib/vocabulary";
import { ElbowAnswer } from "./helpSections";
import { Card, Disclosure, EmptyState, ErrorState, LinkButton, MetricValue, Skeleton, Tag } from "../../ui";

const MATCH_WORD: Record<string, string> = {
  exact: "Measured the same way as ours.",
  close: "Measured in a way close to ours.",
  different: "Measured differently from ours, so it is shown for context only.",
};

const FILM_SECTION: Partial<Record<BallView, FilmGuideSection>> = { behind: "behind", fused: "dual", front_on: "front_on" };

export default function MetricEntryPage() {
  const { params } = useRoute();
  const key = params.key ?? "";
  const dict = useDictionary();
  const entry = dict.data?.find((e) => e.key === key) ?? null;
  const refused = isRefusedMetric(key);
  usePageMeta({
    // First mention on the screen spells out the board.
    title: refused && entry ? entry.plain_label.replace(/\bICC\b/, "International Cricket Council (ICC)") : (entry?.plain_label ?? "Number"),
    eyebrow: entry ? PHASE_LABEL[entry.phase] ?? entry.phase : undefined,
    description: entry && !refused ? entry.definition : undefined,
    crumbs: [
      { label: "Help", href: href.help() },
      { label: "What the numbers mean", href: href.help("metrics") },
    ],
  });

  if (dict.isLoading) return <Skeleton lines={8} className="max-w-3xl" />;
  if (dict.isError) return <ErrorState error={dict.error} onRetry={() => dict.refetch()} />;
  if (!entry)
    return (
      <EmptyState
        icon={<BookOpen size={24} strokeWidth={1.5} />}
        title="No number with that name"
        body="It may have been renamed. The list of numbers has every one the studio measures."
        action={<LinkButton href={href.help("metrics")}>See every number</LinkButton>}
      />
    );
  // The ICC elbow verdict is permanently refused: its entry is the fixed sentence, what it means in plain words and
  // one next step. No number, no verdict.
  if (refused) return <ElbowAnswer className="max-w-3xl text-lg text-ink-2" />;
  return <Entry entry={entry} />;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-line-1 py-3 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-6">
      <dt className="text-label text-ink-3">{label}</dt>
      <dd className="min-w-0 text-base text-ink-2 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Entry({ entry: e }: { entry: MetricDictionaryEntry }) {
  const research = useResearchView();
  const ref = e.reference;
  const views = e.views.map((v) => VIEW_LABEL[v] ?? v);
  return (
    <article className="flex w-full min-w-0 max-w-3xl flex-col gap-10 [overflow-wrap:anywhere]">
      <section aria-labelledby="read-title" className="flex flex-col gap-3">
        <h2 id="read-title" className="text-title text-ink-1">
          How to read it
        </h2>
        {e.convention ? <p className="text-lg text-ink-2">{e.convention}</p> : null}
        <p className="text-base text-ink-2">
          {ref
            ? "Each value comes with a likely range. A status word such as On track or Watch appears only when that range clears the published range for good bowlers."
            : "Each value comes with a likely range. There is no published range to compare it with, so it never gets a status word."}
        </p>
        {research ? <code className="self-start rounded-chip bg-surface-4 px-2 py-0.5 font-mono text-caption text-ink-2">{e.key}</code> : null}
      </section>

      <YourLatest entry={e} views={views} />

      <div className="flex flex-col border-t border-line-1 pt-2">
        <Disclosure label="Evidence">
          <dl className="flex flex-col">
            <Row label="Reference">
              {ref ? (
                <div className="flex flex-col gap-1">
                  <span className="text-ink-1">{ref.cohort}</span>
                  <span className="tabular">
                    {ref.mean !== null && ref.sd !== null ? `Average ${ref.mean}, give or take ${ref.sd}` : null}
                    {ref.lo !== null && ref.hi !== null ? `${ref.mean !== null ? ", range " : "Range "}${ref.lo} to ${ref.hi}` : null}
                    {ref.n ? `, from ${ref.n} bowlers` : null}
                  </span>
                  <span className="text-sm text-ink-3">{MATCH_WORD[ref.definition_match] ?? ref.definition_match}</span>
                  <span className="text-sm text-ink-3">{ref.source}</span>
                </div>
              ) : (
                <span>No published range matches how this is measured, so it reads &quot;No reference&quot;.</span>
              )}
            </Row>
            {e.citations.length ? (
              <Row label="Sources">
                <ul className="flex flex-col gap-1.5 text-sm">
                  {e.citations.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </Row>
            ) : null}
          </dl>
        </Disclosure>
        <Disclosure label="How this is measured">
          <dl className="flex flex-col">
            <Row label="Camera views">{views.length ? views.join(", ") : "None from a single phone."}</Row>
            {e.min_fps ? <Row label="Frame rate">At least {Math.round(e.min_fps)} frames a second for a value to be shown.</Row> : null}
            {e.accuracy_floor ? <Row label="Accuracy limit">{e.accuracy_floor}</Row> : null}
            {e.suppression_rules.length ? (
              <Row label="When it is withheld">
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  {e.suppression_rules.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Row>
            ) : null}
            {e.phone_note ? <Row label="With one phone">{e.phone_note}</Row> : null}
            <Row label="The range">{e.interval_method}</Row>
          </dl>
        </Disclosure>
      </div>
    </article>
  );
}

/** The bowler's newest measured value of this number, with its range and the backend verdict. */
function YourLatest({ entry: e, views }: { entry: MetricDictionaryEntry; views: string[] }) {
  const { bowlerId, bowler } = useCurrentBowler();
  const progress = useProgress(bowlerId, { limit: 50 });
  if (!bowlerId || progress.isLoading) return progress.isLoading ? <Skeleton height={120} className="rounded-card" /> : null;
  const series = progress.data?.series.find((s) => s.metric_key === e.key);
  const point = series?.points.find((p) => p.value !== null && p.ci_low !== null && p.ci_high !== null);
  const ball = point ? progress.data?.deliveries.find((d) => d.id === point.delivery_id) : undefined;

  if (!point) {
    return (
      <section aria-labelledby="latest-title" className="flex flex-col gap-2">
        <h2 id="latest-title" className="text-title text-ink-1">
          Your latest
        </h2>
        <p className="text-base text-ink-2">
          {views.length ? `None of ${bowler?.name ?? "this bowler"}'s balls has measured this yet. Camera views that can: ${views.join(", ")}.` : "One phone cannot measure this."}
        </p>
        {views.length ? (
          <div>
            <LinkButton href={href.filmGuide(FILM_SECTION[e.views[0]] ?? "side_on")} size="sm">
              How to film it
            </LinkButton>
          </div>
        ) : null}
      </section>
    );
  }
  return (
    <section aria-labelledby="latest-title" className="flex flex-col gap-3">
      <h2 id="latest-title" className="text-title text-ink-1">
        Your latest
      </h2>
      <Card className="flex flex-col gap-4">
        <MetricValue
          variant="tile"
          label={e.plain_label}
          metric={{ value: point.value, ci_low: point.ci_low, ci_high: point.ci_high, unit: series!.unit || e.unit, verdict: point.verdict }}
          showStatus
          countUp={false}
        />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-1 pt-3">
          {ball?.is_sample ? <Tag tone="sample">Sample</Tag> : null}
          <a href={href.ball(point.delivery_id)} className="min-w-0 truncate text-base text-ink-1 underline-offset-4 hover:underline">
            {ball?.label ?? "Open the ball"}
          </a>
          <span className="text-label text-ink-3">{formatDate(point.created_at)}</span>
          <a href={href.progress({ metric: e.key })} className="ml-auto text-base text-ink-2 underline-offset-4 hover:text-ink-1 hover:underline">
            See it over time
          </a>
        </div>
      </Card>
    </section>
  );
}
