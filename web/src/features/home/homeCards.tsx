/**
 * Home blocks, each composed from existing endpoints: library (newest balls), session summary, plan,
 * workload, progress and the overview's sample list.
 */
import { useMemo } from "react";
import { ArrowRight, CalendarDays, Camera, Crosshair, Film, Lightbulb, PlayCircle } from "lucide-react";
import { href } from "../../app/router";
import { api } from "../../lib/api";
import { formatCount, formatDate, formatDateLong, formatRelative, isoLocalDate } from "../../lib/format";
import { useReducedMotion } from "../../lib/media";
import { useDrills, useOverview } from "../../lib/queries";
import type {
  BallCard,
  CaptureCheck,
  DeliveryDetail,
  PlanResponse,
  ProgressResponse,
  ProgressSeries,
  WorkloadResponse,
} from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { ChangeBadge, LinkButton, MetricValue, Refusal, Skeleton, Tag, ViewQuality, cx } from "../../ui";
import { BallThumb, HeadlineRow, useMetricNames } from "../library/ballCards";

const GRADE_RANK: Record<string, number> = { clear: 0, fair: 1, rough: 2, unusable: 3 };

/** The clip to show in the hero: usable, best capture, most numbers, then newest. */
export function bestBall(balls: BallCard[]): BallCard | null {
  const usable = balls.filter((b) => b.usable);
  const pool = usable.length ? usable : balls;
  return [...pool].sort((a, b) => GRADE_RANK[a.grade] - GRADE_RANK[b.grade] || b.headline.length - a.headline.length || b.created_at.localeCompare(a.created_at))[0] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Hero: latest session
// ─────────────────────────────────────────────────────────────────────────────

export interface HeroProps {
  sessionId: string;
  title: string;
  date: string;
  balls: BallCard[];
  ballCount: number;
  focusText: string;
  focusHref: string | null;
}

export function LatestSessionHero({ sessionId, title, date, balls, ballCount, focusText, focusHref }: HeroProps) {
  const reduced = useReducedMotion();
  const names = useMetricNames();
  const best = bestBall(balls);
  const view = best?.view ?? balls[0]?.view;
  const key = best?.usable ? best.headline.slice(0, 2) : [];
  return (
    <section aria-labelledby="hero-title" className="card-surface grid overflow-hidden lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="relative aspect-video bg-surface-0 lg:aspect-auto lg:min-h-[400px]">
        {best ? (
          reduced ? (
            <BallThumb src={best.thumbnail_url} alt={`${best.label}, frame at release`} className="absolute inset-0" eager />
          ) : (
            <video
              key={best.id}
              className="absolute inset-0 h-full w-full object-cover"
              src={api.deliveries.videoUrl(best.id)}
              poster={best.thumbnail_url}
              muted
              playsInline
              loop
              autoPlay
              preload="metadata"
              aria-label={`${best.label}, muted loop`}
            />
          )
        ) : null}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-transparent lg:to-black/30" aria-hidden />
        {best ? (
          <a
            href={href.ball(best.id)}
            className="absolute bottom-3 left-3 inline-flex items-center gap-2 rounded-full bg-surface-0/80 px-3 py-1.5 text-sm text-ink-1 backdrop-blur hover:bg-surface-0"
          >
            <PlayCircle size={16} strokeWidth={1.75} aria-hidden />
            Best clip: {best.label}
          </a>
        ) : null}
      </div>
      <div className="flex flex-col gap-5 p-5 md:p-7">
        <div>
          <div className="text-label text-ink-3">Latest session</div>
          <h2 id="hero-title" className="mt-1 text-headline text-ink-1">
            {title || "Session"}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-base text-ink-3 tabular">
            <span>{formatDateLong(date)}</span>
            <span aria-hidden>·</span>
            <span>
              {ballCount} {ballCount === 1 ? "ball" : "balls"}
            </span>
            {view ? (
              <>
                <span aria-hidden>·</span>
                <span>{VIEW_LABEL[view]}</span>
              </>
            ) : null}
            {best ? <ViewQuality grade={best.grade} legend className="ml-1" /> : null}
          </p>
        </div>
        <div className="rounded-control border border-line-1 bg-surface-1 p-4">
          <div className="flex items-center gap-2 text-sm text-ink-3">
            <Crosshair size={16} strokeWidth={1.75} aria-hidden />
            The one focus
          </div>
          <p className="mt-1 text-lg text-ink-1">
            {focusHref ? (
              <a href={focusHref} className="hover:underline">
                {focusText}
              </a>
            ) : (
              focusText
            )}
          </p>
        </div>
        {key.length ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {key.map((h) => (
              <MetricValue key={h.key} metric={h} variant="tile" label={names(h.key, h.label)} />
            ))}
          </div>
        ) : best && !best.usable ? (
          <Refusal reason="The best clip in this session is not usable, so no numbers are shown." unlockSection="framing" />
        ) : null}
        <div className="mt-auto flex flex-wrap gap-2">
          <LinkButton href={href.session(sessionId)} variant="primary" iconAfter={<ArrowRight size={16} strokeWidth={2} />}>
            Open session
          </LinkButton>
          {best ? (
            <LinkButton href={href.ball(best.id)} variant="ghost">
              Open best clip
            </LinkButton>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export function HeroSkeleton() {
  return (
    <div className="card-surface grid overflow-hidden lg:grid-cols-[1.15fr_1fr]" aria-hidden>
      <div className="aspect-video bg-surface-3 lg:aspect-auto lg:min-h-[400px]" />
      <div className="flex flex-col gap-4 p-7">
        <Skeleton width={120} height={12} />
        <Skeleton width="70%" height={30} />
        <Skeleton width="50%" height={16} />
        <Skeleton height={80} />
        <Skeleton height={60} />
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// This week
// ─────────────────────────────────────────────────────────────────────────────

const WEEK_WORD: Record<string, { word: string; tone: "positive" | "warning" | "neutral" }> = {
  within: { word: "Within the guideline", tone: "positive" },
  over: { word: "Over the guideline", tone: "warning" },
  under: { word: "Below the suggested band", tone: "neutral" },
};

export function WeekCard({ workload, loading }: { workload: WorkloadResponse | undefined; loading: boolean }) {
  const days = useMemo(() => {
    const byDate = new Map((workload?.daily_series_28d ?? []).map((d) => [d.date, d.balls]));
    const end = workload?.as_of ? new Date(`${workload.as_of.slice(0, 10)}T12:00:00`) : new Date();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(end);
      d.setDate(end.getDate() - (6 - i));
      const iso = isoLocalDate(d);
      return { iso, label: d.toLocaleDateString("en-GB", { weekday: "narrow" }), balls: byDate.get(iso) ?? 0 };
    });
  }, [workload]);
  const max = Math.max(1, ...days.map((d) => d.balls));
  const status = workload ? WEEK_WORD[workload.week_status] : undefined;
  const c = workload?.counts;

  return (
    <section aria-labelledby="week-title" className="card-surface flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 id="week-title" className="text-lg text-ink-1">
          This week
        </h2>
        {status ? <Tag tone={status.tone}>{status.word}</Tag> : null}
      </div>
      {loading || !workload || !c ? (
        <Skeleton lines={3} />
      ) : (
        <>
          {workload.pain_reported ? (
            <div className="rounded-control border border-warning/40 bg-warning/10 p-3 text-sm text-ink-1" role="note">
              <p className="font-medium">Pain was reported this week.</p>
              {workload.referral_text ? <p className="mt-1 text-ink-2">{workload.referral_text}</p> : null}
            </div>
          ) : null}
          <div className="flex items-end gap-6">
            <div>
              <div className="text-display text-ink-1 tabular">{formatCount(c.balls_7d)}</div>
              <div className="text-sm text-ink-3">balls in 7 days</div>
            </div>
            <div className="pb-1">
              <div className="text-title text-ink-1 tabular">
                {c.bowling_days_7d}
                {workload.max_days_per_week ? <span className="text-ink-3"> of {workload.max_days_per_week}</span> : null}
              </div>
              <div className="text-sm text-ink-3">bowling days</div>
            </div>
            <div className="pb-1">
              <div className="text-title text-ink-1 tabular">{c.rest_days_7d}</div>
              <div className="text-sm text-ink-3">rest days</div>
            </div>
          </div>
          <div className="flex h-16 items-end gap-1.5" role="img" aria-label={`Balls per day: ${days.map((d) => `${d.iso} ${d.balls}`).join(", ")}`}>
            {days.map((d) => (
              <div key={d.iso} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex w-full flex-1 items-end">
                  {d.balls > 0 ? (
                    <div className="w-full rounded-t-[3px] bg-ink-2" style={{ height: `${Math.max(8, (d.balls / max) * 100)}%` }} title={`${d.balls} balls`} />
                  ) : (
                    <div className="h-1 w-full rounded-full bg-line-2" title="Rest day" />
                  )}
                </div>
                <span className="text-caption text-ink-3" aria-hidden>
                  {d.label}
                </span>
              </div>
            ))}
          </div>
          <p className="text-sm text-ink-3">
            {workload.weekly_band ? `${workload.weekly_band.label_plain}. ` : ""}
            {workload.week_note}
          </p>
          <p className="text-caption text-ink-3">Guidance for {workload.effective_age_band_label.toLowerCase()}.</p>
        </>
      )}
      <div className="mt-auto flex gap-2">
        <LinkButton href={href.workload()} variant="ghost" size="sm" iconAfter={<ArrowRight size={14} strokeWidth={2} />}>
          Workload
        </LinkButton>
        <LinkButton href={href.workload({ log: true })} variant="ghost" size="sm">
          Log balls
        </LinkButton>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Your focus
// ─────────────────────────────────────────────────────────────────────────────

export function FocusCard({ plan, loading }: { plan: PlanResponse | undefined; loading: boolean }) {
  const names = useMetricNames();
  const drills = useDrills();
  const focus = plan?.focus ?? null;
  const assigned = (plan?.drills ?? []).map((d) => drills.data?.find((x) => x.id === d.drill_id)).filter(Boolean);
  const overdue = focus?.retest_due ? focus.retest_due < isoLocalDate() : false;
  return (
    <section aria-labelledby="focus-title" className="card-surface flex flex-col gap-4 p-5">
      <h2 id="focus-title" className="text-lg text-ink-1">
        Your focus
      </h2>
      {loading ? (
        <Skeleton lines={3} />
      ) : focus ? (
        <>
          <div>
            <p className="text-title text-ink-1">{names(focus.metric_key)}</p>
            <p className="mt-1 text-sm text-ink-3">Set {formatRelative(focus.set_at)}</p>
          </div>
          {assigned.length ? (
            <ul className="flex flex-col gap-2">
              {assigned.slice(0, 2).map((d) => (
                <li key={d!.id}>
                  <a href={href.train({ drill: d!.id })} className="flex items-center justify-between gap-2 rounded-control border border-line-1 px-3 py-2 text-base text-ink-1 hover:border-line-3">
                    <span className="truncate">{d!.title}</span>
                    <span className="shrink-0 text-caption text-ink-3">Level {d!.level}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">No drill assigned yet.</p>
          )}
          {focus.retest_due ? (
            <p className={cx("flex items-center gap-2 text-sm", overdue ? "text-warning" : "text-ink-2")}>
              <CalendarDays size={16} strokeWidth={1.75} aria-hidden />
              {overdue ? `Retest was due ${formatDate(focus.retest_due)}` : `Retest due ${formatDate(focus.retest_due)}`}
            </p>
          ) : null}
          {plan?.retest ? (
            <div className="flex items-center gap-2 text-sm text-ink-3">
              Last retest <ChangeBadge change={plan.retest.change} unit="" size="sm" />
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-base text-ink-2">No focus set. A focus comes only from a measured number whose range clears a sourced threshold, so it can take a few clear balls.</p>
      )}
      <div className="mt-auto">
        <LinkButton href={href.train()} variant="ghost" size="sm" iconAfter={<ArrowRight size={14} strokeWidth={2} />}>
          {focus ? "Train" : "Open Train"}
        </LinkButton>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Recent balls carousel
// ─────────────────────────────────────────────────────────────────────────────

export function RecentCarousel({ balls }: { balls: BallCard[] }) {
  const names = useMetricNames();
  return (
    <ul className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 scrollbar-none md:mx-0 md:px-0" aria-label="Recent balls">
      {balls.map((b, i) => (
        <li key={b.id} className="w-[220px] shrink-0 snap-start">
          <a href={href.ball(b.id)} className="card-surface group flex h-full flex-col overflow-hidden transition-colors duration-fast ease-std hover:border-line-3">
            <div className="relative">
              <BallThumb src={b.thumbnail_url} alt={`${b.label}, frame at release`} className="aspect-[4/3] w-full" eager={i < 4} />
              <span className="absolute right-2 top-2 rounded-full bg-surface-0/80 px-2 py-1 backdrop-blur">
                <ViewQuality grade={b.grade} />
              </span>
            </div>
            <div className="flex flex-1 flex-col gap-2 p-3">
              <div>
                <div className="truncate text-base font-medium text-ink-1">{b.label}</div>
                <div className="text-caption text-ink-3">{formatRelative(b.created_at)}</div>
              </div>
              {b.usable && b.headline.length ? (
                <div className="mt-auto flex flex-col gap-1.5">
                  {b.headline.slice(0, 2).map((h) => (
                    <HeadlineRow key={h.key} metric={h} name={names(h.key, h.label)} dense />
                  ))}
                </div>
              ) : (
                <p className="mt-auto text-caption text-ink-3">{b.usable ? "No numbers from this view yet." : "Clip not usable."}</p>
              )}
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Baseline tiles
// ─────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;

interface BaselineTile {
  series: ProgressSeries;
  latest: { value: number; ci_low: number; ci_high: number; created_at: string; view: string };
  baseline: { value: number; ci_low: number; ci_high: number; n: number } | null;
}

/**
 * The latest ball against the bowler's own previous 30 days, same view only. The baseline is the mean
 * of those balls with its standard error (the larger of the ball-to-ball and the measurement error).
 */
export function baselineTiles(progress: ProgressResponse | undefined, max = 4): BaselineTile[] {
  if (!progress) return [];
  const out: BaselineTile[] = [];
  for (const s of progress.series) {
    if (!s.eligible) continue;
    const pts = s.points.filter((p) => p.value !== null && p.ci_low !== null && p.ci_high !== null);
    if (!pts.length) continue;
    const [first, ...rest] = pts; // newest first
    const t0 = new Date(first.created_at).getTime();
    const prev = rest.filter((p) => p.view === first.view && t0 - new Date(p.created_at).getTime() <= 30 * DAY);
    let baseline: BaselineTile["baseline"] = null;
    if (prev.length >= 2) {
      const vals = prev.map((p) => p.value!);
      const n = vals.length;
      const mean = vals.reduce((a, b) => a + b, 0) / n;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
      const meas = Math.sqrt(prev.reduce((a, p) => a + ((p.ci_high! - p.ci_low!) / 3.92) ** 2, 0)) / n;
      const se = Math.max(sd / Math.sqrt(n), meas);
      baseline = { value: mean, ci_low: mean - 1.96 * se, ci_high: mean + 1.96 * se, n };
    }
    out.push({ series: s, latest: { value: first.value!, ci_low: first.ci_low!, ci_high: first.ci_high!, created_at: first.created_at, view: first.view }, baseline });
  }
  // Metrics with a baseline first, then the most measured.
  return out.sort((a, b) => Number(!!b.baseline) - Number(!!a.baseline) || b.series.points.length - a.series.points.length).slice(0, max);
}

export function BaselineTiles({ tiles }: { tiles: BaselineTile[] }) {
  const names = useMetricNames();
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.series.metric_key} className="card-surface flex flex-col gap-3 p-4">
          <MetricValue
            variant="tile"
            label={<a href={href.progress({ metric: t.series.metric_key })} className="hover:underline">{names(t.series.metric_key, t.series.label)}</a>}
            metric={{ ...t.latest, unit: t.series.unit }}
            countUp={false}
          />
          <div className="mt-auto flex flex-col gap-1">
            <ChangeBadge current={t.latest} previous={t.baseline} unit={t.series.unit} size="sm" className="self-start" />
            <p className="text-caption text-ink-3">
              {t.baseline
                ? `Latest ball against your previous 30 days (${t.baseline.n} balls, ${VIEW_LABEL[t.latest.view as keyof typeof VIEW_LABEL] ?? t.latest.view})`
                : `Needs two more ${VIEW_LABEL[t.latest.view as keyof typeof VIEW_LABEL] ?? ""} balls in the 30 days before`}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Film better
// ─────────────────────────────────────────────────────────────────────────────

export interface FilmTip {
  title: string;
  body: string;
  section: "side_on" | "behind" | "front_on" | "dual" | "fps" | "calibration" | "framing" | "lighting";
}

function sectionFor(text: string): FilmTip["section"] {
  const t = text.toLowerCase();
  if (/fps|frame rate|slow motion|slow-mo/.test(t)) return "fps";
  if (/stump|crease|calibrat/.test(t)) return "calibration";
  if (/behind|rear/.test(t)) return "behind";
  if (/light|dark|shadow|blur/.test(t)) return "lighting";
  if (/side-on|side on/.test(t)) return "side_on";
  return "framing";
}

/** One tip from the latest ball's capture check (failed or warned checks first), else its capture notes. */
export function filmTip(detail: DeliveryDetail | undefined): FilmTip | null {
  if (!detail) return null;
  const cc: CaptureCheck | null | undefined = detail.fact_sheet?.capture_check;
  const check = cc?.checks.find((c) => c.status === "fail" && c.fix) ?? cc?.checks.find((c) => c.status === "warn" && c.fix);
  if (check?.fix) return { title: check.label, body: check.fix, section: sectionFor(`${check.label} ${check.fix}`) };
  const unlock = cc?.unlocks[0];
  if (unlock) return { title: unlock.label, body: unlock.how, section: sectionFor(unlock.how) };
  const tip = detail.story?.capture.next_clip_tip;
  if (tip) return { title: "Next clip", body: tip, section: sectionFor(tip) };
  const up = detail.fact_sheet?.capture_upgrades[0];
  if (up) return { title: up.title, body: up.actionable_recommendation, section: sectionFor(`${up.title} ${up.actionable_recommendation}`) };
  return null;
}

export function FilmBetterCard({ tip, label }: { tip: FilmTip | null; label: string | null }) {
  return (
    <section aria-labelledby="film-title" className="card-surface flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-accent-line">
          <Lightbulb size={16} strokeWidth={1.75} aria-hidden />
        </span>
        <h2 id="film-title" className="text-lg text-ink-1">
          Film better
        </h2>
      </div>
      {tip ? (
        <>
          <p className="text-base font-medium text-ink-1">{tip.title}</p>
          <p className="text-base text-ink-2">{tip.body}</p>
          {label ? <p className="text-caption text-ink-3">From the capture check on {label}.</p> : null}
        </>
      ) : (
        <p className="text-base text-ink-2">The latest clip passed every capture check. Keep the same setup so balls stay comparable.</p>
      )}
      <div className="mt-auto">
        <LinkButton href={href.filmGuide(tip?.section)} variant="ghost" size="sm" icon={<Camera size={14} strokeWidth={1.75} />}>
          Film guide
        </LinkButton>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Samples
// ─────────────────────────────────────────────────────────────────────────────

export function SamplesRow({ title = "Sample balls", description, onPick }: { title?: string; description?: string; onPick?: () => void }) {
  const overview = useOverview();
  const samples = overview.data?.samples ?? [];
  if (overview.isLoading) {
    return (
      <div className="flex gap-3 overflow-hidden" aria-hidden>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} width={200} height={190} className="shrink-0 rounded-card" />
        ))}
      </div>
    );
  }
  if (!samples.length) return null;
  return (
    <section aria-labelledby="samples-title" className="flex flex-col gap-3">
      <div>
        <h2 id="samples-title" className="text-title text-ink-1">
          {title}
        </h2>
        {description ? <p className="mt-1 text-base text-ink-3">{description}</p> : null}
      </div>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 scrollbar-none md:mx-0 md:px-0">
        {samples.map((s) => (
          <li key={s.delivery_id} className="w-[200px] shrink-0 snap-start">
            <a href={href.ball(s.delivery_id)} onClick={onPick} className="card-surface flex h-full flex-col overflow-hidden hover:border-line-3">
              <div className="relative">
                <BallThumb src={s.thumbnail_url ?? api.deliveries.thumbUrl(s.delivery_id)} alt={`${s.title}, frame at release`} className="aspect-[4/3] w-full" />
                <span className="absolute left-2 top-2 rounded-chip border border-dashed border-line-3 bg-surface-0/85 px-2 py-0.5 text-caption font-medium text-ink-1 backdrop-blur">
                  Sample
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-1 p-3">
                <span className="line-clamp-2 text-sm font-medium text-ink-1">{s.title.replace(/^Sample:\s*/i, "")}</span>
                <span className="mt-auto inline-flex items-center gap-1 text-caption text-ink-3">
                  <Film size={12} strokeWidth={1.75} aria-hidden />
                  {s.kind === "real" ? "Real clip" : "Synthetic"}
                </span>
              </div>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
