import { useEffect, useRef } from "react";
import { Slider } from "../../../ui";
import { formatClock } from "../shared/constants";

export interface Trim {
  start: number;
  end: number;
}

/** Preview plus start and end sliders. The video seeks to whichever handle moved last. */
export function TrimControl({
  url,
  duration,
  fps,
  value,
  onChange,
  disabled,
}: {
  url: string;
  duration: number;
  fps: number | null;
  value: Trim;
  onChange: (t: Trim) => void;
  disabled?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef<"start" | "end">("start");

  useEffect(() => {
    const v = video.current;
    if (!v || !Number.isFinite(duration)) return;
    const t = last.current === "start" ? value.start : value.end;
    if (Math.abs(v.currentTime - t) > 0.02) v.currentTime = Math.min(Math.max(0, t), Math.max(0, duration - 0.01));
  }, [value.start, value.end, duration]);

  const step = fps ? Math.max(0.01, Math.round((1 / fps) * 1000) / 1000) : 0.05;
  const minLen = Math.min(0.5, duration);
  const frames = fps ? `frames ${Math.round(value.start * fps)} to ${Math.round(value.end * fps)}` : null;

  return (
    <div className="space-y-3">
      <video ref={video} src={url} muted playsInline preload="metadata" className="aspect-video w-full rounded-control bg-video object-contain" aria-label="Trim preview" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Slider
          label="Start"
          value={value.start}
          min={0}
          max={Math.max(0, duration - minLen)}
          step={step}
          disabled={disabled}
          formatValue={formatClock}
          onChange={(v) => {
            last.current = "start";
            onChange({ start: v, end: Math.max(value.end, v + minLen) });
          }}
        />
        <Slider
          label="End"
          value={value.end}
          min={minLen}
          max={duration}
          step={step}
          disabled={disabled}
          formatValue={formatClock}
          onChange={(v) => {
            last.current = "end";
            onChange({ start: Math.min(value.start, v - minLen), end: v });
          }}
        />
      </div>
      <p className="tabular text-sm text-ink-3">
        Keeps {formatClock(value.end - value.start)} of {formatClock(duration)}
        {frames ? `, ${frames}` : ""}. Keep the last two strides through the follow-through.
      </p>
    </div>
  );
}
