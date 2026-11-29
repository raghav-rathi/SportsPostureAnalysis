import { useEffect, useMemo, useState } from "react";
import { Crosshair, PlayCircle, RotateCcw, Video } from "lucide-react";
import { href } from "../../app/router";
import { errorMessage } from "../../lib/api";
import { formatDate, formatDateLong, isoLocalDate } from "../../lib/format";
import { useUpdatePlan } from "../../lib/queries";
import type { MetricDictionaryEntry, PlanResponse, ProgressResponse, VerdictStatus } from "../../lib/types";
import { isRefusedMetric, viewTitle, VIEW_LABEL } from "../../lib/vocabulary";
import { Button, Card, ChangeBadge, EmptyState, Input, LinkButton, MetricValue, Select, StatusBadge, toast } from "../../ui";

const CANDIDATE_STATUSES: VerdictStatus[] = ["focus", "watch"];

export interface FocusCandidate {
  metric_key: string;
  label: string;
  unit: string;
  delivery_id: string;
  created_at: string;
  status: VerdictStatus;
  reason: string;
  value: number;
  ci_low: number;
  ci_high: number;
}

/**
 * Focus candidates: metrics on the bowler's recent balls whose backend verdict is "Focus" or "Watch". A
 * verdict only exists when the interval clears a sourced threshold, so the UI never decides this itself.
 */
export function focusCandidates(progress: ProgressResponse | undefined, dict: Map<string, MetricDictionaryEntry>): FocusCandidate[] {
  if (!progress) return [];
  const recent = new Set(progress.deliveries.slice(0, 12).map((d) => d.id));
  const out: FocusCandidate[] = [];
  for (const s of progress.series) {
    if (isRefusedMetric(s.metric_key)) continue;
    const p = s.points.find((pt) => recent.has(pt.delivery_id) && pt.verdict && CANDIDATE_STATUSES.includes(pt.verdict.status));
    if (!p || !p.verdict || p.value === null || p.ci_low === null || p.ci_high === null) continue;
    const d = dict.get(s.metric_key);
    out.push({
      metric_key: s.metric_key,
      label: d?.plain_label || d?.label || s.label,
      unit: s.unit,
      delivery_id: p.delivery_id,
      created_at: p.created_at,
      status: p.verdict.status,
      reason: p.verdict.reason,
      value: p.value,
      ci_low: p.ci_low,
      ci_high: p.ci_high,
    });
  }
  return out.sort((a, b) => CANDIDATE_STATUSES.indexOf(a.status) - CANDIDATE_STATUSES.indexOf(b.status) || b.created_at.localeCompare(a.created_at));
}

const inDays = (n: number) => isoLocalDate(Date.now() + n * 86_400_000);

