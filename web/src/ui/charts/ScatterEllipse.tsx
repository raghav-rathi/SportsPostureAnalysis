import { useMemo, useState, type ReactNode } from "react";
import { scaleLinear } from "d3-scale";
import { useMeasure } from "./useMeasure";

export interface Ellipse {
  /** Semi-axes in data units and rotation in degrees (counter-clockwise from +x). */
  semi_major: number;
  semi_minor: number;
  angle_deg: number;
}

export interface ScatterPoint {
  id: string;
  x: number;
  y: number;
  ellipse?: Ellipse | null;
  label?: string;
  href?: string;
}

export interface ScatterEllipseProps {
  ariaLabel: string;
  points: ScatterPoint[];
  /** Group (session) 95% ellipse centred on the mean. */
  group?: { cx: number; cy: number; ellipse: Ellipse; label: string } | null;
  height?: number;
  xLabel?: string;
  yLabel?: string;
  /** Format for axis ticks and tooltips. */
  format?: (v: number) => string;
  /** Optional fixed domains (e.g. stumps in view). */
  xDomain?: [number, number];
  yDomain?: [number, number];
  /** Extra SVG behind the points, in data coordinates (e.g. stumps). Receives the scale functions. */
  backdrop?: (sx: (v: number) => number, sy: (v: number) => number) => ReactNode;
}

function ellipseExtent(cx: number, cy: number, e: Ellipse) {
  const t = (e.angle_deg * Math.PI) / 180;
  const hx = Math.sqrt((e.semi_major * Math.cos(t)) ** 2 + (e.semi_minor * Math.sin(t)) ** 2);
  const hy = Math.sqrt((e.semi_major * Math.sin(t)) ** 2 + (e.semi_minor * Math.cos(t)) ** 2);
  return [cx - hx, cx + hx, cy - hy, cy + hy];
}

/**
 * Points with per-point and group 95% ellipses, drawn with equal scale on both axes so the ellipse shapes
 * are true (release-point cloud).
 */
export function ScatterEllipse({ ariaLabel, points, group, height = 280, xLabel, yLabel, format = (v) => v.toFixed(2), xDomain, yDomain, backdrop }: ScatterEllipseProps) {
  const [ref, width] = useMeasure();
  const [hover, setHover] = useState<ScatterPoint | null>(null);
  const m = { top: 12, right: 12, bottom: 30, left: 48 };
  const iw = Math.max(0, width - m.left - m.right);
  const ih = Math.max(0, height - m.top - m.bottom);

  const { sx, sy } = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const grow = (a: number, b: number, c: number, d: number) => {
      x0 = Math.min(x0, a); x1 = Math.max(x1, b); y0 = Math.min(y0, c); y1 = Math.max(y1, d);
    };
    for (const p of points) {
      if (p.ellipse) {
        const [a, b, c, d] = ellipseExtent(p.x, p.y, p.ellipse);
        grow(a, b, c, d);
      } else grow(p.x, p.x, p.y, p.y);
    }
    if (group) {
      const [a, b, c, d] = ellipseExtent(group.cx, group.cy, group.ellipse);
      grow(a, b, c, d);
    }
    if (xDomain) [x0, x1] = xDomain;
    if (yDomain) [y0, y1] = yDomain;
    if (!Number.isFinite(x0)) [x0, x1, y0, y1] = [-1, 1, 0, 2];
    const padX = (x1 - x0 || 0.2) * 0.1;
    const padY = (y1 - y0 || 0.2) * 0.1;
    x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
    // Equal aspect: px per unit is the same on both axes.
    const k = Math.min(iw / (x1 - x0 || 1), ih / (y1 - y0 || 1));
    const cxm = (x0 + x1) / 2;
    const cym = (y0 + y1) / 2;
    const halfW = iw / k / 2;
    const halfH = ih / k / 2;
    return {
      sx: scaleLinear().domain([cxm - halfW, cxm + halfW]).range([0, iw]),
      sy: scaleLinear().domain([cym - halfH, cym + halfH]).range([ih, 0]),
    };
  }, [points, group, iw, ih, xDomain, yDomain]);

  const k = iw > 0 ? Math.abs(sx(1) - sx(0)) : 1;
  const ell = (cx: number, cy: number, e: Ellipse) => (
    <ellipse cx={sx(cx)} cy={sy(cy)} rx={Math.max(0.5, e.semi_major * k)} ry={Math.max(0.5, e.semi_minor * k)} transform={`rotate(${-e.angle_deg} ${sx(cx)} ${sy(cy)})`} />
  );

  return (
    <div ref={ref} className="relative w-full">
      {width > 0 ? (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block">
          <g transform={`translate(${m.left},${m.top})`}>
            <g aria-hidden="true">
              {sy.ticks(4).map((t) => (
                <g key={`y${t}`} transform={`translate(0,${sy(t)})`}>
                  <line x1={0} x2={iw} stroke="var(--line-1)" />
                  <text x={-8} dy="0.32em" textAnchor="end" fontSize={12} fill="var(--ink-3)">
                    {format(t)}
                  </text>
                </g>
              ))}
              {sx.ticks(5).map((t) => (
                <g key={`x${t}`} transform={`translate(${sx(t)},0)`}>
                  <line y1={0} y2={ih} stroke="var(--line-1)" />
                  <text y={ih + 18} textAnchor="middle" fontSize={12} fill="var(--ink-3)">
                    {format(t)}
                  </text>
                </g>
              ))}
              {yLabel ? <text x={-m.left + 2} y={-2} fontSize={12} fill="var(--ink-3)">{yLabel}</text> : null}
            </g>
            {backdrop ? <g aria-hidden="true">{backdrop(sx, sy)}</g> : null}
            {group ? (
              <g fill="var(--accent-soft)" stroke="var(--accent-line)" strokeWidth={1.5} strokeDasharray="5 4" aria-hidden="true">
                {ell(group.cx, group.cy, group.ellipse)}
              </g>
            ) : null}
            {points.map((p) =>
              p.ellipse ? (
                <g key={`e${p.id}`} fill="var(--ink-3)" fillOpacity={0.08} stroke="var(--ink-3)" strokeOpacity={0.5} aria-hidden="true">
                  {ell(p.x, p.y, p.ellipse)}
                </g>
              ) : null
            )}
            {points.map((p) => {
              const dot = (
                <g key={p.id} onPointerEnter={() => setHover(p)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(p)} onBlur={() => setHover(null)}>
                  <circle cx={sx(p.x)} cy={sy(p.y)} r={hover?.id === p.id ? 6 : 4.5} fill="var(--ink-1)" stroke="var(--bg-2)" strokeWidth={1.5} />
                  <circle cx={sx(p.x)} cy={sy(p.y)} r={12} fill="transparent" />
                </g>
              );
              return p.href ? (
                <a key={p.id} href={p.href} aria-label={`${p.label ?? "Ball"}: ${format(p.x)}, ${format(p.y)}`}>
                  {dot}
                </a>
              ) : (
                dot
              );
            })}
          </g>
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {xLabel ? <div className="text-right text-caption text-ink-3">{xLabel}</div> : null}
      {hover ? (
        <div
          className="pointer-events-none absolute z-10 w-max rounded-chip border border-line-2 bg-surface-4 px-2.5 py-1.5 text-caption text-ink-1 shadow-pop"
          style={{ left: Math.min(width - 160, m.left + sx(hover.x) + 10), top: m.top + sy(hover.y) - 34 }}
        >
          {hover.label ? <div className="text-ink-3">{hover.label}</div> : null}
          {format(hover.x)}, {format(hover.y)}
        </div>
      ) : null}
    </div>
  );
}
