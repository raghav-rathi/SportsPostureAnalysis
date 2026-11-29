/**
 * Transport (v7 spec 5.2): play, frame back and forward (Shift: 5), speed, then the four moment buttons
 * (Back foot, Front foot, Release, Finish) and the readout "+12 ms from release" (frame number in the research
 * view). Loop in and out stay on I and O; a set loop shows as one chip with its clear button.
 */
import type { MouseEvent, ReactElement } from "react";
import { ChevronDown, Pause, Play, Repeat, StepBack, StepForward, X } from "lucide-react";
import { PLAYBACK_RATES, usePlayback, type PlaybackRate } from "../../../lib/playback";
import { formatSignedMs } from "../../../lib/format";
import { EVENT_PLAIN, eventLabel } from "../../../lib/vocabulary";
import type { EventKey } from "../../../lib/types";
import { Button, IconButton, Kbd, Menu, Tooltip, cx } from "../../../ui";

const RATE_LABEL: Record<PlaybackRate, string> = { 0.1: "0.1×", 0.25: "¼×", 0.5: "½×", 1: "1×" };

const MOMENTS: Array<{ key: EventKey; label: string }> = [
  { key: "bfc", label: "Back foot" },
  { key: "ffc", label: "Front foot" },
  { key: "br", label: "Release" },
  { key: "ft", label: "Finish" },
];

function TipButton({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip
      content={
        <span className="flex items-center gap-2">
          {label}
          {keys ? <Kbd keys={keys} /> : null}
        </span>
      }
    >
      {children}
    </Tooltip>
  );
}

export function Readout({ research, className }: { research: boolean; className?: string }) {
  const { msFromOrigin, origin, frame, numFrames } = usePlayback();
  const from = origin.event ? EVENT_PLAIN[origin.event] : origin.frame === 0 ? "the start" : "your mark";
  return (
    <div className={cx("flex min-w-0 flex-col items-end leading-tight", className)} aria-live="off">
      <span className="tabular whitespace-nowrap font-mono text-label text-ink-1">
        {formatSignedMs(msFromOrigin)} <span className="text-ink-3">from {from}</span>
      </span>
      {research ? (
        <span className="tabular whitespace-nowrap font-mono text-caption text-ink-3">
          frame {frame} of {numFrames - 1}
        </span>
      ) : null}
    </div>
  );
}

/** The four moment buttons. The one at the playhead is marked current. */
export function MomentButtons({ research, compact }: { research: boolean; compact?: boolean }) {
  const { frame, events, seekToEvent } = usePlayback();
  return (
    <div role="group" aria-label="Jump to a moment" className="flex min-w-0 items-center gap-0.5">
      {MOMENTS.map((m) => {
        const f = events[m.key];
        const has = typeof f === "number";
        const current = has && f === frame;
        return (
          <button
            key={m.key}
            type="button"
            disabled={!has}
            aria-current={current ? "true" : undefined}
            title={has ? `Jump to ${eventLabel(m.key, research)}` : `${eventLabel(m.key, research, true)} was not found in this clip`}
            onClick={() => seekToEvent(m.key)}
            className={cx(
              "inline-flex h-8 min-h-target shrink-0 items-center whitespace-nowrap rounded-control text-sm transition-colors duration-fast ease-std disabled:cursor-not-allowed disabled:opacity-40",
              compact ? "px-2" : "px-2.5",
              current ? "bg-surface-4 text-ink-1" : "text-ink-2 hover:bg-surface-4 hover:text-ink-1"
            )}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

export interface TransportBarProps {
  research: boolean;
  variant: "desktop" | "phone";
}

export function TransportBar({ research, variant }: TransportBarProps) {
  const pb = usePlayback();
  const phone = variant === "phone";
  const stepBy = (dir: 1 | -1) => (e: MouseEvent) => pb.step(dir * (e.shiftKey ? 5 : 1));
  const loopLabel = pb.loopRange
    ? research
      ? `Loop ${pb.loopRange[0]} to ${pb.loopRange[1]}`
      : `Loop ${Math.round(pb.frameTimeMs(pb.loopRange[1]) - pb.frameTimeMs(pb.loopRange[0]))} ms`
    : null;

  const core = (
    <div className="flex shrink-0 items-center gap-0.5">
      <TipButton label={pb.playing ? "Pause" : "Play"} keys="space">
        <IconButton
          aria-label={pb.playing ? "Pause" : "Play"}
          variant="secondary"
          size="sm"
          icon={pb.playing ? <Pause size={16} strokeWidth={1.5} /> : <Play size={16} strokeWidth={1.5} />}
          onClick={pb.togglePlay}
        />
      </TipButton>
      <TipButton label="Back 1 frame (Shift: 5)" keys="arrowleft">
        <IconButton aria-label="Back 1 frame" size="sm" icon={<StepBack size={16} strokeWidth={1.5} />} onClick={stepBy(-1)} />
      </TipButton>
      <TipButton label="Forward 1 frame (Shift: 5)" keys="arrowright">
        <IconButton aria-label="Forward 1 frame" size="sm" icon={<StepForward size={16} strokeWidth={1.5} />} onClick={stepBy(1)} />
      </TipButton>
    </div>
  );

  const speed = (
    <Menu
      label="Playback speed"
      placement="top-start"
      trigger={(p) => (
        <Button {...p} size="sm" variant="ghost" aria-label={`Playback speed, ${pb.rate} times`} iconAfter={<ChevronDown size={14} strokeWidth={1.5} />}>
          <span className="tabular">{RATE_LABEL[pb.rate]}</span>
        </Button>
      )}
      items={PLAYBACK_RATES.map((r) => ({ id: String(r), label: `${RATE_LABEL[r]} speed`, checked: r === pb.rate, onSelect: () => pb.setRate(r) }))}
    />
  );

  const loop = loopLabel ? (
    <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full pl-2.5 pr-0.5 text-sm text-ink-1 shadow-ghost">
      <Repeat size={14} strokeWidth={1.5} aria-hidden />
      <span className="tabular whitespace-nowrap">{loopLabel}</span>
      <IconButton aria-label="Clear loop" size="sm" className="!h-6 !min-h-0 !w-6 !min-w-0" icon={<X size={14} strokeWidth={1.5} />} onClick={pb.clearLoop} />
    </span>
  ) : null;

  // Phones: one slim row stays sticky under the video; the moment buttons scroll with the page (MomentButtons).
  if (phone) {
    return (
      <div className="flex h-11 items-center gap-2 px-3">
        {core}
        {speed}
        {loop}
        <Readout research={research} className="ml-auto" />
      </div>
    );
  }

  return (
    <div className="flex h-11 shrink-0 items-center gap-3">
      {core}
      {speed}
      <span className="h-5 w-px shrink-0 bg-line-1" aria-hidden />
      <MomentButtons research={research} />
      {loop}
      <Readout research={research} className="ml-auto" />
    </div>
  );
}