/** The current focus (spec 7.7): one measured thing, tied to a clip moment, with a retest and its result. */
export function FocusCard({
  bowlerId,
  plan,
  progress,
  dict,
}: {
  bowlerId: string;
  plan: PlanResponse;
  progress: ProgressResponse | undefined;
  dict: Map<string, MetricDictionaryEntry>;
}) {
  const update = useUpdatePlan(bowlerId);
  const candidates = useMemo(() => focusCandidates(progress, dict), [progress, dict]);
  const f = plan.focus;

  /** `retestDeliveryId` restores a recorded retest on Undo; the backend applies it after the focus. */
  const setFocus = (
    c: { metric_key: string; delivery_id: string | null; frame?: number | null; retest_due?: string | null },
    msg: string,
    retestDeliveryId?: string | null
  ) =>
    update.mutate(
      {
        focus: { metric_key: c.metric_key, delivery_id: c.delivery_id, frame: c.frame ?? null, retest_due: c.retest_due ?? inDays(14) },
        ...(retestDeliveryId ? { retest_delivery_id: retestDeliveryId } : {}),
      },
      { onSuccess: () => toast({ title: msg, tone: "success" }), onError: (e) => toast({ title: "Could not set the focus", description: errorMessage(e), tone: "error" }) }
    );

  if (!f) {
    return (
      <Card as="section" aria-labelledby="focus-title">
        <div className="text-label text-ink-3">Current focus</div>
        <h2 id="focus-title" className="mt-1 text-headline text-ink-1">
          {candidates.length ? "Pick one thing to work on" : "Nothing clearly needs work"}
        </h2>
        {candidates.length ? (
          <>
            <p className="mt-2 max-w-[62ch] text-base text-ink-2">
              These numbers have a sourced reference and a range that clears it. Pick one; the plan keeps it until you retest.
            </p>
            <ul className="mt-5 flex flex-col divide-y divide-line-1 border-y border-line-1">
              {candidates.slice(0, 4).map((c) => (
                <li key={c.metric_key} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="text-lg text-ink-1">{c.label}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <StatusBadge status={c.status} reason={c.reason} size="sm" />
                      <span className="text-sm text-ink-3">{formatDate(c.created_at)}</span>
                    </div>
                  </div>
                  <MetricValue variant="row" metric={{ value: c.value, ci_low: c.ci_low, ci_high: c.ci_high, unit: c.unit }} label="Measured" />
                  <Button variant="secondary" icon={<Crosshair size={16} />} loading={update.isPending} onClick={() => setFocus(c, `Focus set: ${c.label}`)}>
                    Set as focus
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-2 max-w-[62ch] text-base text-ink-2">
            Nothing clearly needs work in what your filmed views measure. A focus is only suggested when a measured number has a sourced reference and its range clears it.
            The drill library below is open any time.
          </p>
        )}
      </Card>
    );
  }

  const d = dict.get(f.metric_key);
  const label = d?.plain_label || d?.label || f.metric_key.replace(/_/g, " ");
  const series = progress?.series.find((s) => s.metric_key === f.metric_key);
  const point = series?.points.find((p) => p.delivery_id === f.delivery_id) ?? null;
  const focusBall = progress?.deliveries.find((x) => x.id === f.delivery_id) ?? null;
  const unit = series?.unit ?? d?.unit ?? "";
  const overdue = f.retest_due !== null && f.retest_due < isoLocalDate();

  return (
    <Card as="section" aria-labelledby="focus-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-label text-ink-3">Current focus</div>
          <h2 id="focus-title" className="mt-1 text-headline text-ink-1">
            {label}
          </h2>
          <p className="mt-1 text-sm text-ink-3">
            Set {formatDate(f.set_at)}
            {focusBall ? ` from ${focusBall.label || "a ball"}, ${VIEW_LABEL[focusBall.view]}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {f.delivery_id ? (
            <LinkButton href={href.ball(f.delivery_id, { t: f.frame ?? undefined })} variant="primary" icon={<PlayCircle size={16} />}>
              See it in the clip
            </LinkButton>
          ) : null}
          <Button
            variant="ghost"
            icon={<RotateCcw size={16} />}
            onClick={() =>
              update.mutate(
                { focus: null },
                {
                  onSuccess: () =>
                    toast({
                      title: "Focus cleared",
                      action: {
                        label: "Undo",
                        onClick: () =>
                          setFocus({ metric_key: f.metric_key, delivery_id: f.delivery_id, frame: f.frame, retest_due: f.retest_due }, "Focus restored", plan.retest?.delivery_id),
                      },
                    }),
                  onError: (e) => toast({ title: "Could not clear the focus", description: errorMessage(e), tone: "error" }),
                }
              )
            }
          >
            Change focus
          </Button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          {point && point.value !== null ? (
            <MetricValue variant="hero" metric={{ value: point.value, ci_low: point.ci_low, ci_high: point.ci_high, unit }} label="On the focus ball" />
          ) : (
            <p className="text-base text-ink-3">The focus ball is not in the recent list, so its number is not shown here. Open the clip to see it.</p>
          )}
          {point?.verdict ? <StatusBadge status={point.verdict.status} reason={point.verdict.reason} className="self-start" /> : null}
        </div>
        <Retest bowlerId={bowlerId} plan={plan} progress={progress} unit={unit} overdue={overdue} focusView={focusBall?.view ?? null} focusCreated={focusBall?.created_at ?? null} />
      </div>
    </Card>
  );
}

function Retest({
  bowlerId,
  plan,
  progress,
  unit,
  overdue,
  focusView,
  focusCreated,
}: {
  bowlerId: string;
  plan: PlanResponse;
  progress: ProgressResponse | undefined;
  unit: string;
  overdue: boolean;
  focusView: ProgressResponse["deliveries"][number]["view"] | null;
  focusCreated: string | null;
}) {
  const f = plan.focus!;
  const update = useUpdatePlan(bowlerId);
  const [pick, setPick] = useState("");
  const [due, setDue] = useState(f.retest_due ?? "");
  useEffect(() => setDue(f.retest_due ?? ""), [f.retest_due]);
  /** Commit on blur or Enter (a date input fires change per typed segment). Only the date is sent, so the
   * focus ball and any recorded retest stay. */
  const commitDue = () => {
    if (due === (f.retest_due ?? "") || update.isPending) return;
    update.mutate(
      { focus: { metric_key: f.metric_key, retest_due: due || null } },
      {
        onError: (err) => {
          setDue(f.retest_due ?? "");
          toast({ title: "Could not change the date", description: errorMessage(err), tone: "error" });
        },
      }
    );
  };
  const options = (progress?.deliveries ?? []).filter((x) => x.id !== f.delivery_id && (!focusView || x.view === focusView) && (!focusCreated || x.created_at >= focusCreated));
  const retestBall = plan.retest ? progress?.deliveries.find((x) => x.id === plan.retest!.delivery_id) : null;

  return (
    <div className="flex flex-col gap-3 rounded-control border border-line-1 bg-surface-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg text-ink-1">Retest</h3>
        <Input
          label="Retest by"
          type="date"
          value={due}
          min={isoLocalDate()}
          onChange={(e) => setDue(e.target.value)}
          onBlur={commitDue}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitDue();
          }}
          containerClassName="w-44"
        />
      </div>
      {plan.retest ? (
        <>
          <ChangeBadge change={plan.retest.change} unit={unit} className="self-start" />
          <p className="text-sm text-ink-2">
            Retest ball:{" "}
            <a href={href.ball(plan.retest.delivery_id)} className="text-ink-1 underline underline-offset-2">
              {retestBall?.label || "open it"}
            </a>
            {retestBall ? `, ${formatDateLong(retestBall.created_at)}` : ""}. Compared with the focus ball using both ranges.
          </p>
          <Button variant="ghost" size="sm" className="self-start" onClick={() => update.mutate({ retest_delivery_id: null })}>
            Pick a different retest ball
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-ink-2">
            {overdue ? "The retest is due. " : f.retest_due ? `Due ${formatDateLong(f.retest_due)}. ` : ""}
            Film a new ball from {focusView ? VIEW_LABEL[focusView] : "the same angle"}, then pick it here to see whether the number really changed.
          </p>
          {f.delivery_id && options.length ? (
            <div className="flex flex-wrap items-end gap-2">
              <Select
                label="Retest ball"
                placeholder="Pick a ball"
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                options={options.map((o) => ({ value: o.id, label: `${o.label || "Ball"}, ${formatDate(o.created_at)}` }))}
                containerClassName="min-w-0 flex-1"
              />
              <Button
                variant="secondary"
                disabled={!pick}
                loading={update.isPending}
                onClick={() =>
                  update.mutate(
                    { retest_delivery_id: pick },
                    { onSuccess: () => toast({ title: "Retest recorded", tone: "success" }), onError: (e) => toast({ title: "Could not record the retest", description: errorMessage(e), tone: "error" }) }
                  )
                }
              >
                Compare
              </Button>
            </div>
          ) : (
            <EmptyState
              compact
              title={f.delivery_id ? "No retest ball yet" : "This focus has no ball"}
              body={f.delivery_id ? `Balls filmed ${focusView ? `${VIEW_LABEL[focusView]} ` : ""}after the focus ball appear here.` : "Set the focus from a ball to compare a retest."}
              action={
                <LinkButton href={href.capture()} variant="secondary" size="sm" icon={<Video size={14} />}>
                  {focusView ? `Film ${viewTitle(focusView).toLowerCase()}` : "New analysis"}
                </LinkButton>
              }
            />
          )}
        </>
      )}
    </div>
  );
}
