import { useState } from "react";
import { UserPlus } from "lucide-react";
import { AddBowlerDialog } from "../../../app/AddBowlerDialog";
import { Button, EmptyState, ErrorState, Select, Skeleton } from "../../../ui";
import { useCurrentBowler } from "../../../lib/bowler";
import type { BowlerSummary } from "../../../lib/types";

/** Loading, error and "no bowler yet" states for every mode that saves balls. Renders children with the bowler. */
export function WithBowler({ children, what }: { children: (bowler: BowlerSummary) => JSX.Element; what: string }) {
  const { bowler, isLoading, error } = useCurrentBowler();
  const [open, setOpen] = useState(false);
  if (isLoading) return <Skeleton height={256} className="w-full rounded-sheet" />;
  if (error) return <ErrorState error={error} />;
  if (!bowler)
    return (
      <>
        <EmptyState
          icon={<UserPlus size={24} strokeWidth={1.75} />}
          title="Add a bowler first"
          body={`Every ball belongs to a bowler, so the studio knows the bowling arm and pitch length. Add one, then ${what}.`}
          action={
            <Button variant="primary" icon={<UserPlus size={16} strokeWidth={1.75} />} onClick={() => setOpen(true)}>
              Add bowler
            </Button>
          }
        />
        <AddBowlerDialog open={open} onClose={() => setOpen(false)} />
      </>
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
