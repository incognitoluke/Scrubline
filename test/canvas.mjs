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
import { copySample } from "./sample.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
function loadPlaywright() {
  for (const b of [ROOT, process.cwd()]) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  for (const p of (process.env.NODE_PATH || "").split(path.delimiter).concat(["/usr/local/lib/node_modules", "/usr/lib/node_modules"])) { try { return createRequire(path.join(p, "noop.js"))(path.join(p, "playwright")); } catch {} }
  throw new Error("this test needs Playwright (npm i playwright)");
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-canvas-"));
const proj = path.join(tmp, "project");
copySample(proj, { recursive: true, filter: (p) => !/[/\\](dist|renders|node_modules)([/\\]|$)/.test(p) });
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
  writeOv({}); await open("?t=0.1");

  // ---------------------------------------------------------------- trim: the entrance and exit move with the edges
  // "NORTHSTAR" (outro-word) enters 0.6–1.2 s and, in this copy, exits 2.6–3.0 s with the URL (one tween for both)
  const word = (t) => S((t) => { window.scrubline.seek(t); const el = document.getElementById("outro-word"), w = el.parentElement.hasAttribute("data-scrubline-wrap") ? +getComputedStyle(el.parentElement).opacity : 1; return +getComputedStyle(el).opacity * w; }, t);
  await S(() => window.scrubline.seek(8)); await page.click('#scrubline-tl-labels [data-key="outro:outro-word"]');
  await until("timing row", () => S(() => !!document.querySelector('[data-num="t-start"]')));
  assert.equal(await S(() => document.querySelectorAll('.sl-tbar[data-key="outro:outro-word"] .scrubline-ph').length), 2, "entrance and exit shaded on the bar");
  assert.ok(await S(() => !document.querySelector('[data-num="tr-in"], [data-num="tr-out"]') && !/Entrance \d/.test(document.getElementById("scrubline-insp").textContent)), "no On screen fields: the bar's ends and keyframes do that now");
  // an on-screen time saved earlier (or by Claude) still plays and is named in the inspector
  writeOv({ trim: { landscape: { "outro:outro-word": { in: 0.2, out: 2.2 } } } }); await open("?t=8&format=landscape");
  await page.click('#scrubline-tl-labels [data-key="outro:outro-word"]');
  await until("trim note", () => S(() => /On screen from 0\.20 s until 2\.20 s/.test(document.getElementById("scrubline-insp").textContent)));
  assert.ok(await word(7.2 + 0.15) < 0.05 && await word(7.2 + 0.85) > 0.95, "the entrance starts at in (0.2 s)");
  assert.ok(await word(7.2 + 1.75) > 0.95 && await word(7.2 + 2.21) < 0.05, "the exit ends at out (2.2 s)");
  // an item with no exit: dragging the right end of its bar hides it from there
  const ebOp = (t) => S((t) => { window.scrubline.seek(t); const el = document.getElementById("title-eb"), w = el.parentElement.hasAttribute("data-scrubline-wrap") ? +getComputedStyle(el.parentElement).opacity : 1; return +getComputedStyle(el).opacity * w; }, t);
  assert.ok(await ebOp(2.3) > 0.95, "on screen to the scene's end");
  await S(() => window.scrubline.seek(1.0));
  await page.click('#scrubline-tl-labels [data-key="title:title-eb"]');
  const b2 = await S(() => { const b = document.querySelector('.sl-tbar[data-key="title:title-eb"]').getBoundingClientRect(); return { x: b.right - 2, y: b.top + b.height / 2 }; });
  const pps = await S(() => { const s = window.scrubline.state; return document.querySelector(".sl-tlrow").getBoundingClientRect().width / (s.v1 - s.v0); });
  await drag(b2, -pps * 1.0, 0, 10);
  await until("saved", () => (ov().trim || {}).landscape?.["title:title-eb"]?.out != null);
  const out = ov().trim.landscape["title:title-eb"].out;
  assert.ok(out > 1.2 && out < 1.6, "the right end set out: " + out);
  assert.ok(await ebOp(out - 0.05) > 0.95 && await ebOp(out + 0.02) < 0.05, `no exit: hidden from out (${out} s)`);
  const d3 = bake()("compositions/03-outro.html"); assert.match(d3, /"trim": \{"outro-word": \{"in": 0\.2, "out": 2\.2\}\}/);
  console.log(`trim: in/out move the entrance (0.6 → 0.2 s) and the exit (to end at 2.2 s) ✓ · shaded on the bar, named in the inspector ✓ · no exit: hidden from out (${out} s, from the bar's end) ✓ · baked ✓`);

  // ---------------------------------------------------------------- several at once; a pinch and a twist; Apply to all formats
  await S(() => window.scrubline.seek(1.9)); await page.click('#scrubline-tl-labels [data-key="title:title-star"]');
  await page.click('.sl-tbar[data-key="title:title-w0"]', { modifiers: ["Shift"] });
  await until("2 selected", () => S(() => /2 items selected/.test(document.getElementById("scrubline-insp").textContent)));
  const trimsBefore = ov().trim.landscape;
  assert.ok(trimsBefore["title:title-eb"] && trimsBefore["outro:outro-word"], "the earlier trims are saved");
  await page.locator("#scrubline-frame").focus(); await page.keyboard.press("Delete");
  await until("both hidden", () => (ov().hidden || {}).landscape?.length === 2);
  assert.deepEqual(ov().hidden.landscape, ["title:title-star", "title:title-w0"]);
  await page.keyboard.press("Escape"); await page.keyboard.press("Control+z");
  await until("undone", () => !(ov().hidden || {}).landscape);
  await new Promise((r) => setTimeout(r, 400));                             // let a late save land, if there were one
  assert.deepEqual(ov().trim?.landscape, trimsBefore, "one Cmd/Ctrl+Z undoes only the Delete: the earlier trims stay");
  await page.keyboard.press("Control+Shift+z");
  await until("redone", () => (ov().hidden || {}).landscape?.length === 2);
  await page.locator("#scrubline-frame").focus(); await page.keyboard.press("Control+z");
  await until("undone again", () => !(ov().hidden || {}).landscape);
  // typing in one field is one step, however many keystrokes; a click elsewhere ends it
  await page.click('#scrubline-tl-labels [data-key="title:title-eb"]');
  const txt = page.locator('[data-text-id="title-eb"]'); await txt.click(); await txt.press("End"); await txt.pressSequentially("abc", { delay: 30 });
  await until("typed", () => /abc$/.test((ov().text || {})["title-eb"] || ""));
  await page.locator("#scrubline-frame").focus(); await page.keyboard.press("Control+z");
  await until("typing undone in one step", () => !(ov().text || {})["title-eb"]);
  assert.deepEqual(ov().trim?.landscape, trimsBefore, "undoing the typing leaves the trims alone");
  await page.keyboard.press("Escape");
  console.log("multi-select: Shift-click adds a bar; Delete hides both, one Cmd/Ctrl+Z brings back only them (the trims stay) ✓ · redo ✓ · typing in a field is one step ✓");
  await page.click('#scrubline-tl-labels [data-key="title:title-w1"]'); await S(() => window.scrubline.seek(1.9)); const w1 = await center("title-w1");
  await until("w1 selected", () => S(() => window.scrubline.state.sel === "title:title-w1"));
  await S(({ x, y }) => {                                                    // two fingers: spread to 1.5× and twist 30°
    const f = document.getElementById("scrubline-frame"), ev = (type, id, px, py) => f.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: id === 11, clientX: px, clientY: py, bubbles: true, cancelable: true, button: 0, buttons: 1 }));
    ev("pointerdown", 11, x - 40, y); ev("pointerdown", 12, x + 40, y);
    const a = Math.PI / 6; ev("pointermove", 12, x + 60 * Math.cos(a), y + 60 * Math.sin(a)); ev("pointermove", 11, x - 60 * Math.cos(a), y - 60 * Math.sin(a));
    ev("pointerup", 12, x + 60 * Math.cos(a), y + 60 * Math.sin(a)); ev("pointerup", 11, x - 60 * Math.cos(a), y - 60 * Math.sin(a));
  }, w1);
  await until("pinched", () => !!(ov().transform || {}).landscape?.["title:title-w1"]);
  await until("pinch saved", () => (ov().box || {}).landscape?.["title:title-w1"]);
  const pz = ov().transform.landscape["title:title-w1"], pb = ov().box.landscape["title:title-w1"];
  assert.ok(Math.abs(pz.rotate - 30) < 1 && Math.abs(pb.fontScale - 1.5) < 0.02, "pinch to scale (text: its type), twist to rotate: " + JSON.stringify([pz, pb]));
  console.log(`touch: a pinch scales the type (×${pb.fontScale}) and a twist rotates (${pz.rotate}°) ✓`);
  await page.click('.sl-scene[data-cid="features"]'); await until("panel", () => S(() => !!document.querySelector('[data-num="s-len"]')));
  await page.fill('[data-num="s-len"]', "4"); await page.press('[data-num="s-len"]', "Enter");
  await until("apply button", () => S(() => !!document.querySelector("[data-apply-all]")));
  await page.click("[data-apply-all]");
  await until("copied", () => (ov().scenes || {}).vertical?.features?.duration === 4);
  const o3 = ov();
  assert.deepEqual(o3.trim.vertical, o3.trim.landscape, "on-screen times copied"); assert.ok(!(o3.transform || {}).vertical, "layout edits stay per format");
  await open("?format=vertical&t=0.1");
  assert.deepEqual((await film()).scenes, [["title", 0, 2.4], ["features", 2.4, 4], ["outro", 6.4, 3]], "9:16 has the copied scene length");
  assert.ok(await S(() => !document.querySelector("[data-scrubline-wrap] > #title-w1")), "and not the 16:9 move");
  console.log("formats: Apply to all formats copies the timeline edits to 9:16 ✓ · the 16:9 layout edit stays in 16:9 ✓");
  // ---------------------------------------------------------------- the eye on a layer: hidden in this studio only, never saved or rendered
  await open("?t=1.9");
  const vis = (id) => S((id) => getComputedStyle(document.getElementById(id)).visibility, id);
  const before = JSON.stringify(ov());
  await page.click('[data-peek="title:title-glow"]');
  assert.equal(await vis("title-glow"), "hidden"); assert.equal(await S(() => window.scrubline.state.sel), null, "the eye doesn't select the layer");
  await page.waitForTimeout(400); assert.equal(JSON.stringify(ov()), before, "nothing saved");
  const fp = await browser.newPage(); await fp.goto(`${studio.origin}/studio/?frame=1&t=1.9`); await fp.waitForFunction(() => window.__scrublineReady === true);
  assert.equal(await fp.evaluate(() => getComputedStyle(document.getElementById("title-glow")).visibility), "visible", "frames (scrubline_frame, exports) still show it"); await fp.close();
  await page.reload(); await page.waitForFunction(() => window.scrubline?.state?.layers?.length > 0); assert.equal(await vis("title-glow"), "hidden", "kept for this tab");
  await page.click('[data-peek="title:title-glow"]'); assert.equal(await vis("title-glow"), "visible");
  console.log("eye: a layer hides in the studio only (not saved, not in frames or exports), kept for the tab, shown again ✓");

  // ---------------------------------------------------------------- Effect Controls: keyframes per property (docs/keyframe-editor.md)
  // The star's own tween: fromTo opacity 0 → 1, scale 0.4 → 1, rotation -90 → 0 over 0–0.6 s (back.out). Its keys are read from
  // the scene; editing a property makes it an override that replaces only that property's animation; the bake plays it too.
  {
  fs.writeFileSync(path.join(proj, "overrides.json"), JSON.stringify({ text: {}, styles: {}, tokens: {}, timing: {} }));
  await open("?t=0.3&format=landscape");
  await page.click('.sl-tl__lbl[data-key="title:title-star"]');
  const kfGrp = page.locator('details[data-grp="kf"]');
  if (!(await kfGrp.evaluate((d) => d.open))) await kfGrp.locator("summary").click();
  await until("effect controls", () => S(() => !!document.querySelector('.scrubline-kf[data-kf="opacity"]')));
  assert.ok(await S(() => document.getElementById("scrubline").classList.contains("sl-studio--kf")), "the right panel widens for Effect Controls");
  await page.waitForTimeout(600);                                            // the panels slide to their new widths
  const kfs = await S(() => [...document.querySelectorAll(".scrubline-kf[data-kf]")].map((k) => k.dataset.kf + k.dataset.i).sort());
  assert.deepEqual(kfs, ["opacity0", "opacity1", "rotation0", "rotation1", "scale0", "scale1"], "the scene's own keys, two per animated property: " + kfs);
  assert.ok(await S(() => document.querySelector('.scrubline-kf[data-kf="opacity"]').classList.contains("is-src")), "keys from the scene are marked as such");
  // scrub the panel's playhead: the panel re-renders on every seek, and the drag must keep following the mouse (not jump to the end)
  {
    const rb = await page.locator("[data-ec-ruler]").boundingBox(), T = await S(() => { const t = [...document.querySelectorAll(".scrubline-ec__tick")].map((x) => [parseFloat(x.style.left), +x.textContent]); return { p0: t[0], p1: t[t.length - 1] }; });
    const xAt = (t) => rb.x + rb.width * (T.p0[0] + (t - T.p0[1]) * (T.p1[0] - T.p0[0]) / (T.p1[1] - T.p0[1])) / 100, y = rb.y + rb.height / 2;
    await page.mouse.move(xAt(0.1), y); await page.mouse.down(); await page.mouse.move(xAt(0.5), y, { steps: 6 });
    const mid = await S(() => window.scrubline.state.cur); await page.mouse.move(xAt(0.2), y, { steps: 6 }); const back = await S(() => window.scrubline.state.cur); await page.mouse.up();
    assert.ok(Math.abs(mid - 0.5) < 0.06 && Math.abs(back - 0.2) < 0.06, `the panel's playhead follows the drag (at 0.5 s: ${mid}, back at 0.2 s: ${back})`);
    await page.mouse.click(xAt(0.3), y); await page.waitForTimeout(250);                   // let the panel redraw at the new time
  }
  // drag the opacity end key from 0.6 s to about 0.3 s (snaps to frames)
  const kb = await page.locator('.scrubline-kf[data-kf="opacity"][data-i="1"]').boundingBox(), lane = await page.locator('[data-ec-lane="opacity"]').boundingBox();
  const W = await S(() => { const t = [...document.querySelectorAll(".scrubline-ec__tick")].map((x) => [parseFloat(x.style.left), +x.textContent]); return { p0: t[0], p1: t[t.length - 1] }; });
  const pxPerS = lane.width * ((W.p1[0] - W.p0[0]) / 100) / (W.p1[1] - W.p0[1]);
  await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2); await page.mouse.down(); await page.mouse.move(kb.x + kb.width / 2 - 0.3 * pxPerS, kb.y + kb.height / 2, { steps: 8 }); await page.mouse.up();
  await until("opacity keys saved", () => ov().keyframes?.landscape?.["title:title-star"]?.opacity);
  let op = ov().keyframes.landscape["title:title-star"].opacity;
  assert.equal(op.length, 2); assert.equal(op[0].t, 0); assert.ok(Math.abs(op[1].t - 0.3) < 0.05, "dragged to ~0.3 s: " + JSON.stringify(op));
  assert.ok(Math.abs(op[1].t * 30 - Math.round(op[1].t * 30)) < 1e-3, "snapped to a frame");
  assert.ok(!ov().keyframes.landscape["title:title-star"].scale, "only the edited property is an override");
  const st = (t) => S((t) => { window.scrubline.seek(t); const e = document.getElementById("title-star"); return { o: +getComputedStyle(e).opacity, s: +gsap.getProperty(e, "scaleX"), x: +gsap.getProperty(e, "x") }; }, t);
  const a = await st(0.04), b2 = await st(op[1].t), c = await st(0.2);
  assert.ok(a.o < 0.9 && b2.o > 0.99, `opacity follows the keys: ${a.o} at 0.04 s, ${b2.o} at ${op[1].t} s`);
  assert.ok(c.s < 1.2 && Math.abs((await st(0.6)).s - 1) < 0.01 && c.s !== b2.s, "scale still plays the scene's own animation (0.6 s)");
  // Position: the stopwatch adds a key; a value at another time adds another; Hold from the context menu
  await st(0.1); await page.click('[data-ec-sw="position"]'); await page.waitForTimeout(200);
  await st(0.5); await page.fill('[data-ec-val="position"][data-ax="0"]', "200"); await page.press('[data-ec-val="position"][data-ax="0"]', "Enter");
  await until("position keys", () => ov().keyframes.landscape["title:title-star"].position?.length === 2);
  assert.ok(Math.abs((await st(0.3)).x - 100) < 1, "linear between the keys: x 100 at 0.3 s");
  await page.click('.scrubline-kf[data-kf="position"][data-i="0"]', { button: "right" });
  await page.click('.scrubline-ec__menu [data-mi="hold"]');
  await until("hold", () => ov().keyframes.landscape["title:title-star"].position[0].ease === "hold");
  assert.equal((await st(0.3)).x, 0, "a Hold key keeps its value until the next one");
  assert.ok(await S(() => document.querySelector('.scrubline-kf[data-kf="position"][data-i="0"]').classList.contains("is-hold")), "the glyph shows the interpolation");
  // the bar on the main timeline shows the keys; the bake plays them (the runtime's drivers, installed with the scene)
  assert.ok(await S(() => document.querySelectorAll('.sl-tbar[data-key="title:title-star"] .scrubline-kfm').length >= 2), "clip keyframes on the timeline bar");
  const read = bake();
  const scene = read("compositions/01-title.html");
  assert.ok(/ScrublineRuntime\.install\("title", \{[^<]*"keyframes": \{"title-star": \{[^<]*"opacity"/.test(scene), "the bake installs the keyframes");
  // the layer moves on the timeline: its keys move with it
  await page.click('.sl-tl__lbl[data-key="title:title-star"]');
  await page.fill('[data-num="t-start"]', "0.5"); await page.press('[data-num="t-start"]', "Enter");
  await until("keys follow the layer", () => ov().keyframes.landscape["title:title-star"].opacity[0].t >= 0.49);
  op = ov().keyframes.landscape["title:title-star"].opacity; assert.ok(Math.abs(op[0].t - 0.5) < 1e-3, "keys moved with the layer: " + JSON.stringify(op));
  // reset a property: back to the scene's own animation; undo brings it back
  await page.waitForTimeout(700);                                            // edits closer than 0.6 s are one undo step
  await page.click('[data-ec-reset="opacity"]');
  await until("opacity reset", () => !ov().keyframes?.landscape?.["title:title-star"]?.opacity);
  await page.waitForTimeout(700); await S(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press("Control+z");
  await until("undo", () => !!ov().keyframes?.landscape?.["title:title-star"]?.opacity);
  // the value graph: dragging a point up raises its value, all through the drag (each move re-renders the panel)
  await page.click('[data-ec-graph="scale"]');
  await until("scale graph", () => S(() => !!document.querySelector('[data-ec-graphlane="scale"] [data-gk="1"]')));
  const gd = await page.locator('[data-ec-graphlane="scale"] [data-gk="1"]').boundingBox();
  await page.mouse.move(gd.x + gd.width / 2, gd.y + gd.height / 2); await page.mouse.down(); await page.mouse.move(gd.x + gd.width / 2, gd.y + gd.height / 2 - 15, { steps: 6 }); await page.mouse.up();
  await until("scale keys saved", () => ov().keyframes?.landscape?.["title:title-star"]?.scale);
  const sc = ov().keyframes.landscape["title:title-star"].scale; assert.ok(sc[1].v > 1.02, "dragging the graph point up raised the value: " + JSON.stringify(sc));
  console.log("keyframes: the scene's own keys per property ✓ · drag (frame snap), only that property overridden ✓ · stopwatch, value → key, Hold ✓ · bar keys, bake ✓ · keys follow the layer ✓ · reset, undo ✓ · playhead scrub, graph drag ✓");
  }
  // ---------------------------------------------------------------- adjustments, blend mode and animation presets (docs/studio-editor/06-effects-and-presets.md)
  {
  // brightness and blur keyed together compose into one filter, in a fixed order; on the subtitle, whose own tween animates
  // blur (8 → 0 px over 1.5–1.8 s), a keyed brightness composes with the scene's blur as it plays
  writeOv({ keyframes: { landscape: { "title:title-star": { bright: [{ t: 0, v: 1.5 }], blur: [{ t: 0, v: 0, ease: "linear" }, { t: 1, v: 4 }] },
    "title:title-sub": { bright: [{ t: 0, v: 0.5 }] } } } });
  await open("?t=1.5&format=landscape");
  const filt = (id, t) => S(([id, t]) => { window.scrubline.seek(t); return getComputedStyle(document.getElementById(id)).filter; }, [id, t]);
  assert.equal(await filt("title-star", 0.5), "blur(2px) brightness(1.5)", "blur and brightness keyed together compose (blur first)");
  assert.equal(await filt("title-star", 2), "blur(4px) brightness(1.5)");
  const mid = await filt("title-sub", 1.6), end = await filt("title-sub", 2.2);
  assert.ok(/^blur\((?!0px)[\d.]+px\) brightness\(0\.5\)$/.test(mid) && /^blur\(0px\) brightness\(0\.5\)$/.test(end), `the scene's own blur tween keeps playing under a keyed brightness: ${mid} · ${end}`);
  await page.click('.sl-tl__lbl[data-key="title:title-sub"]');
  const kfg = page.locator('details[data-grp="kf"]'); if (!(await kfg.evaluate((d) => d.open))) await kfg.locator("summary").click();
  await until("adjustment rows", () => S(() => ["bright", "contrast", "sat", "hue", "grey"].every((p) => document.querySelector(`[data-ec-row="${p}"]`))));
  assert.ok(await S(() => document.querySelectorAll('.scrubline-kf[data-kf="blur"]').length === 2), "the scene's own blur keys are read from its filter tween");
  let read = bake(); assert.ok(/"bright": \[\{"t": 0, "v": 0\.5\}\]/.test(read("compositions/01-title.html")), "the bake installs the adjustments");
  // blend mode: a static style, in the studio and the bake
  await page.click('.sl-tl__lbl[data-key="title:title-star"]');
  const look = page.locator('details[data-grp="look"]'); if (!(await look.evaluate((d) => d.open))) await look.locator("summary").click();
  await page.selectOption("[data-blend]", "screen");
  await until("blend saved", () => ov().styles?.["title-star"]?.mixBlendMode === "screen");
  assert.equal(await S(() => getComputedStyle(document.getElementById("title-star")).mixBlendMode), "screen");
  read = bake(); assert.ok(/id="title-star"[^>]*mix-blend-mode: screen !important/.test(read("compositions/01-title.html")), "the bake writes the blend mode");
  console.log("adjustments: brightness + blur compose into one filter ✓ · a keyed brightness over the scene's own blur tween ✓ · rows, baked ✓ · blend mode (studio, bake) ✓");

  // presets: Slide up (Animate popover) writes position and opacity keys over one beat from the layer's start, ending at its resting place
  writeOv({});
  await open("?t=1.0&format=landscape");
  await page.click('.sl-tl__lbl[data-key="title:title-star"]');
  const rest = await S(() => { const e = document.getElementById("title-star"); return [+gsap.getProperty(e, "x"), +gsap.getProperty(e, "y")]; });
  const beat = await S(() => { const b = window.scrubline.state.beats; return (b[b.length - 1] - b[0]) / (b.length - 1); });
  await page.click("[data-animate]");
  await until("animate popover", () => S(() => !!document.querySelector('#scrubline-anim [data-preset="slide-up"]')));
  await page.click('#scrubline-anim [data-preset="slide-up"]');
  await until("options", () => S(() => !!document.querySelector("#scrubline-anim [data-an-apply]:not([disabled])")));
  assert.ok(await S(() => /Replaces the scene's own entrance of opacity/.test(document.getElementById("scrubline-anim").textContent)), "it warns that it replaces the scene's own fade-in");
  await page.click("#scrubline-anim [data-an-apply]");
  await until("slide up saved", () => ov().keyframes?.landscape?.["title:title-star"]?._preset?.in?.id === "slide-up");
  let K = ov().keyframes.landscape["title:title-star"];
  assert.ok(K.position && K.opacity, "position and opacity keys: " + JSON.stringify(K));
  assert.equal(K.position[0].t, 0); assert.equal(K.opacity[0].v, 0); assert.ok(Math.abs(K.position[0].v[1] - rest[1] - 120) < 0.01, "it starts 120 px lower");
  const endK = K.position.find((k) => Math.abs(k.t - beat) < 2e-3);
  assert.ok(endK && Math.abs(endK.v[0] - rest[0]) < 0.01 && Math.abs(endK.v[1] - rest[1]) < 0.01, `it ends at the resting place after one beat (${beat.toFixed(3)} s): ${JSON.stringify(K.position)} vs ${rest}`);
  const y0 = await S(() => { window.scrubline.seek(0.02); return +gsap.getProperty(document.getElementById("title-star"), "y"); });
  assert.ok(y0 > rest[1] + 60, "it plays: lower at the start " + y0);
  await until("chip", () => S(() => /In · Slide up/.test(document.querySelector('[data-pchip="title:title-star"]')?.textContent || "")));
  await page.keyboard.press("Escape");
  // Presets tab: a click applies Pop (replacing Slide up's position keys in its window); Wiggle loops, deterministically
  await page.click("#scrubline-tab-presets");
  await until("presets tab", () => S(() => !!document.querySelector('#scrubline-left [data-preset="pop"]')));
  await page.click('#scrubline-left [data-preset="pop"]');
  await until("pop saved", () => ov().keyframes?.landscape?.["title:title-star"]?._preset?.in?.id === "pop");
  K = ov().keyframes.landscape["title:title-star"];
  assert.ok(K.scale && K.scale[0].ease === "back.out(1.7)" && !K.position, "Pop writes scale (back.out) and takes Slide up's position keys away: " + JSON.stringify(K));
  await page.click('#scrubline-left [data-preset="wiggle"]');
  await until("wiggle saved", () => ov().keyframes?.landscape?.["title:title-star"]?._preset?.loop?.id === "wiggle");
  const w1 = JSON.stringify(ov().keyframes.landscape["title:title-star"].position);
  await page.click('#scrubline-left [data-preset="wiggle"]'); await page.waitForTimeout(400);
  assert.equal(JSON.stringify(ov().keyframes.landscape["title:title-star"].position), w1, "Wiggle is seeded: the same keys again");
  assert.ok(JSON.parse(w1)[0].t >= beat - 2e-3, "the loop starts after the In");
  await until("two chips", () => S(() => /In · Pop · Loop · Wiggle/.test(document.querySelector('[data-pchip="title:title-star"]')?.textContent || "")));
  // editing a key drops that preset's chip (its keys are ordinary keys now)
  await page.click('.sl-tl__lbl[data-key="title:title-star"]');
  if (!(await kfg.evaluate((d) => d.open))) await kfg.locator("summary").click();
  await until("scale reset", () => S(() => !!document.querySelector('[data-ec-reset="scale"]')));
  await page.click('[data-ec-reset="scale"]');
  await until("pop chip gone", () => !ov().keyframes.landscape["title:title-star"]._preset?.in && ov().keyframes.landscape["title:title-star"]._preset?.loop);
  console.log("presets: Slide up (popover) writes position + opacity keys ending at the resting place after one beat ✓ · the replace warning ✓ · chip ✓ · Pop from the Presets tab ✓ · seeded Wiggle after the In ✓ · editing drops the chip ✓");
  }
  assert.deepEqual(errors, []);
  console.log("OK");
} finally {
  await browser.close(); await studio.close();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log("kept", tmp);
}
