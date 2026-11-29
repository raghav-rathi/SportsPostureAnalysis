import { useState } from "react";
import { UserPlus } from "lucide-react";
import { AddBowlerDialog } from "../../../app/AddBowlerDialog";
import { Button, ErrorState, Select, Skeleton } from "../../../ui";
import { useCurrentBowler } from "../../../lib/bowler";
import type { BowlerSummary } from "../../../lib/types";

/**
 * Loading, error and "no bowler yet" states for every panel that saves balls; renders children with the bowler
 * chosen in "Who is bowling?". The page's own Add a bowler button is the filled one, so this one is secondary.
 */
export function WithBowler({ children, what }: { children: (bowler: BowlerSummary) => JSX.Element; what: string }) {
  const { bowler, isLoading, error } = useCurrentBowler();
  const [open, setOpen] = useState(false);
  if (isLoading) return <Skeleton height={256} className="w-full rounded-sheet" />;
  if (error) return <ErrorState error={error} />;
  if (!bowler)
    return (
      <div className="flex flex-wrap items-center gap-4 rounded-sheet border border-dashed border-line-3 px-5 py-6">
        <p className="min-w-[14rem] flex-1 text-base text-ink-2">Every ball belongs to a bowler, so the studio knows the bowling arm. Add one, then {what}.</p>
        <Button variant="secondary" icon={<UserPlus size={16} strokeWidth={1.5} />} onClick={() => setOpen(true)}>
          Add a bowler
        </Button>
        <AddBowlerDialog open={open} onClose={() => setOpen(false)} />
      </div>
    );
  return children(bowler);
}

export function BowlerSelect({ value, onChange, disabled, label = "Bowler" }: { value: string; onChange: (id: string) => void; disabled?: boolean; label?: string }) {
  const { bowlers } = useCurrentBowler();
  return (
    <Select
      label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      options={bowlers.map((b) => ({ value: b.id, label: `${b.name} (${b.bowling_arm === "left" ? "left" : "right"} arm)` }))}
    />
  );
}
