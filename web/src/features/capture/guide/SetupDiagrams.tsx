import type { ReactNode } from "react";
import { cssVar, useMeasure } from "../../../ui";

/**
 * Schematic setup diagrams for the film guide (not to scale). Every label is drawn at 12 px or more on
 * screen: the SVG font size is set from the measured width, so phones and desktops both read cleanly.
 * Longer explanations live in the numbered legend next to each diagram.
 */

const VB_W = 600;
const VB_H = 300;
const LABEL_PX = 13;

interface Ctx {
  fs: number;
}

function Panel({ title, ariaLabel, children }: { title: string; ariaLabel: string; children: (c: Ctx) => ReactNode }) {
  const [ref, width] = useMeasure<HTMLDivElement>();
  const scale = width > 0 ? width / VB_W : 1;
  const fs = LABEL_PX / scale;
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-label uppercase text-ink-3">{title}</figcaption>
      <div ref={ref} className="overflow-hidden rounded-card border border-line-1 bg-surface-1">
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} role="img" aria-label={ariaLabel} className="block h-auto w-full" style={{ fontFamily: "var(--font-sans)" }}>
          {width > 0 ? children({ fs }) : null}
        </svg>
      </div>
    </figure>
  );
}

const text = (fs: number, extra: Record<string, string | number> = {}) => ({
  fontSize: fs,
  fill: cssVar.ink2,
  fontWeight: 500,
  ...extra,
});

function Marker({ x, y, n, fs }: { x: number; y: number; n: number; fs: number }) {
  const r = fs * 0.95;
  return (
    <g aria-hidden>
      <circle cx={x} cy={y} r={r} fill={cssVar.accent} />
      <text x={x} y={y} textAnchor="middle" dominantBaseline="central" style={{ fontSize: fs * 0.95, fill: cssVar.accentInk, fontWeight: 700 }}>
        {n}
      </text>
    </g>
  );
}

/** A dimension line with end ticks and a centred label. */
function Dim({ x1, y1, x2, y2, label, fs, side = 1 }: { x1: number; y1: number; x2: number; y2: number; label: string; fs: number; side?: 1 | -1 }) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 6;
  const ny = (dx / len) * 6;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const vertical = Math.abs(dx) < Math.abs(dy);
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={cssVar.ink3} strokeWidth={1.5} />
      <line x1={x1 - nx} y1={y1 - ny} x2={x1 + nx} y2={y1 + ny} stroke={cssVar.ink3} strokeWidth={1.5} />
      <line x1={x2 - nx} y1={y2 - ny} x2={x2 + nx} y2={y2 + ny} stroke={cssVar.ink3} strokeWidth={1.5} />
      <text
        x={vertical ? mx + side * fs * 0.6 : mx}
        y={vertical ? my : my - side * fs * 0.6}
        textAnchor={vertical ? (side > 0 ? "start" : "end") : "middle"}
        dominantBaseline={vertical ? "central" : side > 0 ? "auto" : "hanging"}
        style={text(fs, { fill: cssVar.ink1, fontWeight: 600 })}
      >
        {label}
      </text>
    </g>
  );
}

/** Phone seen from the side or above, in landscape. */
function Phone({ x, y, w = 34, h = 18, rotate = 0 }: { x: number; y: number; w?: number; h?: number; rotate?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill={cssVar.bg3} stroke={cssVar.accentLine} strokeWidth={2} />
      <circle cx={w / 2 - 6} cy={0} r={2.6} fill={cssVar.accentLine} />
    </g>
  );
}

function Tripod({ x, groundY, headY }: { x: number; groundY: number; headY: number }) {
  return (
    <g stroke={cssVar.ink3} strokeWidth={2.5} strokeLinecap="round">
      <line x1={x} y1={headY} x2={x - 26} y2={groundY} />
      <line x1={x} y1={headY} x2={x + 26} y2={groundY} />
      <line x1={x} y1={headY} x2={x} y2={groundY} />
    </g>
  );
}

/** Bowler in the delivery stride, side view, facing right. Height ~ (groundY - top). */
function BowlerSide({ x, groundY, h, faceLeft = false }: { x: number; groundY: number; h: number; faceLeft?: boolean }) {
  const s = h / 180;
  const f = faceLeft ? -1 : 1;
  const P = (dx: number, dy: number) => `${x + f * dx * s},${groundY - dy * s}`;
  return (
    <g fill="none" stroke={cssVar.ink2} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round">
      <polyline points={`${P(46, 0)} ${P(30, 46)} ${P(4, 92)}`} />
      <polyline points={`${P(-44, 0)} ${P(-26, 42)} ${P(4, 92)}`} />
      <polyline points={`${P(4, 92)} ${P(14, 146)}`} />
      <polyline points={`${P(14, 146)} ${P(30, 170)} ${P(36, 200)}`} stroke={cssVar.ink1} />
      <polyline points={`${P(14, 146)} ${P(44, 126)} ${P(60, 104)}`} />
      <circle cx={x + f * 18 * s} cy={groundY - 160 * s} r={11 * s} fill={cssVar.bg1} />
    </g>
  );
}

