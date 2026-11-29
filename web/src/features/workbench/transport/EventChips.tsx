import { ChevronDown } from "lucide-react";
import { usePlayback } from "../../../lib/playback";
import { formatSignedMs } from "../../../lib/format";
import { EVENT_ORDER, eventChip, eventLabel } from "../../../lib/vocabulary";
import type { EventKey } from "../../../lib/types";
import { Button, Menu, cx } from "../../../ui";

/** Event chips: plain names (acronyms in research view). The chip at the playhead is marked current. */
export function EventChips({ research, className, size = "md" }: { research: boolean; className?: string; size?: "sm" | "md" }) {
  const { frame, events, seekToEvent } = usePlayback();
  return (
    <div role="group" aria-label="Jump to an event" className={cx("flex min-w-0 items-center gap-1.5", className)}>
      {EVENT_ORDER.map((key: EventKey) => {
        const f = events[key];
        const has = typeof f === "number";
        const current = has && f === frame;
        return (
          <button
            key={key}
            type="button"
            disabled={!has}
            aria-current={current ? "true" : undefined}
            title={has ? `Jump to ${eventLabel(key, research)}` : `${eventLabel(key, research, true)} was not detected in this clip`}
            onClick={() => seekToEvent(key)}
            className={cx(
              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 font-medium transition-colors duration-fast ease-std",
              "min-h-target disabled:cursor-not-allowed disabled:opacity-40",
              size === "sm" ? "h-8 px-2.5 text-sm" : "h-8 text-sm",
              current
                ? "border-accent-line/60 bg-accent-soft text-accent-line"
                : "border-line-2 bg-surface-3 text-ink-2 hover:border-line-3 hover:text-ink-1"
            )}
          >
            <span aria-hidden className={cx("h-2 w-2 rotate-45 rounded-[1px]", current ? "bg-accent" : "bg-ink-3")} />
            {eventChip(key, research)}
          </button>
        );
      })}
    </div>
  );
}

/** Compact form of the event chips for narrow transports: one menu with every event and its time from release. */
export function EventMenu({ research }: { research: boolean }) {
  const { frame, events, seekToEvent, frameTimeMs } = usePlayback();
  const current = EVENT_ORDER.find((k) => events[k] === frame) ?? null;
  const br = events.br;
  return (
    <Menu
      label="Jump to an event"
      placement="top-start"
      trigger={(p) => (
        <Button {...p} size="sm" variant={current ? "secondary" : "ghost"} iconAfter={<ChevronDown size={14} strokeWidth={1.75} />} className={current ? "text-accent-line" : undefined}>
          <span aria-hidden className={cx("h-2 w-2 rotate-45 rounded-[1px]", current ? "bg-accent" : "bg-ink-3")} />
          {current ? eventChip(current, research) : "Events"}
        </Button>
      )}
      items={EVENT_ORDER.map((k) => {
        const f = events[k];
        const has = typeof f === "number";
        return {
          id: k,
          label: eventLabel(k, research, true),
          checked: current === k,
          disabled: !has,
          hint: has
            ? research
              ? `frame ${f}`
              : typeof br === "number" && k !== "br"
                ? `${formatSignedMs(frameTimeMs(f) - frameTimeMs(br))}`
                : undefined
            : "not detected",
          onSelect: () => seekToEvent(k),
        };
      })}
    />
  );
}
