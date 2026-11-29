// Scrubline hosted studio: service worker. Serves the project's files from a commit on GitHub, so compositions load
// their own scripts, styles, fonts and media by relative path, exactly as they do from disk.
//
//   <studio>/gh/<owner>/<repo>/<commit sha>/<path in repo>   ->   GET {api}/repos/<owner>/<repo>/contents/<path>?ref=<sha>
//
// raw.githubusercontent.com can't stand in for this: it serves scripts and stylesheets as text/plain with nosniff,
// so browsers refuse to run them. Files are cached by commit (immutable). Byte ranges are answered from the cached
// file, so <video> can seek. The API base and the token come from the page, through Cache Storage (see github.js).
const FILES = "scrubline-files-v1", CONFIG = "scrubline-config";
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", glb: "model/gltf-binary", gltf: "model/gltf+json", txt: "text/plain; charset=utf-8" };

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function config() {
  const r = await (await caches.open(CONFIG)).match(new URL("__scrubline/config", self.registration.scope).href);
  return r ? r.json() : { api: "https://api.github.com", token: "" };
}

async function file(owner, repo, sha, p) {
  const key = new URL(`gh/${owner}/${repo}/${sha}/${p}`, self.registration.scope).href;
  const cache = await caches.open(FILES);
  const hit = await cache.match(key);
  if (hit) return hit;
  const { api, token } = await config();
  const enc = (s) => s.split("/").map(encodeURIComponent).join("/");
  const r = await fetch(`${api}/repos/${enc(owner)}/${enc(repo)}/contents/${enc(p)}?ref=${encodeURIComponent(sha)}`, {
    headers: { Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28", ...(token ? { Authorization: "Bearer " + token } : {}) },
    cache: "no-store",
  });
  if (!r.ok) return new Response(`Scrubline: ${p} at ${sha.slice(0, 7)}: GitHub answered ${r.status}`, { status: r.status === 404 ? 404 : 502, headers: { "Content-Type": "text/plain" } });
  const type = TYPES[(p.split(".").pop() || "").toLowerCase()] || "application/octet-stream";
  const res = new Response(await r.blob(), { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
  if (/^[0-9a-f]{40}$/.test(sha)) await cache.put(key, res.clone());      // only commit-pinned paths are immutable
  return res;
}

async function ranged(req, res) {
  const range = req.headers.get("range");
  if (!range || !res.ok) return res;
  const blob = await res.blob(), size = blob.size;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return new Response(blob, { headers: res.headers });
  let a = m[1] === "" ? Math.max(0, size - +m[2]) : +m[1], z = m[1] !== "" && m[2] !== "" ? +m[2] : size - 1;
  z = Math.min(z, size - 1);
  if (a > z) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  return new Response(blob.slice(a, z + 1), { status: 206, headers: {
    "Content-Type": res.headers.get("Content-Type"), "Content-Range": `bytes ${a}-${z}/${size}`, "Content-Length": String(z - a + 1), "Accept-Ranges": "bytes" } });
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname + "gh/") || e.request.method !== "GET") return;
  const parts = url.pathname.slice(scope.pathname.length + 3).split("/").map(decodeURIComponent);
  const [owner, repo, sha, ...rest] = parts;
  if (!owner || !repo || !sha || !rest.length) return;
  e.respondWith(file(owner, repo, sha, rest.join("/")).then((r) => ranged(e.request, r)));
});
