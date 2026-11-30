/**
 * Slow-motion frame-rate question (spec 9.5): when the capture rate was guessed (from the bowler's motion or
 * the file's playback rate) and the clip looks slowed down, ask what it was filmed at. Confirming calls
 * POST /api/deliveries/{id}/confirm-fps, which recomputes the ball at that rate.
 */
import { useState } from "react";
import { Gauge } from "lucide-react";
import { errorMessage } from "../../../lib/api";
import { useConfirmFps } from "../../../lib/queries";
import type { BiomechanicalFactSheet } from "../../../lib/types";
import { Button, NumberStepper, Toggle, cx, toast } from "../../../ui";

const QUESTION = "This looks like slow motion. What frame rate was it filmed at?";
const FALLBACK_CHOICES = [120, 240];

export interface FpsQuestion {
  message: string;
  /** Quick choices, ascending. */
  choices: number[];
  /** Choices the server thinks most likely. */
  likely: number[];
  /** Rate the current analysis used. */
  analysedAt: number | null;
}

/** The question to ask for this fact sheet, or null when the capture rate is known or no slow motion is suspected. */
export function fpsQuestionOf(fs: BiomechanicalFactSheet | null | undefined): FpsQuestion | null {
  if (!fs) return null;
  const p = fs.metadata?.fps_prompt;
  if (p) {
    return {
      message: p.message || QUESTION,
      choices: [...new Set(p.choices.length ? p.choices : FALLBACK_CHOICES)].sort((a, b) => a - b),
      likely: p.likely,
      analysedAt: p.analysed_at_fps,
    };
  }
  const audit = fs.audit;
  const est = audit?.fps_estimate;
  if ((audit?.fps_status === "estimated" || audit?.fps_status === "container") && est?.slow_motion_suspected) {
    const fromModel = est.candidates.map((c) => Math.round(c.fps)).filter((f) => f > 0);
    return {
      message: QUESTION,
      choices: [...new Set(fromModel.length ? fromModel : FALLBACK_CHOICES)].sort((a, b) => a - b),
      likely: [Math.round(est.proposed_fps)],
      analysedAt: audit.fps ?? null,
    };
  }
  return null;
}

export function FpsPrompt({
  deliveryId,
  question,
  className,
  primary = false,
}: {
  deliveryId: string;
  question: FpsQuestion;
  className?: string;
  /** True where answering is the screen's main action, so the button is the filled one. */
  primary?: boolean;
}) {
  const confirm = useConfirmFps(deliveryId);
  const [fps, setFps] = useState<number | null>(question.likely[0] ?? question.choices[0] ?? null);

  const submit = () => {
    if (!fps) return;
    confirm.mutate(fps, {
      onSuccess: () => toast({ title: `Recomputed at ${fps} fps`, description: "Timings and speeds now use this frame rate.", tone: "success" }),
    });
  };

  return (
    <section aria-labelledby={`fps-q-${deliveryId}`} className={cx("rounded-control border border-line-2 bg-surface-2 p-4", className)}>
      <p id={`fps-q-${deliveryId}`} className="flex items-start gap-2 text-base text-ink-1">
        <Gauge size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-1" aria-hidden />
        {question.message}
      </p>
      {question.analysedAt ? (
        <p className="mt-1 pl-6 text-sm text-ink-2">
          The analysis used <span className="tabular">{Math.round(question.analysedAt)} fps</span>. Timings and speeds depend on it.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Common slow-motion frame rates">
        {question.choices.map((c) => (
          <Toggle key={c} size="sm" pressed={fps === c} onPressedChange={() => setFps(c)}>
            <span className="tabular">{c} fps</span>
            {question.likely.includes(c) ? <span className="text-caption text-ink-3">likely</span> : null}
          </Toggle>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <NumberStepper label="Frame rate" value={fps} onChange={setFps} min={10} max={1000} step={30} unit="fps" className="w-48" />
        <Button variant={primary ? "primary" : "secondary"} disabled={!fps || fps < 10} loading={confirm.isPending} onClick={submit}>
          {fps ? `Use ${fps} fps` : "Use this rate"}
        </Button>
      </div>
      {confirm.error ? <p className="mt-2 text-sm text-ink-1">{errorMessage(confirm.error)}</p> : null}
    </section>
  );
}
