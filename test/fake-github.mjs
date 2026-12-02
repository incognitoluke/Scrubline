// A stand-in for GitHub, backed by a bare git repository: just what the hosted studio and its sign-in use.
// For tests only (test/github-mode.mjs).
//
//   const gh = await fakeGitHub({ owner, repos: { film: "/path/film.git", empty: "/path/empty.git" } });   (or { bare, owner, name })
//   gh.url     the REST API (api.github.com) and the OAuth pages (github.com/login/oauth/...)
//   gh.raw     raw.githubusercontent.com: /<owner>/<name>/<ref>/<path>, honours Range, answers preflights 403, exposes
//              no headers to scripts (as the real one does)
//   gh.requests / gh.rawRequests   logs: { method, path, auth, status, range }
//   gh.setPrivate(bool) · gh.setRemaining(n, { auth }) · gh.setInstalled(bool) · gh.failWrites(bool) · gh.failReads(regexp|null, status) · gh.setNoInstallations(bool) · gh.oauth (codes, exchanges, attempts, refreshes)
//   An App token ("ghu_…") can't see a private repo while the App isn't installed on it (setInstalled(false)), as on GitHub.
//   Dashboard: GET /user/installations (App tokens only; a PAT gets 403, as on GitHub), /user/installations/{id}/repositories,
//   /user/repos, /repos/{o}/{r}/branches, POST /repos/{o}/{r}/git/refs, and /repos/{o}/{r}/activity (one "push" per branch,
//   at its head commit's date, newest first: what the dashboard orders branches by).
//   Restore a version: GET /git/commits/{sha}, POST /git/trees (on a base tree), POST /git/commits, PATCH /git/refs/heads/{b}
//   (fast-forward only unless force).
//   Review rounds: compare has ahead_by and behind_by; DELETE /repos/{o}/{r}/git/refs/heads/{branch}; pull requests
//   (POST/GET /pulls, GET /pulls/{n}, PUT /pulls/{n}/merge, a real merge commit, or 405 when it doesn't merge cleanly) and
//   POST /merges. gh.setNoPulls(true): pull-request calls answer 403, as for a GitHub App without "Pull requests" access.
//   gh.pulls lists the pull requests made.
//   Exports (GitHub Actions): GET /actions/workflows/{file}, /actions/workflows (list), POST …/{file}/dispatches (a run
//   named by the workflow's run-name, "Scrubline export <export_id>"), GET …/{file}/runs, /actions/runs/{id}, …/jobs
//   (steps that move on by time: set-up, Render, Upload, gh.setRunStep(ms) per step), POST /actions/runs/{id}/cancel.
//   A successful run makes the pre-release scrubline-export/<project>/<short> with the MP4 as an asset: GET /releases,
//   GET /releases/assets/{id} (Accept: application/octet-stream) answers 302 to the raw host (gh.setAssetCORS(bool):
//   whether that answer carries Access-Control-Allow-Origin; GitHub's doesn't), browser_download_url on the raw host too.
//   gh.setActions("ok" | "noActions" (403 on /actions) | "noWorkflows" (writes to .github/workflows/ refused) | "disabled")
//   · gh.setProtected(bool) (contents PUTs to the default branch: 409) · gh.setRunFail(stepName|null) · gh.runs · gh.releases
//
//   Permissions: GET /user/installations answers each installation's permissions, repository_selection, html_url and
//   account (as GitHub does); GET /apps/{slug} the App's requested permissions. gh.setInstallations([{ id, account: { login,
//   type }, permissions, repository_selection, repos: "all" | [] }] | null (back to the default: one on the owner, every
//   permission)) · gh.setAppPermissions({...}) · gh.approveUpdate(id) (that installation now has the App's set, as when its
//   owner approves on GitHub) · gh.issueToken() (an App user token, "ghu_…") · gh.APP_SET
// Tokens: "ghu_…" (from the OAuth exchange), "github_pat_…" and "test-token" are accepted, all as the login "reviewer".
// Rate limit: 60 an hour without a token, 5000 with; a 304 doesn't count when authorized (as on GitHub).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

export const CLIENT = { id: "Iv1.testclient", secret: "test-secret", slug: "scrubline-test" };

export const AVATAR = "https://avatars.githubusercontent.com/u/1?v=4";
export const INSTALLATION = 7;
/** Everything Scrubline's App asks for (hosted/permissions.js APP_SET). */
export const APP_SET = Object.freeze({ contents: "write", metadata: "read", pull_requests: "write", actions: "write", workflows: "write" });

