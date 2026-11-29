import type { ReactNode } from "react";
import { href } from "../../../app/router";
import { cssVar, dataVar } from "../../../ui";

/**
 * "Before you film": three tips, each with a small line drawing (not to scale), and a link to the full guide.
 * Drawn in ink on paper; the bowling arm is the one green line, as everywhere else.
 */

const LABEL = { fontFamily: "var(--font-mono)", fontSize: 7, letterSpacing: "0.06em", fill: cssVar.ink3 } as const;
const SVG_CLASS = "mx-auto block h-auto max-h-[112px] w-full";

/** A bowler in the delivery stride, side view, facing right; the raised bowling arm is green. */
function Figure({ x, ground, h, pose = "stride" }: { x: number; ground: number; h: number; pose?: "stride" | "release" | "follow" }) {
  const s = h / 100;
  const P = (dx: number, dy: number) => `${x + dx * s},${ground - dy * s}`;
  const body = { fill: "none", stroke: cssVar.ink1, strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const legs =
    pose === "stride"
      ? [`${P(-14, 0)} ${P(-6, 24)} ${P(0, 48)}`, `${P(16, 0)} ${P(10, 24)} ${P(0, 48)}`]
      : pose === "release"
        ? [`${P(-22, 0)} ${P(-12, 24)} ${P(0, 48)}`, `${P(20, 0)} ${P(18, 24)} ${P(0, 48)}`]
        : [`${P(-6, 6)} ${P(4, 26)} ${P(6, 46)}`, `${P(22, 0)} ${P(18, 24)} ${P(6, 46)}`];
  const trunkTop = pose === "follow" ? P(22, 72) : P(4, 78);
  const arm = pose === "stride" ? `${trunkTop} ${P(-8, 92)} ${P(-14, 104)}` : pose === "release" ? `${trunkTop} ${P(8, 98)} ${P(12, 116)}` : `${trunkTop} ${P(30, 56)} ${P(28, 38)}`;
  const lead = pose === "follow" ? `${trunkTop} ${P(10, 60)} ${P(2, 50)}` : `${trunkTop} ${P(20, 84)} ${P(30, 92)}`;
  const head = pose === "follow" ? { cx: x + 30 * s, cy: ground - 82 * s } : { cx: x + 6 * s, cy: ground - 90 * s };
  return (
    <g>
      {legs.map((p) => (
        <polyline key={p} points={p} {...body} />
      ))}
      <polyline points={`${pose === "follow" ? P(6, 46) : P(0, 48)} ${trunkTop}`} {...body} />
      <polyline points={lead} {...body} stroke={cssVar.ink3} />
      <polyline points={arm} {...body} stroke={dataVar.arm} />
      <circle cx={head.cx} cy={head.cy} r={7 * s} fill={cssVar.bg2} stroke={cssVar.ink1} strokeWidth={1.5} />
    </g>
  );
}

function SideOnDiagram() {
  return (
    <svg viewBox="0 0 200 80" className={SVG_CLASS} role="img" aria-label="A phone on a tripod at hip height, about 10 metres from the bowler, looking side-on">
      <line x1={6} y1={60} x2={194} y2={60} stroke={cssVar.line3} strokeWidth={1} />
      {/* tripod and phone */}
      <g stroke={cssVar.ink3} strokeWidth={1.2} strokeLinecap="round">
        <line x1={24} y1={42} x2={16} y2={60} />
        <line x1={24} y1={42} x2={32} y2={60} />
        <line x1={24} y1={42} x2={24} y2={60} />
      </g>
      <rect x={17} y={36} width={14} height={8} rx={1.5} fill={cssVar.bg2} stroke={cssVar.ink1} strokeWidth={1.2} />
      <line x1={31} y1={40} x2={146} y2={40} stroke={cssVar.ink4} strokeWidth={1} strokeDasharray="2 3" />
      <Figure x={160} ground={60} h={46} pose="release" />
      {/* distance */}
      <line x1={24} y1={68} x2={160} y2={68} stroke={cssVar.ink3} strokeWidth={1} />
      <line x1={24} y1={65} x2={24} y2={71} stroke={cssVar.ink3} strokeWidth={1} />
      <line x1={160} y1={65} x2={160} y2={71} stroke={cssVar.ink3} strokeWidth={1} />
      <text x={92} y={78} textAnchor="middle" style={LABEL}>
        ABOUT 10 M
      </text>
      <text x={36} y={33} style={LABEL}>
        HIP HEIGHT
      </text>
    </svg>
  );
}

function FrameDiagram() {
  const c = 8;
  const box = { x0: 12, y0: 4, x1: 188, y1: 76 };
  const corner = (x: number, y: number, dx: number, dy: number) => `${x + dx * c},${y} ${x},${y} ${x},${y + dy * c}`;
  return (
    <svg viewBox="0 0 200 80" className={SVG_CLASS} role="img" aria-label="The whole action inside the frame, from the last strides to the follow-through">
      <g fill="none" stroke={cssVar.ink1} strokeWidth={1.5}>
        <polyline points={corner(box.x0, box.y0, 1, 1)} />
        <polyline points={corner(box.x1, box.y0, -1, 1)} />
        <polyline points={corner(box.x0, box.y1, 1, -1)} />
        <polyline points={corner(box.x1, box.y1, -1, -1)} />
      </g>
      <line x1={20} y1={68} x2={180} y2={68} stroke={cssVar.line3} strokeWidth={1} />
      <g opacity={0.45}>
        <Figure x={46} ground={68} h={46} pose="stride" />
      </g>
      <Figure x={98} ground={68} h={46} pose="release" />
      <g opacity={0.45}>
        <Figure x={140} ground={68} h={46} pose="follow" />
      </g>
    </svg>
  );
}

function SlowMotionDiagram() {
  const strip = (y: number, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const w = 160 / n;
      return <rect key={i} x={30 + i * w + 0.6} y={y} width={Math.max(0.8, w - 1.2)} height={14} rx={0.8} fill={n > 8 ? cssVar.ink1 : cssVar.bg2} stroke={cssVar.ink1} strokeWidth={1} />;
    });
  return (
    <svg viewBox="0 0 200 80" className={SVG_CLASS} role="img" aria-label="At 240 frames a second the same moment holds eight times as many pictures as at 30">
      <text x={6} y={24} style={LABEL}>
        30
      </text>
      {strip(14, 4)}
      <text x={6} y={52} style={LABEL}>
        240
      </text>
      {strip(42, 32)}
      <text x={110} y={72} textAnchor="middle" style={LABEL}>
        FRAMES IN 0.13 S
      </text>
    </svg>
  );
}

const TIPS: Array<{ id: string; title: string; body: string; art: ReactNode }> = [
  { id: "side-on", title: "Side-on, about 10 m away", body: "Phone level with the crease, at hip height, on a tripod.", art: <SideOnDiagram /> },
  { id: "frame", title: "The whole action in frame", body: "From the last two strides to the follow-through.", art: <FrameDiagram /> },
  { id: "fps", title: "Slow motion, 120 or 240 fps", body: "More frames show the quick moments clearly.", art: <SlowMotionDiagram /> },
];

export function FilmTips() {
  return (
    <div className="space-y-4">
      <ul className="grid gap-4 md:grid-cols-3">
        {TIPS.map((t) => (
          <li key={t.id} className="card-surface flex flex-col gap-3 p-4">
            <div className="rounded-control bg-surface-1 px-3 py-2">{t.art}</div>
            <div>
              <p className="text-base font-medium text-ink-1">{t.title}</p>
              <p className="mt-0.5 text-sm text-ink-3">{t.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <a href={href.filmGuide()} className="inline-flex min-h-target items-center text-base text-ink-2 underline decoration-line-3 underline-offset-4 hover:text-ink-1 hover:decoration-ink-1">
        The full filming guide
      </a>
    </div>
  );
}
