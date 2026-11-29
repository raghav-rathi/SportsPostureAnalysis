import { useMemo, useState } from "react";
import { ChartFrame, ChartTooltip } from "./ChartFrame";
import { extent } from "./series";

export interface IntervalDot {
  id: string;
  /** Ball order or a time value (ms since epoch). */
  x: number;
  value: number;
  ci_low: number;
  ci_high: number;
  label?: string;
  /** Link for the dot (opens that ball). */
  href?: string;
}

export interface IntervalDotsProps {
  ariaLabel: string;
  points: IntervalDot[];
  height?: number;
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  /** Sourced reference band, labelled. */
  reference?: { lo: number; hi: number; label: string } | null;
  /** The bowler's own baseline band (mean plus or minus 1.96 SE). */
  baseline?: { lo: number; hi: number; label: string } | null;
  /** Session means drawn as short horizontal bars. */
  means?: Array<{ x0: number; x1: number; value: number }>;
  yDomain?: [number, number];
}

/** Per-ball dots with 95% whiskers, optional reference and baseline bands, and session means. */
export function IntervalDots({
  ariaLabel,
  points,
  height = 180,
  unit = "",
  xLabel,
  yLabel,
  xFormat,
  yFormat,
  reference,
  baseline,
  means = [],
  yDomain,
}: IntervalDotsProps) {
  const [hover, setHover] = useState<IntervalDot | null>(null);
  const xd = useMemo<[number, number]>(() => {
    const [a, b] = extent(points.map((p) => p.x), 0);
    const pad = points.length > 1 ? (b - a) * 0.04 : 1;
    return [a - pad, b + pad];
  }, [points]);
  const yd = useMemo(
    () =>
      yDomain ??
      extent([
        ...points.flatMap((p) => [p.ci_low, p.ci_high]),
        reference?.lo,
        reference?.hi,
        baseline?.lo,
        baseline?.hi,
      ]),
    [points, reference, baseline, yDomain]
  );
  const fmt = yFormat ?? ((v: number) => v.toFixed(Math.abs(v) < 10 ? 1 : 0));
  /** The latest ball is drawn in green (spec 3.5). */
  const latestId = points.length > 1 ? points.reduce((a, b) => (b.x > a.x ? b : a)).id : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-ink-1" />
          Each ball, with its likely range
        </span>
        {latestId ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-positive" />
            Latest ball
          </span>
        ) : null}
        {baseline ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-[2px] bg-ink-1/10" />
            {baseline.label}
          </span>
        ) : null}
        {reference ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-[2px] border border-dashed border-line-2 bg-surface-4" />
            {reference.label}
          </span>
        ) : null}
      </div>
      <ChartFrame
        ariaLabel={ariaLabel}
        height={height}
        xDomain={xd}
        yDomain={yd}
        xLabel={xLabel}
        yLabel={yLabel}
        xFormat={xFormat}
        yFormat={yFormat}
        overlay={({ x, y, width }) =>
          hover ? (
            <ChartTooltip x={x(hover.x)} y={y(hover.ci_high) - 44} width={width}>
              {hover.label ? <div className="text-ink-3">{hover.label}</div> : null}
              <div>
                {fmt(hover.value)}
                {unit}, likely {fmt(hover.ci_low)} to {fmt(hover.ci_high)}
                {unit}
              </div>
            </ChartTooltip>
          ) : null
        }
      >
        {({ x, y, width }) => (
          <g>
            {reference ? (
              <rect
                x={0}
                width={width}
                y={y(reference.hi)}
                height={Math.max(1, y(reference.lo) - y(reference.hi))}
                fill="var(--bg-4)"
                stroke="var(--line-2)"
                strokeDasharray="4 3"
              />
            ) : null}
            {baseline ? (
              <rect x={0} width={width} y={y(baseline.hi)} height={Math.max(1, y(baseline.lo) - y(baseline.hi))} fill="var(--ink-1)" fillOpacity={0.1} />
            ) : null}
            {means.map((m, i) => (
              <line key={i} x1={x(m.x0)} x2={x(m.x1)} y1={y(m.value)} y2={y(m.value)} stroke="var(--ink-2)" strokeWidth={2} strokeDasharray="6 3" />
            ))}
            {points.map((p) => {
              const cx = x(p.x);
              const dot = (
                <g
                  key={p.id}
                  onPointerEnter={() => setHover(p)}
                  onPointerLeave={() => setHover((h) => (h?.id === p.id ? null : h))}
                  onFocus={() => setHover(p)}
                  onBlur={() => setHover(null)}
                  style={{ cursor: p.href ? "pointer" : "default" }}
                >
                  <line x1={cx} x2={cx} y1={y(p.ci_low)} y2={y(p.ci_high)} stroke="var(--ink-2)" strokeWidth={1.5} />
                  <line x1={cx - 3} x2={cx + 3} y1={y(p.ci_low)} y2={y(p.ci_low)} stroke="var(--ink-2)" strokeWidth={1.5} />
                  <line x1={cx - 3} x2={cx + 3} y1={y(p.ci_high)} y2={y(p.ci_high)} stroke="var(--ink-2)" strokeWidth={1.5} />
                  <circle cx={cx} cy={y(p.value)} r={hover?.id === p.id ? 5.5 : 4} fill={p.id === latestId ? "var(--positive)" : "var(--ink-1)"} stroke="var(--bg-2)" strokeWidth={1.5} />
                  <circle cx={cx} cy={y(p.value)} r={12} fill="transparent" />
                </g>
              );
              return p.href ? (
                <a key={p.id} href={p.href} aria-label={`${p.label ?? "Ball"}: ${fmt(p.value)}${unit}, likely ${fmt(p.ci_low)} to ${fmt(p.ci_high)}${unit}`}>
                  {dot}
                </a>
              ) : (
                dot
              );
            })}
          </g>
        )}
      </ChartFrame>
    </div>
  );
}
