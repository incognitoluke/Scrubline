// Scrubline MCP server: Claude's side of an editing session.
//
// scrubline_open picks the GitHub repository and the Hyperframes project in it, puts the work on its own branch
// (scrubline/<project>), and starts a private studio on this computer: the link only works on localhost, with the
// session's secret. Claude edits files on that branch; the studio follows every edit, commit and push live.
//
// As a Claude Code plugin this starts automatically (declared in .claude-plugin/plugin.json). Without the plugin:
//   claude mcp add scrubline -- node /absolute/path/to/scrubline/src/mcp.mjs
// To drive a studio you started yourself with `npm start`, set SCRUBLINE_URL and SCRUBLINE_TOKEN (printed by npm start).
//
// GitHub mode (default in cloud sessions, see docs/github-mode.md): the studio the user opens is the hosted one, which
// reads the session branch from GitHub. This server keeps the clone in step with that branch (sync before reads,
// commit and push after writes), and its own studio only serves scrubline_frame.
// No dependencies (Playwright is optional, for scrubline_frame).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "./mcp-stdio.mjs";
import { createStudio, findProjects, isProject } from "./studio.mjs";
import * as G from "./git.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version;
const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const tc = (t) => { const m = Math.floor(t / 60); return `${String(m).padStart(2, "0")}:${(t - m * 60).toFixed(2).padStart(5, "0")}`; };

// ---- the session: one studio per Claude session. External mode drives a studio started with `npm start`.
let S = null;   // { studio?, origin, token, url, repo, project, branch, base, mode }
const CLOUD = process.env.CLAUDE_CODE_REMOTE === "true";
const DEFAULT_MODE = /^(github|local)$/.test(process.env.SCRUBLINE_MODE || "") ? process.env.SCRUBLINE_MODE : CLOUD ? "github" : "local";
const STUDIO_URL = (process.env.SCRUBLINE_STUDIO_URL || "https://scrubline.video/").replace(/\/?$/, "/");
const MERGE_DRIVER = path.join(HERE, "merge-json.mjs");
const GH = () => S?.mode === "github";
const COMMENTS_FILE = () => path.relative(S.repo, path.join(S.project, ".scrubline", "comments.json")).split(path.sep).join("/");
const OVERRIDES_FILE = () => path.relative(S.repo, path.join(S.project, "overrides.json")).split(path.sep).join("/");
let lastSync = 0;
/** GitHub mode: bring in what the hosted studio committed (comments, replies, edits) before reading. */
async function syncIn(force = false) {
  if (!GH() || (!force && Date.now() - lastSync < 3000)) return null;
  const r = await G.sync(S.repo, S.branch); lastSync = Date.now();
  if (r.merged) S.studio.notify({ type: "change", files: ["overrides.json", ".scrubline/comments.json"] });
  return r;
}
/** GitHub mode: commit one Scrubline file and push it, so the hosted studio shows it on its next poll. */
async function publish(file, message) {
  if (!GH()) return null;
  const c = await G.commitPaths(S.repo, [file], message);
  if (c) await G.pushSynced(S.repo, S.branch);
  lastSync = Date.now();
  return c;
}
const hostedLink = (gh, branch, projectInRepo) =>
  `${STUDIO_URL}?repo=${encodeURIComponent(gh.owner + "/" + gh.name)}&branch=${encodeURIComponent(branch)}${projectInRepo && projectInRepo !== "." ? "&project=" + encodeURIComponent(projectInRepo) : ""}`;
