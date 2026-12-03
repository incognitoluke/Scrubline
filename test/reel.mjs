// A project shaped the way Hyperframes' own tools write one (the bug report of 2026-11-30): shots authored straight in
// index.html, and captions, titles and a CTA card as sub-compositions over them, their mounts formatted one attribute per
// line, in any order, one with no data-composition-id. A brand-new local repo with no comments file, driven over MCP:
//   - the studio finds every scene, plays the overlays together, shows each clip only in its window and lists the clips
//     as layers (and the hosted studio's copy of the parser, and tools/overrides.py, read the page the same way)
//   - a unit starts on a project nobody has commented on yet
//   - the studio follows a scene edit and a root-page edit live
//   - opening a second project keeps the first studio's link working; opening the first again gives the same link
//   - an open tab says so when its studio is closed
//
//   npm run test:reel
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { parseRoot } from "../src/compositions.js";
import { SAMPLE } from "./sample.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-reel-"));

// ---- the project
const ROOT = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script src="assets/vendor/gsap.min.js"></script>
    <style>
      html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: #000; }
      .clip { position: absolute; inset: 0; }
      .shot { display: grid; place-items: center; font: 700 120px sans-serif; color: #fff; }
    </style>
  </head>
  <body>
    <div
      id="root"
      data-composition-id="main"
      data-start="0"
      data-duration="12"
      data-width="1080"
      data-height="1920"
    >
      <div id="shot-1" class="clip shot" style="background:#b02" data-start="0" data-duration="4" data-track-index="0">ONE</div>
      <div id="shot-2" class="clip shot" style="background:#0a4" data-start="4" data-duration="4" data-track-index="0">TWO</div>
      <div id="shot-3" class="clip shot" style="background:#03c" data-start="8" data-duration="4" data-track-index="0">THREE</div>
      <div
        id="captions"
        data-composition-id="captions"
        data-composition-src="compositions/captions.html"
        data-start="0"
        data-duration="12"
        data-track-index="3"
      ></div>
      <div
        data-composition-src="./compositions/titles.html"
        data-duration="3"
        data-start="0"
        data-track-index="2"
      ></div>
      <div id="cta" data-track-index="2" data-composition-src="compositions/cta.html" data-start="9" data-duration="3"></div>
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
const scene = (cid, inner, js = "") => `<template>
  <style>#${cid}-root { position: absolute; inset: 0; }</style>
  <div id="${cid}-root" data-composition-id="${cid}" data-width="1080" data-height="1920">
${inner}
  </div>
  <script>
    (() => {
      const tl = gsap.timeline({ paused: true });
      ${js}
      window.__timelines = window.__timelines || {};
      window.__timelines["${cid}"] = tl;
    })();
  </script>
</template>
`;
const CAPTIONS = scene("captions", `    <p id="cap-1" class="clip" style="top:1500px;color:#fff;font:60px sans-serif;text-align:center" data-start="0.5" data-duration="3">first line</p>
    <p id="cap-2" class="clip" style="top:1500px;color:#fff;font:60px sans-serif;text-align:center" data-start="5" data-duration="3">second line</p>`);
const TITLES = scene("titles", `    <h1 id="title-head" style="position:absolute;top:300px;width:100%;text-align:center;color:#ff0;font:100px sans-serif">REEL</h1>`,
  `tl.fromTo("#title-head", { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0.2);`);
const CTA = scene("cta", `    <a id="cta-button" style="position:absolute;top:900px;left:340px;width:400px;padding:30px;background:#fff;color:#000;font:50px sans-serif;text-align:center">Try it</a>`,
  `tl.fromTo("#cta-button", { scale: 0.8 }, { scale: 1, duration: 0.4 }, 0);`);

function makeProject(dir) {
  fs.mkdirSync(path.join(dir, "compositions"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets", "vendor"), { recursive: true });
  fs.copyFileSync(path.join(SAMPLE, "assets", "vendor", "gsap.min.js"), path.join(dir, "assets", "vendor", "gsap.min.js"));
  fs.writeFileSync(path.join(dir, "index.html"), ROOT);
  fs.writeFileSync(path.join(dir, "compositions", "captions.html"), CAPTIONS);
  fs.writeFileSync(path.join(dir, "compositions", "titles.html"), TITLES);
  fs.writeFileSync(path.join(dir, "compositions", "cta.html"), CTA);
  fs.writeFileSync(path.join(dir, "hyperframes.json"), JSON.stringify({ name: path.basename(dir) }) + "\n");
  const sh = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  sh("init", "-q", "-b", "main"); sh("config", "user.email", "reel@example.com"); sh("config", "user.name", "Reel");
  sh("add", "-A"); sh("commit", "-qm", "initial");                       // a new local repo: no remote, no .scrubline yet
  return sh;
}

// ---- the page, read the same way everywhere
const expected = [
  { cid: "captions", src: "compositions/captions.html", start: 0, dur: 12 },
  { cid: "titles", src: "compositions/titles.html", start: 0, dur: 3 },
  { cid: "cta", src: "compositions/cta.html", start: 9, dur: 3 },
];
const files = { "compositions/titles.html": TITLES, "compositions/captions.html": CAPTIONS, "compositions/cta.html": CTA };
const parsed = parseRoot(ROOT, (r) => files[r] ?? null);
assert.deepEqual(parsed.scenes, expected, "src/compositions.js: every mount, any attribute order, the id from the scene file");
assert.equal(parsed.rootLayers, true);
assert.deepEqual(parsed.clips.map((c) => [c.id, c.start, c.dur]), [["shot-1", 0, 4], ["shot-2", 4, 4], ["shot-3", 8, 4]]);
// hosted/scenes.js carries a copy of the parser (it's a classic script): same answers
const scenesJs = fs.readFileSync(path.join(here, "..", "hosted", "scenes.js"), "utf8");
const block = scenesJs.slice(scenesJs.indexOf("  const HF = (() => {"), scenesJs.indexOf("  })();", scenesJs.indexOf("  const HF = (() => {")) + 7);
const HF = vm.runInNewContext(block + "\nHF;");
assert.deepEqual(JSON.parse(JSON.stringify(HF.parseRoot(ROOT, (r) => files[r] ?? null))), JSON.parse(JSON.stringify(parsed)), "hosted/scenes.js agrees with src/compositions.js");
const sample = fs.readFileSync(path.join(SAMPLE, "index.html"), "utf8");
assert.deepEqual(JSON.parse(JSON.stringify(HF.parseRoot(sample))), JSON.parse(JSON.stringify(parseRoot(sample))), "…on the sample too");
// tools/overrides.py: the same mounts, and an overlay's edit doesn't ripple
const py = execFileSync("python3", ["-c", `
import json, sys; sys.path.insert(0, ${JSON.stringify(path.join(here, "..", "tools"))}); import overrides as o
html = sys.stdin.read(); files = ${JSON.stringify(files)}
_, _, m = o.scene_mounts(html, lambda r: files.get(r))
out = o._scenes(html, {"titles": {"duration": 5}, "cta": {"removed": True}}, lambda r: files.get(r))
print(json.dumps({"mounts": [{"cid": x["cid"], "src": x["src"], "start": x["start"], "dur": x["dur"]} for x in m], "baked": out}))`], { input: ROOT, encoding: "utf8" });
const pyr = JSON.parse(py);
assert.deepEqual(pyr.mounts, expected, "tools/overrides.py reads the mounts as the studio does");
assert.match(pyr.baked, /data-composition-src="\.\/compositions\/titles\.html"\s+data-duration="5"\s+data-start="0"/, "an overlay gets its new length, and a data-start");
assert.ok(!/compositions\/cta\.html/.test(pyr.baked), "a deleted overlay's mount is gone");
assert.match(pyr.baked, /data-composition-id="main"[\s\S]*?data-duration="12"/, "overlay edits don't change the film's length");
console.log("parse: 3 scenes from multi-line mounts in any order (one without an id) ✓ · 3 clips ✓ · hosted copy agrees ✓ · overrides.py agrees, overlays don't ripple ✓");

// ---- over MCP, like Claude
const A = path.join(tmp, "reel"), B = path.join(tmp, "teaser");
makeProject(A); makeProject(B);
const client = new Client({ name: "scrubline-reel", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, "..", "src", "mcp.mjs")],
  env: { ...process.env, CLAUDE_CODE_REMOTE: "", SCRUBLINE_MODE: "local", SCRUBLINE_PORT: "4461", SCRUBLINE_AUTO_THUMB: "0", SCRUBLINE_HOME: tmp, SCRUBLINE_NO_INSTALL: "1" }, stderr: "inherit" }));
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); return r; };
const json = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);
let browser = null;
try {
  // a folder with several projects and none named: a choice for the user, not an error, and nothing opened
  const pick = json(await call("scrubline_open", { repo: tmp, open_browser: false }));
  assert.equal(pick.needs_choice, "project");
  for (const p of ["reel", "teaser"]) assert.ok(pick.projects.includes(p), "the choices list " + p);
  assert.match(pick.ask_the_user, /Ask the user which one/);
  assert.ok(!pick.studio_link, "no studio until the user picks");
  console.log("mcp: several projects → scrubline_open asks for the user's choice ✓");

  const openA = json(await call("scrubline_open", { repo: A, open_browser: false }));
  assert.deepEqual(openA.scenes, { portrait: ["main (index.html)", "captions", "titles", "cta"] }, "scrubline_open says what the studio shows");
  assert.ok(!openA.structure_note, "no inline-only warning: the overlays are scene files");
  const proj = json(await call("scrubline_project"));
  const f = proj.formats[0];
  assert.deepEqual(f.scenes.map((s) => s.id), ["main", "captions", "titles", "cta"]);
  assert.deepEqual(f.scenes[0].clips.map((c) => `${c.id} ${c.start}-${c.end}`), ["shot-1 0-4", "shot-2 4-8", "shot-3 8-12"], "the clips inside the root are listed");
  console.log("mcp: scrubline_open and scrubline_project list every scene and the root's clips ✓");

  // a fresh project: no .scrubline/comments.json, and the unit still starts and finishes
  assert.ok(!fs.existsSync(path.join(A, ".scrubline", "comments.json")));
  await call("scrubline_plan", { units: [{ id: "cta", title: "CTA wording", files: ["compositions/cta.html"] }, { id: "shots", title: "Retime the shots", files: ["index.html"] }] });
  await call("scrubline_unit_start", { id: "cta" });
  console.log("units: plan and start on a project nobody has commented on ✓");

  let pw = null; try { pw = createRequire(path.join(here, "..", "noop.js"))("playwright"); } catch {}
  if (!pw) { console.log("studio: skipped (no Playwright)"); }
  else {
    browser = await pw.chromium.launch().catch(() => pw.chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }));
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(openA.studio_link);
    await page.waitForFunction(() => window.scrubline?.state?.layers?.length > 0, null, { timeout: 60000 });
    const at = async (t) => { await page.evaluate((x) => window.scrubline.seek(x), t); return page.evaluate(() => {
      const shown = (id) => { const el = document.getElementById(id); if (!el) return null; const m = el.closest(".scrubline-mount"); return !m.hidden && getComputedStyle(el).visibility !== "hidden"; };
      return { mounts: window.scrubline.state.mounts.filter((m) => !m.el.hidden).map((m) => m.cid), shot1: shown("shot-1"), shot2: shown("shot-2"), cap1: shown("cap-1"), cap2: shown("cap-2"), head: shown("title-head"), cta: shown("cta-button") };
    }); };
    let v = await at(1);
    assert.deepEqual(v.mounts, ["main", "captions", "titles"], "at 1 s the captions and the title play together over the shots");
    assert.deepEqual([v.shot1, v.cap1, v.head], [true, true, true], "shot-1, the first caption and the title are on screen");
    assert.deepEqual([v.shot2, v.cap2, v.cta], [false, false, false], "clips are hidden outside their window (shot-2 and the second caption come later)");
    v = await at(5.5);
    assert.deepEqual(v.mounts, ["main", "captions"]); assert.deepEqual([v.shot1, v.shot2, v.cap1, v.cap2], [false, true, false, true]);
    v = await at(10);
    assert.deepEqual(v.mounts, ["main", "captions", "cta"], "the CTA over the last shot"); assert.equal(v.cta, true);
    const st = await page.evaluate(() => ({ dur: window.scrubline.state.fmt.duration, layers: window.scrubline.state.layers.flatMap((g) => g.layers.map((l) => g.m.cid + ":" + l.id)) }));
    assert.equal(st.dur, 12, "the film keeps its length: overlays don't push each other along");
    for (const want of ["main:shot-1", "main:shot-2", "main:shot-3", "captions:cap-1", "captions:cap-2", "titles:title-head", "cta:cta-button"]) assert.ok(st.layers.includes(want), "layer " + want);
    console.log("studio: overlays play together ✓ · clips only in their windows ✓ · 12 s film ✓ · clips and animated elements are layers ✓");

    // live: a scene file changes (a unit's edit), then the root page (a new shot)
    fs.writeFileSync(path.join(A, "compositions", "cta.html"), CTA.replace("Try it", "Start free"));
    await page.waitForFunction(() => document.getElementById("cta-button")?.textContent === "Start free", null, { timeout: 15000 });
    await call("scrubline_unit_done", { id: "cta", message: "CTA says Start free" });
    await call("scrubline_unit_start", { id: "shots" });
    fs.writeFileSync(path.join(A, "index.html"), ROOT.replace(`data-duration="4" data-track-index="0">THREE</div>`, `data-duration="2" data-track-index="0">THREE</div>
      <div id="shot-4" class="clip shot" style="background:#990" data-start="10" data-duration="2" data-track-index="0">FOUR</div>`));
    await page.waitForFunction(() => window.scrubline?.state?.layers?.some((g) => g.layers.some((l) => l.id === "shot-4")), null, { timeout: 20000 });
    v = await at(11); assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("shot-4")).visibility), "visible");
    await call("scrubline_unit_done", { id: "shots", message: "A fourth shot" });
    console.log("live: a scene edit swaps in place ✓ · a new shot in index.html shows up ✓ · both units committed ✓");

    // a second project: the first studio keeps working; opening the first again gives the same link
    const openB = json(await call("scrubline_open", { repo: B, open_browser: false }));
    assert.notEqual(openB.studio_link, openA.studio_link);
    assert.deepEqual(openB.other_studios.map((x) => x.studio_link), [openA.studio_link], "the first studio is reported as still running");
    for (const l of [openA.studio_link, openB.studio_link]) assert.equal((await fetch(l, { redirect: "manual" })).status, 302, "both links still open their studio");
    fs.writeFileSync(path.join(A, "compositions", "cta.html"), CTA.replace("Try it", "Still live"));
    await page.waitForFunction(() => document.getElementById("cta-button")?.textContent === "Still live", null, { timeout: 15000 });
    const again = json(await call("scrubline_open", { repo: A, open_browser: false }));
    assert.equal(again.studio_link, openA.studio_link, "opening the first project again gives the same link");
    assert.ok(again.same_link);
    console.log("studios: a second project leaves the first link working (and live) ✓ · reopening gives the same link ✓");

    // its tab says so when the studio is closed
    await call("scrubline_close");
    await page.waitForFunction(() => [...document.querySelectorAll(".sl-toast b")].some((b) => /studio was closed/i.test(b.textContent)), null, { timeout: 10000 });
    console.log("closed: the open tab says the studio was closed ✓");
  }
  const log = execFileSync("git", ["log", "--format=%s", "scrubline/reel"], { cwd: A, encoding: "utf8" });
  assert.match(log, /CTA says Start free/); assert.match(log, /A fourth shot/);
  assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: A, encoding: "utf8" }).trim(), "scrubline/reel");
  console.log("OK");
} finally {
  await browser?.close().catch(() => {});
  await client.close().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
