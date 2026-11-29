/**
 * Ball page header (v7 spec 5.2): one row. Back, the title (click to rename), one mono stamp line (view, frame
 * rate, date, view-quality bars, "Sample"), then Compare, Share and a More menu holding everything else: rename,
 * tags, re-track the bowler, check the moments, set the frame rate, calibrate the pitch, the report, export,
 * shortcuts and delete.
 */
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Crosshair,
  Ellipsis,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  Gauge,
  GitCompareArrows,
  Image,
  Keyboard,
  Link2,
  ListChecks,
  PencilLine,
  Ruler,
  Share2,
  Smartphone,
  Tag as TagIcon,
  Trash2,
  Unlink,
} from "lucide-react";
import { href, navigate } from "../../app/router";
import { api, errorMessage } from "../../lib/api";
import { openKeymapOverlay } from "../../lib/KeymapOverlay";
import { formatDate } from "../../lib/format";
import { qk, useDeleteDelivery, useRestoreDelivery, useRevokeShare, useShareDelivery } from "../../lib/queries";
import type { CaptureCheckGrade, CaptureGrade, DeliveryDetail } from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Button, Dialog, IconButton, IconLink, Menu, ViewQuality, cx, toast, type MenuItem } from "../../ui";
import { CalibrateCamera } from "../capture/upload/CalibrateCamera";
import { downloadShareImage } from "../report/shareCard";
import { useReelExport } from "../report/ShareMenu";
import { CompareWithDialog, RenameDialog, TagsDialog } from "./BallDialogs";
import { FpsBlock } from "./inspector/CaptureDetails";

const LEGACY_GRADE: Record<CaptureGrade, CaptureCheckGrade> = { great: "clear", partial: "fair", limited: "rough", unusable: "unusable" };

export function captureGradeOf(detail: DeliveryDetail): CaptureCheckGrade | null {
  return detail.fact_sheet?.capture_check?.grade ?? (detail.card ? LEGACY_GRADE[detail.card.capture_grade] : null);
}

/** View label from the card or the calibration view class. */
export function viewLabelOf(detail: DeliveryDetail): string | null {
  const cls = detail.fact_sheet?.calibration?.view_class;
  if (cls && cls in VIEW_LABEL) return VIEW_LABEL[cls as keyof typeof VIEW_LABEL];
  if (detail.delivery.pipeline_mode?.includes("dual")) return VIEW_LABEL.fused;
  return detail.card?.view_label ?? null;
}

function absoluteShareUrl(url: string): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}${url.startsWith("#") ? url : `#${url.replace(/^\/?#?/, "/")}`}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface WorkbenchHeaderProps {
  detail: DeliveryDetail;
  compact: boolean;
  onCheckEvents: () => void;
  canCheckEvents: boolean;
  onRetrack: () => void;
  canRetrack: boolean;
  /** Extra trailing control (the inspector toggle on tablets). */
  trailing?: ReactNode;
}

type DialogKind = "rename" | "tags" | "compare" | "fps" | "calibrate";

