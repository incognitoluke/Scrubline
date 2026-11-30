// Render parity: hand edits look the same in the studio and in the exported film.
//
//   npm run test:render            (needs Playwright with Chromium, ffmpeg, Python 3, and npx able to run Hyperframes)
//
// On a copy of the sample project it sets studio edits (overrides.json: every bucket the studio writes), then for a
// handful of times in each scene compares the studio's frame (frame mode, what scrubline_frame returns) with the same
// frame of a real Hyperframes render of the baked project (tools/bake.py, which is what Export runs). The studio and
// Hyperframes don't draw the untouched film identically either (text antialiasing, a 1 px shift), so the yardstick is
// the same comparison without edits: with edits the difference may not grow by more than a small tolerance. It also
// checks that the edits did change the render, and that an edited element's own animation still plays from its new place.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createStudio } from "../src/studio.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
const SAMPLE = path.join(ROOT, "examples", "northstar-launch");
const HF = "hyperframes@" + (JSON.parse(fs.readFileSync(path.join(SAMPLE, "package.json"), "utf8")).scripts.render.match(/hyperframes@([\d.]+)/) || [, "0.9.104"])[1];
const TOL = +(process.env.PARITY_TOL || 1.5);           // mean |Δ| (0–255) the edits may add to the studio-vs-render difference
const TIMES = [0.45, 1.2, 2.2, 3.0, 4.5, 6.8, 7.6, 8.5, 10.0];   // three per scene: title 0–2.4, features 2.4–7.2, outro 7.2–10.2

function loadPlaywright() {
  for (const b of [ROOT, process.cwd()]) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  for (const p of (process.env.NODE_PATH || "").split(path.delimiter).concat(["/usr/local/lib/node_modules", "/usr/lib/node_modules"])) { try { return createRequire(path.join(p, "noop.js"))(path.join(p, "playwright")); } catch {} }
  throw new Error("render parity needs Playwright (npm i playwright)");
}

export const EDITS = {
  transform: { landscape: {
    "title:title-star": { x: 300, y: 80, scale: 1.5, rotate: 30 },                // an image: moved, scaled and rotated
    "title:title-eb": { y: -60, rotate: -8 },                                     // text that slides in (y 20 → 0)
    "features:feat-card-board": { x: -40, y: 30, scale: 0.8 },                    // a group (a card), in a flex row
    "outro:outro-mark": { x: -300, scaleX: 1.4, scaleY: 0.7 },                    // an SVG, ratio unlocked
  } },
  hidden: { landscape: ["title:title-sub", "features:feat-card-bolt"] },
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-parity-"));
const proj = path.join(tmp, "project");
fs.cpSync(SAMPLE, proj, { recursive: true, filter: (p) => !/[/\\](dist|renders|node_modules)([/\\]|$)/.test(p) });
const writeOv = (o) => fs.writeFileSync(path.join(proj, "overrides.json"), JSON.stringify({ text: {}, styles: {}, tokens: {}, timing: {}, ...o }, null, 2));

const { chromium } = loadPlaywright();
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
const studio = await createStudio({ project: proj, port: 4500 + Math.floor(Math.random() * 400), token: false });
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28, ...opts });

