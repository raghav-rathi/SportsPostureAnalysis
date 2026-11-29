/**
 * Ball card pieces shared by Balls, Session and Home: the cropped release thumbnail, the headline numbers
 * with their ranges (Home), and the ball card itself: thumbnail, title, stamp line, view quality, one headline.
 */
import { useCallback, useId, useMemo, useState, type ReactNode } from "react";
import { ImageOff } from "lucide-react";
import { href } from "../../app/router";
import { formatDate, formatTime, useFormat } from "../../lib/format";
import { useDictionary } from "../../lib/queries";
import type { BallCard, BallView, HeadlineMetric } from "../../lib/types";
import { Tag, ViewQuality, cx } from "../../ui";

/** Plain metric names from the dictionary, falling back to the server label. */
export function useMetricNames(): (key: string, fallback?: string) => string {
  const dict = useDictionary();
  const map = useMemo(() => new Map((dict.data ?? []).map((e) => [e.key, e.plain_label || e.label])), [dict.data]);
  return useCallback((key: string, fallback?: string) => map.get(key) ?? fallback ?? key.replace(/_/g, " "), [map]);
}

export const DELIVERY_TYPE_LABEL: Record<string, string> = {
  stock: "Stock ball",
  bouncer: "Bouncer",
  yorker: "Yorker",
  slower: "Slower ball",
  other: "Other",
};
export const CONTEXT_LABEL: Record<string, string> = { nets: "Nets", match: "Match" };

/** Short camera words for mono stamp lines. */
export const VIEW_STAMP: Record<BallView, string> = {
  side_on: "Side-on",
  behind: "Behind",
  front_on: "Front-on",
  oblique: "Angled",
  fused: "Two phones",
  unknown: "Unknown view",
};

/**
 * The bowler-cropped frame at release, with a quiet fallback when the frame cannot be drawn. The source is a
 * portrait crop, so a wide tile keeps the upper part: the raised arm, the head and the trunk.
 */
export function BallThumb({ src, alt, className, eager }: { src: string | null | undefined; alt: string; className?: string; eager?: boolean }) {
  const [state, setState] = useState<"loading" | "ok" | "error">(src ? "loading" : "error");
  return (
    <div className={cx("relative overflow-hidden bg-surface-4", className)}>
      {src && state !== "error" ? (
        <img
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onLoad={() => setState("ok")}
          onError={() => setState("error")}
          className={cx("h-full w-full object-cover object-[50%_12%] transition-opacity duration-base ease-std", state === "ok" ? "opacity-100" : "opacity-0")}
        />
      ) : null}
      {state === "error" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-ink-4">
          <ImageOff size={20} strokeWidth={1.5} aria-hidden />
          <span className="text-caption">No frame</span>
        </div>
      ) : null}
    </div>
  );
}

/** One headline number: plain name, value and its range. Without a range it says so instead of a bare number. */
export function HeadlineRow({ metric, name, dense }: { metric: HeadlineMetric; name: string; dense?: boolean }) {
  const fmt = useFormat();
  const text = fmt.metric(metric);
  return (
    <div className="min-w-0">
      <div className="truncate text-caption text-ink-3" title={name}>
        {name}
      </div>
      {text ? (
        <div className={cx("flex flex-wrap items-baseline gap-x-1.5 tabular", dense ? "text-sm" : "text-base")}>
          <span className="font-book text-ink-1">{text.primary}</span>
          {text.secondary ? <span className="text-caption text-ink-2">{text.secondary}</span> : null}
        </div>
      ) : (
        <div className="text-caption text-ink-3">No range, not shown</div>
      )}
    </div>
  );
}

/** The one sentence a card shows: the backend's top takeaway, or why the clip could not be used. */
export function ballHeadline(card: BallCard): string {
  if (!card.usable) return card.refusal?.message || card.unusable_reason || card.top_takeaway_title || "This clip could not be analysed.";
  return card.top_takeaway_title || "Open the ball to see what the camera could measure.";
}

