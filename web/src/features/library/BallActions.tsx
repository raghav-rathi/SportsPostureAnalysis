/**
 * Select mode for ball lists (Balls, Session): compare exactly two, and in one menu tag, export and soft
 * delete with Undo.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Download, GitCompare, MoreHorizontal, Trash2 } from "lucide-react";
import { href } from "../../app/router";
import { api, errorMessage, request } from "../../lib/api";
import { qk } from "../../lib/queries";
import type { BallCard, BallTags, ContextTag, DeliveryTypeTag } from "../../lib/types";
import { Button, Dialog, LinkButton, Menu, toast, type MenuItem } from "../../ui";
import { CONTEXT_LABEL, DELIVERY_TYPE_LABEL } from "./ballCards";

export function useBallSelection(visibleIds: string[]) {
  const [ids, setIds] = useState<string[]>([]);
  // Drop selections that left the list (deleted, filtered out).
  const key = visibleIds.join("|");
  useEffect(() => {
    const visible = new Set(key ? key.split("|") : []);
    setIds((prev) => (prev.every((id) => visible.has(id)) ? prev : prev.filter((id) => visible.has(id))));
  }, [key]);
  const toggle = useCallback((id: string, on: boolean) => setIds((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id))), []);
  const clear = useCallback(() => setIds([]), []);
  return { ids, has: (id: string) => ids.includes(id), toggle, clear, setIds };
}

export function invalidateBallLists(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: qk.library.all });
  qc.invalidateQueries({ queryKey: qk.sessions.all });
  qc.invalidateQueries({ queryKey: qk.overview });
  qc.invalidateQueries({ queryKey: qk.bowlers.all });
  qc.invalidateQueries({ queryKey: qk.squad });
  qc.invalidateQueries({ queryKey: qk.deleted });
}

const plural = (n: number, word = "ball") => `${n} ${word}${n === 1 ? "" : "s"}`;

export interface SelectionBarProps {
  selected: BallCard[];
  /** Untick everything (after a delete). */
  onClear: () => void;
  /** Leave select mode. */
  onDone: () => void;
}

/** The bar shown in select mode: Compare (the primary action once two are ticked) and one menu for the rest. */
export function SelectionBar({ selected, onClear, onDone }: SelectionBarProps) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<null | "tag" | "delete">(null);
  const [exportOpen, setExportOpen] = useState(false);
  const n = selected.length;

  const applyTags = async (patch: Partial<BallTags>, label: string) => {
    setBusy("tag");
    try {
      const before = selected.map((c) => ({ id: c.id, tags: c.tags }));
      await Promise.all(selected.map((c) => api.deliveries.update(c.id, { tags: patch })));
      selected.forEach((c) => qc.invalidateQueries({ queryKey: qk.deliveries.detail(c.id) }));
      invalidateBallLists(qc);
      toast({
        title: `${label} on ${plural(n)}`,
        tone: "success",
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await Promise.all(before.map((b) => api.deliveries.update(b.id, { tags: { delivery_type: b.tags.delivery_type, context: b.tags.context } })));
              invalidateBallLists(qc);
            } catch (err) {
              toast({ title: "Could not undo the tag", description: errorMessage(err), tone: "error" });
            }
          },
        },
      });
    } catch (err) {
      toast({ title: "Could not tag these balls", description: errorMessage(err), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("delete");
    const ids = selected.map((c) => c.id);
    const done: string[] = [];
    try {
      for (const id of ids) {
        await api.deliveries.remove(id);
        done.push(id);
        qc.removeQueries({ queryKey: qk.deliveries.detail(id) });
      }
      onClear();
      toast({
        title: `${plural(done.length)} moved to Recently deleted`,
        description: "Kept for 30 days, then removed for good.",
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await Promise.all(done.map((id) => api.deliveries.restore(id)));
              toast({ title: `${plural(done.length)} restored`, tone: "success" });
            } catch (err) {
              toast({ title: "Could not restore", description: errorMessage(err), tone: "error" });
            } finally {
              invalidateBallLists(qc);
            }
          },
        },
      });
    } catch (err) {
      toast({ title: done.length ? `Deleted ${plural(done.length)}, then stopped` : "Could not delete", description: errorMessage(err), tone: "error" });
    } finally {
      invalidateBallLists(qc);
      setBusy(null);
    }
  };

  const tagItems: MenuItem[] = [
    { type: "label", id: "l1", label: "Ball type" },
    ...(Object.keys(DELIVERY_TYPE_LABEL) as DeliveryTypeTag[]).map((t) => ({
      id: `t-${t}`,
      label: DELIVERY_TYPE_LABEL[t],
      onSelect: () => applyTags({ delivery_type: t }, `Tagged ${DELIVERY_TYPE_LABEL[t].toLowerCase()}`),
    })),
    { id: "t-none", label: "Clear ball type", onSelect: () => applyTags({ delivery_type: null }, "Cleared ball type") },
    { type: "separator", id: "s1" },
    { type: "label", id: "l2", label: "Where" },
    ...(Object.keys(CONTEXT_LABEL) as ContextTag[]).map((c) => ({
      id: `c-${c}`,
      label: CONTEXT_LABEL[c],
      onSelect: () => applyTags({ context: c }, `Tagged ${CONTEXT_LABEL[c].toLowerCase()}`),
    })),
    { id: "c-none", label: "Clear where", onSelect: () => applyTags({ context: null }, "Cleared where") },
  ];

  const compareHint = n === 2 ? undefined : "Tick exactly two balls to compare";
  const moreItems: MenuItem[] = [
    ...tagItems.map((t) => (t.type === "label" || t.type === "separator" ? t : { ...t, disabled: n === 0 || busy !== null })),
    { type: "separator", id: "s2" },
    { id: "export", label: "Export", icon: <Download size={16} strokeWidth={1.5} />, disabled: n === 0, onSelect: () => setExportOpen(true) },
    { id: "delete", label: "Delete", icon: <Trash2 size={16} strokeWidth={1.5} />, danger: true, disabled: n === 0 || busy !== null, onSelect: remove },
  ];

  return (
    <>
      <div
        role="region"
        aria-label="Selected balls"
        className="pop-surface sticky bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+8px)] z-30 mx-auto mt-4 flex w-full max-w-xl items-center gap-2 rounded-card p-2 pl-4 md:bottom-4"
      >
        <span className="mr-auto min-w-0 truncate text-base text-ink-1 tabular" aria-live="polite">
          {n === 0 ? "Tick the balls you want" : `${plural(n)} ticked`}
        </span>
        {n === 2 ? (
          <LinkButton href={href.compare({ a: selected[0].id, b: selected[1].id })} variant="primary" size="sm" icon={<GitCompare size={16} strokeWidth={1.5} />}>
            Compare
          </LinkButton>
        ) : (
          <Button size="sm" variant="secondary" disabled title={compareHint} icon={<GitCompare size={16} strokeWidth={1.5} />}>
            Compare
          </Button>
        )}
        <Menu
          label="More actions for the ticked balls"
          placement="top-end"
          items={moreItems}
          trigger={(p) => (
            <Button {...p} size="sm" variant="secondary" loading={busy !== null} icon={<MoreHorizontal size={16} strokeWidth={1.5} />} aria-label="More actions">
              <span className="hidden sm:inline">More</span>
            </Button>
          )}
        />
        <Button size="sm" variant="ghost" onClick={onDone}>
          Done
        </Button>
      </div>
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} balls={selected} />
    </>
  );
}

