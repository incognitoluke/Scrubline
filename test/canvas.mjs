// Canvas and timeline editing in the studio, without a render (fast): text boxes, scenes (delete, lengthen, shorten,
// ripple, hold, exits, the music), and what the bake writes for them. Render parity lives in test/render-parity.mjs.
//
//   npm run test:canvas          (needs Playwright with Chromium, and Python 3 for the bake checks)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createStudio } from "../src/studio.mjs";
import { addVertical } from "./formats.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
function loadPlaywright() {
  for (const b of [ROOT, process.cwd()]) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  for (const p of (process.env.NODE_PATH || "").split(path.delimiter).concat(["/usr/local/lib/node_modules", "/usr/lib/node_modules"])) { try { return createRequire(path.join(p, "noop.js"))(path.join(p, "playwright")); } catch {} }
  throw new Error("this test needs Playwright (npm i playwright)");
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-canvas-"));
const proj = path.join(tmp, "project");
fs.cpSync(path.join(ROOT, "examples", "northstar-launch"), proj, { recursive: true, filter: (p) => !/[/\\](dist|renders|node_modules)([/\\]|$)/.test(p) });
// test-only changes to the copy: the outro gets an exit (its words fade out over its last 0.4 s), and "Introducing" a font-size tween
const patch = (rel, from, to) => { const f = path.join(proj, rel), t = fs.readFileSync(f, "utf8"); assert.ok(t.includes(from), rel + " changed shape"); fs.writeFileSync(f, t.replace(from, to)); };
patch("compositions/03-outro.html", `window.__timelines = window.__timelines || {};`, `tl.to(["#outro-word", "#outro-url"], { opacity: 0, duration: 0.4, ease: "none" }, 2.6);
      window.__timelines = window.__timelines || {};`);
patch("compositions/01-title.html", `window.__timelines = window.__timelines || {};`, `tl.fromTo("#title-eb", { fontSize: 30 }, { fontSize: 32, duration: 0.3 }, 0.3);
      window.__timelines = window.__timelines || {};`);
addVertical(proj);
const writeOv = (o) => fs.writeFileSync(path.join(proj, "overrides.json"), JSON.stringify({ text: {}, styles: {}, tokens: {}, timing: {}, ...o }, null, 2));
writeOv({});

const { chromium } = loadPlaywright();
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
const studio = await createStudio({ project: proj, port: 4900 + Math.floor(Math.random() * 90), token: false });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const until = async (what, fn, ms = 15000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 100)); } };
const ov = () => JSON.parse(fs.readFileSync(path.join(proj, "overrides.json"), "utf8"));
const open = async (q = "") => { await page.goto(`${studio.origin}/studio/${q}`); await page.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 }); await page.waitForTimeout(300); };
const S = (fn, arg) => page.evaluate(fn, arg);
const film = () => S(() => ({ dur: window.scrubline.state.fmt.duration, scenes: window.scrubline.state.mounts.map((m) => [m.cid, +m.start.toFixed(3), +m.dur.toFixed(3)]),
  music: window.scrubline.state.lanes.find((l) => l.root)?.dur }));
