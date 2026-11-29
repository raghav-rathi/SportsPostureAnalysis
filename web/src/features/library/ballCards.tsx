/**
 * Ball card pieces shared by Library, Session and Home: the cropped release thumbnail, the headline
 * numbers with their ranges, and the selectable card itself.
 */
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Gauge, ImageOff } from "lucide-react";
import { href } from "../../app/router";
import { formatDateTime, useFormat } from "../../lib/format";
import { useDictionary } from "../../lib/queries";
import type { BallCard, HeadlineMetric } from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Checkbox, Tag, ViewQuality, cx } from "../../ui";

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

/** The bowler-cropped frame at release, with a quiet fallback when the frame cannot be drawn. */
export function BallThumb({ src, alt, className, eager }: { src: string | null | undefined; alt: string; className?: string; eager?: boolean }) {
  const [state, setState] = useState<"loading" | "ok" | "error">(src ? "loading" : "error");
  return (
    <div className={cx("relative overflow-hidden bg-surface-3", className)}>
      {src && state !== "error" ? (
        <img
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onLoad={() => setState("ok")}
          onError={() => setState("error")}
          className={cx("h-full w-full object-cover transition-opacity duration-base ease-std", state === "ok" ? "opacity-100" : "opacity-0")}
        />
      ) : null}
      {state === "error" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-ink-4">
          <ImageOff size={20} strokeWidth={1.75} aria-hidden />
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
          <span className="font-semibold text-ink-1">{text.primary}</span>
          {text.secondary ? <span className="text-caption text-ink-2">{text.secondary}</span> : null}
        </div>
      ) : (
        <div className="text-caption text-ink-3">No range, not shown</div>
      )}
    </div>
  );
}

/** Measured ball speed with its range (only when the ball analysis measured it). */
export function SpeedChip({ speed, className }: { speed: NonNullable<BallCard["speed_kmh"]>; className?: string }) {
  const fmt = useFormat();
  const text = fmt.metric({ ...speed, unit: "km/h" });
  if (!text) return null;
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full bg-surface-0/80 px-2 py-0.5 text-caption text-ink-1 backdrop-blur tabular", className)} title={text.sentence}>
      <Gauge size={12} strokeWidth={2} aria-hidden />
      <span className="font-semibold">{text.primary}</span>
      {text.secondary ? <span className="text-ink-2">{text.secondary}</span> : null}
    </span>
  );
}

export function BallTagChips({ card }: { card: BallCard }) {
  const chips: ReactNode[] = [];
  if (card.is_sample) chips.push(<Tag key="s" tone="sample">Sample</Tag>);
  if (card.tags?.delivery_type) chips.push(<Tag key="t">{DELIVERY_TYPE_LABEL[card.tags.delivery_type]}</Tag>);
  if (card.tags?.context) chips.push(<Tag key="c">{CONTEXT_LABEL[card.tags.context]}</Tag>);
  if (!chips.length) return null;
  return <div className="flex flex-wrap gap-1">{chips}</div>;
}

export interface BallCardViewProps {
  card: BallCard;
  selectable?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Leading label such as "Ball 3" in a session grid. */
  order?: number;
  eager?: boolean;
  /** Some card is selected: keep every checkbox visible. */
  selectionActive?: boolean;
}

/**
 * Library card: real release frame, label, time, tags, the view quality glyph with its legend, two key
 * numbers with ranges and speed when measured. The whole card opens the ball; the checkbox selects it.
 */
export function BallCardView({ card, selectable, selected = false, onSelectedChange, order, eager, selectionActive }: BallCardViewProps) {
  const names = useMetricNames();
  const title = order ? `Ball ${order}` : card.label;
  const headline = card.usable ? card.headline.slice(0, 2) : [];
  return (
    <article
      className={cx(
        "card-surface group relative flex min-w-0 flex-col overflow-hidden transition-[border-color,box-shadow] duration-fast ease-std",
        selected ? "border-accent-line ring-1 ring-accent-line" : "hover:border-line-3 focus-within:border-line-3"
      )}
    >
      <div className="relative">
        <BallThumb src={card.thumbnail_url} alt={`${card.label}, frame at release`} className="aspect-[4/5] w-full" eager={eager} />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/55 to-transparent" aria-hidden />
        <div className="absolute right-2 top-2 z-20 rounded-full bg-surface-0/80 px-2 py-1 backdrop-blur">
          <ViewQuality grade={card.grade} legend />
        </div>
        {card.speed_kmh ? <SpeedChip speed={card.speed_kmh} className="absolute bottom-2 left-2 z-10" /> : null}
        {selectable ? (
          <div
            className={cx(
              "absolute left-1.5 top-0.5 z-20 rounded-control px-1.5 transition-opacity duration-fast",
              selected || selectionActive
                ? "opacity-100"
                : "[@media(pointer:fine)]:opacity-0 [@media(pointer:fine)]:group-hover:opacity-100 [@media(pointer:fine)]:group-focus-within:opacity-100"
            )}
          >
            <Checkbox label={`Select ${card.label}`} hideLabel checked={selected} onChange={(v) => onSelectedChange?.(v)} />
          </div>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-base font-medium text-ink-1">
            <a href={href.ball(card.id)} className="outline-none after:absolute after:inset-0 after:z-10 after:rounded-card focus-visible:after:ring-2 focus-visible:after:ring-focus">
              {title}
            </a>
          </h3>
          <p className="mt-0.5 truncate text-caption text-ink-3">
            {order ? `${card.label} · ` : ""}
            {formatDateTime(card.created_at)} · {VIEW_LABEL[card.view] ?? card.view}
          </p>
        </div>
        <BallTagChips card={card} />
        {card.usable ? (
          headline.length ? (
            <div className="mt-auto grid gap-2 border-t border-line-1 pt-2">
              {headline.map((h) => (
                <HeadlineRow key={h.key} metric={h} name={names(h.key, h.label)} dense />
              ))}
            </div>
          ) : (
            <p className="mt-auto border-t border-line-1 pt-2 text-caption text-ink-3">No numbers this view can measure yet.</p>
          )
        ) : (
          <div className="mt-auto border-t border-line-1 pt-2 text-caption">
            <p className="text-ink-2">{card.refusal?.message || card.unusable_reason || "Clip not usable, so no numbers are shown."}</p>
            {card.refusal?.hint ? <p className="mt-1 text-ink-3">{card.refusal.hint}</p> : null}
          </div>
        )}
      </div>
    </article>
  );
}

/** Grid that fits as many cards as there is room for (two on a phone). */
export function BallGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(208px,1fr))] sm:gap-4", className)}>{children}</div>;
}

export function BallCardSkeleton() {
  return (
    <div className="card-surface overflow-hidden" aria-hidden>
      <div className="aspect-[4/5] w-full bg-surface-3" />
      <div className="flex flex-col gap-2 p-3">
        <span className="block h-4 w-3/4 rounded-chip bg-surface-3" />
        <span className="block h-3 w-1/2 rounded-chip bg-surface-3" />
        <span className="mt-2 block h-8 w-full rounded-chip bg-surface-3" />
      </div>
    </div>
  );
}
