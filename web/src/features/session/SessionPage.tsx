import { useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Download, FilePlus2, MoreHorizontal, Pencil, SearchX, Trash2, X } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, navigate, useRoute } from "../../app/router";
import { api, errorMessage } from "../../lib/api";
import { setCurrentBowlerId } from "../../lib/bowler";
import { formatDate, formatDateLong, isoLocalDate } from "../../lib/format";
import { qk, useDeleteSession, useDeleteWorkload, useLogWorkload, usePatchSession, useSessionSummary, useWorkload } from "../../lib/queries";
import type { SessionSummaryResponse } from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Button, Dialog, EmptyState, ErrorState, IconButton, Input, LinkButton, Menu, Section, Skeleton, toast } from "../../ui";
import { SelectionBar, useBallSelection } from "../library/BallActions";
import { BallCardView, BallGrid } from "../library/ballCards";
import { ConsistencyHero, DriftMultiples, ballOrder } from "./sessionCharts";

export default function SessionPage() {
  const { params } = useRoute();
  const id = params.id ?? "";
  const q = useSessionSummary(id);
  const title = q.data?.session.title || "Session";
  usePageMeta({
    title,
    crumbs: [{ label: "Library", href: href.library() }],
    // `session.date` is the UTC day; the local day comes from `created_at`.
    documentTitle: q.data ? `${title}, ${formatDate(q.data.session.created_at)}` : "Session",
  });

  if (q.isLoading) return <SessionSkeleton />;
  if (q.isError || !q.data) {
    const notFound = (q.error as { status?: number } | null)?.status === 404;
    return notFound ? (
      <EmptyState
        icon={<SearchX size={24} strokeWidth={1.75} />}
        title="This session is not here"
        body="It may have been deleted. Deleted sessions stay in Recently deleted for 30 days."
        action={<LinkButton href={href.settings("deleted")}>Open Recently deleted</LinkButton>}
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />
    );
  }
  return <SessionView data={q.data} />;
}

