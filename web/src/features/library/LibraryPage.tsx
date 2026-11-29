import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, ChevronDown, Film, GitCompare, LibraryBig, Search, SearchX, Trash2, X } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, setQuery, useLocation } from "../../app/router";
import { formatCount, formatDateLong } from "../../lib/format";
import { useBowlers } from "../../lib/queries";
import type { BallCard, BallView, CaptureCheckGrade, LibraryQuery, LibrarySession, LibrarySort } from "../../lib/types";
import { GRADE_LABEL, VIEW_LABEL } from "../../lib/vocabulary";
import { Button, EmptyState, ErrorState, Input, LinkButton, Menu, Segmented, Spinner, cx, type MenuItem } from "../../ui";
import { SelectionBar, useBallSelection } from "./BallActions";
import { BallCardSkeleton, BallCardView, BallGrid, CONTEXT_LABEL, DELIVERY_TYPE_LABEL } from "./ballCards";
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

const CLEARED = { q: null, bowler: null, camera: null, grade: null, tag: null, speed: null, date: null, session: null, samples: null };

export default function LibraryPage() {
  usePageMeta({ title: "Library" });
  const f = useFilters();
  const bowlers = useBowlers();
  const bowlerList = bowlers.data ?? [];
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

  const selection = useBallSelection(items.map((c) => c.id));
  const selected = items.filter((c) => selection.has(c.id));

  const anyFilter = !!(f.q || f.bowler || f.camera || f.grade || f.tag || f.speed || f.date || f.session || !f.samples);
  const sessionFilterTitle = f.session ? sessionsMeta.get(f.session)?.title ?? "One session" : null;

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
    <BallCardView
      key={c.id}
      card={c}
      eager={i < 8}
      selectable
      selectionActive={selection.ids.length > 0}
      selected={selection.has(c.id)}
      onSelectedChange={(on) => selection.toggle(c.id, on)}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <Toolbar
        f={f}
        search={search}
        onSearch={setSearch}
        bowlers={bowlerList.map((b) => ({ id: b.id, name: b.name }))}
        anyFilter={anyFilter}
        sessionFilterTitle={sessionFilterTitle}
      />

      <div className="flex items-center justify-between gap-3 text-sm text-ink-3" aria-live="polite">
        <span className="tabular">
          {pages.isLoading
            ? "Loading balls"
            : cutoff !== null
              ? `${formatCount(items.length)} ${items.length === 1 ? "ball" : "balls"} in ${DATE_LABEL[f.date!].toLowerCase()}${canLoadMore ? " so far" : ""}`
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
          <EmptyState
            icon={<SearchX size={24} strokeWidth={1.75} />}
            title="No balls match these filters"
            body="Try a wider date range or fewer filters."
            action={
              <Button onClick={() => setQuery(CLEARED)} icon={<X size={16} strokeWidth={1.75} />}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<LibraryBig size={24} strokeWidth={1.75} />}
            title="No balls yet"
            body="Film a few balls in the nets, upload them, and every analysed ball lands here, grouped by session."
            action={
              <LinkButton href={href.capture({ mode: "upload" })} variant="primary" icon={<Film size={16} strokeWidth={1.75} />}>
                Upload clips
              </LinkButton>
            }
          />
        )
      ) : f.view === "sessions" ? (
        <div className="flex flex-col gap-8">
          {groups.map((g, gi) => (
            <section key={g.id} aria-labelledby={`ses-${g.id}`} className="flex flex-col gap-3">
              <SessionHeader
                session={sessionsMeta.get(g.id) ?? null}
                balls={g.balls}
                bowler={bowlerList.length > 1 ? bowlerName.get(g.balls[0].bowler_id) ?? null : null}
                headingId={`ses-${g.id}`}
              />
              <BallGrid>{g.balls.map((c, i) => card(c, gi === 0 ? i : 99))}</BallGrid>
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

      <SelectionBar selected={selected} onClear={selection.clear} />

      <div className="flex justify-center border-t border-line-1 pt-4">
        <a href={href.settings("deleted")} className="inline-flex min-h-target items-center gap-2 text-sm text-ink-3 hover:text-ink-1">
          <Trash2 size={16} strokeWidth={1.75} aria-hidden />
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
  const meta = [
    formatDateLong(first.created_at),
    bowler,
    `${count} ${count === 1 ? "ball" : "balls"}`,
    VIEW_LABEL[view] ?? view,
    fps ? `${Math.round(fps)} fps` : null,
  ].filter(Boolean);
  const pair = balls.filter((b) => b.usable).slice(0, 2);
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-line-1 pb-3">
      <div className="min-w-0">
        <h2 id={headingId} className="truncate text-title text-ink-1">
          <a href={href.session(first.session_id)} className="hover:underline">
            {session?.title || "Session"}
          </a>
        </h2>
        <p className="mt-0.5 text-sm text-ink-3 tabular">{meta.join(" · ")}</p>
      </div>
      <div className="flex items-center gap-2">
        {pair.length === 2 ? (
          <LinkButton href={href.compare({ a: pair[0].id, b: pair[1].id })} variant="ghost" size="sm" icon={<GitCompare size={16} strokeWidth={1.75} />}>
            Compare two
          </LinkButton>
        ) : null}
        <LinkButton href={href.session(first.session_id)} size="sm">
          Open session
        </LinkButton>
      </div>
    </div>
  );
}

interface ToolbarProps {
  f: Filters;
  search: string;
  onSearch: (v: string) => void;
  bowlers: Array<{ id: string; name: string }>;
  anyFilter: boolean;
  sessionFilterTitle: string | null;
}

function FilterMenu<T extends string>({
  label,
  value,
  options,
  allLabel,
  onChange,
}: {
  label: string;
  value: T | null;
  options: Array<{ value: T; label: string }>;
  allLabel: string;
  onChange: (v: T | null) => void;
}) {
  const current = options.find((o) => o.value === value);
  const items: MenuItem[] = [
    { id: "__all", label: allLabel, checked: value === null, onSelect: () => onChange(null) },
    { type: "separator", id: "sep" },
    ...options.map((o) => ({ id: o.value, label: o.label, checked: o.value === value, onSelect: () => onChange(o.value) })),
  ];
  return (
    <Menu
      label={label}
      placement="bottom-start"
      items={items}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          className={cx(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors duration-fast ease-std coarse:h-11",
            current ? "border-accent-line/50 bg-accent-soft text-accent-line" : "border-line-2 text-ink-2 hover:border-line-3 hover:text-ink-1"
          )}
        >
          {current ? `${label}: ${current.label}` : label}
          <ChevronDown size={14} strokeWidth={2} aria-hidden />
        </button>
      )}
    />
  );
}

