import { cssVar } from "../../ui";

export type SetupKind = "side_on" | "behind" | "both";

/**
 * Top-down setup sketch: the bowler's end of the pitch, the creases, and where each phone stands with
 * its field of view. Drawn on theme tokens so it reads in every theme.
 */
export function SetupDiagram({ kind, className }: { kind: SetupKind; className?: string }) {
  const side = kind === "side_on" || kind === "both";
  const behind = kind === "behind" || kind === "both";
  const title =
    kind === "side_on"
      ? "Side-on setup: phone level with the popping crease, about 10 metres square of the pitch"
      : kind === "behind"
        ? "Behind the bowler setup: phone in line with middle stump, behind the bowler's stumps"
        : "Two phones: one side-on at the popping crease, one behind the bowler's stumps";
  return (
    <svg viewBox="0 0 320 200" role="img" aria-label={title} className={className}>
      <title>{title}</title>
      {/* Grass and pitch strip */}
      <rect x="0" y="0" width="320" height="200" rx="14" fill={cssVar.bg3} />
      <rect x="54" y="66" width="250" height="48" rx="3" fill={cssVar.bg4} stroke={cssVar.line2} />
      {/* Bowling crease and stumps */}
      <line x1="84" y1="70" x2="84" y2="110" stroke={cssVar.ink3} strokeWidth="1.5" />
      {[84, 90, 96].map((y) => (
        <circle key={y} cx="84" cy={y} r="2.2" fill={cssVar.ink2} />
      ))}
      {/* Popping crease */}
      <line x1="108" y1="62" x2="108" y2="118" stroke={cssVar.ink1} strokeWidth="2" />
      <text x="108" y="132" textAnchor="middle" fontSize="10" fill={cssVar.ink3}>
        popping crease
      </text>
      {/* Run-up and delivery direction */}
      <line x1="10" y1="90" x2="74" y2="90" stroke={cssVar.ink3} strokeWidth="1.5" strokeDasharray="4 4" />
      <path d="M 74 86 L 82 90 L 74 94 Z" fill={cssVar.ink3} />
      <text x="12" y="80" fontSize="10" fill={cssVar.ink3}>
        run-up
      </text>
      <line x1="140" y1="90" x2="292" y2="90" stroke={cssVar.line3} strokeWidth="1" strokeDasharray="2 5" />
      <text x="292" y="82" textAnchor="end" fontSize="10" fill={cssVar.ink3}>
        to the batter
      </text>

      {side ? (
        <g>
          <path d="M 108 182 L 52 70 L 168 70 Z" fill={cssVar.accentSoft} stroke={cssVar.accentLine} strokeOpacity="0.5" strokeDasharray="3 3" />
          <Phone x={108} y={182} label={kind === "both" ? "A" : null} />
          <text x="128" y="176" fontSize="10" fill={cssVar.ink2}>
            10 m, hip height
          </text>
        </g>
      ) : null}
      {behind ? (
        <g>
          <path d="M 22 90 L 300 62 L 300 118 Z" fill={cssVar.accentSoft} stroke={cssVar.accentLine} strokeOpacity="0.5" strokeDasharray="3 3" />
          <Phone x={22} y={90} label={kind === "both" ? "B" : null} rotate={90} />
          <text x="12" y="124" fontSize="10" fill={cssVar.ink2}>
            in line with middle stump
          </text>
        </g>
      ) : null}
    </svg>
  );
}

function Phone({ x, y, label, rotate = 0 }: { x: number; y: number; label: string | null; rotate?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`}>
      <rect x="-9" y="-14" width="18" height="28" rx="4" fill={cssVar.accent} stroke={cssVar.accentInk} strokeOpacity="0.4" />
      <circle cx="0" cy="-8" r="2.2" fill={cssVar.accentInk} />
      {label ? (
        <text x="0" y="8" textAnchor="middle" fontSize="10" fontWeight="700" fill={cssVar.accentInk} transform={`rotate(${-rotate})`}>
          {label}
        </text>
      ) : null}
    </g>
  );
}
