/**
 * Draws the demo film one frame at a time. Every style is a pure function of the frame number, so a frame
 * looks the same however it is reached. Scenes come from timeline.js.
 */
import { FPS, XFADE, SCENES, MARK } from "./timeline.js";

const film = document.getElementById("film");
const SRC = { w: 1440, h: 900 };

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;
const E = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - Math.pow(1 - t, 3),
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  outBack: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
};
const ramp = (t, a, b, fn = E.inOut) => fn(clamp01((t - a) / (b - a || 1e-6)));

/** Value at `t` from keyframes [[time, value, easing?]]. Values are numbers or arrays; each keyframe is eased into. */
function kf(frames, t) {
  if (t <= frames[0][0]) return frames[0][1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1, ease] = frames[i];
    if (t <= t1) {
      const [t0, v0] = frames[i - 1];
      const p = (E[ease] ?? E.inOut)((t - t0) / (t1 - t0 || 1e-6));
      return Array.isArray(v0) ? v0.map((v, j) => lerp(v, v1[j], p)) : lerp(v0, v1, p);
    }
  }
  return frames[frames.length - 1][1];
}

function el(tag, cls, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}

const pending = new Set();
function image(src, parent) {
  const im = el("img", "", parent);
  im.decoding = "sync";
  im.src = src;
  return im;
}
function setSrc(im, src) {
  if (im.dataset.src === src) return;
  im.dataset.src = src;
  im.src = src;
  pending.add(im);
}

function markSvg(size, ink, id, progress = [1, 1, 1, 1]) {
  const lines = MARK.stitches
    .map(([x1, y1, x2, y2], i) => {
      const len = Math.hypot(x2 - x1, y2 - y1);
      return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#000" stroke-width="${MARK.width}" stroke-linecap="round" fill="none" stroke-dasharray="${len + 3}" stroke-dashoffset="${(len + 3) * (1 - progress[i])}" opacity="${progress[i] > 0 ? 1 : 0}"/>`;
    })
    .join("");
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24"><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="#fff"/>${lines}</mask><circle cx="12" cy="12" r="11" fill="${ink}" mask="url(#${id})"/></svg>`;
}

const CURSOR_SVG =
  '<svg width="34" height="34" viewBox="0 0 24 24"><path d="M5 3l14 7.2-6.1 1.9-2.1 6.1z" fill="#171717" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';

/** Grows a source rectangle to the window's aspect around its centre, kept inside the capture. */
function fit(rect, aspect) {
  let [x, y, w, h] = rect;
  if (w / h < aspect) {
    const nw = h * aspect;
    x -= (nw - w) / 2;
    w = nw;
  } else {
    const nh = w / aspect;
    y -= (nh - h) / 2;
    h = nh;
  }
  if (w > SRC.w) {
    h *= SRC.w / w;
    w = SRC.w;
  }
  if (h > SRC.h) {
    w *= SRC.h / h;
    h = SRC.h;
  }
  x = Math.max(0, Math.min(SRC.w - w, x));
  y = Math.max(0, Math.min(SRC.h - h, y));
  return [x, y, w, h];
}

// ---------------------------------------------------------------------------------------------------------------
// Scene types
// ---------------------------------------------------------------------------------------------------------------

