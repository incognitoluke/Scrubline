// Git helpers for Scrubline sessions: find the repo, put the session on its own branch, report what changed on it,
// commit checkpoints and push. Uses the user's own `git` (and its credentials). No dependencies.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function git(cwd, args, { allowFail = false } = {}) {
  return new Promise((ok, bad) => {
    execFile("git", args, { cwd, maxBuffer: 16 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
      if (err && !allowFail) return bad(new Error(`git ${args.join(" ")}: ${(stderr || err.message).trim()}`));
      ok(err ? null : stdout.replace(/\n$/, ""));
    });
  });
}

/** The repo root containing `dir`, or null if it isn't in a git repo. */
export async function repoRoot(dir) {
  const r = await git(dir, ["rev-parse", "--show-toplevel"], { allowFail: true });
  return r ? path.resolve(r) : null;
}

/** Does the repository have a commit yet? (`git init` with nothing committed has none: no versions, nothing to export.) */
export async function hasCommits(root) {
  return !!(await git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { allowFail: true }));
}

/** Why `dir` has no usable repository, for a message: a .git folder git can't read (ownership, a broken repo), or none. */
export async function whyNoRepo(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".git"))) {
      const e = await new Promise((ok) => execFile("git", ["rev-parse", "--show-toplevel"], { cwd: dir, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, _o, stderr) => ok(err ? String(stderr || err.message).trim().split("\n")[0] : "")));
      return `${d} has a .git folder, but git can't use it${e ? ` (${e})` : ""}`;
    }
    if (path.dirname(d) === d) return null;
  }
}

/** -c user.name/-c user.email for a commit, only when git has no identity configured (a fresh computer or container). */
export async function identityArgs(root) {
  const email = await git(root, ["config", "user.email"], { allowFail: true }), name = await git(root, ["config", "user.name"], { allowFail: true });
  return [...(name ? [] : ["-c", "user.name=Scrubline"]), ...(email ? [] : ["-c", "user.email=scrubline@localhost"])];
}

const IGNORE_NEW = "# Scrubline made this repository: these are build output and caches, not the video\nnode_modules/\nrenders/\ndist/\n.hyperframes/\n.DS_Store\n";
/**
 * Turn on version history for a project that has none (scrubline_open with init_git, only when the person agreed):
 * `git init` in the project folder if it isn't in a repository, then commit the project's folder as the first version, on
 * the session branch (never on main/master: the repository's first branch is the scrubline/* one). Only the project's
 * folder is committed. Returns { root, initialized, commit }.
 */
export async function initVersions(project, branch) {
  checkSessionBranch(branch);
  let root = await repoRoot(project), initialized = false;
  if (!root) {
    if (await whyNoRepo(project)) throw new Error(`${await whyNoRepo(project)}. Fix that repository (or remove its .git folder) first; Scrubline won't replace it.`);
    await git(project, ["init", "--quiet"]); root = path.resolve(project); initialized = true;
    if (!fs.existsSync(path.join(project, ".gitignore"))) fs.writeFileSync(path.join(project, ".gitignore"), IGNORE_NEW);
  }
  if (await hasCommits(root)) return { root, initialized, commit: null };
  await git(root, ["symbolic-ref", "HEAD", "refs/heads/" + branch]);       // the unborn branch becomes the session branch
  const scope = path.relative(root, project).split(path.sep).join("/") || ".";
  const commit = await commitPaths(root, [scope], `Scrubline: first version of ${path.basename(project)}`);
  if (!commit) throw new Error(`Nothing to commit in ${project}.`);
  return { root, initialized, commit };
}

/** owner/name from a GitHub remote URL (https, ssh or scp-style), else null. */
export function parseGitHub(url) {
  const m = String(url || "").match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? { owner: m[1], name: m[2], url: `https://github.com/${m[1]}/${m[2]}` } : null;
}

/** Accepts "owner/repo", "github.com/owner/repo", or a full https/ssh GitHub URL. */
export function parseRepoRef(ref) {
  const s = String(ref || "").trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(s) && !fs.existsSync(s)) return parseGitHub("github.com/" + s);
  if (/github\.com[/:]/i.test(s)) return parseGitHub(s);
  return null;
}

