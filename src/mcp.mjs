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
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "./mcp-stdio.mjs";
import { createStudio, findProjects, isProject } from "./studio.mjs";
import * as G from "./git.mjs";
import { getEdit, setEdit, cleanInsert, INSERT_KEY } from "./merge-core.js";
import { snapshotBefore, snapshotAfter, snapshotDrop } from "./undo.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version;
const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const tc = (t) => { const m = Math.floor(t / 60); return `${String(m).padStart(2, "0")}:${(t - m * 60).toFixed(2).padStart(5, "0")}`; };

// ---- the session: the project Claude is working on (S), with one studio per project opened. External mode drives a studio started with `npm start`.
let S = null;   // { studio?, origin, token, url, repo, project, branch, base, mode }
// Every studio this server started, by project folder. Opening another project leaves the others running (a tab the user has
// open on one keeps working); opening one again reuses its studio, or restarts it on the same port with the same secret, so
// its link never changes within a Claude session. A studio in the same repository on another branch is closed, since the
// branch switch changed its files under it (its tab says the studio was closed).
const STUDIOS = new Map();   // project -> { studio, project, repo, base, branch, token, port }
async function studioFor({ project, repo, base, branch, versionsOff = null }) {
  const closed = [];
  for (const x of [...STUDIOS.values()]) if (x.project !== project && repo && x.repo === repo && x.branch !== branch) {
    await x.studio.close("replaced"); STUDIOS.delete(x.project); RETIRED.set(x.project, x); closed.push({ project: x.project, studio_link: x.studio.url, was_on: x.branch });
  }
  const had = STUDIOS.get(project) || RETIRED.get(project);
  if (had && STUDIOS.has(project) && had.repo === repo && had.base === base && had.versionsOff === versionsOff) { had.branch = branch; return { studio: had.studio, reused: true, closed }; }
  if (had && STUDIOS.has(project)) await had.studio.close("restarted");
  const studio = await createStudio({ project, repo, base, versionsOff, gitLock, token: had?.token, port: had?.port || +(process.env.SCRUBLINE_PORT || 4317), log: (m) => process.stderr.write(m + "\n") });
  STUDIOS.set(project, { studio, project, repo, base, branch, versionsOff, token: studio.token, port: studio.port }); RETIRED.delete(project);
  return { studio, reused: false, closed };
}
const RETIRED = new Map();   // closed studios' secrets and ports, so reopening the project gives the same link back
const CLOUD = process.env.CLAUDE_CODE_REMOTE === "true";
const DEFAULT_MODE = /^(github|local)$/.test(process.env.SCRUBLINE_MODE || "") ? process.env.SCRUBLINE_MODE : CLOUD ? "github" : "local";
const STUDIO_URL = (process.env.SCRUBLINE_STUDIO_URL || "https://scrubline.video/").replace(/\/?$/, "/");
const MERGE_DRIVER = path.join(HERE, "merge-json.mjs");
const GH = () => S?.mode === "github";
// a project file as a path in the repo (null without a repository: nothing is committed then)
const inRepo = (...p) => (S?.repo ? path.relative(S.repo, path.join(S.project, ...p)).split(path.sep).join("/") : null);
const COMMENTS_FILE = () => inRepo(".scrubline", "comments.json");
const OVERRIDES_FILE = () => inRepo("overrides.json");
const WORK_RULE_SHORT = "Commit each unit the moment it's done (scrubline_unit_done), pushed at once in github mode; never hold finished work for a final checkpoint.";
const WORK_FILE = () => inRepo(".scrubline", "work.json");

