import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FilePlus2, ListChecks, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { usePageMeta } from "../../app/pageMeta";
import { href, navigate, useRoute } from "../../app/router";
import { api, errorMessage } from "../../lib/api";
import { setCurrentBowlerId } from "../../lib/bowler";
import { formatDate, formatDateLong, isoLocalDate } from "../../lib/format";
import { qk, useDeleteSession, useDeleteWorkload, useLogWorkload, usePatchSession, useSessionSummary, useWorkload } from "../../lib/queries";
import type { BallView, SessionSummaryResponse } from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Button, Dialog, Disclosure, ErrorState, IconButton, Input, LinkButton, Menu, Skeleton, toast } from "../../ui";
import { SelectionBar, useBallSelection } from "../library/BallActions";
import { BallCardView, BallGrid } from "../library/ballCards";
import { CreaseCard, DriftMultiples, PitchCard, ReleaseCard, SpeedCard, ballOrder } from "./sessionCharts";

const plural = (n: number, word = "ball") => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Asha bowled 8 balls, filmed side-on at 240 fps on Tue 29 Nov 2026. 7 could be measured." */
function summarySentence(data: SessionSummaryResponse): string {
  const s = data.session;
  const n = data.balls.length;
  if (n === 0) return `No balls in this session yet, ${formatDateLong(s.created_at)}.`;
  const view = typeof data.view === "string" ? (data.view.replace(/_(right|left)$/, "") as BallView) : null;
  const filmed = [view && VIEW_LABEL[view] ? `filmed ${VIEW_LABEL[view]}` : "filmed", data.fps ? `at ${Math.round(data.fps)} fps` : null, `on ${formatDateLong(s.created_at)}`]
    .filter(Boolean)
    .join(" ");
  const usable = data.balls.filter((b) => b.usable).length;
  const who = s.bowler_name ? `${s.bowler_name} bowled` : "This session has";
  const measured = usable === n ? (n === 1 ? " It could be measured." : " All of them could be measured.") : ` ${usable} of ${n} could be measured.`;
  return `${who} ${plural(n)}, ${filmed}.${measured}`;
}

export default function SessionPage() {
  const { params } = useRoute();
  const id = params.id ?? "";
  const q = useSessionSummary(id);
  const [renaming, setRenaming] = useState(false);
  const title = q.data?.session.title || "Session";
  const notFound = (q.error as { status?: number } | null)?.status === 404;
  const actions = useMemo(() => (q.data ? <SessionActions data={q.data} onRename={() => setRenaming(true)} /> : undefined), [q.data]);
  usePageMeta({
    title: notFound ? "Session not found" : title,
    eyebrow: "Session",
    description: q.data ? summarySentence(q.data) : undefined,
    actions,
    crumbs: [{ label: "Balls", href: href.library() }],
    // `session.date` is the UTC day; the local day comes from `created_at`.
    documentTitle: q.data ? `${title}, ${formatDate(q.data.session.created_at)}` : "Session",
  });

  if (q.isLoading) return <SessionSkeleton />;
  if (q.isError || !q.data) {
    return notFound ? (
      <div className="flex flex-col items-start gap-4 py-8">
        <p className="text-lg text-ink-2">This session may have been deleted. Deleted sessions stay in Recently deleted for 30 days.</p>
        <LinkButton href={href.settings("deleted")}>Open Recently deleted</LinkButton>
      </div>
    ) : (
      <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />
    );
  }
  return (
    <>
      <SessionView data={q.data} />
      <RenameDialog key={q.data.session.title} open={renaming} onClose={() => setRenaming(false)} id={q.data.session.id} title={q.data.session.title} />
    </>
  );
}