export function WorkbenchHeader({ detail, compact, onCheckEvents, canCheckEvents, onRetrack, canRetrack, trailing }: WorkbenchHeaderProps) {
  const id = detail.delivery.id;
  const qc = useQueryClient();
  const share = useShareDelivery(id);
  const revoke = useRevokeShare(id);
  const del = useDeleteDelivery();
  const restore = useRestoreDelivery();
  const reel = useReelExport(id);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const grade = captureGradeOf(detail);
  const view = viewLabelOf(detail);
  const fps = detail.telemetry?.analysis_fps ?? detail.fact_sheet?.audit?.fps ?? null;
  const created = detail.delivery.created_at ?? null;
  const backHref = detail.delivery.session_id ? href.session(detail.delivery.session_id) : href.library();
  const activeShare = detail.share ?? null;
  const analysed = !!detail.fact_sheet;

  const createShare = async () => {
    try {
      const res = await share.mutateAsync({});
      const url = absoluteShareUrl(res.share.url);
      const copied = await copyText(url);
      toast({
        title: copied ? "Share link copied" : "Share link ready",
        description: `Read-only, expires ${formatDate(res.share.expires_at)}.`,
        tone: "success",
        action: copied ? { label: "Open", href: res.share.url } : { label: "Copy link", onClick: () => void copyText(url) },
      });
    } catch (err) {
      toast({ title: "Could not create a share link", description: errorMessage(err), tone: "error" });
    }
  };

  const copyShare = async () => {
    if (!activeShare) return;
    const url = absoluteShareUrl(activeShare.url);
    const ok = await copyText(url);
    toast(ok ? { title: "Share link copied", tone: "success" } : { title: "Copy the link", description: url, action: { label: "Open", href: activeShare.url } });
  };

  const revokeShare = async () => {
    if (!activeShare) return;
    try {
      await revoke.mutateAsync(activeShare.token);
      toast({ title: "Share link turned off", description: "Anyone with the old link can no longer open this ball." });
    } catch (err) {
      toast({ title: "Could not turn off the share link", description: errorMessage(err), tone: "error" });
    }
  };

  const image = async (format: "card" | "story") => {
    setImageBusy(true);
    try {
      await downloadShareImage(detail, format);
    } finally {
      setImageBusy(false);
    }
  };

  const remove = async () => {
    try {
      await del.mutateAsync({ id });
      navigate(backHref);
      toast({
        title: "Ball deleted",
        description: "It stays in Recently deleted for 30 days.",
        action: {
          label: "Undo",
          onClick: () =>
            restore.mutate(id, {
              onSuccess: () => {
                navigate(href.ball(id));
                toast({ title: "Ball restored", tone: "success" });
              },
              onError: (err) => toast({ title: "Could not restore the ball", description: errorMessage(err), tone: "error" }),
            }),
        },
      });
    } catch (err) {
      toast({ title: "Could not delete the ball", description: errorMessage(err), tone: "error" });
    }
  };

  const i16 = { size: 16, strokeWidth: 1.5 } as const;
  const shareItems: MenuItem[] = [
    { id: "lbl-link", type: "label", label: "Read-only link" },
    ...(activeShare
      ? ([
          { id: "copy", label: "Copy share link", hint: `until ${formatDate(activeShare.expires_at)}`, icon: <Link2 {...i16} />, onSelect: () => void copyShare() },
          { id: "revoke", label: "Turn off share link", icon: <Unlink {...i16} />, onSelect: () => void revokeShare(), danger: true },
        ] as MenuItem[])
      : ([{ id: "create", label: "Create share link", hint: "7 days", icon: <Link2 {...i16} />, onSelect: () => void createShare(), disabled: share.isPending }] as MenuItem[])),
    { id: "sep1", type: "separator" },
    { id: "card", label: "Share card (picture)", icon: <Image {...i16} />, onSelect: () => void image("card"), disabled: imageBusy },
    { id: "story", label: "Story (picture)", icon: <Smartphone {...i16} />, onSelect: () => void image("story"), disabled: imageBusy },
    { id: "reel", label: "Reel video", icon: <Film {...i16} />, onSelect: reel.run, disabled: reel.pending || !analysed },
  ];

  const moreItems: MenuItem[] = [
    { id: "rename", label: "Rename", icon: <PencilLine {...i16} />, onSelect: () => setDialog("rename") },
    { id: "tags", label: "Tags", icon: <TagIcon {...i16} />, onSelect: () => setDialog("tags") },
    { id: "sep1", type: "separator" },
    ...(canRetrack ? ([{ id: "retrack", label: "Re-track the bowler", icon: <Crosshair {...i16} />, onSelect: onRetrack }] as MenuItem[]) : []),
    { id: "check", label: "Check the moments", icon: <ListChecks {...i16} />, onSelect: onCheckEvents, disabled: !canCheckEvents },
    { id: "fps", label: "Set the frame rate", icon: <Gauge {...i16} />, onSelect: () => setDialog("fps"), disabled: !analysed },
    { id: "calibrate", label: "Calibrate the pitch", icon: <Ruler {...i16} />, onSelect: () => setDialog("calibrate"), disabled: !detail.telemetry },
    { id: "sep2", type: "separator" },
    { id: "report", label: "Open the report", icon: <FileText {...i16} />, href: href.report(id) },
    { id: "csv", label: "Export the numbers (CSV)", icon: <FileSpreadsheet {...i16} />, href: api.deliveries.exportUrl(id, "csv"), download: `ball_${id}.csv` },
    { id: "json", label: "Export all the data (JSON)", icon: <FileJson {...i16} />, href: api.deliveries.exportUrl(id, "json"), download: `ball_${id}.json` },
    { id: "keys", label: "Keyboard shortcuts", hint: "?", icon: <Keyboard {...i16} />, onSelect: openKeymapOverlay },
    { id: "sep3", type: "separator" },
    { id: "delete", label: "Delete ball", icon: <Trash2 {...i16} />, onSelect: () => void remove(), danger: true },
  ];

  const stampItems: Array<{ key: string; node: ReactNode }> = [
    ...(view ? [{ key: "view", node: view }] : []),
    ...(fps ? [{ key: "fps", node: `${Math.round(fps)} fps` }] : []),
    ...(created ? [{ key: "date", node: formatDate(created) }] : []),
    ...(grade ? [{ key: "grade", node: <ViewQuality grade={grade} legend /> }] : []),
    ...(detail.delivery.is_sample ? [{ key: "sample", node: "Sample" }] : []),
  ];
  const title = detail.delivery.label || "Ball";

  return (
    <div className={cx("flex shrink-0 items-center gap-3", compact ? "h-12 px-3" : "h-14")}>
      {!compact ? (
        <IconLink href={backHref} aria-label={detail.delivery.session_id ? "Back to the session" : "Back to all balls"} icon={<ArrowLeft size={18} strokeWidth={1.5} />} className="-ml-2" />
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-4">
        {!compact ? (
          <h2 className="min-w-0 shrink">
            <button
              type="button"
              onClick={() => setDialog("rename")}
              title="Rename this ball"
              className="block max-w-full truncate rounded-control text-title text-ink-1 decoration-line-2 underline-offset-4 hover:underline"
            >
              {title}
            </button>
          </h2>
        ) : null}
        {/* Items that do not fit wrap onto a hidden second line, each with its own separator, so no dot dangles. */}
        <p className="flex h-5 min-w-0 shrink-[2] flex-wrap items-center gap-x-2 overflow-hidden whitespace-nowrap text-label text-ink-3">
          {stampItems.map((item, i) => (
            <span key={item.key} className="inline-flex h-5 shrink-0 items-center gap-2">
              {i > 0 ? <span aria-hidden>·</span> : null}
              {item.node}
            </span>
          ))}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {compact ? (
          <IconButton aria-label="Compare with another ball" icon={<GitCompareArrows size={18} strokeWidth={1.5} />} onClick={() => setDialog("compare")} />
        ) : (
          <Button size="sm" variant="ghost" icon={<GitCompareArrows {...i16} />} onClick={() => setDialog("compare")}>
            Compare
          </Button>
        )}
        <Menu
          label="Share"
          items={shareItems}
          trigger={(p) =>
            compact ? (
              <IconButton {...p} aria-label="Share" loading={imageBusy || reel.pending} icon={<Share2 size={18} strokeWidth={1.5} />} />
            ) : (
              <Button {...p} size="sm" variant="secondary" loading={imageBusy || reel.pending} icon={<Share2 {...i16} />}>
                Share
              </Button>
            )
          }
        />
        <Menu label="More actions" items={moreItems} trigger={(p) => <IconButton {...p} size="sm" aria-label="More actions" icon={<Ellipsis size={18} strokeWidth={1.5} />} />} />
        {trailing}
      </div>
      <RenameDialog detail={detail} open={dialog === "rename"} onClose={() => setDialog(null)} />
      <TagsDialog detail={detail} open={dialog === "tags"} onClose={() => setDialog(null)} />
      <CompareWithDialog detail={detail} open={dialog === "compare"} onClose={() => setDialog(null)} />
      <Dialog open={dialog === "fps"} onClose={() => setDialog(null)} title="Set the frame rate" description="Slow-motion clips play back slower than they were filmed. Tell the studio the real rate and it measures the ball again.">
        <FpsBlock always />
      </Dialog>
      {detail.telemetry ? (
        <CalibrateCamera
          deliveryId={id}
          open={dialog === "calibrate"}
          onClose={() => setDialog(null)}
          onSaved={() => void qc.invalidateQueries({ queryKey: qk.deliveries.detail(id) })}
        />
      ) : null}
    </div>
  );
}
