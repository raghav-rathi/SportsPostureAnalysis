import { useEffect, useMemo, useRef } from "react";
import { usePageMeta } from "../../app/pageMeta";
import { useQueryParam } from "../../app/router";
import { errorMessage } from "../../lib/api";
import { useDictionary, useDrills, usePlan, useProgress, useUpdatePlan, useWorkload } from "../../lib/queries";
import type { BowlerSummary, Drill } from "../../lib/types";
import { ErrorState, Section, toast } from "../../ui";
import { BowlerGate, PageSkeleton } from "../progress/BowlerGate";
import { DrillCard } from "./DrillCard";
import { DrillLibrary } from "./DrillLibrary";
import { FocusCard, focusCandidates } from "./FocusCard";
import { WeekPlan, roleStore } from "./WeekPlan";

export default function TrainPage() {
  usePageMeta({ title: "Train" });
  return <BowlerGate what="Training">{(bowler) => <TrainView bowler={bowler} />}</BowlerGate>;
}

function TrainView({ bowler }: { bowler: BowlerSummary }) {
  const plan = usePlan(bowler.id);
  const drills = useDrills();
  const progress = useProgress(bowler.id, { limit: 500 });
  const dictQ = useDictionary();
  const workload = useWorkload(bowler.id);
  const update = useUpdatePlan(bowler.id);
  const role = roleStore.use();
  const [drillParam] = useQueryParam<string>("drill", "");
  const cardRef = useRef<HTMLDivElement>(null);

  const dict = useMemo(() => new Map((dictQ.data ?? []).map((d) => [d.key, d])), [dictQ.data]);
  const all = useMemo(() => drills.data ?? [], [drills.data]);
  const focusKey = plan.data?.focus?.metric_key ?? null;
  const assignedIds = useMemo(() => new Set((plan.data?.drills ?? []).map((d) => d.drill_id)), [plan.data]);

  // The drill shown on the card: ?drill=, else the first drill for the focus, else the first assigned, else the
  // first drill for the top focus candidate.
  const selected: Drill | null = useMemo(() => {
    if (!all.length) return null;
    const byId = (id: string | undefined) => (id ? all.find((d) => d.id === id) ?? null : null);
    const forMetric = (key: string | null | undefined) => (key ? all.find((d) => !d.general && d.focus_metric_keys.includes(key)) ?? null : null);
    return (
      byId(drillParam) ??
      forMetric(focusKey) ??
      byId(plan.data?.drills[0]?.drill_id) ??
      forMetric(focusCandidates(progress.data, dict)[0]?.metric_key) ??
      null
    );
  }, [all, drillParam, focusKey, plan.data, progress.data, dict]);

  useEffect(() => {
    if (drillParam && selected) cardRef.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [drillParam, selected]);

  if (plan.isLoading || drills.isLoading) return <PageSkeleton />;
  if (plan.error || !plan.data) return <ErrorState error={plan.error} onRetry={() => plan.refetch()} />;
  if (drills.error) return <ErrorState error={drills.error} onRetry={() => drills.refetch()} />;
  const p = plan.data;

  const setDrills = (ids: string[], msg: string) =>
    update.mutate(
      { drill_ids: ids, assigned_by: role },
      { onSuccess: () => toast({ title: msg, tone: "success" }), onError: (e) => toast({ title: "Could not update the plan", description: errorMessage(e), tone: "error" }) }
    );
  const current = p.drills.map((d) => d.drill_id);
  const toggleAssign = (d: Drill) =>
    assignedIds.has(d.id)
      ? setDrills(current.filter((x) => x !== d.id), `Removed ${d.title} from this week`)
      : current.length >= 12
        ? toast({ title: "This week already has 12 drills", description: "Remove one first.", tone: "info" })
        : setDrills([...current, d.id], role === "coach" ? `Assigned ${d.title} as coach` : `Added ${d.title} to this week`);

  const focusLabel = selected && focusKey && selected.focus_metric_keys.includes(focusKey) ? dict.get(focusKey)?.plain_label ?? null : null;
  const others = focusKey ? all.filter((d) => !d.general && d.focus_metric_keys.includes(focusKey) && d.id !== selected?.id) : [];

  return (
    <div className="flex flex-col gap-10">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <FocusCard bowlerId={bowler.id} plan={p} progress={progress.data} dict={dict} />
        <WeekPlan bowlerId={bowler.id} plan={p} drills={all} workload={workload.data} removing={update.isPending} onRemoveDrill={(id) => setDrills(current.filter((x) => x !== id), "Removed from this week")} />
      </div>

      {selected ? (
        <div ref={cardRef} className="scroll-mt-20">
          <Section
            id="drill"
            title={focusLabel ? "Drill for your focus" : "Drill"}
            description={others.length ? `${others.length} more drill${others.length > 1 ? "s" : ""} target the same number in the library.` : undefined}
          >
            <DrillCard
              drill={selected}
              bowlerId={bowler.id}
              logs={p.logs}
              assigned={assignedIds.has(selected.id)}
              assigning={update.isPending}
              onToggleAssign={() => toggleAssign(selected)}
              focusLabel={focusLabel}
            />
          </Section>
        </div>
      ) : null}

      <DrillLibrary drills={all} selectedId={selected?.id ?? null} assigned={assignedIds} />
    </div>
  );
}
