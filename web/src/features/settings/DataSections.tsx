/** Data export, Recently deleted (restore) and delete bowler with a typed-name confirm. */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Download, Trash2 } from "lucide-react";
import { href, navigate } from "../../app/router";
import { api, errorMessage } from "../../lib/api";
import { setCurrentBowlerId } from "../../lib/bowler";
import { formatDate, formatRelative } from "../../lib/format";
import { qk, useDeleteBowler, useDeleted, useRestoreDelivery } from "../../lib/queries";
import type { BowlerSummary } from "../../lib/types";
import { Button, Dialog, EmptyState, ErrorState, Input, LinkButton, Skeleton, Switch, toast } from "../../ui";
import { BallThumb } from "../library/ballCards";
import { SettingsCard } from "./SettingsCard";

export function DataSection({ bowler }: { bowler: BowlerSummary | null }) {
  const [video, setVideo] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <SettingsCard title="Export everything" description="A zip with every ball's numbers and ranges (JSON and CSV per metric), notes and drawings. It stays yours, in open formats.">
        {bowler ? (
          <div className="flex flex-col gap-4">
            <Switch checked={video} onChange={setVideo} label="Include the original videos" description="Makes the file much larger." />
            <div>
              <LinkButton href={api.bowlers.exportUrl(bowler.id, video)} download variant="primary" icon={<Download size={16} strokeWidth={1.75} />}>
                Download {bowler.name}&apos;s data
              </LinkButton>
            </div>
          </div>
        ) : (
          <p className="text-base text-ink-3">Add a bowler first.</p>
        )}
      </SettingsCard>
      <SettingsCard
        title="Recently deleted"
        description="Deleted balls and sessions stay here for 30 days."
        actions={
          <LinkButton href={href.settings("deleted")} variant="ghost" size="sm">
            Open
          </LinkButton>
        }
      >
        <p className="text-sm text-ink-3">Restore anything you removed by mistake.</p>
      </SettingsCard>
      {bowler ? (
        <SettingsCard title="Delete bowler" description="Removes the bowler with every ball, note, plan and workload log. This cannot be undone.">
          <Button variant="danger" icon={<Trash2 size={16} strokeWidth={1.75} />} onClick={() => setConfirm(true)}>
            Delete {bowler.name}
          </Button>
          <DeleteBowlerDialog bowler={bowler} open={confirm} onClose={() => setConfirm(false)} />
        </SettingsCard>
      ) : null}
    </div>
  );
}

function DeleteBowlerDialog({ bowler, open, onClose }: { bowler: BowlerSummary; open: boolean; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const remove = useDeleteBowler();
  const matches = typed.trim() === bowler.name;
  const close = () => {
    setTyped("");
    setError(null);
    onClose();
  };
  const run = async () => {
    if (!matches || remove.isPending) return;
    setError(null);
    try {
      await remove.mutateAsync({ id: bowler.id, confirmName: bowler.name });
      setCurrentBowlerId(null);
      onClose();
      toast({ title: `${bowler.name} deleted`, tone: "success" });
      navigate(href.home());
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Delete ${bowler.name} for good?`}
      description={`${bowler.delivery_count ?? 0} balls, their notes and drawings, the plan and the workload logs are removed. Export first if you might need them.`}
      size="sm"
      dismissOnOutside={false}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Keep
          </Button>
          <Button variant="danger" disabled={!matches} loading={remove.isPending} onClick={run}>
            Delete for good
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <Input label={`Type ${bowler.name} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" error={error ?? undefined} />
      </form>
    </Dialog>
  );
}

export function DeletedSection() {
  const q = useDeleted();
  const qc = useQueryClient();
  const restoreBall = useRestoreDelivery();
  const [busy, setBusy] = useState<string | null>(null);

  const restoreSession = async (id: string, title: string) => {
    setBusy(id);
    try {
      await api.sessions.restore(id);
      [qk.deleted, qk.sessions.all, qk.library.all, qk.overview, qk.squad, qk.bowlers.all].forEach((key) => qc.invalidateQueries({ queryKey: key }));
      toast({ title: `${title || "Session"} restored`, tone: "success", action: { label: "Open", href: href.session(id) } });
    } catch (err) {
      toast({ title: "Could not restore", description: errorMessage(err), tone: "error" });
    } finally {
      setBusy(null);
    }
  };
  const restore = (id: string, label: string) => {
    setBusy(id);
    restoreBall.mutate(id, {
      onSuccess: () => toast({ title: `${label} restored`, tone: "success", action: { label: "Open", href: href.ball(id) } }),
      onError: (err) => toast({ title: "Could not restore", description: errorMessage(err), tone: "error" }),
      onSettled: () => setBusy(null),
    });
  };

  const data = q.data;
  const balls = data?.deliveries.filter((d) => !d.with_session) ?? [];
  const sessions = data?.sessions ?? [];
  return (
    <SettingsCard title="Recently deleted" description={`Balls and sessions you deleted. Each is removed for good ${data?.purge_after_days ?? 30} days after deletion.`}>
      {q.isLoading ? (
        <Skeleton lines={4} />
      ) : q.isError || !data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} compact />
      ) : !balls.length && !sessions.length ? (
        <EmptyState compact icon={<ArchiveRestore size={20} strokeWidth={1.75} />} title="Nothing deleted" body="Deleted balls and sessions wait here for 30 days." />
      ) : (
        <div className="flex flex-col gap-6">
          {sessions.length ? (
            <div>
              <h3 className="mb-2 text-label text-ink-3">Sessions</h3>
              <ul className="flex flex-col divide-y divide-line-1">
                {sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base text-ink-1">{s.title || "Session"}</div>
                      <div className="text-caption text-ink-3">
                        {s.bowler_name} · {s.balls} {s.balls === 1 ? "ball" : "balls"} · deleted {formatRelative(s.deleted_at)} · removed for good on {formatDate(s.purge_at)}
                      </div>
                    </div>
                    <Button size="sm" loading={busy === s.id} onClick={() => restoreSession(s.id, s.title)} icon={<ArchiveRestore size={16} strokeWidth={1.75} />}>
                      Restore
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {balls.length ? (
            <div>
              <h3 className="mb-2 text-label text-ink-3">Balls</h3>
              <ul className="flex flex-col divide-y divide-line-1">
                {balls.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                    <BallThumb src={d.thumbnail_url} alt="" className="h-14 w-12 shrink-0 rounded-chip" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base text-ink-1">{d.label}</div>
                      <div className="text-caption text-ink-3">
                        {d.bowler_name} · {d.session_title} · deleted {formatRelative(d.deleted_at)} · removed for good on {formatDate(d.purge_at)}
                      </div>
                    </div>
                    <Button size="sm" loading={busy === d.id} onClick={() => restore(d.id, d.label)} icon={<ArchiveRestore size={16} strokeWidth={1.75} />}>
                      Restore
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </SettingsCard>
  );
}