/** Three stumps seen side-on (one post) or face-on (three posts). */
function Stumps({ x, groundY, h, faceOn = false }: { x: number; groundY: number; h: number; faceOn?: boolean }) {
  const gap = faceOn ? h * 0.16 : 0;
  return (
    <g stroke={cssVar.ink1} strokeWidth={faceOn ? 2.5 : 3} strokeLinecap="round">
      {(faceOn ? [-gap, 0, gap] : [0]).map((d) => (
        <line key={d} x1={x + d} y1={groundY} x2={x + d} y2={groundY - h} />
      ))}
    </g>
  );
}

/** Pitch strip in plan view, along x. */
function PitchPlan({ x1, x2, y, half, fs, bowlerEnd, farEnd, label = true }: { x1: number; x2: number; y: number; half: number; fs: number; bowlerEnd: number; farEnd: number; label?: boolean }) {
  const crease = 13;
  return (
    <g>
      <rect x={x1} y={y - half} width={x2 - x1} height={half * 2} rx={3} fill={cssVar.bg3} stroke={cssVar.line2} strokeWidth={1.5} />
      {[bowlerEnd, farEnd].map((sx, i) => {
        const dir = i === 0 ? 1 : -1;
        return (
          <g key={sx}>
            <line x1={sx} y1={y - half} x2={sx} y2={y + half} stroke={cssVar.ink3} strokeWidth={1.5} />
            <line x1={sx + dir * crease} y1={y - half - 6} x2={sx + dir * crease} y2={y + half + 6} stroke={cssVar.ink2} strokeWidth={2} />
            {[-7, 0, 7].map((d) => (
              <circle key={d} cx={sx} cy={y + d} r={2.6} fill={cssVar.ink1} />
            ))}
          </g>
        );
      })}
      {label ? (
        <>
          <text x={bowlerEnd} y={y - half - fs * 0.9} textAnchor="middle" style={text(fs)}>
            bowler's stumps
          </text>
          <text x={farEnd} y={y - half - fs * 0.9} textAnchor="middle" style={text(fs)}>
            batter's stumps
          </text>
        </>
      ) : null}
    </g>
  );
}

function Cone({ x0, y0, x1a, y1a, x1b, y1b }: { x0: number; y0: number; x1a: number; y1a: number; x1b: number; y1b: number }) {
  return (
    <g>
      <polygon points={`${x0},${y0} ${x1a},${y1a} ${x1b},${y1b}`} fill={cssVar.accentSoft} />
      <line x1={x0} y1={y0} x2={x1a} y2={y1a} stroke={cssVar.accentLine} strokeWidth={1.5} strokeDasharray="5 5" />
      <line x1={x0} y1={y0} x2={x1b} y2={y1b} stroke={cssVar.accentLine} strokeWidth={1.5} strokeDasharray="5 5" />
    </g>
  );
}

function Arrow({ x1, y, x2, fs, label }: { x1: number; y: number; x2: number; fs: number; label: string }) {
  return (
    <g>
      <line x1={x1} y1={y} x2={x2 - 8} y2={y} stroke={cssVar.ink3} strokeWidth={2} strokeDasharray="2 6" strokeLinecap="round" />
      <polygon points={`${x2},${y} ${x2 - 10},${y - 5} ${x2 - 10},${y + 5}`} fill={cssVar.ink3} />
      <text x={(x1 + x2) / 2} y={y + fs * 1.4} textAnchor="middle" style={text(fs, { fill: cssVar.ink3 })}>
        {label}
      </text>
    </g>
  );
}

function Ground({ y }: { y: number }) {
  return <line x1={0} y1={y} x2={VB_W} y2={y} stroke={cssVar.line3} strokeWidth={2} />;
}

// ─── Side-on body phone ─────────────────────────────────────────────────────