function SessionView({ data }: { data: SessionSummaryResponse }) {
  const s = data.session;
  const order = useMemo(() => ballOrder(data.balls), [data.balls]);
  const balls = useMemo(() => [...data.balls].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)), [data.balls, order]);
  const selection = useBallSelection(balls.map((b) => b.id));
  const selected = balls.filter((b) => selection.has(b.id));
  const view = typeof data.view === "string" ? (data.view.replace(/_(right|left)$/, "") as keyof typeof VIEW_LABEL) : null;
  const meta = [
    formatDateLong(s.created_at),
    s.bowler_name,
    `${s.balls} ${s.balls === 1 ? "ball" : "balls"}`,
    view ? VIEW_LABEL[view] ?? data.view : null,
    data.fps ? `${Math.round(data.fps)} fps` : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <EditableTitle id={s.id} title={s.title} />
          <p className="mt-1 text-base text-ink-3 tabular">{meta.join(" · ")}</p>
        </div>
        <SessionActions data={data} />
      </header>

      {balls.length === 0 ? (
        <EmptyState
          title="No balls in this session yet"
          body="Upload clips into this session and the consistency panel fills in as each ball is analysed."
          action={
            <LinkButton href={href.capture({ mode: "upload" })} variant="primary" onClick={() => setCurrentBowlerId(s.bowler_id)}>
              Add balls
            </LinkButton>
          }
        />
      ) : (
        <>
          <ConsistencyHero data={data} order={order} />

          {data.excluded.length ? (
            <details className="card-surface group px-5 py-3">
              <summary className="flex min-h-target cursor-pointer items-center text-base text-ink-2">
                {data.excluded.length} {data.excluded.length === 1 ? "ball was" : "balls were"} left out of the session numbers
              </summary>
              <ul className="mt-2 flex flex-col gap-1.5 pb-2 text-sm text-ink-3">
                {data.excluded.map((e) => (
                  <li key={e.delivery_id}>
                    <a className="text-ink-2 hover:underline" href={href.ball(e.delivery_id)}>
                      {e.label}
                    </a>
                    : {e.reason_plain}
                  </li>
                ))}
              </ul>
              <p className="pb-2 text-caption text-ink-3">Balls are only compared within one camera view, so numbers from different setups are never pooled.</p>
            </details>
          ) : null}
          {data.notes.length ? (
            <ul className="flex flex-col gap-1 text-sm text-ink-3">
              {data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}

          <Section
            id="drift"
            title="Spell drift"
            description="Each metric in ball order. It reads real drift only when the trend's range excludes zero."
          >
            {data.drift.length ? (
              <DriftMultiples drift={data.drift} order={order} />
            ) : (
              <p className="text-base text-ink-3">Drift needs at least four usable balls from the same camera view.</p>
            )}
          </Section>

          <WorkloadPrompt data={data} />

          <Section id="balls" title="Balls" description="Open a ball to see every number, the moments and the notes.">
            <BallGrid>
              {balls.map((b, i) => (
                <BallCardView
                  key={b.id}
                  card={b}
                  order={order.get(b.id)}
                  eager={i < 8}
                  selectable
                  selectionActive={selection.ids.length > 0}
                  selected={selection.has(b.id)}
                  onSelectedChange={(on) => selection.toggle(b.id, on)}
                />
              ))}
            </BallGrid>
            <SelectionBar selected={selected} onClear={selection.clear} />
          </Section>
        </>
      )}
    </div>
  );
}

function EditableTitle({ id, title }: { id: string; title: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const patch = usePatchSession(id);
  const editRef = useRef<HTMLButtonElement>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const next = draft.trim();
    if (!next) return setError("Give the session a name.");
    if (next === title) return setEditing(false);
    try {
      await patch.mutateAsync({ title: next });
      setEditing(false);
      toast({ title: "Session renamed", tone: "success" });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="min-w-0 truncate text-headline text-ink-1">{title || "Session"}</h2>
        <IconButton
          ref={editRef}
          aria-label="Rename session"
          size="sm"
          icon={<Pencil size={16} strokeWidth={1.75} />}
          onClick={() => {
            setDraft(title);
            setError(null);
            setEditing(true);
          }}
        />
      </div>
    );
  }
  return (
    <form onSubmit={save} className="flex max-w-xl items-start gap-2" onKeyDown={(e) => e.key === "Escape" && setEditing(false)}>
      <Input
        label="Session name"
        hideLabel
        autoFocus
        value={draft}
        maxLength={160}
        onChange={(e) => setDraft(e.target.value)}
        error={error}
        containerClassName="flex-1"
      />
      <IconButton type="submit" aria-label="Save name" variant="primary" loading={patch.isPending} icon={<Check size={16} strokeWidth={2} />} />
      <IconButton aria-label="Cancel" icon={<X size={16} strokeWidth={2} />} onClick={() => setEditing(false)} />
    </form>
  );
}

function SessionActions({ data }: { data: SessionSummaryResponse }) {
  const s = data.session;
  const qc = useQueryClient();
  const remove = useDeleteSession();
  const [confirm, setConfirm] = useState(false);

  const doDelete = async () => {
    try {
      await remove.mutateAsync(s.id);
      setConfirm(false);
      navigate(href.library());
      toast({
        title: "Session moved to Recently deleted",
        description: `${s.balls} ${s.balls === 1 ? "ball" : "balls"} went with it. Kept for 30 days.`,
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await api.sessions.restore(s.id);
              [qk.sessions.all, qk.library.all, qk.overview, qk.deleted, qk.squad].forEach((key) => qc.invalidateQueries({ queryKey: key }));
              toast({ title: "Session restored", tone: "success", action: { label: "Open", href: href.session(s.id) } });
            } catch (err) {
              toast({ title: "Could not restore", description: errorMessage(err), tone: "error" });
            }
          },
        },
      });
    } catch (err) {
      toast({ title: "Could not delete the session", description: errorMessage(err), tone: "error" });
    }
  };

  return (
    <div className="flex items-center gap-2">
      <LinkButton href={href.capture({ mode: "upload" })} onClick={() => setCurrentBowlerId(s.bowler_id)} icon={<FilePlus2 size={16} strokeWidth={1.75} />}>
        Add balls
      </LinkButton>
      <Menu
        label="Session actions"
        items={[
          { type: "label", id: "l", label: "Export session table" },
          { id: "csv", label: "CSV with ranges", icon: <Download size={16} strokeWidth={1.75} />, href: api.sessions.exportUrl(s.id, "csv"), download: true },
          { id: "json", label: "JSON with ranges", icon: <Download size={16} strokeWidth={1.75} />, href: api.sessions.exportUrl(s.id, "json"), download: true },
          { type: "separator", id: "s" },
          { id: "del", label: "Delete session", icon: <Trash2 size={16} strokeWidth={1.75} />, danger: true, onSelect: () => setConfirm(true) },
        ]}
        trigger={(p) => <IconButton {...p} aria-label="More session actions" variant="secondary" icon={<MoreHorizontal size={18} strokeWidth={1.75} />} />}
      />
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Delete this session?"
        description={`${s.balls} ${s.balls === 1 ? "ball goes" : "balls go"} with it to Recently deleted. You can restore them for 30 days.`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={doDelete}>
              Delete session
            </Button>
          </>
        }
      />
    </div>
  );
}

