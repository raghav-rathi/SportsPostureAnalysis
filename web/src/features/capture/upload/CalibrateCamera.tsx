import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Crosshair, RotateCcw, Undo2 } from "lucide-react";
import { Button, Dialog, ErrorState, LinkButton, Skeleton, Slider, cssVar, cx } from "../../../ui";
import { api, errorMessage } from "../../../lib/api";
import { qk, useDelivery, useHealth, useRecompute } from "../../../lib/queries";
import { href } from "../../../app/router";
import type { CalibrationPreviewResponse, Job, JobAccepted, RecomputeResponse } from "../../../lib/types";
import { FailurePanel, JobStatus } from "../shared/JobStatus";

/**
 * "Calibrate this camera": tap 4 or more pitch points on a frame (with a magnifier), see the fitted stumps and
 * creases drawn back over it (POST preview-calibration), then recompute the ball with those landmarks.
 * World axes follow the server: off = the bowler's left looking down the pitch, leg = the bowler's right.
 */

type Px = [number, number];

const LANDMARKS: Array<{ key: string; label: string; group: string }> = [
  { key: "popping_crease_off", label: "Popping crease, bowler's left corner", group: "Near creases" },
  { key: "popping_crease_leg", label: "Popping crease, bowler's right corner", group: "Near creases" },
  { key: "popping_crease_center", label: "Popping crease, middle", group: "Near creases" },
  { key: "bowling_crease_off", label: "Bowling crease, bowler's left end", group: "Near creases" },
  { key: "bowling_crease_leg", label: "Bowling crease, bowler's right end", group: "Near creases" },
  { key: "stump_off_base", label: "Near stumps, left stump base", group: "Near stumps" },
  { key: "stump_middle_base", label: "Near stumps, middle stump base", group: "Near stumps" },
  { key: "stump_leg_base", label: "Near stumps, right stump base", group: "Near stumps" },
  { key: "stump_middle_top", label: "Near stumps, middle stump top", group: "Near stumps" },
  { key: "far_popping_crease_off", label: "Far popping crease, bowler's left corner", group: "Far end" },
  { key: "far_popping_crease_leg", label: "Far popping crease, bowler's right corner", group: "Far end" },
  { key: "far_stump_middle_base", label: "Far middle stump base", group: "Far end" },
  { key: "far_stump_middle_top", label: "Far middle stump top", group: "Far end" },
];

const LABEL: Record<string, string> = Object.fromEntries(LANDMARKS.map((l) => [l.key, l.label]));

/** Lines of the fitted pitch drawn from the projected wireframe. */
const WIRE: Array<[string, string, boolean?]> = [
  ["bowling_crease_off", "bowling_crease_leg"],
  ["popping_crease_off", "popping_crease_leg"],
  ["return_crease_back_off", "popping_crease_off"],
  ["return_crease_back_leg", "popping_crease_leg"],
  ["stump_off_base", "stump_off_top"],
  ["stump_middle_base", "stump_middle_top"],
  ["stump_leg_base", "stump_leg_top"],
  ["far_popping_crease_off", "far_popping_crease_leg"],
  ["far_stump_middle_base", "far_stump_middle_top"],
  ["stump_middle_base", "far_stump_middle_base", true],
  ["popping_crease_off", "far_popping_crease_off", true],
  ["popping_crease_leg", "far_popping_crease_leg", true],
];

const LOUPE = 132;
const ZOOM = 3;

export interface CalibrateCameraProps {
  deliveryId: string;
  open: boolean;
  onClose: () => void;
  /** Called after the recompute saved the calibration. */
  onSaved?: (res: RecomputeResponse) => void;
}

