// Scrubline hosted studio: what the GitHub App may do, per account (docs/github-mode.md, "Permissions").
//
// Broker origin only (it calls the GitHub API through the broker's gh(), so the token never leaves the broker). The one
// list of features and the permissions each needs; the dashboard's Permissions panel, Home's card, the studio's Export
// button, "Approve and close this round" and the repo and project pages all read it from here.
//
// GitHub App permissions are set on the App, not per repository. A new install grants the App's current set; when the
// App asks for more, every existing installation keeps its old set until its owner (the user, or an owner of the
// organisation) approves the update on GitHub. Scrubline can't approve it through the API: it can only see the gap and
// link to the installation's settings page, where GitHub shows the request.
//
//   GET /user/installations  each installation's `permissions` (what its owner approved), `repository_selection`,
//                            `html_url` and `account`. Only a GitHub App user token can list them (a pasted token: 403).
//   GET /apps/<slug>         the App's current requested `permissions`. More there than on an installation: an update is
//                            waiting for that installation's owner.
//
//   const P = ScrublinePermissions.create({ gh, slug, login });   await P.load() · P.installations() · P.forAccount(state, owner)
(() => {
  "use strict";
  const LEVEL = { read: 1, write: 2, admin: 3 };
  const L = (v) => LEVEL[v] || 0;
  /** GitHub's permission keys, in the words GitHub's own settings page uses. */
  const NAMES = { contents: "Contents", metadata: "Metadata", pull_requests: "Pull requests", actions: "Actions", workflows: "Workflows", administration: "Administration" };
  /** Why Scrubline needs each one, in one line (shown when it's missing). */
  const WHY = {
    contents: "Comments and studio edits are saved as commits on the review round’s branch, so Scrubline needs to read and write the repository’s files.",
    metadata: "Scrubline needs to see the repository’s name, branches and who can write to it.",
    pull_requests: "Approving a round opens a pull request into the main version, so Scrubline needs to open and merge pull requests. Merge now still works without it.",
    actions: "Export runs on your repo’s GitHub Actions, so Scrubline needs permission to start and read those runs.",
    workflows: "Setting up exports adds one workflow file to your repo, and GitHub only lets an app do that with Workflows access.",
    administration: "Creating a repository for you is an administration change on GitHub.",
  };
  /**
   * The features, and the permissions each needs. `future` features aren't built yet: they're listed here so the App's
   * permission set and this panel grow together, but they're never shown or counted as missing.
   */
  const FEATURES = Object.freeze([
    { id: "edit", name: "Comments and studio edits", needs: { contents: "write", metadata: "read" } },
    { id: "finish", name: "Approve and close a round", needs: { pull_requests: "write" } },
    { id: "export", name: "Export MP4 on GitHub", needs: { actions: "write", workflows: "write" } },
    // HOOK: "Create a repo for me" (not built yet). GitHub's docs list Administration: write for POST /user/repos and
    // /orgs/{org}/repos with an App user token; check that when this is built, then add it to the App in one batch.
    { id: "create", name: "Create a repo for me", needs: { administration: "write" }, future: true },
  ]);
  /** The full set the App should request (docs and README list the same). */
  const APP_SET = Object.freeze({ contents: "write", metadata: "read", pull_requests: "write", actions: "write", workflows: "write" });
  const label = (k, lvl) => `${NAMES[k] || k}: ${lvl === "read" ? "Read-only" : lvl === "admin" ? "Admin" : "Read and write"}`;

  const GH = /^https:\/\/github\.com\//;
  const clean = (p) => { const o = {}; if (p && typeof p === "object") for (const [k, v] of Object.entries(p)) if (/^[a-z_]{1,40}$/.test(k) && L(v)) o[k] = v; return o; };
  const settingsURL = (i) => (i.account.type === "Organization" ? `https://github.com/organizations/${encodeURIComponent(i.account.login)}/settings/installations/${i.id}` : `https://github.com/settings/installations/${i.id}`);
  /** An installation as Scrubline keeps it: only what it shows, checked (logins, links, levels), never GitHub's object. */
  function slim(i) {
    const a = i && i.account && typeof i.account === "object" ? i.account : {};
    const login = typeof a.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(a.login) ? a.login : "";
    const x = { id: /^\d{1,20}$/.test(String(i && i.id)) ? +i.id : 0, account: { login, type: a.type === "Organization" ? "Organization" : "User",
      avatar: typeof a.avatar_url === "string" && a.avatar_url.startsWith("https://avatars.githubusercontent.com/") ? a.avatar_url : null },
      selection: i && i.repository_selection === "all" ? "all" : "selected", permissions: clean(i && i.permissions), suspended: !!(i && i.suspended_at) };
    x.url = typeof (i && i.html_url) === "string" && GH.test(i.html_url) ? i.html_url : settingsURL(x);
    return x;
  }

  /**
   * One installation against the features: for each, whether it works now, and if not, what's missing and whether the
   * App already asks for it ("approve": an owner approves the update on GitHub) or not ("unavailable": Scrubline's App
   * doesn't ask for it yet). `app` is the App's requested set, or null when it couldn't be read (then a gap counts as
   * "approve": it's the likely reason, and the installation page is still the place to look).
   */
  function evaluate(inst, app, me) {
    const have = inst.permissions, req = app ? app.permissions : null;
    const features = FEATURES.map((f) => {
      const missing = Object.entries(f.needs).filter(([k, lvl]) => L(have[k]) < L(lvl))
        .map(([k, lvl]) => ({ key: k, need: lvl, have: have[k] || null, label: label(k, lvl), why: WHY[k] || "", requested: req ? L(req[k]) >= L(lvl) : null }));
      const ok = !inst.suspended && !missing.length;
      const state = ok ? "ok" : inst.suspended ? "suspended" : missing.every((m) => m.requested !== false) ? "approve" : "unavailable";
      const why = inst.suspended ? "Scrubline is suspended on this account. Its owner can unsuspend it in the installation’s settings."
        : missing.length ? `Needs ${missing.map((m) => m.label).join(" and ")}. ${missing[0].why}` : "";
      return { id: f.id, name: f.name, future: !!f.future, ok, state, missing, why };
    });
    const pending = req ? Object.keys(req).filter((k) => L(req[k]) > L(have[k])).map((k) => label(k, req[k])) : null;
    const owner = inst.account.type === "User" ? !!me && inst.account.login.toLowerCase() === String(me).toLowerCase() : null;   // an organisation: not knowable without Members access
    const shown = features.filter((f) => !f.future);
    const attention = inst.suspended || shown.some((f) => f.state === "approve") || !!(pending && pending.length);
    return { ...inst, features, pending, owner, attention, works: shown.every((f) => f.ok) };
  }
  /** Who approves: "you", or a sentence for someone who can't. */
  function approver(x) {
    if (x.owner === true) return null;
    return x.account.type === "Organization" ? `Only an owner of ${x.account.login} can approve this.` : `Only ${x.account.login} can approve this.`;
  }

  function create({ gh, slug, login, storage = window.sessionStorage }) {
    const KEY = () => `scrubline.dash.perms.v1.${login() || "anon"}.`;   // "scrubline.dash.": the dashboard's Refresh and an install return drop it
    const get = (k) => { try { const v = JSON.parse(storage.getItem(KEY() + k) || "null"); return v ? v.data : null; } catch { return null; } };
    const put = (k, data) => { try { storage.setItem(KEY() + k, JSON.stringify({ at: Date.now(), data })); } catch {} };
    const inflight = new Map();
    const once = (k, f) => { if (inflight.has(k)) return inflight.get(k); const p = f().finally(() => inflight.delete(k)); inflight.set(k, p); return p; };

    /** The installations this user can see ({ list } | { token: true } for a sign-in that can't list them). Cached for the session. */
    async function installations({ fresh = false } = {}) {
      if (!fresh) { const hit = get("inst"); if (hit) return hit; }
      return once("inst", async () => {
        const list = [];
        for (let page = 1; page <= 5; page++) {
          const r = await gh(`/user/installations?per_page=100&page=${page}`);
          if (r.status === 401 || r.status === 403 || r.status === 404) { const v = { token: true, status: r.status }; put("inst", v); return v; }
          if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status} listing the Scrubline app’s installations.`), { status: r.status });
          const items = ((await r.json()) || {}).installations || [];
          list.push(...items.map(slim).filter((i) => i.id && i.account.login));
          if (items.length < 100) break;
        }
        const v = { list }; put("inst", v); return v;
      });
    }
    /** The App's current requested permissions ({ permissions, name } | null when it can't be read). Cached for the session. */
    async function app({ fresh = false } = {}) {
      if (!slug) return null;
      if (!fresh) { const hit = get("app"); if (hit) return hit.ok ? hit : null; }
      return once("app", async () => {
        const r = await gh(`/apps/${encodeURIComponent(slug)}`).catch(() => null);
        const j = r && r.ok ? await r.json().catch(() => null) : null;
        const v = j && j.permissions ? { ok: true, permissions: clean(j.permissions), name: typeof j.name === "string" ? j.name.slice(0, 80) : "Scrubline" } : { ok: false, status: r ? r.status : 0 };
        put("app", v); return v.ok ? v : null;
      });
    }
    /** Everything the panel shows: { kind: "app" | "token", app, installations: [evaluated], at }. */
    async function load({ fresh = false } = {}) {
      const inst = await installations({ fresh });
      if (inst.token) return { kind: "token", app: null, installations: [], at: Date.now() };
      const a = await app({ fresh });
      return { kind: "app", app: a, installations: inst.list.map((i) => evaluate(i, a, login())), at: Date.now() };
    }
    return { installations, app, load };
  }
  /** The installation on a repository's owner (an App is installed at most once per account), or null. */
  const forAccount = (state, owner) => (state && state.installations || []).find((i) => i.account.login.toLowerCase() === String(owner || "").toLowerCase()) || null;
  const feature = (inst, id) => (inst ? inst.features.find((f) => f.id === id) : null);

  window.ScrublinePermissions = Object.freeze({ FEATURES, APP_SET, NAMES, WHY, label, create, evaluate, forAccount, feature, approver, slim });
})();
