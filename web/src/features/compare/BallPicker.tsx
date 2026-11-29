import { useMemo, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { formatDate } from "../../lib/format";
import { useDictionary, useProgress } from "../../lib/queries";
import type { Archetype, BallCard, BowlerSummary, LibrarySession } from "../../lib/types";
import { VIEW_LABEL, viewTitle } from "../../lib/vocabulary";
import { Button, Combobox, Dialog, IconButton, Menu, Select, Tag, type ComboboxOption, type MenuItem } from "../../ui";

export const REF_PREFIX = "ref:";
export const REFERENCE_LABEL = "Reference model, not a real player";

/** One side's picker: a search over every ball (and, for B, the reference models). */
export function BallPicker({
  side,
  value,
  refId,
  items,
  sessions,
  bowlers,
  archetypes,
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
      description: [bowlers.length > 1 ? bowlerName.get(b.bowler_id) : null, viewTitle(b.view), `${Math.round(b.fps)} fps`, formatDate(b.created_at)].filter(Boolean).join(", "),
      group: sessionTitle.get(b.session_id) ?? "Other balls",
      disabled: !b.usable,
    }));
    const refs =
      side === "B" && onPickRef
        ? archetypes.map((a) => ({ value: `${REF_PREFIX}${a.id}`, label: a.title, description: REFERENCE_LABEL, group: "Reference models (not real players)" }))
        : [];
    return [...balls, ...refs];
  }, [items, archetypes, side, onPickRef, sessionTitle, bowlerName, bowlers.length]);

  const current = refId ? `${REF_PREFIX}${refId}` : value;
  const ref = refId ? archetypes.find((a) => a.id === refId) : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex items-end gap-2">
        <Combobox
          label={`Ball ${side}`}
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
        {current ? <IconButton aria-label={`Clear ball ${side}`} icon={<X size={16} strokeWidth={1.5} />} onClick={onClear} /> : null}
      </div>
      {ref ? <Tag tone="sample">{REFERENCE_LABEL}</Tag> : null}
    </div>
  );
}

/**
 * "Suggest" fills B relative to A: a ball from the same session, the previous ball, the best measured ball
 * for a metric, or a reference model.
 */
export function SuggestMenu({
  a,
  bId,
  items,
  archetypes,
  onPick,
  onPickRef,
}: {
  a: BallCard | null;
  bId: string | null;
  items: BallCard[];
  archetypes: Archetype[];
  onPick: (id: string) => void;
  onPickRef: (id: string) => void;
}) {
  const [bestOpen, setBestOpen] = useState(false);
  const sameSession = a ? items.filter((b) => b.session_id === a.session_id && b.id !== a.id && b.id !== bId && b.usable) : [];
  const previous = a
    ? (items.filter((b) => b.bowler_id === a.bowler_id && b.created_at < a.created_at && b.usable && b.id !== bId).sort((x, y) => y.created_at.localeCompare(x.created_at))[0] ?? null)
    : null;

  const menu: MenuItem[] = [
    { type: "label", id: "l-session", label: "Same session as A" },
    ...(sameSession.length
      ? sameSession.slice(0, 8).map((b) => ({ id: `s-${b.id}`, label: b.label || "Ball", hint: formatDate(b.created_at), onSelect: () => onPick(b.id) }))
      : [{ id: "s-none", label: "No other usable ball in that session", disabled: true }]),
    { type: "separator", id: "sep1" },
    { id: "previous", label: previous ? `Previous ball: ${previous.label || "Ball"}` : "Previous ball", hint: previous ? formatDate(previous.created_at) : undefined, disabled: !previous, onSelect: () => previous && onPick(previous.id) },
    { id: "best", label: "Best measured ball for a number", onSelect: () => setBestOpen(true) },
    ...(archetypes.length
      ? [
          { type: "separator" as const, id: "sep2" },
          { type: "label" as const, id: "l-ref", label: "Reference models, not real players" },
          ...archetypes.map((r) => ({ id: `r-${r.id}`, label: r.title, onSelect: () => onPickRef(r.id) })),
        ]
      : []),
  ];

  return (
    <>
      <Menu
        label="Suggest a ball for B"
        placement="bottom-end"
        items={menu}
        trigger={(p) => (
          <Button {...p} variant="secondary" disabled={!a} title={a ? undefined : "Pick ball A first"} icon={<Sparkles size={16} strokeWidth={1.5} />}>
            Suggest
          </Button>
        )}
      />
      {a ? <BestForMetric open={bestOpen} onClose={() => setBestOpen(false)} other={a} items={items} onPick={onPick} /> : null}
    </>
  );
}

/** "Best measured" means the fastest ball for speed (more is clearly better), and the tightest range otherwise. */
function BestForMetric({ open, onClose, other, items, onPick }: { open: boolean; onClose: () => void; other: BallCard; items: BallCard[]; onPick: (id: string) => void }) {
  const hasSpeed = items.some((b) => b.bowler_id === other.bowler_id && b.speed_kmh && b.id !== other.id);
  const [metric, setMetric] = useState<string | null>(null);
  const progress = useProgress(open ? other.bowler_id : null, { limit: 500 });
  const dict = useDictionary({ enabled: open });
  const label = (key: string) => dict.data?.find((d) => d.key === key)?.plain_label ?? key.replace(/_/g, " ");
  const series = (progress.data?.series ?? []).filter((s) => !s.metric_key.startsWith("icc_") && s.points.some((p) => p.view === other.view && p.delivery_id !== other.id && p.value !== null));
  const chosen = metric ?? (hasSpeed ? "speed" : (series[0]?.metric_key ?? ""));

  const pickBest = () => {
    if (chosen === "speed") {
      const fastest = items
        .filter((b) => b.bowler_id === other.bowler_id && b.speed_kmh && b.id !== other.id)
        .sort((x, y) => (y.speed_kmh?.value ?? 0) - (x.speed_kmh?.value ?? 0))[0];
      if (fastest) onPick(fastest.id);
    } else {
      const tight = series
        .find((x) => x.metric_key === chosen)
        ?.points.filter((p) => p.view === other.view && p.delivery_id !== other.id && p.ci_low !== null && p.ci_high !== null && p.value !== null)
        .sort((x, y) => x.ci_high! - x.ci_low! - (y.ci_high! - y.ci_low!))[0];
      if (tight) onPick(tight.delivery_id);
    }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Best measured ball for a number"
      description={`For speed, the fastest measured ball. For other numbers more is not always better, so this picks the ball measured most precisely from ${VIEW_LABEL[other.view]}.`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!chosen} loading={progress.isLoading && chosen !== "speed"} onClick={pickBest}>
            Use that ball
          </Button>
        </>
      }
    >
      <Select
        label="Number"
        value={chosen}
        onChange={(e) => setMetric(e.target.value)}
        placeholder={progress.isLoading ? "Loading" : "Nothing to pick from yet"}
        options={[
          ...(hasSpeed ? [{ value: "speed", label: "Ball speed (fastest measured)" }] : []),
          ...series.map((s) => ({ value: s.metric_key, label: `${label(s.metric_key)} (tightest range)` })),
        ]}
      />
    </Dialog>
  );
}
