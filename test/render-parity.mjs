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
const TIMES = [0.45, 1.2, 2.2, 3.0, 4.5, 6.4, 7.6, 8.5, 10.0, 10.3];   // about three per scene (edited: title 0–2.4, features 2.4–6.6, outro 6.6–10.4)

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
    "title:title-w0": { rotateY: 20 },                                            // a tilt offset on a wrapper inside a perspective parent
  } },
  hidden: { landscape: ["title:title-sub", "features:feat-card-bolt"] },
  box: { landscape: {
    "features:feat-p-share": { width: 260, fontScale: 1.1 },                    // a paragraph in a card: rewrapped, larger type
    "outro:outro-url": { fontScale: 1.4 },
  } },
  trim: { landscape: {
    "features:feat-chip": { out: 3.9, fade: 0.2 },                              // no exit: hidden (fading) from 3.9 s into the scene
    "outro:outro-word": { in: 0.3 },                                            // the word's entrance starts earlier
  } },
  keyframes: { landscape: {                                                   // Effect Controls: keys replace the scene's own animation of a property
    "title:title-star": {                                                       // (it also has a layout edit above: they compose)
      opacity: [{ t: 0, v: 0, ease: "power2.out" }, { t: 0.9, v: 1, ease: "hold" }, { t: 1.6, v: 0.35 }],
      position: [{ t: 0.2, v: [0, 0], ease: [0.33, 0, 0.2, 1] }, { t: 2.0, v: [-260, 120] }],
    },
    "outro:outro-url": { color: [{ t: 0.4, v: "#F4EDE0", ease: "linear" }, { t: 1.6, v: "#E09378" }] },   // a colour change
    "features:feat-card-board": { bright: [{ t: 0, v: 1.6 }], blur: [{ t: 0, v: 0, ease: "linear" }, { t: 3, v: 6 }] },   // adjustments: brightness + blur compose
    "outro:outro-word": { bright: [{ t: 0, v: 0.6 }], sat: [{ t: 0, v: 0 }] },  // over the scene's own blur tween
    "features:feat-w0": {                                                        // the Pop preset (In), as the studio writes it
      scale: [{ t: 0.4, v: 0.5, ease: "back.out(1.7)" }, { t: 0.8, v: 1 }], opacity: [{ t: 0.4, v: 0, ease: "power2.out" }, { t: 0.8, v: 1 }], _preset: { in: { id: "pop", dur: 0.4 } } },
    "title:title-w0": { tiltX: [{ t: 0.6, v: -90, ease: "back.out(1.6)" }, { t: 0.92, v: -25 }] },        // 3D (spec 03): the flip ends tilted
    "title:title-w1": { depth: [{ t: 0.9, v: 0, ease: "power2.out" }, { t: 1.6, v: -300 }], persp: [{ t: 0, v: 700 }],   // depth seen through a perspective,
      tiltY: [{ t: 0.9, v: 0 }, { t: 1.6, v: 25 }], anchor: [{ t: 0, v: [0, 50] }] },                                  // a turn about its left edge
    "title:title-eb": { skew: [{ t: 0.3, v: [0, 0] }, { t: 1.0, v: [-12, 4] }] },                                     // skew, under a layout edit
  } },
  styles: { "title-glow": { mixBlendMode: "screen" } },                        // a blend mode (a static style)
  inserts: { landscape: {                                                     // layers added in the studio (07 §2): in the scene before its script
    "features:ins-1": { kind: "image", src: "assets/icons/star.svg", at: 0.4, dur: 3, box: { x: 1500, y: 80, w: 240, h: 240 }, z: "top" },
    "outro:ins-2": { kind: "text", text: "Out now", style: { fontSize: "72px", fontWeight: "700", color: "#F4EDE0" }, at: 0.3, dur: 2.5, box: { x: 120, y: 120, w: 700 } },
  } },
  scenes: { landscape: {
    "features": { duration: 4.2 },                                              // shorter: the outro moves up to 6.6 s
    "outro": { duration: 3.8, holdExit: true },                                 // longer, its exit (added below) at the new end
  } },
};
const EDIT_END = 2.4 + 4.2 + 3.8, BASE_END = 10.2;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-parity-"));
const proj = path.join(tmp, "project");
fs.cpSync(SAMPLE, proj, { recursive: true, filter: (p) => !/[/\\](dist|renders|node_modules)([/\\]|$)/.test(p) });
// the outro gets an exit (its words fade out over its last 0.4 s), so "Hold before the exit" is checked in the render too
{ const f = path.join(proj, "compositions", "03-outro.html"), t = fs.readFileSync(f, "utf8"), at = "window.__timelines = window.__timelines || {};";
  assert.ok(t.includes(at)); fs.writeFileSync(f, t.replace(at, `tl.to(["#outro-word", "#outro-url"], { opacity: 0, duration: 0.4, ease: "none" }, 2.6);\n      ${at}`)); }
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
  const baked = tree(dist);                                                   // what the bake wrote (Hyperframes adds its own files when it renders)
  run("npx", ["-y", HF, "render", "--quiet", "-o", mp4, "."], { cwd: dist, timeout: 900000 });
  const out = {};
  for (const t of TIMES) { const f = path.join(tmp, `${tag}-render-${t}.png`); run("ffmpeg", ["-loglevel", "error", "-y", "-ss", String(t), "-i", mp4, "-frames:v", "1", f]); out[t] = fs.existsSync(f) ? rgb(f) : null; }
  return { out, mp4, baked };
}
const tree = (d) => { const out = {}; const walk = (p) => { for (const f of fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const q = path.join(p, f.name); if (f.isDirectory()) walk(q); else out[path.relative(d, q)] = fs.readFileSync(q).toString("base64"); } }; walk(d); return out; };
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
    if (t >= BASE_END) {                                                       // only the edited film is this long: no yardstick, a plain bound
      const edit = meanDiff(s1[t], r1[t]); console.log(`t=${t.toFixed(2)}s studio↔render (edited film only): ${edit.toFixed(2)}`);
      assert.ok(edit < 3, `at ${t}s the edited studio and render differ by ${edit.toFixed(2)}`); continue;
    }
    const base = meanDiff(s0[t], r0[t]), edit = meanDiff(s1[t], r1[t]), changed = meanDiff(r0[t], r1[t]);
    worst = Math.max(worst, edit - base);
    console.log(`t=${t.toFixed(2)}s studio↔render: untouched ${base.toFixed(2)}, edited ${edit.toFixed(2)} · the edits changed the render by ${changed.toFixed(2)}`);
    assert.ok(edit - base <= TOL, `at ${t}s the edited studio and render differ by ${edit.toFixed(2)} (untouched: ${base.toFixed(2)}); tolerance ${TOL}`);
    const sc = t < 2.4 ? "title" : t < 6.6 ? "features" : "outro"; changedIn[sc] = Math.max(changedIn[sc] || 0, changed);
  }
  for (const [sc, c] of Object.entries(changedIn)) assert.ok(c > 0.2, `the edits didn't change the render of ${sc}`);
  console.log(`parity: studio and render match with edits (worst extra difference ${worst.toFixed(2)} ≤ ${TOL}) ✓`);
  // the inserts are in the render where the studio draws them (an image in Features, a text in the outro)
  const region = (buf, x0, y0, x1, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * 1920 + x) * 3; s += buf[i] + buf[i + 1] + buf[i + 2]; n++; } return s / n / 3; };
  for (const [t, box, what] of [[3.0, [1520, 100, 1720, 300], "image insert"], [7.6, [120, 120, 520, 210], "text insert"]]) {
    const r = region(r1[t], ...box), b = region(r0[t], ...box), st = region(s1[t], ...box);
    console.log(`${what} at ${t} s: render ${r.toFixed(1)} (without it ${b.toFixed(1)}), studio ${st.toFixed(1)}`);
    assert.ok(Math.abs(r - b) > 4, `the ${what} isn't in the render`); assert.ok(Math.abs(r - st) < 4, `the studio and the render draw the ${what} differently`);
  }
  // the exit plays at the outro's new end in the render too: at 10.0 s (3.4 s in) the words are still there, at 10.3 s they're fading
  const word = (buf) => { let s = 0, n = 0; for (let y = 520; y < 640; y++) for (let x = 560; x < 1360; x++) { const i = (y * 1920 + x) * 3; s += buf[i] + buf[i + 1] + buf[i + 2]; n++; } return s / n / 3; };
  console.log(`exit in the render: word brightness ${word(r1[10.0]).toFixed(1)} at 10.0 s, ${word(r1[10.3]).toFixed(1)} at 10.3 s (studio ${word(s1[10.0]).toFixed(1)} / ${word(s1[10.3]).toFixed(1)})`);
  assert.ok(word(r1[10.0]) > word(r1[10.3]) + 15, "the held exit plays at the new end in the render");
  assert.ok(EDIT_END > BASE_END);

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

  // 4. determinism: the same version bakes to the same bytes and renders to the same frames
  writeOv(EDITS);
  const { mp4: v1, baked: b1 } = renderFrames("det1"), { mp4: v2, baked: b2 } = renderFrames("det2");
  assert.ok(Object.keys(b1).length > 5 && JSON.stringify(b1) === JSON.stringify(b2), "two bakes of the same version are byte-identical");
  const fmd5 = (f) => run("ffmpeg", ["-loglevel", "error", "-i", f, "-map", "0:v", "-f", "framemd5", "-"]).toString().split("\n").filter((l) => /^\d/.test(l)).map((l) => l.split(",").pop().trim());
  const h1 = fmd5(v1), h2 = fmd5(v2), same = h1.filter((h, i) => h === h2[i]).length;
  console.log(`determinism: two bakes byte-identical ✓ · two renders: ${same} of ${h1.length} frames identical${fs.readFileSync(v1).equals(fs.readFileSync(v2)) ? ", and the MP4s byte-identical" : ""}`);
  assert.equal(h1.length, h2.length); assert.equal(same, h1.length, "every frame of the two renders is identical");
  await ctx.close();
  console.log("OK");
} finally {
  await browser.close(); await studio.close();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log("kept", tmp);
}
