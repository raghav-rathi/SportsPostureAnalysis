import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useReducedMotion } from "../../lib/media";
import { IconButton, cx, dataVar } from "../../ui";
import { GROUND_Y, VIEW_H, VIEW_W, ballAt, poseAt, schematicFor, solve, type Joints, type Prop, type Pt, type Schematic } from "./schematics";

/**
 * The animated drill schematic (spec 7.7). It loops while visible, has a pause button (WCAG 2.2.2), and
 * under reduced motion shows a still strobe of the key positions instead of moving.
 */
export function DrillSchematic({ id, className, compact, playing }: { id: string; className?: string; compact?: boolean; playing?: boolean }) {
  const s = schematicFor(id);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [t, setT] = useState(0.62);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // `playing` set by the parent (library tiles play on hover or focus) replaces the pause button.
  const controlled = playing !== undefined;
  const animate = !reduced && visible && (controlled ? playing : !paused);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!animate) return;
    let raf = 0;
    const start = performance.now() - t * s.durationMs;
    const tick = (now: number) => {
      setT(((now - start) % s.durationMs) / s.durationMs);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // t is the resume point only; restarting on every frame is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, s]);

  const strobe = useMemo(() => (reduced ? s.frames.filter((_, i, arr) => i === arr.length - 1 || i % Math.max(1, Math.round(arr.length / 5)) === 0) : []), [reduced, s]);
  const j = solve(poseAt(s, reduced ? s.frames[s.frames.length - 1].t : t));
  const ball = reduced ? null : ballAt(s, t, j);

  return (
    <div ref={ref} className={cx("relative overflow-hidden rounded-control border border-line-1 bg-surface-1", className)}>
      <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-label={s.alt} className="block h-auto w-full">
        <defs>
          <linearGradient id="schem-floor" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--ink-4)" stopOpacity="0.18" />
            <stop offset="1" stopColor="var(--ink-4)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect x={0} y={GROUND_Y} width={VIEW_W} height={VIEW_H - GROUND_Y} fill="url(#schem-floor)" />
        <line x1={0} x2={VIEW_W} y1={GROUND_Y} y2={GROUND_Y} stroke="var(--line-3)" strokeWidth={1} />
        {s.props.map((p, i) => (
          <PropShape key={i} prop={p} t={reduced ? -1 : t} />
        ))}
        {s.bandTo ? <Band s={s} j={j} /> : null}
        {strobe.map((f, i) => (
          <Figure key={i} j={solve(f.pose)} opacity={0.18 + (0.5 * i) / Math.max(1, strobe.length)} thin />
        ))}
        <Figure j={j} opacity={1} />
        {ball ? <circle cx={ball[0]} cy={ball[1]} r={3.2} fill={dataVar.ball} stroke="var(--bg-1)" strokeWidth={0.8} /> : null}
      </svg>
      {reduced ? (
        <span className="absolute right-2 top-2 rounded-chip bg-surface-0/70 px-1.5 py-0.5 text-caption text-ink-3">Key positions</span>
      ) : controlled ? null : (
        <IconButton
          aria-label={paused ? "Play the drill animation" : "Pause the drill animation"}
          icon={paused ? <Play size={14} /> : <Pause size={14} />}
          size="sm"
          variant="secondary"
          onClick={() => setPaused((v) => !v)}
          className={cx("absolute", compact ? "right-1.5 top-1.5" : "right-2 top-2")}
        />
      )}
    </div>
  );
}

function Figure({ j, opacity, thin }: { j: Joints; opacity: number; thin?: boolean }) {
  const w = thin ? 2 : 3.6;
  const seg = (a: Pt, b: Pt, colour: string, o = 1) => (
    <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={colour} strokeWidth={w} strokeLinecap="round" opacity={o} />
  );
  return (
    <g opacity={opacity}>
      {/* far side first, slightly dimmer */}
      {seg(j.hip, j.bKnee, dataVar.legs, 0.6)}
      {seg(j.bKnee, j.bAnkle, dataVar.legs, 0.6)}
      {seg(j.bAnkle, j.bToe, dataVar.legs, 0.6)}
      {seg(j.shoulder, j.lElbow, dataVar.lead, 0.75)}
      {seg(j.lElbow, j.lWrist, dataVar.lead, 0.75)}
      {seg(j.hip, j.neck, dataVar.trunk)}
      {seg(j.hip, j.fKnee, dataVar.legs)}
      {seg(j.fKnee, j.fAnkle, dataVar.legs)}
      {seg(j.fAnkle, j.fToe, dataVar.legs)}
      <circle cx={j.head[0]} cy={j.head[1]} r={thin ? 5 : 6.5} fill="var(--bg-1)" stroke={dataVar.head} strokeWidth={thin ? 1.5 : 2.4} />
      {seg(j.shoulder, j.aElbow, dataVar.arm)}
      {seg(j.aElbow, j.aWrist, dataVar.arm)}
      {!thin ? <circle cx={j.aWrist[0]} cy={j.aWrist[1]} r={2.4} fill={dataVar.wrist} /> : null}
      {!thin ? <circle cx={j.hip[0]} cy={j.hip[1]} r={2.4} fill={dataVar.trunk} /> : null}
    </g>
  );
}

