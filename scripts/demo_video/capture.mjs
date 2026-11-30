/**
 * Captures the footage the demo video is cut from: stills and frame sequences of the real app, plus the
 * rectangles of the controls the cursor visits. Each `shot*` function takes a Puppeteer `page` and a config:
 *
 *   { base, out, token, ids: { club, pro, lee, hero, cmpA, cmpB, flight, retestSession }, uploadClip }
 *
 * Everything is the app's own output. Nothing on the page is edited: states are reached by clicking, typing
 * and stepping the playhead, or through the same API the app uses.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";

export const VIEW = { width: 1440, height: 900 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

async function loadManifest(cfg) {
  try {
    return JSON.parse(await readFile(`${cfg.out}/manifest.json`, "utf8"));
  } catch {
    return { rects: {}, seqs: {}, facts: {}, stills: [] };
  }
}

async function saveManifest(cfg, m) {
  await writeFile(`${cfg.out}/manifest.json`, JSON.stringify(m, null, 1));
}

export async function desktop(page) {
  await page.setViewport({ ...VIEW, deviceScaleFactor: 2 });
}

async function api(cfg, method, path, body) {
  const r = await fetch(`${cfg.base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-SPA-Token": cfg.token, Origin: cfg.base },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Waits for fonts, images and video frames, then two animation frames. */
async function settle(page, extraMs = 0) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const t0 = performance.now();
    const busy = () =>
      [...document.images].some((i) => !i.complete) || [...document.querySelectorAll("video")].some((v) => v.seeking || v.readyState < 2);
    while (busy() && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 40));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  if (extraMs) await sleep(extraMs);
}

async function go(page, cfg, hash, waitMs = 2800) {
  const url = `${cfg.base}/#${hash}`;
  if (!page.url().startsWith(cfg.base)) await page.goto(url, { waitUntil: "networkidle2" });
  else await page.evaluate((h) => { location.hash = h; }, hash);
  await sleep(waitMs);
  await settle(page);
}

async function setBowler(page, cfg, id) {
  if (!page.url().startsWith(cfg.base)) await page.goto(`${cfg.base}/#/`, { waitUntil: "networkidle2" });
  await page.evaluate((id) => localStorage.setItem("spa.v6.bowler", id), id);
  await page.reload({ waitUntil: "networkidle2" });
  await sleep(800);
}

async function still(page, cfg, m, name) {
  await mkdir(`${cfg.out}/stills`, { recursive: true });
  await page.screenshot({ path: `${cfg.out}/stills/${name}.png`, type: "png" });
  if (!m.stills.includes(name)) m.stills.push(name);
}

async function frame(page, dir, i) {
  await page.screenshot({ path: `${dir}/${String(i).padStart(4, "0")}.jpg`, type: "jpeg", quality: 93 });
}

/** Bounding rect (CSS px) of the first visible element matching `selector` whose text or label matches `pattern`. */
async function rectOf(page, selector, pattern = ".") {
  return page.evaluate(
    (selector, src) => {
      const re = new RegExp(src, "i");
      const el = [...document.querySelectorAll(selector)].find((x) => {
        const r = x.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        return re.test((x.innerText || "").trim()) || re.test(x.getAttribute("aria-label") || "") || re.test(x.getAttribute("title") || "");
      });
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    },
    selector,
    pattern
  );
}

async function need(page, selector, pattern) {
  const r = await rectOf(page, selector, pattern);
  if (!r) throw new Error(`not on the page: ${selector} /${pattern}/`);
  return r;
}

async function clickRect(page, r) {
  await page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
}

async function closeToasts(page) {
  await page.evaluate(() => {
    document.querySelectorAll('[role="status"] button, [role="alert"] button').forEach((b) => {
      if (/close|dismiss/i.test(b.getAttribute("aria-label") || "")) b.click();
    });
  });
  await sleep(350);
}

