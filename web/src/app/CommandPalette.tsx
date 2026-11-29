import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BookOpen, CalendarPlus, FlaskConical, Keyboard, SunMoon, UserRound, Video, Search, CircleDot, Film, Layers } from "lucide-react";
import { errorMessage } from "../lib/api";
import { useCurrentBowler } from "../lib/bowler";
import { formatDate } from "../lib/format";
import { fuzzyFilter } from "../lib/fuzzy";
import { useKeymap } from "../lib/keymap";
import { openKeymapOverlay } from "../lib/KeymapOverlay";
import { cycleTheme, THEME_LABELS, toggleResearchView, researchStore } from "../lib/prefs";
import { useDictionary, useLibrary } from "../lib/queries";
import { GRADE_LABEL, VIEW_LABEL } from "../lib/vocabulary";
import { Kbd, Spinner, cx, toast, useFocusTrap, useLayer, usePresence } from "../ui";
import { PRIMARY_NAV, SECONDARY_NAV } from "./nav";
import { href, navigate } from "./router";

let paletteOpen = false;
const listeners = new Set<() => void>();
const setPalette = (v: boolean) => {
  paletteOpen = v;
  listeners.forEach((l) => l());
};
export const openPalette = () => setPalette(true);

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: ReactNode;
  keywords?: string[];
  run: () => void;
}

const ICON = { size: 16, strokeWidth: 1.75 } as const;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Cmd/Ctrl+K: fuzzy search over balls, sessions, bowlers, metrics and actions (spec 5). */
export function CommandPalette() {
  const open = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => paletteOpen,
    () => false
  );
  useKeymap([{ keys: "mod+k", run: () => setPalette(!paletteOpen), description: "Search and commands", group: "Anywhere", global: true }]);

  const { mounted, visible } = usePresence(open, 150);
  if (!mounted) return null;
  return <PalettePanel open={open} visible={visible} onClose={() => setPalette(false)} />;
}