function SessionView({ data }: { data: SessionSummaryResponse }) {
  const s = data.session;
  const order = useMemo(() => ballOrder(data.balls), [data.balls]);
  const balls = useMemo(() => [...data.balls].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)), [data.balls, order]);
  const [selecting, setSelecting] = useState(false);
  const selection = useBallSelection(balls.map((b) => b.id));
  const selected = balls.filter((b) => selection.has(b.id));
  const stopSelecting = () => {
    selection.clear();
    setSelecting(false);
  };

  if (balls.length === 0) {
    return (
      <div className="flex flex-col items-start gap-4 py-8">
        <p className="text-lg text-ink-2">Add clips to this session and the charts fill in as each ball is analysed.</p>
        <LinkButton href={href.capture({ mode: "upload" })} variant="primary" onClick={() => setCurrentBowlerId(s.bowler_id)}>
          Add balls
        </LinkButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-12">
      <section aria-labelledby="charts-title" className="flex flex-col gap-6">
        <h2 id="charts-title" className="sr-only">
          Charts
        </h2>
        <ReleaseCard data={data} order={order} />

        <div className="flex flex-col gap-4">
          <div>
            <h3 className="text-title text-ink-1">Drift through the session</h3>
            <p className="mt-1 max-w-[64ch] text-sm text-ink-3">Each number in ball order. It counts as real drift only when the trend is bigger than the measurement noise.</p>
          </div>
          {data.drift.length ? (
            <DriftMultiples drift={data.drift} order={order} />
          ) : (
            <p className="text-base text-ink-3">Drift needs at least four usable balls from the same camera view. Film a longer spell from one spot.</p>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <SpeedCard data={data} order={order} />
          <CreaseCard data={data} order={order} />
        </div>
        <PitchCard data={data} order={order} />

        {data.excluded.length || data.notes.length ? (
          <Disclosure label="Evidence">
            <div className="flex flex-col gap-3 text-sm">
              {data.excluded.length ? (
                <div>
                  <p className="text-ink-1">
                    {data.excluded.length} {data.excluded.length === 1 ? "ball was" : "balls were"} left out of the session numbers:
                  </p>
                  <ul className="mt-1 flex flex-col gap-1 text-ink-3">
                    {data.excluded.map((e) => (
                      <li key={e.delivery_id}>
                        <a className="text-ink-2 underline-offset-2 hover:underline" href={href.ball(e.delivery_id)}>
                          {e.label}
                        </a>
                        : {e.reason_plain}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {data.notes.length ? (
                <ul className="flex flex-col gap-1 text-ink-3">
                  {data.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
              <p className="text-ink-3">Balls are only compared within one camera view, so numbers from different setups are never pooled.</p>
            </div>
          </Disclosure>
        ) : null}
      </section>

      <WorkloadPrompt data={data} />

      <section aria-labelledby="balls-title" className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="balls-title" className="text-title text-ink-1">
              The balls
            </h2>
            <p className="mt-1 text-sm text-ink-3">Open a ball for its review, every number and the notes.</p>
          </div>
          <Button
            variant={selecting ? "secondary" : "ghost"}
            aria-pressed={selecting}
            icon={<ListChecks size={16} strokeWidth={1.5} />}
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
          >
            {selecting ? "Cancel" : "Select"}
          </Button>
        </div>
        <BallGrid>
          {balls.map((b, i) => (
            <BallCardView
              key={b.id}
              card={b}
              order={order.get(b.id)}
              eager={i < 8}
              selecting={selecting}
              selected={selection.has(b.id)}
              onSelectedChange={(on) => selection.toggle(b.id, on)}
            />
          ))}
        </BallGrid>
        {selecting ? <SelectionBar selected={selected} onClear={selection.clear} onDone={stopSelecting} /> : null}
      </section>
    </div>
  );
}

function RenameDialog({ open, onClose, id, title }: { open: boolean; onClose: () => void; id: string; title: string }) {
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const patch = usePatchSession(id);

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const next = draft.trim();
    if (!next) return setError("Give the session a name.");
    if (next === title) return onClose();
    try {
      await patch.mutateAsync({ title: next });
      onClose();
      toast({ title: "Session renamed", tone: "success" });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Rename the session"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={patch.isPending} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={save}>
        <Input label="Session name" autoFocus value={draft} maxLength={160} onChange={(e) => setDraft(e.target.value)} error={error} />
      </form>
    </Dialog>
  );
}

function SessionActions({ data, onRename }: { data: SessionSummaryResponse; onRename: () => void }) {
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
        description: `${plural(s.balls)} went with it. Kept for 30 days.`,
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
      <LinkButton href={href.capture({ mode: "upload" })} onClick={() => setCurrentBowlerId(s.bowler_id)} icon={<FilePlus2 size={16} strokeWidth={1.5} />}>
        Add balls
      </LinkButton>
      <Menu
        label="Session actions"
        items={[
          { id: "rename", label: "Rename", icon: <Pencil size={16} strokeWidth={1.5} />, onSelect: onRename },
          { type: "separator", id: "s0" },
          { type: "label", id: "l", label: "Export the session table" },
          { id: "csv", label: "CSV with ranges", icon: <Download size={16} strokeWidth={1.5} />, href: api.sessions.exportUrl(s.id, "csv"), download: true },
          { id: "json", label: "JSON with ranges", icon: <Download size={16} strokeWidth={1.5} />, href: api.sessions.exportUrl(s.id, "json"), download: true },
          { type: "separator", id: "s" },
          { id: "del", label: "Delete session", icon: <Trash2 size={16} strokeWidth={1.5} />, danger: true, onSelect: () => setConfirm(true) },
        ]}
        trigger={(p) => <IconButton {...p} aria-label="More session actions" variant="secondary" icon={<MoreHorizontal size={16} strokeWidth={1.5} />} />}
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

/** "Count these N balls toward this week?": logs bowling load on the session's day, with Undo. */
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
        title: `${plural(n)} counted toward ${formatDate(day)}`,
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
    <section aria-labelledby="wl-title" className="flex flex-wrap items-center justify-between gap-4 border-y border-line-1 py-5">
      <div className="min-w-0">
        <h2 id="wl-title" className="text-lg text-ink-1">
          {existing ? "Counted toward the week" : `Count these ${plural(n)} toward this week?`}
        </h2>
        <p className="mt-0.5 text-sm text-ink-3">
          {existing
            ? `${existing.deliveries_count} balls logged for ${formatDate(existing.log_date)}. Bowling load checks them against the age-group guidance.`
            : `Logs them for ${formatDate(day)} so Bowling load can check the week against the age-group guidance.`}
        </p>
      </div>
      {existing ? (
        <div className="flex items-center gap-2">
          <LinkButton href={href.workload()} variant="ghost">
            Open bowling load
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
        <Button loading={log.isPending} disabled={workload.isLoading || n === 0} onClick={count}>
          Count {plural(n)}
        </Button>
      )}
    </section>
  );
}

function SessionSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading session">
      <Skeleton height={380} className="rounded-card" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton height={220} className="rounded-card" />
        <Skeleton height={220} className="rounded-card" />
      </div>
    </div>
  );
}