export async function fakeGitHub({ bare, owner, name, repos, defaultBranch = "main" }) {
  repos ||= { [name]: bare };
  let cwd = Object.values(repos)[0], name0 = Object.keys(repos)[0];       // the repo the current request is about
  name = name0;
  const git = (args, { input, env, buffer } = {}) => {
    const out = execFileSync("git", args, { cwd, input, env: { ...process.env, ...env }, maxBuffer: 64 << 20, stdio: ["pipe", "pipe", "pipe"] });
    return buffer ? out : out.toString("utf8").replace(/\n$/, "");
  };
  const tryGit = (args, o) => { try { return git(args, o); } catch { return null; } };
  const resolve = (ref) => tryGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const html = () => `https://github.com/${owner}/${name}`;
  const repoJSON = (n) => ({ id: Object.keys(repos).indexOf(n) + 1, name: n, full_name: `${owner}/${n}`, owner: { login: owner, avatar_url: AVATAR, type: "Organization" },
    private: state.private, default_branch: defaultBranch, pushed_at: "2026-11-29T12:00:00Z" });
  const page = (list, url) => { const per = +(url.searchParams.get("per_page") || 30), p = +(url.searchParams.get("page") || 1); return list.slice((p - 1) * per, p * per); };
  const commitJSON = (sha) => {
    const [msg, an, ad, cd] = git(["log", "-1", "--format=%B%x00%an%x00%aI%x00%cI", sha]).split("\0");
    return { sha, html_url: `${html()}/commit/${sha}`, commit: { message: msg.trim(), author: { name: an, date: ad }, committer: { date: cd } } };
  };
  const state = { actions: "ok", step: 400, installed: true, private: false, remaining: { anon: 60, auth: 5000 }, reset: Math.floor(Date.now() / 1000) + 3600 };
  const tokens = new Set(["test-token"]);
  const defaultInstalls = () => [{ id: INSTALLATION, account: { login: owner, type: "Organization" }, permissions: { ...APP_SET }, repository_selection: "selected", repos: "all" }];
  state.installs = defaultInstalls(); state.appPerms = { ...APP_SET };
  const installJSON = (i) => ({ id: i.id, app_id: 1, app_slug: CLIENT.slug, target_type: i.account.type, repository_selection: i.repository_selection || "selected",
    account: { login: i.account.login, type: i.account.type, avatar_url: AVATAR }, permissions: { ...i.permissions }, events: [], suspended_at: i.suspended_at || null,
    html_url: i.account.type === "Organization" ? `https://github.com/organizations/${i.account.login}/settings/installations/${i.id}` : `https://github.com/settings/installations/${i.id}` });
  const validToken = (t) => tokens.has(t) || /^github_pat_/.test(t);
  const oauth = { codes: new Map(), exchanges: [], attempts: [], refreshes: [] };
  const requests = [], rawRequests = [];
  const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, If-None-Match, X-GitHub-Api-Version",
                 "Access-Control-Allow-Methods": "GET, PUT, POST, PATCH, DELETE, OPTIONS",
                 "Access-Control-Expose-Headers": "ETag, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Used" };
  const readBody = (req) => new Promise((ok) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => ok(s)); });
  const blobAt = (ref, file) => { const sha = resolve(ref); return sha && tryGit(["rev-parse", "--verify", "--quiet", `${sha}:${file}`]); };
  let rawSrv = null;
  const runs = [], releases = [];                                           // Actions runs and releases (exports)
  const WFP = ".github/workflows/scrubline-render.yml";
  const xslug = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const STEPS = ["Set up job", "Check the inputs", "Check out the version", "Get Scrubline's export tools", "Install ffmpeg and Chrome", "Render", "Upload"];
  const runNow = (r) => {                                                   // where a run is now, by time since dispatch
    if (r.status === "completed") return r;
    const i = Math.floor((Date.now() - r.t0) / state.step) - 1;            // one step of "queued" first
    if (i < 0) return r;
    r.status = "in_progress"; r.run_started_at ||= new Date().toISOString();
    const fail = state.runFail && STEPS.indexOf(state.runFail);
    if (fail != null && fail >= 0 && i > fail) { r.status = "completed"; r.conclusion = "failure"; r.failedAt = fail; return r; }
    if (i >= STEPS.length) {
      r.status = "completed"; r.conclusion = "success";
      const tag = `scrubline-export/${xslug(r.inputs.project ? r.inputs.project.split("/").pop() : r.repo) || "video"}/${r.inputs.sha.slice(0, 7)}`;
      let rel = releases.find((x) => x.repo === r.repo && x.tag_name === tag);
      if (!rel) { rel = { id: 100 + releases.length, repo: r.repo, tag_name: tag, target_commitish: r.inputs.sha, prerelease: true, assets: [] }; releases.push(rel); }
      const nm = `${xslug(r.inputs.project ? r.inputs.project.split("/").pop() : r.repo)}-${xslug(r.inputs.format)}-${xslug(r.inputs.round.split("/").pop()) || "version"}-${r.inputs.sha.slice(0, 7)}.mp4`;
      const body = Buffer.from(`FAKE-MP4 ${r.inputs.sha} ${r.inputs.format} ${r.inputs.export_id}`);
      rel.assets = rel.assets.filter((a) => a.name !== nm);
      const id = 5000 + releases.reduce((n, x) => n + x.assets.length, 0) + runs.length;
      rel.assets.push({ id, name: nm, size: body.length, label: `Started by @${r.actor}`, state: "uploaded", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), body, tag });
    }
    return r;
  };
  const runJSON = (r) => ({ id: r.id, name: "Scrubline render", display_title: `Scrubline export ${r.inputs.export_id}`, event: "workflow_dispatch", status: r.status, conclusion: r.conclusion || null,
    html_url: `https://github.com/${owner}/${r.repo}/actions/runs/${r.id}`, created_at: r.created_at, run_started_at: r.run_started_at || null, updated_at: new Date().toISOString() });
  const jobsJSON = (r) => { const i = r.status === "completed" ? (r.failedAt ?? STEPS.length) : Math.floor((Date.now() - r.t0) / state.step) - 1;
    return { total_count: 1, jobs: [{ id: r.id * 10, status: r.status, conclusion: r.conclusion || null, steps: STEPS.map((name, k) => ({ name, number: k + 1,
      status: k < i || (r.status === "completed" && k <= i) ? "completed" : k === i && r.status !== "completed" ? "in_progress" : "queued",
      conclusion: r.failedAt === k ? "failure" : k < i ? "success" : r.conclusion === "cancelled" && k === i ? "cancelled" : null })) }] }; };
  const assetJSON = (a) => { const { body, tag, ...x } = a; return { ...x, browser_download_url: `${rawBase()}/_release-download/${owner}/${name}/${tag}/${a.name}`, url: `${apiBase()}/repos/${owner}/${name}/releases/assets/${a.id}` }; };
  const findAsset = (id) => { for (const r of releases) for (const a of r.assets) if (a.id === id) return a; return null; };
  const rawBase = () => `http://localhost:${rawSrv.address().port}`, apiBase = () => `http://localhost:${api.address().port}`;
  const restores = [];                                                     // commits made through POST /git/commits
  const pulls = [];                                                        // { number, repo, head, base, title, body, state, merged, merged_at, merge_commit_sha }
  const pullJSON = (pr) => ({ number: pr.number, html_url: `https://github.com/${owner}/${pr.repo}/pull/${pr.number}`, state: pr.state, title: pr.title, body: pr.body,
    merged: pr.merged, merged_at: pr.merged_at, merge_commit_sha: pr.merge_commit_sha, head: { ref: pr.head, label: `${owner}:${pr.head}` }, base: { ref: pr.base } });
  /** Merge head into base as GitHub does (a merge commit), or say why not: { sha } | { none: true } | { conflict: true }. */
  const mergeInto = (base, head, message) => {
    const a = resolve("refs/heads/" + base), b = resolve("refs/heads/" + head);
    if (!a || !b) return { missing: true };
    if (tryGit(["merge-base", "--is-ancestor", b, a]) !== null) return { none: true };
    const tree = tryGit(["merge-tree", "--write-tree", a, b]);
    if (tree === null) return { conflict: true };
    const sha = git(["commit-tree", tree.split("\n")[0], "-p", a, "-p", b, "-m", message],
      { env: { GIT_AUTHOR_NAME: "reviewer", GIT_AUTHOR_EMAIL: "reviewer@example.com", GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@github.com" } });
    if (tryGit(["update-ref", "refs/heads/" + base, sha, a]) === null) return { conflict: true };
    return { sha };
  };

  // ------------------------------------------------------------------ api.github.com (+ github.com/login/oauth)
  const api = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const authed = !!bearer && validToken(bearer);
    const entry = { method: req.method, path: url.pathname + url.search, auth: !!bearer, status: 0 };
    if (req.method !== "OPTIONS") requests.push(entry);
    const send = (code, body, headers = {}) => {
      entry.status = code;
      const raw = Buffer.isBuffer(body) || typeof body === "string";
      const rl = {};
      if (!url.pathname.startsWith("/login/")) {
        const k = authed ? "auth" : "anon";
        if (!(authed && code === 304) && req.method !== "OPTIONS") state.remaining[k] = Math.max(0, state.remaining[k] - 1);
        Object.assign(rl, { "X-RateLimit-Limit": authed ? "5000" : "60", "X-RateLimit-Remaining": String(state.remaining[k]), "X-RateLimit-Reset": String(state.reset) });
      }
      res.writeHead(code, { ...CORS, ...rl, "Content-Type": raw ? "application/octet-stream" : "application/json", "Cache-Control": "no-store", ...headers });
      res.end(code === 304 ? undefined : raw ? body : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
    try {
      // OAuth (github.com): authorize redirects straight back with a code; the exchange checks the secret and PKCE
      if (url.pathname === "/login/oauth/authorize") {
        const q = url.searchParams;
        if (q.get("client_id") !== CLIENT.id) return send(400, "bad client_id", { "Content-Type": "text/plain" });
        const code = "code_" + crypto.randomBytes(6).toString("hex");
        oauth.codes.set(code, { challenge: q.get("code_challenge"), method: q.get("code_challenge_method"), redirect: q.get("redirect_uri") });
        const back = new URL(q.get("redirect_uri")); back.searchParams.set("code", code); back.searchParams.set("state", q.get("state"));
        res.writeHead(302, { Location: back.href }); return res.end();
      }
      if (url.pathname === "/login/oauth/access_token" && req.method === "POST") {
        const f = new URLSearchParams(await readBody(req));
        oauth.attempts.push({ code: f.get("code"), grant: f.get("grant_type") || "authorization_code" });   // every exchange the function asks for
        if (f.get("client_id") !== CLIENT.id || f.get("client_secret") !== CLIENT.secret) return send(200, { error: "incorrect_client_credentials" });
        const issue = (expires) => { const t = "ghu_" + crypto.randomBytes(8).toString("hex"), r = "ghr_" + crypto.randomBytes(8).toString("hex"); tokens.add(t); return { access_token: t, expires_in: expires, refresh_token: r, refresh_token_expires_in: 15897600, token_type: "bearer", scope: "" }; };
        if (f.get("grant_type") === "refresh_token") { oauth.refreshes.push(f.get("refresh_token")); return send(200, issue(28800)); }
        const c = oauth.codes.get(f.get("code")); oauth.codes.delete(f.get("code"));
        if (!c || c.redirect !== f.get("redirect_uri")) return send(200, { error: "bad_verification_code" });
        const verifier = f.get("code_verifier") || "";
        const ok = c.method === "S256" && crypto.createHash("sha256").update(verifier).digest("base64url") === c.challenge;
        if (!ok) return send(200, { error: "invalid_grant", error_description: "PKCE verification failed" });
        oauth.exchanges.push({ code: f.get("code") });
        return send(200, issue(30));                                   // expires at once (< 60 s): the broker must refresh it
      }

      if (state.failReads && req.method === "GET" && state.failReads.re.test(url.pathname)) return send(state.failReads.status, state.failReads.status === 200 ? [] : { message: "Service unavailable (test)" });
      if (bearer && !authed) return send(401, { message: "Bad credentials" });
      if (url.pathname === "/user") return authed ? send(200, { login: "reviewer", name: "Robin Reviewer", avatar_url: AVATAR }) : send(401, { message: "Requires authentication" });
      if (url.pathname === "/user/installations") {
        if (!authed) return send(401, { message: "Requires authentication" });
        if (!bearer.startsWith("ghu_")) return send(403, { message: "You must authenticate with an access token authorized to a GitHub App in order to list installations" });
        if (state.noInstalls) return send(200, { total_count: 0, installations: [] });
        return send(200, { total_count: state.installs.length, installations: page(state.installs.map(installJSON), url) });
      }
      let im;
      if ((im = url.pathname.match(/^\/user\/installations\/(\d+)\/repositories$/))) {
        if (!authed || !bearer.startsWith("ghu_")) return send(403, { message: "Forbidden" });
        const inst = state.installs.find((i) => i.id === +im[1]); if (!inst) return send(404, { message: "Not Found" });
        const all = inst.repos === "all" ? Object.keys(repos).map(repoJSON) : [];
        return send(200, { total_count: all.length, repositories: page(all, url) });
      }
      if ((im = url.pathname.match(/^\/apps\/([^/]+)$/))) {             // public App: anyone may read it
        if (decodeURIComponent(im[1]) !== CLIENT.slug) return send(404, { message: "Not Found" });
        return send(200, { id: 1, slug: CLIENT.slug, name: "Scrubline (test)", owner: { login: owner }, html_url: `https://github.com/apps/${CLIENT.slug}`, permissions: { ...state.appPerms }, events: [] });
      }
      if (url.pathname === "/user/repos") return authed ? send(200, page(Object.keys(repos).map(repoJSON), url)) : send(401, { message: "Requires authentication" });
      const rm = url.pathname.match(new RegExp(`^/repos/${owner}/([^/]+)`));
      if (!rm || !repos[decodeURIComponent(rm[1])]) return send(404, { message: "Not Found" });
      const repoName = decodeURIComponent(rm[1]); name = repoName; cwd = repos[repoName];
      const pin = () => { name = repoName; cwd = repos[repoName]; };        // after an await, another request may have switched repos
      const pre = `/repos/${owner}/${rm[1]}`;
      if (state.private && !authed) return send(404, { message: "Not Found" });
      if (state.private && !state.installed && bearer.startsWith("ghu_")) return send(404, { message: "Not Found" });   // the App isn't installed on it
      if ((authed ? state.remaining.auth : state.remaining.anon) <= 0) return send(403, { message: "API rate limit exceeded" });
      const p = decodeURIComponent(url.pathname.slice(pre.length));
      const accept = String(req.headers.accept || "");
      if (p === "") return send(200, repoJSON(name));
      if (p === "/branches") {
        const out = git(["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads"]).split("\n").filter(Boolean)
          .map((l) => { const i = l.lastIndexOf(" "); return { name: l.slice(0, i), commit: { sha: l.slice(i + 1) }, protected: false }; });
        return send(200, page(out, url));
      }
      if (p === "/activity") {
        const out = git(["for-each-ref", "--format=%(refname)%00%(objectname)%00%(committerdate:iso-strict)", "refs/heads"]).split("\n").filter(Boolean)
          .map((l, i) => { const [ref, sha, ts] = l.split("\0"); return { id: i + 1, ref, after: sha, timestamp: ts, activity_type: "push" }; })
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        return send(200, page(out, url));
      }
      if (p === "/git/refs" && req.method === "POST") {
        if (!authed) return send(401, { message: "Requires authentication" });
        const v = JSON.parse(await readBody(req)); pin();
        if (!/^refs\/heads\/./.test(v.ref || "") || !resolve(v.sha || "")) return send(422, { message: "Invalid request" });
        if (resolve(v.ref)) return send(422, { message: "Reference already exists" });
        git(["update-ref", v.ref, v.sha, ""]);
        return send(201, { ref: v.ref, object: { sha: v.sha, type: "commit" } });
      }

      let m;
      if ((m = p.match(/^\/git\/refs\/heads\/(.+)$/)) && req.method === "DELETE") {
        if (!authed) return send(401, { message: "Requires authentication" });
        if (state.refuseWrites) return send(403, { message: "Resource not accessible by integration" });
        if (!resolve("refs/heads/" + m[1])) return send(422, { message: "Reference does not exist" });
        git(["update-ref", "-d", "refs/heads/" + m[1]]);
        return send(204, "");
      }
      if (p === "/merges" && req.method === "POST") {
        if (!authed) return send(401, { message: "Requires authentication" });
        const v = JSON.parse(await readBody(req)); pin();
        const r = mergeInto(v.base, v.head, v.commit_message || `Merge ${v.head} into ${v.base}`);
        if (r.missing) return send(404, { message: "Base or head does not exist" });
        if (r.none) return send(204, "");
        if (r.conflict) return send(409, { message: "Merge conflict" });
        return send(201, commitJSON(r.sha));
      }
      if (p === "/pulls" || /^\/pulls\/\d+(\/merge)?$/.test(p)) {
        if (state.noPulls) return send(403, { message: "Resource not accessible by integration" });
        if (p === "/pulls" && req.method === "POST") {
          if (!authed) return send(401, { message: "Requires authentication" });
          const v = JSON.parse(await readBody(req)); pin();
          const head = String(v.head || "").replace(/^[^:]+:/, ""), base = String(v.base || "");
          if (!resolve("refs/heads/" + head) || !resolve("refs/heads/" + base)) return send(422, { message: "Validation Failed", errors: [{ field: "head", code: "invalid" }] });
          if (pulls.some((x) => x.repo === repoName && x.head === head && x.base === base && x.state === "open")) return send(422, { message: "Validation Failed", errors: [{ message: `A pull request already exists for ${owner}:${head}.` }] });
          if (!git(["rev-list", `refs/heads/${base}..refs/heads/${head}`])) return send(422, { message: "Validation Failed", errors: [{ message: `No commits between ${base} and ${head}` }] });
          const pr = { number: pulls.length + 1, repo: repoName, head, base, title: String(v.title || ""), body: String(v.body || ""), state: "open", merged: false, merged_at: null, merge_commit_sha: null };
          pulls.push(pr);
          return send(201, pullJSON(pr));
        }
        if (p === "/pulls") {
          const st = url.searchParams.get("state") || "open", head = (url.searchParams.get("head") || "").replace(/^[^:]+:/, ""), base = url.searchParams.get("base");
          return send(200, pulls.filter((x) => x.repo === repoName && (st === "all" || x.state === st) && (!head || x.head === head) && (!base || x.base === base)).reverse().map(pullJSON));
        }
        const pr = pulls.find((x) => x.repo === repoName && x.number === +p.split("/")[2]);
        if (!pr) return send(404, { message: "Not Found" });
        if (!p.endsWith("/merge")) return send(200, pullJSON(pr));
        if (req.method !== "PUT") return send(404, { message: "Not Found" });
        if (!authed) return send(401, { message: "Requires authentication" });
        await readBody(req); pin();
        if (pr.state !== "open") return send(405, { message: "Pull Request is not mergeable" });
        const r = mergeInto(pr.base, pr.head, `Merge pull request #${pr.number} from ${owner}/${pr.head}`);
        if (r.conflict || r.missing) return send(405, { message: "Pull Request is not mergeable" });
        pr.state = "closed"; pr.merged = true; pr.merged_at = new Date().toISOString(); pr.merge_commit_sha = r.sha || resolve("refs/heads/" + pr.base);
        return send(200, { sha: pr.merge_commit_sha, merged: true, message: "Pull Request successfully merged" });
      }
      if ((m = p.match(/^\/commits\/(.+)$/))) {
        const sha = resolve(m[1]);
        if (!sha) return send(422, { message: "No commit found for SHA: " + m[1] });
        const etag = `"${sha}"`;
        if (req.headers["if-none-match"] === etag) return send(304, "", { ETag: etag });
        if (accept.includes("vnd.github.sha")) return send(200, sha, { ETag: etag, "Content-Type": "text/plain" });
        return send(200, commitJSON(sha), { ETag: etag });
      }
      if (p === "/commits") {
        const sha = resolve(url.searchParams.get("sha") || defaultBranch);
        return send(200, git(["rev-list", "-n", url.searchParams.get("per_page") || "30", sha]).split("\n").filter(Boolean).map(commitJSON));
      }
      // the Git Data API, for the studio's "Restore this version": a tree on a base tree, a commit, a fast-forward of the branch
      if ((m = p.match(/^\/git\/commits\/([0-9a-f]{40})$/)) && req.method === "GET") {
        const t = tryGit(["rev-parse", m[1] + "^{tree}"]); if (!t) return send(404, { message: "Not Found" });
        return send(200, { sha: m[1], tree: { sha: t }, parents: git(["log", "-1", "--format=%P", m[1]]).split(" ").filter(Boolean).map((sha) => ({ sha })) });
      }
      if (p === "/git/trees" && req.method === "POST") {
        if (!authed) return send(401, { message: "Requires authentication" });
        if (state.refuseWrites) return send(403, { message: "Resource not accessible by integration" });
        const v = JSON.parse(await readBody(req)); pin();
        const idx = path.join(os.tmpdir(), `fake-gh-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`), env = { GIT_INDEX_FILE: idx };
        try {
          if (v.base_tree) git(["read-tree", v.base_tree], { env }); else git(["read-tree", "--empty"], { env });
          // --index-info works in a bare repository (mode 0 removes the path)
          const lines = (v.tree || []).map((e) => (e.sha === null ? `0 ${"0".repeat(40)}\t${e.path}` : `${e.mode || "100644"} ${e.sha}\t${e.path}`));
          if (lines.length) git(["update-index", "--index-info"], { env, input: lines.join("\n") + "\n" });
          const sha = git(["write-tree"], { env });
          return send(201, { sha, tree: [], truncated: false });
        } catch { return send(422, { message: "Invalid tree" }); } finally { fs.rmSync(idx, { force: true }); }
      }
      if (p === "/git/commits" && req.method === "POST") {
        if (!authed) return send(401, { message: "Requires authentication" });
        if (state.refuseWrites) return send(403, { message: "Resource not accessible by integration" });
        const v = JSON.parse(await readBody(req)); pin();
        const args = ["commit-tree", v.tree, ...(v.parents || []).flatMap((x) => ["-p", x]), "-m", String(v.message || "")];
        const sha = tryGit(args, { env: { GIT_AUTHOR_NAME: "Robin Reviewer", GIT_AUTHOR_EMAIL: "reviewer@example.com", GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@github.com" } });
        if (!sha) return send(422, { message: "Invalid commit" });
        restores.push({ repo: repoName, sha, tree: v.tree, parents: v.parents, message: v.message });
        return send(201, { sha, tree: { sha: v.tree }, parents: (v.parents || []).map((x) => ({ sha: x })), message: v.message });
      }
      if ((m = p.match(/^\/git\/refs\/heads\/(.+)$/)) && req.method === "PATCH") {
        if (!authed) return send(401, { message: "Requires authentication" });
        if (state.refuseWrites) return send(403, { message: "Resource not accessible by integration" });
        const v = JSON.parse(await readBody(req)); pin();
        const cur = resolve("refs/heads/" + m[1]); if (!cur) return send(422, { message: "Reference does not exist" });
        if (!resolve(v.sha || "")) return send(422, { message: "Object does not exist" });
        if (!v.force && tryGit(["merge-base", "--is-ancestor", cur, v.sha]) === null) return send(422, { message: "Update is not a fast forward" });
        git(["update-ref", "refs/heads/" + m[1], v.sha, cur]);
        return send(200, { ref: "refs/heads/" + m[1], object: { sha: v.sha, type: "commit" } });
      }
      if ((m = p.match(/^\/git\/trees\/(.+)$/))) {
        const out = git(["ls-tree", "-r", "-l", "--full-tree", m[1]]);
        const tree = out.split("\n").filter(Boolean).map((l) => { const [meta, file] = l.split("\t"); const [, type, sha, size] = meta.split(/\s+/); return { path: file, type, sha, size: +size || 0 }; });
        return send(200, { sha: m[1], tree, truncated: false });
      }
      if ((m = p.match(/^\/git\/blobs\/([0-9a-f]{40})$/))) {
        const data = tryGit(["cat-file", "blob", m[1]], { buffer: true });
        if (!data) return send(404, { message: "Not Found" });
        return accept.includes("vnd.github.raw") ? send(200, data) : send(200, { sha: m[1], encoding: "base64", content: data.toString("base64"), size: data.length });
      }
      if ((m = p.match(/^\/compare\/(.+)\.\.\.(.+)$/))) {
        const a = resolve(m[1]), b = resolve(m[2]);
        if (!a || !b) return send(404, { message: "Not Found" });
        const base = git(["merge-base", a, b]);
        const status = a === b ? "identical" : base === a ? "ahead" : base === b ? "behind" : "diverged";
        const commits = git(["rev-list", "--reverse", `${a}..${b}`]).split("\n").filter(Boolean).map(commitJSON);
        const files = git(["diff", "--name-only", base, b]).split("\n").filter(Boolean).map((filename) => ({ filename }));
        const behind = +git(["rev-list", "--count", `${b}..${a}`]);
        return send(200, { status, ahead_by: commits.length, behind_by: behind, total_commits: commits.length, commits, files });
      }
      if (p.startsWith("/actions/")) {
        if (state.actions === "noActions") return send(403, { message: "Resource not accessible by integration" });
        const has = !!blobAt(defaultBranch, WFP);
        if (p === "/actions/workflows") return send(200, { total_count: has ? 1 : 0, workflows: has ? [{ id: 1, path: WFP, state: state.actions === "disabled" ? "disabled_manually" : "active" }] : [] });
        if (p === "/actions/workflows/scrubline-render.yml") return has ? send(200, { id: 1, name: "Scrubline render", path: WFP, state: state.actions === "disabled" ? "disabled_manually" : "active", html_url: `https://github.com/${owner}/${repoName}/actions/workflows/scrubline-render.yml` }) : send(404, { message: "Not Found" });
        if (p === "/actions/workflows/scrubline-render.yml/dispatches" && req.method === "POST") {
          if (!authed) return send(401, { message: "Requires authentication" });
          const v = JSON.parse(await readBody(req)); pin();
          if (!has || v.ref !== defaultBranch) return send(404, { message: "Not Found" });
          if (state.actions === "disabled") return send(422, { message: "Actions has been disabled for this repository." });
          const inputs = v.inputs || {};
          if (!/^[0-9a-f]{40}$/.test(inputs.sha || "") || !inputs.export_id) return send(422, { message: "Required input missing" });
          runs.push({ id: 9000 + runs.length, repo: repoName, inputs: { project: "", format: "", round: "version", ...inputs }, actor: "reviewer", status: "queued", t0: Date.now(), created_at: new Date().toISOString() });
          return send(204, "");
        }
        if (p === "/actions/workflows/scrubline-render.yml/runs") return send(200, { total_count: runs.length, workflow_runs: runs.filter((r) => r.repo === repoName).map(runNow).slice().reverse().map(runJSON) });
        if ((m = p.match(/^\/actions\/runs\/(\d+)(\/jobs|\/cancel)?$/))) {
          const r = runs.find((x) => x.id === +m[1] && x.repo === repoName); if (!r) return send(404, { message: "Not Found" });
          runNow(r);
          if (m[2] === "/cancel") { if (req.method !== "POST") return send(404, { message: "Not Found" }); if (r.status === "completed") return send(409, { message: "Cannot cancel a workflow run that is completed." }); r.status = "completed"; r.conclusion = "cancelled"; r.failedAt = Math.max(0, Math.floor((Date.now() - r.t0) / state.step) - 1); return send(202, {}); }
          return send(200, m[2] ? jobsJSON(r) : runJSON(r));
        }
        return send(404, { message: "Not Found" });
      }
      if (p === "/releases") return send(200, page(releases.filter((r) => r.repo === repoName).slice().reverse().map((r) => ({ id: r.id, tag_name: r.tag_name, name: "Scrubline export", target_commitish: r.target_commitish, prerelease: true, assets: r.assets.map(assetJSON) })), url));
      if ((m = p.match(/^\/releases\/assets\/(\d+)$/))) {
        const a = findAsset(+m[1]); if (!a) return send(404, { message: "Not Found" });
        if (!accept.includes("application/octet-stream")) return send(200, assetJSON(a));
        res.writeHead(302, { ...CORS, Location: `${rawBase()}/_release-assets/${a.id}?sig=test` }); entry.status = 302; return res.end();
      }
      if ((m = p.match(/^\/contents\/(.+)$/))) {
        const file = m[1];
        if (req.method === "GET") {
          const blob = blobAt(url.searchParams.get("ref") || defaultBranch, file);
          if (!blob) return send(404, { message: "Not Found" });
          const data = git(["cat-file", "blob", blob], { buffer: true });
          if (accept.includes("vnd.github.raw")) return send(200, data);
          return send(200, { type: "file", path: file, sha: blob, encoding: "base64", content: data.toString("base64") });
        }
        if (req.method === "PUT") {
          if (!authed) return send(401, { message: "Requires authentication" });
          if (state.failWrites) return send(503, { message: "Service unavailable (test)" });
          if (state.refuseWrites) return send(403, { message: "Resource not accessible by integration" });   // the App isn't on the repo: read yes, write no
          const v = JSON.parse(await readBody(req)); pin();
          if (file.startsWith(".github/workflows/") && state.actions === "noWorkflows") return send(403, { message: `refusing to allow a GitHub App to create or update workflow \`${file}\` without \`workflows\` permission` });
          if (state.protected && (v.branch || defaultBranch) === defaultBranch) return send(409, { message: "Repository rule violations found\n\nChanges must be made through a pull request." });
          const branch = v.branch || defaultBranch, parent = resolve("refs/heads/" + branch);
          if (!parent) return send(404, { message: "Branch not found" });
          const cur = tryGit(["rev-parse", "--verify", "--quiet", `${parent}:${file}`]);
          if (cur && v.sha !== cur) return send(409, { message: `${file} does not match ${v.sha}` });
          if (!cur && v.sha) return send(422, { message: "sha wasn't supplied correctly" });
          const blob = git(["hash-object", "-w", "--stdin"], { input: Buffer.from(v.content, "base64") });
          const idx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fakegh-")), "index");
          const env = { GIT_INDEX_FILE: idx };
          git(["read-tree", parent], { env });
          git(["update-index", "--add", "--cacheinfo", `100644,${blob},${file}`], { env });
          const tree = git(["write-tree"], { env });
          fs.rmSync(path.dirname(idx), { recursive: true, force: true });
          const commit = git(["commit-tree", tree, "-p", parent, "-m", v.message || `Update ${file}`],
            { env: { GIT_AUTHOR_NAME: "reviewer", GIT_AUTHOR_EMAIL: "reviewer@example.com", GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@github.com" } });
          if (tryGit(["update-ref", "refs/heads/" + branch, commit, parent]) === null) return send(409, { message: "Branch moved" });
          return send(200, { content: { path: file, sha: blob }, commit: { sha: commit, html_url: `${html()}/commit/${commit}` } });
        }
      }
      return send(404, { message: "Not Found" });
    } catch (e) { return send(500, { message: String(e.message || e) }); }
  });

  // ------------------------------------------------------------------ raw.githubusercontent.com
  const raw = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const entry = { method: req.method, path: url.pathname, range: req.headers.range || null, auth: !!req.headers.authorization, status: 0 };
    rawRequests.push(entry);
    const done = (code, body, headers = {}) => { entry.status = code; res.writeHead(code, { "Access-Control-Allow-Origin": "*", ...headers }); res.end(body); };
    if (url.pathname.startsWith("/_release-")) {                        // release-assets.githubusercontent.com and github.com/…/releases/download/…
      const a = url.pathname.startsWith("/_release-assets/") ? findAsset(+url.pathname.split("/")[2]) : (() => { const nm = decodeURIComponent(url.pathname.split("/").pop()); for (const r of releases) for (const x of r.assets) if (x.name === nm) return x; return null; })();
      entry.status = a ? 200 : 404;
      const h = { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename=${a ? a.name : "x"}` };
      if (state.assetCORS) h["Access-Control-Allow-Origin"] = "*";
      if (req.method === "OPTIONS") { res.writeHead(state.assetCORS ? 204 : 405, state.assetCORS ? { ...h, "Access-Control-Allow-Headers": CORS["Access-Control-Allow-Headers"], "Access-Control-Allow-Methods": "GET" } : h); return res.end(); }
      res.writeHead(a ? 200 : 404, h); return res.end(a ? a.body : "Not Found");
    }
    if (req.method === "OPTIONS") return done(403, "");                 // raw refuses every preflight (Authorization, or Range where it's preflighted)
    const parts = url.pathname.split("/").slice(1).map(decodeURIComponent);
    const [o, n, ref, ...rest] = parts;
    if (o !== owner || !repos[n] || state.private) return done(404, "404: Not Found");
    name = n; cwd = repos[n];
    const blob = blobAt(ref, rest.join("/"));
    if (!blob) return done(404, "404: Not Found");
    const data = git(["cat-file", "blob", blob], { buffer: true });
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (m) {
      const a = m[1] === "" ? Math.max(0, data.length - +m[2]) : +m[1], z = m[1] === "" || m[2] === "" ? data.length - 1 : Math.min(+m[2], data.length - 1);
      return done(206, data.subarray(a, z + 1), { "Content-Range": `bytes ${a}-${z}/${data.length}`, "Accept-Ranges": "bytes", "Content-Type": "application/octet-stream" });
    }
    return done(200, data, { "Accept-Ranges": "bytes", "Content-Type": "application/octet-stream" });
  });

  rawSrv = raw;
  await Promise.all([api, raw].map((s) => new Promise((ok) => s.listen(0, "127.0.0.1", ok))));
  return {
    url: `http://localhost:${api.address().port}`, raw: `http://localhost:${raw.address().port}`, requests, rawRequests, oauth,
    setPrivate: (v) => { state.private = !!v; },
    setInstalled: (v) => { state.installed = !!v; },
    failWrites: (v) => { state.failWrites = !!v; },                         // contents PUTs answer 503 (a save that can't land)
    refuseWrites: (v) => { state.refuseWrites = !!v; },                     // contents PUTs answer 403 (the sign-in can read but the App can't write)
    failReads: (re, status = 503) => { state.failReads = re ? { re, status } : null; },   // API GETs whose path matches answer status (GitHub unreachable); 200: an empty list
    setNoInstallations: (v) => { state.noInstalls = !!v; },
    setNoPulls: (v) => { state.noPulls = !!v; },
    setInstallations: (list) => { state.installs = list ? list.map((i) => ({ ...i, permissions: { ...i.permissions } })) : defaultInstalls(); },
    setAppPermissions: (p) => { state.appPerms = { ...p }; },
    approveUpdate: (id) => { const i = state.installs.find((x) => x.id === id); if (i) i.permissions = { ...state.appPerms }; },
    issueToken: () => { const t = "ghu_" + crypto.randomBytes(8).toString("hex"); tokens.add(t); return t; },
    installations: () => state.installs, APP_SET,                            // pull-request calls answer 403 (an App without "Pull requests")
    pulls, runs, releases, restores,
    setActions: (v) => { state.actions = v; }, setProtected: (v) => { state.protected = !!v; }, setAssetCORS: (v) => { state.assetCORS = !!v; },
    setRunStep: (ms) => { state.step = ms; }, setRunFail: (step) => { state.runFail = step; },
    setRemaining: (n, { auth = false } = {}) => { state.remaining[auth ? "auth" : "anon"] = n; },
    close: () => Promise.all([api, raw].map((s) => new Promise((ok) => { s.closeAllConnections?.(); s.close(() => ok()); }))),
  };
}