export function SideOnPlan() {
  return (
    <Panel title="From above" ariaLabel="Plan view: the side-on phone stands 8 to 12 metres from the pitch, square to the popping crease, looking across the delivery stride.">
      {({ fs }) => {
        const py = 92;
        const crease = 150;
        const camY = 252;
        return (
          <>
            <PitchPlan x1={110} x2={590} y={py} half={26} fs={fs} bowlerEnd={137} farEnd={572} />
            <Arrow x1={8} y={py} x2={118} fs={fs} label="run-up" />
            <Cone x0={crease} y0={camY - 12} x1a={10} y1a={py - 34} x1b={330} y1b={py - 34} />
            <circle cx={crease + 6} cy={py} r={9} fill={cssVar.ink2} />
            <Phone x={crease} y={camY} rotate={-90} />
            <Dim x1={crease + 46} y1={py + 30} x2={crease + 46} y2={camY - 4} label="8 to 12 m" fs={fs} />
            <line x1={crease} y1={py + 30} x2={crease} y2={camY - 22} stroke={cssVar.ink4} strokeWidth={1} strokeDasharray="3 4" />
            <text x={crease + 24} y={camY + 4} dominantBaseline="central" style={text(fs)}>
              square to the popping crease
            </text>
            <Marker x={crease - 34} y={camY} n={1} fs={fs} />
            <Marker x={crease + 30} y={py - 4} n={2} fs={fs} />
            <Marker x={300} y={py - 52} n={3} fs={fs} />
          </>
        );
      }}
    </Panel>
  );
}

export function SideOnElevation() {
  return (
    <Panel title="From the side" ariaLabel="Side view: the phone sits on a tripod at hip height, about 1 metre, in landscape, and the frame holds the bowler from feet to raised hand.">
      {({ fs }) => {
        const g = 262;
        const camX = 96;
        const camY = 176;
        return (
          <>
            <Ground y={g} />
            <Cone x0={camX + 16} y0={camY} x1a={590} y1a={18} x1b={590} y1b={g + 30} />
            <Tripod x={camX} groundY={g} headY={camY + 10} />
            <Phone x={camX} y={camY} />
            <BowlerSide x={420} groundY={g} h={176} />
            <Stumps x={380} groundY={g} h={60} />
            <Dim x1={34} y1={g} x2={34} y2={camY} label="" fs={fs} />
            <text x={14} y={camY - fs * 1.6} style={text(fs, { fill: cssVar.ink1, fontWeight: 600 })}>
              about 1 m, hip height
            </text>
            <text x={camX - 20} y={camY - fs * 3.2} style={text(fs)}>
              landscape, level
            </text>
            <Marker x={camX + 46} y={camY + 30} n={4} fs={fs} />
            <Marker x={500} y={52} n={5} fs={fs} />
          </>
        );
      }}
    </Panel>
  );
}

// ─── Behind the stumps ball phone ───────────────────────────────────────────

export function BehindPlan() {
  return (
    <Panel title="From above" ariaLabel="Plan view: the ball phone stands behind the end of the run-up, on the middle-stump line, 12 to 25 metres back from the bowler's stumps, looking down the pitch.">
      {({ fs }) => {
        const py = 150;
        const camX = 34;
        return (
          <>
            <PitchPlan x1={246} x2={590} y={py} half={24} fs={fs} bowlerEnd={268} farEnd={572} />
            <Cone x0={camX + 14} y0={py} x1a={594} y1a={py - 70} x1b={594} y1b={py + 70} />
            <Arrow x1={84} y={py + 52} x2={240} fs={fs} label="run-up" />
            <Phone x={camX} y={py} />
            <Dim x1={camX} y1={py - 50} x2={268} y2={py - 50} label="12 to 25 m" fs={fs} />
            <text x={camX - 12} y={py + 56} style={text(fs)}>
              on the middle-stump line
            </text>
            <circle cx={470} cy={py + 6} r={5} fill={cssVar.ink1} />
            <text x={470} y={py + 24 + fs} textAnchor="middle" style={text(fs, { fill: cssVar.ink3 })}>
              bounce
            </text>
            <Marker x={camX} y={py - 26} n={1} fs={fs} />
            <Marker x={420} y={py - 96} n={2} fs={fs} />
          </>
        );
      }}
    </Panel>
  );
}

