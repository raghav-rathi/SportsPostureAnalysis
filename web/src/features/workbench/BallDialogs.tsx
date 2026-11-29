/** Rename, tags and "Compare with..." dialogs for the workbench More menu. */
import { useEffect, useMemo, useState } from "react";
import { href, navigate } from "../../app/router";
import { errorMessage } from "../../lib/api";
import { useLibrary, usePatchDelivery } from "../../lib/queries";
import type { ContextTag, DeliveryDetail, DeliveryTypeTag } from "../../lib/types";
import { formatDate } from "../../lib/format";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Button, Combobox, Dialog, Input, RadioGroup, toast } from "../../ui";

export function RenameDialog({ detail, open, onClose }: { detail: DeliveryDetail; open: boolean; onClose: () => void }) {
  const patch = usePatchDelivery(detail.delivery.id);
  const [label, setLabel] = useState(detail.delivery.label);
  useEffect(() => {
    if (open) setLabel(detail.delivery.label);
  }, [open, detail.delivery.label]);
  const trimmed = label.trim();
  const submit = async () => {
    if (!trimmed) return;
    try {
      await patch.mutateAsync({ label: trimmed });
      toast({ title: "Ball renamed", tone: "success" });
      onClose();
    } catch (err) {
      toast({ title: "Could not rename the ball", description: errorMessage(err), tone: "error" });
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Rename ball"
      size="sm"
      dismissOnOutside={false}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={patch.isPending} disabled={!trimmed || trimmed === detail.delivery.label} onClick={() => void submit()}>
            Save
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label="Name" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} autoFocus />
      </form>
    </Dialog>
  );
}

const TYPE_OPTIONS: Array<{ value: DeliveryTypeTag | "none"; label: string }> = [
  { value: "stock", label: "Stock ball" },
  { value: "bouncer", label: "Bouncer" },
  { value: "yorker", label: "Yorker" },
  { value: "slower", label: "Slower ball" },
  { value: "other", label: "Other" },
  { value: "none", label: "Not set" },
];
const CONTEXT_OPTIONS: Array<{ value: ContextTag | "none"; label: string }> = [
  { value: "nets", label: "Nets" },
  { value: "match", label: "Match" },
  { value: "none", label: "Not set" },
];

export function TagsDialog({ detail, open, onClose }: { detail: DeliveryDetail; open: boolean; onClose: () => void }) {
  const patch = usePatchDelivery(detail.delivery.id);
  const [type, setType] = useState<DeliveryTypeTag | "none">(detail.tags?.delivery_type ?? "none");
  const [ctx, setCtx] = useState<ContextTag | "none">(detail.tags?.context ?? "none");
  useEffect(() => {
    if (!open) return;
    setType(detail.tags?.delivery_type ?? "none");
    setCtx(detail.tags?.context ?? "none");
  }, [open, detail.tags]);
  const save = async () => {
    try {
      await patch.mutateAsync({ tags: { delivery_type: type === "none" ? null : type, context: ctx === "none" ? null : ctx } });
      toast({ title: "Tags saved", tone: "success" });
      onClose();
    } catch (err) {
      toast({ title: "Could not save the tags", description: errorMessage(err), tone: "error" });
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Tags"
      description="Tags help you filter the library and compare like with like."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={patch.isPending} onClick={() => void save()}>
            Save tags
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <RadioGroup label="Type of ball" value={type} onChange={setType} options={TYPE_OPTIONS} />
        <RadioGroup label="Where" value={ctx} onChange={setCtx} options={CONTEXT_OPTIONS} inline />
      </div>
    </Dialog>
  );
}

export function CompareWithDialog({ detail, open, onClose }: { detail: DeliveryDetail; open: boolean; onClose: () => void }) {
  const id = detail.delivery.id;
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const lib = useLibrary({ bowler_id: detail.delivery.bowler_id ?? detail.card?.bowler_id ?? null, q: q || null, limit: 50, include_samples: true }, { enabled: open });
  const options = useMemo(
    () =>
      (lib.data?.items ?? [])
        .filter((b) => b.id !== id)
        .map((b) => ({
          value: b.id,
          label: b.label || "Untitled ball",
          description: `${formatDate(b.created_at)} · ${VIEW_LABEL[b.view] ?? b.view} · ${Math.round(b.fps)} fps`,
          group: b.session_id === detail.delivery.session_id ? "Same session" : "Other sessions",
        }))
        .sort((a, b) => (a.group === b.group ? 0 : a.group === "Same session" ? -1 : 1)),
    [lib.data, id, detail.delivery.session_id]
  );
  useEffect(() => {
    if (open) setPick(null);
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Compare with another ball"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!pick}
            onClick={() => {
              if (!pick) return;
              onClose();
              navigate(href.compare({ a: id, b: pick, sync: "ffc" }));
            }}
          >
            Compare
          </Button>
        </>
      }
    >
      <Combobox
        label="Ball"
        options={options}
        value={pick}
        onChange={setPick}
        onQueryChange={setQ}
        loading={lib.isFetching}
        placeholder="Search by name"
        emptyText={lib.isFetching ? "Searching" : "No other balls match"}
      />
    </Dialog>
  );
}
