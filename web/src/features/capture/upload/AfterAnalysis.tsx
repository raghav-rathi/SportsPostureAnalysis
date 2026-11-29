import { useState } from "react";
import { ArrowRight, Ruler } from "lucide-react";
import { Button, LinkButton, Skeleton, Tag, ViewQuality } from "../../../ui";
import { href } from "../../../app/router";
import { api, errorMessage } from "../../../lib/api";
import { useDelivery, useReview } from "../../../lib/queries";
import type { VideoMeta } from "../../../lib/types";
import { FpsPrompt, fpsQuestionOf, type FpsQuestion } from "../shared/FpsPrompt";
import { FailurePanel } from "../shared/JobStatus";
import { CalibrateCamera } from "./CalibrateCamera";

const num = (v: VideoMeta[string] | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface AfterAnalysisProps {
  deliveryId: string;
  probedMeta: VideoMeta | null;
  warnings: string[];
  /** "Analyse another" as a text link under the result. Omitted in compact rows. */
  onAnother?: () => void;
  /** Hide the headline and the review button (a compact row already offers them). */
  detailOnly?: boolean;
}

/**
 * What the user sees when a clip is analysed: the headline of the result, "Open the review" (the one filled
 * button), a frame-rate check for slow motion and the calibration offer.
 */
export function AfterAnalysis({ deliveryId, probedMeta, warnings, onAnother, detailOnly = false }: AfterAnalysisProps) {
  const q = useDelivery(deliveryId);
  const review = useReview(deliveryId);
  const [calOpen, setCalOpen] = useState(false);
  if (q.isLoading) return <Skeleton height={120} className="w-full rounded-card" />;
  if (q.error) return <FailurePanel title="Analysed, but the result did not load" message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const fs = q.data?.fact_sheet;
  const cal = fs?.calibration;
  const grade = fs?.capture_check?.grade;
  const viewLabel = q.data?.card?.view_label ?? null;
  const usedFps = fs?.audit.fps ?? null;
  const refusal = fs?.metadata?.refusal ?? null;
  const headline = review.data?.summary.headline ?? q.data?.card?.headline ?? "Analysed";
  const countsLine = review.data?.summary.counts_line ?? null;
  // The server's question first; otherwise the upload probe's slow-motion tag when the analysis used another rate.
  const probedFps = probedMeta?.is_probable_slomo_container === true ? num(probedMeta?.quicktime_capture_fps) : null;
  const fpsQuestion: FpsQuestion | null =
    fpsQuestionOf(fs) ??
    (probedFps && usedFps && Math.round(probedFps) !== Math.round(usedFps)
      ? {
          message: `The file says it was filmed in slow motion at ${Math.round(probedFps)} fps. What frame rate was it filmed at?`,
          choices: [Math.round(probedFps)],
          likely: [Math.round(probedFps)],
          analysedAt: usedFps,
        }
      : null);

  return (
    <div className="space-y-4">
      {detailOnly ? null : (
        <div className="flex flex-wrap items-start gap-4">
          <img src={api.deliveries.thumbUrl(deliveryId)} alt="" className="h-16 w-16 shrink-0 rounded-control bg-surface-4 object-cover" loading="lazy" />
          <div className="min-w-[min(100%,16rem)] flex-1 space-y-2">
            <p className="text-lg text-ink-1">{headline}</p>
            {countsLine ? <p className="text-sm text-ink-3">{countsLine}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              {grade ? <ViewQuality grade={grade} /> : null}
              {viewLabel ? <Tag>{viewLabel}</Tag> : null}
              {usedFps ? <Tag>{Math.round(usedFps)} fps</Tag> : null}
              {cal?.is_metric_calibrated ? <Tag tone="positive">Calibrated</Tag> : null}
            </div>
          </div>
        </div>
      )}
      {detailOnly ? null : (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <LinkButton variant="primary" href={href.ball(deliveryId)} iconAfter={<ArrowRight size={16} strokeWidth={1.5} />}>
            Open the review
          </LinkButton>
          {onAnother ? (
            <button type="button" onClick={onAnother} className="min-h-target text-base text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1 hover:decoration-ink-1">
              Analyse another
            </button>
          ) : null}
        </div>
      )}
      {refusal ? (
        <FailurePanel title="This clip could not be measured" message={refusal.message} hint={refusal.hint} />
      ) : fs?.usable === false && fs.unusable_reason ? (
        <FailurePanel title="This clip could not be measured" message={fs.unusable_reason} />
      ) : null}
      {warnings.map((w) => (
        <p key={w} className="text-sm text-ink-2">
          {w}
        </p>
      ))}
      {fpsQuestion ? <FpsPrompt deliveryId={deliveryId} question={fpsQuestion} /> : null}
      {cal && !cal.is_metric_calibrated && fs?.usable !== false ? (
        <div className="flex flex-wrap items-start gap-3 rounded-control border border-line-1 bg-surface-2 p-4">
          <Ruler size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-2" aria-hidden />
          <div className="min-w-[14rem] flex-1">
            <p className="text-base text-ink-1">This camera is not calibrated yet</p>
            <p className="mt-0.5 text-sm text-ink-3">Tap 4 or more crease corners or stump bases on a frame. That turns on real distances and speeds, such as stride length and run-up speed.</p>
          </div>
          <Button variant="secondary" onClick={() => setCalOpen(true)}>
            Calibrate this camera
          </Button>
        </div>
      ) : null}
      <CalibrateCamera deliveryId={deliveryId} open={calOpen} onClose={() => setCalOpen(false)} onSaved={() => q.refetch()} />
    </div>
  );
}
