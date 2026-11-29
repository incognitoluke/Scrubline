// Scrubline hosted studio: the GitHub adapter. It stands in for the local server (src/studio.mjs), so the studio runs
// from a static host and works on the session branch on GitHub: no checkout, no terminal.
//
//   <studio>/?repo=<owner>/<name>&branch=<branch>&project=<folder in the repo>
//
// - The page's <base> points at gh/<owner>/<name>/<commit>/<project>/, which the service worker (sw.js) serves from GitHub.
// - project, assets, overrides, comments and git are computed here from the commit's tree and files, with the same
//   rules as the server. Comments, replies and studio edits are commits on the branch (contents API).
// - Live: polls the branch head; data-only changes refresh in place, anything else reloads on the new commit.
// - Token: a fine-grained personal access token (Contents: read and write), kept in this browser only.
// See docs/github-mode.md.
(() => {
  const qs = new URLSearchParams(location.search);
  const HERE = location.href.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const API = ((LOCAL && qs.get("api")) || "https://api.github.com").replace(/\/$/, "");   // api= only for local tests: never send the token elsewhere
  const [OWNER, NAME] = (qs.get("repo") || "").split("/");
  let BRANCH = qs.get("branch") || "", PROJECT = (qs.get("project") || "").replace(/^\/+|\/+$/g, "").replace(/^\.$/, "");
  const TK = "scrubline.ghtoken";
  const token = () => { try { return localStorage.getItem(TK) || ""; } catch { return ""; } };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
  const R = () => `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(NAME)}`;
  const inProject = (f) => (PROJECT ? PROJECT + "/" + f : f);
  const G = { sha: null, defaultBranch: null, paths: new Map(), login: null, base: null };

  // ------------------------------------------------------------ GitHub REST
  function gh(p, { method = "GET", body, accept = "application/vnd.github+json", etag } = {}) {
    const h = { Accept: accept, "X-GitHub-Api-Version": "2022-11-28" };
    if (token()) h.Authorization = "Bearer " + token();
    if (body) h["Content-Type"] = "application/json";
    if (etag) h["If-None-Match"] = etag;
    return fetch(API + p, { method, headers: h, body: body && JSON.stringify(body), cache: "no-store" });
  }
  async function ghJSON(p, o) {
    const r = await gh(p, o);
    if (!r.ok) { const e = new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`); e.status = r.status; throw e; }
    return r.json();
  }
  const b64 = (s) => { const u = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(out); };
  const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
  async function headSha() {
    const r = await gh(`${R()}/commits/${enc(BRANCH)}`, { accept: "application/vnd.github.sha" });
    if (r.status === 404 || r.status === 422) throw new Error(`There's no branch ${BRANCH} in ${OWNER}/${NAME} (yet). If Claude just started the session, it may not be pushed: ask it to run scrubline_checkpoint.`);
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return (await r.text()).trim();
  }

  /** A JSON file on the branch tip (not the loaded commit: comments move faster than the film). */
  async function readJSON(p, dflt) {
    const r = await gh(`${R()}/contents/${enc(p)}?ref=${encodeURIComponent(BRANCH)}`);
    if (r.status === 404) return { sha: null, value: dflt };
    if (!r.ok) throw new Error(`GitHub ${r.status} reading ${p}`);
    const j = await r.json();
    try { return { sha: j.sha, value: JSON.parse(unb64(j.content)) }; } catch { return { sha: j.sha, value: dflt }; }
  }
  /** Read, change, commit; if the branch moved meanwhile (409/422), read again and redo the change. */
  async function updateJSON(p, dflt, change, message) {
    if (!token()) { signIn(true); throw new Error("Sign in with a GitHub token to save comments and edits."); }
    for (let i = 0; i < 4; i++) {
      const { sha, value } = await readJSON(p, dflt);
      const out = change(value);
      const r = await gh(`${R()}/contents/${enc(p)}`, { method: "PUT", body: { message, branch: BRANCH, content: b64(JSON.stringify(out.value, null, 2) + "\n"), ...(sha ? { sha } : {}) } });
      if (r.ok) return out.result;
      if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`);
    }
    throw new Error("The branch kept changing; try again.");
  }
  const rid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");

  // ------------------------------------------------------------ the server's API, computed from the commit
  const fetchText = async (p) => { const r = await fetch(p); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); };
  async function formats() {
    const pre = PROJECT ? PROJECT + "/" : "", dirs = new Set([""]);
    for (const p of G.paths.keys()) if (p.startsWith(pre)) { const m = p.slice(pre.length).match(/^([^/.][^/]*)\/index\.html$/); if (m && m[1] !== "node_modules" && m[1] !== "dist") dirs.add(m[1] + "/"); }
    const out = [];
    for (const b of [...dirs].sort()) {
      if (!G.paths.has(pre + b + "index.html")) continue;
      const h = await fetchText(b + "index.html");
      const m = h.match(/data-composition-id="main"[^>]*?data-duration="([\d.]+)"[^>]*?data-width="(\d+)"[^>]*?data-height="(\d+)"/);
      if (!m) continue;
      const scenes = [...h.matchAll(/data-composition-id="([\w-]+)" data-composition-src="([^"]+)" data-start="([\d.]+)" data-duration="([\d.]+)"/g)]
        .map((s) => ({ cid: s[1], src: s[2], start: +s[3], dur: +s[4] }));
      const w = +m[2], hgt = +m[3];
      out.push({ id: b ? b.replace(/\/$/, "") : (w >= hgt ? "landscape" : "portrait"), base: b, width: w, height: hgt, duration: +m[1], scenes });
    }
    if (!out.length) throw new Error(`No Hyperframes project at ${OWNER}/${NAME}/${PROJECT || "(root)"} on ${BRANCH} (no index.html with data-composition-id="main"). Check the project= in the link.`);
    return out;
  }
  async function assets() {
    const used = new Map();
    for (const fm of await formats()) for (const s of fm.scenes) {
      let h = ""; try { h = await fetchText(fm.base + s.src); } catch { continue; }
      for (const m of h.matchAll(/(assets\/[^"')\s]+\.(?:jpg|jpeg|png|webp|gif|svg|mp4|webm|mov|mp3|wav|glb))/g)) { if (!used.has(m[1])) used.set(m[1], new Set()); used.get(m[1]).add(s.cid); }
    }
    const out = new Map();
    for (const [p, sc] of used) {
      const seq = p.match(/^(.*\/)f\d{2,}\.(jpg|png|webp)$/), key = seq ? seq[1] : p;
      const e = out.get(key) || { path: p, size: 0, scenes: new Set(), frames: 0, sequence: !!seq };
      e.size += G.paths.get(inProject(p)) || 0; e.frames += 1; sc.forEach((x) => e.scenes.add(x)); if (seq && p < e.path) e.path = p;
      out.set(key, e);
    }
    return [...out.values()].map((e) => ({ path: e.path, size: e.size, scenes: [...e.scenes].sort(), ...(e.sequence ? { sequence: e.frames } : {}) })).sort((a, b) => a.path.localeCompare(b.path));
  }
  async function gitState() {
    const base = BRANCH === G.defaultBranch ? null : G.defaultBranch;
    const list = base ? (await ghJSON(`${R()}/compare/${enc(base)}...${enc(BRANCH)}`)).commits.slice().reverse().slice(0, 50)
                      : await ghJSON(`${R()}/commits?sha=${encodeURIComponent(BRANCH)}&per_page=20`);
    const url = `https://github.com/${OWNER}/${NAME}`;
    const commits = list.map((c) => ({ sha: c.sha, short: c.sha.slice(0, 7), subject: c.commit.message.split("\n")[0], author: c.commit.author?.name || c.author?.login || "",
                                      date: c.commit.committer?.date || c.commit.author?.date, url: c.html_url || `${url}/commit/${c.sha}` }));
    return { hosted: true, root: null, name: `${OWNER}/${NAME}`, github: { owner: OWNER, name: NAME, url }, remote: url, branch: BRANCH, base,
      head: { sha: G.sha, short: G.sha.slice(0, 7), subject: commits.find((c) => c.sha === G.sha)?.subject || "" }, commits, changes: [],
      upstream: "origin/" + BRANCH, ahead: 0, behind: 0, project: PROJECT || ".",
      links: { branch: `${url}/tree/${enc(BRANCH)}`, compare: base ? `${url}/compare/${enc(base)}...${enc(BRANCH)}` : null } };
  }
  const OV0 = { text: {}, styles: {}, tokens: {}, timing: {} };
  async function api(p, o = {}) {
    const m = (o.method || "GET").toUpperCase(), v = o.body ? JSON.parse(o.body) : {};
    if (p === "project") return { name: PROJECT ? PROJECT.split("/").pop() : NAME, formats: await formats() };
    if (p === "session") return { project: PROJECT || ".", repo: `${OWNER}/${NAME}`, base: G.defaultBranch, git: true, hosted: true };
    if (p === "assets") return assets();
    if (p === "git") return gitState();
    if (p === "overrides" && m === "GET") return (await readJSON(inProject("overrides.json"), OV0)).value;
    if (p === "overrides" && m === "PUT") return updateJSON(inProject("overrides.json"), OV0,
      () => ({ value: { text: v.text || {}, styles: v.styles || {}, tokens: v.tokens || {}, timing: v.timing || {} }, result: { ok: true } }), "Scrubline studio: edit overrides");
    const CF = inProject(".scrubline/comments.json");
    if (p === "comments" && m === "GET") return (await readJSON(CF, [])).value;
    if (p === "comments" && m === "POST") {
      const c = { id: rid(), t: +v.t, format: v.format, scene: v.scene, x: v.x, y: v.y, target: v.target || null, text: String(v.text || "").slice(0, 4000),
                  author: G.login || "you", status: "open", created: new Date().toISOString(), replies: [] };
      return updateJSON(CF, [], (list) => ({ value: [...(Array.isArray(list) ? list : []), c], result: c }), `Scrubline: comment at ${(+v.t).toFixed(2)}s`);
    }
    const cm = p.match(/^comments\/([\w-]+)$/);
    if (cm && m === "PATCH") return updateJSON(CF, [], (list) => {
      const c = (Array.isArray(list) ? list : []).find((x) => x.id === cm[1]);
      if (!c) throw new Error("No such comment (it may have been removed).");
      if (v.status) c.status = v.status;
      if (v.reply) c.replies.push({ author: v.author || G.login || "you", text: String(v.reply).slice(0, 4000), at: new Date().toISOString() });
      return { value: list, result: c };
    }, `Scrubline: ${v.reply ? "reply to" : v.status === "resolved" ? "resolve" : "reopen"} comment ${cm[1]}`);
    throw new Error("Not available in the hosted studio: " + p);
  }

  // ------------------------------------------------------------ live: follow the branch head
  function live(onEvent, status) {
    const every = (LOCAL && +qs.get("poll") ? +qs.get("poll") * 1000 : token() ? 5000 : 60000);
    const el = $("scrubline-live"); el.textContent = "● live · GitHub"; el.title = `Follows ${OWNER}/${NAME} on ${BRANCH} (every ${every / 1000} s)`;
    let etag = null, head = G.sha, busy = false;
    const tick = async () => {
      if (busy || document.hidden) return; busy = true;
      try {
        const r = await gh(`${R()}/commits/${enc(BRANCH)}`, { accept: "application/vnd.github.sha", etag });
        if (r.status === 304) return status(true);
        if (!r.ok) return status(false);
        etag = r.headers.get("ETag"); const now = (await r.text()).trim(); status(true);
        if (!now || now === head) return;
        const cmp = await ghJSON(`${R()}/compare/${head}...${now}`).catch(() => null);
        head = now;
        if (!cmp || cmp.status === "diverged" || cmp.status === "behind" || !Array.isArray(cmp.files)) return onEvent({ type: "reload" });
        const pre = PROJECT ? PROJECT + "/" : "";
        const rel = cmp.files.map((f) => f.filename).filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length));
        const data = rel.filter((f) => f === "overrides.json" || f === ".scrubline/comments.json");
        if (rel.length > data.length) return onEvent({ type: "reload" });   // the film changed: load the new commit
        G.sha = now;
        if (data.length) await onEvent({ type: "change", files: data });
        onEvent({ type: "git", git: await gitState() });
      } catch { status(false); } finally { busy = false; }
    };
    setInterval(tick, every); document.addEventListener("visibilitychange", tick);
  }

  // ------------------------------------------------------------ sign in (a token kept in this browser)
  function signIn(open) {
    let box = $("scrubline-gh-signin");
    if (!box) {
      box = document.createElement("div"); box.id = "scrubline-gh-signin"; box.className = "scrubline-gh-signin"; box.hidden = true;
      box.innerHTML = `<b>Sign in to GitHub</b>
        <p>Paste a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained token</a> with access to
        <b>${esc(OWNER)}/${esc(NAME)}</b> and <b>Contents: Read and write</b>. Comments and edits become commits on <b>${esc(BRANCH || "the branch")}</b>.
        The token stays in this browser and is only sent to GitHub.</p>
        <input type="password" id="scrubline-gh-token" placeholder="github_pat_…" autocomplete="off" spellcheck="false">
        <div class="scrubline-row"><span class="scrubline-small" id="scrubline-gh-msg"></span>
        <button class="scrubline-btn" type="button" id="scrubline-gh-out">Sign out</button>
        <button class="scrubline-btn" type="button" id="scrubline-gh-cancel">Cancel</button>
        <button class="scrubline-btn scrubline-primary" type="button" id="scrubline-gh-save">Save</button></div>`;
      document.body.appendChild(box);
      $("scrubline-gh-token").addEventListener("keydown", (e) => e.stopPropagation());
      $("scrubline-gh-cancel").addEventListener("click", () => (box.hidden = true));
      $("scrubline-gh-out").addEventListener("click", async () => { try { localStorage.removeItem(TK); } catch {} await writeConfig(); location.reload(); });
      $("scrubline-gh-save").addEventListener("click", async () => {
        const t = $("scrubline-gh-token").value.trim(); if (!t) return;
        const r = await fetch(API + "/user", { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json" } }).catch(() => null);
        if (!r || !r.ok) { $("scrubline-gh-msg").textContent = "GitHub didn't accept that token."; return; }
        try { localStorage.setItem(TK, t); } catch {} await writeConfig(); location.reload();
      });
    }
    if (open) { box.hidden = false; $("scrubline-gh-out").hidden = !token(); setTimeout(() => $("scrubline-gh-token").focus(), 0); }
  }
  function accountButton() {
    const b = document.createElement("button"); b.type = "button"; b.className = "scrubline-btn scrubline-gh-account"; b.id = "scrubline-gh-account";
    b.textContent = G.login ? "@" + G.login : "Sign in"; b.title = G.login ? "Signed in to GitHub (click to change)" : "Sign in to comment and edit";
    b.addEventListener("click", () => signIn(true));
    $("scrubline-formats").before(b);
  }
  const writeConfig = async () => (await caches.open("scrubline-config")).put(HERE + "__scrubline/config", new Response(JSON.stringify({ api: API, token: token() }), { headers: { "Content-Type": "application/json" } }));

  // ------------------------------------------------------------ start
  const fail = (msg) => { const l = $("scrubline-loading"); l.hidden = false; l.innerHTML = msg; };
  async function start() {
    if (!OWNER || !NAME) return fail(`This is the Scrubline hosted studio. Open it with a session link: <code>?repo=owner/name&amp;branch=…&amp;project=…</code> (Claude gives you one with <code>scrubline_open</code>).`);
    if (!("serviceWorker" in navigator)) return fail("This browser can't run the hosted studio (no service workers). Try a current Chrome, Edge, Firefox or Safari, outside private browsing.");
    document.querySelectorAll("link[data-scrubline-ui]").forEach((l) => l.setAttribute("href", l.href));   // pin before <base> moves
    $("scrubline-project").textContent = `${OWNER}/${NAME}`;
    let info;
    try { info = await ghJSON(R()); }
    catch (e) {
      if (e.status === 404 || e.status === 401 || e.status === 403) { signIn(true); return fail(token() ? `GitHub won't show <b>${esc(OWNER)}/${esc(NAME)}</b> to this token. Check its repository access.` : `<b>${esc(OWNER)}/${esc(NAME)}</b> isn't public (or doesn't exist). Sign in with a token that can read it.`); }
      throw e;
    }
    G.defaultBranch = info.default_branch; BRANCH ||= info.default_branch;
    if (token()) G.login = (await ghJSON("/user").catch(() => ({}))).login || null;
    accountButton(); signIn(false);
    G.sha = await headSha();
    const tree = await ghJSON(`${R()}/git/trees/${G.sha}?recursive=1`);
    for (const t of tree.tree) if (t.type === "blob") G.paths.set(t.path, t.size || 0);
    if (!qs.has("project")) {                                                // find the project: a folder with index.html + compositions/
      const cands = [...G.paths.keys()].filter((p) => /(^|\/)index\.html$/.test(p)).map((p) => p.replace(/\/?index\.html$/, ""))
        .filter((d) => [...G.paths.keys()].some((p) => p.startsWith((d ? d + "/" : "") + "compositions/"))).sort((a, b) => a.split("/").length - b.split("/").length);
      PROJECT = cands[0] ?? "";
    }
    await writeConfig();
    const reg = await navigator.serviceWorker.register(HERE + "sw.js", { scope: HERE });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      const got = await new Promise((ok) => { navigator.serviceWorker.addEventListener("controllerchange", () => ok(true), { once: true }); setTimeout(() => ok(false), 4000); });
      if (!got) { if (!sessionStorage.getItem("scrubline.swreload")) { sessionStorage.setItem("scrubline.swreload", "1"); return location.reload(); } return fail("The studio's service worker didn't start. Reload the page."); }
    }
    sessionStorage.removeItem("scrubline.swreload"); void reg;
    const base = document.createElement("base");
    base.href = `${HERE}gh/${enc(OWNER)}/${enc(NAME)}/${G.sha}/${PROJECT ? enc(PROJECT) + "/" : ""}`;
    document.head.prepend(base);
    window.SCRUBLINE_API = api; window.SCRUBLINE_LIVE = live;
    window.scrublineHosted = { owner: OWNER, name: NAME, branch: BRANCH, project: PROJECT, sha: () => G.sha };
    const s = document.createElement("script"); s.src = HERE + "app.js"; document.body.appendChild(s);
  }
  start().catch((e) => { console.error(e); fail("Could not open the project: " + esc(e.message)); });
})();
