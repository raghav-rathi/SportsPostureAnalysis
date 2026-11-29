/**
 * Share card (1080x1350) and story (1080x1920) PNGs drawn on a canvas in the browser (spec 7.11).
 * Ranges and caveats sit inside the crop-safe area: the central 1080x1080 square of the card (feed grids crop
 * to it) and y 250 to 1670 of the story (system UI covers the rest). The bowler's name is left out when the
 * profile hides names on shares, and the ball label is replaced too, because labels often carry names.
 */
import { api } from "../../lib/api";
import { formatDate, formatMetric } from "../../lib/format";
import { unitsStore } from "../../lib/prefs";
import type { DeliveryDetail, MetricEstimate } from "../../lib/types";
import { ICC_ELBOW_SENTENCE } from "../../lib/vocabulary";
import { THEME_TOKENS, TYPE, toast } from "../../ui";
import { eventFramesOf } from "../workbench/WorkbenchContext";
import { drawCropped, frameImageUrl, loadImage } from "../workbench/inspector/frames";
import { bowlerBox, focusOf, isMeasured, keyMetrics } from "../workbench/inspector/model";

export type ShareFormat = "card" | "story";

const FONT = TYPE.sans;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** A token colour plus alpha as an rgba() string, so gradients stay on the theme tokens. */
function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

async function bowlerName(detail: DeliveryDetail): Promise<string | null> {
  const id = detail.delivery.bowler_id ?? detail.card?.bowler_id;
  if (!id) return null;
  try {
    const { bowler } = await api.bowlers.get(id);
    return bowler.hide_name_on_share ? null : bowler.name;
  } catch {
    // Unknown privacy setting: keep the name off.
    return null;
  }
}

export interface ShareCardInput {
  detail: DeliveryDetail;
  format: ShareFormat;
  /** Null hides the name and the ball label. */
  name: string | null;
}

