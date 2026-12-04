// Shared setup for recording the real Scrubline studio (record.mjs): a throwaway git repository holding the Lumen
// film at its skeleton, the studio from src/studio.mjs on it, and Chromium driven by Playwright.
// "Claude" is played through the same channels the MCP server uses: .scrubline/work.json, the studio's comments API,
// and git commits on the session branch.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../../..");
export const LUMEN = path.join(HERE, "lumen-launch");
const { createStudio } = await import(path.join(ROOT, "src/studio.mjs"));

export function loadPlaywright() {
  for (const b of [ROOT, process.cwd(), "/usr/local/lib/node_modules/x", "/usr/lib/node_modules/x"]) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  throw new Error("needs Playwright");
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "Claude", GIT_AUTHOR_EMAIL: "claude@example.com", GIT_COMMITTER_NAME: "Claude", GIT_COMMITTER_EMAIL: "claude@example.com" } }).trim();

/** The scene files at the skeleton stage: every scene mounted, a placeholder title and its timing. */
export function skeletonScene(cid, label) {
  return `<template>
  <style>#root { position: absolute; inset: 0; } .sk { position: absolute; left: 0; right: 0; top: 470px; text-align: center; font: 400 90px 'Archivo Black', sans-serif; color: rgba(244,241,255,.35); }
  .sk small { display: block; font: 500 30px Inter, sans-serif; letter-spacing: .3em; margin-top: 18px; }</style>
  <div id="root" data-composition-id="${cid}" data-width="1920" data-height="1080" class="lm-scene">
    <div class="sk" id="${cid}-placeholder">${label}<small>PLACEHOLDER · 3 S</small></div>
  </div>
  <script>
    (() => {
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#${cid}-placeholder", { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
      tl.set({}, {}, 3);
      window.__timelines = window.__timelines || {};
      window.__timelines["${cid}"] = tl;
    })();
  </script>
</template>
`;
}
export const SCENES = [["core", "01-core.html", "Core"], ["orbit", "02-orbit.html", "Orbit"], ["field", "03-field.html", "Field"], ["reveal", "04-reveal.html", "Reveal"]];

/** A fresh repository: main holds the brand assets, scrubline/lumen-launch the skeleton (Claude's first unit). */
export function makeRepo(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  const proj = path.join(dir, "lumen-launch");
  fs.cpSync(LUMEN, proj, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  fs.mkdirSync(path.join(proj, ".scrubline"), { recursive: true });
  fs.writeFileSync(path.join(proj, ".scrubline", "comments.json"), "[]\n");
  const comp = path.join(proj, "compositions"); const finals = {};
  for (const [cid, f, label] of SCENES) { finals[cid] = fs.readFileSync(path.join(comp, f), "utf8"); fs.writeFileSync(path.join(comp, f), skeletonScene(cid, label)); }
  git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "Lumen: brand, fonts and music");
  git(dir, "checkout", "-q", "-b", "scrubline/lumen-launch");
  return { proj, finals };
}

export async function startStudio(proj, port = 4970) {
  return createStudio({ project: proj, repo: path.dirname(proj), base: "main", port, token: false });
}

/** Claude's side of the work plan, as scrubline_plan / unit_start / unit_done write it. */
export function workFile(proj) {
  const f = path.join(proj, ".scrubline", "work.json");
  const w = { version: 1, branch: "scrubline/lumen-launch", created: new Date().toISOString(), units: [] };
  const save = () => { w.updated = new Date().toISOString(); fs.writeFileSync(f, JSON.stringify(w, null, 2)); };
  return {
    plan(units) { w.units = units.map((u) => ({ comment_ids: [], scenes: [], after: [], ...u, state: "queued" })); save(); },
    add(u) { w.units.push({ comment_ids: [], scenes: [], after: [], ...u, state: "queued" }); save(); },
    set(id, state) { const u = w.units.find((x) => x.id === id); u.state = state; u.owner = "claude"; u[state === "working" ? "started" : "finished"] = new Date().toISOString(); save(); },
  };
}
export const commit = (proj, msg) => { const d = path.dirname(proj); git(d, "add", "-A", "lumen-launch"); git(d, "commit", "-q", "-m", msg); };

