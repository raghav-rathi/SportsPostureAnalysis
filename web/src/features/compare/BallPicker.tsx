import { useMemo, useState } from "react";
import { ChevronDown, History, Layers, Trophy, X } from "lucide-react";
import { formatDate } from "../../lib/format";
import { useDictionary, useProgress } from "../../lib/queries";
import type { Archetype, BallCard, BowlerSummary, LibrarySession } from "../../lib/types";
import { VIEW_LABEL, viewTitle } from "../../lib/vocabulary";
import { Button, Combobox, IconButton, Menu, Popover, Select, Tag, type ComboboxOption } from "../../ui";

export const REF_PREFIX = "ref:";
export const REFERENCE_LABEL = "Reference model, not a real player";

/**
 * One side's picker (spec 7.5): a combobox over the library, plus quick picks relative to the other side:
 * same session, previous ball, the best measured ball for a metric, and (B only) a reference model.
 */
export function BallPicker({
  side,
  value,
  refId,
  items,
  sessions,
  bowlers,
  archetypes,
  other,
  onPick,
  onPickRef,
  onClear,
}: {
  side: "A" | "B";
  value: string | null;
  refId: string | null;
  items: BallCard[];
  sessions: LibrarySession[];
  bowlers: BowlerSummary[];
  archetypes: Archetype[];
  /** The ball on the other side, for quick picks. */
  other: BallCard | null;
  onPick: (id: string) => void;
  onPickRef?: (id: string) => void;
  onClear: () => void;
}) {
  const sessionTitle = useMemo(() => new Map(sessions.map((s) => [s.id, s.title])), [sessions]);
  const bowlerName = useMemo(() => new Map(bowlers.map((b) => [b.id, b.name])), [bowlers]);
  const options = useMemo<ComboboxOption[]>(() => {
    const balls = items.map((b) => ({
      value: b.id,
      label: b.label || "Ball",
      description: [bowlerName.get(b.bowler_id), viewTitle(b.view), `${Math.round(b.fps)} fps`, formatDate(b.created_at)].filter(Boolean).join(" · "),
      group: sessionTitle.get(b.session_id) ?? "Other balls",
      disabled: !b.usable,
    }));
    const refs =
      side === "B" && onPickRef
        ? archetypes.map((a) => ({ value: `${REF_PREFIX}${a.id}`, label: a.title, description: REFERENCE_LABEL, group: "Reference models (not real players)" }))
        : [];
    return [...balls, ...refs];
  }, [items, archetypes, side, onPickRef, sessionTitle, bowlerName]);

  const sameSession = other ? items.filter((b) => b.session_id === other.session_id && b.id !== other.id && b.id !== value && b.usable) : [];
  const previous = other
    ? items
        .filter((b) => b.bowler_id === other.bowler_id && b.created_at < other.created_at && b.usable && b.id !== value)
        .sort((x, y) => y.created_at.localeCompare(x.created_at))[0] ?? null
    : null;
  const current = refId ? `${REF_PREFIX}${refId}` : value;
  const ref = refId ? archetypes.find((a) => a.id === refId) : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex items-end gap-2">
        <span
          aria-hidden
          className={side === "A" ? "mb-2.5 h-3 w-3 shrink-0 rounded-full bg-ink-1" : "mb-2.5 h-3 w-3 shrink-0 rounded-full border-2 border-dashed border-data-ghost"}
        />
        <Combobox
          label={side === "A" ? "Ball A" : "Ball B"}
          placeholder="Pick a ball"
          options={options}
          value={current}
          onChange={(v) => {
            if (!v) return onClear();
            if (v.startsWith(REF_PREFIX)) onPickRef?.(v.slice(REF_PREFIX.length));
            else onPick(v);
          }}
          emptyText="No ball matches"
          className="min-w-0 flex-1"
        />
        {current ? <IconButton aria-label={`Clear ball ${side}`} icon={<X size={16} />} onClick={onClear} /> : null}
      </div>
      {ref ? <Tag tone="info">{REFERENCE_LABEL}</Tag> : null}
      {other ? (
        <div className="flex flex-wrap gap-1.5 pl-5">
          <Menu
            label="Balls from the same session"
            placement="bottom-start"
            items={
              sameSession.length
                ? sameSession.slice(0, 12).map((b) => ({ id: b.id, label: `${b.label || "Ball"}, ${formatDate(b.created_at)}`, hint: viewTitle(b.view), onSelect: () => onPick(b.id) }))
                : [{ id: "none", label: "No other usable ball in that session", disabled: true }]
            }
            trigger={(props) => (
              <Button {...props} size="sm" variant="ghost" icon={<Layers size={14} />} iconAfter={<ChevronDown size={14} />}>
                Same session
              </Button>
            )}
          />
          <Button size="sm" variant="ghost" icon={<History size={14} />} disabled={!previous} onClick={() => previous && onPick(previous.id)} title={previous ? previous.label : "No earlier ball for this bowler"}>
            Previous ball
          </Button>
          <BestForMetric other={other} items={items} onPick={onPick} />
          {side === "B" && onPickRef && archetypes.length ? (
            <Menu
              label="Reference models"
              placement="bottom-start"
              items={[
                { type: "label", id: "l", label: REFERENCE_LABEL },
                ...archetypes.map((a) => ({ id: a.id, label: a.title, onSelect: () => onPickRef(a.id) })),
              ]}
              trigger={(props) => (
                <Button {...props} size="sm" variant="ghost" iconAfter={<ChevronDown size={14} />}>
                  Reference model
                </Button>
              )}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** "Best measured" means the fastest ball for speed (more is clearly better), and the tightest range otherwise. */
function BestForMetric({ other, items, onPick }: { other: BallCard; items: BallCard[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [metric, setMetric] = useState("speed");
  const progress = useProgress(open ? other.bowler_id : null, { limit: 500 });
  const dict = useDictionary({ enabled: open });
  const label = (key: string) => dict.data?.find((d) => d.key === key)?.plain_label ?? key.replace(/_/g, " ");
  const series = (progress.data?.series ?? []).filter((s) => !s.metric_key.startsWith("icc_") && s.points.some((p) => p.view === other.view));

  const pickBest = () => {
    if (metric === "speed") {
      const fastest = items
        .filter((b) => b.bowler_id === other.bowler_id && b.speed_kmh && b.id !== other.id)
        .sort((x, y) => (y.speed_kmh?.value ?? 0) - (x.speed_kmh?.value ?? 0))[0];
      if (fastest) onPick(fastest.id);
      return;
    }
    const s = series.find((x) => x.metric_key === metric);
    const tight = s?.points
      .filter((p) => p.view === other.view && p.delivery_id !== other.id && p.ci_low !== null && p.ci_high !== null && p.value !== null)
      .sort((x, y) => (x.ci_high! - x.ci_low!) - (y.ci_high! - y.ci_low!))[0];
    if (tight) onPick(tight.delivery_id);
  };
  const hasSpeed = items.some((b) => b.bowler_id === other.bowler_id && b.speed_kmh && b.id !== other.id);

  return (
    <Popover
      label="Best measured ball for a metric"
      open={open}
      onOpenChange={setOpen}
      width={320}
      trigger={(props) => (
        <Button {...props} size="sm" variant="ghost" icon={<Trophy size={14} />} iconAfter={<ChevronDown size={14} />}>
          Best for a metric
        </Button>
      )}
    >
      {(close) => (
        <div className="flex flex-col gap-3 p-4">
          <Select
            label="Metric"
            value={metric}
            onChange={(e) => setMetric(e.target.value)}
            options={[
              { value: "speed", label: "Ball speed (fastest measured)", disabled: !hasSpeed },
              ...series.map((s) => ({ value: s.metric_key, label: `${label(s.metric_key)} (tightest range)` })),
            ]}
          />
          <p className="text-caption text-ink-3">
            For speed, the fastest measured ball. For other numbers, more is not always better, so this picks the ball where it was measured most precisely from{" "}
            {VIEW_LABEL[other.view]}.
          </p>
          <Button
            variant="primary"
            size="sm"
            loading={progress.isLoading && metric !== "speed"}
            onClick={() => {
              pickBest();
              close();
            }}
          >
            Use that ball
          </Button>
        </div>
      )}
    </Popover>
  );
}