if (process.env.SCRUBLINE_URL) {
  const origin = process.env.SCRUBLINE_URL.replace(/\/$/, ""), token = process.env.SCRUBLINE_TOKEN || "";
  S = { external: true, origin, token, url: `${origin}/studio/${token ? "?k=" + token : ""}` };
}
const need = () => { if (!S) throw new Error("No Scrubline session yet. Call scrubline_open first (it picks the repo and project, makes the branch and starts the studio)."); return S; };
async function call(p, o = {}) {
  const s = need();
  const r = await fetch(s.origin + "/api/" + p, { ...o, headers: { "Content-Type": "application/json", ...(s.token ? { Authorization: "Bearer " + s.token } : {}) } });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
}
function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try { const p = spawn(cmd, args, { stdio: "ignore", detached: true }); p.on("error", () => {}); p.unref(); return true; } catch { return false; }
}
/** The project's other review rounds (scrubline/* branches for it), so Claude can say where else comments may be. */
async function roundsReport(s, { fetch = false } = {}) {
  if (!s?.repo || !s.base || !s.roundPrefix) return null;
  if (fetch && s.mode === "github") await G.git(s.repo, ["fetch", "--quiet", "origin", "+refs/heads/scrubline/*:refs/remotes/origin/scrubline/*"], { allowFail: true });
  const all = await G.reviewRounds(s.repo, { base: s.base, scope: s.scope, prefix: s.roundPrefix }).catch(() => []);
  const others = all.filter((r) => r.name !== s.branch);
  const open = others.filter((r) => r.status === "open").map((r) => ({ branch: r.name, last_change: r.last.date, last_commit: r.last.subject, by: r.last.author, ahead_of_base: r.ahead }));
  return { this: s.branch, other_open: open, finished_or_old: others.length - open.length,
    ...(open.length ? { note: `Other open review rounds for this project exist; reviewers' comments may be on ${open.map((r) => r.branch).join(", ")}. Say so to the user; resume one only if they ask (scrubline_open with branch).` } : {}) };
}
function summary(g) {
  if (!g) return null;
  return { repo: g.name, github: g.github?.url || null, branch: g.branch, base: g.base, head: g.head?.short ? `${g.head.short} ${g.head.subject}` : null,
    commits_on_branch: g.commits.length, uncommitted: g.changes.length, ...(g.changes.length ? { changed_files: g.changes.slice(0, 30).map((c) => `${c.status} ${c.path}`) } : {}),
    upstream: g.upstream, ...(g.upstream ? { ahead: g.ahead, behind: g.behind } : { pushed: false }), links: g.links };
}

const server = createServer({ name: "scrubline", version: VERSION, instructions:
  "Scrubline is a live timeline studio for Hyperframes (HTML/GSAP) video projects. Start with scrubline_open, give the user the private studio link it returns, " +
  "then edit the project's files on the session branch: the studio reloads on every change. Read the user's timecoded comments with scrubline_comments, look with scrubline_frame, " +
  "fix the source, reply with scrubline_reply, and commit each round with scrubline_checkpoint so the work shows up on the branch." });

