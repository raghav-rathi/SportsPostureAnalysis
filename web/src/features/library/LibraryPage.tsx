import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, ListChecks, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, setQuery, useLocation } from "../../app/router";
import { formatCount, formatDateLong } from "../../lib/format";
import { useBowlers } from "../../lib/queries";
import type { BallCard, BallView, CaptureCheckGrade, LibraryQuery, LibrarySession, LibrarySort } from "../../lib/types";
import { GRADE_LABEL, viewTitle } from "../../lib/vocabulary";
import { Button, Checkbox, ErrorState, Input, LinkButton, Menu, Popover, Select, Spinner, Tag, type MenuItem } from "../../ui";
import { SelectionBar, useBallSelection } from "./BallActions";
import { BallCardSkeleton, BallCardView, BallGrid, BallRow, CONTEXT_LABEL, DELIVERY_TYPE_LABEL, VIEW_STAMP } from "./ballCards";
import { useInfiniteSentinel, useLibraryPages } from "./useLibraryPages";

const VIEWS: BallView[] = ["side_on", "behind", "front_on", "oblique", "fused"];
const GRADES: CaptureCheckGrade[] = ["clear", "fair", "rough", "unusable"];
const TAGS = [...Object.keys(DELIVERY_TYPE_LABEL), ...Object.keys(CONTEXT_LABEL)] as NonNullable<LibraryQuery["tag"]>[];
const TAG_LABEL: Record<string, string> = { ...DELIVERY_TYPE_LABEL, ...CONTEXT_LABEL };
const DATES = ["7", "30", "90", "365"] as const;
const DATE_LABEL: Record<string, string> = { "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days", "365": "Last 12 months" };
const SORT_LABEL: Record<LibrarySort, string> = { newest: "Newest first", oldest: "Oldest first", grade: "Best capture first" };

function pick<T extends string>(raw: string | null, allowed: readonly T[]): T | null {
  return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
}

interface Filters {
  view: "sessions" | "balls";
  q: string;
  bowler: string | null;
  camera: BallView | null;
  grade: CaptureCheckGrade | null;
  tag: LibraryQuery["tag"];
  speed: boolean;
  date: (typeof DATES)[number] | null;
  sort: LibrarySort;
  session: string | null;
  samples: boolean;
}

function useFilters(): Filters {
  const { query } = useLocation();
  return {
    view: query.get("view") === "balls" ? "balls" : "sessions",
    q: query.get("q") ?? "",
    bowler: query.get("bowler"),
    camera: pick(query.get("camera"), VIEWS),
    grade: pick(query.get("grade"), GRADES),
    tag: pick(query.get("tag"), TAGS),
    speed: query.get("speed") === "1",
    date: pick(query.get("date"), DATES),
    sort: pick(query.get("sort"), ["newest", "oldest", "grade"] as const) ?? "newest",
    session: query.get("session"),
    samples: query.get("samples") !== "0",
  };
}

/** Filters inside the Filter popover (search and sort have their own controls). */
const CLEARED = { bowler: null, camera: null, grade: null, tag: null, speed: null, date: null, session: null, samples: null };