export interface BallCardViewProps {
  card: BallCard;
  /** Select mode: the card toggles its tick box instead of opening the ball. */
  selecting?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Leading label such as "Ball 3" in a session. */
  order?: number;
  eager?: boolean;
  className?: string;
}

/**
 * Ball card: release frame (16:9), title on one line, one mono stamp line, the view-quality bars and one
 * headline. The whole card opens the ball; in select mode it toggles the tick box.
 */
export function BallCardView({ card, selecting = false, selected = false, onSelectedChange, order, eager, className }: BallCardViewProps) {
  const id = useId();
  const title = order ? `Ball ${order}` : card.label;
  // Inside a session every ball shares the day, so the stamp shows the time instead.
  const stampDate = order ? formatTime(card.created_at) : formatDate(card.created_at);
  const stampView = [VIEW_STAMP[card.view] ?? card.view, card.fps ? `${Math.round(card.fps)} fps` : null].filter(Boolean).join(" · ");
  const overlay = "outline-none after:absolute after:inset-0 after:z-10 after:rounded-card after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-focus";
  return (
    <article className={cx("group relative flex min-w-0 flex-col gap-3", className)}>
      <div className={cx("relative overflow-hidden rounded-card transition-shadow duration-fast ease-std", selected ? "ring-2 ring-ink-1" : "shadow-card group-hover:shadow-hover")}>
        <BallThumb src={card.thumbnail_url} alt={`${card.label}, frame at release`} className="aspect-video w-full" eager={eager} />
        {card.is_sample ? (
          <Tag tone="sample" className="absolute right-2 top-2 bg-surface-2">
            Sample
          </Tag>
        ) : null}
        {selecting ? (
          <span
            aria-hidden
            className={cx(
              "absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-[4px] border",
              selected ? "border-ink-1 bg-ink-1 text-accent-ink" : "border-line-3 bg-surface-2"
            )}
          >
            {selected ? (
              <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.75">
                <path d="M2.5 6.2l2.3 2.3 4.7-5" />
              </svg>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="truncate text-base font-medium text-ink-1" title={order ? `${title}: ${card.label}` : card.label}>
          {selecting ? (
            <label htmlFor={id} className={cx("cursor-pointer", overlay)}>
              {title}
            </label>
          ) : (
            <a href={href.ball(card.id)} className={overlay}>
              {title}
            </a>
          )}
        </h3>
        {selecting ? (
          <input id={id} type="checkbox" className="sr-only" checked={selected} onChange={(e) => onSelectedChange?.(e.target.checked)} aria-label={`Select ${card.label}`} />
        ) : null}
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="truncate text-label text-ink-3" title={`${stampDate} · ${stampView}`}>
            {/* On a phone the two-column card drops the date first so the camera and frame rate stay readable. */}
            <span className="hidden sm:inline">{stampDate} · </span>
            {stampView}
          </span>
          <ViewQuality grade={card.grade} showWord={false} className="relative z-20 shrink-0" legend />
        </div>
        <p className={cx("line-clamp-2 text-sm", card.usable ? "text-ink-2" : "text-ink-3")}>{ballHeadline(card)}</p>
      </div>
    </article>
  );
}

/** Grid that fits as many cards as there is room for (two on a phone). */
export function BallGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-[repeat(auto-fill,minmax(232px,1fr))] sm:gap-x-6", className)}>{children}</div>;
}

/** One row of cards that scrolls sideways (a session's balls). */
export function BallRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("-mx-gutter overflow-x-auto px-gutter pb-2 scrollbar-none md:mx-0 md:px-0", className)}>
      <div className="grid auto-cols-[208px] grid-flow-col gap-x-4 sm:auto-cols-[248px] sm:gap-x-6">{children}</div>
    </div>
  );
}

export function BallCardSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      <div className="aspect-video w-full rounded-card bg-surface-4" />
      <span className="block h-4 w-3/4 rounded-chip bg-surface-4" />
      <span className="block h-3 w-1/2 rounded-chip bg-surface-4" />
    </div>
  );
}