/**
 * Clone a GitHub repo into ~/.scrubline/repos/<owner>/<name>, or fetch it if it's already there. Returns the path.
 * The clone is partial and checks nothing out (--filter=blob:none --no-checkout): Scrubline finds the project from the
 * trees (projectsAt) and checks out only its folder (sparseCheckout), so the rest of the repo, which may hold code the
 * video has nothing to do with, never lands on disk.
 */
export async function cloneOrFetch(gh) {
  const dir = path.join(process.env.SCRUBLINE_HOME || path.join(os.homedir(), ".scrubline"), "repos", gh.owner, gh.name);
  if (fs.existsSync(path.join(dir, ".git"))) { await git(dir, ["fetch", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*"], { allowFail: true }); return dir; }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  // try the user's normal auth first (ssh config or credential helper), then plain https
  const opts = ["clone", "--quiet", "--filter=blob:none", "--no-checkout"];
  const ssh = await git(path.dirname(dir), [...opts, `git@github.com:${gh.owner}/${gh.name}.git`, dir], { allowFail: true });
  if (ssh === null) { fs.rmSync(dir, { recursive: true, force: true }); await git(path.dirname(dir), [...opts, `${gh.url}.git`, dir]); }
  return dir;
}

/** Hyperframes projects (folders, "" = the root) in a commit, read from git's trees: nothing is checked out. */
export async function projectsAt(root, ref) {
  const files = ((await git(root, ["ls-tree", "-r", "--name-only", ref], { allowFail: true })) || "").split("\n").filter(Boolean);
  const dirs = files.filter((p) => /(^|\/)index\.html$/.test(p)).map((p) => p.replace(/\/?index\.html$/, ""))
    .filter((d) => !/(^|\/)(node_modules|dist|\.[^/]*)(\/|$)/.test(d) && d.split("/").length <= 3)
    .sort((a, b) => (a ? a.split("/").length : 0) - (b ? b.split("/").length : 0) || a.localeCompare(b));
  const out = [];
  for (const d of dirs) {
    if (out.some((o) => o === "" || d.startsWith(o + "/"))) continue;      // a project's format folders aren't separate projects
    const html = await git(root, ["show", `${ref}:${d ? d + "/" : ""}index.html`], { allowFail: true });
    if (/data-composition-id="main"/.test(html || "")) out.push(d);
  }
  return out;
}

/**
 * Check out only `project` (a folder in the repo; "" = the whole repo) on the session branch: resume it (local or on
 * origin) or create it from `startRef`, without tracking anything but its own remote branch.
 */
export async function sparseCheckout(root, project, branch, startRef) {
  await git(root, ["sparse-checkout", "set", "--no-cone", project ? `/${project}/` : "/*"]);
  if (await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch], { allowFail: true })) { await git(root, ["checkout", "--quiet", branch]); return { created: false }; }
  if (await git(root, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + branch], { allowFail: true })) { await git(root, ["checkout", "--quiet", "-B", branch, "--track", "origin/" + branch]); return { created: false }; }
  await git(root, ["checkout", "--quiet", "--no-track", "-B", branch, startRef]);
  return { created: true };
}

