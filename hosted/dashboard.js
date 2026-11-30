// Scrubline hosted studio: the dashboard (docs/github-mode.md, "The dashboard").
//
// What https://scrubline.video/ shows with no session link. Broker origin only: no project code ever runs here. It
// uses the broker's own GitHub helpers (hosted/broker.js hands them to start()), so the token never leaves the broker.
//
//   signed out   one line on Scrubline, "Sign in with GitHub", the pasted-token fallback, recent sessions
//   #            recent sessions + the repositories you can open (GitHub App: its installations; token: /user/repos)
//   #repo=o/n    that repo's Hyperframes projects: on its default branch (its tree is loaded only now), and, when there
//                are none there or the user asks, on its other branches (session branches first, newest first; a
//                budget of tree reads per pass, "Check N more" for the rest; "Look on a branch…" for any named one)
//   #repo=o/n&project=p[&branch=b]   pick a branch: start a review branch from the branch the project is on (b, or the
//                default branch), an existing session branch, or write to b / the default branch directly (with a
//                warning), then Open -> ?repo=&branch=&project= (the studio, unchanged)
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
    const route = () => { const q = new URLSearchParams(location.hash.slice(1)); return { repo: q.get("repo"), project: q.get("project"), branch: q.get("branch") }; };
    const hash = (repo, project, branch) => "#" + new URLSearchParams({ ...(repo ? { repo } : {}), ...(project != null ? { project } : {}), ...(branch ? { branch } : {}) }).toString();
    const BRANCH_OK = (b) => typeof b === "string" && b.length > 0 && b.length <= 255 && !/\.\.|[\x00-\x20~^:?*[\\]|^\/|\/$|@\{|\.lock$|^-/.test(b);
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
    // The landing page (hosted/landing.js, flow 1.1); its sign-in buttons open the sign-in form below.
    function landing() {
      if (!window.ScrublineLanding) return signInForm();
      window.ScrublineLanding.render(main, { signIn: () => signInForm(), tokenSignIn: () => signInForm(true), sampleLink: K.studioLink("incognitoluke/Scrubline", "main", "examples/northstar-launch") });
    }
    function signInForm(token) {
      html(`<section class="d-hero">
          <h1>Scrubline</h1>
          <p>Review code-built videos (Hyperframes) straight from their GitHub branch: scrub the timeline, pin comments to the frame, and let Claude fix them.</p>
          ${K.C.clientId ? `<button class="b-btn b-primary d-big d-wide" id="d-signin" type="button">Sign in with GitHub</button>` : ""}
          <details class="d-pat" ${K.C.clientId && !token ? "" : "open"}>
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
    async function fileText(info, commit, p) {
      if (!info.private) {                                                  // public: raw at the commit (no API budget)
        const r = await fetch(`${K.RAW}/${enc(info.full)}/${commit}/${enc(p)}`, { cache: "force-cache", credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);
        if (r && r.ok) return r.text();
      }
      const r = await gh(`${R(info.full)}/contents/${enc(p)}?ref=${commit}`, { accept: "application/vnd.github.raw" });
      return r.ok ? r.text() : "";
    }
    /**
     * Hyperframes projects at a commit: a folder with index.html (data-composition-id="main") and compositions/, as the
     * broker finds them. One API call (the tree); index.html comes from raw for a public repo. Cached by commit, and by
     * tree, so another commit with the same files doesn't read them again.
     */
    async function projectsAt(info, commit) {
      return cached(`projects.${info.full}.${commit}`, async () => {
        const t = await ghJSON(`${R(info.full)}/git/trees/${commit}?recursive=1`);
        const byTree = cache.get(`ptree.${info.full}.${t.sha}`);
        if (byTree) return byTree;
        const paths = t.tree.map((e) => e.path);
        const dirs = paths.filter((p) => /(^|\/)index\.html$/.test(p)).map((p) => p.replace(/\/?index\.html$/, ""))
          .filter((d) => !/(^|\/)(node_modules|dist|\.[^/]*)(\/|$)/.test(d))
          .filter((d) => paths.some((p) => p.startsWith((d ? d + "/" : "") + "compositions/")))
          .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
        const out = [];
        for (const d of dirs.slice(0, 20)) {
          if (out.some((o) => o.dir === "" || d.startsWith(o.dir + "/"))) continue;   // nothing inside a project is another project (as src/studio.mjs)
          const h = await fileText(info, commit, (d ? d + "/" : "") + "index.html");
          const tag = (h.match(/<[^>]*\bdata-composition-id="main"[^>]*>/) || [])[0];
          if (!tag) continue;
          const at = (n) => (tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1];
          const w = +at("data-width"), hh = +at("data-height"), dur = +at("data-duration");
          out.push({ dir: d, size: w && hh ? `${w}×${hh}` : "", length: dur ? `${dur.toFixed(dur < 10 ? 2 : 1)} s` : "" });
        }
        const res = { list: out, truncated: !!t.truncated, tree: t.sha };
        cache.set(`ptree.${info.full}.${t.sha}`, res);
        return res;
      });
    }
    /** A branch's head commit (1 call; cached). */
    async function headOf(info, branch) {
      if (branch === info.defaultBranch) return info.head;
      return cached(`head.${info.full}.${branch}`, async () => {
        const r = await gh(`${R(info.full)}/commits/${enc(branch)}`, { accept: "application/vnd.github.sha" });
        if (r.status === 404 || r.status === 422) throw Object.assign(new Error(`There's no branch ${branch} in ${info.full}.`), { status: 404 });
        if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status} reading ${branch}`), { status: r.status });
        const sha = (await r.text()).trim();
        if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GitHub returned an unexpected commit id.");
        return sha;
      });
    }

    // ------------------------------------------------------------------ other branches: which to scan, and the scan
    /** Every branch with its head, ordered to scan: session branches first, then the rest, each newest first. */
    async function branchList(info) {
      return cached(`blist.${info.full}`, async () => {
        const list = (await all(`${R(info.full)}/branches`, (j) => j, 3)).map((b) => ({ name: b.name, sha: b.commit.sha }));
        const when = new Map();                                             // GitHub's branch list has no dates: one call to the activity feed orders them
        if (list.some((b) => b.name !== info.defaultBranch)) {
          try {
            for (const a of await ghJSON(`${R(info.full)}/activity?per_page=100`)) {
              const name = String(a.ref || "").replace(/^refs\/heads\//, "");
              if (a.timestamp && (!when.has(name) || when.get(name) < a.timestamp)) when.set(name, a.timestamp);
            }
          } catch { /* no activity feed: keep GitHub's order */ }
        }
        for (const b of list) b.date = when.get(b.name) || null;
        const rank = (b) => (b.name === info.defaultBranch ? 0 : SESSION.test(b.name) ? 1 : 2);
        return list.sort((a, b) => rank(a) - rank(b) || String(b.date || "").localeCompare(String(a.date || "")));
      });
    }
    const scans = new Map();                                                // per repo, while this page lives: what's been looked at, what was found
    function scanState(info) {
      if (!scans.has(info.full)) scans.set(info.full, { commits: new Map(), branches: new Map(), queue: null, running: false, stopped: "" });
      return scans.get(info.full);
    }
    /** Look at one branch: its head's projects (deduped by commit and tree). Returns true if it cost a tree read. */
    async function scanBranch(info, st, b) {
      if (st.branches.has(b.name)) return false;
      const fresh = !st.commits.has(b.sha) && !cache.get(`projects.${info.full}.${b.sha}`);
      if (!st.commits.has(b.sha)) st.commits.set(b.sha, await projectsAt(info, b.sha));
      st.branches.set(b.name, { name: b.name, sha: b.sha, date: b.date || null });
      return fresh;
    }
    /** Scan up to `budget` new commits in order, updating the page as it goes; stops when the user navigates away. */
    async function scan(my, info, budget) {
      const st = scanState(info);
      if (st.running) return;
      st.running = true; st.stopped = "";
      try {
        st.queue ||= (await branchList(info)).filter((b) => b.name !== info.defaultBranch);
        let used = 0;
        while (st.queue.length && used < budget) {
          if (my !== seq) return;                                           // navigated away: stop (the rest stays queued)
          const low = K.rate.remaining !== null && K.rate.remaining <= (G.login ? 50 : 5) && Date.now() < K.rate.reset;
          if (low) { st.stopped = `Stopped early: GitHub's rate limit is nearly used (${K.rate.remaining} left until ${K.clock(K.rate.reset)}).${G.login ? "" : " Sign in for a much higher limit."}`; break; }
          const b = st.queue[0];
          progress(my, info, used + 1, Math.min(budget, used + st.queue.filter((x) => !st.commits.has(x.sha)).length));
          try { if (await scanBranch(info, st, b)) used++; } catch (e) { st.stopped = e.message; break; }
          st.queue.shift();
          showFound(my, info);
        }
      } finally { st.running = false; if (my === seq) showFound(my, info); }
    }
    function progress(my, info, i, n) { if (my !== seq) return; const el = $("d-scan-status"); if (el) el.textContent = `Checking ${i} of ${n} branch${n === 1 ? "" : "es"}…`; }

    // ------------------------------------------------------------------ the repo view
    const scanBudget = () => (auth.get() ? 10 : 3);                       // tree reads per pass (60 an hour without a token)
    async function repoView(my, full) {
      html(`${crumbs(full)}<p class="b-small">Loading ${esc(full)}…</p>`);
      let info, here;
      try { info = await repoInfo(full); here = await projectsAt(info, info.head); }
      catch (e) {
        if (my !== seq) return;
        const why = e.status === 404 || e.status === 403 ? `Can't open ${esc(full)} ${auth.get() ? "with this sign-in" : "without signing in"}. ${K.appInstallURL && auth.get() ? `<a href="${esc(K.appInstallURL)}" target="_blank" rel="noopener noreferrer">Add it to the Scrubline app</a>, or check the name.` : "Check the name and your access."}` : esc(e.message);
        return html(`${crumbs(full)}<p class="d-error">${why}</p>`);
      }
      if (my !== seq) return;
      const st = scanState(info);
      if (!st.commits.has(info.head)) st.commits.set(info.head, here);
      st.branches.set(info.defaultBranch, { name: info.defaultBranch, sha: info.head, date: null, isDefault: true });
      html(`${crumbs(full)}<section class="d-sec"><h2>${esc(full)}</h2>
        <div id="d-found"></div>
        <p class="b-small d-scan" id="d-scan-status" aria-live="polite"></p>
        <div class="d-row d-scan-actions" id="d-scan-actions"></div>
        <form class="d-other" id="d-onbranch"><label for="d-onbranch-input">Look on a branch…</label>
          <div class="d-row"><input id="d-onbranch-input" placeholder="branch name" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="b-btn d-big" type="submit">Look</button></div>
          <p class="d-error" id="d-onbranch-msg"></p></form>
        <!-- HOOK: a "Start a new project from a template" button goes here (not built yet). -->
        <div id="d-template-hook" hidden></div></section>`);
      $("d-onbranch").addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = $("d-onbranch-input").value.trim(), msg = $("d-onbranch-msg"); msg.textContent = "";
        if (!BRANCH_OK(name)) { msg.textContent = "That isn't a branch name."; return; }
        try {
          const sha = await headOf(info, name);
          const date = (await branchList(info).catch(() => [])).find((b) => b.name === name)?.date || null;
          await scanBranch(info, st, { name, sha, date });
          if (st.queue) st.queue = st.queue.filter((b) => b.name !== name);
          if (my === seq) { showFound(my, info); $("d-onbranch-input").value = ""; }
        } catch (x) { if (my === seq) msg.textContent = x.message; }
      });
      showFound(my, info);
      if (!here.list.length) scan(my, info, scanBudget());                  // nothing on the default branch: look elsewhere
    }
    /** Projects grouped by folder, each with the branches it's on (default first, then newest). */
    function grouped(info) {
      const st = scanState(info), by = new Map();
      for (const b of st.branches.values()) {
        const found = st.commits.get(b.sha); if (!found) continue;
        for (const p of found.list) {
          if (!by.has(p.dir)) by.set(p.dir, { ...p, branches: [] });
          by.get(p.dir).branches.push(b);
        }
      }
      for (const g of by.values()) g.branches.sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || String(b.date || "").localeCompare(String(a.date || "")));
      return [...by.values()].sort((a, b) => a.dir.localeCompare(b.dir));
    }
    function showFound(my, info) {
      if (my !== seq || !$("d-found")) return;
      const st = scanState(info), list = grouped(info);
      const others = [...st.branches.values()].filter((b) => !b.isDefault).length;
      const left = st.queue ? st.queue.filter((b) => !st.branches.has(b.name)).length : null;
      const where = (g) => g.branches.length > 1 ? `on ${g.branches.length} branches` : g.branches[0].isDefault ? `on ${g.branches[0].name}` : `only on ${g.branches[0].name}`;
      const chip = (g, b) => `<a class="d-chip" href="${esc(hash(info.full, g.dir, b.isDefault ? null : b.name))}"><b>${esc(b.name)}</b>${b.isDefault ? "<span>default branch</span>" : b.date ? `<span>last commit ${esc(ago(b.date))}</span>` : ""}</a>`;
      const truncated = [...st.commits.values()].some((c) => c.truncated);
      $("d-found").innerHTML = list.length
        ? `<ul class="d-list">${list.map((g) => `<li class="d-proj"><a class="d-item" href="${esc(hash(info.full, g.dir, g.branches[0].isDefault ? null : g.branches[0].name))}"><b>${esc(g.dir ? g.dir + "/" : "(repository root)")}</b>
            <span>${esc([g.size, g.length].filter(Boolean).join(" · "))}</span><span class="d-where">${esc(where(g))}</span></a>
            <div class="d-chips">${g.branches.map((b) => chip(g, b)).join("")}</div></li>`).join("")}</ul>`
        : st.running
          ? ""
          : `<p class="d-empty">No Hyperframes project on <b>${esc(info.defaultBranch)}</b>${others ? ` or the ${others} other branch${others === 1 ? "" : "es"} checked` : left === 0 ? " (it's the only branch)" : ""}.
             Scrubline looks for a folder with an <code>index.html</code> whose root has <code>data-composition-id="main"</code>, next to a <code>compositions/</code> folder.
             <a href="${README}" target="_blank" rel="noopener noreferrer">What a project needs</a>.</p>`;
      if (truncated) $("d-found").insertAdjacentHTML("beforeend", `<p class="b-small">This repository is too big for GitHub to list in one go, so a project may have been missed.</p>`);
      const status = $("d-scan-status"), actions = $("d-scan-actions");
      if (!st.running) status.textContent = st.stopped || (others ? `Checked ${others + 1} branch${others ? "es" : ""}.` : "");
      actions.replaceChildren();
      if (st.running) return;
      const more = left === null ? null : left;
      const btn = (text, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "b-btn d-big"; b.textContent = text; b.addEventListener("click", fn); actions.appendChild(b); };
      if (more === null) btn("Also look on other branches", () => scan(seq, info, scanBudget()));
      else if (more > 0) btn(`Check ${more} more branch${more === 1 ? "" : "es"}`, () => scan(seq, info, scanBudget()));
    }

    // ------------------------------------------------------------------ a project: pick a branch, open
    /** Branch names, and the session branches (scrubline/*, claude/*) newest first, from the one ordered list. */
    async function branchesOf(info) {
      const list = await branchList(info);
      return { names: list.map((b) => b.name), sessions: list.filter((b) => SESSION.test(b.name)).slice(0, 12) };
    }
    async function projectView(my, full, project, source) {
      html(`${crumbs(full, project)}<p class="b-small">Loading branches…</p>`);
      let info, br, from;
      try {
        info = await repoInfo(full);
        source = source && source !== info.defaultBranch ? source : info.defaultBranch;
        if (!BRANCH_OK(source)) throw new Error("That isn't a branch name.");
        [br, from] = await Promise.all([branchesOf(info), headOf(info, source)]);
      } catch (e) { if (my === seq) html(`${crumbs(full, project)}${errorNote(e)}`); return; }
      if (my !== seq) return;
      const signedIn = !!auth.get(), fromDefault = source === info.defaultBranch;
      const onDefault = fromDefault || (await projectsAt(info, info.head).catch(() => ({ list: [] }))).list.some((p) => p.dir === project);
      if (my !== seq) return;
      const review = "scrubline/" + slug(project ? project.split("/").pop() : full.split("/")[1]);
      const exists = br.names.includes(review);
      const opt = (value, label, sub, checked, disabled) => `<label class="d-choice"><input type="radio" name="d-branch" value="${esc(value)}"${checked ? " checked" : ""}${disabled ? " disabled" : ""}><span><b>${label}</b>${sub ? `<span>${sub}</span>` : ""}</span></label>`;
      const direct = new Set([info.defaultBranch, ...(fromDefault ? [] : [source])]);   // writing to these isn't a review
      const canReview = exists || signedIn;
      html(`${crumbs(full, project)}<section class="d-sec"><h2>Which branch?</h2>
        <p class="b-small">${fromDefault ? "" : `This project is on <b>${esc(source)}</b>. `}Comments and studio edits become commits on the branch you pick.</p>
        <form id="d-open">
          ${opt("__review__", `Start a review branch: ${esc(review)}`, exists ? "It already exists: you'll pick up where it left off." : signedIn ? `New, from ${esc(source)}.` : "Sign in to start one.", canReview, !canReview)}
          ${br.sessions.filter((b) => b.name !== review && b.name !== source).map((b) => opt(b.name, esc(b.name), esc(ago(b.date) ? "last commit " + ago(b.date) : ""), false)).join("")}
          ${fromDefault ? "" : opt(source, esc(source), "where the project is", !canReview)}
          ${onDefault ? opt(info.defaultBranch, `${esc(info.defaultBranch)}`, "the default branch", !canReview && fromDefault) : ""}
          <p class="d-warn" id="d-warn" hidden></p>
          <p class="d-error" id="d-open-msg"></p>
          <button class="b-btn b-primary d-big d-wide" type="submit" id="d-open-go">Open in the studio</button>
        </form></section>`);
      const pick = () => (main.querySelector('input[name="d-branch"]:checked') || {}).value;
      const warn = () => { const b = pick(), w = $("d-warn"); w.hidden = !direct.has(b);
        if (!w.hidden) w.innerHTML = `Comments and studio edits will be committed straight to <b>${esc(b)}</b>. A review branch keeps them out until you merge.`; };
      main.querySelectorAll('input[name="d-branch"]').forEach((r) => r.addEventListener("change", warn)); warn();
      $("d-open").addEventListener("submit", async (e) => {
        e.preventDefault();
        const go = $("d-open-go"), msg = $("d-open-msg"); go.disabled = true; msg.textContent = "";
        let branch = pick();
        try {
          if (!branch) throw new Error("Pick a branch.");
          if (branch === "__review__") {
            branch = review;
            if (!exists) {                                                  // from the commit the project is actually on
              const r = await gh(`${R(full)}/git/refs`, { method: "POST", body: { ref: "refs/heads/" + review, sha: from } });
              if (r.status === 403 || r.status === 404) throw new Error(`GitHub won't let this sign-in create branches in ${full}.${K.appInstallURL ? " Check that the Scrubline app is installed on it with Contents: Read and write." : ""}`);
              if (!r.ok && r.status !== 422) throw new Error(`GitHub ${r.status} creating ${review}.`);   // 422: it exists already; reuse it
              cache.clear(); scans.delete(full);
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
      const { repo, project, branch } = route();
      if (!auth.get() && !repo) return landing();                            // signed out, a public repo can still be looked at
      if (repo && !NAME_OK(repo)) return html(`${crumbs()}<p class="d-error">That isn't a repository name (owner/name).</p>`);
      if (repo && project != null) return projectView(my, repo, project.replace(/^\/+|\/+$/g, ""), branch);
      if (repo) return repoView(my, repo);
      return home(my);
    }
    G.onRefresh = () => { cache.clear(); render(); };
    window.addEventListener("hashchange", render);
    render();
  }
  window.ScrublineDashboard = Object.freeze({ start });
})();
