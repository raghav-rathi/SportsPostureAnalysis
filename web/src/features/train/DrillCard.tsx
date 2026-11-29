import { useState } from "react";
import { CalendarPlus, CalendarX, CheckCircle2, ShieldAlert } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { formatDate, isoLocalDate } from "../../lib/format";
import { useLogDrill } from "../../lib/queries";
import type { Drill, PlanLogEntry } from "../../lib/types";
import { Accordion, Button, Card, Input, NumberStepper, Tag, toast } from "../../ui";
import { DrillSchematic } from "./DrillSchematic";

export const LEVEL_LABEL: Record<number, string> = { 1: "Level 1", 2: "Level 2", 3: "Level 3", 4: "Level 4" };

/** Some drills carry a caution line (pain means stop) next to their evidence. */
type DrillWithCaution = Drill & { caution?: string };

/**
 * The drill card (spec 7.7): animated schematic, steps, constraints, cues, the exit criterion, the evidence,
 * and a rep logger. Assigning adds it to this week's plan.
 */
export function DrillCard({
  drill,
  bowlerId,
  logs,
  assigned,
  onToggleAssign,
  assigning,
  focusLabel,
}: {
  drill: Drill;
  bowlerId: string;
  logs: PlanLogEntry[];
  assigned: boolean;
  onToggleAssign: () => void;
  assigning: boolean;
  focusLabel: string | null;
}) {
  const mine = logs.filter((l) => l.drill_id === drill.id).sort((a, b) => b.date.localeCompare(a.date));
  const caution = (drill as DrillWithCaution).caution;
  return (
    <Card as="article" flush aria-labelledby={`drill-${drill.id}`} className="overflow-hidden">
      <div className="grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="border-b border-line-1 p-5 lg:border-b-0 lg:border-r">
          <DrillSchematic id={drill.schematic} />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Tag>{LEVEL_LABEL[drill.level]}</Tag>
            <Tag>{capitalise(drill.body_area)}</Tag>
            {drill.general ? <Tag tone="info">General drill</Tag> : null}
            {focusLabel ? <Tag tone="accent">For: {focusLabel}</Tag> : null}
          </div>
          <h3 id={`drill-${drill.id}`} className="mt-3 text-title text-ink-1">
            {drill.title}
          </h3>
          <div className="mt-4 rounded-control border border-line-2 bg-surface-1 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-ink-1">
              <CheckCircle2 size={16} className="text-positive" aria-hidden /> Move on when
            </div>
            <p className="mt-1 text-base text-ink-2">{drill.exit_criterion}</p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant={assigned ? "secondary" : "primary"} icon={assigned ? <CalendarX size={16} /> : <CalendarPlus size={16} />} onClick={onToggleAssign} loading={assigning}>
              {assigned ? "Remove from this week" : "Add to this week"}
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-5 p-5">
          <ListBlock title="Steps" items={drill.steps} ordered />
          {drill.constraints.length ? <ListBlock title="Keep to" items={drill.constraints} /> : null}
          {drill.cues.length ? (
            <div>
              <h4 className="text-sm font-medium text-ink-1">Cues</h4>
              <ul className="mt-2 flex flex-wrap gap-2">
                {drill.cues.map((c) => (
                  <li key={c} className="rounded-full border border-line-2 bg-surface-3 px-3 py-1 text-sm text-ink-1">
                    &ldquo;{c}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <RepLogger drill={drill} bowlerId={bowlerId} recent={mine} />
          <Accordion
            items={[
              {
                id: "why",
                title: "Why this drill",
                content: (
                  <div className="flex flex-col gap-2">
                    <p>{drill.evidence}</p>
                    {caution ? (
                      <p className="flex gap-2 text-ink-1">
                        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
                        {caution}
                      </p>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </div>
    </Card>
  );
}

function ListBlock({ title, items, ordered }: { title: string; items: string[]; ordered?: boolean }) {
  const L = ordered ? "ol" : "ul";
  return (
    <div>
      <h4 className="text-sm font-medium text-ink-1">{title}</h4>
      <L className="mt-2 flex flex-col gap-2">
        {items.map((s, i) => (
          <li key={s} className="flex gap-3 text-base text-ink-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-3 text-caption tabular text-ink-1">
              {ordered ? i + 1 : "•"}
            </span>
            <span>{s}</span>
          </li>
        ))}
      </L>
    </div>
  );
}

/** Log a set: total reps and good reps, against the exit criterion. */
function RepLogger({ drill, bowlerId, recent }: { drill: Drill; bowlerId: string; recent: PlanLogEntry[] }) {
  const [date, setDate] = useState(isoLocalDate());
  const [reps, setReps] = useState<number | null>(6);
  const [good, setGood] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const log = useLogDrill(bowlerId);
  const submit = async () => {
    setError(null);
    if (!reps) return setError("Enter how many reps you did.");
    const g = good ?? 0;
    if (g > reps) return setError("Good reps cannot be more than total reps.");
    try {
      await log.mutateAsync({ date, drill_id: drill.id, reps, good_reps: g });
      toast({ title: `Logged ${reps} reps of ${drill.title}`, description: `${g} good`, tone: "success" });
      setGood(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="rounded-control border border-line-1 p-4">
      <h4 className="text-sm font-medium text-ink-1">Log reps</h4>
      <form
        className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[1.2fr_1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label="Date" type="date" value={date} max={isoLocalDate()} onChange={(e) => setDate(e.target.value || isoLocalDate())} containerClassName="col-span-2 sm:col-span-1" />
        <NumberStepper label="Reps" value={reps} min={1} max={500} allowEmpty onChange={setReps} />
        <NumberStepper label="Good reps" value={good} min={0} max={reps ?? 500} allowEmpty onChange={setGood} />
        <Button type="submit" variant="secondary" loading={log.isPending} className="col-span-2 sm:col-span-1">
          Log
        </Button>
      </form>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-negative">
          {error}
        </p>
      ) : null}
      {recent.length ? (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Recent sets">
          {recent.slice(0, 6).map((l) => (
            <li key={l.id} className="rounded-chip bg-surface-3 px-2 py-1 text-caption tabular text-ink-2">
              {formatDate(l.date)}: {l.good_reps} of {l.reps} good
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-caption text-ink-3">No sets logged for this drill yet.</p>
      )}
    </div>
  );
}

export function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
