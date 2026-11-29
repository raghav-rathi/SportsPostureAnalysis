/**
 * Public read-only view of one shared ball (spec 5, 12): `#/share/:token` -> GET /api/share/{token}. The clip with
 * its skeleton, the key numbers with their ranges, the focus, the notes only when the sender included them,
 * and the guardrail notices. Bare layout: no app chrome and no links into the sender's app.
 */
import { useMemo, useRef } from "react";
import { Crosshair, Link2Off, PlayCircle } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { useRoute } from "../../app/router";
import { ApiError } from "../../lib/api";
import { formatDateLong } from "../../lib/format";
import { useSharedBall } from "../../lib/queries";
import type { SharedBall } from "../../lib/types";
import { ARM_LABEL, GRADE_LABEL, ICC_ELBOW_SENTENCE, ageBandLabel, eventLabel } from "../../lib/vocabulary";
import { Button, EmptyState, ErrorState, MetricValue, Skeleton, Tag } from "../../ui";
import { eventFramesOf, isUsable } from "../workbench/WorkbenchContext";
import { captureSummary, eventsTitle, focusOf, keyMetrics, momentTiles, plainLabel, relLabel } from "../workbench/inspector/model";
import { SharedStage, type SharedStageHandle } from "./SharedStage";

/** Plain titles for a link that no longer opens (410) or never existed (404). */
const GONE_TITLE: Record<string, string> = {
  share_revoked: "This link was turned off",
  share_expired: "This link has expired",
  share_unavailable: "This ball is no longer available",
  not_found: "This link does not exist",
};

export default function SharePage() {
  const { params } = useRoute();
  const token = params.token ?? "";
  const q = useSharedBall(token);
  usePageMeta({ title: q.data?.delivery.label ? `Shared ball: ${q.data.delivery.label}` : "Shared ball" });

  if (q.isLoading) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8">
        <Skeleton height={32} width="50%" />
        <Skeleton height={360} className="rounded-card" />
        <Skeleton lines={4} />
      </div>
    );
  }
  if (q.error || !q.data) {
    const err = q.error;
    if (err instanceof ApiError && (err.status === 410 || err.status === 404)) {
      return (
        <div className="mx-auto max-w-xl px-4 py-16">
          <EmptyState
            icon={<Link2Off size={24} strokeWidth={1.75} />}
            title={GONE_TITLE[err.code] ?? "This link no longer opens"}
            body={[err.message, err.hint].filter(Boolean).join(" ")}
          />
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <ErrorState error={err} onRetry={() => q.refetch()} retrying={q.isFetching} />
      </div>
    );
  }
  return <SharedBallView ball={q.data} />;
}