server.tool("scrubline_open", {
  title: "Start an editing session",
  description: "Start (or resume) a Scrubline editing session: picks the GitHub repository and the Hyperframes project inside it, switches the working tree to the session branch " +
    "(scrubline/<project>, created from the current branch if needed), and starts the studio. Returns the studio link: give it to the user as is. " +
    "It resumes the project's review round scrubline/<project>; it never makes a numbered or new round by itself (other open rounds are listed in other_review_rounds). " +
    "Scrubline only writes to its own scrubline/* branch and only commits the project's folder: never the default branch, never other files. " +
    "mode=local: a private studio on this computer (localhost link with the session's secret). " +
    "mode=github (the default in cloud sessions): the branch is pushed and the link opens the hosted studio, which reads the branch from GitHub, so it works in any browser with no checkout; " +
    "the user's comments arrive as commits on the branch and the other tools sync them in. Calling it again with other arguments replaces the session.",
  properties: {
    repo: { type: "string", description: "The project's repository: a local path inside a git checkout (default: the current project directory), or a GitHub repo as owner/name or URL (cloned to ~/.scrubline/repos if needed, with only the project's folder checked out)." },
    project: { type: "string", description: "Folder of the Hyperframes project, relative to the repo root (only needed when the repo has several; the error lists them)." },
    branch: { type: "string", description: "Branch for this session's changes; it must start with scrubline/. Default: scrubline/<project name> (resumed if it exists). Pass another only when the user asks: an existing round they name, or, for a new round, scrubline/<project>-<short purpose> (e.g. scrubline/launch-film-client-cut), else scrubline/<project>-<YYYY-MM-DD>; never -2, -3." },
    mode: { type: "string", enum: ["local", "github"], description: `local = a localhost studio on this computer; github = the hosted studio, backed by the branch on GitHub. Default here: ${DEFAULT_MODE}${CLOUD ? " (this is a cloud session)" : ""}.` },
    open_browser: { type: "boolean", description: "Also open the link in the user's browser (default true; never in github mode)." },
  },
}, async ({ repo, project, branch, mode = DEFAULT_MODE, open_browser = true }) => {
  if (mode !== "local" && mode !== "github") throw new Error(`mode must be "local" or "github"`);
  if (branch != null) G.checkSessionBranch(branch);                          // only scrubline/* (the rest of the repo is off limits)
  // 1. the repository
  let dir, cloned = false, root, proj, br = null, remote = null, roundPrefix = null;
  const gh = repo ? G.parseRepoRef(repo) : null;
  if (gh) {
    // A clone Scrubline makes: partial, and only the project's folder is ever checked out (see G.cloneOrFetch).
    root = dir = await G.cloneOrFetch(gh); cloned = true;
    const def = await G.defaultBranch(root);
    // where the project is: the session branch if it's on GitHub already, the default branch, then the newest session branches
    const others = ((await G.git(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/remotes/origin/scrubline", "refs/remotes/origin/claude"], { allowFail: true })) || "").split("\n").filter(Boolean);
    const refs = [...new Set([branch && `refs/remotes/origin/${branch}`, `refs/remotes/origin/${def}`, ...others].filter(Boolean))];
    let at = null, rel = null, seen = [];
    for (const ref of refs) {
      if (!(await G.git(root, ["rev-parse", "--verify", "--quiet", ref], { allowFail: true }))) continue;
      const list = await G.projectsAt(root, ref);
      seen.push(...list);
      if (project != null) { const want = String(project).replace(/^\/+|\/+$/g, "").replace(/^\.$/, ""); if (list.includes(want)) { at = ref; rel = want; break; } }
      else if (list.length === 1) { at = ref; rel = list[0]; break; }
      else if (list.length > 1) throw new Error(`${gh.owner}/${gh.name} has ${list.length} Hyperframes projects; pass project as one of: ${list.map((f) => f || ".").join(", ")}`);
    }
    if (at === null) throw new Error(project != null ? `No Hyperframes project at ${project} in ${gh.owner}/${gh.name}${seen.length ? ` (found: ${[...new Set(seen)].map((f) => f || ".").join(", ")})` : ""}.` : `No Hyperframes project found in ${gh.owner}/${gh.name} (on ${def} or its scrubline/* and claude/* branches).`);
    const session = G.checkSessionBranch(branch || "scrubline/" + G.slug(rel ? rel.split("/").pop() : gh.name), def);
    roundPrefix = "scrubline/" + G.slug(rel ? rel.split("/").pop() : gh.name);
    const done = await G.sparseCheckout(root, rel, session, at);
    await G.git(root, ["branch", "-D", def], { allowFail: true });          // Scrubline's own clone keeps no local default branch, only origin's
    br = { branch: session, base: def, created: done.created };
    proj = rel ? path.join(root, rel) : root;
  } else {
    dir = path.resolve(repo || process.env.CLAUDE_PROJECT_DIR || process.cwd());
    if (!fs.existsSync(dir)) throw new Error(`No such folder: ${dir}`);
    root = await G.repoRoot(dir);
    // 2. the project inside it
    if (project) proj = path.resolve(root || dir, project);
    else if (isProject(dir)) proj = dir;
    else {
      const found = findProjects(root || dir);
      if (!found.length) throw new Error(`No Hyperframes project found in ${root || dir} (looked for an index.html with data-composition-id="main", up to 3 folders deep). Pass project, or create one (npx hyperframes init).`);
      if (found.length > 1) throw new Error(`This repo has ${found.length} Hyperframes projects; pass project as one of: ${found.map((f) => f || ".").join(", ")}`);
      proj = path.join(root || dir, found[0]);
    }
  }
  if (!isProject(proj)) throw new Error(`${proj} is not a Hyperframes project (no index.html with data-composition-id="main").`);

  // 3. the branch: always a scrubline/* branch (local or github mode)
  if (mode === "github") {
    if (!root) throw new Error(`GitHub mode needs a git repository with a GitHub remote, and ${proj} isn't in one. Use mode "local", or push the project to GitHub first.`);
    remote = G.parseGitHub(await G.git(root, ["config", "--get", "remote.origin.url"], { allowFail: true }));
    if (!remote) throw new Error(`GitHub mode needs the repo's origin to be on GitHub (${root} has ${(await G.git(root, ["config", "--get", "remote.origin.url"], { allowFail: true })) || "no origin"}). Use mode "local".`);
  }
  roundPrefix ||= "scrubline/" + G.slug(path.basename(proj === root ? root : proj));
  if (root && !br) br = await G.ensureBranch(root, branch || roundPrefix);
  const scope = root ? path.relative(root, proj).split(path.sep).join("/") || "." : null;   // what Scrubline commits: the project's folder only

  // 4. the studio (replacing any earlier one)
  if (S?.studio) await S.studio.close();
  const studio = await createStudio({ project: proj, repo: root, base: br?.base || null, port: +(process.env.SCRUBLINE_PORT || 4317), log: (m) => process.stderr.write(m + "\n") });
  S = { studio, origin: studio.origin, token: studio.token, url: studio.url, repo: root, project: proj, branch: br?.branch || null, base: br?.base || null, scope, roundPrefix };
  S.mode = mode;
  const rounds = await roundsReport(S);
  if (mode === "github") {
    await G.installMergeDriver(root, proj, MERGE_DRIVER);
    const inRepo = path.relative(root, proj).split(path.sep).join("/") || ".";
    S.url = hostedLink(remote, br.branch, inRepo);                       // the local studio's link is never handed out in this mode
    await syncIn(true);
    await G.pushSynced(root, br.branch);
    const g = await studio.git();
    return text({
      mode: "github",
      studio_link: S.url,
      tell_the_user: `Your Scrubline studio: ${S.url}\nIt opens in any browser and reads the branch ${br.branch} from GitHub, so you don't need a checkout. ` +
        `To comment (and to open a private repo), press Sign in and sign in with GitHub (the first time, GitHub asks which repositories the Scrubline app may use: include ${remote.owner}/${remote.name}). ` +
        `Not signed in, a public repo still opens, but only updates when you come back to the tab or press Refresh.`,
      repo: root, ...(cloned ? { cloned_to: root, note: "Edit the files under cloned_to (absolute paths). Only the project's folder is checked out there." } : {}),
      project: proj, project_in_repo: inRepo,
      branch: { name: br.branch, from: br.base, created: br.created, pushed: true },
      git: summary(g),
      ...(rounds?.other_open.length ? { other_review_rounds: rounds } : {}),
      next: "Edit files in the project on this branch, then scrubline_checkpoint (it pushes in github mode): the hosted studio shows a commit once it's pushed, not before. " +
        "scrubline_comments reads the user's comments (it pulls them from GitHub first).",
    });
  }
  const opened = open_browser && openBrowser(studio.url);
  const g = root ? await studio.git() : null;
  return text({
    mode: "local",
    studio_link: studio.url,
    tell_the_user: `Your Scrubline studio is ready: ${studio.url}  (private: it only opens on this computer, and the link is the key, so don't share it)` +
      (CLOUD ? ". Note: this is a cloud session, so a localhost link won't open on your computer; mode \"github\" gives a link that does." : ""),
    opened_in_browser: !!opened,
    repo: root, ...(cloned ? { cloned_to: root, note: "Edit the files under cloned_to (absolute paths). Only the project's folder is checked out there." } : {}),
    project: proj, project_in_repo: root ? path.relative(root, proj) || "." : null,
    branch: br ? { name: br.branch, from: br.base, created: br.created } : "not a git repo: changes are live in the studio but there's no branch to sync",
    git: summary(g),
    ...(rounds?.other_open.length ? { other_review_rounds: rounds } : {}),
    next: "Edit files in the project on this branch (the studio reloads live). Then scrubline_comments to see what the user asked for, and scrubline_checkpoint to commit a round of changes.",
  });
});

server.tool("scrubline_status", {
  title: "Session status",
  description: "The current session: studio link, repo, project, branch, commits on the branch and uncommitted changes, and the project's other review rounds (open ones by name; finished or untouched for 30 days counted). Use it to give the user the link again, check what's not committed yet, or see whether reviewers are commenting on another round.",
  annotations: { readOnlyHint: true },
}, async () => {
  const s = need(); await syncIn();
  return text({ mode: s.mode || "local", studio_link: s.url, repo: s.repo ?? null, project: s.project ?? null, git: summary(await call("git")), review_rounds: s.external ? null : await roundsReport(s, { fetch: true }) });
});

server.tool("scrubline_checkpoint", {
  title: "Commit a checkpoint",
  description: "Commit everything changed in the repo on the session branch (your edits plus the user's studio edits and comments), so it shows in the studio's Branch panel. " +
    "Optionally push the branch to GitHub so it can be reviewed or opened as a pull request (in github mode it pushes by default, because the hosted studio reads the branch from GitHub). Use a short message that says what changed and why. " +
    "Only the project's folder is committed; changes anywhere else in the repo are left as they are and listed under outside_project.",
  properties: { message: { type: "string", description: "Commit message" }, push: { type: "boolean", description: "Push the branch to origin afterwards (default: false in local mode, true in github mode)" },
                thumbnail: { type: "boolean", description: "Refresh the project's thumbnail (.scrubline/thumb.jpg: one frame from the first five seconds, shown on Scrubline's Home) before committing. Default true; needs Playwright, skipped if it's missing." } },
  required: ["message"],
}, async ({ message, push, thumbnail = true }) => {
  push ??= GH();
  const s = need();
  if (!s.repo) throw new Error(s.external ? "Checkpoints need a session started with scrubline_open." : "This project isn't in a git repo, so there's nothing to commit to.");
  const cur = await G.git(s.repo, ["branch", "--show-current"], { allowFail: true });
  if (s.branch && cur !== s.branch) throw new Error(`The working tree is on ${cur || "a detached HEAD"}, not the session branch ${s.branch}. Switch back (git switch ${s.branch}) or call scrubline_open again.`);
  await syncIn(true);
  if (s.branch) G.checkSessionBranch(s.branch, s.base);                    // belt and braces: never commit anywhere else
  let thumb = null;
  if (thumbnail && s.project && !s.external) { try { thumb = await makeThumbnail(s); } catch (e) { thumb = { skipped: e.message.split("\n")[0] }; } }
  const commit = await G.commitPaths(s.repo, [s.scope || "."], message);
  const outside = await G.changedOutside(s.repo, s.scope);
  let pushed = null;
  if (push) pushed = GH() ? await G.pushSynced(s.repo, s.branch) : await G.push(s.repo);
  const g = await s.studio.git();
  s.studio.notify({ type: "git", git: { ...g, project: path.relative(s.repo, s.project) || "." } });
  return text({ commit: commit || "nothing to commit", pushed: pushed ? `origin/${pushed}` : false, git: summary(g), ...(thumb ? { thumbnail: thumb } : {}),
    ...(outside.length ? { outside_project: outside, note: `Not committed: ${outside.length} change${outside.length === 1 ? "" : "s"} outside ${s.scope}/. Scrubline only commits the video project.` } : {}) });
});

server.tool("scrubline_close", {
  title: "End the session",
  description: "Stop the studio (the link stops working). The branch and its commits stay as they are.",
}, async () => {
  if (!S || S.external) return text("No session started by this server.");
  await S.studio.close(); const b = S.branch; S = null;
  return text(`Studio stopped.${b ? ` The work is on branch ${b}.` : ""}`);
});

server.tool("scrubline_project", {
  title: "Project and scenes",
  description: "The video project open in Scrubline: each format (e.g. 16:9, 9:16) with its size, length and scenes (id, start, duration, source file). Use it to map a timecode to the scene file to edit.",
  annotations: { readOnlyHint: true },
}, async () => {
  need(); await syncIn();
  const p = await call("project");
  return text({ name: p.name, path: S.project ?? null, studio: S.url, formats: p.formats.map((f) => ({ id: f.id, size: `${f.width}x${f.height}`, duration: f.duration,
    scenes: f.scenes.map((s) => ({ id: s.cid, start: s.start, end: +(s.start + s.dur).toFixed(3), file: f.base + s.src })) })) });
});

server.tool("scrubline_comments", {
  title: "Review comments",
  description: "Comments the user pinned to a timecode and a point in the frame (x, y in video pixels), with the scene and the element under the cursor. Default: open comments only, and they're marked as \"Claude is on it\" in the studio (a claim) so the reviewer can see you started. Read these, fix what they ask in the project's source (generator, styles or overrides), then reply with scrubline_reply, which marks each one \"Fixed · check it\" for the reviewer to resolve. A comment's target \"audio:<file or scene:id>\" is about the sound, with no point.",
  properties: { status: { type: "string", enum: ["open", "fixed", "resolved", "all"], description: "Which comments to return (default open: still to do)" },
    claim: { type: "boolean", description: "Mark the open comments returned as being worked on by Claude (default true for status open)" } },
}, async ({ status = "open", claim }) => {
  need(); await syncIn(true);
  const list = (await call("comments")).filter((c) => status === "all" || c.status === status).sort((a, b) => a.t - b.t);
  if (!list.length) return text(status === "open" ? "No open comments." : "No comments.");
  const toClaim = (claim ?? status === "open") ? list.filter((c) => c.status === "open" && !c.claim) : [];
  if (toClaim.length) {
    for (const c of toClaim) await call("comments/" + c.id, { method: "PATCH", body: JSON.stringify({ claim: { by: "claude" } }) });
    await publish(COMMENTS_FILE(), `Scrubline: Claude is reviewing ${toClaim.length} comment${toClaim.length === 1 ? "" : "s"}`).catch(() => null);
  }
  return text(list.map((c) => ({ id: c.id, n: c.n, at: `${tc(c.t)} (${c.t}s)`, format: c.format, scene: c.scene, element: c.target, point: c.x == null ? null : [c.x, c.y], comment: c.text, status: c.status, replies: c.replies })));
});

server.tool("scrubline_reply", {
  title: "Reply to a comment",
  description: "Reply to a review comment (shown in the studio under the comment). Say what you changed. By default the comment becomes \"Fixed · check it\" (status fixed): the reviewer checks the fix and resolves it. If you're asking a question instead of fixing, pass status \"open\" (it shows as \"Claude asked\"). Pass resolve: true (or status \"resolved\") only when the user asked you to close it. `changes` lists what changed, one short line each (e.g. \"Timing feat-card-board −0.15 s\", \"compositions/02-features.html\").",
  properties: { id: { type: "string" }, reply: { type: "string" },
    status: { type: "string", enum: ["fixed", "open", "resolved"], description: "The comment's status after the reply (default fixed)" },
    resolve: { type: "boolean", description: "Same as status \"resolved\"" },
    changes: { type: "array", items: { type: "string" }, description: "What changed, shown under the reply" } },
  required: ["id", "reply"],
}, async ({ id, reply, status, resolve, changes }) => {
  need(); await syncIn(true);
  const st = resolve ? "resolved" : status || "fixed";
  const c = await call("comments/" + id, { method: "PATCH", body: JSON.stringify({ reply, author: "claude", status: st, ...(Array.isArray(changes) && changes.length ? { change: changes } : {}) }) });
  const pub = await publish(COMMENTS_FILE(), `Scrubline: reply to comment ${id} (${st})`);
  return text(pub ? { ...c, pushed: pub.short } : c);
});

server.tool("scrubline_overrides", {
  title: "Studio edits",
  description: "Text, colour and brand-token edits the user made in the studio (overrides.json). They show live in the studio and the generators apply them at build time. Fold them into the source when you next edit, or leave them as overrides.",
  annotations: { readOnlyHint: true },
}, async () => { need(); await syncIn(); return text(await call("overrides")); });

server.tool("scrubline_set_override", {
  title: "Set a studio edit",
  description: "Set or clear one override. kind=text: element id -> new text. kind=color: element id -> CSS colour. kind=token: CSS custom property (e.g. --brand-accent) -> value. kind=timing: '<scene>:<element id>' -> seconds to shift every animation of that layer (negative = earlier). kind=length: '<scene>:<element id>' -> the layer's new length in seconds (its animations scale to fit). kind=audio: the music's path (e.g. assets/audio/music.mp3) or '<scene>:<audio id>' -> JSON like {\"gainDb\":-3,\"fadeOut\":0.6,\"muted\":false,\"offset\":0}. Omit value to clear. The studio updates live; re-run the generator to bake it into renders.",
  properties: { kind: { type: "string", enum: ["text", "color", "token", "timing", "length", "audio"] }, key: { type: "string" }, value: { type: "string" } },
  required: ["kind", "key"],
}, async ({ kind, key, value }) => {
  need(); await syncIn(true);
  const o = await call("overrides");
  const bucket = kind === "text" ? (o.text ||= {}) : kind === "token" ? (o.tokens ||= {}) : kind === "timing" ? (o.timing ||= {}) : kind === "length" ? (o.duration ||= {}) : kind === "audio" ? (o.audio ||= {}) : (o.styles ||= {});
  if (value == null || value === "") delete bucket[key];
  else if (kind === "length") { const v = parseFloat(value); if (!(v > 0)) throw new Error("length value must be seconds, e.g. 0.55"); bucket[key] = v; }
  else if (kind === "audio") { let v; try { v = JSON.parse(value); } catch { throw new Error('audio value must be JSON, e.g. {"gainDb":-3,"fadeOut":0.6}'); } if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("audio value must be an object"); bucket[key] = v; }
  else if (kind === "color") bucket[key] = { ...(bucket[key] || {}), color: value };
  else if (kind === "timing") { const v = parseFloat(value); if (isNaN(v)) throw new Error("timing value must be seconds, e.g. 0.326"); bucket[key] = v; }
  else bucket[key] = value;
  await call("overrides", { method: "PUT", body: JSON.stringify(o) });
  await publish(OVERRIDES_FILE(), `Scrubline: ${value == null || value === "" ? "clear" : "set"} ${kind} override ${key}`);
  return text(o);
});

// Playwright is optional: look for it next to Scrubline, in the project, the repo, then globally (NODE_PATH).
function loadPlaywright() {
  const bases = [path.join(HERE, ".."), S?.project, S?.repo, process.cwd()].filter(Boolean);
  for (const b of bases) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  throw new Error("scrubline_frame needs Playwright: run `npm i playwright && npx playwright install chromium` in the Scrubline folder or the project (or set NODE_PATH to a global install).");
}
let browser = null;
async function launch() {
  const { chromium } = loadPlaywright();
  if (!browser) { try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ executablePath: process.env.SCRUBLINE_CHROMIUM || "/opt/pw-browsers/chromium" }).catch(() => { throw e; }); } }
  return browser;
}

