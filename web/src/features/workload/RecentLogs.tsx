import { useState } from "react";
import { Trash2 } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { formatDateLong } from "../../lib/format";
import { useDeleteWorkload, useLogWorkload } from "../../lib/queries";
import type { WorkloadLog } from "../../lib/types";
import { Button, Card, CardHeader, EmptyState, IconButton, Tag, toast } from "../../ui";
import { logToRequest, sessionTypeLabel } from "./workloadText";

/** Logged days, newest first, with remove plus Undo (the removed day is logged again). */
export function RecentLogs({ bowlerId, logs }: { bowlerId: string; logs: WorkloadLog[] }) {
  const [all, setAll] = useState(false);
  const remove = useDeleteWorkload(bowlerId);
  const relog = useLogWorkload(bowlerId);
  const sorted = [...logs].sort((a, b) => b.log_date.localeCompare(a.log_date) || b.created_at.localeCompare(a.created_at));
  const shown = all ? sorted : sorted.slice(0, 8);

  const onRemove = (l: WorkloadLog) =>
    remove.mutate(l.id, {
      onSuccess: () =>
        toast({
          title: `Removed ${l.deliveries_count} balls on ${formatDateLong(l.log_date)}`,
          action: {
            label: "Undo",
            onClick: () => relog.mutate(logToRequest(l), { onError: (e) => toast({ title: "Could not undo", description: errorMessage(e), tone: "error" }) }),
          },
        }),
      onError: (e) => toast({ title: "Could not remove the log", description: errorMessage(e), tone: "error" }),
    });

  return (
    <Card as="section" aria-labelledby="logs-title">
      <CardHeader level={2} title={<span id="logs-title">Logged days</span>} subtitle={logs.length ? `${logs.length} in total` : undefined} />
      {logs.length === 0 ? (
        <EmptyState compact title="Nothing logged yet" body="Log your first day with the form. Days without bowling count as rest." />
      ) : (
        <>
          <ul className="divide-y divide-line-1">
            {shown.map((l) => (
              <li key={l.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-base text-ink-1">{formatDateLong(l.log_date)}</span>
                    <span className="text-sm text-ink-3">{sessionTypeLabel(l.session_type)}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm tabular text-ink-2">
                    <span>{l.deliveries_count} balls</span>
                    {l.spells ? <span>{l.spells} spells</span> : null}
                    <span>{l.rpe !== null ? `Effort ${l.rpe} of 10` : "No effort rating"}</span>
                    {l.soreness_lumbar !== null && l.soreness_lumbar !== undefined ? <span>Low-back soreness {l.soreness_lumbar}</span> : null}
                  </div>
                  {l.notes ? <p className="mt-0.5 truncate text-sm text-ink-3">{l.notes}</p> : null}
                </div>
                {l.pain_when_bowling ? <Tag tone="warning">Pain reported</Tag> : null}
                <IconButton
                  aria-label={`Remove the log for ${formatDateLong(l.log_date)}`}
                  icon={<Trash2 size={16} />}
                  onClick={() => onRemove(l)}
                  disabled={remove.isPending}
                />
              </li>
            ))}
          </ul>
          {sorted.length > 8 ? (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll((v) => !v)}>
              {all ? "Show fewer" : `Show all ${sorted.length}`}
            </Button>
          ) : null}
        </>
      )}
    </Card>
  );
}