export function CalibrateCamera({ deliveryId, open, onClose, onSaved }: CalibrateCameraProps) {
  const q = useDelivery(open ? deliveryId : null);
  const health = useHealth();
  const recompute = useRecompute(deliveryId);
  const audit = q.data?.fact_sheet?.audit;
  const W = audit?.width ?? 0;
  const H = audit?.height ?? 0;
  const nFrames = audit?.num_frames ?? 1;

  const [frame, setFrame] = useState(0);
  const [points, setPoints] = useState<Record<string, Px>>({});
  const [active, setActive] = useState<string>(LANDMARKS[0].key);
  const [preview, setPreview] = useState<CalibrationPreviewResponse | null>(null);
  const [previewErr, setPreviewErr] = useState<unknown>(null);
  const [saved, setSaved] = useState<RecomputeResponse | null>(null);
  const [refit, setRefit] = useState<JobAccepted | null>(null);
  const [refitErr, setRefitErr] = useState<unknown>(null);
  const [refitting, setRefitting] = useState(false);
  const qc = useQueryClient();
  const [loupe, setLoupe] = useState<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const pressed = useRef(false);
  const imgRef = useRef<HTMLImageElement>(null);

  // Start from the landmarks already saved on this ball, if any.
  useEffect(() => {
    if (!open || !q.data) return;
    const stored = q.data.delivery.overrides?.mcc_landmarks_px as Record<string, Px> | undefined;
    if (stored && Object.keys(points).length === 0) setPoints({ ...stored });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, q.data]);

  const count = Object.keys(points).length;

  useEffect(() => {
    if (count < 4) {
      setPreview(null);
      setPreviewErr(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api.deliveries
        .previewCalibration(deliveryId, points)
        .then((r) => {
          if (!live) return;
          setPreview(r);
          setPreviewErr(null);
        })
        .catch((e) => {
          if (!live) return;
          setPreview(null);
          setPreviewErr(e);
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [points, count, deliveryId]);

  const frameUrl = useMemo(() => api.deliveries.frameUrl(deliveryId, frame, 1280), [deliveryId, frame]);

  const toSource = (e: ReactPointerEvent): { src: Px; local: Px } | null => {
    const img = imgRef.current;
    if (!img || !W || !H) return null;
    const r = img.getBoundingClientRect();
    const lx = Math.min(Math.max(e.clientX - r.left, 0), r.width);
    const ly = Math.min(Math.max(e.clientY - r.top, 0), r.height);
    return { src: [(lx / r.width) * W, (ly / r.height) * H], local: [lx, ly] };
  };

  const place = (p: Px) => {
    const next = { ...points, [active]: [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10] as Px };
    setPoints(next);
    setSaved(null);
    const following = LANDMARKS.find((l) => !next[l.key]);
    if (following) setActive(following.key);
  };

  const onMove = (e: ReactPointerEvent) => {
    const m = toSource(e);
    if (!m) return;
    if (e.pointerType === "mouse" || pressed.current) setLoupe({ x: m.local[0], y: m.local[1], cx: m.src[0], cy: m.src[1] });
  };

  const save = async () => {
    setRefit(null);
    setRefitErr(null);
    try {
      const res = await recompute.mutateAsync({ mcc_landmarks_px: points });
      setSaved(res);
      onSaved?.(res);
    } catch {
      /* the error shows from recompute.error */
    }
  };

  const startRefit = async () => {
    if (refitting) return;
    setRefitErr(null);
    setRefitting(true);
    try {
      setRefit(await api.deliveries.retrackBowler(deliveryId));
    } catch (e) {
      setRefitErr(e);
    } finally {
      setRefitting(false);
    }
  };

  // The refit rewrites the ball, so its cached detail and baseline are out of date once the job is done.
  const onRefitSettled = useCallback(
    (job: Job) => {
      if (job.status !== "done") return;
      qc.invalidateQueries({ queryKey: qk.deliveries.detail(deliveryId) });
      qc.invalidateQueries({ queryKey: ["deliveries", "baseline", deliveryId] });
    },
    [qc, deliveryId]
  );

  const wire = preview?.mcc_wireframe_2d ?? {};
  const imgBox = imgRef.current?.getBoundingClientRect();
  const stroke = Math.max(1.5, W / 640);
  const gpuReady = !!health.data?.gpu_worker?.configured;

  const body = () => {
    if (q.isLoading) return <Skeleton height={360} className="w-full rounded-card" />;
    if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} compact />;
    if (!audit) return <FailurePanel message="This ball has no finished analysis to calibrate." />;
    if (saved) {
      const cal = saved.fact_sheet.calibration;
      return (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-control border border-positive/40 bg-positive/10 p-4">
            <Check size={18} strokeWidth={2} className="mt-0.5 shrink-0 text-positive" aria-hidden />
            <div>
              <p className="text-base font-semibold text-ink-1">{cal.is_metric_calibrated ? "Calibrated. Real distances are on for this ball." : "Saved, but the studio could not turn this into real distances."}</p>
              <p className="mt-1 text-sm text-ink-2">
                {cal.reprojection_error_px !== null && cal.reprojection_error_px !== undefined
                  ? `Average gap between your taps and the fitted pitch: ${cal.reprojection_error_px.toFixed(1)} px.`
                  : null}{" "}
                Your notes and drawings are kept.
              </p>
            </div>
          </div>
          {saved.needs_gpu_refit_for_K ? (
            <div className="space-y-3 rounded-control border border-warning/40 bg-warning/10 p-4">
              <p className="text-base text-ink-1">
                The camera lens worked out from your taps does not match the one the 3D body was fitted with. Distances that need both stay hidden until the body is fitted again with this camera.
              </p>
              {refit ? (
                <JobStatus jobId={refit.job_id} onSettled={onRefitSettled} onRetry={() => void startRefit()}>
                  {() => <p className="text-base text-ink-1">Fitted again. Open the ball to see the new measurements.</p>}
                </JobStatus>
              ) : gpuReady ? (
                <Button variant="secondary" loading={refitting} onClick={() => void startRefit()}>
                  Fit the body again on the GPU
                </Button>
              ) : (
                <p className="text-sm text-ink-2">This needs the GPU engine, and this studio has none configured. Start the studio with a GPU engine to fit again.</p>
              )}
              {refitErr ? <FailurePanel message={errorMessage(refitErr)} /> : null}
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 space-y-3">
          <div
            className="relative touch-none select-none overflow-hidden rounded-card bg-video"
            onPointerDown={(e) => {
              pressed.current = true;
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              onMove(e);
            }}
            onPointerMove={onMove}
            onPointerUp={(e) => {
              if (!pressed.current) return;
              pressed.current = false;
              const m = toSource(e);
              if (m) place(m.src);
              if (e.pointerType !== "mouse") setLoupe(null);
            }}
            onPointerLeave={() => {
              if (!pressed.current) setLoupe(null);
            }}
            onPointerCancel={() => {
              pressed.current = false;
              setLoupe(null);
            }}
            style={{ cursor: "crosshair" }}
          >
            <img ref={imgRef} src={frameUrl} alt={`Frame ${frame + 1} of the clip`} className="block h-auto w-full" draggable={false} />
            <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
              {WIRE.map(([a, b, dashed]) =>
                wire[a] && wire[b] ? (
                  <line
                    key={`${a}-${b}`}
                    x1={wire[a][0]}
                    y1={wire[a][1]}
                    x2={wire[b][0]}
                    y2={wire[b][1]}
                    stroke={cssVar.accent}
                    strokeWidth={stroke}
                    strokeDasharray={dashed ? `${stroke * 4} ${stroke * 4}` : undefined}
                    opacity={0.9}
                  />
                ) : null
              )}
              {Object.entries(points).map(([k, p]) => (
                <g key={k}>
                  <circle cx={p[0]} cy={p[1]} r={stroke * 5} fill="none" stroke={k === active ? cssVar.accent : cssVar.ink1} strokeWidth={stroke * 1.2} />
                  <circle cx={p[0]} cy={p[1]} r={stroke * 1.2} fill={k === active ? cssVar.accent : cssVar.ink1} />
                </g>
              ))}
            </svg>
            {loupe && imgBox ? (
              <div
                className="pointer-events-none absolute overflow-hidden rounded-full border-2 border-accent shadow-pop"
                style={{
                  width: LOUPE,
                  height: LOUPE,
                  left: Math.min(Math.max(loupe.x - LOUPE / 2, 4), imgBox.width - LOUPE - 4),
                  top: loupe.y - LOUPE - 28 < 4 ? loupe.y + 28 : loupe.y - LOUPE - 28,
                  backgroundImage: `url(${frameUrl})`,
                  backgroundRepeat: "no-repeat",
                  backgroundSize: `${imgBox.width * ZOOM}px ${imgBox.height * ZOOM}px`,
                  backgroundPosition: `${-(loupe.x * ZOOM - LOUPE / 2)}px ${-(loupe.y * ZOOM - LOUPE / 2)}px`,
                }}
              >
                <Crosshair size={22} strokeWidth={1.5} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-accent" />
              </div>
            ) : null}
          </div>
          <Slider
            label="Frame"
            value={frame}
            min={0}
            max={Math.max(0, nFrames - 1)}
            onChange={setFrame}
            formatValue={(v) => `${v + 1} of ${nFrames}`}
          />
          <p className="text-sm text-ink-3">Pick a frame where the creases and stump bases are not hidden by the bowler.</p>
        </div>

        <div className="space-y-4">
          <div>
            <p className="text-base text-ink-1">
              Tap <span className="font-semibold">{LABEL[active]}</span>
            </p>
            <p className="mt-0.5 text-sm text-ink-3">Hold and drag to aim with the magnifier, then let go. Left and right are as the bowler looks down the pitch.</p>
          </div>
          <ul className="max-h-[300px] space-y-1 overflow-auto pr-1" aria-label="Pitch points">
            {LANDMARKS.map((l) => {
              const set = !!points[l.key];
              return (
                <li key={l.key}>
                  <button
                    type="button"
                    onClick={() => setActive(l.key)}
                    aria-pressed={active === l.key}
                    className={cx(
                      "flex min-h-target w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-sm transition-colors duration-fast ease-std md:min-h-0",
                      active === l.key ? "bg-accent-soft text-ink-1" : "text-ink-2 hover:bg-surface-3"
                    )}
                  >
                    <span className={cx("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", set ? "border-positive bg-positive/20" : "border-line-3")} aria-hidden>
                      {set ? <Check size={10} strokeWidth={3} className="text-positive" /> : null}
                    </span>
                    <span className="min-w-0 flex-1">{l.label}</span>
                    <span className="sr-only">{set ? "placed" : "not placed"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="ghost"
              icon={<Undo2 size={14} strokeWidth={1.75} />}
              disabled={!points[active]}
              onClick={() => {
                const next = { ...points };
                delete next[active];
                setPoints(next);
              }}
            >
              Remove this point
            </Button>
            <Button size="sm" variant="ghost" icon={<RotateCcw size={14} strokeWidth={1.75} />} disabled={count === 0} onClick={() => setPoints({})}>
              Clear all
            </Button>
          </div>
          <div aria-live="polite" className="rounded-control border border-line-1 bg-surface-3 p-3 text-sm">
            {count < 4 ? (
              <p className="text-ink-2">
                <span className="tabular">{count}</span> of at least 4 points placed. The fitted pitch is drawn once you have 4.
              </p>
            ) : preview ? (
              <p className="text-ink-2">
                The lines show the pitch fitted to your taps. Average gap: <span className="tabular text-ink-1">{preview.reprojection_error_px?.toFixed(1) ?? "not reported"} px</span>. If a line misses its crease or stump, move that tap.
              </p>
            ) : previewErr ? (
              <p className="text-negative">{errorMessage(previewErr)}</p>
            ) : (
              <p className="text-ink-3">Fitting the pitch.</p>
            )}
          </div>
          {recompute.error ? <FailurePanel message={errorMessage(recompute.error)} /> : null}
        </div>
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      className="sm:max-w-5xl"
      title="Calibrate this camera"
      description="Calibration turns pixels into metres. It unlocks stride length, release point, run-up speed and the front-foot margin, and from behind the bowler, ball speed, line and length."
      footer={
        saved ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <LinkButton variant="primary" href={href.ball(deliveryId)}>
              Open ball
            </LinkButton>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={count < 4 || !!previewErr} loading={recompute.isPending} onClick={save}>
              Save and recompute
            </Button>
          </>
        )
      }
    >
      {body()}
    </Dialog>
  );
}
