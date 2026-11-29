// Scrubline hosted studio: service worker on the scenes origin. Serves the project's files so compositions load their
// own scripts, styles, fonts and media by relative path, exactly as they do from disk:
//
//   <scenes>/scenes/p/<commit>/<path in repo>
//
// - The page hands it the commit's tree (path -> blob sha, size). Files are cached by BLOB sha, so a new commit only
//   fetches the files that changed; cached blobs that aren't in the current tree are deleted.
// - Bytes come from the broker (which holds the token) through the page, never with a token here. For a public repo
//   they come straight from raw.githubusercontent.com at the commit, which doesn't spend the GitHub API rate limit.
// - Media Range requests (video seeking) on a public repo are passed through to raw.githubusercontent.com, which
//   answers 206, so a seek doesn't download the whole file. raw doesn't expose Content-Range to scripts, so the
//   worker writes it from the tree's size. If that fails (a browser that preflights Range, which raw refuses), it
//   falls back to the whole blob, cached, and slices it.
// - sourceFor() is the one place that decides where a file's bytes come from: a media manifest (big media stored
//   outside git) can plug in there later.
const BLOBS = "scrubline-blobs-v2";
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml", avif: "image/avif",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", glb: "model/gltf-binary", gltf: "model/gltf+json", txt: "text/plain; charset=utf-8" };
const MEDIA = /\.(mp4|webm|mov|m4v|mp3|wav|m4a|ogg)$/i;
const typeOf = (p) => TYPES[(p.split(".").pop() || "").toLowerCase()] || "application/octet-stream";
const escHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** A short page instead of a bare error, for a navigation that landed on a project path (a folder, or a missing file). */
function lostPage(message) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Scrubline</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a12;color:#ebebf3;font:15px/1.5 system-ui,sans-serif">
<div style="max-width:460px;padding:16px"><b style="color:#2087ff;font-size:18px">Scrubline</b><p>${escHTML(message)}</p>
<p><a style="color:#2087ff" href="${escHTML(self.registration.scope)}">Back to the studio</a></p></div></body></html>`,
    { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== BLOBS) await caches.delete(k);        // earlier per-commit caches
  await self.clients.claim();
})()));

const trees = new Map();   // commit -> { map: Map(path -> { s: blob sha, n: size }), raw: { base, owner, name } | null }
function setTree(commit, entries, raw) {
  trees.set(commit, { map: new Map(entries.map((e) => [e.p, e])), raw: raw || null });
  if (trees.size > 4) trees.delete(trees.keys().next().value);
}
async function prune(commit) {
  const keep = new Set([...trees.get(commit).map.values()].map((e) => e.s));
  const cache = await caches.open(BLOBS);
  for (const req of await cache.keys()) if (!keep.has(new URL(req.url).pathname.split("/").pop())) await cache.delete(req);
}
self.addEventListener("message", (e) => {
  const m = e.data;
  if (m && m.type === "tree" && /^[0-9a-f]{40}$/.test(m.commit) && Array.isArray(m.entries)) {
    setTree(m.commit, m.entries, m.raw);
    if (m.current) e.waitUntil(prune(m.commit));
  }
});

/** Ask the page (which asks the broker). */
async function ask(clientId, msg, transfer) {
  const c = (clientId && (await self.clients.get(clientId))) || (await self.clients.matchAll({ type: "window" }))[0];
  if (!c) throw new Error("no studio page to ask");
  const ch = new MessageChannel();
  return new Promise((ok, bad) => {
    const t = setTimeout(() => bad(new Error("timed out")), 120000);
    ch.port1.onmessage = (ev) => { clearTimeout(t); ev.data && ev.data.ok ? ok(ev.data) : bad(new Error((ev.data && ev.data.error) || "failed")); };
    c.postMessage(msg, [ch.port2, ...(transfer || [])]);
  });
}

const rawURL = (raw, commit, p) => `${raw.base}/${encodeURIComponent(raw.owner)}/${encodeURIComponent(raw.name)}/${commit}/${p.split("/").map(encodeURIComponent).join("/")}`;
/** Where a file's bytes come from. (A media manifest would add its own source here.) */
function sourceFor(tree, commit, p) {
  return { raw: tree.raw ? rawURL(tree.raw, commit, p) : null };
}

function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let a, z;
  if (m[1] === "") { a = Math.max(0, size - +m[2]); z = size - 1; } else { a = +m[1]; z = m[2] === "" ? size - 1 : Math.min(+m[2], size - 1); }
  return a > z || a >= size ? { bad: true } : { a, z };
}
function sliced(blob, range, type, size) {
  const r = parseRange(range, size);
  if (!r) return new Response(blob, { headers: { "Content-Type": type, "Accept-Ranges": "bytes" } });
  if (r.bad) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  return new Response(blob.slice(r.a, r.z + 1), { status: 206, headers: {
    "Content-Type": type, "Content-Range": `bytes ${r.a}-${r.z}/${size}`, "Content-Length": String(r.z - r.a + 1), "Accept-Ranges": "bytes" } });
}

async function serve(e, commit, p) {
  let tree = trees.get(commit);
  if (!tree) { const r = await ask(e.clientId, { type: "tree", commit }); setTree(commit, r.entries, r.raw); tree = trees.get(commit); }
  const nav = e.request.mode === "navigate";
  if (p === "" || p.endsWith("/")) {                                     // a folder: its index.html for a subresource; a page saying so for a navigation
    if (nav) return lostPage(`“${p || "/"}” is a folder of the project (commit ${commit.slice(0, 7)}), not a page of the studio. The link that brought you here went to the wrong place.`);
    if (tree.map.has(p + "index.html")) p += "index.html";
  }
  const ent = tree.map.get(p);
  if (!ent && nav) return lostPage(`“${p}” isn't in this commit of the project (${commit.slice(0, 7)}).`);
  if (!ent) return new Response(`Scrubline: ${p} isn't in commit ${commit.slice(0, 7)}`, { status: 404, headers: { "Content-Type": "text/plain" } });
  const type = typeOf(p), range = e.request.headers.get("range"), size = ent.n;
  const cache = await caches.open(BLOBS), key = new URL(`__blob/${ent.s}`, self.registration.scope).href;
  const hit = await cache.match(key);
  if (hit) return sliced(await hit.blob(), range, type, size);
  const src = sourceFor(tree, commit, p);

  // a seek in a public repo's media: ask raw for just those bytes
  if (range && src.raw && MEDIA.test(p)) {
    const want = parseRange(range, size);
    if (want && !want.bad) {
      try {
        const r = await fetch(src.raw, { headers: { Range: `bytes=${want.a}-${want.z}` }, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
        if (r.status === 206) {
          const buf = await r.arrayBuffer(), z = want.a + buf.byteLength - 1;
          return new Response(buf, { status: 206, headers: { "Content-Type": type, "Content-Range": `bytes ${want.a}-${z}/${size}`, "Content-Length": String(buf.byteLength), "Accept-Ranges": "bytes" } });
        }
        if (r.ok) { const buf = await r.arrayBuffer(); await cache.put(key, new Response(buf)); return sliced(new Blob([buf]), range, type, size); }
      } catch { /* fall back to the whole blob */ }
    }
  }
  let buf = null;
  if (src.raw) { try { const r = await fetch(src.raw, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" }); if (r.ok) buf = await r.arrayBuffer(); } catch {} }
  if (!buf) buf = (await ask(e.clientId, { type: "blob", sha: ent.s })).buf;
  await cache.put(key, new Response(buf));
  return sliced(new Blob([buf]), range, type, size);
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url), prefix = new URL("p/", self.registration.scope);
  if (url.origin !== prefix.origin || !url.pathname.startsWith(prefix.pathname) || e.request.method !== "GET") return;
  const [commit, ...rest] = url.pathname.slice(prefix.pathname.length).split("/").map(decodeURIComponent);
  if (!/^[0-9a-f]{40}$/.test(commit)) return;
  e.respondWith(serve(e, commit, rest.join("/")).catch((x) => e.request.mode === "navigate"
    ? lostPage(`This page of the project couldn't be loaded (${x.message}).`)
    : new Response(`Scrubline: ${x.message}`, { status: 502, headers: { "Content-Type": "text/plain" } })));
});