function Band({ s, j }: { s: Schematic; j: Joints }) {
  const [ax, ay] = s.bandTo!.anchor;
  const hand = s.bandTo!.hand === "bowl" ? j.aWrist : j.lWrist;
  return <line x1={ax} y1={ay} x2={hand[0]} y2={hand[1]} stroke={dataVar.draw} strokeWidth={1.6} strokeDasharray="3 2" />;
}

function PropShape({ prop: p, t }: { prop: Prop; t: number }) {
  const ink = "var(--ink-3)";
  const label = (x: number, text: string, y = GROUND_Y + 12) => (
    <text x={x} y={y} textAnchor="middle" fontSize={7} fill="var(--ink-3)" style={{ fontFamily: "var(--font-sans)" }}>
      {text}
    </text>
  );
  switch (p.kind) {
    case "cone":
      return (
        <g>
          <path d={`M${p.x - 5} ${GROUND_Y} L${p.x} ${GROUND_Y - 10} L${p.x + 5} ${GROUND_Y} Z`} fill="var(--warning)" opacity={0.85} />
          {p.label ? label(p.x, p.label) : null}
        </g>
      );
    case "wall":
      return <rect x={p.x} y={30} width={10} height={GROUND_Y - 30} fill="var(--bg-4)" stroke="var(--line-3)" />;
    case "crease":
      return (
        <g>
          <line x1={p.x} x2={p.x} y1={GROUND_Y - 1} y2={GROUND_Y + 8} stroke="var(--ink-1)" strokeWidth={2} />
          {label(p.x, p.label ?? "Crease", GROUND_Y + 15)}
        </g>
      );
    case "band":
      return (
        <g>
          <rect x={p.x1} y={GROUND_Y - 1} width={p.x2 - p.x1} height={6} rx={1.5} fill="var(--positive)" opacity={0.35} />
          {p.label ? label((p.x1 + p.x2) / 2, p.label, GROUND_Y + 14) : null}
        </g>
      );
    case "rungs":
      return (
        <g>
          {p.xs.map((x) => (
            <line key={x} x1={x} x2={x} y1={GROUND_Y - 1} y2={GROUND_Y + 6} stroke={ink} strokeWidth={2} strokeLinecap="round" />
          ))}
        </g>
      );
    case "stumps":
      return (
        <g stroke="var(--ink-2)" strokeWidth={1.6}>
          {[-3, 0, 3].map((d) => (
            <line key={d} x1={p.x + d} x2={p.x + d} y1={GROUND_Y} y2={GROUND_Y - 22} />
          ))}
          <line x1={p.x - 4} x2={p.x + 4} y1={GROUND_Y - 23} y2={GROUND_Y - 23} strokeWidth={1.2} />
        </g>
      );
    case "target":
      return (
        <g>
          <rect x={p.x - 8} y={GROUND_Y - 3} width={16} height={3} rx={1} fill="var(--negative)" opacity={0.8} />
          <circle cx={p.x} cy={GROUND_Y - 1.5} r={1.5} fill="var(--ink-1)" />
          {p.label ? label(p.x, p.label) : null}
        </g>
      );
    case "posts":
      return (
        <g>
          {[-9, 9].map((d) => (
            <path key={d} d={`M${p.x + d - 4} ${GROUND_Y} L${p.x + d} ${GROUND_Y - 9} L${p.x + d + 4} ${GROUND_Y} Z`} fill="var(--warning)" opacity={0.85} />
          ))}
          {p.label ? label(p.x, p.label) : null}
        </g>
      );
    case "corridor":
      return (
        <g stroke="var(--positive)" strokeOpacity={0.55} strokeDasharray="5 3" strokeWidth={1.4}>
          <line x1={p.x1} x2={p.x2} y1={GROUND_Y + 3} y2={GROUND_Y + 3} />
          <line x1={p.x1 + 12} x2={p.x2 + 12} y1={GROUND_Y + 9} y2={GROUND_Y + 9} />
        </g>
      );
    case "anchor":
      return <rect x={p.x - 3} y={p.y - 3} width={6} height={6} rx={1} fill="var(--ink-2)" />;
    case "mat":
      return <rect x={p.x1} y={GROUND_Y - 2} width={p.x2 - p.x1} height={3} rx={1.5} fill="var(--bg-4)" />;
    case "gauge":
      return (
        <g transform="translate(14 14)">
          <path d="M0 18 A18 18 0 0 1 36 18" fill="none" stroke="var(--line-3)" strokeWidth={4} strokeLinecap="round" />
          <path d="M0 18 A18 18 0 0 1 30.6 5.4" fill="none" stroke="var(--data-legs)" strokeWidth={4} strokeLinecap="round" />
          <text x={18} y={17} textAnchor="middle" fontSize={8} fontWeight={500} fill="var(--ink-1)" style={{ fontFamily: "var(--font-sans)" }}>
            {p.label}
          </text>
        </g>
      );
    case "beats": {
      const on = t >= 0 && p.times.some((bt) => t >= bt && t < bt + 0.05);
      return (
        <g transform="translate(18 18)">
          <circle r={7} fill={on ? "var(--accent)" : "transparent"} stroke="var(--ink-3)" strokeWidth={1.2} />
          <text x={13} y={3} fontSize={7} fill="var(--ink-3)" style={{ fontFamily: "var(--font-sans)" }}>
            Beat
          </text>
        </g>
      );
    }
  }
}