// ---- the session branch: Scrubline only ever writes to scrubline/* branches, never the default branch or anything else.
export const SESSION_PREFIX = "scrubline/";
export function checkSessionBranch(branch, defaultBranchName) {
  const b = String(branch || "");
  if (!b.startsWith(SESSION_PREFIX) || b.length === SESSION_PREFIX.length || /\.\.|[\x00-\x20~^:?*[\\]|\/$|\/\/|@\{|\.lock(\/|$)/.test(b))
    throw new Error(`Scrubline only edits its own branches (${SESSION_PREFIX}…), so the rest of the repository is never touched: "${b}" isn't one. ` +
      `Leave branch out for ${SESSION_PREFIX}<project>, or pass a name that starts with ${SESSION_PREFIX}.`);
  if (defaultBranchName && b === defaultBranchName) throw new Error(`${b} is the repository's default branch; Scrubline doesn't write to it.`);
  return b;
}

/** The branch a session should be compared with: origin's default branch, else main/master, else the current branch. */
export async function defaultBranch(root) {
  const h = await git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true });
  if (h) return h.replace(/^origin\//, "");
  for (const b of ["main", "master"]) if (await git(root, ["rev-parse", "--verify", "--quiet", b], { allowFail: true })) return b;
  const cur = await git(root, ["branch", "--show-current"], { allowFail: true });
  return cur && !cur.startsWith(SESSION_PREFIX) ? cur : null;            // a repository whose only branch is the session's has no base
}

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "edit";

/**
 * Put the working tree on `branch`. If it doesn't exist, create it from the current HEAD (uncommitted changes come along,
 * as with `git switch -c`). Returns { branch, base, created }.
 */
export async function ensureBranch(root, branch) {
  const cur = await git(root, ["branch", "--show-current"], { allowFail: true });
  const base = await defaultBranch(root);                                 // compared with, never written to
  checkSessionBranch(branch, base);
  if (cur === branch) return { branch, base, created: false };
  const exists = await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch], { allowFail: true });
  if (exists) { await git(root, ["switch", branch]); return { branch, base, created: false }; }
  const remote = await git(root, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + branch], { allowFail: true });
  if (remote) { await git(root, ["switch", "--track", "origin/" + branch]); return { branch, base, created: false }; }
  await git(root, ["switch", "-c", branch]);
  return { branch, base, created: true };
}

/** Everything the studio shows about the session branch. Cheap enough to poll every couple of seconds. */
export async function state(root, base, scope = null) {
  const only = scope && scope !== "." ? ["--", scope] : [];               // the session's project only
  const [branch, remoteUrl, head, porcelain, upstream] = await Promise.all([
    git(root, ["branch", "--show-current"], { allowFail: true }),
    git(root, ["config", "--get", "remote.origin.url"], { allowFail: true }),
    git(root, ["log", "-1", "--format=%H%x00%s%x00%an%x00%cI"], { allowFail: true }),
    git(root, ["status", "--porcelain=v1", "-uall", ...only], { allowFail: true }),
    git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], { allowFail: true }),
  ]);
  const gh = parseGitHub(remoteUrl);
  let baseRef = base && base !== branch ? base : null;
  const local = baseRef && (await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + baseRef], { allowFail: true }));
  const remoteBase = baseRef && !local && (await git(root, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + baseRef], { allowFail: true }));
  if (baseRef && !local && !remoteBase) baseRef = null;                   // the base has no commit (a fresh repository): the branch's whole history
  const range = baseRef ? `${local ? baseRef : "refs/remotes/origin/" + baseRef}..HEAD` : "HEAD";   // a sparse clone has only origin's
  const log = await git(root, ["log", range, "-n", "50", "--format=%H%x00%s%x00%an%x00%cI"], { allowFail: true });
  const commits = (log || "").split("\n").filter(Boolean).map((l) => {
    const [sha, subject, author, date] = l.split("\0");
    return { sha, short: sha.slice(0, 7), subject, author, date, url: gh ? `${gh.url}/commit/${sha}` : null };
  });
  const changes = (porcelain || "").split("\n").filter(Boolean).slice(0, 300).map((l) => ({ status: l.slice(0, 2).trim() || "?", path: l.slice(3) }));
  let ahead = null, behind = null;
  if (upstream) {
    const ab = await git(root, ["rev-list", "--left-right", "--count", `${upstream}...HEAD`], { allowFail: true });
    if (ab) [behind, ahead] = ab.split(/\s+/).map(Number);
  }
  const [hsha, hsub] = (head || "").split("\0");
  const enc = (b) => b.split("/").map(encodeURIComponent).join("/");
  return {
    root, name: gh ? `${gh.owner}/${gh.name}` : path.basename(root), github: gh, remote: remoteUrl || null,
    branch: branch || null, base: baseRef, head: hsha ? { sha: hsha, short: hsha.slice(0, 7), subject: hsub } : null,
    commits, changes, upstream: upstream || null, ahead, behind,
    links: gh && branch ? { branch: `${gh.url}/tree/${enc(branch)}`, compare: baseRef ? `${gh.url}/compare/${enc(baseRef)}...${enc(branch)}` : null } : null,
  };
}