function Toolbar({ f, search, onSearch, bowlers, anyFilter, sessionFilterTitle }: ToolbarProps) {
  const sortItems: MenuItem[] = (Object.keys(SORT_LABEL) as LibrarySort[]).map((s) => ({
    id: s,
    label: SORT_LABEL[s],
    checked: f.sort === s,
    onSelect: () => setQuery({ sort: s === "newest" ? null : s }),
  }));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          label="Search balls"
          hideLabel
          type="search"
          placeholder="Search labels and sessions"
          icon={<Search size={16} strokeWidth={1.75} />}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          containerClassName="min-w-0 flex-1 basis-64"
        />
        <div className="flex items-center gap-2">
          <Segmented
            label="Group balls"
            value={f.view}
            onChange={(v) => setQuery({ view: v === "sessions" ? null : v })}
            options={[
              { value: "sessions", label: "Sessions" },
              { value: "balls", label: "All balls" },
            ]}
          />
          <Menu
            label="Sort"
            items={sortItems}
            trigger={(p) => (
              <Button {...p} variant="ghost" icon={<ArrowDownUp size={16} strokeWidth={1.75} />} aria-label={`Sort: ${SORT_LABEL[f.sort]}`}>
                <span className="hidden lg:inline">{SORT_LABEL[f.sort]}</span>
              </Button>
            )}
          />
        </div>
      </div>
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 scrollbar-none md:mx-0 md:flex-wrap md:overflow-visible md:px-0" role="group" aria-label="Filters">
        {sessionFilterTitle ? (
          <span className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-accent-line/50 bg-accent-soft pl-3 text-sm text-accent-line coarse:h-11">
            Session: {sessionFilterTitle}
            <button type="button" aria-label="Remove session filter" className="inline-flex h-full items-center rounded-full px-2 hover:text-ink-1" onClick={() => setQuery({ session: null })}>
              <X size={14} strokeWidth={2} />
            </button>
          </span>
        ) : null}
        {bowlers.length > 1 ? (
          <FilterMenu label="Bowler" allLabel="All bowlers" value={f.bowler} options={bowlers.map((b) => ({ value: b.id, label: b.name }))} onChange={(v) => setQuery({ bowler: v })} />
        ) : null}
        <FilterMenu label="View" allLabel="Any view" value={f.camera} options={VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))} onChange={(v) => setQuery({ camera: v })} />
        <FilterMenu label="Capture" allLabel="Any capture" value={f.grade} options={GRADES.map((g) => ({ value: g, label: GRADE_LABEL[g] }))} onChange={(v) => setQuery({ grade: v })} />
        <FilterMenu label="Tag" allLabel="Any tag" value={f.tag ?? null} options={TAGS.map((t) => ({ value: t, label: TAG_LABEL[t] }))} onChange={(v) => setQuery({ tag: v })} />
        <FilterMenu
          label="Speed"
          allLabel="With or without speed"
          value={f.speed ? "yes" : null}
          options={[{ value: "yes", label: "Speed measured" }]}
          onChange={(v) => setQuery({ speed: v ? "1" : null })}
        />
        <FilterMenu label="Date" allLabel="Any date" value={f.date} options={DATES.map((d) => ({ value: d, label: DATE_LABEL[d] }))} onChange={(v) => setQuery({ date: v })} />
        <FilterMenu
          label="Samples"
          allLabel="Show sample balls"
          value={f.samples ? null : "hide"}
          options={[{ value: "hide", label: "Hidden" }]}
          onChange={(v) => setQuery({ samples: v ? "0" : null })}
        />
        {anyFilter ? (
          <Button variant="ghost" size="sm" onClick={() => setQuery(CLEARED)} icon={<X size={14} strokeWidth={2} />} className="shrink-0">
            Clear
          </Button>
        ) : null}
      </div>
    </div>
  );
}
