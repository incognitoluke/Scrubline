// Scrubline studio server: serves an HTML-video project (Hyperframes) + the studio UI, stores overrides and
// timecode comments, pushes live-reload events when project files change (Claude's edits or yours), and reports
// the session's git branch (commits, uncommitted changes) so the studio follows the branch Claude works on.
//
// Private by default: it listens on 127.0.0.1 only, and every request needs the session's secret link
// (the `?k=` token becomes an HttpOnly cookie on first visit). No dependencies beyond Node 20+.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as G from "./git.mjs";
import { markerOf, nextN, numbered, STATUSES, cleanInserts, cleanRequest, isStoryboardTarget, cleanMarks } from "./merge-core.js";
import { createExports } from "./exports.mjs";
import { parseRoot, sceneSrc, tagsOf } from "./compositions.js";
import { createUndo } from "./undo.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI = path.join(HERE, "..", "public");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json" };
const IGNORED = /(^|\/)(\.git|node_modules|\.hyperframes|renders|dist|\.scrubline\/undo)(\/|$)/;
const AGENT = /claude|codex/i;                                           // replies by an agent (anything else is a person)

const readJSON = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return dflt; } };
const writeJSON = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const body = (req) => new Promise((ok, bad) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } }); });
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** The assets panel's list: files under assets/, frame sequences (dir/f000.jpg, …) as one entry, each with the scenes
 *  that reference it by path or file name; `all` when the root page or its stylesheets do (fonts, the music, libraries). */