export async function push(root) {
  const branch = await git(root, ["branch", "--show-current"]);
  await git(root, ["push", "-u", "origin", branch]);
  return branch;
}

// ---- GitHub mode: the branch on GitHub is shared with the hosted studio, so the clone keeps in step with it.

/** Commit only these paths (other changes stay uncommitted). Returns the new commit, or null if they didn't change. */
export async function commitPaths(root, paths, message) {
  // a path that is neither on disk nor in the index (comments.json before anyone has commented) would fail the pathspec
  const tracked = new Set(((await git(root, ["ls-files", "-z", "--", ...paths], { allowFail: true })) || "").split("\0").filter(Boolean));
  paths = paths.filter((p) => fs.existsSync(path.join(root, p)) || tracked.has(p) || [...tracked].some((t) => t.startsWith(p.replace(/\/$/, "") + "/")));
  if (!paths.length) return null;
  await git(root, ["add", "-A", "--", ...paths]);
  const staged = await git(root, ["diff", "--cached", "--quiet", "--", ...paths], { allowFail: true });
  if (staged !== null) return null;
  await git(root, [...(await identityArgs(root)), "commit", "-m", message, "--", ...paths]);
  const [sha, subject] = (await git(root, ["log", "-1", "--format=%H%x00%s"])).split("\0");
  return { sha, short: sha.slice(0, 7), subject };
}

/**
 * Bring in commits pushed to origin/<branch> since the last sync (the studio's comments and edits), keeping
 * uncommitted work (--autostash). Returns { fetched, merged } where merged is the number of commits brought in.
 */
export async function sync(root, branch) {
  const f = await git(root, ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { allowFail: true });
  if (f === null) return { fetched: false, merged: 0 };                // not on the remote yet, or offline
  const remote = `refs/remotes/origin/${branch}`;
  const n = +(await git(root, ["rev-list", "--count", `HEAD..${remote}`], { allowFail: true }) || 0);
  if (!n) return { fetched: true, merged: 0 };
  // a plain merge first: the studio's commits touch the data files, so it doesn't disturb other files being edited (parallel
  // work units); --autostash only when a changed file is also edited here (it stashes and restores the working tree)
  let ok = await git(root, ["merge", "--no-edit", "-m", `Merge the studio's changes from origin/${branch}`, remote], { allowFail: true });
  if (ok === null) { await git(root, ["merge", "--abort"], { allowFail: true }); ok = await git(root, ["merge", "--no-edit", "--autostash", "-m", `Merge the studio's changes from origin/${branch}`, remote], { allowFail: true }); }
  if (ok === null) {
    await git(root, ["merge", "--abort"], { allowFail: true });
    throw new Error(`Couldn't merge origin/${branch} into the session branch (conflicting edits). Resolve it with git in ${root}, then try again.`);
  }
  return { fetched: true, merged: n };
}

/** Push the branch; if GitHub has moved on (the studio committed meanwhile), sync and try again. */
export async function pushSynced(root, branch, tries = 3) {
  let last = "";
  for (let i = 0; i < tries; i++) {
    try { await git(root, ["push", "--quiet", "-u", "origin", `HEAD:refs/heads/${branch}`]); return branch; }
    catch (e) { last = e.message; if (!/rejected|non-fast-forward|fetch first|stale info/i.test(last)) break; await sync(root, branch); }
  }
  throw new Error(`Couldn't push ${branch} to GitHub: ${last}`);
}

/**
 * Register the JSON merge driver for this project's Scrubline files, in the clone's own config (never committed):
 * comments merge by id and replies are unioned, so the studio and Claude can write at the same time.
 */
