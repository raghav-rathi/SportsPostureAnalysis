#!/usr/bin/env node
/**
 * Runs the two browser steps of the demo film in a Chrome started with --remote-debugging-port.
 *
 *   node make_film.mjs capture --studio http://127.0.0.1:8100 --data-dir /tmp/seam/studio \
 *        --seed /tmp/seam/seed.json --clips /tmp/seam/clips --out /tmp/seam/cap
 *   node make_film.mjs render --film http://127.0.0.1:8200/compose/index.html --out /tmp/seam/frames
 *
 * `capture --only shotNumbers,shotTrack` runs some of the shots again. `render --from 3560 --to 3733` draws
 * part of the film again. Both take `--chrome` (default http://127.0.0.1:9222).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import puppeteer from "puppeteer-core";
import * as shots from "./capture.mjs";
import { SCENES } from "./compose/timeline.js";
import { renderFrames } from "./render.mjs";

/** Later shots need what earlier ones leave behind: the confirmed frame rate, the uploaded ball, the focus. */
const ORDER = ["shotFps", "shotHero", "shot3d", "shotUpload", "shotReview", "shotNumbers", "shotDraw", "shotCompare", "shotImprove", "shotTrack", "shotPhone"];

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

async function capture(page, opt) {
  for (const key of ["studio", "data-dir", "seed", "clips", "out"]) if (!opt[key]) throw new Error(`capture needs --${key}`);
  const seed = await readJson(opt.seed);
  const clips = await readJson(new URL("./clips.json", import.meta.url));
  const ball = (label) => seed.balls.find((b) => b.label === label)?.delivery_id;
  const pro = clips.pro.clips[0];
  const cfg = {
    base: opt.studio.replace(/\/$/, ""),
    out: opt.out,
    token: (await readFile(path.join(opt["data-dir"], "install_token"), "utf8")).trim(),
    ids: {
      club: seed.bowlers.club,
      pro: seed.bowlers.pro,
      lee: ball(pro.label),
      cmpA: ball(clips.club.compare_first),
      flight: "del_demo_rear_240", // the studio's own synthetic sample with a simulated ball
      retestSession: seed.sessions.club_1,
    },
    leeEvents: pro.events,
    uploadClip: path.join(opt.clips, `${clips.club.live.stem}.mp4`),
    uploadLabel: clips.club.live.label,
  };
  // The ball the review, numbers and compare shots use is the one shotUpload sends through the page.
  const uploaded = await readJson(path.join(opt.out, "manifest.json")).then((m) => m.facts?.upload?.deliveryId, () => null);
  cfg.ids.hero = cfg.ids.cmpB = uploaded;

  const names = opt.only ? opt.only.split(",") : ORDER;
  for (const name of names) {
    if (!ORDER.includes(name)) throw new Error(`unknown shot ${name}; shots are ${ORDER.join(", ")}`);
    if (name !== "shotUpload" && ORDER.indexOf(name) > ORDER.indexOf("shotUpload") && !cfg.ids.hero) throw new Error(`${name} needs shotUpload to run first`);
    const t0 = Date.now();
    const got = await shots[name](page, cfg);
    if (name === "shotUpload") cfg.ids.hero = cfg.ids.cmpB = got.deliveryId;
    console.log(`${name}: ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}

async function render(page, opt) {
  for (const key of ["film", "out"]) if (!opt[key]) throw new Error(`render needs --${key}`);
  const info = await renderFrames(page, { url: opt.film, out: opt.out, from: Number(opt.from ?? 0), to: opt.to === undefined ? null : Number(opt.to) });
  const cards = new Set(SCENES.filter((s) => s.type === "card").map((s) => s.id));
  const cues = info.scenes.filter((s) => cards.has(s.id)).map((s) => s.start);
  console.log(`frames ${info.from} to ${info.to} of ${info.frames} at ${info.fps} fps`);
  console.log(`music: --seconds ${info.duration.toFixed(2)} --cues ${cues.join(",")}`);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    chrome: { type: "string", default: "http://127.0.0.1:9222" },
    studio: { type: "string" },
    "data-dir": { type: "string" },
    seed: { type: "string" },
    clips: { type: "string" },
    out: { type: "string" },
    only: { type: "string" },
    film: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
  },
});
const step = { capture, render }[positionals[0]];
if (!step) {
  console.error("usage: make_film.mjs capture|render [options]; see the comment at the top of this file");
  process.exit(2);
}
const browser = await puppeteer.connect({ browserURL: values.chrome, defaultViewport: null });
const page = await browser.newPage();
try {
  await step(page, values);
} finally {
  await page.close();
  await browser.disconnect();
}
