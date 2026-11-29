// Scrubline hosted studio: the broker (docs/github-mode.md, "Two origins").
//
// This page is the link people open: https://scrubline.video/?repo=<owner>/<name>&branch=<branch>&project=<folder>
// It is the only code that ever sees the GitHub token, and it runs no project code. The studio and the project's
// scenes run in a sandboxed iframe on a second origin (the scenes origin), which asks for what it needs through a
// narrow postMessage API:
//
//   hello · tree(commit) · blob(sha) · compare(base, head) · commits · read(comments|overrides)
//   comment.add · comment.update · overrides.put
//
// The repo, branch and project are pinned from this page's own link; a message can't change them. Every message is
// checked for origin and source. Writes go only to <project>/overrides.json and <project>/.scrubline/comments.json on
// the pinned branch, are validated, author-stamped here, and rate limited.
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
      const out = change(value);
      const json = JSON.stringify(out.value, null, 2) + "\n";
      if (json.length > 2_000_000) throw err("That file would be too large.", 413);
      const r = await gh(`${R()}/contents/${enc(p)}`, { method: "PUT", body: { message, branch: BRANCH, content: b64(json), ...(sha ? { sha } : {}) } });
      if (r.ok) return out.result;
      if (r.status === 403 || r.status === 404) { needsInstall(true); throw err(`GitHub refused the save (${r.status}): your sign-in can't write to ${OWNER}/${NAME}.`, r.status); }
      if (r.status !== 409 && r.status !== 422) throw err(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`, r.status);
    }
    throw err("The branch kept changing; try again.", 409);
  }

  // ---------------------------------------------------------------- validation of what the scenes frame may send
  const str = (v, max, name, { empty = false } = {}) => { if (typeof v !== "string" || v.length > max || (!empty && !v.trim())) throw err(`Bad ${name}.`, 400); return v; };
  const num = (v, name, lo = -1e6, hi = 1e6) => { if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw err(`Bad ${name}.`, 400); return v; };
  const hex = (v, name) => { if (typeof v !== "string" || !HEX40.test(v)) throw err(`Bad ${name}.`, 400); return v; };
  function overridesValue(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw err("Bad overrides.", 400);
    const out = { text: {}, styles: {}, tokens: {}, timing: {} };
    for (const k of Object.keys(out)) {
      const b = v[k] || {};
      if (typeof b !== "object" || Array.isArray(b)) throw err("Bad overrides." + k, 400);
      for (const [key, val] of Object.entries(b)) {
        str(key, 200, "override key");
        if (k === "timing") out.timing[key] = num(val, "timing", -3600, 3600);
        else if (k === "styles") { if (!val || typeof val !== "object" || Array.isArray(val)) throw err("Bad style.", 400); out.styles[key] = {}; for (const [sk, sv] of Object.entries(val)) out.styles[key][str(sk, 60, "style")] = str(sv, 200, "style value"); }
        else out[k][key] = str(val, 4000, k, { empty: true });
      }
    }
    if (JSON.stringify(out).length > 200_000) throw err("Overrides too large.", 413);
    return out;
  }
  const rid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");

  // ---------------------------------------------------------------- the API the scenes frame may call (nothing else)
  const OPS = Object.assign(Object.create(null), {
    hello: async () => ({ owner: OWNER, name: NAME, branch: BRANCH, project: PROJECT, defaultBranch: G.defaultBranch, head: G.head,
      public: !G.private, raw: G.private ? null : RAW, login: G.login, signedIn: !!G.login, github: `https://github.com/${OWNER}/${NAME}` }),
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
      return { base, commits: list.map((c) => ({ sha: c.sha, subject: String(c.commit.message).split("\n")[0], author: c.commit.author?.name || c.author?.login || "",
        date: c.commit.committer?.date || c.commit.author?.date, url: `https://github.com/${OWNER}/${NAME}/commit/${c.sha}` })) };
    },
    read: async ({ kind }) => { if (!Object.hasOwn(DATA, kind)) throw err("Bad kind.", 400); return (await readData(kind)).value; },
    "comment.add": async (v) => {
      const c = { id: rid(), t: num(v.t, "time", 0, 1e5), format: str(v.format, 60, "format"), scene: v.scene == null ? null : str(v.scene, 120, "scene"),
                  x: num(v.x, "x"), y: num(v.y, "y"), target: v.target == null ? null : str(v.target, 200, "target"), text: str(v.text, 4000, "comment"),
                  author: G.login || "you", status: "open", created: new Date().toISOString(), replies: [] };
      return writeData("comments", (list) => ({ value: [...list, c], result: c }), `Scrubline: comment at ${c.t.toFixed(2)}s`);
    },
    "comment.update": async (v) => {
      const id = str(v.id, 40, "id"); if (!/^[\w-]+$/.test(id)) throw err("Bad id.", 400);
      if (v.status != null && v.status !== "open" && v.status !== "resolved") throw err("Bad status.", 400);
      const reply = v.reply == null ? null : str(v.reply, 4000, "reply");
      return writeData("comments", (list) => {
        const c = list.find((x) => x && x.id === id);
        if (!c) throw err("No such comment (it may have been removed).", 404);
        if (v.status) c.status = v.status;
        if (reply) (c.replies ||= []).push({ author: G.login || "you", text: reply, at: new Date().toISOString() });
        return { value: list, result: c };
      }, `Scrubline: ${reply ? "reply to" : v.status === "resolved" ? "resolve" : "reopen"} comment ${id}`);
    },
    "overrides.put": async ({ value }) => { const o = overridesValue(value); return writeData("overrides", () => ({ value: o, result: { ok: true } }), "Scrubline studio: edit overrides"); },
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
  function renderBar() {
    const a = auth.get();
    $("b-back").hidden = G.mode !== "studio" || !OWNER;
    $("b-back").setAttribute("href", dashboardLink());
    $("b-home").setAttribute("href", dashboardLink());
    $("b-repo").innerHTML = G.mode === "studio" && linkOk && OWNER ? `<a href="https://github.com/${esc(OWNER)}/${esc(NAME)}/tree/${esc(enc(BRANCH || ""))}" target="_blank" rel="noopener noreferrer">${esc(OWNER)}/${esc(NAME)}</a> <span>⎇ ${esc(BRANCH || "…")}</span>${PROJECT ? ` <span>· ${esc(PROJECT)}/</span>` : ""}` : "";
    const acct = $("b-account");
    acct.replaceChildren();
    if (G.login) {
      if (G.avatar) { const img = document.createElement("img"); img.className = "b-avatar"; img.alt = ""; img.src = G.avatar; img.referrerPolicy = "no-referrer"; acct.appendChild(img); }
      acct.appendChild(document.createTextNode("@" + G.login));
    } else acct.textContent = a ? "Signed in" : "Sign in";
    acct.title = G.login ? `Signed in to GitHub as @${G.login}` : "Sign in to GitHub";
  }
  function renderLive() {
    const el = $("b-live"); if (!el) return;
    const low = rate.remaining !== null && rate.limit && rate.remaining <= (G.login ? 50 : 5) && Date.now() < rate.reset;
    if (low) { el.className = "b-live off"; el.textContent = `GitHub rate limit: ${rate.remaining} left until ${clock(rate.reset)}. ${G.mode === "studio" ? "Updates paused." : "Lists may be out of date."}${G.login ? "" : " Sign in for a higher limit."}`; return; }
    if (G.mode !== "studio") { el.className = "b-live anon"; el.textContent = ""; return; }
    if (G.login) { el.className = live ? "b-live" : "b-live off"; el.textContent = live ? "● live" : "● offline"; return; }
    el.className = "b-live anon"; el.textContent = "Not signed in: updates when you return to this tab or press Refresh. Sign in for live updates.";
  }
  // After installing the App, GitHub sends people to /auth/callback.html with no state; callback.js brings them back
  // to the page saved here (this origin only) with ?installed=1.
  const IK = "scrubline.installReturn";
  function needsInstall(show) {
    const n = $("b-install"); if (!n) return;
    n.hidden = !(show && C.appSlug);
    if (show && C.appSlug) { try { localStorage.setItem(IK, location.href); } catch {} $("b-installed").hidden = true; }
    if (C.appSlug) n.innerHTML = `Scrubline can't reach ${esc(OWNER)}/${esc(NAME)} with your sign-in. <a href="https://github.com/apps/${esc(C.appSlug)}/installations/new" target="_blank" rel="noopener noreferrer">Install the Scrubline app on it</a>, then reload.`;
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
  }
  /** Check a pasted token with GitHub and keep it. Returns an error message, or nothing (and reloads). */
  async function savePat(t) {
    t = String(t || "").trim(); if (!t) return "Paste a token first.";
    const r = await fetch(API + "/user", { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json" }, cache: "no-store", credentials: "omit" }).catch(() => null);
    if (!r || !r.ok) return "GitHub didn't accept that token.";
    auth.set({ kind: "pat", access: t }); location.reload(); return "";
  }
  async function signInWithGitHub() {
    const rand = (n) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const state = rand(16), verifier = rand(48);
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const redirect = location.origin + "/auth/callback.html";
    sessionStorage.setItem("scrubline.oauth", JSON.stringify({ state, verifier, redirect, back: location.href }));
    const q = new URLSearchParams({ client_id: C.clientId, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: "S256" });
    location.assign(`${OAUTH}/login/oauth/authorize?${q}`);
  }
  function wireBar() {
    $("b-account").addEventListener("click", () => ($("b-menu").hidden ? openMenu() : ($("b-menu").hidden = true)));
    $("b-refresh").addEventListener("click", () => (G.mode === "studio" ? poll(true) : G.onRefresh && G.onRefresh()));
    $("b-github").addEventListener("click", signInWithGitHub);
    $("b-cancel").addEventListener("click", () => ($("b-menu").hidden = true));
    $("b-signout").addEventListener("click", () => { auth.clear(); location.reload(); });
    $("b-save").addEventListener("click", async () => { const m = await savePat($("b-pat").value); if (m) $("b-msg").textContent = m; });
  }

  // ---------------------------------------------------------------- start
  const fail = (html) => { $("b-main").innerHTML = `<div class="b-note">${html}</div>`; };
  /** Back from installing the App (callback.js added ?installed=1, and &signin=1 when nobody was signed in). */
  function installReturn() {
    const installed = qs.get("installed") === "1", signin = qs.get("signin") === "1";
    if (!installed && !signin) return false;
    const u = new URL(location.href); u.searchParams.delete("installed"); u.searchParams.delete("signin");
    history.replaceState(null, "", u.href);                                 // a reload doesn't repeat this
    try { localStorage.removeItem(IK); } catch {}
    if (installed) {
      G.installed = true; $("b-installed").hidden = false; $("b-installed").textContent = "Scrubline app installed. Checking access…";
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
      if (G.installed) installedOk();
      return window.ScrublineDashboard.start({ C, LOCAL, API, RAW, OAUTH, G, $, esc, enc, gh, ghJSON, token, auth, rate, clock, renderBar, renderLive,
        signInWithGitHub, savePat, recent, studioLink, fail, appInstallURL: C.appSlug ? `https://github.com/apps/${encodeURIComponent(C.appSlug)}/installations/new` : null });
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
    f.src = `${SCENES}/scenes/${T.scenes ? "?broker=" + encodeURIComponent(location.origin) : ""}`;
    $("b-main").replaceChildren(f); G.frame = f;
    recent.add(`${OWNER}/${NAME}`, BRANCH, PROJECT);
    startLive();
    window.__scrublineBroker = { calls: () => G.calls, head: () => G.head, rate: () => ({ ...rate }) };   // read-only, for tests and debugging
  }
  // after every deferred script (hosted/dashboard.js) has run
  const go = () => start().catch((e) => { console.error(e); fail("Could not open the project: " + esc(e.message)); });
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", go) : go();
})();