function mountApp(s, root) {
  const brand = el("div", "brand", root, `${markSvg(34, "#171717", `b${s.i}`)}<span>Seam</span>`);
  const col = el("div", "col", root);
  const caps = (s.captions ?? []).map((c) => {
    const d = el("div", "cap", col);
    if (c.stamp) el("div", "stamp mono", d, c.stamp);
    el("h2", "", d, c.head);
    if (c.body) el("p", "", d, c.body);
    return d;
  });
  const win = el("div", "win", root);
  const cam = el("div", "cam", win);
  const layers = s.layers.map((l) => {
    const im = image(l.seq ? `/cap/${l.seq}/0000.jpg` : `/cap/stills/${l.src}.png`, cam);
    return im;
  });
  let over = null, overCap = null, credit = null, chips = [];
  if (s.overlay) {
    over = el("div", "over", win);
    overCap = el("div", "over-cap", win, `<div class="stamp mono">${s.overlay.stamp}</div><h2>${s.overlay.head}</h2>`);
    credit = el("div", "credit mono", win, s.overlay.credit ?? "");
    const box = el("div", "chips", win);
    chips = (s.overlay.chips ?? []).map((c) => el("div", "chip mono", box, `<i></i>${c.label}${c.note ? `<b>${c.note}</b>` : ""}`));
  }
  const ring = el("div", "ring", root);
  const cursor = el("div", "cursor", root, CURSOR_SVG);
  const steps = s.cursor ?? [];

  return (t) => {
    const w = kf(s.win, t);
    const aspect = w[2] / w[3];
    const c = fit(kf(s.cam, t), aspect);
    const scale = w[2] / c[2];
    win.style.left = `${w[0]}px`;
    win.style.top = `${w[1]}px`;
    win.style.width = `${w[2]}px`;
    win.style.height = `${w[3]}px`;
    win.style.borderRadius = `${s.radius ?? 16}px`;
    cam.style.transform = `translate(${-c[0] * scale}px, ${-c[1] * scale}px) scale(${scale})`;

    // Layers: each fades in over the ones before it; a sequence shows the frame for this moment.
    let top = 0;
    s.layers.forEach((l, i) => {
      const o = i === 0 ? 1 : ramp(t, l.at, l.at + (l.fade ?? 0.3), E.out);
      layers[i].style.opacity = o;
      if (o >= 1) top = i;
      if (l.seq) {
        const idx = Math.max(0, Math.min(l.count - 1, Math.floor((t - l.at) * (l.fps ?? FPS) + 1e-6) + (l.from ?? 0)));
        if (o > 0) setSrc(layers[i], `/cap/${l.seq}/${String(idx).padStart(4, "0")}.jpg`);
      }
    });
    s.layers.forEach((_, i) => {
      layers[i].style.visibility = i < top ? "hidden" : "visible";
    });

    // Captions in the column.
    const colIn = s.colFrom === undefined ? 1 : ramp(t, s.colFrom, s.colFrom + 0.6, E.out);
    col.style.opacity = colIn;
    brand.style.opacity = colIn;
    (s.captions ?? []).forEach((cp, i) => {
      const next = s.captions[i + 1];
      const a = ramp(t, cp.at, cp.at + 0.55, E.out);
      const b = next ? ramp(t, next.at - 0.3, next.at, E.in) : 0;
      caps[i].style.opacity = a * (1 - b);
      caps[i].style.transform = `translateY(${(1 - a) * 22 - b * 12}px)`;
    });

    if (s.overlay) {
      const o = s.overlay;
      const show = ramp(t, o.at ?? 0.3, (o.at ?? 0.3) + 0.6, E.out) * (1 - ramp(t, o.until - 0.4, o.until, E.in));
      over.style.opacity = show;
      overCap.style.opacity = show;
      overCap.style.transform = `translateY(${(1 - ramp(t, o.at ?? 0.3, (o.at ?? 0.3) + 0.7, E.out)) * 24}px)`;
      credit.style.opacity = show;
      (o.chips ?? []).forEach((ch, i) => {
        const a = ramp(t, ch.at, ch.at + 0.35, E.out) * (1 - ramp(t, o.until - 0.4, o.until, E.in));
        chips[i].style.opacity = a;
        chips[i].style.transform = `translateX(${(1 - a) * -16}px)`;
      });
    }

    // Cursor: glides to each target, arriving at its time; a click draws a ring.
    if (steps.length) {
      const first = steps[0];
      const start = [first.to[0] + 150, first.to[1] + 120];
      let pos = start;
      let prev = start;
      for (const st of steps) {
        const mv = st.move ?? 0.75;
        if (t >= st.at) pos = prev = st.to;
        else {
          const p = ramp(t, st.at - mv, st.at, E.inOut);
          pos = [lerp(prev[0], st.to[0], p), lerp(prev[1], st.to[1], p)];
          break;
        }
      }
      const last = steps[steps.length - 1];
      const firstMove = first.at - (first.move ?? 0.75);
      const vis = ramp(t, firstMove - 0.25, firstMove, E.out) * (1 - ramp(t, last.at + 0.7, last.at + 1.0, E.in));
      const sx = w[0] + (pos[0] - c[0]) * scale;
      const sy = w[1] + (pos[1] - c[1]) * scale;
      const click = steps.filter((st) => st.click && t >= st.at).pop();
      const dip = click ? 1 - 0.14 * Math.sin(Math.PI * clamp01((t - click.at) / 0.22)) : 1;
      cursor.style.opacity = vis;
      cursor.style.transform = `translate(${sx - 7}px, ${sy - 4}px) scale(${dip})`;
      if (click && t - click.at < 0.5) {
        const p = (t - click.at) / 0.5;
        const cx = w[0] + (click.to[0] - c[0]) * scale;
        const cy = w[1] + (click.to[1] - c[1]) * scale;
        ring.style.opacity = (1 - p) * 0.7 * vis;
        ring.style.transform = `translate(${cx}px, ${cy}px) scale(${0.25 + E.out(p) * 0.85})`;
      } else ring.style.opacity = 0;
    }
  };
}

function mountCard(s, root) {
  if (s.ink) root.classList.add("ink");
  const card = el("div", "card", root);
  const lines = s.lines.map((txt) => el("span", "", el("div", "line", card), txt));
  const sub = s.sub ? el("div", "sub", card, s.sub) : null;
  return (t) => {
    lines.forEach((ln, i) => {
      const p = ramp(t, 0.15 + i * 0.13, 0.95 + i * 0.13, E.outExpo);
      ln.style.transform = `translateY(${(1 - p) * 112}%)`;
    });
    if (sub) {
      const p = ramp(t, 0.75, 1.35, E.out);
      sub.style.opacity = p;
      sub.style.transform = `translateY(${(1 - p) * 16}px)`;
    }
  };
}

