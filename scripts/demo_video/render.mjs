/**
 * Renders the film's frames: opens the composition page, seeks to each frame and screenshots it.
 * `page` is a Puppeteer page; frames land in `out` as 00000.jpg, 00001.jpg and so on.
 */
import { mkdir, writeFile } from "node:fs/promises";

export const SIZE = { width: 1920, height: 1080 };

export async function openFilm(page, url) {
  await page.setViewport({ ...SIZE, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => document.title === "ready", { timeout: 120000 });
  return page.evaluate(() => ({ frames: window.film.frames, duration: window.film.duration, fps: window.film.fps, scenes: window.film.scenes }));
}

export async function renderFrames(page, { url, out, from = 0, to = null, quality = 96, reload = true }) {
  const info = reload ? await openFilm(page, url) : await page.evaluate(() => ({ frames: window.film.frames, duration: window.film.duration, fps: window.film.fps, scenes: window.film.scenes }));
  await page.setViewport({ ...SIZE, deviceScaleFactor: 1 });
  const last = Math.min(to ?? info.frames - 1, info.frames - 1);
  await mkdir(out, { recursive: true });
  for (let f = from; f <= last; f++) {
    await page.evaluate((n) => window.film.seek(n), f);
    await page.screenshot({ path: `${out}/${String(f).padStart(5, "0")}.jpg`, type: "jpeg", quality });
  }
  await writeFile(`${out}/film.json`, JSON.stringify(info, null, 1));
  return { ...info, from, to: last };
}
