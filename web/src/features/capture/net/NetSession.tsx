import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Film, RotateCcw, ScanSearch, X } from "lucide-react";
import { Button, Card, EmptyState, Input, LinkButton, NumberStepper, ProgressBar, Select, Tag, cx } from "../../../ui";
import { href } from "../../../app/router";
import { ApiError, api, batchJobResult, errorMessage, scanJobResult } from "../../../lib/api";
import { useFromScan } from "../../../lib/queries";
import type { BowlerSummary, ScanJobResult } from "../../../lib/types";
import { PITCH_OPTIONS, bowlerPitch, formatBytes, formatClock } from "../shared/constants";
import { DropZone } from "../shared/DropZone";
import { FailurePanel, JobStatus } from "../shared/JobStatus";
import { BowlerSelect, WithBowler } from "../shared/NeedBowler";
import { useCurrentBowler } from "../../../lib/bowler";

const MAX_IMPORT = 30;

type Phase =
  | { kind: "pick" }
  | { kind: "uploading"; progress: number }
  | { kind: "scanning"; jobId: string }
  | { kind: "review"; scan: ScanJobResult }
  | { kind: "importing"; jobId: string; count: number };

function metaNum(meta: ScanJobResult["video_meta"], key: string): number | null {
  const v = meta[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function NetSessionFor({ bowler }: { bowler: BowlerSummary }) {
  const { bowlers } = useCurrentBowler();
  const [bowlerId, setBowlerId] = useState(bowler.id);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "pick" });
  const [error, setError] = useState<{ message: string; hint: string | null } | null>(null);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [prefix, setPrefix] = useState("Net ball");
  const [fps, setFps] = useState<number | null>(null);
  const [pitchM, setPitchM] = useState(bowlerPitch(bowler));
  const abort = useRef<AbortController | null>(null);
  const fromScan = useFromScan(bowlerId);

  useEffect(() => () => abort.current?.abort(), []);

  const scan = async () => {
    if (!file) return;
    setError(null);
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ kind: "uploading", progress: 0 });
    try {
      const res = await api.uploads.scan(bowlerId, file, (progress) => setPhase({ kind: "uploading", progress }), ctrl.signal);
      setPhase({ kind: "scanning", jobId: res.job_id });
    } catch (err) {
      setPhase({ kind: "pick" });
      if (!(err instanceof ApiError && err.code === "aborted")) setError({ message: err instanceof ApiError ? err.message : errorMessage(err), hint: err instanceof ApiError ? err.hint : null });
    } finally {
      abort.current = null;
    }
  };

  const onScanned = (scanRes: ScanJobResult) => {
    setSelected(Object.fromEntries(scanRes.candidates.map((c) => [c.candidate_id, true])));
    const slomo = scanRes.video_meta.is_probable_slomo_container === true;
    const qt = metaNum(scanRes.video_meta, "quicktime_capture_fps");
    setFps(slomo && qt ? Math.round(qt) : null);
    setPhase({ kind: "review", scan: scanRes });
  };

  const startImport = (scanRes: ScanJobResult) => {
    const chosen = scanRes.candidates.filter((c) => selected[c.candidate_id]);
    setError(null);
    fromScan.mutate(
      {
        scan_id: scanRes.scan_id,
        clips: chosen.map((c, i) => ({ start_frame: c.start_frame, end_frame: c.end_frame, label: `${prefix.trim() || "Net ball"} ${i + 1}` })),
        capture_fps_override: fps,
        pitch_length_m: pitchM,
      },
      {
        onSuccess: (res) => setPhase({ kind: "importing", jobId: res.job_id, count: chosen.length }),
        onError: (err) => setError({ message: err instanceof ApiError ? err.message : errorMessage(err), hint: err instanceof ApiError ? err.hint : null }),
      }
    );
  };

  const reset = () => {
    setPhase({ kind: "pick" });
    setError(null);
    setFile(null);
  };

  if (phase.kind === "pick" || phase.kind === "uploading") {
    return (
      <div className="space-y-6">
        <div className="max-w-[72ch] space-y-1">
          <h2 className="text-title text-ink-1">Find the balls in a long net video</h2>
          <p className="text-base text-ink-2">Film a whole net session from one spot, then upload it here. The studio finds each ball, shows you a picture of each, and analyses the ones you pick.</p>
        </div>
        {file ? (
          <Card className="space-y-5">
            <div className="flex flex-wrap items-start gap-3">
              <Film size={20} strokeWidth={1.75} className="mt-0.5 text-ink-3" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg text-ink-1">{file.name}</p>
                <p className="tabular text-sm text-ink-3">{formatBytes(file.size)}</p>
              </div>
              {phase.kind === "pick" ? <Button variant="ghost" onClick={() => setFile(null)}>Choose another</Button> : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <BowlerSelect
                value={bowlerId}
                disabled={phase.kind !== "pick"}
                onChange={(id) => {
                  setBowlerId(id);
                  setPitchM(bowlerPitch(bowlers.find((b) => b.id === id)));
                }}
              />
            </div>
            {phase.kind === "uploading" ? (
              <div className="space-y-2" aria-live="polite">
                <div className="flex items-baseline justify-between">
                  <p className="text-lg text-ink-1">Uploading</p>
                  <p className="tabular text-sm text-ink-3">{Math.round(phase.progress * 100)}%</p>
                </div>
                <ProgressBar value={phase.progress} label={`Upload progress ${Math.round(phase.progress * 100)}%`} />
                <Button size="sm" variant="ghost" icon={<X size={14} strokeWidth={1.75} />} onClick={() => abort.current?.abort()}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button variant="primary" size="lg" icon={<ScanSearch size={18} strokeWidth={1.75} />} onClick={scan}>
                Scan for balls
              </Button>
            )}
            {error ? <FailurePanel title="The scan did not start" message={error.message} hint={error.hint} /> : null}
          </Card>
        ) : (
          <DropZone
            onFiles={(fs) => setFile(fs[0] ?? null)}
            title="Drop a net session video"
            body="One long video from a fixed phone. Up to 30 balls can be analysed from each scan."
            buttonLabel="Choose a video"
          />
        )}
      </div>
    );
  }

  if (phase.kind === "scanning") {
    return (
      <Card className="space-y-4">
        <h2 className="text-title text-ink-1">Scanning {file?.name}</h2>
        <JobStatus
          jobId={phase.jobId}
          onRetry={reset}
          onSettled={(job) => {
            const r = scanJobResult(job);
            if (job.status === "done" && r) onScanned(r);
          }}
        >
          {() => null}
        </JobStatus>
      </Card>
    );
  }

  if (phase.kind === "review") {
    const { scan: s } = phase;
    const chosen = s.candidates.filter((c) => selected[c.candidate_id]);
    const all = chosen.length === s.candidates.length;
    const dur = metaNum(s.video_meta, "duration_s");
    const containerFps = metaNum(s.video_meta, "container_fps");
    const slomo = s.video_meta.is_probable_slomo_container === true;
    if (s.candidates.length === 0) {
      return (
        <Card>
          <EmptyState
            icon={<ScanSearch size={24} strokeWidth={1.75} />}
            title="No balls found in this video"
            body="The scan looks for bursts of movement from a fixed camera. If the phone moved or the bowler is small in the frame, it can miss them. Try trimming the video into single clips and use Upload clips."
            action={
              <Button variant="secondary" icon={<RotateCcw size={16} strokeWidth={1.75} />} onClick={reset}>
                Scan another video
              </Button>
            }
          />
        </Card>
      );
    }
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-title text-ink-1">
              Found <span className="tabular">{s.candidates.length}</span> possible {s.candidates.length === 1 ? "ball" : "balls"}
            </h2>
            <p className="mt-1 text-base text-ink-2">
              Untick anything that is not a ball.{dur ? ` Video ${formatClock(dur)} long` : ""}
              {containerFps ? `, plays at ${Math.round(containerFps)} fps` : ""}. The scan is kept for {s.expires_in_hours} hours.
            </p>
          </div>
          <Button variant="ghost" onClick={() => setSelected(Object.fromEntries(s.candidates.map((c) => [c.candidate_id, !all])))}>
            {all ? "Select none" : "Select all"}
          </Button>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {s.candidates.map((c, i) => {
            const on = !!selected[c.candidate_id];
            return (
              <li key={c.candidate_id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelected((p) => ({ ...p, [c.candidate_id]: !on }))}
                  className={cx(
                    "group relative block w-full overflow-hidden rounded-card border-2 text-left transition-colors duration-fast ease-std",
                    on ? "border-accent-line" : "border-line-1 opacity-70 hover:opacity-100"
                  )}
                >
                  {c.thumbnail_b64 ? (
                    <img src={`data:image/jpeg;base64,${c.thumbnail_b64}`} alt={`Possible ball ${i + 1} at ${formatClock(c.start_s)}`} className="aspect-video w-full bg-video object-cover" />
                  ) : (
                    <div className="flex aspect-video w-full items-center justify-center bg-surface-3 text-sm text-ink-3">No picture</div>
                  )}
                  <span
                    className={cx(
                      "absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border-2",
                      on ? "border-accent bg-accent text-accent-ink" : "border-ink-1 bg-scrim text-transparent"
                    )}
                    aria-hidden
                  >
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span className="block bg-surface-2 px-3 py-2">
                    <span className="block text-base text-ink-1">Ball {i + 1}</span>
                    <span className="tabular block text-caption text-ink-3">
                      {formatClock(c.start_s)} to {formatClock(c.end_s)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <Card className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Input label="Label each ball as" value={prefix} maxLength={140} onChange={(e) => setPrefix(e.target.value)} hint={`"${prefix.trim() || "Net ball"} 1", "${prefix.trim() || "Net ball"} 2" and so on`} />
            <Select label="Pitch length" value={String(pitchM)} onChange={(e) => setPitchM(Number(e.target.value))} options={PITCH_OPTIONS} />
            <NumberStepper
              label="Capture rate (fps)"
              value={fps}
              onChange={setFps}
              allowEmpty
              min={1}
              max={1000}
              step={30}
              unit="fps"
              hint={slomo && fps ? "Read from the file, which says it was filmed in slow motion. Change it if that is wrong." : "Leave empty to use the file's rate. Type the real rate if slow motion was saved as a normal video."}
            />
          </div>
          {chosen.length > MAX_IMPORT ? <p className="text-sm text-warning">Pick up to {MAX_IMPORT} balls per import. Import these, then come back for the rest while the scan is kept.</p> : null}
          {error ? <FailurePanel title="The import did not start" message={error.message} hint={error.hint} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="lg" disabled={chosen.length === 0 || chosen.length > MAX_IMPORT} loading={fromScan.isPending} onClick={() => startImport(s)}>
              {chosen.length === 1 ? "Analyse 1 ball" : `Analyse ${chosen.length} balls`}
            </Button>
            <Button variant="ghost" onClick={reset}>
              Start over
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <Card className="space-y-4">
      <h2 className="text-title text-ink-1">
        Analysing <span className="tabular">{phase.count}</span> {phase.count === 1 ? "ball" : "balls"}
      </h2>
      <JobStatus jobId={phase.jobId} onRetry={reset}>
        {(job) => {
          const r = batchJobResult(job);
          return (
            <div className="space-y-4">
              <p className="text-lg text-ink-1">{job.message}</p>
              {r?.deliveries.length ? (
                <ul className="divide-y divide-line-1 rounded-card border border-line-1">
                  {r.deliveries.map((d) => (
                    <li key={d.delivery_id} className="flex items-center gap-3 px-4 py-2">
                      <img src={api.deliveries.thumbUrl(d.delivery_id)} alt="" className="h-12 w-12 rounded-chip bg-surface-3 object-cover" loading="lazy" />
                      <span className="min-w-0 flex-1 truncate text-base text-ink-1">{d.label}</span>
                      {d.warnings.length ? <Tag tone="warning">{d.warnings.length === 1 ? "1 note" : `${d.warnings.length} notes`}</Tag> : null}
                      <LinkButton size="sm" variant="secondary" href={href.ball(d.delivery_id)}>
                        Open
                      </LinkButton>
                    </li>
                  ))}
                </ul>
              ) : null}
              {r?.failures.map((f) =>
                typeof f.error === "string" ? (
                  <FailurePanel key={f.label} title={f.label} message={f.error} />
                ) : (
                  <FailurePanel key={f.label} title={f.label} message={f.error.message} hint={f.error.hint} />
                )
              )}
              <div className="flex flex-wrap gap-2">
                {job.session_id ? (
                  <LinkButton variant="primary" href={href.session(job.session_id)} iconAfter={<ArrowRight size={16} strokeWidth={1.75} />}>
                    Open the session
                  </LinkButton>
                ) : null}
                <Button variant="ghost" onClick={reset}>
                  Scan another video
                </Button>
              </div>
            </div>
          );
        }}
      </JobStatus>
    </Card>
  );
}

export function NetSession() {
  return <WithBowler what="scan a net video">{(b) => <NetSessionFor bowler={b} />}</WithBowler>;
}
