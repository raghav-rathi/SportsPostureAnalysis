/**
 * Unusable or incomplete clip (spec 8.1, 9.5): the raw video plays, and this panel says why the ball could
 * not be analysed and how to refilm it. No body, metrics or verdicts are shown. A slow-motion clip that only
 * waits for its frame rate gets the question with its answer buttons instead.
 */
import { CircleAlert, Crosshair, Video } from "lucide-react";
import { href } from "../../../app/router";
import type { DeliveryDetail } from "../../../lib/types";
import { Button, LinkButton, cx } from "../../../ui";
import { FpsPrompt, fpsQuestionOf } from "../../capture/shared/FpsPrompt";

export const LOST_BOWLER_PREFIX = "We lost the bowler at";

/** Plain reason the clip is unusable: the server's cause-specific refusal, its unusable reason, otherwise the event check. */
export function unusableReason(detail: DeliveryDetail): string {
  const fs = detail.fact_sheet;
  if (fs?.metadata?.refusal?.message) return fs.metadata.refusal.message;
  if (fs?.unusable_reason) return fs.unusable_reason;
  if (!fs || !detail.telemetry) {
    if (detail.delivery.status && detail.delivery.status !== "ready") return "This ball has not finished analysing, or the analysis failed.";
    return "This ball has no analysis yet.";
  }
  if (fs.events && fs.events.is_complete_delivery === false) {
    return "The clip does not show the whole ball. It needs the back-foot landing through to the follow-through, so the events and metrics cannot be trusted.";
  }
  const failed = fs.capture_check?.checks.find((c) => c.status === "fail");
  if (failed) return failed.detail;
  return "The capture check marked this clip as unusable.";
}

export function UnusablePanel({ detail, onRetrack, className }: { detail: DeliveryDetail; onRetrack?: () => void; className?: string }) {
  const reason = unusableReason(detail);
  const refusal = detail.fact_sheet?.metadata?.refusal ?? null;
  // A cause-specific refusal carries its own fix; the generic check list would only repeat it less precisely.
  const fixes = refusal ? [] : (detail.fact_sheet?.capture_check?.checks ?? []).filter((c) => c.status !== "pass" && c.fix);
  const warnings = refusal ? [] : detail.fact_sheet?.events?.event_warnings ?? [];
  const lostBowler = refusal ? refusal.code === "lost_bowler" : reason.startsWith(LOST_BOWLER_PREFIX);
  const fpsQuestion = fpsQuestionOf(detail.fact_sheet);
  if (fpsQuestion) {
    return (
      <section aria-labelledby="unusable-title" className={cx("flex flex-col gap-4", className)}>
        <div>
          <h2 id="unusable-title" className="text-title text-ink-1">
            One question before the analysis
          </h2>
          <p className="mt-2 text-base text-ink-2">
            Timings and speeds depend on the frame rate, so the studio asks before it guesses. The clip itself is fine.
          </p>
        </div>
        <FpsPrompt deliveryId={detail.delivery.id} question={fpsQuestion} primary />
      </section>
    );
  }
  return (
    <section
      aria-labelledby="unusable-title"
      className={cx("flex flex-col", className)}
    >
      <div className="flex items-start gap-3">
        <span className="mt-1 inline-flex shrink-0 text-ink-1">
          <CircleAlert size={18} strokeWidth={1.75} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="unusable-title" className="text-lg text-ink-1">
            This ball could not be analysed
          </h2>
          <p className="mt-1 text-base text-ink-2">{reason}</p>
          {refusal?.hint ? <p className="mt-2 text-base text-ink-1">{refusal.hint}</p> : null}
        </div>
      </div>
      {fixes.length || warnings.length ? (
        <ul className="mt-4 space-y-2 border-t border-line-1 pt-3">
          {fixes.map((c) => (
            <li key={c.id} className="text-sm">
              <span className="font-medium text-ink-1">{c.label}.</span> <span className="text-ink-2">{c.fix}</span>
            </li>
          ))}
          {fixes.length === 0
            ? warnings.slice(0, 3).map((w) => (
                <li key={w} className="text-sm text-ink-2">
                  {w}
                </li>
              ))
            : null}
        </ul>
      ) : null}
      <p className="mt-4 text-sm text-ink-3">The video still plays. The skeleton, 3D view and metrics stay hidden until a clip shows the whole ball clearly.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {lostBowler && onRetrack ? (
          <Button variant="primary" size="sm" icon={<Crosshair size={16} strokeWidth={1.75} />} onClick={onRetrack}>
            Tap the bowler
          </Button>
        ) : null}
        <LinkButton href={href.filmGuide()} variant={lostBowler ? "secondary" : "primary"} size="sm" icon={<Video size={16} strokeWidth={1.75} />}>
          How to refilm
        </LinkButton>
      </div>
    </section>
  );
}
