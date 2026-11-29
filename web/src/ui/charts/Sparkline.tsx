import { useMemo, useState } from "react";
import { area, line } from "d3-shape";
import { scaleLinear } from "d3-scale";
import { useMeasure } from "./useMeasure";
import { extent, seriesColour, type SeriesColour } from "./series";

export interface SparklineProps {
  ariaLabel: string;
  values: Array<number | null>;
  /** Optional per-point interval band. */
  lows?: Array<number | null>;
  highs?: Array<number | null>;
  height?: number;
  colour?: SeriesColour;
  /** Tooltip text for a point. */
  format?: (value: number, index: number) => string;
}

/** A small line without axes; hover shows a tooltip only. */
export function Sparkline({ ariaLabel, values, lows, highs, height = 36, colour = "ink", format }: SparklineProps) {
  const [ref, width] = useMeasure();
  const [hover, setHover] = useState<number | null>(null);
  const yd = useMemo(() => extent([...values, ...(lows ?? []), ...(highs ?? [])], 0.1), [values, lows, highs]);
  const x = scaleLinear().domain([0, Math.max(1, values.length - 1)]).range([3, Math.max(4, width - 3)]);
  const y = scaleLinear().domain(yd).range([height - 3, 3]);
  const defined = (i: number) => values[i] !== null && Number.isFinite(values[i]);
  const idx = values.map((_, i) => i);
  const path = line<number>().defined(defined).x((i) => x(i)).y((i) => y(values[i] ?? 0))(idx) ?? "";
  const band =
    lows && highs
      ? area<number>()
          .defined((i) => lows[i] !== null && highs[i] !== null)
          .x((i) => x(i))
          .y0((i) => y(lows[i] ?? 0))
          .y1((i) => y(highs[i] ?? 0))(idx) ?? ""
      : "";
  const stroke = seriesColour(colour);
  const last = [...idx].reverse().find(defined);

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          className="block overflow-visible"
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.round(x.invert(e.clientX - box.left));
            setHover(Math.min(values.length - 1, Math.max(0, i)));
          }}
          onPointerLeave={() => setHover(null)}
        >
          {band ? <path d={band} fill={stroke} fillOpacity={0.14} /> : null}
          <path d={path} fill="none" stroke={stroke} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
          {last !== undefined ? <circle cx={x(last)} cy={y(values[last] ?? 0)} r={2.5} fill={stroke} /> : null}
          {hover !== null && defined(hover) ? <circle cx={x(hover)} cy={y(values[hover] ?? 0)} r={3.5} fill={stroke} stroke="var(--bg-2)" strokeWidth={1.5} /> : null}
        </svg>
      ) : null}
      {hover !== null && defined(hover) && format ? (
        <div
          className="pointer-events-none absolute z-10 w-max max-w-[200px] -translate-x-1/2 -translate-y-full rounded-chip border border-line-2 bg-surface-4 px-2 py-1 text-caption text-ink-1 shadow-pop"
          style={{ left: x(hover), top: y(values[hover] ?? 0) - 6 }}
        >
          {format(values[hover] ?? 0, hover)}
        </div>
      ) : null}
    </div>
  );
}
