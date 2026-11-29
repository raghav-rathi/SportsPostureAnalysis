/**
 * Transport (spec 8.5): play, step (Shift: 5), speed detents, loop in and out, event chips, previous and
 * next event, and the readout "+12 ms from release" (frame number in research view).
 */
import type { MouseEvent, ReactElement } from "react";
import {
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ListChecks,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  X,
} from "lucide-react";
import { PLAYBACK_RATES, usePlayback, type PlaybackRate } from "../../../lib/playback";
import { formatSignedMs } from "../../../lib/format";
import { EVENT_PLAIN } from "../../../lib/vocabulary";
import { Button, IconButton, Kbd, Menu, Segmented, Tooltip, cx, useMeasure } from "../../../ui";
import { EventChips, EventMenu } from "./EventChips";

const RATE_LABEL: Record<PlaybackRate, string> = { 0.1: "0.1×", 0.25: "¼×", 0.5: "½×", 1: "1×" };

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
      <span className="tabular whitespace-nowrap font-mono text-base text-ink-1">
        {formatSignedMs(msFromOrigin)} <span className="font-sans text-sm text-ink-3">from {from}</span>
      </span>
      {research ? (
        <span className="tabular whitespace-nowrap font-mono text-caption text-ink-3">
          frame {frame} of {numFrames - 1}
        </span>
      ) : null}
    </div>
  );
}

export interface TransportBarProps {
  research: boolean;
  variant: "desktop" | "phone";
  onCheckEvents?: () => void;
  checkEventsDisabled?: boolean;
}

export function TransportBar({ research, variant, onCheckEvents, checkEventsDisabled }: TransportBarProps) {
  const pb = usePlayback();
  const [measureRef, width] = useMeasure<HTMLDivElement>();
  const roomy = width >= 1120;
  const stepBy = (dir: 1 | -1) => (e: MouseEvent) => pb.step(dir * (e.shiftKey ? 5 : 1));
  const loopLabel = pb.loopRange
    ? research
      ? `Loop ${pb.loopRange[0]} to ${pb.loopRange[1]}`
      : `Loop ${Math.round(pb.frameTimeMs(pb.loopRange[1]) - pb.frameTimeMs(pb.loopRange[0]))} ms`
    : null;

  const core = (
    <div className="flex shrink-0 items-center gap-0.5">
      <TipButton label="Back 1 frame (Shift: 5)" keys="arrowleft">
        <IconButton aria-label="Back 1 frame" icon={<StepBack size={18} strokeWidth={1.75} />} onClick={stepBy(-1)} />
      </TipButton>
      <TipButton label={pb.playing ? "Pause" : "Play"} keys="space">
        <IconButton
          aria-label={pb.playing ? "Pause" : "Play"}
          variant="primary"
          icon={pb.playing ? <Pause size={18} strokeWidth={2} /> : <Play size={18} strokeWidth={2} />}
          onClick={pb.togglePlay}
        />
      </TipButton>
      <TipButton label="Forward 1 frame (Shift: 5)" keys="arrowright">
        <IconButton aria-label="Forward 1 frame" icon={<StepForward size={18} strokeWidth={1.75} />} onClick={stepBy(1)} />
      </TipButton>
    </div>
  );

  const speed =
    variant === "phone" || roomy ? (
      <Segmented<string>
        label="Playback speed"
        size="sm"
        value={String(pb.rate)}
        onChange={(v) => pb.setRate(Number(v) as PlaybackRate)}
        options={PLAYBACK_RATES.map((r) => ({ value: String(r), label: RATE_LABEL[r], ariaLabel: `${r} times speed` }))}
      />
    ) : (
      <Menu
        label="Playback speed"
        placement="top-start"
        trigger={(p) => (
          <Button {...p} size="sm" variant="secondary" aria-label={`Playback speed, ${pb.rate} times`} iconAfter={<ChevronDown size={14} strokeWidth={1.75} />}>
            <span className="tabular">{RATE_LABEL[pb.rate]}</span>
          </Button>
        )}
        items={PLAYBACK_RATES.map((r) => ({ id: String(r), label: `${RATE_LABEL[r]} speed`, checked: r === pb.rate, onSelect: () => pb.setRate(r) }))}
      />
    );

  if (variant === "phone") {
    return (
      <div className="flex flex-col gap-1.5 border-b border-line-1 bg-surface-1 px-2 py-1.5">
        <div className="flex items-center gap-2">
          {core}
          <div className="ml-auto flex items-center gap-2">
            <Readout research={research} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {speed}
          <div className="-mr-2 flex min-w-0 flex-1 overflow-x-auto pr-2 [scrollbar-width:none]">
            <EventChips research={research} size="sm" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div ref={measureRef} className="flex h-12 shrink-0 items-center gap-3 border-t border-line-1 bg-surface-1 px-3">
      {core}
      {speed}
      <div className="flex shrink-0 items-center gap-0.5">
        <TipButton label="Loop in" keys="i">
          <IconButton aria-label="Set loop in" size="sm" icon={<ChevronFirst size={16} strokeWidth={1.75} />} onClick={pb.loopIn} />
        </TipButton>
        <TipButton label="Loop out" keys="o">
          <IconButton aria-label="Set loop out" size="sm" icon={<ChevronLast size={16} strokeWidth={1.75} />} onClick={pb.loopOut} />
        </TipButton>
        {loopLabel ? (
          <span className="ml-1 inline-flex h-8 items-center gap-1 rounded-full border border-accent-line/40 bg-accent-soft pl-2.5 pr-1 text-sm text-accent-line">
            <Repeat size={14} strokeWidth={1.75} aria-hidden />
            <span className="tabular whitespace-nowrap">{loopLabel}</span>
            <IconButton aria-label="Clear loop" size="sm" className="!h-6 !min-h-0 !w-6 !min-w-0" icon={<X size={14} strokeWidth={1.75} />} onClick={pb.clearLoop} />
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <TipButton label="Previous event" keys="[">
          <IconButton aria-label="Previous event" size="sm" icon={<SkipBack size={16} strokeWidth={1.75} />} onClick={pb.prevEvent} />
        </TipButton>
        {roomy ? (
          <div className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
            <EventChips research={research} />
          </div>
        ) : (
          <EventMenu research={research} />
        )}
        <TipButton label="Next event" keys="]">
          <IconButton aria-label="Next event" size="sm" icon={<SkipForward size={16} strokeWidth={1.75} />} onClick={pb.nextEvent} />
        </TipButton>
      </div>
      <Readout research={research} />
      {onCheckEvents ? (
        roomy ? (
          <Button size="sm" variant="ghost" icon={<ListChecks size={16} strokeWidth={1.75} />} onClick={onCheckEvents} disabled={checkEventsDisabled}>
            Check events
          </Button>
        ) : (
          <TipButton label="Check events">
            <IconButton aria-label="Check events" size="sm" icon={<ListChecks size={16} strokeWidth={1.75} />} onClick={onCheckEvents} disabled={checkEventsDisabled} />
          </TipButton>
        )
      ) : null}
    </div>
  );
}
