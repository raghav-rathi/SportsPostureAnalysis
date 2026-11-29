import { useMemo, useState, type PointerEvent, type ReactNode } from "react";
import { scaleLinear, type ScaleLinear } from "d3-scale";
import { cx } from "../cx";
import { useMeasure } from "./useMeasure";

export interface Margin {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ChartEvent {
  x: number;
  label: string;
}

export interface ChartContext {
  x: ScaleLinear<number, number>;
  y: ScaleLinear<number, number>;
  /** Inner plot width and height in px. */
  width: number;
  height: number;
  /** Data x under the pointer, or null. */
  hoverX: number | null;
}

export interface ChartFrameProps {
  /** Accessible summary of what the chart shows. */
  ariaLabel: string;
  height?: number;
  xDomain: [number, number];
  yDomain: [number, number];
  xLabel?: string;
  yLabel?: string;
  xTicks?: number;
  yTicks?: number;
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  /** Dashed vertical event lines with labels (back-foot landing, release...). */
  events?: ChartEvent[];
  /** Accent playhead line at this x. */
  playhead?: number | null;
  /** Press or drag on the plot to seek; receives the data x. */
  onSeek?: (x: number) => void;
  /** Report the hovered data x (for tooltips). */
  onHover?: (x: number | null) => void;
  margin?: Partial<Margin>;
  /** Hide axes and gridlines (Sparkline). */
  bare?: boolean;
  /** SVG content drawn in plot coordinates. */
  children: (ctx: ChartContext) => ReactNode;
  /** HTML drawn over the plot (tooltips), positioned in plot coordinates. */
  overlay?: (ctx: ChartContext) => ReactNode;
  className?: string;
}

const DEFAULT_MARGIN: Margin = { top: 20, right: 12, bottom: 28, left: 44 };

/**
 * Shared chart scaffold: responsive width, d3 linear scales, axes with 12 px labels, gridlines, an event
 * line layer and a playhead layer (spec 6.4). Colours come from CSS variables, so themes just work.
 */
export function ChartFrame({
  ariaLabel,
  height = 200,
  xDomain,
  yDomain,
  xLabel,
  yLabel,
  xTicks = 6,
  yTicks = 4,
  xFormat = String,
  yFormat = String,
  events = [],
  playhead = null,
  onSeek,
  onHover,
  margin: marginProp,
  bare = false,
  children,
  overlay,
  className,
}: ChartFrameProps) {
  const [ref, outerWidth] = useMeasure();
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const margin: Margin = bare ? { top: 2, right: 2, bottom: 2, left: 2 } : { ...DEFAULT_MARGIN, ...marginProp };
  const width = Math.max(0, outerWidth - margin.left - margin.right);
  const innerHeight = Math.max(0, height - margin.top - margin.bottom);

  const x = useMemo(() => scaleLinear().domain(xDomain).range([0, width]), [xDomain, width]);
  const y = useMemo(() => scaleLinear().domain(yDomain).range([innerHeight, 0]).nice(yTicks), [yDomain, innerHeight, yTicks]);
  const ctx: ChartContext = { x, y, width, height: innerHeight, hoverX };

  const dataX = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return x.invert(Math.min(Math.max(0, e.clientX - box.left), width));
  };

  return (
    <div ref={ref} className={cx("relative w-full select-none", className)}>
      {outerWidth > 0 ? (
        <svg width={outerWidth} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          <g transform={`translate(${margin.left},${margin.top})`}>
            {!bare ? (
              <g aria-hidden="true">
                {y.ticks(yTicks).map((t) => (
                  <g key={`y${t}`} transform={`translate(0,${y(t)})`}>
                    <line x1={0} x2={width} stroke="var(--line-1)" />
                    <text x={-8} dy="0.32em" textAnchor="end" fontSize={12} fill="var(--ink-3)" className="tabular">
                      {yFormat(t)}
                    </text>
                  </g>
                ))}
                <line x1={0} x2={width} y1={innerHeight} y2={innerHeight} stroke="var(--line-2)" />
                {x.ticks(xTicks).map((t) => (
                  <text key={`x${t}`} x={x(t)} y={innerHeight + 18} textAnchor="middle" fontSize={12} fill="var(--ink-3)" className="tabular">
                    {xFormat(t)}
                  </text>
                ))}
                {yLabel ? (
                  <text x={-margin.left + 2} y={-8} fontSize={12} fill="var(--ink-3)">
                    {yLabel}
                  </text>
                ) : null}
              </g>
            ) : null}
            <g aria-hidden="true">
              {events.map((ev, i) => {
                const px = x(ev.x);
                if (!Number.isFinite(px) || px < 0 || px > width) return null;
                return (
                  <g key={`${ev.label}${i}`}>
                    <line x1={px} x2={px} y1={0} y2={innerHeight} stroke="var(--line-3)" strokeDasharray="3 3" />
                    {!bare ? (
                      <text x={px + 3} y={-6} fontSize={12} fill="var(--ink-3)">
                        {ev.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </g>
            {children(ctx)}
            {playhead !== null && Number.isFinite(x(playhead)) ? (
              <line
                aria-hidden="true"
                x1={x(playhead)}
                x2={x(playhead)}
                y1={-4}
                y2={innerHeight}
                stroke="var(--accent-line)"
                strokeWidth={2}
              />
            ) : null}
            <rect
              width={width}
              height={innerHeight}
              fill="transparent"
              style={{ cursor: onSeek ? "ew-resize" : "default", touchAction: onSeek ? "none" : "auto" }}
              onPointerDown={(e) => {
                if (!onSeek) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging(true);
                onSeek(dataX(e));
              }}
              onPointerMove={(e) => {
                const dx = dataX(e);
                setHoverX(dx);
                onHover?.(dx);
                if (dragging && onSeek) onSeek(dx);
              }}
              onPointerUp={() => setDragging(false)}
              onPointerLeave={() => {
                setHoverX(null);
                onHover?.(null);
                setDragging(false);
              }}
            />
          </g>
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {xLabel && !bare ? <div className="mt-0.5 text-right text-caption text-ink-3">{xLabel}</div> : null}
      {overlay && outerWidth > 0 ? (
        <div className="pointer-events-none absolute" style={{ left: margin.left, top: margin.top, width, height: innerHeight }}>
          {overlay(ctx)}
        </div>
      ) : null}
    </div>
  );
}

/** A small tooltip box for chart overlays, kept inside the plot. */
export function ChartTooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(0, x + 10), Math.max(0, width - 180));
  return (
    <div
      className="absolute z-10 w-max max-w-[220px] rounded-chip border border-line-2 bg-surface-4 px-2.5 py-1.5 text-caption text-ink-1 shadow-pop"
      style={{ left, top: Math.max(0, y - 8) }}
    >
      {children}
    </div>
  );
}