export default function LibraryPage() {
  const f = useFilters();
  usePageMeta({
    title: "Balls",
    description: f.view === "sessions" ? "Every ball you have analysed, grouped by the session it was filmed in." : "Every ball you have analysed, newest first.",
  });
  const bowlers = useBowlers();
  const bowlerList = useMemo(() => bowlers.data ?? [], [bowlers.data]);
  const bowlerName = useMemo(() => new Map(bowlerList.map((b) => [b.id, b.name])), [bowlerList]);

  // Search writes to the URL after a short pause. The URL holds the trimmed text, so a trailing space the user
  // is still typing is kept in the input.
  const [search, setSearch] = useState(f.q);
  useEffect(() => setSearch((cur) => (cur.trim() === f.q ? cur : f.q)), [f.q]);
  useEffect(() => {
    if (search.trim() === f.q) return;
    const t = window.setTimeout(() => setQuery({ q: search.trim() || null }), 250);
    return () => window.clearTimeout(t);
  }, [search, f.q]);

  const query = useMemo<Omit<LibraryQuery, "cursor" | "limit">>(
    () => ({
      q: f.q || null,
      bowler_id: f.bowler,
      view: f.camera,
      grade: f.grade,
      tag: f.tag,
      has_speed: f.speed || null,
      sort: f.sort,
      session_id: f.session,
      include_samples: f.samples,
    }),
    [f.q, f.bowler, f.camera, f.grade, f.tag, f.speed, f.sort, f.session, f.samples]
  );
  const pages = useLibraryPages(query);

  const cutoff = f.date ? Date.now() - Number(f.date) * 86_400_000 : null;
  const all = useMemo(() => pages.data?.pages.flatMap((p) => p.items) ?? [], [pages.data]);
  const items = useMemo(() => (cutoff === null ? all : all.filter((c) => new Date(c.created_at).getTime() >= cutoff)), [all, cutoff]);
  const sessionsMeta = useMemo(() => {
    const m = new Map<string, LibrarySession>();
    pages.data?.pages.forEach((p) => p.sessions.forEach((s) => m.set(s.id, s)));
    return m;
  }, [pages.data]);
  const total = pages.data?.pages[0]?.total ?? 0;
  // With newest first, once the loaded balls are older than the date cutoff there is nothing more to find.
  const pastCutoff = cutoff !== null && f.sort === "newest" && all.length > 0 && new Date(all[all.length - 1].created_at).getTime() < cutoff;
  const canLoadMore = !!pages.hasNextPage && !pastCutoff;
  const sentinel = useInfiniteSentinel(
    () => {
      if (canLoadMore && !pages.isFetchingNextPage) void pages.fetchNextPage();
    },
    canLoadMore && !pages.isFetchingNextPage,
    [all.length]
  );

  const [selecting, setSelecting] = useState(false);
  const selection = useBallSelection(items.map((c) => c.id));
  const selected = items.filter((c) => selection.has(c.id));
  const stopSelecting = () => {
    selection.clear();
    setSelecting(false);
  };

  const filterCount = [f.bowler, f.camera, f.grade, f.tag, f.speed || null, f.date, f.session, f.samples ? null : "hide"].filter(Boolean).length;
  const anyFilter = filterCount > 0 || !!f.q;
  const sessionFilterTitle = f.session ? sessionsMeta.get(f.session)?.title || "One session" : null;

  const groups = useMemo(() => {
    if (f.view !== "sessions") return [];
    const out: Array<{ id: string; balls: BallCard[] }> = [];
    const at = new Map<string, number>();
    for (const c of items) {
      const i = at.get(c.session_id);
      if (i === undefined) {
        at.set(c.session_id, out.length);
        out.push({ id: c.session_id, balls: [c] });
      } else out[i].balls.push(c);
    }
    return out;
  }, [items, f.view]);

  const card = (c: BallCard, i: number) => (
    <BallCardView key={c.id} card={c} eager={i < 8} selecting={selecting} selected={selection.has(c.id)} onSelectedChange={(on) => selection.toggle(c.id, on)} />
  );

  const chips = [
    sessionFilterTitle ? { id: "session", label: `Session: ${sessionFilterTitle}`, clear: { session: null } } : null,
    f.bowler ? { id: "bowler", label: bowlerName.get(f.bowler) ?? "One bowler", clear: { bowler: null } } : null,
    f.camera ? { id: "camera", label: viewTitle(f.camera), clear: { camera: null } } : null,
    f.grade ? { id: "grade", label: `${GRADE_LABEL[f.grade]} capture`, clear: { grade: null } } : null,
    f.tag ? { id: "tag", label: TAG_LABEL[f.tag], clear: { tag: null } } : null,
    f.speed ? { id: "speed", label: "Speed measured", clear: { speed: null } } : null,
    f.date ? { id: "date", label: DATE_LABEL[f.date], clear: { date: null } } : null,
    !f.samples ? { id: "samples", label: "No samples", clear: { samples: null } } : null,
  ].filter((c): c is NonNullable<typeof c> => c !== null);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Input
            label="Search balls"
            hideLabel
            type="search"
            placeholder="Search balls and sessions"
            icon={<Search size={16} strokeWidth={1.5} />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            containerClassName="min-w-0 flex-1"
          />
          <FilterPopover f={f} count={filterCount} bowlers={bowlerList.map((b) => ({ id: b.id, name: b.name }))} sessionFilterTitle={sessionFilterTitle} />
          <SortMenu sort={f.sort} />
          <Button
            variant={selecting ? "secondary" : "ghost"}
            aria-pressed={selecting}
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            icon={<ListChecks size={16} strokeWidth={1.5} />}
            aria-label={selecting ? "Stop selecting" : "Select balls"}
          >
            <span className="hidden sm:inline">{selecting ? "Cancel" : "Select"}</span>
          </Button>
        </div>
        {chips.length ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters on">
            {chips.map((c) => (
              <Tag key={c.id} tone="accent" onRemove={() => setQuery(c.clear)} removeLabel={`Remove filter ${c.label}`}>
                {c.label}
              </Tag>
            ))}
            <button type="button" className="min-h-target px-1 text-sm text-ink-3 hover:text-ink-1" onClick={() => setQuery(CLEARED)}>
              Clear
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 text-label text-ink-3" aria-live="polite">
        <span className="tabular">
          {pages.isLoading
            ? "Loading balls"
            : cutoff !== null
              ? `${formatCount(items.length)} ${items.length === 1 ? "ball" : "balls"}${canLoadMore ? " so far" : ""}`
              : `${formatCount(total)} ${total === 1 ? "ball" : "balls"}`}
        </span>
        {pages.isFetching && !pages.isLoading ? <Spinner /> : null}
      </div>

      {pages.isError && !pages.data ? (
        <ErrorState error={pages.error} onRetry={() => pages.refetch()} retrying={pages.isFetching} />
      ) : pages.isLoading ? (
        <BallGrid>
          {Array.from({ length: 8 }, (_, i) => (
            <BallCardSkeleton key={i} />
          ))}
        </BallGrid>
      ) : items.length === 0 && !canLoadMore ? (
        anyFilter ? (
          <div className="flex flex-col items-start gap-4 py-12">
            <p className="text-lg text-ink-2">No balls match these filters. Try a wider date range or fewer filters.</p>
            <Button
              onClick={() => {
                setSearch("");
                setQuery({ ...CLEARED, q: null });
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-4 py-12">
            <p className="text-lg text-ink-2">No balls yet. Film a ball on your phone and it shows up here.</p>
            <LinkButton href={href.capture()} variant="primary">
              Analyse a ball
            </LinkButton>
          </div>
        )
      ) : f.view === "sessions" ? (
        <div className="flex flex-col gap-12">
          {groups.map((g, gi) => (
            <section key={g.id} aria-labelledby={`ses-${g.id}`} className="flex min-w-0 flex-col gap-4">
              <SessionHeader
                session={sessionsMeta.get(g.id) ?? null}
                balls={g.balls}
                bowler={bowlerList.length > 1 ? bowlerName.get(g.balls[0].bowler_id) ?? null : null}
                headingId={`ses-${g.id}`}
              />
              <BallRow>{g.balls.map((c, i) => card(c, gi === 0 ? i : 99))}</BallRow>
            </section>
          ))}
        </div>
      ) : (
        <BallGrid>{items.map(card)}</BallGrid>
      )}

      <div ref={sentinel} className="flex min-h-10 items-center justify-center">
        {pages.isFetchingNextPage ? <Spinner label="Loading more balls" /> : null}
        {pages.isError && pages.data ? (
          <Button variant="ghost" size="sm" onClick={() => pages.fetchNextPage()}>
            Could not load more. Try again
          </Button>
        ) : null}
      </div>

      {selecting ? <SelectionBar selected={selected} onClear={selection.clear} onDone={stopSelecting} /> : null}

      <div className="flex justify-center border-t border-line-1 pt-4">
        <a href={href.settings("deleted")} className="inline-flex min-h-target items-center gap-2 text-sm text-ink-3 hover:text-ink-1">
          <Trash2 size={16} strokeWidth={1.5} aria-hidden />
          Recently deleted
        </a>
      </div>
    </div>
  );
}

function SessionHeader({ session, balls, bowler, headingId }: { session: LibrarySession | null; balls: BallCard[]; bowler: string | null; headingId: string }) {
  const first = balls[0];
  const view = session?.view ?? first.view;
  const fps = session?.fps ?? first.fps;
  const count = session?.balls ?? balls.length;
  const stamp = [
    formatDateLong(first.created_at),
    bowler,
    `${count} ${count === 1 ? "ball" : "balls"}`,
    VIEW_STAMP[view as BallView] ?? view,
    fps ? `${Math.round(fps)} fps` : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 id={headingId} className="truncate text-title text-ink-1">
          {session?.title || "Session"}
        </h2>
        <p className="mt-1 text-label text-ink-3 tabular">{stamp.join(" · ")}</p>
      </div>
      <a href={href.session(first.session_id)} className="inline-flex min-h-target items-center text-base text-ink-1 underline-offset-4 hover:underline">
        Open the session
      </a>
    </div>
  );
}

function FilterPopover({
  f,
  count,
  bowlers,
  sessionFilterTitle,
}: {
  f: Filters;
  count: number;
  bowlers: Array<{ id: string; name: string }>;
  sessionFilterTitle: string | null;
}) {
  const any = (label: string) => ({ value: "", label });
  return (
    <Popover
      label="Filter balls"
      placement="bottom-end"
      width={320}
      trigger={(p) => (
        <Button {...p} variant="secondary" icon={<SlidersHorizontal size={16} strokeWidth={1.5} />} aria-label={count ? `Filter, ${count} on` : "Filter"}>
          <span className="hidden sm:inline">Filter</span>
          {count ? <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ink-1 px-1.5 text-label text-accent-ink">{count}</span> : null}
        </Button>
      )}
    >
      <div className="flex flex-col gap-4">
        {sessionFilterTitle ? (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm text-ink-2">Session: {sessionFilterTitle}</span>
            <button type="button" className="text-sm text-ink-3 hover:text-ink-1" onClick={() => setQuery({ session: null })}>
              Remove
            </button>
          </div>
        ) : null}
        {bowlers.length > 1 ? (
          <Select
            label="Bowler"
            value={f.bowler ?? ""}
            onChange={(e) => setQuery({ bowler: e.target.value || null })}
            options={[any("All bowlers"), ...bowlers.map((b) => ({ value: b.id, label: b.name }))]}
          />
        ) : null}
        <Select
          label="Camera view"
          value={f.camera ?? ""}
          onChange={(e) => setQuery({ camera: e.target.value || null })}
          options={[any("Any view"), ...VIEWS.map((v) => ({ value: v, label: viewTitle(v) }))]}
        />
        <Select
          label="Capture quality"
          value={f.grade ?? ""}
          onChange={(e) => setQuery({ grade: e.target.value || null })}
          options={[any("Any quality"), ...GRADES.map((g) => ({ value: g, label: GRADE_LABEL[g] }))]}
        />
        <Select label="Tag" value={f.tag ?? ""} onChange={(e) => setQuery({ tag: e.target.value || null })} options={[any("Any tag"), ...TAGS.map((t) => ({ value: t, label: TAG_LABEL[t] }))]} />
        <Select
          label="Date"
          value={f.date ?? ""}
          onChange={(e) => setQuery({ date: e.target.value || null })}
          options={[any("Any date"), ...DATES.map((d) => ({ value: d, label: DATE_LABEL[d] }))]}
        />
        <div className="flex flex-col">
          <Checkbox label="Only balls with a measured speed" checked={f.speed} onChange={(v) => setQuery({ speed: v ? "1" : null })} />
          <Checkbox label="Show sample balls" checked={f.samples} onChange={(v) => setQuery({ samples: v ? null : "0" })} />
        </div>
        <div className="flex justify-end border-t border-line-1 pt-3">
          <Button variant="ghost" size="sm" disabled={count === 0} onClick={() => setQuery(CLEARED)}>
            Clear
          </Button>
        </div>
      </div>
    </Popover>
  );
}

function SortMenu({ sort }: { sort: LibrarySort }) {
  const items: MenuItem[] = (Object.keys(SORT_LABEL) as LibrarySort[]).map((s) => ({
    id: s,
    label: SORT_LABEL[s],
    checked: sort === s,
    onSelect: () => setQuery({ sort: s === "newest" ? null : s }),
  }));
  return (
    <Menu
      label="Sort"
      items={items}
      trigger={(p) => (
        <Button {...p} variant="ghost" icon={<ArrowDownUp size={16} strokeWidth={1.5} />} aria-label={`Sort: ${SORT_LABEL[sort]}`}>
          <span className="hidden lg:inline">{SORT_LABEL[sort]}</span>
        </Button>
      )}
    />
  );
}
