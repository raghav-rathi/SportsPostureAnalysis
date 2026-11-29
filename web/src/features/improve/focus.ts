/**
 * Setting the plan focus from Improve: from a lesson, the latest ball's review, or Your eye. The backend checks the
 * metric (refused keys are rejected) and, for a measured focus, that the ball really measured it.
 */
import { href, navigate, useRoute } from "../../app/router";
import { errorMessage } from "../../lib/api";
import { isoLocalDate } from "../../lib/format";
import { persistedStore } from "../../lib/storage";
import { useUpdatePlan } from "../../lib/queries";
import type { FocusSource, GuideCheckpoint, GuideLatest, PlanResponse, VerdictStatus } from "../../lib/types";
import { toast } from "../../ui";
import { focusMetricKey } from "./guide";

export type PlanRole = "bowler" | "coach";
/** Who is assigning drills and choosing the focus on this device: the bowler or their coach (squad mode). */
export const roleStore = persistedStore<PlanRole>("spa.v6.train.role", "bowler", (raw) => (raw === "coach" ? "coach" : "bowler"));

export const inDays = (n: number) => isoLocalDate(Date.now() + n * 86_400_000);

export interface FocusChoice {
  checkpoint: GuideCheckpoint;
  source: FocusSource;
  metricKey?: string | null;
  /** The bowler's own ball the focus starts from, if any. */
  deliveryId?: string | null;
  frame?: number | null;
}

const MEASURED_STATUSES: VerdictStatus[] = ["focus", "watch"];

/**
 * The focus a lesson's "Make this my focus" sets, and the ball it starts from:
 * - a Focus or Watch verdict on the latest ball makes it measured, from that ball;
 * - a "Needs work" answer makes it the bowler's own (Your eye), from the ball the answer was given on;
 * - otherwise it is the coach's pick in coach mode, else the bowler's own choice, with no ball (nobody chose one).
 * `ownBalls` keeps the start ball to this bowler's balls (samples may belong to none).
 */
export function choiceFromLatest(cp: GuideCheckpoint, latest: GuideLatest | undefined, ownBalls: Set<string>, role: PlanRole): FocusChoice {
  const own = (id: string | null | undefined) => (id && ownBalls.has(id) ? id : null);
  if (latest && latest.state === "measured" && latest.status && MEASURED_STATUSES.includes(latest.status) && own(latest.delivery_id)) {
    return { checkpoint: cp, source: "measured", metricKey: latest.metric?.key, deliveryId: latest.delivery_id, frame: latest.frame_idx };
  }
  if (latest?.self_check?.answer === "needs_work") {
    const ball = own(latest.self_check.delivery_id);
    return { checkpoint: cp, source: "self", metricKey: latest.metric?.key, deliveryId: ball, frame: ball && ball === latest.delivery_id ? latest.frame_idx : null };
  }
  return { checkpoint: cp, source: role === "coach" ? "coach" : "self", metricKey: latest?.metric?.key, deliveryId: null };
}

export function useSetFocus(bowlerId: string) {
  const update = useUpdatePlan(bowlerId);
  const onPlan = useRoute().name === "improve";

  const setFocus = (c: FocusChoice, opts: { onDone?: () => void } = {}) => {
    const metricKey = focusMetricKey(c.checkpoint, c.metricKey);
    if (!metricKey) return;
    update.mutate(
      {
        focus: {
          metric_key: metricKey,
          checkpoint_id: c.checkpoint.id,
          source: c.source,
          delivery_id: c.deliveryId ?? null,
          frame: c.deliveryId ? c.frame ?? null : null,
          retest_due: inDays(14),
        },
      },
      {
        onSuccess: () => {
          opts.onDone?.();
          toast({
            title: `Your focus: ${c.checkpoint.title}`,
            tone: "success",
            action: onPlan ? undefined : { label: "Open the plan", onClick: () => navigate(href.improve()) },
          });
        },
        onError: (e) => toast({ title: "Could not set the focus", description: errorMessage(e), tone: "error" }),
      }
    );
  };

  /** Clear the focus with an Undo that restores it, its start ball and any recorded retest. */
  const clearFocus = (plan: PlanResponse, opts: { onDone?: () => void } = {}) => {
    const f = plan.focus;
    if (!f) return;
    update.mutate(
      { focus: null },
      {
        onSuccess: () => {
          opts.onDone?.();
          toast({
            title: "Focus cleared",
            action: {
              label: "Undo",
              onClick: () =>
                update.mutate(
                  {
                    focus: {
                      metric_key: f.metric_key,
                      checkpoint_id: f.checkpoint_id,
                      source: f.source,
                      delivery_id: f.delivery_id,
                      frame: f.frame,
                      retest_due: f.retest_due,
                      // The original start time, so balls filmed since the focus was first chosen still count as retests.
                      set_at: f.set_at,
                    },
                    ...(plan.retest ? { retest_delivery_id: plan.retest.delivery_id } : {}),
                  },
                  { onError: (e) => toast({ title: "Could not restore the focus", description: errorMessage(e), tone: "error" }) }
                ),
            },
          });
        },
        onError: (e) => toast({ title: "Could not clear the focus", description: errorMessage(e), tone: "error" }),
      }
    );
  };

  return { setFocus, clearFocus, update, pending: update.isPending };
}
