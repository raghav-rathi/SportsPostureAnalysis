import { useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search, UserPlus, Users } from "lucide-react";
import { useCurrentBowler } from "../lib/bowler";
import { fuzzyFilter } from "../lib/fuzzy";
import { useBreakpoint } from "../lib/media";
import type { BowlerSummary } from "../lib/types";
import { ageBandShort } from "../lib/vocabulary";
import { ArmBadge, Avatar, Popover, Sheet, Skeleton, cx } from "../ui";
import { AddBowlerDialog } from "./AddBowlerDialog";
import { UTILITY_NAV } from "./nav";
import { href } from "./router";

const ROW =
  "flex min-h-target w-full items-center gap-3 rounded-chip px-3 py-2 text-left text-base text-ink-1 transition-colors duration-fast ease-std hover:bg-surface-4 focus-visible:bg-surface-4";

function MenuRow({ icon, label, onClick, to }: { icon: ReactNode; label: string; onClick: () => void; to?: string }) {
  const content = (
    <>
      <span className="flex w-7 shrink-0 justify-center text-ink-3">{icon}</span>
      <span>{label}</span>
    </>
  );
  return to ? (
    <a href={to} className={ROW} onClick={onClick}>
      {content}
    </a>
  ) : (
    <button type="button" className={ROW} onClick={onClick}>
      {content}
    </button>
  );
}

/** The bowler list plus All bowlers and Add a bowler; on phones also Help and Settings (spec 4.2). */
function BowlerList({ onPicked, onAdd, withUtilities }: { onPicked: () => void; onAdd: () => void; withUtilities: boolean }) {
  const { bowlers, bowlerId, setBowlerId, isLoading } = useCurrentBowler();
  const [q, setQ] = useState("");
  const shown = useMemo(() => fuzzyFilter(bowlers, q, (b) => [b.name, b.age_band]), [bowlers, q]);

  return (
    <div className="flex flex-col gap-2">
      {bowlers.length > 5 ? (
        <label className="relative flex items-center">
          <span className="sr-only">Search bowlers</span>
          <Search size={16} strokeWidth={1.5} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search bowlers"
            className="h-10 min-h-target w-full rounded-control border border-line-1 bg-surface-2 pl-9 pr-3 text-base text-ink-1 hover:border-line-2"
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
                className={ROW}
                onClick={() => {
                  setBowlerId(b.id);
                  onPicked();
                }}
              >
                <Avatar name={b.name} size="sm" decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-ink-1">{b.name}</span>
                  <span className="block truncate font-mono text-[11px] uppercase tracking-[0.071em] text-ink-3">
                    {ageBandShort(b.age_band)}
                    {typeof b.delivery_count === "number" ? ` · ${b.delivery_count} balls` : ""}
                  </span>
                </span>
                <ArmBadge arm={b.bowling_arm} />
                {b.id === bowlerId ? <Check size={16} strokeWidth={1.5} className="text-ink-1" aria-label="Current" /> : <span className="w-4" />}
              </button>
            </li>
          ))
        )}
      </ul>
      <div className="flex flex-col border-t border-line-1 pt-2">
        <MenuRow icon={<Users size={16} strokeWidth={1.5} />} label="All bowlers" to={href.squad()} onClick={onPicked} />
        <MenuRow icon={<UserPlus size={16} strokeWidth={1.5} />} label="Add a bowler" onClick={onAdd} />
      </div>
      {withUtilities ? (
        <div className="flex flex-col border-t border-line-1 pt-2">
          {UTILITY_NAV.map((n) => (
            <MenuRow key={n.id} icon={<n.icon size={16} strokeWidth={1.5} />} label={n.label} to={n.href} onClick={onPicked} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Identity({ bowler, compact }: { bowler: BowlerSummary | null; compact?: boolean }) {
  if (!bowler)
    return (
      <>
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-line-2 text-ink-3">
          <UserPlus size={14} strokeWidth={1.5} aria-hidden />
        </span>
        {compact ? null : <span className="text-base text-ink-2">Add a bowler</span>}
      </>
    );
  return (
    <>
      <Avatar name={bowler.name} size="sm" decorative />
      {compact ? null : <span className="max-w-[160px] truncate text-base text-ink-1">{bowler.name}</span>}
    </>
  );
}

/**
 * Current-bowler switcher: a popover on desktop, a sheet on phones. `variant="avatar"` is the avatar-only
 * trigger (phone header, narrow desktop bars). The phone sheet also holds Help and Settings.
 */
export function BowlerSwitcher({ variant = "full" }: { variant?: "full" | "avatar" }) {
  const bp = useBreakpoint();
  const { bowler } = useCurrentBowler();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const sheetTrigger = useRef<HTMLButtonElement>(null);
  const label = bowler ? `Current bowler: ${bowler.name}. Switch bowler` : "Add a bowler";
  const compact = variant === "avatar";
  const triggerClass = cx(
    "inline-flex min-h-target min-w-target items-center justify-center gap-2 rounded-full py-0.5 pl-0.5 transition-colors duration-fast ease-std hover:bg-accent-soft",
    compact ? "pr-0.5" : "pr-2.5"
  );
  const add = () => {
    setSheetOpen(false);
    setMenuOpen(false);
    setAdding(true);
  };

  if (bp === "phone") {
    return (
      <>
        <button ref={sheetTrigger} type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={sheetOpen} className={triggerClass} onClick={() => setSheetOpen(true)}>
          <Identity bowler={bowler} compact />
        </button>
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Bowler" returnFocus={sheetTrigger}>
          <BowlerList onPicked={() => setSheetOpen(false)} onAdd={add} withUtilities />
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
            <Identity bowler={bowler} compact={compact} />
            {compact ? null : <ChevronDown size={14} strokeWidth={1.5} className="text-ink-3" aria-hidden />}
          </button>
        )}
      >
        <BowlerList onPicked={() => setMenuOpen(false)} onAdd={add} withUtilities={false} />
      </Popover>
      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
