// Scrubline hosted studio: the dashboard (docs/github-mode.md, "The dashboard").
//
// What https://scrubline.video/ shows with no session link. Broker origin only: no project code ever runs here. It
// uses the broker's own GitHub helpers (hosted/broker.js hands them to start()), so the token never leaves the broker.
//
//   signed out, no route   the landing (hosted/landing.js) if it's there, otherwise the sign-in page
//   #signin                1.2 sign in: "Continue with GitHub", other ways (a pasted token) tucked away
//   #install               1.3 add repositories: what GitHub will ask, what Scrubline can and can't do, then GitHub
//   #                      2.x Home: recent sessions (this browser), your videos (the repositories you can open, grouped;
//                          the most recently pushed few are looked inside, the rest are listed to open), search
//   #repo=o/n              3.1/3.4/3.5 that repo's videos: on its main version (its tree is loaded only now), and, when
//                          there are none there or the user asks, in its other places (branches: review rounds and Claude's
//                          working copies first, newest first; a budget of tree reads per pass, "Look in N more places")
//   #permissions[&account=a]  what the Scrubline app can do on each account (hosted/permissions.js), filtered to one
//                          account from the studio and the repo pages; Home shows a card when something needs approval
//   #repo=o/n&project=p[&branch=b]   3.2/3.3 where the notes go: start a review round from the version the video is
//                          in (b, or the main version), continue one, or write to b / the main version directly (asked
//                          first), then Open -> ?repo=&branch=&project= (the studio). 9.4 when the link doesn't open.
//
// Words: a scrubline/* branch is a review round, claude/* is Claude's working copy, the default branch is the main
// version; the branch name stays beside them as mono text for builders.
//
// Lists are cached in sessionStorage for a few minutes; Refresh (in the bar) drops the cache. Everything from GitHub is
// escaped before it reaches the page. Thumbnails are neutral art: the broker runs no project code and its CSP shows no
// images from the repository, so there are no frames of the film here.
(() => {
  "use strict";
  const TTL = 5 * 60 * 1000;
  const README = "https://github.com/incognitoluke/Scrubline#what-a-project-needs";
  const TOKEN_NEW = "https://github.com/settings/personal-access-tokens/new";
  const NAME_OK = (full) => { const [o = "", n = "", x] = String(full).split("/"); return x === undefined && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(o) && /^[A-Za-z0-9._-]{1,100}$/.test(n) && !/^\.+$/.test(n); };
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "edit";   // as src/git.mjs
  const SESSION = /^(scrubline|claude)\//;
  const FILL = 4;                                                          // repositories Home looks inside per visit (3 calls each)

  // Icons: inline SVG (the broker's CSP has no data: images, so sl.css's mask icons can't be used here)
  const P = {
    github: "<path d='M9 19c-4 1.3-4-2-5.5-2.5M15 21v-3.4c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6.2 0C6.6 2.9 5.6 3.2 5.6 3.2a4.3 4.3 0 0 0-.1 3.2A4.6 4.6 0 0 0 4.2 9.6c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21'/>",
    plus: "<path d='M12 5v14M5 12h14'/>", down: "<path d='M6 9l6 6 6-6'/>", right: "<path d='M9 6l6 6-6 6'/>",
    search: "<circle cx='11' cy='11' r='6.5'/><path d='M16 16l4 4'/>", check: "<path d='M5 12.5l4.5 4.5L19 7'/>", x: "<path d='M6 6l12 12M18 6L6 18'/>",
    alert: "<path d='M12 3.5l9.5 16.5h-19z'/><path d='M12 10v4.5M12 17.2v.3'/>", lock: "<rect x='5' y='11' width='14' height='9'/><path d='M8 11V8a4 4 0 0 1 8 0v3'/>",
    clock: "<circle cx='12' cy='12' r='8'/><path d='M12 7.5V12l3 2'/>", refresh: "<path d='M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4h-4'/>",
    external: "<path d='M14 5h5v5M19 5l-8 8M17 14v5H5V7h5'/>", pin: "<path d='M5 4h14v12h-8l-6 4z'/>",
    offline: "<path d='M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18zM4 4l16 16'/>",
    link: "<path d='M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'/>",
  };
  const I = (n, size = "") => `<svg class="sl-i${size ? " " + size : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${n === "check" ? 2 : 1.6}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[n]}</svg>`;
  const MARK = (accent) => `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d="M2 15v4M6 13v6M10 15v4M18 15v4" stroke="currentColor" stroke-width="1.5"/><path d="M14 4v16" stroke="${accent}" stroke-width="2"/><path d="M11 2h6l-3 4z" fill="${accent}"/></svg>`;

  function start(K) {
    const { G, $, esc, enc, gh, ghJSON, auth } = K;
    const main = $("b-main");
    main.classList.add("d-scroll");
    const kind = () => (auth.get() || {}).kind || null;                     // "app" | "pat" | null
    const PFX = `scrubline.dash.v2.${G.login || "anon"}.`;
    const cache = {
      get(k) { try { const v = JSON.parse(sessionStorage.getItem(PFX + k) || "null"); return v && Date.now() - v.at < TTL ? v.data : null; } catch { return null; } },
      set(k, data) { try { sessionStorage.setItem(PFX + k, JSON.stringify({ at: Date.now(), data })); } catch {} },
      clear() { try { for (const k of Object.keys(sessionStorage)) if (k.startsWith("scrubline.dash.")) sessionStorage.removeItem(k); } catch {} },
      drop(...keys) { try { for (const k of Object.keys(sessionStorage)) if (keys.some((x) => k.startsWith(PFX + x))) sessionStorage.removeItem(k); } catch {} },
    };
    const loading = new Map();                                              // one request per key at a time (the round states and a scan both want the branch list)
    const cached = async (k, load) => {
      const hit = cache.get(k); if (hit) return hit;
      if (loading.has(k)) return loading.get(k);
      const p = (async () => { try { const v = await load(); cache.set(k, v); return v; } finally { loading.delete(k); } })();
      loading.set(k, p); return p;
    };
    const R = (full) => { const [o, n] = full.split("/"); return `/repos/${encodeURIComponent(o)}/${encodeURIComponent(n)}`; };
    const ago = (iso) => {
      const s = (Date.now() - new Date(iso)) / 1000;
      if (!iso || isNaN(s)) return "";
      return s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + " min ago" : s < 79200 ? Math.round(s / 3600) + " h ago" : s < 172800 ? "yesterday" : s < 604800 ? Math.round(s / 86400) + " days ago"
        : new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
    };
    const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
    const html = (h, { auth: isAuth = false } = {}) => { document.body.classList.toggle("d-auth", isAuth); main.innerHTML = `<div class="d">${h}</div>`; main.scrollTop = 0; };
    const route = () => { const q = new URLSearchParams(location.hash.slice(1)); return { repo: q.get("repo"), project: q.get("project"), branch: q.get("branch"), page: /^#(signin|signin-token|install)$/.test(location.hash) ? location.hash.slice(1) : null,
      perms: q.has("permissions"), account: q.get("account") }; };
    const hash = (repo, project, branch) => "#" + new URLSearchParams({ ...(repo ? { repo } : {}), ...(project != null ? { project } : {}), ...(branch ? { branch } : {}) }).toString();
    const BRANCH_OK = (b) => typeof b === "string" && b.length > 0 && b.length <= 255 && !/\.\.|[\x00-\x20~^:?*[\\]|^\/|\/$|@\{|\.lock$|^-/.test(b);
    const ext = (href, label, cls = "sl-btn sl-btn--quiet", icon = "external") => `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${I(icon, "sm")}${label}</a>`;
    const firstName = () => (typeof G.name === "string" && G.name.trim() ? G.name.trim().split(/\s+/)[0] : G.login || "");
    const greeting = () => { const h = new Date().getHours(); return `Good ${h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}${firstName() ? ", " + firstName() : ""}.`; };
    // plain words for places (branches); the branch name stays as secondary mono text
    const placeKind = (name, dflt) => (name === dflt ? "main" : /^scrubline\//.test(name) ? "round" : /^claude\//.test(name) ? "claude" : "other");
    const PLACE = { main: "Main version", round: "Review round", claude: "Claude’s working copy", other: "Another version" };
    const placeName = (name, dflt) => PLACE[placeKind(name, dflt)];
    const PHRASE = { main: "the main version", round: "a review round", claude: "Claude’s working copy", other: "another version" };
    const phrase = (name, dflt) => PHRASE[placeKind(name, dflt)];
    const GROUPS = [["main", "Main version"], ["round", "Review rounds"], ["claude", "Claude’s working copies"], ["other", "Other branches"]];
    /** A <select> of every branch, grouped by kind (main version, review rounds, Claude's working copies, other branches), `current` selected; `all` adds "All branches" (value ""). */
    const branchSelect = (id, br, dflt, current, all) => {
      const names = br.map((b) => b.name);
      if (current && !names.includes(current)) names.push(current);
      const opt = (n) => `<option value="${esc(n)}"${n === current ? " selected" : ""}>${esc(n)}</option>`;
      return `<select class="sl-input d-mono d-branchsel" id="${id}">${all ? `<option value=""${current ? "" : " selected"}>All branches</option>` : ""}${GROUPS.map(([k, label]) => {
        const g = names.filter((n) => placeKind(n, dflt) === k);
        return g.length ? `<optgroup label="${esc(label)}">${g.map(opt).join("")}</optgroup>` : ""; }).join("")}</select>`;
    };
    const dur = (s) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "");
    const ratio = (w, h) => { if (!w || !h) return ""; const g = (a, b) => (b ? g(b, a % b) : a), d = g(w, h); return `${w / d}:${h / d}`; };
    const bytes = (n) => (n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB");
    const prettyDir = (d, full) => { const s = d ? d.split("/").pop() : full.split("/")[1]; const t = s.replace(/[-_]+/g, " ").trim(); return t ? t[0].toUpperCase() + t.slice(1) : s; };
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
    const avatarOK = (url) => typeof url === "string" && url.startsWith("https://avatars.githubusercontent.com/");
    const avatar = (url, name, cls = "sl-av sl-av--sm") => `<span class="${cls}" aria-hidden="true">${avatarOK(url) ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : esc(String(name || "?").slice(0, 2).toUpperCase())}</span>`;
    const lockChip = `<span class="sl-chip">${I("lock", "sm")}PRIVATE</span>`;

    // ------------------------------------------------------------------ the bar on Home: "Add repositories"
    function bar() {
      const acct = $("b-account");
      if (!$("d-addbar") && K.appInstallURL) acct.insertAdjacentHTML("beforebegin", `<a class="b-btn d-barbtn" id="d-addbar" href="#install">${I("plus")}<span class="d-barlabel">Add repositories</span></a>`);
      if ($("d-addbar")) { $("d-addbar").hidden = !auth.get(); $("d-addbar").setAttribute("aria-label", "Add repositories"); }
    }

    // ------------------------------------------------------------------ 1.2–1.3 sign-in pages (split: art left, form right)
    // the sign-in scene (hosted/auth-scene.js): the office painting, and the form as a letterhead on it
    const authPage = (state, body) => window.ScrublineAuthScene ? window.ScrublineAuthScene(state, body, { home: location.pathname + location.search })
      : `<div class="mm-auth"><main class="mm-auth__card" aria-labelledby="auth-h">${body}</main></div>`;
    /** The landing (hosted/landing.js, when it's there) or the sign-in page. */
    function landing() {
      if (window.ScrublineLanding && typeof window.ScrublineLanding.render === "function") {
        document.body.classList.remove("d-auth");
        return window.ScrublineLanding.render(main, { signIn: () => { location.hash = "#signin"; }, tokenSignIn: () => { location.hash = "#signin-token"; },
          sampleLink: K.studioLink("incognitoluke/Scrubline", "main", "examples/northstar-launch") });
      }
      return signin(false);
    }
    function signin(tokenOpen) {
      const gh = !!K.C.clientId;
      html(authPage("signin", `
        <div class="d-auth__head"><h1 id="auth-h" class="t-display-l">Open the videos you already work on.</h1>
          <p class="t-body-m c-2">Scrubline uses your GitHub account to open the projects you can see there. We never see your password, and your videos stay in GitHub.</p></div>
        ${gh ? `<button class="sl-btn sl-btn--primary sl-btn--lg d-wide" id="d-signin" type="button">${I("github", "lg")}Continue with GitHub</button>
          <p class="t-caption c-3 d-auth__tight">First time? GitHub asks which repositories Scrubline may open. You can change that later.</p>`
          : `<p class="t-body-s c-2">GitHub sign-in isn't set up on this Scrubline. Sign in with a GitHub token below.</p>`}
        <details class="d-more" id="d-pat"${tokenOpen || !gh ? " open" : ""}>
          <summary class="t-body-s c-2">Other ways to sign in</summary>
          <div class="d-more__body">
            <p class="t-body-s c-2">For self-hosted Scrubline or locked-down organisations: paste a fine-grained GitHub token with <b>Contents: Read and write</b> on your video repositories. It stays in this browser and is only sent to GitHub.</p>
            <div class="sl-field"><label for="d-pat-input">GitHub token</label><input id="d-pat-input" class="sl-input d-mono" type="password" placeholder="github_pat_…" autocomplete="off" spellcheck="false"></div>
            <p class="sl-help is-error" id="d-pat-msg" role="alert"></p>
            <div class="d-row"><button class="sl-btn" id="d-pat-save" type="button">Sign in with token</button>${ext(TOKEN_NEW, "Create a token on GitHub")}</div>
          </div>
        </details>
        <p class="t-caption c-3">No account? You can watch public videos without signing in; commenting needs one.</p>`), { auth: true });
      // back to the studio that sent you here (broker.js goSignIn), otherwise to Home
      const takeNext = () => { const n = K.nextURL(); try { sessionStorage.removeItem("scrubline.next"); } catch {} return n; };
      $("d-signin")?.addEventListener("click", () => { const n = takeNext(); history.replaceState(null, "", location.pathname + location.search); K.signInWithGitHub(n || location.href); });
      const save = async () => { const b = $("d-pat-save"); b.disabled = true; $("d-pat-msg").textContent = "";
        const n = K.nextURL();
        if (location.hash) history.replaceState(null, "", location.pathname + location.search);
        const m = await K.savePat($("d-pat-input").value, n); if (!m) { try { sessionStorage.removeItem("scrubline.next"); } catch {} } if (m) { $("d-pat-msg").textContent = m; b.disabled = false; } };
      $("d-pat-save").addEventListener("click", save);
      $("d-pat-input").addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
      if (tokenOpen) $("d-pat-input").focus();
    }
    function install() {
      if (!K.appInstallURL) { location.replace("#"); return; }
      html(authPage("install", `
        <div class="d-auth__head"><div class="d-auth__title"><img class="d-auth__logo" src="/favicon.svg" alt="" width="56" height="56"><h1 id="auth-h" class="t-display-l d-auth__h--s">Choose which repositories Scrubline can open.</h1></div>
          <p class="t-body-s c-2">GitHub shows a list. Pick the ones that hold your videos, and you’ll come straight back here. About 30 seconds.</p></div>
        <ol class="d-numbered">
          <li><span class="t-mono c-3">01</span><span class="t-body-s">Choose <b>Only select repositories</b> and tick the ones with your videos.</span></li>
          <li><span class="t-mono c-3">02</span><span class="t-body-s">Press <b>Install</b>. Not an owner? GitHub sends the request to one.</span></li>
          <li><span class="t-mono c-3">03</span><span class="t-body-s">You land back on the page you started from.</span></li>
        </ol>
        <div class="d-cancant">
          <div><span class="t-label d-can">Scrubline can</span><ul class="t-caption c-2"><li>Read the video’s files</li><li>Save comments and edits as new versions</li><li>Start review rounds</li></ul></div>
          <div><span class="t-label d-cant">Scrubline can’t</span><ul class="t-caption c-2"><li>See repositories you didn’t pick</li><li>Change settings, or delete anything but its own finished review rounds</li><li>Read issues or secrets</li></ul></div>
        </div>
        <div class="d-row"><a class="sl-btn sl-btn--primary sl-btn--lg" id="d-install-go" href="${esc(K.appInstallURL)}">${I("github")}Continue on GitHub</a><a class="sl-btn sl-btn--lg sl-btn--quiet" href="#">Not now</a></div>`), { auth: true });
      // GitHub sends people to /auth/callback.html after installing; callback.js comes back to the page saved here (Home)
      $("d-install-go").addEventListener("click", () => { try { localStorage.setItem("scrubline.installReturn", location.origin + location.pathname + location.search); } catch {} });
    }

    // ------------------------------------------------------------------ the data: repositories, and the videos in them
    async function loadRepos(onProgress) {
      if (kind() === "app") {
        try {
          const installs = K.perms                                          // one /user/installations read, shared with the Permissions check
            ? await (async () => { const v = await K.perms.installations(); if (v.token) throw Object.assign(new Error("not an App token"), { status: v.status === 404 ? 404 : 403 });
                return v.list.map((i) => ({ id: i.id, account: i.account.login, avatar: i.account.avatar, selection: i.selection, url: i.url })); })()
            : await cached("installs", async () => (await all("/user/installations", (j) => j.installations)).map((i) => ({ id: i.id, account: i.account?.login || "", avatar: i.account?.avatar_url || null,
                selection: i.repository_selection === "all" ? "all" : "selected", url: typeof i.html_url === "string" && /^https:\/\/github\.com\//.test(i.html_url) ? i.html_url : null })));
          const groups = [];
          for (const [n, i] of installs.entries()) {
            onProgress?.(n + 1, installs.length);
            groups.push({ id: i.id, account: i.account, avatar: i.avatar, selection: i.selection, url: i.url, repos: await cached("inst." + i.id, async () => (await all(`/user/installations/${encodeURIComponent(i.id)}/repositories`, (j) => j.repositories)).map(slim)) });
          }
          return { groups, via: "app" };
        } catch (e) { if (e.status !== 403 && e.status !== 404) throw e; }   // not an App token after all: fall back
      }
      const repos = await cached("userrepos", async () => (await all("/user/repos?sort=pushed&affiliation=owner,collaborator,organization_member", (j) => j, 3)).map(slim));
      const by = new Map(); for (const r of repos) { if (!by.has(r.owner)) by.set(r.owner, { account: r.owner, avatar: r.avatar, repos: [] }); by.get(r.owner).repos.push(r); }
      return { groups: [...by.values()], via: "token" };
    }
    async function repoInfo(full) {
      return cached("repo." + full, async () => {
        const r = await ghJSON(R(full));
        const x = await gh(`${R(full)}/commits/${enc(r.default_branch)}`, { accept: "application/vnd.github.sha" });
        if (!x.ok) throw Object.assign(new Error(`GitHub ${x.status} reading ${r.default_branch}`), { status: x.status });
        const head = (await x.text()).trim();
        if (!/^[0-9a-f]{40}$/.test(head)) throw new Error("GitHub returned an unexpected commit id.");
        return { full: r.full_name, defaultBranch: r.default_branch, private: !!r.private, head, pushed: r.pushed_at || null, push: r.permissions ? !!r.permissions.push : null };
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
    /** A project's best picture when it has no thumbnail yet: an image from its own files, named like a poster, or the largest. */
    function posterOf(files, pre) {
      const img = files.filter((e) => /\.(jpe?g|png|webp|avif|gif|svg)$/i.test(e.path) && e.size > 200 && e.size < 2e6 && !/(^|\/)(node_modules|dist|\.[^/]*)\//.test(e.path.slice(pre.length)) && !/favicon|sprite|icon-\d/i.test(e.path));
      const score = (e) => { const n = e.path.slice(pre.length).toLowerCase(), raster = !/\.svg$/.test(n);
        return (/(^|[^a-z])(poster|thumb|thumbnail|cover|hero|still|key ?art|keyframe|preview|banner|title|background|bg)([^a-z]|$)/.test(n) ? 4e6 : 0) + (raster ? 2e6 : 0) + (/^assets\//.test(n) ? 1e6 : 0) + Math.min(e.size, 1e6); };
      return img.sort((a, b) => score(b) - score(a))[0] || null;
    }
    const rootTag = (h) => (h.match(/<[^>]*\bdata-composition-id="main"[^>]*>/) || [])[0];
    const attr = (tag, n) => (tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1];
    /**
     * Hyperframes projects at a commit: a folder with index.html (data-composition-id="main") and compositions/, as the
     * broker finds them. One API call (the tree); index.html (and a format folder's, meta.json's name, the comments
     * file) from raw for a public repo. Cached by commit, and by tree, so another commit with the same files doesn't
     * read them again. All of it is real: sizes, length, scenes and files come from the tree and the root element.
     */
    async function projectsAt(info, commit) {
      return cached(`projects.${info.full}.${commit}`, async () => {
        const t = await ghJSON(`${R(info.full)}/git/trees/${commit}?recursive=1`);
        const byTree = cache.get(`ptree.${info.full}.${t.sha}`);
        if (byTree) return byTree;
        const blobs = t.tree.filter((e) => e.type === "blob"), paths = blobs.map((e) => e.path);
        const has = (p) => paths.includes(p);
        const isProject = (d) => paths.some((p) => p.startsWith((d ? d + "/" : "") + "compositions/"));
        const dirs = paths.filter((p) => /(^|\/)index\.html$/.test(p)).map((p) => p.replace(/\/?index\.html$/, ""))
          .filter((d) => !/(^|\/)(node_modules|dist|\.[^/]*)(\/|$)/.test(d)).filter(isProject)
          .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
        const out = [];
        for (const d of dirs.slice(0, 20)) {
          if (out.some((o) => o.dir === "" || d.startsWith(o.dir + "/"))) continue;   // nothing inside a project is another project (as src/studio.mjs)
          const pre = d ? d + "/" : "";
          const tag = rootTag(await fileText(info, commit, pre + "index.html"));
          if (!tag) continue;
          const w = +attr(tag, "data-width"), hh = +attr(tag, "data-height"), du = +attr(tag, "data-duration");
          const formats = [{ name: "", w, h: hh }];
          const subs = [...new Set(paths.filter((p) => p.startsWith(pre) && /^[^/]+\/index\.html$/.test(p.slice(pre.length))).map((p) => p.slice(pre.length).split("/")[0]))]
            .filter((s) => s !== "compositions" && s !== "assets" && !s.startsWith(".") && isProject(pre + s)).slice(0, 3);
          for (const s of subs) { const ft = rootTag(await fileText(info, commit, pre + s + "/index.html")); if (ft) formats.push({ name: s, w: +attr(ft, "data-width"), h: +attr(ft, "data-height") }); }
          let title = "";
          if (has(pre + "meta.json")) { try { const m = JSON.parse(await fileText(info, commit, pre + "meta.json")); if (typeof m.name === "string") title = m.name.trim().slice(0, 120); } catch {} }
          let notes = null;
          if (has(pre + ".scrubline/comments.json")) { try { const c = JSON.parse(await fileText(info, commit, pre + ".scrubline/comments.json")); if (Array.isArray(c)) { const cs = c.filter((x) => x && x.kind !== "marker"); notes = { total: cs.length, open: cs.filter((x) => x.status !== "resolved").length }; } } catch {} }
          const mine = blobs.filter((e) => e.path.startsWith(pre) && !out.some((o) => o.dir && e.path.startsWith(o.dir + "/")));
          const tb = blobs.find((e) => e.path === pre + ".scrubline/thumb.jpg" && e.size > 0 && e.size < 2e6)   // a frame from the first five seconds, made by scrubline_checkpoint
            || posterOf(mine.filter((e) => !(e.path.slice(pre.length).startsWith(".scrubline/"))), pre);                 // else the project's own best image
          out.push({ dir: d, title, w, h: hh, dur: du || 0, size: w && hh ? `${w}×${hh}` : "", length: du ? `${du.toFixed(du < 10 ? 2 : 1)} s` : "",
            formats: formats.map((f) => ({ name: f.name, ratio: ratio(f.w, f.h), size: f.w && f.h ? `${f.w}×${f.h}` : "" })),
            scenes: paths.filter((p) => p.startsWith(pre + "compositions/") && /^[^/]+\.html$/.test(p.slice((pre + "compositions/").length))).length,
            files: mine.length, bytes: mine.reduce((n, e) => n + (e.size || 0), 0), notes,
            thumb: tb ? { sha: tb.sha, ref: commit, path: tb.path, full: info.full, private: info.private, asset: !tb.path.endsWith(".scrubline/thumb.jpg") } : null });
        }
        const res = { list: out, truncated: !!t.truncated, tree: t.sha };
        cache.set(`ptree.${info.full}.${t.sha}`, res);
        return res;
      });
    }
    const vTitle = (p, full) => p.title || prettyDir(p.dir, full);
    const fmtList = (p) => [...new Set(p.formats.map((f) => f.ratio).filter(Boolean))];
    /** A branch's head commit (1 call; cached). */
    async function headOf(info, branch) {
      if (branch === info.defaultBranch) return info.head;
      return cached(`head.${info.full}.${branch}`, async () => {
        const r = await gh(`${R(info.full)}/commits/${enc(branch)}`, { accept: "application/vnd.github.sha" });
        if (r.status === 404 || r.status === 422) throw Object.assign(new Error(`There's no branch ${branch} in ${info.full}.`), { status: 404, said: `${r.status} on /commits/${branch}` });
        if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status} reading ${branch}`), { status: r.status });
        const sha = (await r.text()).trim();
        if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GitHub returned an unexpected commit id.");
        return sha;
      });
    }
    // Thumbnails: the project's .scrubline/thumb.jpg (a frame from the first five seconds, made when Claude checkpoints
    // a round) when there is one, otherwise the cutting-mat texture. One rectangle in the film's shape, everywhere. The bytes come from raw (public) or
    // the API (private) and are shown through a blob: URL, only if they really are a JPEG.
    // Several sources are tried in order (data-thumb holds their keys): a session's own branch first, then the main version.
    const thumbs = new Map();                                                // key -> { src: { full, ref, path, sha?, private?, asset? }, url? }
    const keyOf = (t) => t.sha ? "sha:" + t.sha : `ref:${t.full}@${t.ref}:${t.path}`;
    const remember = (t) => { if (!t) return null; const k = keyOf(t); if (!thumbs.has(k)) thumbs.set(k, { src: t }); return k; };
    const tAttr = (...ts) => { const ks = ts.map(remember).filter(Boolean); return ks.length ? ` data-thumb="${esc(ks.join(" "))}"` : ""; };
    const thumb = (p, ...more) => `<span class="d-thumb${p && p.h > p.w ? " d-thumb--v" : ""}"${tAttr(...more, p && p.thumb)} aria-hidden="true"></span>`;
    const stripOf = (p) => `<span class="d-thumb d-thumb--row${p && p.h > p.w ? " d-thumb--v" : ""}"${tAttr(p && p.thumb)} aria-hidden="true"></span>`;
    /** An image's type from its first bytes (never from its name): what Home is willing to show. */
    const sniff = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "image/png"
      : b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 ? "image/gif" : b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? "image/webp"
      : String.fromCharCode(...b.slice(4, 12)) === "ftypavif" ? "image/avif" : /<svg[\s>]/i.test(new TextDecoder().decode(b.slice(0, 2048))) ? "image/svg+xml" : null;
    // A source pinned by blob sha never changes; one named by a branch (a session's own round, or HEAD) is the branch's
    // latest frame, so it's read again (revalidated, not from the browser cache) once it's a minute old.
    const REF_TTL = 60 * 1000;
    async function thumbURL(k) {
      const t = thumbs.get(k); if (!t) return null;
      if (t.url !== undefined && (t.src.sha || Date.now() - t.at < REF_TTL)) return t.url;
      t.at = Date.now();
      t.url = (async () => {
        const s = t.src; let r = null;
        if (!s.private) r = await fetch(`${K.RAW}/${enc(s.full)}/${enc(s.ref)}/${enc(s.path)}`, { cache: s.sha ? "force-cache" : "no-cache", credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);   // public: raw, no API budget
        if ((!r || !r.ok) && s.sha) r = await gh(`${R(s.full)}/git/blobs/${s.sha}`, { accept: "application/vnd.github.raw" }).catch(() => null);
        else if ((!r || !r.ok) && s.private !== false) r = await gh(`${R(s.full)}/contents/${enc(s.path)}${s.ref === "HEAD" ? "" : "?ref=" + encodeURIComponent(s.ref)}`, { accept: "application/vnd.github.raw" }).catch(() => null);   // private, or not known yet
        if (!r || !r.ok) return null;
        const b = new Uint8Array(await r.arrayBuffer()), type = b.length > 12 && b.length <= 2e6 ? sniff(b) : null;
        return type ? { url: URL.createObjectURL(new Blob([b], { type })), asset: !!s.asset } : null;
      })().catch(() => null);
      return (t.url = await t.url);
    }
    async function hydrateThumbs() {
      for (const el of main.querySelectorAll("[data-thumb]:not(.is-img)")) {
        let got = null; for (const k of el.dataset.thumb.split(" ")) { got = await thumbURL(k); if (got) break; }
        if (!got || !el.isConnected || el.classList.contains("is-img")) continue;
        const img = document.createElement("img"); img.src = got.url; img.alt = ""; img.decoding = "async";
        img.addEventListener("error", () => { el.classList.remove("is-img", "is-asset"); el.replaceChildren(); }, { once: true });
        el.replaceChildren(img); el.classList.add("is-img"); el.classList.toggle("is-asset", got.asset);
      }
    }
    let thumbTimer = 0;
    new MutationObserver(() => { clearTimeout(thumbTimer); thumbTimer = setTimeout(hydrateThumbs, 30); }).observe(main, { childList: true, subtree: true });

    // ------------------------------------------------------------------ 2.x Home
    /** A video's title, if this tab has already read its project (no API call for it). */
    /** A recent session's thumbnail: its own branch's frame (raw for public repos; one call for a private one we know of), then the main version's. */
    function recentThumb(x) {
      const p = knownProject(x.repo, x.project || ""), dir = x.project && x.project !== "." ? x.project + "/" : "";
      const ri = cache.get("repo." + x.repo), priv = ri ? ri.private : p && p.thumb ? p.thumb.private : undefined;   // undefined: not read yet (raw, then the API)
      const at = (ref) => ({ full: x.repo, ref, path: dir + ".scrubline/thumb.jpg", private: priv });
      const own = x.branch && /^[\w./-]{1,200}$/.test(x.branch) ? at(x.branch) : null;
      return thumb(p, own, p ? null : at("HEAD"));                           // the round's latest frame, then the main version's
    }
    function knownProject(repo, dir) {
      try {
        for (const k of Object.keys(sessionStorage)) {
          if (!k.startsWith(`${PFX}projects.${repo}.`)) continue;
          const p = (cache.get(k.slice(PFX.length)) || { list: [] }).list.find((x) => x.dir === dir);
          if (p) return p;
        }
      } catch {}
      return null;
    }
    function knownTitle(repo, dir) {
      try {
        for (const k of Object.keys(sessionStorage)) {
          if (!k.startsWith(`${PFX}projects.${repo}.`)) continue;
          const p = (cache.get(k.slice(PFX.length)) || { list: [] }).list.find((x) => x.dir === dir);
          if (p) return vTitle(p, repo);
        }
      } catch {}
      return prettyDir(dir, repo);
    }
    function recentHTML() {
      const list = K.recent.get();
      if (!list.length) return "";
      return `<section class="d-recent" aria-labelledby="d-recent-h"><div class="d-sechead"><h2 id="d-recent-h" class="t-mono-label c-3">Continue where you left off</h2><span class="t-caption c-3">kept in this browser</span></div>
        <ul>${list.map((x) => { const k = placeKind(x.branch, null), round = k === "other" ? x.branch : PLACE[k];
          return `<li><a href="${esc(K.studioLink(x.repo, x.branch, x.project))}">${recentThumb(x)}<span class="d-recent__text"><b class="t-body-s-strong">${esc(knownTitle(x.repo, x.project || ""))}</b>
            <span class="t-caption c-2">${esc(round)} · ${esc(x.repo.split("/")[1])}</span><span class="t-caption d-news">${I("clock", "sm")}Opened ${esc(ago(x.at))}</span></span></a></li>`; }).join("")}</ul></section>`;
    }
    const homeShell = (sub, body, query = "") => `<div class="d-wrap d-page">
        <div class="d-hello"><div><h1 class="t-display-l">${esc(greeting())}</h1><p class="t-body-m c-2" id="d-sub">${sub}</p></div>
          <label class="sl-search">${I("search")}<span class="vh">Search videos and repositories</span><input class="sl-input sl-input--lg" id="d-search" type="search" placeholder="Search videos and repositories" autocomplete="off" spellcheck="false" value="${esc(query)}"></label></div>
        <div id="d-permcard"></div>${recentHTML()}<div id="d-body">${body}</div></div>`;
    const banner = () => `<div id="d-banner"></div>`;
    const openOther = `<form class="d-other" id="d-other" hidden><label for="d-other-input">Open a repository by name</label>
        <div class="d-row"><input id="d-other-input" class="sl-input d-mono" placeholder="owner/name" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="sl-btn" type="submit">Open</button></div></form>`;
    const wireOther = () => {
      for (const b of main.querySelectorAll(".d-openname")) b.addEventListener("click", () => { $("d-other").hidden = false; $("d-other-input").focus(); });
      $("d-other")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = $("d-other-input").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "");
        if (!NAME_OK(v)) { $("d-other-input").setCustomValidity("Type it as owner/name"); $("d-other-input").reportValidity(); return; }
        location.hash = hash(v);
      });
    };
    const tried = [];                                                        // times the repository list failed (2.5)
    let retryTimer = null;
    async function home(my) {
      clearTimeout(retryTimer);
      const shell = (sub, body) => { html(banner() + homeShell(sub, body, $("d-search")?.value || "")); };
      const recentN = K.recent.get().length;
      shell("Loading your videos…", loadingHTML("Asking GitHub for your repositories"));
      let data;
      try {
        data = await loadRepos((i, n) => { if (my === seq && $("d-loadstatus") && n > 1) $("d-loadstatus").textContent = `Asking GitHub for your repositories · ${i} of ${n} accounts`; });
      } catch (e) {
        if (my !== seq) return;
        tried.push(Date.now()); if (tried.length > 3) tried.shift();
        const next = Date.now() + 2 * 60_000;
        shell(recentN ? "Your recent sessions are below; the full list didn’t load." : "The list of your videos didn’t load.", `
          <section class="d-panel d-panel--split" id="d-error">
            <div class="sl-empty"><span class="sl-status sl-status--conflict">${I("offline", "sm")}GitHub didn’t answer</span>
              <h2 class="t-display-m">We couldn’t load your videos.</h2>
              <p class="t-body-m c-2">${e.status ? `GitHub returned an error (${esc(e.status)})` : "GitHub didn’t answer"} while we listed your repositories. Your videos, notes and edits are safe: they live in GitHub, not in Scrubline.${recentN ? " Recent sessions above still open." : ""}</p>
              <div class="d-row"><button class="sl-btn sl-btn--primary sl-btn--lg" id="d-retry" type="button">${I("refresh")}Try again</button>${ext("https://www.githubstatus.com/", "GitHub status", "sl-btn sl-btn--lg sl-btn--quiet")}</div>
            </div>
            <dl class="sl-kv sl-kv--wide"><dt>What failed</dt><dd>Listing repositories${G.login ? " for @" + esc(G.login) : ""}</dd><dt>Tried</dt><dd>${tried.map((t) => esc(K.clock(t))).join(" and ")}</dd><dt>Next try</dt><dd>Automatically at ${esc(K.clock(next))}</dd></dl>
          </section>`);
        $("d-retry").addEventListener("click", () => { cache.clear(); render(); });
        retryTimer = setTimeout(() => { if (my === seq) render(); }, next - Date.now());
        return;
      }
      if (my !== seq) return;
      tried.length = 0;
      const repos = data.groups.flatMap((g) => g.repos.map((r) => ({ ...r, group: g })));
      if (!repos.length) return empty(data.via);
      // look inside the most recently pushed few (cached); the rest are listed to open
      const order = repos.slice().sort((a, b) => String(b.pushed || "").localeCompare(String(a.pushed || "")));
      const found = new Map();                                               // full -> { info, list } | { error }
      for (const r of order) { const info = cache.get("repo." + r.full), p = info && cache.get(`projects.${r.full}.${info.head}`); if (p) found.set(r.full, { info, list: p.list }); }
      const todo = order.filter((r) => !found.has(r.full)).slice(0, Math.max(0, FILL - found.size));
      let sort = "activity";
      const draw = () => {
        if (my !== seq) return;
        const q = ($("d-search")?.value || "").trim();
        const checking = todo.filter((r) => !found.has(r.full)).length;
        const withVideos = order.filter((r) => found.get(r.full)?.list?.length);
        const rest = order.filter((r) => !found.get(r.full)?.list?.length);
        const nVideos = withVideos.reduce((n, r) => n + found.get(r.full).list.length, 0);
        const sorted = sort === "name" ? withVideos.slice().sort((a, b) => a.full.localeCompare(b.full)) : withVideos;
        const body = `<section class="d-videos" aria-labelledby="d-vids-h">
            <div class="d-sechead"><h2 id="d-vids-h" class="t-title-l">Your videos</h2><span class="t-caption c-3" id="d-count">${esc(plural(nVideos, "video"))} in ${esc(plural(withVideos.length, "repository", "repositories"))}${checking ? ` · looking in ${checking} more…` : ""}</span>
              <button class="sl-btn sl-btn--sm sl-btn--quiet d-sort" id="d-sort" type="button">Sort: ${sort === "name" ? "name" : "last activity"}${I("down", "sm")}</button></div>
            ${checking ? `<div class="sl-progress sl-progress--short" role="progressbar" aria-label="Looking inside your repositories" aria-valuemin="0" aria-valuemax="${todo.length}" aria-valuenow="${todo.length - checking}">${todo.map((r) => `<i${found.has(r.full) ? "" : ' class="todo"'}></i>`).join("")}</div>` : ""}
            <div id="d-groups">${sorted.map((r) => repoGroup(r, found.get(r.full))).join("")}</div>
            ${rest.length ? `<section class="d-others" id="d-others"><div class="d-sechead"><h3 class="t-mono-label c-3">${withVideos.length ? "More repositories" : "Your repositories"}</h3><span class="t-caption c-3">open one to look for videos</span></div>
              ${othersByAccount(rest, data).map(({ g, list }) => `<div class="d-acct" data-name="${esc(String(g.account).toLowerCase())}">
                <div class="d-acct__head">${avatar(g.avatar, g.account)}<b>${esc(g.account)}</b><span class="t-caption c-3">${esc(plural(list.length, "repository", "repositories"))}${data.via === "app" ? (g.selection === "all" ? " · all of them" : " · the ones you picked") : ""}</span>
                  ${data.via === "app" && g.url && g.selection !== "all" ? ext(g.url, "Show more from " + esc(g.account), "sl-btn sl-btn--sm sl-btn--quiet d-acct__more") : ""}</div>
                <ul>${list.map((r) => { const f = found.get(r.full);
                return `<li data-name="${esc(r.full.toLowerCase())}"><a href="${esc(hash(r.full))}"><b>${esc(r.full.split("/")[1])}</b>${r.private ? lockChip : ""}
                  <span class="t-caption c-3">${f && f.list ? "No video in the main version" : f && f.error ? "Couldn’t look inside" : !f && todo.includes(r) ? "Looking…" : r.pushed ? "Updated " + esc(ago(r.pushed)) : ""}</span>${I("right")}</a></li>`; }).join("")}</ul></div>`).join("")}</section>` : ""}
            <div id="d-noresults" hidden></div>
            <aside class="d-footer" aria-labelledby="d-footer-h"><div class="d-footer__text"><h2 class="d-footer__title" id="d-footer-h">Don’t see a repository?</h2>
              <p class="t-body-s c-2">${data.via === "app" ? "GitHub asks which ones Scrubline may use, and you can change that any time." : "Your token decides which repositories Scrubline can see."}</p></div>
              ${K.appInstallURL && data.via === "app" ? `<a class="sl-btn sl-btn--primary" href="#install">${I("plus")}Add repositories</a>` : ext(TOKEN_NEW, "Token settings", "sl-btn")}</aside>
          </section>`;
        $("d-body").innerHTML = body;
        $("d-sub").textContent = recentN ? "Pick up where you left off, or choose a video below." : nVideos ? "Choose a video to review." : "Open a repository to find its videos.";
        $("d-sort").addEventListener("click", () => { sort = sort === "name" ? "activity" : "name"; draw(); });
        wireOther();
        filter(q, repos.length);
        returned(data);
      };
      draw();
      if (data.via === "app" && K.perms) permCard(my);                             // something waiting for approval: one card, above the list
      $("d-search").addEventListener("input", () => filter($("d-search").value.trim(), repos.length));
      for (const r of todo) {                                                // one at a time: the page fills in as each answers
        if (my !== seq) return;
        try { const info = await repoInfo(r.full); found.set(r.full, { info, list: (await projectsAt(info, info.head)).list }); }
        catch (e) { found.set(r.full, { error: e }); }
        draw();
      }
    }
    /** The repositories without a video, one block per user or organization (the account's own order: most recently pushed first). */
    function othersByAccount(rest, data) {
      const by = new Map();
      for (const r of rest) { if (!by.has(r.group)) by.set(r.group, []); by.get(r.group).push(r); }
      const own = String(G.login || "").toLowerCase();
      return [...by].map(([g, list]) => ({ g, list }))
        .sort((a, b) => (String(b.g.account).toLowerCase() === own) - (String(a.g.account).toLowerCase() === own) || String(a.g.account).localeCompare(String(b.g.account)));
    }
    function repoGroup(r, f) {
      return `<div class="d-repo" data-name="${esc(r.full.toLowerCase())}"><div class="d-repo__head">${avatar(r.avatar, r.owner)}<a class="t-title-m" href="${esc(hash(r.full))}">${esc(r.owner)} / ${esc(r.full.split("/")[1])}</a>${r.private ? lockChip : ""}<span class="t-caption c-3">${r.pushed ? "Updated " + esc(ago(r.pushed)) : ""}</span></div>
        <div class="sl-thead" aria-hidden="true"><span class="sl-eyebrow">Video</span><span></span><span class="sl-eyebrow">Length</span><span class="sl-eyebrow">Format</span><span class="sl-eyebrow">Version</span><span class="sl-eyebrow">Notes</span><span class="sl-eyebrow">Last activity</span></div>
        ${f.list.map((p) => { const t = vTitle(p, r.full), fm = fmtList(p);
          return `<a class="sl-prow" data-name="${esc((t + " " + p.dir + " " + r.full).toLowerCase())}" href="${esc(hash(r.full, p.dir))}">${stripOf(p)}
            <span class="sl-prow__title"><b>${esc(t)}</b><code>${esc(p.dir ? p.dir + "/" : "(repository root)")}</code><span class="sl-prow__meta">${esc([r.full.split("/")[1], dur(p.dur), fm.join(" · ")].filter(Boolean).join(" · "))}</span></span>
            <span class="sl-prow__cell"><span class="t-mono">${esc(dur(p.dur) || "–")}</span></span>
            <span class="sl-prow__cell d-formats">${fm.map((x) => `<span class="sl-chip">${esc(x)}</span>`).join("")}</span>
            <span class="sl-prow__cell"><b>Main version</b><span class="d-tech">${esc(f.info.defaultBranch)}</span></span>
            <span class="sl-prow__cell d-notes">${p.notes && p.notes.open ? `<span class="sl-status sl-status--open">${I("pin", "sm")}${esc(p.notes.open)} open</span>` : `<span class="c-3">No notes</span>`}</span>
            <span class="sl-prow__cell"><b>Updated</b>${esc(ago(r.pushed) || "")}</span></a>`; }).join("")}</div>`;
    }
    /** Search: video names, folders and repository names; 2.6 when nothing matches. */
    function filter(q, n) {
      const s = q.toLowerCase();
      for (const el of main.querySelectorAll("#d-groups .sl-prow, #d-others li")) el.hidden = !!s && !el.dataset.name.includes(s);
      for (const g of main.querySelectorAll(".d-repo")) { const rows = [...g.querySelectorAll(".sl-prow")]; g.hidden = !!s && !g.dataset.name.includes(s) && !rows.some((x) => !x.hidden); if (!g.hidden && g.dataset.name.includes(s)) rows.forEach((x) => { x.hidden = false; }); }
      for (const g of main.querySelectorAll("#d-others .d-acct")) { const lis = [...g.querySelectorAll("li")]; if (s && g.dataset.name.includes(s)) lis.forEach((li) => { li.hidden = false; }); g.hidden = !!s && !lis.some((li) => !li.hidden); }
      const others = $("d-others"); if (others) others.hidden = !!s && ![...others.querySelectorAll("li")].some((li) => !li.hidden);
      const none = !!s && ![...main.querySelectorAll("#d-groups .d-repo, #d-others")].some((x) => !x.hidden);
      const box = $("d-noresults"); if (!box) return;
      box.hidden = !none;
      for (const el of main.querySelectorAll(".d-videos > .d-sechead, .d-videos > .sl-progress, .d-videos > .d-footer")) el.hidden = none;
      if (!none) return;
      box.innerHTML = `<section class="d-panel"><div class="sl-empty" id="d-noresults-panel">
          <h2 class="t-display-m">Nothing matches “${esc(q)}”.</h2>
          <p class="t-body-m c-2">We searched video names, folders and repository names in the ${esc(plural(n, "repository", "repositories"))} Scrubline can see.</p>
          <ul class="t-body-s c-2 d-bullets"><li>Check the spelling, or try a shorter word.</li><li>If the video is in another repository, Scrubline may not have access to it yet.</li><li>Videos in repositories Scrubline hasn’t looked inside yet are found when you open the repository.</li></ul>
          <div class="d-row">${K.appInstallURL && kind() === "app" ? `<a class="sl-btn sl-btn--primary" href="#install">${I("plus")}Add repositories</a>` : ""}<button class="sl-btn d-openname" type="button">Open by name (owner/repo)</button><button class="sl-btn sl-btn--quiet" id="d-clear" type="button">Clear search</button></div>
          ${openOther.replace('id="d-other"', 'id="d-other2"').replace('id="d-other-input"', 'id="d-other-input2"').replace('for="d-other-input"', 'for="d-other-input2"')}
        </div></section>`;
      $("d-clear").addEventListener("click", () => { $("d-search").value = ""; filter("", n); $("d-search").focus(); });
      box.querySelector(".d-openname").addEventListener("click", () => { $("d-other2").hidden = false; $("d-other-input2").focus(); });
      $("d-other2").addEventListener("submit", (e) => { e.preventDefault(); const v = $("d-other-input2").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "");
        if (!NAME_OK(v)) { $("d-other-input2").setCustomValidity("Type it as owner/name"); $("d-other-input2").reportValidity(); return; } location.hash = hash(v); });
    }
    const loadingHTML = (status) => `<section class="d-loading"><div class="d-sechead"><h2 class="t-title-l">Your videos</h2><span class="t-caption c-2" role="status" id="d-loadstatus">${esc(status)}</span></div>
        <div class="sl-progress sl-progress--short" aria-hidden="true"><i></i><i class="todo"></i></div>
        <div class="d-rule-top">${["60%", "44%", "52%", "38%"].map((w) => `<div class="sl-prow" aria-hidden="true"><span class="sl-skel sl-skel--tall"></span><span><i class="sl-skel d-w${w.slice(0, 2)}"></i><i class="sl-skel d-w30"></i></span><i class="sl-skel"></i><i class="sl-skel"></i><i class="sl-skel"></i><i class="sl-skel"></i><i class="sl-skel"></i></div>`).join("")}</div></section>`;
    /** 2.1: back from installing the GitHub App (the broker saw ?installed=1, and the installation id GitHub sent). */
    function returned(data) {
      if (!G.installed || G.installedShown) return;
      const box = $("d-banner"); if (!box) return;
      const g = data.groups.find((x) => String(x.id) === String(G.installation)) || (data.groups.length === 1 ? data.groups[0] : null);
      const n = g ? g.repos.length : data.groups.reduce((s, x) => s + x.repos.length, 0);
      box.innerHTML = `<div class="sl-banner sl-banner--resolved" role="status"><div class="d-wrap d-banner-in"><span class="d-banner-icon">${I("check")}</span>
        <span><b>Scrubline can now see ${esc(plural(n, "repository", "repositories"))}${g && g.account ? " in " + esc(g.account) : ""}.</b> <span class="c-2">They’re listed below. You can change this on GitHub any time.</span></span>
        <button class="sl-btn sl-btn--sm sl-btn--quiet" id="d-banner-x" type="button" aria-label="Dismiss">${I("x", "sm")}</button></div></div>`;
      $("d-banner-x").addEventListener("click", () => { G.installedShown = true; box.replaceChildren(); });
    }
    /** 2.4: signed in, and Scrubline can't see a single repository yet. */
    function empty(via) {
      const who = firstName();
      html(`<div class="d-wrap d-page"><div class="d-empty-page">
        <div class="sl-empty" id="d-empty"><span class="t-mono-label c-3">Welcome to Scrubline</span>
          <h1 class="t-display-xl">Nothing to review yet${who ? ", " + esc(who) : ""}.</h1>
          <p class="t-body-m c-2">Scrubline shows videos from the GitHub repositories you let it see. Usually the person who builds the video with Claude sends you a link; you can also add repositories yourself.</p>
          <ol class="d-steps3">
            <li><span class="t-mono c-3">01</span><span><b class="t-body-s-strong">Got a link?</b><br><span class="t-caption c-2">Open it here; you’re already signed in.</span></span><span class="sl-status sl-status--resolved">${I("check", "sm")}Signed in</span></li>
            <li><span class="t-mono c-3">02</span><span><b class="t-body-s-strong">Add the repositories with your videos</b><br><span class="t-caption c-2">${via === "app" ? "GitHub asks which ones. Takes about 30 seconds." : "Give your token access to them on GitHub, then press Refresh."}</span></span>${via === "app" && K.appInstallURL ? `<a class="sl-btn sl-btn--primary" href="#install">Add repositories</a>` : ext(TOKEN_NEW, "Token settings", "sl-btn")}</li>
            <li><span class="t-mono c-3">03</span><span><b class="t-body-s-strong">Start a new video from a template</b><br><span class="t-caption c-2">Claude builds it in a repository you choose.</span></span><button class="sl-btn" type="button" disabled>Templates <span class="sl-future">Future</span></button></li>
          </ol>
          <div class="d-row"><button class="sl-btn sl-btn--sm sl-btn--quiet d-openname" type="button">Open a repository by name…</button></div>${openOther}
        </div>
        <figure class="d-figure"><img src="/art/auth-signin.png" alt=""><figcaption class="t-caption">Northstar sample</figcaption></figure>
      </div></div>`);
      wireOther();
    }

    // ------------------------------------------------------------------ other places (branches): which to scan, and the scan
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
      if (!scans.has(info.full)) scans.set(info.full, { commits: new Map(), branches: new Map(), queue: null, running: false, stopped: "", stop: false, at: [0, 0] });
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
    /** Scan up to `budget` new commits in order, updating the page as it goes; stops when the user navigates away or presses Stop. */
    async function scan(my, info, budget) {
      const st = scanState(info);
      if (st.running) return;
      st.running = true; st.stopped = ""; st.stop = false;
      try {
        showFound(my, info);
        st.queue ||= (await branchList(info)).filter((b) => b.name !== info.defaultBranch);
        let used = 0;
        while (st.queue.length && used < budget) {
          if (my !== seq || st.stop) return;                                // navigated away or stopped: the rest stays queued
          const low = K.rate.remaining !== null && K.rate.remaining <= (G.login ? 50 : 5) && Date.now() < K.rate.reset;
          if (low) { st.stopped = `Stopped early: GitHub’s rate limit is nearly used (${K.rate.remaining} left until ${K.clock(K.rate.reset)}).${G.login ? "" : " Sign in for a much higher limit."}`; break; }
          const b = st.queue[0];
          st.at = [used + 1, Math.min(budget, used + st.queue.filter((x) => !st.commits.has(x.sha)).length)];
          progress(my, info);
          try { if (await scanBranch(info, st, b)) used++; } catch (e) { st.stopped = e.message; break; }
          st.queue.shift();
          showFound(my, info);
        }
      } finally { st.running = false; if (my === seq) showFound(my, info); }
    }
    function progress(my, info) {
      if (my !== seq || !$("d-scanbox")) return;
      const st = scanState(info), [i, n] = st.at;
      $("d-scanbox").hidden = !st.running;
      $("d-scan-status").textContent = n ? `Looking in ${i} of ${plural(n, "place")}…` : "Looking in other places…";
      $("d-scan-bar").innerHTML = n ? Array.from({ length: n }, (_, k) => `<i${k < i ? "" : ' class="todo"'}></i>`).join("") : `<i class="todo"></i>`;
    }

    // ------------------------------------------------------------------ 3.1/3.4/3.5 a repository's videos
    const scanBudget = () => (auth.get() ? 10 : 3);                       // tree reads per pass (60 an hour without a token)
    const crumbs = (full, last) => `<nav class="t-body-s c-2 d-crumbs" aria-label="Breadcrumb"><a href="#" class="sl-link">Home</a><span aria-hidden="true">/</span>${last != null ? `<a class="sl-link" href="${esc(hash(full))}">${esc(full.replace("/", " / "))}</a><span aria-hidden="true">/</span><span>${esc(last)}</span>` : `<span>${esc(full.replace("/", " / "))}</span>`}</nav>`;
    async function repoView(my, full, only) {
      html(`<div class="d-wrap d-page">${crumbs(full)}<div class="d-title"><h1 class="t-display-l">${esc(full.split("/")[1])}</h1></div><p class="t-body-s c-2 d-scanbox" role="status">Looking in ${only ? esc(only) : "the main version"}…</p></div>`);
      let info, here, st;
      try {
        info = await repoInfo(full); here = await projectsAt(info, info.head);
        st = scanState(info);
        if (!st.commits.has(info.head)) st.commits.set(info.head, here);
        st.branches.set(info.defaultBranch, { name: info.defaultBranch, sha: info.head, date: null, isDefault: true });
        if (only && only !== info.defaultBranch) {                                                    // one branch picked: look in it (and only it)
          if (!BRANCH_OK(only)) throw Object.assign(new Error("That isn’t a branch name."), { status: 404, said: "not a branch name" });
          const sha = await headOf(info, only);
          const date = (await branchList(info).catch(() => [])).find((b) => b.name === only)?.date || null;
          await scanBranch(info, st, { name: only, sha, date });
          if (st.queue) st.queue = st.queue.filter((b) => b.name !== only);
        }
      } catch (e) { if (my === seq) cantOpen(full, null, only, e, info); return; }
      if (my !== seq) return;
      st.only = only || null;
      html(`<div class="d-wrap d-page">${crumbs(full)}
        <div class="d-title"><h1 class="t-display-l">${esc(full.split("/")[1])}</h1>${info.private ? lockChip : ""}<span class="t-body-s c-2" id="d-repo-sub"></span></div>
        <div class="d-branchpick" id="d-branchpick"><label class="t-body-s-strong" for="d-repo-branch">Viewing from</label>${branchSelect("d-repo-branch", [], info.defaultBranch, st.only, true)}<span class="t-caption c-3" id="d-branchpick-kind">${st.only ? esc(placeName(st.only, info.defaultBranch)) : "Videos from every branch we’ve looked in"}</span></div>
        <div id="d-permnote"></div>
        <div class="d-scanbox" id="d-scanbox" role="status" hidden><div><b class="t-body-s-strong" id="d-scan-status"></b><span class="t-caption c-3">Claude often builds videos in its own working copy first.</span>
          <button class="sl-btn sl-btn--sm sl-btn--quiet" id="d-scan-stop" type="button">Stop</button></div><div class="sl-progress" id="d-scan-bar" aria-hidden="true"></div></div>
        <div id="d-found"></div>
        <div class="d-more-row" id="d-scan-actions"></div>
        <details class="d-builders" id="d-builders"><summary class="t-body-s-strong">For builders: look in a specific branch</summary>${onBranchForm()}</details>
        <!-- HOOK: a "Start a new project from a template" button goes here (not built yet). -->
        <div id="d-template-hook" hidden></div></div>`);
      $("d-scan-stop").addEventListener("click", () => { st.stop = true; });
      const pickBranch = () => { const v = $("d-repo-branch").value; location.hash = hash(full, null, v || null); };
      $("d-repo-branch").addEventListener("change", pickBranch);
      branchList(info).then((br) => {                                        // every branch, so one that isn't main, a round or Claude's can be picked
        if (my !== seq || !$("d-repo-branch")) return;
        $("d-repo-branch").outerHTML = branchSelect("d-repo-branch", br, info.defaultBranch, st.only, true);
        $("d-repo-branch").addEventListener("change", pickBranch);
      }).catch(() => {});
      wireOnBranch(my, info);
      showFound(my, info);
      repoPerm(full).then((px) => { if (my !== seq) return; st.perm = px; permNote(px); showFound(my, info); }).catch(() => {});
      if (!here.list.length && !st.only) scan(my, info, scanBudget());      // nothing in the main version: look elsewhere
      if (auth.get()) branchList(info).then((br) => allRounds(info, br)).then((rs) => { st.rounds = new Map(rs.map((r) => [r.name, r])); if (my === seq) showFound(my, info); }).catch(() => {});
    }
    const onBranchForm = (open) => `<form class="sl-field" id="d-onbranch"><label for="d-onbranch-input">${open ? "For builders: look in a specific branch" : "Branch name"}</label>
        <div class="d-row"><input id="d-onbranch-input" class="sl-input d-mono" placeholder="claude/…" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="sl-btn" type="submit">Look</button></div>
        <p class="sl-help is-error" id="d-onbranch-msg" role="alert"></p></form>`;
    function wireOnBranch(my, info) {
      const st = scanState(info);
      $("d-onbranch")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = $("d-onbranch-input").value.trim(), msg = $("d-onbranch-msg"); msg.textContent = "";
        if (!BRANCH_OK(name)) { msg.textContent = "That isn’t a branch name."; return; }
        if (st.only) { location.hash = hash(info.full, null, name); return; }
        try {
          const sha = await headOf(info, name);
          const date = (await branchList(info).catch(() => [])).find((b) => b.name === name)?.date || null;
          await scanBranch(info, st, { name, sha, date });
          if (st.queue) st.queue = st.queue.filter((b) => b.name !== name);
          if (my === seq) { showFound(my, info); if ($("d-onbranch-input")) $("d-onbranch-input").value = ""; }
        } catch (x) { if (my === seq && $("d-onbranch-msg")) $("d-onbranch-msg").textContent = x.message; }
      });
    }
    /** Videos grouped by folder, each with the places (branches) it's in (main version first, then newest). */
    function grouped(info) {
      const st = scanState(info), by = new Map();
      for (const b of st.branches.values()) {
        if (st.only && b.name !== st.only) continue;                        // one branch picked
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
      if ($("d-onbranch") && $("d-builders")) $("d-builders").appendChild($("d-onbranch"));   // out of the panel before it's redrawn
      const st = scanState(info), list = grouped(info), D = info.defaultBranch;
      const others = [...st.branches.values()].filter((b) => !b.isDefault).length;
      const left = st.queue ? st.queue.filter((b) => !st.branches.has(b.name)).length : null;
      const places = new Set(list.flatMap((g) => g.branches.map((b) => b.name)));
      const total = left === null ? null : others + left + 1;
      $("d-repo-sub").textContent = st.only ? `${plural(list.length, "video")} on ${st.only}` : list.length ? `${plural(list.length, "video")}, found in ${plural(places.size, "place")}` : `Checked ${others + 1}${total ? " of " + total : ""} ${(total || others + 1) === 1 ? "place" : "places"}`;
      const when = (b) => (b.isDefault ? "" : b.date ? ago(b.date) : "");
      const where = (g) => {
        const newest = g.branches.filter((b) => !b.isDefault).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0];
        if (g.branches.length > 1) return [`In ${g.branches.length} places.`, newest ? `The latest is ${phrase(newest.name, D)}${newest.date ? ", updated " + ago(newest.date) : ""}.` : ""];
        const b = g.branches[0];
        return b.isDefault ? ["Only in the main version.", ""] : [`Only in ${phrase(b.name, D)}.`, "Not in the main version yet."];
      };
      const chip = (g, b) => `<a class="d-place" href="${esc(hash(info.full, g.dir, b.isDefault ? null : b.name))}"><b>${esc(placeName(b.name, D))}${when(b) ? " · " + esc(when(b)) : ""}</b><span>${esc(b.name)}</span></a>`;
      // finished rounds (fully merged; known once compared, signed in) and rounds untouched for 30 days: behind "N older rounds"
      const isOld = (b) => { if (!/^scrubline\//.test(b.name)) return false; const r = st.rounds && st.rounds.get(b.name);
        return r ? r.status !== "open" : !!b.date && Date.now() - new Date(b.date) > STALE_DAYS * 864e5; };
      const chips = (g) => { const now = g.branches.filter((b) => !isOld(b)), old = g.branches.filter(isOld);
        return now.map((b) => chip(g, b)).join("") + (old.length ? `<details class="d-olderplaces"><summary class="t-caption">${esc(plural(old.length, "older round"))}</summary><div class="d-places">${old.map((b) => chip(g, b)).join("")}</div></details>` : ""); };
      const truncated = [...st.commits.values()].some((c) => c.truncated);
      $("d-found").innerHTML = list.length
        ? `<ul class="d-vids">${list.map((g) => { const [head, more] = where(g), fm = fmtList(g);
            return `<li class="d-vid d-proj">${thumb(g)}
              <div class="d-vid__body"><div class="d-vid__name"><b class="t-title-l">${esc(vTitle(g, info.full))}</b><code class="t-mono c-3">${esc(g.dir ? g.dir + "/" : "(repository root)")}</code></div>
                <p class="t-body-s c-2 d-facts">${esc([dur(g.dur), fm.length ? fm.join(" and ") : "", g.scenes ? plural(g.scenes, "scene") : "", g.files ? plural(g.files, "file") : ""].filter(Boolean).join(" · "))}</p>
                <p class="t-body-s d-where"><b class="t-body-s-strong">${esc(head)}</b> <span class="c-2">${esc(more)}</span></p>
                <div class="d-places">${chips(g)}</div></div>
              <a class="sl-btn sl-btn--primary d-choose" href="${esc(hash(info.full, g.dir, g.branches[0].isDefault ? null : g.branches[0].name))}">Choose${I("right", "sm")}</a></li>`; }).join("")}</ul>`
          + (truncated ? `<p class="t-caption c-3 d-more-row">This repository is too big for GitHub to list in one go, so a video may have been missed.</p>` : "")
        : st.only
          ? `<div class="sl-empty d-none" id="d-none"><h2 class="t-display-m">No video on this branch.</h2>
              <p class="t-body-m c-2">We looked in ${esc(st.only)} (${esc(phrase(st.only, D))}) in ${esc(info.full)} and didn’t find a Scrubline video.</p>
              <div class="d-row" id="d-none-actions"><a class="sl-btn sl-btn--primary" href="${esc(hash(info.full))}">Look in every branch</a></div></div>`
        : st.running
          ? ""
          : `<div class="sl-empty d-none" id="d-none"><h2 class="t-display-m">No video here yet.</h2>
              <p class="t-body-m c-2">We looked in the main version${others ? ` and ${plural(others, "other place")}` : left === 0 ? " (it’s the only place)" : ""} in ${esc(info.full)} and didn’t find a Scrubline video.${left ? " If Claude is still building it, it may be in a working copy we haven’t checked." : ""}</p>
              <div class="d-row" id="d-none-actions"></div>
              ${st.stopped ? `<p class="t-caption c-2">${esc(st.stopped)}</p>` : ""}
            </div>`;
      const actions = $("d-scan-actions");
      actions.replaceChildren();
      const builders = $("d-builders"), form = $("d-onbranch"), none = $("d-none");
      if (form && builders) {                                                  // 3.5: the branch field is out in the open
        form.querySelector("label").textContent = none ? "For builders: look in a specific branch" : "Branch name";
        if (none) none.appendChild(form);
        builders.hidden = !!none;
      }
      progress(my, info);
      if (st.running) return;
      if (st.only) return;                                                   // one branch picked: nothing more to look in
      const merged = st.rounds ? [...st.rounds.values()].filter((r) => r.status === "finished") : [];
      if (merged.length && canWrite(info) && !blocked(st.perm, "edit")) {   // 4. for writers: delete the fully merged rounds, after asking
        const c = document.createElement("button"); c.type = "button"; c.className = "sl-btn sl-btn--quiet"; c.id = "d-cleanup"; c.textContent = `Clean up merged rounds (${merged.length})`;
        c.addEventListener("click", () => cleanup(info, merged, () => { scans.delete(info.full); render(); })); actions.appendChild(c);
      }
      const target = list.length ? actions : $("d-none-actions");
      const btn = (text, primary) => { const b = document.createElement("button"); b.type = "button"; b.className = list.length || !primary ? "sl-btn" : "sl-btn sl-btn--primary"; b.textContent = text; b.id = "d-scan-more"; b.addEventListener("click", () => scan(seq, info, scanBudget())); target.appendChild(b); };
      if (left === null) btn("Look in other places", true);
      else if (left > 0) btn(`Look in ${plural(left, "more place")}`, true);
      if (!list.length) target.insertAdjacentHTML("beforeend", ext(README, "What a video project needs"));
      if (list.length) {
        const note = document.createElement("span"); note.className = "t-caption c-3"; note.id = "d-scan-note";
        note.textContent = st.stopped || (others ? `We checked the main version and ${plural(others, "other place")}${left ? ", newest first" : ""}.` : "We checked the main version.");
        actions.appendChild(note);
      }
    }

    // ------------------------------------------------------------------ review rounds (docs/github-mode.md, "Review rounds")
    // A scrubline/* branch is a review round. One is "for" a video when it's named for it (scrubline/<video>,
    // scrubline/<video>-…) or changes files in its folder. Compared with the main version (1 call each, cached per pair of
    // heads): "finished" when it's fully merged (nothing ahead, and the main version has moved past it), "old" when
    // nothing changed for 30 days, otherwise "open" (a round nobody has written to yet is open too).
    const STALE_DAYS = 30, ROUND_CAP = 20;
    const roundPrefix = (project, full) => "scrubline/" + slug(project ? project.split("/").pop() : full.split("/")[1]);
    const today = () => new Date().toISOString().slice(0, 10);
    /** A new round's name: scrubline/<video>-<slug of its purpose>, else -<date> (the bare name while it's free). As G.roundName in src/git.mjs. */
    const newRoundName = (pfx, purpose, taken) => {
      const p = String(purpose || "").trim() ? slug(purpose) : "";
      let n = p ? `${pfx}-${p}` : taken.includes(pfx) ? `${pfx}-${today()}` : pfx;
      if (taken.includes(n) && p) n = `${n}-${today()}`;
      return n;
    };
    async function roundState(info, b, fresh = false) {
      const load = async () => {
        const c = await ghJSON(`${R(info.full)}/compare/${enc(info.defaultBranch)}...${enc(b.name)}`);
        const commits = Array.isArray(c.commits) ? c.commits : [], last = commits[commits.length - 1];
        return { ahead: typeof c.ahead_by === "number" ? c.ahead_by : commits.length, behind: typeof c.behind_by === "number" ? c.behind_by : 0,
          files: (Array.isArray(c.files) ? c.files : []).slice(0, 300).map((f) => String(f.filename)),
          last: last ? { date: last.commit?.committer?.date || last.commit?.author?.date || null, subject: String(last.commit?.message || "").split("\n")[0].slice(0, 140), author: last.commit?.author?.name || last.author?.login || "" } : null };
      };
      const k = `round.${info.full}.${info.head}.${b.sha}`;
      const s = fresh ? await load() : await cached(k, load);
      if (fresh) cache.set(k, s);
      const date = (s.last && s.last.date) || b.date || null;
      const finished = s.ahead === 0 && s.behind > 0;
      const stale = !finished && !!date && Date.now() - new Date(date) > STALE_DAYS * 864e5;
      return { name: b.name, sha: b.sha, ...s, date, status: finished ? "finished" : stale ? "stale" : "open" };
    }
    /** The newest scrubline/* branches (at most ROUND_CAP), each compared with the main version. */
    async function allRounds(info, br, fresh = false) {
      const list = br.filter((b) => /^scrubline\/./.test(b.name) && b.name !== info.defaultBranch).slice(0, ROUND_CAP);
      return (await Promise.all(list.map((b) => roundState(info, b, fresh).catch(() => null)))).filter(Boolean);
    }
    const forVideo = (r, pfx, project) => r.name === pfx || r.name.startsWith(pfx + "-") || (r.ahead > 0 && r.files.some((f) => !project || f.startsWith(project + "/")));
    /** The notes in a round, for "Continue": how many are still open, and who wrote them. */
    async function roundNotes(info, r, project) {
      return cached(`notes.${info.full}.${r.sha}.${project}`, async () => {
        try {
          let c = JSON.parse((await fileText(info, r.sha, (project ? project + "/" : "") + ".scrubline/comments.json")) || "[]");
          if (!Array.isArray(c)) return null; c = c.filter((x) => x && x.kind !== "marker");   // markers on the ruler aren't notes
          const people = [...new Set(c.map((x) => x && x.author).filter((a) => typeof a === "string" && a && !/^claude$/i.test(a)))];
          return { open: c.filter((x) => x && x.status !== "resolved").length, total: c.length, people: people.slice(0, 6) };
        } catch { return null; }
      });
    }
    const whenOf = (r) => (r.date ? ago(r.date) : "");
    const notesLine = (n) => (!n ? "" : !n.total ? "No notes yet." : `${plural(n.open, "open note")}${n.people.length ? ` from ${n.people.slice(0, 3).join(", ")}${n.people.length > 3 ? ` and ${n.people.length - 3} more` : ""}` : ""}.`);
    const oldWhy = (r, D) => (r.status === "finished" ? `Merged: everything in it is in ${D === "main" ? "the main version" : D}.` : `Nothing changed for ${Math.round((Date.now() - new Date(r.date)) / 864e5)} days.`);
    /** A dialog in the page (one at a time), closed with Escape or a click outside. */
    function dialog(inner, { onClose } = {}) {
      let box = $("d-dialog");
      if (!box) { box = document.createElement("div"); box.id = "d-dialog"; main.querySelector(".d").appendChild(box); }
      const back = document.activeElement;
      box.hidden = false;
      box.innerHTML = `<div class="sl-scrim"><div class="sl-dialog" role="alertdialog" aria-modal="true" aria-labelledby="d-dlg-h">${inner}</div></div>`;
      const close = () => { box.hidden = true; box.replaceChildren(); document.removeEventListener("keydown", key); if (back && back.focus) back.focus(); onClose && onClose(); };
      const key = (e) => { if (e.key === "Escape") close(); };
      document.addEventListener("keydown", key);
      box.querySelector(".sl-scrim").addEventListener("click", (e) => { if (e.target === e.currentTarget) close(); });
      return { box, close };
    }
    /**
     * 4. "Clean up merged rounds": lists exactly which scrubline/* branches will be deleted (all fully merged), asks,
     * then checks each one again right before its DELETE (a round that got a new commit meanwhile is kept). Only ever
     * scrubline/* branches: never claude/*, never the default branch.
     */
    function cleanup(info, rounds, done) {
      const D = info.defaultBranch;
      const list = rounds.filter((r) => r.status === "finished" && /^scrubline\/./.test(r.name) && r.name !== D);
      if (!list.length) return;
      const { box, close } = dialog(`<div class="sl-dialog__head"><h2 id="d-dlg-h" class="t-title-l">Clean up ${plural(list.length, "merged round")}?</h2>
          <p class="t-body-s c-2">Everything in ${list.length === 1 ? "this round is" : "these rounds is"} already in ${D === "main" ? "the main version" : esc(D)}, so nothing is lost. These branches will be deleted from ${esc(info.full)}:</p></div>
        <div class="sl-dialog__body"><ul class="d-cleanlist" id="d-clean-list">${list.map((r) => `<li><span class="t-mono">${esc(r.name)}</span><span class="t-caption c-3">merged · last change ${esc(whenOf(r) || "unknown")}</span></li>`).join("")}</ul>
          <p class="t-caption c-3">Only review rounds (scrubline/…) that are fully merged into ${esc(D)}. Each is checked again just before it’s deleted.</p><p class="sl-help is-error" id="d-clean-msg" role="alert"></p></div>
        <div class="sl-dialog__foot"><button class="sl-btn" id="d-clean-cancel" type="button">Cancel</button><button class="sl-btn sl-btn--danger" id="d-clean-go" type="button">Delete ${plural(list.length, "round")}</button></div>`);
      box.querySelector("#d-clean-cancel").addEventListener("click", close);
      box.querySelector("#d-clean-go").focus();
      box.querySelector("#d-clean-go").addEventListener("click", async (e) => {
        e.currentTarget.disabled = true;
        const out = [];
        for (const r of list) {
          try {
            const c = await ghJSON(`${R(info.full)}/compare/${enc(D)}...${enc(r.name)}`);
            if ((c.ahead_by ?? (c.commits || []).length) !== 0) { out.push([r.name, "kept: it has changes that aren’t merged"]); continue; }
            const d = await gh(`${R(info.full)}/git/refs/heads/${enc(r.name)}`, { method: "DELETE" });
            out.push([r.name, d.ok || d.status === 404 || d.status === 422 ? "deleted" : d.status === 403 ? "GitHub didn’t allow it (403)" : `GitHub ${d.status}`]);
          } catch (x) { out.push([r.name, x.status === 404 ? "deleted" : x.message]); }
        }
        cache.drop(`blist.${info.full}`, `head.${info.full}.`, `round.${info.full}.`); scans.delete(info.full);
        box.querySelector("#d-clean-list").innerHTML = out.map(([n, s]) => `<li><span class="t-mono">${esc(n)}</span><span class="t-caption ${s === "deleted" ? "c-2" : "d-warn"}">${esc(s)}</span></li>`).join("");
        const foot = box.querySelector(".sl-dialog__foot");
        foot.innerHTML = `<button class="sl-btn sl-btn--primary" id="d-clean-done" type="button">Done</button>`;
        box.querySelector("#d-clean-done").addEventListener("click", () => { close(); done && done(); });
        box.querySelector("#d-clean-done").focus();
      });
    }
    const canWrite = (info) => !!auth.get() && info.push !== false;

    // ------------------------------------------------------------------ 3.2/3.3 where the notes go, then open
    async function projectView(my, full, project, source) {
      html(`<div class="d-wrap d-page">${crumbs(full, prettyDir(project, full))}<p class="t-body-s c-2 d-scanbox" role="status">Loading…</p></div>`);
      let info, br, from, here;
      try {
        info = await repoInfo(full);
        source = source && source !== info.defaultBranch ? source : info.defaultBranch;
        if (!BRANCH_OK(source)) throw Object.assign(new Error("That isn’t a branch name."), { status: 404, said: "not a branch name" });
        [br, from] = await Promise.all([branchList(info), headOf(info, source)]);
        here = (await projectsAt(info, from)).list.find((p) => p.dir === project);
      } catch (e) { if (my === seq) cantOpen(full, project, source, e, info); return; }
      if (my !== seq) return;
      if (!here) return cantOpen(full, project, source, { status: 404, said: `no Hyperframes project in ${project ? project + "/" : "the root"} at ${from.slice(0, 7)}` }, info);
      const D = info.defaultBranch, signedIn = !!auth.get(), fromDefault = source === D;
      const [onDefault, rounds, px] = await Promise.all([
        fromDefault ? true : projectsAt(info, info.head).then((x) => x.list.some((p) => p.dir === project)).catch(() => false),
        allRounds(info, br).catch(() => []),
        repoPerm(full).catch(() => null),                                   // checked before acting: a new round needs Contents write
      ]);
      const noEdit = blocked(px, "edit");
      if (my !== seq) return;
      const names = br.map((b) => b.name), dateOf = (n) => br.find((b) => b.name === n)?.date || null;
      const pfx = roundPrefix(project, full);
      // this video's rounds: open ones (newest first) up front, finished and old ones behind "N older rounds"
      const mine = rounds.filter((r) => forVideo(r, pfx, project) || r.name === source);
      const open = mine.filter((r) => r.status === "open").sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
      const older = mine.filter((r) => r.status !== "open");
      const rec = open[0] || null;
      const notes = rec ? await roundNotes(info, rec, project).catch(() => null) : null;
      if (my !== seq) return;
      const title = vTitle(here, full), srcName = placeName(source, D), srcWhen = ago(dateOf(source));
      const tag = (text, cls) => `<span class="sl-status ${cls}">${text}</span>`;
      const choice = (value, head, desc, tech, t, { checked, disabled, extra = "" } = {}) => `<label class="sl-choice d-choice"><input type="radio" name="d-branch" value="${esc(value)}"${checked ? " checked" : ""}${disabled ? " disabled" : ""}>
          <span class="d-choice-text"><b class="t-body-s-strong">${head}</b><span class="t-caption c-2">${desc}</span><span class="t-mono c-3">${tech}</span>${extra}</span>${t || "<span></span>"}</label>`;
      const updated = (n) => (dateOf(n) ? `Updated ${esc(ago(dateOf(n)))}.` : "");
      const lastChange = (r) => (r.last ? `Last change ${esc(whenOf(r))}: “${esc(r.last.subject)}”.` : r.status === "open" && r.ahead === 0 ? "Nothing in it yet." : updated(r.name));
      const fresh0 = newRoundName(pfx, "", names);
      const purposeField = `<span class="d-purpose"><label class="t-caption" for="d-purpose">What’s this round for? <span class="c-3">(optional)</span></label>
          <input class="sl-input" id="d-purpose" maxlength="60" placeholder="e.g. client cut, legal pass" autocomplete="off" spellcheck="false"${signedIn ? "" : " disabled"}></span>`;
      const newChoice = (recommended) => choice("__review__", "Start a new review round",
        noEdit ? `Needs your OK on GitHub first. ${esc(noEdit.why)}` : signedIn ? `A fresh copy of ${fromDefault ? "the main version" : "this version (" + esc(srcName) + (srcWhen ? ", " + esc(srcWhen) : "") + ")"}, for a separate set of notes.` : "Sign in to start one.",
        `new branch <span id="d-newname">${esc(fresh0)}</span> from ${esc(source)}`, recommended && !noEdit ? tag("Recommended", "sl-status--resolved") : noEdit ? tag("Needs approval", "sl-status--open") : "", { checked: recommended && signedIn && !noEdit, disabled: !signedIn || !!noEdit, extra: purposeField });
      const roundChoice = (r, i) => i === 0 && r === rec
        ? choice(r.name, "Continue review round", `${lastChange(r)} ${esc(notesLine(notes))}`.trim(), esc(r.name), tag("Recommended", "sl-status--resolved"), { checked: true })
        : choice(r.name, "Review round", `Another open round${r.name === source ? " (the one this link points to)" : ""}. ${lastChange(r)}`, esc(r.name), "");
      const placeChoice = (n) => /^claude\//.test(n)
        ? choice(n, "Claude’s working copy", `${n === source ? "Where Claude built this video." : "Where Claude builds videos."} Your notes go straight into Claude’s work. ${updated(n)}`, esc(n), "")
        : choice(n, "This version", `Where this video is. Your notes go straight into it. ${updated(n)}`, esc(n), "");
      // other places: Claude's working copies and the version the link points at (not rounds: those are above)
      const places = br.filter((b) => /^claude\//.test(b.name)).slice(0, 8).map((b) => b.name);
      if (!fromDefault && !/^scrubline\//.test(source) && !places.includes(source)) places.unshift(source);
      places.sort((a, b) => (a === source ? -1 : b === source ? 1 : 0));
      const mainChoice = onDefault ? choice(D, "Main version", "The version everyone uses. Changes go live there.", esc(D), tag("Changes go live", "sl-status--open")) : "";
      const rest = [...places.map(placeChoice), mainChoice].join("");
      const olderBlock = older.length ? `<details class="d-more" id="d-older"><summary class="t-body-s-strong">${esc(plural(older.length, "older round"))}</summary>
          <p class="t-caption c-2">Finished rounds (everything in them is in the main version) and rounds nobody has touched for ${STALE_DAYS} days.</p>
          ${older.map((r) => choice(r.name, r.status === "finished" ? "Finished round" : "Old round", `${esc(oldWhy(r, D))} ${lastChange(r)}`, esc(r.name), "")).join("")}
          ${canWrite(info) && !noEdit && rounds.some((r) => r.status === "finished") ? `<button class="sl-btn sl-btn--sm" id="d-cleanup" type="button">Clean up merged rounds</button>` : ""}</details>` : "";
      const body = rec
        ? `${open.map(roundChoice).join("")}
           <details class="d-more" id="d-more"><summary class="t-body-s-strong">More options</summary>${newChoice(false)}${rest}</details>${olderBlock}`
        : `${newChoice(true)}${rest}${olderBlock}`;
      const direct = new Set([D, ...(fromDefault || /^scrubline\//.test(source) ? [] : [source])]);   // writing to these isn't a review
      const fm = here.formats.filter((f) => f.ratio).map((f) => `${f.ratio}${f.size && !f.name ? ` (${f.size})` : ""}`);
      html(`<div class="d-wrap d-page">${crumbs(full, title)}
        <div class="d-title"><h1 class="t-display-l">${esc(title)}</h1>${info.private ? lockChip : ""}<span class="t-body-s c-2">${esc(full.replace("/", " / "))} · ${esc(project ? project + "/" : "(repository root)")}</span></div>
        <div class="d-branchpick"><label class="t-body-s-strong" for="d-src-branch">Viewing from</label>${branchSelect("d-src-branch", br, D, source, false)}<span class="t-caption c-3">${esc(srcName)}</span></div>
        <div id="d-permnote"></div>
        <div class="d-pick">
          <form id="d-open"><fieldset>
            <legend class="t-title-l">Where should your notes go?</legend>
            <p class="t-body-s c-2">${rec ? "There’s a review round in progress. Continue it so everyone’s notes stay together." : "A review round is a separate copy for one set of notes. Nothing changes in the main version until someone approves it."}</p>
            ${body}
            <p class="sl-help is-error" id="d-open-msg" role="alert"></p>
            <div class="d-row"><button class="sl-btn sl-btn--primary sl-btn--lg" type="submit" id="d-open-go">Open in the studio</button></div>
          </fieldset></form>
          <aside>${thumb(here)}<dl class="sl-kv">
            ${here.dur ? `<dt>Length</dt><dd>${esc(dur(here.dur))}${here.scenes ? " · " + esc(plural(here.scenes, "scene")) : ""}</dd>` : ""}
            ${fm.length ? `<dt>Formats</dt><dd>${esc(fm.join(" · "))}</dd>` : ""}
            ${here.files ? `<dt>Files</dt><dd>${esc(here.files)} · ${esc(bytes(here.bytes))}</dd>` : ""}
            <dt>In</dt><dd>${esc(srcName)} <span class="t-mono c-3">${esc(source)}</span></dd>
            ${dateOf(source) ? `<dt>Last change</dt><dd>${esc(ago(dateOf(source)))}</dd>` : ""}
          </dl></aside>
        </div>
        <div id="d-mainwarn" hidden></div></div>`);
      permNote(px);
      $("d-src-branch").addEventListener("change", (e) => { const v = e.target.value; location.hash = hash(full, project, v === D ? null : v); });
      const pick = () => (main.querySelector('input[name="d-branch"]:checked') || {}).value;
      if (!pick()) { const first = main.querySelector('input[name="d-branch"]:not(:disabled)'); if (first) first.checked = true; }
      const purpose = () => ($("d-purpose") ? $("d-purpose").value : "");
      const newName = () => newRoundName(pfx, purpose(), names);
      if (noEdit && $("d-purpose")) $("d-purpose").disabled = true;
      $("d-purpose")?.addEventListener("input", () => { $("d-newname").textContent = newName(); main.querySelector('input[value="__review__"]').checked = true; });
      $("d-purpose")?.addEventListener("focus", () => { main.querySelector('input[value="__review__"]').checked = true; });
      $("d-cleanup")?.addEventListener("click", () => cleanup(info, rounds, () => render()));
      let confirmed = false;                                                 // "Start a new one anyway", once
      const go = async (branch) => {
        const btn = $("d-open-go"), msg = $("d-open-msg"); btn.disabled = true; msg.textContent = "";
        try {
          if (!branch) throw new Error("Pick where your notes go.");
          if (branch === "__review__") {
            if (rec && !confirmed) { btn.disabled = false; return another(); }
            branch = newName();
            if (!names.includes(branch)) {                                   // from the commit the video is actually on
              const r = await gh(`${R(full)}/git/refs`, { method: "POST", body: { ref: "refs/heads/" + branch, sha: from } });
              if (r.status === 403 || r.status === 404) throw new Error(`GitHub won’t let this sign-in start review rounds in ${full}.${K.appInstallURL ? " Check that the Scrubline app is installed on it with Contents: Read and write." : ""}`);
              if (!r.ok && r.status !== 422) throw new Error(`GitHub ${r.status} starting ${branch}.`);   // 422: someone made it a moment ago; reuse it
              cache.drop(`blist.${full}`, `head.${full}.`); scans.delete(full);   // its branches changed; what's in each commit didn't
            }
          }
          location.assign(K.studioLink(full, branch, project));
        } catch (x) { msg.textContent = x.message; btn.disabled = false; }
      };
      // 2. a new round while one is open: say so first, in one line, and offer to continue that one instead
      const another = () => {
        const n = notes && notes.total ? `${plural(notes.open, "open note")}` : "no notes yet";
        const { box, close } = dialog(`<div class="sl-dialog__head"><h2 id="d-dlg-h" class="t-title-l">Start another round?</h2>
            <p class="t-body-s" id="d-another-p">There’s already an open round from ${esc(whenOf(rec) || "earlier")} with ${esc(n)}. Continue that one instead?</p></div>
          <div class="sl-dialog__body"><details><summary class="t-caption c-2">In git terms</summary><p class="t-mono c-3">Open: ${esc(rec.name)}. New: ${esc(newName())} from ${esc(source)}.</p></details></div>
          <div class="sl-dialog__foot"><button class="sl-btn" id="d-another-new" type="button">Start a new round anyway</button><button class="sl-btn sl-btn--primary" id="d-another-continue" type="button">Continue that round</button></div>`);
        box.querySelector("#d-another-continue").focus();
        box.querySelector("#d-another-continue").addEventListener("click", () => { close(); main.querySelector(`input[name="d-branch"][value="${CSS.escape(rec.name)}"]`).checked = true; go(rec.name); });
        box.querySelector("#d-another-new").addEventListener("click", () => { close(); confirmed = true; go("__review__"); });
      };
      $("d-open").addEventListener("submit", (e) => { e.preventDefault(); const b = pick(); if (direct.has(b)) return warn(b); go(b); });
      // 3.3: writing straight to the main version (or the version the video is in) asks first
      const warn = (b) => {
        const box = $("d-mainwarn"), isMain = b === D, name = isMain ? "the main version" : /^claude\//.test(b) ? "Claude’s working copy" : "this version";
        const canReview = !!rec || !main.querySelector('input[value="__review__"]').disabled;
        box.hidden = false;
        box.innerHTML = `<div class="sl-scrim"><div class="sl-dialog" role="alertdialog" aria-modal="true" aria-labelledby="d-mw-h" aria-describedby="d-mw-p">
          <div class="sl-dialog__head"><span class="sl-status sl-status--open">${I("alert", "sm")}Changes go live</span><h2 id="d-mw-h" class="t-title-l">Edit ${isMain ? "the main version" : esc(name)} directly?</h2>
            <p class="t-body-s c-2" id="d-mw-p">Your comments and edits would be saved straight into ${isMain ? "the main version" : esc(name)} of ${esc(title)}${isMain ? ", the one everyone else uses" : ""}. A review round keeps them apart until you’re ready.</p></div>
          <div class="sl-dialog__body"><details><summary class="t-caption c-2">In git terms</summary><p class="t-mono c-3">Comments and overrides would be committed to ${esc(b)} in ${esc(full)}. A review round is a branch, ${esc(rec ? rec.name : newName())}.</p></details></div>
          <div class="sl-dialog__foot"><button class="sl-btn sl-btn--danger" id="d-mw-go" type="button">Edit ${isMain ? "the main version" : esc(name)}</button>${canReview ? `<button class="sl-btn sl-btn--primary" id="d-mw-review" type="button">${rec ? "Continue the review round instead" : "Start a review round instead"}</button>` : `<button class="sl-btn" id="d-mw-cancel" type="button">Cancel</button>`}</div>
        </div></div>`;
        const close = () => { box.hidden = true; box.replaceChildren(); $("d-open-go").focus(); document.removeEventListener("keydown", esc_); };
        const esc_ = (e) => { if (e.key === "Escape") close(); };
        document.addEventListener("keydown", esc_);
        $("d-mw-go").addEventListener("click", () => { box.hidden = true; document.removeEventListener("keydown", esc_); go(b); });
        $("d-mw-review")?.addEventListener("click", () => { main.querySelector(rec ? `input[name="d-branch"][value="${CSS.escape(rec.name)}"]` : 'input[value="__review__"]').checked = true; close(); });
        $("d-mw-cancel")?.addEventListener("click", close);
        box.querySelector(".sl-scrim").addEventListener("click", (e) => { if (e.target === e.currentTarget) close(); });
        ($("d-mw-review") || $("d-mw-cancel")).focus();
      };
    }

    // ------------------------------------------------------------------ 9.4 the link didn't open
    function cantOpen(full, project, branch, e, info) {
      const status = e && e.status, repoGone = !info && (status === 404 || status === 403 || status === 401);
      if (!repoGone && project == null && !(status === 404)) {               // not a "not found": a plain failure, with a way to try again
        html(`<div class="d-wrap d-page">${crumbs(full)}<section class="d-panel"><div class="sl-empty"><span class="sl-status sl-status--conflict">${I("offline", "sm")}GitHub didn’t answer</span>
          <h2 class="t-display-m">We couldn’t open ${esc(full)}.</h2><p class="t-body-m c-2">${esc((e && e.message) || e)}</p>
          <div class="d-row"><button class="sl-btn sl-btn--primary" id="d-retry" type="button">${I("refresh")}Try again</button><a class="sl-btn" href="#">Go to Home</a></div></div></section></div>`);
        $("d-retry").addEventListener("click", () => { cache.clear(); render(); });
        return;
      }
      const said = (e && e.said) || (status ? `${status} on ${repoGone ? "/repos/" + full : "/commits/" + (branch || "")}` : String((e && e.message) || e));
      const what = project != null ? `<b class="d-strong">${esc(project || "the repository root")}</b> in ${esc(full)}` : `<b class="d-strong">${esc(full)}</b>`;
      const reasons = repoGone
        ? ["The repository was renamed, moved or deleted.", auth.get() ? "Your GitHub account can’t see this repository." : "It isn’t public, and you aren’t signed in.", ...(auth.get() && K.appInstallURL && kind() === "app" ? ["Scrubline hasn’t been added to it yet."] : [])]
        : ["The video was renamed or moved.", "The review round was approved and closed.", "Your GitHub account can’t see this version."];
      const details = [["Repository", full], ...(branch ? [["Branch", branch]] : []), ...(project != null ? [["Project", (project || "") + "/"]] : []), ["GitHub said", said]];
      html(`<div class="d-wrap d-page"><div class="d-missing" id="d-missing">
        <div class="sl-empty"><span class="t-mono-label c-3">Link didn’t open</span>
          <h1 class="t-display-xl">${repoGone ? "We can’t open this repository." : "We can’t find this video."}</h1>
          <p class="t-body-m c-2">The link points to ${what}, but ${repoGone ? "GitHub didn’t show it to " + (auth.get() ? "this sign-in" : "a visitor who isn’t signed in") : "it isn’t there"}. Usually that means one of these:</p>
          <ul class="t-body-s">${reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
          <div class="d-row">${repoGone
            ? (auth.get() ? (K.appInstallURL && kind() === "app" ? `<a class="sl-btn sl-btn--primary sl-btn--lg" href="#install">${I("plus")}Add repositories</a>` : "") : `<a class="sl-btn sl-btn--primary sl-btn--lg" href="#signin">Sign in</a>`)
            : `<a class="sl-btn sl-btn--primary sl-btn--lg" href="${esc(hash(full))}">See videos in ${esc(full.split("/")[1])}</a>`}
            <a class="sl-btn sl-btn--lg" href="#">Go to Home</a><button class="sl-btn sl-btn--lg sl-btn--quiet" id="d-copy" type="button">${I("link")}Copy a note for whoever sent the link</button></div>
          <p class="t-caption c-2" id="d-copied" role="status"></p>
        </div>
        <details open><summary class="t-body-s-strong">Details for builders</summary><dl class="sl-kv">${details.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="t-mono">${esc(v)}</dd>`).join("")}</dl></details>
      </div></div>`);
      $("d-copy").addEventListener("click", async () => {
        const text = `This Scrubline link didn't open: ${location.href}\n` + details.map(([k, v]) => `${k}: ${v}`).join("\n");
        try { await navigator.clipboard.writeText(text); $("d-copied").textContent = "Copied. Paste it to whoever sent you the link."; }
        catch { $("d-copied").textContent = "Couldn’t copy here. " + text.replace(/\n/g, " · "); }
      });
    }

    // ------------------------------------------------------------------ Permissions (hosted/permissions.js; docs/github-mode.md "Permissions")
    // What the Scrubline app can do on each account it's installed on, checked against what each feature needs. GitHub
    // App permissions are set on the App: when it asks for more, each installation keeps its old set until its owner
    // approves the update on GitHub. Scrubline can't approve it; it shows the gap and links to the installation's page.
    const PM = K.PM || null;
    const blocked = (px, id) => { const f = PM && px ? PM.feature(px, id) : null; return f && !f.ok ? f : null; };
    /** The App's installation on a repository's owner (null for a pasted token, no App, or no installation there). */
    async function repoPerm(full) {
      if (!K.perms || kind() !== "app") return null;
      return PM.forAccount(await K.perms.load(), full.split("/")[0]);
    }
    const STATE = { ok: ["Works", "sl-status--resolved", "check"], approve: ["Needs approval", "sl-status--open", "alert"], unavailable: ["Not available yet", "sl-status--conflict", "alert"], suspended: ["Suspended", "sl-status--conflict", "alert"] };
    const permsHref = (account) => "#" + new URLSearchParams({ permissions: "", ...(account ? { account } : {}) }).toString().replace("permissions=", "permissions");
    /** On a repo or project page: what doesn't work in this account yet, in one line, with the way to fix it. */
    function permNote(px) {
      const box = $("d-permnote"); if (!box) return;
      const off = px ? px.features.filter((f) => !f.future && !f.ok) : [];
      if (!off.length) { box.replaceChildren(); return; }
      box.innerHTML = `<div class="d-permnote" role="status">${I("alert")}<p class="t-body-s"><b>Scrubline can’t do everything in ${esc(px.account.login)} yet.</b> <span class="c-2">${off.map((f) => `${esc(f.name)}: ${esc(f.why)}`).join(" ")}</span></p>
        <a class="sl-btn sl-btn--sm" href="${esc(permsHref(px.account.login))}">Review permissions</a></div>`;
    }
    /** Home: one card when an account needs someone to approve something (an update waiting, or a feature that's off). */
    async function permCard(my) {
      let st; try { st = await K.perms.load(); } catch { return; }
      const box = $("d-permcard"); if (my !== seq || !box) return;
      const need = st.installations.filter((x) => x.attention);
      if (!need.length) { box.replaceChildren(); return; }
      const lines = need.slice(0, 3).map((x) => { const off = x.features.filter((f) => !f.future && !f.ok).map((f) => f.name);
        return `<li><b>${esc(x.account.login)}</b>: ${off.length ? `${esc(off.join(", "))} ${off.length === 1 ? "needs" : "need"} approval` : "new permissions are waiting for approval"}${x.owner === true ? "" : ` <span class="c-3">(${esc(PM.approver(x))})</span>`}</li>`; }).join("");
      box.innerHTML = `<section class="d-permcard" id="d-permcard-in" aria-labelledby="d-permcard-h">${I("alert")}<div><h2 class="t-title-m" id="d-permcard-h">Scrubline needs your OK on GitHub</h2>
        <ul class="t-body-s c-2">${lines}${need.length > 3 ? `<li>and ${esc(plural(need.length - 3, "more account"))}</li>` : ""}</ul></div>
        <a class="sl-btn sl-btn--primary" href="${esc(permsHref(need.length === 1 ? need[0].account.login : null))}">Review permissions</a></section>`;
    }
    let unwatch = null;                                                     // the panel's "came back to this tab" check
    const stopWatch = () => { if (unwatch) { unwatch(); unwatch = null; } };
    const plainSel = (x, n) => (x.selection === "all" ? "All repositories" : n == null ? "Selected repositories" : `${plural(n, "selected repository", "selected repositories")}`);
    /** The panel: one row per installation, each feature with whether it works; filtered to one account from a repo or the studio. */
    async function permissionsView(my, only) {
      const head = (sub) => `${crumbsHome("Permissions")}<div class="d-title"><h1 class="t-display-l">Permissions</h1>${sub ? `<span class="t-body-s c-2" id="d-perm-checked">${sub}</span>` : ""}</div>
        <p class="t-body-m c-2 d-perm-lede">What the Scrubline app can do on each account it’s installed on. GitHub sets an app’s permissions once for each account, and asks that account’s owner to approve anything new.</p>`;
      const addNew = K.appInstallURL ? ext(K.appInstallURL, "Add another account", "sl-btn", "plus") : "";
      if (kind() !== "app" || !K.perms) return permsToken(head(""));
      html(`<div class="d-wrap d-page d-perms">${head("")}<p class="t-body-s c-2 d-scanbox" role="status" id="d-perm-status">Checking with GitHub…</p></div>`);
      let st, counts = new Map(), note = null;
      try { st = await K.perms.load(); } catch (e) { if (my !== seq) return; return permsFailed(head(""), e); }
      if (my !== seq) return;
      if (st.kind === "token") return permsToken(head(""));
      const draw = () => {
        if (my !== seq) return;
        const list = only ? st.installations.filter((x) => x.account.login.toLowerCase() === only.toLowerCase()) : st.installations;
        const filterBar = only ? `<p class="t-body-s c-2 d-perm-filter">Showing <b>${esc(only)}</b> only. <a class="sl-link" href="#permissions">Show all accounts</a></p>` : "";
        const body = !st.installations.length
          ? `<section class="sl-empty d-none" id="d-perm-none"><h2 class="t-display-m">Scrubline isn’t on any account yet.</h2><p class="t-body-m c-2">Add it to your account or an organisation, and choose the repositories with your videos. New installs get every permission Scrubline asks for.</p><div class="d-row">${addNew}</div></section>`
          : !list.length
            ? `<section class="sl-empty d-none" id="d-perm-none"><h2 class="t-display-m">Scrubline isn’t installed on ${esc(only)}.</h2><p class="t-body-m c-2">Someone who owns ${esc(only)} can add it, and choose which repositories it can open.</p><div class="d-row">${addNew}</div></section>`
            : list.map((x) => permRow(x, counts.get(x.id))).join("");
        $("d-perm-body").innerHTML = filterBar + body;
        $("d-perm-checked").textContent = `Checked ${K.clock(st.at)}${st.app ? "" : " · couldn’t read what the app asks for, so anything missing is shown as needing approval"}`;
        $("d-perm-note").innerHTML = note ? `<div class="d-permupdated" role="status">${I("check")}<span><b>Permissions updated.</b> ${esc(note)}</span></div>` : "";
        for (const b of main.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
          const out = b.closest(".d-perm__owner").querySelector("[data-copied]");
          try { await navigator.clipboard.writeText(b.dataset.copy); out.textContent = "Copied. Send it to them: GitHub shows the request on that page."; }
          catch { out.textContent = "Couldn’t copy here. Select the link above and copy it."; }
        });
      };
      html(`<div class="d-wrap d-page d-perms">${head("x")}<div id="d-perm-note"></div><div class="d-row d-perm-actions">${addNew}<button class="sl-btn sl-btn--quiet" id="d-perm-refresh" type="button">${I("refresh", "sm")}Refresh</button></div><div id="d-perm-body"></div></div>`);
      draw();
      // "N selected repositories": the count of what this person can open there (1 call each, once per session)
      for (const x of st.installations) {
        if (x.selection === "all" || (only && x.account.login.toLowerCase() !== only.toLowerCase())) continue;
        const known = cache.get("inst." + x.id);
        const n = known ? known.length : await cached("instcount." + x.id, async () => +((await ghJSON(`/user/installations/${encodeURIComponent(x.id)}/repositories?per_page=1`)).total_count) || 0).catch(() => null);
        if (my !== seq) return;
        if (n != null) { counts.set(x.id, n); const el = main.querySelector(`#d-perm-${x.id} .d-perm-repos`); if (el) el.textContent = plainSel(x, n); }
      }
      const recheck = async (why) => {
        if (my !== seq) return;
        const before = st;
        $("d-perm-refresh").disabled = true;
        try { st = await K.perms.load({ fresh: true }); } catch (e) { if (my === seq) { $("d-perm-refresh").disabled = false; $("d-perm-checked").textContent = `GitHub didn’t answer (${e.status || "offline"}). Showing what was checked at ${K.clock(before.at)}.`; } return; }
        if (my !== seq) return;
        const fixed = [];
        for (const x of st.installations) { const was = before.installations.find((y) => y.id === x.id);
          for (const f of x.features) if (!f.future && f.ok && was && !PM.feature(was, f.id).ok) fixed.push(`${f.name} works now in ${x.account.login}.`);
          if (was && was.pending && was.pending.length && x.pending && !x.pending.length && !fixed.some((t) => t.endsWith(`in ${x.account.login}.`))) fixed.push(`${x.account.login} has the app’s new permissions.`); }
        note = fixed.length ? fixed.join(" ") : why === "refresh" ? null : note;
        draw(); $("d-perm-refresh").disabled = false;
      };
      $("d-perm-refresh").addEventListener("click", () => recheck("refresh"));
      // back from approving on GitHub (another tab): check again, at most every 3 s
      let last = Date.now();
      const wake = () => { if (document.hidden || Date.now() - last < 3000) return; last = Date.now(); recheck("focus"); };
      document.addEventListener("visibilitychange", wake); window.addEventListener("focus", wake);
      unwatch = () => { document.removeEventListener("visibilitychange", wake); window.removeEventListener("focus", wake); };
    }
    function permRow(x, n) {
      const shown = x.features.filter((f) => !f.future), toApprove = shown.some((f) => f.state === "approve") || !!(x.pending && x.pending.length);
      const who = PM.approver(x);
      const [stText, stCls] = x.suspended ? ["Suspended", "sl-status--conflict"] : toApprove ? ["Needs approval", "sl-status--open"] : x.works ? ["Everything works", "sl-status--resolved"] : ["Some features aren’t available", "sl-status--conflict"];
      const kindText = x.account.type === "Organization" ? "Organization" : x.owner ? "Your account" : "Personal account";
      return `<section class="d-perm" id="d-perm-${esc(x.id)}" data-account="${esc(x.account.login)}" aria-labelledby="d-perm-h-${esc(x.id)}">
        <div class="d-perm__head">${avatar(x.account.avatar, x.account.login, "sl-av d-perm__av")}<div class="d-perm__who"><h2 class="t-title-l" id="d-perm-h-${esc(x.id)}">${esc(x.account.login)}</h2>
          <span class="t-caption c-2">${esc(kindText)} · <span class="d-perm-repos">${esc(plainSel(x, n))}</span></span></div><span class="sl-status ${stCls}" data-status>${esc(stText)}</span></div>
        ${x.pending && x.pending.length ? `<p class="t-body-s d-perm__pending">Scrubline now asks for ${esc(x.pending.join(", "))}. GitHub keeps this account on the old permissions until ${x.owner === true ? "you approve" : "an owner approves"} the update.</p>` : ""}
        <ul class="d-perm__list">${shown.map((f) => { const [t, c, ic] = STATE[f.state];
          return `<li class="d-perm__f is-${esc(f.state)}" data-feature="${esc(f.id)}"><span class="d-perm__ic">${I(ic, "sm")}</span><div><b class="t-body-s-strong">${esc(f.name)}</b> <span class="sl-status ${c}">${esc(t)}</span>
            ${f.ok ? "" : `<p class="t-caption c-2">${esc(f.why)}${f.state === "unavailable" ? " Scrubline’s app doesn’t ask GitHub for this yet, so there’s nothing to approve." : ""}</p>`}</div></li>`; }).join("")}</ul>
        ${who && toApprove ? `<div class="d-perm__owner"><p class="t-body-s"><b>${esc(who)}</b> ${x.owner === null ? "If that’s you, press Approve new permissions. If not, send an owner this link:" : "Send them this link:"}</p>
          <div class="d-row"><code class="t-mono d-perm__url">${esc(x.url)}</code><button class="sl-btn sl-btn--sm" type="button" data-copy="${esc(x.url)}">${I("link", "sm")}Copy link</button></div><p class="t-caption c-2" role="status" data-copied></p></div>` : ""}
        <div class="d-row d-perm__actions">${toApprove ? ext(x.url, "Approve new permissions", "sl-btn sl-btn--primary") : ""}${ext(x.url, "Choose repositories", "sl-btn")}</div>
      </section>`;
    }
    /** A pasted token (or no App on this Scrubline): its permissions aren't visible to Scrubline, so say what it needs instead. */
    function permsToken(head) {
      const rows = PM ? PM.FEATURES.filter((f) => !f.future).map((f) => `<li><b class="t-body-s-strong">${esc(f.name)}</b><span class="t-caption c-2">${esc(Object.entries(f.needs).map(([k, l]) => PM.label(k, l)).join(" and "))}</span></li>`).join("") : "";
      html(`<div class="d-wrap d-page d-perms">${head}<section class="d-panel d-perm-token" id="d-perm-token"><div class="sl-empty">
        <h2 class="t-display-m">You’re signed in with a pasted token.</h2>
        <p class="t-body-m c-2">A token carries its own permissions, and GitHub doesn’t show them to Scrubline, so there’s nothing to check here. For everything to work, give the token these permissions on your video repositories:</p>
        <ul class="d-perm-need">${rows}</ul>
        <div class="d-row">${ext("https://github.com/settings/personal-access-tokens", "Edit your tokens on GitHub", "sl-btn sl-btn--primary")}</div>
        ${K.C && K.C.clientId ? `<p class="t-caption c-2">Prefer not to manage a token? Sign out and use <b>Continue with GitHub</b>: Scrubline then checks the app’s permissions on each account for you.</p>` : ""}
      </div></section></div>`);
    }
    function permsFailed(head, e) {
      html(`<div class="d-wrap d-page d-perms">${head}<section class="d-panel"><div class="sl-empty"><span class="sl-status sl-status--conflict">${I("offline", "sm")}GitHub didn’t answer</span>
        <h2 class="t-display-m">We couldn’t check the permissions.</h2><p class="t-body-m c-2">${esc((e && e.message) || e)}</p>
        <div class="d-row"><button class="sl-btn sl-btn--primary" id="d-retry" type="button">${I("refresh")}Try again</button></div></div></section></div>`);
      $("d-retry").addEventListener("click", () => { cache.drop("perms"); try { for (const k of Object.keys(sessionStorage)) if (k.startsWith("scrubline.dash.perms.")) sessionStorage.removeItem(k); } catch {} render(); });
    }
    const crumbsHome = (last) => `<nav class="t-body-s c-2 d-crumbs" aria-label="Breadcrumb"><a href="#" class="sl-link">Home</a><span aria-hidden="true">/</span><span>${esc(last)}</span></nav>`;

    // ------------------------------------------------------------------ routing
    function render() {
      const my = ++seq; K.renderLive(); bar();
      clearTimeout(retryTimer);
      $("b-refresh").hidden = !auth.get();                                    // signed out there's no list to refresh
      $("b-refresh").title = "Reload the lists from GitHub";
      const { repo, project, branch, page, perms, account } = route();
      stopWatch();
      if (page === "install") return install();
      if (page) { if (!auth.get()) return signin(page === "signin-token");                // signed in (e.g. a pasted token): back where sign-in started
        const next = K.nextURL(); try { sessionStorage.removeItem("scrubline.next"); } catch {} return location.replace(next || "#"); }
      if (!auth.get() && !repo) return landing();                            // signed out, a public repo can still be looked at
      if (perms) return permissionsView(my, account && /^[A-Za-z0-9-]{1,39}$/.test(account) ? account : null);
      if (repo && !NAME_OK(repo)) return cantOpen(String(repo).slice(0, 140), null, null, { status: 404, said: "not a repository name (owner/name)" });
      if (repo && project != null) return projectView(my, repo, project.replace(/^\/+|\/+$/g, ""), branch);
      if (repo) return repoView(my, repo, branch || null);
      return home(my);
    }
    G.onRefresh = () => { cache.clear(); render(); };
    window.addEventListener("hashchange", render);
    render();
  }
  window.ScrublineDashboard = Object.freeze({ start });
})();
