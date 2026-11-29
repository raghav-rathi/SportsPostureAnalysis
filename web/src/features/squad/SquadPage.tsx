import { useMemo, useState } from "react";
import { UserPlus, Users } from "lucide-react";
import { AddBowlerDialog } from "../../app/AddBowlerDialog";
import { usePageMeta } from "../../app/pageMeta";
import { href, navigate } from "../../app/router";
import { setCurrentBowlerId, useCurrentBowler } from "../../lib/bowler";
import { formatDate } from "../../lib/format";
import { useGuide, useNextStep, useSquad } from "../../lib/queries";
import type { SquadEntry } from "../../lib/types";
import { ageBandShort, ARM_LABEL } from "../../lib/vocabulary";
import { Avatar, Button, EmptyState, ErrorState, Skeleton, Tag } from "../../ui";
import { useSampleBowlerIds } from "../../lib/bowler";
import { useMetricNames } from "../library/ballCards";
import { AssignDialog } from "./AssignDialog";

const WEEK_WORD: Record<string, string | undefined> = {
  within: "Within the guideline",
  over: "Over the guideline",
  under: "Below the suggested band",
};

export default function SquadPage() {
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
  const hasBowlers = entries.length > 0;
  const actions = useMemo(
    () =>
      hasBowlers ? (
        <Button variant="primary" icon={<UserPlus size={16} strokeWidth={1.5} />} onClick={() => setAdding(true)}>
          Add bowler
        </Button>
      ) : undefined,
    [hasBowlers]
  );
  usePageMeta({
    title: "Squad",
    description: hasBowlers
      ? `${entries.length} ${entries.length === 1 ? "bowler" : "bowlers"}.${flagged ? ` ${flagged} reported pain.` : ""} Balls this week are checked against each bowler's age-group guidance.`
      : "Every bowler you coach, their focus and their bowling this week.",
    actions,
  });

  return (
    <div className="flex flex-col gap-6">
      {squad.isError && !squad.data ? (
        <ErrorState error={squad.error} onRetry={() => squad.refetch()} retrying={squad.isFetching} />
      ) : squad.isLoading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} height={88} className="rounded-card" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<Users size={24} strokeWidth={1.5} />}
          title="No bowlers yet"
          body="Add each bowler you coach. Their balls, bowling load and focus stay separate, and you can switch between them from the bowler menu."
          action={
            <Button variant="primary" icon={<UserPlus size={16} strokeWidth={1.5} />} onClick={() => setAdding(true)}>
              Add bowler
            </Button>
          }
        />
      ) : (
        <div>
          <div className="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto] gap-6 px-4 pb-2 text-label text-ink-3 lg:grid" aria-hidden>
            <span>Bowler</span>
            <span>Last session</span>
            <span>Focus</span>
            <span>This week</span>
            <span className="w-[13.5rem]" />
          </div>
          <ul className="flex flex-col border-t border-line-1">
            {sorted.map((e) =>
              e.pain_flag ? (
                <PainRow key={e.bowler.id} entry={e} sample={kinds.isSample(e.bowler)} onAssign={() => setAssigning(e)} />
              ) : (
                <BowlerRow key={e.bowler.id} entry={e} sample={kinds.isSample(e.bowler)} onAssign={() => setAssigning(e)} />
              )
            )}
          </ul>
        </div>
      )}

      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
      {assigning ? <AssignDialog bowlerId={assigning.bowler.id} bowlerName={assigning.bowler.name} open={!!assigning} onClose={() => setAssigning(null)} /> : null}
    </div>
  );
}

function open(id: string) {
  setCurrentBowlerId(id);
  navigate(href.home());
}