// ---- git writes: one at a time. Parallel subagents share one working tree and one index, so every sync, commit and
// push in this server goes through this queue (no index.lock races, no commit picking up another unit's files).
let gitChain = Promise.resolve();
const gitLock = (fn) => { const p = gitChain.then(fn, fn); gitChain = p.catch(() => {}); return p; };
// Pushes are coalesced: requests within PUSH_GATHER ms (and any that arrive while a push is running) share the next
// push, so a burst of unit commits is one push, but no push waits more than ~2 s (the gather window + one push).
const PUSH_GATHER = +(process.env.SCRUBLINE_PUSH_GATHER_MS || 400);
let pushWant = null, pushRunning = null, pushes = 0;
function requestPush() {
  if (!GH()) return Promise.resolve(null);
  if (pushWant) return pushWant.promise;
  const w = {}; w.promise = new Promise((ok, bad) => { w.ok = ok; w.bad = bad; });
  pushWant = w;
  setTimeout(async () => {
    try { await pushRunning; } catch {}
    if (pushWant === w) pushWant = null;
    pushRunning = gitLock(async () => { pushes++; const b = await G.pushSynced(S.repo, S.branch); lastSync = Date.now(); return b; });
    try { w.ok(await pushRunning); } catch (e) { w.bad(e); } finally { pushRunning = null; }
  }, PUSH_GATHER);
  return w.promise;
}
let lastSync = 0;
/** GitHub mode: bring in what the hosted studio committed (comments, replies, edits) before reading. */
async function syncIn(force = false) {
  if (!GH() || (!force && Date.now() - lastSync < 3000)) return null;
  const r = await gitLock(() => G.sync(S.repo, S.branch)); lastSync = Date.now();
  if (r.merged) S.studio.notify({ type: "change", files: ["overrides.json", ".scrubline/comments.json", ".scrubline/work.json"] });
  return r;
}
/** GitHub mode: commit one Scrubline file and push it, so the hosted studio shows it on its next poll. */
async function publish(file, message) {
  if (!GH() || !file) return null;
  const c = await gitLock(() => G.commitPaths(S.repo, [file], message));
  if (c) await requestPush();
  return c;
}
/** For scrubline_open: what the studio will show (scenes per format), and a note when everything is inline in index.html. */
async function structureNote(studio) {
  try {
    const r = await fetch(studio.origin + "/api/project", { headers: studio.token ? { Authorization: "Bearer " + studio.token } : {} }); if (!r.ok) return {};
    const p = await r.json();
    const scenes = Object.fromEntries(p.formats.map((f) => [f.id, [...(f.rootLayers ? ["main (index.html)"] : []), ...f.scenes.map((s) => s.cid)]]));
    return { scenes, ...(p.formats.some((f) => f.rootLayers && !f.scenes.length) ? { structure_note: INLINE_NOTE } : {}) };
  } catch { return {}; }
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
/** scrubline_open, when the project has no version history: why, what still works, and the one step that turns it on. */
function versionsNote(kind, why) {
  return {
    available: false,
    why: kind === "no-commits" ? "The project's git repository has no commits yet." : kind === "broken" ? `git can't use the project's repository: ${why}.` : "The project isn't in a git repository.",
    without_versions: "The studio, comments, studio edits, replies and work units still work (each unit keeps an undo snapshot), but there's no Versions history, no before/after, and no export from the studio.",
    ...(kind === "broken" ? { fix: "Fix that repository (or remove its .git folder), then call scrubline_open again." }
      : { ask_the_user: `Ask the user whether to turn on version history: ${kind === "no-commits" ? "Scrubline commits the project's folder as the first version" : "Scrubline runs `git init` in the project folder and commits it as the first version"}, on its own scrubline/<project> branch. If they agree, call scrubline_open again with init_git: true.` }),
  };
}
/** The checks the method asks for after each fix: is each one ready here, and if not, what it needs. Nothing is installed. */
async function toolChecks(proj, root) {
  const out = {};
  if (findPlaywright()) out.frame_preview = "ready (scrubline_frame)";
  else if (process.env.SCRUBLINE_NO_INSTALL === "1") out.frame_preview = `unavailable: Playwright isn't installed and SCRUBLINE_NO_INSTALL=1. Run \`npm i playwright@${PW_VERSION}\` in ${path.join(HERE, "..")} to turn scrubline_frame on.`;
  else { out.frame_preview = `Playwright isn't installed yet: Scrubline is installing it in ${RUNTIME} now (once, needs network), so scrubline_frame is ready in a minute or two. If that fails, scrubline_frame says why.`; loadPlaywright().catch(() => {}); }
  const bin = process.platform === "win32" ? "hyperframes.cmd" : "hyperframes";
  const local = [proj, root].filter(Boolean).some((d) => fs.existsSync(path.join(d, "node_modules", ".bin", bin)));
  const onPath = !local && (process.env.PATH || "").split(path.delimiter).some((d) => d && fs.existsSync(path.join(d, bin)));
  out.lint = local || onPath ? "ready (`npx hyperframes lint` in the project)"
    : "the hyperframes CLI isn't installed: `npx hyperframes lint` downloads it the first time (needs network; `npx --no-install` fails). To install it once: `npm i -D hyperframes` in the project. If neither works, say in each reply that the fix wasn't linted.";
  return out;
}
function summary(g) {
  if (!g) return null;
  return { repo: g.name, github: g.github?.url || null, branch: g.branch, base: g.base, head: g.head?.short ? `${g.head.short} ${g.head.subject}` : null,
    commits_on_branch: g.commits.length, uncommitted: g.changes.length, ...(g.changes.length ? { changed_files: g.changes.slice(0, 30).map((c) => `${c.status} ${c.path}`) } : {}),
    upstream: g.upstream, ...(g.upstream ? { ahead: g.ahead, behind: g.behind } : { pushed: false }), links: g.links };
}

// Session start: the person should have the live link before any work happens, so they can follow along from the first edit.
// The server looks at the folder Claude starts in once, at launch, and the instructions say what to open first.
// SCRUBLINE_AUTO_OPEN=0 turns this off (the link then comes when someone asks for Scrubline).
function sessionStart() {
  if (process.env.SCRUBLINE_AUTO_OPEN === "0") return "";
  const kind = DEFAULT_MODE === "github"
    ? `mode "github"${CLOUD ? " (this is a cloud session)" : ""}: the link opens the hosted studio, backed by the session branch on GitHub, in any browser`
    : `mode "local" (Claude runs on the user's computer): the link is a private localhost studio that opens on this computer`;
  const give = `give the user the studio_link it returns, exactly, on its own line, and say it's live: they can watch the video change there as you work. Use ${kind}; don't pass another mode unless the user asks`;
  if (S?.external) return `Session start: in your first reply, before anything else, give the user this studio link on its own line, so they can watch the video change live as you work: ${S.url}`;
  let found = [];
  try { found = findProjects(process.cwd()); } catch {}
  const names = found.map((f) => f || path.basename(process.cwd()));
  if (found.length === 1)
    return `Session start: this folder holds the Hyperframes project ${names[0]}. In your first reply, before anything else and whatever the user asked, call scrubline_open (it resumes the project's own scrubline/* branch) and ${give}; then carry on with their message.`;
  if (found.length > 1)
    return `Session start: this folder holds ${found.length} Hyperframes projects (${names.slice(0, 8).join(", ")}${found.length > 8 ? ", …" : ""}). In your first reply, before anything else: if the user's message names one, call scrubline_open with that project and ${give}; otherwise ask the user which one to open (with your question tool if you have one, e.g. AskUserQuestion, the projects as its options), then do so.`;
  return `Session start: when the session is about a Hyperframes video, call scrubline_open before any other work and ${give}.`;
}

// The method, for every MCP client (skills are a Claude Code feature; these instructions reach any agent).
const METHOD = [
  sessionStart(),
  "Scrubline is a live timeline studio for Hyperframes (HTML/GSAP) video projects. Start with scrubline_open and give the user the studio link it returns exactly; the person watches the video change as you work.",
  "Work in small units, so the video changes one fix at a time, as it happens:",
  "1. Plan first (scrubline_plan): one unit per review comment (scrubline_comments), or one per scene when building or restyling a whole video.",
  "2. Each unit owns a small set of files: usually one scene file (compositions/…), plus overrides.json if it needs it.",
  "3. Units that own different files may run in parallel, on subagents where your client has them, at most 4 at once.",
  "4. Units that share a file run one after another (in the plan: after).",
  "5. Each unit: scrubline_unit_start, edit its files, run `npx hyperframes lint` in the project, check with scrubline_frame, then scrubline_unit_done with a reply on its comment. That commits only this unit's files and, in github mode, pushes at once. If it can't be done, scrubline_unit_failed: the others carry on.",
  "6. Never hold finished work for a final checkpoint: commit each unit the moment it's done. scrubline_checkpoint is for leftovers only.",
  "A new video from scratch (or a rebuild from a new brief): storyboard it first, so the person sees the whole plan within a couple of minutes, before any animation or rendering. If there's no project yet, make the folder with a minimal index.html (one root element with id=\"main\", data-composition-id=\"main\", data-width=\"1920\" data-height=\"1080\" data-duration set to the storyboard's total, and no scenes), then scrubline_open and give the link. Then scrubline_storyboard with frames: one per beat or scene, each a short title, a one or two sentence caption, a length, and a light still SVG you write directly (flat shapes and the real copy and colours; no animation, no rendering, no Playwright). Write all the frames in one call, quickly; don't polish them. Then stop and wait: the person comments on frames and approves in the studio's Storyboard tab (or tells you in the chat). Revise with scrubline_storyboard (the whole frames list again, same ids, replies to each comment) until it's approved; then scrubline_storyboard approve: true, and build the video in the Studio as below, one scene per approved frame (its id, length and title).",
  "Building a new video: first commit a quick skeleton (every scene mounted in index.html with placeholder titles and timings) as its own unit, so the timeline shows the whole structure at once; then fill it scene by scene, one unit and one commit each.",
  "Reviewers' hand edits (scrubline_overrides: text, styles, timing, and per format the layout and timeline: moved, resized, rotated and hidden items, text boxes, on-screen times, scene lengths and deleted scenes) are theirs: read them before you change an element, and never undo one unless a comment asks. To make one permanent, move it into the scene HTML and delete the override (scrubline_set_override with no value) in the same commit. An offset adds to the scene's own motion; keyframes replace it.",
  "Typed requests: a comment may carry request {type, …fields} (scrubline_comments). Plan it as one unit like any comment, with these files and steps: new-scene (after, length, purpose): a skeleton unit owning index.html and the new compositions/<id>.html (mounted after the `after` scene, the later scenes shifted), then fill it; edit-scene (scene): that scene's file; text-animation (layer, preset): split the text into word or letter spans with stable ids in its scene file and animate them; make-editable (layer, reason): rewrite that animation in the scene file as GSAP properties on the element (or register the 3D objects); captions (lane, style): transcribe the sound (Hyperframes media tools) and add a captions overlay scene; voice-over (text, voice, at): generate the speech and add a sound to the scene or the root; remove-background (layer): process the asset into a new file and point the element at it; make-permanent (layers, or none: all edits): move those overrides (inserts included) into the scene HTML and delete them in the same commit; variant (format): a new format folder.",
  "Inserts (scrubline_overrides inserts, per format: '<scene>:ins-<n>' → {kind image|video|text|shape, src, text, style, at, dur, box, z}) are layers the reviewer added in the studio; the studio and the bake add them to the scene before its scripts run. They are hand edits like the others: keep them, and their ids, unless a comment asks.",
  "When the round is approved (every comment resolved, or the user says so), offer scrubline_export: it renders one committed version to a final MP4 with the studio edits baked in (github mode: it renders here, then give the person the file in the chat; or they export from the studio, on their repository's GitHub Actions).",
  "three.js (or any WebGL) objects you animate on a scene's timeline: list them after registering the timeline, `(window.__scrublineObjects ||= {})[\"<scene id>\"] = { render: () => renderer.render(scene, camera), objects: { phone: { target: phone, label: \"Phone\", kind: \"mesh\" }, camera: { target: camera, label: \"Camera\", kind: \"camera\" } } }`, so the studio shows each as a layer whose position, rotation, scale and camera field of view can be edited (overrides keyed '<scene>:@<id>').",
  "Only the session's scrubline/* branch and the project's folder are ever written. Keep element ids stable; keep the project deterministic (no Math.random, Date.now or network at render time).",
  "Animate 3D with GSAP's rotationX, rotationY, z and transformPerspective (not raw CSS transform strings), so reviewers can see and edit them in the studio's Effect Controls.",
].filter(Boolean).join("\n");
// Several projects and none named: not a failure. Nothing has been opened yet; Claude asks the person which one, then calls again.
function chooseProject(where, list) {
  const projects = list.map((f) => f || ".");
  return text({
    needs_choice: "project",
    projects,
    ask_the_user: `${where} has ${projects.length} Hyperframes projects: ${projects.join(", ")}. Ask the user which one to open ` +
      `(with your question tool if you have one, e.g. AskUserQuestion, offering these as the options; otherwise in your reply), and don't pick one yourself. ` +
      `Then call scrubline_open again with the same arguments plus project set to their choice.`,
    note: "No session was started and nothing was written.",
  });
}

const server = createServer({ name: "scrubline", version: VERSION, instructions: METHOD });

server.tool("scrubline_open", {
  title: "Start an editing session",
  description: "Start (or resume) a Scrubline editing session: picks the GitHub repository and the Hyperframes project inside it, switches the working tree to the session branch " +
    "(scrubline/<project>, created from the current branch if needed), and starts the studio. Returns the studio link: give it to the user as is. Call it at the start of the session, before other work, so the user can follow along live from the first change. " +
    "It resumes the project's review round scrubline/<project>; it never makes a numbered or new round by itself (other open rounds are listed in other_review_rounds). " +
    "Scrubline only writes to its own scrubline/* branch and only commits the project's folder: never the default branch, never other files. " +
    "mode=local: a private studio on this computer (localhost link with the session's secret). " +
    "mode=github (the default in cloud sessions): the branch is pushed and the link opens the hosted studio, which reads the branch from GitHub, so it works in any browser with no checkout; " +
    "the user's comments arrive as commits on the branch and the other tools sync them in. Calling it again with other arguments replaces the session. " +
    "Then work in small units (scrubline_plan, scrubline_unit_start, scrubline_unit_done): " + WORK_RULE_SHORT,
  properties: {
    repo: { type: "string", description: "The project's repository: a local path inside a git checkout (default: the current project directory), or a GitHub repo as owner/name or URL (cloned to ~/.scrubline/repos if needed, with only the project's folder checked out)." },
    project: { type: "string", description: "Folder of the Hyperframes project, relative to the repo root (only needed when the repo has several: called without it, scrubline_open lists them and asks you to have the user choose)." },
    branch: { type: "string", description: "Branch for this session's changes; it must start with scrubline/. Default: scrubline/<project name> (resumed if it exists). Pass another only when the user asks: an existing round they name, or, for a new round, scrubline/<project>-<short purpose> (e.g. scrubline/launch-film-client-cut), else scrubline/<project>-<YYYY-MM-DD>; never -2, -3." },
    mode: { type: "string", enum: ["local", "github"], description: `local = a localhost studio on this computer; github = the hosted studio, backed by the branch on GitHub. Default here: ${DEFAULT_MODE}${CLOUD ? " (this is a cloud session)" : ""}.` },
    open_browser: { type: "boolean", description: "Also open the link in the user's browser (default true; never in github mode)." },
    init_git: { type: "boolean", description: "Turn on version history for a project with none: `git init` in the project folder if it isn't in a repository, then commit the project's folder as its first version on the session branch. Only when the user agreed (scrubline_open says when it's needed, under versions)." },
  },
}, async ({ repo, project, branch, mode = DEFAULT_MODE, open_browser = true, init_git = false }) => {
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
      else if (list.length > 1) return chooseProject(`${gh.owner}/${gh.name}`, list);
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
      if (found.length > 1) return chooseProject(root || dir, found);
      proj = path.join(root || dir, found[0]);
    }
  }
  if (!isProject(proj)) throw new Error(`${proj} is not a Hyperframes project (no index.html with data-composition-id="main").`);
  // the project's own repository: a project folder can have its own .git inside a folder that has none
  if (!root) root = await G.repoRoot(proj);
  let firstVersion = null;
  if (!gh && init_git && (!root || !(await G.hasCommits(root)))) {
    const session = branch || "scrubline/" + G.slug(path.basename(proj));
    const r = await G.initVersions(proj, session);
    root = r.root; firstVersion = { initialized_git: r.initialized, commit: r.commit ? `${r.commit.short} ${r.commit.subject}` : null };
  }
  const noCommits = !!root && !(await G.hasCommits(root));

  // 3. the branch: always a scrubline/* branch (local or github mode)
  if (mode === "github") {
    if (noCommits) throw new Error(`GitHub mode needs a repository with commits, and ${root} has none yet. Use mode "local" (with init_git: true, if the user agrees, to make the first version), or push the project to GitHub first.`);
    if (!root) throw new Error(`GitHub mode needs a git repository with a GitHub remote, and ${proj} isn't in one. Use mode "local", or push the project to GitHub first.`);
    remote = G.parseGitHub(await G.git(root, ["config", "--get", "remote.origin.url"], { allowFail: true }));
    if (!remote) throw new Error(`GitHub mode needs the repo's origin to be on GitHub (${root} has ${(await G.git(root, ["config", "--get", "remote.origin.url"], { allowFail: true })) || "no origin"}). Use mode "local".`);
  }
  roundPrefix ||= "scrubline/" + G.slug(path.basename(proj === root ? root : proj));
  if (root && !br && !noCommits) br = await G.ensureBranch(root, branch || roundPrefix);
  const why = !root ? await G.whyNoRepo(proj) : null;
  if (noCommits) root = null;                                             // nothing to compare or export until the first commit (init_git)
  const scope = root ? path.relative(root, proj).split(path.sep).join("/") || "." : null;   // what Scrubline commits: the project's folder only
  const versionsOff = root ? null : noCommits ? "no-commits" : why ? "broken" : "no-git";

  // 4. the studio: one per project, kept for the whole Claude session, so a link the user has open keeps working
  const { studio, reused, closed } = await studioFor({ project: proj, repo: root, base: br?.base || null, branch: br?.branch || null, versionsOff });
  const others = [...STUDIOS.values()].filter((x) => x.studio !== studio).map((x) => ({ project: x.project, studio_link: x.studio.url }));
  S = { studio, origin: studio.origin, token: studio.token, url: studio.url, repo: root, project: proj, branch: br?.branch || null, base: br?.base || null, scope, roundPrefix };
  S.mode = mode;
  S.versionsOff = versionsOff;
  const rounds = await roundsReport(S);
  const checks = await toolChecks(proj, root);
  if (root && !fs.existsSync(path.join(proj, ".scrubline", "thumb.jpg"))) scheduleThumbnail(S, 4 * THUMB_DELAY);   // none yet: Home gets one soon
  if (mode === "github") {
    await G.installMergeDriver(root, proj, MERGE_DRIVER);
    const inRepo = path.relative(root, proj).split(path.sep).join("/") || ".";
    S.url = hostedLink(remote, br.branch, inRepo);                       // the local studio's link is never handed out in this mode
    await syncIn(true);
    await gitLock(() => G.pushSynced(root, br.branch));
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
      checks,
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
    ...(await structureNote(studio)),
    ...(reused ? { same_link: "This project's studio was already running: the link is the same as before, and open tabs keep working." } : {}),
    ...(others.length ? { other_studios: others, other_studios_note: "Studios for the other projects opened in this session are still running at their own links (tell the user, if they ask, that those links still work)." } : {}),
    ...(closed.length ? { closed_studios: closed, closed_note: `Tell the user: the studio for ${closed.map((c) => path.basename(c.project)).join(", ")} was closed, because ${closed.length === 1 ? "it shares" : "they share"} this repository's working tree, which is now on ${br?.branch}. Its open tab says so; scrubline_open on it again gives it back (same link).` } : {}),
    repo: root, ...(cloned ? { cloned_to: root, note: "Edit the files under cloned_to (absolute paths). Only the project's folder is checked out there." } : {}),
    project: proj, project_in_repo: root ? path.relative(root, proj) || "." : null,
    branch: br ? { name: br.branch, from: br.base, created: br.created, ...(firstVersion ? { first_version: firstVersion } : {}) }
      : S.versionsOff === "no-commits" ? "this repository has no commits yet: changes are live in the studio, but there are no versions until the first commit"
      : S.versionsOff === "broken" ? `no usable git repository: ${why}` : "not a git repository: changes are live in the studio, but there are no versions",
    git: summary(g),
    ...(S.versionsOff ? { versions: versionsNote(S.versionsOff, why) } : {}),
    checks,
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
  description: "For leftovers only: commit everything still changed in the project on the session branch (your edits plus the user's studio edits and comments). Planned work is committed unit by unit with scrubline_unit_done, the moment each unit is done, never held for a checkpoint; this says if units are still open. " +
    "Optionally push the branch to GitHub so it can be reviewed or opened as a pull request (in github mode it pushes by default, because the hosted studio reads the branch from GitHub). Use a short message that says what changed and why. " +
    "Only the project's folder is committed; changes anywhere else in the repo are left as they are and listed under outside_project. " + WORK_RULE_SHORT,
  properties: { message: { type: "string", description: "Commit message" }, push: { type: "boolean", description: "Push the branch to origin afterwards (default: false in local mode, true in github mode)" },
                thumbnail: { type: "boolean", description: "Refresh the project's thumbnail (.scrubline/thumb.jpg: one frame from the first five seconds, shown on Scrubline's Home) before committing. Default true; needs Playwright, skipped if it's missing. (It is also refreshed by itself after each finished unit.)" } },
  required: ["message"],
}, async ({ message, push, thumbnail = true }) => {
  push ??= GH();
  const s = need();
  if (!s.repo) throw new Error(s.external ? "Checkpoints need a session started with scrubline_open." : s.versionsOff === "no-commits" ? "This project's repository has no commits yet, so there are no versions. Ask the user whether to make the first one, then scrubline_open with init_git: true." : "This project isn't in a git repo, so there's nothing to commit to. Ask the user whether to turn on version history, then scrubline_open with init_git: true.");
  const cur = await G.git(s.repo, ["branch", "--show-current"], { allowFail: true });
  if (s.branch && cur !== s.branch) throw new Error(`The working tree is on ${cur || "a detached HEAD"}, not the session branch ${s.branch}. Switch back (git switch ${s.branch}) or call scrubline_open again.`);
  await syncIn(true);
  if (s.branch) G.checkSessionBranch(s.branch, s.base);                    // belt and braces: never commit anywhere else
  let thumb = null;
  if (thumbnail && s.project && !s.external) { try { thumb = await makeThumbnail(s); } catch (e) { thumb = { skipped: e.message.split("\n")[0] }; } }
  const commit = await gitLock(() => G.commitPaths(s.repo, [s.scope || "."], message));
  const outside = await G.changedOutside(s.repo, s.scope);
  let pushed = null;
  if (push) pushed = GH() ? await requestPush() : await gitLock(() => G.push(s.repo));
  const unfinished = (readWork(s)?.units || []).filter((u) => u.state === "queued" || u.state === "working");
  const g = await s.studio.git();
  s.studio.notify({ type: "git", git: { ...g, project: s.scope || "." } });
  return text({ commit: commit || "nothing to commit", pushed: pushed ? `origin/${pushed}` : false, git: summary(g), ...(thumb ? { thumbnail: thumb } : {}),
    ...(unfinished.length ? { units_still_open: unfinished.map((u) => `${u.id} (${u.state})`), units_note: "These planned units aren't done: finish each with scrubline_unit_done (or scrubline_unit_failed). A checkpoint is for leftovers only, not a substitute for committing each unit." } : {}),
    ...(outside.length ? { outside_project: outside, note: `Not committed: ${outside.length} change${outside.length === 1 ? "" : "s"} outside ${s.scope}/. Scrubline only commits the video project.` } : {}) });
});

