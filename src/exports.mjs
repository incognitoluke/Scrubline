// Local exports (README "Export"): render one committed version of the project to a final .mp4 on this computer.
// The studio server (src/studio.mjs) owns one of these. Each export is `git archive` of the commit's project folder into
// a temp folder outside the repo, then tools/export.mjs (lint, bake, render, encode) in a child process. Finished files
// are kept in ~/.scrubline/exports/<repo>/ (or SCRUBLINE_EXPORTS), cached by sha + format + settings, and cleaned up
// (the newest 20, none older than 14 days). No dependencies.
import { spawn, execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXPORT_JS = path.join(HERE, "..", "tools", "export.mjs");
const KEEP = 20, MAX_AGE = 14 * 864e5;
// Windows: its own bsdtar (System32), not a GNU tar from Git for Windows on PATH, which reads "C:\…" as a remote host
const TAR = process.platform === "win32" && fs.existsSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")) ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
export const STAGES = ["queued", "saving", "lint", "bake", "render", "encode", "ready"];

const git = (cwd, args, opts = {}) => new Promise((ok) => execFile("git", args, { cwd, maxBuffer: 64 << 20, encoding: opts.buffer ? "buffer" : "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (e, out) => ok(e ? null : out)));
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "video";

/**
 * createExports({ project, repo, broadcast, log }) -> { list(), start({ sha, format, round, by }), cancel(id), file(id), close() }
 * Each job: { id, sha, short, format, round, name, state, stage, done, total, pct, eta, started, finished, bytes, probe, draft, error, log, by }
 */
export async function createExports({ project, repo = null, broadcast = () => {}, log = () => {}, settingsKey }) {
  const { SETTINGS_KEY } = await import(pathToFileURL(EXPORT_JS).href);   // a file URL: a bare "C:\\…" path is not one on Windows
  const key = settingsKey || SETTINGS_KEY;
  const projName = slug(path.basename(project));
  const rel = repo ? path.relative(repo, project).split(path.sep).join("/") : "";
  const DIR = path.join(process.env.SCRUBLINE_EXPORTS || path.join(process.env.SCRUBLINE_HOME || path.join(os.homedir(), ".scrubline"), "exports"),
    crypto.createHash("sha1").update(path.resolve(repo || project)).digest("hex").slice(0, 12));
  fs.mkdirSync(DIR, { recursive: true });
  const MANIFEST = path.join(DIR, "exports.json");
  const readManifest = () => { try { const v = JSON.parse(fs.readFileSync(MANIFEST, "utf8")); return Array.isArray(v) ? v : []; } catch { return []; } };
  const done = new Map(readManifest().filter((j) => j && j.id && fs.existsSync(path.join(DIR, j.id + ".mp4"))).map((j) => [j.id, j]));
  const jobs = new Map();                                                  // queued / running / failed, this studio's lifetime
  const queue = []; let running = null;
  const save = () => { try { fs.writeFileSync(MANIFEST, JSON.stringify([...done.values()], null, 2)); } catch (e) { log("exports: " + e.message); } };
  function prune() {
    const list = [...done.values()].sort((a, b) => String(b.finished).localeCompare(String(a.finished)));
    for (const [i, j] of list.entries()) if (i >= KEEP || Date.now() - new Date(j.finished) > MAX_AGE) { done.delete(j.id); try { fs.rmSync(path.join(DIR, j.id + ".mp4"), { force: true }); } catch {} }
    for (const f of fs.readdirSync(DIR)) if (f.endsWith(".mp4") && !done.has(f.replace(/\.mp4$/, ""))) try { fs.rmSync(path.join(DIR, f), { force: true }); } catch {}
    save();
  }
  prune();
  const pub = (j) => { const { proc, ...x } = j; return x; };
  const tell = (j) => broadcast({ type: "export", job: pub(j) });

  async function resolve(sha) {
    if (!repo) {                                                            // no git: the files as they are now, cached by their sizes and times
      const h = crypto.createHash("sha1");
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const f = path.join(d, e.name); if (/^(\.git|node_modules|dist|renders|\.hyperframes)$/.test(e.name) || f.endsWith(path.join(".scrubline", "undo"))) continue;
        if (e.isDirectory()) walk(f); else if (e.isFile()) { const st = fs.statSync(f); h.update(`${path.relative(project, f)}\0${st.size}\0${st.mtimeMs}\n`); } } };
      walk(project);
      return { sha: "working-" + h.digest("hex").slice(0, 12), short: "working" };
    }
    const s = String(await git(repo, ["rev-parse", "--verify", "--quiet", (sha || "HEAD") + "^{commit}"]) || "").trim();
    if (!/^[0-9a-f]{40}$/.test(s)) throw Object.assign(new Error(`There's no commit ${sha || "HEAD"} in this repository.`), { status: 404 });
    return { sha: s, short: s.slice(0, 7) };
  }
  /** The project folder at the commit, in a temp folder outside the repo (git archive): the exact committed version. */
  async function checkout(sha, dest) {
    fs.mkdirSync(dest, { recursive: true });
    if (!repo) { fs.cpSync(project, dest, { recursive: true, filter: (p) => !/(^|[\\/])(\.git|node_modules|dist|renders)([\\/]|$)/.test(path.relative(project, p)) }); return; }
    const tar = await git(repo, ["archive", "--format=tar", sha, rel && rel !== "." ? rel : "."], { buffer: true });
    if (!tar) throw new Error(`git archive failed for ${sha.slice(0, 7)}.`);
    await new Promise((ok, bad) => { const t = spawn(TAR, ["-x", "-C", dest, ...(rel && rel !== "." ? ["--strip-components", String(rel.split("/").length)] : [])]); t.on("error", bad); t.on("close", (c) => (c ? bad(new Error("tar " + c)) : ok())); t.stdin.end(tar); });
  }

  async function start({ sha, format, round, by } = {}) {
    const { sha: full, short } = await resolve(sha);
    const fmtId = String(format || "").replace(/[^\w-]/g, "");
    const id = crypto.createHash("sha1").update([full, fmtId || "default", key].join("|")).digest("hex").slice(0, 16);
    if (done.has(id)) return pub(done.get(id));                             // cached: the same sha, format and settings
    if (jobs.has(id) && jobs.get(id).state !== "failed") return pub(jobs.get(id));
    const roundSlug = slug(round || (await git(repo || project, ["branch", "--show-current"]) || "").trim().replace(/^scrubline\//, "") || "version");
    const j = { id, sha: full, short, format: fmtId || null, round: roundSlug, name: `${projName}-${fmtId || "video"}-${roundSlug}-${short}.mp4`, state: "queued", stage: "queued",
      done: 0, total: 0, pct: 0, eta: null, started: null, finished: null, bytes: null, probe: null, draft: false, error: null, log: "", by: by || "you", settings: key, created: new Date().toISOString() };
    jobs.set(id, j); queue.push(j); tell(j); pump();
    return pub(j);
  }
  async function pump() {
    if (running || !queue.length) return;
    const j = running = queue.shift();
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "scrubline-export-"));
    j.state = "running"; j.started = new Date().toISOString(); tell(j);
    try {
      await checkout(j.sha, path.join(work, "project"));
      const out = path.join(DIR, j.id + ".mp4");
      const t0 = Date.now(); let tail = [];
      const code = await new Promise((ok) => {
        const p = j.proc = spawn(process.execPath, [EXPORT_JS, "--project", path.join(work, "project"), ...(j.format ? ["--format", j.format] : []), "--out", out, "--work", path.join(work, "w")], { stdio: ["ignore", "pipe", "pipe"] });
        const onLine = (l) => {
          tail.push(l); if (tail.length > 80) tail.shift();
          const m = l.match(/^@scrubline (\{.*\})$/); if (!m) return;
          let e; try { e = JSON.parse(m[1]); } catch { return; }
          if (e.stage === "start") { j.total = e.frames; if (!j.format && e.format) { j.format = e.format; j.name = j.name.replace("-video-", `-${e.format}-`); } }
          if (e.stage === "draft") j.draft = true;
          if (e.stage === "error") { j.error = { kind: e.kind, message: e.message }; j.log = e.log || tail.slice(-40).join("\n"); return; }
          if (e.stage === "ready") { j.bytes = e.bytes; j.probe = e.probe; j.draft = !!e.draft; }
          if (["lint", "bake", "render", "encode"].includes(e.stage)) j.stage = e.stage;
          if (e.stage === "render") { j.done = e.done || 0; j.pct = Math.round(10 + 70 * (e.pct || 0) / 100); }
          if (e.stage === "encode") j.pct = Math.round(80 + 0.19 * (e.pct || 0));
          if (e.stage === "lint") j.pct = 2; if (e.stage === "bake") j.pct = 6;
          const el = (Date.now() - t0) / 1000; j.eta = j.pct > 8 ? Math.max(0, Math.round(el * (100 - j.pct) / j.pct)) : null;
          tell(j);
        };
        let buf = ""; const feed = (b) => { buf += b.toString("utf8"); const ls = buf.split(/\r?\n/); buf = ls.pop(); ls.forEach(onLine); };
        p.stdout.on("data", feed); p.stderr.on("data", feed);
        p.on("error", (e) => { tail.push(String(e.message)); ok(-1); });
        p.on("close", (c) => ok(c));
      });
      if (j.state === "cancelled") throw Object.assign(new Error("Cancelled."), { cancelled: true });
      if (code !== 0 || !fs.existsSync(out)) throw Object.assign(new Error(j.error ? j.error.message : "The export stopped unexpectedly."), { kind: j.error ? j.error.kind : "render" });
      Object.assign(j, { state: "ready", stage: "ready", pct: 100, eta: 0, finished: new Date().toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1) });
      done.set(j.id, pub(j)); jobs.delete(j.id); prune();
    } catch (e) {
      if (e.cancelled || j.state === "cancelled") { j.state = "cancelled"; j.stage = "cancelled"; }
      else { j.state = "failed"; j.error ||= { kind: e.kind || "setup", message: String(e.message || e) }; j.log ||= String(e.stack || e); }
      j.finished = new Date().toISOString();
    } finally {
      delete j.proc; running = null; tell(j);
      fs.rm(work, { recursive: true, force: true }, () => {});
      pump();
    }
  }
  function cancel(id) {
    const j = jobs.get(id); if (!j) return null;
    if (j.state === "queued") { queue.splice(queue.indexOf(j), 1); j.state = "cancelled"; j.stage = "cancelled"; tell(j); return pub(j); }
    if (j.state === "running" && j.proc) { j.state = "cancelled"; try { j.proc.kill("SIGTERM"); } catch {} }
    return pub(j);
  }
  return {
    dir: DIR,
    list: () => [...jobs.values()].map(pub).concat([...done.values()]).sort((a, b) => String(b.created || b.finished).localeCompare(String(a.created || a.finished))),
    start, cancel,
    file: (id) => (done.has(id) ? { path: path.join(DIR, id + ".mp4"), name: done.get(id).name } : null),
    get: (id) => (jobs.has(id) ? pub(jobs.get(id)) : done.has(id) ? done.get(id) : null),
    close: () => { for (const j of jobs.values()) if (j.proc) try { j.proc.kill("SIGTERM"); } catch {} },
  };
}
