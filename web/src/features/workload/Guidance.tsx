import { ExternalLink, Sprout } from "lucide-react";
import { href } from "../../app/router";
import type { WorkloadResponse, WorkloadRuleRow, WorkloadSource } from "../../lib/types";
import { Accordion, Card, Section } from "../../ui";
import { formatSourceDate } from "./workloadText";

/** Age-group guidance first (spec 7.8): the ECB and CA tables for this age band, each with its source and date. */
export function Guidance({ data }: { data: WorkloadResponse }) {
  const g = data.guidance;
  const groups = groupBySource(data.rules);
  const isAdult = !!data.adult_note;

  return (
    <Section
      id="guidance"
      title="Age-group guidance"
      description={
        isAdult
          ? `${data.effective_age_band_label}: no published limits`
          : `${data.effective_age_band_label}${data.growth_spurt ? ", one band down for a growth spurt" : ""}`
      }
    >
      <Card className="flex flex-col gap-6">
        {isAdult ? (
          <AdultGuidance data={data} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-line-1 bg-line-1 md:grid-cols-4">
              <Cap label="A spell" value={g.max_overs_per_spell} unit="overs" balls={g.max_balls_per_spell} />
              <Cap label="A day" value={g.max_overs_per_day} unit="overs" balls={g.max_balls_per_day} />
              <div className="bg-surface-2 p-4">
                <div className="text-caption text-ink-3">A week</div>
                {g.weekly_target_overs ? (
                  <>
                    <div className="mt-1 text-title tabular text-ink-1">
                      {g.weekly_target_overs[0]} to {g.weekly_target_overs[1]} <span className="text-base text-ink-2">overs</span>
                    </div>
                    {g.weekly_max_overs ? <div className="text-caption text-ink-3">More than {g.weekly_max_overs} is over</div> : null}
                  </>
                ) : (
                  <div className="mt-1 text-base text-ink-2">No weekly band published</div>
                )}
              </div>
              <div className="bg-surface-2 p-4">
                <div className="text-caption text-ink-3">Bowling days</div>
                {data.max_days_per_week ? (
                  <>
                    <div className="mt-1 text-title tabular text-ink-1">
                      {data.max_days_per_week} <span className="text-base text-ink-2">in 7</span>
                    </div>
                    <div className="text-caption text-ink-3">At most</div>
                  </>
                ) : (
                  <div className="mt-1 text-base text-ink-2">No day limit published</div>
                )}
              </div>
            </div>

            {groups.map(({ source, rows }) => (
              <div key={source.document}>
                <h3 className="text-lg text-ink-1">{source.document.replace(/\s+(for players|\().*$/, "")}</h3>
                <ul className="mt-2 divide-y divide-line-1 border-y border-line-1">
                  {rows.map((r) => (
                    <li key={r.id} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,14rem)_1fr] sm:gap-4">
                      <span className="text-sm font-medium text-ink-2">{ruleTopic(r)}</span>
                      <span className="text-base text-ink-1">{r.limit_text}</span>
                    </li>
                  ))}
                </ul>
                <SourceLine source={source} />
              </div>
            ))}

            <Accordion
              className="bg-surface-1"
              items={[
                {
                  id: "growth",
                  title: "Growth spurts and coming back after a break",
                  meta: data.growth_spurt ? "Growth spurt on" : undefined,
                  content: <GrowthAndRamp data={data} />,
                },
                ...(data.ca_notes.length
                  ? [
                      {
                        id: "ca",
                        title: "Cricket Australia also advises",
                        meta: `${data.ca_notes.length} notes`,
                        content: (
                          <ul className="list-disc space-y-1.5 pl-5 marker:text-ink-4">
                            {data.ca_notes.map((n) => (
                              <li key={n}>{n}</li>
                            ))}
                          </ul>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </>
        )}
      </Card>
    </Section>
  );
}

function Cap({ label, value, unit, balls }: { label: string; value: number | null | undefined; unit: string; balls: number | null }) {
  return (
    <div className="bg-surface-2 p-4">
      <div className="text-caption text-ink-3">{label}</div>
      {value ? (
        <>
          <div className="mt-1 text-title tabular text-ink-1">
            {value} <span className="text-base text-ink-2">{unit}</span>
          </div>
          {balls ? <div className="text-caption tabular text-ink-3">At most, {balls} balls</div> : null}
        </>
      ) : (
        <div className="mt-1 text-base text-ink-2">No limit published</div>
      )}
    </div>
  );
}

/** Rule labels carry a "(last 7 days)" window that belongs in This week, not in the guidance table. */
function ruleTopic(r: WorkloadRuleRow): string {
  return r.label_plain.replace(/\s*\((last|this) [^)]*\)\s*$/i, "").replace(/ in the last \d+$/i, "");
}

function groupBySource(rules: WorkloadRuleRow[]): Array<{ source: WorkloadSource; rows: WorkloadRuleRow[] }> {
  const out: Array<{ source: WorkloadSource; rows: WorkloadRuleRow[] }> = [];
  for (const r of rules) {
    const hit = out.find((g) => g.source.document === r.source.document);
    if (hit) hit.rows.push(r);
    else out.push({ source: r.source, rows: [r] });
  }
  return out;
}

export function SourceLine({ source }: { source: WorkloadSource }) {
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-3">
      <span>
        {source.document}, {formatSourceDate(source.date)}
      </span>
      <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink-2 underline-offset-2 hover:text-ink-1 hover:underline">
        Read the source <ExternalLink size={12} aria-hidden />
      </a>
      {source.mirror_url ? (
        <a href={source.mirror_url} target="_blank" rel="noreferrer" className="text-ink-3 underline-offset-2 hover:text-ink-1 hover:underline">
          Mirror
        </a>
      ) : null}
    </p>
  );
}

function GrowthAndRamp({ data }: { data: WorkloadResponse }) {
  const rt = data.return_template;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="rounded-control border border-line-1 bg-surface-1 p-4">
        <div className="flex items-center gap-2 text-lg text-ink-1">
          <Sprout size={18} strokeWidth={1.75} className="text-ink-2" aria-hidden />
          Growth spurt
        </div>
        <p className="mt-2 text-base text-ink-2">
          {data.growth_spurt_note ??
            "During a fast growth spurt the guidelines apply the limits of the age band below. Turn on the growth-spurt setting in the bowler's profile and these numbers follow it."}
        </p>
        {!data.growth_spurt ? (
          <a href={href.settings("profile")} className="mt-2 inline-block text-sm text-ink-2 underline underline-offset-2 hover:text-ink-1">
            Open the profile
          </a>
        ) : null}
      </div>
      {rt ? (
        <div className="rounded-control border border-line-1 bg-surface-1 p-4">
          <div className="text-lg text-ink-1">Coming back after a break</div>
          <p className="mt-2 text-base text-ink-2">{rt.how_to_use}</p>
          <table className="mt-3 w-full text-sm">
            <caption className="sr-only">Overs per week after a break</caption>
            <thead>
              <tr className="text-left text-caption text-ink-3">
                <th className="pb-1 font-medium">Break</th>
                <th className="pb-1 text-right font-medium">Overs a week</th>
              </tr>
            </thead>
            <tbody>
              {rt.rows.map((row) => (
                <tr key={row.break} className="border-t border-line-1">
                  <td className="py-1.5 text-ink-2">{row.break === "follow-on" ? "Following week" : row.break}</td>
                  <td className="py-1.5 text-right tabular text-ink-1">
                    {row.overs[0]} to {row.overs[1]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rt.current ? (
            <p className="mt-3 rounded-chip bg-surface-3 px-3 py-2 text-sm text-ink-1">
              Back after {rt.current.break_weeks} weeks off: week {rt.current.week_of_return} of the return, {rt.current.suggested_overs[0]} to{" "}
              {rt.current.suggested_overs[1]} overs suggested, {rt.current.overs_7d} so far.
            </p>
          ) : null}
          <SourceLine source={rt.source} />
        </div>
      ) : null}
    </div>
  );
}

function AdultGuidance({ data }: { data: WorkloadResponse }) {
  return (
    <>
      <p className="max-w-[70ch] text-base text-ink-1">{data.adult_note}</p>
      {data.research_anchors.length ? (
        <div>
          <h3 className="text-lg text-ink-1">Research findings, for context</h3>
          <ul className="mt-2 divide-y divide-line-1 border-y border-line-1">
            {data.research_anchors.map((a) => (
              <li key={a.id} className="py-3">
                <p className="text-base text-ink-2">{a.text}</p>
                <a href={a.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-caption text-ink-3 hover:text-ink-1 hover:underline">
                  {a.source} <ExternalLink size={12} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