/** Draw the share image and return it as a PNG blob. */
export async function renderShareImage({ detail, format, name }: ShareCardInput): Promise<Blob> {
  const t = THEME_TOKENS.paper;
  const units = unitsStore.get();
  const W = 1080;
  const H = format === "card" ? 1350 : 1920;
  const safeTop = format === "card" ? (H - 1080) / 2 : 250;
  const safeBottom = format === "card" ? safeTop + 1080 : 1670;
  const M = 72;

  await Promise.all([document.fonts.load(`500 48px ${FONT}`), document.fonts.load(`400 28px ${FONT}`)]).catch(() => undefined);

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = t.bg0;
  ctx.fillRect(0, 0, W, H);

  const created = detail.delivery.created_at ?? detail.card?.created_at;
  const dateText = created ? formatDate(created) : "";
  const tel = detail.telemetry;
  const events = eventFramesOf(detail);
  const focus = focusOf(detail);
  const ball = detail.fact_sheet?.ball;
  const speed = ball && ball.status === "measured" && isMeasured(ball.speed_kmh) ? ball.speed_kmh : null;
  const numbers = keyMetrics(detail, focus?.metricKey ?? null, speed ? 2 : 4);

  // Header (decorative, may sit outside the safe area): the triangle mark and the studio name.
  ctx.fillStyle = t.glyph;
  ctx.beginPath();
  ctx.moveTo(M, 90);
  ctx.lineTo(M + 40, 90);
  ctx.lineTo(M + 20, 56);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = t.ink1;
  ctx.font = `500 30px ${FONT}`;
  ctx.textBaseline = "middle";
  ctx.fillText("SportsPosture", M + 56, 73);
  ctx.fillStyle = t.ink3;
  ctx.font = `400 26px ${TYPE.mono}`;
  ctx.textAlign = "right";
  ctx.fillText(dateText, W - M, 73);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Hero frame at release, cropped to the bowler.
  let y = safeTop;
  const heroH = format === "card" ? 420 : 700;
  const heroFrame = events.br ?? events.ffc;
  ctx.save();
  roundRect(ctx, M, y, W - 2 * M, heroH, t.overlay.labelRadius);
  ctx.clip();
  ctx.fillStyle = t.bg2;
  ctx.fillRect(M, y, W - 2 * M, heroH);
  if (tel && heroFrame !== null) {
    try {
      const img = await loadImage(frameImageUrl(detail.delivery.id, heroFrame));
      const frames = [events.bfc, events.ffc, events.br, events.ft].filter((f): f is number => f !== null);
      const box = bowlerBox(tel, frames.length ? frames : [heroFrame], (W - 2 * M) / heroH, 0.08);
      drawCropped(ctx, img, box, [tel.width, tel.height], M, y, W - 2 * M, heroH);
    } catch {
      // The frame stays as a plain panel when the image cannot load.
    }
  }
  const grad = ctx.createLinearGradient(0, y + heroH - 200, 0, y + heroH);
  grad.addColorStop(0, withAlpha(t.bg0, 0));
  grad.addColorStop(1, withAlpha(t.bg0, 0.85));
  ctx.fillStyle = grad;
  ctx.fillRect(M, y + heroH - 200, W - 2 * M, 200);
  ctx.restore();

  ctx.fillStyle = t.ink1;
  ctx.font = `500 40px ${FONT}`;
  const title = name ? `${name}${detail.delivery.label ? ` · ${detail.delivery.label}` : ""}` : "Ball analysis";
  const titleLines = wrap(ctx, title, W - 2 * M - 48).slice(0, 2);
  titleLines.forEach((l, i) => ctx.fillText(l, M + 28, y + heroH - 28 - (titleLines.length - 1 - i) * 46));
  y += heroH + 40;

  // Speed hero (only when measured, always with its range).
  if (speed) {
    const s = formatMetric(speed, units)!;
    ctx.fillStyle = t.ink3;
    ctx.font = `400 28px ${FONT}`;
    ctx.fillText("Release speed", M, y);
    ctx.fillStyle = t.ink1;
    ctx.font = `450 96px ${FONT}`;
    ctx.fillText(s.primary, M, y + 92);
    ctx.fillStyle = t.ink2;
    ctx.font = `400 34px ${FONT}`;
    ctx.fillText(s.secondary, M, y + 140);
    y += 190;
  }

  // Key numbers with ranges, two columns; labels may take two lines.
  const colW = (W - 2 * M - 24) / 2;
  const rows: MetricEstimate[] = numbers.filter((m) => formatMetric(m, units));
  ctx.font = `400 24px ${FONT}`;
  const labelLines = rows.map((m) => wrap(ctx, m.plain_label || m.label, colW - 48).slice(0, 2));
  for (let r = 0; r * 2 < rows.length; r++) {
    const lines = Math.max(...labelLines.slice(r * 2, r * 2 + 2).map((l) => l.length));
    const tileH = 120 + lines * 30;
    for (let col = 0; col < 2; col++) {
      const i = r * 2 + col;
      const m = rows[i];
      if (!m) continue;
      const s = formatMetric(m, units)!;
      const x = M + col * (colW + 24);
      ctx.fillStyle = t.bg2;
      roundRect(ctx, x, y, colW, tileH, t.overlay.labelRadius);
      ctx.fill();
      ctx.strokeStyle = t.line1;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = t.ink3;
      ctx.font = `400 24px ${FONT}`;
      labelLines[i].forEach((l, k) => ctx.fillText(l, x + 24, y + 40 + k * 30));
      const base = y + 40 + (lines - 1) * 30;
      ctx.fillStyle = t.ink1;
      ctx.font = `450 50px ${FONT}`;
      ctx.fillText(s.primary, x + 24, base + 56);
      ctx.fillStyle = t.ink2;
      ctx.font = `400 26px ${FONT}`;
      ctx.fillText(s.secondary, x + 24, base + 92);
    }
    y += tileH + 16;
  }
  y += 4;

  // Focus line.
  ctx.font = `500 30px ${FONT}`;
  ctx.fillStyle = t.ink1;
  const focusLine = focus ? `Focus: ${focus.title}` : "Nothing clearly needs work in what this view can measure.";
  const focusLines = wrap(ctx, focusLine, W - 2 * M).slice(0, 2);
  focusLines.forEach((l, i) => ctx.fillText(l, M, y + 30 + i * 40));
  y += 30 + focusLines.length * 40 + 16;

  // Caveats, kept above the safe bottom edge.
  ctx.font = `400 22px ${FONT}`;
  ctx.fillStyle = t.ink3;
  const caveat = `Ranges show where the true value likely sits. Measured from phone video, not a medical assessment. ${ICC_ELBOW_SENTENCE}`;
  const caveatLines = wrap(ctx, caveat, W - 2 * M);
  const caveatTop = Math.min(y, safeBottom - caveatLines.length * 30 - 8);
  caveatLines.forEach((l, i) => ctx.fillText(l, M, caveatTop + i * 30 + 22));

  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
  if (!blob) throw new Error("The browser could not make the image.");
  return blob;
}

/** Draw and download the share card or story. Reads the bowler's privacy setting itself. */
export async function downloadShareImage(detail: DeliveryDetail, format: ShareFormat): Promise<void> {
  try {
    const name = await bowlerName(detail);
    const blob = await renderShareImage({ detail, format, name });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ball_${detail.delivery.id}_${format === "card" ? "1080x1350" : "story_1080x1920"}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast({ title: format === "card" ? "Share card saved" : "Story image saved", tone: "success" });
  } catch (err) {
    toast({ title: "Could not make the image", description: err instanceof Error ? err.message : undefined, tone: "error" });
  }
}