// ---- work units: Claude's work lands in the studio one fix at a time (docs/github-mode.md, "Work in units").
// The plan lives in <project>/.scrubline/work.json, committed with each change of state, so the studio (local and
// hosted) shows each unit queued, working, done or failed.
const UNIT_ID = /^[A-Za-z0-9][\w.-]{0,63}$/;
const workPath = (s) => path.join(s.project, ".scrubline", "work.json");
function readWork(s) { try { const w = JSON.parse(fs.readFileSync(workPath(s), "utf8")); return w && Array.isArray(w.units) ? w : null; } catch { return null; } }
function writeWork(s, w) { w.updated = new Date().toISOString(); fs.mkdirSync(path.dirname(workPath(s)), { recursive: true }); fs.writeFileSync(workPath(s), JSON.stringify(w, null, 2) + "\n"); }
/** A unit's file, as a path inside the project (accepts project- or repo-relative); throws for anything outside it. */
function projectFile(s, f) {
  let p = String(f || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const inRepo = s.repo ? path.relative(s.repo, s.project).split(path.sep).join("/") : "";
  if (inRepo && inRepo !== "." && p.startsWith(inRepo + "/")) p = p.slice(inRepo.length + 1);
  const abs = path.resolve(s.project, p);
  if (!p || path.isAbsolute(p) || !(abs + path.sep).startsWith(path.resolve(s.project) + path.sep) || p.split("/").some((x) => x === ".." || x === ".git"))
    throw new Error(`"${f}" isn't a file inside the project (${s.project}). Units only own files in the project's folder.`);
  return path.relative(s.project, abs).split(path.sep).join("/");
}
const repoPath = (s, rel) => path.relative(s.repo, path.join(s.project, rel)).split(path.sep).join("/");
/** Is `a` ordered after `b` (directly or through other units' `after`)? */
function orderedAfter(units, a, b, seen = new Set()) {
  const u = units.find((x) => x.id === a); if (!u || seen.has(a)) return false; seen.add(a);
  return (u.after || []).some((d) => d === b || orderedAfter(units, d, b, seen));
}
function sharedFileClash(units) {
  for (const [i, a] of units.entries()) for (const b of units.slice(i + 1)) {
    const shared = a.files.filter((f) => b.files.includes(f));
    if (shared.length && !orderedAfter(units, a.id, b.id) && !orderedAfter(units, b.id, a.id)) return { a: a.id, b: b.id, shared };
  }
  return null;
}
const unitView = (u) => ({ id: u.id, title: u.title, state: u.state, files: u.files, ...(u.comment_ids?.length ? { comment_ids: u.comment_ids } : {}), ...(u.after?.length ? { after: u.after } : {}), ...(u.commit ? { commit: u.commit } : {}), ...(u.reason ? { reason: u.reason } : {}) });
/** Commit these project files (plus the plan, plus the comments if they changed) as one commit, then push in github mode. */
async function commitUnitFiles(s, rels, message) {
  if (!s.repo) return null;                                               // no repository: the unit's snapshot is its undo (src/undo.mjs)
  const paths = [...new Set([...rels.map((r) => repoPath(s, r)), WORK_FILE(), COMMENTS_FILE()])];
  return G.commitPaths(s.repo, paths, message);
}
// Work units need a project, not a repository: without git nothing is committed, and each unit keeps a snapshot for undo.
const needRepo = () => { const s = need(); if (!s.project || s.external) throw new Error("Work units need a session started with scrubline_open."); return s; };
const commitIf = (s, paths, message) => (s.repo ? G.commitPaths(s.repo, paths, message) : null);
const WORK_RULE = "Commit each unit the moment it's done (scrubline_unit_done); never hold finished work for a final checkpoint.";

server.tool("scrubline_plan", {
  title: "Plan the work in units",
  description: "Before editing, split the work into small units and record the plan: one unit per comment (or per scene when building or restyling a whole video). Each unit owns the few files it will change (usually one scene file, plus overrides.json). " +
    "Units that own different files may run at the same time (on subagents where you have them, at most 4 at once); units that share a file must run one after another: give the later one `after: [earlier id]`, or the plan is rejected. " +
    "The plan is saved in <project>/.scrubline/work.json and committed, so the person watching the studio sees every unit queued (without git, units still work: nothing is committed, and each unit keeps a snapshot of its files so the reviewer can undo it from the comment). Then for each unit: scrubline_unit_start, edit, run `npx hyperframes lint`, check with scrubline_frame, scrubline_unit_done. " + WORK_RULE,
  properties: {
    units: { type: "array", description: "The units, in the order to do them.", items: { type: "object", properties: {
      id: { type: "string", description: "Short id, e.g. c-abc123 or scene-title" }, title: { type: "string", description: "What this unit does, in a few words (shown to the reviewer and used in the commit message)" },
      comment_ids: { type: "array", items: { type: "string" }, description: "The review comments this unit fixes (from scrubline_comments)" },
      scenes: { type: "array", items: { type: "string" }, description: "Scene ids it touches (from scrubline_project)" },
      files: { type: "array", items: { type: "string" }, description: "Files it owns, relative to the project (e.g. compositions/02-features.html, overrides.json)" },
      after: { type: "array", items: { type: "string" }, description: "Units that must be done first (required when two units share a file)" } }, required: ["id", "title", "files"] } },
    append: { type: "boolean", description: "Add these units to the current plan instead of replacing it (a plan with units still working can only be appended to)" },
  },
  required: ["units"],
}, async ({ units, append = false }) => {
  const s = needRepo(); await syncIn(true);
  if (!Array.isArray(units) || !units.length) throw new Error("units must list at least one unit.");
  return gitLock(async () => {
    const cur = readWork(s), keep = append && cur ? cur.units : [];
    if (!append && cur && cur.units.some((u) => u.state === "working")) throw new Error(`Units are still working (${cur.units.filter((u) => u.state === "working").map((u) => u.id).join(", ")}): finish them, or pass append: true.`);
    const comments = (await call("comments").catch(() => [])).filter((c) => c.kind !== "marker");
    const ids = new Set(keep.map((u) => u.id)), next = [];
    for (const u of units) {
      if (!UNIT_ID.test(String(u.id || ""))) throw new Error(`Unit id "${u.id}" must be short: letters, digits, - _ . (up to 64).`);
      if (ids.has(u.id)) throw new Error(`Two units are called ${u.id}.`);
      ids.add(u.id);
      const files = [...new Set((u.files || []).map((f) => projectFile(s, f)))];
      if (!files.length) throw new Error(`Unit ${u.id} owns no files: list the files it will change.`);
      const missing = (u.comment_ids || []).filter((c) => !comments.some((x) => x.id === c));
      if (missing.length) throw new Error(`Unit ${u.id}: no comment ${missing.join(", ")} (see scrubline_comments).`);
      next.push({ id: u.id, title: String(u.title || u.id).slice(0, 120), comment_ids: (u.comment_ids || []).map(String), scenes: (u.scenes || []).map(String), files,
        after: (u.after || []).map(String), state: "queued", owner: null, started: null, finished: null });
    }
    const all = [...keep, ...next];
    for (const u of next) for (const d of u.after) if (!all.some((x) => x.id === d)) throw new Error(`Unit ${u.id} is after ${d}, which isn't in the plan.`);
    const clash = sharedFileClash(all.filter((u) => u.state !== "done" && u.state !== "failed"));
    if (clash) throw new Error(`Units ${clash.a} and ${clash.b} both own ${clash.shared.join(", ")} and could run at the same time. Units that share a file run one after another: give one of them after: ["${clash.a}"].`);
    const w = { version: 1, branch: s.branch, created: append && cur ? cur.created : new Date().toISOString(), units: all };
    writeWork(s, w);
    const c = await commitIf(s, [WORK_FILE()], `Scrubline: plan ${next.length} unit${next.length === 1 ? "" : "s"}`);
    return { plan: w.units.map(unitView), commit: c ? c.short : null };
  }).then(async (r) => { const pushed = await requestPush(); return text({ ...r, pushed: !!pushed,
    next: "Start every unit whose files no running unit owns (scrubline_unit_start; in parallel on subagents if you have them, at most 4), and finish each with scrubline_unit_done as soon as it's done. " + WORK_RULE }); });
});

server.tool("scrubline_unit_start", {
  title: "Start a unit",
  description: "Mark a planned unit as working (the studio shows it, and its comments as \"Claude is on it\"). Refused while a unit it must come after isn't done, or while another working unit owns one of its files. " + WORK_RULE,
  properties: { id: { type: "string" }, owner: { type: "string", description: "Who works on it, e.g. a subagent's name (default claude)" } },
  required: ["id"],
}, async ({ id, owner }) => {
  const s = needRepo(); await syncIn();
  const r = await gitLock(async () => {
    const w = readWork(s); const u = w && w.units.find((x) => x.id === id);
    if (!u) throw new Error(`No unit ${id} in the plan (scrubline_plan first).`);
    if (u.state === "done") throw new Error(`Unit ${id} is done already.`);
    if (u.state === "working") return { unit: unitView(u), note: "already working" };
    const waiting = (u.after || []).filter((d) => w.units.find((x) => x.id === d)?.state !== "done");
    if (waiting.length) throw new Error(`Unit ${id} comes after ${waiting.join(", ")}, which ${waiting.length === 1 ? "isn't" : "aren't"} done yet.`);
    const busy = w.units.filter((x) => x.state === "working" && x.files.some((f) => u.files.includes(f)));
    if (busy.length) throw new Error(`Unit ${busy[0].id} is working on ${busy[0].files.filter((f) => u.files.includes(f)).join(", ")}; units that share a file run one after another.`);
    Object.assign(u, { state: "working", owner: String(owner || "claude").slice(0, 60), started: new Date().toISOString(), finished: null, reason: undefined });
    if (!s.repo) u.snapshot = snapshotBefore(s.project, u);                // no git: the files as they were, for the studio's Undo
    for (const c of u.comment_ids || []) await call("comments/" + c, { method: "PATCH", body: JSON.stringify({ claim: { by: u.owner === "claude" ? "claude" : "claude:" + u.owner } }) }).catch(() => null);
    writeWork(s, w);
    const c = await commitIf(s, [WORK_FILE(), COMMENTS_FILE()], `Scrubline: Claude is working on ${u.title}`);
    return { unit: unitView(u), commit: c ? c.short : null };
  });
  await requestPush();
  return text({ ...r, next: "Edit only this unit's files, run `npx hyperframes lint`, check with scrubline_frame, then scrubline_unit_done right away." });
});

server.tool("scrubline_unit_done", {
  title: "Finish a unit: commit it now",
  description: "Commit this unit the moment it's done: only its own files (plus the plan and the comments), with a message like \"Scrubline: <what changed> (fixes comment abc)\", pushed at once in github mode, so the studio shows this fix now. " +
    "With `reply`, it replies on the unit's comments and marks them \"Fixed · check it\". Other units' files are never included, even if they're changed in the working tree.",
  properties: { id: { type: "string" }, message: { type: "string", description: "What changed, in a few words (the commit message; default: the unit's title)" },
    reply: { type: "string", description: "Reply on the unit's comments: what you changed" },
    changes: { type: "array", items: { type: "string" }, description: "What changed, one short line each (shown under the reply)" } },
  required: ["id"],
}, async ({ id, message, reply, changes }) => {
  const s = needRepo(); await syncIn();
  const r = await gitLock(async () => {
    const w = readWork(s); const u = w && w.units.find((x) => x.id === id);
    if (!u) throw new Error(`No unit ${id} in the plan.`);
    if (u.state === "done") return { unit: unitView(u), note: "already done" };
    if (u.state === "queued") {
      const waiting = (u.after || []).filter((d) => w.units.find((x) => x.id === d)?.state !== "done");
      if (waiting.length) throw new Error(`Unit ${id} comes after ${waiting.join(", ")}: finish ${waiting.length === 1 ? "it" : "them"} first.`);
    }
    for (const c of u.comment_ids || []) {
      if (reply) await call("comments/" + c, { method: "PATCH", body: JSON.stringify({ reply, author: "claude", status: "fixed", ...(Array.isArray(changes) && changes.length ? { change: changes } : {}) }) }).catch(() => null);
      else await call("comments/" + c, { method: "PATCH", body: JSON.stringify({ claim: null }) }).catch(() => null);
    }
    Object.assign(u, { state: "done", finished: new Date().toISOString(), reason: undefined });
    if (!s.repo && u.snapshot) snapshotAfter(s.project, u.snapshot);
    writeWork(s, w);
    const what = String(message || u.title).replace(/\s+/g, " ").trim().slice(0, 120);
    const tag = u.comment_ids?.length ? `fixes comment${u.comment_ids.length === 1 ? "" : "s"} ${u.comment_ids.join(", ")}` : `unit ${u.id}`;
    const c = await commitUnitFiles(s, u.files, `Scrubline: ${what} (${tag})`);
    const left = w.units.filter((x) => x.state === "queued" || x.state === "working");
    return { unit: unitView(u), commit: c ? `${c.short} ${c.subject}` : !s.repo ? "not committed (no git repository): the studio can still undo it from the comment" : "nothing changed in this unit's files", left: left.map((x) => `${x.id} (${x.state})`) };
  });
  const pushed = await requestPush();
  if (!GH() && s.repo) { const g = await s.studio.git(); s.studio.notify({ type: "git", git: { ...g, project: s.scope || "." } }); }
  if (r.commit && !r.note) scheduleThumbnail(s);                         // Home shows the latest version
  return text({ ...r, pushed: pushed ? `origin/${pushed}` : false });
});

server.tool("scrubline_unit_failed", {
  title: "Give up on a unit",
  description: "Mark a unit failed when it can't be done: a note goes on its comments (they stay open) and the other units carry on. Its edited files aren't committed (listed under uncommitted, so you can undo or retry them).",
  properties: { id: { type: "string" }, reason: { type: "string", description: "Why, in a sentence the reviewer can read" } },
  required: ["id", "reason"],
}, async ({ id, reason }) => {
  const s = needRepo(); await syncIn();
  const r = await gitLock(async () => {
    const w = readWork(s); const u = w && w.units.find((x) => x.id === id);
    if (!u) throw new Error(`No unit ${id} in the plan.`);
    const why = String(reason).slice(0, 1000);
    for (const c of u.comment_ids || []) await call("comments/" + c, { method: "PATCH", body: JSON.stringify({ reply: `I couldn't fix this one: ${why}`, author: "claude", status: "open" }) }).catch(() => null);
    Object.assign(u, { state: "failed", finished: new Date().toISOString(), reason: why });
    if (u.snapshot) { snapshotDrop(s.project, u.snapshot); delete u.snapshot; }
    writeWork(s, w);
    const c = await commitIf(s, [WORK_FILE(), COMMENTS_FILE()], `Scrubline: couldn't finish ${u.title}`);
    const dirty = !s.repo ? [] : ((await G.git(s.repo, ["status", "--porcelain=v1", "--", ...u.files.map((f) => repoPath(s, f))], { allowFail: true })) || "").split("\n").filter(Boolean).map((l) => l.slice(3));
    return { unit: unitView(u), commit: c ? c.short : null, ...(dirty.length ? { uncommitted: dirty } : {}) };
  });
  await requestPush();
  return text(r);
});

server.tool("scrubline_export", {
  title: "Export the final video",
  description: "Render one committed version of the project to a final .mp4 on this machine: the commit's files with the studio edits baked in (tools/bake.py), at the project's own size and frame rate, H.264 High / CRF 17 / slow, AAC 320 kbit/s, +faststart. " +
    "Runs `npx hyperframes lint` first and returns readable errors. Exports are cached by commit + format + settings, so a second export of the same version is instant. " +
    "Offer it when a round is approved (or the user asks for the video). Default: the session branch's last commit, the first format; format \"all\" exports every format. Uncommitted changes aren't in an export: checkpoint first. " +
    "In local mode the result has a download link that opens on this computer. In github mode the file is in this session: hand it to the user in the chat (send or attach the file if your client can; otherwise say where it is). " +
"The hosted studio's Export panel gives people a command for exactly this (/scrubline:export <owner/repo>@<commit> <project> <format> [round]: open the repo and round, then scrubline_export for that commit and format), so nothing has to be added to their repository; its other route renders on their GitHub Actions.",
  properties: { format: { type: "string", description: "Format id from scrubline_project (e.g. landscape, vertical), or \"all\"" },
    sha: { type: "string", description: "Commit to export (default: the session branch's last commit)" },
    round: { type: "string", description: "Round or version name for the file name (default: the branch's)" } },
}, async ({ format, sha, round }) => {
  const s = need();
  // a commit from the hosted studio's prompt may be on another branch than this clone has: fetch just that commit
  if (sha && /^[0-9a-f]{7,40}$/.test(sha) && s.repo && !(await G.git(s.repo, ["rev-parse", "--verify", "--quiet", sha + "^{commit}"], { allowFail: true })))
    // a full sha is fetched by itself; a short one (as /scrubline:export passes it) only resolves once the branches are here
    for (const args of sha.length === 40 ? [["--filter=blob:none", "origin", sha], ["origin", sha]] : [["--filter=blob:none", "origin", "+refs/heads/*:refs/remotes/origin/*"], ["origin", "+refs/heads/*:refs/remotes/origin/*"]]) {
      await G.git(s.repo, ["fetch", "-q", ...args], { allowFail: true });
      if (await G.git(s.repo, ["rev-parse", "--verify", "--quiet", sha + "^{commit}"], { allowFail: true })) break;
    }
  const st = await call("exports");
  const started = await call("exports", { method: "POST", body: JSON.stringify({ format: format || null, sha: sha || null, round: round || null, by: "claude" }) });
  const ex = s.studio ? await s.studio.exports() : null;
  const results = [];
  for (const j0 of started.exports) {
    let j = j0; const t0 = Date.now();
    while (!["ready", "failed", "cancelled"].includes(j.state)) {
      if (Date.now() - t0 > 45 * 60000) throw new Error(`Export ${j.id} is still running after 45 minutes.`);
      await new Promise((r) => setTimeout(r, 1000));
      j = await call("exports/" + j.id);
    }
    if (j.state !== "ready") throw new Error(`${j.error ? j.error.message : "The export " + j.state + "."}${j.log ? "\n\nLast lines of the log:\n" + j.log.split("\n").slice(-25).join("\n") : ""}`);
    const f = ex && ex.file(j.id);
    results.push({ file: f ? f.path : null, name: j.name, sha: j.sha, format: j.format, bytes: j.bytes, probe: j.probe, seconds: j.seconds ?? null,
      ...(j.draft ? { draft: "Draft quality: linked footage used preview copies" } : {}),
      download: GH() ? null : `${s.origin}/api/exports/${j.id}.mp4${s.token ? "?k=" + s.token : ""}` });
  }
  return text({ exports: results, ...(st.uncommitted && !sha ? { note: `${st.uncommitted} uncommitted change(s) in the project aren't in this export (it renders the last commit). Checkpoint first if they should be.` } : {}),
    ...(GH() ? { hosted: "The file is in this session, not on the user's computer: give it to them in the chat now (send or attach the file if your client can; otherwise say where it is)." } : {}) });
});

server.tool("scrubline_close", {
  title: "End the session",
  description: "Stop the current project's studio (its link stops working, and an open tab says so); studios of other projects opened in this session keep running. The branch and its commits stay as they are.",
}, async () => {
  if (!S || S.external) return text("No session started by this server.");
  await S.studio.close("closed"); const x = STUDIOS.get(S.project); if (x) { STUDIOS.delete(S.project); RETIRED.set(S.project, x); } const b = S.branch; S = null;
  return text(`Studio stopped.${b ? ` The work is on branch ${b}.` : ""}`);
});

const INLINE_NOTE = "Everything in this video is authored in index.html, so the studio shows it as one scene (\"Whole film\"), with each timed clip (data-start) as a layer, and every unit shares that one file, so units can't run in parallel. " +
  "For a timeline the reviewer can work scene by scene, put each scene or overlay (captions, titles, a CTA card) in its own compositions/<name>.html (everything inside <template>) and mount it from index.html with data-composition-src, data-start and data-duration.";
/** The three.js objects a scene lists in window.__scrublineObjects (read from its source: id, label, kind, and the properties its
 *  tweens animate), and the tweens on other script objects (not listed, so not editable in the studio). */
function sceneObjects(html) {
  const at = html.search(/__scrublineObjects/); if (at < 0) return null;
  const rest = html.slice(at), o0 = rest.search(/objects\s*:\s*\{/), objects = [], byVar = new Map();
  let body = ""; if (o0 >= 0) { const b0 = rest.indexOf("{", o0); for (let i = b0, d = 0; i < rest.length; i++) { d += rest[i] === "{" ? 1 : rest[i] === "}" ? -1 : 0; if (!d) { body = rest.slice(b0 + 1, i); break; } } }
  for (const m of body.matchAll(/([\w$]+)\s*:\s*\{([^{}]*)\}/g)) {
    const tv = (m[2].match(/target\s*:\s*([\w$.]+)/) || [])[1], label = (m[2].match(/label\s*:\s*["'`]([^"'`]*)/) || [])[1], kind = (m[2].match(/kind\s*:\s*["'`](\w+)/) || [])[1] || "mesh";
    const o = { id: m[1], kind, ...(label ? { label } : {}), animates: [] }; objects.push(o); if (tv) byVar.set(tv, o);
  }
  const scripted = [], SUB = { position: "pos3", rotation: "rot3", scale: "scale3" };
  for (const m of html.matchAll(/\.(?:to|from|fromTo)\(\s*([A-Za-z_$][\w$]*)(?:\.(position|rotation|scale))?\s*,([^;]{0,300})/g)) {
    if (m[1] === "gsap" || m[1] === "document") continue;
    const o = byVar.get(m[1]), p = m[2] ? SUB[m[2]] : /\bfov\s*:/.test(m[3]) ? "fov" : null;
    if (o) { if (p && !o.animates.includes(p)) o.animates.push(p); } else if (!scripted.includes(m[1] + (m[2] ? "." + m[2] : ""))) scripted.push(m[1] + (m[2] ? "." + m[2] : ""));
  }
  return { objects, ...(scripted.length ? { not_registered: scripted } : {}) };
}
server.tool("scrubline_project", {
  title: "Project and scenes",
  description: "The video project open in Scrubline: each format (e.g. 16:9, 9:16) with its size, length and scenes (id, start, duration, source file). Use it to map a timecode to the scene file to edit. A scene that lists three.js objects (window.__scrublineObjects) shows them (id, kind, the properties its tweens animate: pos3, rot3, scale3, fov) and the script objects it animates without listing them. Times are the source's: reviewers' scene edits (deleted, longer or shorter scenes, which ripple the later ones) are in scrubline_overrides under scenes, per format, and the studio and the render apply them.",
  annotations: { readOnlyHint: true },
}, async () => {
  need(); await syncIn();
  const p = await call("project");
  const clipView = (c) => ({ id: c.id, tag: c.tag, start: c.start, end: c.dur == null ? null : +(c.start + c.dur).toFixed(3), ...(c.src ? { src: c.src } : {}) });
  return text({ name: p.name, path: S.project ?? null, studio: S.url, formats: p.formats.map((f) => ({ id: f.id, size: `${f.width}x${f.height}`, duration: f.duration,
    scenes: [...(f.rootLayers ? [{ id: "main", start: 0, end: f.duration, file: f.base + "index.html", note: "layers authored in the root composition, on screen under every scene for the whole film",
        ...(f.clips?.length ? { clips: f.clips.map(clipView) } : {}) }] : []),
      ...f.scenes.map((s) => { let o = null; try { o = S.project && sceneObjects(fs.readFileSync(path.join(S.project, f.base + s.src), "utf8")); } catch {}
        return { id: s.cid, start: s.start, end: +(s.start + s.dur).toFixed(3), file: f.base + s.src, ...(o ? { objects: o.objects, ...(o.not_registered ? { scripted_not_registered: o.not_registered } : {}) } : {}) }; })],
    ...(f.rootLayers && !f.scenes.length ? { note: INLINE_NOTE } : {}) })) });
});

server.tool("scrubline_comments", {
  title: "Review comments",
  description: "Comments the user pinned to a timecode and a point in the frame (x, y in video pixels), with the scene and the element under the cursor. Default: open comments only. Each one shows \"Claude is on it\" in the studio when the unit that fixes it starts (scrubline_unit_start). Plan one unit per comment (scrubline_plan), fix each in the project's source (generator, styles or overrides), and finish each with scrubline_unit_done, which commits that fix alone, replies, and marks the comment \"Fixed · check it\" for the reviewer to resolve. " + WORK_RULE_SHORT + " A comment's target \"audio:<file or scene:id>\" is about the sound, with no point. A comment with `request` ({type, …fields}) is a typed request (new-scene, edit-scene, text-animation, make-editable, captions, voice-over, remove-background, make-permanent, variant): follow the recipe for its type in the server's instructions.",
  properties: { status: { type: "string", enum: ["open", "fixed", "resolved", "all"], description: "Which comments to return (default open: still to do, including a fixed comment whose last reply is the reviewer's: a follow-up)" },
    claim: { type: "boolean", description: "Mark all the open comments returned as being worked on (\"Claude is on it\") right away. Default false: with units, each comment is claimed when its unit starts." } },
}, async ({ status = "open", claim }) => {
  need(); await syncIn(true);
  // a reviewer's reply after Claude's fix is a follow-up ("it's still there"): the studio reopens the comment, and one that
  // is still "fixed" (an older studio, or a reply written into the file) is counted as open too, so it's never missed.
  // Markers on the ruler (kind "marker", in the same file) are the reviewer's own navigation, never review comments.
  const followUp = (c) => c.status === "fixed" && !/claude|codex/i.test((c.replies || []).at(-1)?.author || "claude");
  const all = await call("comments"), sbOpen = all.filter((c) => isSB(c) && c.status === "open").length;
  const list = all.filter((c) => c.kind !== "marker" && !isSB(c)).filter((c) => status === "all" || (status === "open" ? c.status === "open" || followUp(c) : c.status === status && !(status === "fixed" && followUp(c))))
    .sort((a, b) => a.t - b.t);
  const sbNote = sbOpen ? ` (${sbOpen} open storyboard comment${sbOpen === 1 ? "" : "s"}: read ${sbOpen === 1 ? "it" : "them"} with scrubline_storyboard.)` : "";
  if (!list.length) return text((status === "open" ? "No open comments." : "No comments.") + sbNote);
  const toClaim = claim ? list.filter((c) => c.status === "open" && !c.claim) : [];
  if (toClaim.length) {
    for (const c of toClaim) await call("comments/" + c.id, { method: "PATCH", body: JSON.stringify({ claim: { by: "claude" } }) });
    await publish(COMMENTS_FILE(), `Scrubline: Claude is reviewing ${toClaim.length} comment${toClaim.length === 1 ? "" : "s"}`).catch(() => null);
  }
  return text(list.map((c) => ({ id: c.id, n: c.n, at: `${tc(c.t)} (${c.t}s)`, format: c.format, scene: c.scene, element: c.target, ...(c.under?.length ? { also_under_the_point: c.under } : {}),
    point: c.x == null ? null : [c.x, c.y], comment: c.text, ...(c.request ? { request: c.request } : {}), status: c.status, ...(followUp(c) ? { follow_up: "The reviewer replied after your fix: read the last reply, it's still to do." } : {}), replies: c.replies })));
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
  return text(pub ? { ...c, pushed: pub.short } : { ...c, saved: true, ...(S.repo ? {} : { committed: false, note: "Reply saved in the project; not committed (no git repository)." }) });
});

/** Timing shifts that move a layer's animation past the end of its scene (it then never plays): one line each. */
async function timingWarnings(o) {
  const shifts = Object.entries(o.timing || {}).filter(([, v]) => +v > 0); if (!shifts.length) return [];
  const p = await call("project"), out = [];
  for (const [k, v] of shifts) {
    const cid = k.split(":")[0], sc = p.formats.flatMap((f) => f.scenes).find((x) => x.cid === cid);
    if (sc && +v >= sc.dur) out.push(`timing ${k} is +${(+v).toFixed(2)} s, but scene ${cid} is only ${sc.dur.toFixed(2)} s long: that layer's animation starts after the scene ends, so it never plays. Ask the reviewer before keeping it (it may be an accidental drag); clear it with scrubline_set_override kind=timing and no value.`);
  }
  return out;
}
/** One entry per edited layer ("<scene>:<element id>"), its time and layout edits read together, in the studio's words
 *  (docs/studio-editor/01-edit-model.md): start (timing shift), length (speed: its animation scaled to fit), and per format
 *  in / out (on screen, scene seconds), offsets (transform + box: add to the scene's own motion), keyed (properties whose
 *  keyframes replace the scene's animation) and removed (hidden). */
function clipsOf(o) {
  const out = {}, at = (k) => (out[k] ||= {}), fmts = (b) => Object.entries(o[b] && typeof o[b] === "object" ? o[b] : {});
  const sec = (v) => `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} s`;
  for (const [k, v] of Object.entries(o.timing || {})) if (+v) at(k).start = `moved ${sec(+v)}`;
  for (const [k, v] of Object.entries(o.duration || {})) if (+v > 0) at(k).speed = `its animation plays over ${(+v).toFixed(2)} s (faster or slower to fit)`;
  for (const [f, E] of fmts("trim")) for (const [k, v] of Object.entries(E || {})) Object.assign((at(k)[f] ||= {}), { ...(v.in != null ? { in: v.in } : {}), ...(v.out != null ? { out: v.out } : {}), ...(v.fade ? { fade: v.fade } : {}) });
  for (const b of ["transform", "box"]) for (const [f, E] of fmts(b)) for (const [k, v] of Object.entries(E || {})) Object.assign(((at(k)[f] ||= {}).offsets ||= {}), v);
  for (const [f, E] of fmts("keyframes")) for (const [k, v] of Object.entries(E || {})) (at(k)[f] ||= {}).keyed = Object.keys(v || {});
  for (const [f, L] of fmts("hidden")) for (const k of Array.isArray(L) ? L : []) (at(k)[f] ||= {}).removed = true;
  return out;
}
/** A layer's own span in its scene (seconds, before any studio retiming), read from the studio's timeline in a headless page. */
async function origSpanOf(fmt, key) {
  const s = need(); await launch();
  const ctx = await browser.newContext({ viewport: { width: 480, height: 270 } }), page = await ctx.newPage();
  try {
    await page.goto(`${s.origin}/studio/?frame=1&format=${encodeURIComponent(fmt)}&t=0${s.token ? "&k=" + s.token : ""}`);
    await page.waitForFunction(() => window.__scrublineReady === true, null, { timeout: 90000 });
    return await page.evaluate((k) => {                                          // span0 in public/app.js
      const S = window.scrubline.state, ly = S.layers.flatMap((g) => g.layers).find((l) => l.key === k); if (!ly || !ly.tws || !ly.tws.length) return null;
      const a = Math.min(...ly.tws.map((tw) => S.orig.get(tw))), b = Math.max(...ly.tws.map((tw) => S.orig.get(tw) + tw.duration() / (S.origDur.get(tw) || 1)));
      return { a, len: b - a };
    }, key);
  } finally { await ctx.close(); }
}
/** Keyframes follow their layer when kind=timing or kind=length changes it, as a studio drag does (kfFollow in public/app.js):
 *  scene times map the old span onto the new one. A shift needs nothing else; a new length needs the layer's own span. */
async function keysFollow(o, key, before) {
  const t0 = +before.timing || 0, t1 = +(o.timing || {})[key] || 0, d0 = +before.duration || 0, d1 = +(o.duration || {})[key] || 0, moved = [];
  for (const [f, E] of Object.entries(o.keyframes && typeof o.keyframes === "object" ? o.keyframes : {})) {
    const K = E && E[key]; if (!K || (t0 === t1 && d0 === d1)) continue;
    let map = (t) => t + (t1 - t0);
    if (d0 !== d1) {
      const sp = await origSpanOf(f, key); if (!sp || !(sp.len > 0)) throw new Error(`couldn't read ${key}'s span in ${f}`);
      const A0 = sp.a + t0, A1 = sp.a + t1, L0 = d0 || sp.len, L1 = d1 || sp.len; map = (t) => A1 + (t - A0) * (L1 / L0);
    }
    const e = {}; for (const [p, keys] of Object.entries(K)) e[p] = (keys || []).map((k) => ({ ...k, t: +Math.max(0, map(k.t)).toFixed(4) }));
    setEdit(o, { bucket: "keyframes", format: f, key }, e); moved.push(f);
  }
  return moved;
}
// ---- storyboard: a fast, still, thumbnail-by-thumbnail plan of a new video, approved before any animation is built.
// <project>/.scrubline/storyboard.json holds the frames (title, caption, length, still image); the images are SVGs Claude
// writes (.scrubline/storyboard/<frame>.svg) or project images. The person comments on frames and approves in the
// studio's Storyboard tab; both are comments (target "storyboard:<frame>" / "storyboard:*", request storyboard or
// storyboard-approve) in .scrubline/comments.json, so the hosted studio writes nothing new.
const SB_FILE = (s) => path.join(s.project, ".scrubline", "storyboard.json");
const SB_DIR = ".scrubline/storyboard";
const SB_FRAME = /^[A-Za-z0-9][\w-]{0,63}$/;
const readSB = (s) => { try { const b = JSON.parse(fs.readFileSync(SB_FILE(s), "utf8")); return b && Array.isArray(b.frames) ? b : null; } catch { return null; } };
const isSB = (c) => typeof c?.target === "string" && c.target.startsWith("storyboard:");
/** An SVG Claude wrote for a frame, checked: a still picture, nothing that runs or reaches out. */
function cleanSvg(svg, id) {
  const v = String(svg || "").trim();
  if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(v) || !/<\/svg>\s*$/i.test(v)) throw new Error(`Frame ${id}: svg must be one <svg>…</svg> document.`);
  if (v.length > 300000) throw new Error(`Frame ${id}: svg is too big (keep a storyboard frame light: shapes and text, under 300 KB).`);
  if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:|<iframe|<embed|<object/i.test(v)) throw new Error(`Frame ${id}: svg must be a still picture: no scripts, event handlers, foreignObject or embeds.`);
  if (/(href|src)\s*=\s*["']\s*(https?:)?\/\//i.test(v)) throw new Error(`Frame ${id}: svg must not load anything from the network (inline it, or use a project image as the frame's image).`);
  return /xmlns=/.test(v) ? v : v.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}
/** A mark the person drew over a frame, in the frame's pixels: what it is, where (its bounding box), and for strokes a short path. */
function markView(m, fmt) {
  const W = fmt?.width || 1920, H = fmt?.height || 1080, px = (p) => [Math.round(p[0] * W), Math.round(p[1] * H)];
  const P = (m.pts || []).map(px), xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const what = m.kind === "box" ? "a box drawn around" : m.kind === "highlight" ? "a highlighter stroke over" : "a pen stroke over";
  const step = Math.max(1, Math.ceil(P.length / 12));
  return { kind: m.kind, color: m.color, area: { x: box[0], y: box[1], width: box[2] - box[0], height: box[3] - box[1] },
    says: `${what} x ${box[0]}–${box[2]}, y ${box[1]}–${box[3]} (of ${W}×${H})`, ...(m.kind !== "box" && P.length > 2 ? { path: P.filter((_, i) => i % step === 0 || i === P.length - 1) } : {}) };
}
function sbFeedback(list, b) {
  const title = (id) => (b?.frames || []).find((f) => f.id === id)?.title || id;
  const sb = list.filter((c) => c.kind !== "marker" && isSB(c));
  const approval = sb.filter((c) => c.request?.type === "storyboard-approve").sort((a, x) => String(x.created).localeCompare(String(a.created)))[0] || null;
  const fb = sb.filter((c) => c.request?.type !== "storyboard-approve" && (c.status === "open" || (c.status === "fixed" && !/claude|codex/i.test((c.replies || []).at(-1)?.author || "claude"))));
  return { approval, feedback: fb.sort((a, x) => String(a.created).localeCompare(String(x.created))).map((c) => { const fid = c.target.slice(11);
    return { id: c.id, n: c.n, frame: fid === "*" ? "the whole storyboard" : `${fid} (${title(fid)})`, comment: c.text, author: c.author,
      ...(c.marks?.length ? { drawn_on_the_frame: c.marks.map((m) => markView(m, b?.format)) } : {}), ...(c.replies?.length ? { replies: c.replies } : {}) }; }) };
}

server.tool("scrubline_storyboard", {
  title: "Storyboard a new video",
  description: "Storyboard a new video before building it: a fast, still, thumbnail-by-thumbnail plan the person reviews in the studio's Storyboard tab within a couple of minutes of asking, before any time goes into animation or rendering. " +
    "Use it when a video is made from scratch (or rebuilt from a new brief). Each frame is one beat or scene: a short title, a one or two sentence caption (what we see and hear), a length in seconds, and a still image: " +
    "an inline `svg` you write (a quick flat sketch of the layout, the real copy and colours, no animation; 1920×1080 or the project's format) or `image`, a picture already in the project. " +
    "With `frames`: writes the storyboard (a new version; the previous frames are replaced), commits it (pushed at once in github mode) and the studio shows it live. `replies` answers the person's storyboard comments in the same commit (they become \"Fixed · check it\"). " +
    "Without `frames`: reads the storyboard, whether it's approved, and the person's open feedback (one comment per frame, or on the whole board). A comment may carry `drawn_on_the_frame`: boxes, highlighter and pen strokes the person drew over the frame's picture to point at something, in the frame's pixels (the same coordinates as your SVG's viewBox): read them with the comment to see which element it means. " +
    "When the person approves (the studio's Approve button, or they say so in the chat: then pass approve: true), build the video in the Studio from the approved frames: a skeleton unit (one scene per frame, the frames' lengths and titles) then one unit per scene (scrubline_plan). Storyboard comments never appear in scrubline_comments.",
  properties: {
    title: { type: "string", description: "The video's working title" },
    frames: { type: "array", description: "The whole storyboard, in order (replaces the previous version)", items: { type: "object", properties: {
      id: { type: "string", description: "Stable id (letters, digits, - and _), kept across versions so comments stay on their frame; becomes the scene id when the video is built" },
      title: { type: "string", description: "A few words: the beat (e.g. \"Hook: the problem\")" },
      caption: { type: "string", description: "One or two sentences: what we see, and the line we hear or read" },
      duration: { type: "number", description: "Seconds on screen" },
      svg: { type: "string", description: "The frame's still image: one <svg> document (shapes, text, gradients; no scripts, no network). Keep it light: a storyboard sketch, not final art" },
      image: { type: "string", description: "Instead of svg: a picture already in the project (project-relative path, e.g. assets/hero.jpg)" },
      notes: { type: "string", description: "Optional: motion or sound notes for the build (shown smaller under the caption)" } }, required: ["id", "title", "caption", "duration"] } },
    replies: { type: "array", description: "Replies to storyboard comments, saved with this version", items: { type: "object", properties: { id: { type: "string" }, reply: { type: "string" } }, required: ["id", "reply"] } },
    approve: { type: "boolean", description: "Mark the current version approved (only when the person approved it in the chat, or to acknowledge their Approve in the studio before you start building)" },
  },
}, async ({ title, frames, replies, approve }) => {
  const s = needRepo(); await syncIn(true);
  const prev = readSB(s);
  if (!frames) {
    if (approve) {
      if (!prev) throw new Error("There is no storyboard to approve yet: write one first (scrubline_storyboard with frames).");
      const r = await gitLock(async () => {
        const b = readSB(s); b.status = "approved"; b.approved = { at: new Date().toISOString(), version: b.version };
        fs.writeFileSync(SB_FILE(s), JSON.stringify(b, null, 2) + "\n");
        const { approval } = sbFeedback(await call("comments"), b);
        if (approval && approval.status !== "resolved") await call("comments/" + approval.id, { method: "PATCH", body: JSON.stringify({ reply: "Approved: building the video in the Studio now, scene by scene.", author: "claude", status: "resolved" }) }).catch(() => null);
        return commitIf(s, [inRepo(".scrubline", "storyboard.json"), COMMENTS_FILE()], `Scrubline: storyboard v${b.version} approved`);
      });
      const pushed = await requestPush();
      return text({ approved: true, version: readSB(s).version, commit: r ? `${r.short} ${r.subject}` : null, pushed: pushed ? `origin/${pushed}` : false,
        next: "Build the video from the approved frames: scrubline_plan with a skeleton unit (index.html with one scene per frame, the frames' ids, lengths and titles) and then one unit per scene, in parallel where they own different files. Tell the user to switch to the Studio tab to watch it come together." });
    }
    if (!prev) return text({ storyboard: null, next: "No storyboard yet. For a new video, write one with scrubline_storyboard (frames) before building anything." });
    const { approval, feedback } = sbFeedback(await call("comments"), prev);
    const approved = prev.status === "approved" || !!(approval && approval.request?.version === prev.version);
    return text({ title: prev.title, version: prev.version, approved, ...(approval ? { approval: { by: approval.author, at: approval.created, version: approval.request?.version ?? null, ...(approval.text ? { note: approval.text } : {}) } } : {}),
      frames: prev.frames.map(({ id, title, caption, duration, image, notes }) => ({ id, title, caption, duration, image, ...(notes ? { notes } : {}) })),
      total_seconds: +prev.frames.reduce((a, f) => a + (+f.duration || 0), 0).toFixed(2),
      feedback, next: approved ? (prev.status === "approved" ? "Approved: build (or keep building) the video in the Studio." : "The person approved this version in the studio: call scrubline_storyboard with approve: true, then build the video (a skeleton unit, then one unit per scene).")
        : feedback.length ? "Revise the storyboard for this feedback: call scrubline_storyboard with the whole updated frames list (keep the ids) and replies to each comment." : "Waiting for the person's comments or approval in the Storyboard tab." });
  }
  // a new version
  if (!Array.isArray(frames) || !frames.length) throw new Error("frames must list at least one frame.");
  if (frames.length > 60) throw new Error("A storyboard has at most 60 frames.");
  const ids = new Set();
  const clean = frames.map((f, i) => {
    const id = String(f?.id || "").trim();
    if (!SB_FRAME.test(id)) throw new Error(`Frame ${i + 1}: id must be letters, digits, - or _ (got "${id}").`);
    if (ids.has(id)) throw new Error(`Frame id ${id} is used twice.`); ids.add(id);
    const dur = +f.duration; if (!Number.isFinite(dur) || dur <= 0 || dur > 600) throw new Error(`Frame ${id}: duration must be seconds (0–600).`);
    if (!f.svg && !f.image) throw new Error(`Frame ${id}: give it a still image (svg, or image: a picture in the project).`);
    let image = null;
    if (f.image && !f.svg) {
      image = projectFile(s, f.image);
      if (!/\.(svg|png|jpe?g|webp|gif|avif)$/i.test(image) || !fs.existsSync(path.join(s.project, image))) throw new Error(`Frame ${id}: image ${f.image} isn't a picture in the project.`);
    }
    return { id, title: String(f.title || "").trim().slice(0, 120), caption: String(f.caption || "").trim().slice(0, 600), duration: +dur.toFixed(3),
      ...(f.notes ? { notes: String(f.notes).trim().slice(0, 600) } : {}), svg: f.svg ? cleanSvg(f.svg, id) : null, image };
  });
  let fmt = null;
  try { const p = await call("project"); const f0 = p.formats[0]; fmt = { id: f0.id, width: f0.width, height: f0.height }; } catch {}
  const r = await gitLock(async () => {
    const dir = path.join(s.project, SB_DIR); fs.mkdirSync(dir, { recursive: true });
    const version = (readSB(s)?.version || 0) + 1, keep = new Set();
    for (const f of clean) if (f.svg) { const name = `${f.id}.svg`; fs.writeFileSync(path.join(dir, name), f.svg + "\n"); f.image = `${SB_DIR}/${name}`; keep.add(name); }
    for (const n of fs.readdirSync(dir)) if (n.endsWith(".svg") && !keep.has(n)) fs.rmSync(path.join(dir, n));   // frames that left the board
    const b = { version, title: String(title || prev?.title || path.basename(s.project)).slice(0, 160), status: "draft", ...(fmt ? { format: fmt } : {}),
      updated: new Date().toISOString(), frames: clean.map(({ svg, ...f }) => f) };
    fs.writeFileSync(SB_FILE(s), JSON.stringify(b, null, 2) + "\n");
    const answered = [];
    for (const x of replies || []) {
      const c = await call("comments/" + x.id, { method: "PATCH", body: JSON.stringify({ reply: String(x.reply || "").slice(0, 4000), author: "claude", status: "fixed" }) }).catch(() => null);
      if (c) answered.push(x.id);
    }
    const c = await commitIf(s, [inRepo(".scrubline", "storyboard.json"), inRepo(SB_DIR), ...(answered.length ? [COMMENTS_FILE()] : [])].filter(Boolean),
      `Scrubline: storyboard v${version} (${clean.length} frame${clean.length === 1 ? "" : "s"})${answered.length ? ` (answers comment${answered.length === 1 ? "" : "s"} ${answered.join(", ")})` : ""}`);
    return { version, answered, commit: c };
  });
  const pushed = await requestPush();
  if (!GH() && s.repo) { const g = await s.studio.git(); s.studio.notify({ type: "git", git: { ...g, project: s.scope || "." } }); }
  return text({ version: r.version, frames: clean.length, total_seconds: +clean.reduce((a, f) => a + f.duration, 0).toFixed(2),
    commit: r.commit ? `${r.commit.short} ${r.commit.subject}` : s.repo ? "nothing changed" : "saved (no git repository: not committed)", pushed: pushed ? `origin/${pushed}` : false,
    ...(r.answered.length ? { replied_to: r.answered } : {}),
    tell_the_user: `The storyboard (v${r.version}, ${clean.length} frames) is up in the studio's Storyboard tab: ${s.url}\nComment on any frame there, or press Approve storyboard, and tell me when you're done.`,
    next: "Stop here and wait for the person: don't build the video until the storyboard is approved. When they say they commented or approved, call scrubline_storyboard (no frames) to read their feedback." });
});

server.tool("scrubline_overrides", {
  title: "Studio edits",
  description: "The hand edits reviewers made in the studio (overrides.json): text, styles, brand tokens, timing and length, audio, and, per format (the format id first), layout moves/resizes/rotations (transform), text boxes (box), hidden items (hidden), on-screen time (trim), scene lengths (scenes), keyframes (Effect Controls: per property, [{t, v, ease}] in scene seconds) and inserts (layers added in the studio: '<scene>:ins-<n>' → {kind image|video|text|shape, src (a project file), text, style, at, dur (scene seconds), box {x, y, w, h} video px, z top|bottom|{above: id}}, put into the scene before its scripts run), plus clips: each edited layer's edits read together (start, speed, and per format in/out, offsets, keyed, removed). An offset adds to the scene's own motion; keyframes replace it. They show live in the studio, and tools/overrides.py (bake, generators) applies them to renders. Read them before you change an element: never undo a reviewer's hand edit unless a comment asks. To make one permanent, move it into the scene HTML and delete the override in the same commit.",
  annotations: { readOnlyHint: true },
}, async () => { need(); await syncIn(); const o = await call("overrides"); const warnings = await timingWarnings(o).catch(() => []), clips = clipsOf(o); return text({ ...o, ...(Object.keys(clips).length ? { clips } : {}), ...(warnings.length ? { warnings } : {}) }); });

server.tool("scrubline_set_override", {
  title: "Set a studio edit",
  description: "Set or clear one override. kind=text: element id -> new text. kind=color: element id -> CSS colour. kind=style: element id -> JSON of style properties to set (null clears one), strings in CSS units: {\"fontFamily\":\"\\\"Instrument Serif\\\"\",\"fontSize\":\"96px\",\"fontWeight\":\"700\",\"fontStyle\":\"italic\",\"letterSpacing\":\"2px\",\"lineHeight\":\"110px\",\"textAlign\":\"center\",\"textTransform\":\"uppercase\",\"color\":\"#fff\"}; omit value to clear them all. Per format (pass format, default the first): kind=transform: '<scene>:<element id>' -> JSON {\"x\":0,\"y\":-48,\"scale\":0.85,\"rotate\":0} (video pixels, degrees; scaleX/scaleY instead of scale; rotateX/rotateY tilt it in 3D), a fixed offset for the element's whole life in the scene on top of its animation. kind=hidden: '<scene>:<element id>' -> \"true\" hides it for the whole scene (omit value to show it again). kind=box: '<scene>:<element id>' -> JSON {\"width\":1180,\"fontScale\":1.15}, a text box (width in video px, the text rewraps; type size times its own). kind=scene: '<scene id>' -> JSON {\"duration\":5.6} (later scenes ripple; add \"holdExit\":true to keep its exit animation at the new end) or {\"removed\":true}. kind=trim: '<scene>:<element id>' -> JSON {\"in\":0.4,\"out\":2.6}: how long it's on screen, in scene seconds (its entrance starts at in, its exit ends at out; with no exit it's hidden from out, \"fade\":0.2 to fade). kind=keyframes: '<scene>:<element id>' -> JSON {\"opacity\":[{\"t\":0,\"v\":0,\"ease\":\"power2.out\"},{\"t\":0.4,\"v\":1}]} (the studio's Effect Controls), per property: position [x, y] px, scale (or [sx, sy]), rotation (degrees), opacity (0-1), color and backgroundColor (#hex), blur (px), and the adjustments bright, contrast, sat (factors, 1 = 100 %), hue (degrees) and grey (0-1), which compose into one CSS filter, anchor [x, y] % of the box (transformOrigin), and 3D: tiltX and tiltY (rotationX / rotationY, degrees), depth (z, px), persp (transformPerspective, px; 0 = none), skew [x, y] degrees; t in scene seconds; ease (to the next key) linear, hold, a GSAP ease name or [x1,y1,x2,y2]. Keys replace the scene's own animation of that property; other properties keep playing. A property set to null is cleared; omit value to clear them all. A three.js object the scene lists in window.__scrublineObjects is keyed '<scene>:@<id>': keyframes pos3 [x,y,z] (scene units), rot3 [x,y,z] (radians), scale3 [x,y,z], fov (degrees, cameras); transform {\"x\",\"y\",\"z\",\"rx\",\"ry\",\"rz\" (radians),\"sx\",\"sy\",\"sz\"}, added to (scale: times) its own motion. The studio's animation presets write ordinary keys plus \"_preset\": {\"in\"|\"out\"|\"loop\": {\"id\":\"pop\",\"dur\":0.4}} (its chip on the layer; ignored by renders): in fade, slide-up, slide-down, slide-left, slide-right, pop, zoom-in, tilt-in, blur-in, rise; out fade-out, slide-up-out, slide-down-out, slide-left-out, slide-right-out, pop-out, zoom-out, tilt-out, blur-out, sink; loop pulse, float, sway, spin, wiggle. kind=style also takes mixBlendMode (normal, multiply, screen, overlay, darken, lighten, color-dodge, soft-light, difference). kind=insert: '<scene>:ins-<n>' -> JSON {\"kind\":\"image\",\"src\":\"assets/img/badge.png\",\"at\":1.2,\"dur\":3,\"box\":{\"x\":1320,\"y\":140,\"w\":360,\"h\":360},\"z\":\"top\"} or {\"kind\":\"text\",\"text\":\"Out now\",\"style\":{\"fontSize\":\"64px\",\"color\":\"#fff\"},\"at\":0.8,\"dur\":1.6,\"box\":{\"x\":760,\"y\":820}}: a layer added to the scene (image, video, text, shape; src a file in the project; at/dur in scene seconds; box in video px; never reuse an id). kind=token: CSS custom property (e.g. --brand-accent) -> value. kind=timing: '<scene>:<element id>' -> seconds to shift every animation of that layer (negative = earlier). kind=length: '<scene>:<element id>' -> the layer's new length in seconds (its animations scale to fit). Both move that layer's keyframes with it, as a studio drag does. kind=audio: the music's path (e.g. assets/audio/music.mp3) or '<scene>:<audio id>' -> JSON like {\"gainDb\":-3,\"fadeOut\":0.6,\"muted\":false,\"offset\":0}, or with clips (moved or trimmed in the studio; they replace offset and fades) {\"gainDb\":-3,\"clips\":[{\"at\":0,\"from\":4,\"dur\":6.2,\"fadeIn\":0.5,\"fadeOut\":0.8}]}: at in film seconds for the music, scene seconds for a scene's sound, from = the file's in-point (data-media-start); baked as one <audio> per clip (the first keeps the id, the others <id>--c2, ...), which is also how to make clips permanent. Omit value to clear. The studio updates live; re-run the generator to bake it into renders.",
  properties: { kind: { type: "string", enum: ["text", "color", "style", "token", "timing", "length", "audio", "transform", "hidden", "box", "scene", "trim", "keyframes", "insert"] }, key: { type: "string" }, value: { type: "string" },
                format: { type: "string", description: "For transform, hidden, box, scene, trim, keyframes and insert: the format id from scrubline_project (default: the first)" } },
  required: ["kind", "key"],
}, async ({ kind, key, value, format }) => {
  need(); await syncIn(true);
  const o = await call("overrides");
  if (["transform", "hidden", "box", "scene", "trim", "keyframes", "insert"].includes(kind)) {
    const p = await call("project"), f = format ? p.formats.find((x) => x.id === format) : p.formats[0];
    if (!f) throw new Error(`no format ${format}; formats: ${p.formats.map((x) => x.id).join(", ")}`);
    if (kind === "insert" && !(INSERT_KEY.test(key) && f.scenes.some((sc) => sc.cid === key.split(":")[0]))) throw new Error(`key must be '<scene>:ins-<n>' with a scene of ${f.id}: ${f.scenes.map((sc) => sc.cid).join(", ")}`);
    if (kind === "scene" ? !f.scenes.some((sc) => sc.cid === key) : !/^[\w-]+:[^:\s]+$/.test(key)) throw new Error(kind === "scene" ? `key must be a scene id of ${f.id}: ${f.scenes.map((sc) => sc.cid).join(", ")}` : "key must be '<scene>:<element id>'");
    const clear = value == null || value === "";
    const obj = /^[\w-]+:@/.test(key);
    const PROPS = { transform: obj ? { x: "number", y: "number", z: "number", rx: "number", ry: "number", rz: "number", sx: "number", sy: "number", sz: "number" } : { x: "number", y: "number", scale: "number", scaleX: "number", scaleY: "number", rotate: "number", rotateX: "number", rotateY: "number" }, box: { width: "number", fontScale: "number" },
                    scene: { duration: "number", removed: "boolean", holdExit: "boolean" }, trim: { in: "number", out: "number", fade: "number" } };
    if (kind === "hidden") setEdit(o, { bucket: "hidden", format: f.id, key }, clear || value === "false" ? undefined : true);
    else if (kind === "insert") {
      let v = null; if (!clear) { try { v = cleanInsert(JSON.parse(value)); } catch {}
        if (!v) throw new Error('insert value must be JSON like {"kind":"image","src":"assets/img/badge.png","at":1.2,"dur":3,"box":{"x":1320,"y":140,"w":360,"h":360},"z":"top"}: kind image, video, text or shape; src a file inside the project; text, style (CSS values), at, dur, box {x, y, w, h}, z (top, bottom or {"above": id})'); }
      setEdit(o, { bucket: "inserts", format: f.id, key }, clear ? undefined : v);
    }
    else if (kind === "keyframes") {
      const c = { bucket: "keyframes", format: f.id, key };
      if (clear) setEdit(o, c, undefined);
      else {
        let v; try { v = JSON.parse(value); } catch { throw new Error('keyframes value must be JSON, e.g. {"opacity":[{"t":0,"v":0},{"t":0.4,"v":1}]}'); }
        if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("keyframes value must be an object of properties");
        const KP = obj ? ["pos3", "rot3", "scale3", "fov"] : ["position", "scale", "rotation", "opacity", "color", "backgroundColor", "blur", "bright", "contrast", "sat", "hue", "grey", "anchor", "tiltX", "tiltY", "depth", "persp", "skew"], cur = { ...(getEdit(o, c) || {}) };
        const XY = ["position", "anchor", "skew"], pair = (x) => Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === "number" && isFinite(n));
        for (const [p, keys] of Object.entries(v)) {
          if (p === "_preset") { if (keys == null) delete cur._preset; else if (typeof keys === "object" && !Array.isArray(keys) && Object.keys(keys).every((s) => ["in", "out", "loop"].includes(s) && keys[s] && typeof keys[s].id === "string" && +keys[s].dur > 0)) cur._preset = keys; else throw new Error('_preset must be like {"in":{"id":"pop","dur":0.4}}'); continue; }
          if (!KP.includes(p)) throw new Error(`unknown keyframe property ${p}; use ${KP.join(", ")}`);
          if (keys == null) { delete cur[p]; continue; }
          if (!Array.isArray(keys) || !keys.length) throw new Error(p + " must be a list of keys {t, v, ease}");
          cur[p] = keys.map((k) => {
            const t = +k?.t; if (!(t >= 0)) throw new Error(`bad ${p} key time: ${JSON.stringify(k)}`);
            const ok = /3$/.test(p) ? Array.isArray(k.v) && k.v.length === 3 && k.v.every((n) => typeof n === "number" && isFinite(n)) : XY.includes(p) ? pair(k.v) : p === "scale" && Array.isArray(k.v) ? pair(k.v) : /color$/i.test(p) ? typeof k.v === "string" && /^#[0-9a-f]{3,8}$/i.test(k.v) : typeof k.v === "number" && isFinite(k.v);
            if (!ok) throw new Error(`bad ${p} key value: ${JSON.stringify(k.v)}`);
            const out = { t, v: k.v }; if (k.ease != null) out.ease = k.ease; return out;
          }).sort((a, b) => a.t - b.t);
        }
        setEdit(o, c, Object.keys(cur).length ? cur : undefined);
      }
    }
    else {
      let v; if (!clear) { try { v = JSON.parse(value); } catch { throw new Error(`${kind} value must be JSON, e.g. ${kind === "transform" ? '{"x":0,"y":-48,"scale":0.85}' : kind === "box" ? '{"width":1180}' : '{"duration":5.6}'}`); }
        if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(kind + " value must be an object");
        for (const [k, x] of Object.entries(v)) if (typeof x !== PROPS[kind][k] || (typeof x === "number" && !isFinite(x))) throw new Error(`bad ${kind} property ${k}: use ${Object.entries(PROPS[kind]).map(([a, t]) => a + " (" + t + ")").join(", ")}`); }
      setEdit(o, { bucket: kind === "scene" ? "scenes" : kind, format: f.id, key }, clear ? undefined : v);
    }
    await call("overrides", { method: "PUT", body: JSON.stringify(o) });
    await publish(OVERRIDES_FILE(), `Scrubline: ${clear ? "clear" : "set"} ${kind} override ${f.id} ${key}`);
    return text(o);
  }
  const before = { timing: (o.timing || {})[key], duration: (o.duration || {})[key] };
  const bucket = kind === "text" ? (o.text ||= {}) : kind === "token" ? (o.tokens ||= {}) : kind === "timing" ? (o.timing ||= {}) : kind === "length" ? (o.duration ||= {}) : kind === "audio" ? (o.audio ||= {}) : (o.styles ||= {});
  const STYLE_KEYS = ["color", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "textAlign", "textTransform", "mixBlendMode"];
  if (kind === "color" && (value == null || value === "")) { const v = { ...(bucket[key] || {}) }; delete v.color; if (Object.keys(v).length) bucket[key] = v; else delete bucket[key]; }
  else if (kind === "style" && value != null && value !== "") {
    let v; try { v = JSON.parse(value); } catch { throw new Error('style value must be JSON, e.g. {"fontSize":"96px","y":"-40px"}'); }
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("style value must be an object");
    const out = { ...(bucket[key] || {}) };
    for (const [k, x] of Object.entries(v)) { if (!STYLE_KEYS.includes(k)) throw new Error(`unknown style property ${k}; use ${STYLE_KEYS.join(", ")}`); if (x == null || x === "") delete out[k]; else out[k] = String(x); }
    if (Object.keys(out).length) bucket[key] = out; else delete bucket[key];
  }
  else if (value == null || value === "") delete bucket[key];
  else if (kind === "length") { const v = parseFloat(value); if (!(v > 0)) throw new Error("length value must be seconds, e.g. 0.55"); bucket[key] = v; }
  else if (kind === "audio") { let v; try { v = JSON.parse(value); } catch { throw new Error('audio value must be JSON, e.g. {"gainDb":-3,"fadeOut":0.6}'); } if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("audio value must be an object");
    if (v.clips != null && (!Array.isArray(v.clips) || !v.clips.length || v.clips.some((c) => !c || typeof c !== "object" || !(+c.dur > 0) || !(+c.at >= 0) || !(+(c.from ?? 0) >= 0)))) throw new Error('audio clips must be a list like [{"at":0,"from":4,"dur":6.2,"fadeIn":0.5,"fadeOut":0.8}] (seconds; dur > 0)');
    bucket[key] = v; }
  else if (kind === "color") bucket[key] = { ...(bucket[key] || {}), color: value };
  else if (kind === "timing") { const v = parseFloat(value); if (isNaN(v)) throw new Error("timing value must be seconds, e.g. 0.326"); bucket[key] = v; }
  else bucket[key] = value;
  const warnings = [];
  if (kind === "timing" || kind === "length") await keysFollow(o, key, before).catch((e) => warnings.push(`${key}'s keyframes were not moved with it (${String(e.message || e).split("\n")[0]}): move them with kind=keyframes.`));
  await call("overrides", { method: "PUT", body: JSON.stringify(o) });
  await publish(OVERRIDES_FILE(), `Scrubline: ${value == null || value === "" ? "clear" : "set"} ${kind} override ${key}`);
  warnings.push(...(await timingWarnings(o).catch(() => [])));
  return text(warnings.length ? { overrides: o, warnings } : o);
});

// Playwright is optional: look for it next to Scrubline, in the project, the repo, Scrubline's own runtime folder, then
// globally (NODE_PATH). The plugin runs from a checkout without `npm install`, so the first scrubline_frame installs it
// into ~/.scrubline/runtime (the version package.json lists; SCRUBLINE_NO_INSTALL=1 turns that off), and the browser is
// the Chrome or Edge already on the computer before a Chromium download.
const RUNTIME = path.join(process.env.SCRUBLINE_HOME || path.join(os.homedir(), ".scrubline"), "runtime");
const PW_VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).optionalDependencies?.playwright || "latest";
function findPlaywright() {
  const bases = [path.join(HERE, ".."), S?.project, S?.repo, RUNTIME, process.cwd()].filter(Boolean);
  for (const b of bases) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch {} }
  try { return createRequire(import.meta.url)("playwright"); } catch {}
  return null;
}
/** npm (or npx) run by this node, without a shell: npm.cmd can't be spawned directly on Windows. */
function npmRun(tool, args, cwd) {
  const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", tool + "-cli.js");
  const [cmd, pre] = fs.existsSync(cli) ? [process.execPath, [cli]] : [process.platform === "win32" ? tool + ".cmd" : tool, []];
  return new Promise((ok, bad) => {
    const p = spawn(cmd, [...pre, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: process.platform === "win32" && cmd.endsWith(".cmd") });
    let out = ""; p.stdout.on("data", (b) => (out += b)); p.stderr.on("data", (b) => (out += b));
    p.on("error", bad); p.on("close", (c) => (c ? bad(new Error(`${tool} ${args.join(" ")} failed:\n${out.trim().split("\n").slice(-8).join("\n")}`)) : ok(out)));
  });
}
const NO_PW = "scrubline_frame needs Playwright (a headless browser driver).";
let installing = null, installedNote = null;
async function loadPlaywright() {
  const pw = findPlaywright(); if (pw) return pw;
  if (process.env.SCRUBLINE_NO_INSTALL === "1") throw new Error(`${NO_PW} Install it with \`npm i playwright@${PW_VERSION}\` in ${path.join(HERE, "..")} (or in the project), or unset SCRUBLINE_NO_INSTALL to let Scrubline install it in ${RUNTIME}.`);
  installing ||= (async () => {
    fs.mkdirSync(RUNTIME, { recursive: true });
    if (!fs.existsSync(path.join(RUNTIME, "package.json"))) fs.writeFileSync(path.join(RUNTIME, "package.json"), JSON.stringify({ name: "scrubline-runtime", private: true }, null, 2) + "\n");
    await npmRun("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", `playwright@${PW_VERSION}`], RUNTIME);
    installedNote = `Installed Playwright ${PW_VERSION} in ${RUNTIME} (once).`;
  })().finally(() => { installing = null; });
  try { await installing; } catch (e) { throw new Error(`${NO_PW} Scrubline tried to install it in ${RUNTIME} and couldn't: ${e.message}\nInstall it by hand: \`npm i playwright@${PW_VERSION}\` in ${path.join(HERE, "..")}.`); }
  const again = findPlaywright(); if (again) return again;
  throw new Error(`${NO_PW} It was installed in ${RUNTIME} but couldn't be loaded.`);
}
let browser = null;
async function launch() {
  const { chromium } = await loadPlaywright();
  if (browser) return browser;
  // Playwright's own Chromium, a Chromium named by SCRUBLINE_CHROMIUM (or the cloud container's), then Chrome or Edge
  const tries = [{}, ...[process.env.SCRUBLINE_CHROMIUM, "/opt/pw-browsers/chromium"].filter((p) => p && fs.existsSync(p)).map((executablePath) => ({ executablePath })), { channel: "chrome" }, { channel: "msedge" }];
  let first = null;
  for (const o of tries) { try { browser = await chromium.launch(o); return browser; } catch (e) { first ||= e; } }
  if (process.env.SCRUBLINE_NO_INSTALL !== "1") {                          // no browser at all: Playwright's Chromium, once
    try {
      const at = [path.join(HERE, ".."), S?.project, S?.repo, RUNTIME].filter(Boolean).map((b) => { try { return createRequire(path.join(b, "noop.js")).resolve("playwright/package.json"); } catch { return null; } }).find(Boolean);
      const cli = path.join(path.dirname(at), "cli.js");
      await new Promise((ok, bad) => { const p = spawn(process.execPath, [cli, "install", "chromium"], { stdio: "ignore", windowsHide: true }); p.on("error", bad); p.on("close", (c) => (c ? bad(new Error("playwright install chromium: exit " + c)) : ok())); }); browser = await chromium.launch(); installedNote = (installedNote ? installedNote + " " : "") + "Downloaded Playwright's Chromium (once)."; return browser; } catch {}
  }
  throw new Error(`scrubline_frame couldn't start a browser: ${String(first?.message || first).split("\n")[0]}. Install Chrome or Edge, or run \`npx playwright install chromium\`, or set SCRUBLINE_CHROMIUM to a Chromium executable.`);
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

// Home shows the latest version: after each finished unit (and on open, when there's no thumbnail yet), the thumbnail
// is made again once the work goes quiet (no unit working, nothing finished for a moment), and committed on its own
// (only .scrubline/thumb.jpg) and pushed in github mode. Best effort: no Playwright, no thumbnail, nothing else changes.
const THUMB_DELAY = +(process.env.SCRUBLINE_THUMB_DELAY_MS ?? 2500);
let thumbTimer = null, thumbRunning = null;
function scheduleThumbnail(s, delay = THUMB_DELAY) {
  if (!(THUMB_DELAY >= 0) || process.env.SCRUBLINE_AUTO_THUMB === "0" || !s?.project || s.external) return;
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(async () => {
    thumbTimer = null;
    if (S !== s) return;                                                    // another project was opened since
    if (thumbRunning || (readWork(s)?.units || []).some((u) => u.state === "working")) return scheduleThumbnail(s);
    thumbRunning = (async () => {
      const t = await makeThumbnail(s);
      if (!t.changed && !(s.repo && (await G.git(s.repo, ["status", "--porcelain=v1", "--", repoPath(s, ".scrubline/thumb.jpg")], { allowFail: true })))) return;
      if (!s.repo || S !== s) return;
      if (s.branch && (await G.git(s.repo, ["branch", "--show-current"], { allowFail: true })) !== s.branch) return;
      if (s.branch) G.checkSessionBranch(s.branch, s.base);
      const c = await gitLock(() => G.commitPaths(s.repo, [repoPath(s, ".scrubline/thumb.jpg")], "Scrubline: refresh the thumbnail"));
      if (c) await requestPush();
    })().catch((e) => process.stderr.write("scrubline: thumbnail skipped: " + String(e?.message || e).split("\n")[0] + "\n")).finally(() => { thumbRunning = null; });
  }, delay);
  thumbTimer.unref?.();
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
    const note = installedNote; installedNote = null;
    return { content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }, { type: "text", text: `${f.id} at ${tc(t)} (${t}s)${note ? "\n" + note : ""}` }] };
  } finally { await ctx.close(); }
});

const bye = async () => { try { for (const x of STUDIOS.values()) await x.studio.close("ended"); await browser?.close(); } catch {} process.exit(0); };
process.on("SIGINT", bye); process.on("SIGTERM", bye);
server.start();