export function assetList(files, sizeOf, scenes, rootText) {
  const used = (p, text) => text.includes(p) || text.includes(p.split("/").pop());
  const out = new Map();
  for (const p of files) {
    const seq = p.match(/^(.*\/)f\d{2,}\.(jpg|png|webp)$/), key = seq ? seq[1] : p;
    const e = out.get(key) || { path: p, size: 0, scenes: new Set(), frames: 0, sequence: !!seq, all: false };
    e.size += sizeOf(p) || 0; e.frames += 1; if (seq && p < e.path) e.path = p;
    for (const s of scenes) if (used(p, s.text)) e.scenes.add(s.cid);
    if (used(p, rootText)) e.all = true;
    out.set(key, e);
  }
  return [...out.values()].map((e) => ({ path: e.path, size: e.size, scenes: [...e.scenes].sort(), ...(e.all ? { all: true } : {}), ...(e.sequence ? { sequence: e.frames } : {}) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export { rootHasLayers } from "./compositions.js";
/** Is this folder a Hyperframes project root (an index.html with the main composition)? */
export const isProject = (dir) => { try { return /data-composition-id="main"/.test(fs.readFileSync(path.join(dir, "index.html"), "utf8")); } catch { return false; } };

/** Hyperframes projects inside a repo (up to 3 levels down), as paths relative to the repo root ("" = the root itself). */
export function findProjects(root) {
  const out = [];
  const walk = (dir, depth) => {
    if (isProject(dir)) { out.push(path.relative(root, dir)); return; }     // a project's format folders are not separate projects
    if (depth >= 3) return;
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of ents) if (d.isDirectory() && !d.name.startsWith(".") && !IGNORED.test(d.name)) walk(path.join(dir, d.name), depth + 1);
  };
  walk(root, 0);
  return out;
}

/**
 * Start a studio. Returns { url, port, token, project, repo, close() }.
 *   project  absolute path of the Hyperframes project
 *   repo     absolute repo root (optional; enables the branch panel)
 *   base     branch to compare the session branch with (optional)
 *   host     interface to listen on (default 127.0.0.1)
 *   port     preferred port (default 4317; falls back to a free one)
 *   token    session secret (default: random). Pass token: false to turn auth off (static demos, tests).
 *   versionsOff  why there's no version history: "no-git", "no-commits" or "broken" (the Versions tab explains it)
 *   gitLock  the MCP server's queue for git writes (undo commits go through it)
 */
export async function createStudio({ project, repo = null, base = null, host = "127.0.0.1", port = 4317, token, versionsOff = null, gitLock, log = () => {} } = {}) {
  const PROJECT = path.resolve(project);
  if (!isProject(PROJECT)) throw new Error(`${PROJECT} is not a Hyperframes project (no index.html with data-composition-id="main")`);
  const TOKEN = token === false ? null : token || crypto.randomBytes(18).toString("base64url");
  const OVERRIDES = path.join(PROJECT, "overrides.json");            // applied live by the studio and at build time by the generators
  const COMMENTS = path.join(PROJECT, ".scrubline", "comments.json");
  const WORK = path.join(PROJECT, ".scrubline", "work.json");
  const STORYBOARD = path.join(PROJECT, ".scrubline", "storyboard.json");   // Claude's storyboard (scrubline_storyboard): frames, captions, still images
  const session = { repo, base, started: new Date().toISOString(), versionsOff: repo ? null : versionsOff || "no-git" };
  let undoChain = Promise.resolve();
  const undo = createUndo({ project: PROJECT, repo, gitLock: gitLock || ((fn) => { const p = undoChain.then(fn, fn); undoChain = p.catch(() => {}); return p; }) });

  // ---- project discovery: every folder (root or one level down) whose index.html is a root composition is a "format"
  function formatsFrom(readText, dirs) {
    const out = [];
    for (const b of ["", ...dirs.filter((d) => !d.startsWith(".") && d !== "node_modules" && d !== "dist").map((d) => d + "/")]) {
      const h = readText(b + "index.html"); if (h == null) continue;
      const r = parseRoot(h, (rel) => readText(b + rel));                     // any attribute order or layout (src/compositions.js)
      if (!r) continue;
      out.push({ id: b ? b.replace(/\/$/, "") : (r.width >= r.height ? "landscape" : "portrait"), base: b, width: r.width, height: r.height, duration: r.duration, scenes: r.scenes, rootLayers: r.rootLayers, clips: r.clips });
    }
    return out;
  }
  const readLocal = (rel) => { try { return fs.readFileSync(path.join(PROJECT, rel), "utf8"); } catch { return null; } };
  const formats = () => formatsFrom(readLocal, fs.readdirSync(PROJECT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name));

  // ---- the project at an older commit (before / after): files through `git show`, never the working tree
  const REL = repo ? path.relative(repo, PROJECT).split(path.sep).join("/") : null;
  const refOk = (r) => typeof r === "string" && /^[\w][\w./-]{0,99}$/.test(r) && !r.includes("..");
  const gitBuf = (args) => new Promise((ok) => execFile("git", args, { cwd: repo, encoding: "buffer", maxBuffer: 256 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (e, out) => ok(e ? null : out)));
  const atPath = (ref, rel) => `${ref}:${REL ? REL + "/" : ""}${rel}`;
  async function formatsAt(ref) {
    const ls = await gitBuf(["ls-tree", "--name-only", "-d", `${ref}:${REL || ""}`]);
    const dirs = ls ? ls.toString("utf8").split("\n").filter(Boolean) : [];
    const texts = new Map();
    for (const rel of ["index.html", ...dirs.map((d) => d + "/index.html")]) { const b = await gitBuf(["show", atPath(ref, rel)]); if (b) texts.set(rel, b.toString("utf8")); }
    for (const [rel, h] of [...texts]) {                                     // the scene files too: a mount without an id takes its file's
      const base = rel.replace(/index\.html$/, "");
      for (const t of tagsOf(h)) { const src = t.attrs["data-composition-src"] != null && sceneSrc(t.attrs["data-composition-src"]);
        if (src && !texts.has(base + src)) { const b = await gitBuf(["show", atPath(ref, base + src)]); texts.set(base + src, b ? b.toString("utf8") : null); } }
    }
    return formatsFrom((rel) => texts.get(rel) ?? null, dirs);
  }

  // ---- assets: every file under assets/, with the scenes that use it (a file the root page or its stylesheets use is in every scene)
  function assets() {
    const files = [];
    const walk = (dir) => { let ents = []; try { ents = fs.readdirSync(path.join(PROJECT, dir), { withFileTypes: true }); } catch { return; }
      for (const d of ents) { const rel = dir + "/" + d.name; if (d.isDirectory()) walk(rel); else if (!/\.md$/i.test(d.name) && !d.name.startsWith(".")) files.push(rel); } };
    walk("assets");
    const scenes = [], roots = [];
    for (const fm of formats()) {
      const idx = readLocal(fm.base + "index.html") || ""; roots.push(idx);
      for (const m of idx.matchAll(/href="([^"]+\.css)"/g)) roots.push(readLocal(fm.base + m[1]) || "");
      for (const s of fm.scenes) scenes.push({ cid: s.cid, text: readLocal(fm.base + s.src) || "" });
    }
    return assetList(files, (p) => { try { return fs.statSync(path.join(PROJECT, p)).size; } catch { return 0; } }, scenes, roots.join("\n"));
  }

  // ---- live reload (server-sent events) + branch state
  const clients = new Set();
  const broadcast = (ev) => { const s = `data: ${JSON.stringify(ev)}\n\n`; for (const c of clients) c.write(s); };
  let pending = new Set(), timer = null;
  const watcher = fs.watch(PROJECT, { recursive: true }, (_e, f) => {
    if (!f) return; f = f.split(path.sep).join("/");
    if (IGNORED.test(f)) return;
    pending.add(f);
    clearTimeout(timer); timer = setTimeout(() => { broadcast({ type: "change", files: [...pending] }); pending = new Set(); pollGit(); }, 250);
  });
  let gitState = null, gitKey = "", polling = false;
  async function pollGit() {
    if (!repo || polling) return; polling = true;
    try {
      const s = await G.state(repo, session.base, REL);                       // forward slashes, also on Windows
      s.project = REL || ".";
      const k = JSON.stringify(s);
      if (k !== gitKey) { gitKey = k; gitState = s; broadcast({ type: "git", git: s }); }
    } catch (e) { log("git: " + e.message); } finally { polling = false; }
  }
  const gitTimer = repo ? setInterval(pollGit, 2000) : null;
  // ---- exports: a committed version -> a final .mp4, rendered here (src/exports.mjs); progress over the event stream
  let exportsErr = null;
  const exportsP = createExports({ project: PROJECT, repo, broadcast: (ev) => broadcast(ev), log }).catch((e) => { exportsErr = e.message; log("exports: " + e.message); return null; });            // commits, branch switches and pushes don't touch the project files
  const ping = setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 25000);
  if (repo) await pollGit();

  // ---- static files with byte ranges (video seeking needs them)
  function serveFile(req, res, file) {
    let st; try { st = fs.statSync(file); } catch { return send(res, 404, { error: "not found" }); }
    if (st.isDirectory()) return serveFile(req, res, path.join(file, "index.html"));
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    const range = req.headers.range;
    if (range) {
      const [a, z] = range.replace("bytes=", "").split("-"); const s = +a, e = z ? +z : st.size - 1;
      res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${s}-${e}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": e - s + 1, "Cache-Control": "no-store" });
      return fs.createReadStream(file, { start: s, end: e }).pipe(res);
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  }
  const inside = (root, p) => { const f = path.resolve(root, "." + p); return f === root || f.startsWith(root + path.sep) ? f : null; };

  // ---- access: loopback Host only (blocks DNS rebinding), and the session token as ?k=, cookie or bearer header
  let PORT = port;
  const cookieName = () => `scrubline_${PORT}`;                       // cookies ignore ports, so each studio gets its own
  const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const hostOk = (req) => host !== "127.0.0.1" && host !== "localhost" && host !== "::1" ? true : LOOPBACK.has(String(req.headers.host || "").replace(/:\d+$/, "").toLowerCase());
  const cookie = (req) => { const m = String(req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${cookieName()}=([^;]+)`)); return m ? m[1] : null; };
  const authed = (req) => {
    if (!TOKEN) return true;
    const h = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "") || req.headers["x-scrubline-token"];
    return [cookie(req), h].some((v) => v && same(v, TOKEN));
  };
  const DENIED = `<!doctype html><meta charset="utf-8"><title>Scrubline</title><body style="font:15px system-ui;background:#0a0a12;color:#ebebf3;display:grid;place-items:center;height:100vh;margin:0">
<div style="max-width:420px"><b style="color:#2087ff;font-size:20px">Scrubline</b><p>This studio is private. Open it with the link Claude gave you when the session started (ask Claude for <i>the Scrubline link</i> if you lost it).</p></div>`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"); const p = decodeURIComponent(url.pathname);
    try {
      if (!hostOk(req)) return send(res, 403, { error: "bad host" });
      if (TOKEN && url.searchParams.has("k")) {                           // trade the link's token for a cookie, then drop it from the URL
        if (!same(url.searchParams.get("k"), TOKEN)) return send(res, 401, DENIED, "text/html; charset=utf-8");
        url.searchParams.delete("k");
        res.writeHead(302, { "Set-Cookie": `${cookieName()}=${TOKEN}; Path=/; HttpOnly; SameSite=Strict`, Location: url.pathname + (url.search || ""), "Cache-Control": "no-store" });
        return res.end();
      }
      if (p === "/favicon.ico") { res.writeHead(204); return res.end(); }
      if (!authed(req)) return p.startsWith("/api/") ? send(res, 401, { error: "unauthorized" }) : send(res, 401, DENIED, "text/html; charset=utf-8");
      if (req.method !== "GET" && req.method !== "HEAD" && req.headers.origin && !LOOPBACK.has(new URL(req.headers.origin).hostname.replace(/^::1$/, "[::1]")) && hostOk(req)) return send(res, 403, { error: "bad origin" });
      if (p === "/" || p === "/studio") { res.writeHead(302, { Location: "/studio/" + (url.search || "") }); return res.end(); }
      if (p === "/api/project" && url.searchParams.has("at")) {
        const at = url.searchParams.get("at"); if (!repo || !refOk(at)) return send(res, 400, { error: "bad ref" });
        const sha = String(await gitBuf(["rev-parse", "--verify", "--quiet", at + "^{commit}"]) || "").trim();
        if (!/^[0-9a-f]{40}$/.test(sha)) return send(res, 404, { error: "no commit " + at });
        return send(res, 200, { name: path.basename(PROJECT), at: sha, formats: await formatsAt(sha) });
      }
      if (p === "/api/project") return send(res, 200, { name: path.basename(PROJECT), formats: formats() });
      if (p.startsWith("/at/") && repo) {                                   // the project's files at a commit: the "before" side of before / after
        const parts = p.slice(4).split("/"), sha = parts.shift(), rel = parts.join("/");
        if (!/^[0-9a-f]{40}$/.test(sha)) return send(res, 400, { error: "bad ref" });
        if (!rel || parts.some((x) => x === ".." || x === ".git" || x === "")) return send(res, 400, { error: "bad path" });
        const buf = await gitBuf(["show", atPath(sha, rel)]);
        if (!buf) return send(res, 404, { error: "not in " + sha });
        res.writeHead(200, { "Content-Type": TYPES[path.extname(rel).toLowerCase()] || "application/octet-stream", "Content-Length": buf.length, "Cache-Control": "no-store" }); return res.end(buf);
      }
      if (p === "/api/session") return send(res, 200, { project: PROJECT, repo, base: session.base, started: session.started, git: !!repo, versions: session.versionsOff ? { available: false, why: session.versionsOff } : { available: true } });
      if (p === "/api/git") { if (!repo) return send(res, 200, null); await pollGit(); return send(res, 200, gitState); }
      if (p === "/api/assets") return send(res, 200, assets());
      if (p === "/api/overrides" && req.method === "GET") return send(res, 200, readJSON(OVERRIDES, { text: {}, styles: {}, tokens: {}, timing: {} }));
      if (p === "/api/overrides" && req.method === "PUT") { const v = await body(req); const o = { text: v.text || {}, styles: v.styles || {}, tokens: v.tokens || {}, timing: v.timing || {} };
        for (const k of ["duration", "audio", "transform", "box", "hidden", "trim", "scenes", "keyframes", "inserts"]) if (v[k] && typeof v[k] === "object" && !Array.isArray(v[k]) && Object.keys(v[k]).length) o[k] = v[k];   // newer buckets: only when used
        if (o.inserts) {                                                     // inserted layers: checked, and their files must be inside the project
          try { o.inserts = cleanInserts(o.inserts); } catch (e) { return send(res, 400, { error: e.message }); }
          const real = (f) => { try { return fs.realpathSync(f); } catch { return f; } }, top = real(PROJECT) + path.sep;
          for (const m of Object.values(o.inserts)) for (const [k, x] of Object.entries(m)) if (x.src && !real(path.resolve(PROJECT, x.src)).startsWith(top)) return send(res, 400, { error: "Bad insert " + k + ": its file is outside the project." });
          if (!Object.keys(o.inserts).length) delete o.inserts;
        }
        writeJSON(OVERRIDES, o); return send(res, 200, { ok: true }); }
      if (p === "/api/comments" && req.method === "GET") return send(res, 200, readJSON(COMMENTS, []));
      if (p === "/api/work" && req.method === "GET") return send(res, 200, readJSON(WORK, null));   // Claude's work units (written by the MCP server)
      if (p === "/api/storyboard" && req.method === "GET") return send(res, 200, readJSON(STORYBOARD, null));   // the storyboard (written by the MCP server)
      if (p === "/api/comments" && req.method === "POST") {
        const v = await body(req); const list = readJSON(COMMENTS, []);
        if (v.kind === "marker") { const mk = { id: crypto.randomUUID().slice(0, 8), ...markerOf(v), author: v.author || "you", created: new Date().toISOString() };   // a marker on the ruler
          fs.mkdirSync(path.dirname(COMMENTS), { recursive: true }); list.push(mk); writeJSON(COMMENTS, numbered(list)); return send(res, 200, mk); }
        const audioT = typeof v.target === "string" && (v.target.startsWith("audio:") || isStoryboardTarget(v.target));   // a comment on a sound or a storyboard frame has no point in the frame
        const request = v.request == null ? null : cleanRequest(v.request);   // a typed request to Claude (new scene, captions, …)
        if (v.request != null && !request) return send(res, 400, { error: "Bad request: type must be one of the request types, with short fields." });
        const marks = v.marks == null ? null : cleanMarks(v.marks);           // what the person drew over a storyboard frame
        if (v.marks != null && !marks) return send(res, 400, { error: "Bad drawing: marks must be pen, highlight or box strokes in frame fractions." });
        const under = Array.isArray(v.under) ? v.under.filter((x) => typeof x === "string" && x && x !== v.target).slice(0, 5).map((x) => x.slice(0, 120)) : [];
        const c = { id: crypto.randomUUID().slice(0, 8), n: nextN(list), t: +v.t, format: v.format, scene: v.scene, x: audioT && v.x == null ? null : v.x, y: audioT && v.y == null ? null : v.y, target: v.target || null,
                    ...(under.length ? { under } : {}), ...(request ? { request } : {}), ...(marks && marks.length ? { marks } : {}), text: String(v.text || "").slice(0, 4000), author: v.author || "you", status: "open", created: new Date().toISOString(), replies: [] };
        fs.mkdirSync(path.dirname(COMMENTS), { recursive: true });
        numbered(list); list.push(c); writeJSON(COMMENTS, list); return send(res, 200, c);
      }
      const cm = p.match(/^\/api\/comments\/([\w-]+)$/);
      if (cm && (req.method === "PATCH" || req.method === "DELETE")) {
        const v = req.method === "PATCH" ? await body(req) : {}; const list = readJSON(COMMENTS, []); const c = list.find((x) => x.id === cm[1]);
        if (!c) return send(res, 404, { error: "no such comment" });
        if (c.kind === "marker") { if (req.method === "DELETE") list.splice(list.indexOf(c), 1); else Object.assign(c, markerOf({ ...c, ...v }));   // a marker: moved, renamed, recoloured or removed
          writeJSON(COMMENTS, list); return send(res, 200, c); }
        if (req.method === "DELETE") return send(res, 400, { error: "only a marker can be deleted" });
        if (v.status && !STATUSES.includes(v.status)) return send(res, 400, { error: "status must be " + STATUSES.join(", ") });
        const now = new Date().toISOString();
        // a person's reply on a fixed comment ("it's still there") reopens it, so the agent sees it again with the open ones
        if (v.reply && !v.status && c.status === "fixed" && !AGENT.test(v.author || "you")) v.status = "open";
        if (v.status && v.status !== c.status) { c.status = v.status; c.statusAt = now; }
        if (v.status) delete c.claim;                                       // fixed, resolved or reopened: nobody is working on it now
        if (v.claim === null) delete c.claim;
        else if (v.claim && typeof v.claim === "object") c.claim = { by: String(v.claim.by || "claude").slice(0, 60), at: now };
        if (v.reply) {
          const r = { author: v.author || "claude", text: String(v.reply).slice(0, 4000), at: now };
          if (Array.isArray(v.change) && v.change.length) r.change = v.change.slice(0, 20).map((x) => String(x).slice(0, 300));
          (c.replies ||= []).push(r);
        }
        numbered(list); writeJSON(COMMENTS, list); return send(res, 200, c);
      }
      // undo Claude's last changes on a comment (src/undo.mjs): what can be undone, then undo 1 or 2 of them
      if (p === "/api/undo" && req.method === "GET") return send(res, 200, await undo.list());
      const um = p.match(/^\/api\/comments\/([\w-]+)\/undo$/);
      if (um && req.method === "POST") {
        const v = await body(req), steps = v.steps === 2 ? 2 : 1;
        if (!readJSON(COMMENTS, []).some((x) => x.id === um[1])) return send(res, 404, { error: "no such comment" });
        try {
          const r = await undo.undo(um[1], steps, { beforeCommit: async (take) => {
            const list = readJSON(COMMENTS, []), c = list.find((x) => x.id === um[1]); if (!c) return;
            const now = new Date().toISOString();
            (c.replies ||= []).push({ author: typeof v.by === "string" && v.by && !AGENT.test(v.by) ? v.by.slice(0, 60) : "you", at: now,
              text: `Undid Claude's ${take.length === 1 ? "last change" : `last ${take.length} changes`}: ${take.map((t) => t.label).join("; ")}.`, undo: take.map((t) => t.ref) });
            if (c.status !== "open") { c.status = "open"; c.statusAt = now; } delete c.claim;
            numbered(list); writeJSON(COMMENTS, list);
          } });
          if (repo) pollGit();
          return send(res, 200, r);
        } catch (e) { return send(res, e.status || 500, { error: e.message, ...(e.detail ? { detail: e.detail } : {}) }); }
      }
      // restore an earlier version (src/undo.mjs restore): a new commit on top, so nothing in between is lost
      if (p === "/api/restore" && req.method === "POST") {
        const v = await body(req);
        try { const r = await undo.restore(String(v.sha || ""), typeof v.label === "string" ? v.label : ""); if (repo) pollGit(); return send(res, 200, r); }
        catch (e) { return send(res, e.status || 500, { error: e.message }); }
      }
      if (p === "/api/exports" || p.startsWith("/api/exports/")) {
        const ex = await exportsP; if (!ex) return send(res, 503, { error: `Exports couldn't start on this computer: ${exportsErr || "unknown error"}` });
        if (p === "/api/exports" && req.method === "GET") {
          const dirty = repo ? ((gitState && gitState.changes) || []).length : 0;
          return send(res, 200, { exports: ex.list(), formats: formats().map((f) => ({ id: f.id, width: f.width, height: f.height, duration: f.duration })), head: gitState && gitState.head ? gitState.head.sha : null, uncommitted: dirty, engine: "local" });
        }
        if (p === "/api/exports" && req.method === "POST") {
          const v = await body(req);
          const fmts = v.format === "all" ? formats().map((f) => f.id) : [v.format || null];
          const out = [];
          for (const f of fmts) out.push(await ex.start({ sha: typeof v.sha === "string" ? v.sha : null, format: f, round: typeof v.round === "string" ? v.round : null, by: typeof v.by === "string" ? v.by.slice(0, 60) : "you" }));
          return send(res, 200, { exports: out });
        }
        const em = p.match(/^\/api\/exports\/([0-9a-f]{16})(\.mp4)?$/);
        if (!em) return send(res, 404, { error: "no such export" });
        if (req.method === "DELETE") { const j = ex.cancel(em[1]); return j ? send(res, 200, j) : send(res, 404, { error: "not running" }); }
        if (!em[2]) { const j = ex.get(em[1]); return j ? send(res, 200, j) : send(res, 404, { error: "no such export" }); }
        const f = ex.file(em[1]); if (!f) return send(res, 404, { error: "not ready" });
        const st = fs.statSync(f.path);
        res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": st.size, "Content-Disposition": `attachment; filename="${f.name.replace(/[^\w.-]/g, "_")}"`, "Cache-Control": "no-store" });
        return fs.createReadStream(f.path).pipe(res);
      }
      if (p === "/api/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
        if (gitState) res.write(`data: ${JSON.stringify({ type: "git", git: gitState })}\n\n`);
        clients.add(res); req.on("close", () => clients.delete(res)); return;
      }
      if (p.startsWith("/studio/")) { const f = inside(UI, p.slice("/studio".length)); return f ? serveFile(req, res, f) : send(res, 403, {}); }
      if (p.split("/").some((s) => s === ".git")) return send(res, 403, {});
      const f = inside(PROJECT, p); return f ? serveFile(req, res, f) : send(res, 403, {});
    } catch (e) { send(res, 500, { error: String(e.message || e) }); }
  });

  // listen on the preferred port, or the next free one
  for (let i = 0; ; i++) {
    const want = port === 0 ? 0 : (i < 20 ? port + i : 0);
    try { await new Promise((ok, bad) => { server.once("error", bad); server.listen(want, host, () => { server.off("error", bad); ok(); }); }); break; }
    catch (e) { if (e.code !== "EADDRINUSE" || want === 0) throw e; }
  }
  PORT = server.address().port;
  const shown = host === "127.0.0.1" || host === "0.0.0.0" || host === "::" ? "localhost" : host;
  const origin = `http://${shown}:${PORT}`;
  return {
    port: PORT, token: TOKEN, project: PROJECT, repo, origin,
    url: origin + "/studio/" + (TOKEN ? "?k=" + TOKEN : ""),
    git: () => (repo ? G.state(repo, session.base, REL) : null),
    notify: (ev) => broadcast(ev),
    exports: () => exportsP,
    // reason (replaced, restarted, closed, ended): open tabs are told before the stream ends, so they can say so
    close: (reason = "closed") => new Promise((ok) => { broadcast({ type: "closed", reason }); exportsP.then((x) => x && x.close()); clearInterval(gitTimer); clearInterval(ping); watcher.close(); for (const c of clients) c.end(); server.close(() => ok()); server.closeAllConnections?.(); }),
  };
}
