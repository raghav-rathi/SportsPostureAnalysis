import { useMemo, useState } from "react";
import { ArrowRight, Check, Eye, Layers, Smartphone } from "lucide-react";
import { Button, Card, EmptyState, ErrorState, Input, LinkButton, Select, Skeleton, Tag, ViewQuality, cx } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, errorMessage } from "../../../lib/api";
import { useFuseDual, useLibrary } from "../../../lib/queries";
import { VIEW_LABEL } from "../../../lib/vocabulary";
import { formatDate } from "../../../lib/format";
import type { BallCard, BallView, BowlerSummary, FuseJobResult, Job } from "../../../lib/types";
import { TwoPhonePlan } from "../guide/SetupDiagrams";
import { FailurePanel, JobStatus } from "../shared/JobStatus";
import { BowlerSelect, WithBowler } from "../shared/NeedBowler";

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
      <legend className="text-lg text-ink-1">{title}</legend>
      <p className="mt-0.5 text-sm text-ink-3">{role}</p>
      <ul className="mt-3 max-h-[420px] space-y-2 overflow-auto pr-1">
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
                  "flex w-full items-center gap-3 rounded-card border p-2 text-left transition-colors duration-fast ease-std",
                  on ? "border-accent-line bg-accent-soft" : "border-line-1 bg-surface-2 hover:border-line-2",
                  other && "cursor-not-allowed opacity-50"
                )}
              >
                <img src={b.thumbnail_url} alt="" className="h-14 w-14 shrink-0 rounded-control bg-surface-3 object-cover" loading="lazy" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-ink-1">{b.label}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Tag tone={prefer.includes(b.view) ? "accent" : "neutral"}>{VIEW_LABEL[b.view]}</Tag>
                    <span className="tabular text-caption text-ink-3">{Math.round(b.fps)} fps</span>
                    <ViewQuality grade={b.grade} />
                  </span>
                </span>
                <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2", on ? "border-accent bg-accent text-accent-ink" : "border-line-3")} aria-hidden>
                  {on ? <Check size={12} strokeWidth={3} /> : null}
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
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-lg text-ink-1">Fused. The two phones now make one 3D ball.</p>
              {id ? (
                <LinkButton variant="primary" href={href.ball(id)} iconAfter={<ArrowRight size={16} strokeWidth={1.75} />}>
                  Open ball
                </LinkButton>
              ) : null}
              <Button variant="ghost" onClick={onReset}>
                Fuse another
              </Button>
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
          icon={<Layers size={18} strokeWidth={1.75} />}
          disabled={!label.trim()}
          loading={fuse.isPending}
          onClick={() => fuse.mutate({ delivery_id_a: sideId, delivery_id_b: behindId, label: label.trim() }, { onSuccess: (res) => setJobId(res.job_id) })}
        >
          Fuse the two clips
        </Button>
      </div>
      {err ? (
        err instanceof ApiError && err.status === 409 ? (
          <div role="alert" className="rounded-control border border-warning/40 bg-warning/10 p-4">
            <p className="text-base font-semibold text-ink-1">The studio will not fuse these two clips</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-base text-ink-1">
              {(err.reasons.length ? err.reasons.map((r) => r.message) : [err.message]).map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            {err.hint ? <p className="mt-2 text-sm text-ink-2">{err.hint}</p> : null}
          </div>
        ) : (
          <FailurePanel title="Fusing did not start" message={err instanceof ApiError ? err.message : errorMessage(err)} hint={err instanceof ApiError ? err.hint : null} />
        )
      ) : null}
    </div>
  );
}

function TwoPhonesFor({ bowler }: { bowler: BowlerSummary }) {
  const [bowlerId, setBowlerId] = useState(bowler.id);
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
    <div className="space-y-8">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-4">
          <h2 className="text-title text-ink-1">One ball, two phones</h2>
          <p className="max-w-[60ch] text-base text-ink-2">
            Each phone sees what the other cannot. Filmed at the same time, the studio lines the clips up on the bowler's own movement and builds one 3D action from both.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="space-y-2">
              <div className="flex items-center gap-2 text-ink-1">
                <Smartphone size={18} strokeWidth={1.75} className="text-accent-line" aria-hidden />
                <h3 className="text-lg">Side-on phone</h3>
              </div>
              <p className="text-sm text-ink-2">The body: front knee, trunk lean, stride, timing and run-up speed.</p>
            </Card>
            <Card className="space-y-2">
              <div className="flex items-center gap-2 text-ink-1">
                <Eye size={18} strokeWidth={1.75} className="text-accent-line" aria-hidden />
                <h3 className="text-lg">Behind phone</h3>
              </div>
              <p className="text-sm text-ink-2">The arm angle at release, the release point across the pitch, hip and shoulder turn, and the ball.</p>
            </Card>
          </div>
          <p className="text-sm text-ink-3">
            Both clips must be the same ball, from the same bowler and session, filmed from clearly different angles.{" "}
            <a href={`${href.filmGuide()}#two-phones`} className="text-accent-line hover:underline">
              How to set up two phones
            </a>
          </p>
        </div>
        <TwoPhonePlan />
      </div>

      <Card className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <BowlerSelect
            value={bowlerId}
            onChange={(id) => {
              setBowlerId(id);
              setSessionId(null);
              reset();
            }}
          />
          {sessions.length ? (
            <Select
              label="Session"
              value={session?.id ?? ""}
              onChange={(e) => {
                setSessionId(e.target.value);
                reset();
              }}
              options={sessions.map((s) => ({ value: s.id, label: `${s.title} (${formatDate(s.date)}, ${s.picks.length} balls)` }))}
            />
          ) : null}
        </div>
        {lib.isLoading ? (
          <Skeleton height={240} className="w-full rounded-card" />
        ) : lib.error ? (
          <ErrorState error={lib.error} onRetry={() => lib.refetch()} compact />
        ) : !session ? (
          <EmptyState
            compact
            icon={<Smartphone size={20} strokeWidth={1.75} />}
            title="No session with two clips yet"
            body="Upload the side-on clip and the behind clip of the same ball for this bowler, then come back to fuse them."
            action={
              <LinkButton variant="secondary" href={href.capture({ mode: "upload" })}>
                Upload clips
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
