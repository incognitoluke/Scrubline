// three.js objects as layers (docs/studio-editor/04-3d-models.md), on test/fixtures/three-scene: a phone (a three.js group)
// turning and rising, a camera zooming in, a light the scene doesn't list, all on the scene's GSAP timeline.
//   - the studio lists the listed objects as layers ("hero:@phone", "hero:@camera") with keys read from the scene's tweens
//     (Position, Rotation in degrees, Scale; the camera's Field of view); the unlisted light stays in the Scripted row
//   - editing a rotation key writes overrides.json (radians), plays at once and changes the picture; an offset adds to the
//     scene's own motion without piling up; a camera key; a reset
//   - the bake installs the object edits; a real Hyperframes render matches the studio with them, frame-identical twice
//     (THREE_RENDER=0 skips the renders)
//   - over MCP: scrubline_project lists the objects; scrubline_set_override takes "@" keys and checks their properties
//
//   npm run test:three          (needs Playwright with Chromium, Python 3, and for the renders ffmpeg and npx able to run Hyperframes)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createStudio } from "../src/studio.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(here, "..");
const FIXTURE = path.join(here, "fixtures", "three-scene");
const HF = "hyperframes@" + (JSON.parse(fs.readFileSync(path.join(ROOT, "examples", "northstar-launch", "package.json"), "utf8")).scripts.render.match(/hyperframes@([\d.]+)/) || [, "0.9.104"])[1];
function loadPlaywright() {
  for (const b of [ROOT, process.cwd()]) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  for (const p of (process.env.NODE_PATH || "").split(path.delimiter).concat(["/usr/local/lib/node_modules", "/usr/lib/node_modules"])) { try { return createRequire(path.join(p, "noop.js"))(path.join(p, "playwright")); } catch {} }
  throw new Error("this test needs Playwright (npm i playwright)");
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-three-"));
const proj = path.join(tmp, "project");
fs.cpSync(FIXTURE, proj, { recursive: true });
const writeOv = (o) => fs.writeFileSync(path.join(proj, "overrides.json"), JSON.stringify({ text: {}, styles: {}, tokens: {}, timing: {}, ...o }, null, 2));
const ov = () => JSON.parse(fs.readFileSync(path.join(proj, "overrides.json"), "utf8"));
writeOv({});

const { chromium } = loadPlaywright();
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
const studio = await createStudio({ project: proj, port: 5100 + Math.floor(Math.random() * 90), token: false });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const until = async (what, fn, ms = 15000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("timed out: " + what); await new Promise((r) => setTimeout(r, 100)); } };
const open = async (q = "") => { await page.goto(`${studio.origin}/studio/${q}`); await page.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 }); await page.waitForTimeout(300); };
const S = (fn, arg) => page.evaluate(fn, arg);
/** The objects' values at a film time (the studio seeks there first). */
const at = (t) => S((t) => { window.scrubline.seek(t); const o = window.__scrublineObjects.hero.objects, p = o.phone.target, c = o.camera.target;
  return { rot: [p.rotation.x, p.rotation.y, p.rotation.z], y: p.position.y, s: p.scale.x, fov: c.fov }; }, t);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28, ...opts });
