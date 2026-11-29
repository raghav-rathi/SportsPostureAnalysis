import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, ClipboardList, HeartPulse, UserPlus, Users } from "lucide-react";
import { AddBowlerDialog } from "../../app/AddBowlerDialog";
import { usePageMeta } from "../../app/pageMeta";
import { href, navigate } from "../../app/router";
import { setCurrentBowlerId, useCurrentBowler } from "../../lib/bowler";
import { formatDate } from "../../lib/format";
import { useSquad } from "../../lib/queries";
import type { SquadEntry } from "../../lib/types";
import { ageBandShort } from "../../lib/vocabulary";
import { ArmBadge, Avatar, Button, EmptyState, ErrorState, Skeleton, Tag, cx } from "../../ui";
import { useSampleBowlerIds } from "../home/sampleBowlers";
import { useMetricNames } from "../library/ballCards";
import { AssignDialog } from "./AssignDialog";

const WEEK_WORD: Record<string, { word: string; tone: "positive" | "warning" | "neutral" } | undefined> = {
  within: { word: "Within the guideline", tone: "positive" },
  over: { word: "Over the guideline", tone: "warning" },
  under: { word: "Below the suggested band", tone: "neutral" },
};

export default function SquadPage() {
  usePageMeta({ title: "Squad" });
  const squad = useSquad();
  const kinds = useSampleBowlerIds();
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState<SquadEntry | null>(null);
  const entries = squad.data ?? [];
  // Real bowlers first; flagged bowlers first within them so a coach sees them straight away.
  const sorted = [...entries].sort(
    (a, b) => Number(kinds.isSample(a.bowler)) - Number(kinds.isSample(b.bowler)) || Number(b.pain_flag) - Number(a.pain_flag) || a.bowler.name.localeCompare(b.bowler.name)
  );
  const flagged = entries.filter((e) => e.pain_flag).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-title text-ink-1">
            {entries.length} {entries.length === 1 ? "bowler" : "bowlers"}
          </h2>
          <p className="mt-1 text-base text-ink-3">
            {flagged ? `${flagged} reported pain this week. ` : ""}Balls this week are checked against each bowler&apos;s age-group guidance.
          </p>
        </div>
        <Button variant="primary" icon={<UserPlus size={16} strokeWidth={1.75} />} onClick={() => setAdding(true)}>
          Add bowler
        </Button>
      </div>

      {squad.isError && !squad.data ? (
        <ErrorState error={squad.error} onRetry={() => squad.refetch()} retrying={squad.isFetching} />
      ) : squad.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} height={260} className="rounded-card" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<Users size={24} strokeWidth={1.75} />}
          title="No bowlers yet"
          body="Add each bowler you coach. Their balls, workload and focus stay separate, and you can switch between them from the top bar."
          action={
            <Button variant="primary" icon={<UserPlus size={16} strokeWidth={1.75} />} onClick={() => setAdding(true)}>
              Add bowler
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sorted.map((e) => (
            <BowlerCard key={e.bowler.id} entry={e} sample={kinds.isSample(e.bowler)} onAssign={() => setAssigning(e)} />
          ))}
        </ul>
      )}

      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
      {assigning ? (
        <AssignDialog bowlerId={assigning.bowler.id} bowlerName={assigning.bowler.name} open={!!assigning} onClose={() => setAssigning(null)} />
      ) : null}
    </div>
  );
}

function BowlerCard({ entry, sample, onAssign }: { entry: SquadEntry; sample: boolean; onAssign: () => void }) {
  const names = useMetricNames();
  const { bowlerId } = useCurrentBowler();
  const b = entry.bowler;
  const week = WEEK_WORD[entry.week.status];
  const changes = entry.trends.filter((t) => t.verdict === "changed_up" || t.verdict === "changed_down");
  const open = () => {
    setCurrentBowlerId(b.id);
    navigate(href.home());
  };
  return (
    <li className={cx("card-surface flex flex-col gap-4 p-5", entry.pain_flag && "border-warning/50")}>
      <div className="flex items-start gap-3">
        <Avatar name={b.name} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg text-ink-1">{b.name}</h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-ink-3">
            <ArmBadge arm={b.bowling_arm} />
            {ageBandShort(b.age_band)}
            {sample ? <Tag tone="sample">Sample</Tag> : null}
            {b.id === bowlerId ? <Tag tone="accent">Current</Tag> : null}
          </p>
        </div>
      </div>

      {entry.pain_flag ? (
        <div className="flex items-start gap-2 rounded-control border border-warning/40 bg-warning/10 p-3 text-sm text-ink-1" role="note">
          <HeartPulse size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-warning" aria-hidden />
          <span>
            <span className="font-medium">Check in with this bowler.</span> They reported pain when bowling in a recent log.
          </span>
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div>
          <dt className="text-ink-3">Last session</dt>
          <dd className="mt-0.5 text-ink-1">
            {entry.last_session ? (
              <a href={href.session(entry.last_session.id)} className="hover:underline">
                {formatDate(entry.last_session.created_at)}, {entry.last_session.balls} {entry.last_session.balls === 1 ? "ball" : "balls"}
              </a>
            ) : (
              <span className="text-ink-3">None yet</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">This week</dt>
          <dd className="mt-0.5 text-ink-1 tabular">
            {entry.week.balls} balls, {entry.week.bowling_days} {entry.week.bowling_days === 1 ? "day" : "days"}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-ink-3">Focus</dt>
          <dd className="mt-0.5 text-ink-1">{entry.focus ? names(entry.focus.metric_key) : <span className="text-ink-3">No focus set</span>}</dd>
        </div>
      </dl>

      <div className="flex flex-col gap-2">
        {week ? <Tag tone={week.tone} className="self-start">{week.word}</Tag> : null}
        <p className="text-caption text-ink-3">{entry.week.note}</p>
      </div>

      {changes.length ? (
        <ul className="flex flex-col gap-1 border-t border-line-1 pt-3" aria-label="Real changes">
          <li className="text-caption text-ink-3">Real changes, beyond both ranges</li>
          {changes.slice(0, 3).map((t) => (
            <li key={t.metric_key} className="flex items-center gap-2 text-sm text-ink-2">
              {t.verdict === "changed_up" ? <ArrowUpRight size={16} strokeWidth={2} aria-label="up" /> : <ArrowDownRight size={16} strokeWidth={2} aria-label="down" />}
              <span className="truncate">{names(t.metric_key)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        <Button variant="primary" size="sm" onClick={open}>
          Open
        </Button>
        <Button size="sm" icon={<ClipboardList size={16} strokeWidth={1.75} />} onClick={onAssign}>
          Assign focus or drill
        </Button>
      </div>
    </li>
  );
}
