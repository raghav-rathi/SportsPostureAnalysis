/**
 * Timeline (spec 8.5): filmstrip from the server frame JPEGs, phase bands, event diamonds, loop range and
 * the playhead. It auto-zooms to the delivery stride; the lens button shows the whole clip.
 * Press and drag to scrub; it is a slider for keyboard and screen readers.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ScanSearch, Maximize2 } from "lucide-react";
import { api } from "../../../lib/api";
import { usePlayback } from "../../../lib/playback";
import { EVENT_ORDER, EVENT_RESEARCH, eventLabel } from "../../../lib/vocabulary";
import { IconButton, cx, useMeasure } from "../../../ui";

export interface TimelineProps {
  id: string;
  /** Source video aspect (width / height) for the filmstrip tiles. */
  aspect: number;
  research: boolean;
  /** Filmstrip on (phones show a slimmer scrubber). */
  filmstrip?: boolean;
  className?: string;
}

interface Band {
  key: string;
  label: string;
  from: number;
  to: number;
  className: string;
}

export function Timeline({ id, aspect, research, filmstrip = true, className }: TimelineProps) {
  const pb = usePlayback();
  const { numFrames: n, frame, events, loopRange } = pb;
  const [measureRef, width] = useMeasure<HTMLDivElement>();
  const trackRef = useRef<HTMLDivElement>(null);
  const [whole, setWhole] = useState(false);
  const scrubbing = useRef(false);

  // Auto-zoom window around the delivery stride.
  const strideWindow = useMemo<[number, number] | null>(() => {
    const start = events.bfc ?? events.ffc;
    const end = events.ft ?? events.br;
    if (typeof start !== "number" || typeof end !== "number" || end <= start) return null;
    const pad = Math.max(4, Math.round((end - start) * 0.35));
    const lo = Math.max(0, start - pad);
    const hi = Math.min(n - 1, end + pad);
    return hi - lo >= Math.min(12, n - 1) && hi - lo < (n - 1) * 0.9 ? [lo, hi] : null;
  }, [events, n]);
  const [lo, hi] = !whole && strideWindow ? strideWindow : [0, Math.max(1, n - 1)];
  const span = Math.max(1, hi - lo);
  const pct = (f: number) => ((f - lo) / span) * 100;
  const inWindow = (f: number) => f >= lo && f <= hi;

  const bands = useMemo<Band[]>(() => {
    const e = events;
    const list: Band[] = [];
    const push = (key: string, label: string, a: number | null | undefined, b: number | null | undefined, cls: string) => {
      if (typeof a === "number" && typeof b === "number" && b > a) list.push({ key, label, from: a, to: b, className: cls });
    };
    push("runup", "Run-up", 0, e.bfc, "bg-ink-4/20");
    push("stride", "Delivery stride", e.bfc, e.ffc, "bg-data-legs/25");
    push("brace", "Front-foot landing to release", e.ffc, e.br, "bg-data-arm/25");
    push("follow", "Follow-through", e.br, e.ft ?? n - 1, "bg-data-trunk/20");
    return list;
  }, [events, n]);

  const thumbH = filmstrip ? 40 : 0;
  const thumbW = Math.max(36, Math.round(thumbH * (aspect || 16 / 9)));
  const tiles = filmstrip && width > 0 ? Math.max(1, Math.ceil(width / thumbW)) : 0;
  const tileFrames = useMemo(
    () => Array.from({ length: tiles }, (_, i) => Math.round(lo + ((i + 0.5) / tiles) * span)),
    [tiles, lo, span]
  );

  const frameAt = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return frame;
    return Math.round(lo + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * span);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbing.current = true;
    pb.seek(frameAt(e.clientX));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (scrubbing.current) pb.seek(frameAt(e.clientX));
  };
  const onPointerUp = () => {
    scrubbing.current = false;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 5 : 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") pb.step(-step);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") pb.step(step);
    else if (e.key === "Home") pb.seek(lo);
    else if (e.key === "End") pb.seek(hi);
    else if (e.key === "PageDown") pb.step(-10);
    else if (e.key === "PageUp") pb.step(10);
    // The keymap skips focused sliders, so the transport keys the slider doesn't use are handled here.
    else if (e.altKey || e.ctrlKey || e.metaKey) return;
    else if (e.key === " ") pb.togglePlay();
    else if (e.key === "j" || e.key === "J") pb.shuttle(-1);
    else if (e.key === "k" || e.key === "K") pb.shuttle(0);
    else if (e.key === "l" || e.key === "L") pb.shuttle(1);
    else if (e.key === "[") pb.prevEvent();
    else if (e.key === "]") pb.nextEvent();
    else if (e.key === "i" || e.key === "I") pb.loopIn();
    else if (e.key === "o" || e.key === "O") pb.loopOut();
    else return;
    e.preventDefault();
  };

  const playheadLeft = Math.min(100, Math.max(0, pct(frame)));
  const offLeft = frame < lo;
  const offRight = frame > hi;

  return (
    <div className={cx("flex shrink-0 items-stretch gap-2 bg-surface-1 px-3", filmstrip ? "h-16 py-1.5" : "h-11 py-1", className)}>
      <div ref={measureRef} className="relative min-w-0 flex-1">
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Timeline"
          aria-valuemin={0}
          aria-valuemax={n - 1}
          aria-valuenow={frame}
          aria-valuetext={`Frame ${frame} of ${n - 1}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          className="absolute inset-0 cursor-pointer touch-none overflow-hidden rounded-control bg-surface-2 outline-none ring-offset-2 ring-offset-surface-1 focus-visible:ring-2 focus-visible:ring-focus"
        >
          {filmstrip ? (
            <div className="absolute inset-x-0 bottom-0 top-3 flex overflow-hidden" aria-hidden>
              {tileFrames.map((f, i) => (
                <img
                  key={`${i}-${f}`}
                  src={api.deliveries.frameUrl(id, f, 160)}
                  alt=""
                  draggable={false}
                  loading="lazy"
                  decoding="async"
                  className="h-full shrink-0 object-cover opacity-70"
                  style={{ width: `${100 / tiles}%` }}
                />
              ))}
            </div>
          ) : null}
          {/* Phase bands */}
          <div className="absolute inset-x-0 top-0 h-3" aria-hidden>
            {bands.map((b) => {
              const a = Math.max(lo, b.from);
              const z = Math.min(hi, b.to);
              if (z <= a) return null;
              return (
                <div
                  key={b.key}
                  title={b.label}
                  className={cx("absolute inset-y-0 border-r border-surface-1", b.className)}
                  style={{ left: `${pct(a)}%`, width: `${pct(z) - pct(a)}%` }}
                />
              );
            })}
          </div>
          {!filmstrip ? (
            <div className="absolute inset-x-0 bottom-0 top-3" aria-hidden>
              {bands.map((b) => {
                const a = Math.max(lo, b.from);
                const z = Math.min(hi, b.to);
                if (z <= a) return null;
                return <div key={b.key} className={cx("absolute inset-y-0 opacity-60", b.className)} style={{ left: `${pct(a)}%`, width: `${pct(z) - pct(a)}%` }} />;
              })}
            </div>
          ) : null}
          {/* Loop range */}
          {loopRange ? (
            <div
              aria-hidden
              className="absolute inset-y-0 border-x-2 border-accent bg-accent-soft"
              style={{ left: `${Math.max(0, pct(loopRange[0]))}%`, width: `${Math.max(0, Math.min(100, pct(loopRange[1])) - Math.max(0, pct(loopRange[0])))}%` }}
            />
          ) : null}
          {/* Event diamonds */}
          {EVENT_ORDER.map((k) => {
            const f = events[k];
            if (typeof f !== "number" || !inWindow(f)) return null;
            return (
              <div key={k} className="pointer-events-none absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left: `${pct(f)}%` }} title={eventLabel(k, research, true)}>
                <span className="mt-0.5 h-2.5 w-2.5 rotate-45 rounded-[2px] border border-surface-0 bg-ink-1" />
                {research ? <span className="mt-0.5 rounded-chip bg-surface-0/80 px-1 font-mono text-[12px] leading-4 text-ink-1">{EVENT_RESEARCH[k]}</span> : null}
              </div>
            );
          })}
          {/* Playhead */}
          {!offLeft && !offRight ? (
            <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent shadow-[0_0_0_1px_rgba(0,0,0,0.5)]" style={{ left: `${playheadLeft}%` }}>
              <span className="absolute -top-0.5 left-1/2 h-2 w-2.5 -translate-x-1/2 rounded-b-sm bg-accent" />
            </div>
          ) : (
            <div aria-hidden className={cx("pointer-events-none absolute inset-y-0 flex w-3 items-center justify-center bg-accent/80 text-[12px] font-bold text-accent-ink", offLeft ? "left-0" : "right-0")}>
              {offLeft ? "‹" : "›"}
            </div>
          )}
        </div>
      </div>
      {strideWindow ? (
        <IconButton
          aria-label={whole ? "Zoom to the delivery stride" : "Show the whole clip"}
          aria-pressed={whole}
          size="sm"
          className="self-center"
          icon={whole ? <ScanSearch size={16} strokeWidth={1.75} /> : <Maximize2 size={16} strokeWidth={1.75} />}
          onClick={() => setWhole((w) => !w)}
        />
      ) : null}
    </div>
  );
}
