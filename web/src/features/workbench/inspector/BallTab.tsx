/**
 * Ball tab (spec 8.4.4, 11.3): requirements up front, mark the bounce (stage tap plus an optional suggestion),
 * the ball analysis with ranges or refusals, the release profile, an optional radar reading, and clearing.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleCheck, CircleX, Crosshair, MousePointerClick, Radar, Sparkles, Trash2, X } from "lucide-react";
import { href } from "../../../app/router";
import { errorMessage } from "../../../lib/api";
import { usePlayback } from "../../../lib/playback";
import { useUnits } from "../../../lib/prefs";
import { useBallSuggest, useClearBall, useMarkBall, useSetRadar } from "../../../lib/queries";
import type { BallAnalysis, BallCandidate } from "../../../lib/types";
import { LENGTH_ZONES, LENGTH_ZONE_NOTE } from "../../../lib/vocabulary";
import { Button, Dialog, Input, MetricValue, NumberStepper, PitchMap, Refusal, Spinner, cx, toast } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { isMeasured, relLabel } from "./model";
import { Block, Note } from "./parts";

const KMH_PER_MPH = 1.609344;
const BALL_VIEWS = new Set(["rear_on", "front_on", "dual_fused"]);
const MIN_BALL_FPS = 60;

export function BallTab() {
  const { detail, usable } = useWorkbench();
  const ball = detail.fact_sheet?.ball ?? null;
  return (
    <div className="flex flex-col gap-8">
      <Requirements />
      {usable ? <MarkBounce hasBall={!!ball} /> : <Note>This clip could not be analysed, so the ball cannot be marked.</Note>}
      {ball ? <BallResult ball={ball} /> : null}
      <ReleaseProfile />
      <RadarEntry />
      {ball ? <ClearBall /> : null}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function Requirements() {
  const { detail } = useWorkbench();
  const cap = detail.story?.capture;
  const fps = detail.fact_sheet?.audit?.fps ?? cap?.fps ?? 0;
  const calibrated = !!detail.fact_sheet?.calibration?.is_metric_calibrated;
  const viewOk = cap ? BALL_VIEWS.has(cap.view) : false;
  const items = [
    { ok: viewOk, label: "Filmed from behind the bowler or front-on", now: cap?.view_label ? `This clip: ${cap.view_label.toLowerCase()}` : "View unknown", section: "behind" as const },
    { ok: fps >= MIN_BALL_FPS, label: `${MIN_BALL_FPS} fps or more`, now: `This clip: ${Math.round(fps)} fps`, section: "fps" as const },
    { ok: calibrated, label: "Pitch calibrated (stumps and creases fitted)", now: calibrated ? "This clip: calibrated" : "This clip: not calibrated", section: "calibration" as const },
  ];
  return (
    <Block title="What ball speed needs">
      <ul className="flex flex-col gap-2">
        {items.map((it) => (
          <li key={it.label} className="flex items-start gap-2.5">
            {it.ok ? (
              <CircleCheck size={16} strokeWidth={1.75} aria-label="Met" className="mt-0.5 shrink-0 text-positive" />
            ) : (
              <CircleX size={16} strokeWidth={1.75} aria-label="Not met" className="mt-0.5 shrink-0 text-ink-3" />
            )}
            <div className="min-w-0 text-sm">
              <p className="text-ink-1">{it.label}</p>
              <p className="text-ink-3">
                {it.now}
                {!it.ok ? (
                  <>
                    {" · "}
                    <a href={href.filmGuide(it.section)} className="font-medium text-accent-line underline-offset-4 hover:underline">
                      How to film it
                    </a>
                  </>
                ) : null}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <Note>You can still mark the bounce on any clip. When a requirement is missing, the studio says why it cannot give a speed.</Note>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

interface Pick {
  frame: number;
  x: number;
  y: number;
  source: "tap" | "suggestion";
}

function MarkBounce({ hasBall }: { hasBall: boolean }) {
  const wb = useWorkbench();
  const { id, setStageTapHandler, setBallOverlay, refresh, events, detail, mode, setMode } = wb;
  const pb = usePlayback();
  const [marking, setMarking] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const suggest = useBallSuggest(id, marking);
  const mark = useMarkBall(id);

  const candidates: BallCandidate[] = useMemo(() => suggest.data?.candidates ?? [], [suggest.data]);
  const suggested = suggest.data?.suggested_bounce ?? null;

  const stop = useCallback(() => {
    setMarking(false);
    setPick(null);
    setStageTapHandler(null);
    setBallOverlay(null);
  }, [setStageTapHandler, setBallOverlay]);

  // Stage taps set the bounce while marking.
  useEffect(() => {
    if (!marking) return;
    setStageTapHandler((px, frame) => setPick({ frame, x: px[0], y: px[1], source: "tap" }));
    return () => setStageTapHandler(null);
  }, [marking, setStageTapHandler]);

  // The overlay shows the candidates and the chosen bounce.
  useEffect(() => {
    if (!marking) return;
    setBallOverlay({
      candidates: candidates.map((c) => ({ frame: c.frame, x: c.x, y: c.y })),
      bounce: pick ? { frame: pick.frame, x: pick.x, y: pick.y } : null,
    });
  }, [marking, candidates, pick, setBallOverlay]);

  // Leaving the tab ends marking.
  useEffect(() => () => {
    setStageTapHandler(null);
    setBallOverlay(null);
  }, [setStageTapHandler, setBallOverlay]);

  const start = () => {
    // The bounce is tapped on the video stage.
    if (mode !== "video" && mode !== "split") setMode("video");
    setMarking(true);
    setPick(null);
    if (events.br !== null && pb.frame <= events.br) pb.seek(Math.min(events.br + 1, pb.numFrames - 1));
  };

  const acceptSuggestion = () => {
    if (!suggested) return;
    pb.seek(suggested.frame);
    setPick({ frame: suggested.frame, x: suggested.x, y: suggested.y, source: "suggestion" });
  };

  const confirm = () => {
    if (!pick) return;
    mark.mutate(
      {
        bounce_frame: pick.frame,
        bounce_px: [pick.x, pick.y],
        bounce_source: pick.source === "suggestion" ? "suggested_confirmed" : "user",
        ...(events.br !== null ? { release_frame: events.br } : {}),
      },
      {
        onSuccess: async (res) => {
          stop();
          await refresh();
          toast({
            title: res.status === "measured" ? "Bounce saved" : "Bounce saved, no speed",
            description: res.status === "measured" ? "Speed, length and line are worked out below." : res.refusal_reason ?? undefined,
            tone: res.status === "measured" ? "success" : "info",
          });
        },
        onError: (err) => toast({ title: "Could not save the bounce", description: errorMessage(err), tone: "error" }),
      }
    );
  };

  if (!marking) {
    return (
      <Block title="Mark the bounce">
        <p className="text-base text-ink-2">Step to the frame where the ball lands, then tap the ball on the video. A suggested landing spot is shown to check against.</p>
        <div>
          <Button variant={hasBall ? "secondary" : "primary"} onClick={start} icon={<Crosshair size={16} strokeWidth={1.75} />}>
            {hasBall ? "Mark the bounce again" : "Mark the bounce"}
          </Button>
        </div>
      </Block>
    );
  }

  const nearby = candidates.filter((c) => c.frame === pb.frame).length;
  return (
    <Block
      title="Mark the bounce"
      aside={
        <Button size="sm" variant="ghost" onClick={stop} icon={<X size={16} strokeWidth={1.75} />}>
          Cancel
        </Button>
      }
    >
      <ol className="flex flex-col gap-2 text-sm text-ink-2">
        <li className="flex gap-2">
          <span className="tabular font-semibold text-ink-1">1</span>Step to the landing frame with the arrow keys or the timeline.
        </li>
        <li className="flex gap-2">
          <span className="tabular font-semibold text-ink-1">2</span>Tap the ball where it touches the pitch, or use the suggestion.
        </li>
        <li className="flex gap-2">
          <span className="tabular font-semibold text-ink-1">3</span>Confirm.
        </li>
      </ol>
      <div className="flex flex-col gap-2 rounded-card border border-accent-line/40 bg-accent-soft p-3" aria-live="polite">
        <p className="flex items-center gap-2 text-sm text-ink-1">
          <MousePointerClick size={16} strokeWidth={1.75} aria-hidden />
          Tapping the video marks the bounce. Now on {relLabel(detail.telemetry, events, pb.frame)}
          {nearby ? `, ${nearby} ball ${nearby === 1 ? "candidate" : "candidates"} here` : ""}.
        </p>
        {pick ? (
          <p className="tabular text-sm text-ink-2">
            Bounce at frame {pick.frame} ({Math.round(pick.x)}, {Math.round(pick.y)} px), from {pick.source === "tap" ? "your tap" : "the suggestion"}.
          </p>
        ) : null}
      </div>
      {suggest.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-ink-3">
          <Spinner size={14} /> Looking for the ball after release
        </p>
      ) : suggest.isError ? (
        <p className="text-sm text-ink-3">No suggestion: {errorMessage(suggest.error)} You can still tap the ball.</p>
      ) : suggested ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line-1 bg-surface-2 p-3">
          <p className="text-sm text-ink-2">
            Suggested landing at frame <span className="tabular text-ink-1">{suggested.frame}</span>
          </p>
          <Button size="sm" variant="secondary" onClick={acceptSuggestion} icon={<Sparkles size={16} strokeWidth={1.75} />}>
            Use suggestion
          </Button>
        </div>
      ) : (
        <p className="text-sm text-ink-3">{suggest.data?.note || "No landing spot was found automatically. Tap the ball yourself."}</p>
      )}
      {suggest.data?.note && suggested ? <Note>{suggest.data.note}</Note> : null}
      <div>
        <Button variant="primary" onClick={confirm} disabled={!pick} loading={mark.isPending} icon={<CircleCheck size={16} strokeWidth={1.75} />}>
          Confirm bounce
        </Button>
      </div>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function BallResult({ ball }: { ball: BallAnalysis }) {
  const zone = ball.length_zone ? LENGTH_ZONES.find((z) => z.id === ball.length_zone) : null;
  const len = ball.length_from_stumps_m;
  const line = ball.line_from_middle_m;
  const point =
    isMeasured(len) && isMeasured(line)
      ? [{ id: "bounce", length_m: len.value, line_m: line.value, length_ci: [len.ci_low, len.ci_high] as [number, number], line_ci: [line.ci_low, line.ci_high] as [number, number], label: "This ball" }]
      : [];
  const refused = ball.status === "refused";
  return (
    <Block title="Speed, length and line">
      {refused ? (
        <Refusal reason={ball.refusal_reason || "The speed could not be worked out from this clip."} unlockHint={ball.unlock_hint} unlockSection="behind" />
      ) : (
        <div className="flex flex-col gap-4">
          <MetricValue metric={{ ...ball.speed_kmh, plain_label: "Release speed" }} variant="hero" unlockSection="behind" unlockHint={ball.unlock_hint} />
          <MetricValue metric={{ ...ball.avg_speed_kmh, plain_label: "Average speed, release to bounce" }} variant="row" unlockSection="behind" />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <MetricValue metric={{ ...len, plain_label: "Length from the batter's stumps" }} variant="row" unlockSection="calibration" />
        <MetricValue metric={{ ...line, plain_label: "Line from middle stump (+ is the bowler's right)" }} variant="row" unlockSection="calibration" />
      </div>
      {point.length ? (
        <div className="rounded-card border border-line-1 bg-surface-2 p-3">
          <PitchMap ariaLabel="Where this ball bounced" points={point} pitchLength={ball.pitch_length_m} height={280} />
        </div>
      ) : null}
      {zone ? (
        <p className="text-base text-ink-1">
          Length: <span className="font-semibold">{zone.label}</span>
          <span className="block text-sm text-ink-3">{LENGTH_ZONE_NOTE} Named only because the whole range sits in this zone.</span>
        </p>
      ) : null}
      <Note>{ball.method_note}</Note>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

const RELEASE_KEYS: Array<[string, string]> = [
  ["arm_angle_release_deg", "Arm angle at release (0° flat, 90° straight over the top)"],
  ["release_hand_height_m", "Bowling-hand height at release (wrist)"],
  ["release_hand_height_pct_height", "Hand height as a share of height"],
  ["release_side_m", "Release side, from the middle-stump line"],
  ["release_extension_m", "Release extension past the front heel"],
];

function ReleaseProfile() {
  const { detail } = useWorkbench();
  const v6 = detail.fact_sheet?.v6_metrics ?? {};
  const rows = RELEASE_KEYS.filter(([k]) => v6[k]);
  if (rows.length === 0) {
    return (
      <Block title="Release profile">
        <Note>This analysis has no release profile. It is added when the ball is analysed again with the current studio.</Note>
      </Block>
    );
  }
  return (
    <Block title="Release profile">
      <div className="flex flex-col divide-y divide-line-1">
        {rows.map(([k, label]) => (
          <MetricValue key={k} metric={{ ...v6[k], plain_label: v6[k].plain_label || label }} variant="row" className="py-1" unlockSection={k === "arm_angle_release_deg" ? "behind" : "calibration"} />
        ))}
      </div>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function RadarEntry() {
  const { id, detail, refresh } = useWorkbench();
  const units = useUnits();
  const mph = units.speed === "mph";
  const saved = detail.radar?.radar_kmh ?? null;
  const toDisplay = (kmh: number | null) => (kmh === null ? null : Math.round((mph ? kmh / KMH_PER_MPH : kmh) * 10) / 10);
  const [value, setValue] = useState<number | null>(toDisplay(saved));
  const [device, setDevice] = useState(detail.radar?.device ?? "");
  const setRadar = useSetRadar(id);
  useEffect(() => {
    setValue(toDisplay(saved));
    setDevice(detail.radar?.device ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, mph]);

  const save = (kmh: number | null) =>
    setRadar.mutate(
      { radar_kmh: kmh, ...(device.trim() && kmh !== null ? { device: device.trim() } : {}) },
      {
        onSuccess: async () => {
          await refresh();
          toast({ title: kmh === null ? "Radar reading removed" : "Radar reading saved", tone: "success" });
        },
        onError: (err) => toast({ title: "Could not save the radar reading", description: errorMessage(err), tone: "error" }),
      }
    );

  const min = mph ? 13 : 20;
  const max = mph ? 124 : 200;
  return (
    <Block title="Radar speed (optional)">
      <p className="text-sm text-ink-3">
        Typed in from your own speed gun. It is kept next to our estimate for your field log on the honesty page, and never used to change our number.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <NumberStepper label="Radar speed" value={value} onChange={setValue} min={min} max={max} step={1} unit={mph ? "mph" : "km/h"} allowEmpty className="w-44" />
        <Input label="Device (optional)" value={device} onChange={(e) => setDevice(e.target.value)} maxLength={60} containerClassName="min-w-[140px] flex-1" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={<Radar size={16} strokeWidth={1.75} />}
          disabled={value === null || value < min || value > max}
          loading={setRadar.isPending}
          onClick={() => value !== null && save(Math.round((mph ? value * KMH_PER_MPH : value) * 10) / 10)}
        >
          Save reading
        </Button>
        {saved !== null ? (
          <Button size="sm" variant="ghost" onClick={() => save(null)} disabled={setRadar.isPending}>
            Remove reading
          </Button>
        ) : null}
      </div>
      <a href={href.help("honesty")} className={cx("text-sm font-medium text-accent-line underline-offset-4 hover:underline")}>
        See your field log
      </a>
    </Block>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function ClearBall() {
  const { id, refresh } = useWorkbench();
  const clear = useClearBall(id);
  const [open, setOpen] = useState(false);
  return (
    <Block title="Ball data">
      <div>
        <Button size="sm" variant="danger" onClick={() => setOpen(true)} icon={<Trash2 size={16} strokeWidth={1.75} />}>
          Clear the bounce and ball numbers
        </Button>
      </div>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Clear the ball data?"
        description="This removes the bounce mark, speed, length and line for this ball. The body measurements stay. You can mark the bounce again any time."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={clear.isPending}
              onClick={() =>
                clear.mutate(undefined, {
                  onSuccess: async () => {
                    setOpen(false);
                    await refresh();
                    toast({ title: "Ball data cleared", tone: "success" });
                  },
                  onError: (err) => toast({ title: "Could not clear the ball data", description: errorMessage(err), tone: "error" }),
                })
              }
            >
              Clear
            </Button>
          </>
        }
      />
    </Block>
  );
}
