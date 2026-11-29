import { ExternalLink } from "lucide-react";
import { href } from "../../app/router";
import type { WorkloadResponse, WorkloadRuleRow, WorkloadSource } from "../../lib/types";
import { Card, Disclosure } from "../../ui";
import { formatSourceDate } from "./workloadText";

/**
 * The age-group guidance: the ECB and Cricket Australia limits for this age band, each with its source and
 * date, in the backend's words. Adults have no published limits, so they get the backend's note only when
 * This week does not already show it.
 */
export function Guidance({ data }: { data: WorkloadResponse }) {
  const g = data.guidance;
  const groups = groupBySource(data.rules);

  if (data.adult_note) {
    return data.adult_note === data.week_note ? null : <p className="max-w-[70ch] text-base text-ink-2">{data.adult_note}</p>;
  }

  return (
    <Card as="section" aria-labelledby="guidance-title" className="flex flex-col gap-6">
      <div>
        <h2 id="guidance-title" className="text-title text-ink-1">
          Age-group guidance
        </h2>
        <p className="mt-1 text-label text-ink-3">
          {data.effective_age_band_label}
          {data.growth_spurt ? " · one band down for a growth spurt" : ""}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
        <Cap label="A spell" value={g.max_overs_per_spell} unit="overs" balls={g.max_balls_per_spell} />
        <Cap label="A day" value={g.max_overs_per_day} unit="overs" balls={g.max_balls_per_day} />
        <div>
          <dt className="text-label text-ink-3">A week</dt>
          {g.weekly_target_overs ? (
            <dd>
              <div className="mt-1 text-title tabular text-ink-1">
                {g.weekly_target_overs[0]} to {g.weekly_target_overs[1]} <span className="text-base text-ink-3">overs</span>
              </div>
              {g.weekly_max_overs ? <div className="text-caption text-ink-3">More than {g.weekly_max_overs} is over</div> : null}
            </dd>
          ) : (
            <dd className="mt-1 text-base text-ink-2">No weekly band published</dd>
          )}
        </div>
        <div>
          <dt className="text-label text-ink-3">Bowling days</dt>
          {data.max_days_per_week ? (
            <dd>
              <div className="mt-1 text-title tabular text-ink-1">
                {data.max_days_per_week} <span className="text-base text-ink-3">in 7</span>
              </div>
              <div className="text-caption text-ink-3">At most</div>
            </dd>
          ) : (
            <dd className="mt-1 text-base text-ink-2">No day limit published</dd>
          )}
        </div>
      </dl>

      {groups.map(({ source, rows }) => (
        <div key={source.document}>
          <h3 className="text-base font-medium text-ink-1">{source.document.replace(/\s+(for players|\().*$/, "")}</h3>
          <ul className="mt-2 divide-y divide-line-1 border-y border-line-1">
            {rows.map((r) => (
              <li key={r.id} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,14rem)_1fr] sm:gap-4">
                <span className="text-sm text-ink-3">{ruleTopic(r)}</span>
                <span className="text-base text-ink-1">{r.limit_text}</span>
              </li>
            ))}
          </ul>
          <SourceLine source={source} />
        </div>
      ))}

      <div className="flex flex-col">
        <Disclosure label={data.growth_spurt ? "Growth spurts (on) and coming back after a break" : "Growth spurts and coming back after a break"}>
          <GrowthAndRamp data={data} />
        </Disclosure>
        {data.ca_notes.length ? (
          <Disclosure label="Cricket Australia also advises">
            <ul className="list-disc space-y-1.5 pl-5 marker:text-ink-4">
              {data.ca_notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
      </div>
    </Card>
  );
}

function Cap({ label, value, unit, balls }: { label: string; value: number | null | undefined; unit: string; balls: number | null }) {
  return (
    <div>
      <dt className="text-label text-ink-3">{label}</dt>
      {value ? (
        <dd>
          <div className="mt-1 text-title tabular text-ink-1">
            {value} <span className="text-base text-ink-3">{unit}</span>
          </div>
          {balls ? <div className="text-caption tabular text-ink-3">At most, {balls} balls</div> : null}
        </dd>
      ) : (
        <dd className="mt-1 text-base text-ink-2">No limit published</dd>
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
        Read the source <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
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
      <div>
        <h4 className="text-base font-medium text-ink-1">Growth spurt</h4>
        <p className="mt-1 text-base text-ink-2">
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
        <div>
          <h4 className="text-base font-medium text-ink-1">Coming back after a break</h4>
          <p className="mt-1 text-base text-ink-2">{rt.how_to_use}</p>
          <table className="mt-3 w-full text-sm">
            <caption className="sr-only">Overs per week after a break</caption>
            <thead>
              <tr className="text-left text-label text-ink-3">
                <th className="pb-1 font-normal">Break</th>
                <th className="pb-1 text-right font-normal">Overs a week</th>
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
            <p className="mt-3 border-l-2 border-ink-1 pl-3 text-sm text-ink-1">
              Back after {rt.current.break_weeks} weeks off: week {rt.current.week_of_return} of the return, {rt.current.suggested_overs[0]} to {rt.current.suggested_overs[1]} overs
              suggested, {rt.current.overs_7d} so far.
            </p>
          ) : null}
          <SourceLine source={rt.source} />
        </div>
      ) : null}
    </div>
  );
}

/** Research findings for context (adults), shown behind "Evidence". */
export function ResearchFindings({ anchors }: { anchors: WorkloadResponse["research_anchors"] }) {
  if (!anchors.length) return null;
  return (
    <div>
      <h3 className="text-base font-medium text-ink-1">Research findings, for context</h3>
      <ul className="mt-2 divide-y divide-line-1 border-y border-line-1">
        {anchors.map((a) => (
          <li key={a.id} className="py-3">
            <p className="text-base text-ink-2">{a.text}</p>
            <a href={a.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-caption text-ink-3 hover:text-ink-1 hover:underline">
              {a.source} <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