function PalettePanel({ open, visible, onClose }: { open: boolean; visible: boolean; onClose: () => void }) {
  const id = useId();
  const layerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const dq = useDebounced(q.trim(), 150);
  useLayer({ open, onDismiss: onClose, element: layerRef, modal: true, dismissOnOutside: false });
  useFocusTrap(panelRef, open, inputRef);

  const { bowlers, bowlerId, setBowlerId } = useCurrentBowler();
  const library = useLibrary({ q: dq, limit: 8, bowler_id: bowlerId, include_samples: true }, { enabled: open && dq.length > 0 });
  const dictionary = useDictionary({ enabled: open });

  const items = useMemo<PaletteItem[]>(() => {
    const go = (to: string) => () => {
      navigate(to);
      onClose();
    };
    const actions: PaletteItem[] = [
      { id: "a-new", group: "Actions", label: "New analysis", icon: <Video {...ICON} />, keywords: ["upload", "film", "capture", "record"], run: go(href.capture()) },
      { id: "a-log", group: "Actions", label: "Log balls", icon: <CalendarPlus {...ICON} />, keywords: ["workload", "count"], run: go(href.workload({ log: true })) },
      {
        id: "a-theme",
        group: "Actions",
        label: "Toggle theme",
        icon: <SunMoon {...ICON} />,
        keywords: ["dark", "light", "outdoor", "appearance"],
        run: () => {
          const next = cycleTheme();
          toast({ title: `Theme: ${THEME_LABELS[next]}` });
          onClose();
        },
      },
      {
        id: "a-research",
        group: "Actions",
        label: "Toggle research view",
        icon: <FlaskConical {...ICON} />,
        keywords: ["acronyms", "raw keys", "citations"],
        run: () => {
          toggleResearchView();
          toast({ title: researchStore.get() ? "Research view on" : "Research view off" });
          onClose();
        },
      },
      {
        id: "a-keys",
        group: "Actions",
        label: "Keyboard shortcuts",
        icon: <Keyboard {...ICON} />,
        run: () => {
          onClose();
          openKeymapOverlay();
        },
      },
      ...[...PRIMARY_NAV, ...SECONDARY_NAV].map((n) => ({
        id: `nav-${n.id}`,
        group: "Go to",
        label: n.label,
        icon: <n.icon {...ICON} />,
        run: go(n.href),
      })),
    ];
    const people: PaletteItem[] = bowlers.map((b) => ({
      id: `b-${b.id}`,
      group: "Bowlers",
      label: b.name,
      detail: b.id === bowlerId ? "Current bowler" : "Switch to this bowler",
      icon: <UserRound {...ICON} />,
      run: () => {
        setBowlerId(b.id);
        toast({ title: `Now showing ${b.name}` });
        onClose();
      },
    }));
    const metrics: PaletteItem[] = (dictionary.data ?? []).map((m) => ({
      id: `m-${m.key}`,
      group: "Metrics",
      label: m.plain_label || m.label,
      detail: "Open the dictionary entry",
      icon: <BookOpen {...ICON} />,
      keywords: [m.key, m.label],
      run: go(href.metric(m.key)),
    }));
    const local = fuzzyFilter([...actions, ...people, ...metrics], q, (it) => [it.label, ...(it.keywords ?? [])], 30);
    if (!dq) return local.filter((it) => it.group !== "Metrics" || q.length > 0);

    const sessions: PaletteItem[] = (library.data?.sessions ?? []).slice(0, 5).map((s) => ({
      id: `s-${s.id}`,
      group: "Sessions",
      label: s.title,
      detail: `${formatDate(s.date)} · ${s.balls} balls · ${VIEW_LABEL[s.view]}`,
      icon: <Layers {...ICON} />,
      run: go(href.session(s.id)),
    }));
    const balls: PaletteItem[] = (library.data?.items ?? []).map((b) => ({
      id: `d-${b.id}`,
      group: "Balls",
      label: b.label,
      detail: `${formatDate(b.created_at)} · ${VIEW_LABEL[b.view]} · ${GRADE_LABEL[b.grade]}${b.is_sample ? " · Sample" : ""}`,
      icon: <Film {...ICON} />,
      run: go(href.ball(b.id)),
    }));
    return [...balls, ...sessions, ...local];
  }, [q, dq, bowlers, bowlerId, setBowlerId, dictionary.data, library.data, onClose]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    panelRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && items[active]) {
      e.preventDefault();
      items[active].run();
    }
  };

  let lastGroup = "";
  return createPortal(
    <div ref={layerRef} className="fixed inset-0 z-layer flex items-start justify-center px-3 pt-[min(12vh,120px)]">
      <div aria-hidden="true" className={cx("absolute inset-0 bg-scrim transition-opacity duration-base", visible ? "opacity-100" : "opacity-0")} onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        className={cx(
          "pop-surface relative flex max-h-[min(70dvh,560px)] w-full max-w-[640px] flex-col overflow-hidden rounded-sheet",
          "transition-[opacity,transform] duration-base ease-std",
          visible ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"
        )}
      >
        <div className="flex items-center gap-3 border-b border-line-1 px-4">
          <Search size={18} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={items[active] ? `${id}-${items[active].id}` : undefined}
            aria-label="Search balls, sessions, bowlers, metrics and actions"
            placeholder="Search balls, sessions, bowlers, metrics, or type a command"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            className="h-14 min-w-0 flex-1 bg-transparent text-lg text-ink-1 placeholder:text-ink-4 focus-visible:outline-none"
          />
          {library.isFetching ? <Spinner size={16} className="text-ink-3" /> : <Kbd keys="escape" />}
        </div>
        <div id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-auto p-2">
          {library.isError && dq ? (
            <p className="px-3 py-2 text-sm text-ink-3">Ball search is not available: {errorMessage(library.error)}</p>
          ) : null}
          {items.length === 0 ? <p className="px-3 py-6 text-center text-base text-ink-3">{library.isFetching ? "Searching" : "Nothing matches"}</p> : null}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <div key={it.id}>
                {header ? (
                  <div role="presentation" className="px-3 pb-1 pt-3 text-caption text-ink-3">
                    {header}
                  </div>
                ) : null}
                <div
                  id={`${id}-${it.id}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => it.run()}
                  className={cx("flex min-h-target cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2", i === active && "bg-surface-4")}
                >
                  <span className="flex w-5 shrink-0 justify-center text-ink-3">{it.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base text-ink-1">{it.label}</span>
                    {it.detail ? <span className="block truncate text-caption text-ink-3">{it.detail}</span> : null}
                  </span>
                  {i === active ? <CircleDot size={12} className="shrink-0 text-accent-line" aria-hidden /> : null}
                </div>
              </div>
            );
          })}
        </div>
        <div className="kbd-hint flex items-center gap-4 border-t border-line-1 px-4 py-2 text-caption text-ink-3">
          <span className="flex items-center gap-1.5">
            <Kbd keys="arrowup" />
            <Kbd keys="arrowdown" /> move
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd keys="enter" /> open
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd keys="mod+k" /> close
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