// Thumbnail: one frame from the first five seconds of the first format (five sixths of the way in, where an opening
// has usually landed), in the film's own shape, saved in the project as .scrubline/thumb.jpg and committed with the
// round, so Home (hosted/dashboard.js) can show the real film. Deterministic: same film, same bytes, so an unchanged
// film makes no new commit.
const THUMB_FILE = () => path.join(S.project, ".scrubline", "thumb.jpg");
async function makeThumbnail(s) {
  const p = await call("project"); const f = p.formats[0];
  if (!f || !f.width || !f.height || !(f.duration > 0)) throw new Error("the project has no format with a size and a length");
  const n = 1, fh = f.height > f.width ? 480 : 270, fw = Math.round(fh * f.width / f.height);
  const span = Math.min(5, f.duration), times = [+Math.min(f.duration - 0.01, span * 5 / 6).toFixed(3)];
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: fh / f.height });
  const page = await ctx.newPage();
  try {
    await page.goto(`${s.origin}/studio/?frame=1&format=${encodeURIComponent(f.id)}&t=${times[0]}${s.token ? "&k=" + s.token : ""}`);
    await page.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 });
    const shots = [];
    for (const t of times) {
      await page.evaluate((x) => window.scrubline.seek(x), t);
      await page.waitForTimeout(150);
      shots.push((await page.locator("#scrubline-frame").screenshot({ type: "png" })).toString("base64"));
    }
    // compose the strip in a blank page (2px gaps on the stage grey, as the design's .sl-strip)
    const gap = 2, W = n * fw + (n - 1) * gap;
    const strip = await b.newContext({ viewport: { width: W, height: fh }, deviceScaleFactor: 1 });
    const sp = await strip.newPage();
    try {
      await sp.setContent(`<!doctype html><body style="margin:0;background:#151515;display:flex;gap:${gap}px">${shots.map((d) => `<img src="data:image/png;base64,${d}" style="width:${fw}px;height:${fh}px;display:block;object-fit:cover">`).join("")}</body>`);
      await sp.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
      const jpg = await sp.screenshot({ type: "jpeg", quality: 82, clip: { x: 0, y: 0, width: W, height: fh } });
      await fs.promises.mkdir(path.dirname(THUMB_FILE()), { recursive: true });
      let same = false; try { same = (await fs.promises.readFile(THUMB_FILE())).equals(jpg); } catch {}
      if (!same) await fs.promises.writeFile(THUMB_FILE(), jpg);
      return { file: path.relative(S.repo || S.project, THUMB_FILE()), format: f.id, times, changed: !same, bytes: jpg.length };
    } finally { await strip.close(); }
  } finally { await ctx.close(); }
}

