import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "../../lib/api";
import { isoLocalDate } from "../../lib/format";
import { useDictionary, useDrills, usePlan, useUpdatePlan } from "../../lib/queries";
import type { PlanUpdateRequest } from "../../lib/types";
import { isRefusedMetric, PHASE_LABEL } from "../../lib/vocabulary";
import { Button, Checkbox, Combobox, Dialog, ErrorState, Input, Skeleton, toast } from "../../ui";

const MAX_DRILLS = 12;

/** Coach assigns a focus metric, a retest date and drills to one bowler (POST /api/bowlers/{id}/plan). */
export function AssignDialog({ bowlerId, bowlerName, open, onClose }: { bowlerId: string; bowlerName: string; open: boolean; onClose: () => void }) {
  const plan = usePlan(open ? bowlerId : null);
  const dict = useDictionary({ enabled: open });
  const drills = useDrills();
  const update = useUpdatePlan(bowlerId);
  const [metric, setMetric] = useState<string | null>(null);
  const [retest, setRetest] = useState("");
  const [drillIds, setDrillIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !plan.data) return;
    setMetric(plan.data.focus?.metric_key ?? null);
    setRetest(plan.data.focus?.retest_due ?? "");
    setDrillIds(plan.data.drills.map((d) => d.drill_id));
    setError(null);
  }, [open, plan.data]);

  const options = useMemo(
    () =>
      (dict.data ?? [])
        .filter((e) => !isRefusedMetric(e.key))
        .map((e) => ({
          value: e.key,
          label: e.plain_label || e.label,
          group: PHASE_LABEL[e.phase] ?? e.phase,
        })),
    [dict.data]
  );
  const drillGroups = useMemo(() => {
    const list = drills.data ?? [];
    const focusFirst = metric ? [...list].sort((a, b) => Number(b.focus_metric_keys.includes(metric)) - Number(a.focus_metric_keys.includes(metric))) : list;
    return { specific: focusFirst.filter((d) => !d.general), general: focusFirst.filter((d) => d.general) };
  }, [drills.data, metric]);

  const save = async () => {
    const before = plan.data;
    // Saving replaces the drills, so it waits for the plan (a failed load must not wipe them).
    if (!before) return;
    const body: PlanUpdateRequest = { assigned_by: "coach", drill_ids: drillIds };
    const focusChanged = (before.focus?.metric_key ?? null) !== metric || (before.focus?.retest_due ?? "") !== retest;
    // No ball or frame is sent: with the same metric the backend changes only the retest date and keeps the
    // focus ball and any recorded retest; a new metric starts a new focus.
    if (focusChanged) body.focus = metric ? { metric_key: metric, retest_due: retest || null } : null;
    try {
      await update.mutateAsync(body);
      toast({ title: `Plan saved for ${bowlerName}`, tone: "success" });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const toggleDrill = (id: string, on: boolean) => setDrillIds((prev) => (on ? (prev.length >= MAX_DRILLS ? prev : [...prev, id]) : prev.filter((x) => x !== id)));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Assign work to ${bowlerName}`}
      description="One focus with a retest date, and the drills to practise. The bowler sees them on Home and in Improve."
      size="lg"
      dismissOnOutside={false}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={update.isPending} disabled={!plan.data || plan.isError} onClick={save}>
            Save plan
          </Button>
        </>
      }
    >
      {plan.isError ? (
        <ErrorState error={plan.error} onRetry={() => plan.refetch()} compact />
      ) : !plan.data || dict.isLoading ? (
        <Skeleton lines={5} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <Combobox
              label="Focus"
              placeholder="Search metrics"
              options={options}
              value={metric}
              onChange={setMetric}
              hint="Pick one measured number to work on. Clear it to remove the focus."
              emptyText="No metric matches"
            />
            <Input
              label="Retest due"
              type="date"
              min={isoLocalDate()}
              value={retest}
              disabled={!metric}
              onChange={(e) => setRetest(e.target.value)}
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-base font-medium text-ink-1">
              Drills <span className="text-sm font-normal text-ink-3 tabular">({drillIds.length} of up to {MAX_DRILLS})</span>
            </legend>
            {drills.isLoading ? (
              <Skeleton lines={4} />
            ) : (
              <div className="grid max-h-[40vh] gap-x-4 overflow-y-auto pr-1 sm:grid-cols-2">
                {drillGroups.specific.map((d) => (
                  <Checkbox
                    key={d.id}
                    label={d.title}
                    description={`Level ${d.level} · ${d.body_area}${metric && d.focus_metric_keys.includes(metric) ? " · matches the focus" : ""}`}
                    checked={drillIds.includes(d.id)}
                    disabled={!drillIds.includes(d.id) && drillIds.length >= MAX_DRILLS}
                    onChange={(on) => toggleDrill(d.id, on)}
                  />
                ))}
                {drillGroups.general.length ? (
                  <p className="col-span-full mt-3 text-label text-ink-3">General drills and warm-ups</p>
                ) : null}
                {drillGroups.general.map((d) => (
                  <Checkbox
                    key={d.id}
                    label={d.title}
                    description={`Warm-up · ${d.body_area}`}
                    checked={drillIds.includes(d.id)}
                    disabled={!drillIds.includes(d.id) && drillIds.length >= MAX_DRILLS}
                    onChange={(on) => toggleDrill(d.id, on)}
                  />
                ))}
              </div>
            )}
          </fieldset>
          {error ? <p className="text-sm text-negative">{error}</p> : null}
        </div>
      )}
    </Dialog>
  );
}