/** Per-ball CSV and JSON links, plus one combined JSON file built on request. */
export function ExportDialog({ open, onClose, balls }: { open: boolean; onClose: () => void; balls: BallCard[] }) {
  const [building, setBuilding] = useState(false);
  const [bundle, setBundle] = useState<{ url: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const idsKey = useMemo(() => balls.map((b) => b.id).join(","), [balls]);

  useEffect(() => {
    setBundle(null);
    setError(null);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }, [idsKey, open]);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    []
  );

  const build = async () => {
    setBuilding(true);
    setError(null);
    try {
      const items: unknown[] = [];
      for (const b of balls) items.push(await request<unknown>(api.deliveries.exportUrl(b.id, "json")));
      const blob = new Blob([JSON.stringify({ export_kind: "selected_balls", exported_at: new Date().toISOString(), balls: items }, null, 2)], {
        type: "application/json",
      });
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setBundle({ url, name: `spa_${balls.length}_balls.json` });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBuilding(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Export ${plural(balls.length)}`}
      description="Each file carries every number with its range, the method notes and the licence notice."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {bundle ? (
            <LinkButton href={bundle.url} download={bundle.name} variant="primary" icon={<Download size={16} strokeWidth={1.75} />}>
              Download combined file
            </LinkButton>
          ) : balls.length > 1 ? (
            <Button variant="primary" loading={building} onClick={build}>
              Build one JSON file
            </Button>
          ) : null}
        </>
      }
    >
      <ul className="flex max-h-[50vh] flex-col divide-y divide-line-1 overflow-y-auto">
        {balls.map((b) => (
          <li key={b.id} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1 truncate text-base text-ink-1">{b.label}</span>
            <a className="text-sm font-medium text-accent-line hover:underline" href={api.deliveries.exportUrl(b.id, "csv")} download>
              CSV
            </a>
            <a className="text-sm font-medium text-accent-line hover:underline" href={api.deliveries.exportUrl(b.id, "json")} download>
              JSON
            </a>
          </li>
        ))}
      </ul>
      {error ? <p className="mt-3 text-sm text-negative">{error}</p> : null}
    </Dialog>
  );
}
