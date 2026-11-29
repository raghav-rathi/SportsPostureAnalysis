/**
 * Workbench top bar: back, title, chips for view, fps and grade, Compare, Share and More (spec 8.1).
 * Menus use the ui Menu primitive (outside press, Escape and focus return).
 */
import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Crosshair,
  Ellipsis,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  GitCompareArrows,
  Image,
  Keyboard,
  Link2,
  ListChecks,
  PencilLine,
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
import { useDeleteDelivery, useRestoreDelivery, useRevokeShare, useShareDelivery } from "../../lib/queries";
import type { CaptureCheckGrade, CaptureGrade, DeliveryDetail } from "../../lib/types";
import { VIEW_LABEL } from "../../lib/vocabulary";
import { Button, IconButton, IconLink, LinkButton, Menu, Tag, ViewQuality, cx, toast, type MenuItem } from "../../ui";
import { downloadShareImage } from "../report/shareCard";
import { useReelExport } from "../report/ShareMenu";
import { CompareWithDialog, RenameDialog, TagsDialog } from "./BallDialogs";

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

export function WorkbenchHeader({ detail, compact, onCheckEvents, canCheckEvents, onRetrack, canRetrack, trailing }: WorkbenchHeaderProps) {
  const id = detail.delivery.id;
  const share = useShareDelivery(id);
  const revoke = useRevokeShare(id);
  const del = useDeleteDelivery();
  const restore = useRestoreDelivery();
  const reel = useReelExport(id);
  const [dialog, setDialog] = useState<"rename" | "tags" | "compare" | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const grade = captureGradeOf(detail);
  const view = viewLabelOf(detail);
  const fps = detail.telemetry?.analysis_fps ?? detail.fact_sheet?.audit?.fps ?? null;
  const backHref = detail.delivery.session_id ? href.session(detail.delivery.session_id) : href.library();
  const activeShare = detail.share ?? null;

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

  const i16 = { size: 16, strokeWidth: 1.75 } as const;
  const shareItems: MenuItem[] = [
    { id: "report", label: "Printable report", icon: <FileText {...i16} />, href: href.report(id) },
    { id: "sep1", type: "separator" },
    { id: "lbl-link", type: "label", label: "Read-only link" },
    ...(activeShare
      ? ([
          { id: "copy", label: "Copy share link", hint: `until ${formatDate(activeShare.expires_at)}`, icon: <Link2 {...i16} />, onSelect: () => void copyShare() },
          { id: "revoke", label: "Turn off share link", icon: <Unlink {...i16} />, onSelect: () => void revokeShare(), danger: true },
        ] as MenuItem[])
      : ([{ id: "create", label: "Create share link", hint: "7 days", icon: <Link2 {...i16} />, onSelect: () => void createShare(), disabled: share.isPending }] as MenuItem[])),
    { id: "sep2", type: "separator" },
    { id: "card", label: "Share card (PNG)", icon: <Image {...i16} />, onSelect: () => void image("card"), disabled: imageBusy },
    { id: "story", label: "Story (PNG)", icon: <Smartphone {...i16} />, onSelect: () => void image("story"), disabled: imageBusy },
    { id: "reel", label: "Reel video", icon: <Film {...i16} />, onSelect: reel.run, disabled: reel.pending || !detail.fact_sheet },
    { id: "sep3", type: "separator" },
    { id: "csv", label: "Numbers (CSV)", icon: <FileSpreadsheet {...i16} />, href: api.deliveries.exportUrl(id, "csv"), download: `ball_${id}.csv` },
    { id: "json", label: "Full data (JSON)", icon: <FileJson {...i16} />, href: api.deliveries.exportUrl(id, "json"), download: `ball_${id}.json` },
  ];

  const moreItems: MenuItem[] = [
    { id: "compare", label: "Compare with...", icon: <GitCompareArrows {...i16} />, onSelect: () => setDialog("compare") },
    { id: "check", label: "Check events", icon: <ListChecks {...i16} />, onSelect: onCheckEvents, disabled: !canCheckEvents },
    ...(canRetrack ? ([{ id: "retrack", label: "Re-track the bowler", icon: <Crosshair {...i16} />, onSelect: onRetrack }] as MenuItem[]) : []),
    { id: "sep1", type: "separator" },
    { id: "tags", label: "Tags", icon: <TagIcon {...i16} />, onSelect: () => setDialog("tags") },
    { id: "rename", label: "Rename", icon: <PencilLine {...i16} />, onSelect: () => setDialog("rename") },
    { id: "keys", label: "Keyboard shortcuts", hint: "?", icon: <Keyboard {...i16} />, onSelect: openKeymapOverlay },
    { id: "sep2", type: "separator" },
    { id: "delete", label: "Delete ball", icon: <Trash2 {...i16} />, onSelect: () => void remove(), danger: true },
  ];

  const tags = [detail.tags?.delivery_type, detail.tags?.context].filter((t): t is NonNullable<typeof t> => !!t);

  return (
    <div className={cx("flex shrink-0 items-center gap-2 border-b border-line-1 bg-surface-1", compact ? "h-12 px-2" : "h-12 px-3")}>
      {!compact ? <IconLink href={backHref} aria-label={detail.delivery.session_id ? "Back to the session" : "Back to the library"} icon={<ArrowLeft size={18} strokeWidth={1.75} />} /> : null}
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&>*:not(h2)]:shrink-0">
        {!compact ? <h2 className="min-w-0 max-w-[36ch] shrink truncate text-lg text-ink-1">{detail.delivery.label || "Ball"}</h2> : null}
        {detail.delivery.is_sample ? <Tag tone="sample">Sample</Tag> : null}
        {view ? <Tag>{view.charAt(0).toUpperCase() + view.slice(1)}</Tag> : null}
        {fps ? <Tag><span className="tabular">{Math.round(fps)} fps</span></Tag> : null}
        {grade ? (
          <span className="inline-flex h-7 shrink-0 items-center rounded-full border border-line-2 bg-surface-2 px-2.5 text-sm">
            <ViewQuality grade={grade} legend />
          </span>
        ) : null}
        {tags.map((t) => (
          <Tag key={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</Tag>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {compact ? (
          <IconLink href={href.compare({ a: id })} aria-label="Compare" icon={<GitCompareArrows size={18} strokeWidth={1.75} />} />
        ) : (
          <LinkButton href={href.compare({ a: id })} size="sm" variant="ghost" icon={<GitCompareArrows size={16} strokeWidth={1.75} />}>
            Compare
          </LinkButton>
        )}
        <Menu
          label="Share and export"
          items={shareItems}
          trigger={(p) =>
            compact ? (
              <IconButton {...p} aria-label="Share and export" loading={imageBusy || reel.pending} icon={<Share2 size={18} strokeWidth={1.75} />} />
            ) : (
              <Button {...p} size="sm" variant="secondary" loading={imageBusy || reel.pending} icon={<Share2 size={16} strokeWidth={1.75} />}>
                Share
              </Button>
            )
          }
        />
        <Menu label="More actions" items={moreItems} trigger={(p) => <IconButton {...p} aria-label="More actions" icon={<Ellipsis size={18} strokeWidth={1.75} />} />} />
        {trailing}
      </div>
      <RenameDialog detail={detail} open={dialog === "rename"} onClose={() => setDialog(null)} />
      <TagsDialog detail={detail} open={dialog === "tags"} onClose={() => setDialog(null)} />
      <CompareWithDialog detail={detail} open={dialog === "compare"} onClose={() => setDialog(null)} />
    </div>
  );
}
