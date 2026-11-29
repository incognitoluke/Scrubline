// Scrubline studio server: serves an HTML-video project (Hyperframes) + the studio UI, stores overrides and
// timecode comments, and pushes live-reload events when project files change (Claude's edits or yours).
//
//   npm start                                        (project = examples/northstar-launch)
//   SCRUBLINE_PROJECT=/path/to/project PORT=4317 npm start
//
// No dependencies beyond Node 20+.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(process.env.SCRUBLINE_PROJECT || path.join(HERE, "..", "examples", "northstar-launch"));
const PORT = +(process.env.PORT || 4317);
const UI = path.join(HERE, "..", "public");
const OVERRIDES = path.join(PROJECT, "overrides.json");          // applied live by the studio and at build time by the generators
const SCRUBLINE_DIR = path.join(PROJECT, ".scrubline");
const COMMENTS = path.join(SCRUBLINE_DIR, "comments.json");
fs.mkdirSync(SCRUBLINE_DIR, { recursive: true });
if (!fs.existsSync(OVERRIDES)) fs.writeFileSync(OVERRIDES, JSON.stringify({ text: {}, styles: {}, tokens: {} }, null, 2) + "\n");
if (!fs.existsSync(COMMENTS)) fs.writeFileSync(COMMENTS, "[]\n");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".wav": "audio/wav",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json" };

const readJSON = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return dflt; } };
const writeJSON = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const body = (req) => new Promise((ok, bad) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } }); });

// ---- project discovery: every folder (root or one level down) whose index.html is a root composition is a "format"
function formats() {
  const out = [];
  const cands = [""].concat(fs.readdirSync(PROJECT, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules" && d.name !== "dist").map((d) => d.name + "/"));
  for (const base of cands) {
    const f = path.join(PROJECT, base, "index.html");
    if (!fs.existsSync(f)) continue;
    const h = fs.readFileSync(f, "utf8");
    const m = h.match(/data-composition-id="main"[^>]*?data-duration="([\d.]+)"[^>]*?data-width="(\d+)"[^>]*?data-height="(\d+)"/);
    if (!m) continue;
    const scenes = [...h.matchAll(/data-composition-id="([\w-]+)" data-composition-src="([^"]+)" data-start="([\d.]+)" data-duration="([\d.]+)"/g)]
      .map((s) => ({ cid: s[1], src: s[2], start: +s[3], dur: +s[4] }));
    const w = +m[2], hgt = +m[3];
    out.push({ id: base ? base.replace(/\/$/, "") : (w >= hgt ? "landscape" : "portrait"), base, width: w, height: hgt, duration: +m[1], scenes });
  }
  return out;
}

// ---- assets each scene references
function assets() {
  const used = new Map();
  for (const fm of formats()) for (const s of fm.scenes) {
    const f = path.join(PROJECT, fm.base, s.src);
    if (!fs.existsSync(f)) continue;
    for (const m of fs.readFileSync(f, "utf8").matchAll(/(assets\/[^"')\s]+\.(?:jpg|jpeg|png|webp|gif|svg|mp4|webm|mov|mp3|wav|glb))/g)) {
      const k = m[1]; if (!used.has(k)) used.set(k, new Set()); used.get(k).add(s.cid);
    }
  }
  // frame sequences (dir/f000.jpg, f001.jpg, ...) collapse into one entry showing their first frame
  const out = new Map();
  for (const [p, sc] of used) {
    const seq = p.match(/^(.*\/)f\d{2,}\.(jpg|png|webp)$/);
    const key = seq ? seq[1] : p;
    let size = 0; try { size = fs.statSync(path.join(PROJECT, p)).size; } catch {}
    const e = out.get(key) || { path: p, size: 0, scenes: new Set(), frames: 0, sequence: !!seq };
    e.size += size; e.frames += 1; sc.forEach((x) => e.scenes.add(x)); if (seq && p < e.path) e.path = p;
    out.set(key, e);
  }
  return [...out.values()].map((e) => ({ path: e.path, size: e.size, scenes: [...e.scenes].sort(), ...(e.sequence ? { sequence: e.frames } : {}) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

// ---- live reload (server-sent events)
const clients = new Set();
function broadcast(ev) { const s = `data: ${JSON.stringify(ev)}\n\n`; for (const c of clients) c.write(s); }
let pending = new Set(), timer = null;
fs.watch(PROJECT, { recursive: true }, (_e, f) => {
  if (!f || /(^|\/)(\.git|node_modules|\.hyperframes|renders|dist)(\/|$)/.test(f)) return;
  pending.add(f.split(path.sep).join("/"));
  clearTimeout(timer); timer = setTimeout(() => { broadcast({ type: "change", files: [...pending] }); pending = new Set(); }, 250);
});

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
const inside = (root, p) => { const f = path.resolve(root, "." + p); return f.startsWith(root) ? f : null; };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"); const p = decodeURIComponent(url.pathname);
  try {
    if (p === "/" || p === "/studio") { res.writeHead(302, { Location: "/studio/" }); return res.end(); }   // works with or without the trailing slash
    if (p === "/favicon.ico") { res.writeHead(204); return res.end(); }
    if (p === "/api/project") return send(res, 200, { name: path.basename(PROJECT), formats: formats() });
    if (p === "/api/assets") return send(res, 200, assets());
    if (p === "/api/overrides" && req.method === "GET") return send(res, 200, readJSON(OVERRIDES, { text: {}, styles: {}, tokens: {}, timing: {} }));
    if (p === "/api/overrides" && req.method === "PUT") { const v = await body(req); writeJSON(OVERRIDES, { text: v.text || {}, styles: v.styles || {}, tokens: v.tokens || {}, timing: v.timing || {} }); return send(res, 200, { ok: true }); }
    if (p === "/api/comments" && req.method === "GET") return send(res, 200, readJSON(COMMENTS, []));
    if (p === "/api/comments" && req.method === "POST") {
      const v = await body(req); const list = readJSON(COMMENTS, []);
      const c = { id: crypto.randomUUID().slice(0, 8), t: +v.t, format: v.format, scene: v.scene, x: v.x, y: v.y, target: v.target || null,
                  text: String(v.text || "").slice(0, 4000), author: v.author || "you", status: "open", created: new Date().toISOString(), replies: [] };
      list.push(c); writeJSON(COMMENTS, list); return send(res, 200, c);
    }
    const cm = p.match(/^\/api\/comments\/([\w-]+)$/);
    if (cm && req.method === "PATCH") {
      const v = await body(req); const list = readJSON(COMMENTS, []); const c = list.find((x) => x.id === cm[1]);
      if (!c) return send(res, 404, { error: "no such comment" });
      if (v.status) c.status = v.status;
      if (v.reply) c.replies.push({ author: v.author || "claude", text: String(v.reply).slice(0, 4000), at: new Date().toISOString() });
      writeJSON(COMMENTS, list); return send(res, 200, c);
    }
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`); clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (p.startsWith("/studio/")) { const f = inside(UI, p.slice("/studio".length)); return f ? serveFile(req, res, f) : send(res, 403, {}); }
    const f = inside(PROJECT, p); return f ? serveFile(req, res, f) : send(res, 403, {});
  } catch (e) { send(res, 500, { error: String(e.message || e) }); }
}).listen(PORT, () => console.log(`Scrubline studio · ${PROJECT}\n  http://localhost:${PORT}/studio/`));
