// Scrubline hosted studio: the dashboard (docs/github-mode.md, "The dashboard").
//
// What https://scrubline.video/ shows with no session link. Broker origin only: no project code ever runs here. It
// uses the broker's own GitHub helpers (hosted/broker.js hands them to start()), so the token never leaves the broker.
//
//   signed out   one line on Scrubline, "Sign in with GitHub", the pasted-token fallback, recent sessions
//   #            recent sessions + the repositories you can open (GitHub App: its installations; token: /user/repos)
//   #repo=o/n    that repo's Hyperframes projects on its default branch (its tree is loaded only now)
//   #repo=o/n&project=p   pick a branch: start a review branch (default), an existing session branch, or the default
//                branch (with a warning), then Open -> ?repo=&branch=&project= (the studio, unchanged)
//
// Lists are cached in sessionStorage for a few minutes; Refresh (in the bar) drops the cache. Everything from GitHub is
// escaped before it reaches the page.
(() => {
  "use strict";
  const TTL = 5 * 60 * 1000;
  const README = "https://github.com/incognitoluke/Scrubline#what-a-project-needs";
  const NAME_OK = (full) => { const [o = "", n = "", x] = String(full).split("/"); return x === undefined && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(o) && /^[A-Za-z0-9._-]{1,100}$/.test(n) && !/^\.+$/.test(n); };
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "edit";   // as src/git.mjs
  const SESSION = /^(scrubline|claude)\//;

  function start(K) {
    const { G, $, esc, enc, gh, ghJSON, auth } = K;
    const main = $("b-main");
    main.classList.add("d-scroll");
    const kind = () => (auth.get() || {}).kind || null;                     // "app" | "pat" | null
    const PFX = `scrubline.dash.v1.${G.login || "anon"}.`;
    const cache = {
      get(k) { try { const v = JSON.parse(sessionStorage.getItem(PFX + k) || "null"); return v && Date.now() - v.at < TTL ? v.data : null; } catch { return null; } },
      set(k, data) { try { sessionStorage.setItem(PFX + k, JSON.stringify({ at: Date.now(), data })); } catch {} },
      clear() { try { for (const k of Object.keys(sessionStorage)) if (k.startsWith(PFX)) sessionStorage.removeItem(k); } catch {} },
    };
    const cached = async (k, load) => { const hit = cache.get(k); if (hit) return hit; const v = await load(); cache.set(k, v); return v; };
    const R = (full) => { const [o, n] = full.split("/"); return `/repos/${encodeURIComponent(o)}/${encodeURIComponent(n)}`; };
    const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return !iso || isNaN(s) ? "" : s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + " min ago" : s < 129600 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " d ago"; };
    const html = (h) => { main.innerHTML = `<div class="d">${h}</div>`; main.scrollTop = 0; };
    const route = () => { const q = new URLSearchParams(location.hash.slice(1)); return { repo: q.get("repo"), project: q.get("project") }; };
    const hash = (repo, project) => "#" + new URLSearchParams({ ...(repo ? { repo } : {}), ...(project != null ? { project } : {}) }).toString();
    const errorNote = (e) => `<p class="d-error">${esc(e.message || e)}</p>`;
    let seq = 0;                                                             // drop renders a later navigation replaced

    /** GET every page of a list (per_page=100) until a short page, up to maxPages. */
    async function all(path, pick, maxPages = 10) {
      const out = [];
      for (let page = 1; page <= maxPages; page++) {
        const items = pick(await ghJSON(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`)) || [];
        out.push(...items);
        if (items.length < 100) break;
      }
      return out;
    }
    const slim = (r) => ({ full: r.full_name, owner: r.owner?.login || r.full_name.split("/")[0], avatar: r.owner?.avatar_url || null, private: !!r.private, pushed: r.pushed_at || null });

    // ------------------------------------------------------------------ pieces
    function recentHTML() {
      const list = K.recent.get();
      if (!list.length) return "";
      return `<section class="d-sec"><h2>Recent sessions</h2><ul class="d-list">${list.map((x) =>
        `<li><a class="d-item" href="${esc(K.studioLink(x.repo, x.branch, x.project))}"><b>${esc(x.repo)}</b><span>⎇ ${esc(x.branch)}${x.project ? " · " + esc(x.project) + "/" : ""}</span><span class="d-time">${esc(ago(x.at))}</span></a></li>`).join("")}</ul></section>`;
    }
    const avatarImg = (url) => (typeof url === "string" && url.startsWith("https://avatars.githubusercontent.com/") ? `<img class="d-avatar" src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : "");
    const crumbs = (repo, project) => `<nav class="d-crumbs"><a href="#">Repositories</a>${repo ? ` / ${project != null ? `<a href="${esc(hash(repo))}">${esc(repo)}</a>` : `<span>${esc(repo)}</span>`}` : ""}${project != null ? ` / <span>${esc(project || "(repository root)")}</span>` : ""}</nav>`;
    const openOther = `<form class="d-other" id="d-other"><label for="d-other-input">Open another repository</label>
      <div class="d-row"><input id="d-other-input" placeholder="owner/name" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="b-btn d-big" type="submit">Go</button></div></form>`;
    const wireOther = () => $("d-other")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = $("d-other-input").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "");
      if (!NAME_OK(v)) { $("d-other-input").setCustomValidity("Type it as owner/name"); $("d-other-input").reportValidity(); return; }
      location.hash = hash(v);
    });

    // ------------------------------------------------------------------ signed out
    function landing() {
      html(`<section class="d-hero">
          <h1>Scrubline</h1>
          <p>Review code-built videos (Hyperframes) straight from their GitHub branch: scrub the timeline, pin comments to the frame, and let Claude fix them.</p>
          ${K.C.clientId ? `<button class="b-btn b-primary d-big d-wide" id="d-signin" type="button">Sign in with GitHub</button>` : ""}
          <details class="d-pat" ${K.C.clientId ? "" : "open"}>
            <summary>${K.C.clientId ? "Use a token instead" : "Sign in with a GitHub token"}</summary>
            <p class="b-small">A <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">fine-grained token</a>
              with access to the repositories you review and <b>Contents: Read and write</b>. It stays in this browser and is only sent to GitHub.</p>
            <div class="d-row"><input type="password" id="d-pat-input" placeholder="github_pat_…" autocomplete="off" spellcheck="false"><button class="b-btn d-big" id="d-pat-save" type="button">Save</button></div>
            <p class="d-error" id="d-pat-msg"></p>
          </details>
        </section>${recentHTML()}`);
      $("d-signin")?.addEventListener("click", K.signInWithGitHub);
      $("d-pat-save").addEventListener("click", async () => { const m = await K.savePat($("d-pat-input").value); if (m) $("d-pat-msg").textContent = m; });
    }

    // ------------------------------------------------------------------ home: repositories
    async function loadRepos() {
      if (kind() === "app") {
        try {
          const installs = await cached("installs", async () => (await all("/user/installations", (j) => j.installations)).map((i) => ({ id: i.id, account: i.account?.login || "", avatar: i.account?.avatar_url || null })));
          const groups = [];
          for (const i of installs) groups.push({ account: i.account, avatar: i.avatar, repos: await cached("inst." + i.id, async () => (await all(`/user/installations/${encodeURIComponent(i.id)}/repositories`, (j) => j.repositories)).map(slim)) });
          return { groups, via: "app" };
        } catch (e) { if (e.status !== 403 && e.status !== 404) throw e; }   // not an App token after all: fall back
      }
      const repos = await cached("userrepos", async () => (await all("/user/repos?sort=pushed&affiliation=owner,collaborator,organization_member", (j) => j, 3)).map(slim));
      const by = new Map(); for (const r of repos) { if (!by.has(r.owner)) by.set(r.owner, { account: r.owner, avatar: r.avatar, repos: [] }); by.get(r.owner).repos.push(r); }
      return { groups: [...by.values()], via: "token" };
    }
    async function home(my) {
      html(`${recentHTML()}<section class="d-sec"><h2>Repositories</h2><p class="b-small">Loading…</p></section>`);
      let data;
      try { data = await loadRepos(); }
      catch (e) {
        if (my !== seq) return;
        html(`${recentHTML()}<section class="d-sec"><h2>Repositories</h2>${errorNote(e)}${openOther}</section>`); wireOther(); return;
      }
      if (my !== seq) return;
      const total = data.groups.reduce((n, g) => n + g.repos.length, 0);
      const add = K.appInstallURL ? `<a class="b-btn d-big d-add" href="${esc(K.appInstallURL)}" target="_blank" rel="noopener noreferrer">Add repositories</a>` : "";
      html(`${recentHTML()}<section class="d-sec">
          <div class="d-head"><h2>Repositories</h2>${add}</div>
          ${total > 6 ? `<input type="search" id="d-search" class="d-search" placeholder="Search ${total} repositories" autocomplete="off" spellcheck="false">` : ""}
          <div id="d-groups">${data.groups.filter((g) => g.repos.length).map((g) => `<div class="d-group" data-account="${esc(g.account)}">
            <h3>${avatarImg(g.avatar)}${esc(g.account)}</h3>
            <ul class="d-list">${g.repos.map((r) => `<li data-name="${esc(r.full.toLowerCase())}"><a class="d-item" href="${esc(hash(r.full))}"><b>${esc(r.full.split("/")[1])}</b>${r.private ? `<span class="d-tag">private</span>` : ""}<span class="d-time">${esc(ago(r.pushed))}</span></a></li>`).join("")}</ul></div>`).join("")}</div>
          ${total ? "" : `<p class="d-empty">${data.via === "app" ? "The Scrubline app isn't installed on any of your repositories yet." : "No repositories found for this token."}</p>`}
          ${data.via === "app" ? `<p class="b-small">Don't see a repository? ${K.appInstallURL ? `<a href="${esc(K.appInstallURL)}" target="_blank" rel="noopener noreferrer">Add it to the Scrubline app</a>, then press Refresh.` : "Ask an owner to install the Scrubline app on it."}</p>` : ""}
          ${openOther}
        </section>`);
      $("d-search")?.addEventListener("input", (e) => {
        const q = e.target.value.trim().toLowerCase();
        for (const li of main.querySelectorAll("#d-groups li")) li.hidden = !!q && !li.dataset.name.includes(q);
        for (const g of main.querySelectorAll(".d-group")) g.hidden = ![...g.querySelectorAll("li")].some((li) => !li.hidden);
      });
      wireOther();
    }

    // ------------------------------------------------------------------ a repository: its projects
    async function repoInfo(full) {
      return cached("repo." + full, async () => {
        const r = await ghJSON(R(full));
        const x = await gh(`${R(full)}/commits/${enc(r.default_branch)}`, { accept: "application/vnd.github.sha" });
        if (!x.ok) throw Object.assign(new Error(`GitHub ${x.status} reading ${r.default_branch}`), { status: x.status });
        const head = (await x.text()).trim();
        if (!/^[0-9a-f]{40}$/.test(head)) throw new Error("GitHub returned an unexpected commit id.");
        return { full: r.full_name, defaultBranch: r.default_branch, private: !!r.private, head };
      });
    }
    async function fileText(info, p) {
      if (!info.private) {                                                  // public: raw at the commit (no API budget)
        const r = await fetch(`${K.RAW}/${enc(info.full)}/${info.head}/${enc(p)}`, { cache: "force-cache", credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);
        if (r && r.ok) return r.text();
      }
      const r = await gh(`${R(info.full)}/contents/${enc(p)}?ref=${info.head}`, { accept: "application/vnd.github.raw" });
      return r.ok ? r.text() : "";
    }
    /** Hyperframes projects: a folder with index.html (data-composition-id="main") and compositions/, as the broker finds them. */
    async function projects(info) {
      return cached(`projects.${info.full}.${info.head}`, async () => {
        const t = await ghJSON(`${R(info.full)}/git/trees/${info.head}?recursive=1`);
        const paths = t.tree.map((e) => e.path);
        const dirs = paths.filter((p) => /(^|\/)index\.html$/.test(p)).map((p) => p.replace(/\/?index\.html$/, ""))
          .filter((d) => !/(^|\/)(node_modules|dist|\.[^/]*)(\/|$)/.test(d))
          .filter((d) => paths.some((p) => p.startsWith((d ? d + "/" : "") + "compositions/")))
          .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
        const out = [];
        for (const d of dirs.slice(0, 20)) {
          if (out.some((o) => o.dir === "" || d.startsWith(o.dir + "/"))) continue;   // nothing inside a project is another project (as src/studio.mjs)
          const h = await fileText(info, (d ? d + "/" : "") + "index.html");
          const tag = (h.match(/<[^>]*\bdata-composition-id="main"[^>]*>/) || [])[0];
          if (!tag) continue;
          const at = (n) => (tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1];
          const w = +at("data-width"), hh = +at("data-height"), dur = +at("data-duration");
          out.push({ dir: d, size: w && hh ? `${w}×${hh}` : "", length: dur ? `${dur.toFixed(dur < 10 ? 2 : 1)} s` : "" });
        }
        return { list: out, truncated: !!t.truncated };
      });
    }
    async function repoView(my, full) {
      html(`${crumbs(full)}<p class="b-small">Loading ${esc(full)}…</p>`);
      let info, found;
      try { info = await repoInfo(full); found = await projects(info); }
      catch (e) {
        if (my !== seq) return;
        const why = e.status === 404 || e.status === 403 ? `Can't open ${esc(full)} with this sign-in. ${K.appInstallURL ? `<a href="${esc(K.appInstallURL)}" target="_blank" rel="noopener noreferrer">Add it to the Scrubline app</a>, or check the name.` : "Check the name and your access."}` : esc(e.message);
        return html(`${crumbs(full)}<p class="d-error">${why}</p>`);
      }
      if (my !== seq) return;
      if (!found.list.length) {
        return html(`${crumbs(full)}<section class="d-sec"><h2>${esc(full)}</h2>
          <p class="d-empty">No Hyperframes project on <b>${esc(info.defaultBranch)}</b>. Scrubline looks for a folder with an <code>index.html</code> whose root has
          <code>data-composition-id="main"</code>, next to a <code>compositions/</code> folder. <a href="${README}" target="_blank" rel="noopener noreferrer">What a project needs</a>.</p>
          ${found.truncated ? `<p class="b-small">This repository is too big for GitHub to list in one go, so a project may have been missed.</p>` : ""}
          <!-- HOOK: a "Start a new project from a template" button goes here (not built yet). -->
          <div id="d-template-hook" hidden></div></section>`);
      }
      html(`${crumbs(full)}<section class="d-sec"><h2>${esc(full)}</h2><p class="b-small">Projects on ${esc(info.defaultBranch)}</p>
        <ul class="d-list">${found.list.map((p) => `<li><a class="d-item" href="${esc(hash(full, p.dir))}"><b>${esc(p.dir ? p.dir + "/" : "(repository root)")}</b><span>${esc([p.size, p.length].filter(Boolean).join(" · "))}</span></a></li>`).join("")}</ul>
        ${found.truncated ? `<p class="b-small">This repository is too big for GitHub to list in one go, so a project may have been missed.</p>` : ""}</section>`);
    }

    // ------------------------------------------------------------------ a project: pick a branch, open
    async function branchesOf(info) {
      return cached(`branches.${info.full}`, async () => {
        const list = await all(`${R(info.full)}/branches`, (j) => j, 3);
        const sessions = list.filter((b) => SESSION.test(b.name)).slice(0, 12);
        const dated = [];
        for (const b of sessions) {
          const c = cache.get("commit." + b.commit.sha) || await ghJSON(`${R(info.full)}/commits/${b.commit.sha}`).then((j) => ({ date: j.commit?.committer?.date || j.commit?.author?.date || null })).catch(() => ({ date: null }));
          cache.set("commit." + b.commit.sha, c);
          dated.push({ name: b.name, sha: b.commit.sha, date: c.date });
        }
        dated.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        return { names: list.map((b) => b.name), sessions: dated };
      });
    }
    async function projectView(my, full, project) {
      html(`${crumbs(full, project)}<p class="b-small">Loading branches…</p>`);
      let info, br;
      try { info = await repoInfo(full); br = await branchesOf(info); } catch (e) { if (my === seq) html(`${crumbs(full, project)}${errorNote(e)}`); return; }
      if (my !== seq) return;
      const review = "scrubline/" + slug(project ? project.split("/").pop() : full.split("/")[1]);
      const exists = br.names.includes(review);
      const opt = (value, label, sub, checked) => `<label class="d-choice"><input type="radio" name="d-branch" value="${esc(value)}"${checked ? " checked" : ""}><span><b>${label}</b>${sub ? `<span>${sub}</span>` : ""}</span></label>`;
      html(`${crumbs(full, project)}<section class="d-sec"><h2>Which branch?</h2>
        <p class="b-small">Comments and studio edits become commits on the branch you pick.</p>
        <form id="d-open">
          ${opt("__review__", `Start a review branch: ${esc(review)}`, exists ? "It already exists: you'll pick up where it left off." : `New, from ${esc(info.defaultBranch)}.`, true)}
          ${br.sessions.filter((b) => b.name !== review).map((b) => opt(b.name, esc(b.name), esc(ago(b.date) ? "last commit " + ago(b.date) : ""), false)).join("")}
          ${opt(info.defaultBranch, `${esc(info.defaultBranch)}`, "the default branch", false)}
          <p class="d-warn" id="d-warn" hidden>Comments and studio edits will be committed straight to <b>${esc(info.defaultBranch)}</b>. A review branch keeps them out until you merge.</p>
          <p class="d-error" id="d-open-msg"></p>
          <button class="b-btn b-primary d-big d-wide" type="submit" id="d-open-go">Open in the studio</button>
        </form></section>`);
      const pick = () => (main.querySelector('input[name="d-branch"]:checked') || {}).value;
      main.querySelectorAll('input[name="d-branch"]').forEach((r) => r.addEventListener("change", () => { $("d-warn").hidden = pick() !== info.defaultBranch; }));
      $("d-open").addEventListener("submit", async (e) => {
        e.preventDefault();
        const go = $("d-open-go"), msg = $("d-open-msg"); go.disabled = true; msg.textContent = "";
        let branch = pick();
        try {
          if (branch === "__review__") {
            branch = review;
            if (!exists) {
              const r = await gh(`${R(full)}/git/refs`, { method: "POST", body: { ref: "refs/heads/" + review, sha: info.head } });
              if (r.status === 403 || r.status === 404) throw new Error(`GitHub won't let this sign-in create branches in ${full}.${K.appInstallURL ? " Check that the Scrubline app is installed on it with Contents: Read and write." : ""}`);
              if (!r.ok && r.status !== 422) throw new Error(`GitHub ${r.status} creating ${review}.`);   // 422: it exists already; reuse it
              cache.clear();
            }
          }
          location.assign(K.studioLink(full, branch, project));
        } catch (x) { msg.textContent = x.message; go.disabled = false; }
      });
    }

    // ------------------------------------------------------------------ routing
    function render() {
      const my = ++seq; K.renderLive();
      $("b-refresh").hidden = !auth.get();                                    // signed out there's no list to refresh
      $("b-refresh").title = "Reload the lists from GitHub";
      if (!auth.get()) return landing();
      const { repo, project } = route();
      if (repo && !NAME_OK(repo)) return html(`${crumbs()}<p class="d-error">That isn't a repository name (owner/name).</p>`);
      if (repo && project != null) return projectView(my, repo, project.replace(/^\/+|\/+$/g, ""));
      if (repo) return repoView(my, repo);
      return home(my);
    }
    G.onRefresh = () => { cache.clear(); render(); };
    window.addEventListener("hashchange", render);
    render();
  }
  window.ScrublineDashboard = Object.freeze({ start });
})();
