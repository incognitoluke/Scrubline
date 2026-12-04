// Scrubline hosted studio: the broker (docs/github-mode.md, "Two origins").
//
// This page is the link people open: https://scrubline.video/?repo=<owner>/<name>&branch=<branch>&project=<folder>
// It is the only code that ever sees the GitHub token, and it runs no project code. The studio and the project's
// scenes run in a sandboxed iframe on a second origin (the scenes origin), which asks for what it needs through a
// narrow postMessage API:
//
//   hello · tree(commit) · blob(sha) · compare(base, head) · commits · read(comments|overrides)
//   comment.add · comment.update · overrides.put · share · version.restore (opens this page's own "Restore this version" dialog)
//
// The repo, branch and project are pinned from this page's own link; a message can't change them. Every message is
// checked for origin and source. Writes go only to <project>/overrides.json and <project>/.scrubline/comments.json on
// the pinned branch, are validated, author-stamped here, and rate limited. Studio edits (overrides.put) aren't committed
// one by one: the broker holds them as a draft (in this origin's localStorage) and commits them together after 3 idle
// minutes, at most 10 minutes after the first, on "Save now", and before a comment or sign-out ("Studio edits" below).
//
// Opened with no ?repo (https://scrubline.video/), it hands over to the dashboard (hosted/dashboard.js): sign in, pick
// a repository, a project and a branch, then come back here with a session link. The dashboard is broker-only too.
(() => {
  "use strict";
  const C = window.SCRUBLINE_HOSTED || {};
  const qs = new URLSearchParams(location.search);
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // Test-only overrides (localhost only, so a crafted link can never point the token at another host).
  const T = LOCAL ? { scenes: qs.get("scenes"), api: qs.get("api"), raw: qs.get("raw"), oauth: qs.get("oauth") } : {};
  const pair = (C.pairs || []).find((p) => p.broker === location.origin);
  const SCENES = pair ? pair.scenes : T.scenes ? new URL(T.scenes).origin : null;
  const API = (T.api || "https://api.github.com").replace(/\/$/, "");
  const RAW = (T.raw || "https://raw.githubusercontent.com").replace(/\/$/, "");
  const OAUTH = (T.oauth || "https://github.com").replace(/\/$/, "");
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
  const HEX40 = /^[0-9a-f]{40}$/;

  // ---------------------------------------------------------------- the link (pinned for the whole session)
  const [OWNER = "", NAME = ""] = (qs.get("repo") || "").split("/");
  let BRANCH = qs.get("branch") || "";
  let PROJECT = (qs.get("project") || "").replace(/^\/+|\/+$/g, "").replace(/^\.$/, "");
  const linkOk = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(OWNER) && /^[A-Za-z0-9._-]{1,100}$/.test(NAME) && !/^\.+$/.test(NAME)
    && (!BRANCH || (BRANCH.length <= 255 && !/\.\.|[\x00-\x20~^:?*[\\]|^\/|\/$|@\{/.test(BRANCH)))
    && (PROJECT === "" || !PROJECT.split("/").some((s) => s === ".." || s === "." || s === ""));
  const R = () => `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(NAME)}`;
  const inProject = (f) => (PROJECT ? PROJECT + "/" + f : f);
  const DATA = { comments: () => inProject(".scrubline/comments.json"), overrides: () => inProject("overrides.json") };
  const G = { head: null, defaultBranch: null, private: true, login: null, avatar: null, trees: new Map(), frame: null, calls: 0, mode: "studio" };
  /** On localhost, the test overrides travel with every link the broker makes (they're ignored everywhere else). */
  const testQuery = () => { if (!LOCAL) return ""; const q = new URLSearchParams(); for (const k of ["scenes", "api", "raw", "oauth", "poll", "anon"]) if (qs.get(k)) q.set(k, qs.get(k)); const t = q.toString(); return t ? "&" + t : ""; };
  const studioLink = (repo, branch, project) => `/?repo=${encodeURIComponent(repo)}&branch=${encodeURIComponent(branch)}${project ? "&project=" + encodeURIComponent(project) : ""}${testQuery()}`;
  const dashboardLink = () => "/" + (testQuery() ? "?" + testQuery().slice(1) : "");

  /** The dashboard's Permissions panel (hosted/dashboard.js), filtered to one account when `owner` is given. */
  const permsLink = (owner) => dashboardLink() + "#permissions" + (owner ? "&account=" + encodeURIComponent(owner) : "");

  // ---------------------------------------------------------------- recent sessions (this browser, this origin)
  const RK = "scrubline.recent";
  const recent = {
    get() { try { const v = JSON.parse(localStorage.getItem(RK) || "[]"); return Array.isArray(v) ? v.filter((x) => x && typeof x.repo === "string" && typeof x.branch === "string").slice(0, 5) : []; } catch { return []; } },
    add(repo, branch, project) {
      try {
        const list = recent.get().filter((x) => !(x.repo === repo && x.branch === branch && (x.project || "") === (project || "")));
        list.unshift({ repo, branch, project: project || "", at: new Date().toISOString() });
        localStorage.setItem(RK, JSON.stringify(list.slice(0, 5)));
      } catch {}
    },
    drop(repo, branch) { try { localStorage.setItem(RK, JSON.stringify(recent.get().filter((x) => !(x.repo === repo && x.branch === branch)))); } catch {} },
  };

  // ---------------------------------------------------------------- the token (this origin's storage only)
  const AK = "scrubline.auth";
  const auth = {
    get() { try { return JSON.parse(localStorage.getItem(AK) || "null"); } catch { return null; } },
    set(v) { try { localStorage.setItem(AK, JSON.stringify(v)); } catch {} },
    clear() { try { localStorage.removeItem(AK); } catch {} },
  };
  let refreshing = null;
  async function token() {
    const a = auth.get();
    if (!a || !a.access) return "";
    if (a.kind === "app" && a.expiresAt && Date.now() > a.expiresAt - 60000) {
      if (!a.refresh || (a.refreshExpiresAt && Date.now() > a.refreshExpiresAt)) { auth.clear(); return ""; }
      refreshing ||= (async () => {
        const r = await fetch("/api/github/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", refresh_token: a.refresh }) }).catch(() => null);
        const j = r && (await r.json().catch(() => ({})));
        if (!r || !r.ok || !j.access_token) { auth.clear(); return ""; }
        auth.set(grant(j)); return j.access_token;
      })().finally(() => { refreshing = null; });
      return refreshing;
    }
    return a.access;
  }
  const grant = (j) => ({ kind: "app", access: j.access_token, refresh: j.refresh_token || null,
    expiresAt: j.expires_in ? Date.now() + j.expires_in * 1000 : null, refreshExpiresAt: j.refresh_token_expires_in ? Date.now() + j.refresh_token_expires_in * 1000 : null });

  // ---------------------------------------------------------------- GitHub, with rate-limit bookkeeping
  const rate = { remaining: null, limit: null, reset: 0 };
  const err = (msg, status) => Object.assign(new Error(msg), { status });
  async function gh(p, { method = "GET", body, accept = "application/vnd.github+json", etag } = {}) {
    if (rate.remaining !== null && rate.remaining <= 1 && Date.now() < rate.reset) throw err(`GitHub's rate limit is used up until ${clock(rate.reset)}.${G.login ? "" : " Sign in for a much higher limit."}`, 429);
    const t = await token();
    const h = { Accept: accept, "X-GitHub-Api-Version": "2022-11-28" };
    if (t) h.Authorization = "Bearer " + t;
    if (body) h["Content-Type"] = "application/json";
    if (etag) h["If-None-Match"] = etag;
    const r = await fetch(API + p, { method, headers: h, body: body && JSON.stringify(body), cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    G.calls++;
    const rem = r.headers.get("X-RateLimit-Remaining");
    if (rem !== null && rem !== "") { rate.remaining = +rem; rate.limit = +r.headers.get("X-RateLimit-Limit") || rate.limit; rate.reset = (+r.headers.get("X-RateLimit-Reset") || 0) * 1000; }
    if (r.status === 401 && t) { auth.clear(); renderBar(); }
    renderLive();
    return r;
  }
  async function ghJSON(p, o) {
    const r = await gh(p, o);
    if (!r.ok) throw err(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`, r.status);
    return r.json();
  }
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  // What the GitHub App may do on each account (hosted/permissions.js): read with the App's user token only (a pasted
  // token's permissions aren't visible to Scrubline), cached for the tab's session.
  const PM = window.ScrublinePermissions;
  const perms = PM && C.appSlug ? PM.create({ gh, slug: C.appSlug, login: () => G.login }) : null;
  const b64 = (s) => { const u = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(out); };
  const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

  async function headSha(etag) {
    const r = await gh(`${R()}/commits/${enc(BRANCH)}`, { accept: "application/vnd.github.sha", etag });
    if (r.status === 304) return { same: true, etag };
    if (r.status === 404 || r.status === 422) throw err(`There's no branch ${BRANCH} in ${OWNER}/${NAME} (yet). If Claude just started the session, ask it to run scrubline_checkpoint.`, 404);
    if (!r.ok) throw err(`GitHub ${r.status}`, r.status);
    const sha = (await r.text()).trim();
    if (!HEX40.test(sha)) throw err("GitHub returned an unexpected commit id.", 502);
    return { sha, etag: r.headers.get("ETag") };
  }
  async function tree(commit) {
    if (G.trees.has(commit)) return G.trees.get(commit);
    const t = await ghJSON(`${R()}/git/trees/${commit}?recursive=1`);
    const entries = t.tree.filter((e) => e.type === "blob").map((e) => ({ p: e.path, s: e.sha, n: e.size || 0 }));
    if (G.trees.size > 4) G.trees.delete(G.trees.keys().next().value);
    G.trees.set(commit, entries);
    return entries;
  }

  // ---------------------------------------------------------------- the data files: read at the branch tip, write with retries
  async function readData(kind) {
    const dflt = kind === "comments" ? [] : { text: {}, styles: {}, tokens: {}, timing: {} };
    const p = DATA[kind]();
    if (await token()) {
      const r = await gh(`${R()}/contents/${enc(p)}?ref=${encodeURIComponent(BRANCH)}`);
      if (r.status === 404) return { sha: null, value: dflt };
      if (!r.ok) throw err(`GitHub ${r.status} reading ${p}`, r.status);
      const j = await r.json();
      return { sha: j.sha, value: shape(kind, safeJSON(unb64(j.content)), dflt) };
    }
    // Not signed in: the file at the newest commit we know, from raw (doesn't use the 60-an-hour API budget)
    const r = await fetch(`${RAW}/${enc(OWNER)}/${enc(NAME)}/${G.head}/${enc(p)}`, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);
    if (!r || !r.ok) return { sha: null, value: dflt };
    return { sha: null, value: shape(kind, safeJSON(await r.text()), dflt) };
  }
  const safeJSON = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const shape = (kind, v, dflt) => kind === "comments" ? (Array.isArray(v) ? v : dflt) : (v && typeof v === "object" && !Array.isArray(v) ? v : dflt);
  const writes = [];
  async function writeData(kind, change, message) {
    if (!(await token())) { openMenu(); throw err("Sign in (top right) to save comments and edits.", 401); }
    const now = Date.now(); while (writes.length && now - writes[0] > 60000) writes.shift();
    if (writes.length >= 20) throw err("Too many saves in a minute; wait a moment.", 429);
    writes.push(now);
    const p = DATA[kind]();
    for (let i = 0; i < 4; i++) {
      const { sha, value } = await readData(kind);
      const out = change(kind === "comments" ? M().numbered(value) : value);
      const json = JSON.stringify(out.value, null, 2) + "\n";
      if (json.length > 2_000_000) throw err("That file would be too large.", 413);
      const r = await gh(`${R()}/contents/${enc(p)}`, { method: "PUT", body: { message, branch: BRANCH, content: b64(json), ...(sha ? { sha } : {}) } });
      if (r.ok) return out.result;
      if (r.status === 403 || r.status === 404) { needsInstall(true); throw err(`GitHub refused the save (${r.status}): your sign-in can't write to ${OWNER}/${NAME}.`, r.status); }
      if (r.status !== 409 && r.status !== 422) throw err(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`, r.status);
    }
    throw err("The branch kept changing; try again.", 409);
  }

  // ---------------------------------------------------------------- studio edits: held as a draft, committed in batches
  // draft = { base, baseSha, mine, firstAt, lastAt, conflicts, resolve }: `base` is overrides.json as the studio last saw
  // it on GitHub (blob `baseSha`), `mine` is the studio's whole overrides object with the user's edits. Before a commit
  // the draft is merged three ways with the file at the branch tip (src/merge-core.js); a key both sides changed is a
  // conflict the user settles ("keep mine" / "keep theirs"). Kept in localStorage so a closed tab loses nothing.
  const SAVE = { idleMs: 3 * 60_000, maxMs: 10 * 60_000 };               // commit after 3 idle minutes, at most 10 after the first edit
  if (LOCAL && +qs.get("idle")) SAVE.idleMs = +qs.get("idle") * 1000;     // test-only, like poll=
  if (LOCAL && +qs.get("maxwait")) SAVE.maxMs = +qs.get("maxwait") * 1000;
  const M = () => window.ScrublineMerge;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const ck = (c) => c.bucket + "\u0000" + (c.format != null ? c.format + "\u0000" : "") + c.key;
  const getK = (o, c) => M().getEdit(o || {}, c);                         // per-format buckets (transform, hidden, …) included
  const setK = (o, c, v) => M().setEdit(o, c, v);
  const DK = () => `scrubline.draft.${OWNER}/${NAME}\u0000${BRANCH}\u0000${PROJECT}`;
  let draft = null, saving = false, saveError = null, saveTimer = null;
  G.served = null;                                                         // { sha, value }: overrides.json as last handed to the studio
  const loadDraft = () => { try { const d = JSON.parse(localStorage.getItem(DK()) || "null"); return d && d.base && d.mine ? { conflicts: {}, resolve: {}, ...d } : null; } catch { return null; } };
  const storeDraft = () => { try { draft ? localStorage.setItem(DK(), JSON.stringify(draft)) : localStorage.removeItem(DK()); } catch {} };
  const pendingCount = () => (draft ? M().diffOverrides(draft.base, draft.mine).length : 0);
  const openConflicts = () => (draft ? Object.values(draft.conflicts).filter((c) => !draft.resolve[ck(c)] && !same(getK(draft.mine, c), getK(draft.base, c))) : []);
  /** Fold a newer overrides.json from GitHub into the draft: the user's values stay on top; keys both changed become conflicts. */
  function rebase(tip) {
    if (!draft || (tip.sha && tip.sha === draft.baseSha && same(tip.value, draft.base))) return;
    const { merged, conflicts } = M().mergeOverrides(draft.base, draft.mine, tip.value);
    for (const c of conflicts) { setK(merged, c, c.ours); draft.conflicts[ck(c)] = { bucket: c.bucket, ...(c.format != null ? { format: c.format } : {}), key: c.key }; delete draft.resolve[ck(c)]; }
    draft.base = tip.value; draft.baseSha = tip.sha; draft.mine = merged;
  }
  /** The value to commit: the user's edits, with "keep theirs" choices applied. */
  function resolved() {
    const v = JSON.parse(JSON.stringify(draft.mine));
    for (const c of Object.values(draft.conflicts)) if (draft.resolve[ck(c)] === "theirs") setK(v, c, getK(draft.base, c));
    return v;
  }
  const LABEL = { text: "text", styles: "style", tokens: "token", timing: "timing", duration: "length", audio: "audio", transform: "layout", box: "text box", hidden: "hidden", trim: "trim", scenes: "scene", keyframes: "keyframes" };
  const colourOnly = (v) => v === undefined || (v && typeof v === "object" && Object.keys(v).every((k) => k === "color"));
  const label = (c) => `${c.bucket === "styles" && colourOnly(c.from) && colourOnly(c.to) ? "color" : LABEL[c.bucket] || c.bucket} ${c.format != null ? c.format + " " : ""}${c.key}`;
  const show = (v) => v === undefined ? "(none)" : v === true ? "hidden" : typeof v === "number" ? `${v > 0 ? "+" : ""}${v} s` : typeof v === "string" ? JSON.stringify(v) : v && v.color && Object.keys(v).length === 1 ? v.color : JSON.stringify(v);
  function commitMessage(changes) {
    const parts = changes.map(label);
    return `Scrubline studio: ${changes.length} edit${changes.length === 1 ? "" : "s"} (${parts.slice(0, 6).join("; ")}${parts.length > 6 ? "; …" : ""})\n\n`
      + changes.map((c) => `- ${label(c)}: ${show(c.from)} → ${show(c.to)}`).join("\n");
  }
  const dueAt = () => (draft ? Math.min(draft.lastAt + SAVE.idleMs, draft.firstAt + SAVE.maxMs) : 0);
  function schedule() {
    clearTimeout(saveTimer);
    if (!draft || saving || saveError || openConflicts().length) return;
    saveTimer = setTimeout(() => flush("timer"), Math.max(0, dueAt() - Date.now()));
  }
  /** Commit the draft as one commit (re-reading the tip and merging first). Returns "saved", "nothing", "conflict" or "error". */
  async function flush(why) {
    if (!draft) return "nothing";
    if (saving) { while (saving) await new Promise((r) => setTimeout(r, 100)); return draft ? flush(why) : "saved"; }
    saving = true; saveError = null; renderSave();
    try {
      if (!(await token())) { openMenu(); throw err("Sign in (top right) to save your edits.", 401); }
      for (let i = 0; i < 4; i++) {
        const tip = await readData("overrides");
        rebase(tip);
        const open = openConflicts();
        if (open.length) { storeDraft(); showConflicts(open); return "conflict"; }
        const value = resolved(), changes = M().diffOverrides(tip.value, value);
        if (!changes.length) { draft = null; storeDraft(); hideConflicts(); return "nothing"; }
        const snapshot = JSON.stringify(draft.mine), json = JSON.stringify(overridesValue(value), null, 2) + "\n";
        const r = await gh(`${R()}/contents/${enc(DATA.overrides())}`, { method: "PUT", body: { message: commitMessage(changes), branch: BRANCH, content: b64(json), ...(tip.sha ? { sha: tip.sha } : {}) } });
        if (r.ok) {
          const j = await r.json().catch(() => ({}));
          G.served = { sha: j.content?.sha || null, value };
          if (JSON.stringify(draft.mine) === snapshot) draft = null;          // edits made while saving stay pending, on the new base
          else { draft.base = value; draft.baseSha = G.served.sha; draft.conflicts = {}; draft.resolve = {}; draft.firstAt = draft.lastAt; }
          // a "keep theirs" made the commit differ from what the studio shows: show it the commit now (as a new head), so
          // its next edit doesn't send the value the person just chose to drop
          if (!same(value, JSON.parse(snapshot)) && j.commit?.sha && /^[0-9a-f]{40}$/.test(j.commit.sha)) { G.head = j.commit.sha; tell({ event: "head", sha: j.commit.sha }); }
          storeDraft(); hideConflicts(); return "saved";
        }
        if (r.status === 403 || r.status === 404) { needsInstall(true); throw err(`GitHub refused the save (${r.status}): your sign-in can't write to ${OWNER}/${NAME}.`, r.status); }
        if (r.status !== 409 && r.status !== 422) throw err(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`, r.status);
      }
      throw err("The branch kept changing; try again.", 409);
    } catch (e) { saveError = String(e.message || e); G.offline = e instanceof TypeError || navigator.onLine === false; return "error"; }
    finally { saving = false; renderSave(); renderLive(); schedule(); }
  }
  const SAY = { text: (k) => `Text of ${k}`, styles: (k) => `Style of ${k}`, tokens: (k) => `Brand colour ${k}`, timing: (k) => `Timing of ${k}`, duration: (k) => `Length of ${k}`, audio: (k) => `Sound of ${k}`,
    transform: (k) => `Position, size or rotation of ${k}`, box: (k) => `Text box of ${k}`, hidden: (k) => `Hiding ${k}`, trim: (k) => `On-screen time of ${k}`, scenes: (k) => `Scene ${k}` };
  const colourOf = (v) => (typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v) ? v : v && typeof v === "object" && typeof v.color === "string" && /^#[0-9a-f]{3,8}$/i.test(v.color) ? v.color : null);
  /** 6.7: both sides changed the same things; nothing is saved until the person picks, for each one, what to keep. */
  function showConflicts(list) {
    const box = $("b-conflicts"); box.hidden = false; G.decideLater = false;
    const others = Math.max(0, pendingCount() - list.length), mins = draft ? Math.max(1, Math.round((Date.now() - draft.lastAt) / 60000)) : 1;
    box.innerHTML = `<div class="b-dialog" role="dialog" aria-modal="true" aria-labelledby="b-cf-h">
      <div class="b-dialog__head"><span class="b-status b-status--conflict">${svg("fork")}${list.length} to decide</span><h2 id="b-cf-h">Someone else changed the same things</h2>
        <p>While your edits were waiting to save, ${list.length === 1 ? "one of the same things was" : list.length + " of the same things were"} changed on GitHub (by Claude or another reviewer). Pick what to keep for each. Nothing is saved until you choose.</p></div>
      <div class="b-dialog__body">${list.map((c, i) => { const mine = getK(draft.mine, c), theirs = getK(draft.base, c), cm = colourOf(mine), ct = colourOf(theirs);
        return `<fieldset class="b-cf"><legend>${esc((SAY[c.bucket] || ((k) => k))(""))}<code>${esc(c.key)}</code>${c.format != null ? ` <span>· ${esc(c.format)}</span>` : ""}</legend><div class="${cm || ct ? "b-cf-2" : "b-cf-1"}">
          <label class="b-choice is-on"><input type="radio" name="b-cf-${i}" value="mine" checked><b>Keep mine <span>· you, ${mins} min ago</span></b><span class="b-choice__val">${cm ? `<i class="b-swatch" data-c="${esc(cm)}"></i>` : ""}${esc(show(mine))}</span></label>
          <label class="b-choice"><input type="radio" name="b-cf-${i}" value="theirs"><b>Keep theirs <span>· on GitHub now</span></b><span class="b-choice__val">${ct ? `<i class="b-swatch" data-c="${esc(ct)}"></i>` : ""}${esc(show(theirs))}</span></label></div></fieldset>`; }).join("")}</div>
      <div class="b-dialog__foot"><span>${others ? `Your ${others} other edit${others === 1 ? "" : "s"} save${others === 1 ? "s" : ""} as ${others === 1 ? "it is" : "they are"}.` : ""}</span><button class="b-btn" type="button" id="b-cf-later">Decide later</button><button class="b-btn b-primary" type="button" id="b-cf-save">Save with these choices</button></div></div>`;
    box.querySelectorAll(".b-swatch[data-c]").forEach((i) => { i.style.background = i.dataset.c; });          // CSSOM, not a style attribute (CSP)
    box.querySelectorAll(".b-choice input").forEach((r) => r.addEventListener("change", () => box.querySelectorAll(`input[name="${r.name}"]`).forEach((x) => x.closest(".b-choice").classList.toggle("is-on", x.checked))));
    $("b-cf-save").addEventListener("click", () => {
      list.forEach((c, i) => { draft.resolve[ck(c)] = box.querySelector(`input[name="b-cf-${i}"]:checked`).value; });
      storeDraft(); hideConflicts(); flush("resolved");
    });
    $("b-cf-later").addEventListener("click", () => { G.decideLater = true; box.hidden = true; renderSave(); });
    box.querySelector("input").focus();
    renderSave();
  }
  function hideConflicts() { const b = $("b-conflicts"); if (b) { b.hidden = true; b.replaceChildren(); } }
  const offline = () => saveError && (G.offline || navigator.onLine === false);
  function renderSave() {
    const el = $("b-savestate"), btn = $("b-savenow"); if (!el) return;
    btn.hidden = true;
    if (G.mode !== "studio" || !G.frame) { el.hidden = true; return; }
    el.hidden = false;
    const put = (cls, ic, text, title) => { el.className = "b-save " + cls; el.innerHTML = `${svg(ic)}<span>${esc(text)}</span>`; el.title = title || ""; };
    if (!G.login && !draft) { put("", "lock", "Sign in to comment and edit", "You can watch and scrub. Signing in lets you comment and make edits."); renderBanner(); return; }
    if (G.readOnly) { put("", "eye", "Watching only", G.readOnly); renderBanner(); return; }
    const n = pendingCount(), conflicts = openConflicts().length, wait = "Claude can't see unsaved changes yet: they're only in this browser until they're committed to the branch.";
    if (saving) put("pending", "clock", "Saving…", wait);
    else if (conflicts) { put("err", "fork", `${n} unsaved · ${conflicts} to decide`, wait); if (G.decideLater) { btn.hidden = false; btn.textContent = "Decide"; } }
    else if (saveError) { put("err", "offline", `Couldn’t save ${n} change${n === 1 ? "" : "s"}`, saveError); btn.hidden = false; btn.textContent = "Retry"; }
    else if (!n) put("", "check", "All changes saved", "All studio edits are committed to the branch.");
    else {
      const left = Math.max(0, Math.ceil((dueAt() - Date.now()) / 1000));
      put("pending", "clock", `${n} unsaved change${n === 1 ? "" : "s"} · saving in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`, wait);
      btn.hidden = false; btn.textContent = "Save now";
    }
    renderBanner();
  }

  // ---------------------------------------------------------------- validation of what the scenes frame may send
  const str = (v, max, name, { empty = false } = {}) => { if (typeof v !== "string" || v.length > max || (!empty && !v.trim())) throw err(`Bad ${name}.`, 400); return v; };
  const num = (v, name, lo = -1e6, hi = 1e6) => { if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw err(`Bad ${name}.`, 400); return v; };
  const hex = (v, name) => { if (typeof v !== "string" || !HEX40.test(v)) throw err(`Bad ${name}.`, 400); return v; };
  const BLENDS = ["normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "soft-light", "difference"];
  /** keyframes' "_preset": { in | out | loop: { id, dur, amount?, ease?, beats? } }. */
  function presetHint(h) {
    if (!h || typeof h !== "object" || Array.isArray(h)) throw err("Bad preset hint.", 400);
    const out = {};
    for (const [slot, x] of Object.entries(h)) {
      if (!["in", "out", "loop"].includes(slot) || !x || typeof x !== "object" || Array.isArray(x)) throw err("Bad preset hint.", 400);
      const o = { id: str(x.id, 40, "preset"), dur: num(x.dur, "preset duration", 0.01, 3600) };
      if (!/^[a-z-]+$/.test(o.id)) throw err("Bad preset.", 400);
      if (x.amount != null) o.amount = num(x.amount, "preset amount", -1e5, 1e5);
      if (x.beats != null) o.beats = num(x.beats, "preset beats", 0.01, 1000);
      if (x.ease != null) { if (typeof x.ease !== "string" || !/^[\w.()-]{1,40}$/.test(x.ease)) throw err("Bad preset ease.", 400); o.ease = x.ease; }
      for (const k of Object.keys(x)) if (!["id", "dur", "amount", "beats", "ease"].includes(k)) throw err("Bad preset hint: " + k, 400);
      out[slot] = o;
    }
    return out;
  }
  function overridesValue(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw err("Bad overrides.", 400);
    const out = { text: {}, styles: {}, tokens: {}, timing: {}, duration: {}, audio: {} };
    for (const k of Object.keys(out)) {
      const b = v[k] || {};
      if (typeof b !== "object" || Array.isArray(b)) throw err("Bad overrides." + k, 400);
      for (const [key, val] of Object.entries(b)) {
        str(key, 200, "override key");
        if (k === "timing") out.timing[key] = num(val, "timing", -3600, 3600);
        else if (k === "duration") out.duration[key] = num(val, "length", 0.05, 3600);
        else if (k === "audio") {                                            // level, fades, mute in the film, start offset (seconds; dB)
          if (!val || typeof val !== "object" || Array.isArray(val)) throw err("Bad audio edit.", 400);
          const a = {};
          for (const [ak, av] of Object.entries(val)) {
            if (ak === "gainDb") a.gainDb = num(av, "volume", -24, 6);
            else if (ak === "fadeIn" || ak === "fadeOut") a[ak] = num(av, "fade", 0, 3600);
            else if (ak === "offset") a.offset = num(av, "offset", -3600, 3600);
            else if (ak === "muted") { if (typeof av !== "boolean") throw err("Bad mute.", 400); a.muted = av; }
            else if (ak === "clips") {                                       // [{ at, from, dur, fadeIn, fadeOut, curve }]: moved or trimmed clips (seconds)
              if (!Array.isArray(av) || !av.length || av.length > 64) throw err("Bad clips.", 400);
              a.clips = av.map((c) => {
                if (!c || typeof c !== "object" || Array.isArray(c)) throw err("Bad clip.", 400);
                const o = { at: num(c.at, "clip start", 0, 3600), from: num(c.from ?? 0, "clip in-point", 0, 3600), dur: num(c.dur, "clip length", 0.01, 3600) };
                for (const [ck, cv] of Object.entries(c)) {
                  if (ck === "fadeIn" || ck === "fadeOut") o[ck] = num(cv, "fade", 0, 3600);
                  else if (ck === "curve") { if (!["linear", "equal", "log"].includes(cv)) throw err("Bad fade curve.", 400); o.curve = cv; }
                  else if (!(ck in o)) throw err("Bad clip edit: " + ck, 400);
                }
                return o;
              });
            }
            else throw err("Bad audio edit: " + ak, 400);
          }
          out.audio[key] = a;
        }
        else if (k === "styles") { if (!val || typeof val !== "object" || Array.isArray(val)) throw err("Bad style.", 400); out.styles[key] = {}; for (const [sk, sv] of Object.entries(val)) { out.styles[key][str(sk, 60, "style")] = str(sv, 200, "style value"); if (sk === "mixBlendMode" && !BLENDS.includes(sv)) throw err("Bad blend mode.", 400); } }
        else out[k][key] = str(val, 4000, k, { empty: true });
      }
    }
    if (JSON.stringify(out).length > 200_000) throw err("Overrides too large.", 413);
    // layout and timeline edits, per format: { <format>: { "scene:id": … } }; hidden is a list per format
    const NUMS = { transform: { x: [-1e5, 1e5], y: [-1e5, 1e5], scale: [0.001, 1000], scaleX: [0.001, 1000], scaleY: [0.001, 1000], rotate: [-3600, 3600], rotateX: [-3600, 3600], rotateY: [-3600, 3600] },
                   box: { width: [1, 1e5], fontScale: [0.01, 100] }, trim: { in: [0, 3600], out: [0, 3600], fade: [0, 10] }, scenes: { duration: [0.1, 3600] } };
    const OBJ_T = { x: [-1e5, 1e5], y: [-1e5, 1e5], z: [-1e5, 1e5], rx: [-1000, 1000], ry: [-1000, 1000], rz: [-1000, 1000], sx: [0.001, 1000], sy: [0.001, 1000], sz: [0.001, 1000] };   // a three.js object ("scene:@id"): scene units, radians
    for (const k of ["transform", "box", "hidden", "trim", "scenes"]) {
      const b = v[k]; if (b == null) continue;
      if (typeof b !== "object" || Array.isArray(b)) throw err("Bad overrides." + k, 400);
      const fo = {};
      for (const [fmt, val] of Object.entries(b)) {
        str(fmt, 100, "format");
        if (k === "hidden") { if (!Array.isArray(val)) throw err("Bad hidden list.", 400); const l = val.map((x) => str(x, 200, "hidden item")); if (l.length) fo[fmt] = [...new Set(l)].sort(); continue; }
        if (!val || typeof val !== "object" || Array.isArray(val)) throw err("Bad " + k + ".", 400);
        const m = {};
        for (const [key, e] of Object.entries(val)) {
          str(key, 200, k + " key"); if (!e || typeof e !== "object" || Array.isArray(e)) throw err("Bad " + k + " edit.", 400);
          const one = {};
          for (const [p, x] of Object.entries(e)) {
            if (k === "scenes" && p === "removed") { if (typeof x !== "boolean") throw err("Bad scene edit.", 400); one.removed = x; continue; }
            if (k === "scenes" && p === "holdExit") { if (typeof x !== "boolean") throw err("Bad scene edit.", 400); one.holdExit = x; continue; }
            if (k === "scenes" && p === "keepExit") { if (typeof x !== "boolean") throw err("Bad scene edit.", 400); one.keepExit = x; continue; }
            const r = (k === "transform" && /:@/.test(key) ? OBJ_T : NUMS[k])[p]; if (!r) throw err(`Bad ${k} edit: ${p}`, 400); one[p] = num(x, k + " " + p, r[0], r[1]);
          }
          m[key] = one;
        }
        if (Object.keys(m).length) fo[fmt] = m;
      }
      if (Object.keys(fo).length) out[k] = fo;
    }
    if (v.keyframes != null) {                                           // keyframes: { <format>: { "scene:id": { prop: [{ t, v, ease }] } } }
      const b = v.keyframes; if (typeof b !== "object" || Array.isArray(b)) throw err("Bad overrides.keyframes", 400);
      const PROPS = ["position", "scale", "rotation", "opacity", "color", "backgroundColor", "blur", "bright", "contrast", "sat", "hue", "grey",
        "anchor", "tiltX", "tiltY", "depth", "persp", "skew"], OBJ_P = ["pos3", "rot3", "scale3", "fov"], fo = {};   // OBJ_P: "scene:@id" keys (three.js objects)
      const HI = { rotation: 36000, opacity: 1, blur: 1000, bright: 3, contrast: 3, sat: 3, hue: 3600, grey: 1 };
      const XY = { position: [-1e5, 1e5], anchor: [-500, 600], skew: [-89, 89] };                    // [x, y] values; scale may be [sx, sy] too
      const R = { tiltX: [-3600, 3600], tiltY: [-3600, 3600], depth: [-20000, 20000], persp: [0, 100000] };
      const val1 = (p, x) => {
        if (OBJ_P.includes(p)) { if (p === "fov") return num(x, "field of view", 1, 179); if (!Array.isArray(x) || x.length !== 3) throw err("Bad 3D keyframe.", 400); return x.map((n) => num(n, p, p === "scale3" ? 0 : -1e5, 1e5)); }
        if (XY[p] || (p === "scale" && Array.isArray(x))) { if (!Array.isArray(x) || x.length !== 2) throw err("Bad " + p + " keyframe.", 400); const r = XY[p] || [0, 1000]; return x.map((n) => num(n, p, r[0], r[1])); }
        if (R[p]) return num(x, p, R[p][0], R[p][1]);
        if (p === "color" || p === "backgroundColor") { if (typeof x !== "string" || !/^#[0-9a-fA-F]{3,8}$/.test(x)) throw err("Bad colour keyframe.", 400); return x; }
        return num(x, p, p === "rotation" || p === "hue" ? -HI[p] : 0, HI[p] || 1000);
      };
      const ease1 = (e) => {
        if (e === undefined) return undefined;
        if (Array.isArray(e)) { if (e.length !== 4) throw err("Bad keyframe ease.", 400); return e.map((n) => num(n, "ease", -10, 10)); }
        if (typeof e !== "string" || !/^[\w.()-]{1,40}$/.test(e)) throw err("Bad keyframe ease.", 400); return e;
      };
      for (const [fmt, val] of Object.entries(b)) {
        str(fmt, 100, "format"); if (!val || typeof val !== "object" || Array.isArray(val)) throw err("Bad keyframes.", 400);
        const m = {};
        for (const [key, e] of Object.entries(val)) {
          str(key, 200, "keyframes key"); if (!e || typeof e !== "object" || Array.isArray(e)) throw err("Bad keyframes edit.", 400);
          const one = {};
          for (const [p, keys] of Object.entries(e)) {
            if (p === "_preset") { one._preset = presetHint(keys); continue; }   // the studio's preset hint (chip): a fixed shape
            if (!(/:@/.test(key) ? OBJ_P : PROPS).includes(p) || !Array.isArray(keys) || keys.length > 200) throw err("Bad keyframes edit: " + p, 400);
            const l = keys.map((k) => { if (!k || typeof k !== "object") throw err("Bad keyframe.", 400); const o = { t: num(k.t, "keyframe time", 0, 3600), v: val1(p, k.v) }, ez = ease1(k.ease); if (ez !== undefined) o.ease = ez; return o; });
            if (l.length) one[p] = l;
          }
          if (Object.keys(one).length) m[key] = one;
        }
        if (Object.keys(m).length) fo[fmt] = m;
      }
      if (Object.keys(fo).length) out.keyframes = fo;
    }
    if (v.inserts != null) {                                             // inserted layers: { <format>: { "scene:ins-<n>": { kind, src, text, … } } }, files inside the project only
      try { const ins = M().cleanInserts(v.inserts); if (Object.keys(ins).length) out.inserts = ins; } catch (e) { throw err(e.message, 400); }
    }
    for (const k of ["duration", "audio"]) if (!Object.keys(out[k]).length) delete out[k];          // newer buckets: only when used
    return out;
  }
  const rid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");

  // ---------------------------------------------------------------- restore an earlier version (docs/github-mode.md, "Restore a version")
  // The studio's "Restore this version" on an older round. The studio can only ask for this dialog (version.restore, a
  // commit id and a label); the commit happens here, on the broker origin, after a click in the broker's own dialog.
  // Nothing is rewritten or deleted: one new commit on top of the branch puts the project's files (overrides.json
  // included, .scrubline/ never: the comments and Claude's plan stay as they are now) back as they were in that version,
  // so every version in between stays in the history and can be restored too. Only the pinned scrubline/* branch moves,
  // and only forward (no force).
  const canRestore = () => /^scrubline\/./.test(BRANCH) && BRANCH !== G.defaultBranch && !!G.login && !G.readOnly;
  const projPre = () => (PROJECT ? PROJECT.replace(/\/+$/, "") + "/" : "");
  const restorable = (p) => p.startsWith(projPre()) && !p.slice(projPre().length).split("/").includes(".scrubline");
  async function restoreVersion(sha, label) {
    if (draft) { const s = await flush("restore"); if (s === "conflict" || s === "error") throw err("Save your studio edits first (or settle what changed on both sides).", 409); }
    for (let i = 0; i < 3; i++) {
      const head = (await headSha()).sha;
      if (head === sha) throw err("That’s already the latest version.", 409);
      const c = await ghJSON(`${R()}/compare/${sha}...${head}`);
      if (c.status !== "ahead") throw err("That version isn’t in this review round’s history.", 409);
      const [then, now, headC] = await Promise.all([ghJSON(`${R()}/git/trees/${sha}?recursive=1`), ghJSON(`${R()}/git/trees/${head}?recursive=1`), ghJSON(`${R()}/git/commits/${head}`)]);
      if (then.truncated || now.truncated) throw err("This repository is too big to restore from the browser. Ask Claude to restore the version instead.", 413);
      const blobs = (t) => new Map(t.tree.filter((e) => e.type === "blob" && restorable(e.path)).map((e) => [e.path, e]));
      const a = blobs(then), b = blobs(now), entries = [];
      for (const [p, e] of a) if (!b.has(p) || b.get(p).sha !== e.sha || b.get(p).mode !== e.mode) entries.push({ path: p, mode: e.mode || "100644", type: "blob", sha: e.sha });
      for (const p of b.keys()) if (!a.has(p)) entries.push({ path: p, mode: b.get(p).mode || "100644", type: "blob", sha: null });
      if (!entries.length) throw err("The project already looks exactly like that version.", 409);
      const tr = await gh(`${R()}/git/trees`, { method: "POST", body: { base_tree: headC.tree.sha, tree: entries } });
      if (tr.status === 403 || tr.status === 404) { needsInstall(true); throw err(`GitHub refused the restore (${tr.status}): your sign-in can't write to ${OWNER}/${NAME}.`, tr.status); }
      if (!tr.ok) throw err(`GitHub ${tr.status} writing the restored files.`, tr.status);
      const message = `Scrubline: restore ${label} (${sha.slice(0, 7)})\n\nPuts ${PROJECT || "the project"} back as it was in ${sha.slice(0, 7)}, by @${G.login}. The versions in between stay in the history.`;
      const cm = await gh(`${R()}/git/commits`, { method: "POST", body: { message, tree: (await tr.json()).sha, parents: [head] } });
      if (!cm.ok) throw err(`GitHub ${cm.status} saving the restored version.`, cm.status);
      const made = (await cm.json()).sha;
      const up = await gh(`${R()}/git/refs/heads/${enc(BRANCH)}`, { method: "PATCH", body: { sha: made, force: false } });
      if (up.ok) { G.head = made; tell({ event: "head", sha: made }); return { sha: made, files: entries.length }; }
      if (up.status !== 422 && up.status !== 409) throw err(`GitHub ${up.status} moving ${BRANCH}.`, up.status);
      // the branch moved meanwhile (Claude or a reviewer committed): start again on the new tip
    }
    throw err("The branch kept changing; try again.", 409);
  }
  function restoreDialog(sha, label) {
    const box = $("b-restore"); if (!box) return;
    const back = document.activeElement;
    const close = () => { box.hidden = true; box.replaceChildren(); document.removeEventListener("keydown", key); if (back && back.focus && document.contains(back)) back.focus(); };
    const key = (e) => { if (e.key === "Escape" && !box.querySelector("button[disabled]")) close(); };
    document.addEventListener("keydown", key);
    const shell = (bodyHTML, foot) => {
      box.hidden = false;
      box.innerHTML = `<div class="b-dialog" role="dialog" aria-modal="true" aria-labelledby="b-rs-h"><div class="b-dialog__head"><span class="b-status b-status--round">${svg("clock")}Versions</span><h2 id="b-rs-h">Restore ${esc(label)}?</h2></div>
        <div class="b-dialog__body">${bodyHTML}</div><div class="b-dialog__foot">${foot}</div></div>`;
      box.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", close));
    };
    shell(`<p>The video goes back to how it was in ${esc(label)}: its scenes, files and studio edits. This is saved as a new version on top, so nothing is lost: every version after it stays in Versions, and you can restore any of them later.</p>
      <p class="b-small">Comments stay as they are now.${draft ? " Your unsaved studio edits are saved first, as a version of their own." : ""}</p>
      <details class="b-rs-git"><summary>In git terms</summary><p>One new commit on <code>${esc(BRANCH)}</code> whose project files (<code>${esc(projPre() || "./")}</code>, except <code>.scrubline/</code>) match <code>${esc(sha.slice(0, 7))}</code>. No history is rewritten, nothing is force-pushed, and no other branch changes.</p></details>
      <p class="b-rs-status" id="b-rs-status" role="status"></p>`,
      `<button class="b-btn" type="button" data-cancel>Cancel</button><button class="b-btn b-primary" type="button" id="b-rs-go">Restore this version</button>`);
    const go = $("b-rs-go");
    go.addEventListener("click", async () => {
      box.querySelectorAll("button").forEach((b) => { b.disabled = true; }); $("b-rs-status").textContent = "Restoring…";
      try { const r = await restoreVersion(sha, label); close(); toast(`Restored ${label}. It’s the latest version now (${r.sha.slice(0, 7)}).`); }
      catch (e) { shell(`<p class="b-rs-err" role="alert">${esc(e.message || e)}</p>`, `<button class="b-btn b-primary" type="button" data-cancel>Close</button>`); box.querySelector("[data-cancel]").focus(); }
    });
    go.focus();
  }

  // ---------------------------------------------------------------- a draft recorded in this browser (the Export panel's "Record a draft")
  // Quick and free, but not the real render: the broker records its own tab (getDisplayMedia, "This tab"), cropped to the
  // studio's picture (Region Capture: the frame hands over a CropTarget for its frame element), while the studio plays the
  // film once from 0 with its tools hidden. The file is made and saved here, on the broker origin, from a click here: the
  // frame can only say it's ready (with the crop target) and that the film ended, for the recording this page started.
  const DRAFT_OK = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && window.CropTarget && window.MediaRecorder);
  const DRAFT_TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1,opus", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  const DRAFT_SAY = { cancelled: "Recording was cancelled.", stopped: "Recording stopped before the end, so no draft was saved.", othertab: "Pick “This tab” when the browser asks what to share, so only the studio is recorded.",
    timeout: "The studio didn’t get ready to record. Reload the page and try again.", failed: "This browser couldn’t record the tab." };
  let rec = null;                                                         // { nonce, stream, track, recorder, chunks, type, state, format, dur, t0, resolve, reject }
  function draftInfo(at) {
    if (!G.frame) return { why: "Open the studio to record a draft." };
    if (at !== G.head) return { why: "A draft records what the studio shows now, so it’s only for the latest version." };
    if (!DRAFT_OK()) return { why: "Recording a draft needs Chrome or Edge on a computer." };
    return { record: recordDraft, unsaved: draft ? pendingCount() : 0 };
  }
  /** Called from the panel's click (getDisplayMedia needs it): ask for this tab, then let the studio get ready. */
  async function recordDraft() {
    if (rec) throw err("A draft is already being recorded.");
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser", frameRate: { ideal: 30, max: 60 }, cursor: "never" }, audio: { suppressLocalAudioPlayback: false },
        preferCurrentTab: true, selfBrowserSurface: "include", surfaceSwitching: "exclude", systemAudio: "exclude", monitorTypeSurfaces: "exclude" });
    } catch (e) { throw err(e && e.name === "NotAllowedError" ? DRAFT_SAY.cancelled : DRAFT_SAY.failed); }
    const track = stream.getVideoTracks()[0];
    if (!track || !track.cropTo || (track.getSettings().displaySurface && track.getSettings().displaySurface !== "browser")) { stream.getTracks().forEach((t) => t.stop()); throw err(DRAFT_SAY.othertab); }
    return new Promise((resolve, reject) => {
      rec = { nonce: rid() + rid() + rid(), stream, track, chunks: [], state: "prepare", resolve, reject };
      track.addEventListener("ended", () => draftEnd(rec && rec.state === "recording" ? "stopped" : "cancelled"));
      rec.timer = setTimeout(() => draftEnd("timeout"), 20000);
      renderRec(); tell({ event: "draft", step: "prepare", nonce: rec.nonce });
    });
  }
  async function draftReady({ nonce, target, format, duration }) {
    if (!rec || nonce !== rec.nonce || rec.state !== "prepare") throw err("No draft is being recorded.", 409);
    if (!(target instanceof window.CropTarget)) throw err("Bad crop target.", 400);
    rec.format = typeof format === "string" && /^[\w-]{1,60}$/.test(format) ? format : "video"; rec.dur = num(duration, "length", 0.05, 3600);
    try { await rec.track.cropTo(target); } catch { draftEnd("othertab"); throw err(DRAFT_SAY.othertab, 409); }
    rec.type = DRAFT_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
    try { rec.recorder = new MediaRecorder(rec.stream, { ...(rec.type ? { mimeType: rec.type } : {}), videoBitsPerSecond: 12e6, audioBitsPerSecond: 192e3 }); } catch { draftEnd("failed"); throw err(DRAFT_SAY.failed); }
    rec.type ||= rec.recorder.mimeType || "video/webm";
    rec.recorder.ondataavailable = (e) => { if (rec && e.data && e.data.size) rec.chunks.push(e.data); };
    await new Promise((r) => setTimeout(r, 300));                         // the crop settles before the first frame is kept
    if (!rec) return { ok: false };
    rec.recorder.start(1000); rec.state = "recording"; rec.t0 = Date.now();
    clearTimeout(rec.timer); rec.timer = setTimeout(() => draftEnd("stopped"), (rec.dur + 30) * 1000);
    rec.tick = setInterval(renderRec, 250); renderRec();
    tell({ event: "draft", step: "play", nonce: rec.nonce });
    return { ok: true };
  }
  /** Stop: the film ended ("done": the file is saved), or it was stopped, cancelled or failed (nothing is saved). */
  async function draftEnd(why) {
    const r = rec; if (!r || r.ending) return; r.ending = true;
    clearTimeout(r.timer); clearInterval(r.tick);
    if (r.recorder && r.recorder.state !== "inactive") await new Promise((ok) => { r.recorder.onstop = ok; r.recorder.stop(); });
    r.stream.getTracks().forEach((t) => t.stop());
    tell({ event: "draft", step: "stop", nonce: r.nonce });                // the studio puts its tools back
    rec = null; renderRec();
    if (why !== "done" || !r.chunks.length) return r.reject(err(DRAFT_SAY[why] || DRAFT_SAY.failed));
    const ext = /mp4/.test(r.type) ? "mp4" : "webm", blob = new Blob(r.chunks, { type: "video/" + ext });
    const sl = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    const name = `${sl(PROJECT ? PROJECT.split("/").pop() : NAME) || "video"}-${sl(r.format) || "video"}-${sl(BRANCH.replace(/^scrubline\//, "")) || "version"}-${(G.head || "").slice(0, 7)}-draft.${ext}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    r.resolve({ name, url, bytes: blob.size, ext, seconds: Math.round((Date.now() - r.t0) / 100) / 10 });
  }
  function renderRec() {
    const el = $("b-rec"); if (!el) return;
    el.hidden = !rec; if (!rec) { el.replaceChildren(); return; }
    const t = rec.state === "recording" ? Math.min(rec.dur, (Date.now() - rec.t0) / 1000) : 0, mm = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    el.innerHTML = `<i class="b-rec__dot" aria-hidden="true"></i><span>${rec.state === "recording" ? `Recording a draft · ${mm(t)} / ${mm(rec.dur)}` : "Getting the studio ready to record…"}</span><button class="b-btn" type="button" id="b-rec-stop">Stop</button>`;
    $("b-rec-stop").addEventListener("click", () => draftEnd("stopped"));
  }

  // ---------------------------------------------------------------- Export (hosted/exports.js): the panel on this origin, rendering on the repo's own Actions
  let exportsX = null;
  function openExport(v = {}) {
    if (!window.ScrublineBrokerExports || !window.ScrublineExportPanel) return toast("Export didn't load. Reload the page.");
    exportsX ||= window.ScrublineBrokerExports.create({ OWNER, NAME, R, gh, ghJSON, esc, enc, G, LOCAL, b64, tree, project: () => PROJECT, branch: () => BRANCH,
      authKind: () => (auth.get() || {}).kind || "pat", pending: () => (draft ? pendingCount() : 0), flush: () => flush("export"), headNow: async () => (await headSha()).sha,
      draft: (at) => draftInfo(at), blocked: () => blockedBy("export"), permsLink: () => permsLink(OWNER), recheck: () => checkPerms(true) });
    exportsX.open(v);
  }

  // ---------------------------------------------------------------- the API the scenes frame may call (nothing else)
  const showMode = (m) => document.querySelectorAll("#b-mode [data-mode]").forEach((b) => b.setAttribute("aria-current", String(b.dataset.mode === m)));
  const OPS = Object.assign(Object.create(null), {
    hello: async () => ({ owner: OWNER, name: NAME, branch: BRANCH, project: PROJECT, defaultBranch: G.defaultBranch, head: G.head,
      public: !G.private, raw: G.private ? null : RAW, login: G.login, signedIn: !!G.login, github: `https://github.com/${OWNER}/${NAME}`, theme: theme.get(), access: accessNow() }),
    tree: async ({ commit }) => tree(hex(commit, "commit")),
    blob: async ({ sha }) => {
      const r = await gh(`${R()}/git/blobs/${hex(sha, "blob")}`, { accept: "application/vnd.github.raw" });
      if (!r.ok) throw err(`GitHub ${r.status} for blob ${sha.slice(0, 7)}`, r.status);
      const buf = await r.arrayBuffer();
      return { transfer: buf };
    },
    compare: async ({ base, head }) => {
      const c = await ghJSON(`${R()}/compare/${hex(base, "base")}...${hex(head, "head")}`);
      return { status: c.status, files: Array.isArray(c.files) ? c.files.slice(0, 3000).map((f) => f.filename) : null };
    },
    commits: async () => {
      const base = BRANCH === G.defaultBranch ? null : G.defaultBranch;
      const list = base ? (await ghJSON(`${R()}/compare/${enc(base)}...${enc(BRANCH)}`)).commits.slice().reverse().slice(0, 50)
                        : await ghJSON(`${R()}/commits?sha=${encodeURIComponent(BRANCH)}&per_page=20`);
      const out = { base, commits: list.map((c) => ({ sha: c.sha, subject: String(c.commit.message).split("\n")[0], author: c.commit.author?.name || c.author?.login || "",
        date: c.commit.committer?.date || c.commit.author?.date, url: `https://github.com/${OWNER}/${NAME}/commit/${c.sha}` })) };
      G.commits = out.commits; renderRound(); renderLive();                  // the round picker and "updated by Claude", from this same read
      return out;
    },
    read: async ({ kind }) => {
      if (!Object.hasOwn(DATA, kind)) throw err("Bad kind.", 400);
      const d = await readData(kind);
      if (kind !== "overrides") return d.value;
      G.served = d;
      if (!draft) return d.value;
      rebase(d);                                                            // GitHub moved: merge it in, the user's pending values on top
      if (!pendingCount() && !openConflicts().length) draft = null;
      storeDraft(); renderSave(); schedule();
      if (openConflicts().length) showConflicts(openConflicts());
      return draft ? draft.mine : d.value;
    },
    "comment.add": async (v) => {
      await flush("comment");                                               // Claude sees the comment and the edits together
      if (v.kind === "marker") { const mk = { id: rid(), ...M().markerOf({ t: num(v.t, "time", 0, 1e5), format: str(v.format, 60, "format"), label: v.label == null ? "" : str(v.label, 80, "label", { empty: true }), color: v.color }), author: G.login || "you", created: new Date().toISOString() };
        return writeData("comments", (list) => ({ value: [...list, mk], result: mk }), `Scrubline: marker at ${mk.t.toFixed(2)}s`); }   // a marker on the ruler (no number, never a review comment)
      const target = v.target == null ? null : str(v.target, 200, "target");
      const sound = !!target && (target.startsWith("audio:") || M().isStoryboardTarget(target));   // a comment on a sound or a storyboard frame has no point in the frame
      const c = { id: rid(), t: num(v.t, "time", 0, 1e5), format: str(v.format, 60, "format"), scene: v.scene == null ? null : str(v.scene, 120, "scene"),
                  x: sound && v.x == null ? null : num(v.x, "x"), y: sound && v.y == null ? null : num(v.y, "y"), target, text: str(v.text, 4000, "comment"),
                  author: G.login || "you", status: "open", created: new Date().toISOString(), replies: [] };
      if (v.request != null) { const r = M().cleanRequest(v.request); if (!r) throw err("Bad request to Claude.", 400); c.request = r; }
      if (v.marks != null) { const mk = M().cleanMarks(v.marks); if (!mk) throw err("Bad drawing.", 400); if (mk.length) c.marks = mk; }   // drawn over a storyboard frame   // a typed request (new scene, captions, …)
      return writeData("comments", (list) => { const n = { ...c, n: M().nextN(list) }; return { value: [...list, n], result: n }; }, `Scrubline: comment at ${c.t.toFixed(2)}s`);
    },
    "comment.update": async (v) => {
      await flush("comment");
      const id = str(v.id, 40, "id"); if (!/^[\w-]+$/.test(id)) throw err("Bad id.", 400);
      if (v.status != null && !M().STATUSES.includes(v.status)) throw err("Bad status.", 400);
      const reply = v.reply == null ? null : str(v.reply, 4000, "reply");
      if (v.marker || v.remove) return writeData("comments", (list) => {                // a marker: moved, renamed, recoloured or removed (markers only)
        const c = list.find((x) => x && x.id === id); if (!c || c.kind !== "marker") throw err("No such marker (it may have been removed).", 404);
        if (v.remove) return { value: list.filter((x) => x !== c), result: c };
        const w = v.marker || {}; Object.assign(c, M().markerOf({ ...c, ...(w.t != null ? { t: num(w.t, "time", 0, 1e5) } : {}), ...(w.label != null ? { label: str(w.label, 80, "label", { empty: true }) } : {}), ...(w.color != null ? { color: w.color } : {}) }));
        return { value: list, result: c };
      }, `Scrubline: ${v.remove ? "remove" : "change"} marker ${id}`);
      return writeData("comments", (list) => {
        const c = list.find((x) => x && x.id === id);
        if (!c) throw err("No such comment (it may have been removed).", 404);
        // a person's reply on a fixed comment is a follow-up ("it's still there"): it reopens, so Claude sees it with the open ones
        const st = v.status || (reply && c.status === "fixed" ? "open" : null);
        if (st && st !== c.status) { c.status = st; c.statusAt = new Date().toISOString(); }
        if (st) delete c.claim;                                             // resolved or reopened: nobody is on it now
        if (reply) (c.replies ||= []).push({ author: G.login || "you", text: reply, at: new Date().toISOString() });
        return { value: list, result: c };
      }, `Scrubline: ${reply ? "reply to" : v.status === "resolved" ? "resolve" : v.status === "fixed" ? "mark fixed" : "reopen"} comment ${id}`);
    },
    share: async () => { await share(); return { ok: true }; },              // the studio's "Copy link": the broker copies its own link (no arguments)
    "version.restore": async (v) => {                                     // "Restore this version": only opens the broker's own dialog (a commit and a label)
      const sha = hex(v.sha, "sha"), label = str(v.label, 80, "label");
      if (!canRestore()) throw err(!G.login ? "Sign in with write access to restore a version." : G.readOnly || "Versions can only be restored on a review round (scrubline/…).", 403);
      restoreDialog(sha, label); return { ok: true };
    },
    mode: async (v) => { if (v.mode !== "sb" && v.mode !== "studio") throw err("Bad mode.", 400); showMode(v.mode); return { ok: true }; },   // the studio's view changed: the bar's toggle follows (no write)
    "export.open": async (v) => {                                         // "Export MP4": only opens the broker's own Export panel (a version and a label to show)
      const sha = v.sha == null ? null : hex(v.sha, "sha"), label = v.label == null ? null : str(v.label, 120, "label");
      openExport({ sha, label }); return { ok: true };
    },
    "draft.ready": async (v) => draftReady(v),                             // "Record a draft": the studio is ready (its crop target), for the recording this page started
    "draft.done": async ({ nonce }) => {                                   // ... and the film reached its end
      if (!rec || nonce !== rec.nonce || rec.state !== "recording") throw err("No draft is being recorded.", 409);
      setTimeout(() => draftEnd("done"), 250); return { ok: true };
    },
    "overrides.put": async ({ value }) => {                                 // held, not committed (see "Studio edits" above)
      const o = overridesValue(value);
      if (!(await token())) { openMenu(); throw err("Sign in (top right) to save edits.", 401); }
      if (!draft) {
        const base = G.served || (await readData("overrides"));             // what the studio's view was based on
        draft = { base: base.value, baseSha: base.sha, mine: o, firstAt: Date.now(), lastAt: Date.now(), conflicts: {}, resolve: {} };
      } else { draft.mine = o; draft.lastAt = Date.now(); }
      saveError = null;
      if (!pendingCount() && !openConflicts().length) draft = null;         // back to what's on GitHub
      storeDraft(); renderSave(); schedule();
      return { ok: true, pending: pendingCount() };
    },
  });

  window.addEventListener("message", async (e) => {
    if (!G.frame || e.source !== G.frame.contentWindow || e.origin !== SCENES) return;   // only our own scenes frame
    const m = e.data;
    if (!m || typeof m !== "object" || typeof m.id !== "number" || typeof m.op !== "string") return;
    const reply = (body, transfer) => G.frame.contentWindow.postMessage({ id: m.id, ...body }, SCENES, transfer || []);
    const op = Object.hasOwn(OPS, m.op) ? OPS[m.op] : null;
    if (!op) return reply({ ok: false, error: "Not allowed: " + m.op });
    try {
      const out = await op(m.args && typeof m.args === "object" ? m.args : {});
      if (out && out.transfer instanceof ArrayBuffer) return reply({ ok: true, result: out.transfer }, [out.transfer]);
      reply({ ok: true, result: out });
    } catch (x) { reply({ ok: false, error: String(x.message || x), status: x.status || 0 }); }
  });
  const tell = (msg) => G.frame && G.frame.contentWindow.postMessage(msg, SCENES);

  // ---------------------------------------------------------------- live: signed in, poll; not signed in, on focus and on Refresh
  let etag = null, lastPoll = 0, polling = false, live = true;
  const POLL_SIGNED = (LOCAL && +qs.get("poll") * 1000) || 5000;
  const POLL_ANON_MIN = (LOCAL && +qs.get("anon") * 1000) || 120000;
  async function poll(manual) {
    if (polling || !G.head) return;
    const signed = !!G.login;
    if (!manual && !signed && Date.now() - lastPoll < POLL_ANON_MIN) return;
    if (!manual && rate.remaining !== null && rate.remaining <= (signed ? 50 : 5) && Date.now() < rate.reset) { live = false; renderLive(); return; }
    polling = true; lastPoll = Date.now();
    try {
      const h = await headSha(signed ? etag : null);
      live = true;
      if (!h.same) { etag = h.etag; if (h.sha !== G.head) { G.head = h.sha; tell({ event: "head", sha: h.sha }); } }
    } catch { live = false; } finally { polling = false; renderLive(); tell({ event: "live", on: live }); }
  }
  function startLive() {
    setInterval(() => { if (G.login && !document.hidden) poll(false); }, POLL_SIGNED);
    const wake = () => { if (!document.hidden) poll(false); };
    document.addEventListener("visibilitychange", wake); window.addEventListener("focus", wake);
  }

  // ---------------------------------------------------------------- the bar: repo, live state, account
  // Icons as inline SVG (the broker's CSP has no data: images); paths from the design system's icon set.
  const ICONS = { down: '<path d="M6 9l6 6 6-6"/>', check: '<path d="M5 12.5l4.5 4.5L19 7" stroke-width="2"/>', clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
    fork: '<path d="M12 21v-7M12 14L6 8M12 14l6-6M6 4v4h4M18 4v4h-4"/>', offline: '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18zM4 4l16 16"/>',
    lock: '<rect x="5" y="11" width="14" height="9"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.2v.3"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>', code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/>', refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4h-4"/>' };
  const svg = (n) => `<svg class="b-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ""}</svg>`;

  // ---------------------------------------------------------------- theme: the studio's dark / light, on both origins
  const theme = {
    get() { try { const t = localStorage.getItem("scrubline.theme"); if (t === "light" || t === "dark") return t; } catch {} return window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; },
    apply() { const t = theme.get(), on = G.mode === "studio"; document.documentElement.classList.toggle("sl-light", on && t === "light");
      const b = $("b-theme"); if (b) { const l = t === "light" ? "Switch to dark theme" : "Switch to light theme"; b.innerHTML = svg(t === "light" ? "moon" : "sun"); b.setAttribute("aria-label", l); b.title = l; } },
    toggle() { const t = theme.get() === "light" ? "dark" : "light"; try { localStorage.setItem("scrubline.theme", t); } catch {} theme.apply(); tell({ event: "theme", theme: t }); },
  };

  // ---------------------------------------------------------------- review rounds, from the branch's commits (as the studio's Versions do)
  // Each checkpoint (a commit that isn't one of Scrubline's own "Scrubline: …" data commits) closes a round; what
  // came after the last checkpoint is the round in progress. No extra API call: this reuses the frame's `commits` read.
  const isCheckpoint = (c) => !/^Scrubline( studio)?: /.test(c.subject || "");
  const isClaude = (c) => isCheckpoint(c) || /^Scrubline: (Claude is reviewing|Claude is working on |plan \d+ unit|couldn't finish |reply to comment \S+ \()/.test(c.subject || "") || /^Scrubline: .+ \((fixes comments? [^)]+|unit [^)]+)\)$/.test(c.subject || "");
  function rounds() {
    const list = (G.commits || []).slice().reverse(), out = []; let cur = [];
    for (const c of list) { cur.push(c); if (isCheckpoint(c)) { out.push({ n: out.length + 1, cp: c, at: c.date, n_commits: cur.length }); cur = []; } }
    if (cur.length || !out.length) out.push({ n: out.length + 1, cp: null, at: cur.length ? cur[cur.length - 1].date : null, n_commits: cur.length });
    return out;
  }
  const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; if (!isFinite(s)) return ""; return s < 60 ? Math.max(0, Math.round(s)) + " s ago" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
  function renderRound() {
    const b = $("b-round"), m = $("b-round-menu"); if (!b) return;
    if (G.mode !== "studio" || !G.commits) { b.hidden = true; return; }
    const rs = rounds(), cur = rs[rs.length - 1];
    b.hidden = false; b.innerHTML = `Review round ${cur.n}${svg("down")}`;
    m.innerHTML = rs.slice().reverse().map((r) => `<button type="button" role="menuitem" data-round="${r.n}"${r === cur ? ' aria-current="true"' : ""}><b>Round ${r.n}${r === cur ? " · now" : ""}</b><span>${esc(r.at ? ago(r.at) : "")}</span><span>${esc(r.cp ? r.cp.subject : r.n_commits ? `${r.n_commits} change${r.n_commits === 1 ? "" : "s"} so far` : "Nothing yet")}</span></button>`).join("")
      + `<button type="button" role="menuitem" data-round="0"><b>Main version</b><span></span><span>Where round 1 started${G.defaultBranch ? " · " + esc(G.defaultBranch) : ""}</span></button>`;
  }

  // ---------------------------------------------------------------- the bar: crumbs, live state, save state, theme, Details, Share, account
  function renderBar() {
    const a = auth.get(), studio = G.mode === "studio" && !!OWNER;
    document.body.classList.toggle("b-studio", studio);
    $("b-crumbs").hidden = !studio; $("b-back").hidden = !studio;
    $("b-back").setAttribute("href", dashboardLink());
    $("b-home").setAttribute("href", dashboardLink());
    $("b-project").textContent = studio ? (PROJECT ? PROJECT.split("/").pop() : NAME) : "";
    $("b-project").setAttribute("href", dashboardLink() + `#repo=${encodeURIComponent(OWNER + "/" + NAME)}`);
    $("b-project").title = studio ? `Other projects in ${OWNER}/${NAME}` : "";
    $("b-repo").innerHTML = "";
    $("b-details").innerHTML = `${svg("code")}Details`; $("b-export").innerHTML = `${svg("download")}Export`; $("b-export").hidden = !studio; $("b-share").innerHTML = `${svg("link")}Share`;
    const xb = studio ? exportBlocked() : null, why = $("b-export-why");   // checked before acting: off, with the reason and the way to fix it
    $("b-export").disabled = !!xb;
    $("b-export").title = xb ? `Export needs your OK on GitHub. ${xb.why}` : "Render this version to an MP4 on GitHub Actions";
    if (xb) $("b-export").setAttribute("aria-describedby", "b-export-why"); else $("b-export").removeAttribute("aria-describedby");
    why.hidden = !xb;
    if (xb) { why.innerHTML = `${svg("alert")}<span>${xb.state === "unavailable" ? "Not available" : "Needs approval"}</span>`; why.href = permsLink(OWNER); why.title = xb.why; why.setAttribute("aria-label", `Export needs approval: ${xb.why} Open Permissions.`); }
    theme.apply(); renderRound();
    const acct = $("b-account");
    acct.replaceChildren();
    if (G.login) {
      if (G.avatar) { const img = document.createElement("img"); img.className = "b-avatar"; img.alt = ""; img.src = G.avatar; img.referrerPolicy = "no-referrer"; acct.appendChild(img); }
      if (G.mode === "dashboard") {                                         // Home: the avatar and a chevron (the name is in the label)
        if (!G.avatar) { const s = document.createElement("span"); s.className = "b-initials"; s.textContent = G.login.slice(0, 2).toUpperCase(); acct.appendChild(s); }
        acct.insertAdjacentHTML("beforeend", '<svg class="b-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>');
      } else {                                                              // the studio: the avatar (the login is for screen readers)
        if (!G.avatar) { const s = document.createElement("span"); s.className = "b-initials"; s.textContent = G.login.slice(0, 2).toUpperCase(); acct.appendChild(s); }
        const t = document.createElement("span"); t.className = "b-vh"; t.textContent = "@" + G.login; acct.appendChild(t);
      }
    } else acct.textContent = a ? "Signed in" : "Sign in";
    acct.classList.toggle("b-account--me", !!G.login && G.mode !== "dashboard");
    acct.title = G.login ? `Signed in to GitHub as @${G.login}` : "Sign in to GitHub";
    if (G.login) acct.setAttribute("aria-label", `Account: ${G.name ? G.name + ", " : ""}@${G.login}`); else acct.removeAttribute("aria-label");
    renderAccess();
  }
  const rateLow = () => rate.remaining !== null && rate.limit && rate.remaining <= (G.login ? 50 : 5) && Date.now() < rate.reset;
  function renderLive() {
    const el = $("b-live"); if (!el) return;
    const rf = $("b-refresh");
    if (G.mode !== "studio") {
      rf.innerHTML = svg("refresh"); rf.classList.add("b-icon"); rf.setAttribute("aria-label", "Refresh");
      if (rateLow()) { el.className = "b-live off"; el.textContent = `GitHub rate limit: ${rate.remaining} left until ${clock(rate.reset)}. Lists may be out of date.${G.login ? "" : " Sign in for a higher limit."}`; return; }
      el.className = "b-live anon"; el.textContent = ""; return;
    }
    rf.textContent = "Check now"; rf.classList.remove("b-icon"); rf.removeAttribute("aria-label"); rf.hidden = !!G.login && !rateLow();
    const set = (cls, text, title) => { el.className = "b-live " + cls; el.textContent = text; el.title = title || ""; };
    if (rateLow()) set("off", `Updates paused until ${clock(rate.reset)}`, `GitHub's limit: ${rate.remaining} requests left until ${clock(rate.reset)}.`);
    else if (offline() || (!live && G.login)) set("off", "Offline", "GitHub can't be reached right now.");
    else if (!G.login) set("off", "Sign in for live updates", "Not signed in: the studio checks for new versions when you come back to this tab, or press Check now.");
    else { const c = (G.commits || [])[0]; const recent = c && c.sha === G.head && isClaude(c) && Date.now() - new Date(c.date) < 120000;
      set("", recent ? `Live · updated by Claude ${ago(c.date)}` : "Live", "Follows the branch on GitHub"); }
    renderBanner();
  }
  /** One banner under the bar for the session's state: 9.1 updates paused, 9.3 offline / couldn't save. (9.2 is #b-install.) */
  function renderBanner() {
    const el = $("b-banner"); if (!el) return;
    let b = null;
    if (G.mode === "studio" && G.frame) {
      const n = pendingCount();
      if (saveError && !openConflicts().length && n) b = offline()
        ? { cls: "conflict", ic: "offline", title: `You’re offline. ${n} change${n === 1 ? "" : "s"} couldn’t be saved.`, text: "They’re kept in this browser, so closing the tab loses nothing. We’ll try again when you’re back online.", b1: ["b-bn-retry", "Retry now"] }
        : { cls: "conflict", ic: "alert", title: `${n} change${n === 1 ? "" : "s"} couldn’t be saved.`, text: `${String(saveError).replace(/:\s*[{[].*$/s, ".")} They’re kept in this browser, so closing the tab loses nothing.`, b1: ["b-bn-retry", "Retry now"] };
      else if (rateLow()) b = { cls: "", ic: "clock", title: `Updates paused until ${clock(rate.reset)}.`,
        text: G.login ? "GitHub's request limit for your sign-in is used up until then. You can still watch and scrub." : "You’re not signed in, so GitHub only lets us check for new versions 60 times an hour. You can still watch and scrub.",
        b2: ["b-bn-check", "Check now"], b1: G.login ? null : ["b-bn-signin", "Sign in with GitHub"] };
    }
    el.hidden = !b; if (!b) { el.replaceChildren(); return; }
    el.className = "b-banner" + (b.cls ? " b-banner--" + b.cls : "");
    el.innerHTML = `${svg(b.ic)}<span><b>${esc(b.title)}</b> <span class="b-dim">${esc(b.text)}</span></span><span class="b-banner__actions">${b.b2 ? `<button class="b-btn" type="button" id="${b.b2[0]}">${esc(b.b2[1])}</button>` : ""}${b.b1 ? `<button class="b-btn b-primary" type="button" id="${b.b1[0]}">${esc(b.b1[1])}</button>` : ""}</span>`;
    const on = (id, f) => { const x = $(id); if (x) x.addEventListener("click", f); };
    on("b-bn-retry", () => { saveError = null; G.offline = false; flush("retry"); });
    on("b-bn-check", () => poll(true));
    on("b-bn-signin", () => goSignIn());
  }
  /** What this sign-in may do in the studio, told to the frame (narrow: two booleans, the login and a sentence). */
  function renderAccess() {
    if (G.mode !== "studio" || !G.frame) return;
    const acc = { event: "access", ...accessNow() };
    const k = JSON.stringify(acc); if (k === G.accessSent) return; G.accessSent = k; tell(acc);
  }
  const accessNow = () => { const x = exportBlocked();
    return { comment: !!G.login && !G.readOnly, edit: !!G.login && !G.readOnly, restore: canRestore(), why: !G.login ? "Sign in to comment and edit" : G.readOnly || "", login: G.login || null,
      export: !x, exportWhy: x ? x.why : "" }; };

  // ---------------------------------------------------------------- permissions, checked before acting (hosted/permissions.js)
  // In a studio signed in with the App: the installation on this repository's owner, read once per tab session (2 calls,
  // shared with the dashboard), so Export is off, with the reason and a link to the Permissions
  // panel, before anyone starts them. Coming back to the tab while something's missing checks again (at most every 5 s).
  G.perm = null;
  /** A feature this repository's installation can't do yet ({ why, state }), or null (it can, or it isn't known). */
  function blockedBy(id) {
    const f = PM && G.perm ? PM.feature(G.perm, id) : null;
    return f && !f.ok ? f : null;
  }
  let permAt = 0, permWhy = null;
  async function checkPerms(fresh) {
    if (!perms || !G.login || (auth.get() || {}).kind !== "app" || G.mode !== "studio") return;
    if (fresh && Date.now() - permAt < 5000) return;
    permAt = Date.now();
    const was = ["edit", "export"].filter((id) => blockedBy(id));
    try { G.perm = PM.forAccount(await perms.load({ fresh }), OWNER); } catch { return; }
    const edit = blockedBy("edit");
    if (edit && !G.readOnly) { G.readOnly = permWhy = `Scrubline can’t save to ${OWNER}/${NAME} yet: ${edit.why}`; }
    else if (!edit && permWhy && G.readOnly === permWhy) { G.readOnly = null; permWhy = null; }
    const fixed = was.filter((id) => !blockedBy(id));
    if (fixed.length) toast(`Permissions updated. ${fixed.map((id) => PM.FEATURES.find((f) => f.id === id).name).join(", ")} ${fixed.length === 1 ? "works" : "work"} now.`);
    renderBar(); renderSave(); renderAccess();
  }
  /** Export, as far as the bar can tell: Workflows alone is only needed to add the workflow, so the panel decides that one. */
  const exportBlocked = () => { const f = blockedBy("export"); return f && !(f.missing.length && f.missing.every((m) => m.key === "workflows")) ? f : null; };
  const permsMissing = () => ["edit", "export"].some((id) => blockedBy(id));
  function toast(text) { if (rec) return; const t = $("b-toast"); t.textContent = text; t.hidden = false; clearTimeout(G.toastT); G.toastT = setTimeout(() => { t.hidden = true; }, 4000); }
  async function share() {
    const link = location.origin + studioLink(`${OWNER}/${NAME}`, BRANCH, PROJECT).replace(/&(scenes|api|raw|oauth|poll|anon)=[^&]*/g, LOCAL ? "$&" : "");
    try { await navigator.clipboard.writeText(link); toast("Link copied. Anyone who can read this repository on GitHub can open it; commenting needs write access."); }
    catch { toast("Copy this link: " + link); }
  }
  // After installing the App, GitHub sends people to /auth/callback.html with no state; callback.js brings them back
  // to the page saved here (this origin only) with ?installed=1.
  const IK = "scrubline.installReturn";
  function needsInstall(show) {
    const n = $("b-install"); if (!n) return;
    if (show && G.frame) { G.readOnly = `Scrubline can't save to ${OWNER}/${NAME} with your sign-in yet.`; renderSave(); renderAccess(); }
    n.hidden = !(show && C.appSlug);
    if (show && C.appSlug) { try { localStorage.setItem(IK, location.href); } catch {} $("b-installed").hidden = true; }
    if (!C.appSlug) return;
    const href = `https://github.com/apps/${esc(C.appSlug)}/installations/new`;
    n.innerHTML = G.frame
      ? `${svg("lock")}<span><b>You can watch, but not comment yet.</b> <span class="b-dim">Scrubline needs permission to save comments in ${esc(OWNER)}/${esc(NAME)}. It takes about 30 seconds on GitHub, and you’ll come straight back here.</span><span class="b-why" id="b-why" hidden> Scrubline signs in as you, but GitHub only lets the Scrubline app write to repositories it's installed on. It writes two files on this branch: the comments and the studio edits.</span></span>
        <span class="b-banner__actions"><button class="b-btn" type="button" id="b-why-btn" aria-expanded="false">Why is this needed?</button><a class="b-btn b-primary" href="${href}" target="_blank" rel="noopener noreferrer">Give access on GitHub</a></span>`
      : `${svg("lock")}<span>Scrubline can't reach ${esc(OWNER)}/${esc(NAME)} with your sign-in. <a href="${href}" target="_blank" rel="noopener noreferrer">Install the Scrubline app on it</a>, then reload.</span>`;
    const w = $("b-why-btn"); if (w) w.addEventListener("click", () => { const y = $("b-why"); y.hidden = !y.hidden; w.setAttribute("aria-expanded", String(!y.hidden)); });
  }
  function openMenu() {
    const m = $("b-menu"), a = auth.get(); m.hidden = false;
    // signed in: say who, and offer Sign out (pressing "Sign in with GitHub" again used to look like it did nothing)
    $("b-who").hidden = !a;
    $("b-who").textContent = a ? (G.login ? `Signed in as @${G.login}` : "Signed in") + (a.kind === "pat" ? " with a pasted token." : " with GitHub.") : "";
    $("b-signin").hidden = !!a;
    $("b-signout").hidden = !a;
    $("b-github").hidden = !C.clientId;
    $("b-patnote").hidden = !!C.clientId;
    $("b-perms").hidden = !a; $("b-perms").href = permsLink();
  }
  /** Check a pasted token with GitHub and keep it. Returns an error message, or nothing (and reloads). */
  async function savePat(t, next) {
    t = String(t || "").trim(); if (!t) return "Paste a token first.";
    const r = await fetch(API + "/user", { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json" }, cache: "no-store", credentials: "omit" }).catch(() => null);
    if (!r || !r.ok) return "GitHub didn't accept that token.";
    auth.set({ kind: "pat", access: t }); if (typeof next === "string" && next) location.replace(next); else location.reload(); return "";
  }
  /** Where to go after signing in from the 1.2 page: the studio (or page) that sent you there, same origin only. */
  const NEXT = "scrubline.next";
  function nextURL() { try { const u = new URL(sessionStorage.getItem(NEXT) || ""); return u.origin === location.origin ? u.href : null; } catch { return null; } }
  /** Signed out in a studio: the designed sign-in page (1.2), then back here. */
  function goSignIn(token) { try { sessionStorage.setItem(NEXT, location.href); } catch {} // keep the page's other query parameters (localhost test overrides), drop the session's own
    const q = new URLSearchParams(location.search); for (const k of ["repo", "branch", "project", "format", "t"]) q.delete(k);
    location.assign("/" + (q.toString() ? "?" + q : "") + "#" + (token ? "signin-token" : "signin")); }
  async function signInWithGitHub(back) {
    const rand = (n) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const state = rand(16), verifier = rand(48);
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const redirect = location.origin + "/auth/callback.html";
    // api: where the callback page checks who signed in (only ever api.github.com, except in a localhost test)
    sessionStorage.setItem("scrubline.oauth", JSON.stringify({ state, verifier, redirect, back: (typeof back === "string" && back) || location.href, api: API }));
    const q = new URLSearchParams({ client_id: C.clientId, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: "S256" });
    location.assign(`${OAUTH}/login/oauth/authorize?${q}`);
  }
  function wireBar() {
    $("b-account").addEventListener("click", () => (!auth.get() && G.mode === "studio" ? goSignIn() : $("b-menu").hidden ? openMenu() : ($("b-menu").hidden = true)));
    $("b-refresh").addEventListener("click", () => (G.mode === "studio" ? poll(true) : G.onRefresh && G.onRefresh()));
    $("b-github").addEventListener("click", () => signInWithGitHub());
    $("b-cancel").addEventListener("click", () => ($("b-menu").hidden = true));
    $("b-perms").addEventListener("click", () => { $("b-menu").hidden = true; });
    const permWake = () => { if (!document.hidden && G.mode === "studio" && permsMissing()) checkPerms(true); };   // back from approving on GitHub
    document.addEventListener("visibilitychange", permWake); window.addEventListener("focus", permWake);
    $("b-signout").addEventListener("click", async () => {
      if (draft && (await flush("signout")) !== "saved" && draft && !confirm("Your studio edits couldn't be saved yet. Sign out anyway? They stay in this browser as a draft.")) return;
      auth.clear(); location.reload();
    });
    $("b-savenow").addEventListener("click", () => { if (openConflicts().length && G.decideLater) return showConflicts(openConflicts()); saveError = null; G.offline = false; flush("now"); });
    $("b-theme").addEventListener("click", theme.toggle);
    $("b-details").addEventListener("click", () => tell({ event: "details" }));
    $("b-mode").addEventListener("click", (e) => { const b = e.target.closest("[data-mode]"); if (!b) return; showMode(b.dataset.mode); tell({ event: "mode", mode: b.dataset.mode }); });
    $("b-share").addEventListener("click", share);
    $("b-export").addEventListener("click", () => openExport({}));
    $("b-round").addEventListener("click", (e) => { e.stopPropagation(); const m = $("b-round-menu"); m.hidden = !m.hidden; $("b-round").setAttribute("aria-expanded", String(!m.hidden)); });
    $("b-round-menu").addEventListener("click", (e) => { const b = e.target.closest("[data-round]"); if (!b) return; $("b-round-menu").hidden = true; tell({ event: "versions", round: +b.dataset.round }); });
    document.addEventListener("click", (e) => { if (!e.target.closest(".b-menuwrap")) $("b-round-menu").hidden = true; });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { $("b-round-menu").hidden = true; if (!$("b-conflicts").hidden) { G.decideLater = true; $("b-conflicts").hidden = true; renderSave(); } } });
    window.addEventListener("online", () => { if (saveError && draft) { saveError = null; G.offline = false; flush("online"); } renderLive(); });
    window.addEventListener("offline", renderLive);
    setInterval(() => { if (G.mode === "studio" && G.login) renderLive(); }, 1000);
    $("b-back").addEventListener("click", async (e) => {                   // switching to another project: save first
      if (!draft) return;
      e.preventDefault(); await flush("leave"); location.assign($("b-back").href);
    });
    setInterval(() => { if ((draft || saving) && !openConflicts().length) renderSave(); }, 1000);
    // leaving: try to save. Hidden tab: a normal save. Closing: one keepalive PUT against the last known tip (if that
    // fails, e.g. the branch moved, the draft is still here next time).
    document.addEventListener("visibilitychange", () => { if (document.hidden && draft && !openConflicts().length) flush("hidden"); });
    window.addEventListener("pagehide", () => {
      if (!draft || saving || openConflicts().length) return;
      const a = auth.get(); if (!a || !a.access || (a.expiresAt && Date.now() > a.expiresAt - 60000)) return;
      const value = resolved(), changes = M().diffOverrides(draft.base, value); if (!changes.length) return;
      try {
        fetch(`${API}${R()}/contents/${enc(DATA.overrides())}`, { method: "PUT", keepalive: true, credentials: "omit", referrerPolicy: "no-referrer",
          headers: { Authorization: "Bearer " + a.access, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
          body: JSON.stringify({ message: commitMessage(changes), branch: BRANCH, content: b64(JSON.stringify(value, null, 2) + "\n"), ...(draft.baseSha ? { sha: draft.baseSha } : {}) }) });
      } catch {}
    });
    $("b-save").addEventListener("click", async () => { const m = await savePat($("b-pat").value); if (m) $("b-msg").textContent = m; });
  }

  // ---------------------------------------------------------------- start
  const fail = (html) => { $("b-main").innerHTML = `<div class="b-note">${html}</div>`; };
  /** Back from installing the App (callback.js added ?installed=1, and &signin=1 when nobody was signed in). */
  function installReturn() {
    const installed = qs.get("installed") === "1", signin = qs.get("signin") === "1";
    if (!installed && !signin) return false;
    const startSignIn = signin && !auth.get() && !!C.clientId;
    const u = new URL(location.href); u.searchParams.delete("signin");
    if (!startSignIn) { u.searchParams.delete("installed"); u.searchParams.delete("installation"); }   // kept through a sign-in, so Home can still say so
    history.replaceState(null, "", u.href);                                 // a reload doesn't repeat this
    try { localStorage.removeItem(IK); } catch {}
    if (installed && !startSignIn) {
      G.installed = true; G.installation = /^\d{1,20}$/.test(qs.get("installation") || "") ? qs.get("installation") : null;
      $("b-installed").hidden = !OWNER; $("b-installed").textContent = "Scrubline app installed. Checking access…";   // Home shows its own banner
      try { for (const k of Object.keys(sessionStorage)) if (k.startsWith("scrubline.dash.")) sessionStorage.removeItem(k); } catch {}   // the dashboard's lists may now be missing repos
    }
    if (signin && !auth.get()) {                                           // a fresh sign-in, with state and PKCE (the install code is never used)
      if (C.clientId) { signInWithGitHub(); return true; }
      openMenu();
    }
    return false;
  }
  const installedOk = () => { const n = $("b-installed"); if (n && !n.hidden) { n.textContent = "Scrubline app installed."; setTimeout(() => { n.hidden = true; }, 8000); } };
  async function whoami() {
    if (!(await token())) return;
    const u = await ghJSON("/user").catch(() => ({}));
    G.login = typeof u.login === "string" ? u.login : null;
    G.name = typeof u.name === "string" && u.name.trim() ? u.name.trim().slice(0, 100) : null;
    G.avatar = typeof u.avatar_url === "string" && u.avatar_url.startsWith("https://avatars.githubusercontent.com/") ? u.avatar_url : null;
  }
  async function start() {
    if (!OWNER) G.mode = "dashboard";
    wireBar(); renderBar(); renderLive();
    if (installReturn()) return;
    if (!SCENES) return fail("This page only runs on the Scrubline studio's own domain.");
    await whoami(); renderBar();
    if (!OWNER) {
      if (!window.ScrublineDashboard) return fail("The dashboard didn't load. Reload the page.");
      return window.ScrublineDashboard.start({ C, LOCAL, API, RAW, OAUTH, G, $, esc, enc, gh, ghJSON, token, auth, rate, clock, renderBar, renderLive,
        signInWithGitHub, savePat, nextURL, recent, studioLink, fail, perms, PM, appInstallURL: C.appSlug ? `https://github.com/apps/${encodeURIComponent(C.appSlug)}/installations/new` : null });
    }
    if (!linkOk) return fail("This link's repo, branch or project isn't valid.");
    let info;
    try { info = await ghJSON(R()); }
    catch (e) {
      if (e.status === 404 || e.status === 401 || e.status === 403) { openMenu(); needsInstall(!!auth.get()); return fail(auth.get() ? `Your sign-in can't see <b>${esc(OWNER)}/${esc(NAME)}</b>.` : `<b>${esc(OWNER)}/${esc(NAME)}</b> isn't public (or doesn't exist). Sign in with an account that can read it.`); }
      return fail(esc(e.message));
    }
    G.defaultBranch = info.default_branch; G.private = !!info.private; BRANCH ||= info.default_branch;
    needsInstall(false); installedOk();
    renderBar(); renderLive();
    try { const h = await headSha(); G.head = h.sha; etag = h.etag; lastPoll = Date.now(); } catch (e) { return fail(esc(e.message)); }
    if (!qs.has("project")) {                                               // find the project: a folder with index.html + compositions/
      const paths = (await tree(G.head)).map((e) => e.p);
      const cands = paths.filter((p) => /(^|\/)index\.html$/.test(p)).map((p) => p.replace(/\/?index\.html$/, ""))
        .filter((d) => paths.some((p) => p.startsWith((d ? d + "/" : "") + "compositions/"))).sort((a, b) => a.split("/").length - b.split("/").length);
      PROJECT = cands[0] ?? ""; renderBar();
    }
    const f = document.createElement("iframe");
    f.id = "b-frame"; f.title = "Scrubline studio";
    f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox");
    f.setAttribute("allow", "autoplay; fullscreen");
    f.referrerPolicy = "no-referrer";
    // the studio page's own parameters: a format and a time from the link (validated), and the test-only broker origin
    const fq = new URLSearchParams();
    if (T.scenes) fq.set("broker", location.origin);
    if (/^[\w-]{1,60}$/.test(qs.get("format") || "")) fq.set("format", qs.get("format"));
    if (/^\d{1,5}(\.\d{1,3})?$/.test(qs.get("t") || "")) fq.set("t", qs.get("t"));
    f.src = `${SCENES}/scenes/${fq.toString() ? "?" + fq : ""}`;
    draft = loadDraft(); if (draft) { renderSave(); schedule(); }          // edits left from an earlier visit: shown as unsaved
    $("b-main").replaceChildren(f); G.frame = f;
    recent.add(`${OWNER}/${NAME}`, BRANCH, PROJECT);
    renderSave(); renderAccess();
    if (info.permissions && info.permissions.push === false && G.login) { G.readOnly = `Your GitHub account can read ${OWNER}/${NAME} but not write to it.`; renderSave(); renderAccess(); }
    startLive();
    checkPerms(false);
    window.__scrublineBroker = { calls: () => G.calls, head: () => G.head, rate: () => ({ ...rate }) };   // read-only, for tests and debugging
  }
  // after every deferred script (hosted/dashboard.js) has run
  const go = () => start().catch((e) => { console.error(e); fail("Could not open the project: " + esc(e.message)); });
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", go) : go();
})();