/** A visible pointer (Playwright's mouse has none in a screencast): an arrow that follows mousemove, and a ring on click. */
export const CURSOR_SCRIPT = () => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.style.cssText = "position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))";
    c.innerHTML = '<svg viewBox="0 0 40 40" width="26" height="26"><path d="M6 4 L6 32 L14 25 L19 36 L24 34 L19 23 L30 23 Z" fill="#fff" stroke="#0E1312" stroke-width="2"/></svg>';
    document.body.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX - 4}px,${e.clientY - 3}px)`; }, true);
    addEventListener("mousedown", (e) => {
      const r = document.createElement("div");
      r.style.cssText = `position:fixed;left:${e.clientX - 18}px;top:${e.clientY - 18}px;width:36px;height:36px;border-radius:50%;border:3px solid #E49AA4;z-index:2147483646;pointer-events:none;transition:transform .35s ease-out,opacity .35s ease-out`;
      document.body.appendChild(r); requestAnimationFrame(() => { r.style.transform = "scale(1.9)"; r.style.opacity = "0"; }); setTimeout(() => r.remove(), 450);
    }, true);
  });
};

/** CDP screencast to numbered JPEGs, with wall-clock timestamps for an exact constant-frame-rate encode. */
export async function startRecording(page, dir) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page); const frames = []; const marks = [];
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const f = path.join(dir, `f${String(frames.length).padStart(6, "0")}.jpg`); fs.writeFileSync(f, Buffer.from(data, "base64"));
    frames.push({ f, t: metadata.timestamp }); cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
  return {
    mark(name) { marks.push({ name, t: Date.now() / 1000 }); },
    async stop() { await sleep(300); await cdp.send("Page.stopScreencast"); return { frames, marks }; },
  };
}

/** frames -> one constant 30 fps master, and each [from mark, to mark] span cut out as its own clip. */
export function encode({ frames, marks }, outDir, clips, { width = 2400 } = {}) {
  const tmp = path.join(path.dirname(frames[0].f), "list.txt");
  let s = "ffconcat version 1.0\n";
  frames.forEach((fr, i) => { const d = i + 1 < frames.length ? frames[i + 1].t - fr.t : 0.5; s += `file '${fr.f}'\nduration ${Math.max(d, 0.001).toFixed(4)}\n`; });
  s += `file '${frames.at(-1).f}'\n`; fs.writeFileSync(tmp, s);
  const master = path.join(path.dirname(frames[0].f), "master.mp4"), t0 = frames[0].t;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", tmp, "-vf", `fps=30,scale=${width}:-2:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-crf", "14", "-preset", "medium", master]);
  const at = (n) => { const m = marks.find((x) => x.name === n); if (!m) throw new Error("no mark " + n); return m.t - t0; };
  fs.mkdirSync(outDir, { recursive: true });
  for (const c of clips) {
    const a = at(c.from), b = at(c.to), len = b - a, speed = c.duration ? len / c.duration : 1, cut = len + (c.tail || 0) * speed;
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", a.toFixed(3), "-t", cut.toFixed(3), "-i", master, "-vf", `setpts=PTS/${speed.toFixed(5)},fps=30,format=yuv420p`, "-an",
      "-c:v", "libx264", "-crf", String(c.crf || 22), "-preset", "slow", "-profile:v", "high", "-movflags", "+faststart", path.join(outDir, c.name + ".mp4")]);
    console.log(`clip ${c.name}: ${len.toFixed(2)} s recorded → ${(c.duration || len).toFixed(2)} s (×${speed.toFixed(2)})`);
  }
  return master;
}