function mountLogo(s, root) {
  if (s.ink) root.classList.add("ink");
  const ink = s.ink ? "#fafafa" : "#171717";
  const lock = el("div", "lock", root);
  const mark = el("div", "", lock);
  const wrap = el("div", "word", lock);
  const word = el("span", "", wrap, "Seam");
  lock.style.gap = "0";
  const tag = el("div", "tag", root, s.tag ?? "");
  const url = el("div", "url mono", root, s.url ?? "");
  const legal = el("div", "legal", root, s.legal ?? "");
  let wordW = 0;
  return (t) => {
    if (!wordW) wordW = word.getBoundingClientRect().width;
    const o = s.outro ? 0.2 : 0;
    const pop = s.outro ? 1 : ramp(t, 0.1, 0.75, E.outBack);
    const prog = [0, 1, 2, 3].map((i) => (s.outro ? 1 : ramp(t, 0.5 + i * 0.13, 0.82 + i * 0.13, E.out)));
    mark.innerHTML = markSvg(200, ink, `m${s.i}`, prog);
    mark.style.transform = `scale(${pop})`;
    mark.style.opacity = s.outro ? 1 : ramp(t, 0.1, 0.4, E.out);
    // The name opens from the mark outwards, and the lockup re-centres as it grows.
    const reveal = s.outro ? 1 : ramp(t, 1.15, 1.95, E.outExpo);
    wrap.style.width = `${wordW * reveal}px`;
    wrap.style.marginLeft = `${44 * reveal}px`;
    const tg = ramp(t, 2.0 - o * 8, 2.6 - o * 8, E.out);
    tag.style.opacity = tg;
    tag.style.transform = `translateY(${(1 - tg) * 14}px)`;
    url.style.opacity = ramp(t, 1.0, 1.6, E.out) * (s.url ? 1 : 0);
    legal.style.opacity = ramp(t, 1.4, 2.0, E.out) * (s.legal ? 1 : 0);
  };
}

function mountPhones(s, root) {
  el("div", "brand", root, `${markSvg(34, "#171717", `b${s.i}`)}<span>Seam</span>`);
  const col = el("div", "col", root);
  const cap = el("div", "cap", col, `<div class="stamp mono">${s.stamp}</div><h2>${s.head}</h2><p>${s.body}</p>`);
  const pills = el("div", "pills", col);
  const ps = s.pills.map((p) => el("div", "pill mono", pills, p));
  const phones = s.phones.map((p, i) => {
    const ph = el("div", "phone", root);
    image(`/cap/stills/${p}.png`, ph);
    ph.style.left = `${700 + i * 392}px`;
    return ph;
  });
  return (t) => {
    const a = ramp(t, 0.1, 0.7, E.out);
    cap.style.opacity = a;
    cap.style.transform = `translateY(${(1 - a) * 22}px)`;
    ps.forEach((p, i) => {
      const q = ramp(t, 1.0 + i * 0.12, 1.5 + i * 0.12, E.out);
      p.style.opacity = q;
      p.style.transform = `translateY(${(1 - q) * 10}px)`;
    });
    phones.forEach((ph, i) => {
      const q = ramp(t, 0.25 + i * 0.16, 1.15 + i * 0.16, E.outExpo);
      ph.style.opacity = clamp01(q * 1.4);
      ph.style.top = `${183 + (i % 2 ? 26 : 0) + (1 - q) * 90}px`;
    });
  };
}

const MOUNT = { app: mountApp, card: mountCard, logo: mountLogo, phones: mountPhones };

// ---------------------------------------------------------------------------------------------------------------
// The film
// ---------------------------------------------------------------------------------------------------------------

let at = 0;
const scenes = SCENES.map((s, i) => {
  const root = el("div", "scene", film);
  const scene = { ...s, i, start: at, root };
  scene.draw = MOUNT[s.type](scene, root);
  at += s.dur - XFADE;
  return scene;
});
const duration = at + XFADE;

async function seek(frame) {
  const t = frame / FPS;
  for (const s of scenes) {
    const local = t - s.start;
    if (local < 0 || local >= s.dur) {
      s.root.style.opacity = 0;
      s.root.style.visibility = "hidden";
      continue;
    }
    const fadeIn = s.i === 0 ? 1 : ramp(local, 0, XFADE, E.out);
    const fadeOut = s.i === scenes.length - 1 ? 1 - ramp(local, s.dur - 0.6, s.dur, E.in) : 1 - ramp(local, s.dur - XFADE, s.dur, E.in);
    s.root.style.visibility = "visible";
    s.root.style.opacity = Math.min(fadeIn, fadeOut);
    s.root.style.zIndex = String(s.i);
    s.draw(local);
  }
  const waits = [...pending].map((im) => im.decode().catch(() => undefined));
  pending.clear();
  await Promise.all(waits);
  await Promise.all([...film.querySelectorAll("img")].filter((im) => !im.complete).map((im) => im.decode().catch(() => undefined)));
}

await document.fonts.ready;
await Promise.all([...document.images].map((im) => im.decode().catch(() => undefined)));
window.film = { seek, duration, fps: FPS, frames: Math.ceil(duration * FPS), scenes: scenes.map((s) => ({ id: s.id, start: s.start, dur: s.dur })) };
await seek(0);
document.title = "ready";
