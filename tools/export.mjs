#!/usr/bin/env node
// Scrubline export: one committed version of a Hyperframes project -> a final .mp4 (README "Export").
// The same script runs in the local studio (a child process of src/exports.mjs) and on the user's own GitHub Actions
// runner (.github/workflows/scrubline-render.yml, set up from the hosted studio). No dependencies: Node 20+, python3
// (tools/bake.py), ffmpeg/ffprobe, and the Hyperframes CLI through npx.
//
//   node tools/export.mjs --project <folder> [--format <id>] --out <file.mp4> [--work <tmp folder>]
//
// <folder> is the project as committed (a checkout or `git archive` of the sha), never a working tree with unsaved
// edits. Steps: lint -> linked footage -> bake (studio edits from overrides.json) -> render a high-quality master at
// the project's own size and frame rate -> encode the final file -> probe it. Progress goes to stdout, one line each:
//
//   @scrubline {"stage":"render","done":120,"total":306,"pct":38}
//   @scrubline {"stage":"ready","file":"…","bytes":…,"probe":{…},"draft":false}
//   @scrubline {"stage":"error","kind":"lint"|"render"|"encode"|"setup","message":"…","log":"…last lines…"}
//
// Final settings: H.264 High, yuv420p, CRF 17, preset slow, +faststart, AAC 320 kbit/s. Hyperframes 0.9.104 exposes
// --crf and --quality but not the H.264 profile, the x264 preset, the AAC bitrate or faststart, so it renders a
// near-lossless master (--quality delivery --crf 10) and ffmpeg encodes the final file from it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HF = process.env.SCRUBLINE_HYPERFRAMES || "hyperframes@0.9.104";
export const SETTINGS = { crf: 17, preset: "slow", profile: "high", pix: "yuv420p", audio: "aac", audioBitrate: "320k", faststart: true, master: "delivery/crf10", hf: HF };
export const SETTINGS_KEY = `h264-high-crf${SETTINGS.crf}-${SETTINGS.preset}-aac${SETTINGS.audioBitrate}-${HF.replace(/[^\w.@-]/g, "")}`;

const emit = (o) => process.stdout.write("@scrubline " + JSON.stringify(o) + "\n");
const args = (() => { const a = process.argv.slice(2), o = {}; for (let i = 0; i < a.length; i++) if (a[i].startsWith("--")) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith("--") ? a[++i] : true; return o; })();

/** The formats in a project (as src/studio.mjs finds them): the root index.html and first-level folders with their own. */
export function formatsIn(dir) {
  const out = [];
  const read = (rel) => { try { return fs.readFileSync(path.join(dir, rel), "utf8"); } catch { return null; } };
  const dirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && !["node_modules", "dist", "compositions", "assets"].includes(d.name)).map((d) => d.name);
  for (const b of ["", ...dirs.map((d) => d + "/")]) {
    const h = read(b + "index.html"); if (!h) continue;
    const tag = (h.match(/<[^>]*\bdata-composition-id="main"[^>]*>/) || [])[0]; if (!tag) continue;
    const at = (n) => (tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1];
    const w = +at("data-width"), hh = +at("data-height");
    out.push({ id: b ? b.replace(/\/$/, "") : (w >= hh ? "landscape" : "portrait"), base: b, width: w, height: hh, duration: +at("data-duration") || 0, fps: +at("data-fps") || 30 });
  }
  return out;
}

// The tools, found the same way on every OS. SCRUBLINE_FFMPEG / SCRUBLINE_FFPROBE / SCRUBLINE_PYTHON point at copies
// that aren't on PATH (a portable ffmpeg, say).
const WIN = process.platform === "win32";
const FFMPEG = process.env.SCRUBLINE_FFMPEG || "ffmpeg", FFPROBE = process.env.SCRUBLINE_FFPROBE || "ffprobe";
/** npx as [command, leading args]: on Windows, npm's own npx-cli.js run by this node (npx.cmd can't be spawned without a shell). */
export function npxCommand() {
  if (!WIN) return ["npx", []];
  const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
  return fs.existsSync(cli) ? [process.execPath, [cli]] : ["npx.cmd", []];
}
/** Python 3 as [command, leading args], or null: SCRUBLINE_PYTHON, then py -3 (Windows), python3, python. */
export async function findPython() {
  const tries = process.env.SCRUBLINE_PYTHON ? [[process.env.SCRUBLINE_PYTHON, []]] : WIN ? [["py", ["-3"]], ["python", []], ["python3", []]] : [["python3", []], ["python", []]];
  for (const [cmd, pre] of tries) { const r = await run(cmd, [...pre, "--version"]); if (r.code === 0 && /Python 3\./.test(r.tail.join(" "))) return [cmd, pre]; }
  return null;
}
/** What's missing to export on this computer: [] when ffmpeg, ffprobe and Python 3 are all there. */
export async function missingTools() {
  const miss = [];
  for (const [name, cmd] of [["ffmpeg", FFMPEG], ["ffprobe", FFPROBE]]) if ((await run(cmd, ["-version"])).code !== 0) miss.push(name);
  if (!(await findPython())) miss.push("python3");
  return miss;
}
const HOW = WIN ? { ffmpeg: "winget install Gyan.FFmpeg (gives ffmpeg and ffprobe)", ffprobe: "winget install Gyan.FFmpeg", python3: "winget install Python.Python.3.12" }
  : process.platform === "darwin" ? { ffmpeg: "brew install ffmpeg", ffprobe: "brew install ffmpeg", python3: "brew install python" }
  : { ffmpeg: "sudo apt-get install ffmpeg", ffprobe: "sudo apt-get install ffmpeg", python3: "sudo apt-get install python3" };
