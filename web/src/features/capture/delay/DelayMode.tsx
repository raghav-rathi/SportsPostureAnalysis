import { useEffect, useRef, useState } from "react";
import { Grid2x2, Pause, Play, Square } from "lucide-react";
import { Button, Card, Segmented, Slider, Switch, THEME_TOKENS, cx } from "../../../ui";
import { CameraPicker, CameraStart } from "../shared/CameraControls";
import { formatClock } from "../shared/constants";
import { useCamera } from "../shared/useCamera";

/**
 * Delay mode: the camera feed shown N seconds late, from a ring buffer of 640x360 JPEG frames.
 * The buffer is capped by memory and by age; pausing freezes capture so the buffer can be scrubbed.
 */

const DELAYS = [5, 10, 15, 30] as const;
type Delay = (typeof DELAYS)[number];
const FRAME_W = 640;
const FRAME_H = 360;
const CAPTURE_FPS = 30;
const JPEG_QUALITY = 0.72;
const MEMORY_CAP_BYTES = 160 * 1024 * 1024;
/** Extra seconds kept beyond the longest delay on screen, so a pause has something to scrub. */
const SCRUB_MARGIN_S = 15;

interface Frame {
  t: number;
  blob: Blob;
}

const quadDelays = (d: Delay): number[] => (d === 30 ? [0, 10, 20, 30] : [0, 5, 10, 15]);

class RingBuffer {
  frames: Frame[] = [];
  bytes = 0;

  push(f: Frame, keepS: number): void {
    this.frames.push(f);
    this.bytes += f.blob.size;
    while (this.frames.length > 1 && (this.bytes > MEMORY_CAP_BYTES || f.t - this.frames[0].t > keepS)) {
      this.bytes -= this.frames.shift()!.blob.size;
    }
  }