/** Scrolls the nearest scrolling ancestor so the matching element sits near the top of it. */
async function scrollTo(page, selector, pattern, offset = 24) {
  await page.evaluate(
    (selector, src, offset) => {
      const re = new RegExp(src, "i");
      const el = [...document.querySelectorAll(selector)].find((x) => x.getBoundingClientRect().width > 0 && re.test((x.innerText || "").trim()));
      if (!el) return;
      let p = el.parentElement;
      while (p && !(p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
      const box = p ?? document.scrollingElement;
      const top = el.getBoundingClientRect().top - (p ? p.getBoundingClientRect().top : 0);
      box.scrollTop += top - offset;
    },
    selector,
    pattern,
    offset
  );
  await sleep(300);
  await settle(page);
}

async function stepFrame(page) {
  await page.keyboard.press(".");
  await page.evaluate(async () => {
    const t0 = performance.now();
    await new Promise((r) => requestAnimationFrame(r));
    while ([...document.querySelectorAll("video")].some((v) => v.seeking) && performance.now() - t0 < 1500) await new Promise((r) => setTimeout(r, 8));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Shots
// ---------------------------------------------------------------------------------------------------------------

/**
 * The slow-motion question on the pro clip, answered through the page. The clip goes back to how it arrived
 * (no frame rate, no nudged moments), the question is answered with a click, and the three moments are then
 * nudged again to where the frames show them (`cfg.leeEvents`), as a user would with "Check the moments".
 */
export async function shotFps(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await api(cfg, "POST", `/api/deliveries/${cfg.ids.lee}/recompute`, { reset: ["capture_fps_override", "event_overrides"] });
  await setBowler(page, cfg, cfg.ids.pro);
  await go(page, cfg, `/ball/${cfg.ids.lee}`, 4000);
  await still(page, cfg, m, "fps_prompt");
  m.rects.fpsPanel = await need(page, "section", "One question before the analysis");
  m.rects.fpsChoice = await need(page, "button", "^480 fps");
  await clickRect(page, m.rects.fpsChoice);
  await sleep(400);
  m.rects.fpsUse = await need(page, "button", "^Use 480 fps");
  await still(page, cfg, m, "fps_chosen");
  await clickRect(page, m.rects.fpsUse);
  await page.waitForFunction(() => /Start the review/.test(document.body.innerText), { timeout: 30000 });
  await sleep(1200);
  await still(page, cfg, m, "fps_done");
  await sleep(5000);
  await closeToasts(page);
  if (cfg.leeEvents) await api(cfg, "POST", `/api/deliveries/${cfg.ids.lee}/events`, cfg.leeEvents);
  const d = await api(cfg, "GET", `/api/deliveries/${cfg.ids.lee}`);
  const ev = d.fact_sheet.events;
  m.facts.lee = { fps: d.fact_sheet.audit.fps, frames: d.telemetry.num_frames, bfc: ev.bfc.frame_idx, ffc: ev.ffc.frame_idx, br: ev.br.frame_idx };
  await saveManifest(cfg, m);
  return m.facts.lee;
}

/** The pro clip stepping frame by frame with the skeleton, then its 3D view turning. */
export async function shotHero(page, cfg, { from = 92, to = 289 } = {}) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.pro);
  const dir = `${cfg.out}/seq/hero`;
  await mkdir(dir, { recursive: true });
  await go(page, cfg, `/ball/${cfg.ids.lee}?t=${from}`, 4500);
  await closeToasts(page);
  m.rects.stage = await need(page, "video, canvas", ".").catch(() => null);
  let n = 0;
  for (let f = from; f <= to; f++) {
    await frame(page, dir, n++);
    if (f < to) await stepFrame(page);
  }
  m.seqs.hero = { dir: "seq/hero", count: n, firstFrame: from };
  await saveManifest(cfg, m);
  return m.seqs.hero;
}

export async function shot3d(page, cfg, { from = 140, to = 289, dragPx = 3.2 } = {}) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.pro);
  const dir = `${cfg.out}/seq/three`;
  await mkdir(dir, { recursive: true });
  await go(page, cfg, `/ball/${cfg.ids.lee}?mode=3d&t=${from}`, 7000);
  await closeToasts(page);
  const c = await page.evaluate(() => {
    const r = document.querySelector("canvas").getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  m.rects.three = c;
  const cx = c.x + c.w * 0.5;
  const cy = c.y + c.h * 0.62;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  let n = 0;
  for (let f = from; f <= to; f++) {
    await frame(page, dir, n++);
    if (f < to) {
      await page.mouse.move(cx + (n * dragPx), cy, { steps: 1 });
      await stepFrame(page);
    }
  }
  await page.mouse.up();
  m.seqs.three = { dir: "seq/three", count: n, firstFrame: from };
  await saveManifest(cfg, m);
  return m.seqs.three;
}

/** A real upload through the page: the clip card, the analysis log line by line, the result card. */
export async function shotUpload(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  await go(page, cfg, "/capture", 2500);
  await still(page, cfg, m, "capture");
  m.rects.uploadCard = await need(page, "a", "^Upload a clip");
  await go(page, cfg, "/capture?mode=upload", 2500);
  await still(page, cfg, m, "upload_empty");
  m.rects.dropzone = await need(page, "button, label", "Choose clips");
  const input = await page.$('input[type="file"]');
  await input.uploadFile(cfg.uploadClip);
  await sleep(2500);
  await settle(page);
  // The two settings a bowler would set: the camera view, and the slow-motion rate under Clip settings.
  await page.select('select[aria-label="Camera view"], select', "side_on").catch(() => undefined);
  const settings = await rectOf(page, "summary, button", "^Clip settings");
  if (settings) await clickRect(page, settings);
  await sleep(500);
  const fpsInput = await page.evaluateHandle(() => {
    const lab = [...document.querySelectorAll("label, span, legend")].find((x) => /Capture rate/i.test(x.innerText || ""));
    const root = lab?.closest("div")?.parentElement ?? document;
    return root.querySelector('input[inputmode="numeric"], input[type="number"], input[type="text"]');
  });
  if (fpsInput.asElement()) {
    await fpsInput.asElement().click({ clickCount: 3 });
    await page.keyboard.type("240");
    // Commit the number by moving focus to the label field, as a click elsewhere would.
    await page.evaluate(() => document.activeElement?.blur());
  }
  await sleep(500);
  await scrollTo(page, "h2, h3, p", "^Add the ball", 96);
  await still(page, cfg, m, "upload_ready");
  m.rects.analyse = await need(page, "button", "^Analyse this clip");
  await clickRect(page, m.rects.analyse);
  const dir = `${cfg.out}/seq/upload`;
  await mkdir(dir, { recursive: true });
  const t0 = Date.now();
  const times = [];
  let n = 0;
  for (;;) {
    await frame(page, dir, n++);
    times.push(Date.now() - t0);
    const done = await page.evaluate(() => /Open the review/.test(document.body.innerText));
    const failed = await page.evaluate(() => /Try again|could not be analysed|No analysis engine/i.test(document.body.innerText));
    if (done || failed || Date.now() - t0 > 120000) break;
    await sleep(330);
  }
  await sleep(900);
  await settle(page);
  await still(page, cfg, m, "upload_done");
  m.rects.openReview = await rectOf(page, "a, button", "^Open the review");
  m.rects.uploadLog = await rectOf(page, "section, div", "^Analysis");
  const text = await page.evaluate(() => document.body.innerText);
  const deliveryId = await page.evaluate(() => {
    const a = [...document.querySelectorAll("a")].find((x) => /^Open the review/.test(x.innerText.trim()));
    const hit = (a?.getAttribute("href") ?? "").match(/ball\/([^?/]+)/);
    return hit ? decodeURIComponent(hit[1]) : null;
  });
  if (deliveryId && cfg.uploadLabel) await api(cfg, "PATCH", `/api/deliveries/${deliveryId}`, { label: cfg.uploadLabel });
  m.seqs.upload = { dir: "seq/upload", count: n, timesMs: times };
  m.facts.upload = {
    deliveryId,
    seconds: Math.round(times[times.length - 1] / 100) / 10,
    text: (text.match(/ANALYSIS[\s\S]{0,400}/i) || [""])[0].replace(/\s+/g, " ").slice(0, 300),
  };
  await saveManifest(cfg, m);
  return m.facts.upload;
}

/** The guided review of the club bowler's ball: glance, one step, Your eye, What next, the focus. */
export async function shotReview(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  const id = cfg.ids.hero;
  await api(cfg, "POST", `/api/bowlers/${cfg.ids.club}/plan`, { focus: null });
  await api(cfg, "DELETE", `/api/deliveries/${id}/checks/front_leg_landing`).catch(() => undefined);
  await go(page, cfg, `/ball/${id}`, 4500);
  await still(page, cfg, m, "rev_glance");
  m.rects.startReview = await need(page, "button", "^Start the review");
  m.rects.inspector = await need(page, '[role="tabpanel"]', ".");
  m.rects.stageCard = await page.evaluate(() => {
    const v = document.querySelector("video");
    let el = v;
    while (el && el.getBoundingClientRect().width < 900) el = el.parentElement;
    const r = (el ?? v).getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await clickRect(page, m.rects.startReview);
  await sleep(1500);
  await settle(page);
  await still(page, cfg, m, "rev_step1");
  m.rects.next = await need(page, "button", "^Next");

  await go(page, cfg, `/ball/${id}?step=front_foot&check=front_leg_landing`, 3500);
  const see = await rectOf(page, "button", "^See it at");
  if (see) await clickRect(page, see);
  await sleep(1600);
  await settle(page);
  await still(page, cfg, m, "rev_step");
  m.rects.checkRow = await need(page, "li, div, section", "^Front leg at landing");
  m.rects.statusPill = await rectOf(page, "span, div", "^Too uncertain$");
  m.rects.seeIt = see;

  await scrollTo(page, "p, h3, h4, span, div", "^Your eye$", 40);
  await still(page, cfg, m, "rev_eye");
  m.rects.needsWork = await need(page, "button", "^Needs work$");
  m.rects.eyeBlock = await rectOf(page, "p", "^As your front foot lands");
  await clickRect(page, m.rects.needsWork);
  await sleep(1200);
  await settle(page);
  await still(page, cfg, m, "rev_eye_marked");

  await go(page, cfg, `/ball/${id}?step=next`, 3000);
  await still(page, cfg, m, "rev_next");
  m.rects.makeFocus = await need(page, "button", "^Make this my focus");
  await clickRect(page, m.rects.makeFocus);
  await sleep(1300);
  await settle(page);
  await still(page, cfg, m, "rev_focus_saved");
  await sleep(5500);
  await closeToasts(page);
  await saveManifest(cfg, m);
  return Object.keys(m.rects).length;
}

export async function shotNumbers(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  await go(page, cfg, `/ball/${cfg.ids.hero}?tab=numbers`, 4000);
  await closeToasts(page);
  await still(page, cfg, m, "numbers");
  m.rects.keyNumbers = await rectOf(page, "section, div", "^Key numbers");
  await scrollTo(page, "h2, h3", "^Against your usual", 16);
  await still(page, cfg, m, "numbers_usual");
  await scrollTo(page, "h2, h3", "^Every number", 16);
  await still(page, cfg, m, "numbers_all");
  await go(page, cfg, "/help?section=honesty", 2500);
  await still(page, cfg, m, "honesty");
  await scrollTo(page, "h2, h3", "^What the studio will not do", 150);
  await still(page, cfg, m, "honesty_wont");
  await saveManifest(cfg, m);
}

/** The angle tool on the front leg at front-foot landing: hip, knee, ankle. */
export async function shotDraw(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  const id = cfg.ids.hero;
  await api(cfg, "PUT", `/api/deliveries/${id}/annotations`, { annotations: [] });
  const d = await api(cfg, "GET", `/api/deliveries/${id}`);
  const ffc = d.fact_sheet.events.ffc.frame_idx;
  await go(page, cfg, `/ball/${id}?t=${ffc}`, 4500);
  await closeToasts(page);
  // Joint positions on the page, from the app's own 2D telemetry: front hip, knee and ankle of a right-armer.
  const tel = d.telemetry;
  const names = tel.joint_names;
  const at = (name) => tel.joints2d_px[ffc][names.indexOf(name)];
  const box = await page.evaluate(() => {
    // The frame is drawn by the largest visible video or canvas of the stage.
    const els = [...document.querySelectorAll("video, canvas")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 200);
    const r = els.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  const scale = Math.min(box.w / tel.width, box.h / tel.height);
  const ox = box.x + (box.w - tel.width * scale) / 2;
  const oy = box.y + (box.h - tel.height * scale) / 2;
  const front = d.fact_sheet.bowling_arm === "right" ? "l" : "r";
  const pts = [`${front}hip`, `${front}kne`, `${front}ank`].map((j) => {
    const p = at(j);
    return [ox + p[0] * scale, oy + p[1] * scale];
  });
  m.facts.drawJoints = { names: names.slice(0, 24), pts };
  await still(page, cfg, m, "draw_0");
  m.rects.drawBtn = await need(page, "button", "^Draw$");
  await clickRect(page, m.rects.drawBtn);
  await sleep(700);
  await still(page, cfg, m, "draw_tools");
  m.rects.angleTool = await need(page, "button", "^Angle");
  await clickRect(page, m.rects.angleTool);
  await sleep(500);
  await still(page, cfg, m, "draw_angle");
  m.rects.drawPts = pts.map(([x, y]) => ({ x: x - 4, y: y - 4, w: 8, h: 8 }));
  for (let i = 0; i < 3; i++) {
    await page.mouse.click(pts[i][0], pts[i][1]);
    await sleep(700);
    await settle(page);
    await still(page, cfg, m, `draw_${i + 1}`);
  }
  m.rects.drawLabel = await rectOf(page, "div, span", "drawn$");
  await api(cfg, "PUT", `/api/deliveries/${id}/annotations`, { annotations: [] });
  await saveManifest(cfg, m);
  return m.facts.drawJoints.pts;
}

/** Two balls on one clock, stepped frame by frame, then the numbers table. */
export async function shotCompare(page, cfg, { before = 50, after = 34 } = {}) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  const dir = `${cfg.out}/seq/compare`;
  await mkdir(dir, { recursive: true });
  await go(page, cfg, `/compare?a=${cfg.ids.cmpA}&b=${cfg.ids.cmpB}`, 7000);
  await closeToasts(page);
  for (let i = 0; i < before; i++) {
    await page.keyboard.press(",");
    await sleep(25);
  }
  await sleep(900);
  await settle(page);
  let n = 0;
  for (let i = 0; i <= before + after; i++) {
    await frame(page, dir, n++);
    await stepFrame(page);
  }
  m.seqs.compare = { dir: "seq/compare", count: n, ffcAt: before };
  m.rects.compareStage = await page.evaluate(() => {
    const vs = [...document.querySelectorAll("video")].map((v) => v.getBoundingClientRect());
    const x0 = Math.min(...vs.map((r) => r.left)), y0 = Math.min(...vs.map((r) => r.top));
    const x1 = Math.max(...vs.map((r) => r.right)), y1 = Math.max(...vs.map((r) => r.bottom));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  });
  await go(page, cfg, `/compare?a=${cfg.ids.cmpA}&b=${cfg.ids.cmpB}&mode=overlay`, 6000);
  await still(page, cfg, m, "compare_overlay");
  await go(page, cfg, `/compare?a=${cfg.ids.cmpA}&b=${cfg.ids.cmpB}&mode=numbers`, 3500);
  await still(page, cfg, m, "compare_numbers");
  m.rects.compareTable = await rectOf(page, "table, [role=table]", ".");
  await saveManifest(cfg, m);
  return m.seqs.compare;
}

export async function shotImprove(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  await go(page, cfg, "/improve/learn", 3200);
  await closeToasts(page);
  await still(page, cfg, m, "learn");
  await go(page, cfg, "/improve/learn/front_foot", 3500);
  await still(page, cfg, m, "lesson");
  await scrollTo(page, "h2, h3", "^Front leg at landing", 96);
  await still(page, cfg, m, "lesson_check");
  await go(page, cfg, "/improve", 3500);
  await still(page, cfg, m, "plan");
  await scrollTo(page, "h2", "^Practise", 96);
  await still(page, cfg, m, "plan_practise");
  await go(page, cfg, "/improve/drills", 3000);
  await still(page, cfg, m, "drills");
  await go(page, cfg, "/improve/drills/front_leg_wall_block", 3200);
  await still(page, cfg, m, "drill");
  await saveManifest(cfg, m);
}

export async function shotTrack(page, cfg) {
  const m = await loadManifest(cfg);
  await desktop(page);
  await setBowler(page, cfg, cfg.ids.club);
  await go(page, cfg, "/progress?metric=front_knee_angle_ffc_deg", 3500);
  await closeToasts(page);
  await still(page, cfg, m, "progress");
  await go(page, cfg, "/workload", 3500);
  await still(page, cfg, m, "workload");
  await scrollTo(page, "h2, h3", "weeks|month|calendar", 96).catch(() => undefined);
  await still(page, cfg, m, "workload_2");
  await go(page, cfg, "/squad", 3000);
  await still(page, cfg, m, "squad");
  await go(page, cfg, `/session/${cfg.ids.retestSession}`, 3500);
  await still(page, cfg, m, "session");
  await go(page, cfg, "/library", 3200);
  await still(page, cfg, m, "library");
  await go(page, cfg, "/", 3500);
  await still(page, cfg, m, "home");
  await go(page, cfg, `/ball/${cfg.ids.flight}?tab=flight`, 4500);
  await still(page, cfg, m, "flight");
  await scrollTo(page, "h2, h3, p", "pitch map|Where it pitched|Line and length", 16).catch(() => undefined);
  await still(page, cfg, m, "flight_2");
  await saveManifest(cfg, m);
}

/** Four phone screens at 390 x 844, three device pixels per CSS pixel. */
export async function shotPhone(page, cfg) {
  const m = await loadManifest(cfg);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await setBowler(page, cfg, cfg.ids.club);
  for (const [name, hash, wait] of [
    ["ph_home", "/", 3200],
    ["ph_review", `/ball/${cfg.ids.hero}?step=front_foot&check=front_leg_landing`, 4800],
    ["ph_lesson", "/improve/learn/front_foot", 3200],
    ["ph_plan", "/improve", 3200],
    ["ph_capture", "/capture", 3000],
  ]) {
    await go(page, cfg, hash, wait);
    await closeToasts(page);
    await still(page, cfg, m, name);
  }
  await desktop(page);
  await saveManifest(cfg, m);
}
