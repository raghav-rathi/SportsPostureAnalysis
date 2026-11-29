import { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, UserPlus, Users } from "lucide-react";
import { useCurrentBowler } from "../lib/bowler";
import { fuzzyFilter } from "../lib/fuzzy";
import { useBreakpoint } from "../lib/media";
import type { BowlerSummary } from "../lib/types";
import { ageBandShort } from "../lib/vocabulary";
import { ArmBadge, Avatar, Popover, Sheet, Skeleton, cx } from "../ui";
import { AddBowlerDialog } from "./AddBowlerDialog";
import { href } from "./router";

function BowlerList({ onPicked, onAdd }: { onPicked: () => void; onAdd: () => void }) {
  const { bowlers, bowlerId, setBowlerId, isLoading } = useCurrentBowler();
  const [q, setQ] = useState("");
  const shown = useMemo(() => fuzzyFilter(bowlers, q, (b) => [b.name, b.age_band]), [bowlers, q]);
  const rowClass =
    "flex min-h-target w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left hover:bg-surface-4 focus-visible:bg-surface-4";

  return (
    <div className="flex flex-col gap-2">
      {bowlers.length > 5 ? (
        <label className="relative flex items-center">
          <span className="sr-only">Search bowlers</span>
          <Search size={16} strokeWidth={1.75} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search bowlers"
            className="h-10 min-h-target w-full rounded-control border border-line-2 bg-surface-2 pl-9 pr-3 text-base text-ink-1 placeholder:text-ink-4"
          />
        </label>
      ) : null}
      <ul className="flex max-h-[320px] flex-col overflow-auto" aria-label="Bowlers">
        {isLoading ? (
          <li className="flex flex-col gap-2 p-2">
            <Skeleton height={36} />
            <Skeleton height={36} />
          </li>
        ) : shown.length === 0 ? (
          <li className="px-3 py-3 text-sm text-ink-3">{bowlers.length === 0 ? "No bowlers yet." : "No bowler matches."}</li>
        ) : (
          shown.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                aria-current={b.id === bowlerId ? "true" : undefined}
                className={rowClass}
                onClick={() => {
                  setBowlerId(b.id);
                  onPicked();
                }}
              >
                <Avatar name={b.name} size="sm" decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-ink-1">{b.name}</span>
                  <span className="block truncate text-caption text-ink-3">
                    {ageBandShort(b.age_band)}
                    {typeof b.delivery_count === "number" ? ` · ${b.delivery_count} balls` : ""}
                  </span>
                </span>
                <ArmBadge arm={b.bowling_arm} />
                {b.id === bowlerId ? <Check size={16} strokeWidth={2} className="text-accent-line" aria-label="Current" /> : <span className="w-4" />}
              </button>
            </li>
          ))
        )}
      </ul>
      <div className="flex flex-col border-t border-line-1 pt-2">
        <button type="button" className={rowClass} onClick={onAdd}>
          <UserPlus size={16} strokeWidth={1.75} className="text-ink-3" aria-hidden />
          <span className="text-base text-ink-1">Add bowler</span>
        </button>
        <a href={href.squad()} className={rowClass} onClick={onPicked}>
          <Users size={16} strokeWidth={1.75} className="text-ink-3" aria-hidden />
          <span className="text-base text-ink-1">Manage squad</span>
        </a>
      </div>
    </div>
  );
}

function Identity({ bowler, compact }: { bowler: BowlerSummary | null; compact?: boolean }) {
  if (!bowler)
    return (
      <>
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-line-3 text-ink-3">
          <UserPlus size={14} strokeWidth={1.75} aria-hidden />
        </span>
        {compact ? null : <span className="text-base text-ink-2">Add a bowler</span>}
      </>
    );
  return (
    <>
      <Avatar name={bowler.name} size="sm" decorative />
      {compact ? null : (
        <>
          <span className="max-w-[160px] truncate text-base font-medium text-ink-1">{bowler.name}</span>
          <ArmBadge arm={bowler.bowling_arm} />
          <span className="max-w-[72px] truncate text-caption text-ink-3">{ageBandShort(bowler.age_band)}</span>
        </>
      )}
    </>
  );
}

/**
 * Current-bowler switcher (spec 5): a menu on desktop and tablet, a sheet on phones.
 * `variant="avatar"` is the phone header button.
 */
export function BowlerSwitcher({ variant = "full" }: { variant?: "full" | "avatar" }) {
  const bp = useBreakpoint();
  const { bowler } = useCurrentBowler();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const sheetTrigger = useRef<HTMLButtonElement>(null);
  const label = bowler ? `Current bowler: ${bowler.name}. Switch bowler` : "Add a bowler";
  const triggerClass = cx(
    "inline-flex min-h-target items-center gap-2 rounded-full border border-line-1 bg-surface-2 py-1 pl-1 hover:border-line-2 hover:bg-surface-3",
    variant === "avatar" ? "pr-1" : "pr-3"
  );

  if (bp === "phone" || variant === "avatar") {
    return (
      <>
        <button ref={sheetTrigger} type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={sheetOpen} className={triggerClass} onClick={() => setSheetOpen(true)}>
          <Identity bowler={bowler} compact />
        </button>
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Bowler" returnFocus={sheetTrigger}>
          <BowlerList
            onPicked={() => setSheetOpen(false)}
            onAdd={() => {
              setSheetOpen(false);
              setAdding(true);
            }}
          />
        </Sheet>
        <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
      </>
    );
  }

  return (
    <>
      <Popover
        label="Switch bowler"
        placement="bottom-end"
        open={menuOpen}
        onOpenChange={setMenuOpen}
        width={320}
        className="p-2"
        trigger={(props) => (
          <button {...props} type="button" aria-label={label} className={triggerClass}>
            <Identity bowler={bowler} />
            <ChevronDown size={14} strokeWidth={1.75} className="text-ink-3" aria-hidden />
          </button>
        )}
      >
        <BowlerList
          onPicked={() => setMenuOpen(false)}
          onAdd={() => {
            setMenuOpen(false);
            setAdding(true);
          }}
        />
      </Popover>
      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
