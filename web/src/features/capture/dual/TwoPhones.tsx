import { useMemo, useState } from "react";
import { ArrowRight, Check, Layers, Smartphone } from "lucide-react";
import { Button, Card, Disclosure, EmptyState, ErrorState, Input, LinkButton, Select, Skeleton, Tag, ViewQuality, cx } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, errorMessage } from "../../../lib/api";
import { useFuseDual, useLibrary } from "../../../lib/queries";
import { VIEW_LABEL } from "../../../lib/vocabulary";
import { formatDate } from "../../../lib/format";
import type { BallCard, BallView, BowlerSummary, FuseJobResult, Job } from "../../../lib/types";
import { TwoPhonePlan } from "../guide/SetupDiagrams";
import { FailurePanel, JobStatus } from "../shared/JobStatus";
import { WithBowler } from "../shared/NeedBowler";

const SIDE_VIEWS: BallView[] = ["side_on", "oblique"];
const BEHIND_VIEWS: BallView[] = ["behind", "front_on"];

function fuseResult(job: Job): FuseJobResult | null {
  const r = job.result;
  return r && "baseline_sin" in r ? r : null;
}

function BallPicker({
  title,
  role,
  balls,
  prefer,
  value,
  onChange,
  disabledId,
}: {
  title: string;
  role: string;
  balls: BallCard[];
  prefer: BallView[];
  value: string | null;
  onChange: (id: string) => void;
  disabledId: string | null;
}) {
  const sorted = useMemo(() => [...balls].sort((a, b) => Number(prefer.includes(b.view)) - Number(prefer.includes(a.view))), [balls, prefer]);
  return (
    <fieldset className="min-w-0">
      <legend className="text-base font-medium text-ink-1">{title}</legend>
      <p className="mt-0.5 text-sm text-ink-3">{role}</p>
      <ul className="mt-3 max-h-[420px] divide-y divide-line-1 overflow-auto border-y border-line-1" role="radiogroup" aria-label={title}>
        {sorted.map((b) => {
          const on = b.id === value;
          const other = b.id === disabledId;
          return (
            <li key={b.id}>
              <button
                type="button"
                role="radio"
                aria-checked={on}
                disabled={other}
                onClick={() => onChange(b.id)}
                className={cx(
                  "flex w-full items-center gap-3 px-1 py-2 text-left transition-colors duration-fast ease-std",
                  on ? "bg-accent-soft" : "hover:bg-surface-4",
                  other && "cursor-not-allowed opacity-50"
                )}
              >
                <img src={b.thumbnail_url} alt="" className="h-12 w-12 shrink-0 rounded-control bg-surface-4 object-cover" loading="lazy" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-ink-1">{b.label}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Tag tone={prefer.includes(b.view) ? "accent" : "neutral"}>{VIEW_LABEL[b.view]}</Tag>
                    <span className="tabular font-mono text-[12px] text-ink-3">{Math.round(b.fps)} fps</span>
                    <ViewQuality grade={b.grade} />
                  </span>
                </span>
                <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border", on ? "border-accent bg-accent text-accent-ink" : "border-line-3")} aria-hidden>
                  {on ? <Check size={12} strokeWidth={2} /> : null}
                </span>
                {other ? <span className="sr-only">Picked as the other phone</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

function FuseForm({ sessionId, sideId, behindId, onReset }: { sessionId: string; sideId: string; behindId: string; onReset: () => void }) {
  const fuse = useFuseDual(sessionId);
  const [label, setLabel] = useState("Two-phone 3D ball");
  const [jobId, setJobId] = useState<string | null>(null);
  const err = fuse.error;

  if (jobId) {
    return (
      <JobStatus
        inset
        jobId={jobId}
        onRetry={() => {
          setJobId(null);
          fuse.reset();
        }}
      >
        {(job) => {
          const r = fuseResult(job);
          const id = r?.delivery_id ?? job.delivery_ids[0];
          return (
            <div className="space-y-3">
              <p className="text-lg text-ink-1">Done. The two phones now make one 3D ball.</p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {id ? (
                  <LinkButton variant="primary" href={href.ball(id)} iconAfter={<ArrowRight size={16} strokeWidth={1.5} />}>
                    Open the review
                  </LinkButton>
                ) : null}
                <button type="button" onClick={onReset} className="min-h-target text-base text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1 hover:decoration-ink-1">
                  Fuse another
                </button>
              </div>
            </div>
          );
        }}
      </JobStatus>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Input label="Label" value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} containerClassName="min-w-[14rem] flex-1" />
        <Button
          variant="primary"
          size="lg"
          icon={<Layers size={16} strokeWidth={1.5} />}
          disabled={!label.trim()}
          loading={fuse.isPending}
          onClick={() => fuse.mutate({ delivery_id_a: sideId, delivery_id_b: behindId, label: label.trim() }, { onSuccess: (res) => setJobId(res.job_id) })}
        >
          Fuse the two clips
        </Button>
      </div>
      {err ? (
        err instanceof ApiError && err.status === 409 ? (
          <FailurePanel
            title="The studio will not fuse these two clips"
            message={(err.reasons.length ? err.reasons.map((r) => r.message) : [err.message]).join(" ")}
            hint={err.hint}
          />
        ) : (
          <FailurePanel title="Fusing did not start" message={err instanceof ApiError ? err.message : errorMessage(err)} hint={err instanceof ApiError ? err.hint : null} />
        )
      ) : null}
    </div>
  );
}

function TwoPhonesFor({ bowler }: { bowler: BowlerSummary }) {
  const bowlerId = bowler.id;
  const lib = useLibrary({ bowler_id: bowlerId, include_samples: true, limit: 200 });
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sideId, setSideId] = useState<string | null>(null);
  const [behindId, setBehindId] = useState<string | null>(null);

  const sessions = useMemo(() => {
    const items = lib.data?.items ?? [];
    return (lib.data?.sessions ?? [])
      .map((s) => ({ ...s, picks: items.filter((b) => b.session_id === s.id && b.view !== "fused" && b.usable) }))
      .filter((s) => s.picks.length >= 2);
  }, [lib.data]);
  const session = sessions.find((s) => s.id === sessionId) ?? sessions[0] ?? null;
  const balls = session?.picks ?? [];
  const side = balls.find((b) => b.id === sideId) ?? null;
  const behind = balls.find((b) => b.id === behindId) ?? null;
  const reset = () => {
    setSideId(null);
    setBehindId(null);
  };

  return (
    <div className="space-y-5">
      <div className="max-w-[72ch]">
        <p className="text-base text-ink-2">
          Film the same ball side-on and from behind at once. The studio lines the two clips up and builds one 3D action that measures what neither phone sees alone.
        </p>
        <Disclosure label="How to set up two phones" className="mt-1">
          <div className="space-y-4">
            <ul className="space-y-2 text-base text-ink-2">
              <li>
                <span className="text-ink-1">Side-on phone:</span> the body, such as the front knee, trunk lean, stride, timing and run-up speed.
              </li>
              <li>
                <span className="text-ink-1">Behind phone:</span> the arm angle at release, where the release point sits across the pitch, hip and shoulder turn, and the ball.
              </li>
            </ul>
            <TwoPhonePlan />
            <p className="text-sm text-ink-3">
              Both clips must be the same ball, from the same bowler and session, filmed from clearly different angles.{" "}
              <a href={`${href.filmGuide()}#two-phones`} className="text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1">
                The two phones guide
              </a>
            </p>
          </div>
        </Disclosure>
      </div>

      <Card className="space-y-6">
        {sessions.length > 1 ? (
          <Select
            label="Session"
            containerClassName="max-w-md"
            value={session?.id ?? ""}
            onChange={(e) => {
              setSessionId(e.target.value);
              reset();
            }}
            options={sessions.map((s) => ({ value: s.id, label: `${s.title} (${formatDate(s.date)}, ${s.picks.length} balls)` }))}
          />
        ) : session ? (
          <p className="text-label text-ink-3">
            {session.title} · {formatDate(session.date)}
          </p>
        ) : null}
        {lib.isLoading ? (
          <Skeleton height={240} className="w-full rounded-card" />
        ) : lib.error ? (
          <ErrorState error={lib.error} onRetry={() => lib.refetch()} compact />
        ) : !session ? (
          <EmptyState
            compact
            icon={<Smartphone size={20} strokeWidth={1.5} />}
            title="No session with two clips yet"
            body={`Upload the side-on clip and the behind clip of the same ball for ${bowler.name}, then come back to fuse them.`}
            action={
              <LinkButton variant="secondary" href={href.capture({ mode: "upload" })}>
                Upload a clip
              </LinkButton>
            }
          />
        ) : (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <BallPicker title="Side-on clip" role="Phone 1, square to the crease." balls={balls} prefer={SIDE_VIEWS} value={sideId} onChange={setSideId} disabledId={behindId} />
              <BallPicker title="Behind clip" role="Phone 2, behind the run-up." balls={balls} prefer={BEHIND_VIEWS} value={behindId} onChange={setBehindId} disabledId={sideId} />
            </div>
            {side && behind ? (
              <FuseForm key={`${side.id}-${behind.id}`} sessionId={session.id} sideId={side.id} behindId={behind.id} onReset={reset} />
            ) : (
              <p className="text-base text-ink-3">Pick one clip on each side.</p>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

export function TwoPhones() {
  return <WithBowler what="fuse two clips">{(b) => <TwoPhonesFor bowler={b} />}</WithBowler>;
}
