/** Share and export actions for one ball: share card and story PNGs, the reel, CSV, JSON and the printable report. */
import { useState } from "react";
import { FileJson, FileSpreadsheet, FileText, Film, Image, Share2, Smartphone } from "lucide-react";
import { href } from "../../app/router";
import { api, errorMessage } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { useExportReel } from "../../lib/queries";
import type { DeliveryDetail } from "../../lib/types";
import { Button, Menu, toast, type ButtonVariant } from "../../ui";
import { downloadShareImage } from "./shareCard";

/** Render the reel on the server, then offer a download link in a toast (no popup after the await). */
export function useReelExport(id: string) {
  const reel = useExportReel(id);
  const run = () => {
    const toastId = `reel-${id}`;
    toast({ id: toastId, title: "Making the reel", description: "This takes a little while. You can keep working.", duration: Infinity });
    reel.mutate(undefined, {
      onSuccess: (res) =>
        toast({
          id: toastId,
          title: "Reel ready",
          description: res.size_bytes ? formatBytes(res.size_bytes) : undefined,
          tone: "success",
          action: { label: "Download", href: res.reel_url || api.deliveries.reelUrl(id), download: `ball_${id}_reel.mp4` },
          duration: 20_000,
        }),
      onError: (err) => toast({ id: toastId, title: "Could not make the reel", description: errorMessage(err), tone: "error" }),
    });
  };
  return { run, pending: reel.isPending };
}

export function ShareMenu({ detail, variant = "secondary", includeReport = true }: { detail: DeliveryDetail; variant?: ButtonVariant; includeReport?: boolean }) {
  const id = detail.delivery.id;
  const reel = useReelExport(id);
  const [busy, setBusy] = useState(false);
  const image = async (format: "card" | "story") => {
    setBusy(true);
    await downloadShareImage(detail, format);
    setBusy(false);
  };
  return (
    <Menu
      label="Share and export"
      trigger={(p) => (
        <Button {...p} variant={variant} size="sm" loading={busy || reel.pending} icon={<Share2 size={16} strokeWidth={1.75} />}>
          Share
        </Button>
      )}
      items={[
        { id: "card", label: "Share card (PNG)", icon: <Image size={16} strokeWidth={1.75} />, onSelect: () => void image("card") },
        { id: "story", label: "Story (PNG)", icon: <Smartphone size={16} strokeWidth={1.75} />, onSelect: () => void image("story") },
        { id: "reel", label: "Reel video", icon: <Film size={16} strokeWidth={1.75} />, onSelect: reel.run, disabled: reel.pending || !detail.fact_sheet },
        { id: "sep", type: "separator" },
        { id: "csv", label: "Numbers (CSV)", icon: <FileSpreadsheet size={16} strokeWidth={1.75} />, href: api.deliveries.exportUrl(id, "csv"), download: `ball_${id}.csv` },
        { id: "json", label: "Full data (JSON)", icon: <FileJson size={16} strokeWidth={1.75} />, href: api.deliveries.exportUrl(id, "json"), download: `ball_${id}.json` },
        ...(includeReport ? [{ id: "report", label: "Printable report", icon: <FileText size={16} strokeWidth={1.75} />, href: href.report(id) }] : []),
      ]}
    />
  );
}