const rgb = (png) => run("ffmpeg", ["-loglevel", "error", "-i", png, "-vf", "scale=1920:1080", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
const meanDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
const shot = async () => { const f = path.join(tmp, "c" + Date.now() + ".png"); await page.locator("#hero-canvas").screenshot({ path: f }); return run("ffmpeg", ["-loglevel", "error", "-i", f, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]); };
const close = (a, b, eps = 1e-3) => Math.abs(a - b) < eps;
const openEC = async (key) => {
  await page.click(`.sl-tl__lbl[data-key="${key}"]`);
  const g = page.locator('details[data-grp="kf"]'); await until("effect controls group", () => g.count());
  if (!(await g.evaluate((d) => d.open))) await g.locator("summary").click();
  await until("keys", () => S(() => document.querySelectorAll(".scrubline-kf[data-kf]").length > 0));
};
const keysShown = () => S(() => [...document.querySelectorAll(".scrubline-kf[data-kf]")].map((k) => k.dataset.kf + k.dataset.i).sort());

let client = null;
try {
  // ---------------------------------------------------------------- layers and the scene's own keys
  await open("?t=1.5&format=landscape");
  const L = await S(() => window.scrubline.state.layers.flatMap((g) => g.layers).map((l) => ({ key: l.key, name: l.name, kind: l.kind })));
  const byKey = Object.fromEntries(L.map((l) => [l.key, l]));
  assert.ok(byKey["hero:@phone"] && byKey["hero:@phone"].name === "Phone" && byKey["hero:@phone"].kind === "3d", "the phone is a 3D layer: " + JSON.stringify(L));
  assert.ok(byKey["hero:@camera"] && byKey["hero:@camera"].name === "Camera", "the camera is a layer");
  assert.equal(byKey["hero:script"]?.name, "Scripted: 1 value not registered", "the light the scene doesn't list stays in the Scripted row, counted");
  await openEC("hero:@phone");
  assert.deepEqual(await keysShown(), ["pos30", "pos31", "rot30", "rot31"], "Position and Rotation keys from the phone's tweens");
  assert.ok(await S(() => !document.querySelector('[data-ec-row="opacity"], [data-ec-row="position"]') && !!document.querySelector('[data-ec-row="scale3"]') && !document.querySelector('[data-ec-row="fov"]')), "object properties only (no CSS rows, no lens on a mesh)");
  const ry0 = (await at(1.5)).rot[1];
  await page.waitForTimeout(150);
  const shown = await S(() => +document.querySelector('[data-ec-val="rot3"][data-ax="1"]').value);
  assert.ok(Math.abs(shown - ry0 * 180 / Math.PI) < 0.11, `rotation shown in degrees (${shown}° for ${ry0} rad)`);
  console.log("layers: Phone and Camera listed (3D), the unlisted light counted in the Scripted row ✓ · the phone's keys from its tweens, rotation in degrees ✓");

  // ---------------------------------------------------------------- edit a rotation key: overrides.json, the value, the picture
  const px0 = await shot();
  await page.fill('[data-ec-val="rot3"][data-ax="1"]', "90"); await page.press('[data-ec-val="rot3"][data-ax="1"]', "Enter");
  await until("rot3 keys saved", () => ov().keyframes?.landscape?.["hero:@phone"]?.rot3);
  const rk = ov().keyframes.landscape["hero:@phone"].rot3;
  assert.equal(rk.length, 3, "the scene's two keys and the new one: " + JSON.stringify(rk));
  const k15 = rk.find((k) => close(k.t, 1.5)); assert.ok(k15 && close(k15.v[1], Math.PI / 2, 1e-4), "stored in radians: " + JSON.stringify(k15));
  assert.ok(close(rk[0].t, 0.3) && close(rk[2].t, 2.7), "the scene's own keys kept their times");
  assert.ok(!ov().keyframes.landscape["hero:@phone"].pos3, "only the edited property is an override");
  assert.ok(close((await at(1.5)).rot[1], Math.PI / 2, 1e-4), "the phone turns to the key");
  const px1 = await shot(), d01 = meanDiff(px0, px1);
  assert.ok(d01 > 1, "the picture changed: " + d01.toFixed(2));
  assert.ok(await S(() => document.querySelectorAll('.sl-tbar[data-key="hero:@phone"] .scrubline-kfm').length >= 3), "the keys show on the phone's bar");
  console.log(`rotation: a key at 1.5 s → overrides.json (${k15.v[1].toFixed(5)} rad), the phone turns, the picture changes (Δ ${d01.toFixed(1)}) ✓`);

  // ---------------------------------------------------------------- an offset: added to the scene's own motion, never piling up
  const y06 = (await at(0.6)).y;
  await page.fill('[data-o3="y"]', "1"); await page.press('[data-o3="y"]', "Enter");
  await until("offset saved", () => ov().transform?.landscape?.["hero:@phone"]?.y === 1);
  await page.fill('[data-o3="ry"]', "10"); await page.press('[data-o3="ry"]', "Enter");
  await until("turn saved", () => ov().transform?.landscape?.["hero:@phone"]?.ry);
  assert.ok(close(ov().transform.landscape["hero:@phone"].ry, 10 * Math.PI / 180, 1e-4), "turn stored in radians");
  const a = await at(2), b = await at(2), c = await at(0.6);
  assert.ok(close(a.y, 1) && close(b.y, 1), `on the scene's resting place (0) + 1, seeked twice: ${a.y}, ${b.y}`);
  assert.ok(close(c.y, y06 + 1), `mid-animation too: ${c.y} = ${y06} + 1`);
  assert.ok(close((await at(1.5)).rot[1], Math.PI / 2 + 10 * Math.PI / 180, 1e-4), "the turn adds to the keyed rotation");
  console.log("offset: Move Y 1 and Turn Y 10° saved (scene units, radians), added to the scene's motion and to the keys, no pile-up on repeated seeks ✓");

  // ---------------------------------------------------------------- the camera's field of view
  await openEC("hero:@camera");
  assert.deepEqual(await keysShown(), ["fov0", "fov1"], "Field of view keys from the camera's tween");
  await S(() => window.scrubline.seek(1.5)); await page.waitForTimeout(150);
  await page.fill('[data-ec-val="fov"]', "20"); await page.press('[data-ec-val="fov"]', "Enter");
  await until("fov keys", () => ov().keyframes?.landscape?.["hero:@camera"]?.fov?.length === 3);
  assert.ok(close((await at(1.5)).fov, 20), "the camera zooms to the key");
  console.log("camera: Field of view keys from its tween, a key at 1.5 s plays ✓");

  // ---------------------------------------------------------------- reset: the scene's own rotation is back (the offset stays)
  await openEC("hero:@phone");
  await page.waitForTimeout(700);
  await page.click('[data-ec-reset="rot3"]');
  await until("rot3 reset", () => !ov().keyframes?.landscape?.["hero:@phone"]);
  assert.ok(close((await at(1.5)).rot[1], ry0 + 10 * Math.PI / 180, 1e-4), "back to the scene's own rotation, plus the turn");
  assert.ok(await S(() => !document.querySelector(".scrubline-stale")), "object edits aren't stale");
  assert.ok(await S(() => /Layout of Phone: moved 0, 1, 0, turned 0°, 10°, 0°/.test(document.getElementById("scrubline-insp").textContent)), "the edits list names the offset");
  console.log("reset: the scene's own rotation is back, the offset stays; nothing stale; the edits list says it ✓");

  // ---------------------------------------------------------------- the bake installs them
  const dist = path.join(tmp, "dist"); run("python3", [path.join(ROOT, "tools", "bake.py"), proj, dist]);
  const baked = fs.readFileSync(path.join(dist, "compositions", "01-hero.html"), "utf8");
  assert.ok(/ScrublineRuntime\.install\("hero", \{[^<]*"@camera": \{"fov"/.test(baked) && /"transform": \{"@phone": \{"ry"/.test(baked), "the bake installs the camera keys and the phone's offset");
  console.log("bake: the scene installs the object keyframes and offsets ✓");
  assert.deepEqual(errors, []);

  // ---------------------------------------------------------------- a real Hyperframes render matches the studio
  if (process.env.THREE_RENDER !== "0") {
    const TIMES = [0.4, 1.5, 3.2], TOL = +(process.env.PARITY_TOL || 1.5);
    const EDITS = { keyframes: { landscape: { "hero:@phone": { rot3: [{ t: 0.2, v: [0.4, -1.2, 0], ease: "power2.out" }, { t: 2.2, v: [-0.2, 1.1, 0.15] }] }, "hero:@camera": { fov: [{ t: 0, v: 55 }, { t: 3, v: 26 }] } } },
      transform: { landscape: { "hero:@phone": { x: -1.2, ry: 0.3, sx: 1.2, sy: 1.2, sz: 1.2 } } } };
    const studioFrames = async (tag) => {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }); const p = await ctx.newPage(), out = {};
      for (const t of TIMES) {
        await p.goto(`${studio.origin}/studio/?frame=1&format=landscape&t=${t}`); await p.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 }); await p.waitForTimeout(250);
        const f = path.join(tmp, `${tag}-studio-${t}.png`); await p.locator("#scrubline-frame").screenshot({ path: f }); out[t] = rgb(f);
      }
      await ctx.close(); return out;
    };
    const renderFrames = (tag) => {
      const d = path.join(tmp, tag + "-dist"), mp4 = path.join(tmp, tag + ".mp4");
      run("python3", [path.join(ROOT, "tools", "bake.py"), proj, d]);
      run("npx", ["-y", HF, "render", "--quiet", "-o", mp4, "."], { cwd: d, timeout: 900000 });
      const out = {}; for (const t of TIMES) { const f = path.join(tmp, `${tag}-render-${t}.png`); run("ffmpeg", ["-loglevel", "error", "-y", "-ss", String(t), "-i", mp4, "-frames:v", "1", f]); out[t] = rgb(f); }
      return { out, mp4 };
    };
    writeOv({}); const s0 = await studioFrames("base"), { out: r0 } = renderFrames("base");
    writeOv(EDITS); const s1 = await studioFrames("edit"), { out: r1, mp4: m1 } = renderFrames("edit");
    for (const t of TIMES) {
      const base = meanDiff(s0[t], r0[t]), edit = meanDiff(s1[t], r1[t]), changed = meanDiff(r0[t], r1[t]);
      console.log(`t=${t}s studio↔render: untouched ${base.toFixed(2)}, edited ${edit.toFixed(2)} · the edits changed the render by ${changed.toFixed(2)}`);
      assert.ok(edit - base <= TOL, `at ${t}s the edited studio and render differ by ${edit.toFixed(2)} (untouched ${base.toFixed(2)})`);
      assert.ok(changed > 0.5, `the edits changed the render at ${t}s`);
    }
    const { mp4: m2 } = renderFrames("edit2");
    const fmd5 = (f) => run("ffmpeg", ["-loglevel", "error", "-i", f, "-map", "0:v", "-f", "framemd5", "-"]).toString().split("\n").filter((l) => /^\d/.test(l)).map((l) => l.split(",").pop().trim());
    const h1 = fmd5(m1), h2 = fmd5(m2), same = h1.filter((h, i) => h === h2[i]).length;
    assert.equal(h1.length, h2.length); assert.equal(same, h1.length, `every frame of two renders is identical (${same} of ${h1.length})`);
    console.log(`render: keyed rotation, an offset and a camera FOV match the studio ✓ · two renders frame-identical (${same} frames) ✓`);
  } else console.log("render: skipped (THREE_RENDER=0)");

  // ---------------------------------------------------------------- MCP: the objects are listed, "@" keys are accepted
  writeOv({});
  const git = (...a) => execFileSync("git", a, { cwd: proj, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "three-scene");
  client = new Client({ name: "scrubline-three", version: "0.0.1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, "src", "mcp.mjs")],
    env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: String(4300 + Math.floor(Math.random() * 90)), SCRUBLINE_AUTO_THUMB: "0", SCRUBLINE_HOME: tmp, SCRUBLINE_NO_INSTALL: "1",
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" }, stderr: "ignore" }));
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return JSON.parse(r.content.find((x) => x.type === "text").text); };
  await call("scrubline_open", { repo: proj, open_browser: false });
  const hero = (await call("scrubline_project")).formats[0].scenes.find((s) => s.id === "hero");
  assert.deepEqual(hero.objects, [{ id: "phone", kind: "mesh", label: "Phone", animates: ["rot3", "pos3"] }, { id: "camera", kind: "camera", label: "Camera", animates: ["fov"] }], "scrubline_project lists the objects: " + JSON.stringify(hero));
  assert.deepEqual(hero.scripted_not_registered, ["key"], "and the script object it animates without listing it");
  const o1 = await call("scrubline_set_override", { kind: "keyframes", key: "hero:@phone", value: JSON.stringify({ rot3: [{ t: 0, v: [0, 0.5, 0] }, { t: 1, v: [0, 1, 0] }] }) });
  assert.equal(o1.keyframes.landscape["hero:@phone"].rot3.length, 2, "an object keyframe override is set");
  const o2 = await call("scrubline_set_override", { kind: "transform", key: "hero:@camera", value: JSON.stringify({ z: -1.5 }) });
  assert.deepEqual(o2.transform.landscape["hero:@camera"], { z: -1.5 }, "an object offset is set");
  const bad = await client.callTool({ name: "scrubline_set_override", arguments: { kind: "keyframes", key: "hero:@phone", value: JSON.stringify({ opacity: [{ t: 0, v: 1 }] }) } });
  assert.ok(bad.isError && /pos3, rot3, scale3, fov/.test(bad.content[0].text), "a CSS property on an object is refused");
  const bad2 = await client.callTool({ name: "scrubline_set_override", arguments: { kind: "keyframes", key: "hero:@phone", value: JSON.stringify({ rot3: [{ t: 0, v: [0, 1] }] }) } });
  assert.ok(bad2.isError, "a rotation needs three values");
  console.log("mcp: scrubline_project lists the objects and the unlisted one ✓ · scrubline_set_override takes \"@\" keyframes and offsets, refuses the wrong shapes ✓");
  console.log("OK");
} finally {
  if (client) await client.close().catch(() => {});
  await browser.close(); await studio.close();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log("kept", tmp);
}