server.tool("scrubline_frame", {
  title: "Grab a frame",
  description: "Render one frame of the live project at a time (seconds) and return it as an image, exactly as the studio shows it (including studio overrides). Use it to look at what a comment points at, and to check your fix.",
  properties: { t: { type: "number", description: "Time in seconds" }, format: { type: "string", description: "Format id from scrubline_project (default: the first)" },
                scale: { type: "number", minimum: 0.1, maximum: 1, description: "Output scale, default 0.5" } },
  required: ["t"],
  annotations: { readOnlyHint: true },
}, async ({ t, format, scale = 0.5 }) => {
  const s = need(); await syncIn();
  const p = await call("project"); const f = p.formats.find((x) => x.id === format) || p.formats[0];
  await launch();
  const ctx = await browser.newContext({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: Math.max(0.1, Math.min(1, scale)) });
  const page = await ctx.newPage();
  try {
    await page.goto(`${s.origin}/studio/?frame=1&format=${encodeURIComponent(f.id)}&t=${t}${s.token ? "&k=" + s.token : ""}`);
    await page.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 });
    await page.waitForTimeout(150);
    const png = await page.locator("#scrubline-frame").screenshot({ type: "png" });
    return { content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }, { type: "text", text: `${f.id} at ${tc(t)} (${t}s)` }] };
  } finally { await ctx.close(); }
});

const bye = async () => { try { await S?.studio?.close(); await browser?.close(); } catch {} process.exit(0); };
process.on("SIGINT", bye); process.on("SIGTERM", bye);
server.start();