export const installHint = (miss) => [...new Set(miss.map((m) => HOW[m]))].join("; ") + ". Then open a new terminal (or restart Claude Code) so they're on PATH, or set SCRUBLINE_FFMPEG / SCRUBLINE_FFPROBE / SCRUBLINE_PYTHON to where they are.";

function run(cmd, argv, { cwd, onLine, env, collect = false } = {}) {
  return new Promise((ok) => {
    const shell = WIN && /\.(cmd|bat)$/i.test(cmd);                       // only when there's no npx-cli.js: quote every argument
    const p = spawn(shell ? `"${cmd}"` : cmd, shell ? argv.map((a) => `"${String(a).replace(/"/g, '""')}"`) : argv, { cwd, shell, windowsHide: true, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const tail = [], all = [];
    if (collect) p.stdout.on("data", (b) => all.push(b));
    const feed = (buf) => { for (const l of buf.toString("utf8").split(/\r?\n|\r/)) { if (!l.trim()) continue; tail.push(l); if (tail.length > 60) tail.shift(); onLine && onLine(l); } };
    p.stdout.on("data", feed); p.stderr.on("data", feed);
    const term = () => { try { p.kill("SIGTERM"); } catch {} };
    process.on("SIGTERM", term);
    p.on("error", (e) => { process.off("SIGTERM", term); ok({ code: -1, tail: [...tail, String(e.message || e)] }); });
    p.on("close", (code) => { process.off("SIGTERM", term); ok({ code, tail, out: Buffer.concat(all).toString("utf8") }); });
  });
}
const fail = (kind, message, tail) => { emit({ stage: "error", kind, message, log: (tail || []).slice(-40).join("\n") }); process.exit(2); };

/**
 * Linked footage (Brand & Assets: big media stored outside git, listed in <project>/media.json with a preview copy in
 * the repo). An original the render can't reach is replaced by its preview copy, and the export is marked draft.
 *   media.json: { "files": [ { "path": "assets/media/shoot.mp4", "original": "https://…", "preview": "assets/media/shoot.preview.mp4" } ] }
 */
function linkedFootage(project, dist) {
  let m; try { m = JSON.parse(fs.readFileSync(path.join(project, "media.json"), "utf8")); } catch { return { draft: false, used: [] }; }
  const used = [];
  for (const f of Array.isArray(m && m.files) ? m.files : []) {
    if (!f || typeof f.path !== "string" || f.path.includes("..")) continue;
    if (fs.existsSync(path.join(project, f.path))) continue;               // the original is in the repo: nothing to do
    const prev = typeof f.preview === "string" && !f.preview.includes("..") ? path.join(project, f.preview) : null;
    if (!prev || !fs.existsSync(prev)) fail("linked", `Linked footage ${f.path} isn't in the repository and has no preview copy, so it can't be exported.`, [JSON.stringify(f)]);
    fs.mkdirSync(path.dirname(path.join(dist, f.path)), { recursive: true });
    fs.copyFileSync(prev, path.join(dist, f.path));
    used.push(f.path);
  }
  return { draft: used.length > 0, used };
}

/** What ffprobe says about the file: size, frame rate, duration, codecs, and whether moov comes before mdat (faststart). */
export async function probe(file) {
  const r = await run(FFPROBE, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], { collect: true });
  const j = JSON.parse(r.out || "{}");
  const v = (j.streams || []).find((s) => s.codec_type === "video") || {}, a = (j.streams || []).find((s) => s.codec_type === "audio") || {};
  const head = Buffer.alloc(1 << 16); const fd = fs.openSync(file, "r"); fs.readSync(fd, head, 0, head.length, 0); fs.closeSync(fd);
  const moov = head.indexOf("moov"), mdat = head.indexOf("mdat");
  const [n, d] = String(v.r_frame_rate || "0/1").split("/").map(Number);
  return { width: v.width, height: v.height, fps: d ? +(n / d).toFixed(3) : 0, duration: +(+(j.format?.duration || 0)).toFixed(3), video: v.codec_name, profile: v.profile, pix: v.pix_fmt,
    audio: a.codec_name || null, audioBitrate: a.bit_rate ? +a.bit_rate : null, faststart: moov >= 0 && (mdat < 0 || moov < mdat), bytes: fs.statSync(file).size };
}

async function main() {
  const project = path.resolve(args.project || ".");
  const slug = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const work = path.resolve(args.work || fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-export-")));
  const [npx, npxPre] = npxCommand();
  const fmts = formatsIn(project);
  const fm = (args.format ? fmts.find((f) => f.id === args.format || f.base === args.format + "/") : fmts[0]);
  if (!fm) fail("setup", args.format ? `This project has no format "${args.format}" (it has ${fmts.map((f) => f.id).join(", ") || "none"}).` : "No Hyperframes project here (no index.html with data-composition-id=\"main\").");
  // --out <file>, or --out-dir <folder> with --name-project/--round/--short: <project>-<format>-<round>-<short>.mp4 (-draft when linked footage used previews)
  const named = (draft) => `${slug(args["name-project"] || path.basename(project)) || "video"}-${slug(fm.id)}-${slug(args.round) || "version"}-${slug(args.short) || "version"}${draft ? "-draft" : ""}.mp4`;
  let out = args.out ? path.resolve(args.out) : path.join(path.resolve(args["out-dir"] || "."), named(false));
  const t0 = Date.now(), frames = Math.round(fm.duration * fm.fps);
  emit({ stage: "start", format: fm.id, width: fm.width, height: fm.height, fps: fm.fps, duration: fm.duration, frames, settings: SETTINGS });

  // 0. the tools: say what's missing and how to get it, before anything runs
  const miss = await missingTools();
  if (miss.length) fail("setup", `Exporting needs ${miss.join(", ")} on this computer, and ${miss.length === 1 ? "it isn't" : "they aren't"} installed (or not on PATH). Install: ${installHint(miss)}`, []);
  const python = await findPython();

  // 1. lint: readable errors instead of a failed render
  emit({ stage: "lint" });
  const lint = await run(npx, [...npxPre, "--yes", HF, "lint"], { cwd: path.join(project, fm.base) });
  if (lint.code !== 0) fail("lint", "The project has errors Hyperframes found before rendering. Fix them (or ask Claude to), then export again.", lint.tail);

  // 2. bake the studio edits into a render-ready copy (never in the repo)
  emit({ stage: "bake" });
  const dist = path.join(work, "dist");
  const bake = await run(python[0], [...python[1], path.join(HERE, "bake.py"), project, dist]);
  if (bake.code !== 0) fail("bake", "Baking the studio edits into the film failed.", bake.tail);
  const linked = linkedFootage(project, dist);
  if (linked.draft) { emit({ stage: "draft", used: linked.used, message: "Draft quality: linked footage used preview copies" }); if (!args.out) out = path.join(path.dirname(out), named(true)); }

  // 3. render a near-lossless master at the project's own size and frame rate
  emit({ stage: "render", done: 0, total: frames, pct: 0 });
  const master = path.join(work, "master.mp4");
  const rargs = ["--yes", HF, "render", "-o", master, "--quality", "delivery", "--crf", "10", "--fps", String(fm.fps)];
  if (fm.base) rargs.push("-c", fm.base + "index.html");
  let last = 0;
  const rend = await run(npx, [...npxPre, ...rargs], { cwd: dist, onLine: (l) => {
    const m = l.match(/^@hf-progress (\{.*\})/); if (!m) return;
    let p; try { p = JSON.parse(m[1]); } catch { return; }
    if (["capture", "encode", "render"].includes(p.code) && p.total && Date.now() - last > 250) { last = Date.now(); emit({ stage: "render", done: Math.min(p.done, frames), total: frames, pct: Math.round(100 * Math.min(p.done, frames) / frames) }); }
  } });
  if (rend.code !== 0 || !fs.existsSync(master)) fail("render", "The render stopped before the film was finished.", rend.tail);
  emit({ stage: "render", done: frames, total: frames, pct: 100 });

  // 4. the final file: H.264 High / yuv420p / CRF 17 / slow, AAC 320 kbit/s, moov first
  emit({ stage: "encode", pct: 0 });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = out + ".part.mp4";
  const enc = await run(FFMPEG, ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1", "-i", master, "-map", "0:v:0", "-map", "0:a?",
    "-c:v", "libx264", "-profile:v", SETTINGS.profile, "-pix_fmt", SETTINGS.pix, "-preset", SETTINGS.preset, "-crf", String(SETTINGS.crf), "-r", String(fm.fps),
    "-c:a", "aac", "-b:a", SETTINGS.audioBitrate, "-movflags", "+faststart", tmp], { onLine: (l) => {
      const m = l.match(/^out_time_us=(\d+)/); if (m && fm.duration && Date.now() - last > 250) { last = Date.now(); emit({ stage: "encode", pct: Math.min(99, Math.round(+m[1] / 1e4 / fm.duration)) }); }
    } });
  if (enc.code !== 0) fail("encode", "Encoding the final MP4 failed.", enc.tail);
  fs.renameSync(tmp, out);
  const pr = await probe(out);
  emit({ stage: "ready", file: out, bytes: pr.bytes, probe: pr, draft: linked.draft, seconds: +((Date.now() - t0) / 1000).toFixed(1) });
  if (!args.work) fs.rmSync(work, { recursive: true, force: true });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => fail("setup", String(e.message || e), [String(e.stack || e)]));