/** "Count these N balls toward this week?": logs workload on the session's day, with Undo. */
function WorkloadPrompt({ data }: { data: SessionSummaryResponse }) {
  const s = data.session;
  const workload = useWorkload(s.bowler_id);
  const log = useLogWorkload(s.bowler_id);
  const undo = useDeleteWorkload(s.bowler_id);
  const n = data.balls.length;
  const marker = `session ${s.id}`;
  const existing = workload.data?.logs.find((l) => l.notes.includes(marker)) ?? null;
  // The session's local day: `s.date` is the UTC day, which moves an evening session west of UTC to tomorrow.
  const day = isoLocalDate(s.created_at);

  const count = async () => {
    try {
      const res = await log.mutateAsync({
        log_date: day,
        deliveries_count: n,
        session_type: "net",
        notes: `Counted from ${s.title || "a session"} (${marker})`,
      });
      const logId = res.entry?.id ?? res.log?.id;
      toast({
        title: `${n} ${n === 1 ? "ball" : "balls"} counted toward ${formatDate(day)}`,
        tone: "success",
        action: logId
          ? {
              label: "Undo",
              onClick: () => undo.mutate(logId, { onError: (err) => toast({ title: "Could not undo", description: errorMessage(err), tone: "error" }) }),
            }
          : undefined,
      });
    } catch (err) {
      toast({ title: "Could not log these balls", description: errorMessage(err), tone: "error" });
    }
  };

  return (
    <section aria-labelledby="wl-title" className="card-surface flex flex-wrap items-center justify-between gap-4 p-5">
      <div className="min-w-0">
        <h2 id="wl-title" className="text-lg text-ink-1">
          {existing ? "Counted toward the week" : `Count these ${n} ${n === 1 ? "ball" : "balls"} toward this week?`}
        </h2>
        <p className="mt-0.5 text-sm text-ink-3">
          {existing
            ? `${existing.deliveries_count} balls logged for ${formatDate(existing.log_date)}. Workload checks them against the age-group guidance.`
            : `Logs them for ${formatDate(day)} so workload can check the week against the age-group guidance.`}
        </p>
      </div>
      {existing ? (
        <div className="flex items-center gap-2">
          <LinkButton href={href.workload()} variant="ghost">
            Open workload
          </LinkButton>
          <Button
            loading={undo.isPending}
            onClick={() =>
              undo.mutate(existing.id, {
                onSuccess: () => toast({ title: "Removed from the week" }),
                onError: (err) => toast({ title: "Could not remove", description: errorMessage(err), tone: "error" }),
              })
            }
          >
            Remove from week
          </Button>
        </div>
      ) : (
        <Button variant="primary" loading={log.isPending} disabled={workload.isLoading || n === 0} onClick={count}>
          Count {n} {n === 1 ? "ball" : "balls"}
        </Button>
      )}
    </section>
  );
}

function SessionSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading session">
      <div className="flex flex-col gap-2">
        <Skeleton width={320} height={32} />
        <Skeleton width={240} height={16} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <Skeleton height={420} className="rounded-card" />
        <div className="flex flex-col gap-4">
          <Skeleton height={200} className="rounded-card" />
          <Skeleton height={200} className="rounded-card" />
        </div>
      </div>
    </div>
  );
}