/** Studio frames (frame mode, as scrubline_frame) as raw RGB at the film's size. */
async function studioFrames(tag) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(), out = {};
  for (const t of TIMES) {
    await page.goto(`${studio.origin}/studio/?frame=1&format=landscape&t=${t}`);
    await page.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 });
    await page.waitForTimeout(250);
    const f = path.join(tmp, `${tag}-studio-${t}.png`);
    await page.locator("#scrubline-frame").screenshot({ path: f });
    out[t] = rgb(f);
  }
  await ctx.close(); return out;
}
/** Bake, render with Hyperframes, and pull the same frames out of the MP4. */
function renderFrames(tag) {
  const dist = path.join(tmp, tag + "-dist"), mp4 = path.join(tmp, tag + ".mp4");
  run("python3", [path.join(ROOT, "tools", "bake.py"), proj, dist]);
  run("npx", ["-y", HF, "render", "--quiet", "-o", mp4, "."], { cwd: dist, timeout: 900000 });
  const out = {};
  for (const t of TIMES) { const f = path.join(tmp, `${tag}-render-${t}.png`); run("ffmpeg", ["-loglevel", "error", "-y", "-ss", String(t), "-i", mp4, "-frames:v", "1", f]); out[t] = rgb(f); }
  return { out, mp4 };
}
const rgb = (png) => run("ffmpeg", ["-loglevel", "error", "-i", png, "-vf", "scale=1920:1080", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
const meanDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

try {
  // 1. the untouched film: how far apart the studio and Hyperframes draw it anyway
  writeOv({});
  const s0 = await studioFrames("base"), { out: r0 } = renderFrames("base");
  // 2. with every edit
  writeOv(EDITS);
  const s1 = await studioFrames("edit"), { out: r1 } = renderFrames("edit");
  let worst = 0; const changedIn = {};
  for (const t of TIMES) {
    const base = meanDiff(s0[t], r0[t]), edit = meanDiff(s1[t], r1[t]), changed = meanDiff(r0[t], r1[t]);
    worst = Math.max(worst, edit - base);
    console.log(`t=${t.toFixed(2)}s studio↔render: untouched ${base.toFixed(2)}, edited ${edit.toFixed(2)} · the edits changed the render by ${changed.toFixed(2)}`);
    assert.ok(edit - base <= TOL, `at ${t}s the edited studio and render differ by ${edit.toFixed(2)} (untouched: ${base.toFixed(2)}); tolerance ${TOL}`);
    const sc = t < 2.4 ? "title" : t < 7.2 ? "features" : "outro"; changedIn[sc] = Math.max(changedIn[sc] || 0, changed);
  }
  for (const [sc, c] of Object.entries(changedIn)) assert.ok(c > 0.2, `the edits didn't change the render of ${sc}`);
  console.log(`parity: studio and render match with edits (worst extra difference ${worst.toFixed(2)} ≤ ${TOL}) ✓`);

  // 3. a moved element still plays its own animation, from the new place: "Introducing" slides up 20 px (0.3 s → 0.6 s)
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); const page = await ctx.newPage();
  await page.goto(`${studio.origin}/studio/?frame=1&format=landscape&t=0.3`); await page.waitForFunction(() => window.__scrublineReady === true);
  const at = (t) => page.evaluate((t) => { window.scrubline.seek(t); const r = document.getElementById("title-sub").getBoundingClientRect(); return r.top; }, t);
  writeOv({ transform: { landscape: { "title:title-sub": { x: 120, y: -200, scale: 1.3, rotate: 10 } } } });
  await page.reload(); await page.waitForFunction(() => window.__scrublineReady === true);
  const m0 = await at(1.5), m1 = await at(1.65), m2 = await at(2.3);
  writeOv({});
  await page.reload(); await page.waitForFunction(() => window.__scrublineReady === true);
  const u0 = await at(1.5), u1 = await at(1.65), u2 = await at(2.3);
  console.log(`animation under the edit: untouched ${(u0 - u2).toFixed(1)} px of slide, moved ${(m0 - m2).toFixed(1)} px; mid-slide ${(u1 - u2).toFixed(1)} / ${(m1 - m2).toFixed(1)}`);
  assert.ok(Math.abs((m0 - m2) / 1.3 - (u0 - u2)) < 2.5, "the moved element's slide-in isn't its own any more");
  assert.ok(m2 < u2 - 150, "the move didn't apply");
  console.log("animations: a moved, scaled and rotated element still slides in, from its new place ✓");
  await ctx.close();
  console.log("OK");
} finally {
  await browser.close(); await studio.close();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log("kept", tmp);
}