const center = (id) => S((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; }, id);
const handle = (h) => S((h) => { const r = document.querySelector(`#scrubline-canvas [data-h="${h}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, h);
const drag = async (from, dx, dy, steps = 8) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx, from.y + dy, { steps }); await page.mouse.up(); await page.waitForTimeout(350); };
const bake = (fmt = "") => { const out = path.join(tmp, "dist" + fmt); fs.rmSync(out, { recursive: true, force: true }); execFileSync("python3", [path.join(ROOT, "tools", "bake.py"), proj, out], { stdio: "ignore" }); return (rel) => fs.readFileSync(path.join(out, rel), "utf8"); };

try {
  // ---------------------------------------------------------------- text boxes
  await open("?t=2.2");
  let sub = await center("title-sub"); const h0 = sub.h, fs0 = await S(() => parseFloat(getComputedStyle(document.getElementById("title-sub")).fontSize));
  await page.mouse.click(sub.x, sub.y);
  await until("text handles", () => S(() => !!document.querySelector('#scrubline-canvas [data-h="e"]')));
  const e0 = await handle("e"); const k = await S(() => window.scrubline.state.k);
  await drag(e0, -(1920 - 380) * k / 2, 0);                                   // the right side in: a ~1150 px box, from both sides? no: the left stays
  let b = ov().box.landscape["title:title-sub"];
  assert.ok(b.width > 300 && b.width < 1300, "a side handle sets the box width: " + JSON.stringify(b));
  await drag(await handle("e"), -(b.width - 360) * k, 0);
  b = ov().box.landscape["title:title-sub"]; sub = await center("title-sub");
  assert.ok(b.width < 420, "narrower: " + b.width); assert.ok(sub.h > h0 * 1.8, `a narrower box rewraps the text (height ${h0.toFixed(1)} → ${sub.h.toFixed(1)})`);
  await drag(await handle("se"), 30 * k * 4, 10 * k * 4);
  b = ov().box.landscape["title:title-sub"];
  const fs1 = await S(() => parseFloat(getComputedStyle(document.getElementById("title-sub")).fontSize));
  assert.ok(b.fontScale > 1.05 && Math.abs(fs1 - fs0 * b.fontScale) < 0.6, `a corner scales the type: ×${b.fontScale} → ${fs1}px`);
  assert.equal(await S(() => +document.querySelector('[data-num="bfs"]').value), +(fs0 * b.fontScale).toFixed(1), "the inspector shows the resulting font size");
  console.log(`text box: a side handle rewraps (height ${h0.toFixed(0)} → ${sub.h.toFixed(0)} px) ✓ · a corner scales the type (${fs0} → ${fs1.toFixed(1)} px, shown in the inspector) ✓`);
  // a font-size tween in the scene disables the box fields, and the canvas offers scale instead
  const eb = await center("title-eb"); await page.mouse.click(eb.x, eb.y);
  await until("inspector", () => S(() => !!document.querySelector('[data-num="bfs"]')));
  assert.ok(await S(() => document.querySelector('[data-num="bfs"]').disabled && document.querySelector('[data-num="bw"]').disabled), "the size fields are greyed out");
  assert.ok(await S(() => !document.querySelector('#scrubline-canvas [data-h="e"]') && !!document.querySelector('[data-num="tw"]')), "no box handles; Size (scale) offered instead");
  console.log("text box: a scene that tweens the font size greys the fields out and offers scale ✓");
  writeOv({}); await open("?t=0.1");

  // ---------------------------------------------------------------- scenes: delete the middle one, ripple, restore
  const f0 = await film();
  assert.deepEqual(f0.scenes, [["title", 0, 2.4], ["features", 2.4, 4.8], ["outro", 7.2, 3]]);
  await page.hover('.sl-scene[data-cid="features"]'); await page.click('[data-sdel="features"]');
  assert.match(await page.textContent("#scrubline-confirm"), /Delete Features \(4\.8 s\)\?.*The film becomes 5\.4 s/s);
  await page.click("#scrubline-confirm [data-ok]");
  let f1 = await film();
  assert.deepEqual(f1.scenes, [["title", 0, 2.4], ["outro", 2.4, 3]], "later scenes move up"); assert.equal(f1.dur, 5.4); assert.equal(f1.music, 5.4, "the music is cut at the new end");
  await S(() => window.scrubline.seek(3)); assert.ok(await S(() => !document.getElementById("m-outro").hidden && document.getElementById("m-features").hidden), "the outro plays at 3 s now");
  await until("saved", () => (ov().scenes || {}).landscape?.features?.removed === true);
  const dist = bake();
  const idx = dist("index.html");
  assert.ok(!/data-composition-id="features"/.test(idx), "the bake drops the mount");
  assert.match(idx, /data-composition-id="outro"[^>]*data-start="2\.4" data-duration="3"/); assert.match(idx, /data-composition-id="main"[^>]*data-duration="5\.4"/);
  assert.match(idx, /<audio[^>]*data-duration="5\.4"[^>]*data-fade-out="0\.8"/, "the music is cut, its fade-out moves with the end");
  assert.ok(await S(() => !!document.querySelector('[data-srestore="features"]')), "a chip with Restore where it was");
  await page.click('[data-srestore="features"]');
  assert.deepEqual((await film()).scenes, f0.scenes, "Restore brings it all back"); assert.equal((await film()).dur, 10.2);
  console.log("scenes: deleting the middle scene ripples the outro to 2.4 s, the film and the music to 5.4 s (studio and bake) ✓ · Restore brings it back ✓");

  // ---------------------------------------------------------------- lengthen: hold the last frame; hold before the exit
  const opacity = (t) => S((t) => { window.scrubline.seek(t); return +getComputedStyle(document.getElementById("outro-word")).opacity; }, t);
  await S(() => window.scrubline.state.mounts.find((m) => m.cid === "features")).then(() => {});
  await page.click('.sl-scene[data-cid="features"]');                         // a click selects the scene: its panel
  await until("scene panel", () => S(() => !!document.querySelector('[data-num="s-len"]')));
  await page.fill('[data-num="s-len"]', "6"); await page.press('[data-num="s-len"]', "Enter");
  let f2 = await film();
  assert.deepEqual(f2.scenes, [["title", 0, 2.4], ["features", 2.4, 6], ["outro", 8.4, 3]]); assert.equal(f2.dur, 11.4);
  const card = (t) => S((t) => { window.scrubline.seek(t); return document.getElementById("feat-chip").getBoundingClientRect().top; }, t);
  assert.equal(await card(7.19), await card(8.3), "a longer scene holds its last frame");
  assert.ok(await S(() => !document.getElementById("m-features").hidden), "and stays on screen");
  // the outro has an exit: lengthening it holds before the exit, which plays at the new end
  const hdl = await S(() => { const r = document.querySelector('[data-sh="outro"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const pxPerS = await S(() => { const tr = document.getElementById("scrubline-tl-tracks").querySelector(".sl-tlrow").getBoundingClientRect().width; const s = window.scrubline.state; return tr / (s.v1 - s.v0); });
  await drag(hdl, pxPerS * 1.0, 0, 10);
  await until("saved", () => (ov().scenes.landscape.outro || {}).holdExit != null);
  let e2 = ov().scenes.landscape.outro;
  assert.ok(e2.duration > 3.8 && e2.duration < 4.2 && e2.holdExit === true, "lengthened, Hold before the exit on by default: " + JSON.stringify(e2));
  const end = 8.4 + e2.duration;
  assert.equal(await opacity(8.4 + 2.9), 1, "the exit no longer plays at the old end");
  assert.ok(await opacity(end - 0.2) < 0.75 && await opacity(end - 0.01) < 0.06, "it plays at the new end");
  await page.click('.sl-scene[data-cid="outro"]'); await until("outro panel", () => S(() => !!document.querySelector("[data-hold-exit]")));
  await page.uncheck("[data-hold-exit]");
  assert.ok(await opacity(8.4 + 3.1) < 0.05 && await opacity(end - 0.05) < 0.05, "without it, the scene holds its (faded-out) last frame");
  await page.check("[data-hold-exit]");
  // shortening into the exit warns; Keep the exit moves it earlier
  await page.fill('[data-num="s-len"]', "2.2"); await page.press('[data-num="s-len"]', "Enter");
  await until("cut warning", () => S(() => /cuts into Outro's exit/.test(document.getElementById("scrubline-toasts").textContent)));
  await until("saved", () => ov().scenes.landscape.outro.duration === 2.2);
  assert.equal(ov().scenes.landscape.outro.holdExit, undefined, "the exit isn't kept until asked");
  await page.click('#scrubline-toasts button:has-text("Keep the exit")');
  await until("kept", () => ov().scenes.landscape.outro.holdExit === true);
  assert.ok(await opacity(8.4 + 1.75) > 0.95 && await opacity(8.4 + 2.19) < 0.06, "Keep the exit: it plays before the new end");
  const d2 = bake()("compositions/03-outro.html"), i2 = bake()("index.html");
  assert.match(d2, /"exitTo": 2\.2/); assert.match(i2, /data-composition-id="outro"[^>]*data-start="8\.4" data-duration="2\.2"/);
  console.log("scenes: lengthening holds the last frame ✓ · Hold before the exit plays it at the new end ✓ · shortening warns, Keep the exit moves it earlier ✓ (studio and bake)");

  // the film longer than the music: a warning
  await page.click('.sl-scene[data-cid="title"]'); await until("title panel", () => S(() => !!document.querySelector('[data-num="s-len"]')));
  await page.fill('[data-num="s-len"]', "5"); await page.press('[data-num="s-len"]', "Enter");
  await until("music warning", () => S(() => /longer than the music/.test(document.getElementById("scrubline-toasts").textContent)));
  console.log("scenes: a warning when the film runs longer than the music ✓");
  assert.deepEqual(errors, []);
  console.log("OK");
} finally {
  await browser.close(); await studio.close();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log("kept", tmp);
}
