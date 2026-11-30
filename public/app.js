// Scrubline studio client. Loads the real compositions, drives them from one clock, and builds the layer
// timeline from each scene's own GSAP timeline (so layers always match what renders).
(() => {
  const FPS = 30;
  window.__scrublineLive = true;   // scene files carry baked retiming for renders; the studio applies it live instead
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const FRAME_MODE = qs.has("frame");
  const stage = $("stage"), frame = $("scrubline-frame"), view = $("scrubline-stagewrap"), tracks = $("scrubline-tl-tracks"), audio = $("scrubline-audio");
  window.__timelines = window.__timelines || {};
  const S = { project: null, fmt: null, mounts: [], videos: [], beats: [], cur: 0, playing: false, clock0: 0,
              overrides: { text: {}, styles: {}, tokens: {}, timing: {} }, orig: new Map(), rt: null, comments: [], layers: [], sel: null, focus: null,
              v0: 0, v1: 1, commenting: false, draft: null, assets: [], k: 1 };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const res = (u) => (/^(https?:)?\/\//.test(u) ? u : (S.fmt.res ?? S.fmt.base) + u);
  const fmtTC = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return String(m).padStart(2, "0") + ":" + s.toFixed(2).padStart(5, "0"); };
  const STATIC = !!window.SCRUBLINE_STATIC;          // hosted demo: no server; edits and comments live in this browser
  const store = { get(k, d) { try { const v = localStorage.getItem("scrubline." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
                  set(k, v) { try { localStorage.setItem("scrubline." + k, JSON.stringify(v)); } catch {} } };
  const ss = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch {} } };
  async function staticApi(p, o) {
    const m = (o.method || "GET").toUpperCase(), seed = async (k) => store.get(k, null) ?? (await (await fetch("api/" + k + ".json")).json());
    if (p === "project" || p === "assets") return (await fetch("api/" + p + ".json")).json();
    if (p === "overrides") { if (m === "PUT") { store.set("overrides", JSON.parse(o.body)); return { ok: true }; } return seed("overrides"); }
    if (p === "comments") {
      const list = await seed("comments"); if (m !== "POST") return list;
      const v = JSON.parse(o.body); const c = { id: Math.random().toString(36).slice(2, 10), ...v, author: "you", status: "open", created: new Date().toISOString(), replies: [] };
      list.push(c); store.set("comments", list); return c;
    }
    const cm = p.match(/^comments\/(.+)$/);
    if (cm) { const list = await seed("comments"), c = list.find((x) => x.id === cm[1]), v = JSON.parse(o.body || "{}");
      if (c) { if (v.status) c.status = v.status; if (v.reply) c.replies.push({ author: v.author || "you", text: v.reply, at: new Date().toISOString() }); store.set("comments", list); } return c; }
    return {};
  }
  // window.SCRUBLINE_API: an adapter that stands in for the server (the hosted studio: hosted/scenes.js, which asks the broker)
  const api = (p, o = {}) => window.SCRUBLINE_API ? window.SCRUBLINE_API(p, o) : STATIC ? staticApi(p, o) : fetch("/api/" + p, { headers: { "Content-Type": "application/json" }, ...o }).then((r) => r.json());
  const KIND_COLOR = { text: "var(--sl-layer-text)", "3d": "var(--sl-layer-3d)", fx: "var(--sl-layer-fx)", media: "var(--sl-layer-media)", shape: "var(--sl-layer-shape)" };
  // Theme: the editor is dark by default; light is the same tokens with other values (html.sl-light). The stage stays neutral grey either way.
  const theme = { get() { try { return localStorage.getItem("scrubline.theme") === "light" ? "light" : "dark"; } catch { return "dark"; } },
    apply(t) { document.documentElement.classList.toggle("sl-light", t === "light"); const b = $("scrubline-theme"); if (!b) return;
      const label = t === "light" ? "Switch to dark theme" : "Switch to light theme"; b.setAttribute("aria-label", label); b.title = label;
      b.innerHTML = `<i class="sl-i ${t === "light" ? "i-moon" : "i-sun"}" aria-hidden="true"></i>`; },
    toggle() { const t = theme.get() === "light" ? "dark" : "light"; try { localStorage.setItem("scrubline.theme", t); } catch {} theme.apply(t); } };
  theme.apply(theme.get());
  const playBtn = (on) => { const b = $("scrubline-play"), l = on ? "Pause (Space)" : "Play (Space)"; b.innerHTML = `<i class="sl-i ${on ? "i-pause" : "i-play"}" aria-hidden="true"></i>`; b.setAttribute("aria-label", l); b.title = l; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  if (FRAME_MODE) document.body.classList.add("frame-mode");

  // ------------------------------------------------------------ boot
  async function boot() {
    S.project = await api("project");
    $("scrubline-project").textContent = S.project.name;
    const want = (STATIC ? location.hash.slice(1) : qs.get("format")) || ss.get("scrubline.format");
    S.fmt = S.project.formats.find((f) => f.id === want) || S.project.formats[0];
    ss.set("scrubline.format", S.fmt.id);
    if (STATIC) window.addEventListener("hashchange", () => location.reload());
    // The format links are absolute URLs built from this page's own address: in the hosted studio the document has a
    // <base> pointing at the project's folder, so a relative "?format=" would leave the studio. They stay real links
    // (keyboard, middle-click); a click keeps the playhead, as live reload does.
    const formatHref = (id) => { const u = new URL(location.href); if (STATIC) u.hash = id; else { u.searchParams.set("format", id); u.searchParams.delete("t"); u.hash = ""; } return u.href; };
    $("scrubline-formats").innerHTML = S.project.formats.map((f) => `<a href="${esc(formatHref(f.id))}" data-format="${esc(f.id)}" ${f.id === S.fmt.id ? 'aria-current="true"' : ""}>${f.width > f.height ? "16:9" : f.width < f.height ? "9:16" : "1:1"} · ${esc(f.id)}</a>`).join("");
    $("scrubline-formats").addEventListener("click", (e) => { const a = e.target.closest("a[data-format]"); if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; ss.set("scrubline.t", S.cur.toFixed(3)); ss.set("scrubline.format", a.dataset.format); });
    S.v1 = S.fmt.duration;
    S.overrides = await api("overrides"); S.comments = await api("comments");
    const doc = new DOMParser().parseFromString(await (await fetch(S.fmt.base + "index.html")).text(), "text/html");
    // load the project's own head resources (stylesheets, then scripts one by one, in document order)
    for (const l of doc.querySelectorAll('head link[rel="stylesheet"]')) {
      const el = document.createElement("link"); el.rel = "stylesheet"; el.href = res(l.getAttribute("href")); document.head.appendChild(el);
    }
    for (const sc of doc.querySelectorAll("head script[src]")) {
      await new Promise((ok) => { const el = document.createElement("script"); el.src = res(sc.getAttribute("src")); el.onload = ok; el.onerror = ok; document.head.appendChild(el); });
    }
    for (const sc of doc.querySelectorAll("head script:not([src])")) { const el = document.createElement("script"); el.textContent = sc.textContent; document.head.appendChild(el); }
    window.__timelines = window.__timelines || {};
    const css = [...doc.querySelectorAll("style")].map((s) => s.textContent).join("\n").replace(/html,\s*body\s*\{[^}]*\}/g, "");
    const st = document.createElement("style"); st.textContent = css; const ui = document.querySelector('link[data-scrubline-ui]'); ui ? ui.before(st) : document.head.prepend(st);
    stage.style.width = S.fmt.width + "px"; stage.style.height = S.fmt.height + "px";
    fit(); new ResizeObserver(fit).observe(view);
    const au = doc.querySelector("audio"); if (au) { audio.src = res(au.getAttribute("src")); S.fade = +(au.dataset.fadeOut || 0); }
    try { const bm = (au && au.getAttribute("src") || "").split("/").pop().replace(/\.\w+$/, ".json"); S.beats = (await (await fetch("beats/" + bm)).json()).beatTimes.filter((b) => b <= S.fmt.duration); } catch { S.beats = []; }
    $("scrubline-meta").textContent = `${S.fmt.width}×${S.fmt.height} · ${S.fmt.duration.toFixed(2)} s · ${S.fmt.scenes.length} scenes`;
    $("scrubline-dur").textContent = "/ " + fmtTC(S.fmt.duration);
    for (const m of S.fmt.scenes) {
      $("scrubline-loading").textContent = "Loading " + m.cid + "…";
      const tdoc = new DOMParser().parseFromString(await (await fetch(S.fmt.base + m.src)).text(), "text/html");
      const tpl = tdoc.querySelector("template");
      const el = document.createElement("div"); el.className = "scrubline-mount"; el.id = "m-" + m.cid; el.hidden = true; stage.appendChild(el);
      const scripts = [];
      for (const n of [...tpl.content.childNodes]) n.nodeName === "SCRIPT" ? scripts.push(n.textContent) : el.appendChild(document.importNode(n, true));
      for (const code of scripts) { const s = document.createElement("script"); s.textContent = code; el.appendChild(s); }
      el.querySelectorAll("video[data-start]").forEach((v) => { v.muted = true; v.preload = "auto"; S.videos.push({ v, m, at: +v.dataset.start, dur: +(v.dataset.duration || 1e9), from: +(v.dataset.mediaStart || 0) }); });
      m.el = el; S.mounts.push(m);
    }
    const t0 = performance.now();
    while (S.mounts.some((m) => !window.__timelines[m.cid]) && performance.now() - t0 < 45000) {
      $("scrubline-loading").textContent = "Loading 3D: " + S.mounts.filter((m) => !window.__timelines[m.cid]).map((m) => m.cid).join(", ");
      await new Promise((r) => setTimeout(r, 120));
    }
    $("scrubline-loading").hidden = true;
    applyOverrides();
    S.layers = S.mounts.map(buildLayers);
    applyTiming();
    const t = qs.has("t") ? +qs.get("t") : +(ss.get("scrubline.t") || 0);
    if (FRAME_MODE) { seek(t); requestAnimationFrame(() => requestAnimationFrame(() => { window.__scrublineReady = true; })); return; }
    loadAssets(); if (!STATIC) api("git").then(renderGit).catch(() => {});
    if (STATIC) { $("scrubline-live").lastElementChild.textContent = "Demo · edits stay in this browser"; $("scrubline-live").classList.add("off"); } else live(); seek(t); renderTimeline(); renderInspector(); renderComments();
  }

  function fit() {
    if (FRAME_MODE) { S.k = 1; frame.style.width = S.fmt.width + "px"; frame.style.height = S.fmt.height + "px"; stage.style.transform = "none"; return; }
    const r = view.getBoundingClientRect(); S.k = Math.min((r.width - 24) / S.fmt.width, (r.height - 24) / S.fmt.height);
    frame.style.width = S.fmt.width * S.k + "px"; frame.style.height = S.fmt.height * S.k + "px"; stage.style.transform = `scale(${S.k})`;
    renderPins();
  }

  // ------------------------------------------------------------ layers from each scene's GSAP timeline
  function kindOf(el) {
    if (!el) return "shape";
    if (el.tagName === "CANVAS" || el.querySelector?.("canvas")) return "3d";
    if (el.tagName === "VIDEO" || el.querySelector?.("video")) return "media";
    if (el.tagName === "IMG" || el.querySelector?.(":scope > img")) return "media";
    if (/glow|pulse|flash|pt-/.test(el.className + " " + el.id)) return "fx";
    return el.textContent.trim() ? "text" : "shape";
  }
  function buildLayers(m) {
    const tl = window.__timelines[m.cid]; const map = new Map();
    const add = (key, label, kind, a, d, el, tw) => {
      let L = map.get(key); if (!L) map.set(key, (L = { key, id: label, kind, segs: [], el, scene: m.cid, tws: [] }));
      if (tw && L.tws.includes(tw)) return;
      if (tw) { L.tws.push(tw); if (!S.orig.has(tw)) S.orig.set(tw, tw.startTime()); }
      L.segs.push([m.start + a, Math.max(d, 0.03)]);
    };
    if (!tl) return { m, layers: [] };
    for (const tw of tl.getChildren(true, true, false)) {
      const a = tw.startTime(), d = tw.duration(); let targets = [];
      try { targets = tw.targets(); } catch {}
      for (const t of targets) {
        if (t instanceof Element) {
          const host = t.id ? t : t.closest("[id]");
          const id = host && m.el.contains(host) ? host.id : "(unnamed)";
          if (/-pt-/.test(id)) add(m.cid + ":particles", "particles", "fx", a, d);
          else add(m.cid + ":" + id, id, kindOf(host), a, d, host, tw);
        } else if (t && typeof t === "object") {
          const keys = Object.keys(tw.vars || {}).filter((k) => !/^(duration|ease|immediateRender|onUpdate|yoyo|repeat|delay)$/.test(k));
          if (keys.length === 1 && keys[0] === "_clock") continue;
          add(m.cid + ":script", "scripted values (3D, counters)", "fx", a, d);
        }
      }
    }
    const layers = [...map.values()].sort((x, y) => (x.tws[0] ? S.orig.get(x.tws[0]) : x.segs[0][0] - m.start) - (y.tws[0] ? S.orig.get(y.tws[0]) : y.segs[0][0] - m.start));
    return { m, layers };
  }

  // ------------------------------------------------------------ overrides (text / per-element colour / brand tokens)
  function applyOverrides() {
    const o = S.overrides;
    for (const [id, txt] of Object.entries(o.text || {})) {
      const el = stage.querySelector("#" + CSS.escape(id)); if (!el) continue;
      if (el.dataset.scrublineOrig == null) el.dataset.scrublineOrig = firstText(el)?.data ?? "";
      const tn = firstText(el); if (tn) tn.data = txt; else el.prepend(document.createTextNode(txt));
    }
    stage.querySelectorAll("[data-scrubline-orig]").forEach((el) => { if (!(el.id in (o.text || {}))) { const tn = firstText(el); if (tn) tn.data = el.dataset.scrublineOrig; delete el.dataset.scrublineOrig; } });
    stage.querySelectorAll("[data-scrubline-styled]").forEach((el) => { el.style.removeProperty("color"); delete el.dataset.scrublineStyled; });
    for (const [id, st] of Object.entries(o.styles || {})) {
      const el = stage.querySelector("#" + CSS.escape(id)); if (!el || !st.color) continue;
      el.style.setProperty("color", st.color, "important"); el.dataset.scrublineStyled = "1";
    }
    for (const p of [...stage.style]) if (p.startsWith("--")) stage.style.removeProperty(p);
    for (const [k, v] of Object.entries(o.tokens || {})) stage.style.setProperty(k, v);
  }
  function textOf(el) { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), out = []; for (let n; (n = w.nextNode());) if (n.data.trim()) out.push(n.data.trim()); return out.join(" ").replace(/\s+/g, " "); }
  const beatLen = () => (S.beats.length > 1 ? (S.beats[S.beats.length - 1] - S.beats[0]) / (S.beats.length - 1) : 0.5);
  const isRetimable = (ly) => !!(ly && ly.el && ly.tws && ly.tws.length);
  function applyTiming() {
    if (!S.layers.length) return;
    const tm = S.overrides.timing || {};
    for (const g of S.layers) for (const ly of g.layers) for (const tw of ly.tws || [])
      tw.startTime(S.orig.get(tw) + (+tm[ly.key] || 0));
    S.layers = S.mounts.map(buildLayers);
  }
  function minDelta(ly) { return -Math.min(...ly.tws.map((tw) => S.orig.get(tw))); }   // never start before the scene does
  function firstText(el) { for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) return n; return null; }
  let saveT = null;
  function saveOverrides() { clearTimeout(saveT); saveT = setTimeout(() => { api("overrides", { method: "PUT", body: JSON.stringify(S.overrides) }); renderTimeline(); }, 250); applyOverrides(); }

  // ------------------------------------------------------------ playback
  function beatAt(t) { let lo = 0, hi = S.beats.length - 1, a = 0; while (lo <= hi) { const md = (lo + hi) >> 1; if (S.beats[md] <= t + 1e-4) { a = md; lo = md + 1; } else hi = md - 1; } return a; }
  function sceneAt(t) { return S.mounts.find((m, i) => t >= m.start && (t < m.start + m.dur || i === S.mounts.length - 1)); }
  function seek(t) {
    S.cur = clamp(t, 0, S.fmt.duration);
    const now = sceneAt(S.cur);
    for (const m of S.mounts) {
      const on = m === now; m.el.hidden = !on;
      if (on) { const tl = window.__timelines[m.cid]; if (tl) tl.seek(Math.min(S.cur - m.start, m.dur - 1e-3), false); }
    }
    for (const x of S.videos) {
      const local = S.cur - x.m.start - x.at;
      if (local < 0 || local > x.dur || x.m.el.hidden) { if (!x.v.paused) x.v.pause(); continue; }
      const want = x.from + local;
      if (S.playing) { if (x.v.paused) x.v.play().catch(() => {}); if (Math.abs(x.v.currentTime - want) > 0.25) x.v.currentTime = want; }
      else { if (!x.v.paused) x.v.pause(); if (Math.abs(x.v.currentTime - want) > 0.02) x.v.currentTime = want; }
    }
    if (S.fade) audio.volume = S.cur > S.fmt.duration - S.fade ? clamp((S.fmt.duration - S.cur) / S.fade, 0, 1) : 1;
    if (FRAME_MODE) return;
    ss.set("scrubline.t", S.cur.toFixed(3));
    $("scrubline-tc").textContent = fmtTC(S.cur);
    $("scrubline-beat").textContent = S.beats.length ? "beat " + beatAt(S.cur) + " · " + (now ? now.cid : "") : (now ? now.cid : "");
    $("scrubline-head").style.left = 200 * 0 + x(S.cur) + "px";
    if (!S.focus || S.focus !== (now && now.cid)) { if (!S.pinnedFocus) { S.focus = now && now.cid; renderTimeline(); loadAssets(true); } }
    document.querySelectorAll(".scrubline-sc").forEach((e) => e.classList.toggle("on", e.dataset.cid === (now && now.cid)));
    renderPins(); drawSel();
  }
  function loop() {
    if (!S.playing) return;
    let t = !audio.paused && audio.readyState >= 2 ? audio.currentTime : (performance.now() - S.clock0) / 1000;
    if (t >= S.fmt.duration) { seek(S.fmt.duration); pause(); return; }
    seek(t); requestAnimationFrame(loop);
  }
  function play() { if (S.cur >= S.fmt.duration - 0.02) seek(0); S.playing = true; playBtn(true); S.clock0 = performance.now() - S.cur * 1000; try { audio.currentTime = S.cur; } catch {} audio.play().catch(() => {}); requestAnimationFrame(loop); }
  function pause() { S.playing = false; audio.pause(); playBtn(false); seek(S.cur); }
  function stepBeat(dir) { if (!S.beats.length) return seek(S.cur + dir * 0.5); const i = beatAt(S.cur), on = Math.abs(S.beats[i] - S.cur) < 0.02; seek(S.beats[clamp(dir > 0 ? i + 1 : on ? i - 1 : i, 0, S.beats.length - 1)]); }

  // ------------------------------------------------------------ timeline
  const trackW = () => tracks.clientWidth;
  const x = (t) => ((t - S.v0) / (S.v1 - S.v0)) * trackW();
  const tAt = (px) => S.v0 + (px / trackW()) * (S.v1 - S.v0);
  function renderTimeline() {
    const labels = $("scrubline-tl-labels"), rows = $("scrubline-rows"), ruler = $("scrubline-ruler");
    // ruler: seconds + comment markers
    const span = S.v1 - S.v0, step = span > 20 ? 1 : span > 6 ? 0.5 : 0.25, maj = span > 20 ? 5 : span > 6 ? 1 : 0.5;
    let rh = "";
    for (let s = Math.ceil(S.v0 / step) * step; s <= S.v1 + 1e-6; s += step) {
      const isMaj = Math.abs(s / maj - Math.round(s / maj)) < 1e-6;
      rh += `<div class="scrubline-tick${isMaj ? " maj" : ""}" style="left:${x(s)}px">${isMaj ? `<span>${+s.toFixed(2)}s</span>` : ""}</div>`;
    }
    for (const c of S.comments.filter((c) => c.format === S.fmt.id && c.t >= S.v0 && c.t <= S.v1))
      rh += `<div class="scrubline-mark${c.status === "open" ? "" : " done"}" data-cid="${c.id}" style="left:${x(c.t)}px" title="${esc(c.text)}"></div>`;
    ruler.innerHTML = rh;
    // rows: scene track, then the focused scene's layers
    let lh = `<div class="hdr"></div><div class="scene-l">Scenes</div>`, th = `<div class="scrubline-row-t">`;
    for (const m of S.mounts) th += `<div class="scrubline-sc" data-cid="${m.cid}" style="left:${x(m.start)}px;width:${x(m.start + m.dur) - x(m.start) - 2}px">${esc(m.cid)}</div>`;
    th += "</div>";
    const L = S.layers.find((g) => g.m.cid === S.focus);
    if (L) {
      lh += `<div class="scene-l" style="color:var(--sl-text-tertiary)">${esc(L.m.cid)} · ${L.layers.length} layers${S.pinnedFocus ? " · pinned" : ""}</div>`; th += `<div class="scrubline-row-t"></div>`;
      for (const ly of L.layers) {
        const ov = ly.el && (ly.el.id in (S.overrides.text || {}) || ly.el.id in (S.overrides.styles || {})) ? " ✎" : "";
        const words = ly.kind === "text" && ly.el ? textOf(ly.el).slice(0, 28) : "";
        const dt = +(S.overrides.timing || {})[ly.key] || 0;
        const tmark = dt ? ` <span class="scrubline-ovr">${dt > 0 ? "+" : ""}${(dt / beatLen()).toFixed(2).replace(/\.?0+$/, "")}b</span>` : "";
        lh += `<div data-key="${esc(ly.key)}" class="${S.sel === ly.key ? "sel" : ""}" title="${esc(ly.id)}${words ? " · " + esc(words) : ""}"><i style="background:${KIND_COLOR[ly.kind]}"></i>${esc(ly.id)}${words ? ` <span>· ${esc(words)}</span>` : ""}${ov}${tmark}</div>`;
        const moved = +(S.overrides.timing || {})[ly.key] ? " moved" : "", grab = isRetimable(ly) ? " grab" : "";
        th += `<div class="scrubline-row-t${S.sel === ly.key ? " sel" : ""}${moved}" data-key="${esc(ly.key)}">` +
          ly.segs.map(([a, d]) => `<div class="scrubline-bar-seg${grab}" style="left:${x(a)}px;width:${Math.max(3, x(a + d) - x(a))}px;background:${KIND_COLOR[ly.kind]}"></div>`).join("") + `</div>`;
      }
    }
    labels.innerHTML = lh; rows.innerHTML = th;
    $("scrubline-head").style.left = x(S.cur) + "px";
    document.querySelectorAll(".scrubline-sc").forEach((e) => e.classList.toggle("on", e.dataset.cid === (sceneAt(S.cur) || {}).cid));
  }
  function setTiming(ly, delta) {
    delta = Math.max(minDelta(ly), +delta.toFixed(4));
    S.overrides.timing ||= {};
    if (Math.abs(delta) < 1e-4) delete S.overrides.timing[ly.key]; else S.overrides.timing[ly.key] = delta;
    applyTiming(); repaint(ly.scene); renderTimeline();
  }
  // tweens only render when the playhead crosses them; after retiming, rewind the scene and play forward to now
  function repaint(cid) { const tl = window.__timelines[cid]; if (tl) tl.seek(0, true); const t = S.cur; S.cur = -1; seek(t); }
  function selectLayer(key) {
    S.sel = key; const ly = allLayers().find((l) => l.key === key);
    if (ly) { const first = ly.segs[0][0]; if (S.cur < first || S.cur > ly.segs[ly.segs.length - 1][0] + ly.segs[ly.segs.length - 1][1]) seek(first + Math.min(0.4, ly.segs[0][1])); }
    renderTimeline(); renderInspector(); showTab("insp"); drawSel();
  }
  const allLayers = () => S.layers.flatMap((g) => g.layers);
  function drawSel() {
    frame.querySelectorAll(".scrubline-sel").forEach((e) => e.remove());
    const ly = allLayers().find((l) => l.key === S.sel); if (!ly || !ly.el || ly.el.closest(".scrubline-mount").hidden) return;
    const r = ly.el.getBoundingClientRect(), f = frame.getBoundingClientRect(); if (!r.width) return;
    const b = document.createElement("div"); b.className = "scrubline-sel";
    Object.assign(b.style, { left: r.left - f.left - 3 + "px", top: r.top - f.top - 3 + "px", width: r.width + 6 + "px", height: r.height + 6 + "px" }); frame.appendChild(b);
  }

  // ------------------------------------------------------------ inspector
  function rgbToHex(c) { const m = c.match(/\d+(\.\d+)?/g); if (!m) return "#ffffff"; return "#" + m.slice(0, 3).map((v) => (+v | 0).toString(16).padStart(2, "0")).join(""); }
  // brand colours = every custom property the project declares on :root whose value is a hex colour
  function brandTokens() {
    const out = new Set();
    for (const sh of document.styleSheets) { let rules; if (sh.ownerNode?.hasAttribute?.("data-scrubline-ui")) continue;   // skip the studio's own UI colours
      try { rules = sh.cssRules; } catch { continue; }
      for (const r of rules || []) if (r.selectorText && /(^|,)\s*:root\s*(,|$)/.test(r.selectorText))
        for (const p of r.style) if (p.startsWith("--") && /^#[0-9a-f]{3,8}$/i.test(r.style.getPropertyValue(p).trim())) out.add(p); }
    return [...out].slice(0, 12);
  }
  /** Edits whose element isn't in this format any more (Claude renamed or removed it): shown, so they can be removed. */
  function staleOverrides() {
    const o = S.overrides || {}, out = [];
    const has = (id, scene) => (scene ? S.mounts.filter((m) => m.cid === scene).map((m) => m.el) : [stage]).some((r) => r && r.querySelector("#" + CSS.escape(id)));
    for (const id of Object.keys(o.text || {})) if (!has(id)) out.push({ bucket: "text", key: id, label: "text · " + id });
    for (const id of Object.keys(o.styles || {})) if (!has(id)) out.push({ bucket: "styles", key: id, label: "colour · " + id });
    for (const k of Object.keys(o.timing || {})) { const i = k.indexOf(":"), sc = k.slice(0, i), id = k.slice(i + 1); if (i < 1 || !id || !has(id, sc)) out.push({ bucket: "timing", key: k, label: "timing · " + k }); }
    return out;
  }
  function renderInspector() {
    const box = $("scrubline-insp"); const ly = allLayers().find((l) => l.key === S.sel);
    let h = "";
    const stale = staleOverrides();
    if (stale.length) h += `<div class="scrubline-field scrubline-stale"><label>No longer applies · ${stale.length}</label>
      <p class="scrubline-sub">These edits point at elements that aren't in this cut any more (renamed or removed). They do nothing; remove them to tidy up.</p>
      <ul class="scrubline-files">${stale.map((x) => `<li><span>${esc(x.label)}</span> <button class="scrubline-link" type="button" data-drop-ovr="${esc(x.bucket)}" data-drop-key="${esc(x.key)}">remove</button></li>`).join("")}</ul></div>`;
    if (ly) {
      const segs = ly.segs.map(([a, d]) => `${a.toFixed(2)}–${(a + d).toFixed(2)}s`);
      h += `<div><div class="scrubline-h">${esc(ly.id)}</div><div class="scrubline-sub"><span class="scrubline-tag">${ly.kind}</span> in <b>${esc(ly.scene)}</b></div></div>
        <div class="scrubline-kv"><span>animated</span><b>${segs.length} tween${segs.length > 1 ? "s" : ""}: ${segs.slice(0, 4).join(", ")}${segs.length > 4 ? "…" : ""}</b></div>`;
      const el = ly.el, id = el && el.id;
      const tn = el && firstText(el);
      if (el && tn && el.children.length <= 1) {
        const orig = el.dataset.scrublineOrig ?? tn.data;
        h += `<div class="scrubline-field"><label for="scrubline-f-text">Text</label><input type="text" id="scrubline-f-text" value="${esc(S.overrides.text?.[id] ?? orig)}">
          ${id in (S.overrides.text || {}) ? `<span class="scrubline-ovr">edited · was “${esc(orig)}” <button class="scrubline-link" data-reset-text="${esc(id)}">reset</button></span>` : ""}</div>`;
      }
      if (el && (ly.kind === "text" || ly.kind === "shape")) {
        const col = S.overrides.styles?.[id]?.color || rgbToHex(getComputedStyle(el).color);
        h += `<div class="scrubline-field"><label>Text colour</label><div class="scrubline-color"><input type="color" id="scrubline-f-color" value="${col}"><span class="scrubline-small">${col}</span>
          ${S.overrides.styles?.[id] ? `<button class="scrubline-link" data-reset-color="${esc(id)}">reset</button>` : ""}</div></div>`;
      }
      if (isRetimable(ly)) {
        const dt = +(S.overrides.timing || {})[ly.key] || 0, b = beatLen();
        h += `<div class="scrubline-field"><label for="scrubline-f-time">Timing offset (beats)</label><div class="scrubline-color"><input type="text" inputmode="decimal" id="scrubline-f-time" value="${+(dt / b).toFixed(2)}" style="width:90px">
          <span class="scrubline-small">${dt >= 0 ? "+" : ""}${dt.toFixed(3)} s · drag its bars to retime</span>${dt ? `<button class="scrubline-link" data-reset-time="${esc(ly.key)}">reset</button>` : ""}</div></div>`;
      }
      if (!el) h += `<p class="scrubline-sub">This layer is driven by script (3D camera, counters). Ask Claude to change it, or leave a comment on the frame.</p>`;
      h += `<button class="scrubline-btn" id="scrubline-ask" type="button">Comment on this layer</button>`;
    } else h += `<div class="scrubline-sub">Select a layer in the timeline to edit its text or colour. Everything you change is saved to <code>overrides.json</code>, shown live here, and applied by the generators on the next build.</div>`;
    const cs = getComputedStyle(stage);
    const TOKENS = brandTokens();
    if (TOKENS.length) h += `<div class="scrubline-field"><label>Brand colours (whole film)</label>` + TOKENS.map((t) => {
      const v = (S.overrides.tokens?.[t] || cs.getPropertyValue(t) || "#000000").trim();
      return `<div class="scrubline-color"><input type="color" data-token="${t}" value="${v.startsWith("#") && v.length === 7 ? v : "#000000"}"><span class="scrubline-small">${t.replace(/^--/, "")} ${S.overrides.tokens?.[t] ? `· edited <button class="scrubline-link" data-reset-token="${t}">reset</button>` : ""}</span></div>`;
    }).join("") + `</div>`;
    box.innerHTML = h;
    const ft = $("scrubline-f-text"); if (ft) ft.addEventListener("input", () => { (S.overrides.text ||= {})[ly.el.id] = ft.value; saveOverrides(); });
    const fc = $("scrubline-f-color"); if (fc) fc.addEventListener("input", () => { ((S.overrides.styles ||= {})[ly.el.id] ||= {}).color = fc.value; saveOverrides(); });
    const fT = $("scrubline-f-time"); if (fT) fT.addEventListener("change", () => { const v = parseFloat(fT.value); if (isNaN(v)) return;
      setTiming(ly, v * beatLen()); saveOverrides(); renderInspector(); });
    box.querySelectorAll("[data-reset-time]").forEach((b) => b.addEventListener("click", () => { delete S.overrides.timing[b.dataset.resetTime]; applyTiming(); saveOverrides(); repaint(b.dataset.resetTime.split(":")[0]); renderInspector(); }));
    box.querySelectorAll("[data-token]").forEach((inp) => inp.addEventListener("input", () => { (S.overrides.tokens ||= {})[inp.dataset.token] = inp.value; saveOverrides(); }));
    box.querySelectorAll("[data-reset-text]").forEach((b) => b.addEventListener("click", () => { delete S.overrides.text[b.dataset.resetText]; saveOverrides(); renderInspector(); renderTimeline(); }));
    box.querySelectorAll("[data-reset-color]").forEach((b) => b.addEventListener("click", () => { delete S.overrides.styles[b.dataset.resetColor]; saveOverrides(); renderInspector(); renderTimeline(); }));
    box.querySelectorAll("[data-drop-ovr]").forEach((b) => b.addEventListener("click", () => { delete (S.overrides[b.dataset.dropOvr] || {})[b.dataset.dropKey]; applyOverrides(); applyTiming(); saveOverrides(); renderInspector(); renderTimeline(); }));
    box.querySelectorAll("[data-reset-token]").forEach((b) => b.addEventListener("click", () => { delete S.overrides.tokens[b.dataset.resetToken]; saveOverrides(); renderInspector(); }));
    const ask = $("scrubline-ask"); if (ask) ask.addEventListener("click", () => { const r = ly.el?.getBoundingClientRect(), f = frame.getBoundingClientRect();
      openCompose(r && r.width ? (r.left + r.width / 2 - f.left) / S.k : S.fmt.width / 2, r && r.width ? (r.top + r.height / 2 - f.top) / S.k : S.fmt.height / 2, ly.id); });
  }

  // ------------------------------------------------------------ comments (pinned to a time and a point in the frame)
  function openCompose(px, py, target) {
    if (S.playing) pause();
    S.draft = { t: +S.cur.toFixed(3), format: S.fmt.id, scene: (sceneAt(S.cur) || {}).cid, x: Math.round(px), y: Math.round(py), target };
    $("scrubline-compose-where").textContent = `${fmtTC(S.draft.t)} · ${S.draft.scene}${target ? " · " + target : ""}`;
    $("scrubline-compose").hidden = false; $("scrubline-compose-text").value = ""; $("scrubline-compose-text").focus();
  }
  async function sendComment() {
    const text = $("scrubline-compose-text").value.trim(); if (!text || !S.draft) return;
    try { await api("comments", { method: "POST", body: JSON.stringify({ ...S.draft, text }) }); }
    catch (e) { $("scrubline-compose-where").textContent = "Not saved: " + e.message; return; }
    $("scrubline-compose").hidden = true; S.draft = null; setCommenting(false);
    S.comments = await api("comments"); renderComments(); renderTimeline(); renderPins(); showTab("com");
  }
  function setCommenting(on) { S.commenting = on; frame.classList.toggle("commenting", on); $("scrubline-comment-mode").setAttribute("aria-pressed", on); }
  function renderPins() {
    const box = $("scrubline-pins"); if (!box) return;
    const mine = S.comments.filter((c) => c.format === S.fmt.id);
    box.innerHTML = mine.map((c, i) => Math.abs(c.t - S.cur) < 0.35 ? `<div class="scrubline-pin${c.status === "open" ? "" : " done"}" data-cid="${c.id}" style="left:${c.x * S.k}px;top:${c.y * S.k}px" title="${esc(c.text)}">${i + 1}</div>` : "").join("");
  }
  function renderComments() {
    const mine = S.comments.filter((c) => c.format === S.fmt.id).sort((a, b) => a.t - b.t);
    $("scrubline-open-n").textContent = mine.filter((c) => c.status === "open").length;
    const others = S.comments.length - mine.length;
    const pinN = new Map(S.comments.filter((c) => c.format === S.fmt.id).map((c, i) => [c.id, i + 1]));   // the same numbers as the pins on the frame
    $("scrubline-com").innerHTML = (mine.length ? mine.map((c) => `<div class="scrubline-comment${c.status === "open" ? "" : " done"}">
        <div class="scrubline-row"><button class="scrubline-link" data-goto="${c.id}"><span class="scrubline-pinbadge">${pinN.get(c.id)}</span>${fmtTC(c.t)} · ${esc(c.scene || "")}${c.target ? " · " + esc(c.target) : ""}</button><span class="scrubline-small">${esc(c.author)}</span></div>
        <p>${esc(c.text)}</p>
        ${c.replies.map((r) => `<div class="scrubline-reply${/claude/i.test(r.author) ? " claude" : ""}"><b>${esc(r.author)}</b>${esc(r.text)}</div>`).join("")}
        <div class="scrubline-row">${c.status === "fixed" ? `<span class="scrubline-status fixed"><i class="sl-i i-claude" aria-hidden="true"></i>Fixed · check it</span><button class="scrubline-btn scrubline-sm scrubline-primary" type="button" data-resolve="${c.id}"><i class="sl-i sm i-check" aria-hidden="true"></i>Resolve</button>` : c.status === "open" ? `<span class="scrubline-status open"><i class="sl-i i-pin" aria-hidden="true"></i>Open</span><button class="scrubline-btn scrubline-sm" type="button" data-resolve="${c.id}"><i class="sl-i sm i-check" aria-hidden="true"></i>Mark resolved</button>`
          : `<span class="scrubline-status resolved"><i class="sl-i i-check" aria-hidden="true"></i>Resolved</span><button class="scrubline-btn scrubline-sm scrubline-quiet" type="button" data-reopen="${c.id}">Reopen</button>`}</div>
      </div>`).join("") : `<p class="scrubline-sub">No comments yet. Press <b>Comment</b> (or C), click the frame where something should change, and describe it. Claude reads these through the Scrubline MCP server and replies here.</p>`)
      + (others ? `<p class="scrubline-small">${others} more on other formats.</p>` : "");
    $("scrubline-com").querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => { const c = S.comments.find((x) => x.id === b.dataset.goto); seek(c.t); }));
    $("scrubline-com").querySelectorAll("[data-resolve],[data-reopen]").forEach((b) => b.addEventListener("click", async () => {
      await api("comments/" + (b.dataset.resolve || b.dataset.reopen), { method: "PATCH", body: JSON.stringify({ status: b.dataset.resolve ? "resolved" : "open" }) });
      S.comments = await api("comments"); renderComments(); renderTimeline(); renderPins(); }));
  }
  function showTab(which) {
    for (const [k, pane] of [["insp", "scrubline-insp"], ["com", "scrubline-com"], ["git", "scrubline-gitp"]]) {
      $(pane).hidden = which !== k; $("scrubline-tab-" + k).setAttribute("aria-selected", which === k);
    }
  }

  // ------------------------------------------------------------ branch: the session's git branch, live (commits, uncommitted files, push state)
  const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
  const link = (href, label) => href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${label}</a>` : label;
  function renderGit(g) {
    if (!g) return;
    S.git = g;
    const badge = $("scrubline-git"); badge.hidden = false; $("scrubline-tab-git").hidden = false;
    const dirty = g.changes.length;
    badge.innerHTML = `<span class="br">⎇ ${esc(g.branch || "detached")}</span>${dirty ? `<span class="dirty">${dirty} uncommitted</span>` : ""}`;
    badge.title = `${g.name} · ${g.branch || "detached HEAD"}${g.base ? " (from " + g.base + ")" : ""}`;
    $("scrubline-git-n").hidden = !g.commits.length; $("scrubline-git-n").textContent = g.commits.length;
    const sync = !g.github ? "local repo (no GitHub remote)" : !g.upstream ? "not pushed yet" : g.ahead || g.behind ? `${g.ahead ? g.ahead + " to push" : ""}${g.ahead && g.behind ? " · " : ""}${g.behind ? g.behind + " behind" : ""}` : "up to date with GitHub";
    let h = `<div class="scrubline-field"><label>Repository</label><div class="scrubline-gitv">${link(g.github?.url, esc(g.name))}${g.project && g.project !== "." ? ` <span class="scrubline-small">· ${esc(g.project)}/</span>` : ""}</div></div>
      <div class="scrubline-field"><label>Branch</label><div class="scrubline-gitv">${link(g.links?.branch, "⎇ " + esc(g.branch || "detached HEAD"))}${g.base ? ` <span class="scrubline-small">from ${esc(g.base)}</span>` : ""}</div>
      <div class="scrubline-small">${esc(sync)}${g.links?.compare && g.upstream ? ` · ${link(g.links.compare, "compare on GitHub")}` : ""}</div></div>`;
    if (g.hosted) h += `<div class="scrubline-field"><label>Uncommitted</label><p class="scrubline-sub">Not visible from GitHub. Claude's edits show here once they're committed and pushed (a checkpoint).</p></div>`;
    else h += `<div class="scrubline-field"><label>Uncommitted · ${dirty}</label>` + (dirty ? `<ul class="scrubline-files">${g.changes.slice(0, 60).map((c) => `<li><b class="st st-${esc(c.status[0])}">${esc(c.status)}</b>${esc(c.path)}</li>`).join("")}${dirty > 60 ? `<li class="scrubline-small">…and ${dirty - 60} more</li>` : ""}</ul>`
      : `<p class="scrubline-sub">Nothing. Everything on screen is committed.</p>`) + `</div>`;
    h += `<div class="scrubline-field"><label>Commits on this branch · ${g.commits.length}</label>` + (g.commits.length ? `<ul class="scrubline-commits">${g.commits.map((c) => `<li>${link(c.url, `<code>${c.short}</code>`)} ${esc(c.subject)}<span class="scrubline-small">${esc(c.author)} · ${ago(c.date)}</span></li>`).join("")}</ul>`
      : `<p class="scrubline-sub">No commits yet. Claude commits each round of changes (a checkpoint), and they appear here.</p>`) + `</div>`;
    $("scrubline-gitp").innerHTML = h;
  }

  // ------------------------------------------------------------ assets
  async function loadAssets(onlyRender) {
    if (!onlyRender) S.assets = await api("assets");
    const only = $("scrubline-asset-scene").checked, cid = (sceneAt(S.cur) || {}).cid;
    const list = S.assets.filter((a) => !only || a.scenes.includes(cid));
    $("scrubline-assets").innerHTML = list.map((a) => {
      const ext = a.path.split(".").pop().toLowerCase(), name = a.path.split("/").pop();
      const media = /^(jpg|jpeg|png|webp|gif|svg)$/.test(ext) ? `<img src="${esc(a.path)}" loading="lazy" alt="">` : /^(mp4|webm|mov)$/.test(ext) ? `<video src="${esc(a.path)}" muted preload="metadata"></video>` : `<div class="ph">${ext}</div>`;
      const label = a.sequence ? `${a.path.split("/").slice(-2, -1)[0]}/ · ${a.sequence} frames` : name;
      return `<div class="scrubline-asset" title="${esc(a.path)} · ${(a.size / 1024).toFixed(0)} KB · ${a.scenes.join(", ")}">${media}<span>${esc(label)}</span></div>`;
    }).join("") || `<p class="scrubline-small">No files referenced in this scene.</p>`;
  }

  // ------------------------------------------------------------ live reload: Claude edits files, the studio follows
  function live() {
    const status = (on) => $("scrubline-live").classList.toggle("off", !on);
    // window.SCRUBLINE_LIVE: the hosted studio polls GitHub instead of the server's event stream
    if (window.SCRUBLINE_LIVE) return window.SCRUBLINE_LIVE(onEvent, status);
    const es = new EventSource("/api/events");
    es.onopen = () => status(true);
    es.onerror = () => status(false);
    es.onmessage = (e) => onEvent(JSON.parse(e.data));
  }
  async function onEvent(ev) {
    if (ev.type === "reload") { ss.set("scrubline.t", S.cur.toFixed(3)); location.reload(); return; }
    if (ev.type === "git") return renderGit(ev.git);
    if (ev.type !== "change") return;
    const f = ev.files;
    if (f.some((p) => p === S.fmt.base + "index.html" || p.startsWith(S.fmt.base + "compositions/") || /^assets\/vendor\//.test(p))) {
      ss.set("scrubline.t", S.cur.toFixed(3)); location.reload(); return;
    }
    if (f.includes("overrides.json")) { S.overrides = await api("overrides"); applyOverrides(); applyTiming(); renderInspector(); renderTimeline(); const sc = sceneAt(S.cur); repaint(sc ? sc.cid : ""); }
    if (f.some((p) => p.endsWith(".scrubline/comments.json"))) { S.comments = await api("comments"); renderComments(); renderTimeline(); renderPins(); }
    if (f.some((p) => p.startsWith("assets/"))) loadAssets();
  }

  // ------------------------------------------------------------ input
  if (!FRAME_MODE) {
    $("scrubline-play").addEventListener("click", () => (S.playing ? pause() : play()));
    $("scrubline-prev").addEventListener("click", () => { if (S.playing) pause(); stepBeat(-1); });
    $("scrubline-next").addEventListener("click", () => { if (S.playing) pause(); stepBeat(1); });
    $("scrubline-fit").addEventListener("click", () => { S.v0 = 0; S.v1 = S.fmt.duration; S.pinnedFocus = false; renderTimeline(); });
    $("scrubline-comment-mode").addEventListener("click", () => setCommenting(!S.commenting));
    $("scrubline-theme").addEventListener("click", theme.toggle);
    $("scrubline-compose-cancel").addEventListener("click", () => { $("scrubline-compose").hidden = true; S.draft = null; });
    $("scrubline-compose-send").addEventListener("click", sendComment);
    $("scrubline-compose-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendComment(); e.stopPropagation(); });
    $("scrubline-tab-insp").addEventListener("click", () => showTab("insp"));
    $("scrubline-tab-com").addEventListener("click", () => showTab("com"));
    $("scrubline-tab-git").addEventListener("click", () => showTab("git"));
    $("scrubline-git").addEventListener("click", () => showTab("git"));
    $("scrubline-asset-scene").addEventListener("change", () => loadAssets(true));
    frame.addEventListener("click", (e) => {
      const f = frame.getBoundingClientRect(), px = (e.clientX - f.left) / S.k, py = (e.clientY - f.top) / S.k;
      const pin = e.target.closest(".scrubline-pin"); if (pin) { showTab("com"); return; }
      // the first VISIBLE element under the cursor (copy for other beats sits in the DOM at opacity 0)
      const seen = (el) => { for (let n = el; n && n !== stage; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity < 0.05) return false; } return true; };
      const hit = document.elementsFromPoint(e.clientX, e.clientY).find((el) => stage.contains(el) && el !== stage && !el.classList.contains("scrubline-mount") && seen(el));
      const host = hit && hit.closest("#stage [id]");
      const target = host ? (host.tagName === "CANVAS" ? "3D device" : host.id) : null;
      if (S.commenting) return openCompose(px, py, target);
      const ly = host && allLayers().find((l) => l.el === host && l.scene === (sceneAt(S.cur) || {}).cid);
      if (ly) selectLayer(ly.key);
    });
    let drag = false, resume = false;
    tracks.addEventListener("pointerdown", (e) => {
      const mk = e.target.closest(".scrubline-mark"); if (mk) { const c = S.comments.find((x) => x.id === mk.dataset.cid); seek(c.t); showTab("com"); return; }
      const row = e.target.closest(".scrubline-row-t[data-key]"), bar = e.target.closest(".scrubline-bar-seg");
      if (row && bar) {
        const ly = allLayers().find((l) => l.key === row.dataset.key);
        if (isRetimable(ly)) {
          if (S.playing) pause();
          S.rt = { ly, x0: e.clientX, d0: +(S.overrides.timing || {})[ly.key] || 0, moved: false };
          S.sel = ly.key; renderInspector(); showTab("insp"); tracks.setPointerCapture(e.pointerId); return;
        }
        selectLayer(row.dataset.key);
      }
      drag = true; resume = S.playing; if (S.playing) pause(); tracks.setPointerCapture(e.pointerId);
      seek(tAt(e.clientX - tracks.getBoundingClientRect().left));
    });
    const tip = document.createElement("div"); tip.className = "scrubline-rt-tip"; tip.hidden = true; tracks.appendChild(tip);
    tracks.addEventListener("pointermove", (e) => {
      if (S.rt) {
        const dx = e.clientX - S.rt.x0; if (Math.abs(dx) > 3) S.rt.moved = true; if (!S.rt.moved) return;
        const q = beatLen() / 4, raw = S.rt.d0 + (dx / trackW()) * (S.v1 - S.v0);
        const delta = e.altKey ? raw : Math.round(raw / q) * q;                  // snap to quarter-beats; Alt = free
        setTiming(S.rt.ly, delta);
        const d = +(S.overrides.timing || {})[S.rt.ly.key] || 0;
        tip.hidden = false; tip.textContent = `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(2)} s · ${d >= 0 ? "+" : "−"}${+(Math.abs(d) / beatLen()).toFixed(2)} beats${e.altKey ? "" : " (snapped)"}`;
        const r = tracks.getBoundingClientRect(); tip.style.left = e.clientX - r.left + 12 + "px"; tip.style.top = e.clientY - r.top - 30 + tracks.scrollTop + "px";
        return;
      }
      if (drag) seek(tAt(e.clientX - tracks.getBoundingClientRect().left));
    });
    const end = () => {
      if (S.rt) { const ly = S.rt.ly, moved = S.rt.moved; S.rt = null; tip.hidden = true;
        if (moved) { saveOverrides(); renderInspector(); } else selectLayer(ly.key); return; }
      if (drag) { drag = false; if (resume) play(); }
    };
    tracks.addEventListener("pointerup", end); tracks.addEventListener("pointercancel", end);
    tracks.addEventListener("dblclick", (e) => {
      const sc = e.target.closest(".scrubline-sc"); if (!sc) return; const m = S.mounts.find((x) => x.cid === sc.dataset.cid);
      S.v0 = m.start; S.v1 = m.start + m.dur; S.focus = m.cid; S.pinnedFocus = true; renderTimeline();
    });
    $("scrubline-tl-labels").addEventListener("click", (e) => { const d = e.target.closest("[data-key]"); if (d) selectLayer(d.dataset.key); });
    new ResizeObserver(() => renderTimeline()).observe(tracks);
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea")) return;
      if (e.key === " ") { e.preventDefault(); S.playing ? pause() : play(); }
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); if (S.playing) pause(); const d = e.key === "ArrowRight" ? 1 : -1; e.shiftKey ? stepBeat(d) : seek(S.cur + d / FPS); }
      else if (e.key === "c" || e.key === "C") setCommenting(!S.commenting);
      else if (e.key === "Escape") { setCommenting(false); $("scrubline-compose").hidden = true; }
    });
  }
  window.scrubline = { seek, state: S };   // used by the MCP frame grabber
  boot().catch((err) => { $("scrubline-loading").hidden = false; $("scrubline-loading").textContent = "Could not load the project: " + err.message; console.error(err); });
})();