  /** The newest frame at or before time t (binary search). */
  at(t: number): Frame | null {
    const fs = this.frames;
    if (!fs.length || fs[0].t > t) return null;
    let lo = 0;
    let hi = fs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fs[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return fs[lo];
  }

  clear(): void {
    this.frames = [];
    this.bytes = 0;
  }

  get spanS(): number {
    return this.frames.length > 1 ? this.frames[this.frames.length - 1].t - this.frames[0].t : 0;
  }
}

/** Draws whichever buffered frame `pick` returns, decoding only when the frame changes. */
function useFramePainter(canvas: HTMLCanvasElement | null, pick: () => Frame | null, active: boolean) {
  useEffect(() => {
    if (!canvas || !active) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let shown: Frame | null = null;
    let busy = false;
    let raf = 0;
    const draw = () => {
      const f = pick();
      if (f && f !== shown && !busy) {
        busy = true;
        createImageBitmap(f.blob)
          .then((bmp) => {
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
            bmp.close();
            shown = f;
          })
          .catch(() => undefined)
          .finally(() => {
            busy = false;
          });
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [canvas, pick, active]);
}

function DelayTile({ buffer, delay, now, label, big }: { buffer: RingBuffer; delay: number; now: () => number; label: string; big?: boolean }) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const pickRef = useRef(() => buffer.at(now() - delay));
  pickRef.current = () => buffer.at(now() - delay);
  const [pick] = useState(() => () => pickRef.current());
  useFramePainter(canvas, pick, true);
  return (
    <div className="relative overflow-hidden rounded-card bg-video" style={{ aspectRatio: `${FRAME_W} / ${FRAME_H}` }}>
      <canvas ref={setCanvas} width={FRAME_W} height={FRAME_H} className="absolute inset-0 h-full w-full" aria-label={label} role="img" />
      <span data-theme="stage" className="absolute left-2 top-2">
        <span className={cx("tabular block rounded-full bg-surface-1 px-2.5 py-1 font-mono text-ink-1", big ? "text-[13px]" : "text-[12px]")}>{label}</span>
      </span>
    </div>
  );
}

export default function DelayMode() {
  const cam = useCamera();
  const live = cam.status === "live";
  const [delay, setDelay] = useState<Delay>(10);
  const [quad, setQuad] = useState(false);
  const [paused, setPaused] = useState(false);
  const [scrub, setScrub] = useState(0);
  const [stats, setStats] = useState({ spanS: 0, bytes: 0, frames: 0 });
  const buffer = useRef(new RingBuffer());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pausedAt = useRef(0);
  const [scrubCanvas, setScrubCanvas] = useState<HTMLCanvasElement | null>(null);

  const keepS = Math.max(delay, ...(quad ? quadDelays(delay) : [0])) + SCRUB_MARGIN_S;

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = cam.stream;
  }, [cam.stream]);

  // Capture into the ring buffer at up to 30 fps while live and not paused.
  useEffect(() => {
    const video = videoRef.current;
    if (!live || paused || !video) return;
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_W;
    canvas.height = FRAME_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let pending = false;
    const id = window.setInterval(() => {
      if (pending || video.readyState < 2) return;
      // Letterbox into 16:9 so portrait or 4:3 cameras keep their shape.
      const vw = video.videoWidth || FRAME_W;
      const vh = video.videoHeight || FRAME_H;
      const s = Math.min(FRAME_W / vw, FRAME_H / vh);
      const dw = vw * s;
      const dh = vh * s;
      ctx.fillStyle = THEME_TOKENS.stage.videoBg;
      ctx.fillRect(0, 0, FRAME_W, FRAME_H);
      ctx.drawImage(video, (FRAME_W - dw) / 2, (FRAME_H - dh) / 2, dw, dh);
      const t = performance.now() / 1000;
      pending = true;
      canvas.toBlob(
        (blob) => {
          pending = false;
          if (blob) buffer.current.push({ t, blob }, keepS);
        },
        "image/jpeg",
        JPEG_QUALITY
      );
    }, 1000 / CAPTURE_FPS);
    const statsId = window.setInterval(() => {
      const b = buffer.current;
      setStats({ spanS: b.spanS, bytes: b.bytes, frames: b.frames.length });
    }, 500);
    return () => {
      window.clearInterval(id);
      window.clearInterval(statsId);
    };
  }, [live, paused, keepS]);

  useEffect(() => {
    if (live) return;
    buffer.current.clear();
    setStats({ spanS: 0, bytes: 0, frames: 0 });
  }, [live]);

  const nowFn = useRef(() => (paused ? pausedAt.current : performance.now() / 1000));
  nowFn.current = () => (paused ? pausedAt.current : performance.now() / 1000);
  const [now] = useState(() => () => nowFn.current());

  const scrubPick = useRef(() => buffer.current.at(scrub));
  scrubPick.current = () => buffer.current.at(scrub);
  const [pickScrub] = useState(() => () => scrubPick.current());
  useFramePainter(scrubCanvas, pickScrub, paused);

  const togglePause = () => {
    if (!paused) {
      pausedAt.current = performance.now() / 1000;
      setScrub(Math.max(buffer.current.frames[0]?.t ?? 0, pausedAt.current - delay));
    }
    setPaused((p) => !p);
  };

  const first = buffer.current.frames[0]?.t ?? 0;
  const last = buffer.current.frames[buffer.current.frames.length - 1]?.t ?? 0;
  const warming = live && !paused && stats.spanS < delay;
  const mb = (stats.bytes / 1024 / 1024).toFixed(0);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4">
        {!live ? (
          <CameraStart
            status={cam.status}
            failure={cam.failure}
            onStart={cam.start}
            title={`Watch yourself ${delay} seconds later`}
            body="Point the camera at the crease, bowl, then turn and watch your last ball here. Nothing is recorded or uploaded; frames stay in memory and are dropped as they age."
          />
        ) : paused ? (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-sheet bg-video" style={{ aspectRatio: `${FRAME_W} / ${FRAME_H}` }}>
              <canvas ref={setScrubCanvas} width={FRAME_W} height={FRAME_H} className="absolute inset-0 h-full w-full" role="img" aria-label="Paused frame" />
              <span data-theme="stage" className="absolute left-3 top-3">
                <span className="tabular block rounded-full bg-surface-1 px-3 py-1 text-sm text-ink-1">Paused, {formatClock(Math.max(0, pausedAt.current - scrub))} before the pause</span>
              </span>
            </div>
            <Slider
              label="Scrub the buffer"
              value={scrub}
              min={first}
              max={Math.max(first, last)}
              step={1 / CAPTURE_FPS}
              onChange={setScrub}
              formatValue={(v) => `${formatClock(Math.max(0, pausedAt.current - v))} ago`}
            />
          </div>
        ) : quad ? (
          <div className="grid grid-cols-2 gap-2">
            {quadDelays(delay).map((d) => (
              <DelayTile key={d} buffer={buffer.current} delay={d} now={now} label={d === 0 ? "Now" : `${d} s ago`} />
            ))}
          </div>
        ) : (
          <div className="relative">
            <DelayTile buffer={buffer.current} delay={delay} now={now} label={`${delay} s ago`} big />
            {warming ? (
              <div data-theme="stage" className="absolute inset-0 flex items-center justify-center rounded-card bg-surface-1">
                <p className="tabular text-title text-ink-1">Delayed view in {Math.max(1, Math.ceil(delay - stats.spanS))} s</p>
              </div>
            ) : null}
          </div>
        )}
        {live ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button variant={paused ? "primary" : "secondary"} size="lg" icon={paused ? <Play size={16} strokeWidth={1.5} /> : <Pause size={16} strokeWidth={1.5} />} onClick={togglePause} disabled={stats.frames < 2}>
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button variant="ghost" size="lg" icon={<Square size={16} strokeWidth={1.5} />} onClick={() => { setPaused(false); cam.stop(); }}>
              Stop camera
            </Button>
          </div>
        ) : null}
        {/* Kept in layout but invisible: some browsers stop decoding a display:none camera video. */}
        <video ref={videoRef} autoPlay muted playsInline className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0" aria-hidden />
      </div>

      <aside aria-label="Delay settings">
        <Card className="space-y-5">
          <Segmented<`${Delay}`>
            label="Delay"
            block
            value={`${delay}`}
            onChange={(v) => setDelay(Number(v) as Delay)}
            options={DELAYS.map((d) => ({ value: `${d}` as `${Delay}`, label: `${d} s` }))}
          />
          <Switch
            checked={quad}
            onChange={setQuad}
            label={
              <span className="inline-flex items-center gap-1.5">
                <Grid2x2 size={14} strokeWidth={1.5} aria-hidden /> Four views
              </span>
            }
            description={`Now plus ${quadDelays(delay).slice(1).join(", ")} seconds ago, side by side.`}
          />
          <CameraPicker devices={cam.devices} deviceId={cam.deviceId} onChange={cam.switchTo} />
          {live ? (
            <div className="space-y-1.5 border-t border-line-1 pt-4">
              <p className="text-label text-ink-3">Memory</p>
              <p className="tabular text-base text-ink-1">
                {formatClock(stats.spanS)} kept, {mb} MB of {MEMORY_CAP_BYTES / 1024 / 1024} MB
              </p>
              <p className="text-sm text-ink-3">The oldest frames go first when it is full. {paused ? "Capture is paused so you can scrub back." : ""}</p>
            </div>
          ) : null}
        </Card>
      </aside>
    </div>
  );
}