export async function installMergeDriver(root, project, driverPath) {
  const rel = path.relative(root, project).split(path.sep).join("/");
  const pre = rel ? rel + "/" : "";
  await git(root, ["config", "merge.scrubline-json.name", "Scrubline JSON (comments by id, overrides by key)"]);
  await git(root, ["config", "merge.scrubline-json.driver", `node ${JSON.stringify(driverPath)} %O %A %B %P`]);
  const gitDir = path.resolve(root, await git(root, ["rev-parse", "--git-common-dir"]));
  const f = path.join(gitDir, "info", "attributes");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const want = [`/${pre}overrides.json merge=scrubline-json`, `/${pre}.scrubline/comments.json merge=scrubline-json`];
  const have = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  const add = want.filter((l) => !have.split("\n").includes(l));
  if (add.length) fs.appendFileSync(f, (have && !have.endsWith("\n") ? "\n" : "") + add.join("\n") + "\n");
}

// ---- review rounds: the scrubline/* branches for one project (docs/github-mode.md, "Review rounds"). Read-only.

export const ROUND_STALE_DAYS = 30;
/** The round name the dashboard gives a new round: scrubline/<project>-<slug of the purpose>, else -<date>. */
export function roundName(prefix, purpose, taken = [], today = new Date().toISOString().slice(0, 10)) {
  const p = String(purpose || "").trim() ? slug(purpose) : "";
  let name = p ? `${prefix}-${p}` : taken.includes(prefix) ? `${prefix}-${today}` : prefix;
  if (taken.includes(name) && p) name = `${name}-${today}`;
  return name;
}

/**
 * The project's review rounds in this clone: scrubline/* branches named for it (`prefix`, or `prefix-…`) or with commits
 * in its folder (`scope`). Each: { name, ahead, behind, last: { date, subject, author }, status } where status is
 * "finished" (fully merged into `base`: nothing ahead, and `base` has moved past it), "stale" (no change for 30 days),
 * or "open". Local branches win over origin's of the same name. Nothing is fetched or written.
 */
export async function reviewRounds(root, { base, scope, prefix }) {
  const baseRef = (await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + base], { allowFail: true })) ? "refs/heads/" + base
    : (await git(root, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + base], { allowFail: true })) ? "refs/remotes/origin/" + base : null;
  if (!baseRef) return [];
  const out = await git(root, ["for-each-ref", "--format=%(refname)%00%(committerdate:iso-strict)%00%(subject)%00%(authorname)",
    "refs/heads/scrubline/", "refs/remotes/origin/scrubline/"], { allowFail: true });
  const seen = new Map();
  for (const line of (out || "").split("\n").filter(Boolean)) {
    const [ref, date, subject, author] = line.split("\0");
    const name = ref.replace(/^refs\/(heads|remotes\/origin)\//, "");
    if (!seen.has(name)) seen.set(name, { name, ref, last: { date, subject, author } });
  }
  const rounds = [];
  for (const r of seen.values()) {
    const [ahead, behind] = await Promise.all([`${baseRef}..${r.ref}`, `${r.ref}..${baseRef}`].map(async (x) => +(await git(root, ["rev-list", "--count", x], { allowFail: true }) || 0)));
    const named = r.name === prefix || r.name.startsWith(prefix + "-");
    const touches = ahead > 0 && (!scope || scope === "." || !!(await git(root, ["diff", "--name-only", `${baseRef}...${r.ref}`, "--", scope], { allowFail: true })));
    if (!named && !touches) continue;
    const old = Date.now() - new Date(r.last.date) > ROUND_STALE_DAYS * 86400000;
    rounds.push({ name: r.name, ahead, behind, last: r.last, status: ahead === 0 && behind > 0 ? "finished" : old ? "stale" : "open" });
  }
  return rounds.sort((a, b) => String(b.last.date).localeCompare(String(a.last.date)));
}

/** Changes in the working tree outside `scope` (a folder): Scrubline leaves those alone. */
export async function changedOutside(root, scope) {
  if (!scope || scope === ".") return [];
  const out = await git(root, ["status", "--porcelain=v1", "-uall", "--", ".", `:(exclude)${scope}`], { allowFail: true });
  return (out || "").split("\n").filter(Boolean).slice(0, 50).map((l) => l.slice(3));
}
