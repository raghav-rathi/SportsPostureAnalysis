import { errorMessage } from "../../lib/api";
import { useUpdatePlan } from "../../lib/queries";
import type { Drill, PlanResponse } from "../../lib/types";
import { toast } from "../../ui";
import { roleStore } from "./focus";

/** Add and remove this week's drills (at most 12), stamped with who assigned them on this device. */
export function usePlanDrills(bowlerId: string, plan: PlanResponse | undefined) {
  const update = useUpdatePlan(bowlerId);
  const role = roleStore.use();
  const current = (plan?.drills ?? []).map((d) => d.drill_id);

  const save = (ids: string[], title: string) =>
    update.mutate(
      { drill_ids: ids, assigned_by: role },
      {
        onSuccess: () => toast({ title, tone: "success" }),
        onError: (e) => toast({ title: "Could not update the plan", description: errorMessage(e), tone: "error" }),
      }
    );

  return {
    assigned: new Set(current),
    pending: update.isPending,
    add: (d: Drill) =>
      current.length >= 12
        ? toast({ title: "This week already has 12 drills", description: "Remove one first.", tone: "info" })
        : save([...current, d.id], role === "coach" ? `Assigned ${d.title} as coach` : `Added ${d.title} to this week`),
    remove: (id: string, title?: string) => save(current.filter((x) => x !== id), title ? `Removed ${title} from this week` : "Removed from this week"),
  };
}
