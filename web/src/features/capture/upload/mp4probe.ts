/**
 * Reads the video track timing of an MP4 or MOV file in the browser (no upload), so trim times in seconds
 * can be turned into the source frame numbers the server expects. Only the box headers and the `moov`
 * box are read. Returns null for other containers or damaged files; the caller then turns trim off.
 */
export interface ContainerTiming {
  /** Frames per second of the stored file (for slow-motion files saved at 30 fps this is 30). */
  fps: number;
  frames: number;
  durationS: number;
}

const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const CONTAINERS: Record<string, true> = { moov: true, trak: true, mdia: true, minf: true, stbl: true, edts: true };

interface Box {
  type: string;
  start: number;
  headerSize: number;
  size: number;
}

function readBox(view: DataView, offset: number, end: number): Box | null {
  if (offset + 8 > end) return null;
  let size = view.getUint32(offset);
  const type = String.fromCharCode(view.getUint8(offset + 4), view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7));
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > end) return null;
    size = Number(view.getBigUint64(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = end - offset;
  }
  if (size < headerSize || offset + size > end) return null;
  return { type, start: offset, headerSize, size };
}

function children(view: DataView, box: Box): Box[] {
  const out: Box[] = [];
  let off = box.start + box.headerSize;
  const end = box.start + box.size;
  while (off < end) {
    const b = readBox(view, off, end);
    if (!b) break;
    out.push(b);
    off += b.size;
  }
  return out;
}

function find(view: DataView, box: Box, path: string[]): Box | null {
  let cur: Box | null = box;
  for (const t of path) {
    if (!cur || !CONTAINERS[cur.type]) return null;
    cur = children(view, cur).find((c) => c.type === t) ?? null;
  }
  return cur;
}

/** Walks the top-level boxes by their headers only (moov may sit after a large mdat). */
async function locateMoov(file: File): Promise<Box | null> {
  let off = 0;
  for (let i = 0; i < 64 && off + 8 <= file.size; i++) {
    const head = new DataView(await file.slice(off, Math.min(file.size, off + 16)).arrayBuffer());
    let size = head.getUint32(0);
    const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7));
    let headerSize = 8;
    if (size === 1) {
      if (head.byteLength < 16) return null;
      size = Number(head.getBigUint64(8));
      headerSize = 16;
    } else if (size === 0) {
      size = file.size - off;
    }
    if (size < headerSize || off + size > file.size) return null;
    if (type === "moov") return { type, start: off, headerSize, size };
    off += size;
  }
  return null;
}

export async function probeContainerTiming(file: File): Promise<ContainerTiming | null> {
  try {
    const moovAt = await locateMoov(file);
    if (!moovAt || moovAt.size > MAX_MOOV_BYTES) return null;
    const view = new DataView(await file.slice(moovAt.start, moovAt.start + moovAt.size).arrayBuffer());
    const moov: Box = { ...moovAt, start: 0 };
    for (const trak of children(view, moov).filter((c) => c.type === "trak")) {
      const hdlr = find(view, trak, ["mdia", "hdlr"]);
      if (!hdlr) continue;
      const p = hdlr.start + hdlr.headerSize;
      const handler = String.fromCharCode(view.getUint8(p + 8), view.getUint8(p + 9), view.getUint8(p + 10), view.getUint8(p + 11));
      if (handler !== "vide") continue;
      const mdhd = find(view, trak, ["mdia", "mdhd"]);
      const stsz = find(view, trak, ["mdia", "minf", "stbl", "stsz"]);
      const stts = find(view, trak, ["mdia", "minf", "stbl", "stts"]);
      if (!mdhd) return null;
      const m = mdhd.start + mdhd.headerSize;
      const version = view.getUint8(m);
      const timescale = version === 1 ? view.getUint32(m + 20) : view.getUint32(m + 12);
      const duration = version === 1 ? Number(view.getBigUint64(m + 24)) : view.getUint32(m + 16);
      let frames = 0;
      if (stsz) frames = view.getUint32(stsz.start + stsz.headerSize + 8);
      if (!frames && stts) {
        const s = stts.start + stts.headerSize;
        const n = view.getUint32(s + 4);
        for (let i = 0; i < n; i++) frames += view.getUint32(s + 8 + i * 8);
      }
      if (!timescale || !duration || !frames) return null;
      const durationS = duration / timescale;
      const fps = frames / durationS;
      if (!Number.isFinite(fps) || fps <= 0 || fps > 1000) return null;
      return { fps, frames, durationS };
    }
    return null;
  } catch {
    return null;
  }
}