export function BehindElevation() {
  return (
    <Panel title="From the side" ariaLabel="Side view: the ball phone is raised to 1.5 to 2 metres so the pitch and both sets of stumps are visible over the bowler.">
      {({ fs }) => {
        const g = 262;
        const camX = 82;
        const camY = 120;
        return (
          <>
            <Ground y={g} />
            <Cone x0={camX + 16} y0={camY} x1a={596} y1a={110} x1b={596} y1b={g + 12} />
            <Tripod x={camX} groundY={g} headY={camY + 10} />
            <Phone x={camX} y={camY} />
            <BowlerSide x={300} groundY={g} h={118} />
            <Stumps x={250} groundY={g} h={40} />
            <Stumps x={560} groundY={g} h={26} />
            <Dim x1={30} y1={g} x2={30} y2={camY} label="" fs={fs} />
            <text x={12} y={camY - fs * 1.6} style={text(fs, { fill: cssVar.ink1, fontWeight: 600 })}>
              1.5 to 2 m high
            </text>
            <text x={560} y={g - 40} textAnchor="middle" style={text(fs, { fill: cssVar.ink3 })}>
              far stumps
            </text>
            <Marker x={camX + 44} y={camY - 22} n={3} fs={fs} />
            <Marker x={430} y={g - 76} n={4} fs={fs} />
          </>
        );
      }}
    </Panel>
  );
}

/** Small role illustration for the two-phone screen (both phones on one pitch). */
export function TwoPhonePlan() {
  return (
    <Panel title="Both phones, from above" ariaLabel="Plan view: one phone side-on, square to the popping crease; the other behind the run-up on the middle-stump line.">
      {({ fs }) => {
        const py = 110;
        return (
          <>
            <PitchPlan x1={236} x2={590} y={py} half={24} fs={fs} bowlerEnd={258} farEnd={572} label={false} />
            <Cone x0={286} y0={242} x1a={170} y1a={py - 30} x1b={420} y1b={py - 30} />
            <Cone x0={44} y0={py} x1a={594} y1a={py - 60} x1b={594} y1b={py + 60} />
            <Phone x={286} y={256} rotate={-90} />
            <Phone x={30} y={py} />
            <text x={312} y={262} dominantBaseline="central" style={text(fs, { fill: cssVar.ink1, fontWeight: 600 })}>
              Side-on: the body
            </text>
            <text x={12} y={py - 26} style={text(fs, { fill: cssVar.ink1, fontWeight: 600 })}>
              Behind: the ball
            </text>
            <circle cx={272} cy={py} r={8} fill={cssVar.ink2} />
          </>
        );
      }}
    </Panel>
  );
}

/** Cone layout for calibration without stumps (plan view, not to scale). */
export function ConeLayout() {
  return (
    <Panel title="Cones instead of stumps" ariaLabel="Plan view: four cones mark a rectangle 2.64 metres wide; the near pair sits on the bowling crease line and the second pair 1.22 metres further down the pitch. A fifth cone marks the far middle stump at your pitch length.">
      {({ fs }) => {
        const y = 150;
        const bx = 120;
        const px = 210;
        const half = 70;
        const cone = (cx: number, cy: number, n: number) => (
          <g key={`${cx}-${cy}`}>
            <polygon points={`${cx},${cy - 11} ${cx - 9},${cy + 8} ${cx + 9},${cy + 8}`} fill={cssVar.warning} />
            <Marker x={cx - 22} y={cy + (cy < y ? -18 : 20)} n={n} fs={fs} />
          </g>
        );
        return (
          <>
            <rect x={60} y={y - half - 14} width={520} height={half * 2 + 28} rx={3} fill={cssVar.bg3} stroke={cssVar.line2} strokeWidth={1.5} />
            <line x1={bx} y1={y - half} x2={bx} y2={y + half} stroke={cssVar.ink3} strokeWidth={1.5} strokeDasharray="4 4" />
            <line x1={px} y1={y - half} x2={px} y2={y + half} stroke={cssVar.ink3} strokeWidth={1.5} strokeDasharray="4 4" />
            <line x1={bx} y1={y} x2={560} y2={y} stroke={cssVar.ink4} strokeWidth={1} strokeDasharray="2 6" />
            {cone(bx, y - half, 1)}
            {cone(bx, y + half, 2)}
            {cone(px, y - half, 3)}
            {cone(px, y + half, 4)}
            {cone(556, y, 5)}
            <Dim x1={bx - 34} y1={y - half} x2={bx - 34} y2={y + half} label="2.64 m" fs={fs} side={-1} />
            <Dim x1={bx} y1={y + half + 34} x2={px} y2={y + half + 34} label="1.22 m" fs={fs} side={-1} />
            <text x={(px + 556) / 2} y={y - fs * 0.8} textAnchor="middle" style={text(fs, { fill: cssVar.ink3 })}>
              your pitch length to cone 5
            </text>
          </>
        );
      }}
    </Panel>
  );
}
