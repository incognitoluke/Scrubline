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

/** Clone a GitHub repo into ~/.scrubline/repos/<owner>/<name> (or fetch it if it's already there). Returns the path. */
export async function cloneOrFetch(gh) {
  const dir = path.join(process.env.SCRUBLINE_HOME || path.join(os.homedir(), ".scrubline"), "repos", gh.owner, gh.name);
  if (fs.existsSync(path.join(dir, ".git"))) { await git(dir, ["fetch", "--prune", "origin"], { allowFail: true }); return dir; }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  // try the user's normal auth first (ssh config or credential helper), then plain https
  const ssh = await git(path.dirname(dir), ["clone", `git@github.com:${gh.owner}/${gh.name}.git`, dir], { allowFail: true });
  if (ssh === null) await git(path.dirname(dir), ["clone", `${gh.url}.git`, dir]);
  return dir;
}

/** The branch a session should be compared with: origin's default branch, else main/master, else the current branch. */
export async function defaultBranch(root) {
  const h = await git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true });
  if (h) return h.replace(/^origin\//, "");
  for (const b of ["main", "master"]) if (await git(root, ["rev-parse", "--verify", "--quiet", b], { allowFail: true })) return b;
  return (await git(root, ["branch", "--show-current"], { allowFail: true })) || "HEAD";
}

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "edit";

/**
 * Put the working tree on `branch`. If it doesn't exist, create it from the current HEAD (uncommitted changes come along,
 * as with `git switch -c`). Returns { branch, base, created }.
 */
export async function ensureBranch(root, branch) {
  const cur = await git(root, ["branch", "--show-current"], { allowFail: true });
  const base = (cur && cur !== branch && !cur.startsWith("scrubline/")) ? cur : await defaultBranch(root);
  if (cur === branch) return { branch, base, created: false };
  const exists = await git(root, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch], { allowFail: true });
  if (exists) { await git(root, ["switch", branch]); return { branch, base, created: false }; }
  const remote = await git(root, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + branch], { allowFail: true });
  if (remote) { await git(root, ["switch", "--track", "origin/" + branch]); return { branch, base, created: false }; }
  await git(root, ["switch", "-c", branch]);
  return { branch, base, created: true };
}

/** Everything the studio shows about the session branch. Cheap enough to poll every couple of seconds. */
export async function state(root, base) {
  const [branch, remoteUrl, head, porcelain, upstream] = await Promise.all([
    git(root, ["branch", "--show-current"], { allowFail: true }),
    git(root, ["config", "--get", "remote.origin.url"], { allowFail: true }),
    git(root, ["log", "-1", "--format=%H%x00%s%x00%an%x00%cI"], { allowFail: true }),
    git(root, ["status", "--porcelain=v1", "-uall"], { allowFail: true }),
    git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], { allowFail: true }),
  ]);
  const gh = parseGitHub(remoteUrl);
  const baseRef = base && base !== branch ? base : null;
  const range = baseRef ? `${baseRef}..HEAD` : "HEAD";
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

/** Commit everything in the working tree on the current branch. Returns the new commit, or null if nothing changed. */
export async function commitAll(root, message) {
  await git(root, ["add", "-A"]);
  const staged = await git(root, ["diff", "--cached", "--quiet"], { allowFail: true });
  if (staged !== null) return null;                                   // exit 0 = nothing staged
  await git(root, ["commit", "-m", message]);
  const [sha, subject] = (await git(root, ["log", "-1", "--format=%H%x00%s"])).split("\0");
  return { sha, short: sha.slice(0, 7), subject };
}

export async function push(root) {
  const branch = await git(root, ["branch", "--show-current"]);
  await git(root, ["push", "-u", "origin", branch]);
  return branch;
}

// ---- GitHub mode: the branch on GitHub is shared with the hosted studio, so the clone keeps in step with it.

/** Commit only these paths (other changes stay uncommitted). Returns the new commit, or null if they didn't change. */
export async function commitPaths(root, paths, message) {
  await git(root, ["add", "--", ...paths]);
  const staged = await git(root, ["diff", "--cached", "--quiet", "--", ...paths], { allowFail: true });
  if (staged !== null) return null;
  await git(root, ["commit", "-m", message, "--", ...paths]);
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
  const ok = await git(root, ["merge", "--no-edit", "--autostash", "-m", `Merge the studio's changes from origin/${branch}`, remote], { allowFail: true });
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
