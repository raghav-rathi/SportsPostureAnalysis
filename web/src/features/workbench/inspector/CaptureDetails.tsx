/**
 * The v6 capture card, now behind "Capture details" in the review's first step: what the camera could measure,
 * each failed or weak check with its fix, and "Refilm to unlock". Plus the slow-motion frame-rate prompt.
 */
import { useMemo, useState } from "react";
import { ArrowRight, Check, CircleAlert, TriangleAlert } from "lucide-react";
import { href } from "../../../app/router";
import type { BiomechanicalFactSheet } from "../../../lib/types";
import { ViewQuality } from "../../../ui";
import { FpsPrompt, fpsQuestionOf } from "../../capture/shared/FpsPrompt";
import { useWorkbench } from "../WorkbenchContext";
import { captureSummary, unlockSectionFor } from "./model";

/**
 * A rate read from the file's playback speed or the motion can hide slow motion the model did not spot (3x replays in
 * 25 or 30 fps files), so at 60 fps or less the user can always set it. A rate from the file's metadata is trusted.
 */
export function canSetFps(fs: BiomechanicalFactSheet | null | undefined): boolean {
  const audit = fs?.audit;
  return !fpsQuestionOf(fs) && (audit?.fps_status === "container" || audit?.fps_status === "estimated") && (audit?.fps ?? Infinity) <= 60;
}

/** The frame-rate question when the analysis guessed it; otherwise, for low rates, an offer to set it. */
export function FpsBlock({ always = false }: { always?: boolean }) {
  const { detail, id } = useWorkbench();
  const [manual, setManual] = useState(always);
  const question = fpsQuestionOf(detail.fact_sheet);
  const audit = detail.fact_sheet?.audit;
  if (question) return <FpsPrompt deliveryId={id} question={question} />;
  if (always || (canSetFps(detail.fact_sheet) && manual)) {
    return (
      <FpsPrompt
        deliveryId={id}
        question={{ message: "What frame rate was it filmed at?", choices: [60, 120, 240], likely: [], analysedAt: audit?.fps ?? null }}
      />
    );
  }
  if (!canSetFps(detail.fact_sheet)) return null;
  return (
    <button
      type="button"
      onClick={() => setManual(true)}
      className="inline-flex items-center self-start text-left text-sm text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1 coarse:min-h-target"
    >
      Filmed in slow motion? Set the frame rate
    </button>
  );
}

export function CaptureDetails() {
  const { detail } = useWorkbench();
  const cap = useMemo(() => captureSummary(detail), [detail]);
  if (!cap) return <p className="text-sm text-ink-3">This ball has no capture check yet. It appears once the analysis finishes.</p>;
  const { check } = cap;
  const issues = check.checks.filter((c) => c.status !== "pass");
  const passes = check.checks.filter((c) => c.status === "pass");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label text-ink-3">{[cap.viewLabel, cap.fpsLabel].filter(Boolean).join(" · ")}</p>
        <ViewQuality grade={cap.grade} legend />
      </div>
      <p className="text-base text-ink-1">
        This view measures{" "}
        <span className="tabular">
          {check.measured} of {check.total}
        </span>{" "}
        checks.
      </p>
      {issues.length > 0 ? (
        <ul className="flex flex-col gap-2.5">
          {issues.map((c) => {
            const Icon = c.status === "fail" ? CircleAlert : TriangleAlert;
            return (
              <li key={c.id} className="flex items-start gap-2.5">
                <Icon size={16} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-ink-1" />
                <div className="min-w-0 text-sm">
                  <p className="text-ink-1">{c.label}</p>
                  {c.detail ? <p className="text-ink-3">{c.detail}</p> : null}
                  {c.fix ? <p className="text-ink-2">Fix: {c.fix}</p> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {passes.length > 0 ? (
        <p className="flex items-start gap-2 text-sm text-ink-3">
          <Check size={16} strokeWidth={1.5} aria-hidden className="mt-0.5 shrink-0 text-positive" />
          {passes.map((c) => c.label).join(", ")}
        </p>
      ) : null}
      {check.unlocks.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-line-1 pt-3">
          <p className="text-label text-ink-3">Refilm to unlock</p>
          <ul className="flex flex-col gap-1.5">
            {check.unlocks.map((u, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="text-ink-2">
                  <span className="text-ink-1">{u.label}:</span> {u.how}
                </span>
                <a
                  href={href.filmGuide(unlockSectionFor(`${u.label} ${u.how}`))}
                  className="inline-flex min-h-target items-center gap-1 text-ink-1 underline decoration-line-2 underline-offset-4 hover:decoration-ink-1"
                >
                  How to film it
                  <ArrowRight size={14} strokeWidth={1.5} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
