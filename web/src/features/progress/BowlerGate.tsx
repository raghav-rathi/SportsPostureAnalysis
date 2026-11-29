import { useState, type ReactNode } from "react";
import { UserPlus } from "lucide-react";
import { AddBowlerDialog } from "../../app/AddBowlerDialog";
import { useCurrentBowler } from "../../lib/bowler";
import type { BowlerSummary } from "../../lib/types";
import { Button, EmptyState, ErrorState, Skeleton } from "../../ui";

/**
 * Bowler-scoped pages (Progress, Improve, Bowling load) render through this gate: a skeleton while the bowler
 * list loads, a plain error with retry, and an "Add a bowler" empty state when there is none yet.
 */
export function BowlerGate({ children, what }: { children: (bowler: BowlerSummary) => ReactNode; what: string }) {
  const { bowler, isLoading, error } = useCurrentBowler();
  const [adding, setAdding] = useState(false);
  if (isLoading) return <PageSkeleton />;
  if (error) return <ErrorState error={error} onRetry={() => window.location.reload()} />;
  if (!bowler) {
    return (
      <>
        <EmptyState
          icon={<UserPlus size={24} strokeWidth={1.75} />}
          title="Add a bowler first"
          body={`${what} belongs to one bowler. Add yourself or a bowler you coach to start.`}
          action={
            <Button variant="primary" onClick={() => setAdding(true)}>
              Add bowler
            </Button>
          }
        />
        <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
      </>
    );
  }
  return <>{children(bowler)}</>;
}

/** The loading layout shared by the bowler pages: a hero block and two rows of cards. */
export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <Skeleton height={164} className="rounded-card" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton height={140} className="rounded-card" />
        <Skeleton height={140} className="rounded-card" />
        <Skeleton height={140} className="rounded-card" />
      </div>
      <Skeleton height={280} className="rounded-card" />
    </div>
  );
}

/** Under-16 age bands: no personal-best banner by default (spec 7.6). */
export function isYoungJunior(ageBand: string | null | undefined): boolean {
  const b = (ageBand ?? "").toLowerCase();
  return b === "u11" || b === "u13" || b === "u15";
}