function SharedBallView({ ball }: { ball: SharedBall }) {
  const stage = useRef<SharedStageHandle>(null);
  const fs = ball.fact_sheet;
  const usable = isUsable(ball);
  const events = useMemo(() => eventFramesOf(ball), [ball]);
  const cap = useMemo(() => captureSummary(ball), [ball]);
  const focus = useMemo(() => focusOf(ball), [ball]);
  const keys = useMemo(() => (usable ? keyMetrics(ball, focus?.metricKey ?? null, 6) : []), [ball, usable, focus]);
  const moments = useMemo(() => (ball.telemetry ? momentTiles(events) : []), [ball.telemetry, events]);
  const textNotes = ball.notes.filter((n) => n.tag !== "voiceover");
  const lessons = ball.notes.filter((n) => n.tag === "voiceover").length;
  const notices = ball.story?.notices;
  const seek = (frame: number | null) => frame !== null && stage.current?.seekFrame(frame);
  const meta = [
    ball.bowler.name,
    ARM_LABEL[ball.bowler.bowling_arm],
    ball.bowler.age_band ? ageBandLabel(ball.bowler.age_band) : null,
    ball.delivery.created_at ? formatDateLong(ball.delivery.created_at) : null,
  ].filter(Boolean);

  return (
    <article className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-6 sm:py-10">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-label text-ink-3">Shared ball, read only</p>
          {ball.delivery.is_sample ? <Tag tone="sample">Sample</Tag> : null}
        </div>
        <h2 className="text-headline text-ink-1">{ball.delivery.label || "Ball"}</h2>
        <p className="text-base text-ink-2">{meta.join(" · ")}</p>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <SharedStage ref={stage} ball={ball} usable={usable} />
          {moments.length ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Jump to a key moment">
              {moments.map((m) => (
                <Button key={m.frame} variant="secondary" size="sm" icon={<PlayCircle size={16} strokeWidth={1.75} />} onClick={() => seek(m.frame)}>
                  {eventsTitle(m.keys, (k, title) => eventLabel(k, false, title))}
                </Button>
              ))}
            </div>
          ) : null}
          {cap ? (
            <p className="text-sm text-ink-2">
              {[cap.viewLabel, cap.fpsLabel, `${GRADE_LABEL[cap.grade]} view`].filter(Boolean).join(" · ")}. This view measures{" "}
              <span className="tabular font-medium text-ink-1">
                {cap.check.measured} of {cap.check.total}
              </span>{" "}
              checks.
            </p>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-8">
          <section aria-labelledby="s-key" className="flex flex-col gap-3">
            <h3 id="s-key" className="text-title text-ink-1">
              Key numbers
            </h3>
            {!fs ? (
              <p className="text-base text-ink-2">This ball has no finished analysis, so there are no numbers.</p>
            ) : !usable ? (
              <p className="text-base text-ink-2">{fs.unusable_reason || "This clip could not be fully tracked, so no measurements are reported."}</p>
            ) : keys.length ? (
              <div className="grid grid-cols-2 gap-x-6 gap-y-5">
                {keys.map((m) => (
                  <MetricValue key={m.key} metric={{ ...m, plain_label: plainLabel(m) }} variant="tile" countUp={false} />
                ))}
              </div>
            ) : (
              <p className="text-base text-ink-2">No measurement on this ball has a range narrow enough to report.</p>
            )}
            {keys.length ? <p className="text-caption text-ink-3">Each number shows the range where the true value likely sits.</p> : null}
          </section>

          {usable ? (
            <section aria-labelledby="s-focus" className="flex flex-col gap-2">
              <h3 id="s-focus" className="text-title text-ink-1">
                Focus
              </h3>
              {focus ? (
                <>
                  <p className="text-lg text-ink-1">{focus.title}</p>
                  <p className="text-base text-ink-2">{focus.explanation}</p>
                  {focus.whatToTry ? <p className="text-base text-ink-2">Try this: {focus.whatToTry}</p> : null}
                  {focus.frame !== null && ball.telemetry ? (
                    <Button variant="ghost" size="sm" className="self-start" icon={<Crosshair size={16} strokeWidth={1.75} />} onClick={() => seek(focus.frame)}>
                      See it in the clip
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="text-base text-ink-2">Nothing clearly needs work in what this view can measure.</p>
              )}
            </section>
          ) : null}

          {ball.share.include_notes ? (
            <section aria-labelledby="s-notes" className="flex flex-col gap-2">
              <h3 id="s-notes" className="text-title text-ink-1">
                Notes
              </h3>
              {textNotes.length === 0 && lessons === 0 ? (
                <p className="text-base text-ink-3">No notes on this ball.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {textNotes.map((n) => (
                    <li key={n.id} className="text-base text-ink-1">
                      {n.frame_idx !== null && ball.telemetry ? (
                        <button type="button" className="tabular text-sm text-ink-3 underline-offset-2 hover:text-ink-1 hover:underline" onClick={() => seek(n.frame_idx)}>
                          {relLabel(ball.telemetry, events, n.frame_idx)}:
                        </button>
                      ) : null}{" "}
                      <span className="whitespace-pre-wrap">{n.body}</span>
                    </li>
                  ))}
                  {lessons ? (
                    <li className="text-sm text-ink-3">
                      {lessons} recorded voice {lessons === 1 ? "lesson is" : "lessons are"} not included in shared links.
                    </li>
                  ) : null}
                </ul>
              )}
              {ball.annotations.length ? <p className="text-sm text-ink-3">The sender&apos;s drawings appear on the video at their frame.</p> : null}
            </section>
          ) : null}
        </div>
      </div>

      <footer className="flex flex-col gap-2 border-t border-line-2 pt-5 text-sm text-ink-2">
        <p>Every number comes with the range where the true value likely sits. A status word appears only when the range clears a published reference.</p>
        <p>{ICC_ELBOW_SENTENCE}</p>
        <p>{notices?.medical.body ?? "These are movement measurements from video, not a medical assessment. See a physiotherapist or doctor if you have pain."}</p>
        {notices?.extra.map((n) => (
          <p key={n.id}>
            {n.title}: {n.body}
          </p>
        ))}
        <p className="text-ink-3">This link works until {formatDateLong(ball.share.expires_at)}.</p>
      </footer>
    </article>
  );
}
