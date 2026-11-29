/**
 * "Your eye" (design spec 6.3): what the bowler or coach sees on one checkpoint of one ball. It is their own
 * observation. It is stored apart from the measurements, never shown as one and never changes a verdict.
 */
import { Check, Eye } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { useClearCheck, useSetCheck } from "../../lib/queries";
import type { SelfCheck, SelfCheckAnswer } from "../../lib/types";
import { cx, toast } from "../../ui";

const ANSWERS: Array<{ value: SelfCheckAnswer; label: string }> = [
  { value: "looks_right", label: "Looks right" },
  { value: "needs_work", label: "Needs work" },
  { value: "unsure", label: "Can't tell" },
];

export const EYE_ANSWER_LABEL: Record<SelfCheckAnswer, string> = {
  looks_right: "Looks right",
  needs_work: "Needs work",
  unsure: "Can't tell",
};

export interface EyeCheckProps {
  /** The ball the observation is about. Null when there is no ball to look at yet. */
  deliveryId: string | null;
  checkpointId: string;
  /** The checkpoint's `self_check_question`. */
  question: string;
  value: SelfCheck | null;
  className?: string;
}

export function EyeCheck({ deliveryId, checkpointId, question, value, className }: EyeCheckProps) {
  const set = useSetCheck(deliveryId ?? "");
  const clear = useClearCheck(deliveryId ?? "");
  const busy = set.isPending || clear.isPending;
  const current = value?.answer ?? null;

  const choose = (answer: SelfCheckAnswer) => {
    if (!deliveryId || busy) return;
    const onError = (err: unknown) => toast({ title: "Could not save what you saw", description: errorMessage(err), tone: "error" });
    // Picking the chosen answer again clears it.
    if (answer === current) clear.mutate(checkpointId, { onError });
    else set.mutate({ checkpointId, answer }, { onError });
  };

  return (
    <section aria-label="Your eye" className={cx("flex flex-col gap-2", className)}>
      <h4 className="flex items-center gap-1.5 text-label text-ink-3">
        <Eye size={14} strokeWidth={1.5} aria-hidden />
        Your eye
      </h4>
      <p className="text-base text-ink-1">{question}</p>
      <div role="group" aria-label={question} className="flex flex-wrap gap-2">
        {ANSWERS.map((a) => {
          const on = a.value === current;
          return (
            <button
              key={a.value}
              type="button"
              aria-pressed={on}
              disabled={!deliveryId || busy}
              onClick={() => choose(a.value)}
              className={cx(
                "inline-flex h-8 min-h-target items-center gap-1.5 rounded-control px-3 text-base transition-colors duration-fast ease-std disabled:opacity-50",
                // Chosen is an ink outline, not a fill: the screen's one filled button stays the primary action.
                on ? "bg-surface-4 text-ink-1 shadow-[0_0_0_1px_var(--ink-1)]" : "text-ink-2 shadow-ghost hover:bg-surface-4 hover:text-ink-1"
              )}
            >
              {on ? <Check size={14} strokeWidth={2} aria-hidden /> : null}
              {a.label}
            </button>
          );
        })}
      </div>
      <p className="text-sm text-ink-3">
        {deliveryId ? "Your own view. It is kept apart from the measurements." : "Film a ball to record what you see."}
      </p>
    </section>
  );
}
