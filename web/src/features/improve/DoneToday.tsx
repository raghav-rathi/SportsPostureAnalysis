import { useState } from "react";
import { Check } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { formatDate, isoLocalDate } from "../../lib/format";
import { useLogDrill } from "../../lib/queries";
import type { Drill, PlanLogEntry } from "../../lib/types";
import { Button, Input, NumberStepper, Popover, toast } from "../../ui";
import { weekPractice } from "./guide";

/**
 * "Done today": logs a set of a drill through the plan log endpoint (reps, and how many felt right). The week's
 * count is shown in plain words beside it by the caller (`weekPractice`).
 */
export function DoneToday({ bowlerId, drill, logs, size = "sm" }: { bowlerId: string; drill: Drill; logs: PlanLogEntry[]; size?: "sm" | "md" }) {
  const log = useLogDrill(bowlerId);
  const [date, setDate] = useState(isoLocalDate());
  const [reps, setReps] = useState<number | null>(6);
  const [good, setGood] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { doneToday } = weekPractice(logs, drill.id);

  return (
    <Popover
      label={`Log today's practice of ${drill.title}`}
      placement="bottom-start"
      width={300}
      trigger={(p) => (
        <Button {...p} size={size} variant="secondary" icon={doneToday ? <Check size={16} strokeWidth={1.5} className="text-positive" aria-hidden /> : undefined}>
          {doneToday ? "Done today" : "Mark done today"}
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-3 p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            if (!reps) return setError("Enter how many reps you did.");
            const g = good ?? 0;
            if (g > reps) return setError("Felt right cannot be more than reps.");
            try {
              await log.mutateAsync({ date, drill_id: drill.id, reps, good_reps: g });
              toast({ title: `Logged ${reps} rep${reps === 1 ? "" : "s"} of ${drill.title}${date === isoLocalDate() ? "" : ` for ${formatDate(date)}`}`, tone: "success" });
              setGood(null);
              setDate(isoLocalDate());
              close();
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          <p className="text-base text-ink-1">{doneToday ? "Log another set." : "Log a practice set."}</p>
          <Input label="Day" type="date" value={date} max={isoLocalDate()} onChange={(e) => setDate(e.target.value || isoLocalDate())} />
          <div className="grid grid-cols-2 gap-3">
            <NumberStepper label="Reps" value={reps} min={1} max={500} allowEmpty onChange={setReps} />
            <NumberStepper label="Felt right" value={good} min={0} max={reps ?? 500} allowEmpty onChange={setGood} />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-ink-1">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="sm" variant="secondary" loading={log.isPending} className="self-start">
            Save
          </Button>
        </form>
      )}
    </Popover>
  );
}
