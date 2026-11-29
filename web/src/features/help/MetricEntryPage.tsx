import { BookOpen, LineChart } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, useRoute } from "../../app/router";
import { useDictionary } from "../../lib/queries";
import { useResearchView } from "../../lib/prefs";
import type { MetricDictionaryEntry } from "../../lib/types";
import { ICC_ELBOW_SENTENCE, isRefusedMetric, PHASE_LABEL, VIEW_LABEL } from "../../lib/vocabulary";
import { EmptyState, ErrorState, LinkButton, Skeleton, Tag } from "../../ui";

const MATCH_WORD: Record<string, string> = {
  exact: "Same definition as ours",
  close: "Close to our definition",
  different: "Defined differently from ours, shown for context only",
};

export default function MetricEntryPage() {
  const { params } = useRoute();
  const key = params.key ?? "";
  const dict = useDictionary();
  const entry = dict.data?.find((e) => e.key === key) ?? null;
  usePageMeta({
    title: entry?.plain_label ?? "Metric",
    crumbs: [
      { label: "Help", href: href.help() },
      { label: "Metrics", href: href.help("metrics") },
    ],
  });

  if (dict.isLoading) return <Skeleton lines={8} className="max-w-3xl" />;
  if (dict.isError) return <ErrorState error={dict.error} onRetry={() => dict.refetch()} />;
  if (!entry)
    return (
      <EmptyState
        icon={<BookOpen size={24} strokeWidth={1.75} />}
        title="No metric with that name"
        body="It may have been renamed. The dictionary lists every metric the studio measures."
        action={<LinkButton href={href.help("metrics")}>Open the dictionary</LinkButton>}
      />
    );
  return <Entry entry={entry} />;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 border-t border-line-1 py-4 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-6">
      <dt className="text-sm font-medium text-ink-3">{label}</dt>
      <dd className="min-w-0 text-base text-ink-1 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Entry({ entry: e }: { entry: MetricDictionaryEntry }) {
  const research = useResearchView();
  const ref = e.reference;
  // The ICC elbow verdict is permanently refused: no number, frame rate or Progress chart can unlock it.
  const refused = isRefusedMetric(e.key);
  return (
    <article className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-6 [overflow-wrap:anywhere]">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Tag>{PHASE_LABEL[e.phase] ?? e.phase}</Tag>
          {e.unit ? <Tag>{e.unit === "deg" ? "degrees" : e.unit}</Tag> : null}
          {research ? <code className="max-w-full break-all rounded-chip bg-surface-3 px-2 py-0.5 font-mono text-caption text-ink-2">{e.key}</code> : null}
        </div>
        <h2 className="text-headline text-ink-1">{e.plain_label}</h2>
        {e.label !== e.plain_label ? <p className="text-base text-ink-3">Also called: {e.label}</p> : null}
        <p className="text-lg text-ink-2">{e.definition}</p>
        {refused ? (
          <p className="rounded-control border border-line-1 bg-surface-1 p-4 text-base text-ink-1">{ICC_ELBOW_SENTENCE}</p>
        ) : (
          <div>
            <LinkButton href={href.progress({ metric: e.key })} variant="secondary" size="sm" icon={<LineChart size={16} strokeWidth={1.75} />}>
              See it in Progress
            </LinkButton>
          </div>
        )}
      </header>

      <dl className="flex flex-col">
        <Row label="Sign convention">{e.convention || "No sign convention: always a positive size."}</Row>
        <Row label="Views that can measure it">
          <div className="flex flex-wrap gap-1.5">
            {e.views.length ? e.views.map((v) => <Tag key={v}>{VIEW_LABEL[v] ?? v}</Tag>) : <span className="text-ink-3">None from a single phone.</span>}
          </div>
        </Row>
        {e.min_fps && !refused ? <Row label="Frame rate">At least {Math.round(e.min_fps)} fps for a number to be shown.</Row> : null}
        <Row label="How the range is worked out">{e.interval_method}</Row>
        {e.accuracy_floor ? <Row label="Accuracy floor">{e.accuracy_floor}</Row> : null}
        {e.suppression_rules.length ? (
          <Row label="When it is not shown">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {e.suppression_rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Row>
        ) : null}
        <Row label="Reference">
          {ref ? (
            <div className="flex flex-col gap-1">
              <span>{ref.cohort}</span>
              <span className="text-ink-2 tabular">
                {ref.mean !== null && ref.sd !== null ? `Mean ${ref.mean} ± ${ref.sd} SD` : null}
                {ref.lo !== null && ref.hi !== null ? `${ref.mean !== null ? ", band " : "Band "}${ref.lo} to ${ref.hi}` : null}
                {ref.n ? `, n = ${ref.n}` : null}
              </span>
              <span className="text-sm text-ink-3">{MATCH_WORD[ref.definition_match] ?? ref.definition_match}</span>
              <span className="text-sm text-ink-3">{ref.source}</span>
            </div>
          ) : (
            <span className="text-ink-2">No validated reference, so this number never gets a status word. It reads "Measured, no validated reference".</span>
          )}
        </Row>
        {e.phone_note ? <Row label="Filming with one phone">{e.phone_note}</Row> : null}
        {e.citations.length ? (
          <Row label="Sources">
            <ul className="flex flex-col gap-1.5 text-sm text-ink-2">
              {e.citations.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Row>
        ) : null}
      </dl>
    </article>
  );
}
