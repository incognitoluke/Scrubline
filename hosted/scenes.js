// Scrubline hosted studio: the scenes side (docs/github-mode.md, "Two origins").
//
// Runs on the scenes origin, inside the broker's sandboxed iframe, together with the studio (app.js) and the project's
// own code. It never sees a GitHub token: everything it needs from GitHub it asks the broker for, over postMessage.
// It stands in for the local server's API (window.SCRUBLINE_API / SCRUBLINE_LIVE), and relays the service worker's
// requests for file bytes (sw.js) to the broker.
(() => {
  "use strict";
  const C = window.SCRUBLINE_HOSTED || {};
  const qs = new URLSearchParams(location.search);
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const pair = (C.pairs || []).find((p) => p.scenes === location.origin);
  const testBroker = LOCAL ? (qs.get("broker") || sessionStorage.getItem("scrubline.broker")) : null;
  if (testBroker) sessionStorage.setItem("scrubline.broker", testBroker);
  const BROKER = pair ? pair.broker : testBroker ? new URL(testBroker).origin : null;
  const HERE = location.origin + location.pathname.replace(/[^/]*$/, "");   // .../scenes/
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fail = (msg) => { const l = $("scrubline-loading"); l.hidden = false; const n = $("scrubline-loading-note"), t = $("scrubline-loading-title");
    if (n && t) { t.textContent = "Couldn't open the studio"; n.innerHTML = msg; n.parentElement.classList.add("is-error"); } else l.innerHTML = msg; };
  // Before / after: the older version runs in a nested frame of this same page (?frame&at=<commit>), which asks the
  // broker through this page instead of messaging it itself.
  let NESTED = null;
  try { if (window.parent !== window && window.parent.location.origin === location.origin && window.parent.__scrublineRPC && qs.has("frame") && /^[0-9a-f]{40}$/.test(qs.get("at") || "")) NESTED = window.parent; } catch {}

  // ---------------------------------------------------------------- the broker, over postMessage
  let seq = 0; const pending = new Map(), listeners = new Set();
  function rpc(op, args = {}) {
    if (NESTED) return NESTED.__scrublineRPC(op, args);
    return new Promise((ok, bad) => {
      const id = ++seq; pending.set(id, { ok, bad });
      window.parent.postMessage({ id, op, args }, BROKER);
    });
  }
  window.__scrublineRPC = (op, args) => (["tree", "blob", "hello"].includes(op) ? rpc(op, args) : Promise.reject(new Error("Not for the before frame: " + op)));
  window.addEventListener("message", (e) => {
    if (e.origin !== BROKER || e.source !== window.parent) return;
    const m = e.data; if (!m || typeof m !== "object") return;
    if (m.event) { for (const f of listeners) f(m); return; }
    const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
    m.ok ? p.ok(m.result) : p.bad(Object.assign(new Error(m.error || "Failed"), { status: m.status }));
  });

  const H = { hello: null, loaded: null, seen: null, current: null, paths: new Map() };
  // a project file at the commit the studio shows now (H.current): a scene swapped in place after a unit's commit is
  // read from there, while the page's <base> stays on the commit it loaded (its other files didn't change)
  const projEnc = () => (H.hello.project ? H.hello.project.split("/").map(encodeURIComponent).join("/") + "/" : "");
  const fileAt = (p) => `${HERE}p/${H.current}/${projEnc()}${String(p).split("/").map(encodeURIComponent).join("/")}`;
  const UI = new Set(["theme", "details", "versions", "access", "preview", "draft", "mode"]), uiQueue = [];
  const toStudio = (m) => { const ev = { event: m.event }; for (const k of ["theme", "mode", "round", "comment", "edit", "restore", "why", "login", "export", "exportWhy", "step", "nonce"]) if (k in m && (m[k] === null || ["string", "number", "boolean"].includes(typeof m[k]))) ev[k] = m[k];
    window.scrublineHost ? window.scrublineHost(ev) : uiQueue.push(ev); };
  listeners.add((m) => { if (UI.has(m.event)) toStudio(m); });
  const inProject = (f) => (H.hello.project ? H.hello.project + "/" + f : f);
  const trees = new Map();
  async function getTree(commit) {
    if (!trees.has(commit)) trees.set(commit, rpc("tree", { commit }));
    return trees.get(commit);
  }
  const rawFor = () => (H.hello.raw ? { base: H.hello.raw, owner: H.hello.owner, name: H.hello.name } : null);

  // the service worker asks for trees and blob bytes through this page
  navigator.serviceWorker?.addEventListener("message", async (e) => {
    const m = e.data, port = e.ports[0]; if (!m || !port) return;
    try {
      if (m.type === "tree") port.postMessage({ ok: true, entries: await getTree(m.commit), raw: rawFor(), project: H.hello.project });
      else if (m.type === "blob") { const buf = await rpc("blob", { sha: m.sha }); port.postMessage({ ok: true, buf }, [buf]); }
      else port.postMessage({ ok: false, error: "unknown request" });
    } catch (x) { port.postMessage({ ok: false, error: String(x.message || x) }); }
  });

  // ---------------------------------------------------------------- the root page's scenes: the same code as src/compositions.js
  // (this file is a classic script; keep the two in step: test/compositions.mjs checks they agree)
  const HF = (() => {
    /** A tag's attributes, lower-cased names; values unquoted. */
    function attrsOf(tag) {
      const o = {};
      const body = String(tag).replace(/^<[a-z][\w-]*/i, "").replace(/\/?>$/, "");
      for (const m of body.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
      return o;
    }
    /** Every opening tag in the page's markup (comments, scripts, styles and templates left out), in document order. */
    function tagsOf(html) {
      const text = String(html).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
      return [...text.matchAll(/<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map((m) => ({ name: m[1].toLowerCase(), tag: m[0], attrs: attrsOf(m[0]) }));
    }
    const num = (v) => (v != null && v !== "" && isFinite(+v) ? +v : null);
    const cidOk = (s) => (s && /^[\w-]+$/.test(s) ? s : null);
    /** A scene file's own composition id (its root's data-composition-id) and length, if it says. */
    function sceneFileInfo(html) {
      if (html == null) return { cid: null, dur: null };
      const root = tagsOf(String(html).replace(/<\/?template\b[^>]*>/gi, "")).find((t) => t.attrs["data-composition-id"] != null);
      return { cid: cidOk(root && root.attrs["data-composition-id"]), dur: num(root && root.attrs["data-duration"]) };
    }
    /** A mount's src as a path relative to the page's folder ("./a.html" -> "a.html"); null for URLs or paths that leave it. */
    function sceneSrc(src) {
      const s = String(src || "").trim().replace(/^\.\//, "");
      if (!s || /^[a-z][\w+.-]*:|^\/|\\/i.test(s) || s.split("/").some((x) => x === ".." || x === ".")) return null;
      return s;
    }

    /**
     * Parse a root page. `read(rel)` returns a file of the same folder as text (or null), used for scenes whose mount has no
     * composition id or length. Returns null when the page has no main composition, else
     *   { width, height, duration, scenes: [{ cid, src, start, dur }], rootLayers, clips: [{ id, tag, start, dur, src }] }
     * Scenes are in document order and may overlap (captions over the whole film, a title over its first seconds).
     */
    function parseRoot(html, read = () => null) {
      const tags = tagsOf(html);
      const main = tags.find((t) => t.attrs["data-composition-id"] === "main");
      if (!main) return null;
      const width = num(main.attrs["data-width"]), height = num(main.attrs["data-height"]), duration = num(main.attrs["data-duration"]);
      if (!width || !height || duration == null) return null;
      const scenes = [], seen = new Set();
      for (const t of tags) {
        if (t === main || t.attrs["data-composition-src"] == null) continue;
        const src = sceneSrc(t.attrs["data-composition-src"]); if (!src) continue;
        const info = t.attrs["data-composition-id"] && t.attrs["data-duration"] != null ? { cid: null, dur: null } : sceneFileInfo(read(src));
        let cid = cidOk(t.attrs["data-composition-id"]) || info.cid || cidOk(t.attrs.id) || cidOk(src.split("/").pop().replace(/\.html?$/i, "").replace(/[^\w-]+/g, "-")) || "scene";
        for (let i = 2; seen.has(cid); i++) cid = cid.replace(/-\d+$/, "") + "-" + i;   // the same file mounted twice
        seen.add(cid);
        const start = num(t.attrs["data-start"]) ?? 0;
        const dur = num(t.attrs["data-duration"]) ?? info.dur ?? Math.max(0, +(duration - start).toFixed(3));
        scenes.push({ cid, src, start, dur });
      }
      return { width, height, duration, scenes, rootLayers: rootHasLayers(html), clips: clipsOf(tags, main) };
    }

    /** Timed elements authored in the root page itself (video, images, titles: anything with data-start), not scene mounts. */
    function clipsOf(tags, main) {
      return tags.filter((t) => t !== main && t.attrs["data-start"] != null && t.attrs["data-composition-src"] == null && t.attrs["data-composition-id"] == null)
        .slice(0, 200).map((t) => ({ id: t.attrs.id || null, tag: t.name, start: num(t.attrs["data-start"]) ?? 0, dur: num(t.attrs["data-duration"]), ...(t.attrs.src ? { src: t.attrs.src } : {}) }));
    }

    /**
     * Does a root composition (index.html) draw anything itself, beyond its music, scene mounts and scripts? Projects that
     * put their photos, captions and main timeline straight in `main` get them as a whole-film scene in the studio.
     */
    function rootHasLayers(html) {
      const body = (String(html).match(/<body[^>]*>([\s\S]*)<\/body>/i) || [, String(html)])[1]
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<(script|style|template|audio|noscript)\b[\s\S]*?<\/\1\s*>/gi, "")
        .replace(/<audio\b[^>]*>/gi, "")
        .replace(/<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*\bdata-composition-src\s*=(?:[^>"']|"[^"]*"|'[^']*')*>\s*<\/\1\s*>/gi, "");
      return (body.match(/<[a-z][\w-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || []).some((t) => attrsOf(t)["data-composition-id"] !== "main");
    }
    return { attrsOf, tagsOf, sceneFileInfo, sceneSrc, parseRoot, rootHasLayers };
  })();
  // ---------------------------------------------------------------- the server's API, from the tree and the broker
  const fetchText = async (p) => { const r = await fetch(p); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); };
  async function formats() {
    const pre = H.hello.project ? H.hello.project + "/" : "", dirs = new Set([""]);
    for (const p of H.paths.keys()) if (p.startsWith(pre)) { const m = p.slice(pre.length).match(/^([^/.][^/]*)\/index\.html$/); if (m && m[1] !== "node_modules" && m[1] !== "dist") dirs.add(m[1] + "/"); }
    const out = [];
    for (const b of [...dirs].sort()) {
      if (!H.paths.has(pre + b + "index.html")) continue;
      const h = await fetchText(b + "index.html"), texts = new Map();
      for (const t of HF.tagsOf(h)) {                                         // scene files whose mount has no id or length say theirs
        const src = t.attrs["data-composition-src"] != null && HF.sceneSrc(t.attrs["data-composition-src"]);
        if (src && !(t.attrs["data-composition-id"] && t.attrs["data-duration"] != null) && !texts.has(src) && H.paths.has(pre + b + src)) { try { texts.set(src, await fetchText(b + src)); } catch {} }
      }
      const r = HF.parseRoot(h, (rel) => texts.get(rel) ?? null);
      if (!r) continue;
      out.push({ id: b ? b.replace(/\/$/, "") : (r.width >= r.height ? "landscape" : "portrait"), base: b, width: r.width, height: r.height, duration: r.duration, scenes: r.scenes, rootLayers: r.rootLayers, clips: r.clips });
    }
    if (!out.length) throw new Error(`No Hyperframes project at ${H.hello.owner}/${H.hello.name}/${H.hello.project || "(root)"} on ${H.hello.branch} (no index.html with data-composition-id="main").`);
    return out;
  }
  // every file under the project's assets/, with the scenes that use it (as the local server's /api/assets: src/studio.mjs assetList)
  async function assets() {
    const pre = H.hello.project ? H.hello.project + "/" : "";
    const files = [...H.paths.keys()].filter((p) => p.startsWith(pre + "assets/") && !/\.md$/i.test(p) && !/(^|\/)\./.test(p.slice(pre.length))).map((p) => p.slice(pre.length));
    const scenes = [], roots = [];
    for (const fm of await formats()) {
      let idx = ""; try { idx = await fetchText(fm.base + "index.html"); } catch {} roots.push(idx);
      for (const m of idx.matchAll(/href="([^"]+\.css)"/g)) { try { roots.push(await fetchText(fm.base + m[1])); } catch {} }
      for (const sc of fm.scenes) { let h = ""; try { h = await fetchText(fm.base + sc.src); } catch {} scenes.push({ cid: sc.cid, text: h }); }
    }
    const rootText = roots.join("\n"), used = (p, t) => t.includes(p) || t.includes(p.split("/").pop());
    const out = new Map();
    for (const p of files) {
      const seq = p.match(/^(.*\/)f\d{2,}\.(jpg|png|webp)$/), key = seq ? seq[1] : p;
      const e = out.get(key) || { path: p, size: 0, scenes: new Set(), frames: 0, sequence: !!seq, all: false };
      e.size += H.paths.get(inProject(p))?.n || 0; e.frames += 1; if (seq && p < e.path) e.path = p;
      for (const sc of scenes) if (used(p, sc.text)) e.scenes.add(sc.cid);
      if (used(p, rootText)) e.all = true;
      out.set(key, e);
    }
    return [...out.values()].map((e) => ({ path: e.path, size: e.size, scenes: [...e.scenes].sort(), ...(e.all ? { all: true } : {}), ...(e.sequence ? { sequence: e.frames } : {}) })).sort((a, b) => a.path.localeCompare(b.path));
  }
  async function gitState() {
    const h = H.hello, { base, commits } = await rpc("commits");
    const url = h.github, enc = (p) => p.split("/").map(encodeURIComponent).join("/");
    return { hosted: true, root: null, name: `${h.owner}/${h.name}`, github: { owner: h.owner, name: h.name, url }, remote: url, branch: h.branch, base,
      head: { sha: H.seen, short: H.seen.slice(0, 7), subject: commits.find((c) => c.sha === H.seen)?.subject || "" },
      commits: commits.map((c) => ({ ...c, short: c.sha.slice(0, 7) })), changes: [], upstream: "origin/" + h.branch, ahead: 0, behind: 0, project: h.project || ".",
      links: { branch: `${url}/tree/${enc(h.branch)}`, compare: base ? `${url}/compare/${enc(base)}...${enc(h.branch)}` : null } };
  }
  async function api(p, o = {}) {
    const m = (o.method || "GET").toUpperCase(), v = o.body ? JSON.parse(o.body) : {};
    if (p === "project") return { name: H.hello.project ? H.hello.project.split("/").pop() : H.hello.name, formats: await formats() };
    if (p === "session") return { project: H.hello.project || ".", repo: `${H.hello.owner}/${H.hello.name}`, base: H.hello.defaultBranch, git: true, hosted: true };
    if (p === "assets") return assets();
    if (p === "work") { const r = await fetch(fileAt(".scrubline/work.json"), { cache: "no-store" }).catch(() => null); return r && r.ok ? r.json().catch(() => null) : null; }
    if (p === "storyboard") { if (!H.paths.has(inProject(".scrubline/storyboard.json")) && H.current === H.loaded) return null;
      const r = await fetch(fileAt(".scrubline/storyboard.json"), { cache: "no-store" }).catch(() => null); return r && r.ok ? r.json().catch(() => null) : null; }
    if (p === "git") return gitState();
    if (p === "overrides" && m === "GET") return rpc("read", { kind: "overrides" });
    if (p === "overrides" && m === "PUT") return rpc("overrides.put", { value: v });
    if (p === "comments" && m === "GET") return rpc("read", { kind: "comments" });
    if (p === "comments" && m === "POST" && v.kind === "marker") return rpc("comment.add", { kind: "marker", t: +v.t, format: v.format, label: v.label ?? "", color: v.color ?? null });
    if (p === "comments" && m === "POST") return rpc("comment.add", { t: +v.t, format: v.format, scene: v.scene ?? null, x: v.x == null ? null : +v.x, y: v.y == null ? null : +v.y, target: v.target ?? null, text: v.text, ...(v.request ? { request: v.request } : {}), ...(v.marks ? { marks: v.marks } : {}) });
    const cm = p.match(/^comments\/([\w-]+)$/);
    if (cm && m === "PATCH" && (v.t != null || v.label != null || v.color != null)) return rpc("comment.update", { id: cm[1], marker: { t: v.t, label: v.label, color: v.color } });   // a marker
    if (cm && m === "DELETE") return rpc("comment.update", { id: cm[1], remove: true });
    if (cm && m === "PATCH") return rpc("comment.update", { id: cm[1], status: v.status ?? null, reply: v.reply ?? null });
    throw new Error("Not available in the hosted studio: " + p);
  }

  // ---------------------------------------------------------------- live: the broker tells us when the branch moves
  function live(onEvent, status) {
    const el = $("scrubline-live"); (el.lastElementChild || el).textContent = "GitHub"; el.title = `${H.hello.owner}/${H.hello.name} on ${H.hello.branch}`;
    listeners.add(async (m) => {
      if (m.event === "live") return status(!!m.on);
      if (m.event !== "head" || !/^[0-9a-f]{40}$/.test(m.sha) || m.sha === H.seen) return;
      const cmp = await rpc("compare", { base: H.seen, head: m.sha }).catch(() => null);
      H.seen = m.sha;
      if (!cmp || cmp.status === "diverged" || cmp.status === "behind" || !Array.isArray(cmp.files)) return onEvent({ type: "reload" });
      const pre = H.hello.project ? H.hello.project + "/" : "";
      const rel = cmp.files.filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length));
      // data files and scene files are swapped in place (a work unit's commit: one scene, the plan, the comments);
      // anything else in the film (the root page, assets, scripts) loads the new commit
      const data = rel.filter((f) => f === "overrides.json" || f.startsWith(".scrubline/"));
      const scenes = rel.filter((f) => /^([^/.][^/]*\/)?compositions\/[^/]+\.html$/.test(f));
      if (rel.length > data.length + scenes.length) return onEvent({ type: "reload" });
      if (rel.length) {
        const entries = await getTree(m.sha).catch(() => null);
        if (!entries) return onEvent({ type: "reload" });
        navigator.serviceWorker.controller?.postMessage({ type: "tree", commit: m.sha, entries, raw: rawFor(), current: true });
        H.current = m.sha;
        await onEvent({ type: "change", files: rel });
      }
      onEvent({ type: "git", git: await gitState() });
    });
  }

  // ---------------------------------------------------------------- start
  async function start() {
    if (!BROKER && !NESTED) return fail("This page only runs inside the Scrubline studio.");
    if (window.parent === window) { location.replace(BROKER + "/"); return; }
    if (!("serviceWorker" in navigator)) return fail("This browser can't run the hosted studio here (no service workers in this frame). Try a current Chrome, Edge, Firefox or Safari, outside private browsing.");
    H.hello = await rpc("hello");
    if (NESTED) H.hello = { ...H.hello, head: qs.get("at") };              // the older commit, read-only
    H.loaded = H.seen = H.current = H.hello.head;
    for (const e of await getTree(H.loaded)) H.paths.set(e.p, e);
    await navigator.serviceWorker.register(HERE + "sw.js", { scope: HERE });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      const got = await new Promise((ok) => { navigator.serviceWorker.addEventListener("controllerchange", () => ok(true), { once: true }); setTimeout(() => ok(false), 4000); });
      if (!got) { if (!sessionStorage.getItem("scrubline.swreload")) { sessionStorage.setItem("scrubline.swreload", "1"); return location.reload(); } return fail("The studio's service worker didn't start. Reload the page."); }
    }
    sessionStorage.removeItem("scrubline.swreload");
    // the commit we show is the current one: the worker drops cached files that aren't in it
    navigator.serviceWorker.controller.postMessage({ type: "tree", commit: H.loaded, entries: await getTree(H.loaded), raw: rawFor(), current: !NESTED });
    const base = document.createElement("base");
    base.href = `${HERE}p/${H.loaded}/${H.hello.project ? H.hello.project.split("/").map(encodeURIComponent).join("/") + "/" : ""}`;
    document.head.prepend(base);
    document.querySelectorAll("link[data-scrubline-ui]").forEach((l) => l.setAttribute("href", new URL(l.getAttribute("href"), HERE).href));
    document.body.classList.add("scrubline-hosted");                       // the broker's bar already names Scrubline and the repo
    window.SCRUBLINE_API = api; window.SCRUBLINE_LIVE = live;
    window.scrublineHosted = { owner: H.hello.owner, name: H.hello.name, branch: H.hello.branch, project: H.hello.project, sha: () => H.current, url: (p) => fileAt(p) };
    window.scrublineHosted.share = () => rpc("share").catch(() => {});
    window.scrublineHosted.mode = (m) => rpc("mode", { mode: m }).catch(() => {});   // Storyboard | Studio: the broker's bar shows which
    window.scrublineHosted.restore = (v) => rpc("version.restore", { sha: v.sha, label: v.label });   // opens the broker's own "Restore this version" dialog
    window.scrublineHosted.exportOpen = (v) => rpc("export.open", { sha: v && v.sha || null, label: v && v.label || null }).catch(() => {});   // opens the broker's own Export panel
    // "Record a draft" (the broker records this tab): ready, with the crop target for the picture; then the film's end
    window.scrublineHosted.draftReady = (v) => rpc("draft.ready", { nonce: v.nonce, target: v.target, format: v.format, duration: v.duration });
    window.scrublineHosted.draftDone = (v) => rpc("draft.done", { nonce: v.nonce });
    const s = document.createElement("script"); s.src = HERE + "app.js";
    s.onload = () => { if (NESTED) return; toStudio({ event: "theme", theme: H.hello.theme }); if (H.hello.access) toStudio({ event: "access", ...H.hello.access }); for (const ev of uiQueue.splice(0)) window.scrublineHost(ev); };
    document.body.appendChild(s);
  }
  start().catch((e) => { console.error(e); fail("Could not open the project: " + esc(e.message)); });
})();