function Who({ entry, sample }: { entry: SquadEntry; sample: boolean }) {
  const { bowlerId } = useCurrentBowler();
  const b = entry.bowler;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={b.name} />
      <div className="min-w-0">
        <p className="truncate text-base text-ink-1">{b.name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-3">
          {ageBandShort(b.age_band)} · {ARM_LABEL[b.bowling_arm]}
          {sample ? <Tag tone="sample">Sample</Tag> : null}
          {b.id === bowlerId ? <Tag tone="accent">Current</Tag> : null}
        </p>
      </div>
    </div>
  );
}

function RowActions({ entry, onAssign }: { entry: SquadEntry; onAssign: () => void }) {
  return (
    <div className="flex shrink-0 flex-wrap gap-2 lg:w-[13.5rem] lg:justify-end">
      <Button size="sm" onClick={() => open(entry.bowler.id)}>
        Open
      </Button>
      <Button size="sm" variant="ghost" onClick={onAssign}>
        Assign work
      </Button>
    </div>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-label text-ink-3 lg:sr-only">{label}</p>
      <div className="mt-0.5 text-base text-ink-2 lg:mt-0">{children}</div>
    </div>
  );
}

function BowlerRow({ entry, sample, onAssign }: { entry: SquadEntry; sample: boolean; onAssign: () => void }) {
  const names = useMetricNames();
  const guide = useGuide();
  const focus = entry.focus;
  const checkpoint = focus?.checkpoint_id ? guide.data?.checkpoints.find((c) => c.id === focus.checkpoint_id) : undefined;
  const changes = entry.trends.filter((t) => t.verdict === "changed_up" || t.verdict === "changed_down");
  const week = WEEK_WORD[entry.week.status];
  return (
    <li className="grid gap-4 border-b border-line-1 px-4 py-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-6">
      <Who entry={entry} sample={sample} />
      <Cell label="Last session">
        {entry.last_session ? (
          <a href={href.session(entry.last_session.id)} className="text-ink-1 underline-offset-4 hover:underline">
            {formatDate(entry.last_session.created_at)}, {entry.last_session.balls} {entry.last_session.balls === 1 ? "ball" : "balls"}
          </a>
        ) : (
          <span className="text-ink-3">None yet</span>
        )}
      </Cell>
      <Cell label="Focus">
        {focus ? <span className="text-ink-1">{checkpoint?.title ?? names(focus.metric_key)}</span> : <span className="text-ink-3">Not chosen yet</span>}
        {changes.length ? (
          <span className="mt-0.5 block truncate text-sm text-ink-3">
            Real change: {changes.map((t) => `${names(t.metric_key)} ${t.verdict === "changed_up" ? "up" : "down"}`).join(", ")}
          </span>
        ) : null}
      </Cell>
      <Cell label="This week">
        <span className="text-ink-1 tabular">
          {entry.week.balls} balls, {entry.week.bowling_days} {entry.week.bowling_days === 1 ? "day" : "days"}
        </span>
        {week ? <span className="mt-0.5 block text-sm text-ink-3">{week}</span> : null}
      </Cell>
      <RowActions entry={entry} onAssign={onAssign} />
    </li>
  );
}

/** A pain report replaces the row with the backend's rest-and-get-checked step: no load or focus prompts. */
function PainRow({ entry, sample, onAssign }: { entry: SquadEntry; sample: boolean; onAssign: () => void }) {
  const step = useNextStep(entry.bowler.id);
  const rest = step.data?.kind === "rest" ? step.data : null;
  return (
    <li className="inverted my-2 grid gap-4 rounded-card px-4 py-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,3.3fr)_auto] lg:items-center lg:gap-6">
      <Who entry={entry} sample={sample} />
      <div className="min-w-0" role="note">
        {step.isLoading ? (
          <Skeleton lines={2} />
        ) : (
          <>
            <p className="text-base text-ink-1">{rest?.title ?? "Pain reported when bowling"}</p>
            <p className="mt-0.5 text-sm text-ink-2">{rest?.body ?? "This bowler reported pain in a recent log. Check in with them before they bowl again."}</p>
          </>
        )}
      </div>
      <RowActions entry={entry} onAssign={onAssign} />
    </li>
  );
}
